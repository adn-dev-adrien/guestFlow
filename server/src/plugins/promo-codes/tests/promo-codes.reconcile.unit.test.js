// specs/site/promo-codes.md rules 4, 9, 11, 19 — a held use whose sale is gone is given back before the codes are counted (the seller's `stillHeld`), a use given back
// then paid late is counted again, a code that ever sold stays frozen, and a purchase with nothing to discount is refused rather than judged `ok` for 0 €.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build, sample } = require('./fixtures');
const rules = require('../rules');

const ask = (over = {}) => ({ kind: 'lodging', itemIds: [1], code: 'NOEL25', baseCents: 20000, ...over });

function buildWithSales() {
  const alive = new Set();
  const targets = [{
    kind: 'lodging', label: 'Séjours', items: () => [{ id: 1, label: 'Gîte' }], stillHeld: (ref) => alive.has(ref),
  }];
  return { ...build({ targets }), alive };
}

test('rule 9 — a held use whose sale is gone (a lapsed devis) is given back before the cap is judged', () => {
  const { model, provider, alive } = buildWithSales();
  const id = model.insert(sample({ maxUses: 1 }));
  alive.add('lodging:1');
  assert.equal(provider.hold(ask({ ref: 'lodging:1' })).ok, true);
  assert.equal(provider.judge(ask()).code, 'PROMO_UNAVAILABLE', 'the only use is held by a live devis');
  alive.delete('lodging:1');
  assert.equal(provider.judge(ask()).ok, true, 'the devis lapsed: its use is back');
  assert.equal(model.usedOf(id), 0);
  assert.equal(model.usesOf(id)[0].state, 'released');
});

test('rule 9 — the held uses are checked for the public catalogue too, and a seller that cannot say keeps its use', () => {
  const { model, provider, alive } = buildWithSales();
  model.insert(sample({ maxUses: 1 }));
  alive.add('lodging:1');
  provider.hold(ask({ ref: 'lodging:1' }));
  assert.deepEqual(provider.activeKinds(), []);
  alive.delete('lodging:1');
  assert.deepEqual(provider.activeKinds(), ['lodging']);

  const silent = build();
  const silentId = silent.model.insert(sample());
  silent.provider.hold(ask({ ref: 'lodging:9' }));
  silent.provider.reconcile();
  assert.equal(silent.model.usedOf(silentId), 1, 'no stillHeld: the use stays held');
});

test('rule 9 — a use given back then converted late is counted again, confirmed, with its original discount', () => {
  const { model, provider, alive } = buildWithSales();
  const id = model.insert(sample());
  alive.add('lodging:1');
  provider.hold(ask({ ref: 'lodging:1' }));
  alive.delete('lodging:1');
  provider.reconcile();
  assert.equal(model.usedOf(id), 0);
  provider.confirm('lodging:1', { label: 'Réservation 22412' });
  const [use] = model.usesOf(id);
  assert.equal(model.usesOf(id).length, 1, 'the same row, not a second one');
  assert.equal(use.state, 'confirmed');
  assert.equal(use.discountCents, 3000);
  assert.equal(use.subject.label, 'Réservation 22412');
  assert.equal(model.usedOf(id), 1);
});

test('rule 11 — a purchase with nothing to discount is refused like a code that does not cover it, and holds nothing', () => {
  const { model, provider } = build();
  const id = model.insert(sample());
  const answer = provider.hold(ask({ baseCents: 0, ref: 'lodging:2' }));
  assert.equal(answer.ok, false);
  assert.equal(answer.code, 'PROMO_NOT_FOR_PRODUCT');
  assert.equal(answer.message, 'Ce code ne s’applique pas à ce logement.');
  assert.equal(model.usedOf(id), 0);
});

test('rule 4 — a code that ever sold stays frozen, even once every use was given back', () => {
  const { model, provider } = build();
  const id = model.insert(sample());
  provider.hold(ask({ ref: 'lodging:3' }));
  provider.release('lodging:3');
  const existing = model.find(id);
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  const clock = { today: '2026-12-12', nowTime: '10:00' };
  const body = {
    code: 'NOEL30', mode: 'percent', value: 15, startsAt: existing.startsAt, endsAt: existing.endsAt, maxUses: null, note: '', targets: existing.targets,
  };
  const checked = rules.validateCode(body, {
    clock, existing, uses: model.usedOf(id), everUsed: model.everUsed(id),
  });
  assert.equal(checked.ok, false);
  assert.deepEqual(checked.errors.map((e) => e.field), ['code']);
});
