'use strict';
// specs/hosting/self-update-and-releases.md rules 59-62 (loop dec3, slice release).
// specs/plugins/plugins-phase-4-registry.md rule 66.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const load = (name) => import(path.join(ROOT, 'scripts', name));
const skill = () => read('.claude', 'skills', 'guestflow-release', 'SKILL.md');

test('rule 59: the pre-flight is one command with four steps, and the suites are not among them', async () => {
  const { preflightPlan } = await load('release-preflight.mjs');
  assert.deepEqual(preflightPlan('4.38.0').map((s) => s.name), ['weekly unit-tests.yml', 'weekly e2e.yml', 'removal matrix', 'plugin packages']);
  assert.equal(JSON.parse(read('package.json')).scripts['release:preflight'], 'node scripts/release-preflight.mjs');
  const step2 = skill().slice(skill().indexOf('## Step 5'), skill().indexOf('## Step 6'));
  assert.match(step2, /npm run release:preflight X\.Y\.Z/);
  assert.doesNotMatch(step2, /cd server && npm test|cd client && npm test|npm run test:e2e\n/);
  assert.match(skill(), /npm run verify -- --full-e2e/);
});

test('rule 59: a red weekly run is a READ verdict, the matrix and packages stay blocking', () => {
  const src = read('scripts', 'release-preflight.mjs');
  assert.match(src, /verdictOnly: true/);
  assert.match(src, /if \(e\.verdictOnly\) verdict = 'READ'; else \{ verdict = 'FAIL'; red \+= 1; \}/);
  assert.equal((src.match(/verdictOnly/g) || []).length, 2, 'only the weekly step is verdict-only');
  assert.match(skill(), /`ok` or `READ` on the two weekly runs/);
});

test('rule 59: --apply prints the path of every file it wrote, and the skill stages them from that output', () => {
  const apply = read('scripts', 'apply-version-fragments.mjs');
  assert.match(apply, /wrote \$\{f\}/);
  assert.match(skill(), /`wrote <path>`/);
  assert.match(skill(), /git add <every path printed as `wrote <path>`/);
});

test('rule 59: .impeccable/ is ignored so verify does not refuse the tree', () => {
  assert.match(read('.gitignore'), /^\.impeccable\/$/m);
});

test('rule 60: the previous release is the newest PUBLISHED one below the version, never a bare tag', async () => {
  const { previousRelease } = await load('previous-release.mjs');
  const releases = [
    { tagName: 'v4.33.1', isDraft: false, isPrerelease: false },
    { tagName: 'v4.34.1', isDraft: false, isPrerelease: false },
    { tagName: 'v4.35.0', isDraft: true, isPrerelease: false },
    { tagName: 'v4.36.0', isDraft: false, isPrerelease: true },
    { tagName: 'v4.9.0', isDraft: false, isPrerelease: false },
    { tagName: 'not-a-version', isDraft: false, isPrerelease: false },
  ];
  assert.equal(previousRelease('4.37.0', releases), 'v4.34.1', 'a draft and a pre-release are skipped, 4.34 sorts above 4.9');
  assert.equal(previousRelease('4.34.1', releases), 'v4.33.1', 'the version itself is not its own previous');
  assert.equal(previousRelease('4.9.0', releases), '');
  assert.equal(previousRelease(null, releases), 'v4.34.1');
  assert.equal(previousRelease('1.0.0', []), '');
});

test('rule 60 and plugins-phase-4-registry rule 66: the package job downloads the previous release and a missing package set fails it', () => {
  const workflow = read('.github', 'workflows', 'release.yml');
  assert.match(workflow, /PREV="\$\(node scripts\/previous-release\.mjs "\$VERSION"\)"/);
  assert.doesNotMatch(workflow, /git describe --tags/);
  assert.doesNotMatch(workflow, /No plugin package in/);
  assert.doesNotMatch(workflow, /gh release download "\$PREV"[^\n]*\|\|/, 'a failed download is not swallowed');
  assert.doesNotMatch(workflow, /runs-on:\s*self-hosted/);
  assert.match(workflow, /actions\/checkout@[0-9a-f]{40}/);
  const preflight = read('scripts', 'release-preflight.mjs');
  assert.match(preflight, /previousRelease\(version, publishedReleases\(\)\)/);
  assert.doesNotMatch(preflight, /git describe/);
  assert.match(skill(), /previous-release\.mjs X\.Y\.Z/);
});

test('rule 60: previous-release.mjs refuses a version that is not X.Y.Z', () => {
  const r = spawnSync('node', [path.join(ROOT, 'scripts', 'previous-release.mjs'), 'banana'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
});

test('rule 61: the merge guard waits for `ci lite` to exist and requires both checks in pass', () => {
  const s = skill();
  assert.match(s, /grep -qx 'ci lite'/);
  assert.match(s, /must print: ci lite,local\/verify/);
  assert.ok(s.indexOf("grep -qx 'ci lite'") < s.indexOf('gh pr checks <n> --watch'), 'ci lite exists before --watch');
  assert.ok(s.indexOf('ci lite,local/verify') < s.indexOf('gh pr merge <n> --squash'), 'checked before the merge');
});

test('rule 62: a failed release is recovered by a new patch version, never a re-pointed tag', () => {
  const docs = [skill(), read('docs', 'agent', 'releases.md'), read('specs', 'hosting', 'self-update-and-releases.md')].join('\n');
  assert.doesNotMatch(docs, /tag -f v|push --force origin v|re-point the tag|re-pointed tag|only sanctioned force-push/);
  assert.match(skill(), /a tag is never moved or re-pointed/);
  assert.match(skill(), /vX\.Y\.\(Z\+1\)/);
  assert.match(read('docs', 'agent', 'releases.md'), /A tag is never moved/);
});
