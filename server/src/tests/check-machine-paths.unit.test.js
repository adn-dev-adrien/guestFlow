// specs/tech/ci-lite-local-proof.md rule 21 — no path of a developer's machine in a test: the gate, its scope, and where it runs.
// The literals below are built by concatenation so the gate does not read its own test as a hit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'check-machine-paths.mjs')).href);
const lit = (start, rest) => `'${start}${rest}'`;

test('ci-lite-local-proof rule 21: a literal that starts at a temp, var or Documents folder of a Mac is refused', async () => {
  const { machinePaths } = await load();
  const hits = [
    lit('/priv' + 'ate/tmp/', 'captures'),
    lit('/priv' + 'ate/var/', 'folders/x'),
    lit('/var/' + 'folders/', 'zz/T'),
    lit('/Us' + 'ers/adrien/Docu' + 'ments/', 'workspace/x'),
    `"${'/Us' + 'ers/someone/Docu' + 'ments/'}x"`,
    `\`${'/priv' + 'ate/tmp/'}\${name}\``,
    lit('/priv' + 'ate/tmp', ''),
    lit('/Us' + 'ers/adrien/Desk' + 'top', ''),
    lit('file:///priv' + 'ate/tmp/', 'x'),
  ];
  hits.forEach((source) => assert.equal(machinePaths(`const where = ${source};`).length, 1, source));
  assert.deepEqual(machinePaths(`a\nb\nconst where = ${hits[0]};`), [{ line: 3, literal: '/priv' + 'ate/tmp' }]);
});

test('ci-lite-local-proof rule 21: made-up user paths and the OS temp folder API are not hits', async () => {
  const { machinePaths } = await load();
  [
    "const db = '/Us" + "ers/adrien/db.sqlite';",
    "const home = '/Us" + "ers/me/';",
    "const x = path.join(os.tmpdir(), 'captures');",
    "const y = `${root}/priv" + "ate/tmp/x`;",
    "const z = 'tmp/captures';",
    "const w = '/priv" + "ate/tmpfiles';",
  ].forEach((source) => assert.deepEqual(machinePaths(source), [], source));
});

test('ci-lite-local-proof rule 21: the scope is the E2E folder and every test or spec file', async () => {
  const { inScope } = await load();
  ['e2e/specs/a/one.spec.js', 'e2e/fixtures/helper.js', 'server/src/tests/x.unit.test.js', 'client/src/__tests__/A.test.jsx', 'e2e/removal/snapshot.js'].forEach((f) => assert.equal(inScope(f), true, f));
  ['server/src/index.js', 'scripts/check-machine-paths.mjs', 'client/src/App.jsx', 'e2e/README.md'].forEach((f) => assert.equal(inScope(f), false, f));
});

test('ci-lite-local-proof rule 21: the tracked tree holds none, and the gate runs in prepush (so verify) and in ci lite', async () => {
  const { main } = await load();
  assert.equal(main(), 0);
  const { buildPlan } = await import(pathToFileURL(path.join(ROOT, 'scripts', 'prepush.mjs')).href);
  assert.ok(buildPlan({ base: 'origin/master', changed: [], metaTests: [] }).some((s) => s.cmd === 'node scripts/check-machine-paths.mjs'));
  const lite = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci-lite.yml'), 'utf8');
  assert.match(lite, /run: node scripts\/check-machine-paths\.mjs/);
  assert.ok(lite.indexOf('check-machine-paths') < lite.indexOf('check-local-proof'), 'a gate, before the proof');
});
