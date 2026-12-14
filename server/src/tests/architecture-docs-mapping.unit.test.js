// specs/tech/architecture-docs-site.md rule 2 (every analysed file belongs to exactly one component, by globs) and rule 7 (`docs:check` is
// blocking and passes on the real repository).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const components = [
  { id: 'a', container: 'api', paths: ['server/src/routes/**', 'server/src/shared/{x,y}.js'] },
  { id: 'b', container: 'api', paths: ['server/src/**'], except: ['server/src/routes/**', 'server/src/shared/*.js'] },
];

test('rule 2 — globs: ** crosses folders, * does not, braces alternate, except removes', async () => {
  const { globToRegExp } = await load('scripts/architecture/specs.mjs');
  assert.ok(globToRegExp('server/src/**').test('server/src/a/b/c.js'));
  assert.ok(!globToRegExp('server/src/*.js').test('server/src/a/c.js'));
  assert.ok(globToRegExp('server/src/{a,b/{c,d}}.js').test('server/src/b/d.js'));
  const { mapFiles } = await load('scripts/architecture/check.mjs');
  const m = mapFiles(['server/src/routes/r.js', 'server/src/other.js', 'server/src/shared/x.js'], components);
  assert.equal(m.owner.get('server/src/routes/r.js'), 'api/a');
  assert.equal(m.owner.get('server/src/other.js'), 'api/b');
  assert.equal(m.owner.get('server/src/shared/x.js'), 'api/a');
  assert.deepEqual([m.unmapped, m.multiple], [[], []]);
});

test('rule 2 — an unmapped file fails with its path and the fix to make', async () => {
  const { mapFiles, checkMapping } = await load('scripts/architecture/check.mjs');
  const errors = checkMapping(mapFiles(['client/src/Orphan.jsx'], components));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /client\/src\/Orphan\.jsx/);
  assert.match(errors[0], /belongs to no component/);
  assert.match(errors[0], /docs\/architecture\/model\.mjs/);
});

test('rule 2 — a doubly mapped file fails with its path and both components', async () => {
  const { mapFiles, checkMapping } = await load('scripts/architecture/check.mjs');
  const errors = checkMapping(mapFiles(['server/src/shared/z.js', 'server/src/routes/q.js'], [
    { id: 'a', container: 'api', paths: ['server/src/**'] }, { id: 'b', container: 'api', paths: ['server/src/shared/**'] },
  ]));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /server\/src\/shared\/z\.js/);
  assert.match(errors[0], /api\/a, api\/b/);
});

test('rule 2 — the analysed set: sources only, no tests, node_modules, build output or vendored code', async () => {
  const { isAnalysed } = await load('scripts/architecture/extract.mjs');
  for (const f of ['server/src/routes/clients.js', 'client/src/App.jsx', 'control-plane/server/src/app.js', 'integrations/wordpress/guestflow-booking/includes/class-gf-cache.php',
    'server/src/plugins/guest-app/apps/guest/src/App.jsx', 'server/src/controllers/public/publicHttp.js']) assert.ok(isAnalysed(f), f);
  for (const f of ['server/src/tests/x.unit.test.js', 'client/src/__tests__/A.test.jsx', 'server/src/plugins/sas/tests/a.test.js', 'client/dist/a.js', 'integrations/wordpress/guestflow-booking/vendor/a.php',
    'client/vite.config.js', 'scripts/prepush.mjs', 'e2e/specs/a.spec.js', 'server/node_modules/x/index.js']) assert.ok(!isAnalysed(f), f);
});

test('rule 7 — docs:check passes on the real repository and is wired as a gate of prepush, ci lite and package.json', async () => {
  const r = spawnSync(process.execPath, ['scripts/architecture/build.mjs', '--check'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /docs:check OK/);
  const fs = require('node:fs');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['docs:check'], /build\.mjs --check/);
  const { buildPlan } = await load('scripts/prepush.mjs');
  assert.ok(buildPlan({ base: 'origin/master', changed: [], metaTests: [] }).some((s) => /build\.mjs --check/.test(s.cmd)), 'prepush runs the gate, so verify does too');
  assert.match(fs.readFileSync(path.join(ROOT, '.github/workflows/ci-lite.yml'), 'utf8'), /scripts\/architecture\/build\.mjs --check/);
});

test('rule 7 — the check does not compare the committed HTML with the code (a snapshot, so parallel PRs never conflict)', async () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(path.join(ROOT, 'scripts/architecture/check.mjs'), 'utf8');
  assert.ok(!/index\.html/.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), 'check.mjs never reads docs/architecture/index.html');
});

test('rule 2 — a/**/b.js matches b.js at any depth under a, never a sibling file whose name merely ends with b.js', async () => {
  const { globToRegExp } = await load('scripts/architecture/specs.mjs');
  const re = globToRegExp('a/**/b.js');
  assert.ok(re.test('a/b.js'));
  assert.ok(re.test('a/x/y/b.js'));
  assert.ok(!re.test('a/xb.js'));
  assert.ok(!re.test('a/x/yb.js'));
});
