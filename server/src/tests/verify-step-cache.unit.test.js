// specs/tech/test-suite-diet.md rule 11 — `verify` skips a unit step whose input subtrees a green run on this Mac already proved.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'verify.mjs')).href);
const NOW = Date.parse('2026-12-27T12:00:00Z'); // date-literal-ok: a cache timestamp compared only with its own 7-day TTL, never with today
const DAY = 24 * 3600 * 1000;
const step = { name: 'unit', cmd: 'x', inputs: ['server', 'package-lock.json'] };
const hashes = { server: 'aaa', 'package-lock.json': 'bbb' };
const entry = (over = {}) => ({ inputs: hashes, sha: 'abcdef1234567', at: new Date(NOW - DAY).toISOString(), tests: 42, ...over });

test('test-suite-diet rule 11: identical input hashes within 7 days → proved, with the carried count', async () => {
  const { cachedProof } = await load();
  assert.equal(cachedProof({ unit: entry() }, step, hashes, NOW).tests, 42);
});

test('test-suite-diet rule 11: one changed input, another step name, or an entry older than 7 days → not proved', async () => {
  const { cachedProof } = await load();
  assert.equal(cachedProof({ unit: entry() }, step, { ...hashes, server: 'zzz' }, NOW), null);
  assert.equal(cachedProof({ other: entry() }, step, hashes, NOW), null);
  assert.equal(cachedProof({ unit: entry({ at: new Date(NOW - 8 * DAY).toISOString() }) }, step, hashes, NOW), null);
  assert.equal(cachedProof({}, step, hashes, NOW), null);
});

test('test-suite-diet rule 11: an input path missing from HEAD hashes as `absent`, and the key does not depend on the order of the inputs', async () => {
  const { hashInputs, cacheKeyFor } = await load();
  const seen = [];
  const got = hashInputs(step, (spec) => { seen.push(spec); return spec === 'HEAD:server' ? 'aaa' : null; });
  assert.deepEqual(got, { server: 'aaa', 'package-lock.json': 'absent' });
  assert.deepEqual(seen, ['HEAD:server', 'HEAD:package-lock.json']);
  assert.equal(cacheKeyFor(step, { a: '1', b: '2' }), cacheKeyFor(step, { b: '2', a: '1' }));
});

test('ci-lite-local-proof rule 25 (test-suite-diet rule 11): a green run writes its entry, a red run removes it', async () => {
  const { recordProof, forgetProof, cachedProof } = await load();
  const written = recordProof({}, step, hashes, { sha: 'abc', at: new Date(NOW).toISOString(), tests: 7 });
  assert.deepEqual(written.unit.inputs, hashes);
  assert.equal(cachedProof(written, step, hashes, NOW).tests, 7);
  assert.equal(cachedProof(forgetProof(written, step), step, hashes, NOW), null);
});

test('test-suite-diet rule 11: the E2E steps, the gates and the no-ops are never cacheable; every unit step declares inputs', async () => {
  const { buildVerifyPlan, cacheable } = await load();
  const plan = buildVerifyPlan({ base: 'origin/master', changed: ['scripts/x.mjs', 'e2e/specs/a/one.spec.js'], fullE2e: true, topLevel: ['server', 'scripts', 'e2e', '.nvmrc'] });
  for (const s of plan.filter((x) => x.e2e || /^(spec coverage|plugin versions|test dates|schema probes|machine paths|e2e patterns|architecture docs|burn-in|meta tests)/.test(x.name))) assert.equal(cacheable(s), false, s.name);
  const cached = plan.filter(cacheable).map((s) => s.name);
  assert.equal(cached.length, 13, cached.join(' | '));
  assert.ok(cached.includes('server suite') && cached.some((n) => /^isolated pass:/.test(n)) && cached.some((n) => /^control-plane client build/.test(n)));
  assert.equal(cacheable({ name: 'n', inputs: ['server'], noop: true }), false);
});

test('test-suite-diet rule 11: the report line names the sha, the time and the carried count', async () => {
  const { proofLine } = await load();
  const line = proofLine(step, entry());
  assert.match(line, /^↷ unit — proved on abcdef123 at \d\d:\d\d, \d\d\/\d\d\/\d{4} \(42 tests\)$/);
});

test('test-suite-diet rule 11: the inputs are what each suite really reads — the server everything but e2e/, the client the connector and the plugins, the studio the client sources; Node everywhere; no inputs → never cached', async () => {
  const { buildVerifyPlan, serverInputsOf, cacheable, splitLanes } = await load();
  assert.deepEqual(serverInputsOf(['.github', 'e2e', 'server', 'scripts', 'specs']), ['.github', 'server', 'scripts', 'specs']);
  const plan = buildVerifyPlan({ base: 'origin/master', changed: [], topLevel: ['.nvmrc', 'client', 'e2e', 'server', 'scripts'] });
  const inputs = (re) => plan.find((s) => re.test(s.name)).inputs;
  assert.deepEqual(inputs(/^server suite$/), ['.nvmrc', 'client', 'server', 'scripts']);
  for (const p of ['client', 'integrations', 'server/src/plugins']) assert.ok(inputs(/^client suite, shard 1/).includes(p), p);
  assert.ok(inputs(/^studio app suite/).includes('client/src'));
  assert.ok(inputs(/^studio app suite/).some((p) => /\/apps\/guest$/.test(p)), 'the guest app the studio aliases');
  for (const s of plan.filter(cacheable)) assert.ok(s.inputs.includes('.nvmrc'), s.name);
  const bare = buildVerifyPlan({ base: 'origin/master', changed: [] });
  assert.equal(cacheable(bare.find((s) => s.name === 'server suite')), false);
  const { main, lane, anchor } = splitLanes(plan);
  assert.equal(main[anchor].name, 'server suite');
  assert.ok(lane.length > 0);
});

test('test-suite-diet rule 12: the release skill says the second proof after a test-only fix re-runs the E2E only, and names --no-cache', () => {
  const skill = require('node:fs').readFileSync(path.join(ROOT, '.claude', 'skills', 'guestflow-release', 'SKILL.md'), 'utf8');
  assert.match(skill, /test-only\*\* fix[\s\S]{0,200}re-runs only the E2E/);
  assert.match(skill, /--no-cache/);
});
