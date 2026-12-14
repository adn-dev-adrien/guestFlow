/**
 * SQL moved out of server/src/domains/reservations/utils/closedStayDates.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsPropertyIdStartDateEndDateById(db, id) {
  return db.prepare('SELECT propertyId, startDate, endDate FROM reservations WHERE id = ?').get(id);
}

function findReservationsConvertedReservationIdById(db, id) {
  return db.prepare('SELECT convertedReservationId FROM reservations WHERE id = ?').get(id);
}

module.exports = {
  findReservationsPropertyIdStartDateEndDateById,
  findReservationsConvertedReservationIdById,
};
