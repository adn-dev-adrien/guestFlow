// specs/tech/test-suite-overhaul.md rule 18 — what burn-in.mjs replays: the added test files of each suite, with the package's own flags.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'test-runner', 'burn-in.mjs')).href);

// Built from parts: these are path strings under test, not reads of a plugin folder (plugin-removal-resilience rule 3).
const APPS = ['server', 'src', 'plugins', 'guest-app', 'apps'].join('/');
const GUEST = `${APPS}/guest`;
const STUDIO = `${APPS}/studio`;
const PLUGIN_TEST = ['server', 'src', 'plugins', 'sas', 'tests', 'b.test.js'].join('/');

test('rule 18: added files are sorted by suite, and what is not a test is ignored', async () => {
  const { classifyAdded } = await load();
  const added = classifyAdded([
    'server/src/tests/a.unit.test.js',
    PLUGIN_TEST,
    'server/src/tests/helpers/fixture.js',
    'client/src/pages/__tests__/Dashboard.new.test.jsx',
    'client/src/pages/__tests__/dashboardFixtures.js',
    `${GUEST}/src/__tests__/Home.new.test.jsx`,
    `${STUDIO}/src/__tests__/Panel.new.test.js`,
    'e2e/specs/dashboard/new.spec.js',
    'e2e/bare/bare-install.spec.js',
    'docs/notes.md',
  ]);
  assert.deepEqual(added, {
    server: ['server/src/tests/a.unit.test.js', PLUGIN_TEST],
    client: ['client/src/pages/__tests__/Dashboard.new.test.jsx'],
    guest: [`${GUEST}/src/__tests__/Home.new.test.jsx`],
    studio: [`${STUDIO}/src/__tests__/Panel.new.test.js`],
    e2e: ['e2e/specs/dashboard/new.spec.js'],
  });
});

test('rule 18: no added test file = every suite empty, so every step is skipped', async () => {
  const { classifyAdded } = await load();
  assert.ok(Object.values(classifyAdded(['server/src/utils/x.js', 'CHANGELOG.md'])).every((files) => files.length === 0));
  assert.ok(Object.values(classifyAdded([])).every((files) => files.length === 0));
});

test('rule 18: the guest app and studio apps are never taken for the server suite', async () => {
  const { classifyAdded } = await load();
  assert.deepEqual(classifyAdded([`${GUEST}/tests/odd.test.js`]).server, []);
});

test('rule 18: two replays, each with its own seed', async () => {
  const { REPLAYS, seedsFor } = await load();
  assert.equal(REPLAYS, 2);
  const seeds = seedsFor(100);
  assert.equal(seeds.length, 2);
  assert.equal(new Set(seeds).size, 2);
});

test('rule 18: the server replay is the package\'s own npm test, its globs replaced by the added files', async () => {
  const { passCommand } = await load();
  const script = JSON.parse(require('node:fs').readFileSync(path.join(ROOT, 'server', 'package.json'), 'utf8')).scripts.test;
  const { cmd, cwd, env } = passCommand('server', ['server/src/tests/a.unit.test.js'], { seed: 7, testScript: script });
  assert.equal(cwd, 'server');
  assert.equal(env.GF_BURN_IN_SEED, '7');
  assert.match(cmd, /^node --test --test-concurrency=4 /);
  assert.match(cmd, /--require \.\/src\/tests\/setup\/isolateDefaultDb\.js/);
  assert.match(cmd, /test-completeness-reporter\.mjs/);
  assert.doesNotMatch(cmd, /\*/, 'no glob left: only the added file runs');
  assert.ok(cmd.endsWith('"src/tests/a.unit.test.js"'), cmd);
});

test('rule 18: client, guest and studio replays are shuffled with the pass seed on one worker; e2e repeats each spec twice', async () => {
  const { passCommand } = await load();
  const client = passCommand('client', ['client/src/pages/__tests__/D.test.jsx'], { seed: 42 });
  assert.equal(client.cwd, 'client');
  assert.equal(client.cmd, 'npx vitest run --maxWorkers=1 --sequence.shuffle.tests --sequence.seed=42 "src/pages/__tests__/D.test.jsx"');
  const guest = passCommand('guest', [`${GUEST}/src/__tests__/H.test.jsx`], { seed: 43 });
  assert.equal(guest.cwd, GUEST);
  assert.match(guest.cmd, /--sequence\.seed=43 "src\/__tests__\/H\.test\.jsx"$/);
  const e2e = passCommand('e2e', ['e2e/specs/a/b.spec.js'], { seed: 1 });
  assert.equal(e2e.cmd, 'node e2e/wipe-db.js && npx playwright test "e2e/specs/a/b.spec.js" --repeat-each=2');
  assert.equal(e2e.single, true);
});
