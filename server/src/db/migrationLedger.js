/**
 * The `migrations` ledger: the only writer of that table for the plugin host (specs/tech/architecture-boundaries.md rules 5 and 7).
 * `plugins/sdk/pluginMigrations.js` records and forgets a plugin's migrations through it.
 */

const isRecorded = (db, name) => Boolean(db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(name));

const record = (db, name) => { db.prepare('INSERT INTO migrations (name) VALUES (?)').run(name); };

/** Forgets every entry whose name starts with `prefix`. → the number of entries removed. */
const forgetPrefix = (db, prefix) => db.prepare('DELETE FROM migrations WHERE name LIKE ?').run(`${prefix}%`).changes;

module.exports = { isRecorded, record, forgetPrefix };
