// specs/resources/outside-booking-client-record.md rule 12 (SDK 2.72.0) — `clients.findOrCreate(payload, { fillEmpty, rename, source })` completes the record it reuses: its empty phone and language
// are filled from the payload, the first / last name typed replace the record's when they differ (case, accents and spacing ignored), nothing else is written; without `fillEmpty` the record is returned as it is.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const clientsModel = require('../domains/clients/models/clientsModel');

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
  return clientsModel.create(db);
}
const base = { firstName: 'Anne', lastName: 'Durand', email: 'anne@example.test' };

test('rule 12 — an empty phone is filled, a phone already there is never overwritten', () => {
  const model = fresh();
  const { id } = model.insert(base);
  assert.equal(model.fillEmpty(id, { ...base, phone: '0611111111' }).phone, '0611111111');
  assert.equal(model.fillEmpty(id, { ...base, phone: '0622222222' }).phone, '0611111111');
});

test('rule 12 — the language is filled only when the record has none; nothing else is touched (address, notes, e-mail)', () => {
  const model = fresh();
  const { id } = model.insert({ ...base, city: 'Privas', notes: 'VIP' });
  const after = model.fillEmpty(id, {
    ...base, email: 'autre@example.test', city: 'Lyon', notes: 'x', emailLanguage: 'en',
  });
  assert.deepEqual([after.city, after.notes, after.email, after.emailLanguage], ['Privas', 'VIP', 'anne@example.test', 'fr']);
});

test('rule 12 — a different typed name replaces the record\'s only with `rename`, and a name that differs by case or accents is no change', () => {
  const model = fresh();
  const { id } = model.insert({ ...base, firstName: 'Jérôme' });
  assert.equal(model.fillEmpty(id, { firstName: 'Paul', lastName: 'Durand' }).firstName, 'Jérôme', 'without rename the name stays');
  assert.equal(model.fillEmpty(id, { firstName: 'JEROME', lastName: 'durand' }, { rename: true }).firstName, 'Jérôme');
  assert.equal(model.fillEmpty(id, { firstName: 'Paul', lastName: 'Martin' }, { rename: true }).lastName, 'Martin');
  assert.equal(model.fillEmpty(id, { firstName: 'Paul', lastName: '' }, { rename: true }).lastName, 'Martin', 'a half name never empties the record');
});

test('rule 12 — a fill that changes nothing writes no history line', () => {
  const model = fresh();
  const { id } = model.insert({ ...base, phone: '0611111111' });
  const before = model.historyOf(id).length;
  model.fillEmpty(id, { ...base, phone: '0622222222' }, { rename: true });
  assert.equal(model.historyOf(id).length, before);
});

test('rule 12 — through the SDK: findOrCreate reuses by e-mail, `fillEmpty` completes, without it the record is returned as it is', () => {
  const { core } = require('../plugins/sdk');
  const first = core.clients.findOrCreate({ firstName: 'Sam', lastName: 'Sdk', email: 'sam.sdk@example.test' });
  const plain = core.clients.findOrCreate({ firstName: 'Sam', lastName: 'Sdk', email: 'SAM.sdk@example.test', phone: '0633333333' });
  assert.deepEqual([plain.id, plain.phone], [first.id, '']);
  const filled = core.clients.findOrCreate({ firstName: 'Samuel', lastName: 'Sdk', email: 'sam.sdk@example.test', phone: '0633333333' }, {
    fillEmpty: true, rename: true, source: { type: 'online', resource: 'Bain', channel: 'site' },
  });
  assert.deepEqual([filled.id, filled.phone, filled.firstName], [first.id, '0633333333', 'Samuel']);
});
