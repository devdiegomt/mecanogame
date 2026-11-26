import { randomBytes, randomInt } from 'node:crypto';
import {
  COUNTDOWN_MS,
  MAX_PLAYERS,
  ROOM_CODE_LENGTH,
  type PlayerInfo,
  type PlayerProgress,
  type Phase,
  type RaceResult,
  type RoomSnapshot,
  type ServerMessage,
  type TextInfo,
} from '../shared/protocol.ts';
import {
  applyKeys,
  computeAccuracy,
  computeWpm,
  correctPrefix,
  initialTyping,
  isFinished,
  type TypingState,
} from '../shared/typing.ts';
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
  inRace: boolean;
  typing: TypingState;
  finishedAtMs: number | null;
  place: number | null;
  samples: number[];
  tokens: number;
  tokensAt: number;
}

export class Room {
  readonly code: string;
  private players = new Map<string, Player>();
  private phase: Phase = 'lobby';
  private textIndex = -1;
  private recentTexts: number[] = [];
  private countdownEndsAt = 0;
  private raceStartedAt = 0;
  private timeLimitMs = 0;
  private finishCount = 0;
  private results: RaceResult[] | null = null;
  private countdownTimer: NodeJS.Timeout | null = null;
  private tickTimer: NodeJS.Timeout | null = null;
  private lastSampleAt = 0;

  constructor(
    code: string,
    private readonly now: () => number = Date.now,
  ) {
    this.code = code;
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
      inRace: false,
      typing: initialTyping(),
      finishedAtMs: null,
      place: null,
      samples: [],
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
    if (p.inRace && (this.phase === 'race' || this.phase === 'countdown')) {
      conn.send({ t: 'resync', typing: p.typing });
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
    this.checkRaceEnd();
  }

  removePlayer(playerId: string): void {
    if (!this.players.delete(playerId)) return;
    this.broadcastSnapshot();
    this.checkStart();
    this.checkRaceEnd();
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
    if (!p || (this.phase !== 'lobby' && this.phase !== 'results')) return;
    p.ready = ready;
    this.broadcastSnapshot();
    this.checkStart();
  }

  handleKeys(playerId: string, keys: string): void {
    const p = this.players.get(playerId);
    if (!p || this.phase !== 'race' || !p.inRace || p.finishedAtMs !== null) return;
    if (typeof keys !== 'string' || keys.length === 0 || keys.length > 64) return;

    // Limitador de ritmo: impide pegar texto o enviar teclas a velocidades imposibles
    const t = this.now();
    p.tokens = Math.min(KEY_BURST, p.tokens + ((t - p.tokensAt) / 1000) * KEYS_PER_SECOND);
    p.tokensAt = t;
    const count = [...keys].length;
    let accepted = keys;
    if (count > p.tokens) {
      accepted = [...keys].slice(0, Math.floor(p.tokens)).join('');
    }
    p.tokens -= [...accepted].length;

    const text = this.text!.text;
    p.typing = applyKeys(text, p.typing, accepted);
    if (accepted !== keys) p.conn?.send({ t: 'resync', typing: p.typing });

    if (isFinished(text, p.typing)) {
      p.finishedAtMs = t - this.raceStartedAt;
      p.place = ++this.finishCount;
      p.samples.push(Math.round(this.wpmOf(p)));
      this.broadcastSnapshot();
      this.checkRaceEnd();
    }
  }

  // ---------------- Flujo de la partida ----------------

  private get text(): TextInfo | undefined {
    return TEXTS[this.textIndex];
  }

  private connectedPlayers(): Player[] {
    return [...this.players.values()].filter((p) => p.conn !== null);
  }

  private checkStart(): void {
    if (this.phase !== 'lobby' && this.phase !== 'results') return;
    const connected = this.connectedPlayers();
    if (connected.length === 0 || !connected.every((p) => p.ready)) return;
    this.startCountdown();
  }

  private startCountdown(): void {
    this.phase = 'countdown';
    this.results = null;
    this.textIndex = pickText(this.recentTexts);
    this.recentTexts = [...this.recentTexts, this.textIndex].slice(-Math.floor(TEXTS.length / 2));
    const len = this.text!.text.length;
    // Tiempo límite generoso: ~20 PPM para terminar, entre 1 y 4 minutos
    this.timeLimitMs = Math.min(240_000, Math.max(60_000, len * 600));

    for (const p of this.players.values()) {
      p.inRace = p.conn !== null && p.ready;
      p.ready = false;
      p.typing = initialTyping();
      p.finishedAtMs = null;
      p.place = null;
      p.samples = [];
      p.tokens = KEY_BURST;
    }
    this.finishCount = 0;
    this.countdownEndsAt = this.now() + COUNTDOWN_MS;
    this.broadcastSnapshot();
    this.countdownTimer = setTimeout(() => this.startRace(), COUNTDOWN_MS);
  }

  private startRace(): void {
    this.countdownTimer = null;
    this.phase = 'race';
    this.raceStartedAt = this.now();
    this.lastSampleAt = this.raceStartedAt;
    for (const p of this.players.values()) p.tokensAt = this.raceStartedAt;
    this.broadcastSnapshot();
    this.tickTimer = setInterval(() => this.tick(), TICK_MS);
  }

  private tick(): void {
    if (this.phase !== 'race') return;
    const t = this.now();
    const elapsed = t - this.raceStartedAt;

    if (t - this.lastSampleAt >= 1000) {
      this.lastSampleAt += 1000;
      for (const p of this.players.values()) {
        if (p.inRace && p.finishedAtMs === null) p.samples.push(Math.round(this.wpmOf(p)));
      }
    }

    this.broadcast({ t: 'progress', elapsedMs: elapsed, progress: this.progress() });
    if (elapsed >= this.timeLimitMs) this.endRace();
  }

  private checkRaceEnd(): void {
    if (this.phase === 'countdown') {
      // Si se van todos durante la cuenta atrás, volver al lobby
      if (!this.racers().some((p) => p.conn !== null)) this.backToLobby();
      return;
    }
    if (this.phase !== 'race') return;
    const stillRacing = this.racers().filter((p) => p.conn !== null && p.finishedAtMs === null);
    if (stillRacing.length === 0) this.endRace();
  }

  private racers(): Player[] {
    return [...this.players.values()].filter((p) => p.inRace);
  }

  private endRace(): void {
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = null;
    this.phase = 'results';

    this.results = this.racers()
      .map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        place: p.place,
        wpm: Math.round(this.wpmOf(p)),
        acc: computeAccuracy(p.typing),
        timeMs: p.finishedAtMs,
        pos: correctPrefix(this.text!.text, p.typing.typed),
        samples: p.samples,
      }))
      .sort((a, b) => {
        if (a.place !== null && b.place !== null) return a.place - b.place;
        if (a.place !== null) return -1;
        if (b.place !== null) return 1;
        return b.pos - a.pos;
      });

    this.broadcastSnapshot();
  }

  private backToLobby(): void {
    if (this.countdownTimer) clearTimeout(this.countdownTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.countdownTimer = this.tickTimer = null;
    this.phase = 'lobby';
    for (const p of this.players.values()) p.inRace = false;
    this.broadcastSnapshot();
  }

  /** Detiene temporizadores (al borrar la sala). */
  dispose(): void {
    if (this.countdownTimer) clearTimeout(this.countdownTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
  }

  // ---------------- Estado y envío ----------------

  private wpmOf(p: Player): number {
    const elapsed = p.finishedAtMs ?? this.now() - this.raceStartedAt;
    return computeWpm(correctPrefix(this.text!.text, p.typing.typed), elapsed);
  }

  private progress(): PlayerProgress[] {
    const text = this.text!.text;
    return this.racers().map((p) => ({
      id: p.id,
      pos: correctPrefix(text, p.typing.typed),
      wpm: Math.round(this.wpmOf(p)),
      acc: computeAccuracy(p.typing),
      place: p.place,
    }));
  }

  snapshot(): RoomSnapshot {
    const players: PlayerInfo[] = [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      ready: p.ready,
      connected: p.conn !== null,
      inRace: p.inRace,
    }));
    const snap: RoomSnapshot = { code: this.code, phase: this.phase, players };
    if (this.phase !== 'lobby') snap.text = this.text;
    if (this.phase === 'countdown') snap.countdownMs = Math.max(0, this.countdownEndsAt - this.now());
    if (this.phase === 'race') {
      snap.elapsedMs = this.now() - this.raceStartedAt;
      snap.timeLimitMs = this.timeLimitMs;
      snap.progress = this.progress();
    }
    if (this.phase === 'results' && this.results) snap.results = this.results;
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
