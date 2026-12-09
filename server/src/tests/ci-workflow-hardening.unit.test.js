// specs/tech/server-test-isolation.md rule 26 (d, e) and specs/tech/e2e-playwright-smoke-suite.md rule 25 — what the CI configuration holds so that a
// red is the pull request's own: npm cached, the two network steps retried once, the traces kept, the guest app's vitest harness.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { skipWithout, missingPlugins } = require('../plugins/sdk/testing');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
const workflowNames = fs.readdirSync(path.join(ROOT, '.github', 'workflows')).filter((name) => /\.ya?ml$/.test(name));
const codeOf = (name) => read('.github', 'workflows', name).split('\n').filter((line) => !/^\s*#/.test(line));

// The jobs of a workflow, each with its code lines (comments dropped).
const jobsOf = (name) => {
  const lines = codeOf(name);
  const start = lines.indexOf('jobs:');
  const jobs = {};
  let current = null;
  for (const line of lines.slice(start + 1)) {
    const header = line.match(/^  ([a-z0-9-]+):$/);
    if (header) { current = jobs[header[1]] = []; } else if (current) { current.push(line); }
  }
  return jobs;
};

// The directories a job runs `npm ci` in, as the lockfiles that install reads. The scripts `cd` into
// them: a literal `cd x && ... npm ci`, a `(cd "$app" && ...)` loop over the plugins' web apps (whose
// lockfiles the job must list itself: the matrix forbids a test from walking the plugin folders), or a
// `cd server/src/...` after an earlier `cd client` / `cd ../server`.
const APPS_LOCKFILE = /^server\/src\/plugins\/[^/]+\/apps\/[^/]+\/package-lock\.json$/;
const installedLockfiles = (lines) => {
  const found = new Set();
  let appsLoop = false;
  let cwd = '';
  for (const line of lines) {
    const text = line.trim();
    if (/for app in server\/src\/plugins\/\*\/apps\/\*\//.test(text)) appsLoop = true;
    if (/^run:|^- name:|^steps:/.test(text)) cwd = '';
    for (const part of text.split(/&&|;|\(|\)/)) {
      const cd = part.trim().match(/^(?:run: \|?\s*)?cd (\S+)$/);
      if (cd && !cd[1].startsWith('"$')) cwd = path.posix.normalize(path.posix.join(cwd, cd[1]));
      if (/ci-retry\.sh" npm ci/.test(part) && !/"\$app"/.test(text)) {
        found.add(path.posix.join(cwd, 'package-lock.json'));
      }
    }
    if (/\(cd "\$app"/.test(text)) cwd = '';
  }
  return { found, appsLoop };
};

test('rule 26 (e): every job caches npm from exactly the lockfiles it installs, and a job that installs nothing caches nothing', () => {
  assert.ok(workflowNames.length >= 4);
  let cachedJobs = 0;
  for (const name of workflowNames) {
    for (const [job, lines] of Object.entries(jobsOf(name))) {
      const where = `${name} job ${job}`;
      const i = lines.findIndex((line) => /uses: actions\/setup-node@/.test(line));
      if (i === -1) continue;
      const block = lines.slice(i, i + 12).join('\n');
      const paths = (block.match(/cache-dependency-path: \|\n((?:\s+\S+\n?)+)/) || [, ''])[1].split('\n').map((x) => x.trim()).filter((x) => /package-lock\.json$/.test(x));
      const { found, appsLoop } = installedLockfiles(lines);
      const installs = new Set([...found, ...paths.filter((x) => appsLoop && APPS_LOCKFILE.test(x))]);
      if (installs.size === 0) {
        assert.doesNotMatch(block, /cache:/, `${where}: caches npm but installs nothing (a post-step save of an empty ~/.npm, or "Path Validation Error")`);
        assert.equal(paths.length, 0, where);
        continue;
      }
      cachedJobs += 1;
      assert.match(block, /cache: npm/, `${where}: setup-node without cache: npm`);
      assert.doesNotMatch(block, /\*\*/, `${where}: a glob key is shared by every job, the first to finish saves and the others only restore`);
      assert.deepEqual([...paths].sort(), [...installs].sort(), `${where}: cache-dependency-path must list exactly the lockfiles its npm ci lines read`);
      // A lockfile inside a plugin folder is gone with that plugin (the removal matrix's cell): the YAML names it, the tree no longer holds it.
      for (const lock of paths.filter((x) => !missingPlugins([(x.match(/^server\/src\/plugins\/([^/]+)\//) || [])[1]].filter(Boolean)).length)) {
        assert.ok(fs.existsSync(path.join(ROOT, lock)), `${where}: ${lock} does not exist`);
      }
    }
  }
  assert.ok(cachedJobs >= 15, `only ${cachedJobs} jobs checked`);
});

test('rule 26: every npm ci and every playwright browser install goes through the one-retry script', () => {
  for (const name of workflowNames) {
    for (const line of codeOf(name)) {
      if (/(^|[\s&|;])npm ci(\s|$)/.test(line) || /npx playwright install/.test(line)) {
        assert.match(line, /"\$GITHUB_WORKSPACE\/scripts\/ci-retry\.sh" (npm ci|npx playwright install)/, `${name}: ${line.trim()}`);
      }
    }
  }
});

test('rule 26: ci-retry.sh runs a failing command twice and a passing one once, and keeps the exit status', () => {
  const script = path.join(ROOT, 'scripts', 'ci-retry.sh');
  assert.ok(fs.statSync(script).mode & 0o111, 'executable');
  const env = { ...process.env, CI_RETRY_DELAY: '0' };
  assert.equal(spawnSync(script, ['true'], { env }).status, 0);
  const marker = path.join(require('node:os').tmpdir(), `ci-retry-${process.pid}-${Date.now()}`);
  try {
    // Fails the first time, passes the second: the retry makes it green.
    const flaky = spawnSync(script, ['sh', '-c', `if [ -e "${marker}" ]; then exit 0; else touch "${marker}"; exit 3; fi`], { encoding: 'utf8', env });
    assert.equal(flaky.status, 0);
    assert.match(flaky.stdout, /failed \(exit 3\); one retry/);
  } finally { fs.rmSync(marker, { force: true }); }
  assert.equal(spawnSync(script, ['sh', '-c', 'exit 5'], { env }).status, 5);
});

// specs/tech/test-suite-overhaul.md rule 17 — zero tolerance: no automatic re-run (`retries: 0`) and the trace kept on a failure, in every config.
test('rule 26; test-suite-overhaul rule 17: every Playwright config keeps the trace of a failure, and retries stay at 0', () => {
  const configs = fs.readdirSync(ROOT).filter((name) => /^playwright(\.\w+)?\.config\.js$/.test(name));
  assert.equal(configs.length, 4);
  for (const name of configs) {
    const code = read(name).split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n');
    // The bare config spreads the main one and overrides neither.
    if (/\.\.\.base,/.test(code)) {
      assert.doesNotMatch(code, /trace:|retries:/, `${name} overrides what it inherits`);
    } else {
      assert.match(code, /trace: 'retain-on-failure'/, name);
      assert.match(code, /retries: 0/, name);
    }
  }
});

test('rule 26: the guest app suite has the client\'s harness', { skip: skipWithout(['guest-app']) }, () => {
  const dir = path.join('server', 'src', 'plugins', 'guest-app', 'apps', 'guest');
  const config = read(dir, 'vite.config.js');
  assert.match(config, /^\s*testTimeout: 30000,$/m);
  assert.match(config, /^\s*mockReset: true,$/m);
  assert.match(read(dir, 'src', '__tests__', 'setup.js'), /asyncUtilTimeout: 5000/);
  assert.equal(JSON.parse(read(dir, 'package.json')).scripts['test:shuffle'], 'vitest run --sequence.shuffle.tests');
});

// specs/tech/test-suite-overhaul.md rule 14 (loop Dec r2 suites-ci-b4) — the studio app takes the client's harness, as the guest app does.
test('test-suite-overhaul rule 14: the studio app suite has the client\'s harness, and no suite ignores an unhandled error', { skip: skipWithout(['guest-app']) }, () => {
  const apps = path.join('server', 'src', 'plugins', 'guest-app', 'apps');
  const dir = path.join(apps, 'studio');
  const config = read(dir, 'vite.config.js');
  assert.match(config, /^\s*testTimeout: 30000,$/m);
  assert.match(config, /^\s*mockReset: true,$/m);
  assert.match(read(dir, 'src', '__tests__', 'setup.js'), /asyncUtilTimeout: 5000/);
  assert.equal(JSON.parse(read(dir, 'package.json')).scripts['test:shuffle'], 'vitest run --sequence.shuffle.tests');
  [path.join('client', 'vitest.config.js'), path.join(apps, 'guest', 'vite.config.js'), path.join(dir, 'vite.config.js')]
    .forEach((file) => assert.doesNotMatch(read(file), /dangerouslyIgnoreUnhandledErrors/, file));
});

// specs/tech/test-suite-overhaul.md rules 18 and 28 — the burn-in of added tests, the Node pin and its canary, the Dependabot batches.
const stepsOf = (lines) => lines.join('\n').split(/\n      - name: /).slice(1);

test('test-suite-overhaul rule 18: a pull request job replays the ADDED test files twice, blocking, and skips cleanly when none is added', () => {
  const burnIn = jobsOf('unit-tests.yml')['burn-in'];
  assert.ok(burnIn, 'unit-tests.yml has a burn-in job');
  const code = burnIn.join('\n');
  assert.match(code, /if: github\.event_name == 'pull_request'/, 'a pull request job, never a push');
  assert.match(code, /fetch-depth: 0/, 'the merge base needs the history');
  assert.doesNotMatch(code, /continue-on-error/, 'blocking: a red replay fails the job');
  const suites = [...code.matchAll(/burn-in\.mjs --base "[^"]+" --suite (\w+)/g)].map((m) => m[1]);
  assert.deepEqual(suites, ['server', 'client', 'guest', 'studio']);
  for (const step of stepsOf(burnIn).filter((s) => /--suite|npm ci|rebuild better-sqlite3/.test(s))) {
    assert.match(step, /if: steps\.added\.outputs\.\w+ == 'true'/, `no added file, no step: ${step.split('\n')[0]}`);
  }
  assert.match(code, /burn-in\.mjs --base "origin\/\$\{\{ github\.base_ref \}\}" --list --github-output/);
  const e2e = stepsOf(jobsOf('e2e.yml').smoke).find((s) => /burn-in\.mjs/.test(s));
  assert.ok(e2e, 'e2e.yml replays the added specs');
  assert.match(e2e, /if: github\.event_name == 'pull_request'/);
  assert.match(e2e, /--suite e2e/);
});

test('test-suite-overhaul rule 18: burn-in.mjs reads the files the diff ADDS, never a modified one', async () => {
  const { addedFiles } = await import(pathToFileURL(path.join(ROOT, 'scripts', 'test-runner', 'burn-in.mjs')).href);
  let seen;
  addedFiles('origin/master', { run: (cmd, args) => { seen = [cmd, ...args]; return { status: 0, stdout: 'a.test.js\n' }; } });
  assert.deepEqual(seen, ['git', 'diff', '--name-only', '--diff-filter=A', 'origin/master...HEAD']);
});

test('test-suite-overhaul rule 28: every workflow but the canary takes Node from .nvmrc, with no check-latest; .nvmrc is a 24.x', () => {
  assert.match(read('.nvmrc').trim(), /^24\.\d+\.\d+$/, 'CI and production run Node 24');
  let steps = 0;
  for (const name of workflowNames.filter((n) => n !== 'node-canary.yml')) {
    const code = codeOf(name).join('\n');
    assert.doesNotMatch(code, /check-latest/, `${name}: check-latest puts a fresh Node on every pull request`);
    assert.doesNotMatch(code, /node-version: /, `${name}: a literal node-version bypasses .nvmrc`);
    const setups = (code.match(/uses: actions\/setup-node@/g) || []).length;
    const pinned = (code.match(/node-version-file: \.nvmrc/g) || []).length;
    assert.equal(pinned, setups, `${name}: every setup-node reads .nvmrc`);
    steps += setups;
  }
  assert.ok(steps >= 15, `only ${steps} setup-node steps checked`);
});

test('test-suite-overhaul rule 28: node-canary.yml runs daily the server and client suites on the latest 24.x, and keeps one issue', () => {
  const code = codeOf('node-canary.yml').join('\n');
  assert.match(code, /schedule:\n\s+- cron: '[^']+ \* \* \*'/, 'daily');
  assert.match(code, /workflow_dispatch:/);
  assert.equal((code.match(/node-version: '24'/g) || []).length, 2);
  assert.equal((code.match(/check-latest: true/g) || []).length, 2, 'the canary is the one place that wants the freshest 24.x');
  assert.match(code, /run-test-shard\.mjs/);
  assert.match(code, /npm test -- --shard=/);
  assert.match(code, /gh issue create --title "\$title"/);
  assert.match(code, /gh issue comment "\$number"/);
  assert.match(code, /gh issue reopen "\$number"/);
  assert.match(code, /issues: write/);
  assert.doesNotMatch(code, /self-hosted/);
});

test('test-suite-overhaul rule 28: Dependabot groups the guest app, studio and control-plane apps monthly, one group per folder; the rest keeps its rhythm', () => {
  const text = read('.github', 'dependabot.yml').split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
  const blocks = text.split(/\n  - package-ecosystem: /).slice(1).map((block) => ({
    directory: (block.match(/directory: (\S+)/) || [])[1],
    interval: (block.match(/interval: (\w+)/) || [])[1],
    groups: [...block.matchAll(/^      ([\w-]+):\n        patterns/gm)].map((m) => m[1]),
    ecosystem: block.split('\n')[0],
  }));
  const monthly = ['/server/src/plugins/guest-app/apps/guest', '/server/src/plugins/guest-app/apps/studio', '/control-plane/server', '/control-plane/client'];
  for (const dir of monthly) {
    const block = blocks.find((b) => b.directory === dir && b.ecosystem === 'npm');
    assert.ok(block, dir);
    assert.equal(block.interval, 'monthly', dir);
    assert.equal(block.groups.length, 1, `${dir}: one group per app folder`);
  }
  for (const dir of ['/', '/server', '/client']) {
    assert.equal(blocks.find((b) => b.directory === dir && b.ecosystem === 'npm').interval, 'weekly', dir);
  }
  assert.equal(blocks.find((b) => b.ecosystem === 'github-actions').interval, 'monthly');
});
