// specs/tech/e2e-repository.md — what GuestFlow keeps for `guestflow-e2e`, and what it no longer runs itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = (name) => import(pathToFileURL(path.join(ROOT, 'scripts', name)).href);

test('rules 2, 3: the modules, scripts and exports `guestflow-e2e` reads from the checkout are still there', async () => {
  const imported = {
    'plugin-removal.mjs': ['listPlugins', 'removalSet', 'removePlugin', 'removeAllPlugins', 'copyTree', 'failingTitles'],
    'plugin-removal-selection.mjs': ['selectTests', 'serverTestFiles', 'testCommand'],
    'verify.mjs': ['nodeMatches', 'repoSlug'],
    'fetch-plugins.mjs': ['lockProblems'],
    'check-machine-paths.mjs': ['machinePaths'],
    'check-test-dates.mjs': ['parseAddedLines', 'findDateBombs', 'localToday', 'isTestFile'],
  };
  for (const [script, names] of Object.entries(imported)) {
    const exported = await load(script);
    for (const name of names) assert.equal(typeof exported[name], 'function', `${script}: ${name}`);
  }
  assert.equal((await load('check-test-dates.mjs')).isTestFile('e2e/specs/a/one.js'), true, 'its tools/quality.mjs hands its files under e2e/');
  for (const file of ['scripts/build-plugin-packages.mjs', 'scripts/ci-retry.sh', 'server/scripts/seed-e2e.js', 'server/scripts/seed-plugin-data.js', 'server/scripts/run-scheduled-passes.js']) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), file);
  }
});

test('rule 6: verify and prepush plan no E2E, and no npm script runs one', async () => {
  const { buildVerifyPlan } = await load('verify.mjs');
  const { buildPlan } = await load('prepush.mjs');
  const changed = ['scripts/build-plugin-packages.mjs', 'client/src/App.jsx'];
  const steps = [...buildVerifyPlan({ base: 'origin/master', changed }), ...buildPlan({ base: 'origin/master', changed, metaTests: [] })];
  for (const step of steps) assert.doesNotMatch(`${step.name} ${step.cmd || ''}`, /playwright|\be2e\b/i, step.name);
  const { scripts } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(scripts).filter((name) => /e2e|removal/.test(name)), []);
});
