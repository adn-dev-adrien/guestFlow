/**
 * SQL moved out of server/scripts/reset-admin.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function deleteSessions(db) {
  return db.prepare('DELETE FROM sessions').run();
}

module.exports = {
  deleteSessions,
};
