/**
 * The database bootstrap: replays `schema.sql`, then runs every boot migration in the order the inline blocks of
 * `database.js` ran, once per handle (specs/tech/architecture-boundaries.md rule 8). `database.js` only opens the
 * handle; every entry point (`index.js`, the scheduled-passes runner, `server/scripts/`, the test preload) calls
 * `bootstrap(db)` before any other work, so a module that prepares a statement at load time finds its tables.
 *
 * Migration identities do not change: the names recorded in `migrations` and every guard live in the files of
 * `server/src/migrations/`, and a database already at the current schema runs none of them.
 */
const fs = require('fs');
const path = require('path');

const coreTablesAndUsers = require('../migrations/steps/coreTablesAndUsers');
const tariffRecipes = require('../migrations/steps/tariffRecipes');
const devisReservationFusion = require('../migrations/steps/devisReservationFusion');
const platformCommissionAccounting = require('../migrations/steps/platformCommissionAccounting');
const paymentScheduleAndSasLines = require('../migrations/steps/paymentScheduleAndSasLines');
const platformDataNormalisation = require('../migrations/steps/platformDataNormalisation');
const defaultOptionSeeds = require('../migrations/steps/defaultOptionSeeds');
const emailAutomation = require('../migrations/steps/emailAutomation');
const arrivalDepartureSas = require('../migrations/steps/arrivalDepartureSas');
const guestEmailSequence = require('../migrations/steps/guestEmailSequence');
const settingsCleanupAndTerms = require('../migrations/steps/settingsCleanupAndTerms');
const pluginsAndChannels = require('../migrations/steps/pluginsAndChannels');
const translationsAndPace = require('../migrations/steps/translationsAndPace');
const accountSecurityAndPaymentLinks = require('../migrations/steps/accountSecurityAndPaymentLinks');
const clientHistoryAndPricingLines = require('../migrations/steps/clientHistoryAndPricingLines');
const lateTextMigrations = require('../migrations/steps/lateTextMigrations');

/** The steps that run between the first pass of `schema.sql` and its replay, in this order. */
const STEPS_BEFORE_REPLAY = [
  coreTablesAndUsers,
  tariffRecipes,
  devisReservationFusion,
  platformCommissionAccounting,
  paymentScheduleAndSasLines,
  platformDataNormalisation,
  defaultOptionSeeds,
  emailAutomation,
  arrivalDepartureSas,
  guestEmailSequence,
  settingsCleanupAndTerms,
  pluginsAndChannels,
  translationsAndPace,
  accountSecurityAndPaymentLinks,
  clientHistoryAndPricingLines,
];

/** The steps that run once the baseline is whole. */
const STEPS_AFTER_REPLAY = [lateTextMigrations];

const SCHEMA_SQL = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

const bootstrapped = new WeakSet();

/*
 * schema.sql reproduces the production schema exactly and is the single source of truth for a fresh DB. It runs
 * first so it is authoritative; the guarded seeds/migrations are then no-ops on an up-to-date database
 * (specs/tech/migrations-baseline.md).
 *
 * On an EXISTING database the baseline can legitimately fail part-way, and that is not an anomaly: `CREATE TABLE IF
 * NOT EXISTS` is a no-op on a table already there, so a column added by a guarded migration is still absent when
 * schema.sql reaches the index that names it. exec() then stops the WHOLE script, and the migrations that would have
 * added the column never run (seen in production on 2026-08-19 with `idx_reservations_cancelled` on `cancelledAt`).
 * The partial baseline is therefore tolerated here, the guarded migrations run, and the baseline is replayed after
 * them: every statement is `IF NOT EXISTS`, so the replay creates exactly what the first pass could not. A replay
 * that still fails is a real schema problem and propagates.
 */
function applyBaseline(db) {
  // The columns schema.sql indexes that an older release's tables lack are added first, so a clean upgrade replays
  // the baseline whole and boots without the partial-baseline warning (payment_links.provider, 3.21.0 -> 4.0.0).
  require('../migrations/paymentLinksProviderMigration').migratePaymentLinksToProviders(db);
  try {
    db.exec(SCHEMA_SQL);
    return null;
  } catch (err) {
    console.warn(
      `[schema] baseline applique partiellement (${err.message}) — rejeu prevu apres les migrations gardees.`
    );
    return err;
  }
}

function replayBaseline(db) {
  db.exec(SCHEMA_SQL);
  console.log('[schema] baseline rejoue avec succes apres les migrations gardees.');
}

/**
 * Brings `db` up to the current schema and installs the handle-level helpers. Idempotent per handle: a second call
 * in the same process is a no-op. A failure leaves the handle un-bootstrapped, so the caller may not use it.
 * @param {import('better-sqlite3').Database} db
 * @returns {import('better-sqlite3').Database} the same handle
 */
function bootstrap(db) {
  if (bootstrapped.has(db)) return db;
  bootstrapped.add(db);
  try {
    const baselineDeferredError = applyBaseline(db);
    for (const step of STEPS_BEFORE_REPLAY) step.run(db);
    if (baselineDeferredError) replayBaseline(db);
    for (const step of STEPS_AFTER_REPLAY) step.run(db);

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

module.exports = { bootstrap, STEPS: [...STEPS_BEFORE_REPLAY, ...STEPS_AFTER_REPLAY] };
