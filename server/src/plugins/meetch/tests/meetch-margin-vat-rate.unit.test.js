// specs/plugins/meetch-cancellation-insurance.md rule 30, root rule specs/payments/cancellation-insurance.md rule 36 (loop dec3 insurance-8) — the « TVA de la marge » setting of the Meetch plugin: 20 % until changed, validated at the
// boundary, and sent to the core with the premium so the line is cut in two for the VAT.
const test = require('node:test');
const assert = require('node:assert/strict');

const { createMeetchController } = require('../controller');
const { createSettingsStore } = require('../settingsStore');
const { createInsuranceProcessor, resetPriceBreaker } = require('../pricing');
const { buildModel } = require('../subscriptionsModel');
const { freshMeetchDb, fakeMeetchSettings, silentLogger } = require('./meetchFixtures');

const res = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});

function controllerOver(initial = {}) {
  const map = new Map(Object.entries(initial));
  const store = createSettingsStore({ settings: { get: (k) => map.get(k) || '', set: (k, v) => map.set(k, v) } });
  return { store, controller: createMeetchController({ db: freshMeetchDb(), settingsModel: store, model: buildModel(freshMeetchDb()), logger: silentLogger }) };
}

test('rule 36 — the margin VAT rate is 20 % until the operator sets another, and the card says so', () => {
  const { store, controller } = controllerOver();
  assert.equal(store.config().marginVatRate, 20);
  const out = res();
  controller.getSettings({}, out);
  assert.equal(out.body.marginVatRate, 20);
});

test('rule 36 — a French comma and a decimal rate are accepted, a rate out of 0-99,99 is refused (422)', async () => {
  const { store, controller } = controllerOver();
  const ok = res();
  await controller.updateSettings({ body: { marginVatRate: '5,5' } }, ok);
  assert.equal(ok.statusCode, 200);
  assert.equal(store.config().marginVatRate, 5.5);
  for (const bad of ['', 'abc', 100, -1, 10.123, null]) {
    const refused = res();
    await controller.updateSettings({ body: { marginVatRate: bad } }, refused);
    assert.equal(refused.statusCode, 422, String(bad));
    assert.equal(refused.body.field, 'marginVatRate');
  }
  assert.equal(store.config().marginVatRate, 5.5, 'a refusal changes nothing');
});

test('rule 36 — the processor sends the premium and the margin VAT rate with the price; a 0 insured amount sends a 0 premium', async () => {
  resetPriceBreaker();
  const model = buildModel(freshMeetchDb());
  model.storePremium('preprod', 'prod_1', 100000, 50, new Date().toISOString());
  const processor = createInsuranceProcessor({
    settings: fakeMeetchSettings({ marginVatRate: 10 }), cacheModel: () => model, buildClient: () => ({}), logger: silentLogger,
  });
  assert.deepEqual(processor.priceSync({ accommodationAmount: 1000 }), {
    cancellationInsurancePrice: 65, cancellationInsurancePremium: 50, cancellationInsuranceMarginVatRate: 10,
  });
  assert.equal(processor.priceSync({ accommodationAmount: 0 }).cancellationInsurancePremium, 0);
});
