/**
 * specs/tech/architecture-boundaries.md rule 15 — the repairs master ran at every boot, with no marker, still run: the tourist-tax
 * stamps of a stay paid and left unstamped, the shared iCal placeholder clients, the stay-level payment allocations (their own file). Each writes the
 * stale row, and nothing on a row that is right.
 */
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const everyBootRepairs = require('../migrations/steps/everyBootRepairs');
const { catchUpTouristTaxSnapshots } = require('../domains/reservations/models/touristTaxSnapshotRepairModel');
const { reconcileLegacyQontoColumns } = require('../domains/payments/models/legacyQontoColumnsModel');
const { STEPS } = require('../db/bootstrap');

function build() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  require('../migrations/steps/baselineSeeds').ensureSchemaRows(db);
  require('../migrations/steps/baselineSeeds').ensureLineSequencesAndVatPeriod(db);
  db.exec("INSERT INTO properties (id, name) VALUES (1, 'P'); INSERT INTO clients (id, firstName, lastName) VALUES (1, 'A', 'B')");
  return db;
}

const stay = (db, fields = {}) => {
  const row = { propertyId: 1, clientId: 1, startDate: '2030-06-01', endDate: '2030-06-04', platform: 'Booking', adults: 2, teens: 1, children: 1, finalPrice: 300, ...fields }; // date-literal-ok: a stay of the fixture, never compared with today
  const names = Object.keys(row);
  return Number(db.prepare(`INSERT INTO reservations (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...Object.values(row)).lastInsertRowid);
};
const read = (db, id) => db.prepare('SELECT touristTaxModeSnapshot AS mode, touristTaxSoldAdults AS adults, touristTaxSoldOccupants AS occupants FROM reservations WHERE id = ?').get(id);

test('the every-boot repairs are a bootstrap step, last', () => {
  assert.equal(STEPS[STEPS.length - 1], everyBootRepairs);
});

test('rule 15 — a paid platform stay left unstamped gets the mode of today and its sold party; nothing else is written', () => {
  const db = build();
  db.prepare("INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform) VALUES ('Booking', 1, 0)").run();
  const paid = stay(db, { balancePaid: 1 });
  const unpaid = stay(db, { startDate: '2030-07-01', endDate: '2030-07-03' }); // date-literal-ok: a stay of the fixture, never compared with today
  const direct = stay(db, { platform: 'direct', balancePaid: 1, startDate: '2030-08-01', endDate: '2030-08-03' }); // date-literal-ok: a stay of the fixture, never compared with today
  db.prepare('UPDATE reservations SET touristTaxModeSnapshot = NULL, touristTaxSoldAdults = NULL, touristTaxSoldOccupants = NULL WHERE id = ?').run(paid);

  const first = catchUpTouristTaxSnapshots(db);
  assert.deepEqual(first, { backfilled: 1, soldBackfilled: 1 });
  assert.deepEqual(read(db, paid), { mode: 'platform_reversed', adults: 2, occupants: 4 });
  assert.deepEqual(read(db, unpaid), { mode: null, adults: null, occupants: null });
  assert.deepEqual(read(db, direct), { mode: null, adults: null, occupants: null });

  db.prepare("UPDATE platforms SET collectsTouristTax = 0 WHERE lower(name) = 'booking'").run();
  assert.deepEqual(catchUpTouristTaxSnapshots(db), { backfilled: 0, soldBackfilled: 0 });
  assert.equal(read(db, paid).mode, 'platform_reversed', 'a stamp already held is never rewritten');
});

test('rule 15 — the shared iCal placeholder clients are split at every boot, and a boot with none writes nothing', () => {
  const db = build();
  assert.doesNotThrow(() => everyBootRepairs.run(db));
  db.exec(`
    INSERT INTO clients (id, firstName, lastName) VALUES (140, 'Closed', 'Not available');
    INSERT INTO reservations (id, propertyId, clientId, startDate, endDate, platform, sourceType) VALUES
      -- date-literal-ok: stays of the fixture, never compared with today
      (11, 1, 140, '2030-02-05', '2030-02-07', 'Booking', 'ical'), (12, 1, 140, '2030-02-26', '2030-02-28', 'Booking', 'ical');
  `);
  everyBootRepairs.run(db);
  const clients = db.prepare('SELECT clientId FROM reservations WHERE id IN (11, 12) ORDER BY id').all().map((r) => r.clientId);
  assert.notEqual(clients[0], clients[1]);
  const before = db.prepare('SELECT COUNT(*) AS n FROM clients').get().n;
  everyBootRepairs.run(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clients').get().n, before);
});

test('rule 15 — a payment link an older release wrote with the legacy Qonto names alone is copied across, and a link in step is not touched', () => {
  const db = build();
  db.prepare("INSERT INTO payment_links (reservationId, type, provider, providerLinkId, providerPaymentId) VALUES (1, 'deposit', 'qonto', 'L1', 'P1')").run();
  db.exec('DROP TRIGGER trg_payment_links_legacy_insert');
  db.prepare("INSERT INTO payment_links (reservationId, type, qontoPaymentLinkId, qontoPaymentId) VALUES (1, 'balance', 'L5', 'P5')").run();
  assert.equal(db.prepare('SELECT providerLinkId FROM payment_links WHERE qontoPaymentLinkId = ?').get('L5').providerLinkId, null);
  everyBootRepairs.run(db);
  assert.deepEqual({ ...db.prepare('SELECT providerLinkId, providerPaymentId FROM payment_links WHERE qontoPaymentLinkId = ?').get('L5') }, { providerLinkId: 'L5', providerPaymentId: 'P5' });
  assert.equal(reconcileLegacyQontoColumns(db), 0, 'a second boot has nothing to copy');
});

test('rule 15 — the support-account trigger is created again at every boot: a stale body is replaced', () => {
  const db = build();
  require('../migrations/steps/baselineSeeds').ensureSupportAccount(db);
  db.exec('DROP TRIGGER users_support_account_inert; CREATE TRIGGER users_support_account_inert BEFORE UPDATE ON users BEGIN SELECT 1; END');
  const support = db.prepare('SELECT id FROM users WHERE isSupportAccount = 1').get();
  assert.doesNotThrow(() => db.prepare('UPDATE users SET isActive = 1 WHERE id = ?').run(support.id));
  db.prepare('UPDATE users SET isActive = 0 WHERE id = ?').run(support.id);
  everyBootRepairs.run(db);
  assert.throws(() => db.prepare('UPDATE users SET isActive = 1 WHERE id = ?').run(support.id), /SUPPORT_ACCOUNT_LOCKED/);
});
