import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_WORD_OVERFLOW, applyBattleKeys, attackFor, initialBattleTyping, spawnInterval } from './battle.ts';
import { KEY_BACKSPACE as BS, KEY_DELETE_WORD as DW } from './typing.ts';

const stack = () => [{ w: 'casa', i: 1 }, { w: 'árbol', i: 2 }, { w: 'pingüino', g: 1 as const, i: 3 }];

test('completar palabras las quita de la columna y suma combo', () => {
  const { state, cleared } = applyBattleKeys(initialBattleTyping(stack()), 'casaárbol');
  assert.deepEqual(state.stack.map((w) => w.w), ['pingüino']);
  assert.equal(state.combo, 2);
  assert.deepEqual(cleared.map((c) => [c.word.w, c.clean, c.combo]), [
    ['casa', true, 1],
    ['árbol', true, 2],
  ]);
});

test('los espacios se ignoran', () => {
  const { state } = applyBattleKeys(initialBattleTyping(stack()), 'casa árbol ');
  assert.equal(state.stack.length, 1);
  assert.equal(state.errors, 0);
});

test('un error rompe el combo y la palabra cuenta como sucia', () => {
  let r = applyBattleKeys(initialBattleTyping(stack()), 'casa');
  r = applyBattleKeys(r.state, `x${BS}árbol`);
  assert.equal(r.state.combo, 0);
  assert.equal(r.cleared[0]!.clean, false);
  assert.equal(r.state.errors, 1);
});

test('borrar palabra vacía lo escrito', () => {
  const { state } = applyBattleKeys(initialBattleTyping(stack()), `caxx${DW}`);
  assert.equal(state.typed, '');
});

test('limita los caracteres erróneos', () => {
  const { state } = applyBattleKeys(initialBattleTyping(stack()), 'z'.repeat(40));
  assert.equal(state.typed.length, 'casa'.length + MAX_WORD_OVERFLOW);
});

test('tildes compuestas cuentan como el carácter normal', () => {
  const { state } = applyBattleKeys(initialBattleTyping(stack()), 'casaárbol');
  assert.equal(state.stack.length, 1);
});

test('ataques cada 3 de combo, hasta 3 palabras', () => {
  assert.deepEqual([1, 2, 3, 4, 6, 9, 12, 15].map(attackFor), [0, 0, 1, 0, 2, 3, 3, 3]);
});

test('las palabras salen cada vez más rápido, con un mínimo', () => {
  assert.ok(spawnInterval(0) > spawnInterval(60_000));
  assert.equal(spawnInterval(10 * 60_000), 650);
});
