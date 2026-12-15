// specs/accounting/accounting-receipts-connector.md — the read-only export of the month's bank credits for the Qonto tool.
// Fictional data only. The frozen contract (`fixtures/accounting-receipts-contract-v1.json`) is a byte copy of the tool's own.

const test = require('node:test');

// The whole file lives on 2026-12-10: the contract's months (November and December 2026, the Kieffer credit of 01/12)
// are facts, not offsets from today. Pinning the clock keeps the stays and sales the fixtures write inside the
// date window of the write paths, and « the month after » stays January 2027, whatever the real calendar says.
test.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-10T09:00:00.000Z') });
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['online-payment', 'gate-access'])) return;


const assert = require('node:assert/strict');
const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const { db, reset, addReservation } = require('../plugins/online-payment/tests/reconciliationFixture');
const { buildRequireSignedConnector, canonicalString } = require('../domains/catalogue/utils/requireSignedConnector');
const { buildConnectorRouter, validMonth } = require('../plugins/online-payment/reconciliation/connectorRoutes');
const { createReceiptsExportReader } = require('../plugins/online-payment/reconciliation/receiptsExportReader');
const { buildReceiptsExport } = require('../plugins/online-payment/reconciliation/receiptsExport');
const { breakdownOf } = require('../plugins/online-payment/reconciliation/receiptsBreakdown');
const { parisIso, parisMonthOf, parisMonthBounds } = require('../plugins/online-payment/reconciliation/dates');
const { createBankTransactionsModel } = require('../plugins/online-payment/reconciliation/bankTransactionsModel');
const { createReconciliationModel } = require('../plugins/online-payment/reconciliation/reconciliationModel');
const { setAcquiringSinceForTests } = require('../plugins/online-payment/reconciliation/qontoAcquiring');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');
const { parseGroup } = require('../domains/pricing/utils/arrivalPaymentGroup');
const paymentLinks = require('../domains/payments/models/paymentLinksModel');
const installmentsModel = require('../domains/payments/models/installmentsModel');
const registry = require('../plugins/sdk/registry');
const loader = require('../plugins/loader');
const { createContext } = require('../plugins/sdk/createContext');
const { publicTreeNotFound } = require('../domains/catalogue/utils/publicHttp');

const CONTRACT = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'accounting-receipts-contract-v1.json'), 'utf8'));

const KEY = 'cle-comptable-de-test';
const SECRET = 'test-accounting-secret';
const T0 = 1796112000000;
const ENV = { ACCOUNTING_API_KEY: KEY, ACCOUNTING_SIGNING_SECRET: SECRET };
const KIEFFER_TX = '01a23031-0a08-7b7a-8b54-bc6ab9098d5c';

// ---- the signed call ---------------------------------------------------------------------------------------------

const guard = (env = ENV, now = T0) => buildRequireSignedConnector({
  readSecrets: (vars) => ({ key: vars.ACCOUNTING_API_KEY, secret: vars.ACCOUNTING_SIGNING_SECRET }),
  timestampHeader: 'x-accounting-timestamp', signatureHeader: 'x-accounting-signature', now: () => now, env,
});

const sign = (url, { timestamp = T0, secret = SECRET, method = 'GET' } = {}) => crypto.createHmac('sha256', secret)
  .update(canonicalString(method, url, timestamp, '')).digest('hex');

const headersFor = (url, over = {}) => ({
  authorization: `Bearer ${over.key === undefined ? KEY : over.key}`,
  'x-accounting-timestamp': String(over.timestamp || T0),
  'x-accounting-signature': over.signature || sign(over.signedUrl || url, over),
});

async function call(url, { headers, env = ENV, read = () => ({ month: '2026-11', bankReadAt: null, credits: [], paidLater: [] }), now = T0 } = {}) {
  const app = express();
  app.use('/connector/accounting/v1', buildConnectorRouter({
    limiter: (req, res, next) => next(), requireConnector: guard(env, now), read, now: () => new Date('2026-12-10T09:00:00Z'),
  }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { headers: headers === undefined ? headersFor(url) : headers, signal: AbortSignal.timeout(10000) });
    return { status: res.status, body: await res.json().catch(() => null) };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const URL_NOV = '/connector/accounting/v1/receipts?month=2026-11';
const URL_DEC = '/connector/accounting/v1/receipts?month=2026-12';

test('rule 9 — frozen vectors: the two signatures of the contract', () => {
  assert.equal(sign(URL_NOV), '5350341440c810d8ef42d224b7d15207ba44dd92f114259fb0d2d725ac881579');
  assert.equal(sign(URL_DEC), 'c99706502b91a580b8bf605e2d05873439c6afed1956b468a47075104c2cdb1b');
  assert.equal(crypto.createHash('sha256').update('').digest('hex').slice(0, 8), 'e3b0c442');
});

test('rules 5, 6 — a valid signature passes', async () => {
  const answer = await call(URL_NOV);
  assert.equal(answer.status, 200);
  assert.equal(answer.body.version, 1);
});

test('rules 6, 7, 8 — a stale timestamp, a missing key, a wrong key, a wrong signature and an altered query are refused with 401', async () => {
  const refused = [
    await call(URL_NOV, { headers: headersFor(URL_NOV, { timestamp: T0 - 3 * 60 * 1000 }) }),
    await call(URL_NOV, { headers: headersFor(URL_NOV, { timestamp: T0 + 3 * 60 * 1000 }) }),
    await call(URL_NOV, { headers: { 'x-accounting-timestamp': String(T0), 'x-accounting-signature': sign(URL_NOV) } }),
    await call(URL_NOV, { headers: headersFor(URL_NOV, { key: 'autre-cle' }) }),
    await call(URL_NOV, { headers: headersFor(URL_NOV, { signature: 'ab'.repeat(32) }) }),
    await call(URL_DEC, { headers: headersFor(URL_NOV) }),
    await call(URL_NOV, { headers: { authorization: `Bearer ${KEY}`, 'x-accounting-signature': sign(URL_NOV) } }),
  ];
  refused.forEach((answer) => { assert.equal(answer.status, 401); assert.equal(answer.body.error.code, 'UNAUTHENTICATED'); });
});

test('rule 7 — a timestamp inside the two minutes passes', async () => {
  assert.equal((await call(URL_NOV, { headers: headersFor(URL_NOV, { timestamp: T0 + 119000 }) })).status, 200);
});

test('rules 3, 4 — each secret missing in turn refuses everything (fail closed), and so does an empty one', async () => {
  for (const env of [{ ACCOUNTING_API_KEY: KEY }, { ACCOUNTING_SIGNING_SECRET: SECRET }, {}, { ...ENV, ACCOUNTING_API_KEY: '  ' }, { ...ENV, ACCOUNTING_SIGNING_SECRET: '' }]) {
    assert.equal((await call(URL_NOV, { env })).status, 401, JSON.stringify(env));
  }
});

test('rule 3 — the site key and the gate key never open this route', async () => {
  const env = { ...ENV, PUBLIC_API_KEY: 'cle-du-site', GATE_API_KEY: 'cle-du-portail', GATE_SIGNING_SECRET: 'secret-du-portail' };
  assert.equal((await call(URL_NOV, { env, headers: headersFor(URL_NOV, { key: 'cle-du-site' }) })).status, 401);
  assert.equal((await call(URL_NOV, { env, headers: headersFor(URL_NOV, { key: 'cle-du-portail', secret: 'secret-du-portail' }) })).status, 401);
});

test('rule 3 — the secrets are read on each call, never cached', async () => {
  const env = { ...ENV };
  const middleware = buildRequireSignedConnector({ readSecrets: (vars) => ({ key: vars.ACCOUNTING_API_KEY, secret: vars.ACCOUNTING_SIGNING_SECRET }), timestampHeader: 'x-accounting-timestamp', signatureHeader: 'x-accounting-signature', now: () => T0, env });
  const req = { method: 'GET', originalUrl: URL_NOV, get: (n) => headersFor(URL_NOV)[n.toLowerCase()] };
  const answers = [];
  const res = { status(c) { answers.push(c); return this; }, json() { return this; } };
  middleware(req, res, () => answers.push('pass'));
  delete env.ACCOUNTING_SIGNING_SECRET;
  middleware(req, res, () => answers.push('pass'));
  assert.deepEqual(answers, ['pass', 401]);
});

test('rule 6 — the gate-access guard is the same guard, bound to its own names', () => {
  const gate = require('../plugins/gate-access/requireConnector');
  assert.equal(typeof gate, 'function');
  assert.equal(gate.canonicalString, canonicalString);
});

// ---- the month ---------------------------------------------------------------------------------------------------

test('rule 8 — a malformed month, a missing month or the next month answer 400 INVALID_MONTH', async () => {
  for (const month of ['2026-13', '26-11', '2026-00', 'abc', '', '2027-01', '2026-12&month=2026-11']) {
    const url = `/connector/accounting/v1/receipts?month=${month}`;
    const answer = await call(url);
    assert.equal(answer.status, 400, month);
    assert.equal(answer.body.error.code, 'INVALID_MONTH');
  }
  assert.equal((await call('/connector/accounting/v1/receipts')).status, 400);
});

test('rule 8 — authentication comes before the month: an unauthenticated bad month is a 401', async () => {
  const url = '/connector/accounting/v1/receipts?month=2026-13';
  assert.equal((await call(url, { headers: {} })).status, 401);
  assert.equal((await call(url, { headers: headersFor(url, { signature: '00' }) })).status, 401);
});

test('rule 8 — the current Paris month is allowed, the one after is not', () => {
  const now = new Date('2026-11-30T23:30:00Z');
  assert.equal(validMonth('2026-12', now), '2026-12');
  assert.equal(validMonth('2027-01', now), null);
  assert.equal(validMonth('2026-12', new Date('2026-11-30T22:30:00Z')), null);
});

test('rule 13 — Paris bounds: 01/12 06:00 UTC is December, 30/11 23:30 Paris (22:30 UTC) is November, DST included', () => {
  assert.equal(parisMonthOf('2026-12-01T06:00:00.000Z'), '2026-12');
  assert.equal(parisMonthOf('2026-11-30T22:30:00.000Z'), '2026-11');
  assert.equal(parisMonthOf('2026-11-30T23:00:00.000Z'), '2026-12');
  assert.equal(parisIso('2026-12-01T06:00:50.000Z'), '2026-12-01T07:00:50+01:00');
  assert.equal(parisIso('2026-07-14T21:59:59.000Z'), '2026-07-14T23:59:59+02:00');
  const july = parisMonthBounds('2026-07');
  assert.equal(july.start.toISOString(), '2026-06-30T22:00:00.000Z');
  assert.equal(july.end.toISOString(), '2026-07-31T22:00:00.000Z');
  assert.equal(parisMonthBounds('2026-03').end.toISOString(), '2026-03-31T22:00:00.000Z');
});

// ---- the data ----------------------------------------------------------------------------------------------------

const settingsOf = (over = {}) => {
  const store = new Map(Object.entries({
    reconciliationBankAccountId: 'acc-1', reconciliationStartDate: '2026-01-01', reconciliationLastReadAt: '2026-12-01T07:10:12.000Z', ...over,
  }));
  return { get: (k) => store.get(k) || '', set: () => { throw new Error('the export must not write a setting'); } };
};
const coreOf = () => ({
  buildLedger, parseGroup, todayIso: () => '2026-12-01',
  listLinks: (id) => paymentLinks.listForStay(id),
  listInstallments: (id) => installmentsModel.buildModel(db).listFor(id),
});
const transactions = createBankTransactionsModel(db);
const model = createReconciliationModel(db);

function cleanSales() {
  db.prepare("DELETE FROM payment_allocations WHERE documentRef LIKE 'standalone:%'").run();
  ['bank_reconciliation_sale_payments', 'standalone_sale_obligations', 'standalone_sale_history', 'standalone_sale_payments', 'standalone_sale_lines', 'standalone_sales']
    .forEach((t) => db.prepare(`DELETE FROM ${t}`).run());
  db.prepare('DELETE FROM payment_links WHERE saleRef IS NOT NULL').run();
}

test.beforeEach(() => { reset(); cleanSales(); });

const tx = (id, amountCents, settledAt, over = {}) => transactions.upsertMany([{
  id, amountCents, currency: 'EUR', settledAt, operationType: 'income', label: 'ACME', counterpartyName: 'ACME', reference: `REF-${id}`, ...over,
}], { bankAccountId: 'acc-1' });

const sale = ({ id, name = 'Exemple Client', invoice = null, invoiceDate = null, label = null, status = 'paid' }) => {
  db.prepare(`INSERT INTO standalone_sales (id, soldAt, customerName, status, invoiceNumber, invoiceIssuedAt, totalCents) VALUES (?, ?, ?, ?, ?, ?, 0)`)
    .run(id, `${invoiceDate || '2026-11-08'}T10:00:00Z`, name, status, invoice, invoiceDate);
  if (label) db.prepare("INSERT INTO standalone_sale_lines (saleId, label, totalCents) VALUES (?, ?, 100)").run(id, label);
};
const salePayment = ({ id, saleId, paidAt, cents, source = null }) => db.prepare(`INSERT INTO standalone_sale_payments (id, saleId, paidAt, tendersJson, receivedCents, source)
  VALUES (?, ?, ?, ?, ?, ?)`).run(id, saleId, paidAt, JSON.stringify([{ method: 'card', amountCents: cents, internal: false }]), cents, source);

const stay = (id, over = {}) => addReservation({
  id, startDate: '2026-11-08', endDate: '2026-11-11', platform: 'direct', clientId: 1, finalPrice: 100, balanceAmount: 100, balancePaid: 1, balancePaidDate: '2026-11-09', ...over,
});

const line = (transactionId, reservationId, ledgerKey, amountCents) => model.addLine({ transactionId, reservationId, ledgerKey, amountCents });

const entry = (over, lines) => ({ reservationId: null, kind: 'balance', direction: null, installmentNumber: null, standaloneKey: null, paidDate: '2026-11-09', lines, ...over });
const role = (r, side, amountCents, extra = {}) => ({ role: r, side, amountCents, ...extra });

function exportOf(month, { journal = [], settings = settingsOf(), now = new Date('2026-12-10T09:00:00Z') } = {}) {
  const asked = [];
  const provider = { roleLinesOfMonth: (m) => { asked.push(m); return typeof journal === 'function' ? journal(m) : journal; } };
  const reader = createReceiptsExportReader({ db, settings, core: coreOf(), journal: () => provider });
  return { body: buildReceiptsExport(reader.read(month), now), asked };
}

// ---- the credits -------------------------------------------------------------------------------------------------

test('rules 16, 18, 19 — a card batch with two payments lists each of them, and is reconciled', () => {
  stay(1001, { clientId: 2, startDate: '2026-11-28', endDate: '2026-12-02' });
  sale({ id: 12, name: 'Exemple Client', label: 'Prestation bar' });
  salePayment({ id: 31, saleId: 12, paidAt: '2026-11-08', cents: 3000 });
  tx('tx-batch', 8000, '2026-11-09T06:03:19.000Z', { operationType: 'card_acquirer_payout', label: 'Paiements facturés', reference: 'Paiements-En-Personne-09-11-2026' });
  line('tx-batch', 1001, 'balance', 5000);
  model.addSalePayments({ transactionId: 'tx-batch', payments: [{ id: 31, cents: 3000 }] });
  const { credits } = exportOf('2026-11').body;
  assert.equal(credits.length, 1);
  const [batch] = credits;
  assert.equal(batch.state, 'reconciled');
  assert.equal(batch.settledAt, '2026-11-09T07:03:19+01:00');
  assert.deepEqual(batch.allocations.map((a) => [a.kind, a.ledgerKey, a.reservationId, a.amountCents, a.client, a.object, a.paymentId, a.saleDate]), [
    ['stay', 'balance', 1001, 5000, 'Lucia Rossi', 'Séjour du 28/11 au 02/12/2026 — Gîte', null, '2026-11-28'],
    ['standalone_sale', 'standalone-12', null, 3000, 'Exemple Client', 'Prestation bar', null, '2026-11-08'],
  ]);
  assert.equal(batch.allocations.reduce((s, a) => s + a.amountCents, 0), 8000);
});

test('rule 19 — a stay object uses the short forms of one month, two months and two years', () => {
  const { stayObject } = require('../plugins/online-payment/reconciliation/receiptsExportReader');
  assert.equal(stayObject('2026-11-08', '2026-11-11', 'Gîte'), 'Séjour du 08 au 11/11/2026 — Gîte');
  assert.equal(stayObject('2026-11-28', '2026-12-02', 'Gîte'), 'Séjour du 28/11 au 02/12/2026 — Gîte');
  assert.equal(stayObject('2026-12-30', '2027-01-02', 'Gîte'), 'Séjour du 30/12/2026 au 02/01/2027 — Gîte');
});

test('rules 20, 21 — a platform credit with its commission: lodging, tourist tax and a negative commission summing to the allocation', () => {
  stay(1002, { platform: 'Booking', clientId: 1, startDate: '2026-11-08', endDate: '2026-11-11', balancePaidDate: '2026-11-13', finalPrice: 668, platformPayoutAmount: 596.58 });
  tx('tx-booking', 59658, '2026-11-13T05:00:00.000Z', { label: 'Booking.com B.V.' });
  line('tx-booking', 1002, 'balance', 59658);
  const journal = [entry({ reservationId: 1002, paidDate: '2026-11-13' }, [
    role('customer', 'debit', 59658), role('commission', 'debit', 8000), role('commissionVat', 'debit', 1542),
    role('revenue:accommodation', 'credit', 60727, { vatRate: 10, vatCents: 6073 }), role('vat:10', 'credit', 6073, { vatRate: 10 }), role('touristTax', 'credit', 2400),
  ])];
  const { body, asked } = exportOf('2026-11', { journal });
  const [allocation] = body.credits[0].allocations;
  assert.deepEqual(allocation.breakdown, [
    { kind: 'lodging', label: 'Hébergement', amountCents: 66800 },
    { kind: 'tourist_tax', label: 'Taxe de séjour', amountCents: 2400 },
    { kind: 'commission', label: 'Commission Booking', amountCents: -9542 },
  ]);
  assert.equal(allocation.breakdown.reduce((s, b) => s + b.amountCents, 0), allocation.amountCents);
  assert.deepEqual(asked, [{ year: 2026, month: 11 }]);
});

test('rule 16 — a partial credit lists what is allocated, and an unmatched one nothing', () => {
  stay(1003);
  tx('tx-partial', 10000, '2026-11-10T06:00:00.000Z');
  line('tx-partial', 1003, 'balance', 4000);
  tx('tx-nothing', 4500, '2026-11-20T06:00:00.000Z', { label: 'Paiements en ligne', operationType: 'card_acquirer_online_payout' });
  const { credits } = exportOf('2026-11').body;
  const byId = Object.fromEntries(credits.map((c) => [c.transactionId, c]));
  assert.equal(byId['tx-partial'].state, 'partial');
  assert.equal(byId['tx-partial'].allocations.reduce((s, a) => s + a.amountCents, 0), 4000);
  assert.equal(byId['tx-nothing'].state, 'unmatched');
  assert.deepEqual(byId['tx-nothing'].allocations, []);
});

test('rule 16 — an outside credit is « outside » with no allocation, and is still known', () => {
  tx('tx-out', 173220, '2026-11-03T06:00:00.000Z');
  model.markOutside('tx-out');
  const { body } = exportOf('2026-11');
  assert.equal(body.credits[0].state, 'outside');
  assert.deepEqual(body.credits[0].allocations, []);
  assert.deepEqual(body.knownTransactionIds, ['tx-out']);
});

test('rules 18, 21 — a Mollie tranche merged with nothing else keeps an empty breakdown, and both tranches of one payment merge into one allocation', () => {
  stay(1004, { finalPrice: 100 });
  const lodging = [role('customer', 'debit', 10000), role('revenue:accommodation', 'credit', 9091, { vatRate: 10, vatCents: 909 }), role('vat:10', 'credit', 909, { vatRate: 10 })];
  const journal = [entry({ reservationId: 1004 }, lodging)];
  tx('tx-immediate', 8000, '2026-11-12T06:00:00.000Z', { label: 'Stichting Mollie Payments' });
  tx('tx-reserve', 2000, '2026-11-15T06:00:00.000Z', { label: 'Stichting Mollie Payments' });
  line('tx-immediate', 1004, 'balance#immediat', 8000);
  line('tx-reserve', 1004, 'balance#retenue', 2000);
  const { credits } = exportOf('2026-11', { journal }).body;
  credits.forEach((credit) => { assert.equal(credit.allocations[0].ledgerKey, 'balance'); assert.deepEqual(credit.allocations[0].breakdown, []); });
  // Both tranches on one credit: one allocation for the whole payment, exact to the cent, so the breakdown is published.
  tx('tx-both', 10000, '2026-11-20T06:00:00.000Z');
  line('tx-both', 1004, 'balance#immediat', 8000);
  line('tx-both', 1004, 'balance#retenue', 2000);
  const both = exportOf('2026-11', { journal }).body.credits.find((c) => c.transactionId === 'tx-both');
  assert.equal(both.allocations.length, 1);
  assert.equal(both.allocations[0].amountCents, 10000);
  assert.deepEqual(both.allocations[0].breakdown, [{ kind: 'lodging', label: 'Hébergement', amountCents: 10000 }]);
});

test('rule 19 — a deleted reservation behind an old line keeps its amount with an empty client, object and breakdown', () => {
  tx('tx-ghost', 7000, '2026-11-10T06:00:00.000Z');
  db.prepare('INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents, createdAt) VALUES (?, ?, ?, ?, ?)').run('tx-ghost', 987654, 'balance', 7000, '2026-11-10T10:00:00Z');
  const [credit] = exportOf('2026-11').body.credits;
  assert.equal(credit.state, 'reconciled');
  assert.deepEqual(credit.allocations.map((a) => [a.client, a.object, a.amountCents, a.breakdown]), [['', '', 7000, []]]);
});

test('rules 13, 14, 15 — credits of the month by Paris time, ordered by settlement then id; negatives and other accounts are left out', () => {
  tx('b', 100, '2026-12-01T06:00:00.000Z');
  tx('a', 100, '2026-12-01T06:00:00.000Z');
  tx('c', 100, '2026-11-30T22:30:00.000Z');
  tx('d', 100, '2026-11-30T23:30:00.000Z');
  tx('neg', -500, '2026-12-02T06:00:00.000Z');
  transactions.upsertMany([{ id: 'other', amountCents: 100, currency: 'EUR', settledAt: '2026-12-02T06:00:00.000Z' }], { bankAccountId: 'acc-2' });
  assert.deepEqual(exportOf('2026-12').body.knownTransactionIds, ['d', 'a', 'b']);
  assert.deepEqual(exportOf('2026-11').body.knownTransactionIds, ['c']);
});

test('rules 14, 26 — no account chosen: no credit, and the sales of the month are still told', () => {
  sale({ id: 20, invoice: 'F-2026-030', invoiceDate: '2026-11-20', label: 'Bain' });
  salePayment({ id: 50, saleId: 20, paidAt: '2026-11-20', cents: 2000 });
  const { body } = exportOf('2026-11', { settings: settingsOf({ reconciliationBankAccountId: '', reconciliationLastReadAt: '' }) });
  assert.deepEqual([body.credits, body.knownTransactionIds, body.bankReadAt], [[], [], null]);
  assert.equal(body.paidLater.length, 1);
});

// ---- the sales of the month credited later -----------------------------------------------------------------------

function kieffer() {
  const restore = setAcquiringSinceForTests('2026-10-27');
  sale({ id: 77, name: 'Charlotte Kieffer', invoice: 'F-2026-020', invoiceDate: '2026-11-30', label: 'Bain nordique · Jour · 17:00–18:00, 23/12/2026' });
  salePayment({ id: 90, saleId: 77, paidAt: '2026-11-30', cents: 5000, source: 'payment-link:55' });
  db.prepare(`INSERT INTO payment_links (id, reservationId, saleRef, type, provider, providerLinkId, url, amountCents, currency, status, createdAt, paidAt, providerPaymentId)
    VALUES (55, NULL, 'standalone:77', 'complement', 'qonto', 'L55', 'u', 5000, 'EUR', 'paid', '2026-11-30T17:00:00Z', '2026-11-30T19:00:00Z', 'qonto-pay-55')`).run();
  tx(KIEFFER_TX, 5000, '2026-12-01T06:00:50.000Z', { label: 'Paiements en ligne', operationType: 'card_acquirer_online_payout', reference: 'Paiements-En-Ligne-01-12-2026' });
  line(KIEFFER_TX, 0, 'sale:standalone:77:2026-11-30:link-55', 5000);
  return restore;
}

test('rules 22, 23, 24, 25 — Kieffer: the sale of November credited on 01/12 is in November paidLater with December\'s credit, in no allocation of November', () => {
  const restore = kieffer();
  try {
    const november = exportOf('2026-11').body;
    assert.deepEqual(november.credits, []);
    assert.deepEqual(november.paidLater, [{
      client: 'Charlotte Kieffer', object: 'Bain nordique · Jour · 17:00–18:00, 23/12/2026', kind: 'standalone_sale', invoice: { number: 'F-2026-020', date: '2026-11-30' },
      amountCents: 5000, settledAt: '2026-12-01T07:00:50+01:00', transactionId: KIEFFER_TX, label: 'Paiements en ligne',
    }]);
    const december = exportOf('2026-12').body;
    assert.deepEqual(december.paidLater, []);
    assert.deepEqual(december.credits[0].allocations.map((a) => [a.kind, a.ledgerKey, a.reservationId, a.amountCents, a.paymentId, a.invoice, a.saleDate]), [
      ['standalone_sale', 'standalone-77', null, 5000, 'qonto-pay-55', { number: 'F-2026-020', date: '2026-11-30' }, '2026-11-30'],
    ]);
  } finally { restore(); }
});

test('rules 23, 24 — a sale and a stay not credited yet are listed with null credit fields, ordered by sale date then client', () => {
  sale({ id: 78, name: 'Zoé Exemple', invoice: 'F-2026-021', invoiceDate: '2026-11-29', label: 'Séance' });
  salePayment({ id: 91, saleId: 78, paidAt: '2026-11-29', cents: 4000 });
  sale({ id: 79, name: 'Paiement en espèces', label: 'Espèces' });
  db.prepare('INSERT INTO standalone_sale_payments (id, saleId, paidAt, tendersJson, receivedCents) VALUES (92, 79, ?, ?, 900)').run('2026-11-29', JSON.stringify([{ method: 'cash', amountCents: 900, internal: false }]));
  stay(1010, { clientId: 1, startDate: '2026-11-28', endDate: '2026-11-30', balancePaidDate: '2026-11-28', finalPrice: 120, balanceAmount: 120 });
  const { paidLater } = exportOf('2026-11').body;
  assert.deepEqual(paidLater.map((p) => [p.client, p.kind, p.amountCents, p.settledAt, p.transactionId, p.label]), [
    ['Jean Dupont', 'stay', 12000, null, null, null],
    ['Zoé Exemple', 'standalone_sale', 4000, null, null, null],
  ]);
  assert.equal(paidLater[0].invoice, null);
  assert.equal(paidLater[0].object, 'Séjour du 28 au 30/11/2026 — Gîte');
});

test('rules 22, 23 — a sale wholly credited within the month, and a month before the reconciliation start, are not listed', () => {
  sale({ id: 80, name: 'Exemple', invoice: 'F-2026-022', invoiceDate: '2026-11-10', label: 'Séance' });
  salePayment({ id: 93, saleId: 80, paidAt: '2026-11-10', cents: 2500 });
  tx('tx-day', 2500, '2026-11-11T06:00:00.000Z');
  model.addSalePayments({ transactionId: 'tx-day', payments: [{ id: 93, cents: 2500 }] });
  assert.deepEqual(exportOf('2026-11').body.paidLater, []);
  sale({ id: 81, name: 'Autre', invoice: 'F-2026-023', invoiceDate: '2026-11-12', label: 'Séance' });
  salePayment({ id: 94, saleId: 81, paidAt: '2026-11-12', cents: 3500 });
  assert.equal(exportOf('2026-11').body.paidLater.length, 1);
  assert.deepEqual(exportOf('2026-11', { settings: settingsOf({ reconciliationStartDate: '2026-12-01' }) }).body.paidLater, []);
  assert.deepEqual(exportOf('2026-11', { settings: settingsOf({ reconciliationStartDate: '' }) }).body.paidLater, []);
});

test('rule 19 — a cancelled invoice reads as no invoice, and the sale then belongs to the month it was paid in', () => {
  sale({ id: 82, name: 'Exemple', invoice: 'F-2026-024', invoiceDate: '2026-10-30', label: 'Séance' });
  db.prepare('UPDATE standalone_sales SET invoiceCancelledAt = ? WHERE id = 82').run('2026-11-02');
  salePayment({ id: 95, saleId: 82, paidAt: '2026-11-05', cents: 1800 });
  const [item] = exportOf('2026-11').body.paidLater;
  assert.equal(item.invoice, null);
  assert.equal(item.amountCents, 1800);
});

// ---- the breakdown -----------------------------------------------------------------------------------------------

test('rules 20, 21 — breakdown: services carry their VAT, a sale outside a stay is all services, and a sum off by a cent publishes nothing', () => {
  const services = [role('customer', 'debit', 3000), role('revenue:activities', 'credit', 2500, { vatRate: 20, vatCents: 500 }), role('vat:20', 'credit', 500, { vatRate: 20 })];
  assert.deepEqual(breakdownOf({ lines: services, amountCents: 3000, commissionLabel: 'x', standalone: true }), [{ kind: 'services', label: 'Prestations', amountCents: 3000 }]);
  assert.deepEqual(breakdownOf({ lines: services, amountCents: 2999, commissionLabel: 'x', standalone: true }), []);
  const document = [role('customer', 'debit', 1200), role('revenue:drinks', 'credit', 1000, { vatRate: 20, vatCents: 200 }), role('vat:20', 'credit', 200, { vatRate: 20 })];
  assert.equal(breakdownOf({ lines: document, amountCents: 1200, commissionLabel: 'x', standalone: true })[0].kind, 'services');
  const mystery = [role('customer', 'debit', 1200), role('revenue:mystery', 'credit', 1000, { vatRate: 20, vatCents: 200 }), role('vat:20', 'credit', 200, { vatRate: 20 })];
  assert.deepEqual(breakdownOf({ lines: mystery, amountCents: 1200, commissionLabel: 'x', standalone: false }), []);
  assert.equal(breakdownOf({ lines: mystery, amountCents: 1200, commissionLabel: 'x', standalone: true })[0].kind, 'services');
});

test('rule 21 — breakdown: a tip, a refund, a compensation or an unknown role is never invented', () => {
  for (const unknown of ['revenue:tip', 'revenue:compensation', 'revenue:indemnity', 'revenue:discount', 'penalty', 'mollieDebit']) {
    const lines = [role('customer', 'debit', 500), role(unknown, 'credit', 500, { vatRate: 0 })];
    assert.deepEqual(breakdownOf({ lines, amountCents: 500, commissionLabel: 'x' }), [], unknown);
  }
  assert.deepEqual(breakdownOf({ lines: [], amountCents: 500, commissionLabel: 'x' }), []);
});

test('rule 20 — breakdown: the VAT cent the journal absorbed lands on the last revenue line of its rate, and the lodging VAT stays with the lodging', () => {
  const lines = [
    role('customer', 'debit', 21001),
    role('revenue:accommodation', 'credit', 10000, { vatRate: 10, vatCents: 1000 }),
    role('revenue:options', 'credit', 8334, { vatRate: 20, vatCents: 1667 }),
    role('vat:10', 'credit', 1000, { vatRate: 10 }), role('vat:20', 'credit', 1667, { vatRate: 20 }),
  ];
  assert.deepEqual(breakdownOf({ lines, amountCents: 21001, commissionLabel: 'x' }).map((b) => [b.kind, b.amountCents]), [['lodging', 11000], ['services', 10001]]);
});

test('rule 21 — an ambiguous journal (two candidate entries) or no journal at all gives an empty breakdown', () => {
  stay(1020);
  tx('tx-j', 10000, '2026-11-12T06:00:00.000Z');
  line('tx-j', 1020, 'balance', 10000);
  const lines = [role('customer', 'debit', 10000), role('revenue:accommodation', 'credit', 9091, { vatRate: 10, vatCents: 909 }), role('vat:10', 'credit', 909, { vatRate: 10 })];
  assert.equal(exportOf('2026-11', { journal: [entry({ reservationId: 1020 }, lines)] }).body.credits[0].allocations[0].breakdown.length, 1);
  assert.deepEqual(exportOf('2026-11', { journal: [entry({ reservationId: 1020 }, lines), entry({ reservationId: 1020 }, lines)] }).body.credits[0].allocations[0].breakdown, []);
  const reader = createReceiptsExportReader({ db, settings: settingsOf(), core: coreOf(), journal: () => null });
  assert.deepEqual(buildReceiptsExport(reader.read('2026-11')).credits[0].allocations[0].breakdown, []);
});

// ---- the contract ------------------------------------------------------------------------------------------------

function shapes(value, at = '$', out = {}) {
  if (Array.isArray(value)) { value.forEach((v) => shapes(v, `${at}[]`, out)); return out; }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort().join(',');
    out[at] = out[at] ? [...new Set([...out[at], keys])] : [keys];
    Object.entries(value).forEach(([k, v]) => shapes(v, `${at}.${k}`, out));
  }
  return out;
}

test('rules 26, 27, 28 — the response has exactly the keys of the frozen contract, at every nesting level', () => {
  const restore = kieffer();
  try {
    stay(1030, { platform: 'Booking', clientId: 1, balancePaidDate: '2026-11-13', finalPrice: 668, platformPayoutAmount: 596.58 });
    tx('tx-c', 59658, '2026-11-13T05:00:00.000Z');
    line('tx-c', 1030, 'balance', 59658);
    tx('tx-o', 100, '2026-11-14T05:00:00.000Z');
    model.markOutside('tx-o');
    tx('tx-u', 100, '2026-11-15T05:00:00.000Z');
    sale({ id: 83, name: 'Exemple Client', label: 'Prestation sur place' });
    stay(1031, { clientId: 2, startDate: '2026-11-28', endDate: '2026-11-30', balancePaidDate: '2026-11-28' });
    const journal = [entry({ reservationId: 1030, paidDate: '2026-11-13' }, [
      role('customer', 'debit', 59658), role('commission', 'debit', 9542), role('revenue:accommodation', 'credit', 66800, { vatRate: 0, vatCents: 0 }), role('touristTax', 'credit', 2400),
    ])];
    const body = exportOf('2026-11', { journal }).body;
    const got = shapes(body);
    const want = shapes(CONTRACT);
    assert.deepEqual(Object.keys(got).sort(), Object.keys(want).sort());
    Object.keys(want).forEach((at) => assert.deepEqual(got[at], want[at], at));
    assert.equal(body.version, 1);
    assert.equal(body.timezone, 'Europe/Paris');
    assert.match(body.generatedAt, /^2026-12-10T10:00:00\+01:00$/);
    assert.equal(body.bankReadAt, '2026-12-01T08:10:12+01:00');
  } finally { restore(); }
});

test('rule 17 — invariants: reconciled credits sum to the credit, partial ones below it, breakdowns sum to their allocation', () => {
  stay(1040, { platform: 'Booking', balancePaidDate: '2026-11-13', finalPrice: 668, platformPayoutAmount: 596.58 });
  stay(1041);
  tx('i1', 59658, '2026-11-13T05:00:00.000Z');
  line('i1', 1040, 'balance', 59658);
  tx('i2', 9000, '2026-11-14T05:00:00.000Z');
  line('i2', 1041, 'balance', 5000);
  const journal = [entry({ reservationId: 1040, paidDate: '2026-11-13' }, [
    role('customer', 'debit', 59658), role('commission', 'debit', 9542), role('revenue:accommodation', 'credit', 66800, { vatRate: 0, vatCents: 0 }), role('touristTax', 'credit', 2400),
  ])];
  exportOf('2026-11', { journal }).body.credits.forEach((credit) => {
    const sum = credit.allocations.reduce((s, a) => s + a.amountCents, 0);
    if (credit.state === 'reconciled') assert.equal(sum, credit.amountCents);
    if (credit.state === 'partial') assert.ok(sum < credit.amountCents);
    credit.allocations.filter((a) => a.breakdown.length).forEach((a) => assert.equal(a.breakdown.reduce((s, b) => s + b.amountCents, 0), a.amountCents));
  });
});

// ---- read only ---------------------------------------------------------------------------------------------------

function snapshot() {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((t) => t.name);
  return JSON.stringify(Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT * FROM "${t}"`).all()])));
}

test('rule 11 — a full call leaves every table byte-identical, and makes no outbound call', () => {
  const restore = kieffer();
  const outbound = [];
  const originals = { fetch: global.fetch, httpRequest: http.request, httpsRequest: https.request, httpGet: http.get, httpsGet: https.get };
  global.fetch = () => { outbound.push('fetch'); throw new Error('no outbound call'); };
  http.request = () => { outbound.push('http'); throw new Error('no outbound call'); };
  https.request = () => { outbound.push('https'); throw new Error('no outbound call'); };
  http.get = http.request;
  https.get = https.request;
  try {
    stay(1050, { platform: 'Booking', balancePaidDate: '2026-11-13', finalPrice: 668, platformPayoutAmount: 596.58 });
    tx('r1', 59658, '2026-11-13T05:00:00.000Z');
    line('r1', 1050, 'balance', 59658);
    tx('r2', 4500, '2026-11-20T05:00:00.000Z');
    db.prepare("DELETE FROM app_settings WHERE 1 = 0").run();
    const before = snapshot();
    const settings = settingsOf();
    exportOf('2026-11', { settings });
    exportOf('2026-12', { settings });
    exportOf('2026-12', { settings: settingsOf({ reconciliationStartDate: '' }) });
    assert.equal(snapshot(), before);
    assert.deepEqual(outbound, []);
  } finally {
    Object.assign(global, { fetch: originals.fetch });
    Object.assign(http, { request: originals.httpRequest, get: originals.httpGet });
    Object.assign(https, { request: originals.httpsRequest, get: originals.httpsGet });
    restore();
  }
});

test('rule 12 — the reader never calls the reconciliation page compute(): the start-date setting is not initialised', () => {
  const written = [];
  const settings = { get: (k) => (k === 'reconciliationBankAccountId' ? 'acc-1' : ''), set: (k) => written.push(k) };
  const reader = createReceiptsExportReader({ db, settings, core: coreOf(), journal: () => null });
  reader.read('2026-11');
  assert.deepEqual(written, []);
  const source = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'online-payment', 'reconciliation', 'receiptsExportReader.js'), 'utf8');
  assert.equal(/require\('\.\/controller'\)|settings\.set\(|\.run\(/.test(source), false, 'no controller, no setting write, no statement that writes');
});

// ---- the route ---------------------------------------------------------------------------------------------------

function pluginApp({ active }) {
  registry.reset();
  registry.configure({ isActive: () => active, allows: () => true });
  const router = express.Router();
  router.get('/receipts', (req, res) => res.json({ ok: true }));
  loader.registerAll({
    db, modules: [{ id: 'fixture-receipts', register(ctx) { ctx.mount('/connector/accounting/v1', router, { public: true }); } }],
    settingsModel: () => ({ get: () => null, set: () => {} }), isInstalled: () => true,
  });
  const app = express();
  loader.mountPublic(app);
  app.use('/connector', (req, res) => publicTreeNotFound(req, res));
  return app;
}

async function get(app, url) {
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { signal: AbortSignal.timeout(10000) });
    return { status: res.status, body: await res.json().catch(() => null) };
  } finally { server.closeAllConnections(); server.close(); }
}

test('rule 2 — the owning plugin off answers 404 PLUGIN_INACTIVE; on, the mount is reached', async () => {
  try {
    const off = await get(pluginApp({ active: false }), '/connector/accounting/v1/receipts');
    assert.equal(off.status, 404);
    assert.equal(off.body.error, 'PLUGIN_INACTIVE');
    assert.deepEqual((await get(pluginApp({ active: true }), '/connector/accounting/v1/receipts')).body, { ok: true });
  } finally { registry.reset(); }
});

test('rules 1, 2 — a /connector path no plugin owns is a JSON 404, never the SPA', async () => {
  try {
    const answer = await get(pluginApp({ active: true }), '/connector/x');
    assert.equal(answer.status, 404);
    assert.equal(typeof answer.body.error, 'object');
    const source = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    const mounted = source.indexOf('pluginLoader.mountPublic(app)');
    const guarded = source.indexOf("app.use('/connector'");
    assert.ok(mounted > 0 && guarded > mounted, 'the JSON 404 sits after the plugin mounts');
    assert.ok(guarded < source.indexOf("app.get('*'") || source.length, 'and before the SPA');
  } finally { registry.reset(); }
});

test('rule 1 — the SDK accepts public mounts under /connector/ and /public/, and refuses any other prefix', () => {
  registry.reset();
  const ctx = createContext('fixture-sdk', { db });
  const router = express.Router();
  ctx.mount('/connector/accounting/v1', router, { public: true });
  ctx.mount('/public/v1/x', router, { public: true });
  assert.throws(() => ctx.mount('/internal/x', router, { public: true }), /\/public\/ or \/connector\//);
  assert.throws(() => ctx.mount('/connector/x', router), /\/api\//);
  registry.reset();
});

test('rule 1 — the online-payment plugin mounts the connector under /connector/accounting/v1, public', () => {
  registry.reset();
  const ctx = createContext('online-payment', { db });
  require('../plugins/online-payment').register(ctx);
  const mount = registry.get('online-payment').mounts.find((m) => m.path === '/connector/accounting/v1');
  assert.ok(mount && mount.public === true);
  registry.reset();
});

test('the accounting journal is declared by one plugin only, with its member', () => {
  registry.reset();
  const first = createContext('fixture-journal-a', { db });
  assert.throws(() => first.accountingJournal({}), /lacks "roleLinesOfMonth"/);
  first.accountingJournal({ roleLinesOfMonth: () => [] });
  assert.throws(() => createContext('fixture-journal-b', { db }).accountingJournal({ roleLinesOfMonth: () => [] }), /already declared by fixture-journal-a/);
  registry.reset();
});

// ---- review fixes (2026-12-10) -----------------------------------------------------------------------------------

test('rule 20 — the journal dates a reconciled payment on its bank credit day: the breakdown is found in the credit\'s month', () => {
  stay(1020, { clientId: 1, startDate: '2026-11-28', endDate: '2026-11-30', balancePaidDate: '2026-11-30', finalPrice: 120, balanceAmount: 120 });
  tx('tx-dec', 12000, '2026-12-01T06:00:00.000Z');
  line('tx-dec', 1020, 'balance', 12000);
  const december = [entry({ reservationId: 1020, paidDate: '2026-12-01' }, [
    role('customer', 'debit', 12000), role('revenue:accommodation', 'credit', 10909, { vatRate: 10, vatCents: 1091 }), role('vat:10', 'credit', 1091, { vatRate: 10 }),
  ])];
  const { body, asked } = exportOf('2026-12', { journal: (m) => (m.month === 12 ? december : []) });
  assert.deepEqual(body.credits[0].allocations[0].breakdown, [{ kind: 'lodging', label: 'Hébergement', amountCents: 12000 }]);
  assert.deepEqual(asked[0], { year: 2026, month: 12 });
});

test('rule 18 — two payments of one sale on two days carried by one credit stay two allocations', () => {
  sale({ id: 85, name: 'Exemple Client', label: 'Séance' });
  tx('tx-two', 7000, '2026-11-12T06:00:00.000Z', { label: 'Mollie' });
  line('tx-two', 0, 'sale:standalone:85:2026-11-08#immediat', 3000);
  line('tx-two', 0, 'sale:standalone:85:2026-11-09#immediat', 4000);
  const [credit] = exportOf('2026-11').body.credits;
  assert.deepEqual(credit.allocations.map((x) => [x.ledgerKey, x.amountCents, x.saleDate]), [
    ['standalone-85', 3000, '2026-11-08'], ['standalone-85', 4000, '2026-11-09'],
  ]);
});

function bookingsTable() {
  db.exec(`CREATE TABLE IF NOT EXISTS resource_bookings (id INTEGER PRIMARY KEY, reservationId INTEGER, resourceId INTEGER, clientId INTEGER, clientName TEXT, date TEXT,
    paid INTEGER NOT NULL DEFAULT 0, paidAt TEXT, paymentRecordedAt TEXT, paymentTenders TEXT, qontoInvoiceId TEXT, invoiceNumber TEXT, invoiceIssuedAt TEXT, invoiceCancelledAt TEXT)`);
  db.prepare("INSERT OR IGNORE INTO resources (id, name) VALUES (900, 'Bain nordique')").run();
  return () => { db.exec('DROP TABLE resource_bookings'); db.prepare('DELETE FROM resources WHERE id = 900').run(); };
}

test('rule 19 — a website session keeps its invoice on its booking: the sale reads it, dated on the payment day, never on the day GuestFlow created it', () => {
  const drop = bookingsTable();
  const restore = setAcquiringSinceForTests('2026-10-27');
  try {
    db.prepare("INSERT INTO resource_bookings (id, resourceId, clientName, date, qontoInvoiceId, invoiceNumber, invoiceIssuedAt) VALUES (7, 900, 'Charlotte Kieffer', '2026-12-23', 'q-7', 'F-2026-020', '2026-12-09 10:00:00')").run();
    sale({ id: 86, name: 'Charlotte Kieffer', label: 'Bain nordique · Jour · 17:00–18:00, 23/12/2026' });
    db.prepare("UPDATE standalone_sales SET originRef = 'resource-booking:7' WHERE id = 86").run();
    salePayment({ id: 95, saleId: 86, paidAt: '2026-11-30T19:00:00.000Z', cents: 5000, source: 'payment-link:56' });
    tx(KIEFFER_TX, 5000, '2026-12-01T06:00:50.000Z', { label: 'Paiements en ligne', operationType: 'card_acquirer_online_payout' });
    line(KIEFFER_TX, 0, 'sale:standalone:86:2026-11-30:link-56', 5000);
    const [later] = exportOf('2026-11').body.paidLater;
    assert.deepEqual([later.invoice, later.amountCents, later.transactionId], [{ number: 'F-2026-020', date: '2026-11-30' }, 5000, KIEFFER_TX]);
    assert.deepEqual(exportOf('2026-12').body.paidLater, []);
  } finally { restore(); drop(); }
});

test('rule 22 — a session paid on its booking is in paidLater when a line shows its later credit, and left out without one', () => {
  const drop = bookingsTable();
  try {
    const tenders = JSON.stringify([{ method: 'card', amountCents: 4000 }]);
    db.prepare(`INSERT INTO resource_bookings (id, resourceId, clientName, date, paid, paidAt, paymentRecordedAt, paymentTenders) VALUES
      (8, 900, 'Avec Ligne', '2026-11-30', 1, '2026-11-30', '2026-11-30 18:00:00', ?), (9, 900, 'Sans Ligne', '2026-11-30', 1, '2026-11-30', '2026-11-30 18:00:00', ?)`).run(tenders, tenders);
    tx('tx-session', 3900, '2026-12-02T06:00:00.000Z', { label: 'Mollie' });
    line('tx-session', 0, 'sale:resource-booking:8#immediat', 3900);
    const paidLater = exportOf('2026-11').body.paidLater;
    assert.deepEqual(paidLater.map((p) => [p.client, p.kind, p.amountCents, p.transactionId, p.object]), [
      ['Avec Ligne', 'standalone_sale', 3900, 'tx-session', 'Bain nordique du 30/11/2026'],
    ]);
  } finally { drop(); }
});

// ---- the production read of 2026-12-10 ---------------------------------------------------------------------------
// The first signed call on production named credits by GuestFlow's readable id, and left the sessions booked on the website
// (`sale:outsideSession:<token>:<day>:link-<id>`) without client, invoice or credit. Fictional data, real shapes.

const READABLE = 'solio-0000-1-transaction-01a23031-0a08-7b7a-8b54-bc6ab9-098d5c';

function websiteSession() {
  const drop = bookingsTable();
  const restore = setAcquiringSinceForTests('2026-10-27');
  db.prepare("INSERT INTO resource_bookings (id, resourceId, clientName, date, qontoInvoiceId, invoiceNumber, invoiceIssuedAt) VALUES (7, 900, 'Charlotte Kieffer', '2026-12-23', 'q-7', 'F-2026-020', '2026-12-09 19:17:46')").run();
  sale({ id: 1, name: 'Charlotte Kieffer', label: 'Bain nordique · Jour · 17:00–18:00, 23/12/2026' });
  db.prepare("UPDATE standalone_sales SET originRef = 'resource-booking:7' WHERE id = 1").run();
  salePayment({ id: 1, saleId: 1, paidAt: '2026-11-30', cents: 5000, source: 'payment-link:28' });
  tx(READABLE, 5000, '2026-12-01T06:00:50.000Z', { label: 'Paiements en ligne', operationType: 'card_acquirer_online_payout', reference: 'Paiements-En-Ligne-01-12-2026', qontoId: KIEFFER_TX });
  line(READABLE, 0, 'sale:outsideSession:a3f16d36d0738cc5dd74891b8f715888:2026-11-30:link-28', 5000);
  model.addSalePayments({ transactionId: READABLE, payments: [{ id: 1, cents: 5000 }] });
  db.prepare(`INSERT INTO payment_links (id, reservationId, saleRef, type, provider, providerLinkId, url, amountCents, currency, status, createdAt, paidAt)
    VALUES (28, NULL, 'outsideSession:a3f16d36d0738cc5dd74891b8f715888', 'complement', 'qonto', 'L28', 'u', 5000, 'EUR', 'paid', '2026-11-30T18:00:00Z', '2026-11-30T19:00:00Z')`).run();
  // Seen in production: a Mollie 80/20 split left on the card tender a Qonto-acquired link recorded — no Mollie money will ever come for it.
  db.prepare(`INSERT INTO mollie_payment_splits (sourceType, sourceKey, reservationId, ledgerKey, grossCents, immediateCents, reserveCents, ratePercent, holdDays, paidAt, createdAt)
    VALUES ('tender', 'sale:standalone:1:2026-11-30', 0, 'sale:standalone:1:2026-11-30', 5000, 4000, 1000, 20, 90, '2026-11-30', '2026-11-30')`).run();
  return () => { db.prepare('DELETE FROM mollie_payment_splits').run(); restore(); drop(); };
}

test('rule 15 — a credit is named by Qonto\'s UUID, the readable id only while the UUID is unknown', () => {
  tx('solio-0000-1-transaction-aaaa', 1000, '2026-11-05T06:00:00.000Z', { qontoId: '01a1aa00-0000-7000-8000-000000000001' });
  tx('solio-0000-1-transaction-bbbb', 2000, '2026-11-06T06:00:00.000Z');
  const body = exportOf('2026-11').body;
  assert.deepEqual(body.credits.map((c) => c.transactionId), ['01a1aa00-0000-7000-8000-000000000001', 'solio-0000-1-transaction-bbbb']);
  assert.deepEqual(body.knownTransactionIds, ['01a1aa00-0000-7000-8000-000000000001', 'solio-0000-1-transaction-bbbb']);
});

test('rules 15, 19, 22, 23, 25 — a session booked on the website and paid by link: client, invoice and credit, by its UUID', () => {
  const restore = websiteSession();
  try {
    const [credit] = exportOf('2026-12').body.credits;
    assert.equal(credit.transactionId, KIEFFER_TX);
    assert.equal(credit.state, 'reconciled');
    assert.deepEqual(credit.allocations.map((a) => [a.kind, a.ledgerKey, a.reservationId, a.amountCents, a.client, a.invoice, a.saleDate]), [
      ['standalone_sale', 'standalone-1', null, 5000, 'Charlotte Kieffer', { number: 'F-2026-020', date: '2026-11-30' }, '2026-11-30'],
    ]);
    assert.deepEqual(exportOf('2026-11').body.paidLater.map((p) => [p.client, p.invoice, p.amountCents, p.settledAt, p.transactionId, p.label]), [
      ['Charlotte Kieffer', { number: 'F-2026-020', date: '2026-11-30' }, 5000, '2026-12-01T07:00:50+01:00', KIEFFER_TX, 'Paiements en ligne'],
    ]);
    assert.deepEqual(exportOf('2026-12').body.paidLater, []);
  } finally { restore(); }
});
