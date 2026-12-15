/**
 * The tourist tax a stay's installments book, in cents (specs/sas/arrival-complement-gap-lines.md rule 11): the split frozen when each was collected,
 * the stay-first, tax-last share for the others. Read only for a closed plan (the one with a rest at the arrival) that carries tax;
 * `null` otherwise. Attached to the loaded stay as `installmentsBookedTaxCents`, the rest's books follow it (rule 12).
 */
const paymentLedger = require('../ports/paymentLedger');
const { toCents } = require('../../../shared/money');

function planBookedTaxCents(db, reservation) {
  if (!reservation || Number(reservation.installmentsClosed || 0) !== 1 || !(Number(reservation.installmentsTarget || 0) > 0)) return null;
  const planTaxCents = Math.max(0, toCents(reservation.touristTaxTotal || 0) - toCents(reservation.touristTaxInComplementAmount || 0));
  if (planTaxCents <= 0) return null;
  const summary = paymentLedger.create(db).installments(reservation.id);
  if (!summary || typeof summary.bookedTaxCents !== 'function') return null;
  return summary.bookedTaxCents(planTaxCents, Math.max(0, toCents(reservation.installmentsTarget) - planTaxCents));
}

module.exports = { planBookedTaxCents };
