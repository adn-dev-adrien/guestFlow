// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rules 1-2 — a held use is given back by hand with who did it; a confirmed one is refused;
// the 72 h of a quote nobody pays is the seller's `stillHeld`, asked with the moment the use was taken.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build, sample } = require('./fixtures');
const { createController } = require('../controller');

function setup(targets) {
  const env = build(targets ? { targets } : {});
  const controller = createController({ model: env.model, clock: () => ({ ...env.clock }), declared: () => env.targets });
  const call = (name, req) => {
    const out = { status: 200, body: null };
    const res = { status(code) { out.status = code; return res; }, json(payload) { out.body = payload; return res; } };
    controller[name](req, res);
    return out;
  };
  return { ...env, call };
}

const ask = (ref) => ({ kind: 'lodging', itemIds: [1], code: 'NOEL25', baseCents: 20000, ref });

test('rule 2 — « Libérer » gives a held use back and writes who did it; the code is available again', () => {
  const { model, provider, call } = setup();
  const id = model.insert(sample({ maxUses: 1 }));
  provider.hold(ask('lodging:1'));
  const use = model.usesOf(id)[0];
  const done = call('releaseUse', { params: { id: String(id), useId: String(use.id) }, user: { id: 7 } });
  assert.equal(done.status, 200);
  assert.deepEqual([model.usedOf(id), model.usesOf(id)[0].state, model.usesOf(id)[0].releasedBy], [0, 'released', 'user:7']);
  assert.equal(provider.judge({ kind: 'lodging', itemIds: [1], code: 'NOEL25', baseCents: 20000 }).ok, true);
});

test('rule 2 — a use already confirmed by a stay, an unknown use and an unknown code are refused', () => {
  const { model, provider, call } = setup();
  const id = model.insert(sample());
  provider.hold(ask('lodging:1'));
  provider.confirm('lodging:1');
  const use = model.usesOf(id)[0];
  const refused = call('releaseUse', { params: { id: String(id), useId: String(use.id) }, user: { id: 7 } });
  assert.deepEqual([refused.status, refused.body.code], [409, 'PROMO_USE_NOT_HELD']);
  assert.equal(model.usesOf(id)[0].state, 'confirmed');
  assert.equal(call('releaseUse', { params: { id: String(id), useId: '999' }, user: { id: 7 } }).status, 404);
  assert.equal(call('releaseUse', { params: { id: '999', useId: String(use.id) }, user: { id: 7 } }).status, 404);
});

test('rule 1 — the seller is asked, with the moment the use was taken, whether it still holds it', () => {
  const asked = [];
  const { model, provider } = setup([{
    kind: 'lodging', label: 'Séjours', items: () => [{ id: 1, label: 'Gîte' }], stillHeld: (ref, heldAt) => { asked.push([ref, typeof heldAt]); return false; },
  }]);
  const id = model.insert(sample());
  provider.hold(ask('lodging:1'));
  provider.reconcile();
  assert.deepEqual(asked, [['lodging:1', 'string']]);
  assert.equal(model.usedOf(id), 0);
});
