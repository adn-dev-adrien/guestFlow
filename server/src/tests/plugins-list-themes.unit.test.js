// specs/plugins/plugins-list-detail.md rules 3, 8, 9 and §4.3 — the server groups, orders and routes the plugins: every shipped
// manifest names one of the four themes, GET /api/plugins comes sorted by theme then name, `settingsPath` says
// where a plugin is set up.

const test = require('node:test');
const assert = require('node:assert/strict');
const { listPlugins, skipWithout, skipWithoutAnyPlugin, skipWithoutWholeCatalogue } = require('../plugins/sdk/testing');
const { readSourceManifest } = require('../shared/pluginManifest');
const {
  PLUGIN_GROUPS, OWN_SETTINGS_PAGES, SURFACE_PATHS, PLUGIN_SETTINGS_PLACES, groupView, pluginPagePath,
} = require('../domains/settings/utils/pluginCatalogue');
const { createController } = require('../plugins/hostSupport/pluginsController');

const rowsOf = (ids) => Object.fromEntries(ids.map((id) => [id, { enabled: 1 }]));
const fakeHost = { mode: () => 'sources', state: () => ({ incompatible: {}, restart: { supervised: false } }), runningCopy: () => null, hostExports: () => null };
function controller(ids, { managed = false } = {}) {
  const rows = rowsOf(ids);
  const model = {
    list: () => Object.entries(rows).map(([id, r]) => ({ id, ...r })),
    get: (id) => (rows[id] ? { id, version: '1.0.0', source: 'archive', ...rows[id] } : null),
    countOpenPaymentLinks: () => 0,
    countPendingDeactivations: () => 0,
    countOnlyRoleUsers: () => 0,
  };
  return createController(model, {
    registry: { get: () => null, isLive: () => true },
    host: () => fakeHost,
    licence: () => ({ allowsPlugin: () => true, planFor: () => null }),
    coreVersion: () => '3.11.0',
    operatorManaged: () => managed,
  });
}
const listOf = (ctrl) => { let out; ctrl.list({}, { json: (b) => { out = b; } }); return out; };

test('rule 3: the four themes, in the order of the page', () => {
  assert.deepEqual(PLUGIN_GROUPS.map((g) => g.label), ['Canaux de vente', 'Paiement et assurance', 'Séjour', 'Calendrier et tarifs']);
  assert.deepEqual(groupView('stay'), { group: 'stay', groupLabel: 'Séjour', groupOrder: 2 });
  assert.deepEqual(groupView(undefined), { group: 'other', groupLabel: 'Autres', groupOrder: 4 });
  assert.deepEqual(groupView('inconnu'), { group: 'other', groupLabel: 'Autres', groupOrder: 4 });
});

test('rule 3: every shipped manifest names one of the four themes', () => {
  const known = PLUGIN_GROUPS.map((g) => g.id);
  listPlugins().forEach((id) => assert.ok(known.includes(readSourceManifest(id).group), `${id} has no theme`));
});

test('rule 3: GET /api/plugins is sorted by theme, then by name, and says each plugin\'s theme', { skip: skipWithoutAnyPlugin() }, () => {
  const all = listPlugins();
  const list = listOf(controller(all));
  assert.equal(list.length, all.length);
  list.forEach((p, i) => {
    if (i === 0) return;
    const before = list[i - 1];
    const ordered = before.groupOrder < p.groupOrder || (before.groupOrder === p.groupOrder && before.name.localeCompare(p.name, 'fr') <= 0);
    assert.ok(ordered, `${before.name} then ${p.name}`);
  });
  // Every theme has a plugin in the whole catalogue; with fewer shipped, the themes of those present, in the page's order.
  const labels = PLUGIN_GROUPS.map((g) => g.label).filter((label) => !skipWithoutWholeCatalogue() || list.some((p) => p.groupLabel === label));
  assert.deepEqual([...new Set(list.map((p) => p.groupLabel))], labels);
});

test('rule 8: a plugin with a page of its own links to it; the others open their plugin page', () => {
  const list = Object.fromEntries(listOf(controller(listPlugins())).map((p) => [p.id, p]));
  Object.entries(OWN_SETTINGS_PAGES).forEach(([id, path]) => {
    if (!list[id]) return;
    assert.equal(list[id].settingsPath, path, id);
  });
  ['booking-intake', 'neat', 'google-calendar', 'guest-app'].forEach((id) => {
    if (!list[id]) return;
    assert.equal(list[id].settingsPath, null, id);
    assert.equal(PLUGIN_SETTINGS_PLACES[id], pluginPagePath(id));
  });
  if (list['stay-invoices']) assert.equal(list['stay-invoices'].settingsPath, null);
});

test('rule 9: a surface that names a route is a link, and each one is a line of its manifest', () => {
  Object.entries(SURFACE_PATHS).forEach(([id, byLabel]) => {
    if (!listPlugins().includes(id)) return;
    const { surfaces } = readSourceManifest(id);
    Object.keys(byLabel).forEach((label) => assert.ok(surfaces.includes(label), `${id}: ${label}`));
  });
  const gifts = listOf(controller(['gift-vouchers'])).find((p) => p.id === 'gift-vouchers');
  if (gifts) assert.deepEqual(gifts.surfacePaths, { 'La page « Bons cadeaux »': '/bons-cadeaux' });
});

test('rule 15: on a managed space the list keeps its themes and its pages, and none of the lifecycle', { skip: skipWithout(['linen', 'booking-intake', 'neat']) }, () => {
  const list = listOf(controller(['linen', 'booking-intake', 'neat'], { managed: true }));
  assert.deepEqual(list.map((p) => p.groupLabel), ['Canaux de vente', 'Paiement et assurance', 'Séjour']);
  list.forEach((p) => assert.deepEqual(Object.keys(p).sort(), [
    'badge', 'description', 'group', 'groupLabel', 'groupOrder', 'icon', 'id', 'name', 'propertyLinks', 'settingsPath', 'setup', 'surfacePaths', 'surfaces',
  ]));
});

test('rule 4: a line carries one state at a time — À configurer, then Désactivé, then Mise à jour', () => {
  const ids = ['google-calendar', 'neat', 'linen', 'sas'];
  const rows = { 'google-calendar': { enabled: 1 }, neat: { enabled: 0 }, linen: { enabled: 1 }, sas: { enabled: 1 } };
  const model = {
    list: () => Object.entries(rows).map(([id, r]) => ({ id, ...r })),
    get: (id) => (rows[id] ? { id, version: '1.0.0', source: 'archive', ...rows[id] } : null),
    countOpenPaymentLinks: () => 0,
    countPendingDeactivations: () => 0,
    countOnlyRoleUsers: () => 0,
  };
  const records = { 'google-calendar': { setupStatus: () => 'à connecter' }, neat: { setupStatus: () => 'identifiants manquants' } };
  const ctrl = createController(model, {
    registry: { get: (id) => records[id] || null, isLive: () => true },
    host: () => fakeHost,
    licence: () => ({ allowsPlugin: () => true, planFor: () => null }),
    coreVersion: () => '3.11.0',
  });
  const badge = Object.fromEntries(listOf(ctrl).filter((p) => ids.includes(p.id)).map((p) => [p.id, p.badge]));
  assert.deepEqual(badge['google-calendar'], { tone: 'warning', label: 'À configurer' });
  assert.deepEqual(badge.neat, { tone: 'neutral', label: 'Désactivé' });
  assert.equal(badge.linen, null);
  listOf(ctrl).filter((p) => !ids.includes(p.id)).forEach((p) => assert.equal(p.badge, null, `${p.id}: not installed, no state`));
});
