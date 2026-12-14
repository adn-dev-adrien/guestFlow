/**
 * The database bootstrap: replays `schema.sql`, the whole schema, then runs the seeds and the boot migrations of the changes
 * made since the last release the instance has installed, once per handle (specs/tech/architecture-boundaries.md rule 8,
 * specs/tech/migrations-baseline.md). `database.js` only opens the handle; every entry point (`index.js`, the scheduled-passes
 * runner, `server/scripts/`, the test preload) calls `bootstrap(db)` before any other work, so a module that prepares a
 * statement at load time finds its tables.
 *
 * The only GuestFlow database that exists is production, so a boot migration is pruned once production has run it: this
 * version carries none of the releases up to v4.30.0, and refuses a database older than that (`refuseOlderDatabase`).
 */
const fs = require('fs');
const path = require('path');
const { raiseSchemaFloor } = require('./schemaFloor');

const baselineSeeds = require('../migrations/steps/baselineSeeds');
const sinceV4300 = require('../migrations/steps/sinceV4300');

/** The seeds first (they make the rows the migrations of the later releases read), then those migrations, oldest first. */
const STEPS = [baselineSeeds, sinceV4300];

const SCHEMA_SQL = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

/**
 * The last migration recorded by v4.30.0 (the ledger of every database that release left behind holds it, and it is the
 * last text migration it ran). A database born by this version records it too, so it is the mark of « at least v4.30.0 ».
 */
const V4_30_0_MARKER = 'balance_received_amount_v1';

const OLDER_DATABASE_MESSAGE = 'Database older than v4.30.0: install v4.30.0 first, then this version.';

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

/** True when the file holds no GuestFlow table yet: its first boot. */
const isFreshDatabase = (db) => !hasTable(db, 'reservations');

/**
 * A database that has core tables but never recorded v4.30.0 was left by an older release: none of the migrations that
 * would bring it up to date ships any more, so booting it would run on a schema this code does not expect.
 */
function refuseOlderDatabase(db) {
  if (isFreshDatabase(db)) return;
  const recorded = hasTable(db, 'migrations') && db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(V4_30_0_MARKER);
  if (!recorded) throw new Error(OLDER_DATABASE_MESSAGE);
}

/**
 * Brings `db` up to the current schema and installs the handle-level helpers. Idempotent per handle: a second call
 * in the same process is a no-op. A failure leaves the handle un-bootstrapped, so the caller may not use it.
 * @param {import('better-sqlite3').Database} db
 * @returns {import('better-sqlite3').Database} the same handle
 */
const bootstrapped = new WeakSet();

function bootstrap(db) {
  if (bootstrapped.has(db)) return db;
  bootstrapped.add(db);
  try {
    refuseOlderDatabase(db);
    const fresh = isFreshDatabase(db);
    db.exec(SCHEMA_SQL);
    if (fresh) {
      // A database born here starts at the schema floor and the v4.30.0 mark of the releases it never ran.
      db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run(V4_30_0_MARKER);
      raiseSchemaFloor(db, '4.2.0');
    }
    for (const step of STEPS) step.run(db, { fresh });

    // See specs/tech/db-hygiene-quick-wins.md and utils/dbHygiene.js for the contract.
    require('./dbHygiene').applyHygiene(db);
    // Which stays a request wrote, for the open fiche (specs/reservations/reservation-fiche-concurrency.md rule 6).
    require('../domains/reservations/utils/stayWriteTrail').install(db);
    // One compiled statement per SQL text (pricing-components rule 48, handle-wide since loop t19). Last: over every prepare wrapper.
    require('../shared/statementCache').install(db);
  } catch (err) {
    bootstrapped.delete(db);
    throw err;
  }
  return db;
}

module.exports = { bootstrap, STEPS, V4_30_0_MARKER, OLDER_DATABASE_MESSAGE };
