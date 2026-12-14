// specs/accounting/qonto-online-payouts.md rules 17-19 — an attachment is uploaded to Qonto's transaction UUID, never to the readable `transaction_id` the credits are keyed on.
// No network: Qonto is a recording fake. Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, dayAt, reset, credit,
} = require('./reconciliationFixture');
const { up, upV8 } = require('../reconciliation/schema');
const { createBankTransactionsModel } = require('../reconciliation/bankTransactionsModel');
const { buildQontoClient } = require('../../../domains/payments/utils/qonto/qontoClient');
const { createQontoInvoiceIssuer } = require('../invoiceIssuer');

const UUID = '3f2b8c1e-5d4a-4e7b-9a10-0c6d2f8e1b77';
const OTHER_UUID = '9a1c7e30-2b5d-4f68-8d41-7e3a5c0b9f12';
const READABLE = 'solio-0001-1-transaction-0a1b2c3d';
const day = dayAt(-3);
const settledAt = `${day}T08:00:00.000Z`;

const bank = createBankTransactionsModel(db);
test.beforeEach(() => { reset(); });

function stubFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET' });
    const route = routes.find(([match]) => url.includes(match));
    const [, status, answer] = route || ['', 200, {}];
    if (answer instanceof Uint8Array) return { ok: true, status: 200, arrayBuffer: async () => answer };
    return { ok: status < 300, status, text: async () => JSON.stringify(answer), headers: { get: () => null } };
  };
  return { fetchImpl, calls };
}
const clientOf = (fetchImpl) => buildQontoClient({ sandbox: false, clientId: 'cid', clientSecret: 'sec', fetchImpl, retry: { maxAttempts: 1 } });
const issuerOn = (client) => createQontoInvoiceIssuer({
  store: () => ({ qontoConnected: () => true }),
  iban: () => 'FR7600000000000000000000000',
  withQontoImpl: (_opts, fn) => fn(client, 'at'),
  bankTransactions: () => bank,
});
const qontoTx = (over = {}) => ({
  id: UUID, transaction_id: READABLE, amount_cents: 5000, settled_at: settledAt, reference: '', label: 'ACME', ...over,
});
const invoiceRoutes = [
  ['/v2/client_invoices/inv_1', 200, { client_invoice: { id: 'inv_1', number: 'F-1', attachment_id: 'att_src' } }],
  ['/v2/attachments/att_src', 200, { attachment: { url: 'https://files.example/pdf' } }],
  ['files.example', 200, new Uint8Array([37, 80, 68, 70])],
  ['/attachments', 200, { attachment: { id: 'att_new' } }],
];
const uploads = (calls) => calls.filter((c) => c.method === 'POST').map((c) => c.url);

test('rule 17 — listTransactions keeps both identifiers: the readable id as `id`, Qonto\'s UUID as `qontoId`', async () => {
  const { fetchImpl } = stubFetch([['/v2/transactions', 200, { transactions: [qontoTx()], meta: {} }]]);
  const { transactions } = await clientOf(fetchImpl).listTransactions({ accessToken: 'at', bankAccountId: 'ba' });
  assert.equal(transactions[0].id, READABLE);
  assert.equal(transactions[0].qontoId, UUID);
  assert.equal(transactions[0].transactionId, READABLE);
});

test('rule 17 — upsertMany stores the UUID and a later read without it never erases it', () => {
  bank.upsertMany([{ ...credit(READABLE, 5000, { settledAt }), qontoId: UUID, transactionId: READABLE }], { bankAccountId: 'ba' });
  assert.equal(bank.qontoIdOf(READABLE), UUID);
  bank.upsertMany([credit(READABLE, 5000, { settledAt })], { bankAccountId: 'ba' });
  assert.equal(bank.qontoIdOf(READABLE), UUID);
  assert.equal(bank.qontoIdOf(READABLE), bank.qontoRowOf(READABLE).qontoId);
});

test('rule 17 — attach uploads to the stored UUID, found by the readable id or by the Qonto reference', async () => {
  bank.upsertMany([{ ...credit('row-1', 5000, { settledAt }), qontoId: UUID, transactionId: READABLE }], { bankAccountId: 'ba' });
  for (const given of ['row-1', READABLE]) {
    const { fetchImpl, calls } = stubFetch(invoiceRoutes);
    const out = await issuerOn(clientOf(fetchImpl)).attach({ invoiceId: 'inv_1', transactionId: given, idempotencyKey: 'k' });
    assert.deepEqual(out, { attachmentId: 'att_new' });
    assert.deepEqual(uploads(calls), [`https://thirdparty.qonto.com/v2/transactions/${UUID}/attachments`]);
  }
});

test('rule 18 — a credit read before the UUID was kept gets it from the settlement day\'s credits, once, then stores it', async () => {
  bank.upsertMany([credit(READABLE, 5000, { settledAt })], { bankAccountId: 'ba' });
  assert.equal(bank.qontoIdOf(READABLE), null);
  const { fetchImpl, calls } = stubFetch([
    ['/v2/bank_accounts', 200, { bank_accounts: [{ id: 'ba', main: true }] }],
    ['/v2/transactions?', 200, { transactions: [qontoTx({ id: OTHER_UUID, transaction_id: 'solio-other' }), qontoTx()], meta: {} }],
    ...invoiceRoutes,
  ]);
  await issuerOn(clientOf(fetchImpl)).attach({ invoiceId: 'inv_1', transactionId: READABLE, idempotencyKey: 'k' });
  assert.deepEqual(uploads(calls), [`https://thirdparty.qonto.com/v2/transactions/${UUID}/attachments`]);
  const listing = calls.find((c) => c.url.includes('/v2/transactions?'));
  assert.ok(listing.url.includes(encodeURIComponent(`${day}T00:00:00.000Z`)), 'the list starts at the settlement day');
  assert.equal(bank.qontoIdOf(READABLE), UUID);

  const again = stubFetch(invoiceRoutes);
  await issuerOn(clientOf(again.fetchImpl)).attach({ invoiceId: 'inv_1', transactionId: READABLE, idempotencyKey: 'k' });
  assert.equal(again.calls.some((c) => c.url.includes('/v2/transactions?')), false, 'no second listing');
});

test('rule 18 — a credit Qonto does not list leaves a wait, never a verdict: ISSUER_TRANSACTION_UNKNOWN, nothing uploaded', async () => {
  bank.upsertMany([credit(READABLE, 5000, { settledAt })], { bankAccountId: 'ba' });
  const { fetchImpl, calls } = stubFetch([
    ['/v2/bank_accounts', 200, { bank_accounts: [{ id: 'ba', main: true }] }],
    ['/v2/transactions?', 200, { transactions: [qontoTx({ id: OTHER_UUID, transaction_id: 'solio-other' })], meta: {} }],
    ...invoiceRoutes,
  ]);
  await assert.rejects(
    issuerOn(clientOf(fetchImpl)).attach({ invoiceId: 'inv_1', transactionId: READABLE, idempotencyKey: 'k' }),
    { code: 'ISSUER_TRANSACTION_UNKNOWN', message: 'Transaction pas encore trouvée chez Qonto : réessayez un peu plus tard.' },
  );
  assert.deepEqual(uploads(calls), []);
  await assert.rejects(
    issuerOn(clientOf(stubFetch(invoiceRoutes).fetchImpl)).attach({ invoiceId: 'inv_1', transactionId: 'never-read', idempotencyKey: 'k' }),
    { code: 'ISSUER_TRANSACTION_UNKNOWN' },
  );
});

test('rule 18 — the sale attachment of an unknown credit stays pending and is not counted as an attempt', async () => {
  const { createSaleInvoiceAttachments } = require('../reconciliation/saleInvoiceAttachments');
  const { upV6 } = require('../reconciliation/schema');
  upV6(db);
  db.prepare('DELETE FROM sale_invoice_attachments').run();
  const unknown = Object.assign(new Error('Transaction pas encore trouvée chez Qonto : réessayez un peu plus tard.'), { code: 'ISSUER_TRANSACTION_UNKNOWN' });
  const attachments = createSaleInvoiceAttachments({
    db, issuer: () => ({ isReady: () => true, attach: async () => { throw unknown; } }), invoiceOf: () => null, now: () => new Date(`${day}T12:00:00Z`),
  });
  for (let i = 0; i < 12; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const row = await attachments.attachInvoice({ invoiceId: 'inv_1', transactionId: READABLE });
    assert.equal(row.state, 'pending');
    assert.equal(db.prepare("SELECT attempts FROM sale_invoice_attachments WHERE qontoInvoiceId = 'inv_1'").get().attempts, 0);
    assert.equal(row.error, unknown.message);
  }
});

test('rule 19 — a UUID pasted by the operator is sent as is, with no lookup', async () => {
  const { fetchImpl, calls } = stubFetch(invoiceRoutes);
  await issuerOn(clientOf(fetchImpl)).attach({ invoiceId: 'inv_1', transactionId: OTHER_UUID.toUpperCase(), idempotencyKey: 'k' });
  assert.deepEqual(uploads(calls), [`https://thirdparty.qonto.com/v2/transactions/${OTHER_UUID.toUpperCase()}/attachments`]);
  assert.equal(calls.some((c) => c.url.includes('/v2/transactions?')), false);
});

test('rule 17 — attachPdf (Mollie statements) resolves to the UUID too', async () => {
  bank.upsertMany([{ ...credit(READABLE, 5000, { settledAt }), qontoId: UUID }], { bankAccountId: 'ba' });
  const { fetchImpl, calls } = stubFetch([['/attachments', 200, { attachment: { id: 'att_stmt' } }]]);
  const out = await issuerOn(clientOf(fetchImpl)).attachPdf({ transactionId: READABLE, bytes: new Uint8Array([1]), fileName: 's.pdf', idempotencyKey: 'k' });
  assert.deepEqual(out, { attachmentId: 'att_stmt' });
  assert.deepEqual(uploads(calls), [`https://thirdparty.qonto.com/v2/transactions/${UUID}/attachments`]);
});

test('rule 17 — findCardBatch hands back the UUID, so the desk-sale batch is uploaded to it', async () => {
  const [y, m, d] = day.split('-');
  const { fetchImpl } = stubFetch([
    ['/v2/bank_accounts', 200, { bank_accounts: [{ id: 'ba', main: true }] }],
    ['/v2/transactions?', 200, { transactions: [qontoTx({ reference: `Paiements-En-Personne-${d}-${m}-${y}` })], meta: {} }],
  ]);
  const found = await issuerOn(clientOf(fetchImpl)).findCardBatch(day);
  assert.deepEqual(found, { transactionId: UUID, settledAt });
});

test('rule 18 — the backfill lists the credit\'s own account, bounded to its settlement day', async () => {
  bank.upsertMany([credit(READABLE, 5000, { settledAt })], { bankAccountId: 'ba-chosen' });
  const { fetchImpl, calls } = stubFetch([
    ['/v2/bank_accounts', 200, { bank_accounts: [{ id: 'ba-main', main: true }] }],
    ['/v2/transactions?', 200, { transactions: [qontoTx()], meta: {} }],
    ...invoiceRoutes,
  ]);
  await issuerOn(clientOf(fetchImpl)).attach({ invoiceId: 'inv_1', transactionId: READABLE, idempotencyKey: 'k' });
  const listing = calls.find((c) => c.url.includes('/v2/transactions?'));
  assert.ok(listing.url.includes('bank_account_id=ba-chosen'), 'the account the credit was read on');
  assert.ok(listing.url.includes(encodeURIComponent(`${day}T23:59:59.999Z`)), 'the list ends with the settlement day');
  assert.equal(calls.some((c) => c.url.includes('/v2/bank_accounts')), false);
});

test('rule 19 — a readable id GuestFlow never read is looked for among the main account\'s recent credits', async () => {
  const { fetchImpl, calls } = stubFetch([
    ['/v2/bank_accounts', 200, { bank_accounts: [{ id: 'ba-main', main: true }] }],
    ['/v2/transactions?', 200, { transactions: [qontoTx({ transaction_id: 'solio-pasted' })], meta: {} }],
    ...invoiceRoutes,
  ]);
  await issuerOn(clientOf(fetchImpl)).attach({ invoiceId: 'inv_1', transactionId: 'solio-pasted', idempotencyKey: 'k' });
  assert.deepEqual(uploads(calls), [`https://thirdparty.qonto.com/v2/transactions/${UUID}/attachments`]);
  assert.ok(calls.find((c) => c.url.includes('/v2/transactions?')).url.includes('bank_account_id=ba-main'));
});

test('rule 19 — the invoice block dates a credit chosen by its UUID (the day\'s card batch comes back as the UUID)', async () => {
  const { createSaleInvoiceAttachments } = require('../reconciliation/saleInvoiceAttachments');
  const { upV6 } = require('../reconciliation/schema');
  upV6(db);
  db.prepare('DELETE FROM sale_invoice_attachments').run();
  bank.upsertMany([{ ...credit(READABLE, 5000, { settledAt }), qontoId: UUID, transactionId: READABLE }], { bankAccountId: 'ba' });
  const attachments = createSaleInvoiceAttachments({
    db, issuer: () => ({ isReady: () => true, attach: async () => ({ attachmentId: 'att' }) }), invoiceOf: () => null, now: () => new Date(`${day}T12:00:00Z`),
  });
  await attachments.attachInvoice({ invoiceId: 'inv_2', transactionId: UUID, part: 'batch' });
  assert.equal(db.prepare("SELECT settledOn FROM sale_invoice_attachments WHERE qontoInvoiceId = 'inv_2'").get().settledOn, day);
});

// Last: it rebuilds bank_transactions from the first schema only.
test('rule 17 — reconciliation_v8 adds qontoId once, keeps every row, and reruns harmlessly', () => {
  db.exec('DROP TABLE IF EXISTS bank_transactions');
  up(db);
  db.prepare("INSERT INTO bank_transactions (id, bankAccountId, amountCents, currency, fetchedAt) VALUES ('keep', 'ba', 100, 'EUR', 'x')").run();
  upV8(db);
  upV8(db);
  const row = db.prepare("SELECT id, qontoId FROM bank_transactions WHERE id = 'keep'").get();
  assert.deepEqual({ ...row }, { id: 'keep', qontoId: null });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('bank_transactions') WHERE name = 'qontoId'").get().n, 1);
});
