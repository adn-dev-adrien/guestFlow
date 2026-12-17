/**
 * The plugin-owned tables of the bank reconciliation (specs/accounting/qonto-bank-reconciliation.md §5), created by
 * the migration `reconciliation_v1`. No core table is touched (plugin rule 6).
 */

const TABLES = ['bank_transactions', 'bank_reconciliation_lines', 'bank_reconciliation_fiche_writes',
  'bank_reconciliation_discards', 'bank_transactions_outside', 'mollie_payment_splits', 'mollie_settlements',
  'mollie_settlement_payments', 'mollie_balance_transactions', 'mollie_settlement_failures', 'mollie_settlement_statements',
  'bank_reconciliation_sale_payments', 'sale_invoice_attachments'];

function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS bank_transactions (
      id TEXT PRIMARY KEY,
      bankAccountId TEXT NOT NULL,
      amountCents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      settledAt TEXT, emittedAt TEXT, updatedAt TEXT,
      operationType TEXT, label TEXT, counterpartyName TEXT, reference TEXT, note TEXT,
      source TEXT NOT NULL DEFAULT 'qonto',
      fetchedAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_bank_transactions_settled ON bank_transactions (settledAt);
    CREATE TABLE IF NOT EXISTS bank_reconciliation_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transactionId TEXT NOT NULL, reservationId INTEGER NOT NULL, ledgerKey TEXT NOT NULL,
      amountCents INTEGER NOT NULL, createdAt TEXT NOT NULL, createdBy INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_bank_reconciliation_lines_tx ON bank_reconciliation_lines (transactionId);
    CREATE INDEX IF NOT EXISTS idx_bank_reconciliation_lines_res ON bank_reconciliation_lines (reservationId);
    CREATE TABLE IF NOT EXISTS bank_reconciliation_fiche_writes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reservationId INTEGER NOT NULL, ledgerKey TEXT NOT NULL,
      transactionIds TEXT NOT NULL,
      priorJson TEXT NOT NULL,
      writtenJson TEXT NOT NULL,
      createdAt TEXT NOT NULL, createdBy INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_bank_reconciliation_writes_res ON bank_reconciliation_fiche_writes (reservationId, ledgerKey);
    CREATE TABLE IF NOT EXISTS bank_reconciliation_discards (
      transactionId TEXT NOT NULL, reservationId INTEGER NOT NULL, ledgerKey TEXT NOT NULL,
      createdAt TEXT NOT NULL, PRIMARY KEY (transactionId, reservationId, ledgerKey)
    );
    CREATE TABLE IF NOT EXISTS bank_transactions_outside (
      transactionId TEXT PRIMARY KEY, createdAt TEXT NOT NULL, createdBy INTEGER
    );
  `);
}

/** `reconciliation_v2` — who confirmed a line and with which others (specs/accounting/reconciliation-assisted-matching.md §5). */
function upV2(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(bank_reconciliation_lines)').all().map((c) => c.name));
  if (!columns.has('auto')) db.exec('ALTER TABLE bank_reconciliation_lines ADD COLUMN auto INTEGER NOT NULL DEFAULT 0');
  if (!columns.has('groupId')) db.exec('ALTER TABLE bank_reconciliation_lines ADD COLUMN groupId TEXT');
}

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
const columnsOf = (db, table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));

// The Mollie tables of specs/payments/mollie-rolling-reserve-and-incoming-payments.md §5, in their final shape.
const MOLLIE_SETTLEMENTS_SQL = `
  CREATE TABLE IF NOT EXISTS mollie_settlements (
    id TEXT PRIMARY KEY, reference TEXT NOT NULL, settledAt TEXT,
    amountCents INTEGER NOT NULL DEFAULT 0, costsCents INTEGER NOT NULL DEFAULT 0,
    reserveHeldCents INTEGER NOT NULL DEFAULT 0, reserveReleasedCents INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'payments',
    fetchedAt TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_mollie_settlements_ref ON mollie_settlements (reference);
  CREATE TABLE IF NOT EXISTS mollie_settlement_payments (
    settlementId TEXT NOT NULL, molliePaymentId TEXT NOT NULL,
    amountCents INTEGER NOT NULL, paidAt TEXT, description TEXT, splitId TEXT,
    kind TEXT NOT NULL DEFAULT 'immediate', grossCents INTEGER, reserveCents INTEGER, feeCents INTEGER,
    PRIMARY KEY (settlementId, molliePaymentId, kind)
  );`;

const MOLLIE_TABLES_SQL = `
  CREATE TABLE IF NOT EXISTS mollie_payment_splits (
    sourceType TEXT NOT NULL, sourceKey TEXT NOT NULL,
    reservationId INTEGER, ledgerKey TEXT,
    grossCents INTEGER NOT NULL, immediateCents INTEGER NOT NULL, reserveCents INTEGER NOT NULL,
    ratePercent REAL NOT NULL, holdDays INTEGER NOT NULL,
    paidAt TEXT NOT NULL, molliePaymentId TEXT, refundedCents INTEGER NOT NULL DEFAULT 0, refundCheckedAt TEXT, refundDays TEXT,
    createdAt TEXT NOT NULL,
    PRIMARY KEY (sourceType, sourceKey)
  );
  CREATE INDEX IF NOT EXISTS idx_mollie_payment_splits_res ON mollie_payment_splits (reservationId);
  ${MOLLIE_SETTLEMENTS_SQL}
  CREATE TABLE IF NOT EXISTS mollie_balance_transactions (
    id TEXT PRIMARY KEY, type TEXT NOT NULL, createdAt TEXT NOT NULL,
    resultCents INTEGER NOT NULL, initialCents INTEGER NOT NULL, deductionsCents INTEGER NOT NULL DEFAULT 0,
    settlementId TEXT, paymentId TEXT, description TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_mollie_balance_transactions_at ON mollie_balance_transactions (createdAt);
  CREATE TABLE IF NOT EXISTS mollie_settlement_failures (
    reference TEXT PRIMARY KEY, failedAt TEXT NOT NULL, retryAt TEXT NOT NULL, message TEXT NOT NULL
  );`;

/**
 * The bare ledger keys a paid link's reconciliation lines may carry before rule 8: the row of its type — and, for a
 * complement, the row the ledger draws when it is deferred to the check-out.
 */
function bareKeysOf(link, numbers) {
  const { linkLedgerKey } = require('./molliePaymentSplits');
  const key = linkLedgerKey(link, (id) => numbers.get(Number(id)) ?? null);
  if (!key) return [];
  return key === 'complement' ? ['complement', 'checkoutComplement'] : [key];
}

/**
 * Rule 8 — the reconciliation lines and discards of a paid link move onto its `#immediat` tranche. Reads exactly the links
 * the splits model splits (`PAID_LINK_FILTER`). A discard whose target already exists is dropped (the primary key would
 * refuse the move); a line has no such key and always moves. Idempotent: a rerun finds nothing to rewrite.
 */
function rewriteLinkKeys(db) {
  if (!hasTable(db, 'payment_links')) return;
  const { PAID_LINK_FILTER } = require('./molliePaymentSplits');
  const numbers = hasTable(db, 'reservation_installments')
    ? new Map(db.prepare('SELECT id, number FROM read_reservation_installments').all().map((i) => [Number(i.id), Number(i.number)]))
    : new Map();
  const have = columnsOf(db, 'payment_links');
  const links = db.prepare(`SELECT l.id, l.reservationId, l.type${have.has('basketJson') ? ', l.basketJson' : ''}${have.has('installmentId') ? ', l.installmentId' : ''}
    FROM read_payment_links l WHERE ${PAID_LINK_FILTER}`).all();
  const moveLines = db.prepare("UPDATE bank_reconciliation_lines SET ledgerKey = ledgerKey || '#immediat' WHERE reservationId = ? AND ledgerKey = ?");
  const dropShadowed = db.prepare(`DELETE FROM bank_reconciliation_discards WHERE reservationId = ? AND ledgerKey = ? AND EXISTS (
    SELECT 1 FROM bank_reconciliation_discards d WHERE d.transactionId = bank_reconciliation_discards.transactionId
      AND d.reservationId = bank_reconciliation_discards.reservationId AND d.ledgerKey = bank_reconciliation_discards.ledgerKey || '#immediat')`);
  const moveDiscards = db.prepare("UPDATE bank_reconciliation_discards SET ledgerKey = ledgerKey || '#immediat' WHERE reservationId = ? AND ledgerKey = ?");
  db.transaction(() => {
    links.forEach((link) => {
      bareKeysOf(link, numbers).forEach((key) => {
        moveLines.run(Number(link.reservationId), key);
        dropShadowed.run(Number(link.reservationId), key);
        moveDiscards.run(Number(link.reservationId), key);
      });
    });
  })();
}

/**
 * `reconciliation_v3` (specs/payments/mollie-rolling-reserve-and-incoming-payments.md §5) — the split of a Mollie payment (a link, a
 * Qonto invoice or a card payment recorded on site: `sourceType` + `sourceKey`), the
 * settlements read from Mollie, the Qonto transaction id, and the reconciliation lines of a paid link moved onto its
 * immediate tranche (rule 8). Idempotent: a rerun finds nothing to rewrite.
 */
function upV3(db) {
  db.exec(MOLLIE_TABLES_SQL);
  if (!columnsOf(db, 'bank_transactions').has('qontoReference')) db.exec('ALTER TABLE bank_transactions ADD COLUMN qontoReference TEXT');
  rewriteLinkKeys(db);
}

/**
 * `reconciliation_v3b` — reaches the final Mollie schema from ANY state. Development and shadow databases ran drafts of
 * `reconciliation_v3` that the migration ledger never re-runs: the first draft kept `payment_link_splits` and settlement
 * payments keyed by `paymentLinkId`; the second had `mollie_payment_splits` but settlements without `source` and
 * payments without `kind`. The two settlement tables hold only what Mollie can say again, so a draft shape is dropped
 * and re-created (the next read fills it); the splits are copied from the first draft's table. Everything else is
 * `IF NOT EXISTS` / a column check. A database already on the final shape is untouched.
 */
function upV3b(db) {
  const settlementShape = hasTable(db, 'mollie_settlements') && columnsOf(db, 'mollie_settlements').has('source');
  const paymentShape = hasTable(db, 'mollie_settlement_payments') && columnsOf(db, 'mollie_settlement_payments').has('kind');
  if ((hasTable(db, 'mollie_settlements') && !settlementShape) || (hasTable(db, 'mollie_settlement_payments') && !paymentShape)) {
    db.exec('DROP TABLE IF EXISTS mollie_settlement_payments; DROP TABLE IF EXISTS mollie_settlements;');
  }
  db.exec(MOLLIE_TABLES_SQL);
  const bank = columnsOf(db, 'bank_transactions');
  if (bank.size > 0 && !bank.has('qontoReference')) db.exec('ALTER TABLE bank_transactions ADD COLUMN qontoReference TEXT');
  if (!columnsOf(db, 'mollie_payment_splits').has('refundCheckedAt')) db.exec('ALTER TABLE mollie_payment_splits ADD COLUMN refundCheckedAt TEXT');
  if (hasTable(db, 'payment_link_splits')) {
    db.exec(`INSERT OR IGNORE INTO mollie_payment_splits
      (sourceType, sourceKey, reservationId, ledgerKey, grossCents, immediateCents, reserveCents, ratePercent, holdDays, paidAt, molliePaymentId, refundedCents, createdAt)
      SELECT 'link', paymentLinkId, reservationId, ledgerKey, grossCents, immediateCents, reserveCents, ratePercent, holdDays, paidAt, molliePaymentId, refundedCents, createdAt
      FROM payment_link_splits;
      DROP TABLE payment_link_splits;`);
  }
  rewriteLinkKeys(db);
}

/**
 * `reconciliation_v4` (specs/accounting/mollie-settlement-receipts.md §5) — what became of the statement of each Mollie credit.
 * Additive: no existing row is touched.
 */
function upV4(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS mollie_settlement_statements (
      transactionId TEXT PRIMARY KEY,
      settlementId TEXT NOT NULL,
      state TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      lastError TEXT,
      attachmentId TEXT, attachedAt TEXT,
      firstAttemptAt TEXT,
      updatedAt TEXT NOT NULL
    );`);
}

/**
 * `reconciliation_v5` (specs/resources/outside-booking-fiche-page.md rule 30) — which payments of a sale outside a stay a confirmed card
 * batch covered, one row per `standalone_sale_payments` row. Additive: no existing row is touched.
 */
function upV5(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS bank_reconciliation_sale_payments (
      transactionId TEXT NOT NULL, salePaymentId INTEGER NOT NULL, amountCents INTEGER NOT NULL,
      groupId TEXT, createdAt TEXT NOT NULL, createdBy INTEGER,
      PRIMARY KEY (transactionId, salePaymentId)
    );
    CREATE INDEX IF NOT EXISTS idx_bank_reconciliation_sale_payments_pay ON bank_reconciliation_sale_payments (salePaymentId);`);
}

/**
 * `reconciliation_v6` (specs/accounting/online-sale-invoices.md §5) — the invoice of a sale joined to a bank credit, one row per (invoice, transaction): a sale paid online has
 * one per credit that carries its money. Additive: no existing row is touched.
 */
function upV6(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sale_invoice_attachments (
      qontoInvoiceId TEXT NOT NULL, transactionId TEXT NOT NULL,
      part TEXT NOT NULL, state TEXT NOT NULL,
      attachmentId TEXT, attempts INTEGER NOT NULL DEFAULT 0, lastError TEXT,
      settledOn TEXT, attachedAt TEXT, updatedAt TEXT NOT NULL,
      PRIMARY KEY (qontoInvoiceId, transactionId)
    );`);
}

/**
 * `reconciliation_v7` (specs/accounting/qonto-online-payouts.md rule 3) — drops the Mollie split a link acquired by Qonto never had: no Mollie payment, no bank line on
 * either tranche. A split Mollie really carried, or a bank line rests on, is kept and logged once. Idempotent: a rerun finds nothing to drop.
 */
function upV7(db, log = (message) => console.warn(message)) {
  if (!hasTable(db, 'payment_links') || !hasTable(db, 'mollie_payment_splits')) return 0;
  const { isQontoAcquired } = require('./qontoAcquiring');
  const hasLine = db.prepare('SELECT 1 FROM bank_reconciliation_lines WHERE reservationId = ? AND ledgerKey IN (?, ?, ?, ?)');
  const drop = db.prepare("DELETE FROM mollie_payment_splits WHERE sourceType = 'link' AND sourceKey = ?");
  let dropped = 0;
  db.transaction(() => {
    db.prepare(`SELECT s.sourceKey, s.reservationId, s.ledgerKey, s.molliePaymentId, l.paidAt FROM mollie_payment_splits s
      JOIN read_payment_links l ON CAST(l.id AS TEXT) = s.sourceKey WHERE s.sourceType = 'link'`).all()
      .filter((row) => isQontoAcquired(row))
      .forEach((row) => {
        const key = String(row.ledgerKey);
        const twin = key === 'complement' ? 'checkoutComplement' : key;
        const line = hasLine.get(Number(row.reservationId || 0), `${key}#immediat`, `${key}#retenue`, `${twin}#immediat`, `${twin}#retenue`);
        if (row.molliePaymentId || line) {
          log(`[online-payment] split of link ${row.sourceKey} kept: ${row.molliePaymentId ? 'a Mollie payment carries it' : 'a bank line rests on it'}`);
          return;
        }
        dropped += drop.run(String(row.sourceKey)).changes;
      });
  })();
  return dropped;
}

/**
 * `reconciliation_v8` (specs/accounting/qonto-online-payouts.md rules 17-19) — Qonto's own transaction UUID, kept beside the readable id the table is keyed on: an attachment
 * is uploaded to the UUID. Additive and idempotent: no row is touched, a credit read before gets its UUID the first time a file must be joined to it.
 */
function upV8(db) {
  if (columnsOf(db, 'bank_transactions').size > 0 && !columnsOf(db, 'bank_transactions').has('qontoId')) db.exec('ALTER TABLE bank_transactions ADD COLUMN qontoId TEXT');
}

/**
 * `reconciliation_v9` (specs/resources/outside-booking-fiche-page.md rule 30, 2026-12-09) — the second trace of a sale paid by a Qonto link: every line of a
 * `sale:…:link-<id>` receipt (no `#` suffix) gets its `bank_reconciliation_sale_payments` row, so the fiche reads « Rapproché ».
 * Additive and idempotent: only the missing rows are inserted, only when the sale payment exists. Returns the count.
 */
function upV9(db, log = (message) => console.warn(message)) {
  if (!hasTable(db, 'bank_reconciliation_lines') || !hasTable(db, 'bank_reconciliation_sale_payments') || !hasTable(db, 'standalone_sale_payments')) return 0;
  const { SALE_LINK_KEY } = require('./reconciliationModel');
  const find = db.prepare('SELECT id FROM standalone_sale_payments WHERE source = ? ORDER BY id LIMIT 1');
  const insert = db.prepare(`INSERT OR IGNORE INTO bank_reconciliation_sale_payments (transactionId, salePaymentId, amountCents, groupId, createdAt, createdBy)
    VALUES (?, ?, ?, ?, ?, ?)`);
  let added = 0;
  db.transaction(() => {
    db.prepare('SELECT * FROM bank_reconciliation_lines WHERE reservationId = 0 ORDER BY id').all().forEach((line) => {
      const found = SALE_LINK_KEY.exec(String(line.ledgerKey));
      const payment = found ? find.get(`payment-link:${found[1]}`) : null;
      if (payment) added += insert.run(String(line.transactionId), payment.id, line.amountCents, line.groupId, line.createdAt, line.createdBy).changes;
    });
  })();
  if (added > 0) log(`[online-payment] reconciliation_v9: ${added} Qonto link sale payment(s) marked reconciled`);
  return added;
}

/**
 * `reconciliation_v10` (specs/accounting/qonto-online-payouts.md rule 19) — an invoice attachment an operator created by pasting Qonto's UUID before 1.14.4 is stored
 * under that UUID; the credit's rows are read under GuestFlow's own id, so such a row would be joined a second time. Remaps its `transactionId` to the credit's id.
 * Idempotent and never destructive: a row already under a credit's id, an unknown UUID, an ambiguous one, or one whose (invoice, credit) row already exists is left as it is.
 * Returns `{ remapped, kept }`.
 */
function upV10(db, log = (message) => console.warn(message)) {
  const none = { remapped: 0, kept: 0 };
  if (!hasTable(db, 'sale_invoice_attachments') || !hasTable(db, 'bank_transactions')) return none;
  const columns = columnsOf(db, 'bank_transactions');
  if (!columns.has('qontoId') || !columns.has('qontoReference')) return none;
  const isCredit = db.prepare('SELECT 1 FROM bank_transactions WHERE id = ?');
  const holders = db.prepare('SELECT id FROM bank_transactions WHERE qontoId = ? OR qontoReference = ?');
  const taken = db.prepare('SELECT 1 FROM sale_invoice_attachments WHERE qontoInvoiceId = ? AND transactionId = ?');
  const move = db.prepare('UPDATE sale_invoice_attachments SET transactionId = ? WHERE qontoInvoiceId = ? AND transactionId = ?');
  let remapped = 0;
  let kept = 0;
  db.transaction(() => {
    db.prepare('SELECT qontoInvoiceId, transactionId FROM sale_invoice_attachments').all().forEach((row) => {
      if (isCredit.get(row.transactionId)) return;
      const found = holders.all(row.transactionId, row.transactionId);
      if (found.length !== 1) { if (found.length > 1) kept += 1; return; }
      if (taken.get(row.qontoInvoiceId, found[0].id)) { kept += 1; return; }
      remapped += move.run(found[0].id, row.qontoInvoiceId, row.transactionId).changes;
    });
  })();
  if (remapped > 0 || kept > 0) log(`[online-payment] reconciliation_v10: ${remapped} invoice attachment(s) re-keyed to the credit's id, ${kept} left as they were`);
  return { remapped, kept };
}

/**
 * `reconciliation_v11` (specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 34) — the day each refund of a Mollie payment was first seen, `refundDays`
 * (JSON `[{ day, cents }]`). Additive and idempotent: a refund stored before it stays in `refundedCents` alone and keeps being netted on the payment day,
 * so a month already exported never moves.
 */
function upV11(db) {
  if (hasTable(db, 'mollie_payment_splits') && !columnsOf(db, 'mollie_payment_splits').has('refundDays')) db.exec('ALTER TABLE mollie_payment_splits ADD COLUMN refundDays TEXT');
}

module.exports = { TABLES, up, upV2, upV3, upV3b, upV4, upV5, upV6, upV7, upV8, upV9, upV10, upV11 };
