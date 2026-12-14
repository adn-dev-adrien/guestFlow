// specs/accounting/finance-internal-cash-and-plugin-activity.md rules 1-7 — the caisse interne in the Suivi financier: what a stay put in the caisse (each source),
// less the refunds paid back from it, attributed like the revenue (same window, month, logement, N-1), shown as is, listed movement by movement, and never inside
// the revenue nor « Déjà payé ». The clock is pinned (a closed exercise, so the figures never move with the calendar).
require('node:test').mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 10, 5, 11) });
const test = require('node:test');
const assert = require('node:assert/strict');
const { internalCashOf, internalCashMovements } = require('../domains/finance/utils/internalCash');
const { freshDb, insert, sum } = require('./financeDashboardFixture');
const { pinnedDashboard, LONG_AGO } = require('./financeComparisonFixture');

const GROUP = (over) => JSON.stringify({ at: '2024-08-02', cash: 1, total: 100, buckets: ['balance', 'complement'], ...over }); // date-literal-ok: pure function input
const cash = (over) => ({ attributionDate: '2024-08-04', ...over }); // date-literal-ok: pure function input

test('rule 2 — each source of the caisse: a bucket paid in cash, a bank bucket not', () => {
  assert.equal(internalCashOf(cash({ balancePaid: 1, balancePaidCash: 1, balanceAmount: 200 })), 200);
  assert.equal(internalCashOf(cash({ depositPaid: 1, depositPaidCash: 1, depositAmount: 80 })), 80);
  assert.equal(internalCashOf(cash({ complementPaid: 1, complementPaidCash: 1, complementAmount: 30 })), 30);
  assert.equal(internalCashOf(cash({ endOfStayComplementPaid: 1, endOfStayComplementPaidCash: 1, endOfStayComplementAmount: 45 })), 45);
  assert.equal(internalCashOf(cash({ balancePaid: 1, balancePaidCash: 0, balanceAmount: 200 })), 0, 'paid by bank: on the books, not in the caisse');
  assert.equal(internalCashOf(cash({ balancePaid: 0, balancePaidCash: 1, balanceAmount: 200 })), 0, 'not paid yet');
});

test('rule 2 — a cash mid-stay note, the net tip of a cash arrival group, the cash lines of a split payment kept off the books', () => {
  const notes = JSON.stringify([{ id: 'a', paidCash: 1, paidDate: '2024-08-03', total: 64 }, { id: 'b', paidCash: 0, paidDate: '2024-08-03', total: 30 }]); // date-literal-ok: pure function input
  assert.equal(internalCashOf(cash({ midStaySettledNotes: notes })), 64);
  assert.equal(internalCashOf(cash({ arrivalPaymentGroup: GROUP(), arrivalPaymentTip: 20, arrivalPaymentReduction: 5 })), 15);
  assert.equal(internalCashOf(cash({ arrivalPaymentGroup: GROUP({ cash: 0 }), arrivalPaymentTip: 20 })), 0, 'a group on the books carries its tip in the revenue');
  assert.equal(internalCashOf(cash({ splitOffBooksAmount: 300 })), 300);
  assert.equal(internalCashOf(cash({ splitOffBooksAmount: 300, splitWaivedCashAmount: 40 })), 260, 'less the geste commercial of a payment entirely in the caisse');
});

test('rule 2 — less the refunds paid from the caisse; a refund on the books is not the caisse\'s', () => {
  const stay = cash({ balancePaid: 1, balancePaidCash: 1, balanceAmount: 200, refundsWithCashTtc: 80, refundsBookTtc: 50 });
  assert.equal(internalCashOf(stay), 170, '200 − (80 − 50)');
  assert.equal(internalCashOf(cash({ refundsWithCashTtc: 45, refundsBookTtc: 0 })), -45, 'a refund from the caisse on a stay with no cash is shown negative');
  assert.equal(internalCashOf(cash({ balancePaid: 1, balancePaidCash: 1, balanceAmount: 200, refundsWithCashTtc: 50, refundsBookTtc: 50 })), 200);
});

test('rule 6 — the movements are dated and labelled, and add up to the stay\'s caisse', () => {
  const stay = {
    attributionDate: '2024-08-04', // date-literal-ok: pure function input
    depositPaid: 1, depositPaidCash: 1, depositAmount: 100, depositPaidDate: '2024-07-01', // date-literal-ok: pure function input
    balancePaid: 1, balancePaidCash: 1, balanceAmount: 540, balancePaidDate: '2024-08-04', // date-literal-ok: pure function input
    endOfStayComplementPaid: 1, endOfStayComplementPaidCash: 1, endOfStayComplementAmount: 120, // no date: falls back to the attribution day
    midStaySettledNotes: JSON.stringify([{ id: 'n', paidCash: 1, paidDate: '2024-08-02', total: 64 }]), // date-literal-ok: pure function input
    splitOffBooksAmount: 300, refundsWithCashTtc: 45, refundsBookTtc: 0,
  };
  const lines = internalCashMovements(stay, { refunds: [{ refundDate: '2024-08-10', totalTtc: 45 }], splitDate: '2024-08-03' }); // date-literal-ok: pure function input
  assert.deepEqual(lines.map((l) => [l.date, l.nature, l.amount]), [
    ['2024-07-01', 'Acompte payé en caisse', 100],
    ['2024-08-02', 'Note en cours de séjour', 64],
    ['2024-08-03', 'Part espèces d’un paiement en plusieurs moyens', 300],
    ['2024-08-04', 'Solde payé à l’arrivée', 540],
    ['2024-08-04', 'Complément de fin de séjour', 120],
    ['2024-08-10', 'Remboursement depuis la caisse', -45],
  ]);
  assert.equal(sum(lines, 'amount'), internalCashOf(stay));
});

const Y = 2024;
// Stays of the pinned exercise (2024, N-1 2023): one paid only in the caisse (CA 0 €), one mixed, one refunded from the caisse.
function seeded() {
  const ctx = pinnedDashboard();
  const { db } = ctx;
  // The fiche's number, which the detail cites (never the id): the light fixture schema lacks the column.
  if (!db.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'reservationNumber')) db.exec('ALTER TABLE reservations ADD COLUMN reservationNumber TEXT');
  insert(db, {
    id: 901, propertyId: 1, startDate: '2024-07-20', endDate: '2024-07-23', depositAmount: 100, depositPaid: 1, depositPaidDate: '2024-06-01', depositPaidCash: 1, // date-literal-ok
    balanceAmount: 200, balancePaid: 1, balancePaidDate: '2024-07-23', balancePaidCash: 1, // date-literal-ok
  });
  insert(db, {
    id: 902, propertyId: 2, startDate: '2024-08-20', endDate: '2024-08-22', balanceAmount: 300, balancePaid: 1, balancePaidDate: '2024-08-22', // date-literal-ok
    complementAmount: 50, complementPaid: 1, complementPaidDate: '2024-08-20', complementPaidCash: 1, // date-literal-ok
  });
  insert(db, { id: 903, reservationNumber: '202409003', propertyId: 1, startDate: '2024-09-01', endDate: '2024-09-02', balanceAmount: 120, balancePaid: 1, balancePaidDate: '2024-09-02' }); // date-literal-ok
  db.prepare("INSERT INTO reservation_refunds (reservationId, refundDate, method, totalTtc) VALUES (903, '2024-09-05', 'internal', 45)").run(); // date-literal-ok
  insert(db, { id: 904, propertyId: 1, startDate: '2023-06-01', endDate: '2023-06-03', balanceAmount: 200, balancePaid: 1, balancePaidDate: '2023-06-03', balancePaidCash: 1, createdAt: LONG_AGO }); // date-literal-ok
  return ctx;
}

test('rules 1, 3 — a stay paid only in the caisse: CA 0 €, its sum in the caisse; the CA and « Déjà payé » are the stays\' own, the caisse never inside', () => {
  const { dashboard } = seeded();
  const base = pinnedDashboard().dashboard.getDashboard({ fiscalYear: Y }).data;
  const d = dashboard.getDashboard({ fiscalYear: Y }).data;
  assert.equal(d.hero.internalCash, 300 + 50 - 45);
  assert.equal(d.tiles.internalCash.amount, 305);
  assert.equal(d.hero.revenue - base.hero.revenue, 300 + 120, 'only what is on the books counts: 901 is 0 €, 902 is its 300 € of bank, 903 its 120 €');
});

test('rule 3 — the caisse follows the stay\'s attribution date: the same month as its revenue, an acompte paid earlier follows the solde', () => {
  const { dashboard } = seeded();
  const months = dashboard.getDashboard({ fiscalYear: Y }).data.revenueMonths;
  const of = (m) => months.find((x) => x.month === m);
  assert.equal(of('2024-07').internalCash, 300, 'the acompte of June is attributed with the solde of July');
  assert.equal(of('2024-06').internalCash, 0);
  assert.equal(of('2024-08').internalCash, 50);
  assert.equal(of('2024-09').internalCash, -45, 'a refund from the caisse attributed to a month with no cash stays negative');
});

test('rule 5 — the months add up to the total, a negative month is kept, never clamped', () => {
  const { dashboard } = seeded();
  const d = dashboard.getDashboard({ fiscalYear: Y }).data;
  assert.equal(sum(d.revenueMonths, 'internalCash'), d.hero.internalCash);
  assert.ok(d.revenueMonths.some((m) => m.internalCash < 0));
});

test('rule 3 — same window and same logement filter as the revenue', () => {
  const { dashboard } = seeded();
  assert.equal(dashboard.getDashboard({ fiscalYear: Y, period: 'month', month: `${Y}-08` }).data.hero.internalCash, 50);
  assert.equal(dashboard.getDashboard({ fiscalYear: Y, propertyId: 1 }).data.hero.internalCash, 300 - 45);
  assert.equal(dashboard.getDashboard({ fiscalYear: Y, propertyId: 2 }).data.hero.internalCash, 50);
});

test('rule 3 — the caisse of last year against this year: the tile carries its N-1 and the change', () => {
  const { dashboard } = seeded();
  const tile = dashboard.getDashboard({ fiscalYear: Y }).data.tiles.internalCash;
  assert.equal(tile.amount, 305);
  assert.deepEqual([tile.previous, tile.change], [200, 52.5]);
  const metric = dashboard.getDashboard({ fiscalYear: Y }).data.comparison.metrics.internalCash;
  assert.deepEqual([metric.current, metric.previous, metric.change, metric.comparable], [305, 200, 52.5, true]);
});

test('rule 4 — a cancelled stay\'s acompte kept in the caisse is not counted: only stays are on the page', () => {
  const { db, dashboard } = pinnedDashboard();
  insert(db, { kind: 'cancelled', startDate: '2024-08-01', endDate: '2024-08-03', depositAmount: 100, depositPaid: 1, depositPaidCash: 1, depositPaidDate: '2024-06-01' }); // date-literal-ok
  assert.equal(dashboard.getDashboard({ fiscalYear: Y }).data.hero.internalCash, 0);
});

test('edge — no caisse movement: the tile shows 0 € and its table is empty', () => {
  const { dashboard } = pinnedDashboard();
  const d = dashboard.getDashboard({ fiscalYear: Y }).data;
  assert.deepEqual([d.hero.internalCash, d.tiles.internalCash.amount], [0, 0]);
  assert.deepEqual(dashboard.getDashboardDetail('internalCash', { fiscalYear: Y }).data, { rows: [], total: 0 });
});

test('rule 6 — the detail: one line per movement, the movement\'s own date, a refund negative, the lines add up to the tile', () => {
  const { dashboard } = seeded();
  const tile = dashboard.getDashboard({ fiscalYear: Y }).data.tiles.internalCash.amount;
  const { rows, total } = dashboard.getDashboardDetail('internalCash', { fiscalYear: Y }).data;
  assert.equal(total, tile);
  assert.equal(sum(rows, 'amount'), tile);
  assert.deepEqual(rows.map((r) => [r.date, r.reservationId, r.nature, r.amount, r.link]), [
    ['2024-09-05', 903, 'Remboursement depuis la caisse', -45, '/reservations/903'],
    ['2024-08-20', 902, 'Complément d’arrivée', 50, '/reservations/902'],
    ['2024-07-23', 901, 'Solde payé à l’arrivée', 200, '/reservations/901'],
    ['2024-06-01', 901, 'Acompte payé en caisse', 100, '/reservations/901'],
  ]);
  assert.equal(rows[0].refLabel, 'Résa 202409003', 'the fiche is cited by its number, never its id');
});

test('rule 6 — the table follows the logement filter', () => {
  const { dashboard } = seeded();
  const { rows } = dashboard.getDashboardDetail('internalCash', { fiscalYear: Y, propertyId: 2 }).data;
  assert.deepEqual(rows.map((r) => r.reservationId), [902]);
});

test('rule 1 — nothing else moves: « Déjà payé » and the CA read exactly what they read without the caisse', () => {
  const plain = freshDb();
  insert(plain.db, { startDate: '2024-03-10', endDate: '2024-03-13', balanceAmount: 200, balancePaid: 1, balancePaidDate: '2024-03-10' }); // date-literal-ok
  const mixed = freshDb();
  insert(mixed.db, { startDate: '2024-03-10', endDate: '2024-03-13', balanceAmount: 200, balancePaid: 1, balancePaidDate: '2024-03-10' }); // date-literal-ok
  insert(mixed.db, { startDate: '2024-03-20', endDate: '2024-03-22', balanceAmount: 500, balancePaid: 1, balancePaidDate: '2024-03-20', balancePaidCash: 1 }); // date-literal-ok
  const a = plain.dashboard.getDashboard({ fiscalYear: 2024 }).data;
  const b = mixed.dashboard.getDashboard({ fiscalYear: 2024 }).data;
  assert.deepEqual([b.hero.revenue, b.tiles.collected.amount, b.tiles.toCollect.amount], [a.hero.revenue, a.tiles.collected.amount, a.tiles.toCollect.amount]);
  assert.equal(b.hero.internalCash, 500);
});
