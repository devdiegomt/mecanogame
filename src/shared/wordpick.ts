/**
 * Motor común de "escribe una de estas palabras": Conquista, Anagramas y
 * Defensa. El jugador escribe libremente; en cuanto lo escrito coincide con
 * una de las palabras objetivo, se la lleva y el búfer se vacía.
 */

import { KEY_BACKSPACE, KEY_DELETE_WORD, normalizeChar } from './typing.ts';

/** Caracteres erróneos permitidos (lo escrito ya no encaja con ninguna palabra). */
export const PICK_OVERFLOW = 6;
/** Longitud máxima de lo escrito cuando no hay palabras objetivo. */
export const FREEFORM_MAX = 24;

export interface PickState {
  buffer: string;
  keystrokes: number;
  errors: number;
}

export function initialPick(): PickState {
  return { buffer: '', keystrokes: 0, errors: 0 };
}

export function isPrefixOfAny(targets: readonly string[], buffer: string): boolean {
  return targets.some((t) => t.startsWith(buffer));
}

/**
 * Aplica teclas. El espacio vacía lo escrito (para empezar otra palabra).
 * Las palabras conseguidas se quitan de los objetivos para las teclas siguientes.
 */
export function applyPickKeys(
  targets: readonly string[],
  state: PickState,
  keys: string,
): { state: PickState; picked: string[] } {
  let { buffer, keystrokes, errors } = state;
  const remaining = [...targets];
  const picked: string[] = [];

  for (const raw of keys.normalize('NFC')) {
    if (raw === KEY_BACKSPACE) {
      buffer = buffer.slice(0, -1);
      continue;
    }
    if (raw === KEY_DELETE_WORD) {
      buffer = '';
      continue;
    }
    const ch = normalizeChar(raw).toLowerCase();
    if (ch === ' ') {
      buffer = '';
      continue;
    }
    if (ch.charCodeAt(0) < 32) continue;

    // Sin palabras objetivo (p. ej. el cliente en Anagramas, que no conoce la
    // solución): se escribe libremente y decide el servidor
    if (remaining.length === 0) {
      if (buffer.length < FREEFORM_MAX) {
        keystrokes++;
        buffer += ch;
      }
      continue;
    }

    const validSoFar = isPrefixOfAny(remaining, buffer);
    if (!validSoFar && buffer.length >= longestPrefix(remaining, buffer) + PICK_OVERFLOW) continue;

    keystrokes++;
    buffer += ch;
    if (!isPrefixOfAny(remaining, buffer)) errors++;

    const hit = remaining.indexOf(buffer);
    if (hit !== -1) {
      picked.push(buffer);
      remaining.splice(hit, 1);
      buffer = '';
    }
  }
  return { state: { buffer, keystrokes, errors }, picked };
}

/** Longitud de la parte de `buffer` que sí encaja con alguna palabra. */
function longestPrefix(targets: readonly string[], buffer: string): number {
  for (let n = buffer.length; n > 0; n--) {
    if (isPrefixOfAny(targets, buffer.slice(0, n))) return n;
  }
  return 0;
}

/** Ninguna palabra es prefijo de otra (si no, la corta se cogería sin querer). */
export function prefixFree(words: readonly string[], candidate: string): boolean {
  return words.every((w) => !w.startsWith(candidate) && !candidate.startsWith(w));
}
