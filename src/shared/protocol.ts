/** Mensajes intercambiados por WebSocket entre cliente y servidor. */

import type { TypingState } from './typing.ts';

export const MAX_PLAYERS = 8;
export const MAX_NAME_LENGTH = 16;
export const ROOM_CODE_LENGTH = 4;
export const COUNTDOWN_MS = 3000;

export type Phase = 'lobby' | 'countdown' | 'race' | 'results';

export interface PlayerInfo {
  id: string;
  name: string;
  /** Índice de color (0..MAX_PLAYERS-1). */
  color: number;
  ready: boolean;
  connected: boolean;
  /** Participa en la carrera actual (false = se unió a mitad y está mirando). */
  inRace: boolean;
}

export interface PlayerProgress {
  id: string;
  /** Caracteres correctos escritos. */
  pos: number;
  wpm: number;
  acc: number;
  /** Puesto de llegada (1 = primero) o null si no ha terminado. */
  place: number | null;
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
}

export interface TextInfo {
  text: string;
  source?: string;
}

export interface RoomSnapshot {
  code: string;
  phase: Phase;
  players: PlayerInfo[];
  /** Texto de la carrera (en countdown, race y results). */
  text?: TextInfo;
  /** Milisegundos que faltan para empezar (en countdown). */
  countdownMs?: number;
  /** Milisegundos desde el inicio de la carrera (en race). */
  elapsedMs?: number;
  timeLimitMs?: number;
  progress?: PlayerProgress[];
  results?: RaceResult[];
}

// ---------- Cliente -> Servidor ----------

export type ClientMessage =
  /** Crear sala (sin `room`) o unirse/reconectar (con `room`). */
  | { t: 'hello'; name: string; room?: string; playerId?: string }
  | { t: 'ready'; ready: boolean }
  /** Teclas pulsadas (ver KEY_BACKSPACE / KEY_DELETE_WORD). */
  | { t: 'keys'; k: string }
  | { t: 'leave' };

// ---------- Servidor -> Cliente ----------

export type ErrorCode = 'room_not_found' | 'room_full' | 'bad_name' | 'bad_message';

export type ServerMessage =
  | { t: 'joined'; you: string; code: string }
  | { t: 'room'; room: RoomSnapshot }
  | { t: 'progress'; elapsedMs: number; progress: PlayerProgress[] }
  /** El servidor corrige el estado de escritura del cliente (reconexión, teclas descartadas). */
  | { t: 'resync'; typing: TypingState }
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
