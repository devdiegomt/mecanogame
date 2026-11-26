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
import { $, carSvg, colorOf, esc, formatPct, formatTime, html } from './ui.ts';

interface Lane {
  el: HTMLElement;
  car: HTMLElement;
  wpm: HTMLElement;
  badge: HTMLElement;
}

/** Pantalla de cuenta atrás + carrera. */
export class RaceView {
  readonly el: HTMLElement;
  private readonly text: string;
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
    this.participant = room.players.find((p) => p.id === you)?.inGame ?? false;

    this.el = html(`
      <section class="screen race">
        <header class="race-top">
          <span class="room-tag">Sala <b>${esc(room.code)}</b></span>
          <span class="clock" title="Tiempo">0:00</span>
          <button class="btn ghost small leave">Salir</button>
        </header>
        <div class="track"></div>
        <div class="typing-box ${this.participant ? '' : 'spectating'}">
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
      this.setBadge(lane, p.place);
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
    return this.racing && this.participant && this.finishedLocalMs === null;
  }

  private onKeys(keys: string): void {
    if (!this.canType) return;
    this.typing = applyKeys(this.text, this.typing, keys);
    this.sendKeys(keys);
    if (isFinished(this.text, this.typing)) {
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
    if (!this.racing) {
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
    const { text } = this;
    const typed = this.typing.typed;
    const cp = correctPrefix(text, typed);
    const errEnd = typed.length;
    let wordEnd = text.indexOf(' ', errEnd);
    if (wordEnd === -1) wordEnd = text.length;

    const errChars = [...text.slice(cp, errEnd)]
      .map((c) => `<span class="err${c === ' ' ? ' sp' : ''}">${esc(c)}</span>`)
      .join('');
    const caret = cp === text.length ? '' : '<span class="caret"></span>';

    this.textEl.innerHTML =
      `<span class="done">${esc(text.slice(0, cp))}</span>` +
      errChars +
      caret +
      `<span class="word">${esc(text.slice(errEnd, wordEnd))}</span>` +
      `<span class="rest">${esc(text.slice(wordEnd))}</span>`;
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
        this.setBadge(lane, prog.place);
      }
    }
  }

  private placeCar(lane: Lane, pos: number): void {
    lane.car.style.setProperty('--p', String(pos / this.text.length));
  }

  private setBadge(lane: Lane, place: number | null): void {
    lane.badge.textContent = place === null ? '' : `${place}º`;
    lane.el.classList.toggle('arrived', place !== null);
  }
}

function now(): number {
  return performance.now();
}
