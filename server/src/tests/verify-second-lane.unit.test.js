'use strict';
// specs/tech/server-test-isolation.md rule 24 (amended 2026-12-26, loop dec3 tests-ci-5) — the small suites and the builds run in a
// second lane beside the server suite, capped at 4 test workers.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const verify = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'verify.mjs')).href);

test('rule 24: the second lane holds the guest, studio and control-plane suites and the four builds, nothing else', async () => {
  const { buildVerifyPlan, splitLanes } = await verify();
  const { lane, main, anchor } = splitLanes(buildVerifyPlan({ base: 'origin/master', changed: [] }));
  assert.deepEqual(lane.map((s) => s.name).sort(), [
    'client build + initial JavaScript budget', 'control-plane client build', 'control-plane client suite', 'control-plane server suite',
    'guest app build + 200 kB first-load budget', 'guest app suite', 'studio app build', 'studio app suite',
  ]);
  assert.equal(main[anchor].name, 'server suite', 'the lane starts with the server suite');
  assert.ok(main.some((s) => /^client suite, shard 1\/3$/.test(s.name)), 'the client suite (13 workers) stays in the main lane');
  assert.ok(main.some((s) => /^E2E/.test(s.name)) && main.findIndex((s) => /^E2E/.test(s.name)) > anchor, 'E2E runs after the join');
});

test('rule 24: the lane caps its Vitest runs at 4 workers and keeps every step\'s test count', async () => {
  const { buildVerifyPlan, splitLanes, LANE_PROCESSES } = await verify();
  assert.equal(LANE_PROCESSES, 4);
  const { lane } = splitLanes(buildVerifyPlan({ base: 'origin/master', changed: [] }));
  lane.filter((s) => /suite$/.test(s.name) && !/server/.test(s.name)).forEach((s) => assert.match(s.cmd, /--maxWorkers=4$/, s.name));
  assert.equal(lane.filter((s) => s.counts).length, 4, 'guest, studio, control-plane server and client totals still feed the status');
  assert.equal(lane.every((s) => s.lane === 'small'), true);
});

test('rule 24: the plan loses no step — every full suite and build of before still runs once', async () => {
  const { buildVerifyPlan, splitLanes } = await verify();
  const plan = buildVerifyPlan({ base: 'origin/master', changed: [] });
  const { main, lane } = splitLanes(plan);
  assert.equal(main.length + lane.length, plan.length);
  assert.equal(new Set(plan.map((s) => s.name)).size, plan.length, 'names are unique, the results are keyed by them');
});
