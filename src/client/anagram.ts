import type { AnagramSnapshot, PlayerInfo, RoomSnapshot } from '../shared/protocol.ts';
import { PickPredictor, pickBufferHtml, scoreboardHtml } from './pick-view.ts';
import { TypingBox } from './typing-view.ts';
import { $, esc, html, setHtml } from './ui.ts';

/** Pantalla de Anagramas: el primero en ordenar la palabra se lleva el punto. */
export class AnagramView {
  readonly el: HTMLElement;
  private readonly participant: boolean;
  private players = new Map<string, PlayerInfo>();
  private state: AnagramSnapshot | null = null;
  private playing = false;
  private countdownEnd = 0;
  private roundEndLocal = 0;
  private round = 0;
  private readonly pick = new PickPredictor();
  private readonly box: TypingBox;
  private readonly timer: number;

  constructor(
    room: RoomSnapshot,
    private readonly you: string,
    private readonly sendKeys: (keys: string, seq: number) => void,
    onLeave: () => void,
  ) {
    this.participant = room.players.find((p) => p.id === you)?.inGame ?? false;
    this.box = new TypingBox(
      () => this.playing && this.participant && this.state?.intermissionMs === null,
      (k) => this.onKeys(k),
      'pick-box',
    );
    this.el = html(`
      <section class="screen race anagram">
        <header class="race-top">
          <span class="room-tag">Sala <b>${esc(room.code)}</b></span>
          <span class="mode-tag">🔀 Anagramas</span>
          <span class="round-tag"></span>
          <span class="clock"></span>
          <button class="btn ghost small leave">Salir</button>
        </header>
        <div class="scoreboard"></div>
        <div class="card anagram-card">
          <div class="tiles"></div>
          <div class="anagram-sub"></div>
        </div>
        <div class="box-slot"></div>
        <p class="rule-note">Ordena las letras y escribe la palabra (con sus tildes). Espacio = borrar.</p>
      </section>`);
    $(this.el, '.box-slot').replaceWith(this.box.el);
    $(this.el, '.leave').addEventListener('click', onLeave);
    this.update(room);
    this.timer = window.setInterval(() => this.tick(), 100);
    if (this.participant) this.box.focus();
  }

  /** Las soluciones no se conocen en el cliente: se valida en el servidor. */
  private get targets(): string[] {
    return [];
  }

  update(room: RoomSnapshot): void {
    this.players = new Map(room.players.map((p) => [p.id, p]));
    if (room.phase === 'countdown' && room.countdownMs !== undefined) this.countdownEnd = performance.now() + room.countdownMs;
    if (room.phase === 'playing' && !this.playing) {
      this.playing = true;
      if (this.participant) this.box.focus();
    }
    if (room.anagram) this.setState(room.anagram);
    this.tick();
  }

  setState(state: AnagramSnapshot): void {
    if (state.round !== this.round) {
      this.round = state.round;
      this.pick.reset();
      if (this.participant) this.box.focus();
    }
    this.state = state;
    if (state.intermissionMs === null) this.roundEndLocal = performance.now() + state.leftMs;
    this.pick.reconcile(
      state.players.find((p) => p.id === this.you),
      this.targets,
    );
    this.render();
  }

  destroy(): void {
    clearInterval(this.timer);
    this.box.destroy();
  }

  private onKeys(keys: string): void {
    const { seq } = this.pick.type(this.targets, keys);
    this.sendKeys(keys, seq);
    this.render();
  }

  private tick(): void {
    const now = performance.now();
    const st = this.state;
    if (!this.playing) {
      const left = Math.ceil((this.countdownEnd - now) / 1000);
      this.box.overlay(left > 0 ? String(left) : '¡Ya!');
    } else if (st?.intermissionMs !== null && st) {
      const who = st.winner ? this.players.get(st.winner)?.name : null;
      this.box.overlay(
        `<div class="out-msg ${st.winner === this.you ? 'ok' : ''}"><b>${
          st.winner === this.you ? '✓ ¡Acertaste!' : who ? `Acierta ${esc(who)}` : 'Nadie la acertó'
        }</b><span>Era <b class="answer">${esc(st.answer ?? '')}</b></span></div>`,
      );
    } else {
      this.box.overlay(null);
    }
    const clock = $(this.el, '.clock');
    if (this.playing && st && st.intermissionMs === null) {
      const left = Math.max(0, this.roundEndLocal - now);
      clock.textContent = `${Math.ceil(left / 1000)} s`;
      clock.classList.toggle('warn', left < 5000);
    } else {
      clock.textContent = '';
    }
  }

  private render(): void {
    const st = this.state;
    if (!st) return;
    $(this.el, '.round-tag').textContent = st.round > 0 ? `Ronda ${st.round}` : '';
    const letters = st.answer ?? st.scrambled;
    setHtml(
      $(this.el, '.tiles'),
      st.round
        ? [...letters].map((l) => `<span class="tile ${st.answer ? 'solved' : ''}">${esc(l)}</span>`).join('')
        : '<span class="muted">Preparados…</span>',
    );
    $(this.el, '.anagram-sub').innerHTML =
      st.answer || !st.round
        ? ''
        : st.hint
          ? `Pista: empieza por <b>${esc(st.hint)}</b>`
          : `${st.scrambled.length} letras`;
    const ids = Object.keys(st.scores).sort((a, b) => (st.scores[b] ?? 0) - (st.scores[a] ?? 0));
    $(this.el, '.scoreboard').innerHTML = scoreboardHtml(this.players, ids, this.you, (id) => `${st.scores[id] ?? 0}/${st.target}`);
    // Sin conocer la solución, todo lo escrito se muestra neutro
    const buf = this.pick.state.buffer;
    this.box.textEl.innerHTML = buf
      ? `<span class="pick-typed">${esc(buf)}</span><span class="caret"></span>`
      : pickBufferHtml('', [], 'Escribe la palabra ordenada…');
  }
}
