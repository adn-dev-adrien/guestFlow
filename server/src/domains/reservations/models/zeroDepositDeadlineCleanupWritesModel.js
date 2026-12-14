/**
 * SQL moved out of server/src/domains/payments/utils/zeroDepositDeadlineCleanup.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function updateReservationsDepositDueDate(db) {
  return db.prepare(`
    UPDATE reservations SET depositDueDate = NULL
     WHERE COALESCE(kind, 'reservation') = 'reservation'
       AND depositDueDate IS NOT NULL
       AND ROUND(COALESCE(depositAmount, 0) * 100) = 0
       AND COALESCE(depositPaid, 0) = 0
       AND depositPaidDate IS NULL
  `).run();
}

module.exports = {
  updateReservationsDepositDueDate,
};
