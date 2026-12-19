// specs/hosting/self-update-and-releases.md rule 39 (amends rule 31) — an automatic rollback runs the previous
// release on the migrated database, so a migration may add, never rename or drop. The guard:
//   every column the v3.18.0 schema holds is still there on a current install (generic: a future
//      rename or drop of ANY core column fails here);
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const db = require('../database');
const floor = require('./fixtures/rollback-floor-v3.18.0-schema.json');
// The drops rule 39 allows (amended 2026-12-18, 2026-12-19): each waits for the helper's verdict and raises the schema floor.
const { LEGACY_COLUMNS } = require('../migrations/dropLegacySettingsColumns');
const { DROPPED_COLUMNS } = require('../migrations/settingsFewerFieldsMigration');
const DROPPED_BEHIND_THE_FLOOR = new Set([
  ...LEGACY_COLUMNS.map(([column]) => `app_settings.${column}`),
  ...Object.entries(DROPPED_COLUMNS).flatMap(([table, columns]) => columns.map((column) => `${table}.${column}`)),
]);

test('rule 39 - every column of the v3.18.0 schema survives on a current install', () => {
  const lost = [];
  for (const [table, columns] of Object.entries(floor)) {
    const have = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (have.length === 0) lost.push(`${table} (table)`);
    for (const column of columns) if (!have.includes(column) && !DROPPED_BEHIND_THE_FLOOR.has(`${table}.${column}`)) lost.push(`${table}.${column}`);
  }
  assert.deepEqual(lost, []);
});


// The payment-link rename of rule 6 of specs/plugins/plugins-phase-3a-online-payment.md is additive: the table of schema.sql keeps the Qonto
// column names beside the provider-neutral ones, and its triggers keep both sets in step, so v3.18.0's own SQL runs on it.
function currentDb() {
  const database = new Database(':memory:');
  database.exec(require('fs').readFileSync(require('path').join(__dirname, '..', 'schema.sql'), 'utf8'));
  database.prepare("INSERT INTO payment_links (reservationId, type, provider, providerLinkId, providerPaymentId, status, amountCents) VALUES (1, 'deposit', 'qonto', 'L1', 'P1', 'paid', 5000)").run();
  database.prepare("INSERT INTO payment_links (reservationId, type, provider, providerLinkId, status, amountCents) VALUES (1, 'balance', 'qonto', 'L2', 'open', 9000)").run();
  return database;
}

// The SQL of v3.18.0's paymentLinksModel, verbatim.
const V318_SELECT = `SELECT id, reservationId, type, qontoPaymentLinkId, url, amountCents, currency,
    status, qontoPaymentId, createdAt, paidAt, expiresAt, lastPolledAt FROM payment_links ORDER BY id`;
const V318_INSERT = `INSERT INTO payment_links (reservationId, type, qontoPaymentLinkId, url, amountCents, currency, status, expiresAt)
    VALUES (@reservationId, @type, @qontoPaymentLinkId, @url, @amountCents, @currency, @status, @expiresAt)`;
const V318_MARK_PAID = `UPDATE payment_links SET status = 'paid', qontoPaymentId = COALESCE(?, qontoPaymentId),
    paidAt = COALESCE(?, datetime('now')) WHERE id = ? AND status IN ('open', 'expired')`;

test('rule 39 - v3.18.0 SQL still runs on the current table and what it writes is visible to current code', () => {
  const d = currentDb();
  assert.equal(d.prepare(V318_SELECT).all().length, 2);
  const info = d.prepare(V318_INSERT).run({ reservationId: 2, type: 'full', qontoPaymentLinkId: 'L3', url: 'u', amountCents: 100, currency: 'EUR', status: 'open', expiresAt: null });
  assert.equal(d.prepare('SELECT providerLinkId FROM payment_links WHERE id = ?').get(info.lastInsertRowid).providerLinkId, 'L3');
  d.prepare(V318_MARK_PAID).run('P3', null, info.lastInsertRowid);
  assert.equal(d.prepare('SELECT providerPaymentId FROM payment_links WHERE id = ?').get(info.lastInsertRowid).providerPaymentId, 'P3');
});

test('rule 39 - what current code writes is visible to v3.18.0 SQL', () => {
  const d = currentDb();
  d.prepare("INSERT INTO payment_links (reservationId, type, provider, providerLinkId) VALUES (3, 'deposit', 'qonto', 'L4')").run();
  d.prepare("UPDATE payment_links SET status = 'paid', providerPaymentId = 'P2' WHERE id = 2").run();
  const byId = Object.fromEntries(d.prepare(V318_SELECT).all().map((r) => [r.id, r]));
  assert.equal(byId[1].qontoPaymentLinkId, 'L1');
  assert.equal(byId[1].qontoPaymentId, 'P1');
  assert.equal(byId[3].qontoPaymentLinkId, 'L4');
  assert.equal(byId[2].qontoPaymentId, 'P2');
});

test('rule 39 - one UPDATE changing both names of a pair: the neutral column wins', () => {
  const d = currentDb();
  d.prepare("UPDATE payment_links SET qontoPaymentLinkId = 'Y', providerLinkId = 'Z' WHERE id = 1").run();
  d.prepare('UPDATE payment_links SET qontoPaymentId = NULL, providerPaymentId = ? WHERE id = 1').run('Q');
  assert.deepEqual(d.prepare('SELECT qontoPaymentLinkId a, providerLinkId b, qontoPaymentId c, providerPaymentId e FROM payment_links WHERE id = 1').get(), { a: 'Z', b: 'Z', c: 'Q', e: 'Q' });
  d.prepare('UPDATE payment_links SET qontoPaymentId = NULL, providerPaymentId = NULL WHERE id = 1').run();
  assert.deepEqual(d.prepare('SELECT qontoPaymentId c, providerPaymentId e FROM payment_links WHERE id = 1').get(), { c: null, e: null });
});
