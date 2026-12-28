// specs/tech/test-suite-overhaul.md rule 28 (loop Dec r2 suites-ci-b3) — `npm run prepush` always runs the deterministic meta tests that catch the
// « forgotten step » reds (plugin bump without its SDK line, core test reading a plugin folder, workflow pins), even when the branch touches no tooling.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'prepush.mjs')).href);
const allTests = () => Object.fromEntries(fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.js')).map((f) => [`server/src/tests/${f}`, '']));

test('rule 28: every meta test of the fixed set exists', async () => {
  const { FIXED_META_TESTS } = await load();
  assert.equal(FIXED_META_TESTS.length, 9);
  FIXED_META_TESTS.forEach((file) => assert.ok(fs.existsSync(path.join(ROOT, file)), file));
});

test('rule 28: the client half of the SDK floor is part of the fixed set', async () => {
  const { FIXED_META_TESTS } = await load();
  assert.ok(FIXED_META_TESTS.includes('server/src/tests/plugin-client-sdk-floor.unit.test.js'));
});

test('rule 28: the two pricing guards that went red on a finance slice are part of the fixed set (loop 2 round 3 suites-ci-d5)', async () => {
  const { FIXED_META_TESTS } = await load();
  for (const name of ['pricing-import-graph', 'pricing-compose']) assert.ok(FIXED_META_TESTS.includes(`server/src/tests/${name}.unit.test.js`), name);
});

test('rule 28: a manifest-only branch, a plugin-source branch and a branch of core tests still run the whole fixed set', async () => {
  const { metaTestsFor, FIXED_META_TESTS } = await load();
  const sources = allTests();
  const expected = [...FIXED_META_TESTS].sort();
  assert.deepEqual(metaTestsFor(['server/src/plugins/some-plugin/manifest.json'], sources), expected);
  assert.deepEqual(metaTestsFor(['server/src/plugins/some-plugin/routes.js'], sources), expected);
  assert.deepEqual(metaTestsFor(['server/src/tests/new-subject.unit.test.js'], sources), expected);
  assert.deepEqual(metaTestsFor([], sources), expected);
});

test('rule 28: touched tooling adds its own tests to the fixed set, without duplicates', async () => {
  const { metaTestsFor, FIXED_META_TESTS } = await load();
  const sources = { ...allTests(), 'server/src/tests/spec-rule-coverage-draft.unit.test.js': "import('scripts/check-spec-coverage.mjs')" };
  const picked = metaTestsFor(['scripts/check-spec-coverage.mjs', '.github/workflows/unit-tests.yml'], sources);
  assert.ok(picked.includes('server/src/tests/spec-rule-coverage-draft.unit.test.js'));
  assert.equal(new Set(picked).size, picked.length);
  FIXED_META_TESTS.forEach((file) => assert.ok(picked.includes(file), file));
});

test('rule 28: the plan carries the meta step on a branch that touches no tooling', async () => {
  const { buildPlan, metaTestsFor } = await load();
  const changed = ['server/src/plugins/some-plugin/manifest.json'];
  const plan = buildPlan({ base: 'origin/master', changed, metaTests: metaTestsFor(changed, allTests()) });
  const meta = plan.find((step) => step.cwd === 'server');
  assert.ok(meta, 'a meta step');
  assert.match(meta.cmd, /sdk-v2-plugin-ranges/);
  assert.match(meta.cmd, /plugin-removal-top-level-optional/);
});

// specs/tech/test-suite-diet.md rule 9
test('test-suite-diet rule 9: the e2e patterns gate is a prepush step, right after the machine paths gate', async () => {
  const { buildPlan } = await load();
  const names = buildPlan({ base: 'origin/master', changed: [], metaTests: [] }).map((step) => step.name);
  const at = names.findIndex((n) => /^machine paths/.test(n));
  assert.match(names[at + 1], /^e2e patterns \(no sleep, no geometry, no absolute count in e2e\/\)$/);
  assert.equal(buildPlan({ base: 'origin/master', changed: [], metaTests: [] })[at + 1].cmd, 'node scripts/check-e2e-patterns.mjs');
});
