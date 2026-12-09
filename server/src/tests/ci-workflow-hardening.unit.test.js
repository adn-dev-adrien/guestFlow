// specs/tech/server-test-isolation.md rule 26 (d, e) and specs/tech/e2e-playwright-smoke-suite.md rule 25 — what the CI configuration holds so that a
// red is the pull request's own: npm cached, the two network steps retried once, the traces kept, the guest app's vitest harness.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { skipWithout } = require('../plugins/sdk/testing');
const { spawnSync } = require('node:child_process');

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
      for (const lock of paths) assert.ok(fs.existsSync(path.join(ROOT, lock)), `${where}: ${lock} does not exist`);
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
  assert.equal(spawnSync(script, ['true']).status, 0);
  const marker = path.join(require('node:os').tmpdir(), `ci-retry-${process.pid}-${Date.now()}`);
  try {
    // Fails the first time, passes the second: the retry makes it green.
    const flaky = spawnSync(script, ['sh', '-c', `if [ -e "${marker}" ]; then exit 0; else touch "${marker}"; exit 3; fi`], { encoding: 'utf8' });
    assert.equal(flaky.status, 0);
    assert.match(flaky.stdout, /failed \(exit 3\); one retry/);
  } finally { fs.rmSync(marker, { force: true }); }
  assert.equal(spawnSync(script, ['sh', '-c', 'exit 5']).status, 5);
});

test('rule 26: every Playwright config keeps the trace of a failure, and retries stay at 0', () => {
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
