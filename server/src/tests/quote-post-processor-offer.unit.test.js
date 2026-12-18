// specs/plugins/plugins-phase-3b-neat.md rule 1 (optional `offer()`) — the core reads a ready processor's offer, and
// never lets a failing or malformed one move the public block.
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

test('a ready processor\'s offer is passed on', () => {
  declare({ offer: () => ({ percent: 6.5, documentsUrl: 'https://m.example/n.pdf' }) });
  assert.deepEqual(quotePostProcessors.insuranceOffer(), { percent: 6.5, documentsUrl: 'https://m.example/n.pdf' });
});

test('no offer() (Neat), an unready processor, a null, a malformed or a throwing offer: null', () => {
  declare();
  assert.equal(quotePostProcessors.insuranceOffer(), null);
  declare({ isReady: () => false, offer: () => ({ percent: 6.5 }) });
  assert.equal(quotePostProcessors.insuranceOffer(), null);
  declare({ offer: () => null });
  assert.equal(quotePostProcessors.insuranceOffer(), null);
  declare({ offer: () => ({ percent: 'x' }) });
  assert.equal(quotePostProcessors.insuranceOffer(), null);
  declare({ offer: () => ({ percent: -1 }) });
  assert.equal(quotePostProcessors.insuranceOffer(), null);
  declare({ offer: () => { throw new Error('boom'); } });
  assert.equal(quotePostProcessors.insuranceOffer(), null);
});

test('an offer without a notice link carries documentsUrl null', () => {
  declare({ offer: () => ({ percent: 4 }) });
  assert.deepEqual(quotePostProcessors.insuranceOffer(), { percent: 4, documentsUrl: null });
});

test('no live plugin: no offer', () => {
  registry.reset();
  assert.equal(quotePostProcessors.insuranceOffer(), null);
});
