import type { KnockoutPlayerState, KnockoutResult, KnockoutSnapshot, RoomSnapshot } from '../shared/protocol.ts';
import { applyKeys, computeWpm, correctPrefix, initialTyping, isFinished, type TypingState } from '../shared/typing.ts';
import type { Game, GameHost, GameResults, KeyMeta } from './game.ts';
import { pickSentence } from './words.ts';

/** Pausa entre rondas (para ver quién ha caído y respirar). */
export const KNOCKOUT_INTERMISSION_MS = 3500;

interface Contender {
  id: string;
  name: string;
  color: number;
  alive: boolean;
  place: number | null;
  typing: TypingState;
  /** Momento en que terminó la frase de esta ronda (ms desde el inicio de la ronda). */
  finishedAtMs: number | null;
  rounds: number;
  totalChars: number;
  totalMs: number;
  keystrokes: number;
  errors: number;
  samples: number[];
}

/**
 * Modo Eliminatoria: rondas de frases cortas. En cada ronda cae el último en
 * terminar (y quien no termine a tiempo). El tiempo de cada ronda es más corto
 * que el de la anterior. Gana el último en pie; en solitario, se aguanta hasta
 * no llegar a tiempo.
 */
export class KnockoutGame implements Game {
  readonly mode = 'knockout' as const;
  private players = new Map<string, Contender>();
  private round = 0;
  private phrase = '';
  private used = new Set<string>();
  private roundStartedAt = 0;
  private roundLimitMs = 0;
  private intermissionUntil: number | null = null;
  private lastOut: string[] = [];
  private started = false;
  private ended = false;
  private readonly solo: boolean;

  constructor(
    private readonly host: GameHost,
    players: { id: string; name: string; color: number }[],
  ) {
    for (const p of players) {
      this.players.set(p.id, {
        ...p,
        alive: true,
        place: null,
        typing: initialTyping(),
        finishedAtMs: null,
        rounds: 0,
        totalChars: 0,
        totalMs: 0,
        keystrokes: 0,
        errors: 0,
        samples: [],
      });
    }
    this.solo = players.length === 1;
    // La primera frase ya se ve durante la cuenta atrás
    this.phrase = pickSentence(this.used);
    this.used.add(this.phrase);
  }

  start(): void {
    this.started = true;
    this.startRound(false);
  }

  private startRound(pickNew = true): void {
    this.round++;
    if (pickNew) {
      this.phrase = pickSentence(this.used);
      this.used.add(this.phrase);
    }
    for (const p of this.players.values()) {
      p.typing = initialTyping();
      p.finishedAtMs = null;
    }
    this.roundStartedAt = this.host.now();
    // Generoso al principio (~24 PPM) y cada ronda un 12 % más corto, hasta ~85 PPM
    const len = this.phrase.length;
    const factor = this.solo ? 0.85 : 0.88;
    this.roundLimitMs = Math.round(Math.max(len * 140, len * 500 * factor ** (this.round - 1)));
    this.intermissionUntil = null;
    this.host.changed();
  }

  handleKeys(playerId: string, keys: string, meta: KeyMeta): void {
    const p = this.players.get(playerId);
    if (!p || !p.alive || p.finishedAtMs !== null || this.intermissionUntil !== null || this.ended) return;
    if (meta.round !== undefined && meta.round !== this.round) return;

    p.typing = applyKeys(this.phrase, p.typing, keys);
    if (isFinished(this.phrase, p.typing)) {
      p.finishedAtMs = this.host.now() - this.roundStartedAt;
      this.checkRoundEnd();
    }
  }

  tick(): void {
    if (!this.started || this.ended) return;
    const t = this.host.now();
    if (this.intermissionUntil !== null) {
      if (t >= this.intermissionUntil) this.startRound();
    } else {
      this.checkRoundEnd();
    }
    if (!this.ended) this.host.broadcast({ t: 'knockout', state: this.state() });
  }

  private checkRoundEnd(): void {
    if (this.intermissionUntil !== null || this.ended) return;
    const alive = [...this.players.values()].filter((p) => p.alive);
    const unfinished = alive.filter((p) => p.finishedAtMs === null);
    const timeUp = this.host.now() - this.roundStartedAt >= this.roundLimitMs;
    const nobodyLeft = !unfinished.some((p) => this.host.isConnected(p.id));

    const done = this.solo || alive.length < 2 ? unfinished.length === 0 : unfinished.length <= 1;
    if (done || timeUp || nobodyLeft) this.endRound(alive, unfinished);
  }

  private endRound(alive: Contender[], unfinished: Contender[]): void {
    const len = this.phrase.length;

    // ¿Quién cae?
    let out: Contender[];
    if (this.solo || alive.length < 2) {
      out = unfinished;
    } else if (unfinished.length === 0) {
      // Todos terminaron a la vez: cae el último en llegar
      out = [alive.reduce((a, b) => (a.finishedAtMs! >= b.finishedAtMs! ? a : b))];
    } else if (unfinished.length === alive.length) {
      // Nadie terminó: cae quien menos avanzó. Si todos van igual, se repite la
      // ronda; salvo que nadie haya escrito nada (ausentes), que termina la partida.
      const posOf = (p: Contender) => correctPrefix(this.phrase, p.typing.typed);
      const min = Math.min(...unfinished.map(posOf));
      out = unfinished.filter((p) => posOf(p) === min);
      if (out.length === alive.length && min > 0) out = [];
    } else {
      out = unfinished;
    }

    // Estadísticas de la ronda
    for (const p of alive) {
      p.keystrokes += p.typing.keystrokes;
      p.errors += p.typing.errors;
      if (p.finishedAtMs !== null) {
        p.rounds++;
        p.totalChars += len;
        p.totalMs += p.finishedAtMs;
        p.samples.push(Math.round(computeWpm(len, p.finishedAtMs)));
      }
    }

    // Puestos: el que menos avanzó, el peor
    let remaining = alive.length;
    const ordered = [...out].sort(
      (a, b) => correctPrefix(this.phrase, a.typing.typed) - correctPrefix(this.phrase, b.typing.typed),
    );
    for (const p of ordered) {
      p.alive = false;
      p.place = remaining--;
    }
    this.lastOut = out.map((p) => p.id);

    const survivors = alive.filter((p) => p.alive);
    if (this.solo ? survivors.length === 0 : survivors.length <= 1) {
      for (const p of survivors) p.place = 1;
      for (const p of survivors) p.alive = false;
      this.ended = true;
    } else if (!survivors.some((p) => this.host.isConnected(p.id))) {
      // Sólo quedan desconectados: terminar
      survivors.forEach((p, i) => {
        p.place = i + 1;
        p.alive = false;
      });
      this.ended = true;
    } else {
      this.intermissionUntil = this.host.now() + KNOCKOUT_INTERMISSION_MS;
    }
    this.host.changed();
  }

  isOver(): boolean {
    return this.ended;
  }

  reconnected(): void {}

  private state(): KnockoutSnapshot {
    const t = this.host.now();
    const players: KnockoutPlayerState[] = [...this.players.values()].map((p) => ({
      id: p.id,
      pos: correctPrefix(this.phrase, p.typing.typed),
      finished: p.finishedAtMs !== null,
      alive: p.alive,
      place: p.place,
    }));
    const playing = this.started && this.intermissionUntil === null;
    return {
      round: this.round,
      phrase: this.phrase,
      roundLeftMs: playing ? Math.max(0, this.roundLimitMs - (t - this.roundStartedAt)) : 0,
      roundLimitMs: this.roundLimitMs,
      intermissionMs: this.intermissionUntil !== null ? Math.max(0, this.intermissionUntil - t) : null,
      lastOut: this.lastOut,
      players,
    };
  }

  snapshot(): Partial<RoomSnapshot> {
    return { knockout: this.state() };
  }

  results(): GameResults {
    const knockoutResults: KnockoutResult[] = [...this.players.values()]
      .map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        place: p.place,
        rounds: p.rounds,
        wpm: Math.round(computeWpm(p.totalChars, p.totalMs)),
        acc: p.keystrokes ? (p.keystrokes - p.errors) / p.keystrokes : 1,
        samples: p.samples,
      }))
      .sort((a, b) => (a.place ?? 99) - (b.place ?? 99));
    return { knockoutResults };
  }
}
