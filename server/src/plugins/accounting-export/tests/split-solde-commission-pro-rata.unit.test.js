// specs/accounting/accounting-books-the-money-collected.md rule 18 (accounting-export-d3, decision D-L2-11) — on a counts-as-direct channel with a
// commission and a solde paid partly in the caisse interne, the commission counts pro rata of the share on the books, in the journal
// (`scaleEntry`) AND in « Encaissé » (`comptaCollected`): the client account debit equals Encaissé.
const test = require('node:test');
const assert = require('node:assert/strict');
const { comptaCollected, remainingToPay } = require('../../../domains/reservations/utils/reservationSettlement');
const financeModel = require('../../../domains/finance/models/financeModel');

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

test('rule 18 — a geste commercial alone keeps its whole commission (journal 527,29 = Encaissé)', () => {
  // 654,80 − 30,01 geste = 624,79 received by card; commission 97,50 whole; 654,80 − 97,50 − 30,01 = 527,29.
  assert.equal(comptaCollected(row({ splitWaivedAmount: 30.01 })), 527.29);
});

test('rule 18 — caisse 30,01 + card + geste 30,01 : the commission is off the books only for the caisse share (journal 501,96)', () => {
  assert.equal(comptaCollected(row({ splitOffBooksAmount: 30.01, splitWaivedAmount: 30.01 })), 501.96);
});

test('rule 18 — a reste à percevoir alone takes its share of the commission off the books', () => {
  // 654,80 − 100 due = 554,80 on the books; commission 97,50 × 554,80/654,80 = 82,61 ; 654,80 − 82,61 − 100.
  assert.equal(comptaCollected(row({ splitShortfallDue: 100 })), 472.19);
});

test('rule 18 — comptaCollected + remainingToPay === totalSejour on every split shape (Synthèse and Encaissé agree)', () => {
  for (const over of [{ splitOffBooksAmount: 30.01 }, { splitWaivedAmount: 30.01 }, { splitOffBooksAmount: 30.01, splitWaivedAmount: 30.01 }, { splitShortfallDue: 30.01 }]) {
    const r = row({ balanceAmount: 654.8, ...over });
    assert.equal(Math.round((comptaCollected(r) + remainingToPay(r)) * 100) / 100, financeModel.helpers.totalSejour(r), JSON.stringify(over));
  }
});
