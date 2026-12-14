// specs/tech/architecture-boundaries.md rule 9 — the reservations model is split by concern, yet the module the SDK
// names `reservationsModel` exports exactly the names of `coreModules.json`, and the core façade loses none of the
// names the concern files define.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DB_PATH = process.env.DB_PATH || path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-resmodel-surface-')), 's.db');
const silent = console.log;
console.log = () => {};
const sdk = require('../plugins/sdk');
const facade = require('../domains/reservations/models/reservationsModel');
console.log = silent;
const CONTRACT = require('../plugins/sdk/coreModules.json').reservationsModel;

const MODELS = path.join(__dirname, '..', 'domains', 'reservations', 'models');
const CONCERN_FILES = ['reservationsListsModel', 'reservationsDetailsModel', 'reservationsAvailabilityModel', 'reservationsSaveModel',
  'reservationsSettlementModel', 'reservationsSasOffersModel', 'reservationsSasPlanModel', 'reservationsSasCommitModel', 'reservationsExtrasModel'];

test('rule 9 — the SDK reservationsModel exports exactly the coreModules.json names', () => {
  assert.deepEqual(Object.keys(sdk.coreModule('reservationsModel')).sort(), [...CONTRACT].sort());
});

test('rule 9 — the SDK reservationsModel reads the live core model', () => {
  const surface = sdk.coreModule('reservationsModel');
  assert.equal(surface.getRow, facade.getRow);
});

test('rule 9 — the façade exports every contract name, plus the core-only ones', () => {
  const names = Object.keys(facade);
  CONTRACT.forEach((name) => assert.ok(names.includes(name), name));
});

test('rule 9 — the concern files together define exactly the façade methods', () => {
  const ctx = { database: require('../database'), arrivalComplementEngine: null, model: {} };
  for (const file of ['reservationsModelContext', 'reservationsModelPersisters', 'reservationsModelOfferedExtras', 'reservationsModelSasLines']) {
    Object.assign(ctx, require(path.join(MODELS, file)).build(ctx));
  }
  const union = [];
  for (const file of CONCERN_FILES) union.push(...Object.keys(require(path.join(MODELS, file)).build(ctx)));
  assert.equal(new Set(union).size, union.length, 'a method is defined in two concern files');
  const own = Object.keys(facade).filter((name) => !['create', '__test'].includes(name));
  assert.deepEqual([...union].sort(), own.sort());
});

test('rule 9 — no model part reaches 1 500 lines', () => {
  for (const file of fs.readdirSync(MODELS).filter((f) => /^reservations(Model|.*Model)/.test(f) && f.endsWith('.js'))) {
    assert.ok(fs.readFileSync(path.join(MODELS, file), 'utf8').split('\n').length < 1500, file);
  }
});
