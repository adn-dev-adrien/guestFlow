// specs/plugins/meetch-cancellation-insurance.md rules 5-6, 8-10, 12 — the guest price, the total percentage, the
// resolution ladder (fresh cache → live → stale cache → null) and the offer.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  guestPrice, totalPercent, workedExample, createInsuranceProcessor, resetPriceBreaker, CACHE_FRESH_MS,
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

const snap = (accommodationAmount) => ({ accommodationAmount });

test('rule 9 — premium + insured × margin points, to the cent, never rounded up', () => {
  assert.equal(guestPrice(50, 1000, 1.5), 65);
  assert.equal(guestPrice(17.5, 333, 1.5), 22.5); // 17.5 + 4.995 → 22.495 → 22.5 (cents)
  assert.equal(guestPrice(50, 1000, 0), 50);
  assert.equal(guestPrice(50, 1000, null), null);
  assert.equal(guestPrice(50, 1000, 21), null);
  assert.equal(guestPrice(-1, 1000, 1), null);
});

test('rules 5-6 — total percentage and the worked example for 1 000 €', () => {
  assert.equal(totalPercent(5, 1.5), 6.5);
  assert.equal(totalPercent(null, 1.5), null);
  assert.equal(totalPercent(5, null), null);
  assert.deepEqual(workedExample(5, 1.5), { accommodation: 1000, billed: 65, premium: 50, margin: 15 });
  assert.equal(workedExample(null, 1.5), null);
});

test('rule 9 — an insured amount of 0 gives 0 without any call', async () => {
  const { processor, calls } = setup();
  assert.deepEqual(await processor.priceLive(snap(0)), { cancellationInsurancePrice: 0, cancellationInsurancePremium: 0, cancellationInsuranceMarginVatRate: 20 });
  assert.equal(calls.length, 0);
});

test('rule 10 — live call, then the fresh cache serves, keyed by environment, product and amount in cents', async () => {
  const { processor, calls, model } = setup();
  assert.deepEqual(await processor.priceLive(snap(1000)), { cancellationInsurancePrice: 65, cancellationInsurancePremium: 50, cancellationInsuranceMarginVatRate: 20 });
  assert.deepEqual(calls, [{ productId: 'prod_1', amount: 1000 }]);
  assert.equal(model.getCachedPremium('preprod', 'prod_1', 100000).premium, 50);
  assert.deepEqual(await processor.priceLive(snap(1000)), { cancellationInsurancePrice: 65, cancellationInsurancePremium: 50, cancellationInsuranceMarginVatRate: 20 });
  assert.equal(calls.length, 1);
  assert.deepEqual(processor.priceSync(snap(1000)), { cancellationInsurancePrice: 65, cancellationInsurancePremium: 50, cancellationInsuranceMarginVatRate: 20 });
});

test('rule 10 — priceSync reads the cache only: a cold cache is null', () => {
  const { processor, calls } = setup();
  assert.equal(processor.priceSync(snap(1000)), null);
  assert.equal(calls.length, 0);
});

test('rule 10 — a stale cache serves when Meetch fails; an outage opens the 60 s breaker, a 4xx does not', async () => {
  const outage = Object.assign(new Error('down'), { status: 503 });
  const a = setup({}, { error: outage });
  a.model.storePremium('preprod', 'prod_1', 100000, 40, new Date(NOW.getTime() - CACHE_FRESH_MS - 1000).toISOString());
  assert.deepEqual(await a.processor.priceLive(snap(1000)), { cancellationInsurancePrice: 55, cancellationInsurancePremium: 40, cancellationInsuranceMarginVatRate: 20 });
  await a.processor.priceLive(snap(1000));
  assert.equal(a.calls.length, 1, 'breaker open: Meetch is not asked again');

  const b = setup({}, { error: Object.assign(new Error('refused'), { status: 422 }) });
  assert.equal(await b.processor.priceLive(snap(1000)), null);
  await b.processor.priceLive(snap(1000));
  assert.equal(b.calls.length, 2, 'a 4xx opens no breaker');
});

test('rule 3 — not ready without key, product, measured rate, margin or notice link', () => {
  assert.equal(setup().processor.isReady(), true);
  for (const missing of [{ apiKey: '' }, { productId: '' }, { ratePercent: null }, { marginPoints: null }, { documentsUrl: '' }]) {
    const { processor } = setup(missing);
    assert.equal(processor.isReady(), false, JSON.stringify(missing));
    assert.equal(processor.offer(), null);
  }
});

test('rule 12 — the offer is the total percentage and the notice link', () => {
  assert.deepEqual(setup().processor.offer(), { percent: 6.5, documentsUrl: 'https://meetch.example/notice.pdf' });
});
