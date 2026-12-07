// specs/accounting/online-sale-invoices.md rules 13-17 — the invoice of a sale paid online, joined to each credit that carries its money: the 80 % credit and the 20 % one, each once,
// an invoice issued after its settlement was read, a payment refunded before its release, a payment the sync could not pair, and the 10 days after which the first credit turns « failed ».
// No network: Qonto is a recording fake.
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, dayAt, reset, mollieCredit } = require('./mollieFixture');
const { upV6 } = require('../reconciliation/schema');
const { createSettlementsModel } = require('../reconciliation/mollieSettlements');
const { createBankTransactionsModel } = require('../reconciliation/bankTransactionsModel');
const { createSaleInvoiceAttachments } = require('../reconciliation/saleInvoiceAttachments');

upV6(db);
test.beforeEach(() => { reset(); db.prepare('DELETE FROM sale_invoice_attachments').run(); });

const settlements = createSettlementsModel(db);
const transactions = createBankTransactionsModel(db);

const qonto = { uploads: [], failWith: null, ready: true };
const issuer = {
  isReady: () => qonto.ready,
  async attach(args) {
    if (qonto.failWith) throw qonto.failWith;
    qonto.uploads.push(args);
    return { attachmentId: `att-${qonto.uploads.length}` };
  },
};
const clock = { at: new Date(`${dayAt(0)}T12:00:00Z`) };
const invoices = new Map();
const attachments = createSaleInvoiceAttachments({
  db, issuer: () => issuer, invoiceOf: (linkId) => invoices.get(String(linkId)) || null, now: () => clock.at,
});
test.beforeEach(() => { qonto.uploads.length = 0; qonto.failWith = null; qonto.ready = true; invoices.clear(); clock.at = new Date(`${dayAt(0)}T12:00:00Z`); });

/** A settlement of `payments` (`{ paymentId, kind, linkId }`) and the Qonto credit that names it, `daysAgo` days ago. */
function settle(n, daysAgo, payments) {
  const reference = `19274230.26${String(n).padStart(2, '0')}.01`;
  settlements.store({
    id: `stl_${n}`, reference, settledAt: `${dayAt(-daysAgo)}T05:00:00+00:00`, amountCents: 5000, costsCents: 0, reserveHeldCents: 0, reserveReleasedCents: 0,
  }, payments.map((p) => ({
    id: p.paymentId, kind: p.kind, amountCents: 4000, grossCents: 5000, paidAt: null, description: '', splitId: p.linkId == null ? null : `link:${p.linkId}`,
  })));
  transactions.upsertMany([mollieCredit(`tx${n}`, 5000, daysAgo, { reference: `REF T${reference}` })], { bankAccountId: 'acc-1' });
  return `tx${n}`;
}
const rows = () => db.prepare('SELECT qontoInvoiceId, transactionId, part, state FROM sale_invoice_attachments ORDER BY transactionId, qontoInvoiceId').all();

test('rules 13-14 — the same invoice PDF is joined to the credit of the immediate part, then to the credit of the release, each when its settlement is read', async () => {
  invoices.set('55', { invoiceId: 'inv-1' });
  const first = settle(1, 4, [{ paymentId: 'tr_1', kind: 'immediate', linkId: 55 }]);
  assert.deepEqual(attachments.creditsOf('55').map((c) => [c.part, c.transactionId]), [['immediate', first]]);
  assert.deepEqual(await attachments.joinPending(), { attached: 1 });
  assert.deepEqual(qonto.uploads.map((u) => [u.invoiceId, u.transactionId, u.idempotencyKey]), [['inv-1', first, `invoice:inv-1:credit:${first}`]]);
  // Ninety days later the reserve is released in another settlement: the first credit is not joined again.
  const second = settle(2, 0, [{ paymentId: 'tr_1', kind: 'release', linkId: 55 }]);
  assert.deepEqual(await attachments.joinPending(), { attached: 1 });
  assert.deepEqual(rows().map((r) => [r.part, r.transactionId, r.state]), [['immediate', first, 'attached'], ['release', second, 'attached']]);
  assert.equal(qonto.uploads.length, 2);
});

test('rule 14 — a re-sync never joins the PDF twice: the pair (invoice, credit) is the key', async () => {
  invoices.set('56', { invoiceId: 'inv-2' });
  settle(3, 4, [{ paymentId: 'tr_2', kind: 'immediate', linkId: 56 }]);
  await attachments.joinPending();
  await attachments.joinPending();
  assert.equal(await attachments.attachToCredits({ invoiceId: 'inv-2', paymentLinkId: '56' }).then((r) => r.attached), 0, 'nothing new to join');
  assert.equal(qonto.uploads.length, 1);
});

test('rule 14 — an invoice issued after its settlement was synced is joined at the next pass', async () => {
  settle(4, 6, [{ paymentId: 'tr_3', kind: 'immediate', linkId: 57 }]);
  assert.deepEqual(await attachments.joinPending(), { attached: 0 });
  invoices.set('57', { invoiceId: 'inv-3' });
  assert.deepEqual(await attachments.joinPending(), { attached: 1 });
});

test('rule 17 — a credit that carries the sales of several payments receives the invoice of each, beside its statement', async () => {
  const credit = settle(5, 4, [{ paymentId: 'tr_4', kind: 'immediate', linkId: 61 }, { paymentId: 'tr_5', kind: 'immediate', linkId: 62 }]);
  invoices.set('61', { invoiceId: 'inv-a' });
  invoices.set('62', { invoiceId: 'inv-b' });
  await attachments.joinPending();
  assert.deepEqual(rows().map((r) => [r.qontoInvoiceId, r.transactionId]), [['inv-a', credit], ['inv-b', credit]]);
});

test('rule 16 — a payment the sync could not pair (no link on its settlement row) is joined to nothing, and its invoice turns « failed » after 10 days', async () => {
  settle(6, 3, [{ paymentId: 'tr_6', kind: 'immediate', linkId: null }]);
  invoices.set('63', { invoiceId: 'inv-6' });
  assert.deepEqual(await attachments.joinPending(), { attached: 0 });
  const ofDay = (daysAgo) => attachments.attachmentView({ invoiceId: 'inv-6', paymentLinkId: '63', paidOn: dayAt(-daysAgo), route: 'link' });
  assert.deepEqual([ofDay(2).state, ofDay(10).state], ['pending', 'pending']);
  assert.equal(ofDay(11).state, 'failed');
  assert.equal(ofDay(11).creditLabel, 'Mollie');
});

test('rule 16 — the release is never late: with only the first credit joined the invoice is « attached », whatever the days since the payment', async () => {
  invoices.set('64', { invoiceId: 'inv-7' });
  settle(7, 80, [{ paymentId: 'tr_7', kind: 'immediate', linkId: 64 }]);
  await attachments.joinPending();
  const view = attachments.attachmentView({ invoiceId: 'inv-7', paymentLinkId: '64', paidOn: dayAt(-85), route: 'link' });
  assert.equal(view.state, 'attached');
  assert.deepEqual(view.parts.map((p) => [p.part, p.state]), [['immediate', 'attached']], 'no release part is listed, nor shown late');
});

test('rule 16 — a payment refunded before its release expects no release part: none is ever asked for, none is shown', async () => {
  invoices.set('65', { invoiceId: 'inv-8' });
  settle(8, 10, [{ paymentId: 'tr_8', kind: 'immediate', linkId: 65 }]);
  await attachments.joinPending();
  const view = attachments.attachmentView({ invoiceId: 'inv-8', paymentLinkId: '65', paidOn: dayAt(-12), route: 'link' });
  assert.deepEqual([view.state, view.parts.length], ['attached', 1]);
  assert.deepEqual(attachments.creditsOf('65').map((c) => c.part), ['immediate']);
});

test('rule 14 — a PDF Qonto has not rendered yet waits quietly; a connection without attachment.write asks to be reconnected; both are joined once it is right', async () => {
  invoices.set('66', { invoiceId: 'inv-9' });
  const credit = settle(9, 4, [{ paymentId: 'tr_9', kind: 'immediate', linkId: 66 }]);
  qonto.failWith = Object.assign(new Error('pas prêt'), { code: 'ISSUER_PDF_PENDING' });
  await attachments.joinPending();
  assert.deepEqual([rows()[0].state, db.prepare('SELECT lastError FROM sale_invoice_attachments').get().lastError], ['pending', null]);
  qonto.failWith = Object.assign(new Error('scope'), { code: 'ISSUER_REAUTH' });
  await attachments.joinPending();
  assert.equal(rows()[0].state, 'reauth');
  assert.match(attachments.attachmentView({ invoiceId: 'inv-9', paymentLinkId: '66', paidOn: dayAt(-4), route: 'link' }).error, /Reconnecter Qonto/);
  qonto.failWith = null;
  await attachments.joinPending();
  assert.deepEqual(rows().map((r) => [r.transactionId, r.state]), [[credit, 'attached']]);
});

test('rule 12 — « Choisir la transaction » and the day\'s card batch join the PDF to the transaction named, recorded as such', async () => {
  const done = await attachments.attachInvoice({ invoiceId: 'inv-10', transactionId: 'tx-picked', part: 'manual' });
  assert.deepEqual(done, { state: 'attached', error: null });
  const view = attachments.attachmentView({ invoiceId: 'inv-10', paidOn: dayAt(-1), route: 'batch' });
  assert.deepEqual([view.state, view.creditLabel, view.parts.map((p) => p.part)], ['attached', null, ['manual']]);
  const waiting = attachments.attachmentView({ invoiceId: 'inv-11', paidOn: dayAt(-8), route: 'batch' });
  assert.equal(waiting.state, 'failed', 'the card batch is looked for 7 days');
});

test('rule 14 — Qonto not connected: nothing is joined, nothing is lost', async () => {
  invoices.set('67', { invoiceId: 'inv-12' });
  settle(10, 4, [{ paymentId: 'tr_10', kind: 'immediate', linkId: 67 }]);
  qonto.ready = false;
  await attachments.joinPending();
  assert.equal(qonto.uploads.length, 0);
  qonto.ready = true;
  await attachments.joinPending();
  assert.equal(qonto.uploads.length, 1);
});

test('rules 14, 16 — credits given up (« failed ») are left to « Réessayer »: 22 of them never starve a newer sale, and a manual retry still joins them', async () => {
  const given = [];
  for (let n = 20; n < 42; n += 1) {
    const tx = settle(n, 40, [{ paymentId: `tr_${n}`, kind: 'immediate', linkId: 200 + n }]);
    invoices.set(String(200 + n), { invoiceId: `inv-old-${n}` });
    db.prepare("INSERT INTO sale_invoice_attachments (qontoInvoiceId, transactionId, part, state, attempts, lastError, updatedAt) VALUES (?, ?, 'immediate', 'failed', 24, 'boom', ?)")
      .run(`inv-old-${n}`, tx, clock.at.toISOString());
    given.push(n);
  }
  invoices.set('300', { invoiceId: 'inv-new' });
  settle(60, 1, [{ paymentId: 'tr_60', kind: 'immediate', linkId: 300 }]);
  assert.deepEqual(await attachments.joinPending(), { attached: 1 });
  assert.deepEqual(qonto.uploads.map((u) => u.invoiceId), ['inv-new'], 'the failed ones were not tried again');
  assert.equal((await attachments.attachToCredits({ invoiceId: 'inv-old-20', paymentLinkId: '220' })).attached, 1, 'the manual retry still works');
  assert.equal(given.length, 22);
});

test('rule 14 — the pass goes newest settlement first and counts only the credits it tried: more than 20 waiting old sales never hold back the newest', async () => {
  for (let n = 20; n < 45; n += 1) {
    settle(n, 40, [{ paymentId: `tr_${n}`, kind: 'immediate', linkId: 400 + n }]);
    invoices.set(String(400 + n), { invoiceId: `inv-wait-${n}` });
  }
  invoices.set('500', { invoiceId: 'inv-newest' });
  settle(70, 1, [{ paymentId: 'tr_70', kind: 'immediate', linkId: 500 }]);
  qonto.failWith = Object.assign(new Error('not rendered'), { code: 'ISSUER_PDF_PENDING' });
  await attachments.joinPending();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sale_invoice_attachments WHERE qontoInvoiceId = 'inv-newest'").get().n, 1, 'the newest sale is tried first');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sale_invoice_attachments').get().n, 20, 'at most 20 credits tried in one pass');
});

test('rule 14 — a connection that asks to be reconnected ends the pass after one attempt', async () => {
  for (let n = 20; n < 25; n += 1) {
    settle(n, 5, [{ paymentId: `tr_${n}`, kind: 'immediate', linkId: 600 + n }]);
    invoices.set(String(600 + n), { invoiceId: `inv-re-${n}` });
  }
  qonto.failWith = Object.assign(new Error('scope'), { code: 'ISSUER_REAUTH' });
  assert.deepEqual(await attachments.joinPending(), { attached: 0 });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sale_invoice_attachments WHERE state = 'reauth'").get().n, 1);
});
