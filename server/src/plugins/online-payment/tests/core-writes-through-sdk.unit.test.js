// specs/tech/architecture-boundaries.md rule 7 (and rule 5) — the bank reconciliation puts a platform payout back, through SDK services: the same columns the raw SQL wrote, in the caller's transaction.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { shimReadViews } = require('../../../tests/readViewsFixture');
const { testDb, reservation } = require('../../../tests/testDb');
const sdk = require('../../sdk');

function database() {
  const db = testDb();
  reservation(db, { id: 1, platformPayoutAmount: 100, platformCommissionAmount: 15, updatedAt: '2026-01-01 00:00:00' }); // date-literal-ok: fixture data written and read back, never compared with today
  return db;
}

// legacy schema: the erasure and the copy migration work on the legacy `app_settings` columns, which the real table no longer carries in full (`qontoOrganizationSlug` is gone)
function legacyDatabase() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, platformPayoutAmount REAL, platformCommissionAmount REAL, updatedAt TEXT);
    INSERT INTO reservations VALUES (1, 100, 15, '2026-01-01 00:00:00'); -- date-literal-ok: fixture data written and read back, never compared with today
  `);
  return db;
}

test('rule 7: setPlatformPayout sets the payout and the commission and stamps updatedAt', () => {
  const db = database();
  sdk.core.reservations.setPlatformPayout(db, 1, 80, 12.5);
  const row = db.prepare('SELECT platformPayoutAmount, platformCommissionAmount, updatedAt FROM reservations WHERE id = 1').get();
  assert.equal(row.platformPayoutAmount, 80);
  assert.equal(row.platformCommissionAmount, 12.5);
  assert.notEqual(row.updatedAt, '2026-01-01 00:00:00'); // date-literal-ok: fixture data written and read back, never compared with today
});

test('rule 7: setPlatformPayout is undone by the caller\'s rollback', () => {
  const db = database();
  assert.throws(() => db.transaction(() => {
    sdk.core.reservations.setPlatformPayout(db, 1, 1, 1);
    throw new Error('refused');
  })(), /refused/);
  assert.equal(db.prepare('SELECT platformPayoutAmount FROM reservations WHERE id = 1').get().platformPayoutAmount, 100);
});

