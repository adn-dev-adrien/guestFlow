// specs/payments/cheque-planned-bank-date.md rule 10, single-payment-at-check-in.md rule 8 — a cheque that replaces part of a single CB
// payment ends it: the bank no longer expects the old CB total on top of the cheque.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['accounting-export', 'sas', 'online-payment'])) return;
const { db, TODAY, planned, settlements, arrive } = require('./chequeSasExportFixture');
const { fiche, forced, WITH_ACOMPTE } = require('./moneyLedgerFixture');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');
const { parseGroup } = require('../domains/pricing/utils/arrivalPaymentGroup');
const { receiptsOfReservation } = require('../plugins/online-payment/reconciliation/expectedReceipts');

test('a cheque replacing the stay part of a single CB payment dissolves it: the bank expects the CB complement and the cheque, no « Paiement unique »', () => {
  const stay = fiche(WITH_ACOMPTE, 'direct', { customOptions: [forced(30)] });
  db.prepare("UPDATE reservations SET startDate = ?, endDate = date(?, '+2 day') WHERE id = ?").run(TODAY, TODAY, stay.id);
  assert.equal(arrive(stay.id, { arrivalPaymentMode: 'card' }).statusCode, 200);
  assert.equal(arrive(stay.id, { arrivalPaymentSplit: true, stayPaymentCheque: { plannedBankDate: planned }, complementSettled: true }).statusCode, 200);
  const full = db.prepare('SELECT * FROM reservations WHERE id = ?').get(stay.id);
  assert.equal(full.arrivalPaymentGroup, null);
  const receipts = receiptsOfReservation(full, {
    buildLedger, parseGroup, links: [], today: TODAY, settlements: settlements.listFor(stay.id),
  });
  assert.equal(receipts.some((r) => r.ledgerKey === 'group'), false);
  const expectedCents = receipts.reduce((sum, r) => sum + Number(r.expectedCents || 0), 0);
  assert.equal(expectedCents, Math.round((full.depositAmount + full.balanceAmount + full.complementAmount) * 100));
});
