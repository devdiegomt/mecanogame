import { TEAM_NAMES, type PlayerInfo, type RelaySnapshot, type RelayTeamState, type RoomSnapshot } from '../shared/protocol.ts';
import { applyKeys, correctPrefix, initialTyping, isFinished, type TypingState } from '../shared/typing.ts';
import { TypingBox, createLane, placeCar, type LaneEls } from './typing-view.ts';
import { $, colorOf, esc, formatTime, html } from './ui.ts';

export const TEAM_COLORS = ['#f43f5e', '#3b82f6'];

/** Pantalla de Relevos: dos equipos, tramos y turnos. */
export class RelayView {
  readonly el: HTMLElement;
  private readonly participant: boolean;
  private players = new Map<string, PlayerInfo>();
  private state: RelaySnapshot | null = null;
  private playing = false;
  private startLocal = 0;
  private countdownEnd = 0;
  private goShownUntil = 0;
  /** Predicción local de mi equipo: tramo y lo escrito en él. */
  private mySegment = -1;
  private typing: TypingState = initialTyping();
  private lanes = new Map<number, LaneEls>();
  private lanesKey = '';
  private wasMyTurn = false;
  private readonly box: TypingBox;
  private readonly timer: number;

  constructor(
    room: RoomSnapshot,
    private readonly you: string,
    private readonly sendKeys: (keys: string, segment: number) => void,
    onLeave: () => void,
  ) {
    this.participant = room.players.find((p) => p.id === you)?.inGame ?? false;
    this.box = new TypingBox(
      () => this.canType,
      (k) => this.onKeys(k),
    );
    this.el = html(`
      <section class="screen race relay">
        <header class="race-top">
          <span class="room-tag">Sala <b>${esc(room.code)}</b></span>
          <span class="mode-tag">🤝 Relevos</span>
          <span class="clock">0:00</span>
          <button class="btn ghost small leave">Salir</button>
        </header>
        <div class="track"></div>
        <div class="teams"></div>
        <div class="turn-banner"></div>
        <div class="box-slot"></div>
        ${this.participant ? '' : '<p class="note">Has llegado con la partida empezada: estás mirando. Entrarás en la siguiente.</p>'}
      </section>`);
    $(this.el, '.box-slot').replaceWith(this.box.el);
    $(this.el, '.leave').addEventListener('click', onLeave);
    this.update(room);
    this.timer = window.setInterval(() => this.tick(), 100);
  }

  private get myTeam(): RelayTeamState | undefined {
    return this.state?.teams.find((t) => t.members.includes(this.you));
  }

  /** ¿Me toca? Se calcula con el tramo predicho (por si soy el único del equipo). */
  private get myTurn(): boolean {
    const team = this.myTeam;
    if (!team || !this.state || team.finishedAtMs !== null) return false;
    if (this.mySegment >= this.state.segments.length - 1) return false;
    if (this.mySegment !== team.segment) {
      // Ya terminé mi tramo y el servidor aún no lo sabe: toca al siguiente en orden
      const connected = team.members.filter((id) => this.players.get(id)?.connected !== false);
      const next = team.members[this.mySegment % team.members.length]!;
      return (connected.includes(next) ? next : connected[0]) === this.you;
    }
    return team.active === this.you;
  }

  private get canType(): boolean {
    return this.playing && this.participant && this.myTurn;
  }

  update(room: RoomSnapshot): void {
    this.players = new Map(room.players.map((p) => [p.id, p]));
    if (room.phase === 'countdown' && room.countdownMs !== undefined) {
      this.countdownEnd = performance.now() + room.countdownMs;
    }
    if (room.phase === 'playing' && !this.playing) {
      this.playing = true;
      this.startLocal = performance.now() - (room.relay?.elapsedMs ?? 0);
      this.goShownUntil = performance.now() + 700;
      this.wasMyTurn = false; // que al empezar reciba el foco quien tiene el primer tramo
    }
    if (room.relay) this.setState(room.relay);
    this.tick();
  }

  setState(state: RelaySnapshot): void {
    this.state = state;
    const team = this.myTeam;
    if (team) {
      // Reconciliar con el servidor: si va por delante, manda él
      if (team.segment > this.mySegment) {
        this.mySegment = team.segment;
        this.typing = { ...initialTyping(), typed: team.typed };
      } else if (team.segment === this.mySegment && team.active !== this.you) {
        // Escribe un compañero: mostrar lo suyo
        this.typing = { ...initialTyping(), typed: team.typed };
      }
    }
    if (this.playing) {
      if (this.myTurn && !this.wasMyTurn) this.box.focus();
      this.wasMyTurn = this.myTurn;
    }
    this.syncLanes();
    this.render();
  }

  destroy(): void {
    clearInterval(this.timer);
    this.box.destroy();
  }

  private segText(i: number): string {
    const s = this.state!;
    return s.text.slice(s.segments[i], s.segments[i + 1]);
  }

  private onKeys(keys: string): void {
    const seg = this.segText(this.mySegment);
    this.typing = applyKeys(seg, this.typing, keys);
    this.sendKeys(keys, this.mySegment);
    if (isFinished(seg, this.typing)) {
      this.mySegment++;
      this.typing = initialTyping();
      if (!this.myTurn) this.box.input.blur();
    }
    this.render();
  }

  private tick(): void {
    const now = performance.now();
    if (!this.playing) {
      const left = Math.ceil((this.countdownEnd - now) / 1000);
      this.box.overlay(left > 0 ? String(left) : '¡Ya!');
    } else if (now < this.goShownUntil) {
      this.box.overlay('¡Ya!');
    } else {
      this.box.overlay(null);
    }
    const team = this.myTeam;
    if (this.playing && this.state) {
      const done = team?.finishedAtMs ?? null;
      $(this.el, '.clock').textContent = formatTime(done ?? now - this.startLocal);
    }
  }

  private syncLanes(): void {
    const st = this.state;
    if (!st) return;
    const key = st.teams.map((t) => t.members.join(',')).join('|');
    if (key === this.lanesKey) return;
    this.lanesKey = key;
    const track = $(this.el, '.track');
    track.textContent = '';
    this.lanes.clear();
    for (const t of st.teams) {
      const lane = createLane({
        name: `Equipo ${TEAM_NAMES[t.id]}`,
        color: TEAM_COLORS[t.id]!,
        me: t.members.includes(this.you),
      });
      this.lanes.set(t.id, lane);
      track.append(lane.el);
    }
  }

  private render(): void {
    const st = this.state;
    if (!st) return;
    const myTeam = this.myTeam;
    const segCount = st.segments.length - 1;

    // Coches de los equipos
    for (const t of st.teams) {
      const lane = this.lanes.get(t.id);
      if (!lane) continue;
      let pos = t.pos;
      if (t === myTeam && this.mySegment >= t.segment && this.mySegment < segCount) {
        pos = st.segments[this.mySegment]! + correctPrefix(this.segText(this.mySegment), this.typing.typed);
      } else if (t === myTeam && this.mySegment >= segCount) {
        pos = st.text.length;
      }
      placeCar(lane, pos / st.text.length);
      lane.badge.textContent = t.place !== null ? `${t.place}º` : '';
      lane.el.classList.toggle('arrived', t.place !== null);
      lane.info.textContent = `${Math.min(t.segment + (t.finishedAtMs !== null ? 0 : 1), segCount)}/${segCount}`;
    }

    // Miembros de cada equipo y quién escribe
    $(this.el, '.teams').innerHTML = st.teams
      .map(
        (t) => `
        <div class="team-card ${t === myTeam ? 'mine' : ''}" style="--c:${TEAM_COLORS[t.id]}">
          <b>Equipo ${TEAM_NAMES[t.id]}</b>
          <div class="team-members">
            ${t.members
              .map((id) => {
                const p = this.players.get(id);
                const active = t.active === id;
                return `<span class="member ${active ? 'active' : ''} ${p?.connected === false ? 'offline' : ''}" style="--pc:${colorOf(p?.color ?? 0)}">
                  ${active ? '⌨️ ' : ''}${esc(p?.name ?? '¿?')}${id === this.you ? ' (tú)' : ''}</span>`;
              })
              .join('')}
          </div>
        </div>`,
      )
      .join('');

    // Aviso de turno
    const banner = $(this.el, '.turn-banner');
    if (!myTeam || !this.participant) {
      banner.textContent = 'Estás mirando la partida.';
      banner.className = 'turn-banner';
    } else if (myTeam.finishedAtMs !== null || this.mySegment >= segCount) {
      banner.textContent = myTeam.place === 1 ? '🏆 ¡Tu equipo ha terminado primero!' : '✓ Tu equipo ha terminado.';
      banner.className = 'turn-banner done';
    } else if (this.myTurn) {
      banner.textContent = `⌨️ ¡Te toca! Tramo ${this.mySegment + 1} de ${segCount}`;
      banner.className = 'turn-banner mine';
    } else {
      const active = myTeam.active ? this.players.get(myTeam.active)?.name : null;
      const mine = this.nextTurnOf(myTeam);
      banner.textContent = `${active ? `Escribe ${active}` : 'Esperando'} · tramo ${myTeam.segment + 1} de ${segCount}${mine !== null ? ` · tu próximo tramo: ${mine + 1}` : ''}`;
      banner.className = 'turn-banner';
    }

    // Texto: tramos hechos, el actual (con lo escrito) y los que me tocan
    const seg = Math.min(myTeam ? this.mySegment : 0, segCount);
    const typed = this.typing.typed;
    const parts: string[] = [];
    for (let i = 0; i < segCount; i++) {
      const text = this.segText(i);
      const mineSeg = myTeam ? myTeam.members[i % myTeam.members.length] === this.you : false;
      const cls = `seg ${mineSeg ? 'mine' : ''}`;
      if (i < seg) {
        parts.push(`<span class="${cls} done">${esc(text)}</span>`);
      } else if (i === seg && myTeam) {
        const cp = correctPrefix(text, typed);
        const err = text.slice(cp, typed.length);
        parts.push(
          `<span class="${cls} current"><span class="done">${esc(text.slice(0, cp))}</span>` +
            [...err].map((c) => `<span class="err${c === ' ' ? ' sp' : ''}">${esc(c)}</span>`).join('') +
            '<span class="caret"></span>' +
            `${esc(text.slice(typed.length))}</span>`,
        );
      } else {
        parts.push(`<span class="${cls}">${esc(text)}</span>`);
      }
    }
    this.box.textEl.innerHTML = parts.join('');
    this.box.el.classList.toggle('not-my-turn', !this.myTurn);
  }

  /** Próximo tramo que me toca (aproximado, por orden de turno). */
  private nextTurnOf(team: RelayTeamState): number | null {
    const segCount = this.state!.segments.length - 1;
    for (let i = team.segment + 1; i < segCount; i++) {
      if (team.members[i % team.members.length] === this.you) return i;
    }
    return null;
  }
}
