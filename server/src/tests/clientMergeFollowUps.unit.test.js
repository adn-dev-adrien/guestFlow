// specs/clients/client-purchases-and-merge.md rules 10, 12, 15 — what a merge leaves behind for the others: the requests of the website no longer name the kept record (the purge could delete it),
// the unsubscribe link of an e-mail sent to the merged record still reaches the kept one, and the preview says when the merge would be refused.
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, client, reservation, insertRow } = require('./testDb');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { skipWithout } = require('../plugins/sdk/testing');
const mergeModel = require('../domains/clients/models/clientMergeModel');
const emailPreferencesModel = require('../domains/emails/models/emailPreferencesModel');

require('../db/bootstrap').wirePorts();
test.afterEach(() => registry.reset());

const merged = (db, keptId, fromId) => {
  const model = mergeModel.create(db);
  return model.merge(keptId, fromId, model.preview(keptId, fromId).version, { source: { type: 'manual' } });
};

test('rule 12 — the website plugin lets the requests of the merged record forget it (NULL), never naming the kept one', { skip: skipWithout(['website-booking']) }, () => {
  const db = testDb({ plugins: ['website-booking'] });
  let mover;
  const noop = new Proxy(function noop() {}, { get: () => noop, apply: () => noop });
  const ctx = new Proxy({}, { get: (_, key) => (key === 'db' ? db : key === 'clientMerge' ? (fn) => { mover = fn; } : noop) });
  require('../plugins/website-booking').register(ctx);
  const kept = client(db);
  const from = client(db);
  const stay = (createdClientId) => {
    const reservationId = reservation(db, { clientId: createdClientId });
    insertRow(db, 'public_request_stays', { reservationId, fingerprint: `f${createdClientId}`, createdClientId, appendCount: 0, lastRequestAt: 1 });
    return reservationId;
  };
  const mine = stay(from);
  const other = stay(kept);
  assert.deepEqual(mover({ fromId: from, toId: kept }), { moved: { 'Demandes du site': 1 } });
  assert.equal(db.prepare('SELECT createdClientId AS c FROM public_request_stays WHERE reservationId = ?').get(mine).c, null);
  assert.equal(db.prepare('SELECT createdClientId AS c FROM public_request_stays WHERE reservationId = ?').get(other).c, kept);
});

test('rule 15 — the kept record without a token takes the merged one; with its own, the merged token is written in the merge line and still resolves to the kept record', () => {
  const db = testDb();
  const preferences = emailPreferencesModel.buildModel(db);
  const bare = client(db, { emailPreferencesToken: null });
  const donor = client(db, { emailPreferencesToken: 'token-donor' });
  merged(db, bare, donor);
  assert.equal(db.prepare('SELECT emailPreferencesToken AS t FROM clients WHERE id = ?').get(bare).t, 'token-donor');
  assert.equal(preferences.findByToken('token-donor').id, bare);

  const kept = client(db, { emailPreferencesToken: 'token-kept' });
  const from = client(db, { emailPreferencesToken: 'token-from' });
  assert.equal(preferences.findByToken('token-from').id, from);
  merged(db, kept, from);
  assert.equal(db.prepare('SELECT emailPreferencesToken AS t FROM clients WHERE id = ?').get(kept).t, 'token-kept');
  assert.equal(preferences.findByToken('token-from').id, kept, 'the link of an e-mail sent to the merged record unsubscribes the kept one');
  assert.equal(preferences.findByToken('token-kept').id, kept);
  assert.equal(preferences.findByToken('token-unknown'), null);
  const history = require('../domains/clients/models/clientsModel').create(db).historyOf(kept);
  assert.ok(!JSON.stringify(history).includes('token-from'), 'the history shown never carries the merged token');
});

test('rule 10 — the preview lists the tables nobody can move, the same ones that refuse the merge, and changes nothing', () => {
  const db = testDb();
  const kept = client(db);
  const from = client(db);
  const model = mergeModel.create(db);
  assert.deepEqual(model.preview(kept, from).blocked, []);
  db.exec('CREATE TABLE forgotten_rows (id INTEGER PRIMARY KEY, clientId INTEGER)');
  db.prepare('INSERT INTO forgotten_rows (clientId) VALUES (?)').run(from);
  reservation(db, { clientId: from });
  const preview = model.preview(kept, from);
  assert.deepEqual(preview.blocked, ['forgotten_rows.clientId']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservations WHERE clientId = ?').get(from).n, 1, 'the preview rolled its moves back');
  assert.equal(model.merge(kept, from, preview.version).refusal.code, 'MERGE_UNMOVED_ROWS');
});

test('rule 10 — a plugin that cannot move its rows is a blocked line of the preview', () => {
  const db = testDb();
  registry.configure({ isActive: () => true, allows: () => true });
  createContext('fake-plugin', { db }).clientMerge(() => { throw new Error('boom'); });
  const preview = mergeModel.create(db).preview(client(db), client(db));
  assert.deepEqual(preview.blocked, ['boom']);
});
