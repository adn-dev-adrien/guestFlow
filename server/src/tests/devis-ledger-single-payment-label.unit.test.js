// specs/payments/quote-full-or-installments.md rule 31 — a devis that offers its installments names its single-payment ledger line « Paiement en une fois », never a second « Solde ».
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');

// date-literal-ok: fixed payload, nothing compares with today
const quote = (over = {}) => ({
  depositAmount: 0, balanceAmount: 1934.4, complementAmount: 0, endOfStayComplementTotal: 0,
  preArrivalAmount: 1934.4, accommodationPreArrival: 1884, depositDueDate: '2026-12-27', balanceDueDate: '2026-12-27', platformTakesDeposit: false, // date-literal-ok: fixed payload
  ...over,
});
const live = { kind: 'devis', platform: 'direct' };
// date-literal-ok: fixed payload, nothing compares with today
const offer = { full: { amount: 1934.4, dueDate: '2026-12-27' }, installments: [{ number: 1 }, { number: 2 }, { number: 3 }] }; // date-literal-ok: fixed payload
const balanceLabel = (q) => buildLedger({ row: null, quote: q, live, cautionAmount: 0, today: '2026-12-26' }).rows.find((r) => r.key === 'balance').label;

test('devis offering installments: the single-payment line is « Paiement en une fois »', () => {
  assert.equal(balanceLabel(quote({ paymentOffer: offer })), 'Paiement en une fois');
});

test('devis not offering installments keeps « Solde »', () => {
  assert.equal(balanceLabel(quote({ paymentOffer: { full: offer.full, installments: null } })), 'Solde');
  assert.equal(balanceLabel(quote()), 'Solde');
});
