// specs/plugins/plugin-repositories.md rule 12b — the checks over tracked files read the laid files too.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { lockFixture, load, DIR } = require('./pluginLockFixture');

const EXTRACT = 'architecture/extract.mjs';
// Joined, so that the gates reading this file do not take its fixtures for a stale citation or a machine path.
const SPEC = ['specs', 'tech', 'old-thing.md'].join('/');
const STALE = `// ${['specs', 'old-thing.md'].join('/')}\n`;
const MACHINE = ['', 'Users', 'x', 'Documents', 'a'].join('/');

test('the architecture extraction analyses and lists the laid files', async (t) => {
  const { listAnalysedFiles, listTrackedFiles } = await load(EXTRACT);
  const fx = lockFixture(t);
  assert.deepEqual(listAnalysedFiles(fx.root).filter((f) => f.startsWith(DIR)), []);
  await fx.lay();
  assert.ok(listAnalysedFiles(fx.root).includes(`${DIR}/index.js`));
  assert.ok(listTrackedFiles(fx.root).includes(`${DIR}/manifest.json`));
});

test('the machine-path check reads a laid test', async (t) => {
  const fx = lockFixture(t, { plugin: { 'server/tests/a.test.js': `const p = '${MACHINE}';\n` } });
  assert.equal(fx.run('check-machine-paths.mjs').status, 0);
  await fx.lay();
  const r = fx.run('check-machine-paths.mjs');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /zz-fake\/tests\/a\.test\.js:1/);
});

test('the spec-path rewrite reads a laid file and does not write it', async (t) => {
  const fx = lockFixture(t, { files: { [SPEC]: '# x\n' }, plugin: { 'server/a.js': STALE } });
  await fx.lay();
  const r = fx.run('rewrite-spec-paths.mjs');
  assert.match(r.stdout, /zz-fake\/a\.js: 1, to fix in the plugin's repository/);
  assert.equal(fs.readFileSync(path.join(fx.root, DIR, 'a.js'), 'utf8'), STALE);
});

test('the spec gate names a stale spec path of a plugin whose lock entry changed, without stopping', async (t) => {
  const fx = lockFixture(t, { files: { [SPEC]: '# x\n' }, plugin: { 'server/a.js': STALE } });
  const gate = () => fx.run('check-spec-coverage.mjs', '--changed', '--base', 'base');
  assert.equal(gate().status, 0, gate().stderr);
  await fx.lay();
  const r = gate();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /⚠ .*zz-fake\/a\.js cite specs\/old-thing\.md/);
});
