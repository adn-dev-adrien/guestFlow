// specs/plugins/plugin-repositories.md rule 17 — a plugin file changed on a branch that still tracks it reaches the plugin's clone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { lockFixture, load, git, write, commit, setLock, ID, DIR } = require('./pluginLockFixture');

test('files, manifest and fragments of a locked plugin are carried; a dirty clone stops everything', async (t) => {
  const { root } = lockFixture(t, { files: { [`${DIR}/manifest.json`]: '{"id":"zz-fake"}\n', [`${DIR}/a.js`]: '1\n', [`${DIR}/gone.js`]: 'x\n' } });
  const { carry } = await load('carry-plugin-changes.mjs');
  const clones = path.join(path.dirname(root), 'clones');
  const clone = path.join(clones, ID);
  const read = (file) => fs.readFileSync(path.join(clone, file), 'utf8');
  fs.mkdirSync(clone, { recursive: true });
  git(clone, 'init', '-q');
  write(clone, 'manifest.json', '{"id":"zz-fake"}\n');
  write(clone, 'server/a.js', '1\n');
  write(clone, 'server/gone.js', 'x\n');
  commit(clone);

  git(root, 'checkout', '-qb', 'work');
  write(root, `${DIR}/a.js`, '2\n');
  write(root, `${DIR}/manifest.json`, '{"id":"zz-fake","surfaces":[]}\n');
  fs.rmSync(path.join(root, DIR, 'gone.js'));
  write(root, 'client/src/plugins/zz-fake/index.js', 'new\n');
  write(root, `versions.d/${ID}--fixed--x.md`, '- Corrigé.\n');
  write(root, 'versions.d/sdk--added--y.md', '- y\n');
  commit(root);
  assert.deepEqual(carry('master', 'work', { root, clones }), [], 'a plugin still in git is left alone');

  setLock(root, { [ID]: { repo: `adn-dev-adrien/guestflow-plugin-${ID}`, version: '1.0.0', commit: 'a'.repeat(40) } });
  write(clone, 'draft', '');
  assert.throws(() => carry('master', 'work', { root, clones }), /is not clean/);
  assert.equal(read('server/a.js'), '1\n');
  fs.rmSync(path.join(clone, 'draft'));

  assert.deepEqual(carry('master', 'work', { root, clones }), [ID]);
  assert.equal(read('server/a.js'), '2\n');
  assert.equal(read('manifest.json'), '{"id":"zz-fake","surfaces":[]}\n');
  assert.equal(read('client/index.js'), 'new\n');
  assert.equal(read(`versions.d/${ID}--fixed--x.md`), '- Corrigé.\n');
  assert.ok(!fs.existsSync(path.join(clone, 'server/gone.js')));
  assert.ok(!fs.existsSync(path.join(clone, 'versions.d/sdk--added--y.md')));
});
