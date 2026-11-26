import { applyFreeKeys, initialFree, type FreeState } from '../shared/freetype.ts';
import type { FreePlayerState, PlayerInfo } from '../shared/protocol.ts';
import { KEY_SUBMIT } from '../shared/typing.ts';
import { colorOf, esc } from './ui.ts';

/** Escritura libre local (Memoria, Dictado): sin corrección hasta entregar. */
export class FreeTyper {
  state: FreeState = initialFree();

  type(keys: string, maxLen: number): void {
    this.state = applyFreeKeys(this.state, keys, maxLen);
  }

  reset(): void {
    this.state = initialFree();
  }

  html(placeholder: string): string {
    const t = this.state.text;
    if (this.state.submitted) return `<span class="pick-typed">${esc(t) || '—'}</span> <small class="muted">✓ entregado</small>`;
    return t
      ? `<span class="pick-typed">${esc(t)}</span><span class="caret"></span>`
      : `<span class="pick-placeholder">${esc(placeholder)}</span><span class="caret"></span>`;
  }
}

export { KEY_SUBMIT };

/** Marcador con quién ha entregado ya. */
export function freeStatusHtml(players: Map<string, PlayerInfo>, states: FreePlayerState[], scores: Record<string, number>, you: string): string {
  return [...states]
    .sort((a, b) => (scores[b.id] ?? 0) - (scores[a.id] ?? 0))
    .map((s) => {
      const p = players.get(s.id);
      return `<span class="score-chip ${s.id === you ? 'me' : ''}" style="--c:${colorOf(p?.color ?? 0)}">
        <i class="dot"></i>${esc(p?.name ?? '¿?')}${s.submitted ? ' ✓' : ''}
        <b>${scores[s.id] ?? 0}</b>${s.points !== null ? `<small class="plus">+${s.points}</small>` : ''}</span>`;
    })
    .join('');
}
