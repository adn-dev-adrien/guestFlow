// specs/payments/fiche-payment-coverage.md rule 13 (loop 2 reservations-calendar-sas-b2, regression round 1): only STAY money pays a stay line for the display.
// A mid-stay note's money (settled by several methods, or a stay-level note row) and the tourist-tax share of an installment never pay an option or a resource.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const { coverageOf } = require('../domains/payments/utils/paymentCoverage');
const settlements = require('../domains/payments/models/paymentSettlementsModel');
const { syncStay } = require('../domains/payments/utils/paymentAllocationsSync');
const {
  db, fiche, pay, ficheView, rowOf, NO_ACOMPTE, S, forced, TODAY,
} = require('./moneyLedgerFixture');

const arrival = (id) => ficheView(id).storedSummary.optionLines.find((l) => l.title === 'Arrivée');

test('rule 13 — money flagged outsideStay is listed as a payment but never pays a line', () => {
  const lines = [{ id: 1, ref: 'line:1', totalCents: 300, offered: false }];
  const result = coverageOf({ lines, allocations: [{ lineRef: null, amountCents: 300, paymentKey: 'note:1', label: 'Note', paidAt: null, outsideStay: true }] });
  assert.equal(result.byLine.get('line:1').state, 'none');
  assert.equal(result.payments.length, 1);
});

test('rule 13 — a mid-stay note settled with two methods never reads the unpaid arrival option as paid', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(30, 'Arrivée')] });
  pay(id, S);
  db.prepare('UPDATE reservations SET midStaySettledNotes = ? WHERE id = ?').run(JSON.stringify([{ id: 7, total: 40, paidDate: TODAY, paidCash: 0, items: [] }]), id);
  settlements.insert({
    reservationId: id, targetKind: 'midStayNote', targetKey: 7, paidDate: TODAY, dueCents: 4000,
    parts: [{ kind: 'note', key: 7, amountCents: 4000 }],
    lines: [{ method: 'cash', amountCents: 1000, internal: false }, { method: 'card', amountCents: 3000, internal: false }],
  });
  syncStay(db, id);
  assert.ok(ficheView(id).ledger.remaining > 0);
  assert.equal(arrival(id).coverage.state, 'none');
});

test('rule 13 — a stay-level note row (lines no longer add up) never reads the unpaid arrival option as paid', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(30, 'Arrivée')] });
  pay(id, S);
  db.prepare('UPDATE reservations SET midStaySettledNotes = ? WHERE id = ?').run(JSON.stringify([{ id: 8, total: 25, paidDate: TODAY, paidCash: 0, items: [] }]), id);
  syncStay(db, id);
  assert.ok(ficheView(id).ledger.remaining > 0);
  assert.equal(arrival(id).coverage.state, 'none');
});

test('rule 13 — the tourist-tax share of a paid installment with no frozen split never pays the arrival option', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(30, 'Arrivée')] });
  const tax = Math.round(Number(rowOf(id).touristTaxTotal) * 100);
  assert.ok(tax > 0, 'fixture stay carries a tourist tax');
  const balance = Math.round(Number(rowOf(id).balanceAmount) * 100);
  db.prepare('INSERT INTO reservation_installments (reservationId, number, dueDate, amountCents, paid, paidDate) VALUES (?, 1, ?, ?, 1, ?)').run(id, TODAY, balance, TODAY);
  syncStay(db, id);
  const view = ficheView(id);
  assert.ok(view.ledger.remaining > 0);
  assert.notEqual(arrival(id).coverage.state, 'paid');
  assert.equal(arrival(id).coverage.settledCents, 0);
});
