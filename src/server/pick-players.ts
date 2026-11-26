import type { PickPlayerState } from '../shared/protocol.ts';
import { applyPickKeys, initialPick, isPrefixOfAny, type PickState } from '../shared/wordpick.ts';

/** Búferes de escritura de cada jugador en los juegos de "escribe una de estas palabras". */
export class PickPlayers {
  private states = new Map<string, PickState & { ack: number; chars: number }>();

  constructor(ids: string[]) {
    for (const id of ids) this.states.set(id, { ...initialPick(), ack: 0, chars: 0 });
  }

  has(id: string): boolean {
    return this.states.has(id);
  }

  /** Aplica teclas y devuelve las palabras conseguidas. */
  apply(id: string, targets: readonly string[], keys: string, seq: number): string[] {
    const st = this.states.get(id);
    if (!st) return [];
    if (Number.isInteger(seq) && seq > st.ack) st.ack = seq;
    const { state, picked } = applyPickKeys(targets, st, keys);
    Object.assign(st, state);
    for (const w of picked) st.chars += w.length;
    return picked;
  }

  /** Sólo actualiza el número de secuencia (teclas que llegan cuando no se puede escribir). */
  ack(id: string, seq: number): void {
    const st = this.states.get(id);
    if (st && Number.isInteger(seq) && seq > st.ack) st.ack = seq;
  }

  /**
   * Alguien se ha llevado `removed`: a quien la estuviera escribiendo se le
   * vacía lo escrito si ya no encaja con ninguna otra palabra.
   */
  invalidate(removed: string, targets: readonly string[]): void {
    for (const st of this.states.values()) {
      if (st.buffer && removed.startsWith(st.buffer) && !isPrefixOfAny(targets, st.buffer)) st.buffer = '';
    }
  }

  clearAll(): void {
    for (const st of this.states.values()) st.buffer = '';
  }

  chars(id: string): number {
    return this.states.get(id)?.chars ?? 0;
  }

  accuracy(id: string): number {
    const st = this.states.get(id);
    return st && st.keystrokes ? (st.keystrokes - st.errors) / st.keystrokes : 1;
  }

  snapshot(): PickPlayerState[] {
    return [...this.states.entries()].map(([id, s]) => ({ id, buffer: s.buffer, ack: s.ack }));
  }
}

/** Puestos por puntuación (mayor = mejor); empates comparten puesto. */
export function rankByScore<T extends { score: number }>(rows: T[]): (T & { rank: number; place: number })[] {
  const sorted = [...rows].sort((a, b) => b.score - a.score);
  let rank = 0;
  let last = Number.NaN;
  return sorted.map((r, i) => {
    if (r.score !== last) {
      rank = i + 1;
      last = r.score;
    }
    return { ...r, rank, place: rank };
  });
}
