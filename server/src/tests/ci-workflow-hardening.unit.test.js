// specs/tech/server-test-isolation.md rule 26 (d, e) and specs/tech/e2e-playwright-smoke-suite.md rule 25 — what the CI configuration holds so that a
// red is the pull request's own: npm cached, the two network steps retried once, the traces kept, the guest app's vitest harness.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
const workflowNames = fs.readdirSync(path.join(ROOT, '.github', 'workflows')).filter((name) => /\.ya?ml$/.test(name));
const codeOf = (name) => read('.github', 'workflows', name).split('\n').filter((line) => !/^\s*#/.test(line));

test('rule 26: every setup-node step caches npm from the lockfiles', () => {
  assert.ok(workflowNames.length >= 4);
  for (const name of workflowNames) {
    const lines = codeOf(name);
    lines.forEach((line, i) => {
      if (!/uses: actions\/setup-node@/.test(line)) return;
      const block = lines.slice(i, i + 10).join('\n');
      assert.match(block, /cache: npm/, `${name} line ${i}: setup-node without cache: npm`);
      assert.match(block, /cache-dependency-path: '\*\*\/package-lock\.json'/, `${name} line ${i}: no lockfile path`);
    });
  }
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

test('rule 26: the guest app suite has the client\'s harness', () => {
  const dir = path.join('server', 'src', 'plugins', 'guest-app', 'apps', 'guest');
  const config = read(dir, 'vite.config.js');
  assert.match(config, /^\s*testTimeout: 30000,$/m);
  assert.match(config, /^\s*mockReset: true,$/m);
  assert.match(read(dir, 'src', '__tests__', 'setup.js'), /asyncUtilTimeout: 5000/);
  assert.equal(JSON.parse(read(dir, 'package.json')).scripts['test:shuffle'], 'vitest run --sequence.shuffle.tests');
});
