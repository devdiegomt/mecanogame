import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eloUpdate } from './rating.ts';

test('entre iguales, el ganador sube y el perdedor baja lo mismo', () => {
  assert.deepEqual(eloUpdate([1000, 1000]), [1016, 984]);
});

test('ganar a alguien mucho mejor da más puntos', () => {
  const [upset] = eloUpdate([1000, 1400]);
  const [expected] = eloUpdate([1400, 1000]);
  assert.ok(upset! - 1000 > expected! - 1400);
});

test('multijugador: el orden importa y los puntos se conservan aprox.', () => {
  const after = eloUpdate([1000, 1000, 1000, 1000]);
  assert.ok(after[0]! > after[1]! && after[1]! > after[2]! && after[2]! > after[3]!);
  const total = after.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - 4000) <= 2);
});

test('un solo jugador no cambia', () => {
  assert.deepEqual(eloUpdate([1234]), [1234]);
});

test('empates: los compañeros de equipo cambian lo mismo', () => {
  const after = eloUpdate([1000, 1000, 1000, 1000], [1, 1, 2, 2]);
  assert.equal(after[0], after[1]);
  assert.equal(after[2], after[3]);
  assert.ok(after[0]! > 1000 && after[2]! < 1000);
});
