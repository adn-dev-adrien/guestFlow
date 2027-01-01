// specs/hosting/public-demo-mode.md rules 12, 13, 17, 18 — the seed builds a demo through the real API, and only ever replaces a demo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const sharp = require('sharp');
const { listPlugins } = require('../plugins/sdk/testing');
const { tempDir, runSeed } = require('./demoServerFixture');

// What this checkout ships: a plugin may be absent (rule 17), the demo is then built without it.
const shipped = (ids) => ids.filter((id) => listPlugins().includes(id));

// A database of somebody: a users table without the demo account.
function realDatabase(file) {
  const db = new Database(file);
  // legacy schema: the seed must refuse any database, whatever its age
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT); INSERT INTO users (email) VALUES ('owner@example.org')");
  db.close();
  return fs.readFileSync(file);
}

test('rule 13: a file that is not a demo database is refused and left byte for byte', () => {
  const dir = tempDir();
  const real = path.join(dir, 'real.db');
  const bytes = realDatabase(real);
  const empty = path.join(dir, 'empty.db');
  fs.writeFileSync(empty, '');
  const text = path.join(dir, 'notes.db');
  fs.writeFileSync(text, 'not a database');
  const link = path.join(dir, 'link.db');
  fs.symlinkSync(real, link);
  for (const target of [real, empty, text, link]) {
    const run = runSeed(['--db', target]);
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stderr, /not a demo database/);
    assert.ok(fs.existsSync(target));
    assert.equal(fs.existsSync(`${target}.data`), false);
  }
  assert.deepEqual(fs.readFileSync(real), bytes);
  assert.equal(fs.readFileSync(text, 'utf8'), 'not a database');
  assert.ok(fs.lstatSync(link).isSymbolicLink());
});

test('rules 12, 17, 18: a demo is built through the API, replaced by the next run, and DB_PATH is never its target', async () => {
  const dir = tempDir();
  const target = path.join(dir, 'demo.db');
  const other = path.join(dir, 'production.db');
  const bytes = realDatabase(other);
  const photos = path.join(dir, 'photos');
  fs.mkdirSync(photos);
  await sharp({ create: { width: 8, height: 8, channels: 3, background: '#335533' } }).png().toFile(path.join(photos, 'a.png'));

  for (let run = 1; run <= 2; run += 1) {
    const seeded = runSeed(['--db', target, '--photos', photos], { DB_PATH: other });
    assert.equal(seeded.status, 0, seeded.stdout + seeded.stderr);
    assert.match(seeded.stdout, /(\d+)\/\1 stays created/);
  }
  assert.deepEqual(fs.readFileSync(other), bytes);

  const db = new Database(target, { readonly: true });
  const all = (sql) => db.prepare(sql).all();
  assert.deepEqual(all("SELECT email, mustChangePassword AS must FROM users WHERE isSupportAccount = 0"), [{ email: 'demo@example.com', must: 0 }]);
  assert.deepEqual(all('SELECT id FROM plugins WHERE enabled = 1 ORDER BY id').map((p) => p.id),
    shipped(['accounting-export', 'gift-vouchers', 'hourly-resources', 'linen', 'promo-codes', 'sas', 'stay-invoices']));
  // Nothing of a real establishment travels with the plugins installed (rule 15).
  // `soliomap_kept` is the name of a migration, in no screen.
  assert.equal(/solio(?!map_kept)|satillieu|estiva|granja/i.test(fs.readFileSync(target, 'latin1')), false);
  const count = (where) => db.prepare(`SELECT COUNT(*) AS n FROM reservations WHERE ${where}`).get().n;
  assert.ok(count("kind = 'reservation'") > 100);
  assert.ok(count('cancelledAt IS NOT NULL') > 0);
  assert.ok(count('depositPaid = 1') > 0 && count('balancePaid = 1') > 0);
  assert.ok(count("kind = 'devis'") > 0);
  const baths = all('SELECT sessions FROM reservation_resources');
  assert.equal(baths.length > 0, shipped(['hourly-resources']).length === 1);
  assert.ok(baths.every((l) => JSON.parse(l.sessions).length === 1));
  // The photo is attached without touching the rest of the lodging.
  const [photo] = all('SELECT photo, name, depositPercent FROM properties ORDER BY id LIMIT 1');
  assert.deepEqual([photo.name, photo.depositPercent], ['Le Gîte du Four', 30]);
  assert.ok(fs.existsSync(path.join(`${target}.data`, photo.photo)));
  db.close();
});
