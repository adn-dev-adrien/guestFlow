// specs/site/wordpress-connector-repository.md rules 1, 2, 4 — GuestFlow sets no connector version any more: no fragment here,
// the locked version never goes down, and the release packages the laid one before reading its version.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT, git, write, commit, load } = require('./pluginLockFixture');
const { PHP, README, connectorEntry, setConnectorLock } = require('./connectorFixture');

const lock = connectorEntry('a'.repeat(40), { version: '1.45.0' });

test('rule 2: a connector fragment here is refused and says where it goes', async () => {
  const { connectorViolations } = await load('check-plugin-versions.mjs');
  const found = connectorViolations({ lock, version: '1.45.0', fragments: [{ file: 'wordpress--fixed--x.md', component: 'wordpress' }] });
  assert.equal(found.length, 1);
  assert.match(found[0], /adn-dev-adrien\/guestflow-wordpress.*move the fragment/);
});

test('rule 1: the move out of git never lowers the version, another commit needs a higher one, and the laid header is the lock\'s', async () => {
  const { connectorViolations } = await load('check-plugin-versions.mjs');
  assert.deepEqual(connectorViolations({ lock, version: '1.45.0', baseVersion: '1.44.0' }), []);
  assert.match(connectorViolations({ lock, version: '1.45.0', baseVersion: '1.46.0' }).join(), /never lowers/);
  assert.match(connectorViolations({ lock, version: '1.44.0' }).join(), /laid at 1\.44\.0/);
  assert.match(connectorViolations({ lock, version: '1.45.0', baseLock: { ...lock, commit: 'b'.repeat(40) } }).join(), /needs a higher version/);
  assert.deepEqual(connectorViolations({ lock: { ...lock, sha256: 'c'.repeat(64) }, version: '1.45.0', baseLock: lock }), []);
});

test('rule 2: apply-version-fragments refuses a connector fragment once it is locked', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-connector-apply-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(ROOT, 'scripts'), path.join(root, 'scripts'), { recursive: true });
  write(root, 'package.json', '{"version":"3.0.0"}');
  write(root, 'server/src/plugins/sdk/version.js', "const SDK_VERSION = '2.0.0';\n");
  write(root, 'integrations/wordpress/guestflow-booking/guestflow-booking.php', PHP('1.45.0'));
  write(root, 'integrations/wordpress/guestflow-booking/readme.txt', README('1.45.0'));
  setConnectorLock(root, lock);
  git(root, 'init', '-q');
  commit(root);
  git(root, 'tag', 'v3.0.0');
  commit(root, 'after the release');
  write(root, 'versions.d/wordpress--fixed--x.md', '- Corrigé.\n');
  const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'apply-version-fragments.mjs'), '--plan'], { cwd: root, encoding: 'utf8', env: { ...process.env, GF_REPO_ROOT: root } });
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /wordpress lives in its own repository .*move the fragment/);
});

test('rule 4: the release lays the locked connector before reading its version, and packages it one last time', () => {
  const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  assert.ok(workflow.indexOf('node scripts/fetch-plugins.mjs') < workflow.indexOf('GF_BOOKING_VERSION'));
  assert.match(workflow, /Package the WordPress plugin\n\s+# One bridge version \(specs\/site\/wordpress-connector-repository\.md rule 4\): remove this step/);
});
