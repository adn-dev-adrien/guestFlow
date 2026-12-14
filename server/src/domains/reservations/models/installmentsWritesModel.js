/**
 * SQL moved out of server/src/domains/payments/models/installmentsModel.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function updateReservationsInstallmentsClosed(db, pa0, id) {
  return db.prepare('UPDATE reservations SET installmentsClosed = ? WHERE id = ?').run(pa0, id);
}

function updateReservationsInstallmentsPaidAmount(db, id) {
  return db.prepare('UPDATE reservations SET installmentsPaidAmount = 0, installmentsUnpaidAmount = 0, installmentsTarget = 0, installmentsLastPaidDate = NULL WHERE id = ?').run(id);
}

function updateReservationsInstallmentsPaidAmount2(db, pa0, pa1, pa2, last, id) {
  return db.prepare('UPDATE reservations SET installmentsPaidAmount = ?, installmentsUnpaidAmount = ?, installmentsTarget = ?, installmentsLastPaidDate = ? WHERE id = ?').run(pa0, pa1, pa2, last, id);
}

module.exports = {
  updateReservationsInstallmentsClosed,
  updateReservationsInstallmentsPaidAmount,
  updateReservationsInstallmentsPaidAmount2,
};
