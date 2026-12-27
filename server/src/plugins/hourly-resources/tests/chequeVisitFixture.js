// Shared fixture of the outside-visit cheque suites (specs/payments/cheque-planned-bank-date.md): the visit fixture plus the reconciliation's tables,
// Qonto connected, and a bank credit on one sale payment's cheque.
const f = require('./visitFixture');

f.db.exec(`
  CREATE TABLE IF NOT EXISTS plugin_settings (plugin_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL DEFAULT '', PRIMARY KEY (plugin_id, key));
  CREATE TABLE IF NOT EXISTS bank_transactions (id TEXT PRIMARY KEY, settledAt TEXT, operationType TEXT, label TEXT, reference TEXT);
  CREATE TABLE IF NOT EXISTS bank_reconciliation_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, transactionId TEXT NOT NULL, reservationId INTEGER NOT NULL, ledgerKey TEXT NOT NULL,
    amountCents INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL DEFAULT (datetime('now')));
`);
f.db.prepare("INSERT OR IGNORE INTO plugin_settings (plugin_id, key, value) VALUES ('online-payment', 'qontoRefreshTokenEncrypted', 'token')").run();

const saleIdOf = (bookingId) => Number(f.row(bookingId).saleRef.split(':')[1]);
const paymentsOf = (bookingId) => require('../../../domains/payments/utils/standaloneSale').paymentsOf(saleIdOf(bookingId));
function creditCheque(bookingId, paymentId, amountCents, day) {
  const transactionId = `tx-visit-${paymentId}`;
  f.db.prepare("INSERT INTO bank_transactions (id, settledAt, operationType) VALUES (?, ?, 'cheque')").run(transactionId, `${day}T08:00:00.000Z`);
  f.db.prepare('INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents) VALUES (?, 0, ?, ?)')
    .run(transactionId, `sale:standalone:${saleIdOf(bookingId)}:cheque-${paymentId}`, amountCents);
  return transactionId;
}
const chequeTender = (amountCents, plannedBankDate) => [{ method: 'cheque', amountCents, plannedBankDate }];

module.exports = { f, saleIdOf, paymentsOf, creditCheque, chequeTender };
