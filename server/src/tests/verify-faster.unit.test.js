// specs/tech/ci-lite-local-proof.md rule 1 and specs/tech/server-test-isolation.md rules 19 and 24 — verify runs the server suite whole,
// 8 files at a time; none of it changes what `npm test` or GitHub run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const RUNNER = path.join(ROOT, 'scripts', 'test-runner', 'run-test-shard.mjs');
const plan = async () => {
  const { buildVerifyPlan } = await import(pathToFileURL(path.join(ROOT, 'scripts', 'verify.mjs')).href);
  return buildVerifyPlan({ base: 'origin/master', changed: [] });
};

// Three files that each wait for the other two to have started: green only when three run at once.
function withBarrierPackage(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-conc-'));
  try {
    for (let i = 1; i <= 3; i += 1) {
      fs.writeFileSync(path.join(dir, `f${i}.test.js`), `
        const fs = require('node:fs'); const path = require('node:path');
        require('node:test')('file ${i}', async () => {
          if ('GUESTFLOW_TEST_CONCURRENCY' in process.env) throw new Error('the knob leaked into the test process');
          fs.writeFileSync(path.join(__dirname, 'started-${i}'), '');
          const until = Date.now() + 8000;
          while (fs.readdirSync(__dirname).filter((f) => f.startsWith('started-')).length < 3) {
            if (Date.now() > until) throw new Error('the three files did not run together');
            await new Promise((r) => setTimeout(r, 20));
          }
        });\n`);
    }
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node --test --test-concurrency=1 --test-reporter=tap "*.test.js"' } }));
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const run = (dir, shard, env = {}) => {
  const e = { ...process.env, ...env };
  delete e.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [RUNNER, shard], { cwd: dir, encoding: 'utf8', env: e, timeout: 60000 });
};

test('specs/tech/server-test-isolation.md rule 24: GUESTFLOW_TEST_CONCURRENCY replaces the package\'s concurrency', () => {
  withBarrierPackage((dir) => {
    // The package pins 1: the barrier is crossed only if the override reached the runner.
    const wide = run(dir, '1/1', { GUESTFLOW_TEST_CONCURRENCY: '3' });
    assert.equal(wide.status, 0, wide.stdout + wide.stderr);
    assert.equal((wide.stdout.match(/^ok \d+ - file \d/gm) || []).length, 3, 'every file runs once');
  });
});

test('specs/tech/server-test-isolation.md rule 24: a concurrency that is not a positive integer is refused before anything runs', () => {
  withBarrierPackage((dir) => {
    for (const bad of ['0', '-2', 'x', '4 --test-only', '']) assert.equal(run(dir, '1/1', { GUESTFLOW_TEST_CONCURRENCY: bad }).status, 2, JSON.stringify(bad));
  });
});

test('rule 1: verify runs the server suite as one run at 8 files at a time; npm test and the GitHub shards stay at 4', async () => {
  const steps = await plan();
  const server = steps.filter((s) => /^server suite/.test(s.name));
  assert.deepEqual(server.map((s) => [s.cmd, s.env]), [['node ../scripts/test-runner/run-test-shard.mjs 1/1', { GUESTFLOW_TEST_CONCURRENCY: '8' }]]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'package.json'), 'utf8')).scripts.test.match(/--test-concurrency=\d+/g), ['--test-concurrency=4']);
  assert.match(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'unit-tests.yml'), 'utf8'), /run-test-shard\.mjs \$\{\{ matrix\.shard \}\}\/2/);
});
