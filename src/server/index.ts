import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  normalizeRoomCode,
  sanitizeName,
  type ClientMessage,
  type ServerMessage,
} from '../shared/protocol.ts';
import { RoomManager, type Connection, type Room } from './room.ts';

const PORT = Number(process.env.PORT ?? 8080);
const here = fileURLToPath(new URL('.', import.meta.url));
// En producción el servidor está en dist/server y el cliente en dist/client
const STATIC_DIR = resolve(process.env.STATIC_DIR ?? join(here, '../client'));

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

async function serveStatic(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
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

const rooms = new RoomManager();
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4 * 1024 });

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

  ws.on('message', (data) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return conn.send({ t: 'error', code: 'bad_message', msg: 'Mensaje no válido' });
    }
    if (!msg || typeof msg !== 'object') return;

    switch (msg.t) {
      case 'hello': {
        if (session.room) return; // ya está en una sala
        const name = sanitizeName(msg.name);
        if (!name) return conn.send({ t: 'error', code: 'bad_name', msg: 'Escribe un apodo' });

        if (typeof msg.room !== 'string' || msg.room === '') {
          const room = rooms.create();
          session.room = room;
          session.playerId = room.addPlayer(name, conn);
          return;
        }

        const room = rooms.get(normalizeRoomCode(msg.room));
        if (!room) return conn.send({ t: 'error', code: 'room_not_found', msg: 'No existe ninguna sala con ese código' });
        session.room = room;
        if (typeof msg.playerId === 'string' && room.has(msg.playerId)) {
          session.playerId = msg.playerId;
          room.reconnect(msg.playerId, conn);
          return;
        }
        if (room.isFull) {
          session.room = null;
          return conn.send({ t: 'error', code: 'room_full', msg: 'La sala está llena' });
        }
        session.playerId = room.addPlayer(name, conn);
        return;
      }
      case 'ready':
        if (session.room && session.playerId) session.room.setReady(session.playerId, msg.ready === true);
        return;
      case 'mode':
        if (session.room && session.playerId) session.room.setMode(session.playerId, msg.mode);
        return;
      case 'keys':
        if (session.room && session.playerId) session.room.handleKeys(session.playerId, msg.k, Number(msg.s ?? 0));
        return;
      case 'leave':
        if (session.room && session.playerId) session.room.removePlayer(session.playerId);
        session.room = null;
        session.playerId = null;
        return;
    }
  });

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
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
