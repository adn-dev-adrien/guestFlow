// specs/plugins/plugin-repositories.md rules 3, 5b, 8 — `publish-plugin.mjs --repo <clone>`: a locked plugin is prepared, checked and
// published from a clone of its own repository. Temporary git repositories with local `origin`s, a throwaway key, no GitHub.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { git, write, load, commit } = require('./pluginLockFixture');

const env = { ...process.env };
delete env.NODE_TEST_CONTEXT;

const ID = 'demo';
const REPO = 'adn-dev-adrien/guestflow-plugin-demo';
const LAID = 'server/src/plugins/demo';
const manifest = (version) => ({ id: ID, name: 'Démo', version, description: 'd', icon: 'i', group: 'sales-channels', surfaces: ['s'], requires: [], guestflow: '>=3.0.0', sdk: '^2.0.0', changelog: { [version]: ['Une ligne.'] }, hostImports: {} });
const PASSING = "require('node:test')('ok', () => {});\n";
const PROBE = "module.exports = (db) => db.prepare('PRAGMA table_info(things)').all();\n";
const yearsAhead = (years) => { const d = new Date(); d.setFullYear(d.getFullYear() + years); return d.toISOString().slice(0, 10); };

async function scratch(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-from-repo-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repository = (name, branch) => {
    const work = path.join(dir, name);
    execFileSync('git', ['init', '-q', '--bare', `${work}.git`]);
    execFileSync('git', ['init', '-q', '-b', branch, work]);
    git(work, 'config', 'user.email', 't@example.com');
    git(work, 'config', 'user.name', 't');
    git(work, 'config', 'commit.gpgsign', 'false');
    git(work, 'remote', 'add', 'origin', `${work}.git`);
    return work;
  };
  const push = (work, branch) => git(work, 'push', '-q', 'origin', branch);

  const clone = repository('clone', 'main');
  write(clone, 'manifest.json', JSON.stringify(manifest('1.0.0')));
  write(clone, '.gitignore', '*.log\n');
  write(clone, 'server/index.js', 'module.exports = {};\n');
  write(clone, 'server/tests/demo.test.js', PASSING);
  const locked = commit(clone);
  push(clone, 'main');

  const root = repository('core', 'master');
  const entry = { repo: REPO, version: '1.0.0', commit: locked };
  write(root, '.gitignore', 'node_modules\n');
  write(root, 'scripts/plugins.lock.json', JSON.stringify({ plugins: { [ID]: entry } }));
  write(root, 'server/src/schema.sql', 'CREATE TABLE things (id INTEGER);\n');
  write(root, 'server/src/plugins/sdk/version.js', "const SDK_VERSION = '2.5.0';\n");
  write(root, 'client/src/plugins/hostModules.json', '{}');
  write(root, 'server/src/tests/setup/isolateDefaultDb.js', '');
  commit(root);
  git(root, 'tag', 'v3.0.0');
  push(root, 'master');

  const { generateKeyFile } = await load('lib/ed25519Key.mjs');
  const keyFile = path.join(dir, 'key.pem');
  const assets = new Map();
  const gh = [];
  const deps = {
    root,
    publicKey: generateKeyFile(keyFile),
    releaseTag: () => null,
    urlOf: () => `${clone}.git`,
    now: () => new Date(),
    log: () => {},
    hostExports: {},
    run: (cmd, args, options = {}) => {
      if (cmd !== 'gh') return execFileSync(cmd, args, { cwd: options.cwd, input: options.input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], env });
      if (args[1] === 'view') throw new Error('release not found');
      gh.push(args);
      assets.set(args[2], fs.readFileSync(args[3]));
      return '';
    },
    build: async (id, out) => {
      const built = JSON.parse(fs.readFileSync(path.join(root, LAID, 'manifest.json'), 'utf8'));
      fs.mkdirSync(path.join(out, id), { recursive: true });
      fs.writeFileSync(path.join(out, id, 'manifest.json'), JSON.stringify(built));
      return { id, version: built.version, file: `${id}-${built.version}.tgz` };
    },
    fetchImpl: async (url) => new Response(assets.get(url.split('/').at(-2))),
  };
  const out = path.join(dir, 'out');
  fs.mkdirSync(out);
  const change = (file, text, message = file) => { write(clone, file, text); commit(clone, message); push(clone, 'main'); };
  const marker = () => JSON.parse(fs.readFileSync(path.join(root, LAID, '.plugin-lock.json'), 'utf8'));
  const lockEntry = () => JSON.parse(fs.readFileSync(path.join(root, 'scripts/plugins.lock.json'), 'utf8')).plugins[ID];
  return { dir, root, clone, keyFile, deps, out, gh, entry, change, push, marker, lockEntry };
}

/** A publication whose check is faked, and records what it was given. */
function faked(s) {
  const seen = {};
  const deps = { ...s.deps, check: async (id, out, d, { repo }) => {
    seen.files = fs.readdirSync(path.join(repo, 'server'));
    const built = JSON.parse(fs.readFileSync(path.join(repo, 'manifest.json'), 'utf8'));
    fs.writeFileSync(path.join(out, 'p.tgz'), 'package');
    return { id, version: built.version, file: 'p.tgz', manifest: built };
  } };
  return { deps, seen };
}

test('rule 5b: --repo is required for a locked plugin, refused for one still here, and must be its clone', async (t) => {
  const { prepare, check, publish } = await load('publish-plugin.mjs');
  const s = await scratch(t);
  assert.throws(() => prepare(ID, s.deps), /--repo <clone> is required/);
  await assert.rejects(check(ID, s.out, s.deps), /--repo <clone> is required/);
  await assert.rejects(publish(ID, { keyFile: s.keyFile }, s.deps), /--repo <clone> is required/);
  assert.throws(() => prepare('other', s.deps, { repo: s.clone }), /still lives in this repository/);
  await assert.rejects(publish('other', { coreRef: 'x' }, s.deps), /--core-ref goes with --repo/);
  write(s.clone, 'manifest.json', JSON.stringify({ ...manifest('1.0.0'), id: 'other' }));
  assert.throws(() => prepare(ID, s.deps, { repo: s.clone }), /is not a clone of demo/);
});

test('rules 5b, 8: prepare applies the clone\'s fragments to its manifest and deletes them there', async (t) => {
  const { prepare } = await load('publish-plugin.mjs');
  const s = await scratch(t);
  write(s.clone, 'versions.d/demo--fixed--x.md', '- Corrigé.\n');
  assert.equal(prepare(ID, s.deps, { repo: s.clone }), '1.0.1');
  const after = JSON.parse(fs.readFileSync(path.join(s.clone, 'manifest.json'), 'utf8'));
  assert.deepEqual([after.version, after.changelog['1.0.1'][0]], ['1.0.1', 'Corrigé.']);
  assert.ok(!fs.existsSync(path.join(s.clone, 'versions.d/demo--fixed--x.md')));
  write(s.clone, 'versions.d/sdk--added--y.md', '- x\n');
  assert.throws(() => prepare(ID, s.deps, { repo: s.clone }), /names something else/);
});

test('rule 5b: check tests the clone, then lays the locked version back, also when the check fails', async (t) => {
  const { check } = await load('publish-plugin.mjs');
  const s = await scratch(t);
  s.change('server/added.js', 'module.exports = 1;\n');
  const deps = { ...s.deps, releaseTag: () => 'v3.0.0' };
  const seen = {};
  await check(ID, s.out, { ...deps, build: async (...args) => {
    seen.laid = fs.existsSync(path.join(s.root, LAID, 'added.js'));
    return deps.build(...args);
  } }, { repo: s.clone });
  assert.equal(seen.laid, true);
  assert.equal(s.marker().commit, s.entry.commit);
  assert.ok(!fs.existsSync(path.join(s.root, LAID, 'added.js')));

  await assert.rejects(check(ID, s.out, { ...deps, build: async () => { throw new Error('no build'); } }, { repo: s.clone }), /^Error: no build$/);
  assert.equal(s.marker().commit, s.entry.commit);

  // What a test or a build left in the copy does not stop the lay-back.
  await check(ID, s.out, { ...deps, build: async (...args) => { write(s.root, `${LAID}/stray.snap`, '1'); return deps.build(...args); } }, { repo: s.clone });
  assert.ok(!fs.existsSync(path.join(s.root, LAID, 'stray.snap')));

  // A lay-back that fails is added to the first error, never in its place.
  await assert.rejects(check(ID, s.out, { ...deps, build: async () => {
    fs.renameSync(s.clone, `${s.clone}-gone`);
    fs.renameSync(`${s.clone}.git`, `${s.clone}-gone.git`);
    throw new Error('no build');
  } }, { repo: s.clone }), /no build\n.*could not be laid back/s);
});

test('rule 5b: a date the calendar will pass and a schema probe, added since the previous tag, are refused', async (t) => {
  const { check, addedLineProblems } = await load('publish-plugin.mjs');
  const s = await scratch(t);
  const soon = yearsAhead(1);
  s.change('server/old.js', PROBE);
  git(s.clone, 'tag', 'v1.0.0');
  // What the previous version already held, and a date nothing compares with today, pass.
  s.change('server/tests/more.test.js', `// date-literal-ok: an input\nconst a = '${soon}';\n`);
  assert.deepEqual(addedLineProblems(ID, s.clone, s.deps), []);

  s.change('server/tests/late.test.js', `const day = '${soon}';\n`);
  s.change('server/new.js', PROBE);
  const problems = addedLineProblems(ID, s.clone, s.deps);
  assert.equal(problems.length, 2);
  assert.match(problems.join('\n'), new RegExp(`server/tests/late\\.test\\.js:1 {2}the calendar will pass ${soon}`));
  assert.match(problems.join('\n'), /server\/new\.js:1 {2}a schema probe/);
  await assert.rejects(check(ID, s.out, s.deps, { repo: s.clone }), /a schema probe/);
  assert.equal(s.marker().commit, s.entry.commit);
});

test('rule 5b: with no v* tag the gates read every line added since the first commit', async (t) => {
  const { addedLineProblems } = await load('publish-plugin.mjs');
  const s = await scratch(t);
  assert.deepEqual(addedLineProblems(ID, s.clone, s.deps), []);
  s.change('server/schema.js', '-- a comment\n');
  git(s.clone, 'tag', 'v1.0.0');
  s.change('server/schema.js', PROBE);
  assert.equal(addedLineProblems(ID, s.clone, s.deps).length, 1, 'a removed SQL comment is no file header');
  const shallow = path.join(s.dir, 'shallow');
  git(s.dir, 'clone', '-q', '--depth', '1', '-b', 'main', `file://${s.clone}.git`, shallow);
  assert.throws(() => addedLineProblems(ID, shallow, s.deps), /shallow clone/);
});

test('rule 5b: publish releases v<version> in the plugin\'s repository and writes the lock', async (t) => {
  const { publish } = await load('publish-plugin.mjs');
  const s = await scratch(t);
  s.change('manifest.json', JSON.stringify(manifest('1.1.0')));
  write(s.clone, 'server/debug.log', 'ignored by git');
  const { deps, seen } = faked(s);
  const published = await publish(ID, { keyFile: s.keyFile, repo: s.clone }, deps);
  const head = git(s.clone, 'rev-parse', 'HEAD');
  assert.ok(!seen.files.includes('debug.log'), 'only what is committed goes out');
  assert.equal(published.url, `https://github.com/${REPO}/releases/download/v1.1.0/p.tgz`);
  const release = s.gh[0];
  assert.deepEqual([release[2], release[release.indexOf('--repo') + 1], release[release.indexOf('--target') + 1]], ['v1.1.0', REPO, head]);
  assert.deepEqual(s.lockEntry(), { repo: REPO, version: '1.1.0', commit: head, sha256: published.sha256 });
});

test('rule 5b: the locked version published for the first time only adds the SHA-256, which the version check accepts', async (t) => {
  const { publish } = await load('publish-plugin.mjs');
  const { lockedViolations } = await load('check-plugin-versions.mjs');
  const s = await scratch(t);
  await publish(ID, { keyFile: s.keyFile, repo: s.clone }, faked(s).deps);
  const judged = (baseLock) => lockedViolations({ lock: { [ID]: s.lockEntry() }, baseLock, manifests: { [ID]: manifest('1.0.0') } });
  assert.deepEqual(judged({ [ID]: s.entry }), []);
  assert.match(judged({ [ID]: { ...s.entry, sha256: 'b'.repeat(64) } }).join(), /needs a higher version/);
});

test('rule 3: a version published from GuestFlow before the move, or shipped by a release whose tag is not here, is refused', async (t) => {
  const { publish } = await load('publish-plugin.mjs');
  const s = await scratch(t);
  const { deps } = faked(s);
  git(s.root, 'push', '-q', 'origin', 'v3.0.0');
  git(s.root, 'tag', '-d', 'v3.0.0');
  await assert.rejects(publish(ID, { keyFile: s.keyFile, repo: s.clone }, { ...deps, releaseTag: () => 'v3.0.0' }), /already ships with GuestFlow v3\.0\.0/);
  git(s.root, 'push', '-q', 'origin', `HEAD:refs/tags/plugin-${ID}-v1.0.0`);
  await assert.rejects(publish(ID, { keyFile: s.keyFile, repo: s.clone }, deps), /already exists/);
});

test('rule 5b: the lock left by a publication does not stop the next one', async (t) => {
  const { publish } = await load('publish-plugin.mjs');
  const s = await scratch(t);
  await publish(ID, { keyFile: s.keyFile, repo: s.clone }, faked(s).deps);
  s.change('manifest.json', JSON.stringify(manifest('1.1.0')));
  await publish(ID, { keyFile: s.keyFile, repo: s.clone }, faked(s).deps);
  assert.equal(s.lockEntry().version, '1.1.0');
});

test('rule 5b: a dry run releases nothing and writes nothing', async (t) => {
  const { publish } = await load('publish-plugin.mjs');
  const s = await scratch(t);
  await publish(ID, { keyFile: s.keyFile, repo: s.clone, dryRun: true }, faked(s).deps);
  assert.equal(s.gh.length, 0);
  assert.deepEqual(s.lockEntry(), s.entry);
  assert.equal(git(s.root, 'ls-remote', 'origin', 'refs/heads/plugin-registry'), '');
  assert.equal(git(s.root, 'status', '--porcelain'), '');
});

test('rule 5b: publish refuses a clone or a GuestFlow that is not the pushed tip, pending fragments and a shipped or older version', async (t) => {
  const { publish } = await load('publish-plugin.mjs');
  const s = await scratch(t);
  const { deps } = faked(s);
  const run = (over = {}, d = deps) => publish(ID, { keyFile: s.keyFile, repo: s.clone, ...over }, d);

  await assert.rejects(run({}, { ...deps, releaseTag: () => 'v3.0.0' }), /already ships with GuestFlow v3\.0\.0/);
  write(s.clone, 'server/index.js', 'dirty');
  await assert.rejects(run(), /not clean/);
  commit(s.clone, 'unpushed');
  await assert.rejects(run(), /not origin\/main/);
  s.push(s.clone, 'main');
  s.change('versions.d/demo--fixed--x.md', '- Corrigé.\n');
  await assert.rejects(run(), /run `prepare demo --repo <clone>`/);
  git(s.clone, 'rm', '-qr', 'versions.d');
  s.change('manifest.json', JSON.stringify(manifest('0.9.0')));
  await assert.rejects(run(), /older than the 1\.0\.0/);
  s.change('manifest.json', JSON.stringify(manifest('1.1.0')));

  // GuestFlow ahead of origin/master is refused, unless --core-ref names the pushed branch it is on.
  git(s.root, 'checkout', '-qb', 'inte/x');
  commit(s.root, 'ahead');
  s.push(s.root, 'inte/x');
  await assert.rejects(run(), /not origin\/master/);
  await run({ coreRef: 'inte/x', dryRun: true });
  assert.equal(s.gh.length, 0);
});
