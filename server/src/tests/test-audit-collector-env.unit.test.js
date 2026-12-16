// specs/tech/test-redundancy-audit.md rule 2 — a child spawned with an explicit `env` is still measured and attributed to its owner.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const COLLECTOR = path.join(__dirname, '..', '..', '..', 'scripts', 'test-audit', 'v8-collector.cjs');

test('specs/tech/test-redundancy-audit.md rule 2: fork, spawn and execFile with a reduced env still load the collector and keep the owner', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-audit-env-'));
  try {
    const child = path.join(dir, 'child.js');
    const parent = path.join(dir, 'parent.js');
    fs.writeFileSync(child, 'process.exit(0);\n');
    fs.writeFileSync(parent, `
      const cp = require('node:child_process');
      const env = { PATH: process.env.PATH };
      cp.fork(${JSON.stringify(child)}, [], { env, execArgv: [] }).on('exit', () => {
        cp.spawnSync(process.execPath, [${JSON.stringify(child)}], { env });
        cp.execFileSync(process.execPath, [${JSON.stringify(child)}], { env, stdio: 'ignore' });
        cp.spawnSync(process.execPath, [${JSON.stringify(child)}]);
      });
    `);
    const dumps = path.join(dir, 'dumps');
    const res = spawnSync(process.execPath, [parent], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        NODE_OPTIONS: `--require ${COLLECTOR}`,
        GUESTFLOW_TEST_AUDIT_DIR: dumps,
        GUESTFLOW_TEST_AUDIT_ROOT: dir,
        GUESTFLOW_TEST_AUDIT_OWNER: path.join(dir, 'owner.test.js'),
      },
    });
    assert.equal(res.status, 0, res.stderr);
    const rows = fs.readdirSync(dumps).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(dumps, f), 'utf8')));
    // The parent, plus four children (fork, spawnSync and execFileSync with a reduced env, spawnSync with the inherited one).
    assert.equal(rows.length, 5);
    assert.ok(rows.every((r) => r.owner === path.join(dir, 'owner.test.js')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function underCollector(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-audit-env-'));
  try {
    const parent = path.join(dir, 'parent.js');
    fs.writeFileSync(parent, body);
    return spawnSync(process.execPath, [parent], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        NODE_OPTIONS: `--require ${COLLECTOR}`,
        GUESTFLOW_TEST_AUDIT_DIR: path.join(dir, 'dumps'),
        GUESTFLOW_TEST_AUDIT_ROOT: dir,
        GUESTFLOW_TEST_AUDIT_OWNER: path.join(dir, 'owner.test.js'),
      },
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('specs/tech/test-redundancy-audit.md rule 2: promisify(execFile) and promisify(exec) still resolve to { stdout, stderr } under the collector', () => {
  const res = underCollector(`
    const cp = require('node:child_process');
    const { promisify } = require('node:util');
    const assert = require('node:assert/strict');
    (async () => {
      const a = await promisify(cp.execFile)(process.execPath, ['-e', 'process.stdout.write("hi")']);
      assert.equal(typeof a, 'object');
      assert.equal(a.stdout, 'hi');
      const b = await promisify(cp.exec)('echo yo');
      assert.equal(b.stdout.trim(), 'yo');
      assert.equal(cp.execFile.name, 'execFile');
      assert.equal(cp.execFile.length, 4);
    })().catch((e) => { console.error(e); process.exit(1); });
  `);
  assert.equal(res.status, 0, res.stderr);
});

test('specs/tech/test-redundancy-audit.md rule 2: exec and execSync with an explicit env keep the collector variables', () => {
  const res = underCollector(`
    const cp = require('node:child_process');
    const assert = require('node:assert/strict');
    const env = { PATH: process.env.PATH };
    const show = 'process.stdout.write(String(process.env.GUESTFLOW_TEST_AUDIT_OWNER) + "|" + String(process.env.NODE_OPTIONS))';
    const out = cp.execSync(JSON.stringify(process.execPath) + ' -e ' + JSON.stringify(show), { env, encoding: 'utf8' });
    assert.match(out, /owner\\.test\\.js\\|.*v8-collector/);
    cp.exec(JSON.stringify(process.execPath) + ' -e ' + JSON.stringify(show), { env }, (err, stdout) => {
      assert.ifError(err);
      assert.match(stdout, /owner\\.test\\.js\\|.*v8-collector/);
    });
  `);
  assert.equal(res.status, 0, res.stderr);
});

test('specs/tech/test-redundancy-audit.md rule 2: a node child that dies without dumping makes its owner partial, whichever API launched it; a killed non-node child does not', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-audit-kill-'));
  try {
    const suicide = "process.kill(process.pid, 'SIGKILL')";
    const parent = path.join(dir, 'parent.js');
    fs.writeFileSync(parent, `
      const cp = require('node:child_process');
      const { promisify } = require('node:util');
      const node = process.execPath;
      const which = process.argv[2];
      (async () => {
        if (which === 'spawn') await new Promise((r) => cp.spawn(node, ['-e', ${JSON.stringify(suicide)}]).on('exit', r));
        if (which === 'execFileSync') { try { cp.execFileSync(node, ['-e', ${JSON.stringify(suicide)}]); } catch {} }
        if (which === 'execSync') { try { cp.execSync(JSON.stringify(node) + ' -e "' + ${JSON.stringify(suicide)}.replace(/'/g, "\\'") + '"', { env: { PATH: process.env.PATH } }); } catch {} }
        if (which === 'promisify') { try { await promisify(cp.execFile)(node, ['-e', ${JSON.stringify(suicide)}]); } catch {} }
        if (which === 'sleep') await new Promise((r) => { const c = cp.spawn('sleep', ['5']); c.on('spawn', () => c.kill()); c.on('exit', r); });
      })();
    `);
    const { groupDumps } = await import(path.join(__dirname, '..', '..', '..', 'scripts', 'test-audit', 'coverage.mjs'));
    const owner = path.join(__dirname, 'owner-of-the-audit-probe.test.js');
    const partialAfter = (which) => {
      const dumps = path.join(dir, `dumps-${which}`);
      const res = spawnSync(process.execPath, [parent, which], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH, NODE_OPTIONS: `--require ${COLLECTOR}`, GUESTFLOW_TEST_AUDIT_DIR: dumps, GUESTFLOW_TEST_AUDIT_ROOT: dir, GUESTFLOW_TEST_AUDIT_OWNER: owner },
      });
      assert.equal(res.status, 0, res.stderr);
      const [entries] = [...groupDumps(dumps).values()];
      return entries.some((d) => d.partial);
    };
    for (const which of ['spawn', 'execFileSync', 'execSync', 'promisify']) assert.equal(partialAfter(which), true, which);
    assert.equal(partialAfter('sleep'), false, 'a non-node child carries no coverage to lose');
    const { findRedundantFiles } = await import(path.join(__dirname, '..', '..', '..', 'scripts', 'test-audit', 'redundancy.mjs'));
    const res2 = findRedundantFiles([
      { file: 'a.test.js', ms: 50, tests: 2, failed: 0, measured: false, partial: true, cov: {} },
      { file: 'b.test.js', ms: 10, tests: 2, failed: 0, measured: true, cov: { 'src/p.js': { l: [1], b: [] } } },
    ]);
    assert.deepEqual(res2.unmeasured.map((u) => u.file), ['a.test.js']);
    assert.match(res2.unmeasured[0].reason, /left no coverage/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('specs/tech/test-redundancy-audit.md rule 2: a file costs its runner process\'s wall time, its children not added; a test\'s own audit variables are kept', async () => {
  const { fileCost } = await import(path.join(__dirname, '..', '..', '..', 'scripts', 'test-audit', 'coverage.mjs'));
  assert.equal(fileCost([{ runner: true, ms: 1000 }, { runner: false, ms: 900 }], { ms: 500 }), 1000);
  assert.equal(fileCost([{ runner: false, ms: 900 }], { ms: 500 }), 500, 'no runner dump: the reporter duration');
  assert.equal(fileCost([], { ms: 0 }), 0, 'a zero duration is not replaced by the children');
  const res = underCollector(`
    const cp = require('node:child_process');
    const out = cp.execFileSync(process.execPath, ['-e', 'process.stdout.write(process.env.GUESTFLOW_TEST_AUDIT_DIR)'], { env: { PATH: process.env.PATH, GUESTFLOW_TEST_AUDIT_DIR: '/own' } });
    process.stdout.write(String(out));
  `);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, '/own');
});
