import { prefixFree } from '../shared/wordpick.ts';
import { TEXTS } from './texts.ts';

/** Vocabulario del modo Batalla, sacado de los propios textos de las carreras. */
export const ALL_WORDS = [
  ...new Set(
    TEXTS.flatMap(({ text }) =>
      text
        .toLowerCase()
        .split(/[^a-záéíóúüñ]+/)
        .filter((w) => w.length >= 3 && w.length <= 12),
    ),
  ),
];

export const SHORT_WORDS = ALL_WORDS.filter((w) => w.length <= 5);
export const MEDIUM_WORDS = ALL_WORDS.filter((w) => w.length >= 6 && w.length <= 8);
export const LONG_WORDS = ALL_WORDS.filter((w) => w.length >= 9);

/** Palabras "basura" que mandan los ataques: tildes, ñ, ü, mayúsculas y signos. */
export const GARBAGE_WORDS = [
  'Ñandú', 'pingüino', '¿Qué?', '¡Olé!', 'cigüeña', 'Árbol', 'acción', 'murciélago', 'vergüenza',
  'Óscar', '¿Cómo?', 'Úrsula', 'Ícaro', 'exhausto', 'ahuyentar', 'Bárbara', 'halcón', 'güisqui',
  'zigzag', 'xilófono', 'Ácido', 'Éxito', '¡Ay!', 'paragüero', 'búho', 'ñoquis', 'pedigüeño',
  'antigüedad', 'Ñu', 'año', 'bisagra', 'pizzería', 'ciempiés', 'jeroglífico', 'Zaragoza', 'quórum',
  '¿Dónde?', '¡Ojalá!', 'Ángel', 'cáscara', 'espantapájaros', 'ornitorrinco',
];

function pick<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)]!;
}

/** Elige una palabra; con el tiempo salen más largas. */
export function pickBattleWord(elapsedMs: number): string {
  const s = elapsedMs / 1000;
  const [short, medium] = s < 30 ? [0.7, 0.3] : s < 90 ? [0.35, 0.5] : [0.2, 0.45];
  const r = Math.random();
  if (r < short) return pick(SHORT_WORDS);
  if (r < short + medium) return pick(MEDIUM_WORDS);
  return pick(LONG_WORDS);
}

export function pickGarbageWord(): string {
  return pick(GARBAGE_WORDS);
}

/** Frases cortas para las rondas de la Eliminatoria, sacadas de los textos. */
export const SENTENCES = [
  ...new Set(
    TEXTS.flatMap(({ text }) =>
      text
        .split(/(?<=[.!?])\s+(?=[¿¡A-ZÁÉÍÓÚÑ])/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 25 && s.length <= 120),
    ),
  ),
];

/** Elige una frase evitando las ya usadas en la partida. */
export function pickSentence(used: Set<string>): string {
  const fresh = SENTENCES.filter((s) => !used.has(s));
  const pool = fresh.length > 0 ? fresh : SENTENCES;
  return pick(pool);
}

/**
 * Palabra nueva para un tablero o campo (Conquista, Defensa): que no esté ya
 * y que no sea prefijo de otra (ni otra suya), para que no se coja sin querer.
 */
export function pickFreshWord(current: readonly string[], minLen = 4, maxLen = 8): string {
  const pool = ALL_WORDS.filter((w) => w.length >= minLen && w.length <= maxLen);
  for (let i = 0; i < 200; i++) {
    const w = pick(pool);
    if (prefixFree(current, w)) return w;
  }
  return pool.find((w) => prefixFree(current, w)) ?? pick(pool);
}

/** Palabras con las mismas letras (para aceptar cualquier solución válida del anagrama). */
const BY_LETTERS = new Map<string, string[]>();
for (const w of ALL_WORDS) {
  const key = [...w].sort().join('');
  BY_LETTERS.set(key, [...(BY_LETTERS.get(key) ?? []), w]);
}

export function anagramSolutions(word: string): string[] {
  return BY_LETTERS.get([...word].sort().join('')) ?? [word];
}

/** Desordena las letras hasta que no se parezca a ninguna solución. */
export function scramble(word: string): string {
  const sols = anagramSolutions(word);
  const letters = [...word];
  for (let i = 0; i < 30; i++) {
    for (let j = letters.length - 1; j > 0; j--) {
      const k = Math.floor(Math.random() * (j + 1));
      [letters[j], letters[k]] = [letters[k]!, letters[j]!];
    }
    const s = letters.join('');
    if (!sols.includes(s)) return s.toUpperCase();
  }
  return letters.reverse().join('').toUpperCase();
}

export function pickAnagramWord(used: Set<string>): string {
  const pool = ALL_WORDS.filter((w) => w.length >= 5 && w.length <= 8 && !used.has(w) && new Set(w).size > 2);
  return pick(pool.length ? pool : ALL_WORDS.filter((w) => w.length >= 5));
}

/** Frases cortas (3-4 palabras) para la Patata caliente. */
export const SHORT_PHRASES = [
  ...new Set(
    TEXTS.flatMap(({ text }) => {
      const words = text.split(' ');
      const out: string[] = [];
      for (let i = 0; i + 3 <= words.length; i += 3) {
        const phrase = words
          .slice(i, i + 3 + (i % 2))
          .join(' ')
          .replace(/^[¿¡,;:.]+|[,;:.¿¡]+$/g, '');
        if (phrase.length >= 12 && phrase.length <= 32) out.push(phrase);
      }
      return out;
    }),
  ),
];

export function pickShortPhrase(): string {
  return pick(SHORT_PHRASES);
}

/** Palabra corta al azar (Reflejos, Memoria), evitando las indicadas. */
export function pickShortWord(exclude: readonly string[] = [], minLen = 3, maxLen = 6): string {
  const pool = ALL_WORDS.filter((w) => w.length >= minLen && w.length <= maxLen && !exclude.includes(w));
  return pick(pool.length ? pool : ALL_WORDS);
}

/** Frases para el Dictado: frases cortas y trozos de frase entre signos de puntuación. */
export const DICTATION_PHRASES = [
  ...new Set([
    ...SENTENCES.filter((s) => s.length <= 80),
    ...TEXTS.flatMap(({ text }) =>
      text
        .split(/[;:]\s+|\.\s+/)
        .map((s) => s.trim().replace(/[,.]$/, ''))
        .filter((s) => s.length >= 25 && s.length <= 70),
    ),
  ]),
];

export function pickDictationPhrase(used: Set<string>): string {
  const fresh = DICTATION_PHRASES.filter((p) => !used.has(p));
  return pick(fresh.length ? fresh : DICTATION_PHRASES);
}

/**
 * Texto de la carrera de Obstáculos: palabras sueltas con trampas
 * (mayúsculas, números, paréntesis, signos…). Todo se puede escribir con
 * un teclado español.
 */
export function obstacleText(words = 22): string {
  const traps: ((w: string) => string)[] = [
    (w) => w.toUpperCase(),
    (w) => w[0]!.toUpperCase() + w.slice(1),
    (w) => `${2 + Math.floor(Math.random() * 97)} ${w}`,
    (w) => `(${w})`,
    (w) => `¡${w}!`,
    (w) => `¿${w}?`,
    (w) => `${w},`,
    (w) => `${w};`,
    (w) => `"${w}"`,
    (w) => `${w}-${pickShortWord([w], 3, 5)}`,
    (w) => `${w}: ${1 + Math.floor(Math.random() * 9)}`,
  ];
  const out: string[] = [];
  for (let i = 0; i < words; i++) {
    const w = pickShortWord([], 3, 8);
    out.push(Math.random() < 0.45 ? pick(traps)(w) : w);
  }
  const text = out.join(' ');
  return text[0]!.toUpperCase() + text.slice(1) + '.';
}
