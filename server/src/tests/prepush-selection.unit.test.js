// specs/tech/test-suite-overhaul.md rule 28 — `npm run prepush`: which steps it plans, which meta tests it picks.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'prepush.mjs')).href);

test('rule 28: the root package.json exposes `npm run prepush`', () => {
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts.prepush, 'node scripts/prepush.mjs');
});

test('rule 28: a touched workflow, script or pin selects the meta tests that name it, besides the fixed set (here the workflow hardening test)', async () => {
  const { metaTestsFor } = await load();
  const sources = {
    'server/src/tests/ci-workflow-hardening.unit.test.js': 'reads every workflow',
    'server/src/tests/spec-rule-coverage-draft.unit.test.js': "import('scripts/check-spec-coverage.mjs')",
    'server/src/tests/unrelated.unit.test.js': 'pricing only',
  };
  assert.deepEqual(metaTestsFor(['.github/workflows/unit-tests.yml'], sources), ['server/src/tests/ci-workflow-hardening.unit.test.js']);
  assert.deepEqual(metaTestsFor(['scripts/check-spec-coverage.mjs'], sources), ['server/src/tests/ci-workflow-hardening.unit.test.js', 'server/src/tests/spec-rule-coverage-draft.unit.test.js']);
  assert.deepEqual(metaTestsFor(['.nvmrc'], sources), ['server/src/tests/ci-workflow-hardening.unit.test.js']);
  assert.deepEqual(metaTestsFor(['server/src/domains/pricing/utils/pricing.js', 'client/src/App.jsx', 'package.json'], sources), ['server/src/tests/ci-workflow-hardening.unit.test.js']);
});

test('rule 28: the plan runs the gates against the base, then the architecture docs check (architecture-docs-site.md rule 7), then the lockfile test, in order', async () => {
  const { buildPlan } = await load();
  const plan = buildPlan({ base: 'origin/loop/integration', changed: [], metaTests: [] });
  assert.deepEqual(plan.map((s) => s.cmd.split(' ').slice(0, 2).join(' ')), [
    'node scripts/check-spec-coverage.mjs',
    'node scripts/check-plugin-versions.mjs',
    'node scripts/check-test-dates.mjs',
    'node scripts/check-schema-probes.mjs',
    'node scripts/check-machine-paths.mjs',
    'node scripts/architecture/build.mjs',
    'node --test',
    'node scripts/test-runner/burn-in.mjs',
  ]);
  assert.match(plan[0].cmd, /--changed --base origin\/loop\/integration$/);
  assert.match(plan[1].cmd, /--base origin\/loop\/integration$/);
  assert.match(plan[2].cmd, /--base origin\/loop\/integration --known origin\/loop\/integration,origin\/master,origin\/inte\/plugins --strict$/);
  assert.match(plan[3].cmd, /check-schema-probes\.mjs --base origin\/loop\/integration$/);
  assert.equal(plan[4].cmd, 'node scripts/check-machine-paths.mjs');
  assert.match(plan[5].cmd, /architecture\/build\.mjs --check$/);
  assert.match(plan[6].cmd, /release-lockfile-root-versions\.unit\.test\.js$/);
  assert.match(plan[7].cmd, /burn-in\.mjs --base origin\/loop\/integration$/);
});

test('rule 28: the meta tests join the plan, ahead of the burn-in', async () => {
  const { buildPlan } = await load();
  const plan = buildPlan({ base: 'origin/master', changed: ['.github/workflows/unit-tests.yml'], metaTests: ['server/src/tests/ci-workflow-hardening.unit.test.js'] });
  assert.equal(plan.at(-2).cwd, 'server');
  assert.match(plan.at(-2).cmd, /^node --test --test-reporter=dot --test-concurrency=1 --require \.\/src\/tests\/setup\/isolateDefaultDb\.js src\/tests\/ci-workflow-hardening\.unit\.test\.js$/);
  assert.equal(plan.at(-1).cmd, 'node scripts/test-runner/burn-in.mjs --base origin/master');
});

test('rule 28: the summary exits 1 on any red step, 0 otherwise', async () => {
  const { summarise } = await load();
  const green = summarise([{ name: 'gate', status: 'ok' }]);
  assert.equal(green.code, 0);
  const red = summarise([{ name: 'gate', status: 'red' }, { name: 'lock', status: 'ok' }]);
  assert.equal(red.code, 1);
  assert.deepEqual(red.red.map((r) => r.name), ['gate']);
});

test('rule 28: every test of a plugin the branch touches joins the plan, and only those (loop 2 round 3 suites-ci-d5)', async () => {
  const { pluginTestsFor, buildPlan } = await load();
  // Made-up plugin ids: a core test naming a shipped plugin is judged by the removal matrix (rules 3, 4, 19).
  const all = ['server/src/plugins/plug-a/tests/a.unit.test.js', 'server/src/plugins/plug-a/tests/b.unit.test.js', 'server/src/plugins/plug-b/tests/c.unit.test.js'];
  assert.deepEqual(pluginTestsFor(['server/src/plugins/plug-a/manifest.json', 'client/src/App.jsx'], all), all.slice(0, 2));
  assert.deepEqual(pluginTestsFor([all[2]], all), [all[2]]);
  assert.deepEqual(pluginTestsFor(['server/src/domains/pricing/utils/pricing.js'], all), []);
  const plan = buildPlan({ base: 'origin/master', changed: [], metaTests: [], pluginTests: all.slice(0, 2) });
  const step = plan.find((s) => /touched plugins/.test(s.name));
  assert.equal(step.cwd, 'server');
  assert.match(step.cmd, /^node --test --test-reporter=dot --test-concurrency=1 --require \.\/src\/tests\/setup\/isolateDefaultDb\.js src\/plugins\/plug-a\/tests\/a\.unit\.test\.js src\/plugins\/plug-a\/tests\/b\.unit\.test\.js$/);
  assert.equal(buildPlan({ base: 'origin/master', changed: [], metaTests: [] }).some((s) => /touched plugins/.test(s.name)), false);
});
