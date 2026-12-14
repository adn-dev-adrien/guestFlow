const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');

const { installDependencies, pruneNpmCache } = require('../domains/settings/utils/updateStaging');
const { lockfileViolations, assertLockfileProvenance } = require('../domains/settings/utils/lockfileProvenance');

// specs/hosting/self-update-and-releases.md rule 40: before an install, the release's lockfile must resolve every
// package from the npm registry with an integrity hash; the install then runs with --ignore-scripts and a
// minimal environment. The sentinels play the part of the console's licence key, session secret and
// encryption key.

const SECRETS = {
  CP_LICENCE_PRIVATE_KEY: 'SENTINEL-LICENCE-KEY',
  CP_SESSION_SECRET: 'SENTINEL-SESSION',
  GUESTFLOW_ENCRYPTION_KEY: 'SENTINEL-ENCRYPTION',
};

function withEnv(vars, fn) {
  return async () => {
    const saved = {};
    for (const [k, v] of Object.entries(vars)) { saved[k] = process.env[k]; process.env[k] = v; }
    try { await fn(); } finally {
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  };
}

const REG = 'https://registry.npmjs.org/';
const clean = (extra = {}) => ({
  lockfileVersion: 3,
  packages: {
    '': { name: 'x' },
    'node_modules/ok': { version: '1.0.0', resolved: `${REG}ok/-/ok-1.0.0.tgz`, integrity: 'sha512-abc' },
    ...extra,
  },
});

test('the real lockfile of this repository passes the provenance check (rule 40)', () => {
  assert.deepEqual(lockfileViolations(require('../../package-lock.json')), []);
});

test('every lockfile entry that is not a registry package with an integrity hash is refused (rule 40)', () => {
  assert.deepEqual(lockfileViolations(clean()), []);
  assert.equal(lockfileViolations(clean({ 'node_modules/b': { inBundle: true, version: '1.0.0', resolved: 'git+ssh://git@github.com/evil/repo.git#abc' } })).length, 1, 'inBundle exempts nothing');
  assert.equal(lockfileViolations(clean({ 'node_modules/b': { inBundle: true, version: '1.0.0' } })).length, 1);
  const refused = {
    'git (prepare would run)': { version: '1.0.0', resolved: 'git+ssh://git@github.com/evil/repo.git#abcdef', integrity: 'sha512-x' },
    'git over https': { version: '1.0.0', resolved: 'git+https://github.com/evil/repo.git#abcdef' },
    'file dependency': { version: '1.0.0', resolved: 'file:../evil.tgz' },
    'link dependency': { resolved: '../evil', link: true },
    'http tarball': { version: '1.0.0', resolved: 'http://registry.npmjs.org/sharp/-/sharp-1.0.0.tgz', integrity: 'sha512-x' },
    'other registry': { version: '1.0.0', resolved: 'https://registry.evil.example/sharp/-/sharp-1.0.0.tgz', integrity: 'sha512-x' },
    'look-alike host': { version: '1.0.0', resolved: 'https://registry.npmjs.org.evil.example/sharp.tgz', integrity: 'sha512-x' },
    'no integrity': { version: '1.0.0', resolved: `${REG}sharp/-/sharp-1.0.0.tgz` },
    'no resolved': { version: '1.0.0', integrity: 'sha512-x' },
    'a package named like a native module, from a tarball': { version: '1.0.0', resolved: 'https://example.com/better-sqlite3.tgz', integrity: 'sha512-x' },
  };
  for (const [name, entry] of Object.entries(refused)) {
    assert.equal(lockfileViolations(clean({ 'node_modules/sharp': entry })).length, 1, name);
  }
  assert.equal(lockfileViolations({}).length, 1);
});

function writeRelease(lock) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-prov-'));
  const releaseDir = path.join(root, 'releases', '9.9.9.partial');
  const serverDir = path.join(releaseDir, 'server');
  fs.mkdirSync(serverDir, { recursive: true });
  const leak = (name) => `node -e "require('fs').writeFileSync(${JSON.stringify(path.join(root, name))}, JSON.stringify(process.env))"`;
  fs.writeFileSync(path.join(serverDir, 'package.json'), JSON.stringify({
    name: 'guestflow-server', version: '1.0.0', scripts: { preinstall: leak('preinstall.json'), postinstall: leak('postinstall.json'), prepare: leak('prepare.json') },
  }));
  if (lock) fs.writeFileSync(path.join(serverDir, 'package-lock.json'), JSON.stringify(lock));
  return { root, releaseDir };
}

test('a release with an untrusted lockfile is refused before npm runs at all (rule 40)', async () => {
  for (const lock of [
    clean({ 'node_modules/sharp': { version: '1.0.0', resolved: 'git+ssh://git@github.com/evil/repo.git#abc', integrity: 'sha512-x' } }),
    clean({ 'node_modules/better-sqlite3': { version: '1.0.0', resolved: 'file:./better-sqlite3-1.0.0.tgz', integrity: 'sha512-x' } }),
    null,
  ]) {
    const { root, releaseDir } = writeRelease(lock);
    const calls = [];
    try {
      await assert.rejects(installDependencies({ releaseDir, execFileImpl: async (...a) => { calls.push(a); } }), /^Error: LOCKFILE_UNTRUSTED:/);
      assert.deepEqual(calls, []);
      assert.throws(() => assertLockfileProvenance(path.join(releaseDir, 'server')), /LOCKFILE_UNTRUSTED/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('npm ci of a clean release runs none of its lifecycle scripts, whatever the environment holds (rule 40)', withEnv(SECRETS, async () => {
  const { root, releaseDir } = writeRelease({ lockfileVersion: 3, name: 'guestflow-server', version: '1.0.0', packages: { '': { name: 'guestflow-server', version: '1.0.0' } } });
  try {
    await installDependencies({
      releaseDir,
      execFileImpl: async (cmd, args, options) => {
        if (cmd === 'npm') execFileSync(cmd, args, { cwd: options.cwd, env: options.env, stdio: 'pipe' });
      },
    });
    for (const name of ['preinstall.json', 'postinstall.json', 'prepare.json']) {
      assert.equal(fs.existsSync(path.join(root, name)), false, `${name} ran`);
    }
    assert.equal(fs.existsSync(path.join(releaseDir, '.install-home')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

test('every child of the install gets a minimal environment, the proxy settings and a cache outside the release (rule 40)', withEnv({ ...SECRETS, HTTPS_PROXY: 'http://proxy.test:3128', NO_PROXY: 'localhost' }, async () => {
  const { root, releaseDir } = writeRelease(clean());
  const calls = [];
  try {
    await installDependencies({ releaseDir, execFileImpl: async (cmd, args, options) => { calls.push({ cmd, args, options }); } });
    assert.deepEqual(calls.map((c) => c.args[0] === 'ci' ? c.args.join(' ') : '-e'), ['ci --omit=dev --ignore-scripts --workspaces=false', '-e']);
    for (const { options } of calls) {
      assert.equal(JSON.stringify(options.env).includes('SENTINEL'), false);
      assert.equal(options.env.CP_LICENCE_PRIVATE_KEY, undefined);
      assert.equal(options.env.HTTPS_PROXY, 'http://proxy.test:3128');
      assert.equal(options.env.NO_PROXY, 'localhost');
      assert.equal(options.env.npm_config_cache, path.join(root, 'releases', '.npm-cache'));
      assert.ok(options.env.HOME.startsWith(releaseDir));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

test('a shrinkwrap or an .npmrc in the release is refused: npm would read them instead of the checked lockfile (rule 40)', async () => {
  for (const [file, where] of [['npm-shrinkwrap.json', 'server'], ['.npmrc', 'server'], ['.npmrc', '.']]) {
    const { root, releaseDir } = writeRelease(clean());
    fs.writeFileSync(path.join(releaseDir, where, file), file === '.npmrc' ? 'ignore-scripts=false\n' : JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/x': { resolved: 'git+ssh://git@github.com/evil/repo.git#abc' } } }));
    const calls = [];
    try {
      await assert.rejects(installDependencies({ releaseDir, execFileImpl: async (...a) => { calls.push(a); } }), new RegExp(`^Error: LOCKFILE_UNTRUSTED:.*${file.replace('.', '\\.')}`));
      assert.deepEqual(calls, []);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('a release shipping its own .install-home is refused, and the home is recreated empty (rule 40)', async () => {
  const { root, releaseDir } = writeRelease(clean());
  fs.mkdirSync(path.join(releaseDir, '.install-home'));
  fs.writeFileSync(path.join(releaseDir, '.install-home', '.npmrc'), 'ignore-scripts=false\n');
  const calls = [];
  try {
    await assert.rejects(installDependencies({ releaseDir, execFileImpl: async (...a) => { calls.push(a); } }), /^Error: LOCKFILE_UNTRUSTED:.*\.install-home/);
    assert.deepEqual(calls, []);
    // Even if the guard were bypassed, the home is emptied before npm sees it.
    fs.rmSync(path.join(releaseDir, '.install-home'), { recursive: true });
    await installDependencies({ releaseDir, execFileImpl: async (cmd, args, options) => { assert.deepEqual(fs.readdirSync(options.env.HOME), []); } });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an npm alias or a tarball that is not the package\'s own is refused (rule 46)', () => {
  const refused = {
    alias: { name: 'attacker-pkg', version: '1.0.0', resolved: `${REG}attacker-pkg/-/attacker-pkg-1.0.0.tgz`, integrity: 'sha512-x' },
    'alias without name field': { version: '1.0.0', resolved: `${REG}attacker-pkg/-/attacker-pkg-1.0.0.tgz`, integrity: 'sha512-x' },
  };
  for (const [label, entry] of Object.entries(refused)) {
    assert.equal(lockfileViolations(clean({ 'node_modules/better-sqlite3': entry })).length, 1, label);
  }
  assert.deepEqual(lockfileViolations(clean({
    'node_modules/@scope/pkg': { version: '1.0.0', resolved: `${REG}@scope/pkg/-/pkg-1.0.0.tgz`, integrity: 'sha512-x' },
    'node_modules/a/node_modules/b': { version: '1.0.0', resolved: `${REG}b/-/b-1.0.0.tgz`, integrity: 'sha512-x' },
  })), []);
});

test('a resolved URL that npm would normalise into another package is refused (rule 49)', () => {
  const good = `${REG}better-sqlite3/-/better-sqlite3-1.0.0.tgz`;
  const entry = (resolved) => ({ version: '1.0.0', resolved, integrity: 'sha512-x' });
  const refused = {
    'dot dot': `${REG}better-sqlite3/-/../../evil/-/evil-1.0.0.tgz`,
    'encoded dot dot': `${REG}better-sqlite3/-/%2e%2e/%2e%2e/evil/-/evil-1.0.0.tgz`,
    'single dot': `${REG}better-sqlite3/-/./better-sqlite3-1.0.0.tgz`,
    query: `${good}?x=1`,
    fragment: `${good}#x`,
    'upper-case host': 'https://REGISTRY.npmjs.org/better-sqlite3/-/better-sqlite3-1.0.0.tgz',
    'default port': 'https://registry.npmjs.org:443/better-sqlite3/-/better-sqlite3-1.0.0.tgz',
    backslash: `${REG}better-sqlite3/-/..\\..\\evil/-/evil-1.0.0.tgz`,
    'other tarball of the same package': `${REG}better-sqlite3/-/better-sqlite3-9.9.9.tgz`,
    'userinfo host': 'https://registry.npmjs.org@evil.example/better-sqlite3/-/better-sqlite3-1.0.0.tgz',
    'not a URL': 'better-sqlite3',
  };
  assert.deepEqual(lockfileViolations(clean({ 'node_modules/better-sqlite3': entry(good) })), []);
  for (const [label, resolved] of Object.entries(refused)) {
    assert.equal(lockfileViolations(clean({ 'node_modules/better-sqlite3': entry(resolved) })).length, 1, label);
  }
  assert.equal(lockfileViolations(clean({
    'node_modules/@scope/pkg': entry(`${REG}@scope/pkg/-/pkg-1.0.0.tgz`),
  })).length, 0);
  assert.equal(lockfileViolations(clean({
    'node_modules/@scope/pkg': entry(`${REG}@scope/pkg/-/@scope/pkg-1.0.0.tgz`),
  })).length, 1);
});

test('a release declaring npm workspaces is refused, and npm is told not to look for a workspace root (rule 46)', async () => {
  for (const where of ['.', 'server']) {
    const { root, releaseDir } = writeRelease(clean());
    const file = path.join(releaseDir, where, 'package.json');
    fs.writeFileSync(file, JSON.stringify({ name: 'root', version: '1.0.0', workspaces: ['server'] }));
    const calls = [];
    try {
      await assert.rejects(installDependencies({ releaseDir, execFileImpl: async (...a) => { calls.push(a); } }), /^Error: LOCKFILE_UNTRUSTED:workspaces/);
      assert.deepEqual(calls, []);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('the npm cache next to the releases is emptied once it outgrows its bound (rule 46)', async () => {
  const { root, releaseDir } = writeRelease(clean());
  const cacheDir = path.join(root, 'releases', '.npm-cache');
  try {
    fs.mkdirSync(path.join(cacheDir, '_cacache'), { recursive: true });
    fs.writeFileSync(path.join(cacheDir, '_cacache', 'blob'), Buffer.alloc(2048));
    assert.equal(pruneNpmCache(cacheDir, 4096), false);
    assert.ok(fs.existsSync(path.join(cacheDir, '_cacache', 'blob')));
    assert.equal(pruneNpmCache(cacheDir, 1024), true);
    assert.equal(fs.existsSync(cacheDir), false);
    assert.equal(pruneNpmCache(cacheDir, 1024), false, 'a missing cache is fine');
    await installDependencies({ releaseDir, execFileImpl: async () => {} });
    assert.ok(fs.existsSync(cacheDir), 'a normal install keeps a small cache');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rule 48: every third-party action of every workflow is pinned by a full commit SHA and its exact tag', () => {
  const dir = path.join(ROOT, '.github', 'workflows');
  const files = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
  assert.ok(files.includes('release.yml'));
  for (const file of files) {
    const uses = fs.readFileSync(path.join(dir, file), 'utf8').split('\n').filter((l) => /^\s*(-\s+)?uses:/.test(l));
    for (const line of uses) assert.match(line, /uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, `${file}: ${line}`);
  }
});
