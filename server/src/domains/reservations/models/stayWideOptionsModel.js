/**
 * SQL moved out of server/src/domains/reservations/utils/stayWideOptions.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function listOptionsByStayWide(db) {
  return db.prepare('SELECT id, category, autoOptionType, isCancellationInsurance FROM options WHERE stayWide = 0').all();
}

module.exports = {
  listOptionsByStayWide,
};
