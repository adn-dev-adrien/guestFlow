// specs/payments/quote-full-or-installments.md rules 1-2 — « Règlement des séjours directs »: the settings' `directPayment` group stores the two
// switches as 0/1 on their own columns and answers them as booleans; the new boot migration starts the general switch where a logement asks an acompte.
const test = require('node:test');
const assert = require('node:assert/strict');

let stored = { directDepositEnabled: 0, quoteInstallmentsEnabled: 0 };
let upserted = null;
require.cache[require.resolve('../domains/settings/models/settingsModel')] = {
  exports: {
    upsert(payload) { upserted = payload; stored = { ...stored, ...payload }; },
    read() { return stored; },
    updateLogoPath() {},
    smtpConfigured() { return false; },
    decryptedSmtpSettings() { return {}; },
    publicUrl() { return ''; },
  },
};

const Database = require('better-sqlite3');
const { updateSettings } = require('../domains/settings/controllers/settingsController');
const { shapeResponse } = require('../domains/settings/utils/settingsResponse');
const { runDirectPaymentMigration } = require('../migrations/directPaymentMigration');

function call(directPayment) {
  upserted = null;
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } };
  updateSettings({ body: { directPayment } }, res);
  return res;
}

test('the two switches are stored as 0 or 1 on their own columns, whatever the form sends', () => {
  assert.equal(call({ depositEnabled: true, quoteInstallmentsEnabled: false }).statusCode, 200);
  assert.deepEqual(upserted, { directDepositEnabled: 1, quoteInstallmentsEnabled: 0 });
  call({ quoteInstallmentsEnabled: 1 });
  assert.deepEqual(upserted, { quoteInstallmentsEnabled: 1 });
  call({ depositEnabled: '0' });
  assert.deepEqual(upserted, { directDepositEnabled: 0 });
});

test('the response answers both as booleans, off by default', () => {
  assert.deepEqual(shapeResponse({}).directPayment, { depositEnabled: false, quoteInstallmentsEnabled: false });
  assert.deepEqual(shapeResponse({ directDepositEnabled: 1, quoteInstallmentsEnabled: 1 }).directPayment, { depositEnabled: true, quoteInstallmentsEnabled: true });
});

function oldDb(propertyDepositEnabled) {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE app_settings (id INTEGER PRIMARY KEY); INSERT INTO app_settings (id) VALUES (1);');
  db.exec('CREATE TABLE properties (id INTEGER PRIMARY KEY, depositEnabled INTEGER NOT NULL DEFAULT 0)');
  for (const flag of propertyDepositEnabled) db.prepare('INSERT INTO properties (depositEnabled) VALUES (?)').run(flag);
  return db;
}
const settingsOf = (db) => db.prepare('SELECT directDepositEnabled, quoteInstallmentsEnabled FROM app_settings WHERE id = 1').get();

test('migration — the general switch starts ON when a logement already asks an acompte, OFF otherwise; installments always start OFF', () => {
  const asking = oldDb([0, 1]);
  assert.equal(runDirectPaymentMigration(asking).generalDepositStartedOn, true);
  assert.deepEqual({ ...settingsOf(asking) }, { directDepositEnabled: 1, quoteInstallmentsEnabled: 0 });
  const none = oldDb([0, 0]);
  assert.equal(runDirectPaymentMigration(none).generalDepositStartedOn, false);
  assert.deepEqual({ ...settingsOf(none) }, { directDepositEnabled: 0, quoteInstallmentsEnabled: 0 });
});

test('migration — a later boot never moves the operator\'s choice', () => {
  const db = oldDb([1]);
  runDirectPaymentMigration(db);
  db.prepare('UPDATE app_settings SET directDepositEnabled = 0').run();
  assert.equal(runDirectPaymentMigration(db).generalDepositStartedOn, null);
  assert.equal(settingsOf(db).directDepositEnabled, 0);
});

test('migration — the suite\'s boot added both columns and the snapshot column, defaults off', () => {
  const db = require('../database');
  const cols = db.prepare('PRAGMA table_info(app_settings)').all().map((c) => c.name);
  assert.ok(cols.includes('directDepositEnabled') && cols.includes('quoteInstallmentsEnabled'));
  assert.deepEqual({ ...settingsOf(db) }, { directDepositEnabled: 0, quoteInstallmentsEnabled: 0 });
  assert.ok(db.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'quoteOfferSnapshot'));
});
