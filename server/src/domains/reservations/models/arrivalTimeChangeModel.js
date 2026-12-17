/**
 * SQL moved out of server/src/domains/reservations/utils/arrivalTimeChange.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findResourcesById(db, id) {
  return db.prepare('SELECT name FROM read_resources WHERE id = ?').get(id);
}

function findPropertiesById(db, propertyId) {
  return db.prepare('SELECT latestCheckIn FROM read_properties WHERE id = ?').get(propertyId);
}

function findReservationOptionsByReservationIdAndAutoOptionType(db, reservationId, EARLY) {
  return db.prepare(`SELECT ro.lineId, ro.inComplement, ro.offered, ro.acompteContribTtc, ro.soldeContribTtc FROM reservation_options ro JOIN read_options o ON o.id = ro.optionId
    WHERE ro.reservationId = ? AND o.autoOptionType = ? ORDER BY ro.lineId LIMIT 1`).get(reservationId, EARLY);
}

function pragmaTableInfo(db) {
  return db.prepare('PRAGMA table_info(reservation_custom_options)').all();
}

function listReservationCustomOptionsByReservationId(db, join, notDepartureCharge, value, ...keys) {
  return db.prepare(`SELECT lineId FROM reservation_custom_options WHERE reservationId = ? AND (${join})${notDepartureCharge} ORDER BY lineId`).all(value, ...keys);
}

function updateReservationResourcesTotalPrice(db, ph0, total, unitPrice, ...args) {
  return db.prepare(`UPDATE reservation_resources SET totalPrice = ?, unitPrice = ?${ph0} WHERE reservationId = ? AND lineId = ?`).run(total, unitPrice, ...args);
}

function updateReservationsEarlyArrivalDueTime(db, dueTime, id) {
  return db.prepare("UPDATE reservations SET earlyArrivalDueTime = ?, updatedAt = datetime('now') WHERE id = ?").run(dueTime, id);
}

function findReservationsById(db, id) {
  return db.prepare('SELECT p.name FROM reservations r LEFT JOIN read_properties p ON p.id = r.propertyId WHERE r.id = ?').get(id);
}

module.exports = {
  findResourcesById,
  findPropertiesById,
  findReservationOptionsByReservationIdAndAutoOptionType,
  pragmaTableInfo,
  listReservationCustomOptionsByReservationId,
  updateReservationResourcesTotalPrice,
  updateReservationsEarlyArrivalDueTime,
  findReservationsById,
};
