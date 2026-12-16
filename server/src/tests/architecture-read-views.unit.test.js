// the owner-read-views spec rules 11 and 14 — the read check of `docs:check`: a foreign table named in a domain's models/ or in
// plugin code fails, a view of a lower domain passes, a view read at or below its owner fails, a published view must be
// `SELECT <columns> FROM <one owned table>`, and only the owners of `readViewsEnforced` are held to it.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const TABLES = new Set(['clients', 'reservations', 'migrations', 'plugin_things']);
const model = (readViewsEnforced) => ({
  layers: { server: [{ ids: ['api/persistence'] }, { ids: ['api/clients'] }, { ids: ['api/reservations'] }, { ids: ['api/plugin-host'] }, { ids: ['plugins/demo'] }, { ids: ['api/boot'], roots: true }] },
  tableOwners: { clients: 'api/clients', reservations: 'api/reservations', migrations: 'api/persistence' },
  readViewsEnforced,
});

const CLIENT_VIEWS = 'server/src/domains/clients/models/readViews.js';
const RESERVATION_VIEWS = 'server/src/domains/reservations/models/readViews.js';
const DB_VIEWS = 'server/src/db/readViews.js';
const viewsFile = (...entries) => `module.exports = { views: [${entries.map(([name, sql]) => `{ name: '${name}', sql: '${sql}' }`).join(', ')}] };`;

const OWNERS = {
  [CLIENT_VIEWS]: 'api/clients',
  [RESERVATION_VIEWS]: 'api/reservations',
  [DB_VIEWS]: 'api/persistence',
  'server/src/domains/clients/models/clientsModel.js': 'api/clients',
  'server/src/domains/reservations/models/staysModel.js': 'api/reservations',
  'server/src/domains/clients/models/ownerReader.js': 'api/clients',
  'server/src/plugins/demo/migrations.js': 'plugins/demo',
  'server/src/plugins/demo/service.js': 'plugins/demo',
  'server/src/plugins/sdk/coreServices.js': 'api/plugin-host',
  'server/src/db/bootstrap.js': 'api/boot',
  'server/src/migrations/steps/x.js': 'api/boot',
};

async function run(sources, enforced) {
  const { analyseSource } = await load('scripts/architecture/extract.mjs');
  const { checkReadViews } = await load('scripts/architecture/check.mjs');
  const files = Object.fromEntries(Object.entries(sources).map(([f, src]) => [f, analyseSource(f, src, TABLES)]));
  const mapping = { owner: new Map(Object.keys(sources).map((f) => [f, OWNERS[f]])) };
  return checkReadViews({ model: model(enforced), analysis: { files }, mapping });
}

const base = {
  [CLIENT_VIEWS]: viewsFile(['read_clients', 'SELECT id, name FROM clients']),
  [DB_VIEWS]: viewsFile(['read_migrations', 'SELECT name FROM migrations']),
};

test('rule 11 — a foreign table named in a domain\'s models/ fails, naming the file and the table', async () => {
  const errors = await run({ ...base, 'server/src/domains/reservations/models/staysModel.js': "db.prepare('SELECT id FROM clients')" }, ['clients']);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /read:server\/src\/domains\/reservations\/models\/staysModel\.js:clients/);
});

test('rule 11 — an owner\'s own table, and a view of a lower domain, pass', async () => {
  const errors = await run({
    ...base,
    'server/src/domains/clients/models/clientsModel.js': "db.prepare('SELECT id FROM clients')",
    'server/src/domains/reservations/models/staysModel.js': "db.prepare('SELECT r.id FROM reservations r JOIN read_clients c ON c.id = r.clientId')",
  }, ['clients']);
  assert.deepEqual(errors, []);
});

test('rule 11 — a view read from the owner itself or from a domain below it fails (upread)', async () => {
  const errors = await run({
    ...base,
    'server/src/domains/clients/models/ownerReader.js': "db.prepare('SELECT id FROM read_clients')",
    [RESERVATION_VIEWS]: viewsFile(['read_reservations', 'SELECT id FROM reservations']),
    'server/src/domains/clients/models/clientsModel.js': "db.prepare('SELECT id FROM read_reservations')",
  }, ['clients', 'reservations']);
  assert.equal(errors.length, 2);
  assert.ok(errors.some((e) => /upread:server\/src\/domains\/clients\/models\/ownerReader\.js:read_clients/.test(e)));
  assert.ok(errors.some((e) => /upread:server\/src\/domains\/clients\/models\/clientsModel\.js:read_reservations/.test(e)));
});

test('rule 11 — a view with *, WHERE, JOIN, an aggregate or a subquery fails; a renamed column passes', async () => {
  const bad = ['SELECT * FROM clients', 'SELECT id FROM clients WHERE id > 1', 'SELECT id FROM clients JOIN reservations ON 1', 'SELECT COUNT(id) AS n FROM clients', 'SELECT (SELECT 1) AS n FROM clients', 'SELECT DISTINCT id FROM clients', 'SELECT id FROM clients ORDER BY id'];
  for (const sql of bad) {
    const errors = await run({ [CLIENT_VIEWS]: viewsFile(['read_clients', sql]) }, ['clients']);
    assert.equal(errors.length, 1, sql);
  }
  assert.deepEqual(await run({ [CLIENT_VIEWS]: viewsFile(['read_clients', 'SELECT id AS clientId, name FROM clients']) }, ['clients']), []);
});

test('rule 11 — a view must be named read_<table> and project a table its file\'s owner owns', async () => {
  const misnamed = await run({ [CLIENT_VIEWS]: viewsFile(['read_people', 'SELECT id FROM clients']) }, ['clients']);
  assert.match(misnamed.join('\n'), /expected read_clients/);
  const foreign = await run({ [CLIENT_VIEWS]: viewsFile(['read_reservations', 'SELECT id FROM reservations']) }, ['clients']);
  assert.match(foreign.join('\n'), /owns, not api\/clients|api\/reservations owns/);
});

test('rule 11 — a read_ name no readViews.js publishes fails', async () => {
  const errors = await run({ ...base, 'server/src/domains/reservations/models/staysModel.js': "db.prepare('SELECT id FROM read_ghosts')" }, ['clients']);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /read_ghosts, which no readViews\.js publishes/);
});

test('rule 14 — a plugin file naming a core table fails, even a plugin migration; its own tables and the views pass', async () => {
  const errors = await run({
    ...base,
    'server/src/plugins/demo/migrations.js': "db.prepare('SELECT 1 FROM migrations WHERE name = ?')",
    'server/src/plugins/demo/service.js': "db.prepare('SELECT id FROM plugin_things').all(); db.prepare('SELECT name FROM read_migrations')",
    'server/src/plugins/sdk/coreServices.js': "db.prepare('SELECT id FROM read_clients')",
  }, ['clients', 'persistence']);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /read:server\/src\/plugins\/demo\/migrations\.js:migrations/);
});

test('rule 14 — a plugin file naming a core table fails (plugin host included)', async () => {
  const errors = await run({ ...base, 'server/src/plugins/sdk/coreServices.js': "db.prepare('SELECT id FROM clients')" }, ['clients']);
  assert.match(errors.join('\n'), /read:server\/src\/plugins\/sdk\/coreServices\.js:clients/);
});

test('rule 7 — server/src/db/ and server/src/migrations/ read any table', async () => {
  const errors = await run({
    ...base,
    'server/src/db/bootstrap.js': "db.prepare('SELECT id FROM clients'); db.prepare('SELECT name FROM migrations')",
    'server/src/migrations/steps/x.js': "db.prepare('SELECT id FROM reservations')",
  }, ['clients', 'reservations', 'persistence']);
  assert.deepEqual(errors, []);
});

test('rule 11 — only the owners of readViewsEnforced are held to it', async () => {
  const sources = { ...base, 'server/src/domains/reservations/models/staysModel.js': "db.prepare('SELECT id FROM clients')" };
  assert.deepEqual(await run(sources, []), []);
  assert.deepEqual(await run(sources, ['persistence']), []);
  assert.equal((await run(sources, ['clients'])).length, 1);
});

test('docs/architecture/model.mjs enforces the owners delivered so far: persistence, settings, clients, catalogue, pricing, reservations, payments and finance', async () => {
  const { readViewsEnforced } = await load('docs/architecture/model.mjs');
  assert.deepEqual(readViewsEnforced, ['persistence', 'settings', 'clients', 'catalogue', 'pricing', 'reservations', 'payments', 'finance', 'emails', 'devis', 'calendar']);
});

test('the extractor records the views a file reads and the ones a read-views file publishes, with table and columns', async () => {
  const { analyseSource } = await load('scripts/architecture/extract.mjs');
  const published = analyseSource(CLIENT_VIEWS, viewsFile(['read_clients', 'SELECT id, name AS label FROM clients']), TABLES);
  assert.deepEqual(published.views.published.map(({ name, table, columns, problem }) => ({ name, table, columns, problem })), [{ name: 'read_clients', table: 'clients', columns: ['id', 'label'], problem: '' }]);
  const reader = analyseSource('server/src/domains/reservations/models/a.js', "db.prepare('SELECT 1 FROM reservations r JOIN read_clients c ON c.id = r.clientId')", TABLES);
  assert.deepEqual(reader.views.read, ['read_clients']);
  assert.deepEqual(reader.tables.read, ['reservations']);
});

test('rule 11 — a read hidden by a write in the same file still counts: SELECT and INSERT on the ledger in a plugin migration', async () => {
  const errors = await run({
    ...base,
    'server/src/plugins/demo/migrations.js': "db.prepare('SELECT 1 FROM migrations').get(); db.prepare('INSERT INTO migrations (name) VALUES (?)').run('x')",
  }, ['persistence']);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /read:server\/src\/plugins\/demo\/migrations\.js:migrations/);
});

test('rule 11 — DELETE FROM alone is a write, INSERT INTO … SELECT … FROM reads the source table', async () => {
  const { sqlTables } = await load('scripts/architecture/extract.mjs');
  assert.deepEqual(sqlTables('DELETE FROM clients', TABLES), { read: [], write: ['clients'] });
  assert.deepEqual(sqlTables('INSERT INTO reservations (id) SELECT id FROM clients', TABLES), { read: ['clients'], write: ['reservations'] });
});

test('rule 11 — a comma join and a main. prefix are reads', async () => {
  const comma = await run({ ...base, 'server/src/domains/reservations/models/staysModel.js': "db.prepare('SELECT 1 FROM reservations r, clients c WHERE c.id = r.clientId')" }, ['clients']);
  assert.match(comma.join('\n'), /read:.*:clients/);
  const prefixed = await run({ ...base, 'server/src/domains/reservations/models/staysModel.js': "db.prepare('SELECT 1 FROM main.clients')" }, ['clients']);
  assert.match(prefixed.join('\n'), /read:.*:clients/);
  const viaView = await run({ ...base, 'server/src/domains/reservations/models/staysModel.js': "db.prepare('SELECT 1 FROM reservations r, read_clients c')" }, ['clients']);
  assert.deepEqual(viaView, []);
});

test('rule 14 — a file directly under plugins/ is held to the read check, a plugin test is not', async () => {
  const errors = await run({ ...base, 'server/src/plugins/pluginHostThing.js': "db.prepare('SELECT id FROM clients')" }, ['clients']);
  assert.match(errors.join('\n'), /read:server\/src\/plugins\/pluginHostThing\.js:clients/);
});

test('rule 11 — an arithmetic select item is not a star; a bare * or t.* is', async () => {
  const ok = await run({ [CLIENT_VIEWS]: viewsFile(['read_clients', 'SELECT id, id * 100 AS cents FROM clients']) }, ['clients']);
  assert.deepEqual(ok, []);
  for (const sql of ['SELECT * FROM clients', 'SELECT clients.* FROM clients', 'SELECT id, * FROM clients']) {
    assert.equal((await run({ [CLIENT_VIEWS]: viewsFile(['read_clients', sql]) }, ['clients'])).length, 1, sql);
  }
});

test('rule 11 — the shape of a published view is checked whatever readViewsEnforced lists', async () => {
  const errors = await run({ [CLIENT_VIEWS]: viewsFile(['read_clients', 'SELECT * FROM clients']) }, []);
  assert.equal(errors.length, 1);
});

test('rule 11 — two publishers of one view name fail', async () => {
  const errors = await run({
    [CLIENT_VIEWS]: viewsFile(['read_clients', 'SELECT id FROM clients']),
    [RESERVATION_VIEWS]: viewsFile(['read_clients', 'SELECT id FROM clients']),
  }, ['clients']);
  assert.match(errors.join('\n'), /read_clients is also published by/);
});

test('owner-read-views rule 9b — a plugin migration may introspect a core table with PRAGMA table_info', async () => {
  const errors = await run({ ...base, 'server/src/plugins/demo/migrations.js': "db.prepare('PRAGMA table_info(clients)').all()" }, ['clients']);
  assert.deepEqual(errors, []);
});

test('owner-read-views rule 9a — a one-shot plugin migration may keep a correlated EXISTS through a view', async () => {
  const errors = await run({ ...base, 'server/src/plugins/demo/migrations.js': "db.prepare('SELECT 1 FROM plugin_things t WHERE NOT EXISTS (SELECT 1 FROM read_clients c WHERE c.id = t.id)')" }, ['clients']);
  assert.deepEqual(errors, []);
});
