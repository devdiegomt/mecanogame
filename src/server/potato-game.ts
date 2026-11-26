import type { PotatoSnapshot, RoomSnapshot, ScoreResult } from '../shared/protocol.ts';
import { applyKeys, computeWpm, initialTyping, isFinished, type TypingState } from '../shared/typing.ts';
import type { Game, GameHost, GameResults, KeyMeta } from './game.ts';
import { pickShortPhrase } from './words.ts';

export const POTATO_LIVES = 2;
export const POTATO_BOOM_MS = 2500;
/** Mecha secreta: entre estos milisegundos. */
export const POTATO_FUSE_MIN_MS = 12_000;
export const POTATO_FUSE_MAX_MS = 28_000;

/**
 * Modo Patata caliente: la bomba pasa por turnos. Quien la tiene escribe una
 * frase corta para pasarla al siguiente. Si le explota (la mecha es secreta),
 * pierde una vida. Gana el último con vidas; en solitario, se cuentan los pases.
 */
export class PotatoGame implements Game {
  readonly mode = 'potato' as const;
  private readonly players: { id: string; name: string; color: number }[];
  private order: string[];
  private lives: Record<string, number> = {};
  private passes: Record<string, number> = {};
  private typedChars: Record<string, number> = {};
  private activeMs: Record<string, number> = {};
  private keystrokes: Record<string, number> = {};
  private errors: Record<string, number> = {};
  private places: Record<string, number> = {};
  private holder: string | null = null;
  private holdSince = 0;
  private phrase = '';
  private typing: TypingState = initialTyping();
  private pass = 0;
  private fuseStartedAt = 0;
  private fuseEndsAt = 0;
  private boom: { victim: string; until: number } | null = null;
  private started = false;
  private ended = false;
  private readonly solo: boolean;

  constructor(
    private readonly host: GameHost,
    players: { id: string; name: string; color: number }[],
    private readonly random: () => number = Math.random,
  ) {
    this.players = players;
    this.solo = players.length === 1;
    this.order = [...players.map((p) => p.id)].sort(() => this.random() - 0.5);
    for (const p of players) {
      this.lives[p.id] = POTATO_LIVES;
      this.passes[p.id] = 0;
      this.typedChars[p.id] = 0;
      this.activeMs[p.id] = 0;
      this.keystrokes[p.id] = 0;
      this.errors[p.id] = 0;
    }
  }

  start(): void {
    this.started = true;
    this.newBomb(this.order[0]!);
  }

  private newBomb(holder: string): void {
    const t = this.host.now();
    this.fuseStartedAt = t;
    this.fuseEndsAt = t + POTATO_FUSE_MIN_MS + this.random() * (POTATO_FUSE_MAX_MS - POTATO_FUSE_MIN_MS);
    this.boom = null;
    this.giveTo(holder);
  }

  private giveTo(holder: string): void {
    this.holder = holder;
    this.holdSince = this.host.now();
    this.phrase = pickShortPhrase();
    this.typing = initialTyping();
    this.pass++;
    this.host.broadcast({ t: 'potato', state: this.state() });
  }

  /** Siguiente jugador con vidas después de `id`. */
  private nextAlive(id: string): string {
    const alive = this.order.filter((p) => (this.lives[p] ?? 0) > 0);
    if (alive.length === 0) return id;
    const i = this.order.indexOf(id);
    for (let k = 1; k <= this.order.length; k++) {
      const cand = this.order[(i + k) % this.order.length]!;
      if ((this.lives[cand] ?? 0) > 0) return cand;
    }
    return alive[0]!;
  }

  private settle(id: string): void {
    this.activeMs[id] = (this.activeMs[id] ?? 0) + (this.host.now() - this.holdSince);
    this.keystrokes[id] = (this.keystrokes[id] ?? 0) + this.typing.keystrokes;
    this.errors[id] = (this.errors[id] ?? 0) + this.typing.errors;
  }

  handleKeys(playerId: string, keys: string, meta: KeyMeta): void {
    if (!this.started || this.ended || this.boom || playerId !== this.holder) return;
    if (meta.round !== undefined && meta.round !== this.pass) return;
    this.typing = applyKeys(this.phrase, this.typing, keys);
    if (!isFinished(this.phrase, this.typing)) return;
    // ¡Pasada!
    this.settle(playerId);
    this.passes[playerId] = (this.passes[playerId] ?? 0) + 1;
    this.typedChars[playerId] = (this.typedChars[playerId] ?? 0) + this.phrase.length;
    this.giveTo(this.nextAlive(playerId));
  }

  tick(): void {
    if (!this.started || this.ended) return;
    const t = this.host.now();
    if (this.boom) {
      if (t >= this.boom.until) this.newBomb(this.nextAlive(this.boom.victim));
    } else if (t >= this.fuseEndsAt && this.holder) {
      this.explode(this.holder);
    }
    if (!this.ended) this.host.broadcast({ t: 'potato', state: this.state() });
  }

  private explode(victim: string): void {
    this.settle(victim);
    this.lives[victim] = Math.max(0, (this.lives[victim] ?? 0) - 1);
    const alive = this.order.filter((p) => (this.lives[p] ?? 0) > 0);
    if (this.lives[victim] === 0) this.places[victim] = alive.length + 1;
    this.boom = { victim, until: this.host.now() + POTATO_BOOM_MS };
    this.holder = null;

    if (this.solo ? alive.length === 0 : alive.length <= 1) {
      for (const id of alive) this.places[id] = 1;
      this.ended = true;
    } else if (!alive.some((id) => this.host.isConnected(id))) {
      alive.forEach((id, i) => (this.places[id] = i + 1));
      this.ended = true;
    }
    this.host.changed();
  }

  isOver(): boolean {
    return this.ended;
  }

  reconnected(): void {}

  private state(): PotatoSnapshot {
    const t = this.host.now();
    return {
      holder: this.holder,
      phrase: this.phrase,
      typed: this.typing.typed,
      pass: this.pass,
      lives: this.lives,
      maxLives: POTATO_LIVES,
      order: this.order,
      boom: this.boom ? { victim: this.boom.victim, leftMs: Math.max(0, this.boom.until - t) } : null,
      fuseMs: this.boom ? 0 : t - this.fuseStartedAt,
      passes: this.passes,
    };
  }

  snapshot(): Partial<RoomSnapshot> {
    return { potato: this.state() };
  }

  results(): GameResults {
    const scoreResults: ScoreResult[] = this.players
      .map((p) => ({
        ...p,
        place: this.places[p.id] ?? null,
        rank: this.places[p.id] ?? this.players.length,
        score: this.solo ? (this.passes[p.id] ?? 0) : (this.lives[p.id] ?? 0),
        scoreLabel: this.solo ? 'pases' : 'vidas',
        wpm: Math.round(computeWpm(this.typedChars[p.id] ?? 0, this.activeMs[p.id] ?? 0)),
        acc: this.keystrokes[p.id] ? (this.keystrokes[p.id]! - this.errors[p.id]!) / this.keystrokes[p.id]! : 1,
        extra: this.solo ? undefined : `${this.passes[p.id] ?? 0} pases`,
      }))
      .sort((a, b) => a.rank - b.rank);
    return { scoreResults };
  }
}
