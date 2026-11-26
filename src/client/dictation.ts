import { dictationAccuracy, normalizeDictation } from '../shared/freetype.ts';
import type { DictationSnapshot, PlayerInfo, RoomSnapshot } from '../shared/protocol.ts';
import { FreeTyper, KEY_SUBMIT, freeStatusHtml } from './free-view.ts';
import { TypingBox } from './typing-view.ts';
import { $, esc, formatPct, html } from './ui.ts';

const MAX_REPLAYS = 2;

/** Lee la frase en voz alta con la voz del navegador (en español si la hay). */
function speak(text: string): boolean {
  if (typeof speechSynthesis === 'undefined') return false;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'es-ES';
  u.rate = 0.85;
  const voice = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith('es'));
  if (voice) u.voice = voice;
  speechSynthesis.speak(u);
  return true;
}

/** Pantalla de Dictado. */
export class DictationView {
  readonly el: HTMLElement;
  private readonly participant: boolean;
  private players = new Map<string, PlayerInfo>();
  private state: DictationSnapshot | null = null;
  private playing = false;
  private countdownEnd = 0;
  private phaseEndLocal = 0;
  private roundPhase = '';
  private replays = 0;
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
      () => this.playing && this.participant && this.state?.phase === 'listen' && !this.typer.state.submitted,
      (k) => this.onKeys(k),
      'pick-box free-box',
    );
    this.el = html(`
      <section class="screen race dictation">
        <header class="race-top">
          <span class="room-tag">Sala <b>${esc(room.code)}</b></span>
          <span class="mode-tag">🎧 Dictado</span>
          <span class="round-tag"></span>
          <span class="clock"></span>
          <button class="btn ghost small leave">Salir</button>
        </header>
        <div class="scoreboard"></div>
        <div class="round-bar"><div class="round-fill"></div></div>
        <div class="card dictation-card">
          <button class="btn listen">🔊 Escuchar</button>
          <div class="dictation-reveal"></div>
        </div>
        <div class="box-slot"></div>
        <div class="submit-row"><button class="btn primary submit">Entregar (Intro)</button></div>
        <p class="rule-note">Escribe lo que oyes. Las tildes cuentan; las mayúsculas y los signos, no.</p>
      </section>`);
    $(this.el, '.box-slot').replaceWith(this.box.el);
    $(this.el, '.leave').addEventListener('click', onLeave);
    $(this.el, '.listen').addEventListener('click', () => {
      if (!this.state || this.replays > MAX_REPLAYS) return;
      speak(this.state.phrase);
      this.replays++;
      this.renderListen();
      this.box.focus();
    });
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
    if (room.dictation) this.setState(room.dictation);
    this.tick();
  }

  setState(state: DictationSnapshot): void {
    const key = `${state.round}:${state.phase}`;
    if (key !== this.roundPhase) {
      this.roundPhase = key;
      this.phaseEndLocal = performance.now() + state.leftMs;
      if (state.phase === 'listen') {
        this.typer.reset();
        this.replays = 0;
        // Se intenta leer sola; si el navegador lo bloquea, queda el botón
        if (this.participant && speak(state.phrase)) this.replays = 1;
        if (this.participant) this.box.focus();
      }
    }
    this.state = state;
    this.render();
  }

  destroy(): void {
    clearInterval(this.timer);
    this.box.destroy();
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  }

  private onKeys(keys: string): void {
    if (this.state?.phase !== 'listen' || this.typer.state.submitted) return;
    this.typer.type(keys, 300);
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

  private renderListen(): void {
    const btn = $<HTMLButtonElement>(this.el, '.listen');
    const left = MAX_REPLAYS + 1 - this.replays;
    btn.textContent = this.replays === 0 ? '🔊 Escuchar' : `🔊 Repetir (${Math.max(0, left)})`;
    btn.disabled = left <= 0 || this.state?.phase !== 'listen';
    btn.hidden = this.state?.phase !== 'listen';
  }

  private render(): void {
    const st = this.state;
    if (!st) return;
    $(this.el, '.round-tag').textContent = st.round ? `Frase ${st.round}/${st.rounds}` : '';
    $(this.el, '.scoreboard').innerHTML = freeStatusHtml(this.players, st.players, st.scores, this.you);
    this.renderListen();
    const reveal = $(this.el, '.dictation-reveal');
    if (st.phase === 'reveal') {
      const mine = st.players.find((p) => p.id === this.you);
      const typed = mine?.text ?? this.typer.state.text;
      const exp = normalizeDictation(st.phrase).split(' ');
      const got = normalizeDictation(typed).split(' ');
      const words = exp
        .map((w, i) => `<span class="${got[i] === w ? 'ok' : 'bad'}">${esc(w)}${got[i] !== w && got[i] ? `<small>${esc(got[i]!)}</small>` : ''}</span>`)
        .join(' ');
      reveal.innerHTML = `<div class="phrase">«${esc(st.phrase)}»</div><div class="diff">${words}</div>
        <div class="muted">${formatPct(dictationAccuracy(typed, st.phrase))} de acierto${mine?.points != null ? ` · +${mine.points} puntos` : ''}</div>`;
    } else {
      reveal.innerHTML = st.round ? '' : '<span class="muted">Preparados…</span>';
    }
    this.box.textEl.innerHTML = this.typer.html(st.phase === 'listen' ? 'Escribe lo que oyes…' : '');
    ($(this.el, '.submit') as HTMLButtonElement).disabled = st.phase !== 'listen' || this.typer.state.submitted;
  }
}
