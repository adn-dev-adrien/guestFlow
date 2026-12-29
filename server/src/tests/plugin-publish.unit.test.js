// specs/plugins/plugin-repositories.md rules 2-4, 7b — `scripts/publish-plugin.mjs publish` and `withdraw`: what is refused,
// and the signed index an instance reads. A throwaway key, a local bare repository as `origin`, no GitHub.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { execFileSync } = require('child_process');
const { parseIndex, verifyIndex } = require('../plugins/registryClient');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'publish-plugin.mjs')).href);
const loadKeys = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'lib', 'ed25519Key.mjs')).href);

const manifest = (version) => ({ id: 'demo', name: 'Démo', version, description: 'd', icon: 'i', group: 'sales-channels', surfaces: ['s'], requires: [], guestflow: '>=3.0.0', sdk: '^2.0.0', changelog: { [version]: ['Une ligne.'] } });

async function scratch() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-pub-')));
  const root = path.join(dir, 'work');
  const origin = path.join(dir, 'origin.git');
  const git = (args, cwd = root) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  execFileSync('git', ['init', '-q', '--bare', origin]);
  execFileSync('git', ['init', '-q', '-b', 'master', root]);
  git(['config', 'user.email', 't@example.com']);
  git(['config', 'user.name', 't']);
  git(['remote', 'add', 'origin', origin]);
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  const commit = (message) => { git(['add', '-A']); git(['commit', '-qm', message]); };
  const setVersion = (version) => {
    write('server/src/plugins/demo/manifest.json', JSON.stringify(manifest(version)));
    commit(version);
    git(['push', '-q', 'origin', 'master']);
  };
  setVersion('1.0.0');

  const { generateKeyFile } = await loadKeys();
  const keyFile = path.join(dir, 'key.pem');
  const publicKey = generateKeyFile(keyFile);
  const assets = new Map();
  const gh = [];
  const deps = {
    root,
    publicKey,
    releaseTag: () => null,
    // date-literal-ok: the clock is injected, nothing compares it with today
    now: () => new Date('2026-12-29T10:00:00Z'),
    log: () => {},
    run: (cmd, args, options = {}) => {
      if (cmd === 'git') return execFileSync(cmd, args, { cwd: options.cwd, input: options.input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
      assert.equal(cmd, 'gh');
      if (args[1] === 'view') {
        if (!assets.has(args[2])) throw new Error('release not found');
        return '';
      }
      gh.push(args);
      assets.set(args[2], fs.readFileSync(args[3]));
      return '';
    },
    check: async (id, out) => {
      const { version } = JSON.parse(fs.readFileSync(path.join(root, 'server/src/plugins/demo/manifest.json')));
      const file = `${id}-${version}.tgz`;
      fs.writeFileSync(path.join(out, file), `package ${version}`);
      return { id, version, file, manifest: manifest(version) };
    },
    fetchImpl: async (url) => new Response(assets.get(url.split('/').at(-2))),
  };
  const show = (file) => execFileSync('git', ['show', `plugin-registry:${file}`], { cwd: origin, encoding: 'utf8' });
  const published = () => {
    const text = show('index.json');
    assert.ok(verifyIndex(text, show('index.json.sig'), crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' })));
    return parseIndex(text);
  };
  const branchExists = () => git(['ls-remote', 'origin', 'refs/heads/plugin-registry']) !== '';
  return { dir, root, origin, git, write, commit, setVersion, keyFile, deps, gh, assets, show, published, branchExists };
}

test('publish: an orphan branch holding the two signed files, a release that is never the latest, an entry an instance reads', async () => {
  const { publish } = await load();
  const s = await scratch();
  const entry = await publish('demo', { keyFile: s.keyFile }, s.deps);
  assert.equal(entry.url, 'https://github.com/adn-dev-adrien/guestFlow/releases/download/plugin-demo-v1.0.0/demo-1.0.0.tgz');
  assert.deepEqual(s.published().demo.map((v) => [v.version, v.url, v.size]), [['1.0.0', entry.url, 'package 1.0.0'.length]]);
  assert.ok(s.gh[0].includes('--latest=false'));
  assert.equal(s.gh[0][s.gh[0].indexOf('--target') + 1], s.git(['rev-parse', 'HEAD']));
  assert.equal(s.git(['ls-tree', '--name-only', 'plugin-registry'], s.origin), 'index.json\nindex.json.sig');
  assert.equal(s.git(['rev-list', '--count', 'plugin-registry'], s.origin), '1');

  s.setVersion('1.0.1');
  await publish('demo', { keyFile: s.keyFile }, s.deps);
  assert.deepEqual(s.published().demo.map((v) => v.version), ['1.0.0', '1.0.1']);
  assert.equal(s.git(['rev-list', '--count', 'plugin-registry'], s.origin), '2');
});

test('publish: a version already in the index, or an existing release, is refused', async () => {
  const { publish, withdraw } = await load();
  const s = await scratch();
  await publish('demo', { keyFile: s.keyFile }, s.deps);
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, s.deps), /already in the index/);
  withdraw('demo', '1.0.0', { keyFile: s.keyFile }, s.deps);
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, s.deps), /release or tag plugin-demo-v1\.0\.0 already exists/);
});

test('publish: an existing tag is refused', async () => {
  const { publish } = await load();
  const s = await scratch();
  s.git(['tag', 'plugin-demo-v1.0.0']);
  s.git(['push', '-q', 'origin', 'plugin-demo-v1.0.0']);
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, s.deps), /already exists/);
});

test('publish: a dirty tree or a commit that is not on origin/master is refused', async () => {
  const { publish } = await load();
  const s = await scratch();
  s.write('notes.txt', 'x');
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, s.deps), /not clean/);
  s.commit('unmerged');
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, s.deps), /not origin\/master/);
  assert.equal(s.branchExists(), false);
});

test('publish: a key that is not the registry key, or that did not sign the index, is refused', async () => {
  const { publish } = await load();
  const { generateKeyFile } = await loadKeys();
  const s = await scratch();
  const other = path.join(s.dir, 'other.pem');
  generateKeyFile(other);
  await assert.rejects(publish('demo', { keyFile: other }, s.deps), /not the registry key/);
  await assert.rejects(publish('demo', {}, s.deps), /--key/);
  await publish('demo', { keyFile: s.keyFile }, s.deps);
  s.setVersion('1.0.1');
  await assert.rejects(publish('demo', { keyFile: other }, { ...s.deps, publicKey: null }), /signature does not verify/);
  assert.deepEqual(s.published().demo.map((v) => v.version), ['1.0.0']);
});

test('publish: pending fragments, or a version the released GuestFlow already ships, are refused', async () => {
  const { publish } = await load();
  const s = await scratch();
  s.git(['tag', 'v3.0.0']);
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, { ...s.deps, releaseTag: () => 'v3.0.0' }), /already ships with GuestFlow v3\.0\.0/);
  s.write('versions.d/demo--fixed--x.md', '- Corrigé.\n');
  s.commit('fragment');
  s.git(['push', '-q', 'origin', 'master']);
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, s.deps), /run `prepare demo`/);
  assert.equal(s.gh.length, 0);
});

test('publish: a failed check or --dry-run releases and pushes nothing', async () => {
  const { publish } = await load();
  const s = await scratch();
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, { ...s.deps, check: async () => { throw new Error('its tests fail'); } }), /its tests fail/);
  await publish('demo', { keyFile: s.keyFile, dryRun: true }, s.deps);
  assert.equal(s.gh.length, 0);
  assert.equal(s.branchExists(), false);
});

test('publish: an asset that reads back different is not listed', async () => {
  const { publish } = await load();
  const s = await scratch();
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, { ...s.deps, fetchImpl: async () => new Response('tampered') }), /NOT listed/);
  assert.equal(s.branchExists(), false);
});

test('publish: the push is never forced — a publication made meanwhile wins', async () => {
  const { publish } = await load();
  const s = await scratch();
  await publish('demo', { keyFile: s.keyFile }, s.deps);
  s.setVersion('1.0.1');
  const { run } = s.deps;
  const racing = (cmd, args, options) => {
    if (args[0] === 'push' && args[2].endsWith('plugin-registry')) {
      const tree = s.git(['rev-parse', 'plugin-registry^{tree}'], s.origin);
      const other = execFileSync('git', ['-c', 'user.email=o@example.com', '-c', 'user.name=o', 'commit-tree', tree, '-p', 'plugin-registry', '-m', 'other'], { cwd: s.origin, encoding: 'utf8' }).trim();
      s.git(['update-ref', 'refs/heads/plugin-registry', other], s.origin);
    }
    return run(cmd, args, options);
  };
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, { ...s.deps, run: racing }), /NOT listed/);
  assert.equal(s.git(['log', '-1', '--format=%s', 'plugin-registry'], s.origin), 'other');
});

test('publish: a push that landed but whose answer was lost is a success', async () => {
  const { publish } = await load();
  const s = await scratch();
  const lossy = (cmd, args, options) => {
    const out = s.deps.run(cmd, args, options);
    if (args[0] === 'push') throw new Error('connection reset');
    return out;
  };
  await publish('demo', { keyFile: s.keyFile }, { ...s.deps, run: lossy });
  assert.deepEqual(s.published().demo.map((v) => v.version), ['1.0.0']);
});

test('publish: an older commit of master, or a file git ignores in the plugin folder, is refused', async () => {
  const { publish } = await load();
  const s = await scratch();
  s.setVersion('1.0.1');
  s.git(['checkout', '-q', 'HEAD~1']);
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, s.deps), /not origin\/master/);
  s.git(['checkout', '-q', 'master']);
  s.write('.gitignore', '*.log\n');
  s.commit('ignore');
  s.git(['push', '-q', 'origin', 'master']);
  s.write('server/src/plugins/demo/debug.log', 'x');
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, s.deps), /would be packed: .*debug\.log/);
  assert.equal(s.gh.length, 0);
});

test('publish: a version below the released one is refused; unreleased SDK changes ask for a review', async () => {
  const { publish } = await load();
  const s = await scratch();
  s.setVersion('1.2.0');
  s.git(['tag', 'v3.0.0']);
  s.setVersion('1.1.0');
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, { ...s.deps, releaseTag: () => 'v3.0.0' }), /older than the 1\.2\.0/);
  s.write('versions.d/sdk--added--thing.md', '- `ctx.thing`.\n');
  s.setVersion('1.3.0');
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, s.deps), /sdk--added--thing\.md.*--sdk-reviewed/);
  await publish('demo', { keyFile: s.keyFile, sdkReviewed: true }, s.deps);
});

test('publish: a rolled-back or deleted index branch is never signed again', async () => {
  const { publish } = await load();
  const s = await scratch();
  await publish('demo', { keyFile: s.keyFile }, s.deps);
  s.setVersion('1.0.1');
  await publish('demo', { keyFile: s.keyFile }, s.deps);
  s.setVersion('1.0.2');
  s.git(['update-ref', 'refs/heads/plugin-registry', 'plugin-registry~1'], s.origin);
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, s.deps), /rolled back/);
  s.git(['update-ref', '-d', 'refs/heads/plugin-registry'], s.origin);
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, s.deps), /branch is gone/);
});

test('publish: the entry carries the last ten versions of the changelog, and an index no instance could read is refused', async () => {
  const { publish } = await load();
  const s = await scratch();
  const withLog = (line) => ({ ...s.deps, check: async (id, out) => {
    const built = await s.deps.check(id, out);
    return { ...built, manifest: { ...built.manifest, changelog: Object.fromEntries(Array.from({ length: 12 }, (u, i) => [`1.${i}.0`, [line]])) } };
  } });
  await assert.rejects(publish('demo', { keyFile: s.keyFile }, withLog('x'.repeat(300000))), /would exceed/);
  const entry = await publish('demo', { keyFile: s.keyFile }, withLog('x'));
  assert.deepEqual([Object.keys(entry.manifest.changelog).length, Object.keys(entry.manifest.changelog)[0]], [10, '1.11.0']);
});

test('withdraw: the entry goes, the index stays signed; an unlisted version is refused', async () => {
  const { publish, withdraw } = await load();
  const s = await scratch();
  assert.throws(() => withdraw('demo', '1.0.0', { keyFile: s.keyFile }, s.deps), /not in the index/);
  await publish('demo', { keyFile: s.keyFile }, s.deps);
  s.setVersion('1.0.1');
  await publish('demo', { keyFile: s.keyFile }, s.deps);
  withdraw('demo', '1.0.1', { keyFile: s.keyFile }, s.deps);
  assert.deepEqual(s.published().demo.map((v) => v.version), ['1.0.0']);
  assert.equal(s.assets.size, 2);
});

test('keygen: the public key is the one the registry client reads, the private file is private and never overwritten', async () => {
  const { generateKeyFile, publicKeyOf } = await loadKeys();
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-key-')), 'k.pem');
  const printed = generateKeyFile(file);
  assert.equal(printed, publicKeyOf(crypto.createPrivateKey(fs.readFileSync(file))));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.throws(() => generateKeyFile(file), /EEXIST/);
});
