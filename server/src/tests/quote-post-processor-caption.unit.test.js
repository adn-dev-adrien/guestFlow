// specs/payments/cancellation-insurance.md §6.2 — while a ready plugin prices the insurance, the fiche's tile reads
// what the stay is billed on, never the option's static tariff.
const test = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const quotePostProcessors = require('../domains/catalogue/utils/quotePostProcessors');

function declare(over = {}) {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  createContext('meetch', {}).quotePostProcessor({
    id: 'meetch', isReady: () => true, priceSync: () => null, priceLive: async () => null, ...over,
  });
}

test.afterEach(() => registry.reset());

test('a ready processor with an offer: the total percentage, French decimal', () => {
  declare({ offer: () => ({ percent: 6.5 }) });
  assert.equal(quotePostProcessors.insuranceCaption(), '6,5 % de l’hébergement');
});

test('a ready processor without an offer (Neat): the price is computed for the stay', () => {
  declare();
  assert.equal(quotePostProcessors.insuranceCaption(), 'Tarif calculé pour le séjour');
});

test('an unready processor or no live plugin: no caption, the static tariff shows', () => {
  declare({ isReady: () => false, offer: () => ({ percent: 6.5 }) });
  assert.equal(quotePostProcessors.insuranceCaption(), null);
  registry.reset();
  assert.equal(quotePostProcessors.insuranceCaption(), null);
});
