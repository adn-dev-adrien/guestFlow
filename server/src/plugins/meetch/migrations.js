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

const MIGRATIONS = [{ name: 'tables_v1', up: createTables }];

module.exports = { MIGRATIONS, createTables, hasTable };
