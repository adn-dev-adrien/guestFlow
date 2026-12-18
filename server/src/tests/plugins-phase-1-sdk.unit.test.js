// specs/plugins/plugins-phase-1-sdk.md — the plugin SDK: modules register their routes, tables, settings,
// jobs, event handlers, email variables and SAS data; the core only asks the registry. Covers the
// loader, isolation, migrations, settings, jobs, events, email variables, erasure and the gate paths
// that used to run while the plugin was off.
const { listenLocal } = require('./listenLocal');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const { refreshReadViews } = require('../db/readViews');
const express = require('express');

process.env.GUESTFLOW_ENCRYPTION_KEY = process.env.GUESTFLOW_ENCRYPTION_KEY || crypto.randomBytes(32).toString('base64');

const registry = require('../plugins/sdk/registry');
const loader = require('../plugins/loader');
const eventBus = require('../plugins/sdk/eventBus');
const MODULES = require('../plugins');
const { buildModel: buildPluginSettingsModel } = require('../domains/settings/models/pluginSettingsModel');
const { buildModel: buildPluginsModel } = require('../domains/settings/models/pluginsModel');
const { createController } = require('../plugins/hostSupport/pluginsController');
const {
  ensurePluginsTable, ensurePluginSettingsTable, copyAppSettingsToPlugins, resyncAfterRollback, SETTINGS_COPY_MIGRATION,
} = require('../plugins/hostSupport/pluginsSchema');
const { isEncrypted } = require('../domains/settings/utils/encryption');

const { listPlugins, skipWithout } = require('../plugins/sdk/testing');

const SRC = path.join(__dirname, '..');
const SCHEMA = fs.readFileSync(path.join(SRC, 'schema.sql'), 'utf8');
const MODULE_IDS = ['weather-alerts', 'school-holidays', 'google-calendar', 'tariff-recipes', 'gate-access'];

function freshDb() {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.exec("CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, ran_at TEXT NOT NULL DEFAULT (datetime('now')))");
  ensurePluginsTable(db);
  ensurePluginSettingsTable(db);
  return db;
}

const tableExists = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

// Boots the modules on `db`: `installed` and `active` are the plugins rows, `modules` defaults to the five.
function boot(db, { installed = [], active = installed, modules = MODULES } = {}) {
  registry.reset();
  const plugins = buildPluginsModel(db);
  installed.forEach((id) => {
    plugins.install(id);
    if (!active.includes(id)) plugins.setEnabled(id, false);
  });
  registry.configure({ isActive: (id) => plugins.isActive(id) });
  const settingsModel = buildPluginSettingsModel(db);
  loader.registerAll({ db, modules, settingsModel: () => settingsModel, isInstalled: (id) => Boolean(plugins.get(id)) });
  const app = express();
  app.use(express.json());
  loader.mountPublic(app);
  loader.mountApi(app);
  return { app, plugins, settingsModel };
}

async function request(app, method, url) {
  const server = await listenLocal(app);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, signal: AbortSignal.timeout(10_000) });
    return { status: res.status, body: await res.json().catch(() => null) };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

function fakeRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

// ---------- §3.A the modules (rules 1-4) ----------

// specs/plugins/plugins-phase-2-hosts.md rule 1 — phase 2 adds four modules to the five of this phase.
const PHASE_2_IDS = ['sas', 'website-booking', 'accounting-export', 'linen'];
// specs/plugins/plugins-phase-3a-online-payment.md rule 10 — and phase 3a adds online payment, 3b Neat
// (specs/plugins/plugins-phase-3b-neat.md rule 7).
const PHASE_3_IDS = ['online-payment', 'neat', 'hourly-resources'];
// specs/platforms/gites-de-france-mail-intake.md — the first plugin added after the twelve; then
// specs/platforms/booking-extranet-intake.md, specs/platforms/airbnb-mail-intake.md, specs/site/google-vacation-rentals-feed.md.
const LATER_IDS = ['gites-de-france-intake', 'booking-intake', 'airbnb-intake', 'google-vacation-rentals'];

test('rule 1-2: the plugin modules are listed once, each with an id and a register function', () => {
  assert.deepEqual(MODULES.map((m) => m.id).sort(), listPlugins());
  MODULES.forEach((m) => assert.equal(typeof m.register, 'function', m.id));
});

// Rule 3 — a plugin file imports its own folder, the SDK or npm; the core never imports a plugin
// folder except through the module list. Tests are exempt: they reach into both on purpose.
function importViolations(files) {
  const out = [];
  for (const [file, source] of Object.entries(files)) {
    const rel = file.split(path.sep).join('/');
    if (/\/tests\//.test(`/${rel}`)) continue;
    const inPlugin = rel.match(/^plugins\/([^/]+)\//);
    for (const m of source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const spec = m[1];
      if (!spec.startsWith('.')) continue;
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
      if (inPlugin && inPlugin[1] !== 'sdk' && inPlugin[1] !== 'hostSupport') {
        const own = target.startsWith(`plugins/${inPlugin[1]}/`) || target === `plugins/${inPlugin[1]}`;
        if (!own && !target.startsWith('plugins/sdk')) out.push(`${rel} → ${spec}`);
      } else if (!inPlugin) {
        // The host side — the SDK, the loader and the module list — is the core's door to plugins;
        // specs/plugins/plugins-phase-4-registry.md rules 2, 9, 11 add the manifest reader, the package store,
        // the registry client and the host that ties them to the boot.
        const pluginTarget = target.match(/^plugins\/([^/.]+)/);
        const host = !pluginTarget || ['sdk', 'loader', 'index', 'manifest', 'host', 'hostSupport', 'packageStore', 'registryClient'].includes(pluginTarget[1]);
        if (!host && rel !== 'plugins/index.js') out.push(`${rel} → ${spec}`);
      }
    }
  }
  return out;
}

function readTree(dir, base = dir, acc = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') readTree(full, base, acc); continue; }
    if (e.name.endsWith('.js')) acc[path.relative(base, full)] = fs.readFileSync(full, 'utf8');
  }
  return acc;
}

// Rule 11 — what a plugin needs of the core comes through ctx.core and the SDK, never a require.
test('rules 3, 11: no plugin imports the core outside the SDK, and the core imports no plugin folder', () => {
  assert.deepEqual(importViolations(readTree(SRC)), []);
});

test('rule 3: the isolation walk does catch a planted violation in either direction', () => {
  assert.deepEqual(importViolations({
    'plugins/fixture-a/x.js': "require('../../models/settingsModel')",
    'controllers/y.js': "require('../plugins/fixture-b/sync')",
    'plugins/fixture-c/z.js': "require('../sdk'); require('./keys'); require('qrcode')",
  }), [
    'plugins/fixture-a/x.js → ../../models/settingsModel',
    'controllers/y.js → ../plugins/fixture-b/sync',
  ]);
});

test('rule 4: a module that throws in register is failed, answers 404, and the others still mount', { skip: skipWithout(['school-holidays']) }, async () => {
  const db = freshDb();
  const broken = { id: 'weather-alerts', register() { throw new Error('boom'); } };
  const holidays = MODULES.find((m) => m.id === 'school-holidays');
  const { app, plugins } = boot(db, { installed: ['weather-alerts', 'school-holidays'], modules: [broken, holidays] });
  assert.equal(registry.get('weather-alerts').failed, 'boom');
  assert.equal(registry.isLive('weather-alerts'), false);
  assert.equal((await request(app, 'GET', '/api/reservations/1/weather-alerts')).status, 404);
  assert.equal((await request(app, 'GET', '/api/school-holidays')).status, 200);
  const view = createController(plugins, { registry }).list;
  const res = fakeRes();
  view({}, res);
  assert.equal(res.body.find((p) => p.id === 'weather-alerts').state, 'failed');
});

test('rule 4: a module that throws after declaring a route answers 404 PLUGIN_INACTIVE there, not another router', async () => {
  const db = freshDb();
  const broken = {
    id: 'weather-alerts',
    register(ctx) {
      ctx.route('get', '/api/reservations/:id/weather-alerts', (req, res) => res.json({ ok: true }));
      throw new Error('boom');
    },
  };
  const { app } = boot(db, { installed: ['weather-alerts'], modules: [broken] });
  const res = await request(app, 'GET', '/api/reservations/1/weather-alerts');
  assert.equal(res.status, 404);
  assert.equal(res.body.error, 'PLUGIN_INACTIVE');
});

// ---------- §3.B routes (rule 5) ----------

test('rule 5: every moved route keeps its URL and answers 404 PLUGIN_INACTIVE while its plugin is off', { skip: skipWithout(['gate-access', 'google-calendar', 'school-holidays', 'tariff-recipes', 'weather-alerts']) }, async () => {
  const db = freshDb();
  const { app } = boot(db, { installed: MODULE_IDS, active: [] });
  for (const url of [
    '/api/reservations/1/weather-alerts', '/api/school-holidays', '/api/google-calendar/status',
    '/api/tariff-recipes', '/api/properties/1/tariff-recipe/preview?recipeId=x',
    '/api/reservations/1/gate-access', '/api/dashboard/gate-keys', '/api/settings/gate-connector',
    '/public/v1/gate/ping',
  ]) {
    const { status, body } = await request(app, 'GET', url);
    assert.equal(status, 404, url);
    assert.equal(body.error, 'PLUGIN_INACTIVE', url);
  }
});

test('rule 5: a route under a core prefix does not swallow the core routes beside it', async () => {
  const db = freshDb();
  const { app } = boot(db, { installed: ['weather-alerts'], active: [] });
  app.get('/api/reservations/:id', (req, res) => res.json({ core: true }));
  assert.deepEqual((await request(app, 'GET', '/api/reservations/7')).body, { core: true });
});

test('rule 5: a public mount is refused outside /public/, a plain mount outside /api/', () => {
  registry.reset();
  const { createContext } = require('../plugins/sdk/createContext');
  const ctx = createContext('weather-alerts', { db: null });
  assert.throws(() => ctx.mount('/api/x', express.Router(), { public: true }), /public/);
  assert.throws(() => ctx.mount('/x', express.Router()), /\/api\//);
});

test('rule 5: plugin reception entries join the role guard while the plugin is live, and only then', { skip: skipWithout(['gate-access', 'weather-alerts']) }, () => {
  const off = freshDb();
  boot(off, { installed: [] });
  assert.deepEqual(loader.receptionMatchers(), []);
  const db = freshDb();
  boot(db, { installed: ['gate-access', 'weather-alerts'] });
  const matchers = loader.receptionMatchers().map((m) => `${m.method} ${m.re.source}`);
  assert.ok(matchers.some((m) => m.includes('weather-alerts')));
  assert.ok(matchers.some((m) => m.includes('gate-access')));
});

// ---------- tables (rule 6) ----------

test('rules 6, 26: an uninstalled plugin has no table; installing creates them and records the ledger', { skip: skipWithout(['gate-access']) }, async () => {
  for (const table of ['weather_vigilance_cache', 'school_holidays', 'tariff_recipe_runs', 'gate_key_results']) {
    assert.doesNotMatch(SCHEMA, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`), table);
  }
  const db = freshDb();
  const { plugins } = boot(db, { installed: [] });
  assert.equal(tableExists(db, 'school_holidays'), false);
  assert.equal(tableExists(db, 'gate_key_results'), false);
  const controller = createController(plugins, { registry, db: () => db, settingsModel: () => buildPluginSettingsModel(db), loader: () => ({ ...loader, runInstallHooks: async () => {} }) });
  const res = fakeRes();
  await controller.install({ params: { id: 'gate-access' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(tableExists(db, 'gate_key_results'), true);
  assert.ok(db.prepare("SELECT 1 FROM migrations WHERE name = 'plugin:gate-access:tables_v1'").get());
});

test('rules 6, 25: on a database that predates the module the migrations are no-ops, and run once', { skip: skipWithout(['weather-alerts']) }, () => {
  const db = freshDb();
  db.exec('CREATE TABLE weather_vigilance_cache (departmentCode TEXT PRIMARY KEY, payload TEXT NOT NULL, fetchedAt TEXT NOT NULL)');
  db.prepare("INSERT INTO weather_vigilance_cache VALUES ('07', '[]', '2026-09-28')").run();
  boot(db, { installed: ['weather-alerts'] });
  boot(db, { installed: [] });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM weather_vigilance_cache').get().n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM migrations WHERE name LIKE 'plugin:weather-alerts:%'").get().n, 1);
});

test('rule 6: a migration that fails at install time refuses the install and records nothing', { skip: skipWithout(['weather-alerts', 'sas']) }, async () => {
  const db = freshDb();
  const bad = { id: 'weather-alerts', register(ctx) { ctx.migrations([{ name: 'bad', up: () => { throw new Error('nope'); } }]); } };
  const { plugins } = boot(db, { installed: [], modules: [bad] });
  plugins.install('sas');
  const controller = createController(plugins, { registry, db: () => db, loader: () => loader });
  const res = fakeRes();
  await controller.install({ params: { id: 'weather-alerts' } }, res);
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { error: 'PLUGIN_MIGRATION_FAILED', plugin: 'weather-alerts' });
  assert.equal(plugins.get('weather-alerts'), null);
  assert.equal(db.prepare("SELECT 1 FROM migrations WHERE name = 'plugin:weather-alerts:bad'").get(), undefined);
});

// ---------- settings (rule 7) ----------

test('rule 7: a secret is encrypted at rest and only reads back as <key>Set over HTTP', { skip: skipWithout(['weather-alerts']) }, () => {
  const db = freshDb();
  const { settingsModel } = boot(db, { installed: ['weather-alerts'] });
  const controller = createController(buildPluginsModel(db), { registry, settingsModel: () => settingsModel });
  let res = fakeRes();
  controller.saveSettings({ params: { id: 'weather-alerts' }, body: { apiKey: '  secret-key  ' } }, res);
  assert.deepEqual(res.body, { apiKeySet: true });
  assert.ok(isEncrypted(settingsModel.raw('weather-alerts', 'apiKey')));
  assert.equal(settingsModel.get('weather-alerts', 'apiKey', { secret: true }), 'secret-key');

  res = fakeRes();
  controller.saveSettings({ params: { id: 'weather-alerts' }, body: { apiKey: '' } }, res);
  assert.equal(settingsModel.get('weather-alerts', 'apiKey', { secret: true }), 'secret-key', "'' keeps it");
  controller.saveSettings({ params: { id: 'weather-alerts' }, body: { apiKey: null } }, fakeRes());
  assert.equal(settingsModel.raw('weather-alerts', 'apiKey'), '', 'null clears it');

  res = fakeRes();
  controller.saveSettings({ params: { id: 'weather-alerts' }, body: { other: 1 } }, res);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, { error: 'UNKNOWN_SETTING', keys: ['other'] });
});

test('rules 7, 25: the copy migration moves the Météo key and the Google fields byte for byte, once', () => {
  const db = freshDb();
  db.exec("CREATE TABLE IF NOT EXISTS app_settings_probe (x)");
  const cols = new Set(db.prepare('PRAGMA table_info(app_settings)').all().map((c) => c.name));
  for (const col of ['meteoFranceApiKeyEncrypted', 'googleOAuthRefreshTokenEncrypted', 'googleCalendarId', 'googleOAuthConnectedEmail', 'googleLastSyncOk']) {
    if (!cols.has(col)) db.exec(`ALTER TABLE app_settings ADD COLUMN ${col} TEXT DEFAULT ''`);
  }
  db.prepare('INSERT OR IGNORE INTO app_settings (id) VALUES (1)').run();
  db.prepare(`UPDATE app_settings SET meteoFranceApiKeyEncrypted = 'enc:v1:aaa', googleOAuthRefreshTokenEncrypted = 'enc:v1:bbb',
    googleCalendarId = 'enc:v1:ccc', googleOAuthConnectedEmail = 'a@b.fr', googleLastSyncOk = '1' WHERE id = 1`).run();
  assert.equal(copyAppSettingsToPlugins(db), 5);
  const rows = Object.fromEntries(db.prepare("SELECT plugin_id || ':' || key AS k, value FROM plugin_settings").all().map((r) => [r.k, r.value]));
  assert.equal(rows['weather-alerts:apiKey'], 'enc:v1:aaa');
  assert.equal(rows['google-calendar:refreshToken'], 'enc:v1:bbb');
  assert.equal(rows['google-calendar:calendarId'], 'enc:v1:ccc');
  assert.equal(rows['google-calendar:connectedEmail'], 'a@b.fr');
  assert.equal(rows['google-calendar:lastSyncOk'], '1');
  assert.ok(db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(SETTINGS_COPY_MIGRATION));
  db.prepare("UPDATE app_settings SET googleOAuthConnectedEmail = 'changed@b.fr' WHERE id = 1").run();
  assert.equal(copyAppSettingsToPlugins(db), 0);
});

test('rule 25: a value a rollback wrote in the old columns is carried forward; an erased plugin stays erased', () => {
  const db = freshDb();
  const cols = new Set(db.prepare('PRAGMA table_info(app_settings)').all().map((c) => c.name));
  for (const col of ['googleOAuthRefreshTokenEncrypted', 'googleOAuthConnectedEmail', 'meteoFranceApiKeyEncrypted']) {
    if (!cols.has(col)) db.exec(`ALTER TABLE app_settings ADD COLUMN ${col} TEXT DEFAULT ''`);
  }
  db.prepare('INSERT OR IGNORE INTO app_settings (id) VALUES (1)').run();
  db.prepare("UPDATE app_settings SET googleOAuthRefreshTokenEncrypted = 'enc:v1:old', meteoFranceApiKeyEncrypted = 'enc:v1:m' WHERE id = 1").run();
  copyAppSettingsToPlugins(db);
  const value = (plugin, key) => (db.prepare('SELECT value FROM plugin_settings WHERE plugin_id = ? AND key = ?').get(plugin, key) || {}).value;
  assert.equal(resyncAfterRollback(db), 0, 'nothing changed since the copy');

  db.prepare("UPDATE plugin_settings SET value = 'enc:v1:forward' WHERE plugin_id = 'google-calendar' AND key = 'refreshToken'").run();
  assert.equal(resyncAfterRollback(db), 0);
  assert.equal(value('google-calendar', 'refreshToken'), 'enc:v1:forward', 'a forward write is never overwritten by the stale column');

  // Rollback to v3.5: reconnecting Google writes the old column.
  db.prepare("UPDATE app_settings SET googleOAuthRefreshTokenEncrypted = 'enc:v1:rollback', googleOAuthConnectedEmail = 'new@b.fr' WHERE id = 1").run();
  assert.equal(resyncAfterRollback(db), 2);
  assert.equal(value('google-calendar', 'refreshToken'), 'enc:v1:rollback');
  assert.equal(value('google-calendar', 'connectedEmail'), 'new@b.fr');
  assert.equal(resyncAfterRollback(db), 0, 'carried once');

  db.prepare("DELETE FROM plugin_settings WHERE plugin_id = 'weather-alerts'").run();
  assert.equal(resyncAfterRollback(db), 0);
  assert.equal(value('weather-alerts', 'apiKey'), undefined, 'the erasure is not undone by the unchanged column');
});

// ---------- jobs (rule 8) ----------

test('rule 8: the jobs keep today’s intervals and boot delays, and skip their tick while inactive', { skip: skipWithout(['airbnb-intake', 'gate-access', 'gites-de-france-intake', 'google-calendar', 'gift-vouchers', 'google-vacation-rentals', 'guest-app', 'hourly-resources', 'meetch', 'neat', 'online-payment', 'school-holidays', 'stay-invoices', 'tariff-recipes', 'website-booking']) }, async () => {
  const db = freshDb();
  boot(db, { installed: MODULE_IDS, active: [] });
  const intervals = [];
  const timeouts = [];
  loader.startJobs({ setIntervalFn: (fn, ms) => intervals.push([fn, ms]), setTimeoutFn: (fn, ms) => timeouts.push(ms) });
  const HOUR = 60 * 60 * 1000;
  // The payment poll joined in phase 3a with its own cadence: 8 h, first pass at 110 s; the Neat pass
  // in phase 3b: 5 min, first pass at 150 s; the Meetch pass, likewise (specs/plugins/meetch-cancellation-insurance.md rule 13); the Gîtes de France mail intake: a 15-min tick that reads
  // the mailbox every `pollEveryHours`, first tick at 120 s (specs/platforms/gites-de-france-mail-intake.md rule 2);
  // the bank reconciliation read: 8 h, first pass at 240 s (specs/accounting/qonto-bank-reconciliation.md rule 5);
  // the Airbnb mail intake: a 15-min tick, first tick at 180 s (specs/platforms/airbnb-mail-intake.md rule 2);
  // the Google Vacation Rentals full re-send: an hourly tick, first at 150 s (specs/site/google-vacation-rentals-feed.md rule 13);
  // the purge of untouched website requests: daily, first at 10 min (specs/site/public-request-abuse-and-grouping.md rule 10);
  // the payment link lifecycle pass: every 15 min, first at 15 min (specs/payments/payment-link-lifecycle.md rule 16);
  // the purge of expired guest sessions: daily, first at 200 s (specs/guest-app/guest-app.md §5);
  // the expiry of unpaid guest orders: every minute, first at 30 s (specs/guest-app/guest-app.md rule 36);
  // the stock's arrival sweep: every 5 min, first at 45 s (specs/guest-app/guest-app.md rule 37ter).
  // the invoices of resource bookings: hourly, first at 5 min (specs/resources/resource-booking-pricing-and-invoicing.md rule 18).
  // the invoices of the sales paid online joined to their Mollie credits: hourly, first at 9 min (specs/accounting/online-sale-invoices.md rule 14);
  // the invoices of the gift vouchers sold: hourly, first at 310 s (specs/accounting/online-sale-invoices.md rule 6);
  // the purge of the house's light commands: daily, first at 170 s (specs/guest-app/guest-app-home-automation.md §5);
  // the gift vouchers' purges, daily: unpaid orders after 7 days, first at 300 s, code checks after 30 days, first at 330 s (specs/gift-vouchers/gift-vouchers.md rules 18, 35);
  // their receipts' retry: every 15 min, first at 240 s (specs/gift-vouchers/gift-vouchers.md rule 23);
  // the version files of their visual library: daily, first at 360 s (specs/gift-vouchers/gift-voucher-campaigns.md rule 48);
  // the holds a quote never paid for give back their voucher: hourly, first at 270 s (specs/gift-vouchers/gift-vouchers.md rule 37);
  // the slots held 15 minutes while a remainder is paid are tidied every minute, first at 90 s, and the uses of a voucher past their 15 minutes lapse every minute, first at 100 s (specs/gift-vouchers/gift-voucher-campaigns.md rule 29);
  // the Mollie statements joined to their Qonto credit: hourly, first at 7 min (specs/accounting/mollie-settlement-receipts.md rule 8);
  // the sessions ordered on the website whose 15 minutes ended unpaid lapse every minute, first at 95 s (specs/site/site-outside-resource-booking.md rule 12);
  // the quote e-mails of website requests whose 15 minutes ended: every minute, first at 50 s (specs/emails/site-quote-email.md rules 2, 19);
  // the ignition and session-start pushes of the resources: every minute, no boot pass — the first tick is the flagged first run (specs/resources/resource-ignition-and-session-push.md rules 10-11).
  assert.deepEqual(intervals.map(([, ms]) => ms).sort((a, b) => a - b), [60 * 1000, 60 * 1000, 60 * 1000, 60 * 1000, 60 * 1000, 60 * 1000, 5 * 60 * 1000, 5 * 60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000, 15 * 60 * 1000, 15 * 60 * 1000, 15 * 60 * 1000, 15 * 60 * 1000, HOUR, HOUR, HOUR, HOUR, HOUR, HOUR, HOUR, HOUR, HOUR, 8 * HOUR, 8 * HOUR, 24 * HOUR, 24 * HOUR, 24 * HOUR, 24 * HOUR, 24 * HOUR, 24 * HOUR, 24 * HOUR]);
  assert.deepEqual(timeouts.sort((a, b) => a - b), [30 * 1000, 45 * 1000, 50 * 1000, 60 * 1000, 90 * 1000, 95 * 1000, 100 * 1000, 110 * 1000, 120 * 1000, 130 * 1000, 140 * 1000, 150 * 1000, 150 * 1000, 150 * 1000, 160 * 1000, 170 * 1000, 180 * 1000, 200 * 1000, 240 * 1000, 240 * 1000, 270 * 1000, 300 * 1000, 300 * 1000, 310 * 1000, 330 * 1000, 330 * 1000, 360 * 1000, 420 * 1000, 540 * 1000, 600 * 1000, 900 * 1000]);
  const ran = [];
  const record = registry.get('school-holidays');
  record.jobs[0].run = () => { ran.push('tick'); };
  await Promise.all(intervals.map(([fn]) => fn()));
  assert.deepEqual(ran, []);
});

test('rule 8: a job that throws is logged with its plugin and name, and the scheduler goes on', async () => {
  const db = freshDb();
  const mod = { id: 'weather-alerts', register(ctx) { ctx.jobs.every({ name: 'boom', intervalMs: 1000, run: () => { throw new Error('x'); } }); } };
  boot(db, { installed: ['weather-alerts'], modules: [mod] });
  const ticks = [];
  loader.startJobs({ setIntervalFn: (fn) => ticks.push(fn), setTimeoutFn: () => {} });
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try { await ticks[0](); } finally { console.error = original; }
  assert.match(errors[0], /\[plugin:weather-alerts:boom\] unhandled/);
});

// ---------- events (rule 9) ----------

test('rule 9: the ten former direct calls now emit the right event', () => {
  const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
  const expect = [
    ['domains/reservations/controllers/reservationsCreateController.js', "emitPluginEvent('reservation.created'"],
    ['domains/reservations/controllers/reservationsUpdateController.js', "emitPluginEvent('reservation.updated'"],
    ['domains/reservations/controllers/reservationsLifecycleController.js', "emitPluginEvent('reservation.deleted'"],
    ['domains/reservations/controllers/reservationCancellationController.js', "emitPluginEvent('reservation.cancelled'"],
    ['domains/dashboard/controllers/dashboardController.js', "emitPluginEvent('reservation.updated'"],
    ['domains/dashboard/controllers/dashboardController.js', "emitPluginEvent('reservation.cancelled'"],
    ['domains/devis/controllers/devisController.js', "emitPluginEvent('reservation.created'"],
    ['domains/payments/utils/paymentPollRunner.js', "emitPluginEvent('reservation.created'"],
    ['domains/calendar/models/propertyIcalModel.js', "emitPluginEvent('ical.imported'"],
  ];
  for (const [file, call] of expect) assert.ok(read(file).includes(call), `${file}: ${call}`);
  const core = readTree(SRC);
  const leftovers = Object.keys(core).filter((f) => !f.includes(`plugins${path.sep}`) && !f.includes(`tests${path.sep}`)
    && /googleCalendarSync|schedulePush|scheduleDelete|scheduleReconcile/.test(core[f]));
  assert.deepEqual(leftovers, []);
});

test('rule 9: a handler runs only while its plugin is live, and a throwing one never reaches the others', async () => {
  const db = freshDb();
  const seen = [];
  const a = { id: 'weather-alerts', register(ctx) { ctx.events.on('reservation.created', () => { throw new Error('x'); }); } };
  const b = { id: 'school-holidays', register(ctx) { ctx.events.on('reservation.created', (p) => seen.push(['b', p.reservationId])); } };
  const c = { id: 'gate-access', register(ctx) { ctx.events.on('reservation.created', (p) => seen.push(['c', p.reservationId])); } };
  boot(db, { installed: ['weather-alerts', 'school-holidays', 'gate-access'], active: ['weather-alerts', 'school-holidays'], modules: [a, b, c] });
  const original = console.error;
  console.error = () => {};
  try { await eventBus.dispatch('reservation.created', { reservationId: 9 }); } finally { console.error = original; }
  assert.deepEqual(seen, [['b', 9]]);
  assert.throws(() => eventBus.emit('reservation.exploded', {}), /Unknown plugin event/);
});

test('rule 9: Google subscribes to the five events it used to be called for', { skip: skipWithout(['google-calendar']) }, () => {
  const db = freshDb();
  boot(db, { installed: [] });
  // reservation.paid (phase 3a) changes nothing in a calendar event, nor does a price
  // (pricing.changed, specs/site/google-vacation-rentals-feed.md rule 12), nor a platform penalty
  // (platform-penalty.changed, specs/accounting/reconciliation-assisted-matching.md rule 34), nor a refund owed
  // (extraSale.refundOwed, specs/pricing/pricing-components.md rule 55), nor a sale with no stay (standaloneSale.sold), nor the 08:00 pass's morning read (morning.before-notices, specs/payments/quote-full-or-installments.md rule 27): it moves money, not a session. A sale, a moved line and a removed
  // line do change what the event lists (a bath session): the three other sale events are subscribed.
  assert.deepEqual([...registry.get('google-calendar').handlers.keys()].sort(),
    eventBus.EVENTS.filter((e) => !['reservation.paid', 'pricing.changed', 'platform-penalty.changed', 'extraSale.refundOwed', 'standaloneSale.sold', 'morning.before-notices'].includes(e)).sort());
});

// ---------- email variables (rule 10) ----------

test('rule 10: the gate variables are filled while the plugin is active, empty and false when it is not', { skip: skipWithout(['gate-access']) }, () => {
  const db = freshDb();
  boot(db, { installed: ['gate-access'] });
  db.prepare(`INSERT INTO gate_key_results (reservationId, action, ok, state, code, url, receivedAt)
    VALUES (5, 'create', 1, 'active', '4K7M', 'https://x/#i=y', '2026-09-28')`).run();
  // Only the gate's variables: another loaded plugin (the guest app's own `stayAppUrl`) adds its own, empty here.
  const gate = ({ tokens, flags }) => ({
    tokens: { gateAccessCode: tokens.gateAccessCode, gateAccessUrl: tokens.gateAccessUrl }, flags: { hasGateAccess: flags.hasGateAccess },
  });
  assert.deepEqual(gate(eventBus.emailContext(5)), {
    tokens: { gateAccessCode: '4K7M', gateAccessUrl: 'https://x/#i=y' }, flags: { hasGateAccess: true },
  });
  buildPluginsModel(db).setEnabled('gate-access', false);
  assert.deepEqual(gate(eventBus.emailContext(5)), {
    tokens: { gateAccessCode: '', gateAccessUrl: '' }, flags: { hasGateAccess: false },
  });
});

test('rule 10: the four email paths take the plugin variables and no longer call gate code', () => {
  for (const rel of ['domains/emails/controllers/emailsController.js', 'domains/emails/utils/emailAutoSendRunner.js', 'domains/emails/utils/guestEmailSequenceRunner.js', 'domains/reservations/utils/reservationEmailSender.js']) {
    const src = fs.readFileSync(path.join(SRC, rel), 'utf8');
    assert.match(src, /pluginContext: pluginEmailContext\(/, rel);
    assert.doesNotMatch(src, /gateInvitation|usableInvitation/, rel);
  }
});

// ---------- erasure (rule 12, rules 20-24) ----------

// Every catalogue plugin has a module since phase 3c: a catalogue entry whose module is not loaded
// stands for a plugin without one.
const WITHOUT_HOURLY_MODULE = MODULES.filter((m) => m.id !== 'hourly-resources');

test('rule 12: the Plugins list says which plugins are erasable and what an erasure would take', { skip: skipWithout(['school-holidays']) }, () => {
  const db = freshDb();
  const { plugins } = boot(db, { installed: ['school-holidays', 'hourly-resources'], modules: WITHOUT_HOURLY_MODULE });
  db.prepare("INSERT INTO school_holidays (label) VALUES ('Toussaint'), ('Noël')").run();
  const res = fakeRes();
  createController(plugins, { registry, db: () => db }).list({}, res);
  const holidays = res.body.find((p) => p.id === 'school-holidays');
  assert.equal(holidays.hasModule, true);
  assert.equal(holidays.erasable, true);
  assert.deepEqual(holidays.data.map((l) => l.label), ['2 périodes de vacances', 'l’état de synchronisation']);
  const hourly = res.body.find((p) => p.id === 'hourly-resources');
  assert.equal(hourly.erasable, false);
  assert.deepEqual(hourly.data, []);
});

test('rules 12, 24: erasing drops the tables, the settings and the ledger rows; a reinstall starts empty', { skip: skipWithout(['weather-alerts', 'sas']) }, async () => {
  const db = freshDb();
  const { plugins, settingsModel } = boot(db, { installed: ['weather-alerts'] });
  plugins.install('sas');
  settingsModel.set('weather-alerts', 'apiKey', 'k', { secret: true });
  db.prepare("INSERT INTO weather_vigilance_cache VALUES ('07', '[]', '2026-09-28')").run();
  const controller = createController(plugins, { registry, db: () => db, settingsModel: () => settingsModel, loader: () => loader });
  const res = fakeRes();
  controller.uninstall({ params: { id: 'weather-alerts' }, query: { purge: '1' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.state, 'available');
  assert.equal(tableExists(db, 'weather_vigilance_cache'), false);
  assert.equal(settingsModel.raw('weather-alerts', 'apiKey'), '');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM migrations WHERE name LIKE 'plugin:weather-alerts:%'").get().n, 0);

  await controller.install({ params: { id: 'weather-alerts' } }, fakeRes());
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM weather_vigilance_cache').get().n, 0);
});

test('rule 22: a plugin without a module refuses ?purge=1 and keeps its data', () => {
  const db = freshDb();
  const { plugins } = boot(db, { installed: ['hourly-resources'], modules: WITHOUT_HOURLY_MODULE });
  const res = fakeRes();
  createController(plugins, { registry, db: () => db }).uninstall({ params: { id: 'hourly-resources' }, query: { purge: '1' } }, res);
  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.body, { error: 'NOT_ERASABLE' });
  assert.ok(plugins.get('hourly-resources'));
});

test('rule 23: an erasure obeys the refusals of phase 0 rule 8', () => {
  const db = freshDb();
  db.prepare("INSERT INTO payment_links (reservationId, type, status) VALUES (1, 'deposit', 'open')").run();
  const erasable = { id: 'online-payment', register(ctx) { ctx.data({ tables: [], describe: () => [] }); } };
  const { plugins } = boot(db, { installed: ['online-payment'], modules: [erasable] });
  const res = fakeRes();
  createController(plugins, { registry, db: () => db }).uninstall({ params: { id: 'online-payment' }, query: { purge: '1' } }, res);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error, 'PLUGIN_BLOCKED');
  assert.ok(plugins.get('online-payment'));
});

test('rule 20: erasing the recipes keeps every season and price; the seasons become manual', { skip: skipWithout(['tariff-recipes']) }, () => {
  const db = freshDb();
  const { plugins } = boot(db, { installed: ['tariff-recipes'] });
  db.prepare("INSERT INTO properties (id, name, tariffRecipeId, tariffRecipeVersion) VALUES (1, 'Gîte', 'gite-2027', '3.0.0')").run();
  db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight, seasonKey) VALUES (1, 'Haute', 180, 'high')").run();
  createController(plugins, { registry, db: () => db, settingsModel: () => buildPluginSettingsModel(db) })
    .uninstall({ params: { id: 'tariff-recipes' }, query: { purge: '1' } }, fakeRes());
  assert.deepEqual(db.prepare('SELECT tariffRecipeId, tariffRecipeVersion FROM properties').get(), { tariffRecipeId: '', tariffRecipeVersion: '' });
  assert.deepEqual(db.prepare('SELECT label, pricePerNight, seasonKey FROM pricing_rules').get(), { label: 'Haute', pricePerNight: 180, seasonKey: null });
  assert.equal(tableExists(db, 'tariff_recipe_runs'), false);
});

test('rule 20: erasing the recipes leaves the « à partir de » price announced to guests unchanged', () => {
  const db = freshDb();
  const { plugins } = boot(db, { installed: ['tariff-recipes'] });
  db.prepare("INSERT INTO properties (id, name, tariffRecipeId, tariffRecipeVersion) VALUES (1, 'Gîte', 'gite-2027', '3.0.0')").run();
  db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight, seasonKey, seasonRank) VALUES (1, 'Basse', 120, 'low', 1)").run();
  db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (1, 'Standard', 90)").run();
  const { loadStayFacts } = require('../domains/reservations/models/stayFactsModel');
  const before = loadStayFacts(db, null).properties[0].minNightlyPrice;
  createController(plugins, { registry, db: () => db, settingsModel: () => buildPluginSettingsModel(db) })
    .uninstall({ params: { id: 'tariff-recipes' }, query: { purge: '1' } }, fakeRes());
  assert.equal(before, 120);
  assert.equal(loadStayFacts(db, null).properties[0].minNightlyPrice, 120, 'the leftover Standard rule still does not undercut');
});

test('rule 12: an erasure that fails halfway rolls everything back and keeps the plugin installed', () => {
  const db = freshDb();
  const mod = {
    id: 'weather-alerts',
    register(ctx) {
      ctx.migrations([{ name: 't', up: (d) => d.exec('CREATE TABLE IF NOT EXISTS w_t (x)') }]);
      ctx.data({ tables: ['w_t'], describe: () => [], purge: (d) => { d.exec('DROP TABLE w_t'); throw new Error('half'); } });
    },
  };
  const { plugins } = boot(db, { installed: ['weather-alerts'], modules: [mod] });
  const res = fakeRes();
  const original = console.error;
  console.error = () => {};
  try {
    createController(plugins, { registry, db: () => db, settingsModel: () => buildPluginSettingsModel(db) })
      .uninstall({ params: { id: 'weather-alerts' }, query: { purge: '1' } }, res);
  } finally { console.error = original; }
  assert.equal(res.statusCode, 500);
  assert.equal(tableExists(db, 'w_t'), true);
  assert.ok(plugins.get('weather-alerts'));
  assert.equal(Number(plugins.get('weather-alerts').enabled), 0, 'installed and inactive');
});

// ---------- gate paths that ran while inactive (§1), rules 17-18 ----------

test('rule 17: the SAS payload carries plugin data only for live plugins, and no gate field of its own', { skip: skipWithout(['sas', 'gate-access']) }, () => {
  const db = freshDb();
  boot(db, { installed: ['gate-access'] });
  db.prepare(`INSERT INTO gate_key_results (reservationId, action, ok, state, code, receivedAt)
    VALUES (5, 'create', 1, 'active', '4K7M', '2026-09-28')`).run();
  assert.deepEqual(eventBus.sasData(5), { 'gate-access': { available: true } });
  buildPluginsModel(db).setEnabled('gate-access', false);
  assert.deepEqual(eventBus.sasData(5), {});
  const sas = fs.readFileSync(path.join(SRC, 'plugins/sas/controller.js'), 'utf8');
  assert.match(sas, /portalCode: String\(settings\.portalCode/);
  assert.match(sas, /pluginData: pluginSasData\(reservation\.id\)/);
  assert.doesNotMatch(sas, /gateAccess:/);
});

test('rule 18: the connector keys are created by the plugin only, never by the core boot', { skip: skipWithout(['gate-access']) }, () => {
  const index = fs.readFileSync(path.join(SRC, 'index.js'), 'utf8');
  assert.doesNotMatch(index, /GATE_API_KEY|GATE_SIGNING_SECRET/);
  const db = freshDb();
  boot(db, { installed: [] });
  const record = registry.get('gate-access');
  assert.equal(record.onBoot.length, 1);
  assert.equal(record.onInstall.length, 1);
});
