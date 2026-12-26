/**
 * The tables of the plugin (specs/gift-vouchers/gift-vouchers.md §5, specs/gift-vouchers/gift-voucher-campaigns.md §5), in their final shape, in one idempotent migration. No core column and no
 * foreign key into the core: a voucher outlives a deleted reservation and a deactivated plugin keeps its rows (rule 4).
 * `publicTokenEncrypted` keeps the voucher link (rule 21) re-sendable, like `guest_stay_links.tokenEncrypted`.
 * The ledger is append-only (rule 31): the triggers refuse an update and a delete.
 */

const rules = require('./voucherRules');

const { KINDS } = rules;

const list = (values) => values.map((v) => `'${v}'`).join(', ');

const TABLES_SQL = `
  CREATE TABLE IF NOT EXISTS gift_voucher_orders (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    publicTokenHash      TEXT UNIQUE,
    publicTokenEncrypted TEXT,
    amountCents          INTEGER NOT NULL CHECK (amountCents > 0),
    recipientName        TEXT NOT NULL DEFAULT '',
    senderName           TEXT NOT NULL DEFAULT '',
    message              TEXT NOT NULL DEFAULT '',
    email                TEXT NOT NULL DEFAULT '',
    language             TEXT NOT NULL DEFAULT 'fr' CHECK (language IN ('fr', 'en')),
    termsVersionId       INTEGER,
    termsAcceptedAt      TEXT,
    visitorHash          TEXT,
    source               TEXT NOT NULL CHECK (source IN ('site', 'manual')),
    paymentMethod        TEXT,
    linkId               INTEGER,
    state                TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'issued')),
    createdAt            TEXT NOT NULL,
    createdBy            TEXT NOT NULL DEFAULT 'public',
    campaignId           INTEGER,
    contents             TEXT NOT NULL DEFAULT '{"kind":"lodging"}',
    vatLines             TEXT,
    recipientFirstName   TEXT NOT NULL DEFAULT '',
    recipientLastName    TEXT NOT NULL DEFAULT '',
    promoCode            TEXT,
    discountCents        INTEGER NOT NULL DEFAULT 0,
    billing              TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_gift_voucher_orders_state ON gift_voucher_orders(state, createdAt);

  CREATE TABLE IF NOT EXISTS gift_vouchers (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    orderId       INTEGER NOT NULL UNIQUE,
    number        TEXT NOT NULL UNIQUE,
    codeHash      TEXT NOT NULL UNIQUE,
    codeEncrypted TEXT NOT NULL,
    amountCents   INTEGER NOT NULL CHECK (amountCents > 0),
    issuedAt      TEXT NOT NULL,
    expiresOn     TEXT NOT NULL,
    cancelledAt   TEXT,
    mailSentAt    TEXT,
    mailError     TEXT,
    vatRatePercent REAL NOT NULL DEFAULT 10,
    campaignId    INTEGER,
    contents      TEXT NOT NULL DEFAULT '{"kind":"lodging"}',
    vatLines      TEXT,
    visualVersions TEXT,
    cancelReason  TEXT,
    cancelForced  INTEGER NOT NULL DEFAULT 0,
    mailGaveUpAt  TEXT,
    deletedAt     TEXT,
    deletedBy     TEXT,
    internalCash  INTEGER NOT NULL DEFAULT 0,
    qontoInvoiceId TEXT,
    invoiceNumber TEXT,
    invoiceIssuedAt TEXT,
    invoiceState  TEXT,
    invoiceError  TEXT,
    invoiceCancelledAt TEXT,
    invoiceBilling TEXT,
    promoCode     TEXT,
    discountCents INTEGER NOT NULL DEFAULT 0,
    invoiceMailedAt TEXT
  );

  CREATE TABLE IF NOT EXISTS gift_voucher_movements (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    voucherId      INTEGER NOT NULL,
    kind           TEXT NOT NULL CHECK (kind IN (${list(KINDS)})),
    amountCents    INTEGER NOT NULL DEFAULT 0,
    reservationId  INTEGER,
    devisId        INTEGER,
    actor          TEXT NOT NULL,
    note           TEXT,
    idempotencyKey TEXT NOT NULL UNIQUE,
    createdAt      TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_gift_voucher_movements_voucher ON gift_voucher_movements(voucherId, id);
  CREATE TRIGGER IF NOT EXISTS gift_voucher_movements_no_update BEFORE UPDATE ON gift_voucher_movements
    BEGIN SELECT RAISE(ABORT, 'gift_voucher_movements is append-only'); END;
  CREATE TRIGGER IF NOT EXISTS gift_voucher_movements_no_delete BEFORE DELETE ON gift_voucher_movements
    BEGIN SELECT RAISE(ABORT, 'gift_voucher_movements is append-only'); END;

  CREATE TABLE IF NOT EXISTS gift_voucher_checks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    visitorHash TEXT NOT NULL,
    outcome     TEXT NOT NULL CHECK (outcome IN ('usable', 'expired', 'exhausted', 'unknown', 'mistyped')),
    createdAt   TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_gift_voucher_checks_visitor ON gift_voucher_checks(visitorHash, createdAt);
  CREATE INDEX IF NOT EXISTS idx_gift_voucher_checks_at ON gift_voucher_checks(createdAt);

  CREATE TABLE IF NOT EXISTS gift_voucher_campaigns (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    name                TEXT NOT NULL,
    title               TEXT NOT NULL,
    kind                TEXT NOT NULL CHECK (kind IN ('lodging', 'resource')),
    state               TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'on_sale', 'closed')),
    oneShot             INTEGER NOT NULL DEFAULT 0,
    slug                TEXT UNIQUE,
    slugLockedAt        TEXT,
    validityMonths      INTEGER NOT NULL,
    composition         TEXT,
    addOns              TEXT NOT NULL DEFAULT '[]',
    extraTimeMaxMinutes INTEGER NOT NULL DEFAULT 0,
    minAmountCents      INTEGER,
    maxAmountCents      INTEGER,
    ideas               TEXT NOT NULL DEFAULT '[]',
    vatRatePercent      REAL,
    voucherVisualId     INTEGER,
    merchantVisualId    INTEGER,
    createdAt           TEXT NOT NULL,
    updatedAt           TEXT NOT NULL,
    periods             TEXT NOT NULL DEFAULT '["week","weekend"]',
    frontPricePosition  TEXT NOT NULL DEFAULT 'bottom-right'
  );

  CREATE TABLE IF NOT EXISTS gift_voucher_visuals (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    name      TEXT NOT NULL,
    use       TEXT NOT NULL CHECK (use IN ('voucher', 'merchant', 'both')),
    deletedAt TEXT,
    createdAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS gift_voucher_visual_versions (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    visualId  INTEGER NOT NULL,
    path      TEXT NOT NULL,
    width     INTEGER NOT NULL,
    height    INTEGER NOT NULL,
    createdAt TEXT NOT NULL,
    purgedAt  TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_gift_voucher_visual_versions_visual ON gift_voucher_visual_versions(visualId, id);
  CREATE TABLE IF NOT EXISTS gift_voucher_refunds (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    voucherId   INTEGER NOT NULL,
    amountCents INTEGER NOT NULL CHECK (amountCents > 0),
    openedAt    TEXT NOT NULL,
    settledAt   TEXT,
    settledBy   TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_gift_voucher_refunds_voucher ON gift_voucher_refunds(voucherId);

  CREATE TABLE IF NOT EXISTS gift_voucher_uses (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    voucherId      INTEGER NOT NULL,
    state          TEXT NOT NULL CHECK (state IN ('held', 'booked', 'lapsed', 'refund_owed')),
    resourceId     INTEGER NOT NULL,
    date           TEXT NOT NULL,
    startTime      TEXT NOT NULL,
    endTime        TEXT NOT NULL,
    extraMinutes   INTEGER NOT NULL DEFAULT 0,
    addOns         TEXT NOT NULL DEFAULT '[]',
    name           TEXT NOT NULL DEFAULT '',
    email          TEXT NOT NULL,
    phone          TEXT NOT NULL DEFAULT '',
    termsVersionId INTEGER,
    userAgent      TEXT,
    ip             TEXT,
    holdRef        TEXT NOT NULL,
    dueCents       INTEGER NOT NULL DEFAULT 0,
    linkId         INTEGER,
    heldUntil      TEXT NOT NULL,
    bookingId      INTEGER,
    saleId         INTEGER,
    note           TEXT,
    createdAt      TEXT NOT NULL,
    settledAt      TEXT,
    people         INTEGER,
    ref            TEXT,
    recap          TEXT,
    language       TEXT NOT NULL DEFAULT 'fr' CHECK (language IN ('fr', 'en')),
    firstName      TEXT NOT NULL DEFAULT '',
    lastName       TEXT NOT NULL DEFAULT '',
    billing        TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_gift_voucher_uses_voucher ON gift_voucher_uses(voucherId, state);
  CREATE INDEX IF NOT EXISTS idx_gift_voucher_uses_held ON gift_voucher_uses(state, heldUntil);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_voucher_uses_ref ON gift_voucher_uses(ref);
  CREATE TABLE IF NOT EXISTS gift_voucher_unused (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    voucherId  INTEGER NOT NULL,
    label      TEXT NOT NULL,
    valueCents INTEGER NOT NULL,
    at         TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_gift_voucher_unused_voucher ON gift_voucher_unused(voucherId);
`;

const TABLES = ['gift_voucher_orders', 'gift_vouchers', 'gift_voucher_movements', 'gift_voucher_checks'];

/** A new plugin starts with the one `lodging` campaign « sejour », a draft at the defaults (campaigns spec rule 3): the operator sets it up and puts it on sale. */
function seedLodgingCampaign(db) {
  if (db.prepare("SELECT 1 FROM gift_voucher_campaigns WHERE kind = 'lodging' LIMIT 1").get()) return;
  const at = new Date().toISOString();
  db.prepare(`
    INSERT INTO gift_voucher_campaigns (name, title, kind, state, slug, validityMonths, minAmountCents, maxAmountCents, ideas, vatRatePercent, createdAt, updatedAt)
    VALUES ('Bon cadeau séjour', 'Bon cadeau', 'lodging', 'draft', 'sejour', ?, ?, ?, '[]', ?, ?, ?)
  `).run(rules.DEFAULT_VALIDITY_MONTHS, rules.DEFAULT_MIN_CENTS, rules.DEFAULT_MAX_CENTS, rules.DEFAULT_VAT_PERCENT, at, at);
}

const MIGRATIONS = Object.freeze([
  { name: 'gift_vouchers_tables_v1', up: (db) => { db.exec(TABLES_SQL); seedLodgingCampaign(db); } },
  {
    // specs/tech/prune-run-migrations.md rule 10 — the later entries are folded into the tables above; a database older than the newest of them
    // (`gift_voucher_uses.billing`) is refused: the plugin stays off until GuestFlow v4.32.0 has been installed.
    name: 'release_floor_v4_32_0',
    up: (db) => {
      if (!db.prepare('PRAGMA table_info(gift_voucher_uses)').all().some((c) => c.name === 'billing')) {
        throw new Error('gift-vouchers : base antérieure à gift-vouchers 1.29.0 (gift_voucher_uses.billing) — installer d\'abord GuestFlow v4.32.0');
      }
    },
  },
  {
    // specs/site/payment-failure-fallback.md §5 — a buyer whose payment failed leaves a request (rule 7); the owner's payment link is dated (rule 10).
    name: 'gift_voucher_orders_payment_request_v1',
    up: (db) => {
      const have = db.prepare('PRAGMA table_info(gift_voucher_orders)').all().map((c) => c.name);
      ['paymentRequestedAt', 'linkSentAt'].filter((c) => !have.includes(c)).forEach((c) => db.exec(`ALTER TABLE gift_voucher_orders ADD COLUMN ${c} TEXT`));
    },
  },
  {
    // Rule 66 — the closing sentence of the backs is a setting now (neutral by default). An instance that already sold or prepared something keeps the sentence its documents carry today.
    // shortcut: « already has something » = an order, or a campaign other than the untouched seeded draft; upgrade if a seed other than `sejour` appears.
    name: 'gift_voucher_back_closing_line_v1',
    up: (db) => {
      const used = db.prepare('SELECT 1 FROM gift_voucher_orders LIMIT 1').get()
        || db.prepare("SELECT 1 FROM gift_voucher_campaigns WHERE state != 'draft' OR slug != 'sejour' LIMIT 1").get();
      if (used) {
        db.prepare("INSERT OR IGNORE INTO plugin_settings (plugin_id, key, value, updated_at) VALUES ('gift-vouchers', 'backClosingLine', ?, datetime('now'))").run('Savourez votre parenthèse en Ardèche');
      }
    },
  },
]);

module.exports = { MIGRATIONS, TABLES: Object.freeze([...TABLES, 'gift_voucher_campaigns', 'gift_voucher_visuals', 'gift_voucher_visual_versions', 'gift_voucher_refunds', 'gift_voucher_uses', 'gift_voucher_unused']) };
