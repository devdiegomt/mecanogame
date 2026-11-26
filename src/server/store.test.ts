import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from './store.ts';

test('crea perfiles y valida la clave secreta', () => {
  const store = new Store(':memory:');
  const a = store.profile(undefined, 'Ana');
  assert.ok(a.created);
  const again = store.profile(a.creds, 'Ana B');
  assert.equal(again.created, false);
  assert.equal(again.creds.id, a.creds.id);
  assert.equal(store.profileSummary(a.creds.id)!.name, 'Ana B');
  // Con una clave falsa se crea otro perfil (no se puede suplantar)
  const fake = store.profile({ id: a.creds.id, secret: 'mentira' }, 'Intruso');
  assert.ok(fake.created);
  assert.notEqual(fake.creds.id, a.creds.id);
});

test('registra partidas y ordena el ranking', () => {
  const store = new Store(':memory:');
  const ana = store.profile(undefined, 'Ana').creds.id;
  const beto = store.profile(undefined, 'Beto').creds.id;
  const changes = store.recordMatch('race', [
    { profileId: ana, wpm: 80.4 },
    { profileId: beto, wpm: 60 },
  ]);
  assert.deepEqual(changes.get(ana), { before: 1000, after: 1016 });
  assert.deepEqual(changes.get(beto), { before: 1000, after: 984 });

  store.recordMatch('race', [
    { profileId: ana, wpm: 70 },
    { profileId: beto, wpm: 65 },
  ]);
  const board = store.leaderboard('race');
  assert.deepEqual(board.map((e) => e.name), ['Ana', 'Beto']);
  assert.equal(board[0]!.games, 2);
  assert.equal(board[0]!.wins, 2);
  assert.equal(board[0]!.bestWpm, 80);
  assert.equal(board[1]!.wins, 0);
  // Los modos son independientes
  assert.equal(store.leaderboard('battle').length, 0);
  assert.equal(store.stats(ana, 'battle').rating, 1000);
});
