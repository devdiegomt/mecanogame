import { randomBytes, randomInt } from 'node:crypto';
import {
  COUNTDOWN_MS,
  GAME_MODES,
  MAX_PLAYERS,
  COOP_MODES,
  type QueueId,
  ROOM_CODE_LENGTH,
  type GameMode,
  type PlayerInfo,
  type Phase,
  type RatingChange,
  type RoomSnapshot,
  type ServerMessage,
} from '../shared/protocol.ts';
import { AnagramGame } from './anagram-game.ts';
import { BattleGame } from './battle-game.ts';
import { BossGame } from './boss-game.ts';
import { ConquestGame } from './conquest-game.ts';
import { DefenseGame } from './defense-game.ts';
import { DictationGame } from './dictation-game.ts';
import { MemoryGame } from './memory-game.ts';
import { ReflexGame } from './reflex-game.ts';
import { PotatoGame } from './potato-game.ts';
import { KnockoutGame } from './knockout-game.ts';
import { RelayGame } from './relay-game.ts';
import type { Game, GameHost, GameResults } from './game.ts';
import { RaceGame } from './race-game.ts';
import type { Standing, Store } from './store.ts';
import { TEXTS, pickText } from './texts.ts';
import { obstacleText } from './words.ts';

/** Algo a lo que se le pueden mandar mensajes (un WebSocket, o un doble en los tests). */
export interface Connection {
  send(msg: ServerMessage): void;
}

const TICK_MS = 100;
/** Tiempo que se guarda el sitio a un jugador desconectado. */
export const RECONNECT_GRACE_MS = 45_000;
/** En salas públicas no se espera tanto a quien se desconecta. */
export const PUBLIC_GRACE_MS = 15_000;
/** Sala pública: espera para empezar con 2-3 jugadores, con 4 o más, y tras los resultados. */
export const PUBLIC_WAIT_MS = 15_000;
export const PUBLIC_WAIT_CROWD_MS = 5_000;
export const PUBLIC_RESULTS_MS = 12_000;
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
  /** Perfil del ranking (null = sin perfil, no puntúa). */
  profileId: string | null;
  tokens: number;
  tokensAt: number;
}

export interface RoomOptions {
  /** Sala de emparejamiento: modo fijo, sin "listo", empieza sola. */
  public?: boolean;
  /** Cola de emparejamiento (en "mix" el modo cambia en cada partida). */
  queue?: QueueId;
  mode?: GameMode;
  store?: Store | null;
  now?: () => number;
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
  private autoTimer: NodeJS.Timeout | null = null;
  private autoStartAt: number | null = null;
  private lobbyAt: number | null = null;
  private ratings: Record<string, RatingChange> | null = null;
  /** Uno contra todos: cuántas veces ha sido jefe cada jugador (para rotar). */
  private bossCounts = new Map<string, number>();
  private readonly host: GameHost;
  private readonly now: () => number;
  private readonly store: Store | null;
  readonly isPublic: boolean;
  readonly queue: QueueId | null;

  constructor(code: string, opts: RoomOptions = {}) {
    this.code = code;
    this.now = opts.now ?? Date.now;
    this.store = opts.store ?? null;
    this.isPublic = opts.public ?? false;
    this.queue = this.isPublic ? (opts.queue ?? (opts.mode === 'battle' ? 'battle' : 'race')) : null;
    if (opts.mode) this.mode = opts.mode;
    else if (this.queue === 'mix') this.mode = randomMode();
    else if (this.queue) this.mode = this.queue;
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

  get gameMode(): GameMode {
    return this.mode;
  }

  /** ¿Puede entrar gente nueva por emparejamiento? */
  get joinable(): boolean {
    return this.isPublic && !this.isFull && (this.phase === 'lobby' || this.phase === 'results');
  }

  get connectedCount(): number {
    return this.connectedPlayers().length;
  }

  has(playerId: string): boolean {
    return this.players.has(playerId);
  }

  /** Añade un jugador nuevo. Devuelve su id. */
  addPlayer(name: string, conn: Connection, profileId: string | null = null): string {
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
      profileId,
      tokens: KEY_BURST,
      tokensAt: this.now(),
    });
    conn.send({ t: 'joined', you: id, code: this.code });
    this.updateAutoStart();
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
    this.updateAutoStart();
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
    this.updateAutoStart();
    this.broadcastSnapshot();
    this.checkStart();
    this.checkGameEnd();
  }

  removePlayer(playerId: string): void {
    if (!this.players.delete(playerId)) return;
    this.updateAutoStart();
    this.broadcastSnapshot();
    this.checkStart();
    this.checkGameEnd();
  }

  /** Elimina a los desconectados que superan el tiempo de gracia. */
  sweep(): void {
    const t = this.now();
    const grace = this.isPublic ? PUBLIC_GRACE_MS : RECONNECT_GRACE_MS;
    for (const p of [...this.players.values()]) {
      if (p.disconnectedAt !== null && t - p.disconnectedAt > grace) {
        this.removePlayer(p.id);
      }
    }
  }

  setReady(playerId: string, ready: boolean): void {
    const p = this.players.get(playerId);
    if (!p || !this.inLobby || this.isPublic) return;
    p.ready = ready;
    this.broadcastSnapshot();
    this.checkStart();
  }

  setMode(playerId: string, mode: GameMode): void {
    if (this.isPublic || !this.players.has(playerId) || !this.inLobby) return;
    // Con el mismo modo sólo tiene efecto desde resultados: volver al lobby para elegir
    if (!GAME_MODES.includes(mode) || (mode === this.mode && this.phase !== 'results')) return;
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

  handleKeys(playerId: string, keys: string, seq: number, round?: number): void {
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

    this.game.handleKeys(playerId, accepted.join(''), {
      seq,
      round: Number.isInteger(round) ? round : undefined,
      truncated: accepted.length !== chars.length,
    });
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
    if (!this.inLobby || this.isPublic) return;
    const connected = this.connectedPlayers();
    if (connected.length === 0 || !connected.every((p) => p.ready)) return;
    this.startCountdown();
  }

  /**
   * Salas públicas: con 2 o más jugadores conectados empieza una cuenta atrás
   * (más corta si hay mucha gente, inmediata si la sala está llena).
   */
  private updateAutoStart(): void {
    if (!this.isPublic || this.phase !== 'lobby') return this.clearAutoStart();
    const n = this.connectedPlayers().length;
    if (n < 2) return this.clearAutoStart();

    const t = this.now();
    let target = this.autoStartAt ?? t + PUBLIC_WAIT_MS;
    if (n >= 4) target = Math.min(target, t + PUBLIC_WAIT_CROWD_MS);
    if (n >= MAX_PLAYERS) target = t;
    if (target === this.autoStartAt) return;

    this.clearAutoStart();
    this.autoStartAt = target;
    this.autoTimer = setTimeout(() => {
      this.autoTimer = null;
      this.autoStartAt = null;
      if (this.phase !== 'lobby') return;
      const connected = this.connectedPlayers();
      if (connected.length < 2) return;
      for (const p of connected) p.ready = true;
      this.startCountdown();
    }, target - t);
  }

  private clearAutoStart(): void {
    if (this.autoTimer) clearTimeout(this.autoTimer);
    this.autoTimer = null;
    this.autoStartAt = null;
  }

  private startCountdown(): void {
    this.clearAutoStart();
    this.phase = 'countdown';
    this.results = null;
    this.ratings = null;

    const participants: { id: string; name: string; color: number }[] = [];
    for (const p of this.players.values()) {
      p.inGame = p.conn !== null && p.ready;
      p.ready = false;
      p.tokens = KEY_BURST;
      if (p.inGame) participants.push({ id: p.id, name: p.name, color: p.color });
    }

    const nextText = () => {
      const textIndex = pickText(this.recentTexts);
      this.recentTexts = [...this.recentTexts, textIndex].slice(-Math.floor(TEXTS.length / 2));
      return textIndex;
    };
    switch (this.mode) {
      case 'battle':
        this.game = new BattleGame(this.host, participants);
        break;
      case 'knockout':
        this.game = new KnockoutGame(this.host, participants);
        break;
      case 'relay':
        this.game = new RelayGame(this.host, participants, nextText());
        break;
      case 'reflex':
        this.game = new ReflexGame(this.host, participants);
        break;
      case 'memory':
        this.game = new MemoryGame(this.host, participants);
        break;
      case 'dictation':
        this.game = new DictationGame(this.host, participants);
        break;
      case 'obstacle':
        this.game = new RaceGame(this.host, participants, { text: obstacleText() }, 'obstacle');
        break;
      case 'conquest':
        this.game = new ConquestGame(this.host, participants);
        break;
      case 'anagram':
        this.game = new AnagramGame(this.host, participants);
        break;
      case 'potato':
        this.game = new PotatoGame(this.host, participants);
        break;
      case 'defense':
        this.game = new DefenseGame(this.host, participants);
        break;
      case 'boss':
        this.game = new BossGame(this.host, participants, this.chooseBoss(participants.map((p) => p.id)));
        break;
      default:
        this.game = new RaceGame(this.host, participants, TEXTS[nextText()]!, this.mode);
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
    try {
      this.game.tick();
      this.checkGameEnd();
    } catch (err) {
      // Si un modo falla, se cierra esa partida sin afectar al resto de salas
      console.error(`Error en la partida de la sala ${this.code} (${this.mode})`, err);
      this.backToLobby();
    }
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
    this.ratings = this.applyRatings(this.results);
    if (this.isPublic) {
      this.lobbyAt = this.now() + PUBLIC_RESULTS_MS;
      this.countdownTimer = setTimeout(() => this.backToLobby(), PUBLIC_RESULTS_MS);
    }
    this.broadcastSnapshot();
  }

  /** Actualiza el ranking si la partida es clasificatoria (2+ perfiles distintos). */
  /** Uno contra todos: es jefe quien menos veces lo ha sido; a igualdad, el de más puntos. */
  private chooseBoss(ids: string[]): string | null {
    if (ids.length < 2) return null;
    const rating = (id: string) => {
      const profile = this.players.get(id)?.profileId;
      return profile && this.store ? this.store.stats(profile, 'boss').rating : 0;
    };
    const sorted = [...ids].sort(
      (a, b) =>
        (this.bossCounts.get(a) ?? 0) - (this.bossCounts.get(b) ?? 0) || rating(b) - rating(a) || Math.random() - 0.5,
    );
    const boss = sorted[0]!;
    this.bossCounts.set(boss, (this.bossCounts.get(boss) ?? 0) + 1);
    return boss;
  }

  private applyRatings(results: GameResults): Record<string, RatingChange> | null {
    if (!this.store) return null;
    // Cooperativo: no hay rivales; se guarda el récord (la oleada alcanzada)
    if (COOP_MODES.includes(this.mode)) {
      const wave = this.game instanceof DefenseGame ? this.game.reachedWave : 0;
      const profiles = new Set<string>();
      for (const r of results.scoreResults ?? []) {
        const profileId = this.players.get(r.id)?.profileId;
        if (profileId && !profiles.has(profileId)) {
          profiles.add(profileId);
          try {
            this.store.recordBest(this.mode, profileId, wave, r.wpm);
          } catch (err) {
            console.error('No se pudo guardar el récord', err);
          }
        }
      }
      return null;
    }
    const ordered: { id: string; wpm: number; rank?: number }[] =
      results.results ??
      results.battleResults ??
      results.knockoutResults ??
      results.relayResults ??
      results.scoreResults ??
      [];
    const standings: (Standing & { playerId: string })[] = [];
    ordered.forEach((r, i) => {
      const profileId = this.players.get(r.id)?.profileId;
      if (profileId) standings.push({ playerId: r.id, profileId, wpm: r.wpm, rank: r.rank ?? i + 1 });
    });
    // Relevos con un solo equipo: no hay rival, no puntúa
    if (standings.length > 0 && standings.every((s) => s.rank === standings[0]!.rank)) return null;
    // Varias pestañas con el mismo perfil: no puntúa (evita sumar puntos contra uno mismo)
    if (standings.length < 2 || new Set(standings.map((s) => s.profileId)).size !== standings.length) return null;

    try {
      const changes = this.store.recordMatch(this.mode, standings);
      const byPlayer: Record<string, RatingChange> = {};
      for (const s of standings) {
        const c = changes.get(s.profileId);
        if (c) byPlayer[s.playerId] = c;
      }
      return byPlayer;
    } catch (err) {
      console.error('No se pudo guardar la partida en el ranking', err);
      return null;
    }
  }

  private backToLobby(): void {
    this.dispose();
    this.countdownTimer = this.tickTimer = null;
    this.phase = 'lobby';
    this.game = null;
    this.results = null;
    this.ratings = null;
    this.lobbyAt = null;
    for (const p of this.players.values()) {
      p.inGame = false;
      p.ready = false;
    }
    // Cola "variado": otro modo para la siguiente partida
    if (this.queue === 'mix') this.mode = randomMode(this.mode);
    this.updateAutoStart();
    this.broadcastSnapshot();
  }

  /** Detiene temporizadores (al borrar la sala). */
  dispose(): void {
    if (this.countdownTimer) clearTimeout(this.countdownTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.clearAutoStart();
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
    const snap: RoomSnapshot = { code: this.code, phase: this.phase, mode: this.mode, public: this.isPublic, players };
    if (this.queue) snap.queue = this.queue;
    if (this.autoStartAt !== null) snap.autoStartMs = Math.max(0, this.autoStartAt - this.now());
    if (this.game && this.phase !== 'lobby') Object.assign(snap, this.game.snapshot(this.phase === 'playing'));
    if (this.phase === 'countdown') snap.countdownMs = Math.max(0, this.countdownEndsAt - this.now());
    if (this.phase === 'results' && this.results) {
      // En resultados no hace falta el estado de la partida, sólo los resultados
      delete snap.progress;
      delete snap.battle;
      delete snap.knockout;
      delete snap.relay;
      delete snap.conquest;
      delete snap.anagram;
      delete snap.potato;
      delete snap.defense;
      delete snap.bossFight;
      delete snap.reflex;
      delete snap.memory;
      delete snap.dictation;
      Object.assign(snap, this.results);
      if (this.ratings) snap.ratings = this.ratings;
      if (this.lobbyAt !== null) snap.backToLobbyMs = Math.max(0, this.lobbyAt - this.now());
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

/** Un modo al azar (distinto de `not` si se indica). */
function randomMode(not?: GameMode): GameMode {
  const pool = GAME_MODES.filter((m) => m !== not);
  return pool[Math.floor(Math.random() * pool.length)]!;
}

// Sin letras que se confunden (I, O) para que el código sea fácil de dictar
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * Gestiona todas las salas. Más adelante aquí encajará el emparejamiento
 * público (buscar una sala abierta en vez de crear una privada).
 */
export class RoomManager {
  private rooms = new Map<string, Room>();

  constructor(private readonly store: Store | null = null) {}

  create(opts: { public?: boolean; mode?: GameMode; queue?: QueueId } = {}): Room {
    let code: string;
    do {
      code = Array.from({ length: ROOM_CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    } while (this.rooms.has(code));
    const room = new Room(code, { ...opts, store: this.store });
    this.rooms.set(code, room);
    return room;
  }

  /** Emparejamiento: la sala pública abierta con más gente de esa cola, o una nueva. */
  findPublic(queue: QueueId): Room {
    let best: Room | null = null;
    for (const room of this.rooms.values()) {
      if (!room.joinable || room.queue !== queue || room.connectedCount === 0) continue;
      if (!best || room.connectedCount > best.connectedCount) best = room;
    }
    return best ?? this.create({ public: true, queue });
  }

  /** Jugadores conectados en salas públicas esperando, por cola (para mostrarlo en el inicio). */
  waiting(): Record<QueueId, number> {
    const out: Record<QueueId, number> = { race: 0, battle: 0, mix: 0 };
    for (const room of this.rooms.values()) if (room.joinable && room.queue) out[room.queue] += room.connectedCount;
    return out;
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
