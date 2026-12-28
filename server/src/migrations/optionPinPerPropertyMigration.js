/**
 * specs/options/option-pin-per-property.md rule 6 — « Toujours visible » moves from the option (`options.alwaysVisible`) to the
 * option × property link (`property_options.alwaysVisible`). The column is added once, and the flag of every pinned option is copied onto
 * all its links in the same step, so nothing changes at install. Idempotent: the copy is only made when the column is added, never over
 * a switch the operator turned off later. `schema.sql` already holds the end state, so a fresh database runs it as a no-op.
 * `options.alwaysVisible` is no longer read or written; it stays in the schema until the release after.
 */

const hasColumn = (db, table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);

function run(db) {
  if (hasColumn(db, 'property_options', 'alwaysVisible')) return 0;
  db.exec('ALTER TABLE property_options ADD COLUMN alwaysVisible INTEGER NOT NULL DEFAULT 0');
  if (!hasColumn(db, 'options', 'alwaysVisible')) return 0;
  return db.prepare('UPDATE property_options SET alwaysVisible = 1 WHERE optionId IN (SELECT id FROM options WHERE alwaysVisible = 1)').run().changes;
}

module.exports = { run };
