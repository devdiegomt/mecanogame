/**
 * Reglas del modo Batalla compartidas entre cliente y servidor.
 *
 * El servidor es quien añade palabras y ataques a las columnas; el cliente
 * aplica las mismas reglas de escritura para predecir al instante el
 * resultado de cada tecla.
 */

import { KEY_BACKSPACE, KEY_DELETE_WORD, normalizeChar } from './typing.ts';

/** Palabras máximas en la columna. Una más y quedas eliminado. */
export const STACK_CAPACITY = 12;
export const INITIAL_STACK = 3;
/** Caracteres erróneos permitidos después del primer fallo en una palabra. */
export const MAX_WORD_OVERFLOW = 6;
/** Tiempo que tarda en llegar un ataque (margen para anularlo). */
export const ATTACK_DELAY_MS = 1500;
/** Límite de seguridad de una batalla. */
export const BATTLE_MAX_MS = 5 * 60_000;

export interface BattleWord {
  w: string;
  /** Identificador único en la partida (para animar sólo las palabras nuevas). */
  i: number;
  /** Palabra basura enviada por un rival. */
  g?: 1;
}

export interface BattleTyping {
  stack: BattleWord[];
  typed: string;
  /** Palabras seguidas completadas sin errores. */
  combo: number;
  /** Ha habido un error en la palabra actual. */
  wordErr: boolean;
  keystrokes: number;
  errors: number;
}

export interface ClearEvent {
  word: BattleWord;
  clean: boolean;
  /** Combo tras completar la palabra. */
  combo: number;
}

export function initialBattleTyping(stack: BattleWord[] = []): BattleTyping {
  return { stack, typed: '', combo: 0, wordErr: false, keystrokes: 0, errors: 0 };
}

/** Palabras basura que manda un combo (0 si no toca atacar). */
export function attackFor(combo: number): number {
  return combo > 0 && combo % 3 === 0 ? Math.min(3, combo / 3) : 0;
}

/** Milisegundos entre palabras nuevas: empieza tranquilo y se acelera. */
export function spawnInterval(elapsedMs: number): number {
  return Math.max(650, 2200 - (elapsedMs / 1000) * 12);
}

/**
 * Aplica teclas a la columna. Una palabra se completa en cuanto lo escrito
 * coincide con ella; los espacios se ignoran para no penalizar la costumbre.
 */
export function applyBattleKeys(state: BattleTyping, keys: string): { state: BattleTyping; cleared: ClearEvent[] } {
  let { stack, typed, combo, wordErr, keystrokes, errors } = state;
  const cleared: ClearEvent[] = [];

  for (const raw of keys.normalize('NFC')) {
    if (raw === KEY_BACKSPACE) {
      typed = typed.slice(0, -1);
      continue;
    }
    if (raw === KEY_DELETE_WORD) {
      typed = '';
      continue;
    }
    const ch = normalizeChar(raw);
    if (ch === ' ' || ch.charCodeAt(0) < 32) continue;

    const word = stack[0];
    if (!word) continue;

    const correctSoFar = word.w.startsWith(typed);
    if (!correctSoFar && typed.length >= word.w.length + MAX_WORD_OVERFLOW) continue;

    keystrokes++;
    if (!correctSoFar || word.w[typed.length] !== ch) {
      errors++;
      wordErr = true;
      combo = 0;
    }
    typed += ch;

    if (typed === word.w) {
      if (!wordErr) combo++;
      cleared.push({ word, clean: !wordErr, combo });
      stack = stack.slice(1);
      typed = '';
      wordErr = false;
    }
  }

  return { state: { stack, typed, combo, wordErr, keystrokes, errors }, cleared };
}
