// specs/plugins/plugin-repositories.md rule 6b — a core test the plugin declares outdated is left out of its publication check, alone:
// the rest of its file still judges the plugin, and an entry that no longer serves is refused. Real test runs on a temporary tree.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { git, write, load, commit } = require('./pluginLockFixture');

const env = { ...process.env };
delete env.NODE_TEST_CONTEXT;

const LIST = 'demo: lists the migrations (v1)';
const FILE = 'server/src/tests/folds.unit.test.js';
const entry = (over = {}) => ({ file: FILE, test: LIST, reason: 'the plugin added a table', ...over });
const manifest = { id: 'demo', version: '1.0.0', guestflow: '>=3.0.0', sdk: '^2.0.0', requires: [], hostImports: {} };
const PASSING = "require('node:test')('ok', () => {});\n";
/** A core test file naming the plugin: one test that pins its content, one that watches its behaviour. */
const coreFile = (pinned, behaviour) => `// 'demo'
const t = require('node:test');
const assert = require('node:assert');
t(${JSON.stringify(LIST)}, () => assert.ok(${pinned}));
t('demo: lists the migrations (v1) and boots', () => assert.ok(${behaviour}));
`;

async function scratch(t, { released, current = released, declared }) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-outdated-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repository = (name, branch) => {
    const work = path.join(dir, name);
    execFileSync('git', ['init', '-q', '-b', branch, work]);
    git(work, 'config', 'user.email', 't@example.com');
    git(work, 'config', 'user.name', 't');
    git(work, 'config', 'commit.gpgsign', 'false');
    return work;
  };
  const clone = repository('clone', 'main');
  write(clone, 'manifest.json', JSON.stringify(manifest));
  write(clone, 'server/tests/demo.test.js', PASSING);
  const locked = commit(clone);
  if (declared) { write(clone, 'outdated-core-tests.json', JSON.stringify(declared)); commit(clone); }

  const root = repository('core', 'master');
  write(root, '.gitignore', 'node_modules\n');
  write(root, 'scripts/plugins.lock.json', JSON.stringify({ plugins: { demo: { repo: 'adn-dev-adrien/guestflow-plugin-demo', version: '1.0.0', commit: locked } } }));
  write(root, 'server/src/schema.sql', 'CREATE TABLE things (id INTEGER);\n');
  write(root, 'server/src/plugins/sdk/version.js', "const SDK_VERSION = '2.5.0';\n");
  write(root, 'client/src/plugins/hostModules.json', '{}');
  write(root, 'server/src/tests/setup/isolateDefaultDb.js', '');
  write(root, FILE, released);
  commit(root);
  git(root, 'tag', 'v3.0.0');
  if (current !== released) { write(root, FILE, current); commit(root); }

  const logs = [];
  const deps = {
    root, urlOf: () => clone, now: () => new Date(), releaseTag: () => 'v3.0.0', hostExports: {}, log: (line) => logs.push(line),
    run: (cmd, args, options = {}) => execFileSync(cmd, args, { cwd: options.cwd, encoding: 'utf8', stdio: 'pipe', env }),
    build: async (id, out) => {
      write(out, `${id}/manifest.json`, JSON.stringify(manifest));
      return { id, version: '1.0.0', file: 'p.tgz' };
    },
  };
  const { check } = await load('publish-plugin.mjs');
  return { logs, run: () => check('demo', path.join(dir, 'out'), deps, { repo: clone }) };
}

test('rule 6b: undeclared, a core test the plugin has outgrown refuses it; declared, it is left out and named with its reason', async (t) => {
  const pins = { released: coreFile(false, true), current: coreFile(true, true) };
  await assert.rejects((await scratch(t, pins)).run(), /its tests fail in GuestFlow v3\.0\.0/);
  const s = await scratch(t, { ...pins, declared: [entry()] });
  await s.run();
  const left = s.logs.filter((line) => line.startsWith('⚠ LEFT OUT'));
  assert.equal(left.length, 1, 'the released tree only: the test passes in this one');
  assert.match(left[0], /lists the migrations \(v1\) » — the plugin added a table/);
});

test('rule 6b: the rest of the file still judges the plugin, a test whose name only begins alike included', async (t) => {
  const s = await scratch(t, { released: coreFile(false, false), declared: [entry()] });
  await assert.rejects(s.run(), /its tests fail in GuestFlow v3\.0\.0/);
});

test('rule 6b: an entry never hides a file that cannot load', async (t) => {
  const s = await scratch(t, { released: `require('./gone');\n${coreFile(true, true)}`, declared: [entry()] });
  await assert.rejects(s.run(), /its tests fail in GuestFlow v3\.0\.0/);
});

test('rule 6b: an entry whose test passes, or does not exist, is refused', async (t) => {
  for (const declared of [[entry()], [entry({ test: 'gone' })], [entry({ file: 'server/src/tests/gone.unit.test.js' })]]) {
    const s = await scratch(t, { released: coreFile(true, true), declared });
    await assert.rejects(s.run(), /no longer fail, or do not exist: delete them/);
  }
});

test('rule 6b: an entry needs a reason and names a core test, never one of a plugin', async (t) => {
  const { outdatedCoreTests } = await load('publish-plugin.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-outdated-list-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(outdatedCoreTests(dir), []);
  assert.deepEqual(outdatedCoreTests(null), []);
  for (const bad of [{}, [null], [entry({ reason: ' ' })], [entry(), entry()], [entry({ file: 'server/src/plugins/demo/tests/demo.test.js' })],
    [entry({ file: 'client/src/plugins/demo/demo.test.jsx' })], [entry({ file: 'server/src/tests/../plugins/demo/tests/demo.test.js' })]]) {
    write(dir, 'outdated-core-tests.json', JSON.stringify(bad));
    assert.throws(() => outdatedCoreTests(dir), /a list of \{ file, test, reason \} is expected/);
  }
});

test('rule 6b: one entry answers for one failure — not for a parent’s other subtests, nor for a second test of the same name', async (t) => {
  const file = (body) => `// 'demo'\nconst t = require('node:test');\nconst no = () => { throw new Error('no'); };\n${body}`;
  const parent = (second) => file(`t('parent', async (x) => { await x.test('one', no); await x.test('two', ${second}); });\n`);
  const refused = [[parent('no'), 'one'], [parent('no'), 'parent'], [parent('() => {}'), 'parent'], [file("t('twice', no);\nt('twice', no);\n"), 'twice']];
  for (const [released, name] of refused) {
    const s = await scratch(t, { released, declared: [entry({ test: name })] });
    await assert.rejects(s.run(), /its tests fail in GuestFlow v3\.0\.0/, name);
  }
  await (await scratch(t, { released: parent('() => {}'), declared: [entry({ test: 'one' })] })).run();
});

test('rule 6b: a test that fails only when run alone is not outdated', async (t) => {
  const released = `// 'demo'\nconst t = require('node:test');\nlet ready = false;\nt('first', () => { ready = true; });\nt('second', () => { if (!ready) throw new Error('no'); });\n`;
  await assert.rejects((await scratch(t, { released, declared: [entry({ test: 'second' })] })).run(), /no longer fail, or do not exist/);
});

test('rule 6b: the real Vitest report names the failures, and its pattern leaves out exactly those', async (t) => {
  const { vitestFailures, allBut } = await load('publish-plugin.mjs');
  const client = path.resolve(__dirname, '..', '..', '..', 'client');
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-outdated-client-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  write(dir, 'a.test.js', "describe('screen', () => { it('lists (v1)', () => { throw new Error('no'); }); it('lists (v1) and opens', () => {}); });\nit('alone', () => {});\n");
  const report = path.join(dir, 'report');
  const vitest = (...args) => execFileSync(process.execPath, [path.join(client, 'node_modules/vitest/vitest.mjs'), 'run', '--root', dir, '--globals', '--reporter=default', '--reporter=json', `--outputFile.json=${report}`, ...args], { cwd: client, stdio: 'pipe', env });
  assert.throws(() => vitest());
  assert.deepEqual(vitestFailures(report), ['screen > lists (v1)']);
  vitest('-t', allBut(['screen > lists (v1)']));
  assert.equal(JSON.parse(fs.readFileSync(report, 'utf8')).numPassedTests, 2);
  write(dir, 'a.test.js', "import './gone';\n");
  assert.throws(() => vitest());
  assert.match(vitestFailures(report).join(), /a\.test\.js$/, 'a file that cannot load is a failure of its own');
});
