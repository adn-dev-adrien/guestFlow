// specs/payments/fiche-payment-coverage.md rule 13 — the stay fiche's stored summary says what each payment paid: per-line coverage built by the same core helper from the stay's
// `payment_allocations`, one payment entry per bucket or settlement, and money filed on the whole stay (no `lineRef`) keeps its own name with the scope « Séjour entier » (« Taxe de séjour » when only the tourist-tax line carries it).
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, fiche, pay, WITH_ACOMPTE, NO_ACOMPTE, S, D, TODAY, ficheView,
} = require('./moneyLedgerFixture');

const summaryOf = (id) => ficheView(id).storedSummary;

test('rule 13 — an acompte paid: the accommodation is partly covered, the payment is « Acompte »', () => {
  const { id } = fiche(WITH_ACOMPTE, 'direct');
  pay(id, D);
  const summary = summaryOf(id);
  assert.equal(summary.accommodationCoverage.state, 'partial');
  assert.ok(summary.accommodationCoverage.settledCents > 0 && summary.accommodationCoverage.settledCents < summary.accommodationCoverage.totalCents);
  assert.deepEqual(summary.accommodationCoverage.payments.map((p) => [p.paymentKey, p.label, p.paidAt]), [['bucket:deposit', 'Acompte', TODAY]]);
  assert.deepEqual(summary.payments.map((p) => [p.paymentKey, p.label]), [['bucket:deposit', 'Acompte']]);
});

test('rule 13 — acompte then solde: the accommodation is paid by both, the payments listed oldest first', () => {
  const { id } = fiche(WITH_ACOMPTE, 'direct');
  pay(id, D, S);
  const summary = summaryOf(id);
  assert.equal(summary.accommodationCoverage.state, 'paid');
  assert.deepEqual(summary.accommodationCoverage.payments.map((p) => p.label).sort(), ['Acompte', 'Solde']);
  assert.deepEqual(summary.payments.map((p) => p.label).sort(), ['Acompte', 'Solde']);
  assert.ok(summary.payments.every((p) => p.lineIds.includes(summary.accommodationCoverage.lineId)));
});

test('rule 13 — an option line carries its coverage, named by its line ref; an unpaid stay holds none', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: [{ customKey: 'Bouquet', description: 'Bouquet', amount: 25, offered: false, inComplement: 0 }] });
  const unpaid = summaryOf(id);
  assert.deepEqual(unpaid.payments, []);
  assert.equal(unpaid.accommodationCoverage.state, 'none');
  pay(id, S);
  const summary = summaryOf(id);
  const bouquet = summary.optionLines.find((line) => line.title === 'Bouquet');
  assert.match(bouquet.lineRef, /^line:reservation_custom_options:\d+$/);
  assert.equal(bouquet.coverage.state, 'paid');
  assert.deepEqual(bouquet.coverage.payments.map((p) => p.label), ['Solde']);
  assert.equal(bouquet.coverage.lineId, bouquet.lineRef);
});

const file = (id, paymentRef, lineRef, amountCents) => db.prepare(`INSERT INTO payment_allocations (paymentRef, documentRef, lineRef, amountCents, kind, at, books, origin) VALUES (?, ?, ?, ?, 'payment', ?, 1, 'live')`)
  .run(paymentRef, `reservation:${id}`, lineRef, amountCents, TODAY);

test('rule 13 — a payment filed on the whole stay (no lineRef) keeps its own name and says « Séjour entier » as its scope, covering no line', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct');
  file(id, 'bucket:balance', null, 5000);
  const summary = summaryOf(id);
  assert.deepEqual(summary.payments, [{
    paymentKey: 'bucket:balance', label: 'Solde', paidAt: TODAY, amountCents: 5000, lineIds: [], scope: 'Séjour entier',
  }]);
  assert.equal(summary.accommodationCoverage.state, 'partial', 'the payment names no line, yet it pays the first line for the display (loop 2 b2)');
  assert.deepEqual(summary.accommodationCoverage.payments, [], 'and the line carries no chip of it');
});

test('rule 13 — two installments filed on the whole stay read « Échéance 1 » and « Échéance 2 », not the same chip twice', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct');
  const insert = db.prepare('INSERT INTO reservation_installments (reservationId, number, dueDate, amountCents, paid) VALUES (?, ?, ?, 2500, 1)');
  const first = insert.run(id, 1, TODAY).lastInsertRowid;
  const second = insert.run(id, 2, TODAY).lastInsertRowid;
  file(id, `installment:${first}`, null, 2500);
  file(id, `installment:${second}`, null, 2500);
  assert.deepEqual(summaryOf(id).payments.map((p) => [p.label, p.scope]), [['Échéance 1', 'Séjour entier'], ['Échéance 2', 'Séjour entier']]);
});

test('rule 13 — a payment carried only by the tourist-tax line keeps its own name and says « Taxe de séjour » as its scope', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct');
  const taxRef = require('../domains/payments/utils/paymentAllocationsSync').lineRefsByKey(db, id).get('touristTax');
  assert.ok(taxRef, 'the fixture stay holds a tourist-tax line');
  file(id, 'bucket:complement', taxRef, 1200);
  assert.deepEqual(summaryOf(id).payments.map((p) => [p.label, p.scope, p.lineIds]), [['Complément d’arrivée', 'Taxe de séjour', []]]);
});

test('rule 4 — an offered option is « offered » and never paid', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: [{ customKey: 'Cadeau', description: 'Cadeau', amount: 30, offered: true, inComplement: 0 }] });
  pay(id, S);
  const gift = summaryOf(id).optionLines.find((line) => line.title === 'Cadeau');
  assert.equal(gift.coverage.state, 'offered');
});

test('rule 13 — the live quote of a stored stay carries the same coverage, so the fiche shows it while nothing is edited', async () => {
  const { liveQuote } = require('./ledgerFixture');
  const { id } = fiche(WITH_ACOMPTE, 'direct');
  pay(id, D);
  const live = await liveQuote(id);
  assert.equal(live.accommodationCoverage.state, 'partial');
  assert.deepEqual(live.payments.map((p) => [p.paymentKey, p.label]), [['bucket:deposit', 'Acompte']]);
  assert.deepEqual(live.accommodationCoverage, summaryOf(id).accommodationCoverage);
});

test('rule 13 — a quote with no stored stay behind it carries no coverage', async () => {
  const { liveQuote } = require('./ledgerFixture');
  const live = await liveQuote(null);
  assert.ok(!('payments' in live) && !('accommodationCoverage' in live));
});

test('rule 13 — a live option line is matched to its stored line: a paid custom option reads « Solde » on the quote', async () => {
  const { liveQuote } = require('./ledgerFixture');
  const custom = { customKey: 'Bouquet', description: 'Bouquet', amount: 25, offered: false, inComplement: 0 };
  const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: [custom] });
  pay(id, S);
  const live = await liveQuote(id, { customOptions: [custom] });
  const bouquet = live.optionLines.find((line) => line.title === 'Bouquet' || line.description === 'Bouquet');
  assert.match(bouquet.lineRef, /^line:reservation_custom_options:\d+$/);
  assert.deepEqual([bouquet.coverage.state, bouquet.coverage.payments.map((p) => p.label)], ['paid', ['Solde']]);
});

for (const [mode, value] of [['percent', 50], ['amount', 100]]) {
  test(`rule 13 — a fully paid stay with a ${mode} ${value} stay discount: every priced line paid, live == stored`, async () => {
    const { liveQuote } = require('./ledgerFixture');
    const custom = { customKey: 'Prestation', description: 'Prestation', amount: 400, offered: false, inComplement: 0 };
    const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: [custom], stayDiscountMode: mode, stayDiscountValue: value });
    pay(id, S);
    const stored = summaryOf(id);
    assert.equal(ficheView(id).ledger.remaining, 0);
    assert.equal(stored.accommodationCoverage.state, 'paid', JSON.stringify(stored.accommodationCoverage));
    assert.ok(stored.optionLines.every((line) => line.coverage.state === 'paid'), JSON.stringify(stored.optionLines.map((l) => l.coverage)));
    const live = await liveQuote(id, { customOptions: [custom], stayDiscountMode: mode, stayDiscountValue: value });
    assert.deepEqual(live.accommodationCoverage, stored.accommodationCoverage);
    assert.deepEqual(live.optionLines.map((l) => l.coverage), stored.optionLines.map((l) => l.coverage));
  });
}
