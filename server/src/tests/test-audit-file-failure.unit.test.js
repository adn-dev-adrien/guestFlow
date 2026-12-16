// specs/tech/test-redundancy-audit.md rule 5 — a file that fails at file level (hook, late exception) covers nothing, whatever its tests say.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPORTER = path.join(__dirname, '..', '..', '..', 'scripts', 'test-audit', 'node-reporter.mjs');

function reportOf(sources) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-audit-rep-'));
  try {
    for (const [name, body] of Object.entries(sources)) fs.writeFileSync(path.join(dir, name), body);
    const out = path.join(dir, 'report.jsonl');
    const res = spawnSync(process.execPath, ['--test', `--test-reporter=${REPORTER}`, `--test-reporter-destination=${out}`, ...Object.keys(sources)], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.ok(fs.existsSync(out), res.stderr);
    return Object.fromEntries(fs.readFileSync(out, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).map((r) => [path.basename(r.file), r]));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('specs/tech/test-redundancy-audit.md rule 5: a failing `after` hook or a late exception counts the file as failed; a clean file stays at 0', () => {
  const header = "const test = require('node:test');\ntest('ok', () => {});\n";
  const rows = reportOf({
    'hook.test.js': `${header}test.after(() => { throw new Error('boom'); });\n`,
    'late.test.js': `${header}setTimeout(() => { throw new Error('late'); }, 20);\n`,
    'clean.test.js': header,
  });
  assert.equal(rows['hook.test.js'].tests, 1);
  assert.ok(rows['hook.test.js'].failed >= 1, 'the hook failure is counted');
  assert.ok(rows['late.test.js'].failed >= 1, 'the late exception is counted');
  assert.equal(rows['clean.test.js'].failed, 0);
});

test('specs/tech/test-redundancy-audit.md rule 5: a file that failed at file level never covers, so it cannot hold another file\'s lines', async () => {
  const { findRedundantFiles } = await import(path.join(REPORTER, '..', 'redundancy.mjs'));
  const rec = (file, failed) => ({ file, ms: 10, tests: 1, failed, measured: true, cov: { 'src/p.js': { l: [1, 2], b: [] } } });
  const out = findRedundantFiles([rec('hook.test.js', 1), rec('clean.test.js', 0)], { citations: new Map(), ruleCounts: new Map() });
  assert.deepEqual(out.redundant.map((r) => r.file), []);
});

test('specs/tech/test-redundancy-audit.md rule 10: phase 2 refuses a candidates.json that is a sample run', async () => {
  const { assertFullAudit } = await import(path.join(REPORTER, '..', 'redundancy.mjs'));
  assert.throws(() => assertFullAudit({ sample: 20 }), /sample run/);
  assert.throws(() => assertFullAudit(null), /sample run/);
  const full = { sample: 0, suites: {} };
  assert.equal(assertFullAudit(full), full);
});

test('specs/tech/test-redundancy-audit.md rule 5: a Vitest file failed at file level (a throwing afterAll) counts as failed although its tests passed', async () => {
  const { vitestOutcome } = await import(require('path').join(__dirname, '..', '..', '..', 'scripts', 'test-audit', 'coverage.mjs'));
  const passed = [{ status: 'passed' }, { status: 'passed' }];
  assert.equal(vitestOutcome({ testResults: [{ status: 'failed', assertionResults: passed }] }).failed, 1);
  assert.equal(vitestOutcome({ testResults: [{ status: 'passed', assertionResults: passed }] }).failed, 0);
  assert.equal(vitestOutcome({ testResults: [{ status: 'failed', assertionResults: [{ status: 'failed' }] }] }).failed, 1, 'a failing test is not counted twice');
  assert.deepEqual(vitestOutcome(null), { tests: 0, passed: 0, failed: 0, skipped: 0, ms: 0 });
});
