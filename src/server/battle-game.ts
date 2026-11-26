import {
  ATTACK_DELAY_MS,
  BATTLE_MAX_MS,
  INITIAL_STACK,
  STACK_CAPACITY,
  applyBattleKeys,
  attackFor,
  initialBattleTyping,
  spawnInterval,
  type BattleTyping,
  type BattleWord,
} from '../shared/battle.ts';
import type { BattlePlayerState, BattleResult, BattleSnapshot, RoomSnapshot } from '../shared/protocol.ts';
import { computeWpm } from '../shared/typing.ts';
import type { Game, GameHost, GameResults, KeyMeta } from './game.ts';
import { pickBattleWord, pickGarbageWord } from './words.ts';

interface Incoming {
  count: number;
  at: number;
}

interface Fighter {
  id: string;
  name: string;
  color: number;
  typing: BattleTyping;
  alive: boolean;
  place: number | null;
  eliminatedAtMs: number | null;
  ack: number;
  incoming: Incoming[];
  words: number;
  correctChars: number;
  attacks: number;
  maxCombo: number;
  samples: number[];
}

/**
 * Modo Batalla: cada jugador tiene una columna de palabras que crece sola.
 * Los combos sin errores mandan palabras basura a los rivales.
 * Si tu columna se desborda, quedas eliminado. Gana el último en pie.
 */
export class BattleGame implements Game {
  readonly mode = 'battle' as const;
  private fighters = new Map<string, Fighter>();
  private startedAt = 0;
  private nextSpawnAt = 0;
  private lastSampleAt = 0;
  private started = false;
  private wordId = 0;
  private ended = false;
  private readonly solo: boolean;

  constructor(
    private readonly host: GameHost,
    players: { id: string; name: string; color: number }[],
  ) {
    for (const p of players) {
      this.fighters.set(p.id, {
        ...p,
        typing: initialBattleTyping(),
        alive: true,
        place: null,
        eliminatedAtMs: null,
        ack: 0,
        incoming: [],
        words: 0,
        correctChars: 0,
        attacks: 0,
        maxCombo: 0,
        samples: [],
      });
    }
    this.solo = players.length === 1;
  }

  start(): void {
    this.started = true;
    this.startedAt = this.lastSampleAt = this.host.now();
    // Todos empiezan con las mismas palabras
    const initial: BattleWord[] = Array.from({ length: INITIAL_STACK }, () => ({ w: pickBattleWord(0), i: ++this.wordId }));
    for (const f of this.fighters.values()) f.typing = initialBattleTyping([...initial]);
    this.nextSpawnAt = this.startedAt + spawnInterval(0);
  }

  handleKeys(playerId: string, keys: string, { seq }: KeyMeta): void {
    const f = this.fighters.get(playerId);
    if (!f) return;
    if (Number.isInteger(seq) && seq > f.ack) f.ack = seq;
    if (!f.alive || !this.started || this.ended) return;

    const { state, cleared } = applyBattleKeys(f.typing, keys);
    f.typing = state;
    for (const ev of cleared) {
      f.words++;
      f.correctChars += ev.word.w.length;
      f.maxCombo = Math.max(f.maxCombo, ev.combo);
      if (ev.clean) this.attack(f, attackFor(ev.combo));
    }
  }

  private attack(from: Fighter, count: number): void {
    if (count <= 0) return;
    // Primero se anulan los ataques que vienen hacia ti
    let canceled = 0;
    while (count > 0 && from.incoming.length > 0) {
      const inc = from.incoming[0]!;
      const n = Math.min(inc.count, count);
      inc.count -= n;
      count -= n;
      canceled += n;
      if (inc.count === 0) from.incoming.shift();
    }

    // El resto va al rival más holgado (menos palabras en su columna)
    let target: Fighter | null = null;
    if (count > 0) {
      const rivals = [...this.fighters.values()].filter((f) => f.alive && f.id !== from.id);
      rivals.sort((a, b) => a.typing.stack.length - b.typing.stack.length || Math.random() - 0.5);
      target = rivals[0] ?? null;
      if (target) {
        target.incoming.push({ count, at: this.host.now() + ATTACK_DELAY_MS });
        from.attacks += count;
      }
    }

    if (target || canceled > 0) {
      this.host.broadcast({ t: 'attack', from: from.id, to: target?.id ?? null, count: target ? count : 0, canceled });
    }
  }

  tick(): void {
    if (!this.started || this.ended) return;
    const t = this.host.now();
    const elapsed = t - this.startedAt;

    // Palabra nueva para todos (la misma)
    while (t >= this.nextSpawnAt) {
      const word: BattleWord = { w: pickBattleWord(this.nextSpawnAt - this.startedAt), i: ++this.wordId };
      for (const f of this.fighters.values()) {
        if (f.alive) f.typing = { ...f.typing, stack: [...f.typing.stack, word] };
      }
      this.nextSpawnAt += spawnInterval(this.nextSpawnAt - this.startedAt);
    }

    // Llegan los ataques
    for (const f of this.fighters.values()) {
      if (!f.alive) continue;
      while (f.incoming.length > 0 && f.incoming[0]!.at <= t) {
        const inc = f.incoming.shift()!;
        const garbage: BattleWord[] = Array.from({ length: inc.count }, () => ({ w: pickGarbageWord(), g: 1, i: ++this.wordId }));
        f.typing = { ...f.typing, stack: [...f.typing.stack, ...garbage] };
      }
    }

    // Eliminaciones (si caen varios a la vez, peor puesto para quien más desborda)
    const overflowed = [...this.fighters.values()]
      .filter((f) => f.alive && f.typing.stack.length > STACK_CAPACITY)
      .sort((a, b) => a.typing.stack.length - b.typing.stack.length);
    if (overflowed.length > 0) {
      let alive = this.aliveCount();
      for (const f of overflowed.reverse()) this.eliminate(f, alive--, elapsed);
      this.host.changed();
    }

    if (t - this.lastSampleAt >= 1000) {
      this.lastSampleAt += 1000;
      for (const f of this.fighters.values()) if (f.alive) f.samples.push(f.typing.stack.length);
    }

    if (elapsed >= BATTLE_MAX_MS) this.finishByTime(elapsed);
    this.checkWinner(elapsed);
    this.host.broadcast({ t: 'battle', state: this.state() });
  }

  private aliveCount(): number {
    return [...this.fighters.values()].filter((f) => f.alive).length;
  }

  private eliminate(f: Fighter, place: number, elapsed: number): void {
    f.alive = false;
    f.place = place;
    f.eliminatedAtMs = elapsed;
    f.incoming = [];
    f.samples.push(Math.min(f.typing.stack.length, STACK_CAPACITY + 1));
  }

  private checkWinner(elapsed: number): void {
    const alive = [...this.fighters.values()].filter((f) => f.alive);
    if (this.solo ? alive.length === 0 : alive.length <= 1) {
      for (const f of alive) {
        f.alive = false;
        f.place = 1;
        f.eliminatedAtMs = elapsed;
      }
      this.ended = true;
    } else if (!alive.some((f) => this.host.isConnected(f.id))) {
      // Nadie conectado sigue jugando: no tiene sentido continuar
      this.finishByTime(elapsed);
    }
  }

  /** Termina la partida ordenando a los supervivientes por columna más vacía. */
  private finishByTime(elapsed: number): void {
    const alive = [...this.fighters.values()].filter((f) => f.alive);
    alive.sort((a, b) => a.typing.stack.length - b.typing.stack.length);
    alive.forEach((f, i) => {
      f.alive = false;
      f.place = i + 1;
      f.eliminatedAtMs = elapsed;
    });
    this.ended = true;
  }

  isOver(): boolean {
    if (!this.ended && this.started) {
      // Comprobación inmediata tras desconexiones (sin esperar al siguiente tick)
      const alive = [...this.fighters.values()].filter((f) => f.alive);
      if (alive.length > 0 && !alive.some((f) => this.host.isConnected(f.id))) {
        this.finishByTime(this.host.now() - this.startedAt);
      }
    }
    return this.ended;
  }

  reconnected(): void {
    // El cliente recibe el estado completo en el siguiente tick
  }

  private state(): BattleSnapshot {
    const players: BattlePlayerState[] = [...this.fighters.values()].map((f) => ({
      id: f.id,
      stack: f.typing.stack,
      typed: f.typing.typed,
      combo: f.typing.combo,
      wordErr: f.typing.wordErr,
      pending: f.incoming.reduce((n, i) => n + i.count, 0),
      alive: f.alive,
      place: f.place,
      ack: f.ack,
    }));
    return { elapsedMs: this.started ? this.host.now() - this.startedAt : 0, players };
  }

  snapshot(): Partial<RoomSnapshot> {
    return { battle: this.state() };
  }

  results(): GameResults {
    const battleResults: BattleResult[] = [...this.fighters.values()]
      .map((f) => {
        const survivedMs = f.eliminatedAtMs ?? this.host.now() - this.startedAt;
        return {
          id: f.id,
          name: f.name,
          color: f.color,
          place: f.place,
          survivedMs,
          words: f.words,
          wpm: Math.round(computeWpm(f.correctChars, survivedMs)),
          acc: f.typing.keystrokes ? (f.typing.keystrokes - f.typing.errors) / f.typing.keystrokes : 1,
          attacks: f.attacks,
          maxCombo: f.maxCombo,
          samples: f.samples,
        };
      })
      .sort((a, b) => (a.place ?? 99) - (b.place ?? 99));
    return { battleResults };
  }
}
