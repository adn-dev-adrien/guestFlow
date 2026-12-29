// specs/site/wordpress-connector-repository.md rule 1 — the connector's lock entry: apart from the plugins, laid in
// `integrations/wordpress/` and its two test folders, ignored by git, with the same refusals as a plugin.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { git, write, commit, load } = require('./pluginLockFixture');
const { connectorRepo, connectorEntry, setConnectorLock } = require('./connectorFixture');

function scratch(t, options) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-connector-lock-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, 'connector');
  const sha = connectorRepo(repo, options);
  const root = path.join(dir, 'core');
  fs.mkdirSync(root);
  git(root, 'init', '-q');
  write(root, 'server/src/schema.sql', '-- empty\n');
  setConnectorLock(root, connectorEntry(sha));
  commit(root);
  return { dir, repo, sha, root, urlOf: () => repo };
}

test('rule 1: the committed lock names the connector apart from the plugins', async () => {
  const { unitsOf, readLock, CONNECTOR_REPO } = await load('lib/pluginLockFiles.mjs');
  assert.equal(unitsOf().wordpress.repo, CONNECTOR_REPO);
  assert.equal(readLock().wordpress, undefined, 'no tool that walks `plugins` sees it');
});

test('rule 1: it is laid where its tests run, ignored by git, and listed for the tools', async (t) => {
  const { fetchPlugins, lockProblems } = await load('fetch-plugins.mjs');
  const { laidFiles, changedLockIds } = await load('lib/pluginLockFiles.mjs');
  const s = scratch(t);
  assert.deepEqual(fetchPlugins({ root: s.root, urlOf: s.urlOf }), ['wordpress']);
  const laid = laidFiles(s.root).sort();
  for (const file of ['integrations/wordpress/INSTALL.md', 'integrations/wordpress/guestflow-booking/guestflow-booking.php',
    'server/src/tests/wordpress-connector/connector.test.js', 'client/src/__tests__/wordpress-connector/notes.md']) {
    assert.ok(laid.includes(file), file);
  }
  assert.ok(!laid.some((f) => f.endsWith('README.md')), 'the repository\'s own pages stay there');
  assert.equal(git(s.root, 'status', '--porcelain', '-uall'), '');
  assert.deepEqual(lockProblems(s.root), []);
  assert.deepEqual(fetchPlugins({ root: s.root, urlOf: s.urlOf }), [], 'already right');
  git(s.root, 'branch', 'base');
  setConnectorLock(s.root, connectorEntry(s.sha, { sha256: 'a'.repeat(64) }));
  assert.deepEqual(changedLockIds('base', { root: s.root }), ['wordpress']);
  setConnectorLock(s.root, null);
  assert.match(lockProblems(s.root).join(), /connecteur wordpress : posé mais plus dans le lock/);
});

test('rule 1: local edits, a tracked folder and a symbolic link are refused; --local lays a clone', async (t) => {
  const { fetchPlugins, lockProblems } = await load('fetch-plugins.mjs');
  const s = scratch(t);
  fetchPlugins({ root: s.root, urlOf: s.urlOf });
  write(s.root, 'integrations/wordpress/INSTALL.md', 'edited\n');
  assert.throws(() => fetchPlugins({ root: s.root, urlOf: s.urlOf }), /local changes are not overwritten: integrations\/wordpress\/INSTALL\.md/);
  write(s.root, 'integrations/wordpress/INSTALL.md', '# Install\n');

  write(s.repo, 'INSTALL.md', 'working copy\n');
  fetchPlugins({ root: s.root, urlOf: s.urlOf, locals: { wordpress: s.repo } });
  assert.equal(fs.readFileSync(path.join(s.root, 'integrations/wordpress/INSTALL.md'), 'utf8'), 'working copy\n');
  assert.match(lockProblems(s.root).join(), /copie locale/);

  fs.symlinkSync('/etc/hosts', path.join(s.repo, 'guestflow-booking/link'));
  assert.throws(() => fetchPlugins({ root: s.root, urlOf: s.urlOf, locals: { wordpress: s.repo } }), /symbolic link/);
  fs.rmSync(path.join(s.repo, 'guestflow-booking/link'));

  git(s.root, 'add', '-f', 'integrations/wordpress/INSTALL.md');
  assert.throws(() => fetchPlugins({ root: s.root, urlOf: s.urlOf }), /tracked by git/);
});

test('rule 1: a commit whose header is not the locked version is refused, and so is another repository', async (t) => {
  const { fetchPlugins } = await load('fetch-plugins.mjs');
  const s = scratch(t, { version: '1.43.0' });
  assert.throws(() => fetchPlugins({ root: s.root, urlOf: s.urlOf }), /says version 1\.43\.0, the lock 1\.44\.0/);
  setConnectorLock(s.root, connectorEntry(s.sha, { repo: 'someone/else' }));
  assert.throws(() => fetchPlugins({ root: s.root, urlOf: s.urlOf }), /repo must be adn-dev-adrien\/guestflow-wordpress/);
});
