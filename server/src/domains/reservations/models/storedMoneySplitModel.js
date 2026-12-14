/**
 * SQL moved out of server/src/domains/reservations/utils/storedMoneySplit.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function listReservationOptionsByReservationId(db, id) {
  return db.prepare(`
    SELECT optionId, totalPrice, COALESCE(offered, 0) AS offered,
      COALESCE(inComplement, 0) AS inComplement, acompteContribTtc, soldeContribTtc
    FROM reservation_options WHERE reservationId = ?
  `).all(id);
}

function listReservationCustomOptionsByReservationId(db, notDepartureCharge, id) {
  return db.prepare(`
    SELECT id AS customOptionId, description AS title,
      CASE WHEN COALESCE(offered, 0) = 1 THEN 0 ELSE amount END AS totalPrice,
      COALESCE(offered, 0) AS offered,
      COALESCE(inComplement, 0) AS inComplement, acompteContribTtc, soldeContribTtc
    FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge}
  `).all(id);
}

function listReservationResourcesByReservationId(db, id) {
  return db.prepare(`
    SELECT resourceId, totalPrice, COALESCE(offered, 0) AS offered,
      COALESCE(inComplement, 0) AS inComplement, acompteContribTtc, soldeContribTtc
    FROM reservation_resources WHERE reservationId = ?
  `).all(id);
}

module.exports = {
  listReservationOptionsByReservationId,
  listReservationCustomOptionsByReservationId,
  listReservationResourcesByReservationId,
};
