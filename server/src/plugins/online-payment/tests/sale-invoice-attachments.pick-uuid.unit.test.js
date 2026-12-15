// specs/accounting/qonto-online-payouts.md rule 19 — « Choisir la transaction » with Qonto's UUID: the row is kept under GuestFlow's id of the credit, so the later reconciliation never joins the PDF twice.
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, dayAt, build, reset, credit } = require('./reconciliationFixture');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
const { upV6 } = require('../reconciliation/schema');
const { QONTO_ACQUIRING_SINCE, setAcquiringSinceForTests } = require('../reconciliation/qontoAcquiring');
const { createSaleInvoiceAttachments } = require('../reconciliation/saleInvoiceAttachments');
setAcquiringSinceForTests(QONTO_ACQUIRING_SINCE);
upV6(db);
test('rule 19 — a pasted UUID is stored under the credit\'s own id: reconciling it later uploads nothing more', async () => {
  reset(); db.prepare('DELETE FROM sale_invoice_attachments').run();
  const paidDay = dayAt(-15);
  const id = Number(db.prepare(`INSERT INTO payment_links (reservationId, saleRef, type, provider, providerLinkId, url, amountCents, currency, status, createdAt, paidAt, providerPaymentId)
    VALUES (NULL, 'standalone:7', 'complement', 'qonto', 'LSX', 'u', 5000, 'EUR', 'paid', datetime('now'), ?, 'payX')`).run(paidDay + 'T10:00:00Z').lastInsertRowid);
  const uploads = [];
  const issuer = { isReady: () => true, attach: async (a) => { uploads.push(a); return { attachmentId: 'att-' + uploads.length }; } };
  const att = createSaleInvoiceAttachments({ db, issuer: () => issuer, invoiceOf: (x) => (String(x) === String(id) ? { invoiceId: 'inv-1' } : null) });
  const { transactions } = build({ startDate: dayAt(-30) });
  transactions.upsertMany([credit('readable-c1', 5000, { settledAt: addDaysToIsoDate(paidDay, 1) + 'T06:00:00.000Z', operationType: 'card_acquirer_online_payout', reference: 'Paiements-En-Ligne-x', qontoId: '11111111-2222-3333-4444-555555555555' })], { bankAccountId: 'acc-1' });
  // failed after 10 days → operator pastes the UUID shown in Qonto's web app
  await att.attachInvoice({ invoiceId: 'inv-1', transactionId: '11111111-2222-3333-4444-555555555555', part: 'manual' });
  // later, the credit is reconciled on its receipt
  db.prepare("INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents, createdAt) VALUES ('readable-c1', 0, ?, 5000, datetime('now'))").run('sale:standalone:7:' + paidDay + ':link-' + id);
  await att.joinPending();
  assert.equal(uploads.length, 1, 'the same invoice must be joined once to the same credit');
  assert.deepEqual(db.prepare('SELECT transactionId FROM sale_invoice_attachments').all(), [{ transactionId: 'readable-c1' }]);
});
