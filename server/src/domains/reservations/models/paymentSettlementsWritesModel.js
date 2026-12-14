/**
 * SQL moved out of server/src/domains/payments/models/paymentSettlementsModel.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function updateReservationsSplitOffBooksAmount(db, splitOffBooksAmount, splitWaivedAmount, splitWaivedCashAmount, splitShortfallDue, id) {
  return db.prepare(`UPDATE reservations SET splitOffBooksAmount = ?, splitWaivedAmount = ?, splitWaivedCashAmount = ?, splitShortfallDue = ? WHERE id = ?`).run(splitOffBooksAmount, splitWaivedAmount, splitWaivedCashAmount, splitShortfallDue, id);
}

function updateReservationsSplitSoldeBooksShare(db, soldeBooksShareOf, id) {
  return db.prepare('UPDATE reservations SET splitSoldeBooksShare = ? WHERE id = ?').run(soldeBooksShareOf, id);
}

module.exports = {
  updateReservationsSplitOffBooksAmount,
  updateReservationsSplitSoldeBooksShare,
};
