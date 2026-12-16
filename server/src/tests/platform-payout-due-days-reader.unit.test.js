/**
 * specs/tech/owner-read-views.md rule 13 — `readPayoutDueDaysIn(database, name)` answers like `getPayoutDueDays(name)`
 * (own channel → the default, match by slug, a missing table or column → the default) with one statement and no model built.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { bootstrap } = require('../db/bootstrap');
const platformsModel = require('../domains/calendar/models/platformsModel');
const { DEFAULT_PAYOUT_DUE_DAYS } = require('../shared/platformPayout');

const { readPayoutDueDaysIn } = platformsModel;

const dbWith = (rows) => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE platforms (id INTEGER PRIMARY KEY, name TEXT NOT NULL, payoutDueDays INTEGER)');
  const insert = db.prepare('INSERT INTO platforms (name, payoutDueDays) VALUES (?, ?)');
  for (const [name, days] of rows) insert.run(name, days);
  return db;
};

test('the iCal platformKey matches the catalogue row by slug (gites-de-france ↔ GitesDeFrance)', () => {
  const db = dbWith([['GitesDeFrance', 14]]);
  assert.equal(readPayoutDueDaysIn(db, 'gites-de-france'), 14);
  assert.equal(readPayoutDueDaysIn(db, 'GitesDeFrance'), 14);
  assert.notEqual(DEFAULT_PAYOUT_DUE_DAYS, 14);
});

test('an own channel gets the default, whatever the table holds', () => {
  const db = dbWith([['direct', 30]]);
  assert.equal(readPayoutDueDaysIn(db, 'direct'), DEFAULT_PAYOUT_DUE_DAYS);
});

test('an unknown platform and an empty name get the default', () => {
  const db = dbWith([['Booking', 5]]);
  assert.equal(readPayoutDueDaysIn(db, 'nowhere'), DEFAULT_PAYOUT_DUE_DAYS);
  assert.equal(readPayoutDueDaysIn(db, ''), DEFAULT_PAYOUT_DUE_DAYS);
  assert.equal(readPayoutDueDaysIn(db, null), DEFAULT_PAYOUT_DUE_DAYS);
});

test('a missing table or column gets the default', () => {
  assert.equal(readPayoutDueDaysIn(new Database(':memory:'), 'Booking'), DEFAULT_PAYOUT_DUE_DAYS);
  const noColumn = new Database(':memory:');
  noColumn.exec('CREATE TABLE platforms (id INTEGER PRIMARY KEY, name TEXT)');
  assert.equal(readPayoutDueDaysIn(noColumn, 'Booking'), DEFAULT_PAYOUT_DUE_DAYS);
});

test('it prepares one statement and builds no model', () => {
  const db = dbWith([['Booking', 5]]);
  const prepared = [];
  const spy = { prepare: (sql) => { prepared.push(sql); return db.prepare(sql); } };
  assert.equal(readPayoutDueDaysIn(spy, 'Booking'), 5);
  assert.equal(prepared.length, 1);
});

test('getPayoutDueDays gives the same answer on the same database', () => {
  const db = bootstrap(new Database(':memory:'));
  const insert = db.prepare('INSERT INTO platforms (name, payoutDueDays) VALUES (?, ?)');
  for (const [name, days] of [['GitesDeFrance', 14], ['Booking', 5], ['Airbnb', 7]]) insert.run(name, days);
  const model = platformsModel.create(db);
  for (const name of ['gites-de-france', 'Booking', 'airbnb', 'direct', 'unknown', '']) {
    assert.equal(model.getPayoutDueDays(name), readPayoutDueDaysIn(db, name), name);
  }
});
