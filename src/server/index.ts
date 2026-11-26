import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  GAME_MODES,
  QUEUES,
  normalizeRoomCode,
  sanitizeName,
  type ClientMessage,
  type GameMode,
  type ServerMessage,
} from '../shared/protocol.ts';
import { RoomManager, type Connection, type Room } from './room.ts';
import { Store } from './store.ts';

const PORT = Number(process.env.PORT ?? 8080);
const here = fileURLToPath(new URL('.', import.meta.url));
// En producción el servidor está en dist/server y el cliente en dist/client
const STATIC_DIR = resolve(process.env.STATIC_DIR ?? join(here, '../client'));
// Base de datos del ranking (en Fly.io, un volumen montado en /data)
const DATA_DIR = resolve(process.env.DATA_DIR ?? join(here, '../../data'));
const store = new Store(join(DATA_DIR, 'mecanogame.db'));
console.log(`Base de datos en ${DATA_DIR}`);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' });
  res.end(JSON.stringify(body));
}

/** API de solo lectura: ranking, perfil y gente esperando partida. */
function serveApi(url: URL, res: ServerResponse): boolean {
  if (url.pathname === '/api/leaderboard') {
    const mode = url.searchParams.get('mode') as GameMode;
    if (!GAME_MODES.includes(mode)) return sendJson(res, 400, { error: 'modo no válido' }), true;
    sendJson(res, 200, { mode, entries: store.leaderboard(mode) });
    return true;
  }
  const m = url.pathname.match(/^\/api\/profile\/([\w-]{1,32})$/);
  if (m) {
    const summary = store.profileSummary(m[1]!);
    if (!summary) return sendJson(res, 404, { error: 'perfil no encontrado' }), true;
    sendJson(res, 200, summary);
    return true;
  }
  if (url.pathname === '/api/lobby') {
    sendJson(res, 200, { waiting: rooms.waiting() });
    return true;
  }
  return false;
}

async function serveStatic(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    if (!serveApi(url, res)) sendJson(res, 404, { error: 'no encontrado' });
    return;
  }

  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  let file = normalize(join(STATIC_DIR, rel));
  if (file !== STATIC_DIR && !file.startsWith(STATIC_DIR + sep)) {
    res.writeHead(403).end();
    return;
  }

  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
  } catch {
    // Rutas desconocidas -> la app de una sola página
    file = join(STATIC_DIR, 'index.html');
  }

  const ext = extname(file);
  const headers: Record<string, string> = { 'content-type': MIME[ext] ?? 'application/octet-stream' };
  // Los ficheros de /assets llevan hash en el nombre: se pueden cachear para siempre
  headers['cache-control'] = file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache';
  res.writeHead(200, headers);
  createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res);
}

const server = createServer((req, res) => {
  serveStatic(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});
// Peticiones HTTP mal formadas o cortadas: cerrar sin tumbar el servidor
server.on('clientError', (_err, socket) => socket.destroy());

const rooms = new RoomManager(store);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4 * 1024 });
wss.on('error', (err) => console.error('Error del servidor WebSocket', err));

interface Session {
  room: Room | null;
  playerId: string | null;
  alive: boolean;
}

const sessions = new WeakMap<WebSocket, Session>();

wss.on('connection', (ws: WebSocket) => {
  const session: Session = { room: null, playerId: null, alive: true };
  sessions.set(ws, session);
  const conn: Connection = {
    send(msg: ServerMessage) {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    },
  };

  ws.on('pong', () => {
    session.alive = true;
  });

  // Sin esto, un error de conexión (móvil que pierde cobertura, mensaje
  // demasiado grande…) haría que la librería lanzara la excepción y se
  // cayera el servidor entero
  ws.on('error', (err) => {
    console.warn('Error en una conexión:', (err as Error).message);
    ws.terminate();
  });

  ws.on('message', (data) => {
    try {
      handleMessage(data);
    } catch (err) {
      // Un fallo al procesar un mensaje no debe tumbar el servidor
      console.error('Error procesando un mensaje', err);
    }
  });

  const handleMessage = (data: unknown) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return conn.send({ t: 'error', code: 'bad_message', msg: 'Mensaje no válido' });
    }
    if (!msg || typeof msg !== 'object') return;

    switch (msg.t) {
      case 'hello': {
        if (session.room) return; // ya está en una sala
        const name = sanitizeName(msg.name);
        if (!name) return conn.send({ t: 'error', code: 'bad_name', msg: 'Escribe un apodo' });

        // Reconexión a una sala en la que ya estaba
        const existing = typeof msg.room === 'string' && msg.room ? rooms.get(normalizeRoomCode(msg.room)) : undefined;
        if (existing && typeof msg.playerId === 'string' && existing.has(msg.playerId)) {
          session.room = existing;
          session.playerId = msg.playerId;
          existing.reconnect(msg.playerId, conn);
          return;
        }

        // Perfil anónimo del ranking
        let profileId: string | null = null;
        try {
          const { creds, created } = store.profile(msg.profile, name);
          profileId = creds.id;
          if (created) conn.send({ t: 'profile', profile: creds });
        } catch (err) {
          console.error('Error con el perfil', err);
        }

        let room: Room | undefined;
        if (msg.quick !== undefined) {
          if (!QUEUES.includes(msg.quick)) return conn.send({ t: 'error', code: 'bad_message', msg: 'Modo no válido' });
          room = rooms.findPublic(msg.quick);
        } else if (typeof msg.room !== 'string' || msg.room === '') {
          room = rooms.create();
        } else {
          room = existing;
          if (!room) return conn.send({ t: 'error', code: 'room_not_found', msg: 'No existe ninguna sala con ese código' });
          if (room.isFull) return conn.send({ t: 'error', code: 'room_full', msg: 'La sala está llena' });
        }
        session.room = room;
        session.playerId = room.addPlayer(name, conn, profileId);
        return;
      }
      case 'ready':
        if (session.room && session.playerId) session.room.setReady(session.playerId, msg.ready === true);
        return;
      case 'mode':
        if (session.room && session.playerId) session.room.setMode(session.playerId, msg.mode);
        return;
      case 'keys':
        if (session.room && session.playerId) session.room.handleKeys(session.playerId, msg.k, Number(msg.s ?? 0), msg.r);
        return;
      case 'leave':
        if (session.room && session.playerId) session.room.removePlayer(session.playerId);
        session.room = null;
        session.playerId = null;
        return;
    }
  };

  ws.on('close', () => {
    if (session.room && session.playerId) session.room.disconnect(session.playerId, conn);
  });
});

// Latido: detecta conexiones muertas y mantiene vivas las que pasan por proxies
setInterval(() => {
  for (const ws of wss.clients) {
    const session = sessions.get(ws);
    if (!session) continue;
    if (!session.alive) {
      ws.terminate();
      continue;
    }
    session.alive = false;
    ws.ping();
  }
}, 25_000).unref();

setInterval(() => rooms.sweep(), 5_000).unref();

server.listen(PORT, () => {
  console.log(`Mecanogame escuchando en http://localhost:${PORT}`);
});

function shutdown(): void {
  console.log('Cerrando servidor…');
  wss.close();
  server.close(() => {
    store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);

// Último recurso: registrar el fallo en vez de caerse y echar a todos de sus partidas
process.on('uncaughtException', (err) => console.error('Excepción no controlada', err));
process.on('unhandledRejection', (err) => console.error('Promesa rechazada sin controlar', err));
process.on('SIGINT', shutdown);
