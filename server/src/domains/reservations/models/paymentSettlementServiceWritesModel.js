/**
 * SQL moved out of server/src/domains/payments/utils/paymentSettlementService.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function insertReservationHistory(db, value, json) {
  return db.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)').run(value, 'update', json);
}

function updateReservationsKind(db, kind, flag, id) {
  return db.prepare(`UPDATE reservations SET ${kind}PaidCash = ? WHERE id = ?`).run(flag, id);
}

function updateReservationsArrivalPaymentGroup(db, serialiseGroup, id) {
  return db.prepare('UPDATE reservations SET arrivalPaymentGroup = ? WHERE id = ?').run(serialiseGroup, id);
}

function updateReservationsMidStaySettledNotes(db, json, id) {
  return db.prepare('UPDATE reservations SET midStaySettledNotes = ? WHERE id = ?').run(json, id);
}

function updateReservationsKind2(db, kind, date, id) {
  return db.prepare(`UPDATE reservations SET ${kind}PaidDate = ? WHERE id = ?`).run(date, id);
}

module.exports = {
  insertReservationHistory,
  updateReservationsKind,
  updateReservationsArrivalPaymentGroup,
  updateReservationsMidStaySettledNotes,
  updateReservationsKind2,
};
