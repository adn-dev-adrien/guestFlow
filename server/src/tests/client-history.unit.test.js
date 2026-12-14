// specs/resources/outside-booking-client-record.md rules 17-18 — every write on a client record leaves one entry in `client_history`, in the same transaction, with its origin and the rows
// built by the server; a write that changes nothing leaves none; `GET /api/clients/:id/history` reads them newest first.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const clientsModel = require('../domains/clients/models/clientsModel');
const { buildController } = require('../domains/clients/controllers/clientsController');
const { diffClient, sourceLabel, titleOf, sameName } = require('../domains/clients/utils/clientAudit');

function fresh() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT, lastName TEXT NOT NULL, firstName TEXT NOT NULL, streetNumber TEXT DEFAULT '', street TEXT DEFAULT '', postalCode TEXT DEFAULT '', city TEXT DEFAULT '',
      address TEXT DEFAULT '', phone TEXT DEFAULT '', email TEXT DEFAULT '', notes TEXT DEFAULT '', emailLanguage TEXT NOT NULL DEFAULT 'fr', postStayEmailsDisabled INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT DEFAULT (datetime('now')), updatedAt TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE client_history (id INTEGER PRIMARY KEY AUTOINCREMENT, clientId INTEGER NOT NULL, eventType TEXT NOT NULL DEFAULT 'update', source TEXT NOT NULL DEFAULT '', actor TEXT,
      changesJson TEXT NOT NULL DEFAULT '[]', createdAt TEXT DEFAULT (datetime('now')));
  `);
  return { db, model: clientsModel.create(db) };
}
const payload = (over = {}) => ({ firstName: 'Anne', lastName: 'Durand', email: 'anne@example.test', phone: '0612345678', ...over });
const count = (db, id) => db.prepare('SELECT COUNT(*) AS n FROM client_history WHERE clientId = ?').get(id).n;

test('rule 17 — a creation leaves one `create` entry whose rows are the filled fields, with « À la main · <user> »', () => {
  const { model } = fresh();
  const created = model.insert(payload(), { source: { type: 'manual', actor: 'Adrien Jouve' } });
  const [entry] = model.historyOf(created.id);
  assert.deepEqual([entry.eventType, entry.title, entry.source], ['create', 'Création', 'À la main · Adrien Jouve']);
  assert.deepEqual(entry.changes.map((row) => [row.field, row.kind, row.fromText, row.toText]), [
    ['name', 'added', null, 'Anne Durand'], ['email', 'added', null, 'anne@example.test'], ['phone', 'added', null, '0612345678'], ['emailLanguage', 'added', null, 'Français'],
  ]);
});

test('rule 17 — an edit leaves one `update` entry with only the rows that changed; a write that changes nothing leaves none', () => {
  const { db, model } = fresh();
  const { id } = model.insert(payload());
  assert.equal(count(db, id), 1);
  model.update(id, payload({ phone: '0698765432', city: 'Privas' }), { source: { type: 'manual', actor: 'Léa' } });
  const [latest] = model.historyOf(id);
  assert.deepEqual([latest.eventType, latest.source], ['update', 'À la main · Léa']);
  assert.deepEqual(latest.changes.map((row) => [row.label, row.kind, row.fromText, row.toText]), [['Téléphone', 'changed', '0612345678', '0698765432'], ['Ville', 'added', null, 'Privas']]);
  model.update(id, payload({ phone: '0698765432', city: 'Privas' }));
  assert.equal(count(db, id), 2, 'the same record saved again leaves no line');
});

test('rule 17 — an emptied field is a removed row; the language is printed in words', () => {
  const { model } = fresh();
  const { id } = model.insert(payload());
  model.update(id, payload({ phone: '', emailLanguage: 'en' }));
  const [latest] = model.historyOf(id);
  assert.deepEqual(latest.changes.map((row) => [row.field, row.kind, row.fromText, row.toText]), [['phone', 'removed', '0612345678', null], ['emailLanguage', 'changed', 'Français', 'Anglais']]);
});

test('rule 17 — the history is newest first and each entry keeps its time', () => {
  const { db, model } = fresh();
  const { id } = model.insert(payload());
  model.update(id, payload({ city: 'Aubenas' }));
  model.update(id, payload({ city: 'Privas' }));
  assert.deepEqual(model.historyOf(id).map((entry) => entry.eventType), ['update', 'update', 'create']);
  assert.ok(model.historyOf(id).every((entry) => entry.createdAt));
  assert.deepEqual(model.historyOf(9999), []);
  assert.equal(count(db, 9999), 0);
});

test('rule 17 — an entry is written in the transaction of its write: a rollback leaves neither', () => {
  const { db, model } = fresh();
  assert.throws(() => db.transaction(() => { model.insert(payload()); throw new Error('rolled back'); })(), /rolled back/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clients').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM client_history').get().n, 0);
});

test('rule 17 — the entry of a migration and of an online booking carry their own source and event type', () => {
  const { model } = fresh();
  const migrated = model.insert(payload({ email: 'm@example.test' }), { source: { type: 'migration' } });
  assert.deepEqual(model.historyOf(migrated.id).map((e) => [e.eventType, e.title, e.source]), [['migration', 'Fiche créée à partir de la séance', 'Migration des séances sans fiche']]);
  model.fillEmpty(migrated.id, { firstName: 'Anna', lastName: 'Durand' }, { rename: true, source: { type: 'online', resource: 'Bain nordique', channel: 'site' } });
  assert.deepEqual(model.historyOf(migrated.id)[0].source, 'Réservation en ligne · Bain nordique · site');
  assert.equal(model.historyOf(migrated.id)[0].eventType, 'online');
});

test('rule 17 — the printable labels: sources, titles, and names compared without case or accents', () => {
  assert.equal(sourceLabel({ type: 'manual' }), 'À la main');
  assert.equal(sourceLabel({ type: 'merge', withId: 12 }), 'Fusion avec la fiche n° 12');
  assert.equal(titleOf('merge'), 'Fusion de fiches');
  assert.equal(titleOf('inconnu'), 'Modification');
  assert.equal(sameName('Éloïse', 'eloise'), true);
  assert.equal(sameName('Éloïse', 'Eloïse Martin'), false);
  assert.deepEqual(diffClient({ firstName: 'A', lastName: 'B' }, { firstName: 'A', lastName: 'B' }), []);
});

test('rule 18 — GET /api/clients/:id/history answers the entries, 404 for an unknown client', () => {
  const { model } = fresh();
  const { id } = model.insert(payload());
  const controller = buildController(model);
  const reply = (params) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    controller.history({ params }, res);
    return res;
  };
  const ok = reply({ id: String(id) });
  assert.equal(ok.code, 200);
  assert.deepEqual(ok.body.entries.map((e) => e.eventType), ['create']);
  assert.deepEqual(Object.keys(ok.body.entries[0]).sort(), ['changes', 'createdAt', 'eventType', 'id', 'source', 'title']);
  assert.equal(reply({ id: '999' }).code, 404);
});

test('rule 17 — the PUT of the dialog passes the acting user as the source', () => {
  const { model } = fresh();
  const { id } = model.insert(payload());
  const controller = buildController(model);
  const res = { status() { return this; }, json(b) { this.body = b; return this; } };
  controller.update({ params: { id: String(id) }, body: payload({ city: 'Privas' }), user: { firstName: 'Adrien', lastName: 'Jouve', email: 'adrien@example.test' } }, res);
  assert.equal(model.historyOf(id)[0].source, 'À la main · Adrien Jouve');
});
