// specs/site/promo-codes.md rule 19 (SDK 2.78.0) — the generic seam: sellers declare what can be discounted, one plugin judges, the core module relays and says
// `{ none: true }` when nobody judges. Neither side names the other.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const promoCodes = require('../domains/pricing/utils/promoCodes');
const { SDK_VERSION } = require('../plugins/sdk/version');

const reset = () => {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
};
const provider = (calls = []) => ({
  judge: (args) => { calls.push(['judge', args]); return { ok: true, discountCents: 100 }; },
  hold: (args) => { calls.push(['hold', args]); return { ok: true, discountCents: 100 }; },
  confirm: (ref, subject) => calls.push(['confirm', ref, subject]),
  release: (ref, reason) => calls.push(['release', ref, reason]),
  activeKinds: () => ['lodging', 'ghost'],
});

test('the SDK is at 2.78.0 or later', () => {
  const [major, minor] = SDK_VERSION.split('.').map(Number);
  assert.ok(major > 2 || (major === 2 && minor >= 78));
});

test('a seller declares its target: a kind, a label, a live items() — a wrong declaration is refused, a kind has one seller', () => {
  reset();
  const ctx = createContext('shop', {});
  assert.throws(() => ctx.promoTarget({ kind: 'Bad Kind', label: 'x', items: () => [] }), /needs a kind/);
  assert.throws(() => ctx.promoTarget({ kind: 'room', label: ' ', items: () => [] }), /needs a label/);
  assert.throws(() => ctx.promoTarget({ kind: 'room', label: 'Chambres' }), /needs an items function/);
  ctx.promoTarget({ kind: 'room', label: 'Chambres', items: () => [{ id: 1, label: 'Bleue' }] });
  assert.throws(() => ctx.promoTarget({ kind: 'room', label: 'Chambres', items: () => [] }), /already declared/);
  assert.throws(() => createContext('other', {}).promoTarget({ kind: 'room', label: 'Chambres', items: () => [] }), /already declared by shop/);
  assert.deepEqual(promoCodes.declaredTargets().map((t) => [t.kind, t.label, t.pluginId]), [['room', 'Chambres', 'shop']]);
  assert.deepEqual(promoCodes.declaredTargets()[0].items(), [{ id: 1, label: 'Bleue' }]);
});

test('one plugin judges the codes, with its five calls; a second one is refused', () => {
  reset();
  const ctx = createContext('promo', {});
  ['judge', 'hold', 'confirm', 'release', 'activeKinds'].forEach((member) => {
    assert.throws(() => ctx.promoCodes({ ...provider(), [member]: undefined }), new RegExp(`lack "${member}"`));
  });
  ctx.promoCodes(provider());
  assert.throws(() => createContext('twin', {}).promoCodes(provider()), /already declared by promo/);
});

test('the core module relays the sellers\' calls to the live provider and lists the active kinds the sellers declared', () => {
  reset();
  const calls = [];
  createContext('promo', {}).promoCodes(provider(calls));
  createContext('shop', {}).promoTarget({ kind: 'lodging', label: 'Séjours', items: () => [] });
  assert.equal(promoCodes.judge({ kind: 'lodging', code: 'X' }).ok, true);
  assert.equal(promoCodes.hold({ kind: 'lodging', code: 'X', ref: 'lodging:1' }).ok, true);
  promoCodes.confirm('lodging:1', { label: 'Réservation 5' });
  promoCodes.release('lodging:1', 'refused');
  assert.deepEqual(calls.map((c) => c[0]), ['judge', 'hold', 'confirm', 'release']);
  assert.deepEqual(promoCodes.targets(), ['lodging'], 'a kind no live seller declares is not offered');
});

test('with no provider live, judge and hold answer { none: true }, confirm and release do nothing, no kind is offered', () => {
  reset();
  createContext('shop', {}).promoTarget({ kind: 'lodging', label: 'Séjours', items: () => [] });
  assert.deepEqual(promoCodes.judge({ kind: 'lodging', code: 'X' }), { none: true });
  assert.deepEqual(promoCodes.hold({ kind: 'lodging', code: 'X', ref: 'a' }), { none: true });
  promoCodes.confirm('a');
  promoCodes.release('a', 'x');
  assert.deepEqual(promoCodes.targets(), []);
  reset();
  createContext('promo', {}).promoCodes(provider());
  registry.configure({ isActive: (id) => id !== 'promo', allows: () => true });
  assert.deepEqual(promoCodes.judge({ kind: 'lodging', code: 'X' }), { none: true }, 'the plugin switched off judges nothing');
});

test('a seller whose plugin is switched off declares nothing', () => {
  reset();
  createContext('shop', {}).promoTarget({ kind: 'lodging', label: 'Séjours', items: () => [] });
  registry.configure({ isActive: (id) => id !== 'shop', allows: () => true });
  assert.deepEqual(promoCodes.declaredTargets(), []);
});
