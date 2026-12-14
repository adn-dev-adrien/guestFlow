// specs/pricing/pricing-components.md §3 rules 75, 97 (loop t1 D-6) — the sale link is no stay's to settle.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../database');
const { settleWithdrawnPayment } = require('../domains/payments/utils/withdrawnPayments');
const paymentLinksModel = require('../domains/payments/models/paymentLinksModel');

const link = (fields) => {
  const row = { type: 'full', amountCents: 3000, status: 'paid', paidAt: "datetime('now')", ...fields };
  return Number(db.prepare(`INSERT INTO payment_links (reservationId, type, amountCents, status, paidAt, cancelReason, basketJson, saleRef)
    VALUES (?, ?, ?, ?, datetime('now'), ?, ?, ?)`).run(row.reservationId ?? null, row.type, row.amountCents, row.status, row.cancelReason ?? null, row.basketJson ?? null, row.saleRef ?? null).lastInsertRowid);
};

test('D-6 — settling a withdrawn payment refuses an outside sale\'s link (409 SALE_LINK) and leaves it unsettled', async () => {
  const sale = link({ status: 'cancelled', cancelReason: 'operator', saleRef: 'standalone:2' });
  await assert.rejects(settleWithdrawnPayment(sale, { database: db, paymentLinksModel, outcome: 'refunded', bookPaid: async () => {} }), (err) => err.error === 'SALE_LINK');
  assert.equal(db.prepare('SELECT cancelReason FROM payment_links WHERE id = ?').get(sale).cancelReason, 'operator');
});
