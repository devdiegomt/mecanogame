import { randomBytes, randomInt } from 'node:crypto';
import {
  COUNTDOWN_MS,
  GAME_MODES,
  MAX_PLAYERS,
  ROOM_CODE_LENGTH,
  type GameMode,
  type PlayerInfo,
  type Phase,
  type RoomSnapshot,
  type ServerMessage,
} from '../shared/protocol.ts';
import { BattleGame } from './battle-game.ts';
import type { Game, GameHost, GameResults } from './game.ts';
import { RaceGame } from './race-game.ts';
import { TEXTS, pickText } from './texts.ts';

/** Algo a lo que se le pueden mandar mensajes (un WebSocket, o un doble en los tests). */
export interface Connection {
  send(msg: ServerMessage): void;
}

const TICK_MS = 100;
/** Tiempo que se guarda el sitio a un jugador desconectado. */
export const RECONNECT_GRACE_MS = 45_000;
/** Ráfaga máxima de teclas aceptadas y teclas por segundo sostenidas (~300 PPM). */
const KEY_BURST = 40;
const KEYS_PER_SECOND = 25;

interface Player {
  id: string;
  name: string;
  color: number;
  ready: boolean;
  conn: Connection | null;
  disconnectedAt: number | null;
  inGame: boolean;
  tokens: number;
  tokensAt: number;
}

export class Room {
  readonly code: string;
  private players = new Map<string, Player>();
  private phase: Phase = 'lobby';
  private mode: GameMode = 'race';
  private game: Game | null = null;
  private results: GameResults | null = null;
  private recentTexts: number[] = [];
  private countdownEndsAt = 0;
  private countdownTimer: NodeJS.Timeout | null = null;
  private tickTimer: NodeJS.Timeout | null = null;
  private readonly host: GameHost;

  constructor(
    code: string,
    private readonly now: () => number = Date.now,
  ) {
    this.code = code;
    this.host = {
      now: () => this.now(),
      send: (id, msg) => this.players.get(id)?.conn?.send(msg),
      broadcast: (msg) => this.broadcast(msg),
      isConnected: (id) => this.players.get(id)?.conn != null,
      changed: () => this.broadcastSnapshot(),
    };
  }

  get size(): number {
    return this.players.size;
  }

  get isFull(): boolean {
    return this.players.size >= MAX_PLAYERS;
  }

  has(playerId: string): boolean {
    return this.players.has(playerId);
  }

  /** Añade un jugador nuevo. Devuelve su id. */
  addPlayer(name: string, conn: Connection): string {
    const usedColors = new Set([...this.players.values()].map((p) => p.color));
    let color = 0;
    while (usedColors.has(color)) color++;

    const id = randomBytes(9).toString('base64url');
    this.players.set(id, {
      id,
      name: this.uniqueName(name),
      color,
      ready: false,
      conn,
      disconnectedAt: null,
      inGame: false,
      tokens: KEY_BURST,
      tokensAt: this.now(),
    });
    conn.send({ t: 'joined', you: id, code: this.code });
    this.broadcastSnapshot();
    return id;
  }

  /** Vuelve a conectar a un jugador que ya estaba en la sala. */
  reconnect(playerId: string, conn: Connection): void {
    const p = this.players.get(playerId);
    if (!p) return;
    p.conn = conn;
    p.disconnectedAt = null;
    conn.send({ t: 'joined', you: p.id, code: this.code });
    this.broadcastSnapshot();
    if (p.inGame && this.game && (this.phase === 'playing' || this.phase === 'countdown')) {
      this.game.reconnected(playerId);
    }
  }

  disconnect(playerId: string, conn: Connection): void {
    const p = this.players.get(playerId);
    // Ignorar si el jugador ya se reconectó con otra conexión
    if (!p || p.conn !== conn) return;
    p.conn = null;
    p.disconnectedAt = this.now();
    this.broadcastSnapshot();
    this.checkStart();
    this.checkGameEnd();
  }

  removePlayer(playerId: string): void {
    if (!this.players.delete(playerId)) return;
    this.broadcastSnapshot();
    this.checkStart();
    this.checkGameEnd();
  }

  /** Elimina a los desconectados que superan el tiempo de gracia. */
  sweep(): void {
    const t = this.now();
    for (const p of [...this.players.values()]) {
      if (p.disconnectedAt !== null && t - p.disconnectedAt > RECONNECT_GRACE_MS) {
        this.removePlayer(p.id);
      }
    }
  }

  setReady(playerId: string, ready: boolean): void {
    const p = this.players.get(playerId);
    if (!p || !this.inLobby) return;
    p.ready = ready;
    this.broadcastSnapshot();
    this.checkStart();
  }

  setMode(playerId: string, mode: GameMode): void {
    if (!this.players.has(playerId) || !this.inLobby || !GAME_MODES.includes(mode) || mode === this.mode) return;
    this.mode = mode;
    // Cambiar de modo anula los "listo": que todos lo vean antes de empezar
    for (const p of this.players.values()) p.ready = false;
    if (this.phase === 'results') {
      this.phase = 'lobby';
      this.results = null;
      this.game = null;
    }
    this.broadcastSnapshot();
  }

  handleKeys(playerId: string, keys: string, seq: number): void {
    const p = this.players.get(playerId);
    if (!p || this.phase !== 'playing' || !p.inGame || !this.game) return;
    if (typeof keys !== 'string' || keys.length === 0 || keys.length > 64) return;

    // Limitador de ritmo: impide pegar texto o enviar teclas a velocidades imposibles
    const t = this.now();
    p.tokens = Math.min(KEY_BURST, p.tokens + ((t - p.tokensAt) / 1000) * KEYS_PER_SECOND);
    p.tokensAt = t;
    const chars = [...keys];
    const accepted = chars.length > p.tokens ? chars.slice(0, Math.floor(p.tokens)) : chars;
    p.tokens -= accepted.length;

    this.game.handleKeys(playerId, accepted.join(''), seq, accepted.length !== chars.length);
    this.checkGameEnd();
  }

  // ---------------- Flujo de la partida ----------------

  private get inLobby(): boolean {
    return this.phase === 'lobby' || this.phase === 'results';
  }

  private connectedPlayers(): Player[] {
    return [...this.players.values()].filter((p) => p.conn !== null);
  }

  private checkStart(): void {
    if (!this.inLobby) return;
    const connected = this.connectedPlayers();
    if (connected.length === 0 || !connected.every((p) => p.ready)) return;
    this.startCountdown();
  }

  private startCountdown(): void {
    this.phase = 'countdown';
    this.results = null;

    const participants: { id: string; name: string; color: number }[] = [];
    for (const p of this.players.values()) {
      p.inGame = p.conn !== null && p.ready;
      p.ready = false;
      p.tokens = KEY_BURST;
      if (p.inGame) participants.push({ id: p.id, name: p.name, color: p.color });
    }

    if (this.mode === 'battle') {
      this.game = new BattleGame(this.host, participants);
    } else {
      const textIndex = pickText(this.recentTexts);
      this.recentTexts = [...this.recentTexts, textIndex].slice(-Math.floor(TEXTS.length / 2));
      this.game = new RaceGame(this.host, participants, textIndex);
    }

    this.countdownEndsAt = this.now() + COUNTDOWN_MS;
    this.broadcastSnapshot();
    this.countdownTimer = setTimeout(() => this.startGame(), COUNTDOWN_MS);
  }

  private startGame(): void {
    this.countdownTimer = null;
    this.phase = 'playing';
    const t = this.now();
    for (const p of this.players.values()) p.tokensAt = t;
    this.game!.start();
    this.broadcastSnapshot();
    this.tickTimer = setInterval(() => this.tick(), TICK_MS);
  }

  private tick(): void {
    if (this.phase !== 'playing' || !this.game) return;
    this.game.tick();
    this.checkGameEnd();
  }

  private checkGameEnd(): void {
    if (this.phase === 'countdown') {
      // Si se van todos durante la cuenta atrás, volver al lobby
      const anyone = [...this.players.values()].some((p) => p.inGame && p.conn !== null);
      if (!anyone) this.backToLobby();
      return;
    }
    if (this.phase === 'playing' && this.game?.isOver()) this.endGame();
  }

  private endGame(): void {
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = null;
    this.phase = 'results';
    this.results = this.game!.results();
    this.broadcastSnapshot();
  }

  private backToLobby(): void {
    this.dispose();
    this.countdownTimer = this.tickTimer = null;
    this.phase = 'lobby';
    this.game = null;
    for (const p of this.players.values()) p.inGame = false;
    this.broadcastSnapshot();
  }

  /** Detiene temporizadores (al borrar la sala). */
  dispose(): void {
    if (this.countdownTimer) clearTimeout(this.countdownTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
  }

  // ---------------- Estado y envío ----------------

  snapshot(): RoomSnapshot {
    const players: PlayerInfo[] = [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      ready: p.ready,
      connected: p.conn !== null,
      inGame: p.inGame,
    }));
    const snap: RoomSnapshot = { code: this.code, phase: this.phase, mode: this.mode, players };
    if (this.game && this.phase !== 'lobby') Object.assign(snap, this.game.snapshot(this.phase === 'playing'));
    if (this.phase === 'countdown') snap.countdownMs = Math.max(0, this.countdownEndsAt - this.now());
    if (this.phase === 'results' && this.results) {
      // En resultados no hace falta el estado de la partida, sólo los resultados
      delete snap.progress;
      delete snap.battle;
      Object.assign(snap, this.results);
    }
    return snap;
  }

  private broadcastSnapshot(): void {
    this.broadcast({ t: 'room', room: this.snapshot() });
  }

  private broadcast(msg: ServerMessage): void {
    for (const p of this.players.values()) p.conn?.send(msg);
  }

  private uniqueName(name: string): string {
    const taken = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let i = 2; ; i++) {
      const candidate = `${name} ${i}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
  }
}

// Sin letras que se confunden (I, O) para que el código sea fácil de dictar
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * Gestiona todas las salas. Más adelante aquí encajará el emparejamiento
 * público (buscar una sala abierta en vez de crear una privada).
 */
export class RoomManager {
  private rooms = new Map<string, Room>();

  create(): Room {
    let code: string;
    do {
      code = Array.from({ length: ROOM_CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    } while (this.rooms.has(code));
    const room = new Room(code);
    this.rooms.set(code, room);
    return room;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  get count(): number {
    return this.rooms.size;
  }

  /** Limpieza periódica: expulsa desconectados y borra salas vacías. */
  sweep(): void {
    for (const [code, room] of this.rooms) {
      room.sweep();
      if (room.size === 0) {
        room.dispose();
        this.rooms.delete(code);
      }
    }
  }
}
