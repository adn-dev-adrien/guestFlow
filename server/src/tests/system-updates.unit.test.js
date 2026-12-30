/**
 * specs/plugins/plugin-updates-signalled.md §4.3 — GET /api/system/updates and its « Plus tard ».
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { buildUpdates, postponePluginUpdates } = require('../domains/settings/controllers/systemController').__test;
const { createUpdateStateModel } = require('../domains/settings/models/updateStateModel');
const { resolvePaths } = require('../db/deploymentPaths');
const { getAppVersion } = require('../domains/settings/utils/appVersion');

const [major, minor] = getAppVersion().split('.').map(Number);
const NEWER = `${major}.${minor + 1}.0`;

function model(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-updates-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return createUpdateStateModel(resolvePaths({ DB_PATH: path.join(dir, 'data', 'guestflow.db') }));
}

const plugin = (id, name, over = {}) => ({
  id, name, version: '1.0.0', update: { version: '1.1.0', changelog: [{ version: '1.1.0', lines: ['x'] }], installable: true, ...over },
});
const VIEWS = [
  plugin('sas', 'Saisie Airbnb'),
  plugin('linen', 'Linge'),
  plugin('neat', 'Refusé', { installable: false }),
  { id: 'website-booking', name: 'À jour', version: '1.0.0', update: null },
];

const sources = (m, over = {}) => ({ model: m, env: {}, views: () => VIEWS, managed: () => false, siteOrigin: () => 'https://site.example.test', ...over });
const publish = (m, core, connector) => m.writeState({
  latestVersion: core, latestPlugin: connector ? { version: connector, url: 'https://example.invalid/c.zip', notes: [{ version: connector, lines: ['y'] }] } : null,
});

test('rules 1, 2, 7: GuestFlow first, plugins by name (refused ones out), then the connector; counted and worded by the server', (t) => {
  const m = model(t);
  publish(m, NEWER, '1.45.0');
  m.recordConnectorVersion('1.44.0');
  const out = buildUpdates(sources(m));
  assert.equal(out.count, 4);
  assert.equal(out.title, '4 mises à jour');
  assert.equal(out.pluginCount, 2);
  assert.equal(out.canUpdateAll, true);
  assert.deepEqual(out.items.map((i) => [i.kind, i.id, i.name, i.from, i.to]), [
    ['core', 'guestflow', 'GuestFlow', getAppVersion(), NEWER],
    ['plugin', 'linen', 'Linge', '1.0.0', '1.1.0'],
    ['plugin', 'sas', 'Saisie Airbnb', '1.0.0', '1.1.0'],
    ['connector', 'wordpress', 'Connecteur du site', '1.44.0', '1.45.0'],
  ]);
  assert.deepEqual(out.items[0].notes, []);
  assert.deepEqual(out.items[1].notes, [{ version: '1.1.0', lines: ['x'] }]);
});

test('rule 1: GuestFlow alone, then nothing at all', (t) => {
  const m = model(t);
  publish(m, NEWER, null);
  const one = buildUpdates(sources(m, { views: () => [] }));
  assert.deepEqual([one.count, one.title, one.pluginCount, one.canUpdateAll], [1, '1 mise à jour', 0, false]);
  publish(m, null, null);
  assert.equal(buildUpdates(sources(m, { views: () => [] })).count, 0);
});

test('rules 3, 6: one plugin is counted for the settings entry, and is not offered as « tous »', (t) => {
  const one = buildUpdates(sources(model(t), { views: () => VIEWS.slice(0, 1) }));
  assert.deepEqual([one.pluginCount, one.canUpdateAll], [1, false]);
});

test('rule 1: nothing is counted while a GuestFlow update runs', (t) => {
  const m = model(t);
  publish(m, NEWER, null);
  m.acquireLock(NEWER);
  const out = buildUpdates(sources(m));
  assert.deepEqual([out.count, out.pluginCount, out.items], [0, 0, []]);
});

test('rule 1: on a managed space the plugins are not counted', (t) => {
  const out = buildUpdates(sources(model(t), { managed: () => true }));
  assert.deepEqual([out.count, out.pluginCount], [0, 0]);
});

test('edge case: plugins that cannot be read count 0 and never break the read', (t) => {
  t.mock.method(console, 'warn', () => {});
  const out = buildUpdates(sources(model(t), { views: () => { throw new Error('registry'); } }));
  assert.deepEqual([out.count, out.items], [0, []]);
});

test('rule 14: the connector line links to the site’s plugin page, or says where to install without an address', (t) => {
  const m = model(t);
  publish(m, null, '1.45.0');
  m.recordConnectorVersion('1.44.0');
  const [linked] = buildUpdates(sources(m, { views: () => [] })).items;
  assert.equal(linked.url, 'https://site.example.test/wp-admin/plugins.php');
  assert.equal(linked.hint, null);
  const [bare] = buildUpdates(sources(m, { views: () => [], siteOrigin: () => '' })).items;
  assert.equal(bare.url, null);
  assert.equal(bare.hint, 'À installer depuis WordPress › Extensions');
});

test('rule 13: no connector line when no site has called, or when the site is up to date', (t) => {
  const m = model(t);
  publish(m, null, '1.45.0');
  assert.equal(buildUpdates(sources(m, { views: () => [] })).count, 0);
  m.recordConnectorVersion('1.45.0');
  assert.equal(buildUpdates(sources(m, { views: () => [] })).count, 0);
});

function answer(body, over, t) {
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  postponePluginUpdates({ body }, res, over);
  return res;
}

test('rule 5: « Plus tard » keeps the named versions, adds to the earlier ones and leaves the pill as it was', (t) => {
  const m = model(t);
  const first = answer({ versions: { sas: '1.1.0' } }, sources(m));
  assert.equal(first.body.count, 2);
  answer({ versions: { linen: '1.1.0' } }, sources(m));
  assert.deepEqual(m.readState().postponedPlugins, { sas: '1.1.0', linen: '1.1.0' });
});

test('§4.3: the body is an object of known plugin ids to versions, anything else is refused and nothing kept', (t) => {
  const m = model(t);
  const bad = [undefined, {}, { versions: {} }, { versions: ['1.1.0'] }, { versions: '1.1.0' }, { versions: { ghost: '1.1.0' } },
    { versions: { sas: 'next' } }, { versions: { sas: ['1.1.0'] } }, { versions: JSON.parse('{"__proto__":"1.1.0"}') },
    { versions: { sas: '1.1.0', ghost: '1.1.0' } }];
  bad.forEach((body) => assert.equal(answer(body, sources(m)).statusCode, 400, JSON.stringify(body)));
  assert.equal(answer({ versions: { sas: '1.1.0' } }, sources(m, { managed: () => true })).statusCode, 403);
  assert.deepEqual(m.readState().postponedPlugins, {});
});

test('§4.3: both routes are mounted under /api/system, for the administrator only', () => {
  const routes = require('../domains/settings/routes/system').stack.map((l) => `${Object.keys(l.route.methods)[0]} ${l.route.path}`);
  assert.ok(routes.includes('get /updates'));
  assert.ok(routes.includes('post /updates/dismiss'));
  const enforceRoleAccess = require('../middleware/enforceRoleAccess');
  for (const role of ['reception', 'accountant']) {
    const res = { status(code) { this.statusCode = code; return this; }, json() { return this; } };
    let passed = false;
    enforceRoleAccess({ user: { roles: [role] }, method: 'GET', path: '/system/updates' }, res, () => { passed = true; });
    assert.equal(passed, false, role);
  }
});
