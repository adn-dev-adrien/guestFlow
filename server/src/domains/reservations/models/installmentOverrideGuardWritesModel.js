/**
 * SQL moved out of server/src/domains/payments/utils/installmentOverrideGuard.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function updateReservationsComplementAmountOverride(db, id) {
  return db.prepare('UPDATE reservations SET complementAmountOverride = NULL WHERE id = ?').run(id);
}

module.exports = {
  updateReservationsComplementAmountOverride,
};
