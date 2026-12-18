/**
 * The `neat` plugin's migrations (specs/plugins/plugins-phase-3b-neat.md rules 10, 11, 19).
 *
 * The two Neat tables left the core baseline: on an existing database they are already there and
 * `CREATE TABLE IF NOT EXISTS` keeps every row; on a new one they appear at install.
 */

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

// One subscription job per (reservation, environment): UNIQUE keeps staging-era jobs dead once the
// environment flips to production while letting the scan enqueue a fresh production job.
function createTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS neat_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reservationId INTEGER NOT NULL,
      environment TEXT NOT NULL,
      externalId TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      neatSubscriptionId TEXT,
      premiumAmount REAL,
      billedAmount REAL,
      attempts INTEGER NOT NULL DEFAULT 0,
      nextAttemptAt TEXT,
      lastError TEXT,
      errorKind TEXT,
      lastNotifiedAt TEXT,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK (environment IN ('production', 'staging')),
      CHECK (status IN ('pending', 'active', 'failed', 'voided')),
      UNIQUE (reservationId, environment),
      FOREIGN KEY (reservationId) REFERENCES reservations(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_neat_subscriptions_due ON neat_subscriptions (status, nextAttemptAt);
    CREATE TABLE IF NOT EXISTS neat_price_cache (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      environment TEXT NOT NULL,
      contractId TEXT NOT NULL,
      fieldsHash TEXT NOT NULL,
      premium REAL NOT NULL,
      fetchedAt TEXT NOT NULL,
      UNIQUE (environment, contractId, fieldsHash)
    );
  `);
}

const MIGRATIONS = [
  { name: 'tables_v1', up: createTables },
];

module.exports = { MIGRATIONS, createTables, hasTable };
