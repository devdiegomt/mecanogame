import { DEFENSE_LANES, type DefenseSnapshot, type PlayerInfo, type RoomSnapshot } from '../shared/protocol.ts';
import { PickPredictor, pickBufferHtml, scoreboardHtml, wordWithPrefix } from './pick-view.ts';
import { TypingBox } from './typing-view.ts';
import { $, esc, html } from './ui.ts';

/** Pantalla de Defensa cooperativa. */
export class DefenseView {
  readonly el: HTMLElement;
  private readonly participant: boolean;
  private players = new Map<string, PlayerInfo>();
  private state: DefenseSnapshot | null = null;
  private playing = false;
  private countdownEnd = 0;
  private breakEndLocal: number | null = null;
  private lastLives = -1;
  private readonly pick = new PickPredictor();
  /** Palabras destruidas en local a la espera del servidor. */
  private destroyed = new Map<string, number>();
  private wordEls = new Map<number, HTMLElement>();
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
      <section class="screen race defense">
        <header class="race-top">
          <span class="room-tag">Sala <b>${esc(room.code)}</b></span>
          <span class="mode-tag">🛡️ Defensa</span>
          <span class="round-tag wave"></span>
          <span class="lives"></span>
          <button class="btn ghost small leave">Salir</button>
        </header>
        <div class="field" style="--lanes:${DEFENSE_LANES}">
          <div class="base" aria-hidden="true">🏰</div>
          <div class="field-msg" hidden></div>
        </div>
        <div class="box-slot"></div>
        <div class="scoreboard"></div>
      </section>`);
    $(this.el, '.box-slot').replaceWith(this.box.el);
    $(this.el, '.leave').addEventListener('click', onLeave);
    this.update(room);
    this.timer = window.setInterval(() => this.tick(), 100);
    if (this.participant) this.box.focus();
  }

  private get targets(): string[] {
    return this.state?.words.map((w) => w.w) ?? [];
  }

  update(room: RoomSnapshot): void {
    this.players = new Map(room.players.map((p) => [p.id, p]));
    if (room.phase === 'countdown' && room.countdownMs !== undefined) this.countdownEnd = performance.now() + room.countdownMs;
    if (room.phase === 'playing' && !this.playing) {
      this.playing = true;
      if (this.participant) this.box.focus();
    }
    if (room.defense) this.setState(room.defense);
    this.tick();
  }

  setState(state: DefenseSnapshot): void {
    if (this.lastLives > state.lives) {
      const field = $(this.el, '.field');
      field.classList.remove('hit');
      void field.offsetWidth;
      field.classList.add('hit');
    }
    this.lastLives = state.lives;
    this.state = state;
    this.breakEndLocal = state.breakMs !== null ? performance.now() + state.breakMs : null;
    this.pick.reconcile(
      state.players.find((p) => p.id === this.you),
      this.targets,
    );
    const now = performance.now();
    for (const [w, t] of this.destroyed) if (now - t > 1500 || !this.targets.includes(w)) this.destroyed.delete(w);
    this.render();
  }

  destroy(): void {
    clearInterval(this.timer);
    this.box.destroy();
  }

  private onKeys(keys: string): void {
    const live = this.targets.filter((w) => !this.destroyed.has(w));
    const { seq, picked } = this.pick.type(live, keys);
    for (const w of picked) this.destroyed.set(w, performance.now());
    this.sendKeys(keys, seq);
    this.render();
  }

  private tick(): void {
    const now = performance.now();
    if (!this.playing) {
      const left = Math.ceil((this.countdownEnd - now) / 1000);
      this.box.overlay(left > 0 ? String(left) : '¡Ya!');
    } else {
      this.box.overlay(null);
    }
    const msg = $(this.el, '.field-msg');
    if (this.breakEndLocal !== null && this.state) {
      const left = Math.max(0, Math.ceil((this.breakEndLocal - now) / 1000));
      msg.hidden = false;
      msg.innerHTML = `<b>✓ Oleada ${this.state.wave} superada</b><span>La siguiente llega en ${left}…</span>`;
    } else {
      msg.hidden = true;
    }
  }

  private render(): void {
    const st = this.state;
    if (!st) return;
    $(this.el, '.wave').textContent = st.wave ? `Oleada ${st.wave}` : '';
    $(this.el, '.lives').innerHTML = `<span title="Vidas">🏰 ${st.lives}/${st.maxLives}</span>`;
    $(this.el, '.lives').classList.toggle('warn', st.lives <= 3);

    // Palabras del campo: se reutilizan los elementos para que el avance sea suave
    const field = $(this.el, '.field');
    const buffer = this.pick.state.buffer;
    const seen = new Set<number>();
    for (const w of st.words) {
      if (this.destroyed.has(w.w)) continue;
      seen.add(w.id);
      let el = this.wordEls.get(w.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'enemy';
        el.style.setProperty('--lane', String(w.lane));
        field.append(el);
        this.wordEls.set(w.id, el);
      }
      el.style.setProperty('--p', String(w.progress));
      el.classList.toggle('match', !!buffer && w.w.startsWith(buffer));
      el.classList.toggle('close', w.progress > 0.75);
      el.innerHTML = wordWithPrefix(w.w, buffer);
    }
    for (const [id, el] of this.wordEls) {
      if (!seen.has(id)) {
        el.remove();
        this.wordEls.delete(id);
      }
    }

    const ids = Object.keys(st.kills).sort((a, b) => (st.kills[b] ?? 0) - (st.kills[a] ?? 0));
    $(this.el, '.scoreboard').innerHTML = scoreboardHtml(this.players, ids, this.you, (id) => `${st.kills[id] ?? 0} 💥`);
    this.box.textEl.innerHTML = pickBufferHtml(buffer, this.targets, 'Escribe una palabra del campo…');
  }
}
