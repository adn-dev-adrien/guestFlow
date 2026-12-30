// specs/plugins/plugin-removal-resilience.md rule 38 and specs/tech/ci-lite-local-proof.md rules 19-20 — the isolated pass on the touched server tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('node:child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const pass = () => import(path.join(ROOT, 'scripts', 'plugin-isolated-pass.mjs'));
const tool = () => import(path.join(ROOT, 'scripts', 'plugin-removal.mjs'));

const IDS = ['alpha', 'beta', 'gamma'];
const REQUIRES = { alpha: [], beta: ['alpha'], gamma: [] };

test('rule 38: a test the branch adds or modifies is touched, and so is one that loads a touched fixture', async () => {
  const { touchedServerTests } = await pass();
  const tests = ['src/tests/a.test.js', 'src/tests/b.test.js', 'src/plugins/beta/tests/c.test.js'];
  const closures = { 'src/tests/b.test.js': ['server/src/tests/helpers/db.js'], 'src/tests/a.test.js': [], 'src/plugins/beta/tests/c.test.js': ['server/src/tests/helpers/other.js'] };
  const closureOf = (f) => closures[f];
  assert.deepEqual(touchedServerTests({ changed: ['server/src/tests/a.test.js', 'README.md'], tests, closureOf: () => { throw new Error('no fixture changed: no closure to read'); } }), ['src/tests/a.test.js']);
  assert.deepEqual(touchedServerTests({ changed: ['server/src/tests/helpers/db.js'], tests, closureOf }), ['src/tests/b.test.js'], 'through a fixture');
  assert.deepEqual(touchedServerTests({ changed: ['server/src/plugins/beta/tests/c.test.js', 'server/src/tests/helpers/db.js'], tests, closureOf }), ['src/plugins/beta/tests/c.test.js', 'src/tests/b.test.js']);
  assert.deepEqual(touchedServerTests({ changed: ['server/src/routes/x.js'], tests, closureOf }), [], 'a production file touches no test');
});

test('rule 38: the plugins present are the declared ones and their requires, transitively', async () => {
  const { requiresClosure } = await pass();
  assert.deepEqual(requiresClosure(['beta'], REQUIRES), ['alpha', 'beta']);
  assert.deepEqual(requiresClosure(['gamma', 'beta'], { ...REQUIRES, alpha: ['gamma'] }), ['alpha', 'beta', 'gamma']);
  assert.deepEqual(requiresClosure([], REQUIRES), []);
});

test('rule 38: a declaration is what the guards are asked for at run time, however the list is written', async () => {
  const { declaredPlugins } = await pass();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-declared-'));
  const file = path.join(dir, 'server', 'src', 'tests', 'x.test.js');
  const out = path.join(dir, 'out.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(path.join(dir, 'server', 'src', 'tests', 'fixture.js'), `const { skipWithout } = require(${JSON.stringify(path.join(ROOT, 'server/src/plugins/sdk/testing'))});\nexports.needs = () => skipWithout(['gamma']);\n`);
  fs.writeFileSync(file, [
    `const { skipWithout, skipWithoutWholeCatalogue } = require(${JSON.stringify(path.join(ROOT, 'server/src/plugins/sdk/testing'))});`,
    "const A = 'alpha';",
    'skipWithout([A]);',
    "for (const id of ['beta', 'ghost']) skipWithout([id]);",
    "require('./fixture').needs();",
    'skipWithoutWholeCatalogue();',
  ].join('\n'));
  try {
    // Through the runner and the suite's own preload, which clears the application's variables from the test process.
    const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
    execFileSync(process.execPath, ['--test', '--require', './src/tests/setup/isolateDefaultDb.js', file], {
      cwd: path.join(ROOT, 'server'), stdio: 'ignore', env: { ...env, NODE_OPTIONS: `--require=${path.join(ROOT, 'scripts', 'record-declared-plugins.cjs')}`, REMOVAL_DECLARED_OUT: out },
    });
    const declared = declaredPlugins(fs.readFileSync(out, 'utf8'), IDS);
    assert.deepEqual([...declared.get('src/tests/x.test.js')], IDS, 'a constant, a loop, a fixture; not an unknown id');
    // The ids only: the recorded paths may contain any plugin's name (the removal matrix runs this in « cell_website-booking »).
    const ids = fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).flatMap((line) => JSON.parse(line)[1]);
    assert.deepEqual([...new Set(ids)].sort(), ['alpha', 'beta', 'gamma', 'ghost'], 'the whole-catalogue helper declares nothing');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rule 38: a file runs without what it does not own, then with what it declared, until nothing new is declared', async () => {
  const { nextGroups } = await pass();
  const core = 'src/tests/core.test.js';
  const own = 'src/plugins/beta/tests/own.test.js';
  const guarded = 'src/tests/guarded.test.js';
  const done = new Set();
  const next = (declared) => nextGroups({ files: [core, own, guarded], ids: IDS, requires: REQUIRES, declared: new Map(Object.entries(declared)), done });
  assert.deepEqual(next({}), [{ plugins: [], files: [core, guarded] }, { plugins: ['alpha', 'beta'], files: [own] }]);
  assert.deepEqual(next({ [guarded]: ['gamma'], [own]: ['alpha'] }), [{ plugins: ['gamma'], files: [guarded] }], 'a declaration equal to its own set adds no run');
  assert.deepEqual(next({ [guarded]: ['gamma', 'beta'], [own]: ['alpha'] }), [{ plugins: ['alpha', 'beta', 'gamma'], files: [guarded] }], 'a second guard seen once the first is met');
  assert.deepEqual(next({ [guarded]: ['gamma', 'beta'], [own]: ['alpha'] }), []);
});

test('ci-lite-local-proof rule 20: the zone is another day than Paris, before and after noon, in winter and in summer', async () => {
  const { otherDayZone } = await pass();
  const day = (zone, at) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(at);
  const cases = [
    ['winter, 11:59 in Paris', '2026-12-21T10:59:00Z', 'Pacific/Pago_Pago'], // date-literal-ok: the « now » handed to the function
    ['winter, noon in Paris', '2026-12-21T11:00:00Z', 'Pacific/Kiritimati'], // date-literal-ok: the « now » handed to the function
    ['summer, 11:59 in Paris', '2026-07-14T09:59:00Z', 'Pacific/Pago_Pago'], // date-literal-ok: the « now » handed to the function
    ['summer, noon in Paris', '2026-07-14T10:00:00Z', 'Pacific/Kiritimati'], // date-literal-ok: the « now » handed to the function
    ['winter, just after midnight in Paris', '2026-12-20T23:00:00Z', 'Pacific/Pago_Pago'], // date-literal-ok: the « now » handed to the function
    ['summer, 23:59 in Paris', '2026-07-14T21:59:00Z', 'Pacific/Kiritimati'], // date-literal-ok: the « now » handed to the function
  ];
  cases.forEach(([label, iso, zone]) => {
    const at = new Date(iso);
    assert.equal(otherDayZone(at), zone, label);
    assert.notEqual(day(zone, at), day('Europe/Paris', at), `${label}: ${zone} has to be on another date`);
  });
});

test('rule 38: keepOnlyPlugins leaves the plugins asked for in the folders and in both module lists, and restorePlugins brings the rest back', async () => {
  const { keepOnlyPlugins, restorePlugins } = await tool();
  const source = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-isolated-src-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-isolated-dst-'));
  const write = (dir, file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
  const [server, client] = [path.join('server', 'src', 'plugins'), path.join('client', 'src', 'plugins')];
  IDS.forEach((id) => {
    write(source, path.join(server, id, 'manifest.json'), JSON.stringify({ id }));
    write(source, path.join(client, id, 'index.js'), '');
  });
  write(source, path.join(server, 'index.js'), `module.exports = [\n${IDS.map((id) => `  require('./${id}'),`).join('\n')}\n];\n`);
  write(source, path.join(client, 'index.js'), `${IDS.map((id) => `import ${id} from './${id}';`).join('\n')}\n\nconst PLUGIN_MODULES = [${IDS.join(', ')}];\n`);
  write(source, 'scripts/plugins.lock.json', JSON.stringify({ plugins: { alpha: {}, beta: {} } }));
  const locked = () => Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'scripts/plugins.lock.json'), 'utf8')).plugins);
  fs.cpSync(source, root, { recursive: true });
  try {
    assert.deepEqual(keepOnlyPlugins(root, ['beta']), ['alpha', 'gamma']);
    assert.deepEqual(locked(), ['beta']);
    assert.deepEqual(fs.readdirSync(path.join(root, 'server/src/plugins')).sort(), ['beta', 'index.js']);
    assert.match(fs.readFileSync(path.join(root, 'server/src/plugins/index.js'), 'utf8'), /require\('\.\/beta'\)/);
    assert.doesNotMatch(fs.readFileSync(path.join(root, 'server/src/plugins/index.js'), 'utf8'), /alpha|gamma/);
    const client = fs.readFileSync(path.join(root, 'client/src/plugins/index.js'), 'utf8');
    assert.match(client, /const PLUGIN_MODULES = \[beta\];/);
    assert.doesNotMatch(client, /alpha|gamma/);
    restorePlugins(source, root);
    assert.deepEqual(locked(), ['alpha', 'beta']);
    assert.deepEqual(fs.readdirSync(path.join(root, 'client/src/plugins')).sort(), ['alpha', 'beta', 'gamma', 'index.js']);
    assert.equal(fs.readFileSync(path.join(root, 'client/src/plugins/index.js'), 'utf8'), fs.readFileSync(path.join(source, 'client/src/plugins/index.js'), 'utf8'));
    assert.deepEqual(keepOnlyPlugins(root, []), IDS);
    assert.match(fs.readFileSync(path.join(root, 'client/src/plugins/index.js'), 'utf8'), /const PLUGIN_MODULES = \[\];/);
  } finally {
    fs.rmSync(source, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ci-lite-local-proof rules 19-20: verify runs the isolated pass right after the server suite, or a named green no-op', async () => {
  const { buildVerifyPlan } = await import(path.join(ROOT, 'scripts', 'verify.mjs'));
  const names = (steps) => steps.map((s) => s.name);
  const touched = buildVerifyPlan({ base: 'origin/master', changed: ['server/src/tests/x.unit.test.js'] });
  const at = names(touched).indexOf('server suite');
  const step = touched[at + 1];
  assert.match(step.name, /^isolated pass: .*another day/);
  assert.equal(step.cmd, 'node scripts/plugin-removal.mjs isolated --base origin/master');
  assert.match(names(touched)[at + 2], /client suite, shard 1\/3/);
  const idle = buildVerifyPlan({ base: 'origin/master', changed: ['client/src/App.jsx'] });
  const noop = idle[names(idle).indexOf('server suite') + 1];
  assert.equal(noop.name, 'isolated pass, no server test touched by the branch');
  assert.equal(noop.noop, true);
});
