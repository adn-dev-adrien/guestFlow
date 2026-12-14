/**
 * SQL moved out of server/scripts/seed-e2e.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findUsers(db, email) {
  return db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(email);
}

function prepareInsertPlugins(db) {
  return db.prepare("INSERT INTO plugins (id, enabled, source) VALUES (?, 1, 'bundled') ON CONFLICT(id) DO UPDATE SET enabled = 1");
}

module.exports = {
  findUsers,
  prepareInsertPlugins,
};
