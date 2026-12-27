// Shared fixture of the cheque planned bank date suites (specs/payments/cheque-planned-bank-date.md): a stay paid by cheque, the reconciliation's
// tables, a bank credit, and whether Qonto is connected. The caller sets DB_PATH and TZ before requiring it.
const db = require('../database');
const settlements = require('../domains/payments/models/paymentSettlementsModel');

db.exec(`
  CREATE TABLE IF NOT EXISTS plugin_settings (plugin_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL DEFAULT '', PRIMARY KEY (plugin_id, key));
  CREATE TABLE IF NOT EXISTS bank_transactions (id TEXT PRIMARY KEY, settledAt TEXT, operationType TEXT, label TEXT, reference TEXT);
  CREATE TABLE IF NOT EXISTS bank_reconciliation_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, transactionId TEXT NOT NULL, reservationId INTEGER NOT NULL, ledgerKey TEXT NOT NULL, amountCents INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE TABLE IF NOT EXISTS bank_reconciliation_sale_payments (transactionId TEXT NOT NULL, salePaymentId INTEGER NOT NULL, amountCents INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (transactionId, salePaymentId));
  CREATE TABLE IF NOT EXISTS mollie_payment_splits (sourceType TEXT NOT NULL, sourceKey TEXT NOT NULL, PRIMARY KEY (sourceType, sourceKey));
`);
db.prepare("INSERT OR IGNORE INTO properties (id, name, maxGuests, depositEnabled) VALUES (1, 'Gîte', 8, 0)").run();
db.prepare("INSERT OR IGNORE INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Revue')").run();

function connect(connected = true) {
  db.prepare("DELETE FROM plugin_settings WHERE plugin_id = 'online-payment'").run();
  if (connected) db.prepare("INSERT INTO plugin_settings (plugin_id, key, value) VALUES ('online-payment', 'qontoRefreshTokenEncrypted', 'token')").run();
  if (db.prepare("SELECT name FROM sqlite_master WHERE name = 'plugins'").get()) {
    db.prepare("INSERT OR IGNORE INTO plugins (id, enabled) VALUES ('online-payment', 1)").run();
    db.prepare("UPDATE plugins SET enabled = 1 WHERE id = 'online-payment'").run();
  }
}

/** A stay whose 500,00 € balance was paid on `paidDate`: `cheque` cents by cheque planned on `planned`, the rest by card. */
function chequeStay({ paidDate, planned, cheque = 50000, total = 50000 }) {
  const id = Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, finalPrice,
      depositAmount, balanceAmount, balancePaid, balancePaidDate) VALUES (1, 1, ?, date(?, '+3 day'), 'direct', 2, ?, 0, ?, 1, ?)`)
    .run(paidDate, paidDate, total / 100, total / 100, paidDate).lastInsertRowid);
  const lines = [{ method: 'cheque', amountCents: cheque, ...(planned ? { plannedBankDate: planned } : {}) }];
  if (total > cheque) lines.push({ method: 'card', amountCents: total - cheque });
  settlements.insert({
    reservationId: id, targetKind: 'bucket', targetKey: 'balance', paidDate, dueCents: total, shortfallCents: 0, shortfallKind: null,
    parts: [{ kind: 'balance', key: 'balance', amountCents: total }], lines,
  });
  const settlementId = settlements.listFor(id)[0].id;
  return { id, settlementId, ledgerKey: `settlement-${settlementId}-cheque` };
}

let credits = 0;
function creditCheque(stay, amountCents, settledAt) {
  credits += 1;
  const transactionId = `tx-cheque-${credits}`;
  db.prepare("INSERT INTO bank_transactions (id, settledAt, operationType) VALUES (?, ?, 'cheque')").run(transactionId, settledAt);
  db.prepare('INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents) VALUES (?, ?, ?, ?)')
    .run(transactionId, stay.id, stay.ledgerKey, amountCents);
  return transactionId;
}

const uncredit = (transactionId) => db.prepare('DELETE FROM bank_reconciliation_lines WHERE transactionId = ?').run(transactionId);

module.exports = { db, settlements, connect, chequeStay, creditCheque, uncredit };
