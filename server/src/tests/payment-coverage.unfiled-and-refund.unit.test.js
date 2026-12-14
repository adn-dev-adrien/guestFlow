// specs/payments/fiche-payment-coverage.md rules 12-13 (loop 2 reservations-calendar-sas-b2 and -b3) — money filed on no line pays the lines its rows do not cover, in line
// order, for the display only (a fully settled stay reads every line « paid », like « Reste à payer »); a refund never tints a line.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const { coverageOf } = require('../domains/payments/utils/paymentCoverage');
const {
  db, mark, fiche, pay, refund, keyOf, ficheView, rowOf, WITH_ACOMPTE, NO_ACOMPTE, D, S, C, free, forced,
} = require('./moneyLedgerFixture');

const line = (n, totalCents, extra = {}) => ({
  id: n, ref: `line:${n}`, totalCents, offered: false, ...extra,
});
const row = (lineRef, amountCents, paymentKey = 'p', label = 'CB') => ({
  lineRef, amountCents, paymentKey, label, paidAt: null,
});
const states = (result, n) => Array.from({ length: n }, (_, i) => result.byLine.get(`line:${i + 1}`).state);

test('rule 13 — a payment filed on no line pays the lines their own rows leave open, in line order', () => {
  const result = coverageOf({
    lines: [line(1, 600), line(2, 100)],
    allocations: [row('line:1', 180, 'bucket:deposit', 'Acompte'), row('line:2', 30, 'bucket:deposit', 'Acompte'), row(null, 490, 'settlement:1', 'Espèces + CB')],
  });
  assert.deepEqual(states(result, 2), ['paid', 'paid']);
  assert.equal(result.byLine.get('line:1').settledCents, 600);
  assert.equal(result.byLine.get('line:2').settledCents, 100);
  assert.deepEqual(result.byLine.get('line:1').payments.map((p) => p.paymentKey), ['bucket:deposit'], 'the chips are unchanged: the settlement still names no line');
  assert.deepEqual(result.payments.find((p) => p.paymentKey === 'settlement:1').lineIds, []);
});

test('rule 13 — money on no line short of the whole: the first lines read paid, the next partial, the rest none', () => {
  const result = coverageOf({ lines: [line(1, 300), line(2, 300), line(3, 300)], allocations: [row(null, 450)] });
  assert.deepEqual(states(result, 3), ['paid', 'partial', 'none']);
  assert.equal(result.byLine.get('line:2').settledCents, 150);
});

test('rule 13 — an offered line and a line that brings its own settlement are never paid by money on no line', () => {
  const result = coverageOf({
    lines: [line(1, 500, { offered: true }), line(2, 400, { status: 'due', settledCents: 0 }), line(3, 200)],
    allocations: [row(null, 1000)],
  });
  assert.deepEqual(states(result, 3), ['offered', 'none', 'paid']);
});

test('rule 12 — a refund never tints a line: a paid line stays paid after a partial refund', () => {
  const result = coverageOf({
    lines: [line(1, 1000), line(2, 1000)],
    allocations: [row('line:1', 1000), row('line:2', 1000), { lineRef: 'line:2', amountCents: -400, paymentKey: null, label: null, paidAt: null }],
  });
  assert.deepEqual(states(result, 2), ['paid', 'paid']);
  assert.equal(result.byLine.get('line:2').settledCents, 1000);
});

const cents = (euros) => Math.round(Number(euros) * 100);
const card = (amountCents) => ({ method: 'card', amountCents, internal: false });
const cashIn = (amountCents) => ({ method: 'cash', amountCents, internal: true });

function mixedStay() {
  const { id } = fiche(WITH_ACOMPTE, 'direct', { customOptions: [free(100, 'Prestation')] });
  pay(id, D);
  const bal = cents(rowOf(id).balanceAmount);
  const marked = mark(id, { ...S, expectedAmountCents: bal, tenders: [cashIn(5000), card(bal - 5000)] });
  assert.equal(marked.statusCode, 200, JSON.stringify(marked.body));
  return id;
}

test('rule 13 — acompte by bucket + solde split: no line reads partial on a settled stay', () => {
  const id = mixedStay();
  const view = ficheView(id);
  assert.equal(view.ledger.remaining, 0);
  const summary = view.storedSummary;
  assert.equal(summary.accommodationCoverage.state, 'paid');
  for (const optionLine of summary.optionLines.filter((l) => l.coverage)) assert.equal(optionLine.coverage.state, 'paid', optionLine.title);
});

test('rule 12 — a book refund on a paid line leaves it paid; the Finance card says the refund', () => {
  const { id } = fiche(WITH_ACOMPTE, 'direct', { customOptions: [free(100, 'Prestation')] });
  pay(id, D, S);
  const key = keyOf(id, 'Prestation');
  assert.ok(key, 'the register offers the line');
  assert.equal(refund(id, [{ key, amountTtc: 40 }]).statusCode, 201);
  const prestation = ficheView(id).storedSummary.optionLines.find((l) => l.title === 'Prestation');
  assert.equal(prestation.coverage.state, 'paid');
  assert.ok(db, 'fixture db');
});

test('rule 13 — the tax a settlement carries is taken off the pool first: it never pays a later line', () => {
  const result = coverageOf({ lines: [line(1, 600), line(2, 300)], allocations: [row(null, 900)], unfiledFirstCents: 400 });
  assert.deepEqual(states(result, 2), ['partial', 'none']);
  assert.equal(result.byLine.get('line:1').settledCents, 500);
});

test('rule 13 — solde split while a complement line is unpaid: the complement line reads none and Reste à payer > 0', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(3, 'Petit')] });
  const bal = cents(rowOf(id).balanceAmount);
  assert.equal(mark(id, { ...S, expectedAmountCents: bal, tenders: [cashIn(5000), card(bal - 5000)] }).statusCode, 200);
  const view = ficheView(id);
  assert.ok(view.ledger.remaining > 0);
  assert.equal(view.storedSummary.accommodationCoverage.state, 'paid');
  assert.equal(view.storedSummary.optionLines.find((l) => l.title === 'Petit').coverage.state, 'none');
});

test('rule 13 — the solde split, then the complement split (one mark carries one bucket): every line reads paid', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(3, 'Petit')] });
  const bal = cents(rowOf(id).balanceAmount);
  assert.equal(mark(id, { ...S, expectedAmountCents: bal, tenders: [cashIn(5000), card(bal - 5000)] }).statusCode, 200);
  const comp = cents(rowOf(id).complementAmount);
  const marked = mark(id, { ...C, expectedAmountCents: comp, tenders: [cashIn(100), card(comp - 100)] });
  assert.equal(marked.statusCode, 200, JSON.stringify(marked.body));
  const view = ficheView(id);
  assert.equal(view.ledger.remaining, 0);
  assert.equal(view.storedSummary.accommodationCoverage.state, 'paid');
  assert.equal(view.storedSummary.optionLines.find((l) => l.title === 'Petit').coverage.state, 'paid');
});
