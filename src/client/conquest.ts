import { CONQUEST_SIZE, type ConquestSnapshot, type PlayerInfo, type RoomSnapshot } from '../shared/protocol.ts';
import { PickPredictor, pickBufferHtml, scoreboardHtml, wordWithPrefix } from './pick-view.ts';
import { TypingBox } from './typing-view.ts';
import { $, colorOf, esc, html } from './ui.ts';

/** Pantalla de Conquista: tablero de palabras que se capturan escribiéndolas. */
export class ConquestView {
  readonly el: HTMLElement;
  private readonly participant: boolean;
  private players = new Map<string, PlayerInfo>();
  private state: ConquestSnapshot | null = null;
  private playing = false;
  private countdownEnd = 0;
  private endLocal = 0;
  private goUntil = 0;
  private readonly pick = new PickPredictor();
  /** Casillas capturadas en local a la espera de que el servidor lo confirme. */
  private pending = new Map<string, number>();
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
      () => this.playing && this.participant && this.endLocal > performance.now(),
      (k) => this.onKeys(k),
      'pick-box',
    );
    this.el = html(`
      <section class="screen race conquest">
        <header class="race-top">
          <span class="room-tag">Sala <b>${esc(room.code)}</b></span>
          <span class="mode-tag">🏴 Conquista</span>
          <span class="clock">1:00</span>
          <button class="btn ghost small leave">Salir</button>
        </header>
        <div class="scoreboard"></div>
        <div class="board" style="--n:${CONQUEST_SIZE}"></div>
        <div class="box-slot"></div>
        <p class="rule-note">Escribe cualquier palabra del tablero para quedártela (o robarla). Espacio = borrar.
          Puntos = casillas + tu grupo de casillas vecinas más grande.</p>
      </section>`);
    $(this.el, '.box-slot').replaceWith(this.box.el);
    $(this.el, '.leave').addEventListener('click', onLeave);
    this.update(room);
    this.timer = window.setInterval(() => this.tick(), 100);
    if (this.participant) this.box.focus();
  }

  private get words(): string[] {
    return this.state?.cells.map((c) => c.word) ?? [];
  }

  update(room: RoomSnapshot): void {
    this.players = new Map(room.players.map((p) => [p.id, p]));
    if (room.phase === 'countdown' && room.countdownMs !== undefined) this.countdownEnd = performance.now() + room.countdownMs;
    if (room.phase === 'playing' && !this.playing) {
      this.playing = true;
      this.goUntil = performance.now() + 700;
      if (this.participant) this.box.focus();
    }
    if (room.conquest) this.setState(room.conquest);
    this.tick();
  }

  setState(state: ConquestSnapshot): void {
    this.state = state;
    this.endLocal = performance.now() + state.leftMs;
    this.pick.reconcile(
      state.players.find((p) => p.id === this.you),
      this.words,
    );
    // Lo confirmado por el servidor sustituye a lo predicho
    const now = performance.now();
    for (const [w, t] of this.pending) if (now - t > 1500 || !this.words.includes(w)) this.pending.delete(w);
    this.render();
  }

  destroy(): void {
    clearInterval(this.timer);
    this.box.destroy();
  }

  private onKeys(keys: string): void {
    const { seq, picked } = this.pick.type(this.words, keys);
    for (const w of picked) this.pending.set(w, performance.now());
    this.sendKeys(keys, seq);
    this.render();
  }

  private tick(): void {
    const now = performance.now();
    if (!this.playing) {
      const left = Math.ceil((this.countdownEnd - now) / 1000);
      this.box.overlay(left > 0 ? String(left) : '¡Ya!');
    } else {
      this.box.overlay(now < this.goUntil ? '¡Ya!' : null);
    }
    if (this.playing) {
      const left = Math.max(0, this.endLocal - now);
      const clock = $(this.el, '.clock');
      clock.textContent = `0:${String(Math.ceil(left / 1000)).padStart(2, '0')}`;
      clock.classList.toggle('warn', left < 10_000);
    }
  }

  private render(): void {
    const st = this.state;
    if (!st) return;
    const buffer = this.pick.state.buffer;
    $(this.el, '.board').innerHTML = st.cells
      .map((c) => {
        const owner = this.pending.has(c.word) ? this.you : c.owner;
        const p = owner ? this.players.get(owner) : null;
        const match = buffer && c.word.startsWith(buffer);
        return `<div class="cell ${owner ? 'owned' : ''} ${owner === this.you ? 'mine' : ''} ${match ? 'match' : ''}"
          ${p ? `style="--c:${colorOf(p.color)}"` : ''}>${wordWithPrefix(c.word, buffer)}</div>`;
      })
      .join('');
    const ids = [...this.players.keys()].filter((id) => id in st.scores);
    ids.sort((a, b) => (st.scores[b] ?? 0) - (st.scores[a] ?? 0));
    $(this.el, '.scoreboard').innerHTML = scoreboardHtml(this.players, ids, this.you, (id) => String(st.scores[id] ?? 0));
    this.box.textEl.innerHTML = pickBufferHtml(buffer, this.words);
  }
}
