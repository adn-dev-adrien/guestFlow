// specs/plugins/plugins-phase-1-sdk.md, SDK 2.5.0 note (audit 2026-10-27) — a plugin may only reach a core
// module, or a name of one, that exists at the FLOOR of the SDK range its manifest declares. The core
// refuses a package whose range the running SDK does not satisfy (phase 4 rule 12), so a plugin that
// declares `^2.0.0` but calls `coreModule('installmentPlan')` (SDK 2.5.0) would load on a 2.4 core and
// crash on its first export. `sdk/coreModuleHistory.json` records what each SDK minor added.
const test = require('node:test');
const { skipWithout } = require('../plugins/sdk/testing');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const semver = require('semver');

const CONTRACT = require('../plugins/sdk/coreModules.json');
const HISTORY = require('../plugins/sdk/coreModuleHistory.json');
const { SDK_VERSION } = require('../plugins/sdk/version');
const { readSourceManifest } = require('../shared/pluginManifest');
const { PLUGIN_IDS } = require('../domains/settings/utils/pluginCatalogue');

const ROOT = path.join(__dirname, '..', '..', '..');
const PLUGINS = path.join(__dirname, '..', 'plugins');

function pluginSources(id) {
  const out = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'tests' && e.name !== 'node_modules') walk(p); return; }
    if (e.name.endsWith('.js')) out.push(fs.readFileSync(p, 'utf8'));
  });
  walk(path.join(PLUGINS, id));
  return out.join('\n');
}

// specs/plugins/release-versions-from-fragments.md rule 6 — "next" is the SDK under development: its number is set by the release,
// which also raises the floor of every plugin it bumps to that SDK (rule 15). A plugin calling such a name is changed, so it carries a
// fragment; its floor is not judged against a number that does not exist yet.
const moduleSince = new Map(HISTORY.baseline.modules.map((m) => [m, HISTORY.baseline.version]));
const namesSince = [];
HISTORY.added.filter(({ version }) => version !== 'next').forEach(({ version, modules, names }) => {
  modules.forEach((m) => moduleSince.set(m, version));
  Object.entries(names).forEach(([m, list]) => list.forEach((n) => namesSince.push({ module: m, name: n, version })));
});

test('the history covers exactly the modules of the contract, and names it records exist there', () => {
  const pending = HISTORY.added.filter(({ version }) => version === 'next');
  const covered = new Set([...moduleSince.keys(), ...pending.flatMap(({ modules }) => modules)]);
  assert.deepEqual([...covered].sort(), Object.keys(CONTRACT).sort(),
    'a module added to coreModules.json must be recorded in coreModuleHistory.json under the SDK minor that ships it');
  namesSince.forEach(({ module, name }) => assert.ok(CONTRACT[module].includes(name), `${module}#${name}`));
  pending.forEach(({ names }) => Object.entries(names || {}).forEach(([module, list]) => list.forEach((name) => assert.ok(CONTRACT[module].includes(name), `${module}#${name}`))));
  HISTORY.added.filter(({ version }) => version !== 'next')
    .forEach(({ version }) => assert.ok(semver.lte(version, SDK_VERSION), `${version} <= SDK ${SDK_VERSION}`));
});

// A locked plugin's fragments live in its repository: the test below stops the release until its floor is raised
// (specs/plugins/plugin-repositories.md rule 12).
const LOCKED = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'plugins.lock.json'), 'utf8')).plugins;

test('rule 6 (release-versions-from-fragments): a plugin that calls a "next" module or name carries a versions.d fragment', () => {
  const pending = HISTORY.added.filter(({ version }) => version === 'next');
  const fragments = fs.existsSync(path.join(ROOT, 'versions.d')) ? fs.readdirSync(path.join(ROOT, 'versions.d')) : [];
  const unfragmented = [];
  pending.forEach(({ modules = [], names = {} }) => {
    const needles = [...modules.map((m) => ({ module: m, name: null })), ...Object.entries(names).flatMap(([m, list]) => list.map((n) => ({ module: m, name: n })))];
    PLUGIN_IDS.filter((id) => !LOCKED[id]).forEach((id) => {
      const src = pluginSources(id);
      needles.forEach(({ module, name }) => {
        const uses = new RegExp(`coreModule\\('${module}'\\)`).test(src) && (!name || new RegExp(`\\b${name}\\b`).test(src));
        if (uses && !fragments.some((f) => f.startsWith(`${id}--`))) unfragmented.push(`${id} uses ${module}${name ? `#${name}` : ''} (SDK next) without a versions.d/${id}-- fragment`);
      });
    });
  });
  assert.deepEqual(unfragmented, []);
});

test('every plugin calls only core modules and names that exist at the floor of its sdk range', () => {
  const late = [];
  PLUGIN_IDS.forEach((id) => {
    const src = pluginSources(id);
    const floor = semver.minVersion(readSourceManifest(id).sdk).version;
    const used = new Set([...src.matchAll(/coreModule\('([^']+)'\)/g)].map((m) => m[1]));
    used.forEach((m) => {
      const since = moduleSince.get(m);
      if (since && semver.gt(since, floor)) late.push(`${id} (sdk floor ${floor}) calls coreModule('${m}') of SDK ${since}`);
    });
    namesSince.forEach(({ module, name, version }) => {
      if (used.has(module) && new RegExp(`\\b${name}\\b`).test(src) && semver.gt(version, floor)) {
        late.push(`${id} (sdk floor ${floor}) uses ${module}#${name} of SDK ${version}`);
      }
    });
  });
  assert.deepEqual(late, []);
});

test('the audit case: accounting-export reaches paymentSettlementsModel (SDK 2.24.0), so it declares SDK 2.24 at least', { skip: skipWithout(['accounting-export']) }, () => {
  assert.match(pluginSources('accounting-export'), /coreModule\('paymentSettlementsModel'\)/);
  assert.ok(semver.gte(semver.minVersion(readSourceManifest('accounting-export').sdk), '2.24.0'));
});

// specs/plugins/plugins-phase-1-sdk.md rule 37 — `coreModule('stayDates')` ships with SDK 2.20.0, hands the stay's own guard
// too, and its consumers declare that floor; the tariff recipes reach the window through the core models. online-payment
// joined with its reconciliation start date (audit R20-P1).
// specs/plugins/plugins-phase-1-sdk.md rule 41 — accounting-export reads the entered-date window for the synthesis's periods.
// guest-app joins with specs/guest-app/guest-app.md rules 28, 40 (the service-hour exception dates, the slot dates it reads); domain-privatization reads the stay's date guard for its quote.
test('rule 37: stayDates is an SDK 2.20.0 module; accounting-export, linen, online-payment, school-holidays, hourly-resources and guest-app declare ^2.20.0 at least', () => {
  assert.equal(moduleSince.get('stayDates'), '2.20.0');
  assert.deepEqual(Object.keys(require('../shared/stayDates')).sort(), [...CONTRACT.stayDates].sort());
  assert.ok(CONTRACT.stayDates.includes('stayItemDatesRefusal'));
  const consumers = PLUGIN_IDS.filter((id) => /coreModule\('stayDates'\)/.test(pluginSources(id))).sort();
  assert.deepEqual(consumers, ['accounting-export', 'domain-privatization', 'guest-app', 'hourly-resources', 'linen', 'online-payment', 'school-holidays'].filter((id) => PLUGIN_IDS.includes(id)));
  consumers.forEach((id) => assert.ok(semver.gte(semver.minVersion(readSourceManifest(id).sdk), '2.20.0'), id));
});

// specs/plugins/plugins-phase-1-sdk.md rule 57 — the arrival SAS's re-open seed is a contract name of SDK 2.32.0, and sas ranges that floor.
test('rule 57: reservationsModel#buildArrivalSeed is an SDK 2.32.0 name; sas reads it and declares ^2.32.0 at least', { skip: skipWithout(['sas']) }, () => {
  assert.ok(CONTRACT.reservationsModel.includes('buildArrivalSeed'));
  assert.deepEqual(namesSince.filter((n) => n.name === 'buildArrivalSeed'), [{ module: 'reservationsModel', name: 'buildArrivalSeed', version: '2.32.0' }]);
  assert.match(pluginSources('sas'), /reservationsModel\.buildArrivalSeed\(/);
  assert.ok(semver.gte(semver.minVersion(readSourceManifest('sas').sdk), '2.32.0'));
});
