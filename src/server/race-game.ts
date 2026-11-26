import type { PlayerProgress, RaceResult, RoomSnapshot } from '../shared/protocol.ts';
import {
  applyKeys,
  computeAccuracy,
  computeWpm,
  correctPrefix,
  initialTyping,
  isFinished,
  type TypingState,
} from '../shared/typing.ts';
import type { Game, GameHost, GameResults, KeyMeta } from './game.ts';
import { TEXTS } from './texts.ts';

interface Racer {
  id: string;
  name: string;
  color: number;
  typing: TypingState;
  finishedAtMs: number | null;
  place: number | null;
  samples: number[];
  /** Muerte súbita: eliminado por un error. */
  dead: boolean;
  deadAtMs: number | null;
}

/**
 * Modo Carrera: todos escriben el mismo texto, gana quien termine primero.
 * Sirve también para "Muerte súbita" (un error y fuera) y "A ciegas"
 * (mismas reglas; lo que cambia es cómo lo muestra el cliente).
 */
export class RaceGame implements Game {
  readonly mode: 'race' | 'sudden' | 'blind';
  private racers = new Map<string, Racer>();
  private startedAt = 0;
  private lastSampleAt = 0;
  private finishCount = 0;
  private readonly timeLimitMs: number;
  private timedOut = false;

  constructor(
    private readonly host: GameHost,
    players: { id: string; name: string; color: number }[],
    private readonly textIndex: number,
    mode: 'race' | 'sudden' | 'blind' = 'race',
  ) {
    this.mode = mode;
    for (const p of players) {
      this.racers.set(p.id, {
        ...p,
        typing: initialTyping(),
        finishedAtMs: null,
        place: null,
        samples: [],
        dead: false,
        deadAtMs: null,
      });
    }
    // Tiempo límite generoso: ~20 PPM para terminar, entre 1 y 4 minutos
    this.timeLimitMs = Math.min(240_000, Math.max(60_000, this.text.length * 600));
  }

  private get text(): string {
    return TEXTS[this.textIndex]!.text;
  }

  start(): void {
    this.startedAt = this.lastSampleAt = this.host.now();
  }

  handleKeys(playerId: string, keys: string, { truncated }: KeyMeta): void {
    const r = this.racers.get(playerId);
    if (!r || r.finishedAtMs !== null || r.dead) return;
    const errorsBefore = r.typing.errors;
    r.typing = applyKeys(this.text, r.typing, keys);
    if (truncated) this.host.send(playerId, { t: 'resync', typing: r.typing });

    if (this.mode === 'sudden' && r.typing.errors > errorsBefore) {
      r.dead = true;
      r.deadAtMs = this.host.now() - this.startedAt;
      r.samples.push(Math.round(this.wpmOf(r)));
      this.host.changed();
      return;
    }

    if (isFinished(this.text, r.typing)) {
      r.finishedAtMs = this.host.now() - this.startedAt;
      r.place = ++this.finishCount;
      r.samples.push(Math.round(this.wpmOf(r)));
      this.host.changed();
    }
  }

  tick(): void {
    const t = this.host.now();
    if (t - this.lastSampleAt >= 1000) {
      this.lastSampleAt += 1000;
      for (const r of this.racers.values()) {
        if (r.finishedAtMs === null && !r.dead) r.samples.push(Math.round(this.wpmOf(r)));
      }
    }
    const elapsedMs = t - this.startedAt;
    this.host.broadcast({ t: 'progress', elapsedMs, progress: this.progress() });
    if (elapsedMs >= this.timeLimitMs) this.timedOut = true;
  }

  isOver(): boolean {
    if (this.timedOut) return true;
    // Termina cuando no queda nadie conectado en carrera
    return ![...this.racers.values()].some((r) => r.finishedAtMs === null && !r.dead && this.host.isConnected(r.id));
  }

  reconnected(playerId: string): void {
    const r = this.racers.get(playerId);
    if (r) this.host.send(playerId, { t: 'resync', typing: r.typing });
  }

  snapshot(playing: boolean): Partial<RoomSnapshot> {
    const snap: Partial<RoomSnapshot> = { text: TEXTS[this.textIndex] };
    if (playing) {
      snap.elapsedMs = this.host.now() - this.startedAt;
      snap.timeLimitMs = this.timeLimitMs;
      snap.progress = this.progress();
    }
    return snap;
  }

  results(): GameResults {
    const results: RaceResult[] = [...this.racers.values()]
      .map((r) => ({
        id: r.id,
        name: r.name,
        color: r.color,
        place: r.place,
        wpm: Math.round(this.wpmOf(r)),
        acc: computeAccuracy(r.typing),
        timeMs: r.finishedAtMs,
        pos: correctPrefix(this.text, r.typing.typed),
        samples: r.samples,
        ...(r.dead ? { dead: true } : {}),
      }))
      .sort((a, b) => {
        if (a.place !== null && b.place !== null) return a.place - b.place;
        if (a.place !== null) return -1;
        if (b.place !== null) return 1;
        return b.pos - a.pos;
      });
    return { results };
  }

  private wpmOf(r: Racer): number {
    const elapsed = r.finishedAtMs ?? r.deadAtMs ?? this.host.now() - this.startedAt;
    return computeWpm(correctPrefix(this.text, r.typing.typed), elapsed);
  }

  private progress(): PlayerProgress[] {
    return [...this.racers.values()].map((r) => ({
      id: r.id,
      pos: correctPrefix(this.text, r.typing.typed),
      wpm: Math.round(this.wpmOf(r)),
      acc: computeAccuracy(r.typing),
      place: r.place,
      ...(r.dead ? { dead: true } : {}),
    }));
  }
}
