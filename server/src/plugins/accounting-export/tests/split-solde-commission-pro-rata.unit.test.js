// specs/accounting/accounting-books-the-money-collected.md rule 18 (accounting-export-d3, decision D-L2-11) — on a counts-as-direct channel with a
// commission and a solde paid partly in the caisse interne, the commission counts pro rata of the share on the books, in the journal
// (`scaleEntry`) AND in « Encaissé » (`comptaCollected`): the client account debit equals Encaissé.
const test = require('node:test');
const assert = require('node:assert/strict');
const { comptaCollected } = require('../../../utils/reservationSettlement');

const row = (over = {}) => ({
  depositPaid: 0, balancePaid: 1, balancePaidCash: 0, balanceAmount: 654.8, platformCommissionAmount: 97.5,
  splitOffBooksAmount: 0, splitWaivedAmount: 0, splitShortfallDue: 0, ...over,
});

test('rule 18 — a solde with 30,01 € in the caisse interne subtracts only the commission share of the money on the books', () => {
  // 654,80 − 30,01 = 624,79 on the books; commission 97,50 × 624,79 / 654,80 = 93,03.
  assert.equal(comptaCollected(row({ splitOffBooksAmount: 30.01 })), 531.76);
});

test('rule 18 — without a split the whole commission is subtracted, as before', () => {
  assert.equal(comptaCollected(row()), 557.3);
});

test('rule 18 — a solde wholly off the books subtracts no commission (nothing was collected)', () => {
  assert.equal(comptaCollected(row({ balancePaidCash: 1 })), 0);
});
