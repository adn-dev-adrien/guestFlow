/**
 * `node --test` reporter added by the server and control-plane `npm test` scripts —
 * specs/tech/server-test-isolation.md rule 10. It fails the run when a test file's process ended before
 * reporting every test it declared, which the runner itself reports as a green, shorter run.
 *
 * Per file, every top-level test announced (`test:enqueue`, emitted when the file declares it) must be
 * reported (`test:pass`, skips and todos included, or `test:fail`). Names are matched, not counts: the
 * runner also enqueues one synthetic test per file, named after the file, which is only reported when
 * the child reported nothing at all — that case fails too.
 *
 * It also enforces the per-file cap (server-test-isolation rule 15, loop 2 round 3 suites-ci-d1): Node 24 no longer cuts a
 * file at `--test-timeout`, so an 84 s file passed on CI. The tests a file runs at the top level must add up to less than
 * the suite's own `--test-timeout` (60 s server, 180 s control-plane); `GUESTFLOW_TEST_FILE_CAP_MS` overrides it.
 *
 * A file over HALF the cap is announced on its own line (`⚠ <file>: its tests ran N s, over half of the M s per-file cap`): `npm run verify` lists
 * them and is red when the branch adds or modifies one (server-test-isolation rule 15, amended 2026-12-21).
 *
 * The cap is keyed by the module that calls `test()` (`data.file`), so a top-level test declared by a helper would sum the processes
 * of every file sharing it (loop 2 round 4 suites-ci-e1): it is refused, each file declares its own test — except a SKIPPED test (requirePlugins()
 * in a removal cell), which adds no time to the cap and is accepted (server-test-isolation rule 29).
 *
 * Audit R9 M-1: with `--test-force-exit`, CI reported 8 898 tests instead of 8 910 and stayed green, the
 * last 12 of `sas-commit.unit.test.js` never run.
 */
import path from 'node:path';

const capMs = () => {
  const flag = process.execArgv.find((arg) => arg.startsWith('--test-timeout='));
  return Number(process.env.GUESTFLOW_TEST_FILE_CAP_MS) || (flag ? Number(flag.split('=')[1]) : 0) || 60000;
};

const isTestFile = (file) => /\.test\.[cm]?js$/.test(file);
const isFileEntry = (data) => data.name === data.file || data.file.endsWith(path.sep + data.name);

export default async function* completeness(source) {
  const files = new Map();
  const fileOf = (file) => {
    if (!files.has(file)) files.set(file, { declared: new Map(), reported: new Map(), silent: false, ms: 0, foreign: false });
    return files.get(file);
  };
  const bump = (map, name) => map.set(name, (map.get(name) || 0) + 1);

  for await (const event of source) {
    const data = event.data || {};
    if (data.nesting !== 0 || !data.file) continue;
    if (event.type === 'test:enqueue') {
      if (!isFileEntry(data)) bump(fileOf(data.file).declared, data.name);
    } else if (event.type === 'test:pass' || event.type === 'test:fail') {
      if (isFileEntry(data)) fileOf(data.file).silent = event.type === 'test:pass';
      else {
        bump(fileOf(data.file).reported, data.name);
        if (!data.skip && !isTestFile(data.file)) fileOf(data.file).foreign = true;
        fileOf(data.file).ms += Number(data.details?.duration_ms) || 0;
      }
    }
  }

  const cap = capMs();
  for (const [file, { declared, reported, silent, ms, foreign }] of files) {
    const name = path.relative(process.cwd(), file);
    const missing = [];
    let total = 0;
    for (const [test, count] of declared) {
      total += count;
      for (let i = reported.get(test) || 0; i < count; i += 1) missing.push(test);
    }
    if (foreign) {
      process.exitCode = 1;
      yield `✖ ${name}: a top-level test is declared outside a *.test.js file — the per-file cap keys a test by the module that calls test(), so a helper would add several files' tests up as one; return the body and call test() in each file (server-test-isolation rule 29).\n`;
    }
    if (ms > cap / 2) yield `⚠ ${name}: its tests ran ${(ms / 1000).toFixed(1)} s, over half of the ${cap / 1000} s per-file cap (server-test-isolation rule 15).\n`;
    if (ms > cap) {
      process.exitCode = 1;
      yield `✖ ${name}: its tests ran ${(ms / 1000).toFixed(1)} s, over the ${cap / 1000} s per-file cap — split the file (server-test-isolation rule 15).\n`;
    }
    if (missing.length) {
      process.exitCode = 1;
      yield `✖ ${name}: ${missing.length} of ${total} tests never reported — the file's process ended before them:\n${missing.map((t) => `  - ${t}\n`).join('')}`;
    } else if (silent && total === 0) {
      process.exitCode = 1;
      yield `✖ ${name}: no test reported — the file's process ended before reporting any.\n`;
    }
  }
}
