import { applyFreeKeys, dictationAccuracy, initialFree, type FreeState } from '../shared/freetype.ts';
import type { DictationSnapshot, FreePlayerState, RoomSnapshot, ScoreResult } from '../shared/protocol.ts';
import { computeWpm } from '../shared/typing.ts';
import type { Game, GameHost, GameResults } from './game.ts';
import { rankByScore } from './pick-players.ts';
import { pickDictationPhrase } from './words.ts';

export const DICTATION_ROUNDS = 5;
export const DICTATION_REVEAL_MS = 5000;
export const dictationListenMs = (len: number) => 8000 + len * 450;
/** Bonificación máxima por velocidad (si se acierta al menos el 90 %). */
export const DICTATION_SPEED_BONUS = 20;

interface Player {
  id: string;
  name: string;
  color: number;
  free: FreeState;
  submittedAt: number | null;
  score: number;
  accSum: number;
  chars: number;
  typingMs: number;
  lastPoints: number | null;
}

/**
 * Modo Dictado: el navegador lee una frase en voz alta y hay que escribirla
 * sin verla. Se puntúa el parecido (las tildes cuentan; mayúsculas y signos
 * no) y, si se acierta casi todo, la rapidez.
 */
export class DictationGame implements Game {
  readonly mode = 'dictation' as const;
  private players = new Map<string, Player>();
  private used = new Set<string>();
  private round = 0;
  private phrase = '';
  private phase: 'listen' | 'reveal' = 'listen';
  private phaseStartedAt = 0;
  private phaseMs = 0;
  private started = false;
  private ended = false;

  constructor(
    private readonly host: GameHost,
    players: { id: string; name: string; color: number }[],
  ) {
    for (const p of players) {
      this.players.set(p.id, {
        ...p,
        free: initialFree(),
        submittedAt: null,
        score: 0,
        accSum: 0,
        chars: 0,
        typingMs: 0,
        lastPoints: null,
      });
    }
  }

  start(): void {
    this.started = true;
    this.nextRound();
  }

  private setPhase(phase: 'listen' | 'reveal', ms: number): void {
    this.phase = phase;
    this.phaseStartedAt = this.host.now();
    this.phaseMs = ms;
    this.host.broadcast({ t: 'dictation', state: this.state() });
  }

  private nextRound(): void {
    this.round++;
    this.phrase = pickDictationPhrase(this.used);
    this.used.add(this.phrase);
    for (const p of this.players.values()) {
      p.free = initialFree();
      p.submittedAt = null;
      p.lastPoints = null;
    }
    this.setPhase('listen', dictationListenMs(this.phrase.length));
  }

  private reveal(): void {
    const t = this.host.now();
    for (const p of this.players.values()) {
      const acc = dictationAccuracy(p.free.text, this.phrase);
      const used = (p.submittedAt ?? t) - this.phaseStartedAt;
      const bonus = acc >= 0.9 && p.submittedAt !== null ? Math.round(DICTATION_SPEED_BONUS * Math.max(0, 1 - used / this.phaseMs)) : 0;
      p.lastPoints = Math.round(acc * 100) + bonus;
      p.score += p.lastPoints;
      p.accSum += acc;
      p.chars += Math.round(this.phrase.length * acc);
      p.typingMs += used;
    }
    this.setPhase('reveal', DICTATION_REVEAL_MS);
  }

  handleKeys(playerId: string, keys: string): void {
    const p = this.players.get(playerId);
    if (!p || this.phase !== 'listen' || this.ended) return;
    const was = p.free.submitted;
    p.free = applyFreeKeys(p.free, keys, this.phrase.length + 20);
    if (p.free.submitted && !was) {
      p.submittedAt = this.host.now();
      this.host.broadcast({ t: 'dictation', state: this.state() });
      const pending = [...this.players.values()].filter((x) => !x.free.submitted && this.host.isConnected(x.id));
      if (pending.length === 0) this.reveal();
    }
  }

  tick(): void {
    if (!this.started || this.ended) return;
    if (this.host.now() - this.phaseStartedAt >= this.phaseMs) {
      if (this.phase === 'listen') this.reveal();
      else if (this.round >= DICTATION_ROUNDS) this.ended = true;
      else this.nextRound();
    }
    if (!this.ended) this.host.broadcast({ t: 'dictation', state: this.state() });
  }

  isOver(): boolean {
    if (this.started && !this.ended && ![...this.players.keys()].some((id) => this.host.isConnected(id))) this.ended = true;
    return this.ended;
  }

  reconnected(): void {}

  private state(): DictationSnapshot {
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
      rounds: DICTATION_ROUNDS,
      phase: this.phase,
      phrase: this.phrase,
      leftMs: Math.max(0, this.phaseMs - (this.host.now() - this.phaseStartedAt)),
      phaseMs: this.phaseMs,
      scores,
      players,
    };
  }

  snapshot(): Partial<RoomSnapshot> {
    return { dictation: this.state() };
  }

  results(): GameResults {
    const rounds = Math.max(1, this.round);
    const scoreResults: ScoreResult[] = rankByScore(
      [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        score: p.score,
        scoreLabel: 'puntos',
        wpm: Math.round(computeWpm(p.chars, p.typingMs)),
        acc: p.accSum / rounds,
      })),
    );
    return { scoreResults };
  }
}
