/**
 * A payment received on a link withdrawn by hand, AFTER its withdrawal (specs/payments/payment-link-lifecycle.md rule 56,
 * decided by Adrien 2026-10-31). The poll found it paid (rule 8 alert): the money is not the stay's, and no new
 * payment request of the stay leaves until the operator settles it.
 *
 *   unsettledWithdrawnRefusal(database, stayId) → { httpStatus: 409, error: 'UNSETTLED_WITHDRAWN_PAYMENT', message } | null
 *   settleWithdrawnPayment(linkId, { database, paymentLinksModel, outcome: 'stay' | 'refunded', bookPaid }) → { link }
 *     (`stay` refused 409 `INSTALLMENT_PLAN_IN_PLACE` for an acompte / solde / séjour link of a stay with a plan, rule 63)
 *   planHoldsBucketPayment(database, link) → an acompte / solde / séjour link of a stay (or its devis) that has a plan
 *
 * Unsettled: `status = 'cancelled'`, `cancelReason` `operator` — or `dates-taken`, a bucket payment held beside an
 * installment plan (rule 63, audit R11 M1) — and a `paidAt`. Settled: `refunded` turns the reason
 * into `refunded` (the money stays off the stay, the payment id stays on the row); `stay` books it as the stay's
 * money through `bookPaid(link, payment)`, the poll's late booking of its reason (`cancelled → paid`) — refused (409
 * `STAY_READ_ONLY`) on a cancelled or set-aside stay, where only the refund is recorded.
 */

const { LINK_REASONS } = require('../../../shared/paymentLinks');
const { withConvertedDevis } = require('../../clients/utils/deletionGuard');
const withdrawnPaymentsModel = require('../models/withdrawnPaymentsModel');

const UNSETTLED = Object.freeze({
  httpStatus: 409,
  error: 'UNSETTLED_WITHDRAWN_PAYMENT',
  message: 'Paiement reçu sur un lien retiré : à traiter avant toute nouvelle demande.',
});

const UNSETTLED_REASONS = [LINK_REASONS.OPERATOR, LINK_REASONS.DATES_TAKEN];
const UNSETTLED_SQL = `status = 'cancelled' AND cancelReason IN (${UNSETTLED_REASONS.map(() => '?').join(', ')}) AND paidAt IS NOT NULL`;
const OUTCOMES = new Set(['stay', 'refunded']);

function unsettledWithdrawnRefusal(database, stayId) {
  const owners = withConvertedDevis(database, [Number(stayId)]);
  const hit = withdrawnPaymentsModel.findPaymentLinksByReservationId(database, owners.map(() => '?').join(', '), UNSETTLED_SQL, ...owners, ...UNSETTLED_REASONS);
  return hit ? { ...UNSETTLED } : null;
}

const isUnsettled = (link) => Boolean(link) && link.status === 'cancelled' && UNSETTLED_REASONS.includes(link.cancelReason) && Boolean(link.paidAt);

// The stay the link answers for is cancelled or set aside (a devis converted into one included): refund only (O2, O4).
function stayIsReadOnly(database, stayId) {
  const { stayKindOf, READ_ONLY_KINDS } = require('./paymentLinkWithdrawal');
  return READ_ONLY_KINDS.has(stayKindOf(database, stayId));
}

// Rule 63 (Adrien, 2026-10-31) — once a stay has an installment plan, an acompte / solde / séjour payment cannot be
// its money: the plan holds the whole pre-arrival amount. It is refunded, or recorded after the plan is deleted.
const BUCKET_TYPES = new Set(['deposit', 'balance', 'full']);
const PLAN_IN_PLACE = Object.freeze({
  httpStatus: 409,
  error: 'INSTALLMENT_PLAN_IN_PLACE',
  message: 'Échéancier en place : rembourser, ou supprimer l’échéancier d’abord.',
});
function planHoldsBucketPayment(database, link) {
  if (!BUCKET_TYPES.has(String(link.type))) return false;
  const owner = withdrawnPaymentsModel.findReservationsById(database, Number(link.reservationId));
  const stayId = owner && owner.convertedReservationId ? owner.convertedReservationId : link.reservationId;
  return Boolean(withdrawnPaymentsModel.findReservationInstallmentsByReservationId(database, Number(stayId)));
}

// Rule 75 — the payment the provider refunded is an obligation opened then settled (O-5): the money came in and went back, the
// books never saw it (no journal entry). A devis never booked is `neverBooked`; a stay's own withdrawn link is `withdrawnLink`.
function recordRefundedPayment(database, link) {
  const finance = require('../ports/finance');
  const cents = Number(link.amountCents || 0);
  if (!finance.refundObligationsReadyIn(database) || !(cents > 0) || finance.refundObligationForLinkIn(database, link.id, 'withdrawnLink') || finance.refundObligationForLinkIn(database, link.id, 'neverBooked')) return;
  const { stayKindOf } = require('./paymentLinkWithdrawal');
  const origin = stayKindOf(database, link.reservationId) === 'devis' ? 'neverBooked' : 'withdrawnLink';
  finance.openThenSettleRefundObligationIn(database, { reservationId: Number(link.reservationId), origin, paymentLinkId: Number(link.id), amountCents: cents, reason: 'lien retiré' }, 'provider');
}

async function settleWithdrawnPayment(linkId, { database, paymentLinksModel, outcome, bookPaid }) {
  if (!OUTCOMES.has(outcome)) throw { httpStatus: 400, error: 'INVALID_OUTCOME', message: 'Issue invalide (stay/refunded).' };
  const link = paymentLinksModel.findById(Number(linkId));
  if (!link) throw { httpStatus: 404, error: 'LINK_NOT_FOUND', message: 'Lien de paiement introuvable.' };
  if (!isUnsettled(link)) throw { httpStatus: 409, error: 'NOTHING_TO_SETTLE', message: 'Aucun paiement à traiter sur ce lien.' };
  // Review of #902 (O2) — a cancelled or set-aside stay can record the refund, never take the money as its own.
  if (outcome === 'stay' && stayIsReadOnly(database, link.reservationId)) {
    throw { httpStatus: 409, error: 'STAY_READ_ONLY', message: 'Séjour en lecture seule : paiement à rembourser.' };
  }
  if (outcome === 'stay' && planHoldsBucketPayment(database, link)) throw { ...PLAN_IN_PLACE };
  // Loop t1 D-6 — an outside sale's link has no stay: its money is the sale document's, settled from the sale.
  if (link.reservationId == null || link.saleRef) throw { httpStatus: 409, error: 'SALE_LINK', message: 'Lien d’une vente hors séjour : à traiter depuis la vente.' };
  if (outcome === 'refunded') {
    // The reason and the register move together: a refused obligation leaves the link unsettled.
    database.transaction(() => {
      const info = withdrawnPaymentsModel.updatePaymentLinksCancelReason(database, UNSETTLED_SQL, LINK_REASONS.REFUNDED, link.id, ...UNSETTLED_REASONS);
      if (Number(info.changes) === 0) throw { httpStatus: 409, error: 'NOTHING_TO_SETTLE', message: 'Aucun paiement à traiter sur ce lien.' };
      recordRefundedPayment(database, link);
    })();
  } else {
    await bookPaid(link, { paid: true, paymentId: link.providerPaymentId, paidAt: link.paidAt });
  }
  return { link: paymentLinksModel.findById(link.id) };
}

module.exports = { unsettledWithdrawnRefusal, settleWithdrawnPayment, isUnsettled, stayIsReadOnly, planHoldsBucketPayment, UNSETTLED };
