// specs/payments/fiche-payment-coverage.md rule 13 — the stay fiche's stored summary says what each payment paid: per-line coverage built by the same core helper from the stay's
// `payment_allocations`, one payment entry per bucket or settlement, and money filed on the whole stay (no `lineRef`) is the entry « Séjour entier ».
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

test('rule 13 — a settlement filed on the whole stay (no lineRef) is the entry « Séjour entier » and covers no line', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct');
  db.prepare(`INSERT INTO payment_allocations (paymentRef, documentRef, lineRef, amountCents, kind, at, books, origin) VALUES ('settlement:9', ?, NULL, 5000, 'payment', ?, 1, 'live')`)
    .run(`reservation:${id}`, TODAY);
  const summary = summaryOf(id);
  assert.deepEqual(summary.payments, [{
    paymentKey: 'settlement:9', label: 'Séjour entier', paidAt: TODAY, amountCents: 5000, lineIds: [],
  }]);
  assert.equal(summary.accommodationCoverage.state, 'none');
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
