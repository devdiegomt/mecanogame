import { DEFENSE_LANES, type DefenseSnapshot, type DefenseWord, type RoomSnapshot, type ScoreResult } from '../shared/protocol.ts';
import { computeWpm } from '../shared/typing.ts';
import type { Game, GameHost, GameResults, KeyMeta } from './game.ts';
import { PickPlayers } from './pick-players.ts';
import { pickFreshWord } from './words.ts';

export const DEFENSE_LIVES = 10;
export const DEFENSE_BREAK_MS = 3000;

/** Palabras de una oleada: más con cada oleada y con más jugadores. */
export function waveSize(wave: number, players: number): number {
  return Math.round((5 + wave * 3) * (1 + 0.6 * (players - 1)));
}

/** Avance por segundo (1 = cruza el campo en 1 s). Empieza en ~14 s y acelera. */
export function waveSpeed(wave: number): number {
  return (1 / 14) * 1.1 ** (wave - 1);
}

/** Milisegundos entre palabras de una oleada. */
export function waveGap(wave: number, players: number): number {
  return Math.max(450, (2200 - wave * 140) / (1 + 0.5 * (players - 1)));
}

/**
 * Modo Defensa cooperativa: las palabras avanzan hacia la base y cualquiera
 * puede destruirlas escribiéndolas. Oleadas cada vez más duras y vidas
 * compartidas. No hay ganador: se mide hasta qué oleada se llega.
 */
export class DefenseGame implements Game {
  readonly mode = 'defense' as const;
  private readonly typers: PickPlayers;
  private readonly players: { id: string; name: string; color: number }[];
  private words: DefenseWord[] = [];
  private wave = 0;
  private toSpawn = 0;
  private nextSpawnAt = 0;
  private breakUntil: number | null = null;
  private lives = DEFENSE_LIVES;
  private kills: Record<string, number> = {};
  private lastTick = 0;
  private nextId = 0;
  private startedAt = 0;
  private started = false;
  private ended = false;

  constructor(
    private readonly host: GameHost,
    players: { id: string; name: string; color: number }[],
  ) {
    this.players = players;
    this.typers = new PickPlayers(players.map((p) => p.id));
    for (const p of players) this.kills[p.id] = 0;
  }

  get reachedWave(): number {
    return this.wave;
  }

  start(): void {
    this.started = true;
    this.startedAt = this.lastTick = this.host.now();
    this.startWave();
  }

  private startWave(): void {
    this.wave++;
    this.toSpawn = waveSize(this.wave, this.players.length);
    this.nextSpawnAt = this.host.now();
    this.breakUntil = null;
  }

  private spawn(): void {
    const current = this.words.map((w) => w.w);
    // El carril menos ocupado cerca de la salida
    const busy = new Set(this.words.filter((w) => w.progress < 0.3).map((w) => w.lane));
    const free = [...Array(DEFENSE_LANES).keys()].filter((l) => !busy.has(l));
    const lane = free.length ? free[Math.floor(Math.random() * free.length)]! : Math.floor(Math.random() * DEFENSE_LANES);
    const maxLen = Math.min(10, 5 + Math.floor(this.wave / 2));
    this.words.push({
      id: ++this.nextId,
      w: pickFreshWord(current, 3, maxLen),
      lane,
      progress: 0,
      speed: waveSpeed(this.wave) * (0.85 + Math.random() * 0.3),
    });
    this.toSpawn--;
  }

  handleKeys(playerId: string, keys: string, { seq }: KeyMeta): void {
    if (!this.started || this.ended) return this.typers.ack(playerId, seq);
    const targets = this.words.map((w) => w.w);
    const picked = this.typers.apply(playerId, targets, keys, seq);
    if (picked.length === 0) return;
    for (const p of picked) {
      this.words = this.words.filter((w) => w.w !== p);
      this.kills[playerId] = (this.kills[playerId] ?? 0) + 1;
      this.typers.invalidate(
        p,
        this.words.map((w) => w.w),
      );
    }
    this.host.broadcast({ t: 'defense', state: this.state() });
  }

  tick(): void {
    if (!this.started || this.ended) return;
    const t = this.host.now();
    const dt = (t - this.lastTick) / 1000;
    this.lastTick = t;

    if (this.breakUntil !== null) {
      if (t >= this.breakUntil) this.startWave();
    } else {
      while (this.toSpawn > 0 && t >= this.nextSpawnAt) {
        this.spawn();
        this.nextSpawnAt += waveGap(this.wave, this.players.length);
      }
      // Avanzan; las que llegan a la base quitan una vida
      const arrived: string[] = [];
      for (const w of this.words) {
        w.progress += w.speed * dt;
        if (w.progress >= 1) arrived.push(w.w);
      }
      if (arrived.length) {
        this.lives = Math.max(0, this.lives - arrived.length);
        this.words = this.words.filter((w) => w.progress < 1);
        for (const a of arrived) this.typers.invalidate(a, this.words.map((w) => w.w));
        if (this.lives === 0) {
          this.ended = true;
          return;
        }
      }
      if (this.toSpawn === 0 && this.words.length === 0) {
        this.breakUntil = t + DEFENSE_BREAK_MS;
        this.host.changed();
      }
    }
    this.host.broadcast({ t: 'defense', state: this.state() });
  }

  isOver(): boolean {
    if (this.ended) return true;
    if (this.started && !this.players.some((p) => this.host.isConnected(p.id))) this.ended = true;
    return this.ended;
  }

  reconnected(): void {}

  private state(): DefenseSnapshot {
    return {
      wave: this.wave,
      lives: this.lives,
      maxLives: DEFENSE_LIVES,
      words: this.words.map((w) => ({ ...w, progress: Math.round(w.progress * 1000) / 1000 })),
      breakMs: this.breakUntil !== null ? Math.max(0, this.breakUntil - this.host.now()) : null,
      kills: this.kills,
      players: this.typers.snapshot(),
    };
  }

  snapshot(): Partial<RoomSnapshot> {
    return { defense: this.state() };
  }

  results(): GameResults {
    const elapsed = this.host.now() - this.startedAt;
    const scoreResults: ScoreResult[] = this.players
      .map((p) => ({
        ...p,
        place: null,
        rank: 1,
        score: this.kills[p.id] ?? 0,
        scoreLabel: 'palabras',
        wpm: Math.round(computeWpm(this.typers.chars(p.id), elapsed)),
        acc: this.typers.accuracy(p.id),
      }))
      .sort((a, b) => b.score - a.score);
    return { scoreResults, resultTitle: `🛡️ Oleada ${this.wave}` };
  }
}
