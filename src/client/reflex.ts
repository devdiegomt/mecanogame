import type { PlayerInfo, ReflexSnapshot, RoomSnapshot } from '../shared/protocol.ts';
import { PickPredictor, pickBufferHtml, scoreboardHtml } from './pick-view.ts';
import { TypingBox } from './typing-view.ts';
import { $, esc, html, setHtml } from './ui.ts';

/** Pantalla de Reflejos. */
export class ReflexView {
  readonly el: HTMLElement;
  private readonly participant: boolean;
  private players = new Map<string, PlayerInfo>();
  private state: ReflexSnapshot | null = null;
  private playing = false;
  private countdownEnd = 0;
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
      () => this.playing && this.participant,
      (k) => this.onKeys(k),
      'pick-box',
    );
    this.el = html(`
      <section class="screen race reflex">
        <header class="race-top">
          <span class="room-tag">Sala <b>${esc(room.code)}</b></span>
          <span class="mode-tag">⚡ Reflejos</span>
          <span class="round-tag"></span>
          <button class="btn ghost small leave">Salir</button>
        </header>
        <div class="scoreboard"></div>
        <div class="card reflex-card"><div class="reflex-word"></div></div>
        <div class="box-slot"></div>
        <p class="rule-note">Espera a que aparezca la palabra y escríbela antes que nadie.</p>
      </section>`);
    $(this.el, '.box-slot').replaceWith(this.box.el);
    $(this.el, '.leave').addEventListener('click', onLeave);
    this.update(room);
    this.timer = window.setInterval(() => this.tick(), 100);
  }

  private get targets(): string[] {
    return this.state?.word && this.state.pauseMs === null ? [this.state.word] : [];
  }

  update(room: RoomSnapshot): void {
    this.players = new Map(room.players.map((p) => [p.id, p]));
    if (room.phase === 'countdown' && room.countdownMs !== undefined) this.countdownEnd = performance.now() + room.countdownMs;
    if (room.phase === 'playing' && !this.playing) {
      this.playing = true;
      if (this.participant) this.box.focus();
    }
    if (room.reflex) this.setState(room.reflex);
    this.tick();
  }

  setState(state: ReflexSnapshot): void {
    const appeared = !this.state?.word && !!state.word;
    if (state.round !== this.round) {
      this.round = state.round;
      this.pick.reset();
    }
    this.state = state;
    // Lo escrito antes de que aparezca la palabra no cuenta
    if (appeared) this.pick.reset();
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
    } else if (st?.pauseMs !== null && st) {
      const who = st.winner ? this.players.get(st.winner)?.name : null;
      const secs = st.reactionMs !== null ? `${(st.reactionMs / 1000).toFixed(2).replace('.', ',')} s` : '';
      this.box.overlay(
        `<div class="out-msg ${st.winner === this.you ? 'ok' : ''}"><b>${
          st.winner === this.you ? `⚡ ¡Tuyo! ${secs}` : who ? `⚡ ${esc(who)} · ${secs}` : 'Nadie la escribió a tiempo'
        }</b></div>`,
      );
    } else {
      this.box.overlay(null);
    }
  }

  private render(): void {
    const st = this.state;
    if (!st) return;
    $(this.el, '.round-tag').textContent = st.round ? `Ronda ${st.round}` : '';
    const wordEl = $(this.el, '.reflex-word');
    wordEl.classList.toggle('waiting', !st.word);
    setHtml(wordEl, st.word ? `<span class="pop">${esc(st.word)}</span>` : '<span class="ready">Preparados…</span>');
    const ids = Object.keys(st.scores).sort((a, b) => (st.scores[b] ?? 0) - (st.scores[a] ?? 0));
    $(this.el, '.scoreboard').innerHTML = scoreboardHtml(this.players, ids, this.you, (id) => `${st.scores[id] ?? 0}/${st.target}`);
    this.box.textEl.innerHTML = st.word
      ? pickBufferHtml(this.pick.state.buffer, this.targets, 'Escribe la palabra…')
      : '<span class="pick-placeholder">Espera…</span>';
  }
}
