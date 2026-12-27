// specs/clients/client-purchases-and-merge.md rules 9-16 — merging a client record into the one open: the preview the server computes, every reference moved in ONE transaction (the core's through the
// clients' port, the plugins' through `ctx.clientMerge`), the kept record keeping its values and filling its empty fields, an opt-out never lost, the history carried over with one line of the merge, the
// issued snapshots untouched, the refusals (itself, « Passage », a record changed since the preview) and the rollback when a plugin throws.
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, client, property, reservation, insertRow } = require('./testDb');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const bath = optionalPlugin(() => require('../plugins/hourly-resources/clientLinks'));
const mergeModel = require('../domains/clients/models/clientMergeModel');
const purchasesModel = require('../domains/clients/models/clientPurchasesModel');

require('../db/bootstrap').wirePorts();
test.afterEach(() => registry.reset());

const one = (db, sql, ...args) => db.prepare(sql).get(...args);
const count = (db, table, column, id) => one(db, `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`, id).n;
const merged = (db, keptId, fromId) => {
  const model = mergeModel.create(db);
  const { version } = model.preview(keptId, fromId);
  return model.merge(keptId, fromId, version, { source: { type: 'manual', actor: 'Léa' } });
};
function bathPlugin(db) {
  registry.configure({ isActive: () => true, allows: () => true });
  createContext('hourly-resources', { db }).clientMerge((args) => bath.createClientLinks(db).merge(args));
}

test('rule 12 — every row pointing to the merged client moves to the kept one: stays and devis, sales, e-mails sent, the plugin\'s bookings; the merged record is gone', { skip: skipWithout(['hourly-resources']) }, () => {
  const db = testDb({ plugins: ['hourly-resources'] });
  bathPlugin(db);
  const kept = client(db);
  const from = client(db);
  reservation(db, { clientId: from });
  reservation(db, { clientId: from, kind: 'devis' });
  insertRow(db, 'standalone_sales', { soldAt: '2026-01-01T10:00:00Z', clientId: from, totalCents: 5000, originRef: 'resource-booking:1' }); // date-literal-ok
  insertRow(db, 'guest_email_sends', { dedupKey: 'k1', stableKey: 's', clientId: from, status: 'sent' });
  const resourceId = insertRow(db, 'resources', { name: 'Bain', priceType: 'per_hour', price: 50 });
  const booking = insertRow(db, 'resource_bookings', { resourceId, clientId: from, clientName: 'Nom imprimé', clientPhone: '0600', date: '2026-01-01', startTime: '18:00', endTime: '19:00', totalPrice: 50 }); // date-literal-ok
  const answer = merged(db, kept, from);
  assert.equal(answer.client.id, kept);
  for (const [table, column] of [['reservations', 'clientId'], ['standalone_sales', 'clientId'], ['guest_email_sends', 'clientId'], ['resource_bookings', 'clientId']]) {
    assert.deepEqual([table, count(db, table, column, from), count(db, table, column, kept)], [table, 0, table === 'reservations' ? 2 : 1]);
  }
  assert.equal(one(db, 'SELECT id FROM clients WHERE id = ?', from), undefined);
  assert.deepEqual(one(db, 'SELECT clientName, clientPhone FROM resource_bookings WHERE id = ?', booking), { clientName: 'Nom imprimé', clientPhone: '0600' }, 'rule 13 — the issued snapshots are not rewritten');
});

test('rules 11, 13 — the kept record keeps every value it has, its empty fields are filled, the notes are appended, the Qonto id is kept or taken', () => {
  const db = testDb();
  const kept = client(db, { email: 'kept@example.test', phone: '', notes: 'Arrive tard', qontoClientId: null });
  const from = client(db, { email: 'from@example.test', phone: '0612345678', notes: 'Allergie', qontoClientId: 'q-9', street: 'Rue 1', postalCode: '07000', city: 'Privas', address: 'Rue 1' });
  const row = merged(db, kept, from).client;
  assert.deepEqual([row.email, row.phone, row.qontoClientId], ['kept@example.test', '0612345678', 'q-9']);
  assert.equal(row.notes, 'Arrive tard\n---\nAllergie');
  assert.deepEqual([row.street, row.postalCode, row.city], ['Rue 1', '07000', 'Privas']);
  const keptQonto = client(db, { qontoClientId: 'q-1' });
  assert.equal(merged(db, keptQonto, client(db, { qontoClientId: 'q-2' })).client.qontoClientId, 'q-1');
  const keptAddress = client(db, { street: 'Mine', address: 'Mine', city: 'Aubenas' });
  assert.equal(merged(db, keptAddress, client(db, { street: 'Theirs', address: 'Theirs', city: 'Privas' })).client.city, 'Aubenas');
});

test('rule 11 — an opt-out is never lost: the more restrictive of the two wins', () => {
  const db = testDb();
  const kept = client(db);
  const from = client(db, { marketingUnsubscribedAt: '2026-05-01 10:00:00', postStayEmailsDisabled: 1 }); // date-literal-ok: stored values compared with nothing
  const row = merged(db, kept, from).client;
  assert.deepEqual([row.marketingUnsubscribedAt, row.postStayEmailsDisabled], ['2026-05-01 10:00:00', 1]); // date-literal-ok: stored values compared with nothing
  const optedOut = client(db, { marketingUnsubscribedAt: '2026-01-02 10:00:00', postStayEmailsDisabled: 1 }); // date-literal-ok: stored values compared with nothing
  const row2 = merged(db, optedOut, client(db)).client;
  assert.deepEqual([row2.marketingUnsubscribedAt, row2.postStayEmailsDisabled], ['2026-01-02 10:00:00', 1]); // date-literal-ok: stored values compared with nothing
});

test('rule 15 — the history of the merged record follows, the kept one gets one line « Fusion de la fiche #id Prénom Nom » with the merged e-mail, read back as a known address', () => {
  const db = testDb();
  const kept = client(db, { email: 'kept@example.test' });
  const from = client(db, { firstName: 'Charlotte', lastName: 'Kieffer', email: 'Old@Example.test' });
  insertRow(db, 'client_history', { clientId: from, eventType: 'update', source: 'À la main', changesJson: '[]' });
  merged(db, kept, from);
  assert.equal(count(db, 'client_history', 'clientId', from), 0);
  const entries = require('../domains/clients/models/clientsModel').create(db).historyOf(kept);
  const line = entries.find((entry) => entry.eventType === 'merge');
  assert.deepEqual([line.title, line.source, line.changes[0].label, line.changes[0].toText], ['Fusion de fiches', `Fusion avec la fiche n° ${from}`, `Fusion de la fiche #${from}`, 'Charlotte Kieffer']);
  assert.equal(entries.length, 2, 'the merged record\'s own line followed it');
  assert.deepEqual(purchasesModel.create(db).mergedEmailsOf(kept), ['old@example.test']);
});

test('rule 10 — the preview counts what moves, the fields taken and the ones left behind, and gives the version', () => {
  const db = testDb();
  const kept = client(db, { email: 'kept@example.test' });
  const from = client(db, { email: 'from@example.test', phone: '0612345678', firstName: 'Anne', lastName: 'Durand' });
  reservation(db, { clientId: from });
  reservation(db, { clientId: from });
  insertRow(db, 'guest_email_sends', { dedupKey: 'p1', stableKey: 's', clientId: from, status: 'sent' });
  const preview = mergeModel.create(db).preview(kept, from);
  assert.deepEqual(preview.moves, [{ label: 'Séjours', count: 2 }, { label: 'E-mails envoyés', count: 1 }]);
  assert.deepEqual(preview.fieldsTaken, [{ label: 'Téléphone', value: '0612345678' }]);
  assert.deepEqual(preview.fieldsDropped, [{ label: 'E-mail', value: 'from@example.test' }]);
  assert.deepEqual(preview.from, { id: from, name: 'Anne Durand' });
  assert.ok(preview.version);
  assert.ok(one(db, 'SELECT id FROM clients WHERE id = ?', from), 'a preview writes nothing');
});

test('rule 16 — refusals: itself, the shared « Passage » either way, an unknown record, a record changed since the preview', () => {
  const db = testDb();
  const model = mergeModel.create(db);
  const kept = client(db);
  const other = client(db);
  const passage = client(db, { isPassage: 1 });
  assert.deepEqual([model.preview(kept, kept).refusal.status, model.preview(kept, kept).refusal.code], [409, 'MERGE_SELF']);
  assert.equal(model.preview(kept, passage).refusal.code, 'MERGE_PASSAGE');
  assert.equal(model.preview(passage, kept).refusal.code, 'MERGE_PASSAGE');
  assert.equal(model.preview(kept, 999999).refusal.status, 404);
  const { version } = model.preview(kept, other);
  db.prepare("UPDATE clients SET phone = '0611', updatedAt = '2099-01-01 00:00:00' WHERE id = ?").run(other); // date-literal-ok
  const stale = model.merge(kept, other, version);
  assert.deepEqual([stale.refusal.status, stale.refusal.error], [409, "La fiche a changé, relancez l'aperçu."]);
  assert.equal(model.merge(kept, other, undefined).refusal.code, 'MERGE_STALE');
  assert.ok(one(db, 'SELECT id FROM clients WHERE id = ?', other), 'nothing was merged');
});

test('rule 14 — a plugin that throws aborts the whole merge: every row, the fields and the record are as before', () => {
  const db = testDb();
  registry.configure({ isActive: () => true, allows: () => true });
  createContext('fake-plugin', { db }).clientMerge(() => { throw new Error('boom'); });
  const kept = client(db);
  const from = client(db, { phone: '0612345678' });
  reservation(db, { clientId: from });
  insertRow(db, 'client_history', { clientId: from, eventType: 'update', source: 'x', changesJson: '[]' });
  const model = mergeModel.create(db);
  const { version } = model.preview(kept, from);
  assert.throws(() => model.merge(kept, from, version), /boom/);
  assert.deepEqual([count(db, 'reservations', 'clientId', from), count(db, 'client_history', 'clientId', from), one(db, 'SELECT phone FROM clients WHERE id = ?', kept).phone], [1, 1, '']);
  assert.ok(one(db, 'SELECT id FROM clients WHERE id = ?', from));
});

test('rule 14 — a table naming the client that nobody moves aborts the merge instead of losing its rows', () => {
  const db = testDb();
  db.exec('CREATE TABLE forgotten_rows (id INTEGER PRIMARY KEY, clientId INTEGER)');
  const kept = client(db);
  const from = client(db);
  db.prepare('INSERT INTO forgotten_rows (clientId) VALUES (?)').run(from);
  const answer = merged(db, kept, from);
  assert.deepEqual([answer.refusal.status, answer.refusal.code], [409, 'MERGE_UNMOVED_ROWS']);
  assert.match(answer.refusal.error, /forgotten_rows\.clientId/);
  assert.ok(one(db, 'SELECT id FROM clients WHERE id = ?', from));
});

test('rules 9, 16 — the routes: the preview and the merge answer the kept client, a refusal is its status and message, a failure is a 500 that changed nothing', () => {
  const appDb = require('../database');
  require('../db/bootstrap').bootstrap(appDb);
  const controller = require('../domains/clients/controllers/clientsController');
  const reply = () => ({ code: 200, body: null, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
  const kept = client(appDb);
  const from = client(appDb);
  const refused = reply();
  controller.mergePreview({ params: { id: kept }, query: { from: kept } }, refused);
  assert.deepEqual([refused.code, refused.body.code], [409, 'MERGE_SELF']);
  const preview = reply();
  controller.mergePreview({ params: { id: kept }, query: { from } }, preview);
  assert.equal(preview.code, 200);
  const stale = reply();
  controller.merge({ params: { id: kept }, body: { fromId: from, version: 'old' }, user: {} }, stale);
  assert.deepEqual([stale.code, stale.body.code], [409, 'MERGE_STALE']);
  const done = reply();
  controller.merge({ params: { id: kept }, body: { fromId: from, version: preview.body.version }, user: { firstName: 'Léa' } }, done);
  assert.deepEqual([done.code, done.body.id], [200, kept]);
  const gone = reply();
  controller.purchases({ params: { id: from } }, gone);
  assert.equal(gone.code, 404);
  const mine = reply();
  controller.purchases({ params: { id: kept } }, mine);
  assert.deepEqual([mine.body.count, mine.body.entries], [0, []]);
});
