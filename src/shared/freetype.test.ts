import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyFreeKeys, compareWords, dictationAccuracy, initialFree, levenshtein } from './freetype.ts';
import { KEY_BACKSPACE as BS, KEY_DELETE_WORD as DW, KEY_SUBMIT as SUB } from './typing.ts';

test('escritura libre: borrar, borrar palabra, sin espacios dobles y entregar', () => {
  let st = applyFreeKeys(initialFree(), ' hola  mundx', 50);
  assert.equal(st.text, 'hola mundx');
  st = applyFreeKeys(st, `${BS}o`, 50);
  assert.equal(st.text, 'hola mundo');
  st = applyFreeKeys(st, DW, 50);
  assert.equal(st.text, 'hola ');
  st = applyFreeKeys(st, `adiós${SUB}más`, 50);
  assert.equal(st.text, 'hola adiós');
  assert.equal(st.submitted, true);
  assert.equal(applyFreeKeys(st, 'x', 50).text, 'hola adiós', 'tras entregar no se escribe');
});

test('levenshtein', () => {
  assert.equal(levenshtein('casa', 'casa'), 0);
  assert.equal(levenshtein('casa', 'caza'), 1);
  assert.equal(levenshtein('', 'abc'), 3);
});

test('dictado: ignora mayúsculas y signos, pero no las tildes', () => {
  assert.equal(dictationAccuracy('¿que es poesia', '¿Qué es poesía?'), 1 - 2 / 13);
  assert.equal(dictationAccuracy('QUÉ ES POESÍA', '¿Qué es poesía?'), 1);
});

test('memoria: compara palabra a palabra', () => {
  const cmp = compareWords('sol  luna marte', ['sol', 'mar', 'marte']);
  assert.deepEqual(cmp.map((c) => c.ok), [true, false, true]);
});
