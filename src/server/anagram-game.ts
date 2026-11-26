import type { AnagramSnapshot, RoomSnapshot, ScoreResult } from '../shared/protocol.ts';
import { computeWpm } from '../shared/typing.ts';
import type { Game, GameHost, GameResults, KeyMeta } from './game.ts';
import { PickPlayers, rankByScore } from './pick-players.ts';
import { anagramSolutions, pickAnagramWord, scramble } from './words.ts';

export const ANAGRAM_TARGET = 7;
export const ANAGRAM_SOLO_ROUNDS = 10;
export const ANAGRAM_ROUND_MS = 20_000;
export const ANAGRAM_PAUSE_MS = 2500;
/** A estos milisegundos de ronda se muestran 1 y 2 letras de pista. */
const HINTS_AT = [8000, 14_000];

/**
 * Modo Anagramas: aparece una palabra desordenada y el primero que la escribe
 * bien se lleva el punto. Gana quien llegue antes a 7. En solitario, 10 rondas.
 */
export class AnagramGame implements Game {
  readonly mode = 'anagram' as const;
  private readonly typers: PickPlayers;
  private readonly players: { id: string; name: string; color: number }[];
  private scores: Record<string, number> = {};
  private used = new Set<string>();
  private round = 0;
  private word = '';
  private solutions: string[] = [];
  private scrambled = '';
  private roundStartedAt = 0;
  private pauseUntil: number | null = null;
  private winner: string | null = null;
  private solvedChars: Record<string, number> = {};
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
      this.solvedChars[p.id] = 0;
    }
  }

  start(): void {
    this.started = true;
    this.startedAt = this.host.now();
    this.nextRound();
  }

  private nextRound(): void {
    this.round++;
    this.word = pickAnagramWord(this.used);
    this.used.add(this.word);
    this.solutions = anagramSolutions(this.word);
    this.scrambled = scramble(this.word);
    this.roundStartedAt = this.host.now();
    this.pauseUntil = null;
    this.winner = null;
    this.typers.clearAll();
    this.host.broadcast({ t: 'anagram', state: this.state() });
  }

  private endRound(winner: string | null): void {
    this.winner = winner;
    if (winner) this.scores[winner] = (this.scores[winner] ?? 0) + 1;
    this.pauseUntil = this.host.now() + ANAGRAM_PAUSE_MS;
    this.typers.clearAll();
    this.host.broadcast({ t: 'anagram', state: this.state() });
  }

  handleKeys(playerId: string, keys: string, { seq }: KeyMeta): void {
    if (!this.started || this.ended || this.pauseUntil !== null) return this.typers.ack(playerId, seq);
    const picked = this.typers.apply(playerId, this.solutions, keys, seq);
    if (picked.length > 0) {
      this.solvedChars[playerId] = (this.solvedChars[playerId] ?? 0) + picked[0]!.length;
      this.endRound(playerId);
    }
  }

  tick(): void {
    if (!this.started || this.ended) return;
    const t = this.host.now();
    if (this.pauseUntil !== null) {
      if (t >= this.pauseUntil) {
        const done = this.solo
          ? this.round >= ANAGRAM_SOLO_ROUNDS
          : Object.values(this.scores).some((s) => s >= ANAGRAM_TARGET);
        if (done) this.ended = true;
        else this.nextRound();
      }
    } else if (t - this.roundStartedAt >= ANAGRAM_ROUND_MS) {
      this.endRound(null);
    }
    if (!this.ended) this.host.broadcast({ t: 'anagram', state: this.state() });
  }

  isOver(): boolean {
    if (this.ended) return true;
    if (this.started && !this.players.some((p) => this.host.isConnected(p.id))) this.ended = true;
    return this.ended;
  }

  reconnected(): void {}

  private state(): AnagramSnapshot {
    const t = this.host.now();
    const inRound = this.pauseUntil === null;
    const elapsed = t - this.roundStartedAt;
    const hintLetters = inRound ? HINTS_AT.filter((h) => elapsed >= h).length : 0;
    return {
      round: this.round,
      scrambled: this.scrambled,
      hint: this.word.slice(0, hintLetters).toUpperCase(),
      answer: inRound ? null : this.word.toUpperCase(),
      winner: this.winner,
      leftMs: inRound ? Math.max(0, ANAGRAM_ROUND_MS - elapsed) : 0,
      intermissionMs: this.pauseUntil !== null ? Math.max(0, this.pauseUntil - t) : null,
      target: this.solo ? ANAGRAM_SOLO_ROUNDS : ANAGRAM_TARGET,
      scores: this.scores,
      players: this.typers.snapshot(),
    };
  }

  snapshot(): Partial<RoomSnapshot> {
    return { anagram: this.state() };
  }

  results(): GameResults {
    const elapsed = this.host.now() - this.startedAt;
    const scoreResults: ScoreResult[] = rankByScore(
      this.players.map((p) => ({
        ...p,
        score: this.scores[p.id] ?? 0,
        scoreLabel: this.solo ? `de ${ANAGRAM_SOLO_ROUNDS}` : 'aciertos',
        wpm: Math.round(computeWpm(this.solvedChars[p.id] ?? 0, elapsed)),
        acc: this.typers.accuracy(p.id),
      })),
    );
    return { scoreResults };
  }
}
