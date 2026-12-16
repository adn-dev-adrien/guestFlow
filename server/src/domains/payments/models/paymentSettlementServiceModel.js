/**
 * SQL moved out of server/src/domains/payments/utils/paymentSettlementService.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, id) {
  return db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id);
}

function findBankReconciliationLinesByReservationIdAndLedgerKey(db, join, value, ...keys) {
  return db.prepare(`SELECT 1 FROM bank_reconciliation_lines WHERE reservationId = ? AND ledgerKey IN (${join}) LIMIT 1`).get(value, ...keys);
}

function updatePaymentSettlementsTargetKey(db, date, reservationId, targetKey) {
  return db.prepare("UPDATE payment_settlements SET targetKey = ? WHERE reservationId = ? AND targetKind = 'arrivalGroup' AND targetKey = ?").run(date, reservationId, targetKey);
}

function updateReservationInstallmentsPaidDate(db, date, id, reservationId) {
  return db.prepare('UPDATE reservation_installments SET paidDate = ? WHERE id = ? AND reservationId = ?').run(date, id, reservationId);
}

module.exports = {
  findReservationsById,
  findBankReconciliationLinesByReservationIdAndLedgerKey,
  updatePaymentSettlementsTargetKey,
  updateReservationInstallmentsPaidDate,
};
