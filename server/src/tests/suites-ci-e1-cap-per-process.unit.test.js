// specs/tech/server-test-isolation.md rule 29 (added 2026-12-10, loop 2 round 4 suites-ci-e1; reads rule 27) — the per-file cap keys a test by the
// file whose process runs it. The reporter only sees the module that calls `test()`, so a helper declaring the same test for four files
// summed four processes into one « file » (inputShapePerField.js: 16 red cells of the nightly removal matrix). A top-level test declared
// outside a *.test.js file is refused, and the four per-field files each declare their own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { root, suiteFlags } = require('./nodeSuiteScriptFixture');

const SLEEP = (ms) => `new Promise((r) => setTimeout(r, ${ms}))`;

function run(files, capMs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-cap-process-'));
  try {
    for (const [name, source] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), source);
    const args = suiteFlags('server/package.json').map((f) => (f.startsWith('--test-timeout=') ? '--test-timeout=60000' : f));
    const env = { ...process.env, GUESTFLOW_TEST_FILE_CAP_MS: String(capMs) };
    delete env.NODE_TEST_CONTEXT;
    const res = spawnSync(process.execPath, [...args, ...Object.keys(files).filter((n) => n.endsWith('.test.js')).map((n) => path.join(dir, n))], {
      cwd: path.join(root, 'server'), encoding: 'utf8', timeout: 60000, env,
    });
    return { ...res, output: `${res.stdout}\n${res.stderr}` };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('rule 29: two files of 0.4 s sharing one helper that returns the body stay under a 0.6 s cap', () => {
  const helper = `exports.body = () => async () => { await ${SLEEP(400)}; };`;
  const spec = "const test = require('node:test');\nconst { body } = require('./helper');\ntest('shared body', body());\n";
  const res = run({ 'helper.js': helper, 'a.test.js': spec, 'b.test.js': spec }, 600);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /^✖ .*per-file cap/m);
});

test('rule 29: a top-level test declared by a helper outside a *.test.js file fails the run and names the helper', () => {
  const helper = `const test = require('node:test');\nexports.declare = () => test('declared in a helper', () => {});`;
  const spec = "require('./helper').declare();\n";
  const res = run({ 'helper.js': helper, 'a.test.js': spec }, 5000);
  assert.notEqual(res.status, 0, res.output);
  assert.match(res.stderr, /helper\.js: a top-level test is declared outside a \*\.test\.js file/);
});

test('rule 29: requirePlugins() declaring its skipped test from sdk/testing.js for a missing plugin stays green', () => {
  const helper = `const test = require('node:test');\nexports.requirePlugins = () => { test('skipped: requires no-such-plugin', { skip: 'requires no-such-plugin' }, () => {}); return false; };`;
  const spec = "if (!require('./helper').requirePlugins()) return;\n";
  const res = run({ 'helper.js': helper, 'a.test.js': spec }, 5000);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /declared outside/);
});

test('rule 29: the four per-field files declare their own test and the helper declares none', () => {
  const helper = fs.readFileSync(path.join(__dirname, 'inputShapePerField.js'), 'utf8');
  assert.doesNotMatch(helper, /^\s*test\('/m, 'inputShapePerField.js declares no test');
  for (const name of ['input-shape-per-field', 'input-shape-per-field-others', 'input-shape-per-field-reservation-a', 'input-shape-per-field-reservation-b']) {
    assert.match(fs.readFileSync(path.join(__dirname, `${name}.unit.test.js`), 'utf8'), /^test\('[^']*every baseline is accepted/m, name);
  }
});
