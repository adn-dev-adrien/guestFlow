// specs/payments/fiche-payment-coverage.md rule 15b (amended 2026-12-10, loop 2 r4, reservations-calendar-sas-e2) — a negative share of a payment (the tourist tax that fell after the solde, netted by the next
// entry) lowers the payment's amount and pays nothing: the chip says the money collected, and the lines the stay is fully paid on read paid.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PCT } = require('./touristTaxLoopFixture');
const {
  NO_ACOMPTE, PLATFORM, S, C, fiche, put, pay, storedEndOfStayPaid,
} = require('../plugins/accounting-export/tests/journalFixture');
const { ficheView } = require('./moneyLedgerFixture');
const { coverageOf } = require('../utils/paymentCoverage');

const chipsOf = (id) => ficheView(id).storedSummary.payments.map((p) => [p.label, p.amountCents]);
const unpaidLines = (id) => {
  const summary = ficheView(id).storedSummary;
  return [summary.accommodationCoverage, ...[...(summary.optionLines || []), ...(summary.resourceLines || [])].map((l) => l.coverage)].filter((c) => c && c.state !== 'paid' && c.state !== 'offered');
};
const line = (ref, totalCents) => ({ id: ref, ref, totalCents, offered: false });
const row = (lineRef, amountCents, paymentKey = 'bucket:complement') => ({ lineRef, amountCents, paymentKey, label: 'Complément d’arrivée', paidAt: '2026-12-01' }); // date-literal-ok: a label date handed to a pure function, nothing compares it with today

test('rule 15b — coverageOf: a payment\'s chip adds up its rows with their sign; the negative row pays no line', () => {
  const result = coverageOf({ lines: [line('a', 4000), line('tax', 996)], allocations: [row('a', 4000), row('tax', -996)] });
  assert.equal(result.payments[0].amountCents, 3004);
  assert.equal(result.byLine.get('a').settledCents, 4000);
  assert.equal(result.byLine.get('tax').settledCents, 0);
});

test('rule 15b — a complement collected after a child lowered the tax: the chip is the money collected, 30,04 €', async () => {
  const stay = fiche(PCT, 'direct', { adults: 2 });
  pay(stay.id, S);
  await put(stay, { children: 1 });
  pay(stay.id, C);
  const chips = chipsOf(stay.id);
  const complement = chips.find(([label]) => /Complément/.test(label));
  assert.equal(complement[1], 3004);
  assert.deepEqual(unpaidLines(stay.id), []);
});

test('rule 15b — the same with a line forced to the arrival: 80,04 €; per person (3 adults → 2 + 2 children): 37,60 €', async () => {
  const forced = fiche(PCT, 'direct', { adults: 2, customOptions: [{ customKey: 'Bois', description: 'Bois', amount: 50, offered: false, inComplement: 1 }] });
  pay(forced.id, S);
  await put(forced, { children: 1 });
  pay(forced.id, C);
  assert.equal(chipsOf(forced.id).find(([label]) => /Complément/.test(label))[1], 8004);
  const perPerson = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(perPerson.id, S);
  await put(perPerson, { adults: 2, children: 2 });
  pay(perPerson.id, C);
  assert.equal(chipsOf(perPerson.id).find(([label]) => /Complément/.test(label))[1], 3760);
});

test('rule 15b — the end of stay carries the fall (owner-mode platform, tax forced to the complement): « Reste à payer » 0 and every line paid, never « partiel »', async () => {
  const owner = fiche(PCT, PLATFORM.owner, { adults: 2, platformGrossAmount: 650 });
  pay(owner.id, S, C);
  await put(owner, { children: 1 });
  storedEndOfStayPaid(owner.id);
  assert.equal(ficheView(owner.id).ledger.remaining, 0);
  assert.deepEqual(unpaidLines(owner.id), []);
  const forcedTax = fiche(PCT, 'direct', { adults: 2, touristTaxInComplement: true });
  pay(forcedTax.id, S, C);
  await put(forcedTax, { children: 1 });
  storedEndOfStayPaid(forcedTax.id);
  assert.equal(ficheView(forcedTax.id).ledger.remaining, 0);
  assert.deepEqual(unpaidLines(forcedTax.id), []);
});
