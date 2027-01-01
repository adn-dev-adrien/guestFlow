// specs/site/wordpress-connector-repository.md rules 2, 3 — `publish-plugin.mjs … wordpress --repo <clone>`: prepared, checked
// and published like a plugin, signed with the release key, listed beside the plugins. Temporary repositories, keys made
// here, no GitHub.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { git, write, commit, load } = require('./pluginLockFixture');
const { connectorRepo, connectorEntry, setConnectorLock, readIn } = require('./connectorFixture');
const { parseConnector, parseIndex } = require('../plugins/registryClient');

const env = { ...process.env };
delete env.NODE_TEST_CONTEXT;

async function scratch(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-connector-publish-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { generateKeyFile } = await load('lib/ed25519Key.mjs');
  const keyFile = path.join(dir, 'registry.pem');
  const releaseKeyFile = path.join(dir, 'release.pem');
  const publicKey = generateKeyFile(keyFile);
  const releaseKey = Buffer.from(generateKeyFile(releaseKeyFile), 'base64').subarray(-32).toString('base64');

  const tracked = (work, branch) => {
    execFileSync('git', ['init', '-q', '--bare', `${work}.git`]);
    git(work, 'config', 'user.name', 't');
    git(work, 'config', 'user.email', 't@example.com');
    git(work, 'config', 'commit.gpgsign', 'false');
    git(work, 'remote', 'add', 'origin', `${work}.git`);
    git(work, 'push', '-q', 'origin', branch);
  };
  const clone = path.join(dir, 'connector');
  const locked = connectorRepo(clone, { releaseKey });
  tracked(clone, 'main');
  const root = path.join(dir, 'core');
  fs.mkdirSync(root);
  git(root, 'init', '-q', '-b', 'master');
  write(root, '.gitignore', 'node_modules\n');
  write(root, 'server/src/tests/setup/isolateDefaultDb.js', '');
  write(root, 'server/src/schema.sql', '-- empty\n');
  setConnectorLock(root, connectorEntry(locked));
  commit(root);
  git(root, 'tag', 'v3.0.0');
  tracked(root, 'master');

  const assets = new Map();
  const releases = [];
  const php = [];
  const deps = {
    root, publicKey,
    releaseTag: () => 'v3.0.0',
    urlOf: () => `${clone}.git`,
    now: () => new Date(),
    log: () => {},
    hostExports: {},
    run: (cmd, args, options = {}) => {
      if (cmd === 'php') { php.push(args); if (php.absent) throw new Error('no php here'); return ''; }
      if (cmd !== 'gh') return execFileSync(cmd, args, { cwd: options.cwd, input: options.input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], env });
      if (args[1] === 'view') throw new Error('release not found');
      releases.push(args);
      for (const file of args.slice(3, args.indexOf('--repo'))) assets.set(`${args[2]}/${path.basename(file)}`, fs.readFileSync(file));
      return '';
    },
    // GitHub answers a release asset with a redirect: a request that refuses them fails.
    fetchImpl: async (url, { redirect } = {}) => {
      if (redirect === 'error') throw new TypeError('fetch failed');
      return new Response(assets.get(url.split('/').slice(-2).join('/')));
    },
  };
  const bump = (version) => {
    write(clone, 'versions.d/wordpress--changed--x.md', '- Nouveau.\n');
    commit(clone, 'fragment');
    return version;
  };
  const push = () => git(clone, 'push', '-q', 'origin', 'main');
  const indexText = () => git(`${root}.git`, 'show', 'plugin-registry:index.json');
  const options = { keyFile, releaseKeyFile, repo: clone };
  return { dir, root, clone, deps, php, releases, assets, locked, bump, push, indexText, options, keyFile, releaseKey };
}

async function prepared(t) {
  const s = await scratch(t);
  const { prepare } = await load('publish-plugin.mjs');
  s.bump();
  prepare('wordpress', s.deps, { repo: s.clone });
  git(s.clone, 'add', '-A');
  commit(s.clone, '1.45.0');
  s.push();
  return { ...s, ...(await load('publish-plugin.mjs')) };
}

test('rule 2: the version comes from the clone\'s own fragments, written in the header, the constant and the readme', async (t) => {
  const s = await prepared(t);
  const php = readIn(s.clone, 'guestflow-booking/guestflow-booking.php');
  assert.match(php, /Version: {11}1\.45\.0\n/);
  assert.match(php, /'GF_BOOKING_VERSION', '1\.45\.0'/);
  assert.match(readIn(s.clone, 'guestflow-booking/readme.txt'), /Stable tag: 1\.45\.0\n[\s\S]*= 1\.45\.0 =\n\* Nouveau\./);
  assert.ok(!fs.existsSync(path.join(s.clone, 'versions.d/wordpress--changed--x.md')));
});

test('rule 2: publish releases v<version> with the zip, SHA256SUMS and the release signature, lists it and writes the lock', async (t) => {
  const s = await prepared(t);
  const entry = await s.publish('wordpress', s.options, s.deps);
  assert.ok(s.php.some(([flag, file]) => flag === '-l' && file.endsWith('guestflow-booking/guestflow-booking.php')));
  const [, , tag] = s.releases[0];
  assert.equal(tag, 'v1.45.0');
  assert.equal(s.releases[0][s.releases[0].indexOf('--repo') + 1], 'adn-dev-adrien/guestflow-wordpress');
  const zip = s.assets.get('v1.45.0/guestflow-booking-1.45.0.zip');
  const sums = s.assets.get('v1.45.0/SHA256SUMS').toString();
  assert.equal(sums, `${crypto.createHash('sha256').update(zip).digest('hex')}  guestflow-booking-1.45.0.zip\n`);
  const key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(s.releaseKey, 'base64')]), format: 'der', type: 'spki' });
  assert.ok(crypto.verify(null, Buffer.from(sums), key, Buffer.from(s.assets.get('v1.45.0/SHA256SUMS.sig').toString().trim(), 'base64')));
  const file = path.join(s.dir, 'read.zip');
  fs.writeFileSync(file, zip);
  const names = execFileSync('unzip', ['-Z1', file], { encoding: 'utf8' }).split('\n').filter(Boolean);
  assert.ok(names.includes('guestflow-booking/guestflow-booking.php'));
  assert.ok(names.every((n) => n.startsWith('guestflow-booking/')), 'the folder WordPress replaces, and nothing else');
  const listed = parseConnector(s.indexText());
  assert.deepEqual([listed.version, listed.url, listed.sha256, listed.notes[0]], ['1.45.0', entry.url, entry.sha256, { version: '1.45.0', lines: ['Nouveau.'] }]);
  assert.deepEqual(JSON.parse(readIn(s.root, 'scripts/plugins.lock.json')).connectors.wordpress,
    { repo: 'adn-dev-adrien/guestflow-wordpress', version: '1.45.0', commit: git(s.clone, 'rev-parse', 'HEAD'), sha256: entry.sha256 });
  await assert.rejects(s.publish('wordpress', s.options, s.deps), /already in the index/);
});

test('rule 2: a dry run releases nothing; another key, a pending fragment and a version GuestFlow already ships are refused', async (t) => {
  const s = await prepared(t);
  await s.publish('wordpress', { ...s.options, dryRun: true }, s.deps);
  assert.equal(s.releases.length, 0);
  assert.equal(git(s.root, 'status', '--porcelain'), '');
  await assert.rejects(s.publish('wordpress', { ...s.options, releaseKeyFile: s.keyFile }, s.deps), /not the release key the connector trusts/);
  await assert.rejects(s.publish('wordpress', { ...s.options, releaseKeyFile: null }, s.deps), /--release-key/);
  write(s.root, 'integrations/wordpress/guestflow-booking/guestflow-booking.php', '/**\n * Version: 1.45.0\n */\n');
  git(s.root, 'add', '-f', 'integrations');
  commit(s.root, 'a release that ships 1.45.0');
  git(s.root, 'tag', 'v3.1.0');
  git(s.root, 'rm', '-qr', 'integrations');
  commit(s.root, 'moved');
  git(s.root, 'push', '-q', 'origin', 'master');
  await assert.rejects(s.publish('wordpress', s.options, { ...s.deps, releaseTag: () => 'v3.1.0' }), /already ships with GuestFlow v3\.1\.0/);
  s.bump();
  s.push();
  await assert.rejects(s.publish('wordpress', s.options, s.deps), /run `prepare wordpress --repo <clone>`/);
});

test('rule 2: without PHP `check` warns and `publish` refuses, releasing nothing', async (t) => {
  const s = await prepared(t);
  s.php.absent = true;
  const said = [];
  const deps = { ...s.deps, log: (line) => said.push(line) };
  await s.check('wordpress', fs.mkdtempSync(path.join(s.dir, 'out-')), deps, { repo: s.clone });
  assert.match(said.join('\n'), /syntax was NOT checked/);
  await assert.rejects(s.publish('wordpress', s.options, deps), /not published without its syntax checked/);
  assert.equal(s.releases.length, 0);
});

test('rule 2: a version older than the one the index lists is refused', async (t) => {
  const s = await prepared(t);
  const below = git(s.clone, 'rev-parse', 'HEAD');
  s.bump();
  s.prepare('wordpress', s.deps, { repo: s.clone });
  git(s.clone, 'add', '-A');
  commit(s.clone, '1.46.0');
  s.push();
  await s.publish('wordpress', s.options, s.deps);
  git(s.root, 'checkout', '-q', '--', 'scripts/plugins.lock.json');
  git(s.clone, 'checkout', '-q', below, '--', '.');
  commit(s.clone, 'back to 1.45.0');
  s.push();
  await assert.rejects(s.publish('wordpress', s.options, s.deps), /1\.45\.0 is older than the 1\.46\.0 the index lists/);
});

test('rule 3: publishing a plugin keeps the connector in the index, and publishing the connector keeps the plugins', async (t) => {
  const s = await prepared(t);
  const manifest = { id: 'demo', name: 'Démo', version: '1.0.0', description: 'd', icon: 'i', group: 'sales-channels', surfaces: ['s'], requires: [], guestflow: '>=3.0.0', sdk: '^2.0.0', changelog: { '1.0.0': ['x'] } };
  write(s.root, 'server/src/plugins/demo/manifest.json', JSON.stringify(manifest));
  git(s.root, 'add', 'server');
  commit(s.root, 'demo');
  git(s.root, 'push', '-q', 'origin', 'master');
  const deps = { ...s.deps, check: async (id, out) => {
    fs.writeFileSync(path.join(out, 'demo.tgz'), 'package');
    return { id, version: '1.0.0', file: 'demo.tgz', manifest };
  } };
  await s.publish('demo', { keyFile: s.keyFile }, deps);
  await s.publish('wordpress', s.options, s.deps);
  assert.equal(parseIndex(s.indexText()).demo.length, 1);
  git(s.root, 'add', 'scripts/plugins.lock.json');
  commit(s.root, 'lock');
  git(s.root, 'push', '-q', 'origin', 'master');
  write(s.root, 'server/src/plugins/demo/manifest.json', JSON.stringify({ ...manifest, version: '1.0.1' }));
  git(s.root, 'add', 'server');
  commit(s.root, 'demo 1.0.1');
  git(s.root, 'push', '-q', 'origin', 'master');
  await s.publish('demo', { keyFile: s.keyFile }, { ...deps, check: async (id, out) => {
    fs.writeFileSync(path.join(out, 'demo.tgz'), 'package 2');
    return { id, version: '1.0.1', file: 'demo.tgz', manifest: { ...manifest, version: '1.0.1' } };
  } });
  assert.equal(parseConnector(s.indexText()).version, '1.45.0');
  assert.equal(parseIndex(s.indexText()).demo.length, 2);
  s.withdraw('demo', '1.0.0', { keyFile: s.keyFile }, s.deps);
  assert.equal(parseConnector(s.indexText()).version, '1.45.0');
});

test('rule 2: check runs the connector\'s tests in the released GuestFlow and in this tree, then lays the locked version back', async (t) => {
  const s = await scratch(t);
  const { check } = await load('publish-plugin.mjs');
  const ran = [];
  const deps = { ...s.deps, releaseTag: () => 'v3.0.0', run: (cmd, args, options = {}) => {
    if (cmd === 'node') { ran.push([options.cwd.startsWith(s.root) ? 'here' : 'released', args.filter((a) => a.startsWith('src/tests/wordpress-connector/'))]); return ''; }
    return s.deps.run(cmd, args, options);
  } };
  const out = fs.mkdtempSync(path.join(s.dir, 'out-'));
  const built = await check('wordpress', out, deps, { repo: s.clone });
  assert.deepEqual(ran, ['released', 'here'].map((where) => [where, ['src/tests/wordpress-connector/connector.test.js']]));
  assert.equal(built.file, 'guestflow-booking-1.44.0.zip');
  assert.ok(fs.existsSync(path.join(out, built.file)));
  assert.equal(JSON.parse(readIn(s.root, 'integrations/wordpress/.plugin-lock.json')).commit, s.locked);
});
