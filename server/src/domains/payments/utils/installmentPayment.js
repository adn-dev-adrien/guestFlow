/**
 * The one way an installment is recorded as collected (specs/payments/direct-installments.md rules 15-16).
 *
 * A link paid online and a payment ticked by hand on the fiche both end here: the installment is flipped
 * once (a replayed webhook records nothing twice), the stay's aggregates follow, the installment's open
 * link is retired, the other requests' links on the nights the stay now holds are withdrawn (rule 32 of
 * specs/payments/payment-link-lifecycle.md), and `reservation.paid` is announced like for the other buckets.
 */

const { buildModel } = require('../models/installmentsModel');
const { buildModel: buildLinksModel } = require('../models/paymentLinksModel');
const { rebalanceStored, restampComplementFromEngine } = require('./installmentSync');
const { todayIso } = require('../../../shared/localDate');
const { computeInstallmentPaidSplit } = require('./installmentPaidSplit');

/**
 * @param {{ db: object, emit?: Function }} deps
 * @param {{ installmentId: number, paidDate?: string, method: string, amountCents?: number }} payment
 *   `amountCents` is the money really received when it differs from the installment (a link retired for an
 *   amount change, paid anyway): the installment then takes that amount, pinned.
 * @returns {{ found: boolean, flipped: boolean, reservationId?: number }}  `found: false` — the installment
 *   is gone (plan removed or resized): the money has no row to land on.
 */
function recordInstallmentPayment({ db, emit }, { installmentId, paidDate, method, amountCents = null }) {
  const model = buildModel(db);
  const row = model.findById(installmentId);
  if (!row) return { found: false, flipped: false };
  let flipped = false;
  db.transaction(() => {
    if (Number(row.paid) === 1) return;
    const differs = amountCents != null && Number(amountCents) !== Number(row.amountCents);
    if (differs) model.updateRow(installmentId, { amountCents: Number(amountCents), amountEdited: 1 });
    flipped = model.markPaid(installmentId, { paidDate: paidDate || todayIso(), method }).flipped;
    if (flipped && differs) {
      rebalanceStored(db, row.reservationId);
      // Rule 17 — the re-spread may have moved the other unpaid rows: the links still billing their old amount are retired
      // (the remote-cancel marker stays, the poll deactivates them).
      const links = buildLinksModel(db);
      for (const other of model.listFor(row.reservationId)) {
        if (Number(other.paid) !== 1) links.retireForAmountChange(row.reservationId, 'installment', other.amountCents, other.id);
      }
      // Rule 54 — every other unpaid installment pinned: nothing moved, the plan reads closed and its shortfall is the complement's.
      restampComplementFromEngine(db, row.reservationId);
    }
    // Rule 47 — the books read this split, never a live one: a later save cannot move the entry.
    if (flipped) model.setPaidSplit(installmentId, computeInstallmentPaidSplit(db, installmentId));
  }).immediate();
  if (flipped) {
    buildLinksModel(db).retireSettled();
    // specs/payments/payment-link-lifecycle.md rules 32, 37 (audit R11-1) — a paid échéance makes the stay hold its nights, and
    // beside a plan it is the only payment that can arrive: the unpaid requests on those nights lose their links now.
    require('../../reservations/utils/datesTaken').withdrawForStay(db, row.reservationId);
    if (emit) emit('reservation.paid', { reservationId: row.reservationId, bucket: 'installment' });
  }
  return { found: true, flipped, reservationId: row.reservationId };
}

module.exports = { recordInstallmentPayment };
