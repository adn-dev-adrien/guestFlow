/**
 * SQL moved out of server/src/domains/reservations/utils/sasCommitHooks.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function pragmaTableInfo(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all();
}

function listReservationCustomOptionsByReservationIdAndSasLineKey(db, notDepartureCharge, reservationId) {
  return db.prepare(`SELECT description, amount, offered, sasLineKey FROM reservation_custom_options WHERE reservationId = ? AND sasLineKey IS NOT NULL${notDepartureCharge}`).all(reservationId);
}

module.exports = {
  pragmaTableInfo,
  listReservationCustomOptionsByReservationIdAndSasLineKey,
};
