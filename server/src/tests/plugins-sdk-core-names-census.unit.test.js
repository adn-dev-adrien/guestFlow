// specs/plugins/plugins-phase-4-registry.md rule 35, reading of 2026-11-05 (audit R24-P2) — the contract lists the names a plugin
// reads, not only the modules it reaches. Every name a plugin takes from `coreModule('m')` (destructured, read as
// `coreModule('m').x`, or through a variable holding the module) is in `coreModules.json` under `m`; otherwise a core change
// could remove it with no guard and an installed package would read `undefined`. A second-level read
// (`coreModule('qonto').qontoService.x`) belongs to the object it is read from, not to the contract. Audit R24 NEW-2: the
// module may come from `require('../sdk').coreModule('m')`, a getter `x = () => [y ||] sdk.coreModule('m')` read as
// `x().n`, a default parameter or an injected property `x = / x: sdk.coreModule('m')` read as `x.n`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const CONTRACT = require('../plugins/sdk/coreModules.json');
const { skipWithoutAnyPlugin } = require('../plugins/sdk/testing');
const { readsOf } = require('../../../scripts/lib/coreModuleReads.mjs');

const PLUGINS = path.join(__dirname, '..', 'plugins');
function pluginReads() {
  const out = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['tests', 'sdk', 'node_modules'].includes(e.name)) walk(p); return; }
    if (e.name.endsWith('.js')) out.push(...readsOf(path.relative(PLUGINS, p), fs.readFileSync(p, 'utf8')));
  });
  walk(PLUGINS);
  return out;
}

test('rule 35 (R24-P2) — every name a plugin reads from a core module is in the contract', { skip: skipWithoutAnyPlugin() }, () => {
  const reads = pluginReads();
  assert.ok(reads.length > 100, `${reads.length} reads: the plugins do take names this way`);
  const outside = [...new Set(reads.filter(([, mod, name]) => CONTRACT[mod] && !CONTRACT[mod].includes(name)).map(([file, mod, name]) => `${mod}#${name} (${file})`))];
  assert.deepEqual(outside, [], 'add the name to sdk/coreModules.json and record it in sdk/coreModuleHistory.json');
});

test('rule 35 (R24-P2) — the census reads the three forms, and leaves a second-level read alone', () => {
  const source = [
    "const { a, b: renamed, c = 1 } = sdk.coreModule('m');",
    "const d = coreModule('m').e;",
    "const mod = ctx.sdk.coreModule('m');",
    'mod.f(); const { g } = mod;',
    "const { qontoSettingsController } = coreModule('qonto').qontoSettingsController;",
    "const { inner } = coreModule('qonto').qontoService;",
  ].join('\n');
  const found = readsOf('x.js', source).map(([, mod, name]) => `${mod}#${name}`).sort();
  assert.deepEqual(found, ['m#a', 'm#b', 'm#c', 'm#e', 'm#f', 'm#g', 'qonto#qontoService', 'qonto#qontoSettingsController']);
});

test('rule 35 (R24 NEW-2) — the census reads require(sdk), getter, default-parameter and injected-property forms', () => {
  const source = [
    "const { h } = require('../sdk').coreModule('r');",
    "const rm = require('../sdk').coreModule('r');",
    'rm.i();',
    "const opts = () => sdk.coreModule('o');",
    'opts().j(); const { k } = opts();',
    "const links = () => injected || sdk.coreModule('l');",
    'links().n();',
    "function run({ db = sdk.coreModule('d') } = {}) { db.p(); }",
    "const deps = { push: sdk.coreModule('p') };",
    'deps.push.q();',
  ].join('\n');
  const found = [...new Set(readsOf('x.js', source).map(([, mod, name]) => `${mod}#${name}`))].sort();
  assert.deepEqual(found, ['d#p', 'l#n', 'o#j', 'o#k', 'p#q', 'r#h', 'r#i']);
});
