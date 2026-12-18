const test = require('node:test');
const assert = require('node:assert/strict');

// specs/accounting/fiscal-year-and-nights-sold.md §3.2 — a stay is attached to an accounting window by the date
// its SOLDE was collected, falling back to its departure date. The rule exists twice (a JS helper for
// row-level code, a SQL expression so the windows stay a `WHERE`); this file pins BOTH, and pins them
// against each other.
const { attributionDate } = require('../domains/pricing/utils/reservationSettlement');
const financeModel = require('../domains/finance/models/financeModel');
const { testDb, insertRow, settings, property, client } = require('./testDb');

// ── the JS authority ─────────────────────────────────────────────────────────────────────

test('solde collected → the solde payment date carries the stay', () => {
  assert.equal(
    attributionDate({ balancePaid: 1, balancePaidDate: '2026-09-28', endDate: '2026-10-03' }),
    '2026-09-28',
  );
});

test('solde unpaid → the departure date carries the stay', () => {
  assert.equal(
    attributionDate({ balancePaid: 0, balancePaidDate: null, endDate: '2026-10-03' }),
    '2026-10-03',
  );
});

test('solde flagged paid but dateless (legacy rows) → departure date', () => {
  for (const paidDate of [null, undefined, '', '   ']) {
    assert.equal(attributionDate({ balancePaid: 1, balancePaidDate: paidDate, endDate: '2026-10-03' }), '2026-10-03');
  }
});

test('a datetime payment date is normalised to a plain day', () => {
  assert.equal(
    attributionDate({ balancePaid: 1, balancePaidDate: '2026-09-28 14:32:00', endDate: '2026-10-03' }),
    '2026-09-28',
  );
});

test('a stay with NO solde at all falls back to the departure date', () => {
  // specs/accounting/fiscal-year-and-nights-sold.md §3 « Edge cases » — fully prepaid on the acompte, or a
  // platform net-payout: nothing was ever collected ON THE SOLDE, so the departure carries it.
  // Attributing it to the acompte could push an August stay into the previous exercise.
  assert.equal(
    attributionDate({ balanceAmount: 0, balancePaid: 0, depositPaid: 1, depositPaidDate: '2025-05-02', endDate: '2026-08-20' }),
    '2026-08-20',
  );
});

// ── the SQL twin must agree with it, row for row ─────────────────────────────────────────

// One row per interesting case of the rule above.
const ROWS = [
  { id: 1, startDate: '2026-09-25', endDate: '2026-10-03', balanceAmount: 500, balancePaid: 1, balancePaidDate: '2026-09-28' },
  { id: 2, startDate: '2026-09-25', endDate: '2026-10-03', balanceAmount: 500, balancePaid: 0, balancePaidDate: null },
  { id: 3, startDate: '2026-09-25', endDate: '2026-10-03', balanceAmount: 500, balancePaid: 1, balancePaidDate: '' },
  { id: 4, startDate: '2026-09-25', endDate: '2026-10-03', balanceAmount: 500, balancePaid: 1, balancePaidDate: '2026-09-28 14:32:00' },
  { id: 5, startDate: '2026-08-14', endDate: '2026-08-20', balanceAmount: 0, balancePaid: 0, balancePaidDate: null },
  // specs/payments/direct-installments.md rule 37 — a plan with every installment collected: the day of the last one.
  { id: 6, startDate: '2026-09-25', endDate: '2026-10-03', balanceAmount: 0, balancePaid: 0, balancePaidDate: null, installmentsLastPaidDate: '2026-07-02' },
  { id: 7, startDate: '2026-09-25', endDate: '2026-10-03', balanceAmount: 0, balancePaid: 0, balancePaidDate: null, installmentsLastPaidDate: '2026-07-02 09:15:00' },
  // …and a plan still open (no last date stored) keeps the departure.
  { id: 8, startDate: '2026-09-25', endDate: '2026-10-03', balanceAmount: 0, balancePaid: 0, balancePaidDate: null, installmentsLastPaidDate: null },
];

test('SQL and JS agree on every attribution case', () => {
  const db = testDb();
  settings(db, { vatRate: 10, fiscalYearEndMonth: 9 });
  property(db, { id: 1, name: 'Gite' });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  for (const r of ROWS) {
    insertRow(db, 'reservations', {
      clientId: 1, propertyId: 1, installmentsLastPaidDate: null, ...r,
    });
  }

  // The model exposes its window key as `attributionDate` on every summary row; a period wide enough
  // to hold them all lets us read the SQL verdict back.
  const model = financeModel.buildModel(db);
  const summary = model.getSummary({ from: '2000-01-01', to: '2099-12-31' });
  const bySql = new Map(summary.reservations.map((r) => [r.id, r.attributionDate]));

  assert.equal(bySql.size, ROWS.length);
  for (const r of ROWS) {
    assert.equal(bySql.get(r.id), attributionDate(r), `row ${r.id}: SQL and JS must agree`);
  }
  // …and spelled out, so a future refactor can't silently move both in the same wrong direction.
  assert.equal(bySql.get(1), '2026-09-28');
  assert.equal(bySql.get(2), '2026-10-03');
  assert.equal(bySql.get(3), '2026-10-03');
  assert.equal(bySql.get(4), '2026-09-28');
  assert.equal(bySql.get(5), '2026-08-20');
  assert.equal(bySql.get(6), '2026-07-02');
  assert.equal(bySql.get(7), '2026-07-02');
  assert.equal(bySql.get(8), '2026-10-03');
});
