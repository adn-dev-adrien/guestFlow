/**
 * SQL moved out of server/src/domains/reservations/utils/stayOrderLines.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function listOptions(db) {
  return db.prepare('SELECT id FROM read_options WHERE COALESCE(autoEnabled, 0) = 1').all();
}

function listOptionsById(db, join, ...ids) {
  return db.prepare(`SELECT id, priceType, stayWide FROM read_options WHERE id IN (${join})`).all(...ids);
}

module.exports = {
  listOptions,
  listOptionsById,
};
