/**
 * SQL moved out of server/scripts/seed-plugin-data.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function countValue(db, t) {
  return db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get();
}

module.exports = {
  countValue,
};
