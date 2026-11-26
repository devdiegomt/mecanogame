import type { PlayerInfo, PlayerProgress, RoomSnapshot } from '../shared/protocol.ts';
import {
  applyKeys,
  computeAccuracy,
  computeWpm,
  correctPrefix,
  initialTyping,
  isFinished,
  type TypingState,
} from '../shared/typing.ts';
import { attachTypingInput } from './input.ts';
import { blindChunks, renderTypingHtml } from './typing-view.ts';
import { $, MODE_INFO, carSvg, colorOf, esc, formatPct, formatTime, html } from './ui.ts';

interface Lane {
  el: HTMLElement;
  car: HTMLElement;
  wpm: HTMLElement;
  badge: HTMLElement;
}

/** Pantalla de cuenta atrás + carrera (también Muerte súbita y A ciegas). */
export class RaceView {
  readonly el: HTMLElement;
  private readonly text: string;
  private readonly mode: 'race' | 'sudden' | 'blind' | 'obstacle';
  private readonly chunks: [number, number][] | undefined;
  private dead = false;
  private typing: TypingState = initialTyping();
  private racing = false;
  private readonly participant: boolean;
  private startLocal = 0;
  private countdownEnd = 0;
  private timeLimitMs = 0;
  private finishedLocalMs: number | null = null;
  private goShownUntil = 0;
  private lanes = new Map<string, Lane>();
  private lanesKey = '';
  private progress = new Map<string, PlayerProgress>();
  private readonly timer: number;
  private readonly detachInput: () => void;

  private readonly textEl: HTMLElement;
  private readonly input: HTMLTextAreaElement;
  private readonly countdownEl: HTMLElement;
  private readonly focusHint: HTMLElement;

  constructor(
    room: RoomSnapshot,
    private readonly you: string,
    private readonly sendKeys: (keys: string) => void,
    onLeave: () => void,
  ) {
    this.text = room.text!.text;
    this.mode = room.mode === 'sudden' || room.mode === 'blind' || room.mode === 'obstacle' ? room.mode : 'race';
    this.chunks = this.mode === 'blind' ? blindChunks(this.text) : undefined;
    this.participant = room.players.find((p) => p.id === you)?.inGame ?? false;
    const info = MODE_INFO[this.mode];
    const rule =
      this.mode === 'sudden'
        ? '<p class="rule-note">🎯 Un solo error y quedas eliminado.</p>'
        : this.mode === 'blind'
          ? '<p class="rule-note">👻 El tramo que escribes se oculta en cuanto lo empiezas: léelo antes.</p>'
          : this.mode === 'obstacle'
            ? '<p class="rule-note">🚧 Cuidado con las mayúsculas, los números y los signos.</p>'
            : '';

    this.el = html(`
      <section class="screen race">
        <header class="race-top">
          <span class="room-tag">Sala <b>${esc(room.code)}</b></span>
          ${this.mode !== 'race' ? `<span class="mode-tag">${info.icon} ${info.name}</span>` : ''}
          <span class="clock" title="Tiempo">0:00</span>
          <button class="btn ghost small leave">Salir</button>
        </header>
        <div class="track"></div>
        ${rule}
        <div class="typing-box ${this.participant ? '' : 'spectating'} ${this.mode}">
          <div class="text"></div>
          <textarea class="typing-input" aria-label="Escribe aquí el texto" autocomplete="off" autocorrect="off"
            autocapitalize="off" spellcheck="false" rows="1"></textarea>
          <div class="overlay countdown"></div>
          <div class="overlay focus-hint" hidden>Haz clic aquí para seguir escribiendo</div>
        </div>
        <div class="stats">
          <div class="stat"><b class="stat-wpm">0</b><span>ppm</span></div>
          <div class="stat"><b class="stat-acc">100%</b><span>precisión</span></div>
          <div class="stat"><b class="stat-progress">0%</b><span>progreso</span></div>
        </div>
        ${this.participant ? '' : '<p class="note">Has llegado con la carrera empezada: estás mirando. Entrarás en la siguiente.</p>'}
      </section>`);

    this.textEl = $(this.el, '.text');
    this.input = $(this.el, '.typing-input');
    this.countdownEl = $(this.el, '.countdown');
    this.focusHint = $(this.el, '.focus-hint');

    $(this.el, '.leave').addEventListener('click', onLeave);
    $(this.el, '.typing-box').addEventListener('mousedown', (e) => {
      if (e.target !== this.input) {
        e.preventDefault();
        this.input.focus();
      }
    });
    this.input.addEventListener('focus', () => this.updateFocusHint());
    this.input.addEventListener('blur', () => this.updateFocusHint());
    this.detachInput = attachTypingInput(this.input, (keys) => this.onKeys(keys));

    this.renderText();
    this.update(room);
    this.timer = window.setInterval(() => this.tick(), 100);
    if (this.participant) this.input.focus();
  }

  update(room: RoomSnapshot): void {
    if (room.phase === 'countdown' && room.countdownMs !== undefined) {
      this.countdownEnd = performance.now() + room.countdownMs;
    }
    if (room.phase === 'playing' && !this.racing) {
      this.racing = true;
      this.startLocal = performance.now() - (room.elapsedMs ?? 0);
      this.timeLimitMs = room.timeLimitMs ?? 0;
      this.goShownUntil = performance.now() + 700;
      if (this.participant) this.input.focus();
    }
    this.syncLanes(room.players.filter((p) => p.inGame));
    if (room.progress) this.setProgress(room.progress);
    this.tick();
  }

  setProgress(progress: PlayerProgress[]): void {
    for (const p of progress) this.progress.set(p.id, p);
    for (const [id, lane] of this.lanes) {
      const p = this.progress.get(id);
      if (!p) continue;
      if (id !== this.you) this.placeCar(lane, p.pos);
      lane.wpm.textContent = `${p.wpm} ppm`;
      this.setBadge(lane, p.place, p.dead);
    }
  }

  resync(typing: TypingState): void {
    this.typing = typing;
    this.renderText();
    this.renderOwn();
  }

  destroy(): void {
    clearInterval(this.timer);
    this.detachInput();
  }

  // ---------------------------------------------------------------

  private get canType(): boolean {
    return this.racing && this.participant && this.finishedLocalMs === null && !this.dead;
  }

  private onKeys(keys: string): void {
    if (!this.canType) return;
    const errorsBefore = this.typing.errors;
    this.typing = applyKeys(this.text, this.typing, keys);
    this.sendKeys(keys);
    if (this.mode === 'sudden' && this.typing.errors > errorsBefore) {
      // Muerte súbita: fuera al primer error
      this.dead = true;
      this.finishedLocalMs = performance.now() - this.startLocal;
      this.input.blur();
      this.el.classList.add('dead');
    } else if (isFinished(this.text, this.typing)) {
      this.finishedLocalMs = performance.now() - this.startLocal;
      this.input.blur();
      this.el.classList.add('finished');
    }
    this.renderText();
    this.renderOwn();
  }

  private tick(): void {
    const now = performance.now();

    // Cuenta atrás y "¡Ya!"
    if (this.dead) {
      this.countdownEl.innerHTML = '<div class="out-msg"><b>💀 Eliminado</b><span>Un error y fuera. Mira cómo acaban los demás.</span></div>';
      this.countdownEl.hidden = false;
    } else if (!this.racing) {
      const left = Math.ceil((this.countdownEnd - now) / 1000);
      this.countdownEl.textContent = left > 0 ? String(left) : '¡Ya!';
      this.countdownEl.hidden = false;
    } else if (now < this.goShownUntil) {
      this.countdownEl.textContent = '¡Ya!';
      this.countdownEl.hidden = false;
    } else {
      this.countdownEl.hidden = true;
    }

    if (this.racing) {
      const elapsed = this.finishedLocalMs ?? now - this.startLocal;
      const clock = $(this.el, '.clock');
      clock.textContent = formatTime(elapsed);
      clock.classList.toggle('warn', this.timeLimitMs - elapsed < 15_000 && this.finishedLocalMs === null);
      clock.title = `Tiempo límite: ${formatTime(this.timeLimitMs)}`;
    }
    this.renderOwnStats();
    this.updateFocusHint();
  }

  private updateFocusHint(): void {
    this.focusHint.hidden = !this.canType || document.activeElement === this.input || now() < this.goShownUntil;
  }

  private renderText(): void {
    this.textEl.innerHTML = renderTypingHtml(this.text, this.typing.typed, { blind: this.chunks });
  }

  private renderOwn(): void {
    const lane = this.lanes.get(this.you);
    if (lane) this.placeCar(lane, correctPrefix(this.text, this.typing.typed));
    this.renderOwnStats();
  }

  private renderOwnStats(): void {
    if (!this.participant) return;
    const cp = correctPrefix(this.text, this.typing.typed);
    const elapsed = this.finishedLocalMs ?? (this.racing ? performance.now() - this.startLocal : 0);
    $(this.el, '.stat-wpm').textContent = String(Math.round(computeWpm(cp, elapsed)));
    $(this.el, '.stat-acc').textContent = formatPct(computeAccuracy(this.typing));
    $(this.el, '.stat-progress').textContent = formatPct(cp / this.text.length);
  }

  private syncLanes(racers: PlayerInfo[]): void {
    const key = racers.map((p) => `${p.id}:${p.connected}:${p.name}`).join('|');
    if (key === this.lanesKey) return;
    this.lanesKey = key;

    const track = $(this.el, '.track');
    track.textContent = '';
    this.lanes.clear();
    // Tu coche siempre arriba
    const sorted = [...racers].sort((a, b) => (a.id === this.you ? -1 : b.id === this.you ? 1 : 0));
    for (const p of sorted) {
      const el = html(`
        <div class="lane ${p.id === this.you ? 'me' : ''} ${p.connected ? '' : 'offline'}" style="--c:${colorOf(p.color)}">
          <span class="lane-name">${esc(p.name)}${p.id === this.you ? ' <small>(tú)</small>' : ''}${p.connected ? '' : ' <small>desconectado</small>'}</span>
          <div class="lane-road">
            <div class="lane-rail"><div class="car">${carSvg(colorOf(p.color))}</div></div>
            <div class="flag" aria-hidden="true"></div>
          </div>
          <span class="lane-badge"></span>
          <span class="lane-wpm">0 ppm</span>
        </div>`);
      const lane: Lane = { el, car: $(el, '.car'), wpm: $(el, '.lane-wpm'), badge: $(el, '.lane-badge') };
      this.lanes.set(p.id, lane);
      track.append(el);

      const prog = this.progress.get(p.id);
      const pos = p.id === this.you ? correctPrefix(this.text, this.typing.typed) : (prog?.pos ?? 0);
      this.placeCar(lane, pos);
      if (prog) {
        lane.wpm.textContent = `${prog.wpm} ppm`;
        this.setBadge(lane, prog.place, prog.dead);
      }
    }
  }

  private placeCar(lane: Lane, pos: number): void {
    lane.car.style.setProperty('--p', String(pos / this.text.length));
  }

  private setBadge(lane: Lane, place: number | null, dead?: boolean): void {
    lane.badge.textContent = dead ? '💀' : place === null ? '' : `${place}º`;
    lane.el.classList.toggle('arrived', place !== null);
    lane.el.classList.toggle('dead', !!dead);
  }
}

function now(): number {
  return performance.now();
}
