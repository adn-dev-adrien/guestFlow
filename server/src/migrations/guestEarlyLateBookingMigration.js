/**
 * specs/guest-app/guest-app-early-late-booking.md §5 — the two property hours, the late-departure due hour of a stay.
 * Idempotent; `schema.sql` already holds the end state, so a fresh database runs it as a no-op.
 */

const hasColumn = (db, table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);

function addColumns(db) {
  if (!hasColumn(db, 'properties', 'earliestCheckIn')) db.exec("ALTER TABLE properties ADD COLUMN earliestCheckIn TEXT DEFAULT '13:00'");
  if (!hasColumn(db, 'properties', 'latestCheckOut')) db.exec("ALTER TABLE properties ADD COLUMN latestCheckOut TEXT DEFAULT '13:00'");
  if (!hasColumn(db, 'reservations', 'lateDepartureDueTime')) db.exec('ALTER TABLE reservations ADD COLUMN lateDepartureDueTime TEXT');
}

function run(db) {
  addColumns(db);
  require('../domains/emails/utils/stayHoursConfirmationMigration').run(db);
}

module.exports = { run };
