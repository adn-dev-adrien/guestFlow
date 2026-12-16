/**
 * SQL moved out of server/src/domains/payments/utils/paymentEffectDeps.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, id) {
  return db.prepare('SELECT id, propertyId, startDate, endDate, checkInTime, checkOutTime FROM read_reservations WHERE id = ?').get(id);
}

module.exports = {
  findReservationsById,
};
