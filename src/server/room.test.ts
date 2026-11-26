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
    room.handleKeys(id, ch);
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
  assert.equal(conns[1]!.room.phase, 'race');
});

test('carrera completa: orden de llegada y resultados', () => {
  const { room, conns, ids } = setup(2);
  ids.forEach((id) => room.setReady(id, true));
  mock.timers.tick(3000);
  const text = conns[0]!.room.text!.text;

  typeAll(room, ids[1]!, text);
  assert.equal(conns[0]!.room.phase, 'race');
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
  room.handleKeys(ids[0]!, text.slice(0, 64));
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
  assert.equal(me.inRace, false);
  // Sus teclas se ignoran
  room.handleKeys(lateId, 'abc');
  assert.equal(conns[0]!.room.phase, 'race');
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
