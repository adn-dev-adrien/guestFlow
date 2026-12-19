// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 3 — a use given back and confirmed late is counted again only while `maxUses` allows it:
// a code never serves more than its limit, and the seller is told when its use is gone.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build, sample } = require('./fixtures');

const ask = (over = {}) => ({ kind: 'lodging', itemIds: [1], code: 'NOEL25', baseCents: 20000, ...over });

test('rule 3 — a released use confirmed late takes the last use again when nobody took it meanwhile', () => {
  const { model, provider } = build();
  const id = model.insert(sample({ maxUses: 1 }));
  provider.hold(ask({ ref: 'lodging:1' }));
  provider.release('lodging:1');
  assert.equal(provider.confirm('lodging:1', { label: 'Réservation 5' }), 'counted');
  assert.equal(model.usedOf(id), 1);
});

test('rule 3 — a code at its limit is not served twice: the late confirmation is told the use is gone', () => {
  const { model, provider } = build();
  const id = model.insert(sample({ maxUses: 1 }));
  provider.hold(ask({ ref: 'lodging:1' }));
  provider.release('lodging:1');
  assert.equal(provider.hold(ask({ ref: 'lodging:2' })).ok, true, 'the freed use goes to another visitor');
  assert.equal(provider.confirm('lodging:1', { label: 'Réservation 5' }), 'gone');
  assert.equal(model.usedOf(id), 1, 'never above maxUses');
  assert.equal(model.usesOf(id).find((use) => use.ref === 'lodging:1').state, 'released');
});

test('rule 3 — a confirmed use stays counted, and a ref with no use at all is no use', () => {
  const { model, provider } = build();
  model.insert(sample({ maxUses: 1 }));
  provider.hold(ask({ ref: 'lodging:1' }));
  assert.equal(provider.confirm('lodging:1'), 'counted');
  assert.equal(provider.confirm('lodging:1'), 'counted');
  assert.equal(provider.confirm('lodging:404'), undefined);
});

test('rule 3 — a quote about to be paid asks for its use back: taken again from now while the code allows it, gone once the limit is reached', () => {
  const { model, provider, tick } = build();
  const id = model.insert(sample({ maxUses: 1 }));
  provider.hold(ask({ ref: 'lodging:1' }));
  provider.release('lodging:1');
  const before = model.usesOf(id)[0].at;
  tick(5000);
  assert.equal(provider.reclaim('lodging:1'), 'held');
  const use = model.usesOf(id)[0];
  assert.deepEqual([use.state, use.releasedBy, use.settledAt], ['held', null, null]);
  assert.ok(use.at >= before, 'the 72 h start again from the moment it is taken back');
  assert.equal(provider.reclaim('lodging:1'), 'held', 'already held: nothing moves');
  provider.release('lodging:1');
  provider.hold(ask({ ref: 'lodging:2' }));
  assert.equal(provider.reclaim('lodging:1'), 'gone');
  assert.equal(model.usedOf(id), 1);
  assert.equal(provider.reclaim('lodging:404'), undefined);
});
