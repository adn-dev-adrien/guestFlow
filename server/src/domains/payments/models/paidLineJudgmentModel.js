/**
 * SQL moved out of server/src/domains/payments/utils/paidLineJudgment.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsMidStaySettledNotesById(db, id) {
  return db.prepare('SELECT midStaySettledNotes FROM reservations WHERE id = ?').get(id);
}

function findSqliteMasterByTypeAndName(db) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'refund_obligations'").get();
}

function findRefundObligationsByReservationIdAndOrigin(db, column, reservationId, status) {
  return db.prepare(`SELECT COALESCE(SUM(${column}), 0) AS cents FROM refund_obligations WHERE reservationId = ? AND origin = 'lineLowered' AND status = ?`).get(reservationId, status);
}

function findReservationsById2(db, id) {
  return db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
}

function findReservationsDepositPaidBalancePaidById(db, id) {
  return db.prepare('SELECT depositPaid, balancePaid FROM reservations WHERE id = ?').get(id);
}

function pragmaTableInfo(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all();
}

function listTableByReservationId(db, total, discount, table, id) {
  return db.prepare(`SELECT lineId, ${total} AS total, offered, ${discount}, acompteContribTtc, soldeContribTtc FROM ${table} WHERE reservationId = ?`).all(id);
}

function countSqliteMasterByTypeAndName(db) {
  return db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('reservation_refunds', 'reservation_refund_lines')").get();
}

function findPh0ByLineIdAndReservationId(db, ph0, lineId, id) {
  return db.prepare(`SELECT 1 FROM ${ph0} WHERE lineId = ? AND reservationId = ?`).get(lineId, id);
}

function findReservationsOById(db, id) {
  return db.prepare('SELECT complementAmountOverride AS o FROM reservations WHERE id = ?').get(id);
}

function findReservationsAById(db, id) {
  return db.prepare('SELECT endOfStayComplementAmount AS a FROM reservations WHERE id = ?').get(id);
}

module.exports = {
  findReservationsMidStaySettledNotesById,
  findSqliteMasterByTypeAndName,
  findRefundObligationsByReservationIdAndOrigin,
  findReservationsById2,
  findReservationsDepositPaidBalancePaidById,
  pragmaTableInfo,
  listTableByReservationId,
  countSqliteMasterByTypeAndName,
  findPh0ByLineIdAndReservationId,
  findReservationsOById,
  findReservationsAById,
};
