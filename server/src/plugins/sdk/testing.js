/**
 * Test helper: creates a plugin module's tables on a bare database (specs/plugins/plugins-phase-1-sdk.md
 * rule 6). Core suites build their database from schema.sql, which no longer holds plugin tables.
 * The module registers against a capture context, so the global registry is left untouched.
 */

const fs = require('fs');
const path = require('path');
const { runPluginMigrations } = require('./pluginMigrations');
const { refreshReadViews } = require('../../db/readViews');

const PLUGINS_DIR = path.join(__dirname, '..');

function captureContext(id, migrations) {
  const noop = new Proxy(function noop() {}, { get: () => noop, apply: () => noop });
  return new Proxy({}, {
    get(_, key) {
      if (key === 'id') return id;
      if (key === 'migrations') return (list) => migrations.push(...list);
      return noop;
    },
  });
}

function applyPluginSchema(db, id) {
  const mod = require('../hostSupport/bundledPlugins').bundledModules().find((m) => m.id === id);
  if (!mod) throw new Error(`No plugin module "${id}"`);
  const migrations = [];
  mod.register(captureContext(id, migrations));
  db.exec("CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, ran_at TEXT NOT NULL DEFAULT (datetime('now')))");
  refreshReadViews(db);
  return runPluginMigrations(db, id, migrations);
}

/**
 * specs/plugins/plugin-removal-resilience.md rules 4, 13 — which plugins this tree ships, read from the
 * folders (a folder holding a `manifest.json`), so a suite never lists them by hand and never
 * assumes one exists.
 */
function listPlugins() {
  return fs.readdirSync(PLUGINS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(PLUGINS_DIR, d.name, 'manifest.json')))
    .map((d) => d.name)
    .sort();
}

/** → the ids of `ids` that are not shipped. */
function missingPlugins(ids) {
  const shipped = listPlugins();
  return ids.filter((id) => !shipped.includes(id));
}

/**
 * A test file that proves something about plugin code opens with
 * `if (!requirePlugins(['a', 'b'])) return;` — before it requires any of them. When one is not shipped
 * the file registers one skipped test named `skipped: requires <ids>` and returns false.
 */
function requirePlugins(ids) {
  const missing = missingPlugins(ids);
  if (!missing.length) return true;
  const label = `requires ${missing.join(', ')}`;
  require('node:test').test(`skipped: ${label}`, { skip: label }, () => {});
  return false;
}

/**
 * For one test inside a mixed file: `test(name, { skip: skipWithout(['a']) }, fn)` — the skip reason
 * (`requires a`) while a plugin is not shipped, `false` otherwise.
 */
function skipWithout(ids) {
  const missing = missingPlugins(ids);
  return missing.length ? `requires ${missing.join(', ')}` : false;
}

/**
 * Loads something out of a plugin's folder for a test file that only needs it in some of its tests: `{}`
 * when that plugin is not shipped — every name read from it is then `undefined`, so a fixture can tell —
 * and the error untouched in every other case, a file missing inside a plugin that is there included.
 */
function optionalPlugin(load) {
  try {
    return load();
  } catch (err) {
    if (err && err.code === 'MODULE_NOT_FOUND') {
      const first = String(err.message).split('\n')[0];
      const named = require('../../domains/settings/utils/pluginCatalogue').CATALOG_ORDER.find((id) => first.includes(`/${id}/`) || first.includes(`/${id}'`));
      if (named && missingPlugins([named]).length) return {};
    }
    throw err;
  }
}

/**
 * specs/plugins/plugins-phase-1-sdk.md rule 38 — an intake suite's double of `ctx.core.reservations.updateBody`, built
 * from its own `getReservation` and `propertyOptions` doubles through the core's `toUpdateBody`, so the lines
 * a suite sees are exactly the ones the running core would hand over. Returns `deps` with `core.updateBody` set.
 */
function withStoredUpdateBody(deps) {
  const { toUpdateBody } = require('../../domains/reservations/utils/reservationUpdateBody');
  const updateBody = (id) => {
    const reservation = deps.getReservation(id);
    if (!reservation) return null;
    const autoIds = new Set((deps.propertyOptions(reservation.propertyId) || [])
      .filter((o) => Number(o.autoEnabled || 0) === 1).map((o) => Number(o.id)));
    return toUpdateBody(reservation, autoIds);
  };
  return { ...deps, core: { ...deps.core, updateBody } };
}

/**
 * For a test that walks « every shipped plugin » and asserts the walk found some (`ids.length >= 14`): meaningless on the bare
 * pass of specs/plugins/plugin-removal-resilience.md rule 34, where no plugin is shipped. `{ skip: skipWithoutAnyPlugin() }`.
 */
function skipWithoutAnyPlugin() {
  return listPlugins().length ? false : 'requires at least one shipped plugin';
}

/**
 * For a test that proves something about the whole catalogue as one (the architecture map, the plugin contract): skipped as soon as
 * one plugin of `CATALOG_ORDER` is missing, in a cell as on the bare pass. `{ skip: skipWithoutWholeCatalogue() }`.
 */
function skipWithoutWholeCatalogue() {
  return skipWithout(require('../../domains/settings/utils/pluginCatalogue').CATALOG_ORDER);
}

module.exports = { applyPluginSchema, listPlugins, missingPlugins, requirePlugins, skipWithout, skipWithoutAnyPlugin, skipWithoutWholeCatalogue, optionalPlugin, withStoredUpdateBody };
