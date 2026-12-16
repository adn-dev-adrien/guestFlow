/**
 * Preloaded (`NODE_OPTIONS=--require`) into every process of a measured node:test run — specs/tech/test-redundancy-audit.md rule 2.
 *
 * Each test file runs in its own process, and a process tags itself with the test file that owns it: the file in
 * `process.argv[1]` for the runner's child, or the owner inherited through `GUESTFLOW_TEST_AUDIT_OWNER` for a process
 * the test spawned. Before exit it dumps the precise (block, call-counted) V8 coverage of the production scripts only,
 * so no test file's coverage can leak into another's and the dumps stay small.
 *
 * Variables (the `GUESTFLOW_TEST_` prefix survives the server's environment scrub):
 *   GUESTFLOW_TEST_AUDIT_DIR    where the dumps go
 *   GUESTFLOW_TEST_AUDIT_ROOT   absolute root of the measured package
 */
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { isProduction } = require('./production-filter.cjs');

const dir = process.env.GUESTFLOW_TEST_AUDIT_DIR;
const root = process.env.GUESTFLOW_TEST_AUDIT_ROOT;
const isTestChild = Boolean(process.env.NODE_TEST_CONTEXT) && /\.test\.[cm]?js$/.test(process.argv[1] || '');
const owner = process.env.GUESTFLOW_TEST_AUDIT_OWNER || (isTestChild ? path.resolve(process.argv[1]) : null);

if (dir && root && owner) {
  process.env.GUESTFLOW_TEST_AUDIT_OWNER = owner;
  // hrtime, not Date: a test may fake the clock.
  const started = process.hrtime.bigint();
  try {
    const inspector = require('node:inspector');
    const session = new inspector.Session();
    session.connect();
    session.post('Profiler.enable');
    session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
    let dumped = false;
    process.on('exit', () => {
      if (dumped) return;
      dumped = true;
      session.post('Profiler.takePreciseCoverage', (err, res) => {
        if (err || !res) return;
        const scripts = [];
        for (const s of res.result) {
          if (!s.url) continue;
          let abs;
          try { abs = s.url.startsWith('file:') ? fileURLToPath(s.url) : null; } catch { abs = null; }
          if (abs && isProduction(abs, root)) scripts.push({ url: pathToFileURL(abs).href, functions: s.functions });
        }
        fs.mkdirSync(dir, { recursive: true });
        const name = `${process.pid}-${require('node:worker_threads').threadId}-${Date.now()}.json`;
        fs.writeFileSync(path.join(dir, name), JSON.stringify({ owner, ms: Number((process.hrtime.bigint() - started) / 1000000n), scripts }));
      });
    });
  } catch {
    // The inspector is unavailable in this thread: the process leaves no dump and the audit reports it as unmeasured.
  }
}
