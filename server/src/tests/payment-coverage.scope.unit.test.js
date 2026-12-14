// specs/payments/fiche-payment-coverage.md rule 13 — `coverageOf` qualifies (`scope`) a payment that paid no line, only when the caller asks for it:
// the whole-document word by default, the name of a ref that is no line (the tourist tax) when that is all the payment is on.
const test = require('node:test');
const assert = require('node:assert/strict');
const { coverageOf } = require('../domains/payments/utils/paymentCoverage');

const lines = [{ ref: 'line:a', totalCents: 1000, offered: false }];
const row = (paymentKey, lineRef, amountCents = 500) => ({
  lineRef, amountCents, paymentKey, label: paymentKey, paidAt: null,
});

test('rule 13 — without wholeScope no payment carries a scope', () => {
  const { payments } = coverageOf({ lines, allocations: [row('p1', null)] });
  assert.ok(!('scope' in payments[0]));
});

test('rule 13 — a payment on no line takes wholeScope, one on a line takes none', () => {
  const { payments } = coverageOf({ lines, allocations: [row('p1', null), row('p2', 'line:a')], wholeScope: 'Séjour entier' });
  assert.equal(payments.find((p) => p.paymentKey === 'p1').scope, 'Séjour entier');
  assert.ok(!('scope' in payments.find((p) => p.paymentKey === 'p2')));
});

test('rule 13 — a payment only on a named ref says that name, a mix with the whole document falls back to wholeScope', () => {
  const scopes = new Map([['line:tax', 'Taxe de séjour']]);
  const { payments } = coverageOf({
    lines, allocations: [row('p1', 'line:tax'), row('p2', 'line:tax'), row('p2', null)], wholeScope: 'Séjour entier', scopes,
  });
  assert.equal(payments.find((p) => p.paymentKey === 'p1').scope, 'Taxe de séjour');
  assert.equal(payments.find((p) => p.paymentKey === 'p2').scope, 'Séjour entier');
});
