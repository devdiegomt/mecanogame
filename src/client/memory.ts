import { compareWords } from '../shared/freetype.ts';
import type { MemorySnapshot, PlayerInfo, RoomSnapshot } from '../shared/protocol.ts';
import { FreeTyper, KEY_SUBMIT, freeStatusHtml } from './free-view.ts';
import { TypingBox } from './typing-view.ts';
import { $, esc, html, setHtml } from './ui.ts';

/** Pantalla de Memoria. */
export class MemoryView {
  readonly el: HTMLElement;
  private readonly participant: boolean;
  private players = new Map<string, PlayerInfo>();
  private state: MemorySnapshot | null = null;
  private playing = false;
  private countdownEnd = 0;
  private phaseEndLocal = 0;
  private roundPhase = '';
  private readonly typer = new FreeTyper();
  private readonly box: TypingBox;
  private readonly timer: number;

  constructor(
    room: RoomSnapshot,
    private readonly you: string,
    private readonly sendKeys: (keys: string) => void,
    onLeave: () => void,
  ) {
    this.participant = room.players.find((p) => p.id === you)?.inGame ?? false;
    this.box = new TypingBox(
      () => this.playing && this.participant && this.state?.phase === 'type' && !this.typer.state.submitted,
      (k) => this.onKeys(k),
      'pick-box free-box',
    );
    this.el = html(`
      <section class="screen race memory">
        <header class="race-top">
          <span class="room-tag">Sala <b>${esc(room.code)}</b></span>
          <span class="mode-tag">🧠 Memoria</span>
          <span class="round-tag"></span>
          <span class="clock"></span>
          <button class="btn ghost small leave">Salir</button>
        </header>
        <div class="scoreboard"></div>
        <div class="round-bar"><div class="round-fill"></div></div>
        <div class="card memory-card"><div class="memory-words"></div><div class="memory-sub muted"></div></div>
        <div class="box-slot"></div>
        <div class="submit-row"><button class="btn primary submit">Entregar (Intro)</button></div>
      </section>`);
    $(this.el, '.box-slot').replaceWith(this.box.el);
    $(this.el, '.leave').addEventListener('click', onLeave);
    $(this.el, '.submit').addEventListener('click', () => {
      this.onKeys(KEY_SUBMIT);
      this.box.focus();
    });
    this.update(room);
    this.timer = window.setInterval(() => this.tick(), 100);
  }

  update(room: RoomSnapshot): void {
    this.players = new Map(room.players.map((p) => [p.id, p]));
    if (room.phase === 'countdown' && room.countdownMs !== undefined) this.countdownEnd = performance.now() + room.countdownMs;
    if (room.phase === 'playing') this.playing = true;
    if (room.memory) this.setState(room.memory);
    this.tick();
  }

  setState(state: MemorySnapshot): void {
    const key = `${state.round}:${state.phase}`;
    if (key !== this.roundPhase) {
      this.roundPhase = key;
      this.phaseEndLocal = performance.now() + state.leftMs;
      if (state.phase === 'show') this.typer.reset();
      if (state.phase === 'type' && this.participant) this.box.focus();
    }
    this.state = state;
    this.render();
  }

  destroy(): void {
    clearInterval(this.timer);
    this.box.destroy();
  }

  private onKeys(keys: string): void {
    if (this.state?.phase !== 'type' || this.typer.state.submitted) return;
    this.typer.type(keys, 200);
    this.sendKeys(keys);
    this.render();
  }

  private tick(): void {
    const now = performance.now();
    const st = this.state;
    if (!this.playing) {
      const left = Math.ceil((this.countdownEnd - now) / 1000);
      this.box.overlay(left > 0 ? String(left) : '¡Ya!');
    } else {
      this.box.overlay(null);
    }
    if (st && this.playing) {
      const left = Math.max(0, this.phaseEndLocal - now);
      $(this.el, '.clock').textContent = `${Math.ceil(left / 1000)} s`;
      $(this.el, '.round-fill').style.width = `${(left / st.phaseMs) * 100}%`;
    }
  }

  private render(): void {
    const st = this.state;
    if (!st) return;
    $(this.el, '.round-tag').textContent = st.round ? `Ronda ${st.round}/${st.rounds}` : '';
    $(this.el, '.scoreboard').innerHTML = freeStatusHtml(this.players, st.players, st.scores, this.you);
    const words = $(this.el, '.memory-words');
    const sub = $(this.el, '.memory-sub');
    if (st.phase === 'show' && st.words) {
      setHtml(words, st.words.map((w, i) => `<span class="mem-word" style="--i:${i}">${esc(w)}</span>`).join(''));
      sub.textContent = `Memoriza estas ${st.words.length} palabras, en orden`;
    } else if (st.phase === 'type') {
      setHtml(words, Array.from({ length: st.wordCount }, (_, i) => `<span class="mem-word hidden">${i + 1}</span>`).join(''));
      sub.textContent = 'Escríbelas separadas por espacios y pulsa Intro';
    } else if (st.phase === 'reveal' && st.words) {
      const mine = st.players.find((p) => p.id === this.you);
      const cmp = compareWords(mine?.text ?? this.typer.state.text, st.words);
      setHtml(
        words,
        cmp
          .map(
            (c) =>
              `<span class="mem-word ${c.ok ? 'ok' : 'bad'}">${esc(c.word)}${!c.ok && c.got ? `<small>${esc(c.got)}</small>` : ''}</span>`,
          )
          .join(''),
      );
      sub.textContent = mine?.points != null ? `+${mine.points} puntos esta ronda` : '';
    } else {
      setHtml(words, '<span class="muted">Preparados…</span>');
      sub.textContent = '';
    }
    this.box.textEl.innerHTML = this.typer.html(st.phase === 'type' ? 'Escribe las palabras…' : '');
    ($(this.el, '.submit') as HTMLButtonElement).disabled = st.phase !== 'type' || this.typer.state.submitted;
  }
}
