// Shared by the plugin-operator-* suites (specs/plugins/plugin-operator-provisioning.md): a space on an
// in-memory database, a licence stand-in, and the real plugins controller / reconciler on top.

const { testDb, insertRow } = require('./testDb');
const { PLUGIN_CATALOG, findPlugin } = require('../domains/settings/utils/pluginCatalogue');
const { ensurePluginsTable, ensureProvisioningTables } = require('../plugins/hostSupport/pluginsSchema');
const pluginsModel = require('../domains/settings/models/pluginsModel');
const provisioningModel = require('../domains/settings/models/pluginProvisioningModel');
const { createController } = require('../plugins/hostSupport/pluginsController');
const { createReconciler } = require('../domains/payments/utils/pluginReconciler');

// A licence reader as the reconciler and the governance read it.
function licenceReader({ plugins, active = null, eraseOrders = [], issuedAt = '2026-10-28T08:00:00.000Z' } = {}) {
  const state = { plugins: plugins || PLUGIN_CATALOG.map((p) => p.id), active, eraseOrders, issuedAt };
  return {
    state,
    activePlugins: () => state.active,
    eraseOrders: () => state.eraseOrders,
    issuedAt: () => state.issuedAt,
    allowsPlugin: (id) => state.plugins.includes(id),
    planFor: () => null,
  };
}

function space({ installed = [], active = null, plugins, eraseOrders = [], data = {}, blockers = {}, setup = {}, managed = false, now = () => new Date('2026-10-28T08:00:00Z') } = {}) {
  const db = testDb();
  // A scratch table of a plugin's own data, which the reconciler counts and erases (not a core table).
  db.exec('CREATE TABLE linen_stock (id INTEGER PRIMARY KEY, n INTEGER)');
  ensurePluginsTable(db);
  ensureProvisioningTables(db);
  const model = pluginsModel.buildModel(db);
  installed.forEach((entry) => {
    const [id, enabled = true] = Array.isArray(entry) ? entry : [entry];
    model.install(id, { source: 'bundled', manifest: findPlugin(id) });
    if (!enabled) model.setEnabled(id, false);
  });
  Object.entries(blockers).forEach(([id, n]) => {
    if (id === 'online-payment') for (let i = 0; i < n; i += 1) insertRow(db, 'payment_links', { type: 'full', status: 'open' });
  });
  const licence = licenceReader({ plugins, active, eraseOrders });
  const registry = {
    get: (id) => (data[id] || setup[id] ? { data: data[id], settings: [], setupStatus: setup[id] ? () => setup[id] : null } : null),
    isLive: () => true,
  };
  const controller = createController(model, {
    licence: () => ({ allowsPlugin: licence.allowsPlugin, planFor: licence.planFor }),
    registry,
    db: () => db,
    settingsModel: () => ({ deleteAll() {} }),
    operatorManaged: () => managed,
    now,
  });
  const provisioning = provisioningModel.buildModel(db);
  const clock = { t: now() };
  const build = () => createReconciler({
    licence, model, provisioning, controller, catalogue: PLUGIN_CATALOG, now: () => clock.t,
  });
  // `rebuild()` after a test replaced a handler of `controller`.
  return { db, model, provisioning, controller, licence, reconciler: build(), rebuild: build, clock };
}

module.exports = { space, licenceReader };
