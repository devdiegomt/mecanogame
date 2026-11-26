import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import type { RoomSnapshot, ServerMessage } from '../shared/protocol.ts';
import { RECONNECT_GRACE_MS, Room, type Connection } from './room.ts';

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

function setup(n: number) {
  const room = new Room('ABCD');
  const conns = Array.from({ length: n }, () => new FakeConn());
  const ids = conns.map((c, i) => room.addPlayer(`P${i}`, c));
  return { room, conns, ids };
}

/** Escribe a ritmo humano para no chocar con el limitador. */
function typeAll(room: Room, id: string, text: string, cps = 10) {
  for (const ch of text) {
    mock.timers.tick(1000 / cps);
    room.handleKeys(id, ch, 0);
  }
}

test('la carrera empieza cuando todos están listos', () => {
  const { room, conns, ids } = setup(2);
  room.setReady(ids[0]!, true);
  assert.equal(conns[0]!.room.phase, 'lobby');
  room.setReady(ids[1]!, true);
  assert.equal(conns[0]!.room.phase, 'countdown');
  assert.ok(conns[0]!.room.text);
  mock.timers.tick(3000);
  assert.equal(conns[1]!.room.phase, 'playing');
});

test('carrera completa: orden de llegada y resultados', () => {
  const { room, conns, ids } = setup(2);
  ids.forEach((id) => room.setReady(id, true));
  mock.timers.tick(3000);
  const text = conns[0]!.room.text!.text;

  typeAll(room, ids[1]!, text);
  assert.equal(conns[0]!.room.phase, 'playing');
  typeAll(room, ids[0]!, text);

  const snap = conns[0]!.room;
  assert.equal(snap.phase, 'results');
  assert.deepEqual(
    snap.results!.map((r) => [r.id, r.place]),
    [
      [ids[1], 1],
      [ids[0], 2],
    ],
  );
  assert.ok(snap.results![0]!.wpm > 0);
  assert.equal(snap.results![0]!.acc, 1);
});

test('el limitador descarta texto pegado de golpe', () => {
  const { room, conns, ids } = setup(1);
  room.setReady(ids[0]!, true);
  mock.timers.tick(3000);
  const text = conns[0]!.room.text!.text;
  mock.timers.tick(100);
  room.handleKeys(ids[0]!, text.slice(0, 64), 0);
  const resync = conns[0]!.last('resync');
  assert.ok(resync, 'debería mandar resync');
  assert.ok(resync.typing.typed.length <= 45);
});

test('un jugador que entra a mitad de carrera sólo mira', () => {
  const { room, conns, ids } = setup(1);
  room.setReady(ids[0]!, true);
  mock.timers.tick(3500);
  const late = new FakeConn();
  const lateId = room.addPlayer('Tarde', late);
  const me = late.room.players.find((p) => p.id === lateId)!;
  assert.equal(me.inGame, false);
  // Sus teclas se ignoran
  room.handleKeys(lateId, 'abc', 0);
  assert.equal(conns[0]!.room.phase, 'playing');
});

test('reconexión durante la carrera conserva el progreso', () => {
  const { room, conns, ids } = setup(2);
  ids.forEach((id) => room.setReady(id, true));
  mock.timers.tick(3000);
  const text = conns[0]!.room.text!.text;
  typeAll(room, ids[0]!, text.slice(0, 10));

  room.disconnect(ids[0]!, conns[0]!);
  const again = new FakeConn();
  room.reconnect(ids[0]!, again);
  assert.equal(again.last('joined')!.you, ids[0]);
  assert.equal(again.last('resync')!.typing.typed, text.slice(0, 10));
});

test('si el único que falta se desconecta, la carrera termina', () => {
  const { room, conns, ids } = setup(2);
  ids.forEach((id) => room.setReady(id, true));
  mock.timers.tick(3000);
  typeAll(room, ids[0]!, conns[0]!.room.text!.text);
  room.disconnect(ids[1]!, conns[1]!);
  assert.equal(conns[0]!.room.phase, 'results');
});

test('los desconectados se eliminan tras el tiempo de gracia', () => {
  const { room, conns, ids } = setup(2);
  room.disconnect(ids[1]!, conns[1]!);
  mock.timers.tick(RECONNECT_GRACE_MS + 1000);
  room.sweep();
  assert.equal(room.size, 1);
});

test('nombres repetidos se desambiguan', () => {
  const room = new Room('ABCD');
  const a = new FakeConn();
  room.addPlayer('Ana', a);
  room.addPlayer('ana', new FakeConn());
  assert.deepEqual(
    a.room.players.map((p) => p.name),
    ['Ana', 'ana 2'],
  );
});

test('la carrera termina por tiempo', () => {
  const { room, conns, ids } = setup(1);
  room.setReady(ids[0]!, true);
  mock.timers.tick(3000);
  const limit = conns[0]!.room.timeLimitMs!;
  mock.timers.tick(limit + 200);
  const snap = conns[0]!.room;
  assert.equal(snap.phase, 'results');
  assert.equal(snap.results![0]!.place, null);
});

// ---------------- Batalla ----------------

function startBattle(n: number) {
  const s = setup(n);
  s.room.setMode(s.ids[0]!, 'battle');
  s.ids.forEach((id) => s.room.setReady(id, true));
  mock.timers.tick(3000);
  return s;
}

function stateOf(conn: FakeConn, id: string) {
  return conn.last('battle')!.state.players.find((p) => p.id === id)!;
}

/** Escribe la palabra de abajo de la columna, a ritmo humano. */
function typeTopWord(room: Room, conn: FakeConn, id: string) {
  const word = stateOf(conn, id).stack[0]!.w;
  for (const ch of word) {
    mock.timers.tick(60);
    room.handleKeys(id, ch, 0);
  }
  mock.timers.tick(100); // que llegue el siguiente estado
}

test('cambiar de modo anula los "listo"', () => {
  const { room, conns, ids } = setup(2);
  room.setReady(ids[0]!, true);
  room.setMode(ids[1]!, 'battle');
  assert.equal(conns[0]!.room.mode, 'battle');
  assert.ok(conns[0]!.room.players.every((p) => !p.ready));
});

test('batalla: todos empiezan con las mismas palabras', () => {
  const { conns, ids } = startBattle(2);
  mock.timers.tick(100);
  const a = stateOf(conns[0]!, ids[0]!).stack.map((w) => w.w);
  const b = stateOf(conns[0]!, ids[1]!).stack.map((w) => w.w);
  assert.equal(a.length, 3);
  assert.deepEqual(a, b);
});

test('batalla: escribir una palabra la quita de la columna', () => {
  const { room, conns, ids } = startBattle(2);
  mock.timers.tick(100);
  const before = stateOf(conns[0]!, ids[0]!).stack;
  typeTopWord(room, conns[0]!, ids[0]!);
  const after = stateOf(conns[0]!, ids[0]!);
  assert.equal(after.stack[0]!.w, before[1]!.w);
  assert.equal(after.combo, 1);
});

test('batalla: un combo de 3 ataca al rival y llega tras el retraso', () => {
  const { room, conns, ids } = startBattle(2);
  mock.timers.tick(100);
  for (let i = 0; i < 3; i++) typeTopWord(room, conns[0]!, ids[0]!);
  const attack = conns[1]!.last('attack');
  assert.ok(attack, 'debería haber un ataque');
  assert.equal(attack.from, ids[0]);
  assert.equal(attack.to, ids[1]);
  assert.equal(attack.count, 1);
  assert.equal(stateOf(conns[1]!, ids[1]!).pending, 1);
  mock.timers.tick(1600);
  const victim = stateOf(conns[1]!, ids[1]!);
  assert.equal(victim.pending, 0);
  assert.ok(victim.stack.some((w) => w.g === 1), 'debería tener una palabra basura');
});

test('batalla: un error rompe el combo', () => {
  const { room, conns, ids } = startBattle(2);
  mock.timers.tick(100);
  typeTopWord(room, conns[0]!, ids[0]!);
  room.handleKeys(ids[0]!, '#', 0);
  mock.timers.tick(100);
  assert.equal(stateOf(conns[0]!, ids[0]!).combo, 0);
});

test('batalla: quien no escribe se desborda y pierde', () => {
  const { conns, ids } = startBattle(2);
  // Sin escribir, la columna se llena: el que aguanta (nadie) empata... ambos se desbordan a la vez
  mock.timers.tick(60_000);
  const snap = conns[0]!.room;
  assert.equal(snap.phase, 'results');
  const places = snap.battleResults!.map((r) => r.place).sort();
  assert.deepEqual(places, [1, 2]);
  assert.ok(ids.length === 2);
});

test('batalla: el que escribe gana al que no', () => {
  const { room, conns, ids } = startBattle(2);
  mock.timers.tick(100);
  // El jugador 0 va limpiando su columna; el 1 no hace nada
  for (let i = 0; i < 200 && conns[0]!.room.phase === 'playing'; i++) {
    const me = stateOf(conns[0]!, ids[0]!);
    if (me.stack.length > 0) typeTopWord(room, conns[0]!, ids[0]!);
    else mock.timers.tick(500);
  }
  const results = conns[0]!.room.battleResults!;
  assert.equal(results[0]!.id, ids[0]);
  assert.equal(results[0]!.place, 1);
  assert.ok(results[0]!.words > 0);
});

test('batalla en solitario: termina al desbordarse', () => {
  const { conns } = startBattle(1);
  mock.timers.tick(60_000);
  const snap = conns[0]!.room;
  assert.equal(snap.phase, 'results');
  assert.equal(snap.battleResults!.length, 1);
  assert.ok(snap.battleResults![0]!.survivedMs > 20_000);
});

// ---------------- Salas públicas y ranking ----------------

import { PUBLIC_RESULTS_MS, PUBLIC_WAIT_CROWD_MS, PUBLIC_WAIT_MS, RoomManager } from './room.ts';
import { Store } from './store.ts';

test('emparejamiento: junta a los jugadores en la misma sala pública', () => {
  const rooms = new RoomManager();
  const r1 = rooms.findPublic('race');
  r1.addPlayer('Ana', new FakeConn());
  const r2 = rooms.findPublic('race');
  assert.equal(r1, r2);
  // Otro modo, otra sala
  assert.notEqual(rooms.findPublic('battle'), r1);
});

test('sala pública: empieza sola con 2 jugadores tras la espera', () => {
  const rooms = new RoomManager();
  const room = rooms.findPublic('race');
  const a = new FakeConn();
  room.addPlayer('Ana', a);
  assert.equal(a.room.autoStartMs, undefined, 'sola no empieza');
  room.addPlayer('Beto', new FakeConn());
  assert.equal(a.room.autoStartMs, PUBLIC_WAIT_MS);
  mock.timers.tick(PUBLIC_WAIT_MS);
  assert.equal(a.room.phase, 'countdown');
  assert.equal(a.room.players.filter((p) => p.inGame).length, 2);
  rooms.sweep();
});

test('sala pública: con 4 jugadores la espera se acorta', () => {
  const rooms = new RoomManager();
  const room = rooms.findPublic('battle');
  const a = new FakeConn();
  for (const n of ['A', 'B', 'C', 'D']) room.addPlayer(n, n === 'A' ? a : new FakeConn());
  assert.ok(a.room.autoStartMs! <= PUBLIC_WAIT_CROWD_MS);
  mock.timers.tick(PUBLIC_WAIT_CROWD_MS);
  assert.equal(a.room.phase, 'countdown');
  assert.equal(a.room.mode, 'battle');
});

test('sala pública: no se puede cambiar el modo ni usar "listo"', () => {
  const room = new Room('ABCD', { public: true, mode: 'race' });
  const a = new FakeConn();
  const id = room.addPlayer('Ana', a);
  room.setMode(id, 'battle');
  room.setReady(id, true);
  assert.equal(a.room.mode, 'race');
  assert.equal(a.room.phase, 'lobby');
});

test('si alguien se va antes de empezar, se cancela la cuenta', () => {
  const room = new Room('ABCD', { public: true, mode: 'race' });
  const a = new FakeConn();
  room.addPlayer('Ana', a);
  const b = new FakeConn();
  const bId = room.addPlayer('Beto', b);
  room.removePlayer(bId);
  assert.equal(a.room.autoStartMs, undefined);
  mock.timers.tick(PUBLIC_WAIT_MS + 1000);
  assert.equal(a.room.phase, 'lobby');
});

test('partida clasificatoria: actualiza el ranking y vuelve a la sala', () => {
  const store = new Store(':memory:');
  const ana = store.profile(undefined, 'Ana').creds.id;
  const beto = store.profile(undefined, 'Beto').creds.id;
  const room = new Room('ABCD', { public: true, mode: 'race', store });
  const a = new FakeConn();
  const b = new FakeConn();
  const aId = room.addPlayer('Ana', a, ana);
  const bId = room.addPlayer('Beto', b, beto);
  mock.timers.tick(PUBLIC_WAIT_MS);
  mock.timers.tick(3000);
  const text = a.room.text!.text;
  typeAll(room, aId, text);
  typeAll(room, bId, text);

  const snap = a.room;
  assert.equal(snap.phase, 'results');
  assert.deepEqual(snap.ratings![aId], { before: 1000, after: 1016 });
  assert.deepEqual(snap.ratings![bId], { before: 1000, after: 984 });
  assert.equal(store.leaderboard('race')[0]!.name, 'Ana');

  mock.timers.tick(PUBLIC_RESULTS_MS);
  assert.equal(a.room.phase, 'lobby');
  assert.equal(a.room.autoStartMs, PUBLIC_WAIT_MS, 'la siguiente partida se programa sola');
  room.dispose();
});

test('el mismo perfil en dos pestañas no puntúa', () => {
  const store = new Store(':memory:');
  const ana = store.profile(undefined, 'Ana').creds.id;
  const room = new Room('ABCD', { store });
  const a = new FakeConn();
  const ids = [room.addPlayer('Ana', a, ana), room.addPlayer('Ana', new FakeConn(), ana)];
  ids.forEach((id) => room.setReady(id, true));
  mock.timers.tick(3000);
  const text = a.room.text!.text;
  ids.forEach((id) => typeAll(room, id, text));
  assert.equal(a.room.phase, 'results');
  assert.equal(a.room.ratings, undefined);
  assert.equal(store.leaderboard('race').length, 0);
});

// ---------------- Muerte súbita, A ciegas, Eliminatoria, Relevos ----------------

import { KNOCKOUT_INTERMISSION_MS } from './knockout-game.ts';
import { splitSegments } from './relay-game.ts';

function startMode(n: number, mode: Parameters<Room['setMode']>[1]) {
  const s = setup(n);
  s.room.setMode(s.ids[0]!, mode);
  s.ids.forEach((id) => s.room.setReady(id, true));
  mock.timers.tick(3000);
  return s;
}

test('muerte súbita: un error elimina y gana el que termina', () => {
  const { room, conns, ids } = startMode(2, 'sudden');
  const text = conns[0]!.room.text!.text;
  typeAll(room, ids[1]!, text.slice(0, 5));
  room.handleKeys(ids[1]!, '#', 0);
  const p1 = conns[0]!.room.progress!.find((p) => p.id === ids[1]);
  assert.equal(p1?.dead, true);
  // Ya no puede escribir
  typeAll(room, ids[1]!, text.slice(5));
  typeAll(room, ids[0]!, text);
  const res = conns[0]!.room.results!;
  assert.equal(conns[0]!.room.phase, 'results');
  assert.equal(res[0]!.id, ids[0]);
  assert.equal(res[1]!.dead, true);
  assert.equal(res[1]!.place, null);
});

test('muerte súbita: si caen todos, termina la partida', () => {
  const { room, conns, ids } = startMode(2, 'sudden');
  ids.forEach((id) => {
    mock.timers.tick(100);
    room.handleKeys(id, '#', 0);
  });
  assert.equal(conns[0]!.room.phase, 'results');
});

test('a ciegas: se juega como una carrera', () => {
  const { room, conns, ids } = startMode(1, 'blind');
  assert.equal(conns[0]!.room.mode, 'blind');
  typeAll(room, ids[0]!, conns[0]!.room.text!.text);
  assert.equal(conns[0]!.room.phase, 'results');
});

function koState(conn: FakeConn) {
  return conn.last('knockout')?.state ?? conn.room.knockout!;
}

test('eliminatoria: cae el último de cada ronda hasta que queda uno', () => {
  const { room, conns, ids } = startMode(3, 'knockout');
  assert.equal(koState(conns[0]!).round, 1);

  // Ronda 1: terminan 0 y 1; el 2 se queda atrás y cae
  let phrase = koState(conns[0]!).phrase;
  typeAll(room, ids[0]!, phrase, 20);
  typeAll(room, ids[1]!, phrase, 20);
  mock.timers.tick(100);
  let st = koState(conns[0]!);
  assert.deepEqual(st.lastOut, [ids[2]]);
  assert.equal(st.players.find((p) => p.id === ids[2])!.place, 3);
  assert.ok(st.intermissionMs !== null);

  // Ronda 2: tras la pausa, el 1 gana al 0
  mock.timers.tick(KNOCKOUT_INTERMISSION_MS + 200);
  st = koState(conns[0]!);
  assert.equal(st.round, 2);
  phrase = st.phrase;
  typeAll(room, ids[1]!, phrase, 20);
  // Las teclas de la ronda anterior se ignoran
  room.handleKeys(ids[0]!, 'x', 0, 1);

  const snap = conns[0]!.room;
  assert.equal(snap.phase, 'results');
  assert.deepEqual(
    snap.knockoutResults!.map((r) => [r.id, r.place]),
    [
      [ids[1], 1],
      [ids[0], 2],
      [ids[2], 3],
    ],
  );
  assert.equal(snap.knockoutResults![0]!.rounds, 2);
});

test('eliminatoria: si nadie escribe nada, termina en vez de repetir rondas', () => {
  const { conns } = startMode(2, 'knockout');
  mock.timers.tick(koState(conns[0]!).roundLimitMs + 500);
  assert.equal(conns[0]!.room.phase, 'results');
});

test('eliminatoria en solitario: termina al no llegar a tiempo', () => {
  const { room, conns, ids } = startMode(1, 'knockout');
  typeAll(room, ids[0]!, koState(conns[0]!).phrase, 20);
  mock.timers.tick(KNOCKOUT_INTERMISSION_MS + 200);
  assert.equal(koState(conns[0]!).round, 2);
  mock.timers.tick(koState(conns[0]!).roundLimitMs + 500);
  const snap = conns[0]!.room;
  assert.equal(snap.phase, 'results');
  assert.equal(snap.knockoutResults![0]!.rounds, 1);
});

test('relevos: los tramos empiezan en palabras y cubren el texto', () => {
  const text = 'uno dos tres cuatro cinco seis siete ocho nueve diez';
  const segs = splitSegments(text, 4);
  assert.equal(segs[0], 0);
  assert.equal(segs.at(-1), text.length);
  for (const s of segs.slice(1, -1)) assert.equal(text[s - 1], ' ');
  assert.equal(segs.length, 5);
});

function relayState(conn: FakeConn) {
  return conn.last('relay')?.state ?? conn.room.relay!;
}

test('relevos: los miembros se turnan y gana el primer equipo', () => {
  const store = new Store(':memory:');
  const room = new Room('ABCD', { store });
  const conns = [0, 1, 2, 3].map(() => new FakeConn());
  const ids = conns.map((c, i) => room.addPlayer(`P${i}`, c, store.profile(undefined, `P${i}`).creds.id));
  room.setMode(ids[0]!, 'relay');
  ids.forEach((id) => room.setReady(id, true));
  mock.timers.tick(3000);

  let st = relayState(conns[0]!);
  assert.equal(st.teams.length, 2);
  assert.deepEqual(st.teams.map((t) => t.members.length), [2, 2]);
  const [teamA, teamB] = st.teams as [typeof st.teams[0], typeof st.teams[0]];
  const segCount = st.segments.length - 1;

  // El que no tiene el turno no puede escribir
  const idle = teamA.members.find((m) => m !== teamA.active)!;
  room.handleKeys(idle, st.text[0]!, 0, 0);
  mock.timers.tick(100);
  assert.equal(relayState(conns[0]!).teams[0]!.typed, '');

  // El equipo A completa todos sus tramos turnándose
  for (let seg = 0; seg < segCount; seg++) {
    st = relayState(conns[0]!);
    const team = st.teams[teamA.id]!;
    assert.equal(team.active, teamA.members[seg % 2], 'turno por orden');
    typeAll(room, team.active!, st.text.slice(st.segments[seg], st.segments[seg + 1]), 20);
    mock.timers.tick(100);
  }

  // El equipo B se queda a medias y se agota el tiempo
  mock.timers.tick(st.timeLimitMs);
  const snap = conns[0]!.room;
  assert.equal(snap.phase, 'results');
  const res = snap.relayResults!;
  for (const id of teamA.members) assert.equal(res.find((r) => r.id === id)!.rank, 1);
  for (const id of teamB.members) assert.equal(res.find((r) => r.id === id)!.rank, 2);
  assert.ok(res.filter((r) => r.team === teamA.id).every((r) => r.chars > 0), 'los dos escribieron');

  // Ranking: los ganadores suben lo mismo; los compañeros empatan entre sí
  const up = teamA.members.map((id) => snap.ratings![id]!.after - snap.ratings![id]!.before);
  const down = teamB.members.map((id) => snap.ratings![id]!.after - snap.ratings![id]!.before);
  assert.ok(up.every((d) => d > 0) && down.every((d) => d < 0));
  assert.equal(up[0], up[1]);
});

test('cola "variado": cambia de modo en cada partida', () => {
  const rooms = new RoomManager();
  const room = rooms.findPublic('mix');
  assert.equal(room.queue, 'mix');
  const a = new FakeConn();
  room.addPlayer('Ana', a);
  room.addPlayer('Beto', new FakeConn());
  const first = a.room.mode;
  mock.timers.tick(PUBLIC_WAIT_MS);
  mock.timers.tick(3000);
  // Que termine por tiempo: avanzar hasta resultados y volver al lobby
  for (let i = 0; i < 400 && a.room.phase !== 'results'; i++) mock.timers.tick(1000);
  assert.equal(a.room.phase, 'results');
  mock.timers.tick(PUBLIC_RESULTS_MS);
  assert.equal(a.room.phase, 'lobby');
  assert.notEqual(a.room.mode, first);
  assert.equal(rooms.findPublic('race') === room, false);
  room.dispose();
});
