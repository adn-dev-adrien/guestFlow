/**
 * specs/options/option-purchase-reminder.md rules 2, 13 — the switch of an option and the user's channel preference. The live manual options of the
 * category « Restauration » are switched on in the step that adds the column, so a switch the operator turns off later stays off.
 * `schema.sql` already holds the end state (and the log table), so a fresh database runs this as a no-op.
 */

const hasColumn = (db, table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);

function run(db) {
  if (!hasColumn(db, 'user_push_prefs', 'purchaseReminder')) {
    db.exec('ALTER TABLE user_push_prefs ADD COLUMN purchaseReminder INTEGER NOT NULL DEFAULT 1');
  }
  if (hasColumn(db, 'options', 'purchaseReminder')) return 0;
  db.exec('ALTER TABLE options ADD COLUMN purchaseReminder INTEGER NOT NULL DEFAULT 0');
  return db.prepare(`
    UPDATE options SET purchaseReminder = 1
    WHERE category = 'Restauration' AND COALESCE(autoOptionType, '') = '' AND archivedAt IS NULL
  `).run().changes;
}

module.exports = { run };
