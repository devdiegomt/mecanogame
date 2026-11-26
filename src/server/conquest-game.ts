import { CONQUEST_SIZE, type ConquestCell, type ConquestSnapshot, type RoomSnapshot, type ScoreResult } from '../shared/protocol.ts';
import { computeWpm } from '../shared/typing.ts';
import type { Game, GameHost, GameResults, KeyMeta } from './game.ts';
import { PickPlayers, rankByScore } from './pick-players.ts';
import { pickFreshWord } from './words.ts';

export const CONQUEST_DURATION_MS = 60_000;

/** Puntos = casillas propias + el grupo de casillas vecinas más grande. */
export function conquestScores(cells: ConquestCell[], ids: string[]): Record<string, number> {
  const n = CONQUEST_SIZE;
  const scores: Record<string, number> = {};
  for (const id of ids) {
    const owned = cells.map((c) => c.owner === id);
    let biggest = 0;
    const seen = new Set<number>();
    owned.forEach((own, start) => {
      if (!own || seen.has(start)) return;
      let size = 0;
      const stack = [start];
      seen.add(start);
      while (stack.length) {
        const i = stack.pop()!;
        size++;
        const r = Math.floor(i / n);
        const c = i % n;
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const rr = r + dr;
          const cc = c + dc;
          const j = rr * n + cc;
          if (rr >= 0 && rr < n && cc >= 0 && cc < n && owned[j] && !seen.has(j)) {
            seen.add(j);
            stack.push(j);
          }
        }
      }
      biggest = Math.max(biggest, size);
    });
    scores[id] = owned.filter(Boolean).length + biggest;
  }
  return scores;
}

/**
 * Modo Conquista: tablero de palabras. Quien escribe primero una palabra se
 * queda la casilla y en ella aparece otra (que se puede robar). Gana quien
 * más puntos tenga al acabar el tiempo.
 */
export class ConquestGame implements Game {
  readonly mode = 'conquest' as const;
  private cells: ConquestCell[] = [];
  private readonly typers: PickPlayers;
  private readonly players: { id: string; name: string; color: number }[];
  private startedAt = 0;
  private started = false;

  constructor(
    private readonly host: GameHost,
    players: { id: string; name: string; color: number }[],
  ) {
    this.players = players;
    this.typers = new PickPlayers(players.map((p) => p.id));
    for (let i = 0; i < CONQUEST_SIZE * CONQUEST_SIZE; i++) {
      this.cells.push({ word: pickFreshWord(this.cells.map((c) => c.word)), owner: null });
    }
  }

  start(): void {
    this.started = true;
    this.startedAt = this.host.now();
  }

  private get words(): string[] {
    return this.cells.map((c) => c.word);
  }

  handleKeys(playerId: string, keys: string, { seq }: KeyMeta): void {
    if (!this.started || this.isOver()) return this.typers.ack(playerId, seq);
    const picked = this.typers.apply(playerId, this.words, keys, seq);
    if (picked.length === 0) return;
    for (const w of picked) {
      const cell = this.cells.find((c) => c.word === w);
      if (!cell) continue;
      cell.owner = playerId;
      cell.word = pickFreshWord(this.words.filter((x) => x !== w));
      this.typers.invalidate(w, this.words);
    }
    this.host.broadcast({ t: 'conquest', state: this.state() });
  }

  tick(): void {
    if (this.started) this.host.broadcast({ t: 'conquest', state: this.state() });
  }

  isOver(): boolean {
    if (!this.started) return false;
    if (this.host.now() - this.startedAt >= CONQUEST_DURATION_MS) return true;
    return !this.players.some((p) => this.host.isConnected(p.id));
  }

  reconnected(): void {}

  private state(): ConquestSnapshot {
    return {
      cells: this.cells,
      leftMs: this.started ? Math.max(0, CONQUEST_DURATION_MS - (this.host.now() - this.startedAt)) : CONQUEST_DURATION_MS,
      durationMs: CONQUEST_DURATION_MS,
      scores: conquestScores(
        this.cells,
        this.players.map((p) => p.id),
      ),
      players: this.typers.snapshot(),
    };
  }

  snapshot(): Partial<RoomSnapshot> {
    return { conquest: this.state() };
  }

  results(): GameResults {
    const scores = conquestScores(
      this.cells,
      this.players.map((p) => p.id),
    );
    const elapsed = Math.min(CONQUEST_DURATION_MS, this.host.now() - this.startedAt);
    const scoreResults: ScoreResult[] = rankByScore(
      this.players.map((p) => ({
        ...p,
        score: scores[p.id] ?? 0,
        scoreLabel: 'puntos',
        wpm: Math.round(computeWpm(this.typers.chars(p.id), elapsed)),
        acc: this.typers.accuracy(p.id),
        extra: `${this.cells.filter((c) => c.owner === p.id).length} casillas`,
      })),
    );
    return { scoreResults };
  }
}
