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
    const rows = fs.readdirSync(dumps).map((f) => JSON.parse(fs.readFileSync(path.join(dumps, f), 'utf8')));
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
