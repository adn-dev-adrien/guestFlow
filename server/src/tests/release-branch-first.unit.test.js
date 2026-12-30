'use strict';
// specs/hosting/self-update-and-releases.md rules 63-66 (loop dec3 release-3, -7, -8, -4).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const load = (name) => import(path.join(ROOT, 'scripts', name));
const skill = () => read('.claude', 'skills', 'guestflow-release', 'SKILL.md');
const section = (from, to) => skill().slice(skill().indexOf(from), skill().indexOf(to));

test('rule 63: the branch is cut at step 2, the PR opens before any check, the matrix and the proof run once in step 5', () => {
  const s = skill();
  const step2 = section('## Step 2', '## Step 3');
  assert.match(step2, /release\/vX\.Y\.Z/);
  assert.doesNotMatch(step2, /npm run removal:all|npm run release:preflight X\.Y\.Z\n/, 'no check at step 2');
  const step5 = section('## Step 5', '## Step 6');
  const pr = step5.indexOf('gh pr create');
  assert.ok(pr > 0 && pr < step5.indexOf('npm run release:preflight X.Y.Z'), 'PR before the pre-flight');
  assert.ok(step5.indexOf('npm run release:preflight X.Y.Z') < step5.indexOf('npm run verify -- --full-e2e'));
  assert.match(step5, /gh run rerun --failed/);
  assert.doesNotMatch(s, /^git checkout -b release\/vX\.Y\.Z$/m, 'the branch is no longer cut at step 5');
  assert.match(s, /no session merges anything into `master`/);
});

test('rule 63: CLAUDE.md tells every session not to merge while a release: PR is open', () => {
  const claude = read('CLAUDE.md');
  assert.match(claude, /While a PR titled `release:` is open[\s\S]{0,120}merge nothing into `master`/);
});

test('rule 64: the hotfix path starts from the last published release, runs no matrix and edits no workflow', async () => {
  const hot = section('## Urgent fix', '## Step 11');
  assert.match(hot, /LAST=\$\(node scripts\/previous-release\.mjs\)/); // never a `plugin-*` release
  assert.match(hot, /release:preflight X\.Y\.Z --hotfix/);
  assert.match(hot, /deletes the fix's `changelog\.d\/` and `versions\.d\/` fragments/);
  assert.match(hot, /carries over the versions the hotfix wrote/);
  assert.match(hot, /verify -- --full-e2e/);
  assert.match(hot, /no removal matrix/);
  assert.match(hot, /`release\.yml` is \*\*not modified\*\*/);
  const { preflightPlan } = await load('release-preflight.mjs');
  assert.deepEqual(preflightPlan('4.37.1', { hotfix: true }).map((s) => s.name), ['weekly unit-tests.yml', 'weekly e2e.yml', 'plugin packages']);
  assert.ok(preflightPlan('4.38.0').some((s) => s.name === 'removal matrix'));
});

test('rule 65: the workflow creates a draft, sign-release verifies the log hash then publishes', async () => {
  const wf = read('.github', 'workflows', 'release.yml');
  assert.match(wf, /gh release create "v\$\{VERSION\}" \\\n\s+--draft/);
  const sign = read('scripts', 'sign-release.mjs');
  assert.ok(sign.indexOf('logListsHash(') < sign.indexOf("'upload'"), 'hash compared before the signature is uploaded');
  assert.ok(sign.indexOf("'upload'") < sign.indexOf("'--draft=false'"), 'published after it is signed');
  const { logListsHash } = await load('release-log-hash.mjs');
  const hash = 'ab'.repeat(32);
  const log = `package\t🔐 Publish the checksums\t2026-12-26T10:00:00.0Z ${hash}  guestflow-4.38.0.tar.gz\n`;
  assert.equal(logListsHash(log, 'guestflow-4.38.0.tar.gz', hash), true);
  assert.equal(logListsHash(log, 'guestflow-4.38.0.tar.gz', 'cd'.repeat(32)), false, 'another hash');
  assert.equal(logListsHash(log, 'guestflow-4.38.1.tar.gz', hash), false, 'another archive');
  assert.match(section('## Step 8b', '## Step 9 '), /draft/);
});

test('rule 66: the merge command of CLAUDE.md step 7 waits for `ci lite` and requires exactly `ci lite,local/verify`', () => {
  const claude = read('CLAUDE.md');
  const step7 = claude.slice(claude.indexOf('7. **Watch the checks'), claude.indexOf('8. **After the merge**'));
  assert.match(step7, /grep -qx 'ci lite'/);
  assert.match(step7, /= "ci lite,local\/verify" \] && gh pr merge/);
  assert.ok(step7.indexOf("grep -qx 'ci lite'") < step7.indexOf('--watch --fail-fast'));
  assert.doesNotMatch(step7, /^\s+gh pr checks <PR> --watch --fail-fast && gh pr merge/m, 'no bare watch-and-merge left');
});
