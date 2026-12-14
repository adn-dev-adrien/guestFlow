/**
 * SQL moved out of server/src/domains/payments/controllers/installmentsController.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function updateReservationsDepositAmount(db, depositAmount, balanceAmount, pa2, pa3, id) {
  return db.prepare(`
      UPDATE reservations
         SET depositAmount = ?, balanceAmount = ?, depositDueDate = ?, balanceDueDate = ?, updatedAt = datetime('now')
       WHERE id = ?`).run(depositAmount, balanceAmount, pa2, pa3, id);
}

function updateReservationsComplementAmount(db, complementAmount, id) {
  return db.prepare("UPDATE reservations SET complementAmount = ?, updatedAt = datetime('now') WHERE id = ?").run(complementAmount, id);
}

module.exports = {
  updateReservationsDepositAmount,
  updateReservationsComplementAmount,
};
