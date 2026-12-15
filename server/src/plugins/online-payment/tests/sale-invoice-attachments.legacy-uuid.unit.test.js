// specs/accounting/qonto-online-payouts.md rule 19 (loop 2 b3) — `reconciliation_v10` re-keys an invoice attachment stored under a pasted UUID before
// online-payment 1.14.4 to the credit's own id, so the reconciliation of that credit does not join the PDF a second time.
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, dayAt, build, reset, credit } = require('./reconciliationFixture');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
const { upV6, upV10 } = require('../reconciliation/schema');
const { QONTO_ACQUIRING_SINCE, setAcquiringSinceForTests } = require('../reconciliation/qontoAcquiring');
const { createSaleInvoiceAttachments } = require('../reconciliation/saleInvoiceAttachments');
setAcquiringSinceForTests(QONTO_ACQUIRING_SINCE);
upV6(db);

const UUID = '11111111-2222-3333-4444-555555555555';
const rows = () => db.prepare('SELECT qontoInvoiceId, transactionId, state FROM sale_invoice_attachments ORDER BY qontoInvoiceId, transactionId').all();
const insert = (invoice, transactionId, state = 'attached') => db.prepare(`INSERT INTO sale_invoice_attachments (qontoInvoiceId, transactionId, part, state, attachmentId, updatedAt)
  VALUES (?, ?, 'manual', ?, 'att-0', datetime('now'))`).run(invoice, transactionId, state);

function seed() {
  reset();
  db.prepare('DELETE FROM sale_invoice_attachments').run();
  const paidDay = dayAt(-15);
  const { transactions } = build({ startDate: dayAt(-30) });
  transactions.upsertMany([
    credit('readable-c1', 5000, { settledAt: `${addDaysToIsoDate(paidDay, 1)}T06:00:00.000Z`, operationType: 'card_acquirer_online_payout', reference: 'Paiements-En-Ligne-x', qontoId: UUID, transactionId: 'ref-1' }),
    credit('readable-c2', 6000, { settledAt: `${addDaysToIsoDate(paidDay, 1)}T06:00:00.000Z`, qontoId: '99999999-2222-3333-4444-555555555555' }),
  ], { bankAccountId: 'acc-1' });
  return paidDay;
}

test('rule 19 — a row stored under the pasted UUID is re-keyed to the credit; the reconciliation then uploads nothing', async () => {
  const paidDay = seed();
  const linkId = Number(db.prepare(`INSERT INTO payment_links (reservationId, saleRef, type, provider, providerLinkId, url, amountCents, currency, status, createdAt, paidAt, providerPaymentId)
    VALUES (NULL, 'standalone:7', 'complement', 'qonto', 'LSX', 'u', 5000, 'EUR', 'paid', datetime('now'), ?, 'payX')`).run(`${paidDay}T10:00:00Z`).lastInsertRowid);
  insert('inv-1', UUID);
  const logs = [];
  assert.deepEqual(upV10(db, (m) => logs.push(m)), { remapped: 1, kept: 0 });
  assert.deepEqual(rows().map((r) => [r.qontoInvoiceId, r.transactionId, r.state]), [['inv-1', 'readable-c1', 'attached']]);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /1 invoice attachment\(s\) re-keyed/);
  const uploads = [];
  const issuer = { isReady: () => true, attach: async (a) => { uploads.push(a); return { attachmentId: 'att-x' }; } };
  const att = createSaleInvoiceAttachments({ db, issuer: () => issuer, invoiceOf: (x) => (String(x) === String(linkId) ? { invoiceId: 'inv-1' } : null) });
  db.prepare("INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents, createdAt) VALUES ('readable-c1', 0, ?, 5000, datetime('now'))").run(`sale:standalone:7:${paidDay}:link-${linkId}`);
  await att.joinPending();
  assert.equal(uploads.length, 0, 'the PDF was already joined: nothing more is uploaded');
});

test('rule 19 — Qonto\'s own reference is remapped too; a second run changes nothing', () => {
  seed();
  insert('inv-2', 'ref-1');
  assert.deepEqual(upV10(db, () => {}), { remapped: 1, kept: 0 });
  assert.deepEqual(rows().map((r) => r.transactionId), ['readable-c1']);
  assert.deepEqual(upV10(db, () => {}), { remapped: 0, kept: 0 });
});

test('rule 19 — nothing is deleted: a row already under a credit\'s id, an unknown value, or an existing (invoice, credit) pair stays', () => {
  seed();
  insert('inv-3', 'readable-c2');
  insert('inv-4', 'not-a-known-uuid', 'pending');
  insert('inv-5', UUID);
  insert('inv-5', 'readable-c1');
  const before = rows().length;
  assert.deepEqual(upV10(db, () => {}), { remapped: 0, kept: 1 });
  assert.equal(rows().length, before);
  assert.deepEqual(rows().map((r) => `${r.qontoInvoiceId}|${r.transactionId}`).sort(), ['inv-3|readable-c2', 'inv-4|not-a-known-uuid', 'inv-5|11111111-2222-3333-4444-555555555555', 'inv-5|readable-c1']);
});

test('rule 19 — a database without the tables or the columns is left alone', () => {
  const bare = new (require('better-sqlite3'))(':memory:');
  assert.deepEqual(upV10(bare, () => {}), { remapped: 0, kept: 0 });
  bare.exec('CREATE TABLE sale_invoice_attachments (qontoInvoiceId TEXT, transactionId TEXT); CREATE TABLE bank_transactions (id TEXT)');
  assert.deepEqual(upV10(bare, () => {}), { remapped: 0, kept: 0 });
});

// loop-dec2 reconciliation-c3 — a credit picked by its UUID BEFORE GuestFlow had read it: the migration cannot reach that row, the read side does.
const linkOf = (paidDay) => Number(db.prepare(`INSERT INTO payment_links (reservationId, saleRef, type, provider, providerLinkId, url, amountCents, currency, status, createdAt, paidAt, providerPaymentId)
  VALUES (NULL, 'standalone:7', 'complement', 'qonto', 'LSX', 'u', 5000, 'EUR', 'paid', datetime('now'), ?, 'payX')`).run(`${paidDay}T10:00:00Z`).lastInsertRowid);
const reconcile = (paidDay, linkId) => db.prepare("INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents, createdAt) VALUES ('readable-c1', 0, ?, 5000, datetime('now'))")
  .run(`sale:standalone:7:${paidDay}:link-${linkId}`);
const later = (paidDay) => {
  const { transactions } = build({ startDate: dayAt(-30) });
  transactions.upsertMany([credit('readable-c1', 5000, { settledAt: `${addDaysToIsoDate(paidDay, 1)}T06:00:00.000Z`, operationType: 'card_acquirer_online_payout', reference: 'Paiements-En-Ligne-x', qontoId: UUID, transactionId: 'ref-1' })], { bankAccountId: 'acc-1' });
};

for (const alias of [UUID, 'ref-1']) for (const entry of ['joinPending', 'attachToCredits']) {
  test(`rule 19 — a credit picked as « ${alias === UUID ? 'its UUID' : 'its reference'} » before it was read is joined once, whichever the pass (${entry})`, async () => {
    reset();
    db.prepare('DELETE FROM sale_invoice_attachments').run();
    const paidDay = dayAt(-15);
    const linkId = linkOf(paidDay);
    const uploads = [];
    const issuer = { isReady: () => true, attach: async (a) => { uploads.push(a); return { attachmentId: `att-${uploads.length}` }; } };
    const att = createSaleInvoiceAttachments({ db, issuer: () => issuer, invoiceOf: (x) => (String(x) === String(linkId) ? { invoiceId: 'inv-1' } : null) });
    await att.attachInvoice({ invoiceId: 'inv-1', transactionId: alias });
    assert.deepEqual(rows().map((r) => [r.transactionId, r.state]), [[alias, 'attached']]);
    later(paidDay);
    reconcile(paidDay, linkId);
    if (entry === 'joinPending') await att.joinPending(); else await att.attachToCredits({ invoiceId: 'inv-1', paymentLinkId: String(linkId) });
    assert.equal(uploads.length, 1, 'no second PDF on the same transaction');
    assert.deepEqual(rows().map((r) => [r.transactionId, r.state]), [['readable-c1', 'attached']], 'the row is re-keyed to the credit');
    await att.joinPending();
    assert.equal(uploads.length, 1);
  });
}
