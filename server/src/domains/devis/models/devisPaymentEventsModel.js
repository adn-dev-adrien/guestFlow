/**
 * What the home shows about a devis paid by transfer or by link (specs/payments/quote-full-or-installments.md rules 18-20, § 5): the table
 * `devis_payment_events`, one row per event.
 *
 *   `confirmed`         a devis became a reservation by a payment — one per devis, shown 7 days (rule 20)
 *   `transfer-to-link`  a credit that carries a devis but could not be confirmed by itself — one per (credit, devis), until confirmed,
 *                       dismissed, or the credit is reconciled elsewhere (rules 18-19)
 */

const CONFIRMED_DAYS = 7;
const parse = (raw) => { try { return raw ? JSON.parse(raw) : {}; } catch { return {}; } };

function buildModel(db) {
  const hydrate = (row) => (row ? { ...row, detail: parse(row.detail) } : null);

  return {
    recordConfirmed({ devisId, reservationId, choice, amountCents = null, detail = {} }) {
      db.prepare(`INSERT INTO devis_payment_events (devisId, kind, reservationId, creditId, choice, amountCents, detail)
                  VALUES (?, 'confirmed', ?, '', ?, ?, ?)
                  ON CONFLICT (kind, devisId, creditId) DO NOTHING`)
        .run(Number(devisId), reservationId == null ? null : Number(reservationId), choice, amountCents, JSON.stringify(detail));
    },

    /** The last 7 days' confirmed devis, most recent first. */
    listConfirmed() {
      return db.prepare(`SELECT * FROM devis_payment_events WHERE kind = 'confirmed' AND resolvedAt IS NULL
                         AND datetime(createdAt) > datetime('now', '-${CONFIRMED_DAYS} days') ORDER BY datetime(createdAt) DESC, id DESC`).all().map(hydrate);
    },

    /** Keeps the proposal of a credit for a devis; a second pass refreshes its reason, never duplicates it. */
    upsertTransfer({ devisId, creditId, choice, amountCents, reason, detail = {} }) {
      db.prepare(`INSERT INTO devis_payment_events (devisId, kind, creditId, choice, amountCents, reason, detail)
                  VALUES (?, 'transfer-to-link', ?, ?, ?, ?, ?)
                  ON CONFLICT (kind, devisId, creditId) DO UPDATE SET choice = excluded.choice, amountCents = excluded.amountCents,
                    reason = excluded.reason, detail = excluded.detail
                    WHERE resolvedAt IS NULL`)
        .run(Number(devisId), String(creditId), choice || null, amountCents, reason, JSON.stringify(detail));
    },

    listTransfers() {
      return db.prepare("SELECT * FROM devis_payment_events WHERE kind = 'transfer-to-link' AND resolvedAt IS NULL ORDER BY datetime(createdAt) DESC, id DESC").all().map(hydrate);
    },

    findTransfer(creditId, devisId) {
      return hydrate(db.prepare("SELECT * FROM devis_payment_events WHERE kind = 'transfer-to-link' AND creditId = ? AND devisId = ?").get(String(creditId), Number(devisId)));
    },

    resolveTransfer(creditId, devisId) {
      return db.prepare("UPDATE devis_payment_events SET resolvedAt = datetime('now') WHERE kind = 'transfer-to-link' AND creditId = ? AND devisId = ? AND resolvedAt IS NULL").run(String(creditId), Number(devisId)).changes;
    },

    resolveTransfersOfCredit(creditId) {
      return db.prepare("UPDATE devis_payment_events SET resolvedAt = datetime('now') WHERE kind = 'transfer-to-link' AND creditId = ? AND resolvedAt IS NULL").run(String(creditId)).changes;
    },

    resolveTransfersOfDevis(devisId) {
      return db.prepare("UPDATE devis_payment_events SET resolvedAt = datetime('now') WHERE kind = 'transfer-to-link' AND devisId = ? AND resolvedAt IS NULL").run(Number(devisId)).changes;
    },
  };
}

let bound = null;
const defaultModel = () => { if (!bound) bound = buildModel(require('../../../database')); return bound; };

module.exports = { buildModel, CONFIRMED_DAYS, ...Object.fromEntries(['recordConfirmed', 'listConfirmed', 'upsertTransfer', 'listTransfers', 'findTransfer', 'resolveTransfer', 'resolveTransfersOfCredit', 'resolveTransfersOfDevis'].map((name) => [name, (...args) => defaultModel()[name](...args)])) };
