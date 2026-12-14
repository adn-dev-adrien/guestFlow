/**
 * SQL moved out of server/src/domains/reservations/utils/stayWideOptions.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function prepareUpdateOptionsStayWide(db) {
  return db.prepare('UPDATE options SET stayWide = 1 WHERE id = ?');
}

module.exports = {
  prepareUpdateOptionsStayWide,
};
