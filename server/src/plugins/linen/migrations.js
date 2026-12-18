/**
 * The `linen` plugin's migrations (specs/plugins/plugins-phase-2-hosts.md rules 15, 28-29).
 *
 * The three laundry tables left the core baseline: on an existing database they are already there
 * and `CREATE TABLE IF NOT EXISTS` only records the ledger row; on a new one they appear at install.
 */

const { DEFAULT_WEEKDAY, BEGINNING_OF_TIME } = require('./laundrySchedule');

function createTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS laundry_trip_skips (
      tripDate TEXT PRIMARY KEY NOT NULL CHECK (length(tripDate) = 10),
      createdAt TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS laundry_trip_manual_additions (
      tripDate     TEXT PRIMARY KEY NOT NULL CHECK (length(tripDate) = 10),
      singleBeds   INTEGER NOT NULL DEFAULT 0,
      doubleBeds   INTEGER NOT NULL DEFAULT 0,
      babyBeds     INTEGER NOT NULL DEFAULT 0,
      largeTowels  INTEGER NOT NULL DEFAULT 0,
      mediumTowels INTEGER NOT NULL DEFAULT 0,
      smallTowels  INTEGER NOT NULL DEFAULT 0,
      updatedAt    TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS laundry_extra_trips (
      tripDate     TEXT PRIMARY KEY NOT NULL CHECK (length(tripDate) = 10),
      pickUpAll    INTEGER NOT NULL DEFAULT 1,
      singleBeds   INTEGER NOT NULL DEFAULT 0,
      doubleBeds   INTEGER NOT NULL DEFAULT 0,
      babyBeds     INTEGER NOT NULL DEFAULT 0,
      largeTowels  INTEGER NOT NULL DEFAULT 0,
      mediumTowels INTEGER NOT NULL DEFAULT 0,
      smallTowels  INTEGER NOT NULL DEFAULT 0,
      bathMats     INTEGER NOT NULL DEFAULT 0,
      createdAt    TEXT NOT NULL DEFAULT (datetime('now')),
      updatedAt    TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
}

// specs/linen/laundry-bath-mat.md rule 13 — the manual line counts bath mats too. Existing rows read 0.
function addManualBathMats(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(laundry_trip_manual_additions)').all().map((c) => c.name));
  if (!columns.has('bathMats')) db.exec('ALTER TABLE laundry_trip_manual_additions ADD COLUMN bathMats INTEGER NOT NULL DEFAULT 0');
}

// specs/linen/bathrobe-stay-option.md rule 12 — the bathrobe is the eighth linen type: the manual line and the extra trip count it. Existing rows read 0.
function addBathrobes(db) {
  for (const table of ['laundry_trip_manual_additions', 'laundry_extra_trips']) {
    const columns = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    if (!columns.has('bathrobes')) db.exec(`ALTER TABLE ${table} ADD COLUMN bathrobes INTEGER NOT NULL DEFAULT 0`);
  }
}

// specs/linen/linen-laundry-days.md rules 4-5 and §5 — the single `laundryWeekday` becomes the first version of
// a dated schedule, effective from the beginning of time and with a one-day turnaround: with one
// weekday every batch waits 7 days, so every figure of an existing install stays what it was. The
// frozen setting stays in plugin_settings for a rollback to 1.1.x. Seeded only while the table is empty.
function createLaundryScheduleVersions(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS laundry_schedule_versions (
      effectiveFrom  TEXT PRIMARY KEY NOT NULL CHECK (length(effectiveFrom) = 10),
      weekdays       TEXT NOT NULL,
      turnaroundDays INTEGER NOT NULL DEFAULT 1 CHECK (turnaroundDays BETWEEN 1 AND 14),
      createdAt      TEXT NOT NULL DEFAULT (datetime('now')),
      updatedAt      TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  if (db.prepare('SELECT 1 FROM laundry_schedule_versions LIMIT 1').get()) return;
  const stored = db.prepare("SELECT value FROM plugin_settings WHERE plugin_id = 'linen' AND key = 'laundryWeekday'").get();
  const raw = stored ? String(stored.value).trim() : '';
  const weekday = raw !== '' && Number.isInteger(Number(raw)) && Number(raw) >= 0 && Number(raw) <= 6
    ? Number(raw)
    : DEFAULT_WEEKDAY;
  db.prepare('INSERT INTO laundry_schedule_versions (effectiveFrom, weekdays, turnaroundDays) VALUES (?, ?, 1)')
    .run(BEGINNING_OF_TIME, String(weekday));
}

const MIGRATIONS = Object.freeze([
  { name: 'laundry_tables_v1', up: createTables },
  { name: 'manual_additions_bath_mats_v1', up: addManualBathMats },
  { name: 'laundry_schedule_v1', up: createLaundryScheduleVersions },
  { name: 'bathrobes_v1', up: addBathrobes },
]);

module.exports = { MIGRATIONS };
