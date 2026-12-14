/**
 * SQL moved out of server/src/domains/payments/utils/forceItemContribsCapture.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function updateReservationOptionsColName(db, colName, reservationId) {
  return db.prepare(`UPDATE reservation_options SET ${colName} = NULL WHERE reservationId = ?`).run(reservationId);
}

function updateReservationCustomOptionsColName(db, colName, reservationId) {
  return db.prepare(`UPDATE reservation_custom_options SET ${colName} = NULL WHERE reservationId = ?`).run(reservationId);
}

function updateReservationResourcesColName(db, colName, reservationId) {
  return db.prepare(`UPDATE reservation_resources SET ${colName} = NULL WHERE reservationId = ?`).run(reservationId);
}

function updateReservationsReservationCol(db, reservationCol, reservationTaxCol, reservationId) {
  return db.prepare(`UPDATE reservations SET ${reservationCol} = NULL, ${reservationTaxCol} = NULL WHERE id = ?`).run(reservationId);
}

function prepareUpdateReservationCustomOptionsAcompteContribTtc(db) {
  return db.prepare('UPDATE reservation_custom_options SET acompteContribTtc = ? WHERE reservationId = ? AND id = ?');
}

function updateReservationsAccommodationAcompteContribTtc(db, accommodation, tax, id) {
  return db.prepare(`
    UPDATE reservations SET accommodationAcompteContribTtc = ?, touristTaxAcompteContribTtc = ? WHERE id = ?
  `).run(accommodation, tax, id);
}

function prepareUpdateReservationCustomOptionsSoldeContribTtc(db) {
  return db.prepare('UPDATE reservation_custom_options SET soldeContribTtc = ? WHERE reservationId = ? AND id = ?');
}

function updateReservationsAccommodationSoldeContribTtc(db, accommodation, tax, id) {
  return db.prepare(`
    UPDATE reservations SET accommodationSoldeContribTtc = ?, touristTaxSoldeContribTtc = ? WHERE id = ?
  `).run(accommodation, tax, id);
}

function updateReservationsAccommodationAcompteContribTtc2(db, accommodation, id) {
  return db.prepare('UPDATE reservations SET accommodationAcompteContribTtc = ?, touristTaxAcompteContribTtc = 0 WHERE id = ?').run(accommodation, id);
}

function updateReservationsAccommodationSoldeContribTtc2(db, accommodation, tax, id) {
  return db.prepare('UPDATE reservations SET accommodationSoldeContribTtc = ?, touristTaxSoldeContribTtc = ? WHERE id = ?').run(accommodation, tax, id);
}

module.exports = {
  updateReservationOptionsColName,
  updateReservationCustomOptionsColName,
  updateReservationResourcesColName,
  updateReservationsReservationCol,
  prepareUpdateReservationCustomOptionsAcompteContribTtc,
  updateReservationsAccommodationAcompteContribTtc,
  prepareUpdateReservationCustomOptionsSoldeContribTtc,
  updateReservationsAccommodationSoldeContribTtc,
  updateReservationsAccommodationAcompteContribTtc2,
  updateReservationsAccommodationSoldeContribTtc2,
};
