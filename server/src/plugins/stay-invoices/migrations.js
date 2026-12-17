/**
 * The table of the stay invoices (specs/accounting/stay-invoices.md § 5): one row per invoice, one invoice per payment received for a direct stay.
 */

const TABLES = ['stay_invoices'];

const MIGRATIONS = [{
  name: 'tables_v1',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS stay_invoices (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        reservationId  INTEGER NOT NULL,
        ledgerKey      TEXT NOT NULL,
        ledgerKeys     TEXT NOT NULL,
        paymentKey     TEXT NOT NULL UNIQUE,
        paymentLinkId  TEXT,
        kind           TEXT NOT NULL CHECK (kind IN ('deposit', 'final', 'full')),
        qontoInvoiceId TEXT,
        number         TEXT,
        amountCents    INTEGER NOT NULL,
        state          TEXT NOT NULL CHECK (state IN ('pending', 'issued', 'failed', 'cancelled')),
        error          TEXT,
        attempts       INTEGER NOT NULL DEFAULT 0,
        markPending    INTEGER NOT NULL DEFAULT 0,
        mailedAt       TEXT,
        issuedAt       TEXT,
        cancelledAt    TEXT,
        createdAt      TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_stay_invoices_stay ON stay_invoices(reservationId, ledgerKey);
    `);
  },
}];

module.exports = { MIGRATIONS, TABLES };
