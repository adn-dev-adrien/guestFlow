/**
 * SQL moved out of server/src/domains/payments/utils/forceItemContribsCapture.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function listReservationCustomOptionsByReservationId(db, notDepartureCharge, id) {
  return db.prepare(`SELECT id as customOptionId, acompteContribTtc FROM read_reservation_custom_options WHERE reservationId = ?${notDepartureCharge}`).all(id);
}

function pragmaTableInfo(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all();
}

function listTableByReservationId(db, ph0, article, table, reservationId) {
  return db.prepare(`SELECT ${ph0}${article}, acompteContribTtc FROM read_${table} WHERE reservationId = ?`).all(reservationId);
}

function updateTableColumn(db, table, column, ph2, valuesByKey, reservationId, pa2) {
  return db.prepare(`UPDATE ${table} SET ${column} = ? WHERE reservationId = ? AND ${ph2} = ?`).run(valuesByKey, reservationId, pa2);
}

function listLineContribsOfStay(db, key, totalCol, table, ph3, id) {
  return db.prepare(`SELECT ${key} AS k, ${totalCol} AS total, COALESCE(inComplement, 0) AS forced,
      COALESCE(offered, 0) AS offered, acompteContribTtc FROM read_${table} WHERE reservationId = ?${ph3}`).all(id);
}

function findReservationsContribHit(db, reservationId) {
  return db.prepare(`SELECT 1 AS hit FROM read_reservations WHERE id = ? AND (accommodationAcompteContribTtc IS NOT NULL
    OR accommodationSoldeContribTtc IS NOT NULL OR touristTaxAcompteContribTtc IS NOT NULL OR touristTaxSoldeContribTtc IS NOT NULL)`).get(reservationId);
}

function findLineContribHit(db, table, reservationId) {
  return db.prepare(`SELECT 1 AS hit FROM read_${table} WHERE reservationId = ? AND (acompteContribTtc IS NOT NULL OR soldeContribTtc IS NOT NULL) LIMIT 1`).get(reservationId);
}

module.exports = {
  findReservationsContribHit,
  findLineContribHit,
  listReservationCustomOptionsByReservationId,
  pragmaTableInfo,
  listTableByReservationId,
  updateTableColumn,
  listLineContribsOfStay,
};
