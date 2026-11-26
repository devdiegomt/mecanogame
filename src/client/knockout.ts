import type { KnockoutSnapshot, PlayerInfo, RoomSnapshot } from '../shared/protocol.ts';
import {
  applyKeys,
  computeAccuracy,
  computeWpm,
  correctPrefix,
  initialTyping,
  isFinished,
  type TypingState,
} from '../shared/typing.ts';
import { TypingBox, createLane, placeCar, renderTypingHtml, type LaneEls } from './typing-view.ts';
import { $, colorOf, esc, formatPct, html } from './ui.ts';

/** Pantalla de la Eliminatoria: rondas de frases cortas. */
export class KnockoutView {
  readonly el: HTMLElement;
  private readonly participant: boolean;
  private players = new Map<string, PlayerInfo>();
  private state: KnockoutSnapshot | null = null;
  private round = 0;
  private phrase = '';
  private typing: TypingState = initialTyping();
  private roundStartLocal = 0;
  private roundEndLocal = 0;
  private intermissionEndLocal: number | null = null;
  private countdownEnd = 0;
  private playing = false;
  private finishedLocal = false;
  private lanes = new Map<string, LaneEls>();
  private lanesKey = '';
  private readonly box: TypingBox;
  private readonly timer: number;

  constructor(
    room: RoomSnapshot,
    private readonly you: string,
    private readonly sendKeys: (keys: string, round: number) => void,
    onLeave: () => void,
  ) {
    this.participant = room.players.find((p) => p.id === you)?.inGame ?? false;
    this.box = new TypingBox(
      () => this.canType,
      (k) => this.onKeys(k),
      this.participant ? '' : 'spectating',
    );
    this.el = html(`
      <section class="screen race knockout">
        <header class="race-top">
          <span class="room-tag">Sala <b>${esc(room.code)}</b></span>
          <span class="mode-tag">💀 Eliminatoria</span>
          <span class="round-tag"></span>
          <span class="clock" title="Tiempo que queda de ronda">0,0</span>
          <button class="btn ghost small leave">Salir</button>
        </header>
        <div class="round-bar"><div class="round-fill"></div></div>
        <div class="track"></div>
        <div class="box-slot"></div>
        <div class="stats">
          <div class="stat"><b class="stat-wpm">0</b><span>ppm</span></div>
          <div class="stat"><b class="stat-acc">100%</b><span>precisión</span></div>
          <div class="stat"><b class="stat-alive">–</b><span>siguen vivos</span></div>
        </div>
        ${this.participant ? '' : '<p class="note">Has llegado con la partida empezada: estás mirando. Entrarás en la siguiente.</p>'}
      </section>`);
    $(this.el, '.box-slot').replaceWith(this.box.el);
    $(this.el, '.leave').addEventListener('click', onLeave);

    this.update(room);
    this.timer = window.setInterval(() => this.tick(), 100);
    if (this.participant) this.box.focus();
  }

  private get me() {
    return this.state?.players.find((p) => p.id === this.you);
  }

  private get canType(): boolean {
    return (
      this.playing &&
      this.participant &&
      this.intermissionEndLocal === null &&
      !this.finishedLocal &&
      (this.me?.alive ?? true)
    );
  }

  update(room: RoomSnapshot): void {
    this.players = new Map(room.players.map((p) => [p.id, p]));
    if (room.phase === 'countdown' && room.countdownMs !== undefined) {
      this.countdownEnd = performance.now() + room.countdownMs;
    }
    if (room.phase === 'playing' && !this.playing) {
      this.playing = true;
      if (this.participant) this.box.focus();
    }
    if (room.knockout) this.setState(room.knockout);
    this.tick();
  }

  setState(state: KnockoutSnapshot): void {
    const now = performance.now();
    if (state.round !== this.round || state.phrase !== this.phrase) {
      // Ronda nueva (o la frase de la primera ronda durante la cuenta atrás)
      const newRound = state.round !== this.round && state.round > 0;
      this.round = state.round;
      this.phrase = state.phrase;
      this.typing = initialTyping();
      this.finishedLocal = false;
      if (newRound) {
        this.roundStartLocal = now - (state.roundLimitMs - state.roundLeftMs);
        if (this.participant && this.me?.alive !== false) this.box.focus();
      }
    }
    if (state.intermissionMs === null && state.round > 0) {
      this.roundEndLocal = now + state.roundLeftMs;
      this.intermissionEndLocal = null;
    } else if (state.intermissionMs !== null) {
      this.intermissionEndLocal = now + state.intermissionMs;
    }
    this.state = state;
    $(this.el, '.round-tag').textContent = state.round > 0 ? `Ronda ${state.round}` : '';
    this.syncLanes();
    this.renderLanes();
    this.renderText();
  }

  destroy(): void {
    clearInterval(this.timer);
    this.box.destroy();
  }

  private onKeys(keys: string): void {
    this.typing = applyKeys(this.phrase, this.typing, keys);
    this.sendKeys(keys, this.round);
    if (isFinished(this.phrase, this.typing)) {
      this.finishedLocal = true;
      this.box.input.blur();
    }
    this.renderText();
    this.renderLanes();
  }

  private tick(): void {
    const now = performance.now();
    const st = this.state;
    const me = this.me;

    // Avisos sobre el texto
    if (!this.playing) {
      const left = Math.ceil((this.countdownEnd - now) / 1000);
      this.box.overlay(left > 0 ? String(left) : '¡Ya!');
    } else if (this.intermissionEndLocal !== null && st) {
      const left = Math.max(0, Math.ceil((this.intermissionEndLocal - now) / 1000));
      const outNames = st.lastOut.map((id) => esc(this.players.get(id)?.name ?? '¿?'));
      const meOut = st.lastOut.includes(this.you);
      this.box.overlay(
        `<div class="out-msg"><b>${meOut ? '💀 ¡Estás fuera!' : outNames.length ? `Fuera: ${outNames.join(', ')}` : 'Nadie cae esta ronda'}</b>` +
          `<span>Ronda ${st.round + 1} en ${left}…</span></div>`,
      );
    } else if (this.participant && me && !me.alive) {
      this.box.overlay(`<div class="out-msg"><b>💀 Eliminado</b><span>Puesto ${me.place}º · mira cómo acaba</span></div>`);
    } else if (this.finishedLocal) {
      this.box.overlay('<div class="out-msg ok"><b>✓ ¡Superada!</b><span>Esperando a los demás…</span></div>');
    } else if (now - this.roundStartLocal < 700) {
      this.box.overlay('¡Ya!');
    } else {
      this.box.overlay(null);
    }

    // Reloj y barra de tiempo de la ronda
    const playingRound = this.playing && this.intermissionEndLocal === null && st && st.round > 0;
    const left = playingRound ? Math.max(0, this.roundEndLocal - now) : 0;
    const clock = $(this.el, '.clock');
    clock.textContent = playingRound ? `${(left / 1000).toFixed(1).replace('.', ',')} s` : '';
    clock.classList.toggle('warn', playingRound === true && left < 5000);
    const frac = playingRound && st ? left / st.roundLimitMs : 0;
    $(this.el, '.round-fill').style.width = `${frac * 100}%`;

    // Estadísticas de la ronda
    const cp = correctPrefix(this.phrase, this.typing.typed);
    const elapsed = playingRound ? now - this.roundStartLocal : 0;
    $(this.el, '.stat-wpm').textContent = String(Math.round(computeWpm(cp, elapsed)));
    $(this.el, '.stat-acc').textContent = formatPct(computeAccuracy(this.typing));
    if (st) {
      const alive = st.players.filter((p) => p.alive).length;
      $(this.el, '.stat-alive').textContent = `${alive}/${st.players.length}`;
    }
  }

  private renderText(): void {
    this.box.textEl.innerHTML = this.phrase ? renderTypingHtml(this.phrase, this.typing.typed) : '';
  }

  private syncLanes(): void {
    const st = this.state;
    if (!st) return;
    const key = st.players.map((p) => `${p.id}:${this.players.get(p.id)?.connected}`).join('|');
    if (key === this.lanesKey) return;
    this.lanesKey = key;
    const track = $(this.el, '.track');
    track.textContent = '';
    this.lanes.clear();
    const sorted = [...st.players].sort((a, b) => (a.id === this.you ? -1 : b.id === this.you ? 1 : 0));
    for (const p of sorted) {
      const info = this.players.get(p.id);
      const lane = createLane({
        name: info?.name ?? '¿?',
        color: colorOf(info?.color ?? 0),
        me: p.id === this.you,
        note: info?.connected === false ? 'desconectado' : undefined,
      });
      this.lanes.set(p.id, lane);
      track.append(lane.el);
    }
  }

  private renderLanes(): void {
    const st = this.state;
    if (!st || !this.phrase) return;
    for (const p of st.players) {
      const lane = this.lanes.get(p.id);
      if (!lane) continue;
      const pos = p.id === this.you && this.participant ? correctPrefix(this.phrase, this.typing.typed) : p.pos;
      placeCar(lane, pos / this.phrase.length);
      lane.el.classList.toggle('dead', !p.alive);
      lane.el.classList.toggle('arrived', p.alive && (p.finished || (p.id === this.you && this.finishedLocal)));
      lane.badge.textContent = !p.alive ? (p.place === 1 ? '🏆' : '💀') : p.finished ? '✓' : '';
      lane.info.textContent = !p.alive ? (p.place ? `${p.place}º` : 'fuera') : '';
    }
  }
}
