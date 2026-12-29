/**
 * specs/plugins/meetch-cancellation-insurance.md rules 4, 7 and 2 — the stored key only goes to the address it was
 * saved for, a changed connection forgets the product, a commission typed with a French comma is accepted.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { createMeetchController } = require('../controller');
const { createSettingsStore } = require('../settingsStore');
const { buildModel } = require('../subscriptionsModel');
const { freshMeetchDb, silentLogger } = require('./meetchFixtures');
const { forbiddenReason } = require('../../../domains/settings/utils/supportSessionPolicy');

const res = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});

const CONNECTED = {
  environment: 'production', apiKey: 'stored-key', productionApiBase: 'https://api.meetch.example/v1',
  productId: 'prod_1', productLabel: 'Premium', meetchRatePercent: '5', meetchRateCheckedAt: '2027-06-01T10:00:00Z', // date-literal-ok: fixed stored value.
};

function setup(initial = CONNECTED) {
  const map = new Map(Object.entries(initial));
  const store = createSettingsStore({ settings: { get: (k) => map.get(k) || '', set: (k, v) => map.set(k, v) } });
  const seen = [];
  const controller = createMeetchController({
    db: freshMeetchDb(), settingsModel: store, model: buildModel(freshMeetchDb()), logger: silentLogger,
    buildClient: (cfg) => { seen.push(cfg); return { async listProducts() { return []; } }; },
  });
  return { controller, store, seen };
}

test('test connection: a typed address must be https (422), the stored key never reaches it without a typed key', async () => {
  const { controller, seen } = setup();
  const http = res();
  await controller.testConnection({ body: { productionApiBase: 'http://evil.example' } }, http);
  assert.equal(http.statusCode, 422);
  const other = res();
  await controller.testConnection({ body: { productionApiBase: 'https://evil.example/v1' } }, other);
  assert.equal(other.statusCode, 422);
  assert.equal(other.body.message, 'Clé API requise pour cette adresse.');
  assert.deepEqual(seen, [], 'no call went out');
});

test('test connection: the stored key serves the stored address; a typed key serves a typed address', async () => {
  const { controller, seen } = setup();
  await controller.testConnection({ body: { productionApiBase: 'https://api.meetch.example/v1/' } }, res());
  await controller.testConnection({ body: { productionApiBase: 'https://new.example/v1', apiKey: 'typed' } }, res());
  assert.deepEqual(seen.map((c) => c.apiKey), ['stored-key', 'typed']);
});

test('a changed key, environment or address forgets the product and its rate; an unchanged save keeps them', () => {
  const put = (body) => { const s = setup(); s.controller.updateSettings({ body }, res()); return s.store.config(); };
  for (const body of [{ apiKey: 'other' }, { environment: 'preprod' }, { productionApiBase: 'https://new.example/v1' }]) {
    const cfg = put(body);
    assert.deepEqual([cfg.productId, cfg.productLabel, cfg.ratePercent, cfg.rateCheckedAt], ['', '', null, ''], JSON.stringify(body));
  }
  const kept = put({ apiKey: 'stored-key', environment: 'production', commissionPercent: 1 });
  assert.equal(kept.productId, 'prod_1');
  assert.equal(kept.ratePercent, 5);
});

test('rule 2 — a commission typed with a French comma is accepted, three decimals and out of range still refused', () => {
  const { controller, store } = setup();
  const put = (commissionPercent) => { const r = res(); controller.updateSettings({ body: { commissionPercent } }, r); return r.statusCode; };
  assert.equal(put('1,5'), 200);
  assert.equal(store.config().commissionPercent, 1.5);
  assert.equal(put('1,555'), 422);
  assert.equal(put('101'), 422);
});

test('a support session may not test a connection with a typed key or address', () => {
  assert.equal(forbiddenReason('POST', '/meetch/test-connection', { apiKey: 'k' }), 'credentials');
  assert.equal(forbiddenReason('POST', '/meetch/test-connection', {}), null);
});
