/**
 * SQL moved out of server/src/domains/reservations/utils/reservationEmailGraph.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findTermsAcceptancesByActivityAndReservationId(db, pa0) {
  return db.prepare(`
      SELECT v.version FROM read_terms_acceptances a JOIN read_terms_versions v ON v.id = a.termsVersionId
       WHERE a.activity = 'lodging'
         AND (a.reservationId = @id
              OR a.reservationId IN (SELECT id FROM reservations WHERE convertedReservationId = @id))
       ORDER BY a.id DESC LIMIT 1
    `).get(pa0);
}

function findTermsVersionsByActivity(db) {
  return db.prepare("SELECT MAX(version) AS v FROM read_terms_versions WHERE activity = 'lodging'").get();
}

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
    SELECT ro.*, o.title, o.autoOptionType, o.displayToClient
    FROM reservation_options ro
    JOIN read_options o ON o.id = ro.optionId
    WHERE ro.reservationId = ?
  `).all(id);
}

function listReservationResourcesByReservationId(db, id) {
  return db.prepare(`
    SELECT rr.*, res.name
    FROM reservation_resources rr
    JOIN read_resources res ON res.id = rr.resourceId
    WHERE rr.reservationId = ?
  `).all(id);
}

function listReservationCustomOptionsByReservationId(db, notDepartureCharge, id) {
  return db.prepare(`
    SELECT * FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge}
  `).all(id);
}

function findPropertyOptionDefaultsByPropertyIdAndAutoOptionType(db, propertyId) {
  return db.prepare(`
        SELECT 1 FROM read_property_option_defaults d
        JOIN read_options o ON o.id = d.optionId
        WHERE d.propertyId = ? AND o.autoOptionType = 'bed_linen' AND d.offered = 1
        LIMIT 1
      `).get(propertyId);
}

module.exports = {
  findTermsAcceptancesByActivityAndReservationId,
  findTermsVersionsByActivity,
  findReservationsById,
  findClientsById,
  findPropertiesById,
  listReservationOptionsByReservationId,
  listReservationResourcesByReservationId,
  listReservationCustomOptionsByReservationId,
  findPropertyOptionDefaultsByPropertyIdAndAutoOptionType,
};
