/** Mensajes intercambiados por WebSocket entre cliente y servidor. */

import type { BattleWord } from './battle.ts';
import type { TypingState } from './typing.ts';

export const MAX_PLAYERS = 8;
export const MAX_NAME_LENGTH = 16;
export const ROOM_CODE_LENGTH = 4;
export const COUNTDOWN_MS = 3000;

export type Phase = 'lobby' | 'countdown' | 'playing' | 'results';
export type GameMode = 'race' | 'battle' | 'knockout' | 'sudden' | 'relay' | 'blind';
export const GAME_MODES: GameMode[] = ['race', 'battle', 'knockout', 'sudden', 'relay', 'blind'];
/** Colas de emparejamiento: un modo concreto o "variado" (cambia en cada partida). */
export type QueueId = 'race' | 'battle' | 'mix';
export const QUEUES: QueueId[] = ['race', 'battle', 'mix'];
/** Modos que usan la pantalla y las reglas de la carrera. */
export const RACE_LIKE: GameMode[] = ['race', 'sudden', 'blind'];

export interface PlayerInfo {
  id: string;
  name: string;
  /** Índice de color (0..MAX_PLAYERS-1). */
  color: number;
  ready: boolean;
  connected: boolean;
  /** Participa en la partida actual (false = se unió a mitad y está mirando). */
  inGame: boolean;
}

// ---------- Carrera ----------

export interface PlayerProgress {
  id: string;
  /** Caracteres correctos escritos. */
  pos: number;
  wpm: number;
  acc: number;
  /** Puesto de llegada (1 = primero) o null si no ha terminado. */
  place: number | null;
  /** Muerte súbita: eliminado por un error. */
  dead?: boolean;
}

export interface RaceResult {
  id: string;
  name: string;
  color: number;
  place: number | null;
  wpm: number;
  acc: number;
  /** Tiempo en terminar (ms) o null si no terminó. */
  timeMs: number | null;
  pos: number;
  /** PPM medidos cada segundo, para la gráfica. */
  samples: number[];
  /** Muerte súbita: eliminado por un error. */
  dead?: boolean;
}

export interface TextInfo {
  text: string;
  source?: string;
}

// ---------- Batalla ----------

export interface BattlePlayerState {
  id: string;
  /** Palabras en la columna; la primera es la que hay que escribir. */
  stack: BattleWord[];
  typed: string;
  combo: number;
  wordErr: boolean;
  /** Palabras basura que están a punto de llegar. */
  pending: number;
  alive: boolean;
  place: number | null;
  /** Último número de secuencia de teclas procesado (para la predicción del cliente). */
  ack: number;
}

export interface BattleSnapshot {
  elapsedMs: number;
  players: BattlePlayerState[];
}

export interface BattleResult {
  id: string;
  name: string;
  color: number;
  place: number | null;
  survivedMs: number;
  words: number;
  wpm: number;
  acc: number;
  /** Palabras basura enviadas a rivales. */
  attacks: number;
  maxCombo: number;
  /** Palabras en la columna cada segundo, para la gráfica. */
  samples: number[];
}

// ---------- Sala ----------

// ---------- Eliminatoria ----------

export interface KnockoutPlayerState {
  id: string;
  /** Caracteres correctos en la frase de esta ronda. */
  pos: number;
  finished: boolean;
  alive: boolean;
  place: number | null;
}

export interface KnockoutSnapshot {
  round: number;
  phrase: string;
  /** Milisegundos que quedan de ronda (0 en la pausa). */
  roundLeftMs: number;
  roundLimitMs: number;
  /** Pausa entre rondas: milisegundos que quedan, o null si se está jugando. */
  intermissionMs: number | null;
  /** Eliminados en la última ronda. */
  lastOut: string[];
  players: KnockoutPlayerState[];
}

export interface KnockoutResult {
  id: string;
  name: string;
  color: number;
  place: number | null;
  /** Rondas superadas. */
  rounds: number;
  wpm: number;
  acc: number;
  /** PPM de cada ronda superada, para la gráfica. */
  samples: number[];
}

// ---------- Relevos ----------

export const TEAM_NAMES = ['Rojo', 'Azul'];

export interface RelayTeamState {
  id: number;
  members: string[];
  /** Tramo actual (0..segments.length-2). */
  segment: number;
  /** Lo escrito en el tramo actual. */
  typed: string;
  /** Caracteres correctos en total. */
  pos: number;
  /** Quién tiene el turno. */
  active: string | null;
  finishedAtMs: number | null;
  place: number | null;
}

export interface RelaySnapshot {
  text: string;
  /** Inicio de cada tramo, más el final del texto. */
  segments: number[];
  teams: RelayTeamState[];
  elapsedMs: number;
  timeLimitMs: number;
}

export interface RelayResult {
  id: string;
  name: string;
  color: number;
  team: number;
  /** Puesto del equipo (los compañeros empatan). */
  rank: number;
  chars: number;
  wpm: number;
  acc: number;
  teamTimeMs: number | null;
}

// ---------- Ranking ----------

export const INITIAL_RATING = 1000;

export interface RatingChange {
  before: number;
  after: number;
}

export interface ModeStats {
  rating: number;
  games: number;
  wins: number;
  bestWpm: number;
}

export interface LeaderboardEntry extends ModeStats {
  id: string;
  name: string;
}

export interface ProfileCredentials {
  id: string;
  secret: string;
}

// ---------- Sala ----------

export interface RoomSnapshot {
  code: string;
  phase: Phase;
  mode: GameMode;
  /** Sala pública (emparejamiento): sin "listo", empieza sola. */
  public: boolean;
  /** Cola de emparejamiento de la sala pública. */
  queue?: QueueId;
  players: PlayerInfo[];
  /** Sala pública: milisegundos para que empiece la partida. */
  autoStartMs?: number;
  /** Sala pública: milisegundos para volver a la sala tras los resultados. */
  backToLobbyMs?: number;
  /** Cambios de puntuación de la última partida, por id de jugador. */
  ratings?: Record<string, RatingChange>;
  /** Milisegundos que faltan para empezar (en countdown). */
  countdownMs?: number;

  // Carrera
  /** Texto de la carrera (en countdown, playing y results). */
  text?: TextInfo;
  /** Milisegundos desde el inicio de la carrera (en playing). */
  elapsedMs?: number;
  timeLimitMs?: number;
  progress?: PlayerProgress[];
  results?: RaceResult[];

  // Batalla
  battle?: BattleSnapshot;
  battleResults?: BattleResult[];

  // Eliminatoria
  knockout?: KnockoutSnapshot;
  knockoutResults?: KnockoutResult[];

  // Relevos
  relay?: RelaySnapshot;
  relayResults?: RelayResult[];
}

// ---------- Cliente -> Servidor ----------

export type ClientMessage =
  /**
   * Crear sala privada (sin `room` ni `quick`), unirse/reconectar (`room`)
   * o buscar partida pública (`quick`).
   */
  | { t: 'hello'; name: string; room?: string; playerId?: string; quick?: QueueId; profile?: ProfileCredentials }
  | { t: 'ready'; ready: boolean }
  | { t: 'mode'; mode: GameMode }
  /**
   * Teclas pulsadas (ver KEY_BACKSPACE / KEY_DELETE_WORD), con número de secuencia
   * y, en modos por rondas o tramos, la ronda/tramo al que van dirigidas.
   */
  | { t: 'keys'; k: string; s?: number; r?: number }
  | { t: 'leave' };

// ---------- Servidor -> Cliente ----------

export type ErrorCode = 'room_not_found' | 'room_full' | 'bad_name' | 'bad_message';

export type ServerMessage =
  | { t: 'joined'; you: string; code: string }
  /** Perfil anónimo nuevo: el cliente debe guardarlo. */
  | { t: 'profile'; profile: ProfileCredentials }
  | { t: 'room'; room: RoomSnapshot }
  | { t: 'progress'; elapsedMs: number; progress: PlayerProgress[] }
  /** El servidor corrige el estado de escritura del cliente (reconexión, teclas descartadas). */
  | { t: 'resync'; typing: TypingState }
  | { t: 'battle'; state: BattleSnapshot }
  | { t: 'knockout'; state: KnockoutSnapshot }
  | { t: 'relay'; state: RelaySnapshot }
  /** Un jugador ha atacado a otro. `canceled` = palabras que anuló de su propia cola. */
  | { t: 'attack'; from: string; to: string | null; count: number; canceled: number }
  | { t: 'error'; code: ErrorCode; msg: string };

export function sanitizeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (name.length === 0) return null;
  return [...name].slice(0, MAX_NAME_LENGTH).join('');
}

export function normalizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z]/g, '').slice(0, ROOM_CODE_LENGTH);
}
