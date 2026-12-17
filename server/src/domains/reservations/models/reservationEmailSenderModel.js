/**
 * SQL moved out of server/src/domains/reservations/utils/reservationEmailSender.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, id) {
  return db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
}

function findClientsById(db, clientId) {
  return db.prepare('SELECT * FROM read_clients WHERE id = ?').get(clientId);
}

function findPropertiesById(db, propertyId) {
  return db.prepare('SELECT * FROM read_properties WHERE id = ?').get(propertyId);
}

function listReservationOptionsByReservationId(db, id) {
  return db.prepare(`
    SELECT ro.*, o.title, o.autoOptionType
    FROM reservation_options ro JOIN read_options o ON o.id = ro.optionId WHERE ro.reservationId = ?
  `).all(id);
}

function listReservationResourcesByReservationId(db, id) {
  return db.prepare(`
    SELECT rr.*, res.name
    FROM reservation_resources rr JOIN read_resources res ON res.id = rr.resourceId WHERE rr.reservationId = ?
  `).all(id);
}

function listReservationCustomOptionsByReservationId(db, notDepartureCharge, id) {
  return db.prepare(`SELECT * FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge}`).all(id);
}

function findPropertyOptionDefaultsByPropertyIdAndAutoOptionType(db, propertyId) {
  return db.prepare(`
        SELECT 1 FROM read_property_option_defaults d JOIN read_options o ON o.id = d.optionId
        WHERE d.propertyId = ? AND o.autoOptionType = 'bed_linen' AND d.offered = 1 LIMIT 1
      `).get(propertyId);
}

module.exports = {
  findReservationsById,
  findClientsById,
  findPropertiesById,
  listReservationOptionsByReservationId,
  listReservationResourcesByReservationId,
  listReservationCustomOptionsByReservationId,
  findPropertyOptionDefaultsByPropertyIdAndAutoOptionType,
};
