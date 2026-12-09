/**
 * Decisions of the operator (specs/accounting/qonto-bank-reconciliation.md rules 11, 12, 17, 38): reconciliation
 * lines, discarded pairs, credits marked « Hors réservation », and what a confirmation wrote on a fiche.
 */

/** The link of a sale paid by a Qonto link, read from the ledger key of its line (a Mollie split ends in `#immediat` / `#retenue` and never matches). */
const SALE_LINK_KEY = /^sale:.+:link-(\d+)$/;

/** The `standalone_sale_payments` row a payment link recorded, or null. */
function salePaymentOfLink(db, linkId) {
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'standalone_sale_payments'").get();
  if (!hasTable) return null;
  return db.prepare('SELECT id FROM standalone_sale_payments WHERE source = ? ORDER BY id LIMIT 1').get(`payment-link:${linkId}`) || null;
}

function createReconciliationModel(db) {
  const nowIso = () => new Date().toISOString();

  /** Rule 30 (outside-booking-fiche-page), 2026-12-09 — the second trace of a Qonto link payment: its line in `bank_reconciliation_sale_payments`. */
  function linkTraceOf(line) {
    if (Number(line.reservationId) !== 0) return null;
    const found = SALE_LINK_KEY.exec(String(line.ledgerKey));
    const payment = found ? salePaymentOfLink(db, found[1]) : null;
    return payment ? { salePaymentId: payment.id } : null;
  }

  return {
    listLines() {
      return db.prepare('SELECT * FROM bank_reconciliation_lines ORDER BY id').all();
    },
    linesOfTransaction(transactionId) {
      return db.prepare('SELECT * FROM bank_reconciliation_lines WHERE transactionId = ? ORDER BY id').all(String(transactionId));
    },
    linesOfReceipt(reservationId, ledgerKey) {
      return db.prepare('SELECT * FROM bank_reconciliation_lines WHERE reservationId = ? AND ledgerKey = ? ORDER BY id')
        .all(Number(reservationId), String(ledgerKey));
    },
    /** The line of a Qonto link payment of a sale writes its trace in the same transaction. */
    addLine({ transactionId, reservationId, ledgerKey, amountCents, createdBy = null, auto = false, groupId = null }) {
      return db.transaction(() => {
        const cents = Math.round(amountCents);
        const id = db.prepare(`INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents, createdAt, createdBy, auto, groupId)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(String(transactionId), Number(reservationId), String(ledgerKey), cents, nowIso(), createdBy, auto ? 1 : 0, groupId).lastInsertRowid;
        const trace = linkTraceOf({ reservationId, ledgerKey });
        if (trace) {
          db.prepare(`INSERT OR IGNORE INTO bank_reconciliation_sale_payments (transactionId, salePaymentId, amountCents, groupId, createdAt, createdBy)
            VALUES (?, ?, ?, ?, ?, ?)`).run(String(transactionId), trace.salePaymentId, cents, groupId, nowIso(), createdBy);
        }
        return id;
      })();
    },
    /** Deletes the credit's lines and the link traces they wrote, and returns the lines, so « Défaire » can discard what was confirmed automatically. */
    removeLinesOfTransaction(transactionId) {
      return db.transaction(() => {
        const removed = db.prepare('SELECT * FROM bank_reconciliation_lines WHERE transactionId = ?').all(String(transactionId));
        const dropTrace = db.prepare('DELETE FROM bank_reconciliation_sale_payments WHERE transactionId = ? AND salePaymentId = ?');
        removed.forEach((line) => {
          const trace = linkTraceOf(line);
          if (trace) dropTrace.run(String(transactionId), trace.salePaymentId);
        });
        db.prepare('DELETE FROM bank_reconciliation_lines WHERE transactionId = ?').run(String(transactionId));
        return removed;
      })();
    },

    /** Rule 30 (outside-booking-fiche-page) — the payments of sales outside a stay that the credit's confirmed card batch covered. */
    addSalePayments({ transactionId, payments, groupId = null, createdBy = null }) {
      const insert = db.prepare(`INSERT OR IGNORE INTO bank_reconciliation_sale_payments (transactionId, salePaymentId, amountCents, groupId, createdAt, createdBy)
        VALUES (?, ?, ?, ?, ?, ?)`);
      payments.forEach((p) => insert.run(String(transactionId), Number(p.id), Math.round(p.cents), groupId, nowIso(), createdBy));
    },
    /**
     * What each credit's confirmed card batch counted of the sales outside a stay (cents by transaction id). The traces a Qonto link
     * payment writes with its line are left out: the line already counts them.
     */
    cardBatchSalesCents() {
      const has = (t) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
      if (!has('bank_reconciliation_sale_payments')) return new Map();
      const joined = has('standalone_sale_payments');
      const rows = db.prepare(`SELECT s.transactionId AS id, SUM(s.amountCents) AS cents FROM bank_reconciliation_sale_payments s
        ${joined ? 'LEFT JOIN standalone_sale_payments p ON p.id = s.salePaymentId WHERE COALESCE(p.source, \'\') NOT LIKE \'payment-link:%\'' : ''}
        GROUP BY s.transactionId`).all();
      return new Map(rows.map((r) => [r.id, Number(r.cents)]));
    },
    removeSalePayments(transactionId) {
      db.prepare('DELETE FROM bank_reconciliation_sale_payments WHERE transactionId = ?').run(String(transactionId));
    },

    discardedKeys() {
      return new Set(db.prepare('SELECT transactionId, reservationId, ledgerKey FROM bank_reconciliation_discards').all()
        .map((d) => `${d.transactionId}|${d.reservationId}|${d.ledgerKey}`));
    },
    discard({ transactionId, reservationId, ledgerKey }) {
      db.prepare(`INSERT OR IGNORE INTO bank_reconciliation_discards (transactionId, reservationId, ledgerKey, createdAt) VALUES (?, ?, ?, ?)`)
        .run(String(transactionId), Number(reservationId), String(ledgerKey), nowIso());
    },

    outsideIds() {
      return new Set(db.prepare('SELECT transactionId FROM bank_transactions_outside').all().map((r) => r.transactionId));
    },
    markOutside(transactionId, createdBy = null) {
      db.prepare('INSERT OR IGNORE INTO bank_transactions_outside (transactionId, createdAt, createdBy) VALUES (?, ?, ?)')
        .run(String(transactionId), nowIso(), createdBy);
    },
    unmarkOutside(transactionId) {
      db.prepare('DELETE FROM bank_transactions_outside WHERE transactionId = ?').run(String(transactionId));
    },

    recordFicheWrite({ reservationId, ledgerKey, transactionIds, prior, written, createdBy = null }) {
      return db.prepare(`INSERT INTO bank_reconciliation_fiche_writes (reservationId, ledgerKey, transactionIds, priorJson, writtenJson, createdAt, createdBy)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(Number(reservationId), String(ledgerKey), JSON.stringify(transactionIds), JSON.stringify(prior), JSON.stringify(written), nowIso(), createdBy).lastInsertRowid;
    },
    /** The writes that involve a transaction, newest first. */
    ficheWritesOfTransaction(transactionId) {
      return db.prepare('SELECT * FROM bank_reconciliation_fiche_writes ORDER BY id DESC').all()
        .filter((w) => JSON.parse(w.transactionIds).includes(String(transactionId)))
        .map((w) => ({ ...w, transactionIds: JSON.parse(w.transactionIds), prior: JSON.parse(w.priorJson), written: JSON.parse(w.writtenJson) }));
    },
    deleteFicheWrite(id) {
      db.prepare('DELETE FROM bank_reconciliation_fiche_writes WHERE id = ?').run(Number(id));
    },

    countAll() {
      const n = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
      return { lines: n('bank_reconciliation_lines'), discards: n('bank_reconciliation_discards'), outside: n('bank_transactions_outside') };
    },
  };
}

module.exports = { createReconciliationModel, SALE_LINK_KEY, salePaymentOfLink };
