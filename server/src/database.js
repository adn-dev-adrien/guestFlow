/**
 * Opens the SQLite handle and nothing else: path resolution, pragmas, immediate transactions, test isolation
 * (specs/tech/architecture-boundaries.md rule 8). The schema is created and migrated by `db/bootstrap.js`, which every
 * entry point calls before any other work.
 */
const Database = require('better-sqlite3');
const path = require('path');

// DB_PATH env var lets CI/CD point to a persistent location outside the deployment folder.
// PERSISTENT_DB is used by deployment scripts. Falls back to the traditional location so existing dev setups are unaffected.
require('./db/testProcessIsolation').isolate();
const dbPath = process.env.DB_PATH || process.env.PERSISTENT_DB || path.join(__dirname, '..', 'guestflow.db');
const db = new Database(dbPath);
// Exposed so index.js can surface it in the single boot banner without a second computation.
db.dbPath = dbPath;

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
// Every `db.transaction(fn)()` takes the write lock up front: a read-then-write handler no longer fails with SQLITE_BUSY
// when another connection commits in between (specs/plugins/plugins-phase-3a-online-payment.md rule 29).
require('./domains/payments/utils/immediateTransactions').makeImmediateByDefault(db);

module.exports = db;
