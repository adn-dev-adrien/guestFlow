// specs/accounting/journal-on-bank-credit-day.md rule 13 (audit 2026-12-17) — a reconciliation done AFTER a month was exported never moves an
// entry out of it: the month re-exports with the same entries on the same days, and the next month does not hold them a second time.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow, reservation } = require('./testDb');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['hourly-resources', 'online-payment'])) return;
const { place } = require('../domains/finance/models/bankCreditDays');

const NOV = { month: 11, year: 2026 };
const DEC = { month: 12, year: 2026 };
const EXPORTED_NOV = { '2026-11': Date.parse('2026-12-01T10:00:00.000Z') }; // date-literal-ok — fixture day of the scenario, never compared with today

function bank() {
  const db = testDb({ plugins: ['hourly-resources', 'online-payment'] });
  reservation(db, { id: 5 });
  reservation(db, { id: 6 });
  return db;
}
const transaction = (db, id, settledAt) => insertRow(db, 'bank_transactions', { id, bankAccountId: 'acc', amountCents: 0, currency: 'EUR', settledAt, fetchedAt: settledAt });
const days = (entries) => entries.map((e) => [e.reservationId, e.paidDate]);

test('rule 13 — a balance paid by transfer on 28/11, November exported on 01/12, credit of 02/12 reconciled on 03/12: November keeps it, December does not hold it', () => {
  const db = bank();
  transaction(db, 'tx', '2026-12-02T08:15:00.000Z'); // date-literal-ok — fixture day of the scenario, never compared with today
  insertRow(db, 'bank_reconciliation_lines', { transactionId: 'tx', reservationId: 5, ledgerKey: 'balance', amountCents: 0, createdAt: '2026-12-03T09:00:00.000Z' }); // date-literal-ok — fixture day of the scenario, never compared with today
  const entry = { reservationId: 5, kind: 'balance', paidDate: '2026-11-28' }; // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(days(place([entry], NOV, db, EXPORTED_NOV)), [[5, '2026-11-28']]); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(place([entry], DEC, db, EXPORTED_NOV), []);
  assert.deepEqual(days(place([entry], DEC, db, {})), [[5, '2026-12-02']], 'a month not exported yet still follows the bank day'); // date-literal-ok — fixture day of the scenario, never compared with today
});

test('rule 13 — a Qonto link paid on Sunday 29/11 is exported on its expected day 30/11, credited on 01/12 and reconciled after the export: it stays on 30/11', () => {
  const db = bank();
  insertRow(db, 'payment_links', { id: 1, reservationId: 6, type: 'balance', status: 'paid', paidAt: '2026-11-29T10:00:00.000Z' }); // date-literal-ok — fixture day of the scenario, never compared with today
  transaction(db, 'q', '2026-12-01T06:00:00.000Z'); // date-literal-ok — fixture day of the scenario, never compared with today
  insertRow(db, 'bank_reconciliation_lines', { transactionId: 'q', reservationId: 6, ledgerKey: 'balance', amountCents: 0, createdAt: '2026-12-03T09:00:00.000Z' }); // date-literal-ok — fixture day of the scenario, never compared with today
  const entry = { reservationId: 6, kind: 'balance', paidDate: '2026-11-29' }; // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(days(place([entry], NOV, db, EXPORTED_NOV)), [[6, '2026-11-30']]); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(place([entry], DEC, db, EXPORTED_NOV), []);
});

test('rule 13 — a credit reconciled BEFORE the export is part of it: the entry was already on its bank day', () => {
  const db = bank();
  transaction(db, 'tx', '2026-12-01T08:15:00.000Z'); // date-literal-ok — fixture day of the scenario, never compared with today
  insertRow(db, 'bank_reconciliation_lines', { transactionId: 'tx', reservationId: 5, ledgerKey: 'balance', amountCents: 0, createdAt: '2026-12-01T09:00:00.000Z' }); // date-literal-ok — fixture day of the scenario, never compared with today
  const entry = { reservationId: 5, kind: 'balance', paidDate: '2026-11-28' }; // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(place([entry], NOV, db, EXPORTED_NOV), []);
  assert.deepEqual(days(place([entry], DEC, db, EXPORTED_NOV)), [[5, '2026-12-01']]); // date-literal-ok — fixture day of the scenario, never compared with today
});
