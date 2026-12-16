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
 *
 * A test may spawn a child with an explicit `env` (a reduced one, which lacks `NODE_OPTIONS`): the collector wraps the
 * `child_process` launchers so that such a child still inherits `NODE_OPTIONS` and the `GUESTFLOW_TEST_AUDIT_*`
 * variables, and its coverage is attributed to the test file that spawned it (rule 2) without touching any test helper.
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
  wrapChildProcess();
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

/**
 * A child ended by a signal (`SIGKILL` cannot be caught) never reaches its exit hook, so its coverage is lost: the parent
 * writes a `partial` marker for the owner instead, and the audit reports that test file as unmeasured (rule 2) rather than
 * judge it on what its own process alone covered.
 */
function markPartial(signal) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const name = `${process.pid}-partial-${process.hrtime.bigint()}.json`;
    fs.writeFileSync(path.join(dir, name), JSON.stringify({ owner, partial: true, signal, ms: 0, scripts: [] }));
  } catch {
    // Best effort: a marker that cannot be written leaves the file judged on its own process, as before.
  }
}

function watchSignal(result) {
  if (result && typeof result.once === 'function' && typeof result.kill === 'function') {
    result.once('exit', (code, signal) => { if (signal) markPartial(signal); });
  } else if (result && typeof result === 'object' && result.signal) {
    markPartial(result.signal);
  }
  return result;
}

/** Makes every child launched with an explicit `env` inherit the collector (this process's NODE_OPTIONS and audit variables). */
function wrapChildProcess() {
  const cp = require('node:child_process');
  const inherited = process.env.NODE_OPTIONS || '';
  const withCollector = (options) => {
    if (!options || typeof options !== 'object' || !options.env || typeof options.env !== 'object') return options;
    const env = { ...options.env };
    for (const [k, v] of Object.entries(process.env)) if (k.startsWith('GUESTFLOW_TEST_AUDIT_')) env[k] = v;
    if (inherited && !(env.NODE_OPTIONS || '').includes(inherited)) env.NODE_OPTIONS = [env.NODE_OPTIONS, inherited].filter(Boolean).join(' ');
    return { ...options, env };
  };
  const inject = (args) => {
    // The options object is the first plain object after the command (the arguments array and a callback are skipped).
    const i = args.findIndex((a, n) => n > 0 && a && typeof a === 'object' && !Array.isArray(a));
    if (i > 0) args[i] = withCollector(args[i]);
    return args;
  };
  const { promisify } = require('node:util');
  for (const name of ['fork', 'spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync']) {
    const original = cp[name];
    const patched = function patched(...args) {
      return watchSignal(original.apply(this, inject(args)));
    };
    // Every own property of the original survives (name, length, `util.promisify.custom`): a wrapper that drops them changes what
    // `promisify(execFile)` resolves to (a string instead of `{ stdout, stderr }`).
    const { [promisify.custom]: custom, ...descriptors } = Object.getOwnPropertyDescriptors(original);
    Object.defineProperties(patched, descriptors);
    if (custom) {
      // The original's custom version is non-configurable: the wrapper gets its own, which injects and then delegates.
      Object.defineProperty(patched, promisify.custom, {
        value: function patchedCustom(...args) {
          return custom.value.apply(this, inject(args));
        },
        configurable: true,
        writable: true,
      });
    }
    cp[name] = patched;
  }
}
