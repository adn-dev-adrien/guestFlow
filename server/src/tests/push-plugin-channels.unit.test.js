// specs/platforms/platform-settings-relay-and-review.md rule 8 and specs/plugins/plugins-phase-3b-neat.md rule 25 (the core
// names no Neat) — a plugin brings its own push toggle
// (`ctx.pushChannel`): the core lists it with the plugin's label while the plugin is live and never names
// it; the « Souscriptions Neat » choices of the former `neat` column survive the move (audit 2026-10-27).
const path = require('path');
const os = require('os');
const fs = require('fs');

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-push-channels-')), 'p.db');

const test = require('node:test');
const assert = require('node:assert/strict');

const silent = console.log;
console.log = () => {};
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const pushController = require('../domains/emails/controllers/pushController');
const { create: createModel } = require('../domains/emails/models/pushSubscriptionsModel');
console.log = silent;

let live = new Set();
registry.configure({ isActive: (id) => live.has(id), allows: () => true });

function res() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}

test('ctx.pushChannel: a key and a French label; a core key or a taken one is refused', () => {
  const ctx = createContext('insurer', {});
  ctx.pushChannel({ key: 'insurer', label: 'Souscriptions de l’assureur' });
  assert.throws(() => createContext('other', {}).pushChannel({ key: 'insurer', label: 'x' }), /already declared/);
  assert.throws(() => createContext('other', {}).pushChannel({ key: 'arrivals', label: 'x' }), /already declared/);
  assert.throws(() => createContext('other', {}).pushChannel({ key: 'Bad Key', label: 'x' }), /needs a key/);
  assert.throws(() => createContext('other', {}).pushChannel({ key: 'other' }), /needs a label/);
});

test('preferences: the plugin toggle is listed with its label while the plugin is live, never otherwise', () => {
  live = new Set(['insurer']);
  const on = res();
  pushController.getPreferences({ user: { id: 1 } }, on);
  assert.deepEqual(on.body.available, ['newReservation', 'arrivals', 'departures', 'breakfast', 'purchaseReminder', 'insurer']);
  assert.deepEqual(on.body.channels.at(-1), { key: 'insurer', label: 'Souscriptions de l’assureur' });
  assert.equal(on.body.insurer, true, 'default ON');
  live = new Set();
  const off = res();
  pushController.getPreferences({ user: { id: 1 } }, off);
  assert.deepEqual(off.body.available, ['newReservation', 'arrivals', 'departures', 'breakfast', 'purchaseReminder']);
  assert.equal(off.body.insurer, undefined);
  assert.equal(JSON.stringify(off.body).includes('Neat'), false, 'the core names no plugin');
});

test('preferences: a live plugin toggle is saved and read back', () => {
  live = new Set(['insurer']);
  const saved = res();
  pushController.updatePreferences({ user: { id: 1 }, body: { insurer: false } }, saved);
  assert.equal(saved.body.insurer, false);
  const read = res();
  pushController.getPreferences({ user: { id: 1 } }, read);
  assert.equal(read.body.insurer, false);
  live = new Set();
});
