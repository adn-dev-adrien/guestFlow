/**
 * The core's payment mark, callable without a request (specs/accounting/qonto-bank-reconciliation.md rule 34).
 *
 * « Marquer perçu » of the fiche is `PATCH /reservations/:id/payment`; a plugin that records a payment
 * the operator confirmed must go through the very same code — every guard, the contribution capture, the
 * payout and commission written with the solde (and their history entry) — not through a copy of it.
 * `updatePayment` writes no history entry for the acompte or solde mark itself: the paid flag and its
 * date are the trace. This adapter hands `updatePayment` a request-shaped object and returns what it
 * would have answered, so the fiche's behaviour is untouched.
 */

const financePort = require('../ports/finance');
const paymentsPort = require('../ports/payments');
const { computePlatformCommission } = require('./platformCommission');

/**
 * @param {object} p
 * @param {number} p.reservationId
 * @param {object} p.body   the PATCH body (`balancePaid`, `balancePaidDate`, `expectedAmountCents`…), or
 *                       `{ installmentId, installmentPaidDate, installmentMethod }` to mark one installment
 * @param {object} p.user   the signed operator (`req.user`)
 * @returns {{ status: number, body: object }}
 */
function applyPaymentMark({ reservationId, body, user }) {
  // Required lazily: the controller pulls most of the core, and this module is loaded by the SDK.
  const controller = require('../controllers/reservationsController');
  let status = 200;
  let payload = null;
  const res = {
    status(code) { status = code; return res; },
    json(value) { payload = value; return res; },
  };
  // specs/payments/direct-installments.md rule 38 — an installment is marked through its own handler, same guards.
  if (body && body.installmentId != null) {
    paymentsPort.installmentsController.markPaid({
      params: { id: String(reservationId), installmentId: String(body.installmentId) },
      body: { paidDate: body.installmentPaidDate, method: body.installmentMethod || 'transfer' },
      user,
    }, res);
    return { status, body: payload };
  }
  controller.updatePayment({ params: { id: String(reservationId) }, body: { ...body }, user }, res);
  return { status, body: payload };
}

/**
 * specs/payments/reservation-refunds.md rule 52 — whether taking back these marks (`flags`) or this much of a plan (`installmentCents`)
 * would leave book refunds above what stays collected: the refusal, or null. For a caller that takes a mark back without the PATCH.
 */
function takeBackRefusal(reservationId, { flags = [], installmentCents = 0 } = {}) {
  const row = require('../models/reservationsModel').getRow(Number(reservationId));
  if (!row) return null;
  const changes = Object.fromEntries(flags.map((flag) => [flag, 0]));
  if (installmentCents > 0) changes.installmentsPaidAmount = (Math.round(Number(row.installmentsPaidAmount || 0) * 100) - installmentCents) / 100;
  const { untickRefusal } = require('./refundUntickGuard');
  return untickRefusal(row, changes, financePort.refundsModel.listByReservation(Number(reservationId)))
    // specs/payments/mixed-method-payments.md rule 43 — nor a split payment matched at the bank.
    || paymentsPort.paymentSettlementService.takeBackReconciledRefusal(row, changes);
}

module.exports = { applyPaymentMark, computePlatformCommission, takeBackRefusal };
