/**
 * SQL moved out of server/src/domains/payments/utils/paidLineJudgment.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsMidStaySettledNotesById(db, id) {
  return db.prepare('SELECT midStaySettledNotes FROM read_reservations WHERE id = ?').get(id);
}

function findRefundObligationsByReservationIdAndOrigin(db, column, reservationId, status) {
  return require('../ports/finance').findRefundObligationsByReservationIdAndOrigin(db, column, reservationId, status);
}

function findStayRowById(db, id) {
  return db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id);
}

function findReservationsDepositPaidBalancePaidById(db, id) {
  return db.prepare('SELECT depositPaid, balancePaid FROM read_reservations WHERE id = ?').get(id);
}

function listTableByReservationId(db, total, discount, table, id) {
  return db.prepare(`SELECT lineId, ${total} AS total, offered, ${discount}, acompteContribTtc, soldeContribTtc FROM read_${table} WHERE reservationId = ?`).all(id);
}

function findPh0ByLineIdAndReservationId(db, ph0, lineId, id) {
  return db.prepare(`SELECT 1 FROM read_${ph0} WHERE lineId = ? AND reservationId = ?`).get(lineId, id);
}

// The auto-option type (`early_check_in`, `late_check_out`…) of a stored option line, or null.
function findAutoOptionTypeByLineId(db, reservationId, lineId) {
  const found = db.prepare('SELECT o.autoOptionType FROM read_reservation_options ro JOIN read_options o ON o.id = ro.optionId WHERE ro.reservationId = ? AND ro.lineId = ?').get(reservationId, lineId);
  return found ? found.autoOptionType || null : null;
}

function findReservationsOById(db, id) {
  return db.prepare('SELECT complementAmountOverride AS o FROM read_reservations WHERE id = ?').get(id);
}

function findReservationsAById(db, id) {
  return db.prepare('SELECT endOfStayComplementAmount AS a FROM read_reservations WHERE id = ?').get(id);
}

module.exports = {
  findReservationsMidStaySettledNotesById,
  findRefundObligationsByReservationIdAndOrigin,
  findStayRowById,
  findReservationsDepositPaidBalancePaidById,
  listTableByReservationId,
  findPh0ByLineIdAndReservationId,
  findAutoOptionTypeByLineId,
  findReservationsOById,
  findReservationsAById,
};
