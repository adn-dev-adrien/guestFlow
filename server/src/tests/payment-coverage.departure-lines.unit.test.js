// specs/payments/fiche-payment-coverage.md rule 15 (loop 2 round 2, reservations-calendar-sas-c2, second pass) — a line collected at DEPARTURE (sold during the stay) is paid by the money of the end of stay,
// never by pre-arrival money, whatever its place in the sort order; the end of stay pays it even though it is not forced to the complement.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const { coverageOf } = require('../domains/payments/utils/paymentCoverage');
const {
  db, fiche, mark, rowOf, ficheView, NO_ACOMPTE, S, TODAY, inDays,
} = require('./moneyLedgerFixture');
const extraSale = require('../domains/reservations/utils/extraSale');

const cents = (euros) => Math.round(Number(euros) * 100);
const cash = (amountCents) => ({ method: 'cash', amountCents, internal: false });
const card = (amountCents) => ({ method: 'card', amountCents, internal: false });
const by = (view, title) => view.storedSummary.optionLines.find((line) => line.title === title).coverage;
const started = (id) => {
  const dates = { startDate: inDays(-2), endDate: TODAY };
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ?, checkInDone = 1 WHERE id = ?').run(dates.startDate, dates.endDate, id);
  return new Date(`${dates.startDate}T18:00:00`);
};

test('rule 15 — the end of stay, paid split by methods, pays the line sold during the stay', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: [{ customKey: 'Mid', description: 'Mid', amount: 100, offered: false, inComplement: 0 }] });
  const now = started(id);
  const bal = cents(rowOf(id).balanceAmount);
  assert.equal(mark(id, { ...S, expectedAmountCents: bal, tenders: [cash(5000), card(bal - 5000)] }).statusCode, 200);
  assert.equal(extraSale.sell(id, [{ articleRef: 'custom', label: 'Zz apero', amount: 25 }], { now }).status, 200);
  assert.equal(by(ficheView(id), 'Zz apero').state, 'none', 'the pre-arrival money does not pay the departure line');
  db.prepare('UPDATE reservations SET checkOutDone = 1 WHERE id = ?').run(id);
  const eos = cents(rowOf(id).endOfStayComplementAmount);
  assert.equal(mark(id, { endOfStayComplementPaid: true, endOfStayComplementPaidDate: TODAY, expectedAmountCents: eos, tenders: [cash(1000), card(eos - 1000)] }).statusCode, 200);
  const view = ficheView(id);
  assert.equal(view.ledger.remaining, 0);
  assert.deepEqual([by(view, 'Zz apero').state, by(view, 'Zz apero').settledCents], ['paid', 2500]);
});

test('rule 15 — a solde split does not pour onto a departure line that sorts before the booked option', () => {
  const zebre = Number(db.prepare("INSERT INTO options (title, priceType, price) VALUES ('Zebre', 'per_stay', 100)").run().lastInsertRowid);
  const apero = Number(db.prepare("INSERT INTO options (title, priceType, price) VALUES ('Apero', 'per_stay', 25)").run().lastInsertRowid);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?), (?, ?)').run(NO_ACOMPTE, zebre, NO_ACOMPTE, apero);
  const { id } = fiche(NO_ACOMPTE, 'direct', { options: [{ optionId: zebre, quantity: 1 }], selectedOptions: [{ optionId: zebre, quantity: 1 }] });
  const now = started(id);
  assert.equal(extraSale.sell(id, [{ articleRef: `option:${apero}`, quantity: 1 }], { now }).status, 200);
  const bal = cents(rowOf(id).balanceAmount);
  assert.equal(mark(id, { ...S, expectedAmountCents: bal, tenders: [cash(5000), card(bal - 5000)] }).statusCode, 200);
  const view = ficheView(id);
  assert.equal(view.ledger.remaining, 25);
  assert.equal(by(view, 'Apero').state, 'none');
  assert.deepEqual([by(view, 'Zebre').state, by(view, 'Zebre').settledCents], ['paid', 10000]);
});

test('rule 15 — coverageOf: pre money skips a departure line, the end of stay pays departure lines before complement lines', () => {
  const lines = [
    { ref: 'a', totalCents: 1000, offered: false, inComplement: 0 },
    { ref: 'b', totalCents: 500, offered: false, inComplement: 0, collectAt: 'departure' },
    { ref: 'c', totalCents: 500, offered: false, inComplement: 1 },
  ];
  const row = (paymentKey, pool, amountCents) => ({ paymentKey, pool, amountCents, lineRef: null, label: paymentKey, paidAt: null });
  const pre = coverageOf({ lines, allocations: [row('p', 'pre', 1000)] }).byLine;
  assert.deepEqual([pre.get('a').settledCents, pre.get('b').settledCents, pre.get('c').settledCents], [1000, 0, 0]);
  const end = coverageOf({ lines, allocations: [row('e', 'endOfStay', 600)] }).byLine;
  assert.deepEqual([end.get('a').settledCents, end.get('b').settledCents, end.get('c').settledCents], [0, 500, 100]);
  const spill = coverageOf({ lines, allocations: [row('p', 'pre', 1200)] }).byLine;
  assert.deepEqual([spill.get('a').settledCents, spill.get('b').settledCents], [1000, 200], 'only what the pre lines cannot take reaches the departure line');
  const arrival = coverageOf({ lines, allocations: [row('c', 'complement', 500)] }).byLine;
  assert.deepEqual([arrival.get('a').settledCents, arrival.get('b').settledCents, arrival.get('c').settledCents], [0, 0, 500]);
});
