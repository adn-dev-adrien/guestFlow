/**
 * SQL moved out of server/src/domains/reservations/utils/complementPaidSplit.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function listReservationInstallmentsByReservationId(db, reservationId) {
  return db.prepare('SELECT id, paid, paidSplit FROM reservation_installments WHERE reservationId = ?').all(reservationId);
}

function findReservationsById(db, id) {
  return db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
}

function pragmaTableInfo(db) {
  return db.prepare('PRAGMA table_info(reservations)').all();
}

function findReservationsComplementPaidComplementPaidSplitById(db, id) {
  return db.prepare('SELECT complementPaid, complementPaidSplit FROM reservations WHERE id = ?').get(id);
}

function updateReservationsComplementPaidSplit(db, json, id) {
  return db.prepare('UPDATE reservations SET complementPaidSplit = ? WHERE id = ?').run(json, id);
}

function findOptionsLabelById(db, id) {
  return db.prepare('SELECT title AS label FROM read_options WHERE id = ?').get(id);
}

function findResourcesLabelById(db, id) {
  return db.prepare('SELECT name AS label FROM read_resources WHERE id = ?').get(id);
}

module.exports = {
  findOptionsLabelById,
  findResourcesLabelById,
  listReservationInstallmentsByReservationId,
  findReservationsById,
  pragmaTableInfo,
  findReservationsComplementPaidComplementPaidSplitById,
  updateReservationsComplementPaidSplit,
};
