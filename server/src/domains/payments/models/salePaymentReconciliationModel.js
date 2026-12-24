/**
 * SQL moved out of server/src/domains/payments/utils/salePaymentReconciliation.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findSqliteMasterByTypeAndName(db, name) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

function listBankReconciliationSalePaymentsBySalePaymentId(db, marks, ...ids) {
  return db.prepare(`SELECT DISTINCT salePaymentId FROM bank_reconciliation_sale_payments WHERE salePaymentId IN (${marks})`).all(...ids);
}

function findMolliePaymentSplitsBySourceTypeAndSourceKey(db, linkId) {
  return db.prepare("SELECT ledgerKey FROM mollie_payment_splits WHERE sourceType = 'link' AND sourceKey = ?").get(linkId);
}

function findBankReconciliationLinesByReservationIdAndLedgerKey(db, pa0) {
  return db.prepare('SELECT 1 FROM bank_reconciliation_lines WHERE reservationId = 0 AND ledgerKey = ? LIMIT 1').get(pa0);
}

function findBankReconciliationLineOfSaleCheque(db, paymentId) {
  return db.prepare('SELECT 1 FROM bank_reconciliation_lines WHERE reservationId = 0 AND ledgerKey LIKE ? LIMIT 1').get(`sale:standalone:%:cheque-${Number(paymentId)}`);
}

module.exports = {
  findBankReconciliationLineOfSaleCheque,
  findSqliteMasterByTypeAndName,
  listBankReconciliationSalePaymentsBySalePaymentId,
  findMolliePaymentSplitsBySourceTypeAndSourceKey,
  findBankReconciliationLinesByReservationIdAndLedgerKey,
};
