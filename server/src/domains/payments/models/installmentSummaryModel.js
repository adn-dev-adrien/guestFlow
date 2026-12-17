/**
 * SQL moved out of server/src/domains/payments/utils/installmentSummary.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function countReservationInstallmentsByReservationId(db, floating, pinned, reservationId) {
  return db.prepare(`
    SELECT COUNT(*) AS count,
           COALESCE(SUM(amountCents), 0) AS scheduledCents,
           COALESCE(SUM(CASE WHEN paid = 1 THEN amountCents ELSE 0 END), 0) AS paidCents,
           COALESCE(SUM(CASE WHEN paid = 0 THEN 1 ELSE 0 END), 0) AS unpaidCount,
           ${floating} AS floatingCount,
           ${pinned} AS lastPinned
      FROM reservation_installments WHERE reservationId = ?`).get(reservationId);
}

// The plan's rows in order, for the shares of the tourist tax (the frozen split is the one stored when an installment was collected).
function listReservationInstallmentsForTaxByReservationId(db, reservationId) {
  try {
    return db.prepare('SELECT amountCents, paid, paidSplit FROM reservation_installments WHERE reservationId = ? ORDER BY number').all(reservationId);
  } catch {
    return db.prepare('SELECT amountCents, paid, NULL AS paidSplit FROM reservation_installments WHERE reservationId = ? ORDER BY number').all(reservationId);
  }
}

// The two figures of the stay's row that name the tax of its plan: the plan's target and the tax rate frozen on the stay.
function findPlanTaxFactsByReservationId(db, reservationId) {
  return db.prepare('SELECT installmentsTarget, touristTaxRate FROM read_reservations WHERE id = ?').get(reservationId);
}

module.exports = {
  findPlanTaxFactsByReservationId,
  listReservationInstallmentsForTaxByReservationId,
  countReservationInstallmentsByReservationId,
};
