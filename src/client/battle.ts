import {
  STACK_CAPACITY,
  applyBattleKeys,
  initialBattleTyping,
  type BattleTyping,
  type BattleWord,
} from '../shared/battle.ts';
import type { BattlePlayerState, BattleSnapshot, PlayerInfo, RoomSnapshot } from '../shared/protocol.ts';
import { attachTypingInput } from './input.ts';
import { $, colorOf, esc, formatTime, html } from './ui.ts';

interface RivalCard {
  el: HTMLElement;
  fill: HTMLElement;
  word: HTMLElement;
  status: HTMLElement;
  combo: HTMLElement;
}

/** Pantalla del modo Batalla (cuenta atrás + partida). */
export class BattleView {
  readonly el: HTMLElement;
  private readonly participant: boolean;
  private readonly solo: boolean;
  private players = new Map<string, PlayerInfo>();
  private playing = false;
  private startLocal = 0;
  private countdownEnd = 0;
  private goShownUntil = 0;

  /** Estado confirmado por el servidor para mí y teclas aún sin confirmar. */
  private mine: BattlePlayerState | null = null;
  private local: BattleTyping = initialBattleTyping();
  private unacked: { s: number; k: string }[] = [];
  private seq = 0;
  private lastGarbage = 0;

  private rivals = new Map<string, RivalCard>();
  private rivalsKey = '';
  private readonly timer: number;
  private readonly detachInput: () => void;

  private readonly column: HTMLElement;
  private readonly input: HTMLTextAreaElement;
  private readonly countdownEl: HTMLElement;
  private readonly focusHint: HTMLElement;
  private readonly comboEl: HTMLElement;
  private readonly incomingEl: HTMLElement;
  private readonly outEl: HTMLElement;
  private readonly toasts: HTMLElement;

  constructor(
    room: RoomSnapshot,
    private readonly you: string,
    private readonly sendKeys: (keys: string, seq: number) => void,
    onLeave: () => void,
  ) {
    const me = room.players.find((p) => p.id === you);
    this.participant = me?.inGame ?? false;
    this.solo = room.players.filter((p) => p.inGame).length === 1;

    this.el = html(`
      <section class="screen battle ${this.solo ? 'solo' : ''}">
        <header class="race-top">
          <span class="room-tag">Sala <b>${esc(room.code)}</b></span>
          <span class="mode-tag">${this.solo ? 'Supervivencia' : 'Batalla'}</span>
          <span class="clock">0:00</span>
          <button class="btn ghost small leave">Salir</button>
        </header>
        <div class="arena">
          <div class="my-side" ${this.participant ? '' : 'hidden'}>
            <div class="column-box">
              <div class="incoming" hidden></div>
              <div class="column" style="--cap:${STACK_CAPACITY}"></div>
              <textarea class="typing-input" aria-label="Escribe la palabra de abajo" autocomplete="off"
                autocorrect="off" autocapitalize="off" spellcheck="false" rows="1"></textarea>
              <div class="overlay countdown"></div>
              <div class="overlay focus-hint" hidden>Haz clic aquí para seguir escribiendo</div>
              <div class="overlay out" hidden></div>
            </div>
            <div class="combo-bar"><span class="combo">Combo ×0</span><span class="combo-hint">cada 3 sin fallos = ataque</span></div>
          </div>
          <div class="rivals"></div>
        </div>
        ${this.participant ? '' : '<p class="note">Has llegado con la batalla empezada: estás mirando. Entrarás en la siguiente.</p>'}
        <div class="toasts" aria-live="polite"></div>
      </section>`);

    this.column = $(this.el, '.column');
    this.input = $(this.el, '.typing-input');
    this.countdownEl = $(this.el, '.countdown');
    this.focusHint = $(this.el, '.focus-hint');
    this.comboEl = $(this.el, '.combo');
    this.incomingEl = $(this.el, '.incoming');
    this.outEl = $(this.el, '.out');
    this.toasts = $(this.el, '.toasts');

    $(this.el, '.leave').addEventListener('click', onLeave);
    $(this.el, '.column-box').addEventListener('mousedown', (e) => {
      if (e.target !== this.input) {
        e.preventDefault();
        this.input.focus();
      }
    });
    this.input.addEventListener('focus', () => this.updateFocusHint());
    this.input.addEventListener('blur', () => this.updateFocusHint());
    this.detachInput = attachTypingInput(this.input, (keys) => this.onKeys(keys));

    this.update(room);
    this.timer = window.setInterval(() => this.tick(), 100);
    if (this.participant) this.input.focus();
  }

  update(room: RoomSnapshot): void {
    this.players = new Map(room.players.map((p) => [p.id, p]));
    if (room.phase === 'countdown' && room.countdownMs !== undefined) {
      this.countdownEnd = performance.now() + room.countdownMs;
    }
    if (room.phase === 'playing' && !this.playing) {
      this.playing = true;
      this.startLocal = performance.now() - (room.battle?.elapsedMs ?? 0);
      this.goShownUntil = performance.now() + 700;
      if (this.participant) this.input.focus();
    }
    if (room.battle) this.setState(room.battle);
    else this.renderColumn();
    this.tick();
  }

  setState(state: BattleSnapshot): void {
    if (this.playing) this.startLocal = Math.min(this.startLocal, performance.now() - state.elapsedMs + 50);
    const mine = state.players.find((p) => p.id === this.you);
    if (mine) {
      this.mine = mine;
      // Tras recargar la página, seguir la numeración que ya conoce el servidor
      if (this.seq < mine.ack) this.seq = mine.ack;
      // Reconciliar: estado del servidor + teclas que aún no ha procesado
      this.unacked = this.unacked.filter((u) => u.s > mine.ack);
      let local: BattleTyping = {
        ...initialBattleTyping(mine.stack),
        typed: mine.typed,
        combo: mine.combo,
        wordErr: mine.wordErr,
      };
      for (const u of this.unacked) local = applyBattleKeys(local, u.k).state;
      this.local = local;

      // Sacudida cuando llegan palabras basura
      const garbage = mine.stack.filter((w) => w.g).length;
      if (garbage > this.lastGarbage) this.shake();
      this.lastGarbage = garbage;

      this.incomingEl.hidden = mine.pending === 0;
      this.incomingEl.textContent = `⚠ Llegan ${mine.pending} palabra${mine.pending === 1 ? '' : 's'} basura`;
      this.renderColumn();
    }
    this.syncRivals(state.players);
    for (const p of state.players) {
      const card = this.rivals.get(p.id);
      if (card) this.renderRival(card, p);
    }
  }

  onAttack(from: string, to: string | null, count: number, canceled: number): void {
    const name = (id: string | null) => (id ? esc(this.players.get(id)?.name ?? '¿?') : '');
    if (from === this.you) {
      if (count > 0) this.toast(`⚔️ ¡Ataque! +${count} para ${name(to)}`, 'good');
      if (canceled > 0) this.toast(`🛡️ Has anulado ${canceled}`, 'good');
    } else if (to === this.you) {
      this.toast(`💥 ${name(from)} te ataca: +${count}`, 'bad');
    }
    const card = to ? this.rivals.get(to) : null;
    if (card && count > 0) {
      card.el.classList.remove('hit');
      void card.el.offsetWidth;
      card.el.classList.add('hit');
    }
  }

  destroy(): void {
    clearInterval(this.timer);
    this.detachInput();
  }

  // ---------------------------------------------------------------

  private get alive(): boolean {
    return this.mine?.alive ?? true;
  }

  private get canType(): boolean {
    return this.playing && this.participant && this.alive;
  }

  private onKeys(keys: string): void {
    if (!this.canType) return;
    this.seq++;
    this.unacked.push({ s: this.seq, k: keys });
    const before = this.local.combo;
    this.local = applyBattleKeys(this.local, keys).state;
    if (this.local.combo > before) this.bumpCombo();
    this.sendKeys(keys, this.seq);
    this.renderColumn();
  }

  private tick(): void {
    const now = performance.now();
    if (!this.playing) {
      const left = Math.ceil((this.countdownEnd - now) / 1000);
      this.countdownEl.textContent = left > 0 ? String(left) : '¡Ya!';
      this.countdownEl.hidden = false;
    } else {
      this.countdownEl.textContent = '¡Ya!';
      this.countdownEl.hidden = now >= this.goShownUntil;
      if (this.alive || !this.participant) $(this.el, '.clock').textContent = formatTime(now - this.startLocal);
    }

    if (this.participant && this.mine && !this.mine.alive) {
      this.outEl.hidden = false;
      this.outEl.innerHTML = this.solo
        ? `<div><b>¡Desbordado!</b><span>Has aguantado ${$(this.el, '.clock').textContent}</span></div>`
        : `<div><b>Eliminado</b><span>Puesto ${this.mine.place}º · mira cómo acaba</span></div>`;
    }
    this.updateFocusHint();
  }

  private updateFocusHint(): void {
    this.focusHint.hidden =
      !this.canType || document.activeElement === this.input || performance.now() < this.goShownUntil;
  }

  private renderColumn(): void {
    const { stack, typed, combo } = this.local;
    const fill = stack.length / STACK_CAPACITY;
    this.column.classList.toggle('warn', fill >= 0.6 && fill < 0.85);
    this.column.classList.toggle('danger', fill >= 0.85);
    this.renderWords(stack.slice(0, STACK_CAPACITY + 2), typed);
    this.comboEl.textContent = `Combo ×${combo}`;
    this.comboEl.classList.toggle('hot', combo >= 3);
  }

  /**
   * Actualiza la columna reutilizando los elementos existentes: las palabras
   * sólo salen por abajo y entran por arriba, así que basta con quitar las que
   * ya no están y añadir las nuevas (que son las únicas que se animan).
   */
  private renderWords(words: BattleWord[], typed: string): void {
    if (words.length === 0) {
      this.column.innerHTML = this.playing
        ? '<div class="column-empty">✨ ¡Columna limpia!<span>Ahora llega la siguiente palabra</span></div>'
        : '';
      return;
    }
    const keep = new Set(words.map((w) => String(w.i)));
    const existing = new Map<string, HTMLElement>();
    for (const el of [...this.column.children] as HTMLElement[]) {
      if (el.dataset.k && keep.has(el.dataset.k)) existing.set(el.dataset.k, el);
      else el.remove();
    }
    const current = [...existing.keys()];
    const inOrder = current.every((k, idx) => k === String(words[idx]?.i));
    if (!inOrder) {
      this.column.textContent = '';
      existing.clear();
    }

    words.forEach((w, idx) => {
      const key = String(w.i);
      let el = existing.get(key);
      if (!el) {
        el = document.createElement('div');
        el.dataset.k = key;
        el.className = 'bword new';
        el.addEventListener('animationend', () => el!.classList.remove('new'), { once: true });
        this.column.append(el);
      }
      el.classList.toggle('garbage', !!w.g);
      el.classList.toggle('current', idx === 0);
      const markup = idx === 0 ? currentWord(w, typed) : esc(w.w);
      if (el.dataset.html !== markup) {
        el.innerHTML = markup;
        el.dataset.html = markup;
      }
    });
  }

  private bumpCombo(): void {
    this.comboEl.classList.remove('bump');
    void this.comboEl.offsetWidth;
    this.comboEl.classList.add('bump');
  }

  private shake(): void {
    const box = $(this.el, '.column-box');
    box.classList.remove('shake');
    void box.offsetWidth;
    box.classList.add('shake');
  }

  private toast(markup: string, kind: 'good' | 'bad'): void {
    const t = html(`<div class="toast ${kind}">${markup}</div>`);
    this.toasts.append(t);
    setTimeout(() => t.remove(), 2200);
  }

  private syncRivals(states: BattlePlayerState[]): void {
    // Los participantes ven a los rivales; los espectadores, a todos
    const shown = states.filter((s) => !this.participant || s.id !== this.you);
    const key = shown.map((s) => `${s.id}:${this.players.get(s.id)?.connected}`).join('|');
    if (key === this.rivalsKey) return;
    this.rivalsKey = key;

    const box = $(this.el, '.rivals');
    box.textContent = '';
    this.rivals.clear();
    for (const s of shown) {
      const info = this.players.get(s.id);
      const el = html(`
        <div class="rival ${info?.connected === false ? 'offline' : ''}" style="--c:${colorOf(info?.color ?? 0)}">
          <div class="rival-head"><i class="dot"></i><span class="rival-name">${esc(info?.name ?? '¿?')}</span><span class="rival-combo"></span></div>
          <div class="rival-meter"><div class="rival-fill"></div></div>
          <div class="rival-word"></div>
          <div class="rival-status"></div>
        </div>`);
      const card: RivalCard = {
        el,
        fill: $(el, '.rival-fill'),
        word: $(el, '.rival-word'),
        status: $(el, '.rival-status'),
        combo: $(el, '.rival-combo'),
      };
      this.rivals.set(s.id, card);
      box.append(el);
    }
  }

  private renderRival(card: RivalCard, s: BattlePlayerState): void {
    const fill = Math.min(1, s.stack.length / STACK_CAPACITY);
    card.fill.style.width = `${fill * 100}%`;
    card.el.classList.toggle('danger', fill >= 0.85);
    card.el.classList.toggle('dead', !s.alive);
    card.combo.textContent = s.combo >= 2 ? `×${s.combo}` : '';
    const w = s.stack[0];
    card.word.innerHTML = s.alive && w ? currentWord(w, s.typed) : '';
    card.status.textContent = !s.alive
      ? s.place === 1
        ? '🏆 Ganador'
        : `Eliminado · ${s.place}º`
      : s.pending > 0
        ? `⚠ +${s.pending} en camino`
        : `${s.stack.length}/${STACK_CAPACITY} palabras`;
  }
}

/** La palabra actual con lo escrito resaltado (verde bien, rojo mal). */
function currentWord(word: BattleWord, typed: string): string {
  const w = word.w;
  let out = '';
  const n = Math.max(w.length, typed.length);
  let broken = false;
  for (let i = 0; i < n; i++) {
    if (i === typed.length) out += '<span class="caret"></span>';
    if (i < typed.length) {
      broken ||= typed[i] !== w[i];
      const ok = !broken;
      out += `<span class="${ok ? 'ok' : 'bad'}">${esc(ok ? w[i]! : (w[i] ?? typed[i]!))}</span>`;
    } else {
      out += esc(w[i]!);
    }
  }
  return out;
}
