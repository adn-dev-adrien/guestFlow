/**
 * The installment plan as the pricing engine needs it (specs/payments/direct-installments.md rules 4-5, 8): how
 * much the plan schedules, how much of it is collected, whether it is entirely settled. A plain read on
 * the handle it is given — no model, no database import — so the engine stays usable on any database;
 * `null` when the reservation has no plan or the table does not exist.
 */

const installmentSummaryModel = require('../models/installmentSummaryModel');
const { taxShares, frozenTaxOf } = require('./installmentPlan');
function readInstallmentSummary(db, reservationId) {
  if (!db || !reservationId || Number(reservationId) <= 0) return null;
  // `amountEdited` is the pin of rule 9a; a schema that predates it has no pinned installment, hence no closed plan.
  const read = (floating, pinned) => installmentSummaryModel.countReservationInstallmentsByReservationId(db, floating, pinned, Number(reservationId));
  let row;
  try {
    try {
      row = read('COALESCE(SUM(CASE WHEN paid = 0 AND COALESCE(amountEdited, 0) = 0 THEN 1 ELSE 0 END), 0)',
        `COALESCE((SELECT amountEdited FROM reservation_installments WHERE reservationId = ${Number(reservationId)} ORDER BY number DESC LIMIT 1), 0)`);
    } catch {
      row = read('COALESCE(SUM(CASE WHEN paid = 0 THEN 1 ELSE 0 END), 0)', '0');
    }
  } catch {
    return null;
  }
  if (!row || row.count === 0) return null;
  const summary = {
    count: row.count,
    scheduled: row.scheduledCents / 100,
    paid: row.paidCents / 100,
    allPaid: row.paidCents === row.scheduledCents,
    // Rule 53 — none of the installments adjusts: what the plan does not cover is paid at the arrival. It survives full payment: a plan
    // whose last installment is pinned stays closed once paid (loop r1 C14).
    closed: row.floatingCount === 0 && (row.unpaidCount > 0 || Number(row.lastPinned) === 1),
  };
  // specs/sas/arrival-complement-gap-lines.md rules 10-11 — the tax the plan's installments book (frozen when collected, stay first tax last for the
  // others), in cents, read only when asked: the arrival complement's rest books the tax they did not. Not enumerable: the summary stays plain data.
  Object.defineProperty(summary, 'bookedTaxCents', {
    value(planTaxCents, stayCents) {
      const rows = installmentSummaryModel.listReservationInstallmentsForTaxByReservationId(db, Number(reservationId));
      return taxShares(planTaxCents, rows.map((r) => Number(r.amountCents)), { stayCents, frozen: frozenTaxOf(rows) }).reduce((sum, c) => sum + c, 0);
    },
  });
  return summary;
}

module.exports = { readInstallmentSummary };
