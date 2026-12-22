// specs/platforms/airbnb-contact-userscript.md rules 3–6 — the carrier embeds this instance's URL and secret, runs on the
// host reservation pages only, sends one request per view and parses nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');

const { buildUserscript, MATCHES } = require('../userscript');

const source = buildUserscript({ publicUrl: 'https://guestflow.example.org/', secret: 'abc-123_XYZ' });

test('rule 3: valid JavaScript, a header on the whole host area, the endpoint and the secret', () => {
  assert.doesNotThrow(() => new vm.Script(source));
  assert.match(source, /^\/\/ ==UserScript==/);
  assert.match(source, /@version\s+1\n/);
  assert.deepEqual([...source.matchAll(/@match\s+(\S+)/g)].map((m) => m[1]), ['https://www.airbnb.fr/hosting/*']);
  assert.deepEqual(MATCHES.length, 1);
  assert.match(source, /ENDPOINT = "https:\/\/guestflow\.example\.org\/public\/airbnb-intake\/page"/);
  assert.match(source, /KEY = "abc-123_XYZ"/);
  assert.match(source, /'X-Airbnb-Intake-Key': KEY/);
  assert.match(source, /@connect\s+guestflow\.example\.org/);
});

test('rule 4: it opens « Gérer la réservation », waits for the phone, closes with Escape and posts { v, code, text, manageText }', () => {
  assert.match(source, /=== 'Gérer la réservation'/);
  assert.match(source, /Numéro de téléphone/);
  assert.match(source, /key: 'Escape'/);
  assert.match(source, /v: 1, code: code, text: text, manageText: manageText/);
  assert.match(source, /sessionStorage/);
});

test('a secret with quotes cannot break out of the script', () => {
  const hostile = buildUserscript({ publicUrl: 'https://g.example.org', secret: '";alert(1);"' });
  assert.doesNotThrow(() => new vm.Script(hostile));
  assert.match(hostile, /KEY = "\\";alert\(1\);\\""/);
});

test('rule 5: the script parses nothing — no residence, language or phone logic', () => {
  assert.doesNotMatch(source, /Lieu de résidence|emailLanguage|\\\+\\d/);
});

test('rule 4: a run gives up when the operator has moved to another stay, and an answered stay is not read again', () => {
  assert.match(source, /if \(!ready \|\| !stillOn\(code\)\) return null;/);
  assert.match(source, /if \(!stillOn\(code\)\) return null;\n\s+return send\(/);
  assert.match(source, /if \(sessionStorage\.getItem\(guard\)\) return;/);
  assert.match(source, /\\u202A-\\u202E\\u2066-\\u2069/);
});
