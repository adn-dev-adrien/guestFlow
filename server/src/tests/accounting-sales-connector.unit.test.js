// specs/accounting/accounting-sales-connector.md rules 1-6, 12 — the Qonto tool's read-only sales journal: same signed guard as `/receipts`, same refusals, 503 without the
// journal, the CSV's own refusal mirrored, the frozen vectors, nothing written. Fictional data only; the contract fixture is the 200 body of a golden month.
const test = require('node:test');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['online-payment', 'accounting-export'])) return;

const assert = require('node:assert/strict');
const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const { goldenSalesDb, addMolliePaidDirectStay, coreOf, SETTINGS } = require('./accountingSalesConnectorFixture');
const { buildRequireSignedConnector, canonicalString } = require('../domains/catalogue/utils/requireSignedConnector');
const { buildConnectorRouter } = require('../plugins/online-payment/reconciliation/connectorRoutes');
const { createSalesExportReader } = require('../plugins/online-payment/reconciliation/salesExportReader');
const { createSalesOfMonth } = require('../plugins/accounting-export/salesOfMonth');
const { buildStandaloneEntry } = require('../plugins/accounting-export/accountingModel');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');

const CONTRACT = path.join(__dirname, 'fixtures', 'accounting-sales-contract-v1.json');
const KEY = 'cle-comptable-de-test';
const SECRET = 'test-accounting-secret';
const T0 = 1796112000000;
const ENV = { ACCOUNTING_API_KEY: KEY, ACCOUNTING_SIGNING_SECRET: SECRET };
// The golden database lives on its frozen day: its journal sits in 2027, the router's « now » follows it.
const NOW = new Date('2027-10-20T09:00:00Z'); // date-literal-ok — the golden database's frozen day

const golden = goldenSalesDb();
const { db } = golden;
registry.configure({ isActive: () => true, allows: () => true });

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

const readerOver = (provider) => (month) => createSalesExportReader({ db, settings: SETTINGS, core: coreOf(db), journal: () => provider }).read(month);

async function call(url, { headers, env = ENV, readSales = readerOver(golden.provider), now = T0, router = null } = {}) {
  const app = express();
  app.use('/connector/accounting/v1', router || buildConnectorRouter({
    limiter: (req, res, next) => next(), requireConnector: guard(env, now), read: () => { throw new Error('receipts not asked'); }, readSales, now: () => NOW, log: () => {},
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

const URL_2026_12 = '/connector/accounting/v1/sales?month=2026-12';
const URL_2027_09 = '/connector/accounting/v1/sales?month=2027-09';

test('rule 5 — frozen vector: the signature of /sales for 2026-12 (the receipts vectors do not move)', () => {
  assert.equal(sign(URL_2026_12), '12a2c0c11b19a1d796fe8e86bb8985b380af3d83183069ea63cdc9be276770af');
  assert.equal(sign('/connector/accounting/v1/receipts?month=2026-12'), 'c99706502b91a580b8bf605e2d05873439c6afed1956b468a47075104c2cdb1b');
});

test('rules 1, 12 — a valid signature passes, with the empty envelope of a month with no sale', async () => {
  const answer = await call(URL_2026_12);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body, { version: 1, month: '2026-12', entries: [] });
});

test('rule 2 — a stale timestamp, a missing key, a wrong key, a wrong signature and an altered query are refused with 401 UNAUTHENTICATED', async () => {
  const refused = [
    await call(URL_2026_12, { headers: headersFor(URL_2026_12, { timestamp: T0 - 3 * 60 * 1000 }) }),
    await call(URL_2026_12, { headers: headersFor(URL_2026_12, { timestamp: T0 + 3 * 60 * 1000 }) }),
    await call(URL_2026_12, { headers: { 'x-accounting-timestamp': String(T0), 'x-accounting-signature': sign(URL_2026_12) } }),
    await call(URL_2026_12, { headers: headersFor(URL_2026_12, { key: 'autre-cle' }) }),
    await call(URL_2026_12, { headers: headersFor(URL_2026_12, { signature: 'ab'.repeat(32) }) }),
    await call(URL_2027_09, { headers: headersFor(URL_2026_12) }),
    await call(URL_2026_12, { headers: headersFor('/connector/accounting/v1/receipts?month=2026-12') }),
  ];
  refused.forEach((answer) => { assert.equal(answer.status, 401); assert.equal(answer.body.error.code, 'UNAUTHENTICATED'); });
});

test('rules 1, 2 — a timestamp inside the two minutes passes; with no secret configured, everything is refused (fail closed)', async () => {
  assert.equal((await call(URL_2026_12, { headers: headersFor(URL_2026_12, { timestamp: T0 + 119000 }) })).status, 200);
  for (const env of [{ ACCOUNTING_API_KEY: KEY }, { ACCOUNTING_SIGNING_SECRET: SECRET }, {}, { ...ENV, ACCOUNTING_API_KEY: '  ' }]) {
    assert.equal((await call(URL_2026_12, { env })).status, 401, JSON.stringify(env));
  }
});

test('rule 2 — a malformed month, a missing month, a month before 2000 or after the current Paris month answer 400 INVALID_MONTH', async () => {
  for (const month of ['2026-13', '26-11', '2026-00', 'abc', '', '1999-12', '2027-11', '2027-10&month=2027-09']) {
    const answer = await call(`/connector/accounting/v1/sales?month=${month}`);
    assert.equal(answer.status, 400, month);
    assert.equal(answer.body.error.code, 'INVALID_MONTH');
  }
  assert.equal((await call('/connector/accounting/v1/sales')).status, 400);
  assert.equal((await call('/connector/accounting/v1/sales?month=2027-10')).status, 200);
});

test('rule 2 — authentication comes before the month: an unauthenticated bad month is a 401', async () => {
  const url = '/connector/accounting/v1/sales?month=2026-13';
  assert.equal((await call(url, { headers: {} })).status, 401);
  assert.equal((await call(url, { headers: headersFor(url, { signature: '00' }) })).status, 401);
});

test('rule 3 — no journal, or a journal that cannot give the sales: 503 JOURNAL_UNAVAILABLE, never an empty month', async () => {
  const answers = [
    await call(URL_2027_09, { readSales: readerOver(null) }),
    await call(URL_2027_09, { readSales: readerOver({ roleLinesOfMonth: () => [] }) }),
    await call(URL_2027_09, { readSales: null }),
  ];
  answers.forEach((answer) => { assert.equal(answer.status, 503); assert.equal(answer.body.error.code, 'JOURNAL_UNAVAILABLE'); assert.equal(answer.body.entries, undefined); });
});

test('rule 3 — the accounting-export plugin off: the registry hands out no journal, and /sales answers 503', async () => {
  const router = buildConnectorRouter({
    limiter: (req, res, next) => next(), requireConnector: guard(), read: () => ({}), now: () => NOW,
    readSales: (month) => createSalesExportReader({ db, settings: SETTINGS, core: coreOf(db), journal: () => null }).read(month),
  });
  assert.equal((await call(URL_2027_09, { router })).status, 503);
});

// ---- the CSV's own refusal --------------------------------------------------------------------------------------------

const DRINK_DAY = '2027-03-10'; // date-literal-ok — days handed to a pure function, nothing compares them with the real today
const drink = buildStandaloneEntry({
  key: `standalone:1:${DRINK_DAY}`, date: DRINK_DAY, totalCents: 1000, booksCents: 1000, cardCents: 1000, label: 'Vente hors séjour', client: { firstName: '', lastName: 'Passage' },
  vatRate: null, groups: [{ vatClass: 'drinks', rate: 20, ttcCents: 1000, vatCents: 167 }], invoiceNumber: null,
});
const drinksModel = { encaissementsByMonth: () => [], standaloneSalesByMonth: () => [drink] };

test('rule 4 — drinks sold with no drinks revenue account: the CSV\'s refusal, same status and same body; with the account set, the drink goes through', async () => {
  const refused = readerOver({ salesOfMonth: createSalesOfMonth({ model: drinksModel, plan: () => ({}) }) });
  const answer = await call('/connector/accounting/v1/sales?month=2027-03', { readSales: refused });
  assert.equal(answer.status, 409);
  assert.deepEqual(answer.body, {
    error: "Compte des boissons à renseigner avant l'export.", code: 'DRINKS_ACCOUNT_REQUIRED', setting: 'drinksRevenueAccount', page: 'Plan comptable',
  });
  const allowed = readerOver({ salesOfMonth: createSalesOfMonth({ model: drinksModel, plan: () => ({ drinksRevenueAccount: '70700000' }) }) });
  const ok = await call('/connector/accounting/v1/sales?month=2027-03', { readSales: allowed });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.entries[0].lines.some((line) => line.account === '70700000'));
});

// ---- the contract -----------------------------------------------------------------------------------------------------

test('rules 12, 25 — the contract fixture: the 200 body of the golden September, a platform-paid stay with its commission and a direct stay paid by Mollie', async () => {
  addMolliePaidDirectStay(db);
  const answer = await call(URL_2027_09);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body, JSON.parse(fs.readFileSync(CONTRACT, 'utf8')));
  assert.deepEqual(Object.keys(answer.body), ['version', 'month', 'entries']);
  answer.body.entries.forEach((entry) => {
    assert.deepEqual(Object.keys(entry), ['journal', 'pieceRef', 'date', 'label', 'client', 'reservationId', 'reservationNumber', 'paymentIds', 'ledgerKey', 'lines', 'invoice']);
    assert.deepEqual(Object.keys(entry.client), ['account', 'label']);
    entry.lines.forEach((line) => assert.deepEqual(Object.keys(line), ['account', 'aux', 'debitCents', 'creditCents']));
  });
  const [platform, direct] = answer.body.entries;
  assert.ok(platform.lines.some((line) => line.account.startsWith('622') && line.debitCents > 0));
  assert.deepEqual([direct.paymentIds, direct.ledgerKey, direct.invoice], [['tr_WDqYK6vllg'], 'balance', null]);
  assert.deepEqual([platform.paymentIds, platform.reservationNumber, typeof platform.reservationId], [[], 'GF-2027-102', 'number']);
});

test('rules 18b, 26 — GuestFlow renders no invoice: no PDF route, and every invoice says hasPdf false', async () => {
  const answer = await call('/connector/accounting/v1/sales/F-2026-020/pdf', { headers: headersFor('/connector/accounting/v1/sales/F-2026-020/pdf') });
  assert.equal(answer.status, 404);
  const contract = JSON.parse(fs.readFileSync(CONTRACT, 'utf8'));
  contract.entries.filter((entry) => entry.invoice).forEach((entry) => assert.equal(entry.invoice.hasPdf, false));
  const source = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'online-payment', 'reconciliation', 'salesExport.js'), 'utf8');
  assert.match(source, /hasPdf: false/);
});

// ---- read only --------------------------------------------------------------------------------------------------------

function snapshot() {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((t) => t.name);
  return JSON.stringify(Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT * FROM "${t}"`).all()])));
}

test('rule 6 — a full call leaves every table byte-identical, and makes no outbound call', async () => {
  const mollie = createContext('fixture-mollie-route', { db });
  mollie.journalEntries(() => ({ entries: [], unattached: [], clearing: null }));
  const before = snapshot();
  for (const month of ['2027-04', '2027-06', '2027-09']) assert.equal((await call(`/connector/accounting/v1/sales?month=${month}`)).status, 200);
  assert.equal(snapshot(), before);

  const outbound = [];
  const originals = { fetch: global.fetch, httpRequest: http.request, httpsRequest: https.request, httpGet: http.get, httpsGet: https.get };
  global.fetch = () => { outbound.push('fetch'); throw new Error('no outbound call'); };
  http.request = () => { outbound.push('http'); throw new Error('no outbound call'); };
  https.request = () => { outbound.push('https'); throw new Error('no outbound call'); };
  http.get = http.request;
  https.get = https.request;
  try {
    const read = readerOver(golden.provider);
    ['2027-04', '2027-06', '2027-09', '2027-10'].forEach((month) => read(month));
    assert.equal(snapshot(), before);
    assert.deepEqual(outbound, []);
  } finally {
    Object.assign(global, { fetch: originals.fetch });
    Object.assign(http, { request: originals.httpRequest, get: originals.httpGet });
    Object.assign(https, { request: originals.httpsRequest, get: originals.httpsGet });
    registry.discard('fixture-mollie-route');
  }
});

test('rule 6 — the readers hold no statement that writes, no controller and no setting write', () => {
  const dir = path.join(__dirname, '..', 'plugins', 'online-payment', 'reconciliation');
  ['salesExportReader.js', 'salesExport.js', 'paymentIds.js'].forEach((file) => {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    assert.equal(/require\('\.\/controller'\)|settings\.set\(|\.run\(|INSERT |UPDATE |DELETE /.test(source), false, file);
  });
});

// ---- the plugin mount -------------------------------------------------------------------------------------------------

test('rule 1 — the online-payment plugin mounts the connector under /connector/accounting/v1, public, and /sales is on the router it builds', () => {
  registry.reset();
  const ctx = createContext('online-payment', { db });
  require('../plugins/online-payment').register(ctx);
  const mount = registry.get('online-payment').mounts.find((m) => m.path === '/connector/accounting/v1');
  assert.ok(mount && mount.public === true);
  const paths = mount.router.stack.filter((layer) => layer.route).map((layer) => layer.route.path);
  assert.deepEqual(paths.sort(), ['/receipts', '/sales']);
  registry.reset();
});
