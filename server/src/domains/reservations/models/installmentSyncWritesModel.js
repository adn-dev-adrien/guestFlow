/**
 * SQL moved out of server/src/domains/payments/utils/installmentSync.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function updateReservationsComplementAmount(db, complementAmount, id) {
  return db.prepare("UPDATE reservations SET complementAmount = ?, updatedAt = datetime('now') WHERE id = ?").run(complementAmount, id);
}

module.exports = {
  updateReservationsComplementAmount,
};
