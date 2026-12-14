/**
 * SQL moved out of server/src/domains/payments/utils/paidLineJudgment.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function updateReservationsColumn(db, column, pa0, id) {
  return db.prepare(`UPDATE reservations SET ${column} = ROUND(COALESCE(${column}, 0) - ?, 2) WHERE id = ?`).run(pa0, id);
}

function updateReservationsColumn2(db, column, pa0, id) {
  return db.prepare(`UPDATE reservations SET ${column} = ROUND(COALESCE(${column}, 0) + ?, 2) WHERE id = ?`).run(pa0, id);
}

module.exports = {
  updateReservationsColumn,
  updateReservationsColumn2,
};
