/**
 * The tables of the standalone sales (a sale with no stay: specs/pricing/pricing-components.md rules 53 and 74), created at boot by
 * `server/src/migrations/steps/baselineSeeds.js`. They are not in `schema.sql` on purpose: the hourly-resources plugin still writes
 * `standalone_sales` itself (a client change on a visit), and a table of `schema.sql` is a core table whose writes the architecture
 * ratchet reserves to its owner (specs/tech/architecture-boundaries.md rule 5). Move them into `schema.sql` once that write goes
 * through an SDK service.
 */
const DDL = `
CREATE TABLE IF NOT EXISTS standalone_sale_history (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    saleId INTEGER NOT NULL,
    at     TEXT NOT NULL,
    text   TEXT NOT NULL,
    actor  TEXT,
    FOREIGN KEY (saleId) REFERENCES standalone_sales(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS standalone_sale_lines (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    saleId        INTEGER NOT NULL,
    lineId        INTEGER,
    articleRef    TEXT,
    kind          TEXT,
    family        TEXT,
    label         TEXT NOT NULL DEFAULT '',
    quantity      REAL NOT NULL DEFAULT 1,
    unitPrice     REAL NOT NULL DEFAULT 0,
    totalCents    INTEGER NOT NULL DEFAULT 0,
    catalogueCents INTEGER,
    offered       INTEGER NOT NULL DEFAULT 0,
    discountCents INTEGER NOT NULL DEFAULT 0,
    vatClass      TEXT,
    vatRate       REAL,
    components    TEXT,
    fulfilmentRef TEXT,
    soldAt        TEXT,
    source        TEXT,
    cancelledAt   TEXT,
    FOREIGN KEY (saleId) REFERENCES standalone_sales(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS standalone_sale_obligations (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    saleId        INTEGER NOT NULL,
    origin        TEXT NOT NULL CHECK (origin IN ('linkSurplus', 'lineLowered')),
    paymentLinkId INTEGER UNIQUE,
    amountCents   INTEGER NOT NULL CHECK (amountCents > 0),
    reason        TEXT,
    lineRef       TEXT,
    createdAt     TEXT NOT NULL DEFAULT (datetime('now')),
    status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settled', 'cancelled')),
    settledAt     TEXT,
    settledBy     TEXT,
    FOREIGN KEY (saleId) REFERENCES standalone_sales(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS standalone_sale_payments (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    saleId         INTEGER NOT NULL,
    paidAt         TEXT NOT NULL,
    tendersJson    TEXT,
    receivedCents  INTEGER NOT NULL DEFAULT 0,
    shortfallCents INTEGER NOT NULL DEFAULT 0,
    shortfallKind  TEXT,
    source         TEXT,
    recordedAt     TEXT,
    createdBy      TEXT,
    FOREIGN KEY (saleId) REFERENCES standalone_sales(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS standalone_sales (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    soldAt            TEXT NOT NULL,
    clientId          INTEGER,
    customerName      TEXT,
    customerEmail     TEXT,
    totalCents        INTEGER NOT NULL DEFAULT 0,
    vatJson           TEXT,
    status            TEXT NOT NULL DEFAULT 'due' CHECK (status IN ('paid', 'due', 'cancelled')),
    settlementRef     TEXT,
    originRef         TEXT,
    version           INTEGER NOT NULL DEFAULT 0,
    createdBy         TEXT,
    cancelledAt       TEXT,
    noShowAt          TEXT,
    billingStreet     TEXT, billingPostcode TEXT, billingCity TEXT, billingCountry TEXT,
    invoiceNumber     TEXT, invoiceIssuedAt TEXT, invoiceVatRate REAL, invoiceTotal REAL,
    invoiceMarkedPaid INTEGER NOT NULL DEFAULT 0, invoiceMarkPending INTEGER NOT NULL DEFAULT 0, invoiceCancelledAt TEXT,
    attachmentState   TEXT, attachmentTransactionId TEXT, attachmentId TEXT,
    attachmentAttempts INTEGER NOT NULL DEFAULT 0, attachmentLastError TEXT
  );

CREATE INDEX IF NOT EXISTS idx_standalone_sale_history_sale ON standalone_sale_history(saleId);

CREATE INDEX IF NOT EXISTS idx_standalone_sale_lines_sale ON standalone_sale_lines(saleId);

CREATE INDEX IF NOT EXISTS idx_standalone_sale_obligations_sale ON standalone_sale_obligations(saleId, status);

CREATE INDEX IF NOT EXISTS idx_standalone_sale_payments_sale ON standalone_sale_payments(saleId);

CREATE INDEX IF NOT EXISTS idx_standalone_sales_sold ON standalone_sales(soldAt);
`;

function ensureStandaloneSalesSchema(db) {
  db.exec(DDL);
}

module.exports = { ensureStandaloneSalesSchema };
