// specs/accounting/online-sale-invoices.md rule 29 (loop 2 b4) — the release part of the invoice view carries the reserve share Mollie really held,
// worded by the server; the client prints it and holds no rate.
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, dayAt, reset } = require('./reconciliationFixture');
const { upV6 } = require('../reconciliation/schema');
const { createSaleInvoiceAttachments } = require('../reconciliation/saleInvoiceAttachments');
upV6(db);

const att = createSaleInvoiceAttachments({ db, issuer: () => null, invoiceOf: () => null });
const row = (invoice, tx, part) => db.prepare(`INSERT INTO sale_invoice_attachments (qontoInvoiceId, transactionId, part, state, attachmentId, settledOn, updatedAt)
  VALUES (?, ?, ?, 'attached', 'a', ?, datetime('now'))`).run(invoice, tx, part, dayAt(-5));
const split = (linkId, gross, reserve) => db.prepare(`INSERT INTO mollie_payment_splits (sourceType, sourceKey, grossCents, immediateCents, reserveCents, ratePercent, holdDays, paidAt, molliePaymentId, createdAt)
  VALUES ('link', ?, ?, ?, ?, 20, 90, ?, 'tr_x', datetime('now'))`).run(String(linkId), gross, gross - reserve, reserve, `${dayAt(-6)}T10:00:00Z`);
const releaseOf = (view) => view.parts.find((p) => p.part === 'release');

test.beforeEach(() => { reset(); db.prepare('DELETE FROM sale_invoice_attachments').run(); db.prepare('DELETE FROM mollie_payment_splits').run(); });

test('rule 29 — a 15 % reserve is worded « 15 % », a 12,5 % one « 12,5 % »; the immediate part carries none', () => {
  row('inv-1', 'c1', 'immediate'); row('inv-1', 'c2', 'release');
  split(41, 10000, 1500);
  const view = att.attachmentView({ invoiceId: 'inv-1', paymentLinkId: 41, paidOn: dayAt(-6) });
  assert.equal(releaseOf(view).reservePercentLabel, '15 %');
  assert.equal('reservePercentLabel' in view.parts.find((p) => p.part === 'immediate'), false);
  db.prepare('DELETE FROM mollie_payment_splits').run();
  split(41, 10000, 1250);
  assert.equal(releaseOf(att.attachmentView({ invoiceId: 'inv-1', paymentLinkId: 41, paidOn: dayAt(-6) })).reservePercentLabel, '12,5 %');
});

test('rule 29 — no split, a split that held nothing, or no link: no share is claimed', () => {
  row('inv-2', 'c3', 'release');
  assert.equal(releaseOf(att.attachmentView({ invoiceId: 'inv-2', paymentLinkId: 42, paidOn: dayAt(-6) })).reservePercentLabel, null);
  split(42, 10000, 0);
  assert.equal(releaseOf(att.attachmentView({ invoiceId: 'inv-2', paymentLinkId: 42, paidOn: dayAt(-6) })).reservePercentLabel, null);
  assert.equal(releaseOf(att.attachmentView({ invoiceId: 'inv-2', paymentLinkId: null, paidOn: dayAt(-6), route: 'batch' })).reservePercentLabel, null);
});
