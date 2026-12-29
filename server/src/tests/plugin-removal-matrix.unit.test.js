// specs/plugins/plugin-removal-resilience.md rules 3, 4, 5, 13, 14, 19, 20 — the removal matrix builds itself from the
// folders, every plugin can be taken out of the tree, and no core test needs a plugin it does not name.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { CATALOG_ORDER } = require('../domains/settings/utils/pluginCatalogue');
const { listPlugins, missingPlugins, skipWithout, skipWithoutAnyPlugin } = require('../plugins/sdk/testing');
// specs/plugins/plugin-removal-resilience.md rule 33 (c) — the words the guard reads are the ones the cells' selection runs files for.
const { GUARD_FUNCTIONS, LOADER_FUNCTIONS, PACKAGES_FIXTURE, PLUGIN_LIST_REQUIRE } = require('../../../scripts/plugin-removal-tokens.cjs');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SERVER_PLUGINS = path.join(ROOT, 'server', 'src', 'plugins');
const CLIENT_PLUGINS = path.join(ROOT, 'client', 'src', 'plugins');
const tool = () => import(path.join(ROOT, 'scripts', 'plugin-removal.mjs'));

test('rule 13: the matrix is the folders — the catalogue and the client know them all', async () => {
  const { listPlugins: matrix, listClientPlugins } = await tool();
  const ids = matrix(ROOT);
  assert.deepEqual(ids, listPlugins());
  const unknown = ids.filter((id) => !CATALOG_ORDER.includes(id));
  assert.deepEqual(unknown, [], 'a plugin folder missing from CATALOG_ORDER (constants/plugins.js)');
  assert.deepEqual(listClientPlugins(ROOT), ids, 'a plugin with a folder on one side only');
  // The reverse, judged on git's index so a removal cell (folder deleted, index intact) still passes: a catalogue id whose plugin
  // left the repository would make `skipWithoutWholeCatalogue()` skip its tests for good in the normal suite.
  let tracked = null;
  try { tracked = require('child_process').execFileSync('git', ['ls-files', 'server/src/plugins'], { cwd: ROOT, encoding: 'utf8' }); } catch { tracked = null; }
  if (tracked !== null) {
    // Tracked, on disk (a new plugin not yet `git add`-ed is not an orphan), or locked (plugin-repositories rule 12b: ignored by git).
    const locked = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'plugins.lock.json'), 'utf8')).plugins;
    const orphans = CATALOG_ORDER.filter((id) => !locked[id] && !tracked.includes(`server/src/plugins/${id}/manifest.json`) && !fs.existsSync(path.join(SERVER_PLUGINS, id, 'manifest.json')));
    assert.deepEqual(orphans, [], 'an id of CATALOG_ORDER (constants/plugins.js) whose plugin is no longer in the repository');
  }
});

test('rule 13: every plugin brings its part of the removal seed, or says why it has none', () => {
  listPlugins().forEach((id) => {
    const file = path.join(SERVER_PLUGINS, id, 'tests', 'removalSeed.js');
    assert.ok(fs.existsSync(file), `${id}: tests/removalSeed.js is missing`);
    // eslint-disable-next-line import/no-dynamic-require, global-require
    const mod = require(file);
    if (mod.seed === null) assert.ok(mod.reason, `${id}: seed is null without a reason`);
    else assert.equal(typeof mod.seed, 'function', id);
  });
});

function treeWithIndexes() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-removal-tree-'));
  fs.mkdirSync(path.join(root, 'server', 'src', 'plugins'), { recursive: true });
  fs.mkdirSync(path.join(root, 'client', 'src', 'plugins'), { recursive: true });
  fs.mkdirSync(path.join(root, 'versions.d'));
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.writeFileSync(path.join(root, 'scripts', 'plugins.lock.json'), JSON.stringify({ plugins: Object.fromEntries(listPlugins().map((id) => [id, {}])) }));
  fs.copyFileSync(path.join(SERVER_PLUGINS, 'index.js'), path.join(root, 'server', 'src', 'plugins', 'index.js'));
  fs.copyFileSync(path.join(CLIENT_PLUGINS, 'index.js'), path.join(root, 'client', 'src', 'plugins', 'index.js'));
  listPlugins().forEach((id) => {
    fs.mkdirSync(path.join(root, 'server', 'src', 'plugins', id));
    fs.copyFileSync(path.join(SERVER_PLUGINS, id, 'manifest.json'), path.join(root, 'server', 'src', 'plugins', id, 'manifest.json'));
    fs.mkdirSync(path.join(root, 'client', 'src', 'plugins', id));
    fs.writeFileSync(path.join(root, 'client', 'src', 'plugins', id, 'index.js'), '');
    fs.writeFileSync(path.join(root, 'versions.d', `${id}--fixed--x.md`), '- x\n');
  });
  fs.writeFileSync(path.join(root, 'versions.d', 'sdk--fixed--x.md'), '- x\n');
  return root;
}

const camel = (id) => id.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

test('rule 13: removing any plugin leaves both module lists parseable and without it', async () => {
  const { removePlugin } = await tool();
  for (const id of listPlugins()) {
    const root = treeWithIndexes();
    try {
      const removed = removePlugin(root, id);
      const server = fs.readFileSync(path.join(root, 'server', 'src', 'plugins', 'index.js'), 'utf8');
      const client = fs.readFileSync(path.join(root, 'client', 'src', 'plugins', 'index.js'), 'utf8');
      const required = [...server.matchAll(/require\('\.\/([a-z-]+)'\)/g)].map((m) => m[1]);
      const imported = [...client.matchAll(/^import (\w+) from '\.\/([a-z-]+)';/gm)];
      const listed = (client.match(/PLUGIN_MODULES = \[([^\]]*)\]/) || [])[1].split(',').map((s) => s.trim()).filter(Boolean);
      removed.forEach((r) => {
        assert.ok(!required.includes(r), `${id}: server list still names ${r}`);
        assert.ok(!imported.some((m) => m[2] === r) && !listed.includes(camel(r)), `${id}: client list still names ${r}`);
        assert.ok(!fs.existsSync(path.join(root, 'server', 'src', 'plugins', r)) && !fs.existsSync(path.join(root, 'client', 'src', 'plugins', r)));
      });
      const kept = listPlugins().filter((p) => !removed.includes(p));
      assert.deepEqual(fs.readdirSync(path.join(root, 'versions.d')).sort(), [...kept.map((p) => `${p}--fixed--x.md`), 'sdk--fixed--x.md'].sort(), `${id}: versions.d keeps only the fragments of the plugins left`);
      assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'plugins.lock.json'), 'utf8')).plugins), kept, `${id}: lock`);
      assert.deepEqual([...required].sort(), kept, `${id}: server list`);
      assert.deepEqual(imported.map((m) => m[2]).sort(), kept, `${id}: client imports`);
      assert.deepEqual(listed.sort(), kept.map(camel).sort(), `${id}: client array`);
      assert.doesNotThrow(() => new Function('module', 'require', server)({ exports: {} }, (p) => ({ id: p })), `${id}: server list parses`);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('rule 14: a plugin another one requires goes with it, transitively', { skip: skipWithout(['website-booking', 'google-vacation-rentals']) }, async () => {
  const { removalSet } = await tool();
  const root = treeWithIndexes();
  try {
    assert.deepEqual(removalSet(root, 'website-booking'), ['google-vacation-rentals', 'website-booking']);
    assert.deepEqual(removalSet(root, 'google-vacation-rentals'), ['google-vacation-rentals']);
    const alone = listPlugins().find((id) => !['website-booking', 'google-vacation-rentals'].includes(id));
    if (alone) assert.deepEqual(removalSet(root, alone), [alone]);
    assert.throws(() => removalSet(root, 'nope'), /unknown plugin/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function testFiles(dir, out = []) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) testFiles(full, out);
    else if (e.name.endsWith('.js')) out.push(full);
  });
  return out;
}

// Code that reads a plugin's folder: a path literal starting at `plugins/<id>` (`../plugins/sas/controller`,
// `plugins/sas/index.js`) or a `path.join(__dirname, …, 'plugins', '<id>')`. Comments, URLs
// (`/plugins/<id>/install`) and the data directory of a package (`<dataDir>/plugins/<id>`) name no file.
//
// Audit R21-S2: a path from the repository root (`server/src/plugins/<id>/…`) reads that folder too, unless the
// file drops what the tree does not ship (a `.filter` on `fs.existsSync`), or the literal is only an input of the
// release's path classifier (`pluginsOf([…])`).
const READS_WHAT_SHIPS = /\.filter\(\((\w+)\) => fs\.existsSync\(path\.join\(ROOT, \1\)\)\)/;
// `insidePlugin`: the file lives in a plugin's own `tests/`, where a sibling plugin is `../../<id>/` (R36-S1).
function pluginsNamedBy(source, ids, { insidePlugin = false, wholeFile = source } = {}) {
  const code = source.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n')
    .replace(/optionalPlugin\(\(\) => require\([^)]*\)\)/g, '')
    .replace(/pluginsOf\(\[[^\]]*\]\)/g, '');
  const prefix = READS_WHAT_SHIPS.test(wholeFile) ? '(?:src/)?' : '(?:(?:server/)?src/)?';
  return ids.filter((id) => {
    const folder = id.replace(/-/g, '\\-');
    return new RegExp(`['"\`](?:\\.{1,2}/)*${prefix}plugins/${folder}(?:/|['"\`])|__dirname[^\\n]*['"]plugins['"],\\s*['"]${folder}['"]`).test(code)
      || (insidePlugin && new RegExp(`['"\`](?:\\.\\./){2,}${folder}(?:/|['"\`])`).test(code));
  });
}

test('rules 3, 19: a path from the repository root reads the plugin folder, unless the file keeps only what ships', () => {
  const ids = ['fx-linen', 'fx-sas'];
  assert.deepEqual(pluginsNamedBy("read('../plugins/fx-linen/x.js');", ids), ['fx-linen']);
  assert.deepEqual(pluginsNamedBy("read('server/src/plugins/fx-linen/x.js');", ids), ['fx-linen']);
  assert.deepEqual(pluginsNamedBy("const F = ['server/src/plugins/fx-sas/x.js'];\nF.map((f) => read(f));", ids), ['fx-sas']);
  assert.deepEqual(pluginsNamedBy("const F = ['server/src/plugins/fx-sas/x.js'];\nF.filter((f) => fs.existsSync(path.join(ROOT, f))).map((f) => read(f));", ids), []);
  assert.deepEqual(pluginsNamedBy("const c = pluginsOf([\n  'server/src/plugins/fx-linen/routes.js',\n]);", ids), []);
  assert.deepEqual(pluginsNamedBy("// server/src/plugins/fx-linen/x.js is not read here", ids), []);
  // specs/plugins/plugin-removal-resilience.md rule 21 (R36-S1) — from inside a plugin's tests a sibling plugin is `../../<id>/`; a file of the plugin's own folder is not one.
  assert.deepEqual(pluginsNamedBy("require('../../fx-sas/invoiceIssuer');", ids, { insidePlugin: true }), ['fx-sas']);
  assert.deepEqual(pluginsNamedBy("require('../fx-sas');", ids, { insidePlugin: true }), []);
  assert.deepEqual(pluginsNamedBy("require('../../fx-sas/invoiceIssuer');", ids), []);
});

const GUARD_NAMES = GUARD_FUNCTIONS.join('|');
const GUARD = new RegExp(`(?:${GUARD_NAMES})\\(\\[([^\\]]*)\\]`, 'g');
const guardedIn = (source) => [...source.matchAll(GUARD)].flatMap((m) => [...m[1].matchAll(/'([a-z-]+)'/g)].map((x) => x[1]));

// Audit R1-R2b: a guard covers the test it sits on, not the file. A file is cut at its top-level `test(` /
// `describe(` / `it(` / `for (` / `….forEach(` lines: what comes before the first one (and any top-level declaration
// between two) is the preamble: its guards cover every block, and what it names (a helper the tests call) is judged
// by the guards of the whole file, as before.
const BLOCK_START = /^(?:test|describe|it)\(|^for \(|^(?:\[.*\]|\w+)\.forEach\(/;
function scopesOf(source) {
  const preamble = [];
  const blocks = [];
  let current = null;
  source.split('\n').forEach((line) => {
    if (BLOCK_START.test(line)) {
      current = [line];
      blocks.push(current);
    } else if (current && (line === '' || /^\s|^[})\]]/.test(line))) {
      current.push(line);
    } else {
      current = null;
      preamble.push(line);
    }
  });
  const pre = preamble.join('\n');
  return [{ text: pre, guards: guardedIn(source) }, ...blocks.map((b) => ({ text: b.join('\n'), guards: guardedIn(pre).concat(guardedIn(b.join('\n'))) }))];
}
/** → the plugin ids `namedBy(text)` finds in a scope that no guard of that scope (or of the preamble) covers. */
const unguardedIn = (source, namedBy) => [...new Set(scopesOf(source).flatMap((scope) => namedBy(scope.text).filter((id) => !scope.guards.includes(id))))];

test('rules 3, 4: a test or fixture that reads a plugin folder loads it with optionalPlugin or names it in requirePlugins / skipWithout, unless it lives in that plugin', () => {
  const ids = listPlugins();
  const violations = [];
  const scan = (dir, ownerOf) => testFiles(dir).forEach((file) => {
    const source = fs.readFileSync(file, 'utf8');
    unguardedIn(source, (text) => pluginsNamedBy(text, ids, { insidePlugin: ownerOf(file) !== null, wholeFile: source })).filter((id) => id !== ownerOf(file)).forEach((id) => {
      violations.push(`${path.relative(ROOT, file)} → ${id}`);
    });
  });
  scan(path.join(SERVER_PLUGINS, '..', 'tests'), () => null);
  ids.forEach((id) => {
    const dir = path.join(SERVER_PLUGINS, id, 'tests');
    if (fs.existsSync(dir)) scan(dir, () => id);
  });
  assert.deepEqual(violations, []);
});

// What names a plugin without a path: a fake package or manifest that carries a shipped id
// (`{ id: 'linen', serverCode … }`, which the controller only installs while the catalogue lists that id), an
// array of shipped ids that a loop walks, or a path built from a variable (`plugins/${id}`, `readSourceManifest(id)`,
// `path.join(SRC_PLUGINS, id)`). A bare id in a message, a settings key or a fixture row is not matched: a test that
// merely mentions a plugin runs whatever the tree holds. A guard with a variable (`skipWithout([id])`) covers the
// loop that names the variable.
function pluginsNamedByIdentity(source, ids) {
  const code = source.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n');
  const quoted = (id) => new RegExp(`['"\`]${id.replace(/-/g, '\\-')}['"\`]`);
  const named = new Set();
  const add = (list) => ids.filter((id) => quoted(id).test(list)).forEach((id) => named.add(id));
  if (code.includes(PACKAGES_FIXTURE)) ids.filter((id) => new RegExp(`\\bid:\\s*${quoted(id).source}`).test(code)).forEach((id) => named.add(id));
  const modVars = [...code.matchAll(/(?:const|let)\s+(\w+)\s*=\s*require\(\s*['"]\.\.?\/plugins['"]\s*\)/g)].map((m) => m[1]);
  const receiver = `(?:${PLUGIN_LIST_REQUIRE}${modVars.map((v) => `|\\b${v}`).join('')})`;
  ids.forEach((id) => {
    const q = quoted(id).source;
    if (new RegExp(`${receiver}\\s*\\.find\\(\\s*\\(?(\\w+)\\)?\\s*=>\\s*\\1\\.id\\s*===?\\s*${q}`).test(code)
      || new RegExp(`\\.find\\(\\s*\\(?(\\w+)\\)?\\s*=>\\s*\\1\\.id\\s*===?\\s*${q}\\s*\\)\\s*[.\\[]`).test(code)
      || new RegExp(`(?:const|let|var)\\s+\\w+\\s*=\\s*[\\w.]+\\.find\\(\\s*\\(?(\\w+)\\)?\\s*=>\\s*\\1\\.id\\s*===?\\s*${q}\\s*\\)`).test(code)
      || new RegExp(`\\bfindPlugin\\(\\s*${q}`).test(code)
      || new RegExp(`\\bapplyPluginSchema\\(\\s*\\w+\\s*,\\s*${q}`).test(code)
      || new RegExp(`\\btestDb\\(\\{[^}]*\\bplugins:\\s*\\[[^\\]]*${q}`).test(code)) named.add(id);
  });
  // An id held in a constant and handed to a loader names that folder as much as the literal would (audit R1-R2b).
  [...code.matchAll(/\b(?:const|let)\s+(\w+)\s*=\s*['"`]([a-z][a-z-]*)['"`]/g)].filter((m) => ids.includes(m[2])).forEach((m) => {
    const handedToLoader = new RegExp(`\\b(?:${LOADER_FUNCTIONS.join('|')})\\(\\s*${m[1]}\\b`).test(code);
    const guardedByVariable = new RegExp(`(?:${GUARD_NAMES})\\(\\[?\\s*${m[1]}\\b`).test(code);
    if (handedToLoader && !guardedByVariable) named.add(m[2]);
  });
  return [...named, ...loopsOver(code, ids).filter((l) => !l.guarded).flatMap((l) => l.ids)].filter((id, i, all) => all.indexOf(id) === i);
}

// Loops that walk a list of shipped ids into something that loads a plugin; `guarded` when the loop's own body
// guards its variable (`skipWithout([id])`), not when the file guards some other loop.
const LOADS = /(?<![`'"])require\(|readSourceManifest|applyPluginSchema|registerAll|realSetup|path\.join|copyFileSync/;
function loopsOver(code, ids) {
  const quoted = (id) => new RegExp(`['"\`]${id.replace(/-/g, '\\-')}['"\`]`);
  const lists = [];
  for (const m of code.matchAll(/(?:const|let)\s+(\w+)\s+of\s*\[([^\]]*)\]|\[([^\]]*)\]\s*\.(?:forEach|map|flatMap)\(\s*\(?\s*\[?(\w+)/g)) {
    lists.push({ at: m.index, list: m[2] || m[3], variable: m[1] || m[4] });
  }
  for (const c of code.matchAll(/\b(?:const|let)\s+(\w+)\s*=\s*\[([^\]]*)\]/g)) {
    const use = new RegExp(`(?:(?:const|let)\\s+(\\w+)\\s+of\\s+${c[1]}\\b|\\b${c[1]}\\s*\\.\\s*(?:filter|forEach|map|flatMap)\\(\\s*\\(?\\s*\\[?(\\w+))`).exec(code);
    if (use) lists.push({ at: use.index, list: c[2], variable: use[1] || use[2] });
  }
  return lists.filter((l) => LOADS.test(code.slice(l.at, l.at + 400))).map((l) => ({
    ids: ids.filter((id) => quoted(id).test(l.list)),
    guarded: Boolean(l.variable) && new RegExp(`(?:${GUARD_NAMES})\\(\\[?\\s*${l.variable}\\b`).test(code.slice(l.at, l.at + 1500)),
  })).filter((l) => l.ids.length);
}

// A path built from a variable names a plugin folder; it is guarded when that same variable is handed to a guard.
function dynamicLoadVariables(source) {
  const code = source.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n');
  return [...code.matchAll(/plugins\/\$\{(\w+)\}|path\.join\(\s*(?:SRC_PLUGINS|SERVER_PLUGINS),\s*(\w+)\s*[,)]|'plugins',\s*([A-Za-z_]\w*)\s*[,)]/g)]
    .map((m) => m[1] || m[2] || m[3]).filter((v) => !/^[A-Z_]*DIR$/.test(v))
    .filter((v) => !new RegExp(`(?:${GUARD_NAMES})\\(\\[?\\s*${v}\\b`).test(code));
}
const dynamicPluginLoad = (source) => dynamicLoadVariables(source).length > 0;

test('rule 19 (rules 3, 4): a core test that names a shipped plugin by its id — fake package, loop over ids, lookup, path built from a variable — is guarded', () => {
  const ids = listPlugins();
  const violations = [];
  testFiles(path.join(SERVER_PLUGINS, '..', 'tests')).forEach((file) => {
    const source = fs.readFileSync(file, 'utf8');
    if (path.basename(file) === path.basename(__filename)) return;
    const guarded = guardedIn(source);
    pluginsNamedByIdentity(source, ids).filter((id) => !guarded.includes(id))
      .forEach((id) => violations.push(`${path.relative(ROOT, file)} → ${id}`));
    if (dynamicPluginLoad(source)) violations.push(`${path.relative(ROOT, file)} → a plugin folder named by a variable`);
  });
  assert.deepEqual(violations, []);
});

test('rule 19: the identity guard sees fake packages, loops, lookups and variable paths, ties a variable guard to its own loop, and leaves synthetic manifests of test-only ids alone', () => {
  const ids = ['linen', 'sas', 'neat'];
  assert.deepEqual(pluginsNamedByIdentity("const h = require('./pluginPackagesFixture');\nconst D = { id: 'linen', serverCode: 'x' };", ids), ['linen']);
  assert.deepEqual(pluginsNamedByIdentity("const ROWS = [{ id: 'linen' }];", ids), []);
  assert.deepEqual(pluginsNamedByIdentity("const db = testDb({ seeded: true, plugins: ['neat', 'linen'] });", ids), ['linen', 'neat']);
  assert.deepEqual(pluginsNamedByIdentity("const RELYING = ['linen', 'sas'];\nfor (const id of RELYING) readSourceManifest(id);", ids), ['linen', 'sas']);
  assert.deepEqual(pluginsNamedByIdentity("for (const fact of ['linen']) assert.ok(readiness(fact));", ids), []);
  assert.deepEqual(pluginsNamedByIdentity("const KEPT = ['linen'];\nassert.deepEqual(got, KEPT);", ids), []);
  assert.deepEqual(pluginsNamedByIdentity("for (const id of ['sas', 'x']) { applyPluginSchema(db, id); }", ids), ['sas']);
  assert.deepEqual(pluginsNamedByIdentity("['linen', 'sas'].forEach((id) => require(`./x/${id}`));", ids), ['linen', 'sas']);
  assert.deepEqual(pluginsNamedByIdentity("const R = { id: 'fx-linen' }; assert.equal(row.channel, 'sas');", ids), []);
  assert.deepEqual(pluginsNamedByIdentity("// { id: 'linen' }\nconst m = h.manifest('fx-sas', '1.0.0');", ids), []);
  // the reviewer's probes: each must be flagged
  assert.deepEqual(pluginsNamedByIdentity("for (const p of ['neat']) test(p, { skip: skipWithout([p]) }, () => { require(`../plugins/${p}`); });\nconst h = require('./pluginPackagesFixture');\nconst F = { id: 'linen', serverCode: 'x' };", ids), ['linen']);
  assert.deepEqual(pluginsNamedByIdentity("require('../plugins').find((m) => m.id === 'linen');", ids), ['linen']);
  assert.deepEqual(pluginsNamedByIdentity("const m = findPlugin('sas').manifest;", ids), ['sas']);
  assert.deepEqual(pluginsNamedByIdentity("applyPluginSchema(db, 'neat');", ids), ['neat']);
  assert.deepEqual(pluginsNamedByIdentity("const IDS = ['linen', 'sas'];\nIDS.filter((id) => id !== 'x').forEach(load);\nfunction load(id) {}", ids), []);
  assert.deepEqual(pluginsNamedByIdentity("const IDS = ['linen', 'sas'];\nIDS.filter((id) => id !== 'x').forEach((id) => require(`./x/${id}`));", ids), ['linen', 'sas']);
  assert.deepEqual(pluginsNamedByIdentity("expect(list.find((p) => p.id === 'neat').plan).toBe(1); body.find((p) => p.id === 'sas');", ids), ['neat']);
  // 2026-12-10 (loop 2 round 4 suites-ci-e4): a manifest looked up and kept in a variable is read later, so it names the plugin as much as a dereferenced one.
  assert.deepEqual(pluginsNamedByIdentity("const manifest = manifests.find((m) => m.id === 'neat');\nassert.ok(manifest.surfaces);", ids), ['neat']);
  assert.deepEqual(pluginsNamedByIdentity("let found = list.find((i) => i.id === 'linen');", ids), ['linen']);
  assert.deepEqual(pluginsNamedByIdentity("const MODULES = require('../plugins');\nMODULES.find((m) => m.id === 'sas'); body.find((p) => p.id === 'neat');", ids), ['sas']);
  assert.deepEqual(dynamicLoadVariables("test('a', { skip: skipWithout(['neat']) }, () => {});\nrequire(`../plugins/${id}`);"), ['id']);
  assert.deepEqual(dynamicLoadVariables("const ID = 'linen';\nrequire(path.join(__dirname, '..', 'plugins', ID, 'x'));"), ['ID']);
  assert.deepEqual(dynamicLoadVariables("for (const id of L) { test('a', { skip: skipWithout([id]) }, () => { require(`../plugins/${id}`); }); }"), []);
  assert.deepEqual(dynamicLoadVariables("path.join(SRC_PLUGINS, id, 'manifest.json')"), ['id']);
  assert.deepEqual(dynamicLoadVariables(["require('../plugins/", "linen')"].join('')), []);
  assert.deepEqual(dynamicLoadVariables('path.relative(SRC_PLUGINS, full)'), []);
});

// An optionalPlugin load lets a file load without the plugin; the tests that then fail must say so, or the
// file would be green with a plugin that is absent only because nothing exercised it.
// specs/plugins/plugin-removal-resilience.md rule 31 (loop r3, 2026-12-09) — the guard is judged per TEST: a file with one guarded
// test and one unguarded is flagged, the unguarded one being any top-level block that uses the loaded binding or a name
// destructured from it.
const OPTIONAL_LOAD = /(?:const|let)\s+(\w+|\{[^}]*\})\s*=\s*optionalPlugin\(\(\) => require\(['"]([^'"]+)['"]\)\)/g;
const namesOf = (pattern) => (/^\{/.test(pattern) ? pattern.slice(1, -1).split(',').map((x) => x.split(':').pop().trim()).filter(Boolean) : [pattern]);
function optionalLoads(source) {
  const loads = [...source.matchAll(OPTIONAL_LOAD)].map((m) => ({ path: m[2], names: new Set(namesOf(m[1])) }));
  loads.forEach((load) => {
    for (let grown = true; grown;) {
      grown = false;
      [...source.matchAll(/(?:const|let)\s+(\w+|\{[^}]*\})\s*=\s*(\w+)\b[^;\n]*;/g)].forEach((m) => {
        if (!load.names.has(m[2])) return;
        namesOf(m[1]).forEach((name) => { if (!load.names.has(name)) { load.names.add(name); grown = true; } });
      });
    }
  });
  return loads;
}
// A name inside a string (a test title, a message) is not a use of the binding.
const withoutText = (code) => code.replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''")
  .replace(/`(?:\\.|[^`\\])*`/g, (t) => (t.match(/\$\{[^}]*\}/g) || []).join(' '));
const HANDS_ON = /(?:const|let)\s+(?:\w+|\{[^}]*\})\s*=\s*(?:optionalPlugin\(\(\) => require\(['"][^'"]+['"]\)\)|\w+)\s*;/g;
/** → the `<id>` of every optionalPlugin load whose binding is used by a top-level block that does not guard `<id>`. */
function unguardedOptionalUses(source, ids) {
  const code = source.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n');
  const found = [];
  optionalLoads(code).forEach((load) => {
    const id = ids.find((p) => load.path.includes(`/${p}/`) || load.path.endsWith(`/${p}`));
    if (!id) return;
    scopesOf(code).forEach((scope, index) => {
      // The preamble also declares the binding and hands its names on: only what it does with them counts.
      const bare = withoutText(index === 0 ? scope.text.replace(HANDS_ON, '') : scope.text);
      const uses = [...load.names].some((name) => new RegExp(`(?<![\\w.])${name}\\b`).test(bare));
      if (uses && !scope.guards.includes(id)) found.push(`${id} (${scope.text.split('\n')[0].trim().slice(0, 70)})`);
    });
  });
  return found;
}

test('rules 3, 4: a file that loads a plugin with optionalPlugin marks the tests that need it', () => {
  const ids = listPlugins();
  const unmarked = [];
  const scan = (dir, ownerOf) => testFiles(dir).filter((file) => file.endsWith('.test.js')).forEach((file) => {
    const source = fs.readFileSync(file, 'utf8');
    const guarded = guardedIn(source);
    [...source.matchAll(/optionalPlugin\(\(\) => require\(['"]([^'"]+)['"]\)\)/g)].forEach((m) => {
      const id = ids.concat(CATALOG_ORDER).find((p) => m[1].includes(`/${p}/`) || m[1].endsWith(`/${p}`));
      if (id && id !== ownerOf(file) && !guarded.includes(id)) unmarked.push(`${path.relative(ROOT, file)} → ${id}`);
    });
    unguardedOptionalUses(source, ids.concat(CATALOG_ORDER)).filter((entry) => !entry.startsWith(`${ownerOf(file)} `))
      .forEach((entry) => unmarked.push(`${path.relative(ROOT, file)} → ${entry}`));
  });
  scan(path.join(SERVER_PLUGINS, '..', 'tests'), () => null);
  ids.forEach((id) => {
    const dir = path.join(SERVER_PLUGINS, id, 'tests');
    if (fs.existsSync(dir)) scan(dir, () => id);
  });
  assert.deepEqual(unmarked, []);
});

test('rule 31: a test that uses an optionalPlugin binding (or a name destructured from it) carries its own guard', () => {
  const ids = ['fx-linen', 'fx-sas'];
  const head = [
    "const { optionalPlugin, skipWithout } = require('x');",
    "const J = optionalPlugin(() => require('../plugins/fx-linen/tests/fixture'));",
    'const { free, fiche } = J;',
  ];
  const guarded = "test('a', { skip: skipWithout(['fx-linen']) }, () => { free(1); });";
  const bare = "test('b', () => { fiche(2); });";
  assert.deepEqual(unguardedOptionalUses([...head, guarded, bare].join('\n'), ids), ["fx-linen (test('b', () => { fiche(2); });)"]);
  assert.deepEqual(unguardedOptionalUses([...head, guarded, guarded.replace("'a'", "'c'")].join('\n'), ids), []);
  assert.deepEqual(unguardedOptionalUses([...head, "for (const k of [1]) {", "  test(`k ${k}`, () => { free(k); });", '}'].join('\n'), ids), ["fx-linen (for (const k of [1]) {)"]);
  assert.deepEqual(unguardedOptionalUses([...head, "test('d', () => { assert.ok(1); });"].join('\n'), ids), []);
  assert.deepEqual(unguardedOptionalUses([...head, "test('e', { skip: skipWithout(['fx-sas']) }, () => { J.x(); });"].join('\n'), ids), ["fx-linen (test('e', { skip: skipWithout(['fx-sas']) }, () => { J.x(); });)"]);
});

test('rule 31 (preamble): a top-level use of the binding with no guard anywhere in the file is flagged', () => {
  const ids = ['fx-linen', 'fx-sas'];
  const head = [
    "const { optionalPlugin, skipWithout } = require('x');",
    "const J = optionalPlugin(() => require('../plugins/fx-linen/tests/fixture'));",
    'const { free, db } = J;',
  ];
  assert.deepEqual(unguardedOptionalUses([...head, "db.prepare('x').run();", "test('a', () => { assert.ok(1); });"].join('\n'), ids), ["fx-linen (const { optionalPlugin, skipWithout } = require('x');)"]);
  assert.deepEqual(unguardedOptionalUses([...head, "db.prepare('x').run();", "test('a', { skip: skipWithout(['fx-linen']) }, () => { free(1); });"].join('\n'), ids), []);
  assert.deepEqual(unguardedOptionalUses([...head, "test('a', () => { assert.ok(1); });"].join('\n'), ids), []);
});

// Rule 31 (fixture importers, loop Dec r2 suites-ci-b1): a test file that imports a non-test module which loads a plugin with
// optionalPlugin runs that plugin's code through the fixture, so it names the plugin in a guard — or carries the one documented
// exemption token because it only uses the fixture for core behaviour and is green in the plugin's removal cell.
const FIXTURE_EXEMPT = 'removal-matrix: fixture-core-only';
const requiresModule = (source, name) => new RegExp(`require\\(['"][^'"]*/${name}(?:\\.js)?['"]\\)`).test(source);
/** → { <fixture module name>: [plugin ids it loads directly] } for the non-test modules of `files` (path → source). */
function fixtureModules(files, ids) {
  const fixtures = {};
  Object.entries(files).filter(([file]) => !file.endsWith('.test.js')).forEach(([file, source]) => {
    const own = [...source.matchAll(/optionalPlugin\(\(\) => require\(['"]([^'"]+)['"]\)\)/g)]
      .map((m) => ids.find((p) => m[1].includes(`/${p}/`) || m[1].endsWith(`/${p}`))).filter(Boolean);
    if (own.length) fixtures[path.basename(file, '.js')] = [...new Set(own)];
  });
  return fixtures;
}
/** → `<id> via <fixture>` for every plugin a test file loads through a fixture without naming it in a guard (and without the exemption token). */
function unguardedFixtureImports(source, fixtures) {
  if (source.includes(FIXTURE_EXEMPT)) return [];
  const guarded = guardedIn(source);
  return Object.keys(fixtures).filter((name) => requiresModule(source, name))
    .flatMap((name) => fixtures[name].filter((id) => !guarded.includes(id)).map((id) => `${id} via ${name}`));
}

test('rule 31 (fixture importers): a core test importing a fixture that loads a plugin names it in a guard or carries the exemption token', () => {
  const ids = ['fx-linen', 'fx-sas'];
  const fixtures = fixtureModules({
    '/t/linenFixture.js': "const J = optionalPlugin(() => require('../plugins/fx-linen/tests/fixture'));",
    '/t/plain.js': "module.exports = {};",
  }, ids);
  assert.deepEqual(fixtures, { linenFixture: ['fx-linen'] });
  const importer = "const { build } = require('./linenFixture');\n";
  assert.deepEqual(unguardedFixtureImports(`${importer}test('a', () => { build(); });`, fixtures), ['fx-linen via linenFixture']);
  assert.deepEqual(unguardedFixtureImports(`// ${FIXTURE_EXEMPT}\n${importer}test('a', () => { build(); });`, fixtures), []);
  assert.deepEqual(unguardedFixtureImports(`${importer}test('a', { skip: skipWithout(['fx-linen']) }, () => { build(); });`, fixtures), []);
  assert.deepEqual(unguardedFixtureImports(`${importer}if (!requirePlugins(['fx-linen'])) return;`, fixtures), []);
  assert.deepEqual(unguardedFixtureImports("const x = require('./plain');", fixtures), []);
});

test('rule 31 (fixture importers): every core test file that imports a plugin-loading fixture names the plugin or is exempted', () => {
  const ids = listPlugins().concat(CATALOG_ORDER);
  const files = {};
  testFiles(path.join(SERVER_PLUGINS, '..', 'tests')).forEach((file) => { files[file] = fs.readFileSync(file, 'utf8'); });
  const fixtures = fixtureModules(files, ids);
  const unmarked = [];
  Object.entries(files).filter(([file]) => file.endsWith('.test.js')).forEach(([file, source]) => {
    unguardedFixtureImports(source, fixtures)
      .forEach((entry) => unmarked.push(`${path.relative(ROOT, file)} → ${entry}`));
  });
  assert.deepEqual(unmarked, []);
});

test('rule 4: a missing plugin is named, a shipped one is not', { skip: skipWithoutAnyPlugin() }, () => {
  const present = listPlugins()[0];
  assert.deepEqual(missingPlugins([present, 'not-a-plugin']), ['not-a-plugin']);
  assert.deepEqual(missingPlugins(listPlugins()), []);
  assert.equal(skipWithout([present]), false);
  assert.equal(skipWithout([present, 'not-a-plugin']), 'requires not-a-plugin');
});

test('rule 20: the snapshot server port is a flag of the cell, port + 2 by default', () => {
  const source = fs.readFileSync(path.join(ROOT, 'scripts', 'plugin-removal.mjs'), 'utf8');
  assert.match(source, /const snapshotPort = Number\(flag\('--snapshot-port', String\(port \+ 2\)\)\)/);
  assert.match(source, /SNAPSHOT_PORT: String\(snapshotPort\)/);
  assert.doesNotMatch(source, /SNAPSHOT_PORT: String\(port \+ 2\)/);
});

// specs/plugins/plugin-removal-resilience.md rule 25 (loop r1 R2b, 2026-11-28) — a guard covers its own test, not the file.
test('rule 25: a skipWithout on one test does not cover a plugin another test of the file reads', () => {
  const ids = ['fx-linen', 'fx-sas'];
  const file = [
    "const { skipWithout } = require('x');",
    "test('a', { skip: skipWithout(['fx-linen']) }, () => {",
    "  require('../plugins/fx-linen/index.js');",
    '});',
    '',
    "test('b', () => {",
    "  require('../plugins/fx-linen/index.js');",
    '});',
  ].join('\n');
  assert.deepEqual(unguardedIn(file, (text) => pluginsNamedBy(text, ids)), ['fx-linen']);
  assert.deepEqual(unguardedIn(file.replace("test('b', () => {", "test('b', { skip: skipWithout(['fx-linen']) }, () => {"), (text) => pluginsNamedBy(text, ids)), []);
  // a guard declared once before the tests covers them all; a helper in the preamble is judged by the whole file
  assert.deepEqual(unguardedIn(`const NEEDS = { skip: skipWithout(['fx-sas']) };\ntest('c', NEEDS, () => { require('../plugins/fx-sas/x.js'); });`, (text) => pluginsNamedBy(text, ids)), []);
  assert.deepEqual(unguardedIn(`const load = () => require('../plugins/fx-sas/x.js');\ntest('c', { skip: skipWithout(['fx-sas']) }, () => { load(); });`, (text) => pluginsNamedBy(text, ids)), []);
});

test('rule 25: an id held in a constant and handed to a loader names that plugin, unless a guard takes the same variable', () => {
  const ids = ['linen', 'sas'];
  assert.deepEqual(pluginsNamedByIdentity("const id = 'sas';\nawait buildPackage(id, out);", ids), ['sas']);
  assert.deepEqual(pluginsNamedByIdentity("const ID = 'linen';\nreadSourceManifest(ID);", ids), ['linen']);
  assert.deepEqual(pluginsNamedByIdentity("const id = 'sas';\ntest('a', { skip: skipWithout([id]) }, () => buildPackage(id, out));", ids), []);
  assert.deepEqual(pluginsNamedByIdentity("const id = 'sas';\nassert.equal(row.channel, id);", ids), []);
});

// specs/plugins/plugin-removal-resilience.md rule 24 (loop r1 R2a, 2026-11-28) — the cells' seed issues vouchers, so their environment holds the pepper.
test('rule 24: the cell and the sweep both run their steps with a GIFT_VOUCHER_PEPPER', () => {
  const source = fs.readFileSync(path.join(ROOT, 'scripts', 'plugin-removal.mjs'), 'utf8');
  const baseEnvs = source.match(/const baseEnv = \{[^}]*\};/g);
  assert.equal(baseEnvs.length, 2, 'the cell and the sweep');
  baseEnvs.forEach((line) => assert.match(line, /GIFT_VOUCHER_PEPPER: REMOVAL_PEPPER/));
  assert.match(source, /const REMOVAL_PEPPER = '[^']{16,}'/);
});

// specs/plugins/plugin-removal-resilience.md rule 26 (loop r1 R2c, 2026-11-28) — the sweep tries a plugin's blocker once its dependants are off.
test('rule 26: the toggle sweep expects REQUIRED_BY first and the plugin\'s own blocker only after deactivating its dependants', () => {
  const source = fs.readFileSync(path.join(ROOT, 'e2e', 'removal', 'toggle-sweep.spec.js'), 'utf8');
  const required = source.indexOf("toBe('REQUIRED_BY')");
  const dependants = source.indexOf('group.slice(1).reverse()');
  const blocker = source.indexOf('blocker.cause()');
  assert.ok(required > 0 && required < dependants && dependants < blocker, 'REQUIRED_BY, then the dependants, then the blocker');
});

// specs/plugins/plugin-removal-resilience.md rule 28 (loop r2 RR2-12, 2026-11-28) — a group holding the feed writes its seed back.
test('rule 28: the toggle sweep writes the Google Vacation Rentals seed back before its first move and after a purge reinstall, ahead of every expectCatchUp', () => {
  const source = fs.readFileSync(path.join(ROOT, 'e2e', 'removal', 'toggle-sweep.spec.js'), 'utf8');
  const helper = source.indexOf('const reseedFeed');
  const firstCatchUp = source.indexOf('await expectCatchUp(beforeActivation');
  const firstCall = source.indexOf('    reseedFeed();');
  const afterPurge = source.indexOf('reseedFeed();', source.indexOf('after the purge`);'));
  assert.ok(helper > 0 && firstCall > helper && firstCall < firstCatchUp, 'the reseed runs at the start of the case, before the first catch-up expectation');
  assert.ok(afterPurge > source.indexOf('after the purge`);'), 'and again right after the reinstall that follows a purge');
  const body = source.slice(helper, source.indexOf('const expectCatchUp'));
  assert.match(body, /partnerId/);
  assert.match(body, /enabled: true/);
  assert.match(body, /group\.includes\('google-vacation-rentals'\)/);
});
