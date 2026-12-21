// specs/tech/tests-on-the-full-schema.md rules 1-6
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { testDb, templateBuffer, templateFileName, coreKey, pluginKey, publish, CACHE_DIR } = require('./testDb');
const { bootstrap } = require('../db/bootstrap');
const { requirePlugins, skipWithout } = require('../plugins/sdk/testing');

const SRC = path.resolve(__dirname, '..');
const names = (db, type) => db.prepare('SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE \'sqlite_%\' ORDER BY name').pluck().all(type);
const userTables = (db) => names(db, 'table');
const copyTree = (from, to) => fs.cpSync(from, to, { recursive: true, filter: (p) => !['tests', 'node_modules'].includes(path.basename(p)) });

test('rule 1: two bare handles share no row', () => {
  const a = testDb();
  const b = testDb();
  a.prepare("INSERT INTO properties (name) VALUES ('A')").run();
  assert.equal(b.prepare('SELECT COUNT(*) FROM properties').pluck().get(), 0);
});

test('rule 1: a bare copy has every table, index, trigger and view of a bootstrapped database, and no row but the ledger', () => {
  const real = new Database(':memory:');
  const log = console.log;
  console.log = () => {};
  try { bootstrap(real); } finally { console.log = log; }
  const bare = testDb();
  for (const type of ['table', 'index', 'trigger', 'view']) assert.deepEqual(names(bare, type), names(real, type), type);
  for (const t of userTables(real)) assert.deepEqual(bare.pragma(`table_info("${t}")`), real.pragma(`table_info("${t}")`), t);
  const filled = userTables(bare).filter((t) => t !== 'migrations' && bare.prepare(`SELECT 1 FROM "${t}"`).get());
  assert.deepEqual(filled, []);
  assert.ok(bare.prepare('SELECT COUNT(*) FROM migrations').pluck().get() > 0, 'the ledger and the schema floor stay');
  assert.equal(bare.pragma('foreign_keys', { simple: true }), 1);
});

test('rule 1: ids start at 1 on a bare copy', () => {
  assert.equal(testDb().prepare("INSERT INTO properties (name) VALUES ('A')").run().lastInsertRowid, 1);
});

test('rule 2: a seeded copy holds what a first boot leaves', () => {
  const db = testDb({ seeded: true });
  assert.equal(db.prepare('SELECT COUNT(*) FROM app_settings').pluck().get(), 1);
  assert.ok(db.prepare('SELECT COUNT(*) FROM users').pluck().get() >= 1);
  assert.ok(db.prepare('SELECT COUNT(*) FROM options').pluck().get() > 0);
  assert.ok(db.prepare('SELECT COUNT(*) FROM email_templates').pluck().get() > 0);
});

test('rule 3: a plugin set holds that plugin\'s tables and not another\'s', { skip: requirePlugins(['linen', 'hourly-resources']) ? false : 'plugins not shipped' }, () => {
  const linen = testDb({ plugins: ['linen'] });
  assert.ok(userTables(linen).includes('laundry_trip_skips'));
  assert.ok(!userTables(linen).includes('resource_bookings'));
  const both = testDb({ plugins: ['hourly-resources', 'linen'] });
  assert.ok(userTables(both).includes('resource_bookings') && userTables(both).includes('laundry_trip_skips'));
  assert.equal(templateFileName({ plugins: ['linen', 'hourly-resources'] }), templateFileName({ plugins: ['hourly-resources', 'linen'] }), 'the set is sorted');
});

test('rule 4: editing an input of the key changes it (schema, migration, read view)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-key-'));
  try {
    for (const entry of ['schema.sql', 'db', 'migrations', 'domains', 'plugins']) copyTree(path.join(SRC, entry), path.join(tmp, entry));
    fs.mkdirSync(path.join(tmp, 'tests'), { recursive: true });
    fs.copyFileSync(path.join(SRC, 'tests', 'testDb.js'), path.join(tmp, 'tests', 'testDb.js'));
    const base = coreKey(tmp);
    assert.equal(coreKey(tmp), base, 'same bytes, same key');
    const touch = (rel) => fs.appendFileSync(path.join(tmp, rel), '\n-- edit\n');
    const bumped = (rel) => { touch(rel); const k = coreKey(tmp); assert.notEqual(k, base, rel); return k; };
    let last = bumped('schema.sql');
    const migration = fs.readdirSync(path.join(tmp, 'migrations', 'steps'))[0];
    touch(path.join('migrations', 'steps', migration));
    assert.notEqual(coreKey(tmp), last);
    last = coreKey(tmp);
    const seed = path.join('domains', 'catalogue', 'models', fs.readdirSync(path.join(tmp, 'domains', 'catalogue', 'models')).find((f) => /Seed/.test(f)));
    touch(seed);
    assert.notEqual(coreKey(tmp), last);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('rule 4: editing a plugin file changes the key of its set', { skip: skipWithout(['linen']) }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-key-'));
  try {
    copyTree(path.join(SRC, 'plugins'), path.join(tmp, 'plugins'));
    const before = pluginKey(['linen'], tmp);
    assert.equal(pluginKey(['linen'], tmp), before, 'same bytes, same key');
    fs.appendFileSync(path.join(tmp, 'plugins', 'linen', fs.readdirSync(path.join(tmp, 'plugins', 'linen')).find((f) => f.endsWith('.js'))), '\n// edit\n');
    assert.notEqual(pluginKey(['linen'], tmp), before);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('rule 4: the file name carries the key, so a stale template is never read after an edit', () => {
  assert.ok(templateFileName().startsWith(coreKey()));
  assert.match(templateFileName({ plugins: ['linen'] }), /-bare-plugins-linen-[0-9a-f]{16}\.db$/);
});

test('rule 4: publishing a template removes the files of other keys and of the same variant, keeps the others', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-cache-'));
  try {
    for (const f of ['aaaa-bare.db', 'aaaa-seeded.db', 'bbbb-bare.db']) fs.writeFileSync(path.join(dir, f), 'x');
    publish(path.join(dir, 'aaaa-bare.db'), Buffer.from('new'));
    assert.deepEqual(fs.readdirSync(dir).sort(), ['aaaa-bare.db', 'aaaa-seeded.db']);
    assert.equal(fs.readFileSync(path.join(dir, 'aaaa-bare.db'), 'utf8'), 'new');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rule 4: writers racing on a cold cache never leave a reader a half-written file', { timeout: 30000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-race-'));
  try {
    const file = path.join(dir, 'k-bare.db');
    const payload = crypto.randomBytes(4 * 1024 * 1024);
    const payloadFile = path.join(dir, 'payload.bin');
    fs.writeFileSync(payloadFile, payload);
    const writer = `const {publish}=require(${JSON.stringify(path.join(__dirname, 'testDb.js'))});const b=require('fs').readFileSync(process.argv[1]);for(let i=0;i<15;i++)publish(${JSON.stringify(file)},b);`;
    const children = Array.from({ length: 4 }, () => require('child_process').spawn(process.execPath, ['-e', writer, payloadFile], { stdio: 'ignore' }));
    let seen = 0;
    const exited = Promise.all(children.map((c) => new Promise((resolve) => c.on('exit', resolve))));
    let done = false;
    exited.then(() => { done = true; });
    while (!done) {
      try { const got = fs.readFileSync(file); seen += 1; assert.equal(got.length, payload.length); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      await new Promise((r) => setTimeout(r, 2));
    }
    assert.deepEqual(fs.readFileSync(file), payload);
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f !== 'payload.bin'), ['k-bare.db'], 'no temp file left');
    assert.ok(seen > 0, 'the reader saw the file at least once');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rule 4: a write through a copy never reaches the template file', () => {
  const file = path.join(CACHE_DIR, templateFileName());
  templateBuffer();
  const before = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const db = testDb();
  db.prepare("INSERT INTO properties (name) VALUES ('A')").run();
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), before);
  assert.equal(testDb().prepare('SELECT COUNT(*) FROM properties').pluck().get(), 0);
});

test('rule 1: a copy carries the handle-level installs of bootstrap()', () => {
  const db = testDb();
  assert.equal(db.__stayWriteTrail, true);
  assert.equal(db.__statementCache, true);
});

// What a child process under the preload reads of its first user: the seeded template's admin hash is the same bytes in every
// process (copied), a first boot hashes a random password each time.
function adminHashSeenBy(ownDbPath) {
  const code = `${ownDbPath ? `process.env.DB_PATH = ${JSON.stringify(ownDbPath)};` : ''}
    const db = require(${JSON.stringify(path.join(SRC, 'database.js'))}); process.stdout.write(db.prepare('SELECT passwordHash FROM users ORDER BY id LIMIT 1').pluck().get());`;
  const out = require('child_process').spawnSync(process.execPath, ['--require', path.join(SRC, 'tests', 'setup', 'isolateDefaultDb.js'), '-e', code], {
    cwd: path.join(SRC, '..'), encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: 'child' },
  });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

test('rule 5: the default handle starts from the seeded template (same admin bytes); a test that sets its own DB_PATH keeps its first boot', () => {
  const template = new Database(templateBuffer({ seeded: true }));
  const seededHash = template.prepare('SELECT passwordHash FROM users ORDER BY id LIMIT 1').pluck().get();
  assert.equal(adminHashSeenBy(), seededHash);
  const own = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-own-'));
  try {
    assert.notEqual(adminHashSeenBy(path.join(own, 'own.db')), seededHash);
  } finally { fs.rmSync(own, { recursive: true, force: true }); }
});
