import type { RelayResult, RelaySnapshot, RelayTeamState, RoomSnapshot } from '../shared/protocol.ts';
import { applyKeys, computeWpm, correctPrefix, initialTyping, isFinished, type TypingState } from '../shared/typing.ts';
import type { Game, GameHost, GameResults, KeyMeta } from './game.ts';
import { TEXTS } from './texts.ts';

/**
 * Divide el texto en `count` tramos que empiezan al principio de una palabra.
 * Devuelve los índices de inicio de cada tramo más el final del texto.
 */
export function splitSegments(text: string, count: number): number[] {
  const starts = [0];
  for (let i = 1; i < count; i++) {
    const target = Math.round((text.length * i) / count);
    // Siguiente inicio de palabra a partir del objetivo
    const space = text.indexOf(' ', target);
    const start = space === -1 ? -1 : space + 1;
    if (start > starts.at(-1)! && start < text.length) starts.push(start);
  }
  starts.push(text.length);
  return starts;
}

interface Team {
  id: number;
  members: string[];
  segment: number;
  typing: TypingState;
  segStartedAt: number;
  finishedAtMs: number | null;
  place: number | null;
}

interface MemberStats {
  name: string;
  color: number;
  team: number;
  chars: number;
  activeMs: number;
  keystrokes: number;
  errors: number;
}

/**
 * Modo Relevos: dos equipos escriben el mismo texto por tramos. En cada equipo
 * los miembros se turnan; sólo escribe quien tiene el turno. Gana el primer
 * equipo en terminar.
 */
export class RelayGame implements Game {
  readonly mode = 'relay' as const;
  private teams: Team[] = [];
  private stats = new Map<string, MemberStats>();
  private readonly segments: number[];
  private startedAt = 0;
  private finishCount = 0;
  private readonly timeLimitMs: number;
  private timedOut = false;
  private started = false;

  constructor(
    private readonly host: GameHost,
    players: { id: string; name: string; color: number }[],
    private readonly textIndex: number,
  ) {
    // Equipos equilibrados al azar
    const shuffled = [...players].sort(() => Math.random() - 0.5);
    const teamCount = shuffled.length >= 2 ? 2 : 1;
    for (let i = 0; i < teamCount; i++) {
      this.teams.push({
        id: i,
        members: [],
        segment: 0,
        typing: initialTyping(),
        segStartedAt: 0,
        finishedAtMs: null,
        place: null,
      });
    }
    shuffled.forEach((p, i) => {
      const team = this.teams[i % teamCount]!;
      team.members.push(p.id);
      this.stats.set(p.id, { name: p.name, color: p.color, team: team.id, chars: 0, activeMs: 0, keystrokes: 0, errors: 0 });
    });

    // Tramos: al menos 4 y hasta 8, para que cada miembro escriba un par de veces
    const maxTeam = Math.max(...this.teams.map((t) => t.members.length));
    this.segments = splitSegments(this.text, Math.min(8, Math.max(4, maxTeam * 2)));
    this.timeLimitMs = Math.min(240_000, Math.max(60_000, this.text.length * 700));
  }

  private get text(): string {
    return TEXTS[this.textIndex]!.text;
  }

  private segText(i: number): string {
    return this.text.slice(this.segments[i], this.segments[i + 1]);
  }

  private get segmentCount(): number {
    return this.segments.length - 1;
  }

  /** Quién tiene el turno: el miembro que toca por orden, o el siguiente conectado. */
  private active(team: Team): string | null {
    const n = team.members.length;
    for (let k = 0; k < n; k++) {
      const id = team.members[(team.segment + k) % n]!;
      if (this.host.isConnected(id)) return id;
    }
    return null;
  }

  start(): void {
    this.started = true;
    this.startedAt = this.host.now();
    for (const t of this.teams) t.segStartedAt = this.startedAt;
  }

  handleKeys(playerId: string, keys: string, meta: KeyMeta): void {
    const st = this.stats.get(playerId);
    if (!st || !this.started) return;
    const team = this.teams[st.team]!;
    if (team.finishedAtMs !== null || this.active(team) !== playerId) return;
    if (meta.round !== undefined && meta.round !== team.segment) return;

    const seg = this.segText(team.segment);
    team.typing = applyKeys(seg, team.typing, keys);
    if (!isFinished(seg, team.typing)) return;

    // Tramo completado: pasa el testigo
    const t = this.host.now();
    st.chars += seg.length;
    st.activeMs += t - team.segStartedAt;
    st.keystrokes += team.typing.keystrokes;
    st.errors += team.typing.errors;
    team.segment++;
    team.typing = initialTyping();
    team.segStartedAt = t;
    if (team.segment === this.segmentCount) {
      team.finishedAtMs = t - this.startedAt;
      team.place = ++this.finishCount;
    }
    this.host.changed();
  }

  tick(): void {
    if (!this.started) return;
    this.host.broadcast({ t: 'relay', state: this.state() });
    if (this.host.now() - this.startedAt >= this.timeLimitMs) this.timedOut = true;
  }

  isOver(): boolean {
    if (this.timedOut) return true;
    // Termina cuando no queda ningún equipo sin terminar con alguien conectado
    return !this.teams.some((t) => t.finishedAtMs === null && this.active(t) !== null);
  }

  reconnected(): void {}

  private teamPos(team: Team): number {
    if (team.segment >= this.segmentCount) return this.text.length;
    return this.segments[team.segment]! + correctPrefix(this.segText(team.segment), team.typing.typed);
  }

  private state(): RelaySnapshot {
    const teams: RelayTeamState[] = this.teams.map((t) => ({
      id: t.id,
      members: t.members,
      segment: t.segment,
      typed: t.typing.typed,
      pos: this.teamPos(t),
      active: t.finishedAtMs === null ? this.active(t) : null,
      finishedAtMs: t.finishedAtMs,
      place: t.place,
    }));
    return {
      text: this.text,
      segments: this.segments,
      teams,
      elapsedMs: this.started ? this.host.now() - this.startedAt : 0,
      timeLimitMs: this.timeLimitMs,
    };
  }

  snapshot(): Partial<RoomSnapshot> {
    return { relay: this.state(), text: TEXTS[this.textIndex] };
  }

  results(): GameResults {
    // Puesto de cada equipo: los que terminaron por orden, luego por avance
    const ranked = [...this.teams].sort((a, b) => {
      if (a.place !== null && b.place !== null) return a.place - b.place;
      if (a.place !== null) return -1;
      if (b.place !== null) return 1;
      return this.teamPos(b) - this.teamPos(a);
    });
    const rankOf = new Map(ranked.map((t, i) => [t.id, i + 1]));

    // Lo que llevaba escrito quien tenía el turno al acabar también cuenta
    const t = this.host.now();
    for (const team of this.teams) {
      if (team.finishedAtMs !== null) continue;
      const id = this.active(team) ?? team.members[team.segment % team.members.length];
      const st = id ? this.stats.get(id) : undefined;
      if (!st || team.segment >= this.segmentCount) continue;
      st.chars += correctPrefix(this.segText(team.segment), team.typing.typed);
      st.activeMs += t - team.segStartedAt;
      st.keystrokes += team.typing.keystrokes;
      st.errors += team.typing.errors;
    }

    const relayResults: RelayResult[] = [...this.stats.entries()]
      .map(([id, s]) => {
        const team = this.teams[s.team]!;
        return {
          id,
          name: s.name,
          color: s.color,
          team: s.team,
          rank: rankOf.get(s.team)!,
          chars: s.chars,
          wpm: Math.round(computeWpm(s.chars, s.activeMs)),
          acc: s.keystrokes ? (s.keystrokes - s.errors) / s.keystrokes : 1,
          teamTimeMs: team.finishedAtMs,
        };
      })
      .sort((a, b) => a.rank - b.rank || b.chars - a.chars);
    return { relayResults };
  }
}
