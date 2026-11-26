import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  KEY_BACKSPACE as BS,
  KEY_DELETE_WORD as DW,
  MAX_OVERFLOW,
  applyKeys,
  computeAccuracy,
  computeWpm,
  correctPrefix,
  initialTyping,
  isFinished,
  lockedPos,
} from './typing.ts';
import { TEXTS } from '../server/texts.ts';

const TEXT = 'Hola qué tal';

test('escribir correctamente avanza y termina', () => {
  const st = applyKeys(TEXT, initialTyping(), TEXT);
  assert.equal(st.typed, TEXT);
  assert.equal(st.errors, 0);
  assert.equal(st.keystrokes, TEXT.length);
  assert.ok(isFinished(TEXT, st));
});

test('los errores se cuentan y bloquean el progreso', () => {
  const st = applyKeys(TEXT, initialTyping(), 'Hila');
  assert.equal(correctPrefix(TEXT, st.typed), 1);
  assert.equal(st.errors, 3); // la "i" y lo que va después
  assert.ok(!isFinished(TEXT, st));
});

test('el retroceso corrige errores', () => {
  let st = applyKeys(TEXT, initialTyping(), 'Hix');
  st = applyKeys(TEXT, st, `${BS}${BS}ola`);
  assert.equal(st.typed, 'Hola');
  assert.equal(st.errors, 2);
  assert.equal(computeAccuracy(st), (st.keystrokes - 2) / st.keystrokes);
});

test('no se pueden borrar palabras ya completadas', () => {
  let st = applyKeys(TEXT, initialTyping(), 'Hola q');
  assert.equal(lockedPos(TEXT, st.typed), 5);
  st = applyKeys(TEXT, st, `${BS}${BS}${BS}`);
  assert.equal(st.typed, 'Hola ');
});

test('borrar palabra vuelve al inicio de la palabra actual', () => {
  let st = applyKeys(TEXT, initialTyping(), 'Hola quw');
  st = applyKeys(TEXT, st, DW);
  assert.equal(st.typed, 'Hola ');
});

test('limita los caracteres erróneos después del primer fallo', () => {
  const st = applyKeys(TEXT, initialTyping(), 'x'.repeat(50));
  assert.equal(st.typed.length, MAX_OVERFLOW);
});

test('no se puede escribir más allá del final', () => {
  const st = applyKeys(TEXT, initialTyping(), `${TEXT}xyz`);
  assert.equal(st.typed, TEXT);
});

test('acepta tildes compuestas (NFD) y espacios raros', () => {
  const st = applyKeys(TEXT, initialTyping(), 'Hola qué tal');
  assert.equal(st.typed, TEXT);
  assert.equal(st.errors, 0);
});

test('ignora caracteres de control', () => {
  const st = applyKeys(TEXT, initialTyping(), 'H\x01\x02ola');
  assert.equal(st.typed, 'Hola');
});

test('PPM: 5 caracteres por palabra', () => {
  assert.equal(computeWpm(300, 60_000), 60);
  assert.equal(computeWpm(10, 500), 0);
});

test('los textos están bien formados', () => {
  for (const { text } of TEXTS) {
    assert.equal(text, text.trim(), `espacios sobrantes: ${text}`);
    assert.ok(!text.includes('  '), `doble espacio: ${text}`);
    assert.equal(text, text.normalize('NFC'));
    assert.match(text, /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ¿?¡!.,;: ]+$/, `carácter raro en: ${text}`);
  }
});
