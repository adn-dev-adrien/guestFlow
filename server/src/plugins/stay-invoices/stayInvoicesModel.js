/**
 * The `stay_invoices` table (specs/accounting/stay-invoices.md § 5). A payment marked again after an undo gets a new row: `paymentKey` is the stay, the ledger key and a
 * sequence, so the cancelled invoice stays as it was and the new payment has its own.
 */

function create(db) {
  const find = (id) => db.prepare('SELECT * FROM stay_invoices WHERE id = ?').get(Number(id)) || null;
  const COLUMNS = ['qontoInvoiceId', 'number', 'state', 'error', 'attempts', 'mailedAt', 'issuedAt', 'cancelledAt', 'amountCents', 'kind', 'markPending'];
  return {
    find,
    /** The invoice of a payment now: the latest one that is not cancelled. */
    activeOf: (reservationId, ledgerKey) => db.prepare("SELECT * FROM stay_invoices WHERE reservationId = ? AND ledgerKey = ? AND state <> 'cancelled' ORDER BY id DESC").get(Number(reservationId), String(ledgerKey)) || null,
    activeFor: (reservationId) => db.prepare("SELECT * FROM stay_invoices WHERE reservationId = ? AND state <> 'cancelled' ORDER BY id").all(Number(reservationId)),
    insert({ reservationId, payment }) {
      const sequence = db.prepare('SELECT COUNT(*) AS n FROM stay_invoices WHERE reservationId = ? AND ledgerKey = ?').get(Number(reservationId), payment.ledgerKey).n + 1;
      const id = db.prepare(`INSERT INTO stay_invoices (reservationId, ledgerKey, ledgerKeys, paymentKey, paymentLinkId, kind, amountCents, state)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`).run(
        Number(reservationId), payment.ledgerKey, JSON.stringify(payment.ledgerKeys), `${reservationId}:${payment.ledgerKey}:${sequence}`,
        payment.paymentLinkId == null ? null : String(payment.paymentLinkId), payment.kind, payment.amountCents,
      ).lastInsertRowid;
      return find(id);
    },
    set(id, fields) {
      const keys = Object.keys(fields).filter((key) => COLUMNS.includes(key));
      if (keys.length > 0) db.prepare(`UPDATE stay_invoices SET ${keys.map((key) => `${key} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((key) => fields[key]), Number(id));
      return find(id);
    },
    /** Every stay with a payment still to invoice, to mail or to watch, and every stay with an active invoice issued since `since` (an undone payment cancels it, mailed or not): what the hourly job walks. */
    openStays: (since) => db.prepare(`SELECT DISTINCT reservationId FROM stay_invoices
      WHERE (state IN ('pending', 'failed') AND substr(createdAt, 1, 10) >= substr(@since, 1, 10)) OR (state = 'issued' AND substr(issuedAt, 1, 10) >= substr(@since, 1, 10))`).all({ since: String(since) }).map((r) => r.reservationId),
    /** The issued invoices whose « marquer payée » Qonto did not take yet. */
    markPending: () => db.prepare("SELECT * FROM stay_invoices WHERE state = 'issued' AND markPending = 1 AND qontoInvoiceId IS NOT NULL").all(),
    linkInvoice: (paymentLinkId) => db.prepare("SELECT * FROM stay_invoices WHERE paymentLinkId = ? AND state = 'issued' ORDER BY id DESC").get(String(paymentLinkId)) || null,
    count: () => db.prepare('SELECT COUNT(*) AS n FROM stay_invoices').get().n,
  };
}

module.exports = { create };
