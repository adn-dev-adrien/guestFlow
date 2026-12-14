/**
 * Boot migration of the devis payments (specs/payments/quote-full-or-installments.md § 5, lot 2):
 *   - `payment_links.type` accepts `'installment-deposit'` (the link that pays the Acompte of a devis and chooses the three installments);
 *   - `devis_payment_events` keeps what the home shows about a devis paid by transfer or by link: « Devis confirmés » and « Virement à rattacher à un devis ».
 *
 * SQLite cannot alter a CHECK: the table is rebuilt from its own stored definition (so every column added since survives), its indexes and
 * triggers recreated. The new CHECK is a superset of the old one — the previous release still runs on this schema (self-update rule 31). Idempotent.
 */

const NEW_TYPE = "'installment-deposit'";

const tableSql = (db, table) => {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  return row ? row.sql : null;
};
const columnsOf = (db, table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);

function allowInstallmentDepositLinks(db) {
  const sql = tableSql(db, 'payment_links');
  if (!sql || sql.includes(NEW_TYPE)) return false;
  const widened = sql.replace(/(CHECK\s*\(\s*type\s+IN\s*\([^)]*?)'installment'\s*\)/i, `$1'installment', ${NEW_TYPE})`);
  if (widened === sql) return false;
  const attached = db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name = 'payment_links' AND type IN ('index', 'trigger') AND sql IS NOT NULL").all().map((r) => r.sql);
  const next = widened.replace(/CREATE TABLE\s+"?payment_links"?/i, 'CREATE TABLE payment_links__new');
  db.transaction(() => {
    db.exec(next);
    const shared = columnsOf(db, 'payment_links__new').filter((c) => columnsOf(db, 'payment_links').includes(c)).join(', ');
    db.exec(`INSERT INTO payment_links__new (${shared}) SELECT ${shared} FROM payment_links`);
    const seq = db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get('payment_links');
    db.exec('DROP TABLE payment_links');
    db.exec('ALTER TABLE payment_links__new RENAME TO payment_links');
    if (seq) {
      const updated = db.prepare('UPDATE sqlite_sequence SET seq = CAST(? AS INTEGER) WHERE name = ?').run(seq.seq, 'payment_links');
      if (updated.changes === 0) db.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, CAST(? AS INTEGER))').run('payment_links', seq.seq);
    }
    attached.forEach((statement) => db.exec(statement));
  })();
  return true;
}

function createDevisPaymentEvents(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS devis_payment_events (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      devisId       INTEGER NOT NULL,
      kind          TEXT NOT NULL CHECK (kind IN ('confirmed', 'transfer-to-link')),
      reservationId INTEGER,
      creditId      TEXT NOT NULL DEFAULT '',
      choice        TEXT,
      amountCents   INTEGER,
      reason        TEXT,
      detail        TEXT,
      createdAt     TEXT NOT NULL DEFAULT (datetime('now')),
      resolvedAt    TEXT,
      UNIQUE (kind, devisId, creditId)
    );
    CREATE INDEX IF NOT EXISTS idx_devis_payment_events_open ON devis_payment_events(kind, resolvedAt);
  `);
}

function runDevisPaymentsMigration(db) {
  const rebuilt = allowInstallmentDepositLinks(db);
  createDevisPaymentEvents(db);
  return { rebuilt };
}

module.exports = { runDevisPaymentsMigration, allowInstallmentDepositLinks, createDevisPaymentEvents };
