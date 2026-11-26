import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import type { RoomSnapshot, ServerMessage } from '../shared/protocol.ts';
import { ANAGRAM_PAUSE_MS, ANAGRAM_TARGET } from './anagram-game.ts';
import { BOSS_HP_PER_MEMBER, MEMBER_HP } from './boss-game.ts';
import { CONQUEST_DURATION_MS, conquestScores } from './conquest-game.ts';
import { DEFENSE_LIVES } from './defense-game.ts';
import { POTATO_BOOM_MS, POTATO_FUSE_MAX_MS, POTATO_LIVES } from './potato-game.ts';
import { Room, type Connection } from './room.ts';
import { Store } from './store.ts';
import { anagramSolutions } from './words.ts';

class FakeConn implements Connection {
  messages: ServerMessage[] = [];
  send(msg: ServerMessage): void {
    this.messages.push(msg);
  }
  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.messages.filter((m) => m.t === t).at(-1) as Extract<ServerMessage, { t: T }> | undefined;
  }
  get room(): RoomSnapshot {
    return this.last('room')!.room;
  }
}

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] }));
afterEach(() => mock.timers.reset());

function start(n: number, mode: Parameters<Room['setMode']>[1], store?: Store) {
  const room = new Room('ABCD', { store });
  const conns = Array.from({ length: n }, () => new FakeConn());
  const ids = conns.map((c, i) => room.addPlayer(`P${i}`, c, store ? store.profile(undefined, `P${i}`).creds.id : null));
  room.setMode(ids[0]!, mode);
  ids.forEach((id) => room.setReady(id, true));
  mock.timers.tick(3000);
  mock.timers.tick(100);
  return { room, conns, ids };
}

function type(room: Room, id: string, text: string, round?: number) {
  for (const ch of text) {
    mock.timers.tick(60);
    room.handleKeys(id, ch, 0, round);
  }
}

// ---------------- Conquista ----------------

test('conquista: puntos = casillas + grupo más grande', () => {
  const cells = Array.from({ length: 16 }, () => ({ word: 'x', owner: null as string | null }));
  // A: fila superior entera (4 vecinas) + una suelta abajo
  for (const i of [0, 1, 2, 3, 15]) cells[i]!.owner = 'A';
  cells[8]!.owner = 'B';
  assert.deepEqual(conquestScores(cells, ['A', 'B']), { A: 5 + 4, B: 1 + 1 });
});

test('conquista: escribir una palabra captura la casilla y se puede robar', () => {
  const { room, conns, ids } = start(2, 'conquest');
  let st = conns[0]!.last('conquest')!.state;
  const word = st.cells[5]!.word;
  type(room, ids[0]!, word);
  st = conns[0]!.last('conquest')!.state;
  assert.equal(st.cells[5]!.owner, ids[0]);
  assert.notEqual(st.cells[5]!.word, word, 'aparece otra palabra');
  // El rival la roba
  type(room, ids[1]!, st.cells[5]!.word);
  st = conns[0]!.last('conquest')!.state;
  assert.equal(st.cells[5]!.owner, ids[1]);
  // Las palabras del tablero no son prefijo unas de otras
  const words = st.cells.map((c) => c.word);
  for (const a of words) for (const b of words) if (a !== b) assert.ok(!a.startsWith(b));
});

test('conquista: termina por tiempo y gana quien más tiene', () => {
  const { room, conns, ids } = start(2, 'conquest');
  for (let i = 0; i < 3; i++) type(room, ids[1]!, conns[0]!.last('conquest')!.state.cells[i]!.word);
  mock.timers.tick(CONQUEST_DURATION_MS);
  const snap = conns[0]!.room;
  assert.equal(snap.phase, 'results');
  assert.equal(snap.scoreResults![0]!.id, ids[1]);
  assert.equal(snap.scoreResults![0]!.score, 3 + 3);
});

// ---------------- Anagramas ----------------

test('anagramas: el primero en acertar suma y se llega al objetivo', () => {
  const { room, conns, ids } = start(2, 'anagram');
  for (let r = 0; r < ANAGRAM_TARGET; r++) {
    const st = conns[0]!.last('anagram')!.state;
    assert.equal(st.intermissionMs, null);
    // Resolver con la palabra original (la tomamos de las soluciones posibles)
    const letters = st.scrambled.toLowerCase();
    const answer = anagramSolutions([...letters].sort().join(''))[0]!;
    type(room, ids[0]!, answer);
    const after = conns[0]!.last('anagram')!.state;
    assert.equal(after.winner, ids[0]);
    mock.timers.tick(ANAGRAM_PAUSE_MS + 100);
  }
  const snap = conns[0]!.room;
  assert.equal(snap.phase, 'results');
  assert.equal(snap.scoreResults![0]!.id, ids[0]);
  assert.equal(snap.scoreResults![0]!.score, ANAGRAM_TARGET);
});

test('anagramas: si nadie acierta, pasa de ronda sin puntos', () => {
  const { conns } = start(2, 'anagram');
  mock.timers.tick(20_100);
  const st = conns[0]!.last('anagram')!.state;
  assert.equal(st.winner, null);
  assert.ok(st.answer);
  assert.ok(Object.values(st.scores).every((s) => s === 0));
});

// ---------------- Patata caliente ----------------

test('patata: escribir la frase pasa la bomba al siguiente', () => {
  const { room, conns } = start(3, 'potato');
  const st = conns[0]!.last('potato')!.state;
  const holder = st.holder!;
  type(room, holder, st.phrase, st.pass);
  const after = conns[0]!.last('potato')!.state;
  assert.notEqual(after.holder, holder);
  assert.equal(after.passes[holder], 1);
  assert.equal(after.holder, st.order[(st.order.indexOf(holder) + 1) % st.order.length]);
});

test('patata: si explota pierde una vida; el último con vidas gana', () => {
  const { conns } = start(2, 'potato');
  // Nadie escribe: la bomba explota una y otra vez
  for (let i = 0; i < 20 && conns[0]!.room.phase === 'playing'; i++) {
    mock.timers.tick(POTATO_FUSE_MAX_MS + POTATO_BOOM_MS + 200);
  }
  const snap = conns[0]!.room;
  assert.equal(snap.phase, 'results');
  const [winner, loser] = snap.scoreResults!;
  assert.equal(winner!.place, 1);
  assert.equal(loser!.score, 0);
  assert.ok(winner!.score > 0 && winner!.score <= POTATO_LIVES);
});

// ---------------- Defensa ----------------

test('defensa: destruir palabras y perder vidas cuando llegan', () => {
  const store = new Store(':memory:');
  const { room, conns, ids } = start(2, 'defense', store);
  mock.timers.tick(500);
  let st = conns[0]!.last('defense')!.state;
  assert.equal(st.wave, 1);
  assert.ok(st.words.length > 0);
  const w = st.words[0]!.w;
  type(room, ids[1]!, w);
  st = conns[0]!.last('defense')!.state;
  assert.ok(!st.words.some((x) => x.w === w));
  assert.equal(st.kills[ids[1]!], 1);

  // Si nadie escribe, llegan a la base y se acaban las vidas
  for (let i = 0; i < 200 && conns[0]!.room.phase === 'playing'; i++) mock.timers.tick(1000);
  const snap = conns[0]!.room;
  assert.equal(snap.phase, 'results');
  assert.match(snap.resultTitle!, /Oleada/);
  assert.equal(snap.ratings, undefined, 'cooperativo: sin Elo');
  // Se guarda el récord de oleada
  assert.equal(store.leaderboard('defense').length, 2);
  assert.ok(DEFENSE_LIVES > 0);
});

// ---------------- Uno contra todos ----------------

test('uno contra todos: el equipo daña al jefe y el jefe al equipo por turnos', () => {
  const { room, conns, ids } = start(3, 'boss');
  let st = conns[0]!.last('boss')!.state;
  const bossId = st.boss;
  assert.ok(ids.includes(bossId));
  const boss = st.fighters.find((f) => f.id === bossId)!;
  assert.equal(boss.maxHp, BOSS_HP_PER_MEMBER * 2);
  const members = ids.filter((id) => id !== bossId);

  // Un miembro escribe una palabra limpia: el jefe pierde su longitud en vida
  const m = members[0]!;
  const word = st.fighters.find((f) => f.id === m)!.queue[0]!.w;
  type(room, m, word);
  mock.timers.tick(100);
  st = conns[0]!.last('boss')!.state;
  assert.equal(st.fighters.find((f) => f.id === bossId)!.hp, boss.maxHp - word.length);

  // El jefe golpea a los miembros por turnos
  const firstTarget = st.target;
  const bw = st.fighters.find((f) => f.id === bossId)!.queue[0]!.w;
  type(room, bossId, bw);
  mock.timers.tick(100);
  st = conns[0]!.last('boss')!.state;
  assert.equal(st.fighters.find((f) => f.id === firstTarget)!.hp, MEMBER_HP - bw.length);
  assert.notEqual(st.target, firstTarget);
});

test('uno contra todos: rota el jefe entre partidas', () => {
  const { room, conns, ids } = start(2, 'boss');
  const first = conns[0]!.last('boss')!.state.boss;
  // Termina por tiempo
  for (let i = 0; i < 200 && conns[0]!.room.phase === 'playing'; i++) mock.timers.tick(1000);
  assert.equal(conns[0]!.room.phase, 'results');
  ids.forEach((id) => room.setReady(id, true));
  mock.timers.tick(3000);
  mock.timers.tick(100);
  assert.notEqual(conns[0]!.last('boss')!.state.boss, first);
});

test('uno contra todos en solitario: contra el jefe automático', () => {
  const { conns } = start(1, 'boss');
  const st = conns[0]!.last('boss')!.state;
  assert.equal(st.boss, 'bot');
  // Sin escribir, el jefe automático acaba ganando
  for (let i = 0; i < 200 && conns[0]!.room.phase === 'playing'; i++) mock.timers.tick(1000);
  const snap = conns[0]!.room;
  assert.equal(snap.phase, 'results');
  assert.match(snap.resultTitle!, /jefe/i);
});
