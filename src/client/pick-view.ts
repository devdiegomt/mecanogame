import type { PickPlayerState, PlayerInfo } from '../shared/protocol.ts';
import { applyPickKeys, initialPick, isPrefixOfAny, type PickState } from '../shared/wordpick.ts';
import { colorOf, esc } from './ui.ts';

/**
 * Predicción de lo escrito en los juegos de "escribe una de estas palabras":
 * se aplica cada tecla al instante y se reconcilia con el servidor por número
 * de secuencia (como en la Batalla).
 */
export class PickPredictor {
  private seq = 0;
  private unacked: { s: number; k: string }[] = [];
  private server: PickState = initialPick();
  state: PickState = initialPick();

  /** Aplica teclas en local. Devuelve el número de secuencia y las palabras conseguidas. */
  type(targets: readonly string[], keys: string): { seq: number; picked: string[] } {
    this.seq++;
    this.unacked.push({ s: this.seq, k: keys });
    const { state, picked } = applyPickKeys(targets, this.state, keys);
    this.state = state;
    return { seq: this.seq, picked };
  }

  reconcile(me: PickPlayerState | undefined, targets: readonly string[]): void {
    if (!me) return;
    if (this.seq < me.ack) this.seq = me.ack;
    this.unacked = this.unacked.filter((u) => u.s > me.ack);
    this.server = { ...this.server, buffer: me.buffer };
    let st: PickState = { ...this.server };
    for (const u of this.unacked) st = applyPickKeys(targets, st, u.k).state;
    this.state = st;
  }

  reset(): void {
    this.unacked = [];
    this.server = initialPick();
    this.state = initialPick();
  }
}

/** Lo que se está escribiendo: la parte que encaja en verde, la que no en rojo. */
export function pickBufferHtml(buffer: string, targets: readonly string[], placeholder = 'Escribe una palabra…'): string {
  if (!buffer) return `<span class="pick-placeholder">${esc(placeholder)}</span><span class="caret"></span>`;
  let ok = buffer.length;
  while (ok > 0 && !isPrefixOfAny(targets, buffer.slice(0, ok))) ok--;
  return (
    `<span class="pick-ok">${esc(buffer.slice(0, ok))}</span>` +
    `<span class="pick-bad">${esc(buffer.slice(ok))}</span><span class="caret"></span>`
  );
}

/** Palabra con la parte ya escrita resaltada (si lo escrito encaja). */
export function wordWithPrefix(word: string, buffer: string): string {
  if (buffer && word.startsWith(buffer)) {
    return `<span class="pick-ok">${esc(buffer)}</span>${esc(word.slice(buffer.length))}`;
  }
  return esc(word);
}

/** Marcador de jugadores con su puntuación. */
export function scoreboardHtml(
  players: Map<string, PlayerInfo>,
  ids: string[],
  you: string,
  score: (id: string) => string,
): string {
  return ids
    .map((id) => {
      const p = players.get(id);
      return `<span class="score-chip ${id === you ? 'me' : ''} ${p?.connected === false ? 'offline' : ''}" style="--c:${colorOf(p?.color ?? 0)}">
        <i class="dot"></i>${esc(p?.name ?? '¿?')}<b>${score(id)}</b></span>`;
    })
    .join('');
}
