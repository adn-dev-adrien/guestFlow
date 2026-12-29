// specs/plugins/plugin-repositories.md rules 9-10 — the lock file and the command that lays the locked plugins in place.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.resolve(__dirname, '..', '..', '..', 'scripts', 'fetch-plugins.mjs')).href);

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
const write = (root, file, content) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), content);
};
const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8');

function tmp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-plugins-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function pluginRepo(dir, id, { version = '1.0.0', manifestId = id } = {}) {
  const repo = path.join(dir, id);
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q');
  write(repo, 'manifest.json', JSON.stringify({ id: manifestId, version }));
  write(repo, 'server/index.js', "module.exports = require('../sdk');\n");
  write(repo, 'server/tests/a[1].test.js', 'x\n');
  write(repo, 'client/index.js', 'export default 1;\n');
  return { repo, commit: commit(repo), version };
}

function commit(repo) {
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'c');
  return git(repo, 'rev-parse', 'HEAD');
}

const entry = (id, plugin, over = {}) => ({ repo: `adn-dev-adrien/guestflow-plugin-${id}`, version: plugin.version, commit: plugin.commit, sha256: 'a'.repeat(64), ...over });

/** A GuestFlow tree locking the given plugins, and the options that fetch them from local repositories. */
function tree(dir, plugins) {
  const root = path.join(dir, 'core');
  fs.mkdirSync(root);
  git(root, 'init', '-q');
  write(root, 'server/src/plugins/sdk/index.js', "module.exports = 'sdk';\n");
  write(root, 'client/src/plugins/index.js', '\n');
  setLock(root, plugins);
  commit(root);
  return { root, urlOf: (repo) => path.join(dir, repo.replace('adn-dev-adrien/guestflow-plugin-', '')) };
}
const setLock = (root, plugins) => write(root, 'scripts/plugins.lock.json', JSON.stringify({ plugins }));
const status = (root) => git(root, 'status', '--porcelain', '-uall');

test('the committed lock is valid, and an empty lock needs neither git nor the network', async (t) => {
  const { readLock, fetchPlugins } = await load();
  readLock();
  const root = tmp(t);
  setLock(root, {});
  assert.deepEqual(fetchPlugins({ root, urlOf: () => assert.fail('no fetch') }), []);
});

test('a lock entry of the wrong shape, and a wrong argument, are refused', async (t) => {
  const { readLock, parseLocals } = await load();
  const root = tmp(t);
  const good = entry('alpha', { version: '1.0.0', commit: 'b'.repeat(40) });
  for (const [plugins, why] of [
    [{ Alpha_1: good }, /kebab/],
    [{ alpha: { ...good, repo: 'someone/guestflow-plugin-alpha' } }, /repo must be/],
    [{ alpha: { ...good, version: '1.0' } }, /version/],
    [{ alpha: { ...good, commit: 'b'.repeat(39) } }, /commit/],
    [{ alpha: { ...good, sha256: undefined } }, /sha256/],
  ]) {
    setLock(root, plugins);
    assert.throws(() => readLock(root), why);
  }
  assert.deepEqual(parseLocals(['--local', 'alpha=../a=b']), { alpha: '../a=b' });
  assert.throws(() => parseLocals(['--local', 'alpha']), /usage/);
  assert.throws(() => parseLocals(['--link', 'alpha=x']), /usage/);
});

test('the locked commit is laid in both folders, ignored by git, and a second run does nothing', async (t) => {
  const { fetchPlugins, lockProblems } = await load();
  const dir = tmp(t);
  const alpha = pluginRepo(dir, 'alpha');
  write(alpha.repo, 'server/later.js', 'later\n');
  commit(alpha.repo);
  const { root, urlOf } = tree(dir, { alpha: entry('alpha', alpha) });

  assert.match(lockProblems(root).join(), /absent ou différent/);
  assert.deepEqual(fetchPlugins({ root, urlOf }), ['alpha']);
  assert.equal(JSON.parse(read(root, 'server/src/plugins/alpha/manifest.json')).id, 'alpha');
  assert.equal(read(root, 'client/src/plugins/alpha/index.js'), 'export default 1;\n');
  assert.ok(!fs.existsSync(path.join(root, 'server/src/plugins/alpha/later.js')), 'the locked commit, not the head');
  assert.equal(status(root), '', 'nothing laid shows in git status');
  assert.deepEqual(lockProblems(root), []);
  assert.deepEqual(fetchPlugins({ root, urlOf: () => assert.fail('no fetch') }), []);

  write(root, 'server/src/plugins/alpha/new.js', 'n\n');
  assert.match(status(root), /alpha\/new\.js/, 'a new file in a laid folder is not hidden');
});

test('a folder tracked by git, and local changes, are never overwritten', async (t) => {
  const { fetchPlugins, lockProblems } = await load();
  const dir = tmp(t);
  const alpha = pluginRepo(dir, 'alpha');
  const { root, urlOf } = tree(dir, { alpha: entry('alpha', alpha) });
  fetchPlugins({ root, urlOf });

  write(root, 'server/src/plugins/alpha/index.js', 'edited\n');
  assert.match(lockProblems(root).join(), /modifié localement/);
  assert.throws(() => fetchPlugins({ root, urlOf }), /alpha: local changes.*alpha\/index\.js/);
  assert.equal(read(root, 'server/src/plugins/alpha/index.js'), 'edited\n');

  fs.rmSync(path.join(root, 'server/src/plugins/alpha'), { recursive: true });
  write(root, 'server/src/plugins/alpha/mine.js', 'mine\n');
  assert.throws(() => fetchPlugins({ root, urlOf }), /local changes.*mine\.js/);

  git(root, 'add', 'server/src/plugins/alpha/mine.js');
  assert.throws(() => fetchPlugins({ root, urlOf }), /tracked by git/);
});

test('a failure halfway leaves every folder as it was', async (t) => {
  const { fetchPlugins } = await load();
  const dir = tmp(t);
  const alpha = pluginRepo(dir, 'alpha');
  const beta = pluginRepo(dir, 'beta');
  const { root, urlOf } = tree(dir, { alpha: entry('alpha', alpha), beta: entry('beta', beta) });
  fetchPlugins({ root, urlOf });

  write(alpha.repo, 'manifest.json', JSON.stringify({ id: 'alpha', version: '1.1.0' }));
  const next = { version: '1.1.0', commit: commit(alpha.repo) };
  for (const [bad, why] of [
    [{ version: '1.0.0', commit: 'c'.repeat(40) }, /beta:/],
    [{ version: '9.0.0', commit: beta.commit }, /beta: manifest\.json says version/],
  ]) {
    setLock(root, { alpha: entry('alpha', next), beta: entry('beta', bad) });
    assert.throws(() => fetchPlugins({ root, urlOf }), why);
    assert.equal(JSON.parse(read(root, 'server/src/plugins/alpha/manifest.json')).version, '1.0.0');
    assert.deepEqual(fs.readdirSync(root).filter((name) => name.startsWith('.plugin-fetch')), []);
  }

  const wrong = pluginRepo(dir, 'gamma', { manifestId: 'other' });
  setLock(root, { gamma: entry('gamma', wrong) });
  assert.throws(() => fetchPlugins({ root, urlOf }), /manifest\.json says id "other"/);

  for (const link of ['server/out', 'client']) {
    fs.rmSync(path.join(beta.repo, link), { recursive: true, force: true });
    fs.symlinkSync('/etc', path.join(beta.repo, link));
    setLock(root, { beta: entry('beta', { version: '1.0.0', commit: commit(beta.repo) }) });
    assert.throws(() => fetchPlugins({ root, urlOf }), new RegExp(`symbolic link is not accepted: ${path.basename(link)}`));
    fs.rmSync(path.join(beta.repo, link));
  }
});

test('deleted files are laid again, and a folder whose plugin left the lock is reported', async (t) => {
  const { fetchPlugins, lockProblems } = await load();
  const dir = tmp(t);
  const alpha = pluginRepo(dir, 'alpha');
  const { root, urlOf } = tree(dir, { alpha: entry('alpha', alpha) });
  fetchPlugins({ root, urlOf });
  for (const file of ['client/src/plugins/alpha', 'server/src/plugins/alpha/index.js', 'server/src/plugins/alpha/.gitignore']) {
    fs.rmSync(path.join(root, file), { recursive: true });
    assert.match(lockProblems(root).join(), /modifié localement/);
    assert.deepEqual(fetchPlugins({ root, urlOf }), ['alpha']);
    assert.deepEqual(lockProblems(root), []);
  }
  setLock(root, {});
  assert.match(lockProblems(root).join(), /plugin alpha : posé mais plus dans le lock/);
});

test('--local lays a copy of a sibling clone, refreshed by running it again; a plain run restores the locked commit', async (t) => {
  const { fetchPlugins, lockProblems } = await load();
  const dir = tmp(t);
  const alpha = pluginRepo(dir, 'alpha');
  const { root, urlOf } = tree(dir, { alpha: entry('alpha', alpha) });
  const local = () => fetchPlugins({ root, urlOf, locals: { alpha: alpha.repo } });
  const laid = 'server/src/plugins/alpha/index.js';
  assert.throws(() => fetchPlugins({ root, urlOf, locals: { beta: alpha.repo } }), /not in plugins\.lock/);

  write(alpha.repo, 'server/index.js', 'work\n');
  write(alpha.repo, 'server/apps/x/node_modules/dep/index.js', 'dep\n');
  local();
  assert.equal(read(root, laid), 'work\n');
  assert.ok(!fs.lstatSync(path.join(root, laid)).isSymbolicLink());
  assert.ok(!fs.existsSync(path.join(root, 'server/src/plugins/alpha/apps/x/node_modules')), 'no node_modules');
  assert.equal(status(root), '');
  assert.match(lockProblems(root).join(), /copie locale/);

  write(alpha.repo, 'server/index.js', 'more work\n');
  local();
  assert.equal(read(root, laid), 'more work\n');

  write(root, laid, 'edited in the copy\n');
  assert.throws(local, /local changes.*alpha\/index\.js/);
  assert.throws(() => fetchPlugins({ root, urlOf }), /local changes/);
  write(root, laid, 'more work\n');

  assert.deepEqual(fetchPlugins({ root, urlOf }), ['alpha']);
  assert.equal(read(root, laid), "module.exports = require('../sdk');\n");
  assert.equal(read(alpha.repo, 'server/index.js'), 'more work\n', 'the clone is untouched');
  assert.deepEqual(lockProblems(root), []);
});
