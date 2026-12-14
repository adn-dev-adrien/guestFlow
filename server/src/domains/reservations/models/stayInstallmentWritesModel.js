/**
 * Writes of the installment and deposit-deadline columns of `reservations` (installment sync, override guard, installments controller, zero-deposit cleanup).
 * Merged from the per-caller files of lot 5 (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function updateReservationsComplementAmountOverride(db, id) {
  return db.prepare('UPDATE reservations SET complementAmountOverride = NULL WHERE id = ?').run(id);
}

function updateReservationsComplementAmount(db, complementAmount, id) {
  return db.prepare("UPDATE reservations SET complementAmount = ?, updatedAt = datetime('now') WHERE id = ?").run(complementAmount, id);
}

function updateReservationsInstallmentsClosed(db, pa0, id) {
  return db.prepare('UPDATE reservations SET installmentsClosed = ? WHERE id = ?').run(pa0, id);
}

function updateReservationsInstallmentsPaidAmount(db, id) {
  return db.prepare('UPDATE reservations SET installmentsPaidAmount = 0, installmentsUnpaidAmount = 0, installmentsTarget = 0, installmentsLastPaidDate = NULL WHERE id = ?').run(id);
}

function writeInstallmentsPaidTotals(db, pa0, pa1, pa2, last, id) {
  return db.prepare('UPDATE reservations SET installmentsPaidAmount = ?, installmentsUnpaidAmount = ?, installmentsTarget = ?, installmentsLastPaidDate = ? WHERE id = ?').run(pa0, pa1, pa2, last, id);
}

function updateReservationsDepositAmount(db, depositAmount, balanceAmount, pa2, pa3, id) {
  return db.prepare(`
      UPDATE reservations
         SET depositAmount = ?, balanceAmount = ?, depositDueDate = ?, balanceDueDate = ?, updatedAt = datetime('now')
       WHERE id = ?`).run(depositAmount, balanceAmount, pa2, pa3, id);
}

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
  updateReservationsComplementAmountOverride,
  updateReservationsComplementAmount,
  updateReservationsInstallmentsClosed,
  updateReservationsInstallmentsPaidAmount,
  writeInstallmentsPaidTotals,
  updateReservationsDepositAmount,
  updateReservationsDepositDueDate,
};
