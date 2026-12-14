/**
 * SQL moved out of server/src/domains/payments/utils/installmentSync.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsInstallmentsTargetById(db, id) {
  return db.prepare('SELECT installmentsTarget FROM reservations WHERE id = ?').get(id);
}

function findReservationsById2(db, id) {
  return db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
}

module.exports = {
  findReservationsInstallmentsTargetById,
  findReservationsById2,
};
