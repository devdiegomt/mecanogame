/**
 * Escritura libre (sin corrección mientras se escribe), para Memoria y Dictado:
 * se comprueba al final, comparando con lo que había que escribir.
 */

import { KEY_BACKSPACE, KEY_DELETE_WORD, KEY_SUBMIT, normalizeChar } from './typing.ts';

export interface FreeState {
  text: string;
  submitted: boolean;
  keystrokes: number;
}

export function initialFree(): FreeState {
  return { text: '', submitted: false, keystrokes: 0 };
}

export function applyFreeKeys(state: FreeState, keys: string, maxLen: number): FreeState {
  let { text, submitted, keystrokes } = state;
  if (submitted) return state;
  for (const raw of keys.normalize('NFC')) {
    if (raw === KEY_SUBMIT) {
      submitted = true;
      break;
    }
    if (raw === KEY_BACKSPACE) {
      text = text.slice(0, -1);
      continue;
    }
    if (raw === KEY_DELETE_WORD) {
      text = text.replace(/\S*\s*$/, '');
      continue;
    }
    const ch = normalizeChar(raw);
    if (ch.charCodeAt(0) < 32 || text.length >= maxLen) continue;
    // Sin espacios dobles ni al principio
    if (ch === ' ' && (text.length === 0 || text.endsWith(' '))) continue;
    text += ch;
    keystrokes++;
  }
  return { text, submitted, keystrokes };
}

/** Distancia de edición (inserciones, borrados y cambios). */
export function levenshtein(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[y.length]!;
}

/** Para el dictado: sin mayúsculas ni signos de puntuación; las tildes sí cuentan. */
export function normalizeDictation(s: string): string {
  return s
    .toLowerCase()
    .replace(/[¿?¡!.,;:"'()«»…-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parecido entre lo escrito y lo dictado: 1 = perfecto, 0 = nada que ver. */
export function dictationAccuracy(typed: string, phrase: string): number {
  const a = normalizeDictation(typed);
  const b = normalizeDictation(phrase);
  if (!b.length) return 1;
  return Math.max(0, 1 - levenshtein(a, b) / Math.max(a.length, b.length));
}

/** Compara palabra a palabra (para mostrar aciertos y fallos). */
export function compareWords(typed: string, expected: string[]): { word: string; got: string; ok: boolean }[] {
  const got = typed.trim().split(/\s+/).filter(Boolean);
  return expected.map((word, i) => ({ word, got: got[i] ?? '', ok: got[i] === word }));
}
