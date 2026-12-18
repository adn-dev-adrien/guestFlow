// specs/plugins/meetch-cancellation-insurance.md edge cases + specs/plugins/plugins-phase-3b-neat.md rule 1 — every
// bundled plugin registers, installed or not: Meetch must price next to a Neat that is registered but not installed,
// and the core uses the first LIVE processor when both are.
const test = require('node:test');
const { requirePlugins } = require('../../sdk/testing');

// Reads the neat plugin (plugin removal matrix, rules 3-4).
if (!requirePlugins(['neat'])) return;

const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');

process.env.GUESTFLOW_ENCRYPTION_KEY = process.env.GUESTFLOW_ENCRYPTION_KEY || crypto.randomBytes(32).toString('base64');

const registry = require('../../sdk/registry');
const loader = require('../../loader');
const neat = require('../../neat');
const meetch = require('..');
const quotePostProcessors = require('../../../domains/catalogue/utils/quotePostProcessors');
const { buildModel: buildPluginsModel } = require('../../../domains/settings/models/pluginsModel');
const { buildModel: buildPluginSettingsModel } = require('../../../domains/settings/models/pluginSettingsModel');
const { ensurePluginsTable, ensurePluginSettingsTable } = require('../../hostSupport/pluginsSchema');
const { refreshReadViews } = require('../../../db/readViews');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'schema.sql'), 'utf8');

function boot(installed, modules) {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.exec("CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, ran_at TEXT NOT NULL DEFAULT (datetime('now')))");
  ensurePluginsTable(db);
  ensurePluginSettingsTable(db);
  registry.reset();
  const plugins = buildPluginsModel(db);
  installed.forEach((id) => plugins.install(id));
  registry.configure({ isActive: (id) => plugins.isActive(id) });
  const settingsModel = buildPluginSettingsModel(db);
  loader.registerAll({ db, modules, settingsModel: () => settingsModel, isInstalled: (id) => Boolean(plugins.get(id)) });
  return db;
}

test.afterEach(() => registry.reset());

test('neat registered first but not installed: Meetch\'s processor is the declared one and the insurance is offered', () => {
  boot(['meetch'], [neat, meetch]);
  assert.ok(!registry.get('meetch').failed);
  assert.equal(quotePostProcessors.insuranceOffered(), true);
  assert.equal(quotePostProcessors.declared().id, 'meetch');
  assert.equal(quotePostProcessors.anotherLive('meetch'), false);
});

test('both live: the first declared wins and each card sees the other', () => {
  boot(['neat', 'meetch'], [neat, meetch]);
  assert.equal(quotePostProcessors.declared().id, 'neat');
  assert.equal(quotePostProcessors.anotherLive('meetch'), true);
  assert.equal(quotePostProcessors.anotherLive('neat'), true);
});
