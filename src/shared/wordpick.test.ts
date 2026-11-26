import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KEY_BACKSPACE as BS } from './typing.ts';
import { PICK_OVERFLOW, applyPickKeys, initialPick, prefixFree } from './wordpick.ts';

const T = ['casa', 'perro', 'árbol'];

test('coger una palabra vacía lo escrito', () => {
  const { state, picked } = applyPickKeys(T, initialPick(), 'perro');
  assert.deepEqual(picked, ['perro']);
  assert.equal(state.buffer, '');
  assert.equal(state.errors, 0);
});

test('varias palabras seguidas y mayúsculas', () => {
  const { picked } = applyPickKeys(T, initialPick(), 'CASAárbol');
  assert.deepEqual(picked, ['casa', 'árbol']);
});

test('errores, retroceso y espacio para borrar', () => {
  let r = applyPickKeys(T, initialPick(), 'cx');
  assert.equal(r.state.errors, 1);
  r = applyPickKeys(T, r.state, `${BS}asa`);
  assert.deepEqual(r.picked, ['casa']);
  r = applyPickKeys(T, initialPick(), 'pe rro');
  assert.deepEqual(r.picked, [], 'el espacio vacía lo escrito');
});

test('límite de caracteres erróneos', () => {
  const { state } = applyPickKeys(T, initialPick(), 'zzzzzzzzzzzzzzz');
  assert.equal(state.buffer.length, PICK_OVERFLOW);
});

test('sin objetivos se escribe libremente', () => {
  const { state } = applyPickKeys([], initialPick(), 'murciélago');
  assert.equal(state.buffer, 'murciélago');
});

test('prefixFree evita palabras que son prefijo de otras', () => {
  assert.equal(prefixFree(['casa'], 'casas'), false);
  assert.equal(prefixFree(['casas'], 'casa'), false);
  assert.equal(prefixFree(['casa'], 'perro'), true);
});
