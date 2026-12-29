/**
 * The `meetch` plugin's migrations (specs/plugins/meetch-cancellation-insurance.md §5): its two tables, created at
 * install. One subscription job per (reservation, environment): a pre-production policy never counts as cover in
 * production.
 */

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

function createTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meetch_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
      environment TEXT NOT NULL CHECK (environment IN ('preprod', 'production')),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'failed', 'cancelled')),
      meetchReference TEXT,
      insuredAmount REAL, premiumAmount REAL, billedAmount REAL,
      sentStartDate TEXT, sentEndDate TEXT,
      attempts INTEGER NOT NULL DEFAULT 0, nextAttemptAt TEXT,
      lastError TEXT, errorKind TEXT, lastNotifiedAt TEXT,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')), updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (reservationId, environment)
    );
    CREATE INDEX IF NOT EXISTS idx_meetch_subscriptions_due ON meetch_subscriptions (status, nextAttemptAt);
    CREATE TABLE IF NOT EXISTS meetch_price_cache (
      environment TEXT NOT NULL, productId TEXT NOT NULL, amountCents INTEGER NOT NULL,
      premium REAL NOT NULL, fetchedAt TEXT NOT NULL,
      PRIMARY KEY (environment, productId, amountCents)
    );
  `);
}

// Rules 34 and 38: the refundable amount last declared, and the one push of a stay paid but not reconciled.
function alignWithContract(db) {
  const columns = db.prepare('PRAGMA table_info(meetch_subscriptions)').all().map((c) => c.name);
  if (!columns.includes('sentRefundableAmount')) db.exec('ALTER TABLE meetch_subscriptions ADD COLUMN sentRefundableAmount REAL');
  if (!columns.includes('sentRefundableAt')) db.exec('ALTER TABLE meetch_subscriptions ADD COLUMN sentRefundableAt TEXT');
  db.exec(`
    CREATE TABLE IF NOT EXISTS meetch_reminders (
      reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
      environment TEXT NOT NULL, notifiedAt TEXT NOT NULL,
      PRIMARY KEY (reservationId, environment)
    )
  `);
}

// Rule 39: the tax inside the premium, and the commission movements. No foreign key: a deleted stay never takes an entry out of the books.
function createCommissionsTable(db) {
  const columns = db.prepare('PRAGMA table_info(meetch_subscriptions)').all().map((c) => c.name);
  if (!columns.includes('premiumTaxes')) db.exec('ALTER TABLE meetch_subscriptions ADD COLUMN premiumTaxes REAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS meetch_commissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reservationId INTEGER NOT NULL, meetchReference TEXT NOT NULL,
      date TEXT NOT NULL, amountCents INTEGER NOT NULL, ratePercent REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_meetch_commissions_reference ON meetch_commissions (meetchReference);
  `);
}

const MIGRATIONS = [
  { name: 'tables_v1', up: createTables }, { name: 'contract_alignment_v1', up: alignWithContract }, { name: 'commissions_v1', up: createCommissionsTable },
];

module.exports = { MIGRATIONS, createTables, hasTable };
