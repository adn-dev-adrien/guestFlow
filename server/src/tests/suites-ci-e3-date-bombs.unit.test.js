// specs/tech/server-test-isolation.md rule 30 (added 2026-12-10, loop 2 round 4 suites-ci-e3; reads rule 7) — the two date bombs the round-3 tests carried and the gate
// that let one through: a clock pin enabled and reset inside a helper holds for that helper (and what is handed to it), never for its callers.
// The two suites then run on shifted clocks, on the instants where they were red.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..', '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'check-test-dates.mjs')).href);
const asAdded = (file, content) => ({ file, content, added: content.split('\n').map((text, i) => ({ line: i + 1, text })) });

test('rule 30: a pin reset inside a helper covers the helper and its callback, not the functions that call it', async () => {
  const { findDateBombs } = await load();
  const content = [
    'const atDay = (fn) => {',
    "  mock.timers.enable({ apis: ['Date'], now: 0 });",
    '  try { return fn(); } finally { mock.timers.reset(); }',
    '};',
    "const declare = () => atDay(() => finance.tick('2027-02-01'));", // date-literal-ok: guard input
    'function seed() {',
    "  db.prepare(\"UPDATE r SET at = '2027-02-02 10:00:00'\").run();", // date-literal-ok: guard input
    '  declare();',
    '}',
    "test('a', () => { seed(); });",
  ].join('\n');
  assert.deepEqual(findDateBombs({ files: [asAdded('server/src/tests/x.unit.test.js', content)], today: '2026-12-10' }).map((b) => [b.line, b.literal]), [ // date-literal-ok: guard input
    [7, '2027-02-02'], // date-literal-ok: guard output
  ]);
});

test('rule 30: a pin left on by the helper and reset by the test still covers the callers', async () => {
  const { findDateBombs } = await load();
  const content = [
    "const freeze = () => { mock.timers.enable({ apis: ['Date'], now: 0 }); };",
    "test('a', () => { freeze(); createStay({ startDate: '2027-02-02' }); mock.timers.reset(); });", // date-literal-ok: guard input
  ].join('\n');
  assert.deepEqual(findDateBombs({ files: [asAdded('server/src/tests/y.unit.test.js', content)], today: '2026-12-10' }), []); // date-literal-ok: guard input
});

const SHIFT = path.join(__dirname, 'setup', 'shiftClock.cjs');
const INSTANTS = ['2026-12-21T12:00:00Z', '2026-12-28T12:00:00Z', '2027-12-30T12:00:00Z', '2027-03-10T12:00:00Z']; // date-literal-ok: shifted clocks
for (const file of ['tourist-tax-declared-change', 'email-template-when-sentence']) {
  test(`rule 30: ${file} holds on the instants where it was red (20 December, 26-31 December)`, () => {
    for (const instant of INSTANTS) {
      const run = spawnSync(process.execPath, ['--require', SHIFT, '--test', path.join(__dirname, `${file}.unit.test.js`)], {
        cwd: path.join(ROOT, 'server'), encoding: 'utf8', timeout: 120000, env: { ...process.env, SHIFT_TO: instant, NODE_TEST_CONTEXT: '' },
      });
      assert.equal(run.status, 0, `${instant}\n${run.stdout.slice(-1500)}`);
    }
  });
}
