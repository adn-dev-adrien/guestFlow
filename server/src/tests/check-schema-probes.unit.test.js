// specs/tech/tests-on-the-full-schema.md rules 10, 13, 14 — the diff gate and the report of scripts/check-schema-probes.mjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'check-schema-probes.mjs')).href);

// legacy schema: fixture text the gate under test reads, never executed
const SCHEMA = 'CREATE TABLE IF NOT EXISTS reservations (id INTEGER PRIMARY KEY, propertyId INTEGER NOT NULL, depositPaidCash REAL);\n';
const MIGRATIONS = "db.exec(`CREATE TABLE IF NOT EXISTS resource_bookings (id INTEGER PRIMARY KEY)`);\n";

/** A throw-away repo: a base commit, then `files` written on top as the branch. */
function repoWith(baseFiles, branchFiles) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schema-probes-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
  const write = (files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); } };
  git('init', '-q', '-b', 'base');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  write({ 'server/src/schema.sql': SCHEMA, 'server/src/plugins/hourly-resources/migrations.js': MIGRATIONS, ...baseFiles });
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'branch');
  write(branchFiles);
  git('add', '-A');
  git('commit', '-qm', 'branch');
  return dir;
}
const run = async (baseFiles, branchFiles) => {
  const { gate } = await load();
  const dir = repoWith(baseFiles, branchFiles);
  try { return gate({ base: 'base', root: dir }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

const MODEL = 'server/src/domains/reservations/models/someModel.js';
const probe = "const cols = db.prepare('PRAGMA table_info(reservations)').all();\n";

test('rule 13: a probe added to a model fails', async () => {
  const v = await run({}, { [MODEL]: probe });
  assert.equal(v.length, 1);
  assert.match(v[0], /someModel\.js:1 .*schema probe outside the allow-list/);
});

test('rules 13-14: a probe in server/src/db/, a boot migration or a plugin migrations.js passes', async () => {
  assert.deepEqual(await run({}, {
    'server/src/db/hygiene2.js': probe,
    'server/src/migrations/steps/x.js': probe,
    'server/src/plugins/hourly-resources/migrations.js': `${MIGRATIONS}${probe}`,
    'server/src/domains/catalogue/models/optionCategoriesMigration.js': probe,
  }), []);
});

test('rule 14: a core probe of a plugin-owned table passes from outside the plugin, not from inside it', async () => {
  const sqlMaster = "const has = db.prepare(\"SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'resource_bookings'\").get();\n";
  assert.deepEqual(await run({}, { [MODEL]: sqlMaster }), []);
  const own = await run({}, { 'server/src/plugins/hourly-resources/bookingsModel.js': sqlMaster });
  assert.equal(own.length, 1);
  assert.deepEqual(await run({}, { [MODEL]: "db.prepare(\"SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'reservations'\")\n" }).then((v) => v.length), 1);
  assert.equal((await run({}, { [MODEL]: 'const c = tableColumns(db, name); db.prepare(`PRAGMA table_info(${name})`);\n' })).length, 1, 'a variable table is refused');
});

test('rule 13: a comment naming a probe, or a probe in a test file, is not a probe', async () => {
  assert.deepEqual(await run({}, { [MODEL]: '// the old PRAGMA table_info(reservations) fallback is gone\n', 'server/src/tests/x.unit.test.js': probe, 'server/src/tests/helperFixture.js': probe }), []);
});

test('rule 13: an added hand-built core table fails; with the legacy comment it passes; a non-core table passes', async () => {
// legacy schema: fixture text the gate under test reads, never executed
  const built = "db.exec('CREATE TABLE reservations (id INTEGER PRIMARY KEY)');\n";
  const bad = await run({}, { 'server/src/tests/a.unit.test.js': built });
  assert.equal(bad.length, 1);
  assert.match(bad[0], /hand-built `reservations` table .*testDb\(\)/);
  assert.deepEqual(await run({}, { 'server/src/tests/a.unit.test.js': `// legacy schema: a v4.30 database\n${built}` }), []);
  assert.deepEqual(await run({}, { 'server/src/tests/a.unit.test.js': "db.exec('CREATE TABLE scratch (id INTEGER)');\n" }), []);
  assert.equal((await run({}, { 'server/src/plugins/linen/tests/a.test.js': built })).length, 1, 'plugin tests too');
});

test('rule 13: a template string CREATE TABLE with the legacy comment two lines above passes', async () => {
  const text = "// legacy schema: pre-4.30\nconst db = open();\ndb.exec(`CREATE TABLE IF NOT EXISTS reservations (\n id INTEGER\n)`);\n";
  assert.deepEqual(await run({}, { 'server/src/tests/a.unit.test.js': text }), []);
});

test('rule 13: a removed probe passes, and a line the base file already holds (moved, reindented) is not an added line', async () => {
  assert.deepEqual(await run({ [MODEL]: `${probe}x\n` }, { [MODEL]: 'x\n' }), []);
  assert.deepEqual(await run({ [MODEL]: `${probe}x\n` }, { [MODEL]: `x\n  ${probe}` }), []);
  assert.equal((await run({ [MODEL]: `${probe}x\n` }, { [MODEL]: `${probe}${probe}x\n` })).length, 1, 'a second copy is new');
});

test('rule 13: a renamed file keeps what its old path held', async () => {
  const dir = repoWith({ 'server/src/domains/a/models/old.js': `${probe}${'// filler line\n'.repeat(8)}` }, { 'server/src/note.txt': 'x' });
  try {
    execFileSync('git', ['mv', 'server/src/domains/a/models/old.js', 'server/src/domains/a/models/renamed.js'], { cwd: dir });
    execFileSync('git', ['commit', '-qam', 'mv'], { cwd: dir });
    const { gate } = await load();
    assert.deepEqual(gate({ base: 'base', root: dir }), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rule 10: columnsOfCreate reads top-level columns and skips constraints', async () => {
  const { columnsOfCreate } = await load();
  assert.deepEqual(columnsOfCreate('id INTEGER PRIMARY KEY, "name" TEXT DEFAULT (lower(\'A,B\')), FOREIGN KEY (id) REFERENCES t(id), UNIQUE (name)'), ['id', 'name']);
});

test('rule 10: the report names, per probe file, the test files whose hand-built table lacks the probed column', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schema-probes-report-'));
  try {
    const w = (f, c) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); };
    w('server/src/schema.sql', SCHEMA);
    w(MODEL, "const has = db.pragma('table_info(reservations)').some((c) => c.name === 'depositPaidCash');\n");
    w('server/src/domains/reservations/models/otherModel.js', "const has = db.pragma('table_info(reservations)').some((c) => c.name === 'propertyId');\n");
// legacy schema: fixture text the gate under test reads, never executed
    w('server/src/tests/loose.unit.test.js', "db.exec('CREATE TABLE reservations (id INTEGER, propertyId INTEGER)');\n");
    w('server/src/tests/full.unit.test.js', "db.exec('CREATE TABLE reservations (id INTEGER, propertyId INTEGER); ALTER TABLE reservations ADD COLUMN depositPaidCash REAL');\n");
    const { report } = await load();
    const r = report(dir);
    const byFile = Object.fromEntries(r.files.map((f) => [path.basename(f.file), f]));
    assert.deepEqual(byFile['someModel.js'].columns, [{ name: 'reservations.depositPaidCash', lacking: ['server/src/tests/loose.unit.test.js'] }]);
    assert.equal(byFile['someModel.js'].deletable, false);
    assert.equal(byFile['otherModel.js'].deletable, true, 'every hand-built table has propertyId');
    assert.deepEqual(r.perTable.reservations.files.sort(), ['server/src/tests/full.unit.test.js', 'server/src/tests/loose.unit.test.js']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rule 13: the real repository, against its own HEAD, adds nothing (the gate runs on the working tree)', async () => {
  const { gate } = await load();
  assert.deepEqual(gate({ base: 'HEAD' }), []);
});
