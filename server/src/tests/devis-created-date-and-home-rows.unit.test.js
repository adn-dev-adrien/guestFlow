// specs/devis/devis-created-date-and-home-rows.md rules 3-4 — the Devis list carries each devis's creation
// time as the operator reads it (`createdAtParis`, local ISO, Europe/Paris), computed by the server.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const devisModel = require('../domains/devis/models/devisModel');
const { parisLocalIso } = require('../shared/parisDateTime');
const { refreshReadViews } = require('../db/readViews');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

test('rule 3 — a request at 00:30 Paris (23:30 UTC the day before) reads on its own day', () => {
  // date-literal-ok: a pure function's input, nothing compares it with today
  assert.equal(parisLocalIso('2027-01-14 23:30:00'), '2027-01-15T00:30');
});

test('rule 3 — winter time is UTC+1, summer time UTC+2', () => {
  // date-literal-ok: a pure function's input, nothing compares it with today
  assert.equal(parisLocalIso('2027-01-15 09:04:59'), '2027-01-15T10:04');
  // date-literal-ok: a pure function's input, nothing compares it with today
  assert.equal(parisLocalIso('2027-07-15 09:04:59'), '2027-07-15T11:04');
});

test('rule 3 — the spring change (UTC+1 to UTC+2, last Sunday of March)', () => {
  // date-literal-ok: a pure function's input, nothing compares it with today
  assert.equal(parisLocalIso('2027-03-28 00:59:00'), '2027-03-28T01:59');
  // date-literal-ok: a pure function's input, nothing compares it with today
  assert.equal(parisLocalIso('2027-03-28 01:00:00'), '2027-03-28T03:00');
});

test('rule 3 — the autumn change (UTC+2 to UTC+1, last Sunday of October)', () => {
  // date-literal-ok: a pure function's input, nothing compares it with today
  assert.equal(parisLocalIso('2027-10-31 00:59:00'), '2027-10-31T02:59');
  // date-literal-ok: a pure function's input, nothing compares it with today
  assert.equal(parisLocalIso('2027-10-31 01:00:00'), '2027-10-31T02:00');
});

test('rule 4 — a devis with no creation time has none to show', () => {
  assert.equal(parisLocalIso(null), null);
  assert.equal(parisLocalIso(''), null);
  assert.equal(parisLocalIso('not a date'), null);
});

test('rule 3 — GET /api/devis rows carry createdAtParis next to createdAt', () => {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gite')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName, email) VALUES (1, 'Jean', 'Dupont', 'jean@x.fr')").run();
  const insert = db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, finalPrice, devisStatus, createdAt)
    VALUES ('devis', 1, 1, '2099-05-10', '2099-05-14', 1, 400, 'draft', ?)`);
  // date-literal-ok: a stored timestamp compared with nothing
  const late = Number(insert.run('2027-01-14 23:30:00').lastInsertRowid);
  const legacy = Number(insert.run(null).lastInsertRowid);
  const rows = devisModel.buildModel(db).list();
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  // date-literal-ok: the expectation of the stored timestamp above
  assert.equal(byId[late].createdAtParis, '2027-01-15T00:30');
  assert.equal(byId[legacy].createdAtParis, null);
});
