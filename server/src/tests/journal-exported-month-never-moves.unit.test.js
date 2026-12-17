// specs/accounting/journal-on-bank-credit-day.md rule 13 (audit 2026-12-17) — a reconciliation done AFTER a month was exported never moves an
// entry out of it: the month re-exports with the same entries on the same days, and the next month does not hold them a second time.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { shimReadViews } = require('./readViewsFixture');
const { place } = require('../domains/finance/models/bankCreditDays');

const NOV = { month: 11, year: 2026 };
const DEC = { month: 12, year: 2026 };
const BANK_SQL = `
  CREATE TABLE bank_transactions (id TEXT PRIMARY KEY, settledAt TEXT, operationType TEXT, label TEXT, reference TEXT);
  CREATE TABLE bank_reconciliation_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, transactionId TEXT NOT NULL, reservationId INTEGER NOT NULL, ledgerKey TEXT NOT NULL, amountCents INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL);
  CREATE TABLE bank_reconciliation_sale_payments (transactionId TEXT NOT NULL, salePaymentId INTEGER NOT NULL, amountCents INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, PRIMARY KEY (transactionId, salePaymentId));
  CREATE TABLE mollie_payment_splits (sourceType TEXT NOT NULL, sourceKey TEXT NOT NULL, PRIMARY KEY (sourceType, sourceKey));
  CREATE TABLE resource_bookings (id INTEGER PRIMARY KEY, invoiceNumber TEXT, qontoInvoiceId TEXT, invoiceCancelledAt TEXT);`;
const EXPORTED_NOV = { '2026-11': Date.parse('2026-12-01T10:00:00.000Z') }; // date-literal-ok — fixture day of the scenario, never compared with today

function bank() {
  const db = new Database(':memory:');
  db.exec(BANK_SQL);
  shimReadViews(db);
  return db;
}
const days = (entries) => entries.map((e) => [e.reservationId, e.paidDate]);

test('rule 13 — a balance paid by transfer on 28/11, November exported on 01/12, credit of 02/12 reconciled on 03/12: November keeps it, December does not hold it', () => {
  const db = bank();
  db.prepare("INSERT INTO bank_transactions (id, settledAt) VALUES ('tx', '2026-12-02T08:15:00.000Z')").run(); // date-literal-ok — fixture day of the scenario, never compared with today
  db.prepare("INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, createdAt) VALUES ('tx', 5, 'balance', '2026-12-03T09:00:00.000Z')").run(); // date-literal-ok — fixture day of the scenario, never compared with today
  const entry = { reservationId: 5, kind: 'balance', paidDate: '2026-11-28' }; // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(days(place([entry], NOV, db, EXPORTED_NOV)), [[5, '2026-11-28']]); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(place([entry], DEC, db, EXPORTED_NOV), []);
  assert.deepEqual(days(place([entry], DEC, db, {})), [[5, '2026-12-02']], 'a month not exported yet still follows the bank day'); // date-literal-ok — fixture day of the scenario, never compared with today
});

test('rule 13 — a Qonto link paid on Sunday 29/11 is exported on its expected day 30/11, credited on 01/12 and reconciled after the export: it stays on 30/11', () => {
  const db = bank();
  db.exec(`CREATE TABLE payment_links (id INTEGER PRIMARY KEY, reservationId INTEGER, type TEXT, status TEXT, paidAt TEXT, saleRef TEXT, basketJson TEXT, installmentId INTEGER);
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, convertedReservationId INTEGER);`);
  shimReadViews(db);
  db.prepare("INSERT INTO payment_links (id, reservationId, type, status, paidAt) VALUES (1, 6, 'balance', 'paid', '2026-11-29T10:00:00.000Z')").run(); // date-literal-ok — fixture day of the scenario, never compared with today
  db.prepare("INSERT INTO bank_transactions (id, settledAt) VALUES ('q', '2026-12-01T06:00:00.000Z')").run(); // date-literal-ok — fixture day of the scenario, never compared with today
  db.prepare("INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, createdAt) VALUES ('q', 6, 'balance', '2026-12-03T09:00:00.000Z')").run(); // date-literal-ok — fixture day of the scenario, never compared with today
  const entry = { reservationId: 6, kind: 'balance', paidDate: '2026-11-29' }; // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(days(place([entry], NOV, db, EXPORTED_NOV)), [[6, '2026-11-30']]); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(place([entry], DEC, db, EXPORTED_NOV), []);
});

test('rule 13 — a credit reconciled BEFORE the export is part of it: the entry was already on its bank day', () => {
  const db = bank();
  db.prepare("INSERT INTO bank_transactions (id, settledAt) VALUES ('tx', '2026-12-01T08:15:00.000Z')").run(); // date-literal-ok — fixture day of the scenario, never compared with today
  db.prepare("INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, createdAt) VALUES ('tx', 5, 'balance', '2026-12-01T09:00:00.000Z')").run(); // date-literal-ok — fixture day of the scenario, never compared with today
  const entry = { reservationId: 5, kind: 'balance', paidDate: '2026-11-28' }; // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(place([entry], NOV, db, EXPORTED_NOV), []);
  assert.deepEqual(days(place([entry], DEC, db, EXPORTED_NOV)), [[5, '2026-12-01']]); // date-literal-ok — fixture day of the scenario, never compared with today
});
