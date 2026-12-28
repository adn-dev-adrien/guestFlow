const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createRecipeStore } = require('../store');
const { createTariffRecipeModel } = require('../model');
const { copyBundledToLocal, resolveLocalDir, BUNDLED_DIR } = require('../localRecipes');
const { testDb } = require('../../../tests/testDb');

// specs/pricing/tariff-recipes.md rule 70 — the bundled recipes become local files of the instance
// (loop dec3 r2, genericity-6, release 1): byte-identical, idempotent, never overwriting, one entry per id,
// and no price moves.

const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gf-recipes-'));
const BUNDLED = fs.readdirSync(BUNDLED_DIR).filter((f) => f.endsWith('.json'));

test('rule 70: every bundled recipe is copied byte for byte, and a second run copies nothing', () => {
  const localDir = path.join(tmp(), 'recipes');
  assert.deepEqual(copyBundledToLocal({ localDir }), BUNDLED);
  for (const f of BUNDLED) assert.equal(sha(path.join(localDir, f)), sha(path.join(BUNDLED_DIR, f)));
  assert.deepEqual(copyBundledToLocal({ localDir }), []);
});

test('rule 70: an existing local file is never overwritten, nor shadowed by a same-id file under another name', () => {
  const localDir = tmp();
  const [first, ...shadowed] = BUNDLED;
  fs.writeFileSync(path.join(localDir, first), '{"edited":true}');
  shadowed.forEach((file, i) => {
    const other = JSON.parse(fs.readFileSync(path.join(BUNDLED_DIR, file), 'utf8'));
    fs.writeFileSync(path.join(localDir, `my-own-name-${i}.json`), JSON.stringify({ ...other, version: '9.9.9' }));
  });
  assert.deepEqual(copyBundledToLocal({ localDir }), []);
  assert.equal(fs.readFileSync(path.join(localDir, first), 'utf8'), '{"edited":true}');
  for (const file of shadowed) assert.equal(fs.existsSync(path.join(localDir, file)), false);
});

test('rule 70: the store lists each recipe once, as local, and an identical copy overrides nothing', () => {
  const localDir = tmp();
  copyBundledToLocal({ localDir });
  const list = createRecipeStore({ bundledDir: BUNDLED_DIR, localDir }).listRecipes();
  assert.equal(list.length, BUNDLED.length);
  assert.equal(new Set(list.map((r) => r.id)).size, list.length);
  for (const r of list) { assert.equal(r.source, 'local'); assert.equal(r.overridesBundled, false); }

  const id = list[0].id;
  const file = path.join(localDir, list[0].file);
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), version: '9.9.9' }));
  const edited = createRecipeStore({ bundledDir: BUNDLED_DIR, localDir }).listRecipes().find((r) => r.id === id);
  assert.equal(edited.overridesBundled, true);
});

test('rule 70: the plugin boot step copies into the data dir, and only for a file database', () => {
  const dir = tmp();
  const prior = process.env.GUESTFLOW_RECIPES_DIR;
  const memoryDir = path.join(tmp(), 'recipes');
  process.env.GUESTFLOW_RECIPES_DIR = memoryDir;
  try {
    const migrations = [];
    const noop = new Proxy(() => noop, { get: () => noop });
    const ctx = new Proxy({}, { get: (_, k) => (k === 'migrations' ? (l) => migrations.push(...l) : noop) });
    require('../index').register(ctx);
    const step = migrations.find((m) => m.name === 'bundled_recipes_to_local_v1');
    assert.ok(step, 'the step is listed with the plugin migrations');
    step.up({ name: ':memory:' });
    assert.equal(fs.existsSync(memoryDir), false);
    delete process.env.GUESTFLOW_RECIPES_DIR;
    step.up({ name: path.join(dir, 'guestflow.db') });
    assert.deepEqual(fs.readdirSync(path.join(dir, 'recipes')).sort(), BUNDLED);
    assert.equal(resolveLocalDir(path.join(dir, 'guestflow.db')), path.join(dir, 'recipes'));
  } finally {
    if (prior !== undefined) process.env.GUESTFLOW_RECIPES_DIR = prior;
    else delete process.env.GUESTFLOW_RECIPES_DIR;
  }
});

test('rule 70: applying a recipe from the local copy writes exactly what the bundled one writes', () => {
  const localDir = tmp();
  copyBundledToLocal({ localDir });
  const snapshot = (store, id) => {
    const db = testDb({ plugins: ['tariff-recipes'] });
    db.prepare("INSERT INTO platforms (name, commissionPercent) VALUES ('direct', 0)").run();
    db.prepare("INSERT INTO properties (id, name) VALUES (1, 'P')").run();
    const result = createTariffRecipeModel(db, store).apply(1, id);
    const strip = (rows) => rows.map(({ id: _i, createdAt: _c, updatedAt: _u, ...rest }) => rest);
    return JSON.stringify({
      applied: result.applied,
      rules: strip(db.prepare('SELECT * FROM pricing_rules ORDER BY startDate, endDate, id').all()),
      property: strip(db.prepare('SELECT * FROM properties').all()),
    });
  };
  for (const f of BUNDLED) {
    const id = JSON.parse(fs.readFileSync(path.join(BUNDLED_DIR, f), 'utf8')).id;
    const fromBundled = snapshot(createRecipeStore({ bundledDir: BUNDLED_DIR }), id);
    const fromLocal = snapshot(createRecipeStore({ bundledDir: BUNDLED_DIR, localDir }), id);
    assert.equal(fromLocal, fromBundled, id);
  }
});
