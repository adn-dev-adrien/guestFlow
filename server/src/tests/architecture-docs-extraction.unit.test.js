// specs/tech/architecture-docs-site.md rule 1 (what the code tells is extracted, never `require`d) and rule 13 (a module shows its exports,
// internal functions fold behind « + N more »): the static extraction on fixtures — CommonJS and ESM exports, Express routes, SQL tables,
// PHP classes, schema foreign keys.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

test('rule 1 — CommonJS exports: object literal, factory result, property assignments', async () => {
  const { analyseSource } = await load('scripts/architecture/extract.mjs');
  const literal = analyseSource('server/src/a.js', "const x = require('./b');\nmodule.exports = { list, getOne: handler, async create() {}, ...rest };\n");
  assert.deepEqual(literal.exports, ['list', 'getOne', 'create']);
  assert.deepEqual(literal.imports, ['./b']);

  const factory = analyseSource('server/src/m.js', `
function build(db) {
  const rows = (r) => { return { noise: 1, alsoNoise: 2, more: 3 }; };
  const model = { find() {}, insert() {} };
  return model;
}
const defaultModel = build(require('../database'));
module.exports = defaultModel;
`);
  assert.deepEqual(factory.exports, ['find', 'insert'], 'the object the factory returns at its own level, not a row mapper inside');

  const props = analyseSource('server/src/p.js', 'exports.one = 1;\nmodule.exports.two = 2;\n');
  assert.deepEqual(props.exports.sort(), ['one', 'two']);
});

test('rule 1 — ES module exports and imports', async () => {
  const { analyseSource } = await load('scripts/architecture/extract.mjs');
  const esm = analyseSource('client/src/C.jsx', "import A from './A';\nimport('./Lazy');\nexport const x = 1;\nexport function f() {}\nexport { g as h };\nexport default function Page() {}\n");
  assert.deepEqual(esm.exports.sort(), ['default', 'f', 'h', 'x']);
  assert.deepEqual(esm.imports.sort(), ['./A', './Lazy']);
});

test('rule 1 — comments are not code: an export or SQL in a comment is ignored', async () => {
  const { analyseSource } = await load('scripts/architecture/extract.mjs');
  const a = analyseSource('server/src/c.js', "// module.exports = { ghost };\n/* SELECT * FROM clients */\nmodule.exports = { real };\n", new Set(['clients']));
  assert.deepEqual(a.exports, ['real']);
  assert.deepEqual(a.tables, { read: [], write: [] });
});

test('rule 1 — Express routes, with the mount prefix of the file that mounts them', async () => {
  const { analyseSource, jsMounts } = await load('scripts/architecture/extract.mjs');
  const route = analyseSource('server/src/routes/x.js', "router.get('/', c.list);\nrouter.post('/:id/pay', c.pay);\nctx.route('get', '/api/y', h);\n");
  assert.deepEqual(route.routes, [{ method: 'GET', path: '/' }, { method: 'POST', path: '/:id/pay' }, { method: 'GET', path: '/api/y' }]);
  assert.deepEqual(jsMounts("const clients = require('./routes/clients');\napp.use('/api/clients', requireAuth, clients);\napp.use('/api/x', require('./routes/x'));\n"),
    [{ prefix: '/api/clients', target: './routes/clients' }, { prefix: '/api/x', target: './routes/x' }]);
});

test('rule 1 — SQL tables read and written, restricted to known tables', async () => {
  const { sqlTables } = await load('scripts/architecture/extract.mjs');
  const known = new Set(['clients', 'reservations', 'email_log']);
  const t = sqlTables("db.prepare('SELECT * FROM clients c JOIN reservations r ON 1').all(); db.prepare(`UPDATE reservations SET a = 1`).run(); db.prepare('INSERT OR IGNORE INTO email_log (a) VALUES (1)'); 'from the start'", known);
  assert.deepEqual(t.read, ['clients', 'reservations']);
  assert.deepEqual(t.write, ['email_log', 'reservations']);
});

test('rule 1 — schema: columns, primary keys, inline and table foreign keys, ALTER TABLE columns', async () => {
  const { parseSchema } = await load('scripts/architecture/extract.mjs');
  const tables = parseSchema(`
CREATE TABLE IF NOT EXISTS properties (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  propertyId INTEGER NOT NULL,
  clientId INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  note TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE,
  UNIQUE(propertyId, note)
);
ALTER TABLE reservations ADD COLUMN extra TEXT DEFAULT '';
`);
  const r = tables.find((t) => t.name === 'reservations');
  assert.deepEqual(r.columns.map((c) => c.name), ['id', 'propertyId', 'clientId', 'note', 'extra']);
  assert.equal(r.columns[0].pk, true);
  assert.deepEqual(r.columns[1].fk, { table: 'properties', column: 'id' });
  assert.deepEqual(r.columns[2].fk, { table: 'clients', column: 'id' });
});

test('rule 1 — PHP classes, methods, inheritance and class uses', async () => {
  const { phpClasses, phpClassUses, stripComments } = await load('scripts/architecture/extract.mjs');
  const code = stripComments("<?php\n# note\nclass GF_A extends GF_Base implements Countable {\n public function run(): void { GF_B::go(); }\n private static function hid() {}\n}\nfinal class GF_B {}\n", { php: true });
  const classes = phpClasses(code);
  assert.deepEqual(classes.map((c) => c.name), ['GF_A', 'GF_B']);
  assert.equal(classes[0].extends, 'GF_Base');
  assert.deepEqual(classes[0].methods, [{ name: 'run', visibility: 'public', static: false }, { name: 'hid', visibility: 'private', static: true }]);
  assert.ok(phpClassUses(code).includes('GF_B'));
});

test('rule 13 — a module box lists routes and exports, folds the rest behind « + N more »', async () => {
  const { moduleRows, MAX_EXPORT_ROWS } = await load('scripts/architecture/render.mjs');
  const many = Array.from({ length: 30 }, (_, i) => `fn${i}`);
  const rows = moduleRows({ routes: [], exports: many, tables: { read: [], write: [] }, mountedAt: '' });
  assert.ok(rows.length <= MAX_EXPORT_ROWS + 3);
  assert.ok(rows.some((r) => /^\+ \d+ more$/.test(r)), 'the folded exports are counted');
  assert.ok(!rows.join(' ').includes('fn29()'));
});

test('rule 1 — a regular-expression literal holding // is not a comment (the rest of its line is kept)', async () => {
  const { analyseSource } = await load('scripts/architecture/extract.mjs');
  const a = analyseSource('server/src/r.js', "function f(url) { if (!/^https?:\\/\\//i.test(url)) return { bad: 1 }; return ok; }\nconst base = a / b; // trailing comment\nmodule.exports = { f, g };\n");
  assert.deepEqual(a.exports, ['f', 'g']);
  assert.ok(a.functions.includes('f'));
});

test('rule 1 — a file deleted on disk but still tracked is skipped with a warning, not a crash', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const { spawnSync } = require('node:child_process');
  const { analyseRepo, listAnalysedFiles } = await load('scripts/architecture/extract.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archdocs-enoent-'));
  try {
    fs.mkdirSync(path.join(dir, 'server/src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'server/src/a.js'), 'module.exports = { a };\nfunction a() {}\n');
    fs.writeFileSync(path.join(dir, 'server/src/gone.js'), 'module.exports = { g };\n');
    spawnSync('git', ['init', '-q'], { cwd: dir });
    spawnSync('git', ['add', '.'], { cwd: dir });
    fs.rmSync(path.join(dir, 'server/src/gone.js'));
    assert.deepEqual(listAnalysedFiles(dir), ['server/src/a.js']);
    const warn = console.warn;
    const seen = [];
    console.warn = (m) => seen.push(m);
    try {
      const a = analyseRepo(dir, ['server/src/a.js', 'server/src/gone.js']);
      assert.deepEqual(Object.keys(a.files), ['server/src/a.js']);
    } finally { console.warn = warn; }
    assert.ok(seen.some((m) => /server\/src\/gone\.js/.test(m)));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
