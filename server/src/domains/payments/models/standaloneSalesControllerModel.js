/**
 * SQL moved out of server/src/domains/payments/controllers/standaloneSalesController.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function listStandaloneSales(db, sales) {
  return db.prepare(`SELECT s.id, s.soldAt FROM standalone_sales s WHERE ${sales} ORDER BY s.id DESC LIMIT 300`).all();
}

module.exports = {
  listStandaloneSales,
};
