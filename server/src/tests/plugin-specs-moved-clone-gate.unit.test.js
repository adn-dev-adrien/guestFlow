// specs/plugins/plugin-specs-in-their-repositories.md — the rule gate a plugin's `npm test` runs in its own repository.
// Fixture paths are built by `spec()` so that the coverage script does not read them as citations of this file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..', '..', '..');
const load = (name) => import(pathToFileURL(path.join(ROOT, 'scripts', name)).href);
const spec = (name) => ['specs', `${name}.md`].join('/');

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const write = (root, files) => {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
};
const commit = (root) => { git(root, 'add', '-A'); git(root, 'commit', '-qm', 'c'); };
const doc = (rules, { status = 'Implemented', more = '' } = {}) => `# T\n\n| **Status** | ${status} |\n\n## 3. Functional rules\n\n${rules.join('\n')}\n${more}`;

/** A plugin's clone whose `origin/main` holds one rule, then `files` committed on top. */
function clone(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-clone-gate-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  write(root, { [spec('a/s')]: doc(['1. Old, no test.']), '.gitignore': '.core/\n' });
  git(root, 'init', '-q');
  commit(root);
  git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  write(root, files);
  commit(root);
  return root;
}
const added = { [spec('a/s')]: doc(['1. Old, no test.', '2. New.']) };
const failures = async (t, files) => (await load('check-spec-coverage.mjs')).cloneGate(clone(t, files)).failures;

test('rule 12: a rule added without a test is refused; only the rules of the diff are asked', async (t) => {
  assert.deepEqual(await failures(t, added), ['s rule 2: added without a test citing it']);
});

test('rule 12: a test of the clone citing the rule satisfies it, under server/, client/, apps and tests/', async (t) => {
  for (const file of ['server/tests/x.unit.test.js', 'client/__tests__/x.test.jsx', 'server/apps/g/src/__tests__/x.test.js', 'tests/server/x.js', 'guestflow-booking/tests/x.test.js']) {
    assert.deepEqual(await failures(t, { ...added, [file]: `// ${spec('a/s')} rule 2\n` }), [], file);
  }
});

test('rule 12: the core laid in .core/ proves nothing, and « Sans test » or a Draft spec exempts as here', async (t) => {
  const root = clone(t, added);
  write(root, { '.core/client/src/__tests__/x.test.js': `// ${spec('a/s')} rule 2\n` });
  const { cloneGate } = await load('check-spec-coverage.mjs');
  assert.equal(cloneGate(root).failures.length, 1);
  assert.deepEqual(await failures(t, { [spec('a/s')]: doc(['1. Old, no test.', '2. New.', '> **Sans test** — wording.']) }), []);
  assert.deepEqual(await failures(t, { [spec('a/draft')]: doc(['1. Planned.'], { status: 'Draft' }) }), []);
});

test('rule 10: a relative link of a spec pointing to no file of the clone is refused', async (t) => {
  const link = (target) => ({ [spec('a/s')]: doc(['1. Old, no test.'], { more: `\n[x](${target})\n` }) });
  assert.deepEqual(await failures(t, link('../../.gitignore')), []);
  for (const target of ['../core/gone.md', '../../../outside.md']) {
    const found = await failures(t, link(target));
    assert.equal(found.length, 1, target);
    assert.ok(found[0].includes(target), found[0]);
  }
});

test('rule 12: without specs/, without git or without origin/main the gate is skipped, and says why', async (t) => {
  const { cloneGate } = await load('check-spec-coverage.mjs');
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-clone-gate-'));
  t.after(() => fs.rmSync(bare, { recursive: true, force: true }));
  assert.deepEqual(cloneGate(bare), { skipped: 'no specs/' });
  write(bare, { [spec('a/s')]: doc([]) });
  assert.deepEqual(cloneGate(bare), { skipped: 'not a git clone' });
  git(bare, 'init', '-q');
  assert.deepEqual(cloneGate(bare), { skipped: 'no origin/main' });
});

test('rule 12: a history cut before the common commit skips the gate; uncommitted specs are announced', async (t) => {
  const { cloneGate } = await load('check-spec-coverage.mjs');
  const root = clone(t, { 'x.txt': '' });
  assert.equal(cloneGate(root).uncommitted, false);
  write(root, added);
  assert.equal(cloneGate(root).uncommitted, true);
  git(root, 'checkout', '-q', '--orphan', 'cut');
  commit(root);
  assert.match(cloneGate(root).skipped, /no common history/);
});

test('rules 5, 12: a number the other half holds is refused, and a new spec needs its line in specs/INDEX.md', async (t) => {
  const half = doc(['1. Old, no test.', '3. Mine.', '> **Sans test** — wording.']).replace('\n\n## 3', '\n| **Split with** | `guestFlow`: rules 2-3 |\n\n## 3');
  assert.deepEqual(await failures(t, { [spec('a/s')]: half }), ['s: rule 3 belongs to the other half (« Split with »)']);
  const found = await failures(t, { [spec('INDEX')]: '- `s` — old.\n', [spec('a/new')]: doc([]) });
  assert.equal(found.length, 1);
  assert.match(found[0], /new.*INDEX\.md/);
});

test('rule 12: the plugin’s npm test is red on an uncited rule, with its suites green', (t) => {
  const kit = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-clone-kit-'));
  t.after(() => fs.rmSync(kit, { recursive: true, force: true }));
  write(kit, {
    '.nvmrc': '24\n',
    'package.json': '{"version":"5.0.0"}',
    'server/package.json': '{}',
    'server/src/plugins/index.js': "module.exports = [\n  require('./alpha'),\n];\n",
    'server/src/plugins/sdk/version.js': "const SDK_VERSION = '2.4.0';\n",
    'server/src/plugins/sdk/coreModules.json': '{}',
    'client/src/plugins/index.js': "import alpha from './alpha';\nconst PLUGIN_MODULES = [alpha];\n",
  });
  const root = clone(t, { ...added, 'manifest.json': '{"id":"alpha","version":"1.0.0","guestflow":">=5.0.0","sdk":"^2.0.0"}', 'server/index.js': '', 'client/index.js': '' });
  const code = `import { runKit } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts/core-kit/run.mjs')))};
    process.exitCode = runKit(${JSON.stringify({ kit, clone: root, deps: { server: kit, client: kit } })});`;
  const done = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  assert.equal(done.status, 1, done.stdout + done.stderr);
  assert.match(done.stdout, /alpha · core 5\.0\.0 · RED/);
  assert.match(done.stdout, /s rule 2: added without a test/);
});

test('rule 12: the kit holds every script the gate loads', async () => {
  const { kitFiles } = await load('build-core-kit.mjs');
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, request] of fs.readFileSync(path.join(ROOT, file), 'utf8').matchAll(/^(?:import|export)\b[^'\n]*?from '(\.[^']+)';/gm)) {
      visit(path.posix.join(path.posix.dirname(file), request));
    }
  };
  visit('scripts/check-spec-coverage.mjs');
  assert.ok(seen.has('scripts/lib/movedSpecs.mjs'));
  assert.deepEqual(kitFiles([...seen]), [...seen]);
  assert.deepEqual(execFileSync('git', ['ls-files', '--', ...seen], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean).length, seen.size);
});
