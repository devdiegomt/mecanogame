import type { PlayerInfo, PotatoSnapshot, RoomSnapshot } from '../shared/protocol.ts';
import { applyKeys, initialTyping, isFinished, type TypingState } from '../shared/typing.ts';
import { TypingBox, renderTypingHtml } from './typing-view.ts';
import { $, colorOf, esc, html } from './ui.ts';

/** Pantalla de Patata caliente. */
export class PotatoView {
  readonly el: HTMLElement;
  private readonly participant: boolean;
  private players = new Map<string, PlayerInfo>();
  private state: PotatoSnapshot | null = null;
  private playing = false;
  private countdownEnd = 0;
  private pass = -1;
  private typing: TypingState = initialTyping();
  private passedLocal = false;
  private readonly box: TypingBox;
  private readonly timer: number;

  constructor(
    room: RoomSnapshot,
    private readonly you: string,
    private readonly sendKeys: (keys: string, pass: number) => void,
    onLeave: () => void,
  ) {
    this.participant = room.players.find((p) => p.id === you)?.inGame ?? false;
    this.box = new TypingBox(
      () => this.canType,
      (k) => this.onKeys(k),
    );
    this.el = html(`
      <section class="screen race potato">
        <header class="race-top">
          <span class="room-tag">Sala <b>${esc(room.code)}</b></span>
          <span class="mode-tag">💣 Patata caliente</span>
          <span class="clock"></span>
          <button class="btn ghost small leave">Salir</button>
        </header>
        <div class="potato-ring"></div>
        <div class="turn-banner"></div>
        <div class="box-slot"></div>
        <p class="rule-note">Quien tiene la bomba escribe la frase para pasarla. La mecha es secreta: ¡date prisa!</p>
      </section>`);
    $(this.el, '.box-slot').replaceWith(this.box.el);
    $(this.el, '.leave').addEventListener('click', onLeave);
    this.update(room);
    this.timer = window.setInterval(() => this.tick(), 100);
  }

  private get canType(): boolean {
    const st = this.state;
    return this.playing && this.participant && !!st && st.holder === this.you && !st.boom && !this.passedLocal;
  }

  update(room: RoomSnapshot): void {
    this.players = new Map(room.players.map((p) => [p.id, p]));
    if (room.phase === 'countdown' && room.countdownMs !== undefined) this.countdownEnd = performance.now() + room.countdownMs;
    if (room.phase === 'playing') this.playing = true;
    if (room.potato) this.setState(room.potato);
    this.tick();
  }

  setState(state: PotatoSnapshot): void {
    if (state.pass !== this.pass) {
      this.pass = state.pass;
      this.typing = initialTyping();
      this.passedLocal = false;
      if (state.holder === this.you && this.playing) this.box.focus();
    } else if (state.holder !== this.you) {
      // Mirar cómo escribe quien tiene la bomba
      this.typing = { ...initialTyping(), typed: state.typed };
    }
    this.state = state;
    this.render();
  }

  destroy(): void {
    clearInterval(this.timer);
    this.box.destroy();
  }

  private onKeys(keys: string): void {
    const st = this.state!;
    this.typing = applyKeys(st.phrase, this.typing, keys);
    this.sendKeys(keys, st.pass);
    if (isFinished(st.phrase, this.typing)) this.passedLocal = true;
    this.render();
  }

  private tick(): void {
    const now = performance.now();
    const st = this.state;
    if (!this.playing) {
      const left = Math.ceil((this.countdownEnd - now) / 1000);
      this.box.overlay(left > 0 ? String(left) : '¡Ya!');
    } else if (st?.boom) {
      const victim = this.players.get(st.boom.victim)?.name ?? '¿?';
      const lives = st.lives[st.boom.victim] ?? 0;
      this.box.overlay(
        `<div class="out-msg"><b>💥 ¡BOOM!</b><span>${st.boom.victim === this.you ? 'Te ha explotado a ti' : `Le explota a ${esc(victim)}`} · ${
          lives > 0 ? `le quedan ${lives} ❤️` : 'eliminado'
        }</span></div>`,
      );
    } else if (this.passedLocal) {
      this.box.overlay('<div class="out-msg ok"><b>✓ ¡Pasada!</b></div>');
    } else {
      this.box.overlay(null);
    }
  }

  private render(): void {
    const st = this.state;
    if (!st) return;
    // Cuanto más tiempo lleva encendida, más tiembla la bomba
    const heat = Math.min(1, st.fuseMs / 25_000);
    $(this.el, '.potato-ring').innerHTML = st.order
      .map((id) => {
        const p = this.players.get(id);
        const lives = st.lives[id] ?? 0;
        const holder = st.holder === id;
        return `<div class="potato-player ${holder ? 'holder' : ''} ${lives === 0 ? 'out' : ''} ${id === this.you ? 'me' : ''}"
            style="--c:${colorOf(p?.color ?? 0)}; --heat:${heat.toFixed(2)}">
          <span class="bomb" aria-hidden="true">${holder ? '💣' : lives === 0 ? '💀' : ''}</span>
          <b>${esc(p?.name ?? '¿?')}${id === this.you ? ' <small>(tú)</small>' : ''}</b>
          <span class="hearts">${'❤️'.repeat(lives)}${'🖤'.repeat(Math.max(0, st.maxLives - lives))}</span>
          <small class="muted">${st.passes[id] ?? 0} pases</small>
        </div>`;
      })
      .join('');

    const banner = $(this.el, '.turn-banner');
    const holderName = st.holder ? this.players.get(st.holder)?.name : null;
    if (st.boom || !st.holder) {
      banner.textContent = 'Preparando otra bomba…';
      banner.className = 'turn-banner';
    } else if (st.holder === this.you) {
      banner.textContent = '💣 ¡Tienes la bomba! Escribe la frase para pasarla';
      banner.className = 'turn-banner mine hot';
    } else {
      banner.textContent = `💣 ${holderName ?? '¿?'} tiene la bomba`;
      banner.className = 'turn-banner';
    }
    this.box.textEl.innerHTML = st.phrase
      ? renderTypingHtml(st.phrase, this.typing.typed, { noCaret: st.holder !== this.you })
      : '';
    this.box.el.classList.toggle('not-my-turn', st.holder !== this.you);
  }
}
