import type { ReflexSnapshot, RoomSnapshot, ScoreResult } from '../shared/protocol.ts';
import { computeWpm } from '../shared/typing.ts';
import type { Game, GameHost, GameResults, KeyMeta } from './game.ts';
import { PickPlayers, rankByScore } from './pick-players.ts';
import { pickShortWord } from './words.ts';

export const REFLEX_TARGET = 5;
export const REFLEX_SOLO_ROUNDS = 10;
export const REFLEX_ROUND_MS = 8000;
export const REFLEX_PAUSE_MS = 2200;
/** La palabra aparece entre estos milisegundos después de empezar la ronda. */
export const REFLEX_DELAY_MIN = 1500;
export const REFLEX_DELAY_MAX = 4000;

/**
 * Modo Reflejos: tras un tiempo al azar aparece una palabra; el primero que la
 * escribe gana el punto. Gana quien llegue a 5. En solitario, 10 rondas para
 * medir el tiempo de reacción.
 */
export class ReflexGame implements Game {
  readonly mode = 'reflex' as const;
  private readonly typers: PickPlayers;
  private readonly players: { id: string; name: string; color: number }[];
  private scores: Record<string, number> = {};
  private reactions: Record<string, number[]> = {};
  private used: string[] = [];
  private round = 0;
  private word = '';
  private revealAt = 0;
  private revealedAt: number | null = null;
  private pauseUntil: number | null = null;
  private winner: string | null = null;
  private reactionMs: number | null = null;
  private startedAt = 0;
  private started = false;
  private ended = false;
  private readonly solo: boolean;

  constructor(
    private readonly host: GameHost,
    players: { id: string; name: string; color: number }[],
  ) {
    this.players = players;
    this.solo = players.length === 1;
    this.typers = new PickPlayers(players.map((p) => p.id));
    for (const p of players) {
      this.scores[p.id] = 0;
      this.reactions[p.id] = [];
    }
  }

  start(): void {
    this.started = true;
    this.startedAt = this.host.now();
    this.nextRound();
  }

  private nextRound(): void {
    this.round++;
    this.word = pickShortWord(this.used, 3, 6);
    this.used.push(this.word);
    this.revealAt = this.host.now() + REFLEX_DELAY_MIN + Math.random() * (REFLEX_DELAY_MAX - REFLEX_DELAY_MIN);
    this.revealedAt = null;
    this.pauseUntil = null;
    this.winner = null;
    this.reactionMs = null;
    this.typers.clearAll();
    this.host.broadcast({ t: 'reflex', state: this.state() });
  }

  private endRound(winner: string | null): void {
    this.winner = winner;
    if (winner) {
      this.scores[winner] = (this.scores[winner] ?? 0) + 1;
      this.reactionMs = this.host.now() - this.revealedAt!;
      this.reactions[winner]!.push(this.reactionMs);
    }
    this.pauseUntil = this.host.now() + REFLEX_PAUSE_MS;
    this.typers.clearAll();
    this.host.broadcast({ t: 'reflex', state: this.state() });
  }

  handleKeys(playerId: string, keys: string, { seq }: KeyMeta): void {
    // Antes de que aparezca la palabra (o en la pausa) no cuenta nada
    if (!this.started || this.ended || this.revealedAt === null || this.pauseUntil !== null) {
      return this.typers.ack(playerId, seq);
    }
    const picked = this.typers.apply(playerId, [this.word], keys, seq);
    if (picked.length > 0) this.endRound(playerId);
  }

  tick(): void {
    if (!this.started || this.ended) return;
    const t = this.host.now();
    if (this.pauseUntil !== null) {
      if (t >= this.pauseUntil) {
        const done = this.solo
          ? this.round >= REFLEX_SOLO_ROUNDS
          : Object.values(this.scores).some((s) => s >= REFLEX_TARGET);
        if (done) this.ended = true;
        else this.nextRound();
      }
    } else if (this.revealedAt === null && t >= this.revealAt) {
      this.revealedAt = t;
      this.host.broadcast({ t: 'reflex', state: this.state() });
    } else if (this.revealedAt !== null && t - this.revealedAt >= REFLEX_ROUND_MS) {
      this.endRound(null);
    }
    if (!this.ended) this.host.broadcast({ t: 'reflex', state: this.state() });
  }

  isOver(): boolean {
    if (this.started && !this.ended && !this.players.some((p) => this.host.isConnected(p.id))) this.ended = true;
    return this.ended;
  }

  reconnected(): void {}

  private state(): ReflexSnapshot {
    return {
      round: this.round,
      word: this.revealedAt !== null ? this.word : null,
      winner: this.winner,
      reactionMs: this.reactionMs,
      pauseMs: this.pauseUntil !== null ? Math.max(0, this.pauseUntil - this.host.now()) : null,
      target: this.solo ? REFLEX_SOLO_ROUNDS : REFLEX_TARGET,
      scores: this.scores,
      players: this.typers.snapshot(),
    };
  }

  snapshot(): Partial<RoomSnapshot> {
    return { reflex: this.state() };
  }

  results(): GameResults {
    const elapsed = this.host.now() - this.startedAt;
    const scoreResults: ScoreResult[] = rankByScore(
      this.players.map((p) => {
        const r = this.reactions[p.id]!;
        const best = r.length ? Math.min(...r) : null;
        return {
          ...p,
          score: this.scores[p.id] ?? 0,
          scoreLabel: this.solo ? `de ${REFLEX_SOLO_ROUNDS}` : 'puntos',
          wpm: Math.round(computeWpm(this.typers.chars(p.id), elapsed)),
          acc: this.typers.accuracy(p.id),
          extra: best !== null ? `⚡ mejor reacción ${(best / 1000).toFixed(2).replace('.', ',')} s` : undefined,
        };
      }),
    );
    return { scoreResults };
  }
}
