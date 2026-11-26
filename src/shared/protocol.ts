/** Mensajes intercambiados por WebSocket entre cliente y servidor. */

import type { BattleWord } from './battle.ts';
import type { TypingState } from './typing.ts';

export const MAX_PLAYERS = 8;
export const MAX_NAME_LENGTH = 16;
export const ROOM_CODE_LENGTH = 4;
export const COUNTDOWN_MS = 3000;

export type Phase = 'lobby' | 'countdown' | 'playing' | 'results';
export type GameMode =
  | 'race'
  | 'battle'
  | 'knockout'
  | 'sudden'
  | 'relay'
  | 'blind'
  | 'conquest'
  | 'anagram'
  | 'potato'
  | 'defense'
  | 'boss'
  | 'reflex'
  | 'memory'
  | 'dictation'
  | 'obstacle';
export const GAME_MODES: GameMode[] = [
  'race',
  'battle',
  'knockout',
  'sudden',
  'relay',
  'blind',
  'conquest',
  'anagram',
  'potato',
  'defense',
  'boss',
  'reflex',
  'memory',
  'dictation',
  'obstacle',
];
/** Modos cooperativos: no puntúan en el Elo, guardan récord. */
export const COOP_MODES: GameMode[] = ['defense'];
/** Colas de emparejamiento: un modo concreto o "variado" (cambia en cada partida). */
export type QueueId = 'race' | 'battle' | 'mix';
export const QUEUES: QueueId[] = ['race', 'battle', 'mix'];
/** Modos que usan la pantalla y las reglas de la carrera. */
export const RACE_LIKE: GameMode[] = ['race', 'sudden', 'blind', 'obstacle'];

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

// ---------- Juegos de palabras sueltas (Conquista, Anagramas, Defensa) ----------

/** Lo escrito por cada jugador en los juegos de "escribe una de estas palabras". */
export interface PickPlayerState {
  id: string;
  buffer: string;
  /** Último número de secuencia de teclas procesado (para la predicción del cliente). */
  ack: number;
}

// ---------- Conquista ----------

export const CONQUEST_SIZE = 4;

export interface ConquestCell {
  word: string;
  /** Dueño de la casilla (id de jugador) o null. */
  owner: string | null;
}

export interface ConquestSnapshot {
  cells: ConquestCell[];
  leftMs: number;
  durationMs: number;
  scores: Record<string, number>;
  players: PickPlayerState[];
}

// ---------- Anagramas ----------

export interface AnagramSnapshot {
  round: number;
  /** Letras desordenadas (en mayúsculas). */
  scrambled: string;
  /** Pista: primeras letras de la solución que ya se muestran. */
  hint: string;
  /** Solución (sólo al terminar la ronda). */
  answer: string | null;
  /** Quién acertó la última ronda (null = nadie). */
  winner: string | null;
  leftMs: number;
  /** Pausa entre rondas. */
  intermissionMs: number | null;
  target: number;
  scores: Record<string, number>;
  players: PickPlayerState[];
}

// ---------- Patata caliente ----------

export interface PotatoSnapshot {
  /** Quién tiene la bomba. */
  holder: string | null;
  phrase: string;
  typed: string;
  /** Número de pase (para que las teclas no se apliquen al siguiente). */
  pass: number;
  lives: Record<string, number>;
  maxLives: number;
  /** Orden de juego (sólo vivos). */
  order: string[];
  /** Pausa tras una explosión: quién explotó y ms que quedan. */
  boom: { victim: string; leftMs: number } | null;
  /** Segundos que lleva encendida la mecha (la duración total es secreta). */
  fuseMs: number;
  passes: Record<string, number>;
}

// ---------- Defensa cooperativa ----------

export interface DefenseWord {
  id: number;
  w: string;
  /** Carril (fila) 0..DEFENSE_LANES-1. */
  lane: number;
  /** Avance hacia la base: 0 = acaba de salir, 1 = llega. */
  progress: number;
  /** Avance por segundo. */
  speed: number;
}

export const DEFENSE_LANES = 6;

export interface DefenseSnapshot {
  wave: number;
  lives: number;
  maxLives: number;
  words: DefenseWord[];
  /** Pausa entre oleadas. */
  breakMs: number | null;
  /** Palabras destruidas por cada jugador. */
  kills: Record<string, number>;
  players: PickPlayerState[];
}

// ---------- Uno contra todos ----------

export interface BossFighter {
  id: string;
  hp: number;
  maxHp: number;
  /** Próximas palabras (la primera es la que hay que escribir). */
  queue: BattleWord[];
  typed: string;
  wordErr: boolean;
  ack: number;
  damage: number;
}

export interface BossSnapshot {
  /** Id del jefe, o "bot" si es el jefe automático. */
  boss: string;
  fighters: BossFighter[];
  /** A quién golpeará la próxima palabra del jefe. */
  target: string | null;
  leftMs: number;
  durationMs: number;
}

// ---------- Reflejos ----------

export interface ReflexSnapshot {
  round: number;
  /** Palabra que hay que escribir (null mientras se espera a que aparezca). */
  word: string | null;
  /** Ganador de la ronda que acaba de terminar. */
  winner: string | null;
  /** Tiempo de reacción del ganador (ms). */
  reactionMs: number | null;
  /** Pausa entre rondas. */
  pauseMs: number | null;
  target: number;
  scores: Record<string, number>;
  players: PickPlayerState[];
}

// ---------- Memoria y Dictado (escritura libre) ----------

export interface FreePlayerState {
  id: string;
  /** Lo escrito (sólo se envía al mostrar la solución). */
  text: string | null;
  length: number;
  submitted: boolean;
  /** Puntos de la última ronda (al mostrar la solución). */
  points: number | null;
}

export interface MemorySnapshot {
  round: number;
  rounds: number;
  phase: 'show' | 'type' | 'reveal';
  /** Palabras (sólo mientras se muestran y en la solución). */
  words: string[] | null;
  wordCount: number;
  leftMs: number;
  phaseMs: number;
  scores: Record<string, number>;
  players: FreePlayerState[];
}

export interface DictationSnapshot {
  round: number;
  rounds: number;
  phase: 'listen' | 'reveal';
  /** La frase (el cliente la lee en voz alta; se muestra en la solución). */
  phrase: string;
  leftMs: number;
  phaseMs: number;
  scores: Record<string, number>;
  players: FreePlayerState[];
}

// ---------- Resultados genéricos de los juegos nuevos ----------

export interface ScoreResult {
  id: string;
  name: string;
  color: number;
  place: number | null;
  /** Puesto para el ranking (iguales = empate). */
  rank: number;
  score: number;
  scoreLabel: string;
  wpm: number;
  acc: number;
  /** Dato extra para mostrar (p. ej. "👑 Jefe" o "❤️ 2"). */
  extra?: string;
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

  // Juegos nuevos
  conquest?: ConquestSnapshot;
  anagram?: AnagramSnapshot;
  potato?: PotatoSnapshot;
  defense?: DefenseSnapshot;
  bossFight?: BossSnapshot;
  reflex?: ReflexSnapshot;
  memory?: MemorySnapshot;
  dictation?: DictationSnapshot;
  scoreResults?: ScoreResult[];
  /** Título de los resultados (p. ej. "Oleada 7"), si el modo lo da. */
  resultTitle?: string;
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
  | { t: 'conquest'; state: ConquestSnapshot }
  | { t: 'anagram'; state: AnagramSnapshot }
  | { t: 'potato'; state: PotatoSnapshot }
  | { t: 'defense'; state: DefenseSnapshot }
  | { t: 'boss'; state: BossSnapshot }
  | { t: 'reflex'; state: ReflexSnapshot }
  | { t: 'memory'; state: MemorySnapshot }
  | { t: 'dictation'; state: DictationSnapshot }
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
