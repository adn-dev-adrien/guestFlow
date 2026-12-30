// specs/plugins/meetch-cancellation-insurance.md rules 5-6, 9-10, 12, 31-32 — the guest price, the commission read-out, the
// resolution ladder (fresh cache → live → stale cache → null) and the offer.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  commissionExample, createInsuranceProcessor, resetPriceBreaker, CACHE_FRESH_MS,
} = require('../pricing');
const { buildModel } = require('../subscriptionsModel');
const { freshMeetchDb, fakeMeetchSettings, silentLogger } = require('./meetchFixtures');

const NOW = new Date('2026-12-18T10:00:00Z'); // date-literal-ok: the clock injected into the processor.

function setup(cfg = {}, clientOpts = {}) {
  resetPriceBreaker();
  const db = freshMeetchDb();
  const model = buildModel(db);
  const calls = [];
  const buildClient = () => ({
    async computePricing(productId, amount) {
      calls.push({ productId, amount });
      if (clientOpts.error) throw clientOpts.error;
      return { price: clientOpts.price ?? 50, taxes: 0 };
    },
  });
  const processor = createInsuranceProcessor({
    settings: fakeMeetchSettings(cfg), cacheModel: () => model, buildClient, now: () => NOW, logger: silentLogger,
  });
  return { db, model, calls, processor };
}

const snap = (bookingAmount) => ({ bookingAmount, accommodationAmount: 1 });
const priced = (price) => ({ cancellationInsurancePrice: price, cancellationInsurancePremium: price, cancellationInsuranceMarginVatRate: 0 });

test('rule 32 — 1 000 € at 5,5 %: 55 paid by the guest, about 15,14 of commission at 30 %', () => {
  const cfg = { ratePercent: 5.5, rateTaxes: 4.54, commissionPercent: 30 };
  assert.deepEqual(commissionExample(cfg), { accommodation: 1000, billed: 55, commission: 15.14 });
  assert.equal(commissionExample({ ...cfg, commissionPercent: null }).commission, null);
  assert.equal(commissionExample({ ...cfg, rateTaxes: null }).commission, null);
  assert.equal(commissionExample({ ...cfg, ratePercent: null }), null);
});

test('rule 9 — an insured amount of 0 gives 0 without any call', async () => {
  const { processor, calls } = setup();
  assert.deepEqual(await processor.priceLive(snap(0)), priced(0));
  assert.equal(calls.length, 0);
});

test('rule 10 — live call, then the fresh cache serves, keyed by environment, product and amount in cents', async () => {
  const { processor, calls, model } = setup();
  assert.deepEqual(await processor.priceLive(snap(1000)), priced(50));
  assert.deepEqual(calls, [{ productId: 'prod_1', amount: 1000 }]);
  assert.equal(model.getCachedPremium('preprod', 'prod_1', 100000).premium, 50);
  assert.deepEqual(await processor.priceLive(snap(1000)), priced(50));
  assert.equal(calls.length, 1);
  assert.deepEqual(processor.priceSync(snap(1000)), priced(50));
});

test('rule 10 — priceSync reads the cache only: a cold cache takes the measured rate', () => {
  const { processor, calls } = setup();
  assert.deepEqual(processor.priceSync(snap(1000)), priced(50));
  assert.equal(calls.length, 0);
});

test('rule 10 — a stale cache serves when Meetch fails; an outage opens the 60 s breaker, a 4xx does not', async () => {
  const outage = Object.assign(new Error('down'), { status: 503 });
  const a = setup({}, { error: outage });
  a.model.storePremium('preprod', 'prod_1', 100000, 40, new Date(NOW.getTime() - CACHE_FRESH_MS - 1000).toISOString());
  assert.deepEqual(await a.processor.priceLive(snap(1000)), priced(40));
  await a.processor.priceLive(snap(1000));
  assert.equal(a.calls.length, 1, 'breaker open: Meetch is not asked again');

  const b = setup({}, { error: Object.assign(new Error('refused'), { status: 422 }) });
  assert.deepEqual(await b.processor.priceLive(snap(1000)), priced(50), 'the measured rate, never the static tariff');
  await b.processor.priceLive(snap(1000));
  assert.equal(b.calls.length, 2, 'a 4xx opens no breaker');
});

test('rule 3 — not ready without key, product, measured rate or notice link', () => {
  assert.equal(setup().processor.isReady(), true);
  for (const missing of [{ apiKey: '' }, { productId: '' }, { ratePercent: null }, { documentsUrl: '' }]) {
    const { processor } = setup(missing);
    assert.equal(processor.isReady(), false, JSON.stringify(missing));
    assert.equal(processor.offer(), null);
  }
});

test('rule 12 — the offer is Meetch\'s percentage and the notice link', () => {
  assert.deepEqual(setup().processor.offer(), { percent: 5, documentsUrl: 'https://meetch.example/notice.pdf' });
});
