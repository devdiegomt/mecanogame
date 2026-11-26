import { applyFreeKeys, compareWords, initialFree, type FreeState } from '../shared/freetype.ts';
import type { FreePlayerState, MemorySnapshot, RoomSnapshot, ScoreResult } from '../shared/protocol.ts';
import type { Game, GameHost, GameResults } from './game.ts';
import { rankByScore } from './pick-players.ts';
import { pickShortWord } from './words.ts';

export const MEMORY_ROUNDS = 6;
export const MEMORY_REVEAL_MS = 4000;
/** Palabras de la ronda `r` (1, 2, …): 3, 4, 5… */
export const memoryWordCount = (round: number) => round + 2;
export const memoryShowMs = (n: number) => 2000 + n * 700;
export const memoryTypeMs = (n: number) => 5000 + n * 2500;
/** Puntos extra para el más rápido en escribirlas todas bien. */
export const MEMORY_FIRST_BONUS = 2;

interface Player {
  id: string;
  name: string;
  color: number;
  free: FreeState;
  submittedAt: number | null;
  score: number;
  correct: number;
  total: number;
  lastPoints: number | null;
}

/**
 * Modo Memoria: se muestran unas palabras unos segundos, desaparecen y hay
 * que escribirlas de memoria y en orden. Un punto por palabra bien colocada
 * y un extra para el primero que las acierta todas. Cada ronda, una más.
 */
export class MemoryGame implements Game {
  readonly mode = 'memory' as const;
  private players = new Map<string, Player>();
  private round = 0;
  private words: string[] = [];
  private phase: 'show' | 'type' | 'reveal' = 'show';
  private phaseStartedAt = 0;
  private phaseMs = 0;
  private started = false;
  private ended = false;

  constructor(
    private readonly host: GameHost,
    players: { id: string; name: string; color: number }[],
  ) {
    for (const p of players) {
      this.players.set(p.id, { ...p, free: initialFree(), submittedAt: null, score: 0, correct: 0, total: 0, lastPoints: null });
    }
  }

  start(): void {
    this.started = true;
    this.nextRound();
  }

  private setPhase(phase: 'show' | 'type' | 'reveal', ms: number): void {
    this.phase = phase;
    this.phaseStartedAt = this.host.now();
    this.phaseMs = ms;
    this.host.broadcast({ t: 'memory', state: this.state() });
  }

  private nextRound(): void {
    this.round++;
    const n = memoryWordCount(this.round);
    this.words = [];
    for (let i = 0; i < n; i++) this.words.push(pickShortWord(this.words, 3, 7));
    for (const p of this.players.values()) {
      p.free = initialFree();
      p.submittedAt = null;
      p.lastPoints = null;
    }
    this.setPhase('show', memoryShowMs(n));
  }

  private reveal(): void {
    // Puntuar: una por palabra bien colocada; extra al primero que las acierta todas
    let first: Player | null = null;
    for (const p of this.players.values()) {
      const cmp = compareWords(p.free.text, this.words);
      const correct = cmp.filter((c) => c.ok).length;
      p.correct += correct;
      p.total += this.words.length;
      p.lastPoints = correct;
      if (correct === this.words.length && p.submittedAt !== null && (!first || p.submittedAt < first.submittedAt!)) first = p;
    }
    if (first) first.lastPoints! += MEMORY_FIRST_BONUS;
    for (const p of this.players.values()) p.score += p.lastPoints ?? 0;
    this.setPhase('reveal', MEMORY_REVEAL_MS);
  }

  handleKeys(playerId: string, keys: string): void {
    const p = this.players.get(playerId);
    if (!p || this.phase !== 'type' || this.ended) return;
    const wasSubmitted = p.free.submitted;
    p.free = applyFreeKeys(p.free, keys, this.words.join(' ').length + 15);
    if (p.free.submitted && !wasSubmitted) {
      p.submittedAt = this.host.now();
      this.host.broadcast({ t: 'memory', state: this.state() });
      // Si ya han entregado todos los que siguen conectados, no hace falta esperar
      const pending = [...this.players.values()].filter((x) => !x.free.submitted && this.host.isConnected(x.id));
      if (pending.length === 0) this.reveal();
    }
  }

  tick(): void {
    if (!this.started || this.ended) return;
    const t = this.host.now();
    if (t - this.phaseStartedAt >= this.phaseMs) {
      if (this.phase === 'show') this.setPhase('type', memoryTypeMs(this.words.length));
      else if (this.phase === 'type') this.reveal();
      else if (this.round >= MEMORY_ROUNDS) this.ended = true;
      else this.nextRound();
    }
    if (!this.ended) this.host.broadcast({ t: 'memory', state: this.state() });
  }

  isOver(): boolean {
    if (this.started && !this.ended && ![...this.players.keys()].some((id) => this.host.isConnected(id))) this.ended = true;
    return this.ended;
  }

  reconnected(): void {}

  private state(): MemorySnapshot {
    const reveal = this.phase === 'reveal';
    const players: FreePlayerState[] = [...this.players.values()].map((p) => ({
      id: p.id,
      text: reveal ? p.free.text : null,
      length: p.free.text.length,
      submitted: p.free.submitted,
      points: reveal ? p.lastPoints : null,
    }));
    const scores: Record<string, number> = {};
    for (const p of this.players.values()) scores[p.id] = p.score;
    return {
      round: this.round,
      rounds: MEMORY_ROUNDS,
      phase: this.phase,
      words: this.phase === 'type' ? null : this.words,
      wordCount: this.words.length,
      leftMs: Math.max(0, this.phaseMs - (this.host.now() - this.phaseStartedAt)),
      phaseMs: this.phaseMs,
      scores,
      players,
    };
  }

  snapshot(): Partial<RoomSnapshot> {
    return { memory: this.state() };
  }

  results(): GameResults {
    const scoreResults: ScoreResult[] = rankByScore(
      [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        score: p.score,
        scoreLabel: 'puntos',
        wpm: 0,
        acc: p.total ? p.correct / p.total : 1,
        extra: `${p.correct}/${p.total} palabras`,
      })),
    );
    return { scoreResults };
  }
}
