/**
 * Lógica de escritura compartida entre cliente y servidor.
 *
 * El cliente la aplica al instante para que escribir se sienta inmediato,
 * y el servidor la aplica a las mismas teclas para tener el resultado
 * autoritativo (progreso, PPM, precisión, orden de llegada).
 */

/** Cuántos caracteres erróneos se pueden escribir después del primer fallo. */
export const MAX_OVERFLOW = 10;

/** Carácter de control que representa "borrar un carácter". */
export const KEY_BACKSPACE = '\b';
/** Carácter de control que representa "borrar la palabra" (Ctrl/Alt+Retroceso). */
export const KEY_DELETE_WORD = '\x17';
/** Carácter de control que representa "entregar" (Intro). Los modos que no lo usan lo ignoran. */
export const KEY_SUBMIT = '\x1d';

export interface TypingState {
  /** Lo que ha escrito el jugador (puede terminar con errores). */
  typed: string;
  /** Caracteres insertados (sin contar borrados). */
  keystrokes: number;
  /** Caracteres insertados que no coincidían con el texto. */
  errors: number;
}

export function initialTyping(): TypingState {
  return { typed: '', keystrokes: 0, errors: 0 };
}

/** Longitud del prefijo de `typed` que coincide con `text`. */
export function correctPrefix(text: string, typed: string): number {
  const n = Math.min(text.length, typed.length);
  let i = 0;
  while (i < n && text[i] === typed[i]) i++;
  return i;
}

/**
 * Posición por debajo de la cual no se puede borrar: el inicio de la palabra
 * actual. Las palabras ya completadas correctamente quedan "bloqueadas".
 */
export function lockedPos(text: string, typed: string): number {
  const cp = correctPrefix(text, typed);
  if (cp === 0) return 0;
  const lastSpace = text.lastIndexOf(' ', cp - 1);
  return lastSpace === -1 ? 0 : lastSpace + 1;
}

/** Unifica caracteres que distintos teclados/sistemas producen de forma diferente. */
export function normalizeChar(ch: string): string {
  switch (ch) {
    case '\n':
    case '\r':
    case '\t':
    case ' ': // espacio de no separación
      return ' ';
    case '‘':
    case '’':
      return "'";
    case '“':
    case '”':
      return '"';
    default:
      return ch;
  }
}

export function isFinished(text: string, st: TypingState): boolean {
  return st.typed.length === text.length && correctPrefix(text, st.typed) === text.length;
}

/**
 * Aplica una secuencia de teclas al estado. Las teclas son caracteres normales
 * o los caracteres de control KEY_BACKSPACE / KEY_DELETE_WORD.
 * Devuelve un estado nuevo (no muta el original).
 */
export function applyKeys(text: string, state: TypingState, keys: string): TypingState {
  let { typed, keystrokes, errors } = state;

  // Normalizar a NFC: "a" + tilde combinada -> "á"
  for (const raw of keys.normalize('NFC')) {
    if (raw === KEY_BACKSPACE || raw === KEY_DELETE_WORD) {
      const locked = lockedPos(text, typed);
      if (typed.length <= locked) continue;
      typed = raw === KEY_BACKSPACE ? typed.slice(0, -1) : typed.slice(0, locked);
      continue;
    }

    const ch = normalizeChar(raw);
    // Ignorar otros caracteres de control
    if (ch.length === 1 && ch.charCodeAt(0) < 32) continue;
    if (typed.length >= text.length) continue;

    const cp = correctPrefix(text, typed);
    if (typed.length - cp >= MAX_OVERFLOW) continue;

    keystrokes++;
    if (typed.length !== cp || text[typed.length] !== ch) errors++;
    typed += ch;
  }

  return { typed, keystrokes, errors };
}

/** Palabras por minuto estándar: 5 caracteres correctos = 1 palabra. */
export function computeWpm(correctChars: number, elapsedMs: number): number {
  if (elapsedMs < 1000) return 0;
  return correctChars / 5 / (elapsedMs / 60000);
}

export function computeAccuracy(st: TypingState): number {
  if (st.keystrokes === 0) return 1;
  return (st.keystrokes - st.errors) / st.keystrokes;
}
