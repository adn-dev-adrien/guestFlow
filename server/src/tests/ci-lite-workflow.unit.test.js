// specs/tech/ci-lite-local-proof.md rules 10-17 — the `ci lite` workflow, the proof check it runs, the triggers of the other workflows, the merge rule in CLAUDE.md.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
const code = (name) => read('.github', 'workflows', name).split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
const load = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'check-local-proof.mjs')).href);
const jobNames = (name) => [...code(name).split('\njobs:\n')[1].matchAll(/^  ([a-z0-9-]+):$/gm)].map((m) => m[1]);
const crons = (name) => [...code(name).matchAll(/cron: '([^']+)'/g)].map((m) => m[1]);

// specs/tech/ci-lite-local-proof.md rule 10
test('ci-lite-local-proof rule 10: ci-lite.yml is one job, `ci lite`, on pull requests to master and inte/**, 20 minutes at most (the 10-minute proof wait, the 3-minute usage step and the checkout plus gates fit)', () => {
  const text = code('ci-lite.yml');
  assert.match(text, /on:\n  pull_request:\n    branches: \[master, 'inte\/\*\*'\]\n/);
  assert.doesNotMatch(text, /\n  push:|workflow_dispatch|schedule:/);
  assert.deepEqual(jobNames('ci-lite.yml'), ['ci-lite']);
  assert.match(text, /name: ci lite\n/);
  assert.match(text, /runs-on: ubuntu-latest/);
  assert.match(text, /\n    timeout-minutes: 20\n/);
  assert.match(text, /permissions:\n  contents: read\n  statuses: read\n  actions: read\n/);
  assert.doesNotMatch(text, /self-hosted/);
});

// specs/tech/ci-lite-local-proof.md rule 10
test('ci-lite-local-proof rule 10: the job runs the four gates against the base, the lockfile test, then the proof check on the head SHA', () => {
  const text = code('ci-lite.yml');
  const order = [
    /check-spec-coverage\.mjs --changed --base "origin\/\$\{\{ github\.base_ref \}\}"/,
    /check-plugin-versions\.mjs --base "origin\/\$\{\{ github\.base_ref \}\}"/,
    /check-test-dates\.mjs --base "origin\/\$\{\{ github\.base_ref \}\}" .* --strict/,
    /check-schema-probes\.mjs --base "origin\/\$\{\{ github\.base_ref \}\}"/,
    /release-lockfile-root-versions\.unit\.test\.js/,
    /check-local-proof\.mjs "\$\{\{ github\.event\.pull_request\.head\.sha \}\}"/,
  ].map((re) => text.search(re));
  assert.ok(order.every((i) => i !== -1), `a step is missing: ${order}`);
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'the gates first, the proof last');
  assert.match(text, /GITHUB_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
  assert.match(text, /fetch-depth: 0/, 'the gates diff against the base');
});

// specs/tech/ci-lite-local-proof.md rule 11
test('ci-lite-local-proof rule 11: ci-lite.yml installs nothing: no npm ci, no cache, no Playwright, Node from .nvmrc', () => {
  const text = code('ci-lite.yml');
  assert.doesNotMatch(text, /npm ci|npm install|playwright|cache:|ci-retry/);
  assert.match(text, /node-version-file: \.nvmrc/);
  assert.match(text, /actions\/checkout@[0-9a-f]{40} # /);
  assert.match(text, /actions\/setup-node@[0-9a-f]{40} # /);
});

// specs/tech/ci-lite-local-proof.md rule 10 (3)
test('ci-lite-local-proof rule 10: the proof check polls every 20 s for 10 minutes, fails at once on a red proof, and names the SHA when none shows', async () => {
  const { waitForProof, proofState, POLL_INTERVAL_MS, POLL_TIMEOUT_MS } = await load();
  assert.equal(POLL_INTERVAL_MS, 20_000);
  assert.equal(POLL_TIMEOUT_MS, 600_000);
  const status = (state, context = 'local/verify') => ({ statuses: [{ context: 'ci/other', state: 'failure' }, { context, state }] });
  assert.equal(proofState(status('success')), 'success');
  assert.equal(proofState(status('error')), 'failure');
  assert.equal(proofState(status('success', 'other/context')), 'absent', 'only the local/verify context counts');
  assert.equal(proofState({ statuses: [] }), 'absent');

  let clock = 0;
  const env = (responses) => {
    let calls = 0;
    return { calls: () => calls, deps: { sha: 'abc', now: () => clock, sleep: async (ms) => { clock += ms; }, fetchStatus: async () => { const r = responses[Math.min(calls, responses.length - 1)]; calls += 1; if (r instanceof Error) throw r; return r; } } };
  };

  const green = env([{ statuses: [] }, status('pending'), status('success')]);
  assert.equal((await waitForProof(green.deps)).ok, true);
  assert.equal(green.calls(), 3);

  clock = 0;
  const red = env([status('failure')]);
  const redResult = await waitForProof(red.deps);
  assert.equal(redResult.ok, false);
  assert.equal(red.calls(), 1, 'fails at once');

  clock = 0;
  const missing = env([{ statuses: [] }]);
  const timedOut = await waitForProof(missing.deps);
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.message, 'Aucune preuve locale : lancer `npm run verify` sur abc');
  assert.ok(clock <= POLL_TIMEOUT_MS && missing.calls() >= 30, `polled ${missing.calls()} times over ${clock} ms`);

  clock = 0;
  const flaky = env([new Error('GitHub API 502'), status('success')]);
  assert.equal((await waitForProof(flaky.deps)).ok, true, 'a transient API error is retried');
});

// specs/tech/ci-lite-local-proof.md rule 12
test('ci-lite-local-proof rule 12: unit-tests.yml and e2e.yml run weekly on master and on demand, never on a pull request or a push; their gate and burn-in jobs are gone', () => {
  for (const name of ['unit-tests.yml', 'e2e.yml']) {
    const text = code(name);
    const triggers = text.split('\nconcurrency:')[0];
    assert.doesNotMatch(triggers, /pull_request|push:/, name);
    assert.match(triggers, /workflow_dispatch:/, name);
    assert.match(triggers, /schedule:\n\s+- cron: '\d+ \d+ \* \* 1'/, `${name}: Monday night`);
    assert.doesNotMatch(text, /github\.event_name == 'pull_request'|github\.base_ref|burn-in\.mjs/, name);
  }
  assert.ok(!jobNames('unit-tests.yml').includes('spec-rules'));
  assert.ok(!jobNames('unit-tests.yml').includes('burn-in'));
  assert.deepEqual(jobNames('unit-tests.yml'), ['server', 'client', 'guest-app', 'studio-app', 'console-server', 'console-client']);
});

// specs/tech/ci-lite-local-proof.md rule 13 (amended 2026-12-16: plugin-removal.yml is gone, plugin-removal-resilience rule 36)
test('ci-lite-local-proof rule 13: node-canary.yml is weekly on its own night, away from the unit and E2E runs, and plugin-removal.yml no longer exists', () => {
  const day = (name) => crons(name).map((c) => c.split(' ')[4]);
  assert.equal(day('node-canary.yml').length, 1);
  assert.match(day('node-canary.yml')[0], /^[0-6]$/, 'one weekday');
  assert.ok(!fs.existsSync(path.join(ROOT, '.github', 'workflows', 'plugin-removal.yml')));
  const nights = [day('unit-tests.yml')[0], day('e2e.yml')[0], day('node-canary.yml')[0]];
  assert.notEqual(nights[0], nights[2], `a different night: ${nights}`);
  assert.equal(nights[0], nights[1], 'the unit and E2E runs share Monday');
});

// specs/tech/ci-lite-local-proof.md rule 18 (Actions usage)
test('ci-lite-local-proof rule 18: the last step of ci lite reads the month\'s Actions usage, with `actions: read`, and can never turn the job red', () => {
  const text = code('ci-lite.yml');
  const steps = text.split(/\n      - name: /).slice(1);
  const last = steps[steps.length - 1];
  assert.match(last, /node scripts\/check-actions-usage\.mjs/);
  assert.match(last, /GITHUB_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
  assert.match(last, /if: \$\{\{ !cancelled\(\) \}\}/, 'it runs even when the proof is red');
  assert.match(last, /timeout-minutes: 3\n/, 'a stuck step is cut after 3 minutes');
  assert.match(last, /continue-on-error: true\n/, 'whatever happens, the step never turns the job red');
  assert.match(text, /permissions:\n  contents: read\n  statuses: read\n  actions: read\n/);
});

// specs/tech/ci-lite-local-proof.md rule 18 — the usage warning stops the day's merges until the user is told.
test('ci-lite-local-proof rule 18: CLAUDE.md §5.1 step 7 tells Claude to merge nothing more that day when `ci lite` carries the usage warning', () => {
  assert.match(read('CLAUDE.md'), /carries the Actions usage warning[^\n]*merge nothing more that day/);
  assert.match(read('CLAUDE.md'), /after each merge read it: `gh run view[^`]*Actions ce mois/);
  assert.match(read('CLAUDE.md'), /Consommation Actions\|##\\\[warning\\\]/, 'the unreadable-usage warning and the rewritten annotation are matched too');
});

// specs/tech/ci-lite-local-proof.md rule 14
test('ci-lite-local-proof rule 14: release.yml still runs only on a release tag', () => {
  const triggers = code('release.yml').split('\njobs:')[0];
  assert.match(triggers, /tags:/);
  assert.doesNotMatch(triggers, /pull_request|schedule:/);
});

// specs/tech/ci-lite-local-proof.md rules 15-17
test('ci-lite-local-proof rules 15-17: CLAUDE.md names `npm run verify`, the two checks and the weekly runs; the temporary merge-on-proof exception (rule 16) has ended and is gone', () => {
  const claude = read('CLAUDE.md');
  assert.match(claude, /npm run verify/);
  assert.match(claude, /`ci lite`/);
  assert.match(claude, /`local\/verify`/);
  assert.doesNotMatch(claude, /Temporary exception/i);
  assert.match(read('specs', 'tech', 'ci-lite-local-proof.md'), /16\. \*\*Ended 2026-12-15\.\*\*/);
  assert.doesNotMatch(claude, /\*\*Run `npm run prepush`\*\*/, 'prepush is no longer the step before a push');
  const overhaul = read('specs', 'tech', 'test-suite-overhaul.md');
  assert.match(overhaul, /28\. \*\*Process and tooling decisions[\s\S]*?npm run verify/);
});

// specs/tech/ci-lite-local-proof.md rule 17
test('ci-lite-local-proof rule 17: the skills that push or watch CI go through `npm run verify` and name the checks `ci lite` + `local/verify`', () => {
  const skill = (name) => read('.claude', 'skills', name, 'SKILL.md');
  const release = skill('guestflow-release');
  assert.match(release, /npm run verify/);
  // self-update-and-releases rule 63: the PR opens at once (the lock on master), so the branch is pushed before the proof; verify pushes any later commit
  assert.ok(release.indexOf('git push -u origin release/vX.Y.Z') < release.indexOf('gh pr create') && release.indexOf('gh pr create') < release.indexOf('npm run verify -- --full-e2e'));
  assert.match(release, /`ci lite`[\s\S]*`local\/verify`/);
  assert.match(skill('guestflow-flaky-test'), /npm run verify[\s\S]*`ci lite`, `local\/verify`/);
  const loop = skill('guestflow-verification-loop');
  assert.match(loop, /npm run verify -- --base origin\/master/);
  assert.match(loop, /`ci lite` \+ `local\/verify`/);
  assert.match(read('CLAUDE.md'), /re-runs that failed `ci lite` run/, '§5.1 step 7 mentions the automatic re-run');
});
