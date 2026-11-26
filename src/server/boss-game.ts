import { applyBattleKeys, initialBattleTyping, type BattleTyping, type BattleWord } from '../shared/battle.ts';
import type { BossFighter, BossSnapshot, RoomSnapshot, ScoreResult } from '../shared/protocol.ts';
import { computeWpm } from '../shared/typing.ts';
import type { Game, GameHost, GameResults, KeyMeta } from './game.ts';
import { pickBattleWord } from './words.ts';

export const BOSS_DURATION_MS = 180_000;
export const BOSS_HP_PER_MEMBER = 150;
export const MEMBER_HP = 80;
const QUEUE = 5;
/** El jefe automático (en solitario) escribe un carácter cada tantos ms (~25 PPM). */
const BOT_MS_PER_CHAR = 480;
export const BOT_ID = 'bot';

interface Fighter {
  id: string;
  name: string;
  color: number;
  hp: number;
  maxHp: number;
  typing: BattleTyping;
  ack: number;
  damage: number;
  chars: number;
}

/** Daño de una palabra: su longitud, o la mitad si tuvo algún error. */
export function wordDamage(word: string, clean: boolean): number {
  return clean ? word.length : Math.ceil(word.length / 2);
}

/**
 * Modo Uno contra todos: un jugador es el jefe (mucha vida) y el resto, el
 * equipo. Cada palabra del equipo daña al jefe; cada palabra del jefe daña a
 * un miembro del equipo (por turnos). En solitario, contra un jefe automático.
 */
export class BossGame implements Game {
  readonly mode = 'boss' as const;
  private fighters = new Map<string, Fighter>();
  private readonly bossId: string;
  private targetIdx = 0;
  private botWord = '';
  private botProgress = 0;
  private lastTick = 0;
  private startedAt = 0;
  private started = false;
  private ended = false;
  private winner: 'boss' | 'team' | null = null;

  constructor(
    private readonly host: GameHost,
    players: { id: string; name: string; color: number }[],
    bossId: string | null,
  ) {
    this.bossId = players.length === 1 || !bossId ? BOT_ID : bossId;
    const members = players.filter((p) => p.id !== this.bossId);
    for (const p of players) {
      const isBoss = p.id === this.bossId;
      const hp = isBoss ? BOSS_HP_PER_MEMBER * members.length : MEMBER_HP;
      this.fighters.set(p.id, { ...p, hp, maxHp: hp, typing: initialBattleTyping(), ack: 0, damage: 0, chars: 0 });
    }
    if (this.bossId === BOT_ID) {
      const hp = 120;
      this.fighters.set(BOT_ID, {
        id: BOT_ID,
        name: 'Jefe automático',
        color: 7,
        hp,
        maxHp: hp,
        typing: initialBattleTyping(),
        ack: 0,
        damage: 0,
        chars: 0,
      });
    }
  }

  get boss(): string {
    return this.bossId;
  }

  private members(): Fighter[] {
    return [...this.fighters.values()].filter((f) => f.id !== this.bossId);
  }

  private aliveMembers(): Fighter[] {
    return this.members().filter((f) => f.hp > 0);
  }

  private refill(f: Fighter): void {
    const stack = [...f.typing.stack];
    while (stack.length < QUEUE) stack.push({ w: pickBattleWord(30_000), i: Math.floor(Math.random() * 1e9) });
    f.typing = { ...f.typing, stack };
  }

  start(): void {
    this.started = true;
    this.startedAt = this.lastTick = this.host.now();
    for (const f of this.fighters.values()) this.refill(f);
    this.botWord = pickBattleWord(30_000);
  }

  /** A quién va el próximo golpe del jefe (por turnos entre los que siguen en pie). */
  private target(): Fighter | null {
    const alive = this.aliveMembers();
    if (!alive.length) return null;
    return alive[this.targetIdx % alive.length]!;
  }

  private bossHits(dmg: number): void {
    const target = this.target();
    if (!target) return;
    target.hp = Math.max(0, target.hp - dmg);
    this.fighters.get(this.bossId)!.damage += dmg;
    this.targetIdx++;
    if (target.hp === 0) this.host.changed();
  }

  handleKeys(playerId: string, keys: string, { seq }: KeyMeta): void {
    const f = this.fighters.get(playerId);
    if (!f) return;
    if (Number.isInteger(seq) && seq > f.ack) f.ack = seq;
    if (!this.started || this.ended || f.hp <= 0) return;

    const { state, cleared } = applyBattleKeys(f.typing, keys);
    f.typing = state;
    for (const ev of cleared) {
      const dmg = wordDamage(ev.word.w, ev.clean);
      f.chars += ev.word.w.length;
      if (playerId === this.bossId) {
        this.bossHits(dmg);
      } else {
        const boss = this.fighters.get(this.bossId)!;
        boss.hp = Math.max(0, boss.hp - dmg);
        f.damage += dmg;
      }
    }
    if (cleared.length) this.refill(f);
    this.checkEnd();
  }

  private checkEnd(): void {
    if (this.ended) return;
    const boss = this.fighters.get(this.bossId)!;
    if (boss.hp <= 0) this.finish('team');
    else if (this.aliveMembers().length === 0) this.finish('boss');
  }

  private finish(winner: 'boss' | 'team'): void {
    this.winner = winner;
    this.ended = true;
    this.host.changed();
  }

  tick(): void {
    if (!this.started || this.ended) return;
    const t = this.host.now();
    const dt = t - this.lastTick;
    this.lastTick = t;

    if (this.bossId === BOT_ID) {
      this.botProgress += dt / BOT_MS_PER_CHAR;
      while (this.botProgress >= this.botWord.length && !this.ended) {
        this.botProgress -= this.botWord.length;
        this.fighters.get(BOT_ID)!.chars += this.botWord.length;
        this.bossHits(wordDamage(this.botWord, true));
        this.botWord = pickBattleWord(30_000);
        this.checkEnd();
      }
    }

    if (!this.ended && t - this.startedAt >= BOSS_DURATION_MS) {
      // Se acaba el tiempo: gana quien conserve más vida en proporción
      const boss = this.fighters.get(this.bossId)!;
      const team = this.members();
      const teamFrac = team.reduce((n, f) => n + f.hp, 0) / team.reduce((n, f) => n + f.maxHp, 0);
      this.finish(boss.hp / boss.maxHp > teamFrac ? 'boss' : 'team');
    }
    // Si el jefe humano se va, gana el equipo; si se va todo el equipo, gana el jefe
    if (!this.ended && this.bossId !== BOT_ID && !this.host.isConnected(this.bossId)) this.finish('team');
    if (!this.ended && !this.aliveMembers().some((f) => this.host.isConnected(f.id))) this.finish('boss');
    if (!this.ended) this.host.broadcast({ t: 'boss', state: this.state() });
  }

  isOver(): boolean {
    return this.ended;
  }

  reconnected(): void {}

  private state(): BossSnapshot {
    const fighters: BossFighter[] = [...this.fighters.values()].map((f) => {
      const isBot = f.id === BOT_ID;
      const queue: BattleWord[] = isBot ? [{ w: this.botWord, i: 0 }] : f.typing.stack;
      return {
        id: f.id,
        hp: f.hp,
        maxHp: f.maxHp,
        queue,
        typed: isBot ? this.botWord.slice(0, Math.floor(this.botProgress)) : f.typing.typed,
        wordErr: f.typing.wordErr,
        ack: f.ack,
        damage: f.damage,
      };
    });
    return {
      boss: this.bossId,
      fighters,
      target: this.target()?.id ?? null,
      leftMs: this.started ? Math.max(0, BOSS_DURATION_MS - (this.host.now() - this.startedAt)) : BOSS_DURATION_MS,
      durationMs: BOSS_DURATION_MS,
    };
  }

  snapshot(): Partial<RoomSnapshot> {
    return { bossFight: this.state() };
  }

  results(): GameResults {
    const elapsed = this.host.now() - this.startedAt;
    const bossWon = this.winner === 'boss';
    const scoreResults: ScoreResult[] = [...this.fighters.values()]
      .filter((f) => f.id !== BOT_ID)
      .map((f) => {
        const isBoss = f.id === this.bossId;
        const won = isBoss ? bossWon : !bossWon;
        return {
          id: f.id,
          name: f.name,
          color: f.color,
          place: won ? 1 : 2,
          rank: won ? 1 : 2,
          score: f.damage,
          scoreLabel: 'de daño',
          wpm: Math.round(computeWpm(f.chars, elapsed)),
          acc: f.typing.keystrokes ? (f.typing.keystrokes - f.typing.errors) / f.typing.keystrokes : 1,
          extra: isBoss ? '👑 Jefe' : f.hp > 0 ? `❤️ ${f.hp}/${f.maxHp}` : '💀 KO',
        };
      })
      .sort((a, b) => a.rank - b.rank || b.score - a.score);
    const title =
      this.bossId === BOT_ID
        ? bossWon
          ? '👑 Te ha ganado el jefe'
          : '🏆 ¡Has derrotado al jefe!'
        : bossWon
          ? '👑 Gana el jefe'
          : '🏆 ¡Gana el equipo!';
    return { scoreResults, resultTitle: title };
  }
}
