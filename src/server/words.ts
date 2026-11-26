import { TEXTS } from './texts.ts';

/** Vocabulario del modo Batalla, sacado de los propios textos de las carreras. */
const ALL_WORDS = [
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
