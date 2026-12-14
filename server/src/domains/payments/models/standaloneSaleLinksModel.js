/**
 * SQL moved out of server/src/domains/payments/utils/standaloneSaleLinks.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findStandaloneSalePaymentsBySaleIdAndSource(db, saleId, source) {
  return db.prepare('SELECT 1 FROM standalone_sale_payments WHERE saleId = ? AND source = ?').get(saleId, source);
}

module.exports = {
  findStandaloneSalePaymentsBySaleIdAndSource,
};
