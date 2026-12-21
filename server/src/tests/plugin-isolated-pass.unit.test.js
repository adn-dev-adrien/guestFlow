// specs/plugins/plugin-removal-resilience.md rule 38 and specs/tech/ci-lite-local-proof.md rules 19-20 — the isolated pass on the touched server tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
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

test('rule 38: only a literal list of shipped plugins in a guard counts, never a comment', async () => {
  const { declaredPlugins } = await pass();
  const source = `
    // skipWithout(['gamma'])
    const { skipWithout } = require('x');
    test('a', { skip: skipWithout(['beta', "alpha", 'ghost']) }, () => {});
    requirePlugins(['gamma']);`;
  assert.deepEqual(declaredPlugins(source, IDS), ['alpha', 'beta', 'gamma']);
  assert.deepEqual(declaredPlugins("// requirePlugins(['alpha'])\nconst x = 1;", IDS), []);
  assert.deepEqual(declaredPlugins("skipWithout(['ghost'])", IDS), []);
});

test('rule 38: files are grouped by the set of plugins they run with — core none, a plugin its requires, a declaration once more', async () => {
  const { isolatedGroups } = await pass();
  const declared = { 'src/tests/core.test.js': [], 'src/tests/guarded.test.js': ['gamma'], 'src/plugins/beta/tests/own.test.js': [], 'src/plugins/beta/tests/more.test.js': ['gamma'], 'src/plugins/beta/tests/same.test.js': ['alpha'], 'src/plugins/gamma/tests/g.test.js': [] };
  const groups = isolatedGroups({ files: Object.keys(declared), ids: IDS, requires: REQUIRES, declaredOf: (f) => declared[f] });
  const by = (plugins) => groups.find((g) => g.plugins.join() === plugins);
  assert.deepEqual(by('').files, ['src/tests/core.test.js', 'src/tests/guarded.test.js'], 'core: no plugin at all, a guarded core test included');
  assert.deepEqual(by('').phases, ['core']);
  assert.deepEqual(by('alpha,beta').files, ['src/plugins/beta/tests/more.test.js', 'src/plugins/beta/tests/own.test.js', 'src/plugins/beta/tests/same.test.js'], 'a declaration equal to its own set adds no run');
  assert.deepEqual(by('alpha,beta').phases, ['plugin']);
  assert.deepEqual(by('gamma').files, ['src/plugins/gamma/tests/g.test.js', 'src/tests/guarded.test.js'], 'the declared set of a core test, and a plugin alone');
  assert.deepEqual(by('gamma').phases, ['declared', 'plugin']);
  assert.deepEqual(by('alpha,beta,gamma').files, ['src/plugins/beta/tests/more.test.js'], 'its own set plus what it declares');
  assert.equal(groups.length, 4);
});

test('ci-lite-local-proof rule 20: the zone is another day than Paris, before and after noon, in winter and in summer', async () => {
  const { otherDayZone } = await pass();
  const day = (zone, at) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(at);
  const cases = [
    ['winter, 11:59 in Paris', '2026-12-21T10:59:00Z', 'Pacific/Pago_Pago'],
    ['winter, noon in Paris', '2026-12-21T11:00:00Z', 'Pacific/Kiritimati'],
    ['summer, 11:59 in Paris', '2026-07-14T09:59:00Z', 'Pacific/Pago_Pago'],
    ['summer, noon in Paris', '2026-07-14T10:00:00Z', 'Pacific/Kiritimati'],
    ['winter, just after midnight in Paris', '2026-12-20T23:00:00Z', 'Pacific/Pago_Pago'],
    ['summer, 23:59 in Paris', '2026-07-14T21:59:00Z', 'Pacific/Kiritimati'],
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
  fs.cpSync(source, root, { recursive: true });
  try {
    assert.deepEqual(keepOnlyPlugins(root, ['beta']), ['alpha', 'gamma']);
    assert.deepEqual(fs.readdirSync(path.join(root, 'server/src/plugins')).sort(), ['beta', 'index.js']);
    assert.match(fs.readFileSync(path.join(root, 'server/src/plugins/index.js'), 'utf8'), /require\('\.\/beta'\)/);
    assert.doesNotMatch(fs.readFileSync(path.join(root, 'server/src/plugins/index.js'), 'utf8'), /alpha|gamma/);
    const client = fs.readFileSync(path.join(root, 'client/src/plugins/index.js'), 'utf8');
    assert.match(client, /const PLUGIN_MODULES = \[beta\];/);
    assert.doesNotMatch(client, /alpha|gamma/);
    restorePlugins(source, root);
    assert.deepEqual(fs.readdirSync(path.join(root, 'client/src/plugins')).sort(), ['alpha', 'beta', 'gamma', 'index.js']);
    assert.equal(fs.readFileSync(path.join(root, 'client/src/plugins/index.js'), 'utf8'), fs.readFileSync(path.join(source, 'client/src/plugins/index.js'), 'utf8'));
    assert.deepEqual(keepOnlyPlugins(root, []), IDS);
    assert.match(fs.readFileSync(path.join(root, 'client/src/plugins/index.js'), 'utf8'), /const PLUGIN_MODULES = \[\];/);
  } finally {
    fs.rmSync(source, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ci-lite-local-proof rules 19-20: verify runs the isolated pass right after the server suite, in the other-day zone, or a named green no-op', async () => {
  const { buildVerifyPlan } = await import(path.join(ROOT, 'scripts', 'verify.mjs'));
  const names = (steps) => steps.map((s) => s.name);
  const touched = buildVerifyPlan({ base: 'origin/master', changed: ['server/src/tests/x.unit.test.js'], now: new Date('2026-12-21T10:59:00Z') });
  const at = names(touched).indexOf('server suite');
  const step = touched[at + 1];
  assert.match(step.name, /^isolated pass: .*zone Pacific\/Pago_Pago/);
  assert.equal(step.cmd, 'node scripts/plugin-removal.mjs isolated --base origin/master');
  assert.deepEqual(step.env, { TZ: 'Pacific/Pago_Pago' });
  assert.match(names(touched)[at + 2], /client suite, shard 1\/3/);
  const afternoon = buildVerifyPlan({ base: 'origin/master', changed: ['server/scripts/x.js'], now: new Date('2026-07-14T10:00:00Z') });
  assert.deepEqual(afternoon.find((s) => /^isolated pass/.test(s.name)).env, { TZ: 'Pacific/Kiritimati' });
  const idle = buildVerifyPlan({ base: 'origin/master', changed: ['client/src/App.jsx'] });
  const noop = idle[names(idle).indexOf('server suite') + 1];
  assert.equal(noop.name, 'isolated pass, no server test touched by the branch');
  assert.equal(noop.noop, true);
});
