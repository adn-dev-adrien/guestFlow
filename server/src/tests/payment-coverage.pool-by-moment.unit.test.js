// specs/payments/fiche-payment-coverage.md rule 15 (loop 2 round 2, reservations-calendar-sas-c2) — money filed on no line pays by MOMENT: the acompte, the solde and an
// instalment pay the accommodation and the lines collected before the arrival; the complement and the end of stay pay the lines forced to the complement; note money pays nothing.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const { coverageOf } = require('../domains/payments/utils/paymentCoverage');
const {
  db, fiche, pay, mark, rowOf, ficheView, NO_ACOMPTE, WITH_ACOMPTE, S, D, C, free, forced, TODAY,
} = require('./moneyLedgerFixture');
const { syncStay } = require('../domains/payments/utils/paymentAllocationsSync');

const cents = (euros) => Math.round(Number(euros) * 100);
const cash = (amountCents) => ({ method: 'cash', amountCents, internal: false });
const card = (amountCents) => ({ method: 'card', amountCents, internal: false });
const split = (total) => [cash(5000), card(total - 5000)];
const by = (lines, title) => lines.find((line) => line.title === title).coverage;
const OPTS = () => [forced(30, 'Arrivée'), free(100, 'Zèbre')];

function assertPools(view) {
  const lines = view.storedSummary.optionLines;
  assert.equal(by(lines, 'Arrivée').state, 'none', 'the unpaid arrival line never reads paid');
  assert.equal(by(lines, 'Zèbre').state, 'paid', 'the balance line reads paid');
  assert.equal(by(lines, 'Zèbre').settledCents, 10000);
  assert.equal(view.storedSummary.accommodationCoverage.state, 'paid');
}

test('rule 15 — a solde split over several methods does not pay the arrival line', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: OPTS() });
  const bal = cents(rowOf(id).balanceAmount);
  assert.equal(mark(id, { ...S, expectedAmountCents: bal, tenders: split(bal) }).statusCode, 200);
  const view = ficheView(id);
  assert.equal(view.ledger.remaining, 30);
  assertPools(view);
});

test('rule 15 — acompte by bucket + solde split: same', () => {
  const { id } = fiche(WITH_ACOMPTE, 'direct', { customOptions: OPTS() });
  pay(id, D);
  const bal = cents(rowOf(id).balanceAmount);
  assert.equal(mark(id, { ...S, expectedAmountCents: bal, tenders: split(bal) }).statusCode, 200);
  assertPools(ficheView(id));
});

test('rule 15 — one paid instalment (no frozen split) is pre-arrival money: it does not pay the arrival line', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: OPTS() });
  const bal = cents(rowOf(id).balanceAmount);
  db.prepare('INSERT INTO reservation_installments (reservationId, number, dueDate, amountCents, paid, paidDate) VALUES (?, 1, ?, ?, 1, ?)').run(id, TODAY, bal, TODAY);
  syncStay(db, id);
  assertPools(ficheView(id));
});

test('rule 15 — control: a complement split after a solde bucket pays the arrival line only', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: OPTS() });
  pay(id, S);
  const comp = cents(rowOf(id).complementAmount);
  assert.equal(mark(id, { ...C, expectedAmountCents: comp, tenders: [cash(1000), card(comp - 1000)] }).statusCode, 200);
  const view = ficheView(id);
  assert.equal(view.ledger.remaining, 0);
  assert.equal(by(view.storedSummary.optionLines, 'Arrivée').state, 'paid');
  assert.equal(by(view.storedSummary.optionLines, 'Zèbre').state, 'paid');
});

test('rule 15 — coverageOf: a pool pays only the lines of its moment, the tax share comes off its own pool', () => {
  const line = (n, totalCents, inComplement = 0) => ({ id: n, ref: `line:${n}`, totalCents, offered: false, inComplement });
  const row = (amountCents, pool, paymentKey) => ({ lineRef: null, amountCents, paymentKey, label: 'x', paidAt: null, pool });
  const result = coverageOf({
    lines: [line(1, 600), line(2, 300, 1), line(3, 100)],
    allocations: [row(700, 'pre', 'settlement:1'), row(200, 'complement', 'settlement:2')],
    unfiledFirstCents: { pre: 0, complement: 50 },
  });
  assert.deepEqual([1, 2, 3].map((n) => result.byLine.get(`line:${n}`).settledCents), [600, 150, 100]);
});
