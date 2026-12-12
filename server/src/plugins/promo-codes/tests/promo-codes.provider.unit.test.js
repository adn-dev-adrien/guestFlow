// specs/site/promo-codes.md rules 5-11, 19 — what the plugin answers a seller: judge, hold in the seller's transaction, confirm, release, the cap, the visitor's tries.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build, sample } = require('./fixtures');

const ask = (over = {}) => ({ kind: 'lodging', itemIds: [1], code: 'noel25', baseCents: 20000, ...over });

test('rule 6 — a typed code is judged now: percent, label, display label', () => {
  const { model, provider } = build();
  model.insert(sample());
  const answer = provider.judge(ask({ code: '  Noel25 ' }));
  assert.deepEqual(answer, {
    ok: true, code: 'NOEL25', mode: 'percent', value: 15, discountCents: 3000, label: 'Code NOEL25', displayLabel: 'Code NOEL25 (−15 %)',
  });
  assert.equal(provider.judge(ask({ lang: 'en' })).displayLabel, 'Code NOEL25 (−15%)');
});

test('rule 7 — an unknown, upcoming, ended, disabled or exhausted code is refused with its own sentence, in the page language', () => {
  const { model, provider, clock } = build();
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  model.insert(sample({ code: 'LATER', startsAt: '2026-12-20 09:00' }));
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  model.insert(sample({ code: 'PAST', endsAt: '2026-12-12 09:59' }));
  const off = model.insert(sample({ code: 'OFF' }));
  model.setDisabled(off, true);
  assert.equal(provider.judge(ask({ code: 'NOPE' })).code, 'PROMO_UNKNOWN');
  assert.equal(provider.judge(ask({ code: 'LATER' })).message, 'Ce code sera valable à partir du 20/12 à 9 h.');
  assert.equal(provider.judge(ask({ code: 'LATER', lang: 'en' })).message, 'This code will be valid from 20/12 at 9:00.');
  assert.equal(provider.judge(ask({ code: 'PAST' })).code, 'PROMO_ENDED');
  assert.equal(provider.judge(ask({ code: 'OFF' })).code, 'PROMO_UNAVAILABLE');
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  clock.today = '2026-12-20'; clock.nowTime = '09:00';
  assert.equal(provider.judge(ask({ code: 'LATER' })).ok, true, 'the window opens on the minute');
});

test('rule 7 — a code for stays is refused for another kind, or an item outside its selection, naming the product', () => {
  const { model, provider } = build();
  model.insert(sample({ code: 'ONLY1', targets: [{ kind: 'lodging', items: [1] }] }));
  assert.equal(provider.judge(ask({ code: 'ONLY1', itemIds: [1] })).ok, true);
  assert.equal(provider.judge(ask({ code: 'ONLY1', itemIds: [2] })).message, 'Ce code ne s’applique pas à ce logement.');
  assert.equal(provider.judge(ask({ code: 'ONLY1', itemIds: [1, 2] })).ok, false, 'a composed stay needs every property allowed');
  assert.equal(provider.judge(ask({ code: 'ONLY1', kind: 'voucher', itemIds: [9] })).message, 'Ce code ne s’applique pas à ce bon.');
  assert.equal(provider.judge(ask({ code: 'ONLY1', kind: 'session', itemIds: [9], lang: 'en' })).message, 'This code does not apply to this session.');
});

test('rule 2 — « all » covers an item created later; a selection loses a deleted item, and a kind left empty is lost', () => {
  const live = [{ id: 1, label: 'Gîte' }];
  const { model, provider, targets } = build({ targets: [{ kind: 'lodging', label: 'Séjours', items: () => live }] });
  model.insert(sample({ code: 'ALL' }));
  model.insert(sample({ code: 'SEL', targets: [{ kind: 'lodging', items: [1, 2] }] }));
  live.push({ id: 5, label: 'Nouveau' });
  assert.equal(provider.judge(ask({ code: 'ALL', itemIds: [5] })).ok, true);
  assert.equal(provider.judge(ask({ code: 'SEL', itemIds: [2] })).ok, false);
  assert.equal(provider.judge(ask({ code: 'SEL', itemIds: [1] })).ok, true);
  live.splice(0, 1);
  assert.equal(provider.judge(ask({ code: 'SEL', itemIds: [1] })).ok, false, 'the deleted property left the selection');
  assert.deepEqual(provider.activeKinds(), ['lodging'], 'ALL still covers the kind');
  assert.ok(targets.length === 1);
});

test('rule 9 — a use is held with the request and counts at once; the cap holds for the last use', () => {
  const { model, provider } = build();
  const id = model.insert(sample({ maxUses: 2 }));
  const first = provider.hold(ask({ ref: 'lodging:1', subject: { label: 'Devis 1' } }));
  assert.equal(first.ok, true);
  assert.equal(model.usedOf(id), 1);
  assert.equal(provider.hold(ask({ ref: 'lodging:2' })).ok, true);
  const third = provider.hold(ask({ ref: 'lodging:3' }));
  assert.equal(third.ok, false);
  assert.equal(third.code, 'PROMO_UNAVAILABLE');
  assert.equal(model.usedOf(id), 2, 'the refused hold took nothing');
  assert.equal(provider.judge(ask()).ok, false, 'the code is exhausted for the next visitor, held uses included');
});

test('rule 9 — release gives a held use back, confirm makes it real, a confirmed use is never released', () => {
  const { model, provider } = build();
  const id = model.insert(sample({ maxUses: 1 }));
  provider.hold(ask({ ref: 'lodging:1', subject: { label: 'Devis 1' } }));
  provider.release('lodging:1', 'refused');
  assert.equal(model.usedOf(id), 0);
  assert.equal(provider.hold(ask({ ref: 'lodging:2', subject: { label: 'Devis 2' } })).ok, true, 'the freed use is taken by another');
  provider.confirm('lodging:2', { label: 'Réservation 22412' });
  provider.release('lodging:2', 'deleted');
  assert.deepEqual(model.usesOf(id).map((u) => [u.ref, u.state, (u.subject || {}).label]), [['lodging:2', 'confirmed', 'Réservation 22412'], ['lodging:1', 'released', 'Devis 1']]);
  provider.confirm('lodging:unknown');
  provider.release('lodging:unknown');
});

test('rule 9 — the same ref is held once at a time (a replaced request releases first)', () => {
  const { model, provider } = build();
  model.insert(sample());
  provider.hold(ask({ ref: 'lodging:1' }));
  assert.throws(() => provider.hold(ask({ ref: 'lodging:1' })), /UNIQUE/);
  provider.release('lodging:1', 'replaced');
  assert.equal(provider.hold(ask({ ref: 'lodging:1' })).ok, true);
});

test('rule 8 — an amount above the base is capped: the purchase is free and the use is held with the capped discount', () => {
  const { model, provider } = build();
  model.insert(sample({ mode: 'amount', value: 500 }));
  const answer = provider.hold(ask({ ref: 'lodging:1', baseCents: 12000 }));
  assert.equal(answer.discountCents, 12000);
  assert.equal(model.usesOf(1)[0].discountCents, 12000);
});

test('rule 11 — ten refused codes in ten minutes stop that visitor, for the field only; others and later minutes are untouched', () => {
  const { model, provider, tick } = build();
  model.insert(sample());
  const visitor = { ip: '203.0.113.9' };
  for (let i = 0; i < 10; i += 1) assert.equal(provider.judge(ask({ code: `BAD${i}`, visitor })).code, 'PROMO_UNKNOWN');
  const blocked = provider.judge(ask({ visitor }));
  assert.equal(blocked.code, 'PROMO_TOO_MANY_TRIES');
  assert.equal(blocked.status, 429);
  assert.equal(provider.judge(ask({ visitor: { ip: '203.0.113.10' } })).ok, true, 'another visitor');
  assert.equal(provider.judge(ask({ visitor: {} })).ok, true, 'a call with no visitor address is never limited');
  tick(10 * 60 * 1000 + 1);
  assert.equal(provider.judge(ask({ visitor })).ok, true, 'ten minutes later');
});

test('rule 10 — the active kinds are those an active code covers now', () => {
  const targets = [
    { kind: 'lodging', label: 'Séjours', items: () => [{ id: 1, label: 'Gîte' }] },
    { kind: 'voucher', label: 'Bons', items: () => [{ id: 7, label: 'Bain' }] },
    { kind: 'session', label: 'Séances', items: () => [{ id: 3, label: 'Bain nordique' }] },
  ];
  const { model, provider, clock } = build({ targets });
  assert.deepEqual(provider.activeKinds(), []);
  model.insert(sample({ code: 'A', targets: [{ kind: 'lodging', items: 'all' }, { kind: 'voucher', items: [7] }] }));
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  model.insert(sample({ code: 'B', startsAt: '2026-12-20 00:00', targets: [{ kind: 'session', items: 'all' }] }));
  assert.deepEqual(provider.activeKinds().sort(), ['lodging', 'voucher']);
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  clock.today = '2026-12-21';
  assert.deepEqual(provider.activeKinds().sort(), ['lodging', 'session', 'voucher']);
  model.setDisabled(model.findByCode('A').id, true);
  assert.deepEqual(provider.activeKinds(), ['session']);
});
