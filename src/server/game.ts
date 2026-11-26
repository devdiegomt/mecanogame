import type {
  BattleResult,
  GameMode,
  KnockoutResult,
  RaceResult,
  RelayResult,
  RoomSnapshot,
  ScoreResult,
  ServerMessage,
} from '../shared/protocol.ts';

/** Lo que la sala ofrece a un modo de juego. */
export interface GameHost {
  now(): number;
  send(playerId: string, msg: ServerMessage): void;
  broadcast(msg: ServerMessage): void;
  isConnected(playerId: string): boolean;
  /** Algo estructural ha cambiado (alguien terminó, fue eliminado…): reenviar la sala. */
  changed(): void;
}

export interface GameResults {
  results?: RaceResult[];
  battleResults?: BattleResult[];
  knockoutResults?: KnockoutResult[];
  relayResults?: RelayResult[];
  scoreResults?: ScoreResult[];
  resultTitle?: string;
}

export interface KeyMeta {
  /** Número de secuencia del cliente (predicción en Batalla). */
  seq: number;
  /** Ronda o tramo al que iban dirigidas las teclas, si el cliente lo indica. */
  round?: number;
  /** El limitador descartó parte de las teclas. */
  truncated: boolean;
}

/** Un modo de juego. La sala gestiona jugadores, lobby y cuenta atrás; el modo, la partida. */
export interface Game {
  readonly mode: GameMode;
  /** Empieza la partida (al terminar la cuenta atrás). */
  start(): void;
  /** Teclas ya filtradas por el limitador. */
  handleKeys(playerId: string, keys: string, meta: KeyMeta): void;
  /** Se llama cada 100 ms durante la partida. */
  tick(): void;
  /** ¿Ha terminado la partida? */
  isOver(): boolean;
  /** Un jugador vuelve a conectarse a mitad de partida. */
  reconnected(playerId: string): void;
  /** Campos de la sala propios del modo (en cuenta atrás y partida). */
  snapshot(playing: boolean): Partial<RoomSnapshot>;
  results(): GameResults;
}
