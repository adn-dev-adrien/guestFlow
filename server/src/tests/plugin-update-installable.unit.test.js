/**
 * specs/plugins/plugin-updates-signalled.md rules 1, 8 — a view says whether its update counts, and its state never says « Mise à jour ».
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { createController } = require('../plugins/hostSupport/pluginsController');
const { fakeRes } = require('./fakeRes');

const manifest = (version) => ({
  id: 'probe-up', name: 'Sonde', version, description: 'd', icon: 'extension', surfaces: ['Une page'],
  requires: [], guestflow: '>=3.9.0', sdk: '^2.0.0', changelog: { [version]: ['x'] },
});

async function probe({ offered = manifest('1.1.0'), allowed = true, incompatible = {} } = {}) {
  const row = { id: 'probe-up', enabled: 1, version: '1.0.0', source: 'bundled', manifest: manifest('1.0.0') };
  const model = {
    list: () => [row], get: (id) => (id === row.id ? row : null),
    countOpenPaymentLinks: () => 0, countPendingDeactivations: () => 0, countOnlyRoleUsers: () => 0,
  };
  const host = {
    mode: () => 'packages',
    state: () => ({ incompatible, loaded: {}, restart: { supervised: true } }),
    registryClient: () => ({ versions: () => [], status: () => ({ configured: false }) }),
    runningCopy: () => ({ manifest: offered, sha256: 'a'.repeat(64) }),
    hostExports: () => null,
  };
  const controller = createController(model, {
    registry: { get: () => null, isLive: () => true }, host: () => host,
    licence: () => ({ allowsPlugin: () => allowed, planFor: () => null }), coreVersion: () => '3.9.0',
  });
  const status = fakeRes();
  await controller.status({}, status);
  return { view: controller.views().find((p) => p.id === 'probe-up'), updateIds: status.body.updateIds };
}

test('rule 1: an update that can be installed says so, and the banner counts it', async () => {
  const { view, updateIds } = await probe();
  assert.equal(view.update.installable, true);
  assert.deepEqual(updateIds, ['probe-up']);
});

test('rule 1: a refused update or one out of plan is not installable, and is not counted', async () => {
  for (const over of [{ offered: { ...manifest('1.1.0'), requires: [{ id: 'absent', range: '^1.0.0' }] } }, { allowed: false }]) {
    const { view, updateIds } = await probe(over);
    assert.equal(view.update && view.update.installable, false, JSON.stringify(over));
    assert.deepEqual(updateIds, []);
  }
});

test('rule 1: an incompatible plugin keeps its own action on its page and is not counted, newer or older version alike', async () => {
  for (const version of ['1.1.0', '0.9.0']) {
    const { view, updateIds } = await probe({ offered: manifest(version), incompatible: { 'probe-up': { message: 'Nécessite GuestFlow 9.' } } });
    assert.equal(view.state, 'incompatible');
    assert.ok(!(view.update && view.update.installable), version);
    assert.deepEqual(updateIds, []);
  }
});

test('rule 8: an update takes no place in the state — an active, set-up plugin with one has no badge', async () => {
  assert.equal((await probe()).view.badge, null);
});
