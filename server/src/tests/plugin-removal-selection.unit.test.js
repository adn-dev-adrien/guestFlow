// specs/plugins/plugin-removal-resilience.md rules 33, 34 — which server tests a removal cell runs, and the bare pass.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const tool = () => import(path.join(ROOT, 'scripts', 'plugin-removal.mjs'));
const selection = () => import(path.join(ROOT, 'scripts', 'plugin-removal-selection.mjs'));
const tokens = require('../../../scripts/plugin-removal-tokens.cjs');

const SERVER_REL = 'server/src/plugins';
const CLIENT_REL = 'client/src/plugins';
const write = (root, file, text) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};

// A tree of three plugins — `fx-a` (removed), `fx-b` (requires fx-a), `fx-c` (alone) — and core tests that reach them in each way.
function fixtureTree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-selection-'));
  const manifest = (id, requires = []) => JSON.stringify({ id, requires: requires.map((r) => ({ id: r })) });
  write(root, 'server/src/plugins/fx-a/manifest.json', manifest('fx-a'));
  write(root, 'server/src/plugins/fx-b/manifest.json', manifest('fx-b', ['fx-a']));
  write(root, 'server/src/plugins/fx-c/manifest.json', manifest('fx-c'));
  write(root, 'server/src/plugins/fx-a/tests/own.unit.test.js', "require('../index');");
  write(root, 'server/src/plugins/fx-b/tests/depends.unit.test.js', 'assert.ok(1);');
  write(root, 'server/src/plugins/fx-b/apps/web/node_modules/x/tests/vendored.test.js', 'x');
  write(root, 'server/src/plugins/fx-c/tests/alone.unit.test.js', 'assert.ok(1);');
  write(root, 'server/src/plugins/fx-c/tests/nested/ignored.unit.test.js', 'assert.ok(1);');
  write(root, 'server/src/tests/names-id.unit.test.js', "const x = require('../plugins/fx-a/index');");
  write(root, 'server/src/tests/names-id-in-url.unit.test.js', "await get('/api/plugins/fx-a/install');");
  write(root, 'server/src/tests/looks-alike.unit.test.js', "const y = 'fx-aa'; const z = 'not-fx-a';");
  write(root, 'server/src/tests/route.unit.test.js', "await get(`/api/reservations/${id}/fx-gate`);");
  write(root, 'server/src/tests/mount.unit.test.js', "await get('/api/fx-mount/list');");
  write(root, 'server/src/tests/table.unit.test.js', "db.prepare('SELECT * FROM fx_a_rows').all();");
  write(root, 'server/src/tests/generic.unit.test.js', "const { listPlugins } = require('../plugins/sdk/testing');");
  write(root, 'server/src/tests/plugin-list.unit.test.js', "const mods = require('../plugins');");
  write(root, 'server/src/tests/unrelated.unit.test.js', "assert.equal(1 + 1, 2); const c = 'fx-c';");
  write(root, 'server/src/tests/fixture-helper.js', "const id = 'fx-a';");
  write(root, 'server/package.json', JSON.stringify({ scripts: { test: 'node --test --test-concurrency=4 --require ./pre.js "src/tests/**/*.test.js" "src/plugins/**/tests/*.test.js"' } }));
  return root;
}
const FOOTPRINTS = { 'fx-a': { mounts: ['/api/fx-mount'], routes: ['/api/reservations/:id/fx-gate'], webhooks: [], tables: ['fx_a_rows'] } };

// specs/plugins/plugin-removal-resilience.md rule 33 (a)
test('rule 33 (a): a file naming a removed plugin — id as a whole token, a route prefix, a table of its erasure — is selected, with its criterion', async () => {
  const { selectTests } = await selection();
  const root = fixtureTree();
  try {
    const by = Object.fromEntries(selectTests(root, ['fx-a'], FOOTPRINTS).map((e) => [e.file, e.criteria]));
    assert.deepEqual(by['src/tests/names-id.unit.test.js'], ['names fx-a']);
    assert.deepEqual(by['src/tests/names-id-in-url.unit.test.js'], ['names fx-a']);
    assert.deepEqual(by['src/tests/route.unit.test.js'], ['fx-a route /api/reservations/:id/fx-gate']);
    assert.deepEqual(by['src/tests/mount.unit.test.js'], ['fx-a route /api/fx-mount']);
    assert.deepEqual(by['src/tests/table.unit.test.js'], ['fx-a table fx_a_rows']);
    assert.ok(!('src/tests/looks-alike.unit.test.js' in by), 'fx-aa and not-fx-a are other tokens');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// specs/plugins/plugin-removal-resilience.md rule 33 (b)
test('rule 33 (b): the whole test folder of a surviving plugin whose code names a removed one is selected, on a cascade-closed removal set; a removed plugin\'s own folder never', async () => {
  const { selectTests } = await selection();
  const root = fixtureTree();
  try {
    write(root, 'server/src/plugins/fx-c/controller.js', "if (registry.isLive('fx-a')) { run(); }");
    write(root, 'server/src/plugins/fx-e/manifest.json', JSON.stringify({ id: 'fx-e', requires: [] }));
    write(root, 'server/src/plugins/fx-e/controller.js', 'module.exports = {};');
    write(root, 'server/src/plugins/fx-e/tests/quiet.unit.test.js', 'assert.ok(1);');
    write(root, 'server/src/plugins/fx-f/manifest.json', JSON.stringify({ id: 'fx-f', requires: [] }));
    write(root, 'server/src/plugins/fx-f/tests/helper.js', "const id = 'fx-a';");
    write(root, 'server/src/plugins/fx-f/tests/own.unit.test.js', 'assert.ok(1);');
    // fx-b requires fx-a: the cascade removes it with fx-a, so the removed set is the closed one.
    const files = selectTests(root, ['fx-a', 'fx-b'], FOOTPRINTS);
    const by = Object.fromEntries(files.map((e) => [e.file, e.criteria]));
    assert.match(by['src/plugins/fx-c/tests/alone.unit.test.js'][0], /^folder of fx-c, whose code uses a removed plugin \(names fx-a, server\/src\/plugins\/fx-c\/controller\.js\)$/);
    assert.ok(!('src/plugins/fx-e/tests/quiet.unit.test.js' in by), 'a plugin whose code names no removed plugin is left out');
    assert.ok(!('src/plugins/fx-f/tests/own.unit.test.js' in by), 'a name in a plugin\'s own tests/ is not its production code');
    assert.ok(!files.some((e) => e.file.startsWith('src/plugins/fx-a/') || e.file.startsWith('src/plugins/fx-b/')), 'the removed plugins\' tests are not run');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// specs/plugins/plugin-removal-resilience.md rule 33 (a), (c)
test('rule 33 (a), (c): a test whose shared fixture names a removed plugin or reads the plugin set is selected, transitively, with the fixture path', async () => {
  const { selectTests, fixtureClosure } = await selection();
  const root = fixtureTree();
  try {
    write(root, 'server/src/tests/fx/inner.js', "registry.ensure('fx-a');");
    write(root, 'server/src/tests/fx/outer.js', "const inner = require('./inner');");
    write(root, 'server/src/tests/fx/generic.js', 'applyPluginSchema(db, id);');
    write(root, 'server/src/tests/fx/prod-only.js', "const p = require('../../plugins/fx-c/controller');");
    write(root, 'server/src/plugins/fx-c/controller.js', "const x = 'fx-a-not-a-token-here';");
    write(root, 'server/src/tests/via-fixture.unit.test.js', "const f = require('./fx/outer');");
    write(root, 'server/src/tests/via-generic-fixture.unit.test.js', "import f from './fx/generic';");
    write(root, 'server/src/tests/via-production.unit.test.js', "const f = require('./fx/prod-only');");
    write(root, 'server/src/plugins/fx-c/tests/shared.unit.test.js', "const f = require('../../../tests/fx/outer');");
    const by = Object.fromEntries(selectTests(root, ['fx-a', 'fx-b'], FOOTPRINTS).map((e) => [e.file, e.criteria]));
    assert.deepEqual(by['src/tests/via-fixture.unit.test.js'], ['names fx-a (fixture src/tests/fx/inner.js)']);
    assert.match(by['src/tests/via-generic-fixture.unit.test.js'][0], /^reads the plugin set \(applyPluginSchema.*\) \(fixture src\/tests\/fx\/generic\.js\)$/);
    assert.ok(by['src/plugins/fx-c/tests/shared.unit.test.js'].some((c) => c.endsWith('(fixture src/tests/fx/inner.js)')), 'a plugin test reaches a core fixture');
    assert.ok(!('src/tests/via-production.unit.test.js' in by), 'a production file is not followed');
    assert.deepEqual(fixtureClosure(path.join(root, 'server/src/tests/via-fixture.unit.test.js')).map((f) => path.basename(f)), ['inner.js', 'outer.js']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// specs/plugins/plugin-removal-resilience.md rule 33 (c)
test('rule 33 (c): a loader reached by any relative path, and a walk over the plugin folders, read the plugin set', async () => {
  const { selectTests } = await selection();
  const root = fixtureTree();
  try {
    write(root, 'server/src/plugins/loader.js', 'module.exports = {};');
    write(root, 'server/src/plugins/host.js', 'module.exports = {};');
    write(root, 'server/src/plugins/fx-c/tests/relative-loader.unit.test.js', "const loader = require('../../loader'); loader.roleMatchers();");
    write(root, 'server/src/tests/relative-host.unit.test.js', "const host = require('../plugins/host');");
    write(root, 'server/src/tests/walks.unit.test.js', "fs.readdirSync(PLUGINS_DIR).forEach(run);");
    write(root, 'server/src/tests/walks-joined.unit.test.js', "const dir = path.join(__dirname, '..', 'plugins'); fs.readdirSync(dir);");
    write(root, 'server/src/tests/reads-other-dir.unit.test.js', "fs.readdirSync(path.join(__dirname, 'fixtures'));");
    write(root, 'server/src/tests/own-loader.unit.test.js', "const loader = require('./loader');");
    write(root, 'server/src/tests/loader.js', 'module.exports = {};');
    const by = Object.fromEntries(selectTests(root, ['fx-a', 'fx-b'], FOOTPRINTS).map((e) => [e.file, e.criteria]));
    ['src/plugins/fx-c/tests/relative-loader.unit.test.js', 'src/tests/relative-host.unit.test.js', 'src/tests/walks.unit.test.js', 'src/tests/walks-joined.unit.test.js']
      .forEach((file) => assert.match((by[file] || [''])[0], /^reads the plugin set/, file));
    assert.ok(!('src/tests/reads-other-dir.unit.test.js' in by));
    assert.ok(!('src/tests/own-loader.unit.test.js' in by), 'a loader of the tests folder is not the plugin loader');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// specs/plugins/plugin-removal-resilience.md rule 33 (c)
test('rule 33 (c): a file that reads the plugin set generically is selected; one that names no plugin is not', async () => {
  const { selectTests } = await selection();
  const root = fixtureTree();
  try {
    const by = Object.fromEntries(selectTests(root, ['fx-a'], FOOTPRINTS).map((e) => [e.file, e.criteria]));
    assert.match(by['src/tests/generic.unit.test.js'][0], /^reads the plugin set \(listPlugins\)$/);
    assert.match(by['src/tests/plugin-list.unit.test.js'][0], /^reads the plugin set/);
    assert.ok(!('src/tests/unrelated.unit.test.js' in by));
    assert.ok(!('src/plugins/fx-c/tests/nested/ignored.unit.test.js' in by));
    assert.ok(!('src/tests/fixture-helper.js' in by), 'only *.test.js files run');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// specs/plugins/plugin-removal-resilience.md rule 33 (c): the guard and the selection share one list.
test('rule 33 (c): the static guard and the selection import the one token list, and a token of it selects a file', async () => {
  const { GENERIC_PLUGIN_TOKENS } = await selection();
  assert.equal(GENERIC_PLUGIN_TOKENS, tokens.GENERIC_PLUGIN_TOKENS, 'one constant, not a copy');
  const guard = fs.readFileSync(path.join(__dirname, 'plugin-removal-matrix.unit.test.js'), 'utf8');
  assert.match(guard, /require\('\.\.\/\.\.\/\.\.\/scripts\/plugin-removal-tokens\.cjs'\)/);
  [...tokens.LOADER_FUNCTIONS, tokens.PACKAGES_FIXTURE, 'missingPlugins'].forEach((word) => {
    assert.ok(GENERIC_PLUGIN_TOKENS.some((re) => re.test(`x = ${word}(a);`)), `${word} widens the selection`);
  });
  tokens.GUARD_FUNCTIONS.forEach((word) => assert.ok(guard.includes('GUARD_FUNCTIONS'), word));
});

// specs/plugins/plugin-removal-resilience.md rule 33 — the cell runs the package's own `npm test`, on the chosen files.
test('rule 33: the selection runs through the server package\'s own test command, so preload and reporters are the full run\'s', async () => {
  const { testCommand } = await selection();
  const real = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'package.json'), 'utf8'));
  const head = real.scripts.test.slice(0, real.scripts.test.indexOf('"src/tests/**')).replace('--test-timeout=60000', '--test-timeout=180000');
  const command = testCommand(real, ['src/tests/a.test.js', 'src/plugins/x/tests/b.test.js'], 180000);
  assert.ok(command.startsWith(head));
  assert.match(command, / --test-timeout=180000 /, 'rule 36: node\'s own cap follows the matrix\'s, not npm test\'s 60 s');
  assert.equal(testCommand(real, null, 180000), `${head}"src/tests/**/*.test.js" "src/plugins/**/tests/*.test.js"`, 'null = the whole suite');
  assert.ok(command.endsWith('"src/tests/a.test.js" "src/plugins/x/tests/b.test.js"'));
  assert.doesNotMatch(command, /\*\*/);
  assert.throws(() => testCommand({ scripts: { test: 'node --test x.js' } }, [], 180000), /no longer ends with the two test globs/);
  assert.throws(() => testCommand(real, [], 180000), /the selection is empty/, 'an empty list never falls back to node\'s own discovery');
});

// specs/plugins/plugin-removal-resilience.md rule 33 — the cell prints the count and the criteria, and `--full-suite` keeps the old run.
test('rule 33: `cell` prints how many files it selected and why, and `--full-suite` still runs the whole server suite', () => {
  const source = fs.readFileSync(path.join(ROOT, 'scripts', 'plugin-removal.mjs'), 'utf8');
  assert.match(source, /args\.includes\('--full-suite'\)/);
  assert.match(source, /'--full-suite'\)\) \{\n\s+serverSuite\(step, root, work, null\);/);
  assert.match(source, /server-suite\.selection\.log/);
  assert.match(source, /server test files selected for the removal of/);
});

// specs/plugins/plugin-removal-resilience.md rule 34
test('rule 34: `bare` empties both module lists and removes every plugin folder', async () => {
  const { removeAllPlugins, listPlugins } = await tool();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-bare-'));
  try {
    fs.mkdirSync(path.join(root, 'server', 'src', 'plugins'), { recursive: true });
    fs.mkdirSync(path.join(root, 'client', 'src', 'plugins'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'server', 'src', 'plugins', 'index.js'), path.join(root, 'server', 'src', 'plugins', 'index.js'));
    fs.copyFileSync(path.join(ROOT, 'client', 'src', 'plugins', 'index.js'), path.join(root, 'client', 'src', 'plugins', 'index.js'));
    const ids = listPlugins(ROOT);
    ids.forEach((id) => {
      write(root, `${SERVER_REL}/${id}/manifest.json`, JSON.stringify({ id, requires: [] }));
      write(root, `${CLIENT_REL}/${id}/index.js`, '');
    });
    assert.deepEqual(removeAllPlugins(root), ids);
    assert.deepEqual(listPlugins(root), []);
    assert.deepEqual(fs.readdirSync(path.join(root, 'server', 'src', 'plugins')), ['index.js']);
    const server = fs.readFileSync(path.join(root, 'server', 'src', 'plugins', 'index.js'), 'utf8');
    const client = fs.readFileSync(path.join(root, 'client', 'src', 'plugins', 'index.js'), 'utf8');
    assert.doesNotMatch(server, /require\('\.\//);
    assert.match(server, /module\.exports = \[\s*\];/);
    assert.doesNotMatch(client, /^import \w+ from '\.\//m);
    assert.match(client, /const PLUGIN_MODULES = \[\];/);
    assert.doesNotThrow(() => new Function('module', 'require', server)({ exports: {} }, () => ({})));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
