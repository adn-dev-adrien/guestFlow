/**
 * The `hourly-resources` plugin's migrations (specs/plugins/plugins-phase-3c-hourly-resources.md rules 7, 16,
 * 25 and §5; specs/tech/prune-run-migrations.md).
 *
 * `resource_bookings` left the core baseline: on an existing database it is already there and
 * `CREATE TABLE IF NOT EXISTS` keeps every row; on a new one it appears at install, in its final shape.
 */

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
const hasColumn = (db, table, column) => hasTable(db, table)
  && db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);

function createTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS resource_bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      resourceId INTEGER NOT NULL,
      reservationId INTEGER,
      clientId INTEGER,
      clientName TEXT,
      clientPhone TEXT,
      propertyId INTEGER,
      date TEXT NOT NULL,
      startTime TEXT NOT NULL,
      endTime TEXT NOT NULL,
      notes TEXT DEFAULT '',
      totalPrice REAL DEFAULT 0,
      paid INTEGER DEFAULT 0,
      createdAt TEXT DEFAULT (datetime('now')),
      updatedAt TEXT DEFAULT (datetime('now')),
      people INTEGER,
      offeredMinutes INTEGER NOT NULL DEFAULT 0,
      paymentTenders TEXT,
      paidAt TEXT,
      paymentRecordedAt TEXT,
      arrivedAt TEXT,
      billingStreet TEXT,
      billingPostcode TEXT,
      billingCity TEXT,
      billingCountry TEXT,
      qontoClientId TEXT,
      qontoInvoiceId TEXT,
      invoiceNumber TEXT,
      invoiceIssuedAt TEXT,
      invoiceVatRate REAL,
      invoiceTotal REAL,
      invoiceMarkedPaid INTEGER NOT NULL DEFAULT 0,
      invoiceCancelledAt TEXT,
      attachmentState TEXT,
      attachmentTransactionId TEXT,
      attachmentId TEXT,
      attachmentAttempts INTEGER NOT NULL DEFAULT 0,
      attachmentLastError TEXT,
      invoiceAutoState TEXT,
      invoiceAutoError TEXT,
      paidVatRate REAL,
      invoiceMarkPending INTEGER NOT NULL DEFAULT 0,
      qontoClientIdentity TEXT,
      freeHourAtDayRate INTEGER,
      engineRated INTEGER,
      saleRef TEXT,
      noShowAt TEXT,
      ignitionDoneAt TEXT,
      peopleLocked INTEGER NOT NULL DEFAULT 0,
      sessionAdjustCents INTEGER,
      sessionReductionPercent REAL,
      ledgerAmountCents INTEGER,
      ledgerSeanceCents INTEGER,
      ledgerArrivalCents INTEGER,
      ledgerEndCents INTEGER,
      arrivalDeferred INTEGER NOT NULL DEFAULT 0,
      departedAt TEXT,
      weekendWindow TEXT,
      invitationSentAt TEXT,
      invoiceMailedAt TEXT,
      FOREIGN KEY (resourceId) REFERENCES resources(id) ON DELETE CASCADE,
      FOREIGN KEY (reservationId) REFERENCES reservations(id) ON DELETE SET NULL,
      FOREIGN KEY (clientId) REFERENCES clients(id) ON DELETE SET NULL,
      FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_resource_bookings_date ON resource_bookings(date);
    CREATE INDEX IF NOT EXISTS idx_resource_bookings_propertyId ON resource_bookings(propertyId);
    CREATE INDEX IF NOT EXISTS idx_resource_bookings_reservationId ON resource_bookings(reservationId);
    CREATE INDEX IF NOT EXISTS idx_resource_bookings_resourceId ON resource_bookings(resourceId);
  `);
  // The unique slot index is skipped on a legacy table that already holds duplicates: db hygiene
  // reports them, and refusing the install would lock the operator out of the plugin.
  try {
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS uniq_resource_bookings_slot ON resource_bookings(resourceId, date, startTime, endTime)');
  } catch { /* duplicates already stored */ }
}

// Rule 17 — what an erasure empties besides the table: the slot settings of the resources and the
// sessions of the stays. The free minutes stay (they are a price), and so do the sessions of a stay
// whose line explains its amount by them — every line is kept, so every session is kept with it.
// One list for the reset and for the warning that announces it: nothing is erased unannounced.
const HOURLY_COLUMN_RESETS = [
  ['isComplex', '0'], ['showsPlanningCard', '0'], ['hourlyEveningStart', 'NULL'], ['hourlyEveningRate', '0'],
  ['hourlyExternalDayRate', '0'], ['hourlyExternalEveningRate', '0'],
  ['hourlyNextDayRate', 'NULL'], ['hourlyNextEveningRate', 'NULL'], ['hourlyExternalNextDayRate', 'NULL'], ['hourlyExternalNextEveningRate', 'NULL'], ['heatUpMinutes', '0'],
  ['hourlyExternalWeekendDayRate', 'NULL'], ['hourlyExternalWeekendEveningRate', 'NULL'], ['hourlyExternalWeekendNextDayRate', 'NULL'], ['hourlyExternalWeekendNextEveningRate', 'NULL'],
  ['heatRetentionMinutes', '0'], ['ignitionLeadMinutes', 'NULL'], ['turnoverMinutes', '0'], ['bookingHorizonMonths', '3'], ['bookingNoticeHours', '0'],
  ['equipmentArticleRef', 'NULL'], ['equipmentIncludedExternal', '0'],
];

function presentResets(db) {
  if (!hasTable(db, 'resources')) return [];
  const columns = new Set(db.prepare('PRAGMA table_info(resources)').all().map((c) => c.name));
  return HOURLY_COLUMN_RESETS.filter(([column]) => columns.has(column));
}

function resetHourlyColumns(db) {
  const sets = presentResets(db).map(([column, value]) => `${column} = ${value}`);
  if (sets.length > 0) db.exec(`UPDATE resources SET ${sets.join(', ')}`);
}

// The resources the reset would change: one setting at least away from its reset value.
function countHourlySettings(db) {
  const differs = presentResets(db).map(([column, value]) => (value === 'NULL' ? `${column} IS NOT NULL` : `COALESCE(${column}, ${value}) != ${value}`));
  if (differs.length === 0) return 0;
  return db.prepare(`SELECT COUNT(*) AS n FROM read_resources WHERE ${differs.join(' OR ')}`).get().n;
}

// specs/plugins/plugin-removal-resilience.md rule 22 — after an erase and a reinstall the id counter restarts above the visits the sales still cite.
function keepBookingIdsCited(db) {
  const { highestCitedId, raiseCounter } = require('../sdk/citedIdCounterFloor');
  raiseCounter(db, 'resource_bookings', highestCitedId(db, 'resource-booking:', [{ table: 'standalone_sales', column: 'originRef' }]));
}

/** The plugin's five tables, in their final shape (the four sibling tables keep their `CREATE` in the model that owns them). */
function createAllTables(db) {
  createTables(db);
  [require('./holdsModel'), require('./lineMarksModel'), require('./sessionOrdersModel'), require('./pushLogModel')].forEach((model) => db.exec(model.CREATE_SQL));
}

const MIGRATIONS = [
  { name: 'tables_v1', up: createAllTables },
  { name: 'resource_bookings_counter_floor_v7', up: keepBookingIdsCited },
  {
    // specs/tech/prune-run-migrations.md rule 10 — the other entries are folded into the tables above; a database older than the newest of them
    // (`resource_session_orders.billing`) is refused: the plugin stays off until GuestFlow v4.32.0 has been installed.
    name: 'release_floor_v4_32_0',
    up: (db) => {
      if (!hasColumn(db, 'resource_session_orders', 'billing')) {
        throw new Error('hourly-resources : base antérieure à hourly-resources 1.44.0 (resource_session_orders.billing) — installer d\'abord GuestFlow v4.32.0');
      }
    },
  },
  {
    // specs/site/payment-failure-fallback.md §5 — the day a visitor whose payment lapsed asked the owner to follow up.
    name: 'resource_session_orders_requested_v1',
    up: (db) => { if (!hasColumn(db, 'resource_session_orders', 'requestedAt')) db.exec('ALTER TABLE resource_session_orders ADD COLUMN requestedAt TEXT'); },
  },
];

module.exports = {
  MIGRATIONS, createTables, hasColumn, resetHourlyColumns, countHourlySettings, hasTable,
};
