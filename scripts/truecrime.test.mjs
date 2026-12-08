import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyTrueCrime } from './truecrime.mjs';

const doc = (title, description, genres = ['doc']) => ({ title, description, genres });

test('documentaire met misdaadgenre telt als true crime', () => {
  const r = classifyTrueCrime(doc('Making a Murderer', 'Steven Avery case.', ['doc', 'crm']));
  assert.equal(r.match, true);
  assert.equal(r.reason, 'genre');
});

test('documentaire met sterke trefwoorden telt mee', () => {
  assert.equal(classifyTrueCrime(doc('De Zaak X', 'Een onopgeloste moord uit 1993 wordt heropend.')).match, true);
  assert.equal(classifyTrueCrime(doc('Night Stalker', 'The hunt for a serial killer in Los Angeles.')).match, true);
});

test('fictie (geen documentaire) telt nooit mee', () => {
  assert.equal(classifyTrueCrime(doc('Mindhunter', 'FBI agents interview serial killers.', ['crm', 'drm'])).match, false);
});

test('natuur- en cultuurdocu telt niet mee', () => {
  assert.equal(classifyTrueCrime(doc('Our Planet', 'Wildlife documentary about nature.')).match, false);
  assert.equal(classifyTrueCrime(doc('Pop Culture', 'A history of pop culture and music.')).match, false);
});
