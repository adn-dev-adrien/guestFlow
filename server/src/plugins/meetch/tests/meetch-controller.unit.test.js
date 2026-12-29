/**
 * specs/plugins/meetch-cancellation-insurance.md rules 2, 4-6, 19-22 — the settings card endpoints, the connection test,
 * the product choice (measured rate), the fiche block and its two actions.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { createMeetchController } = require('../controller');
const { createSettingsStore } = require('../settingsStore');
const { buildModel } = require('../subscriptionsModel');
const { freshMeetchDb, insertReservation, fakeMeetchClientFactory, silentLogger } = require('./meetchFixtures');

const NOW = new Date('2027-06-01T10:00:00Z'); // date-literal-ok: the clock injected into the controller.

function memorySettings(initial = {}) {
  const map = new Map(Object.entries(initial));
  return createSettingsStore({ settings: { get: (k) => map.get(k) || '', set: (k, v) => map.set(k, v) } });
}

const res = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});

function setup({ settings = {}, clientFactory = fakeMeetchClientFactory(), products = [{ id: 'prod_1', title: 'Premium', insurer: 'Acme', policyNumber: 'POL-1' }] } = {}) {
  const db = freshMeetchDb();
  const store = memorySettings(settings);
  const model = buildModel(db);
  const buildClient = (cfg) => ({ ...clientFactory(cfg), async listProducts() { return products; } });
  const controller = createMeetchController({
    db, settingsModel: store, model, buildClient, now: () => NOW, logger: silentLogger,
  });
  return { db, store, model, controller, clientFactory };
}

const CONFIGURED = {
  environment: 'preprod', apiKey: 'secret-key', productId: 'prod_1', productLabel: 'Premium',
  meetchRatePercent: '5', meetchRateCheckedAt: '2027-05-01T00:00:00.000Z', meetchRateTaxes: '4.54', commissionPercent: '30', documentsUrl: 'https://meetch.example/n.pdf', // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
};

test('rules 2, 6 — GET returns the server\'s rate and commission example, never the key', () => {
  const { controller } = setup({ settings: CONFIGURED });
  const r = res();
  controller.getSettings({}, r);
  assert.equal(r.body.meetchRatePercent, 5);
  assert.deepEqual(r.body.example, { accommodation: 1000, billed: 50, commission: 13.64 });
  assert.equal(r.body.hasApiKey, true);
  assert.equal(r.body.ready, true);
  assert.equal(JSON.stringify(r.body).includes('secret-key'), false);
});

test('rule 2 — PUT validates every field; the commission is 0-100 with at most 2 decimals', () => {
  const { controller, store } = setup();
  const put = (body) => { const r = res(); controller.updateSettings({ body }, r); return r; };
  for (const [body, field] of [
    [{ commissionPercent: 101 }, 'commissionPercent'], [{ commissionPercent: -1 }, 'commissionPercent'], [{ commissionPercent: 1.234 }, 'commissionPercent'],
    [{ commissionPercent: 'abc' }, 'commissionPercent'], [{ commissionPercent: {} }, 'commissionPercent'],
    [{ environment: 'sandbox' }, 'environment'], [{ apiKey: { a: 1 } }, 'apiKey'],
    [{ documentsUrl: 'http://insecure.example/n.pdf' }, 'documentsUrl'], [{ productionApiBase: 'ftp://x' }, 'productionApiBase'],
    [{ environment: 'production' }, 'productionApiBase'],
  ]) {
    const r = put(body);
    assert.equal(r.statusCode, 422, JSON.stringify(body));
    assert.equal(r.body.code, 'VALIDATION_FAILED');
    assert.equal(r.body.field, field);
  }
  assert.equal(put({ commissionPercent: 0 }).statusCode, 200);
  assert.equal(put({ commissionPercent: '27,5', apiKey: ' k ', documentsUrl: 'https://m.example/n.pdf' }).statusCode, 200);
  assert.equal(store.config().commissionPercent, 27.5);
  assert.equal(store.config().apiKey, 'k');
  assert.equal(put({ commissionPercent: '' }).statusCode, 200);
  assert.equal(store.config().commissionPercent, null);
  const prod = put({ environment: 'production', productionApiBase: 'https://api.example/v1/' });
  assert.equal(prod.statusCode, 200);
  assert.equal(store.config().productionApiBase, 'https://api.example/v1');
});

test('rule 4 — test connection lists the products; 401/403 and outages get the plain messages', async () => {
  const ok = setup({ settings: { apiKey: 'k' } });
  const r = res();
  await ok.controller.testConnection({ body: {} }, r);
  assert.equal(r.body.ok, true);
  assert.deepEqual(r.body.products.map((p) => p.id), ['prod_1']);

  for (const [status, message, code] of [[401, 'Clé refusée par Meetch.', 422], [403, 'Clé refusée par Meetch.', 422], [503, 'Meetch ne répond pas.', 502], [undefined, 'Meetch ne répond pas.', 502]]) {
    const bad = setup({ settings: { apiKey: 'k' } });
    bad.controller = createMeetchController({
      db: bad.db, settingsModel: bad.store, model: bad.model, logger: silentLogger,
      buildClient: () => ({ async listProducts() { throw Object.assign(new Error('x'), { status }); } }),
    });
    const rr = res();
    await bad.controller.testConnection({ body: {} }, rr);
    assert.equal(rr.statusCode, code);
    assert.equal(rr.body.message, message);
  }
  const none = setup({ settings: { apiKey: 'k' }, products: [] });
  const rn = res();
  await none.controller.testConnection({ body: {} }, rn);
  assert.equal(rn.body.message, 'Aucun produit sur ce compte Meetch.');
});

test('rule 4 — a typed key wins over the stored one', async () => {
  const seen = [];
  const { db, store, model } = setup({ settings: { apiKey: 'stored' } });
  const controller = createMeetchController({
    db, settingsModel: store, model, logger: silentLogger,
    buildClient: (cfg) => { seen.push(cfg.apiKey); return { async listProducts() { return []; } }; },
  });
  await controller.testConnection({ body: { apiKey: 'typed' } }, res());
  assert.deepEqual(seen, ['typed']);
});

test('rule 5 — picking a product measures the rate on 1 000 € (price / 10), and refuses an unknown product', async () => {
  const { controller, store, clientFactory } = setup({ settings: { apiKey: 'k', documentsUrl: 'https://m.example/n.pdf' }, clientFactory: fakeMeetchClientFactory({ premium: 52.5 }) });
  const bad = res();
  await controller.selectProduct({ body: { productId: 'nope' } }, bad);
  assert.equal(bad.statusCode, 422);
  const r = res();
  await controller.selectProduct({ body: { productId: 'prod_1' } }, r);
  assert.deepEqual(clientFactory.calls.computePricing, [{ productId: 'prod_1', amount: 1000 }]);
  assert.equal(store.config().ratePercent, 5.25);
  assert.equal(store.config().productLabel, 'Premium');
  assert.equal(r.body.meetchRatePercent, 5.25);
  assert.equal(r.body.ready, true);
});

test('rule 5 — a test connection with a selected product refreshes the measured rate', async () => {
  const { controller, store } = setup({ settings: { ...CONFIGURED, meetchRatePercent: '3' }, clientFactory: fakeMeetchClientFactory({ premium: 60 }) });
  await controller.testConnection({ body: {} }, res());
  assert.equal(store.config().ratePercent, 6);
});

function activeJob(db, model, extra = {}) {
  const id = insertReservation(db);
  model.enqueue(id, 'preprod');
  const job = model.getByReservationId(id, 'preprod');
  model.markActive(job.id, {
    reference: 'MT1', insuredAmount: 300, premiumAmount: 15, billedAmount: 15, startDate: '2027-07-01', endDate: '2027-07-04', ...extra, // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  });
  return { id, job };
}

test('rule 22 — the fiche block carries the figures; rules 19-20 — its warnings', () => {
  const { db, model, controller } = setup({ settings: CONFIGURED });
  const { id, job } = activeJob(db, model);
  const reservation = () => db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id);
  let block = controller.buildFicheBlock(reservation());
  assert.deepEqual([block.status, block.reference, block.premiumAmount, block.billedAmount, block.totalPercent, block.warning],
    ['active', 'MT1', 15, 15, 5, null]);

  db.prepare('UPDATE meetch_subscriptions SET insuredAmount = 500 WHERE id = ?').run(job.id);
  block = controller.buildFicheBlock(reservation());
  assert.equal(block.warning, 'amount_changed');
  assert.equal(block.currentInsuredAmount, 300);

  db.prepare("UPDATE meetch_subscriptions SET insuredAmount = 300, errorKind = 'dates', lastError = 'x' WHERE id = ?").run(job.id);
  assert.equal(controller.buildFicheBlock(reservation()).warning, 'dates_not_sent');

  db.prepare('UPDATE meetch_subscriptions SET errorKind = NULL WHERE id = ?').run(job.id);
  db.prepare('DELETE FROM reservation_options WHERE reservationId = ?').run(id);
  assert.equal(controller.buildFicheBlock(reservation()).warning, 'line_removed_active');
});

test('rule 22 — no insurance line: no block; a platform stay: no block', () => {
  const { db, controller } = setup({ settings: CONFIGURED });
  const id = insertReservation(db, { insured: false });
  assert.equal(controller.buildFicheBlock(db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id)), null);
  const platform = insertReservation(db, { platform: 'booking' });
  assert.equal(controller.buildFicheBlock(db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(platform)), null);
});

test('rule 21 — cancelling at Meetch: DELETE, job cancelled; refused on a locked fiche and on a job that is not active', async () => {
  const { db, model, controller, clientFactory } = setup({ settings: CONFIGURED });
  const { id, job } = activeJob(db, model);
  const r = res();
  await controller.cancel({ params: { id: String(id) } }, r);
  assert.deepEqual(clientFactory.calls.cancelSubscription, ['MT1']);
  assert.equal(r.body.meetch.status, 'cancelled');
  const again = res();
  await controller.cancel({ params: { id: String(id) } }, again);
  assert.equal(again.statusCode, 409);
  assert.equal(job.id, model.getByReservationId(id, 'preprod').id);

  const locked = activeJob(db, model);
  db.prepare("UPDATE reservations SET startDate = '2027-05-30' WHERE id = ?").run(locked.id); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  const rl = res();
  await controller.cancel({ params: { id: String(locked.id) } }, rl);
  assert.equal(rl.statusCode, 409);
  assert.equal(clientFactory.calls.cancelSubscription.length, 1);
});

test('rule 21 — retry: 404 without job, 409 on an active or locked one, and a refused job is retried', async () => {
  const { db, model, controller, clientFactory } = setup({ settings: CONFIGURED });
  const none = res();
  await controller.retry({ params: { id: '999' } }, none);
  assert.equal(none.statusCode, 404);
  const { id } = activeJob(db, model);
  const active = res();
  await controller.retry({ params: { id: String(id) } }, active);
  assert.equal(active.statusCode, 409);

  const failedId = insertReservation(db);
  model.enqueue(failedId, 'preprod');
  const failed = model.getByReservationId(failedId, 'preprod');
  model.markFailedAttempt(failed.id, { error: 'Montant refusé', errorKind: 'refused', nowMs: NOW.getTime() });
  const r = res();
  await controller.retry({ params: { id: String(failedId) } }, r);
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.meetch.status, 'active');
  assert.equal(clientFactory.calls.createSubscription.length, 1);

  const lockedId = insertReservation(db, { startDate: '2027-05-30', endDate: '2027-06-03' }); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  model.enqueue(lockedId, 'preprod');
  const rl = res();
  await controller.retry({ params: { id: String(lockedId) } }, rl);
  assert.equal(rl.statusCode, 409);
});
