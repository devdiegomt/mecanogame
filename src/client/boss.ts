import { applyBattleKeys, initialBattleTyping, type BattleTyping } from '../shared/battle.ts';
import type { BossFighter, BossSnapshot, PlayerInfo, RoomSnapshot } from '../shared/protocol.ts';
import { TypingBox } from './typing-view.ts';
import { $, colorOf, esc, formatTime, html } from './ui.ts';

/** Pantalla de Uno contra todos. */
export class BossView {
  readonly el: HTMLElement;
  private readonly participant: boolean;
  private players = new Map<string, PlayerInfo>();
  private state: BossSnapshot | null = null;
  private playing = false;
  private countdownEnd = 0;
  private endLocal = 0;
  private local: BattleTyping = initialBattleTyping();
  private unacked: { s: number; k: string }[] = [];
  private seq = 0;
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
      () => this.canType,
      (k) => this.onKeys(k),
      'boss-box',
    );
    this.el = html(`
      <section class="screen race boss">
        <header class="race-top">
          <span class="room-tag">Sala <b>${esc(room.code)}</b></span>
          <span class="mode-tag">👑 Uno contra todos</span>
          <span class="clock"></span>
          <button class="btn ghost small leave">Salir</button>
        </header>
        <div class="boss-card"></div>
        <div class="team"></div>
        <div class="turn-banner"></div>
        <div class="box-slot"></div>
        <div class="next-words"></div>
      </section>`);
    $(this.el, '.box-slot').replaceWith(this.box.el);
    $(this.el, '.leave').addEventListener('click', onLeave);
    this.update(room);
    this.timer = window.setInterval(() => this.tick(), 100);
    if (this.participant) this.box.focus();
  }

  private get me(): BossFighter | undefined {
    return this.state?.fighters.find((f) => f.id === this.you);
  }

  private get canType(): boolean {
    return this.playing && this.participant && (this.me?.hp ?? 0) > 0;
  }

  private nameOf(id: string): string {
    if (id === 'bot') return 'Jefe automático';
    return this.players.get(id)?.name ?? '¿?';
  }

  update(room: RoomSnapshot): void {
    this.players = new Map(room.players.map((p) => [p.id, p]));
    if (room.phase === 'countdown' && room.countdownMs !== undefined) this.countdownEnd = performance.now() + room.countdownMs;
    if (room.phase === 'playing' && !this.playing) {
      this.playing = true;
      if (this.participant) this.box.focus();
    }
    if (room.bossFight) this.setState(room.bossFight);
    this.tick();
  }

  setState(state: BossSnapshot): void {
    this.state = state;
    this.endLocal = performance.now() + state.leftMs;
    const me = this.me;
    if (me) {
      if (this.seq < me.ack) this.seq = me.ack;
      this.unacked = this.unacked.filter((u) => u.s > me.ack);
      let local: BattleTyping = { ...initialBattleTyping(me.queue), typed: me.typed, wordErr: me.wordErr };
      for (const u of this.unacked) local = applyBattleKeys(local, u.k).state;
      this.local = local;
    }
    this.render();
  }

  destroy(): void {
    clearInterval(this.timer);
    this.box.destroy();
  }

  private onKeys(keys: string): void {
    this.seq++;
    this.unacked.push({ s: this.seq, k: keys });
    const { state, cleared } = applyBattleKeys(this.local, keys);
    this.local = state;
    this.sendKeys(keys, this.seq);
    if (cleared.length) this.flashHit();
    this.render();
  }

  private flashHit(): void {
    const target = this.state?.boss === this.you ? this.el.querySelector('.member.target') : $(this.el, '.boss-card');
    if (!target) return;
    target.classList.remove('hit');
    void (target as HTMLElement).offsetWidth;
    target.classList.add('hit');
  }

  private tick(): void {
    const now = performance.now();
    if (!this.playing) {
      const left = Math.ceil((this.countdownEnd - now) / 1000);
      this.box.overlay(left > 0 ? String(left) : '¡Ya!');
    } else if (this.participant && this.me && this.me.hp <= 0) {
      this.box.overlay('<div class="out-msg"><b>💀 KO</b><span>Te ha tumbado el jefe. Anima a tu equipo.</span></div>');
    } else {
      this.box.overlay(null);
    }
    if (this.playing) $(this.el, '.clock').textContent = formatTime(Math.max(0, this.endLocal - now));
  }

  private bar(f: BossFighter): string {
    const pct = Math.max(0, (f.hp / f.maxHp) * 100);
    return `<div class="hp"><div class="hp-fill" style="width:${pct}%"></div></div><span class="hp-num">${f.hp}/${f.maxHp}</span>`;
  }

  private render(): void {
    const st = this.state;
    if (!st) return;
    const boss = st.fighters.find((f) => f.id === st.boss)!;
    const bossColor = st.boss === 'bot' ? '#6b7280' : colorOf(this.players.get(st.boss)?.color ?? 0);
    const bossWord = boss.queue[0]?.w ?? '';
    $(this.el, '.boss-card').innerHTML = `
      <div class="boss-head" style="--c:${bossColor}">
        <span class="crown">👑</span><b>${esc(this.nameOf(st.boss))}${st.boss === this.you ? ' <small>(tú)</small>' : ''}</b>
        <span class="muted">${boss.damage} de daño hecho</span>
      </div>
      ${this.bar(boss)}
      <div class="boss-word">${st.boss === this.you ? '' : `escribe: <b>${esc(boss.typed)}</b>${esc(bossWord.slice(boss.typed.length))}`}</div>`;

    $(this.el, '.team').innerHTML = st.fighters
      .filter((f) => f.id !== st.boss)
      .map((f) => {
        const p = this.players.get(f.id);
        return `<div class="member ${f.hp <= 0 ? 'ko' : ''} ${st.target === f.id ? 'target' : ''} ${f.id === this.you ? 'me' : ''}"
          style="--c:${colorOf(p?.color ?? 0)}">
          <div class="member-head"><b>${esc(this.nameOf(f.id))}${f.id === this.you ? ' <small>(tú)</small>' : ''}</b>
            ${st.target === f.id ? '<span title="Próximo golpe del jefe">🎯</span>' : ''}${f.hp <= 0 ? '💀' : ''}</div>
          ${this.bar(f)}
          <small class="muted">${f.damage} de daño</small>
        </div>`;
      })
      .join('');

    const banner = $(this.el, '.turn-banner');
    if (!this.participant) {
      banner.textContent = 'Estás mirando la partida.';
      banner.className = 'turn-banner';
    } else if (st.boss === this.you) {
      const t = st.target ? this.nameOf(st.target) : '—';
      banner.textContent = `👑 Eres el jefe: cada palabra golpea a ${t}`;
      banner.className = 'turn-banner mine';
    } else {
      banner.textContent = '⚔️ Equipo: cada palabra daña al jefe. Sin errores = daño completo';
      banner.className = 'turn-banner';
    }

    // Mi palabra actual (grande) y las siguientes
    const [cur, ...next] = this.local.stack;
    const typed = this.local.typed;
    if (cur) {
      const w = cur.w;
      let broken = false;
      let out = '';
      for (let i = 0; i < Math.max(w.length, typed.length); i++) {
        if (i === typed.length) out += '<span class="caret"></span>';
        if (i < typed.length) {
          broken ||= typed[i] !== w[i];
          out += `<span class="${broken ? 'bad' : 'ok'}">${esc(broken ? (w[i] ?? typed[i]!) : w[i]!)}</span>`;
        } else out += esc(w[i]!);
      }
      this.box.textEl.innerHTML = `<span class="boss-current">${out}</span>`;
    } else {
      this.box.textEl.innerHTML = '';
    }
    $(this.el, '.next-words').innerHTML = next.map((w) => `<span>${esc(w.w)}</span>`).join('');
  }
}
