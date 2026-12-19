// specs/settings/settings-fewer-fields.md rule 7 — « Sans corvées de départ » and « Adresse e-mail relais » start from what the platform
// added is known to be (Airbnb, Booking); a platform already stored keeps what it has, any other name starts with both off.
const test = require('node:test');
const assert = require('node:assert/strict');

const { create: createPlatformsModel } = require('../domains/calendar/models/platformsModel');
const { testDb } = require('./testDb');

const rulesOf = (db, name) => db.prepare('SELECT forbidsGuestChores AS chores, relaysGuestEmail AS relay FROM platforms WHERE name = ?').get(name);

test('a platform added as Airbnb starts without chores and with a relay address', () => {
  const db = testDb();
  createPlatformsModel(db).upsertByName('Airbnb');
  assert.deepEqual(rulesOf(db, 'Airbnb'), { chores: 1, relay: 1 });
});

test('Booking starts with a relay address and keeps its chores', () => {
  const db = testDb();
  createPlatformsModel(db).upsertByName('Booking.com');
  assert.deepEqual(rulesOf(db, 'BookingCom'), { chores: 0, relay: 1 });
});

test('another platform starts with both off, and the operator\'s later choice survives a second add', () => {
  const db = testDb();
  const model = createPlatformsModel(db);
  model.upsertByName('Abritel');
  assert.deepEqual(rulesOf(db, 'Abritel'), { chores: 0, relay: 0 });
  model.upsertByName('Airbnb');
  db.prepare("UPDATE platforms SET relaysGuestEmail = 0 WHERE name = 'Airbnb'").run();
  model.upsertByName('airbnb');
  assert.deepEqual(rulesOf(db, 'Airbnb'), { chores: 1, relay: 0 });
});

test('a platform stored before keeps its values when the same name is met again', () => {
  const db = testDb();
  db.prepare("INSERT INTO platforms (name, forbidsGuestChores, relaysGuestEmail) VALUES ('Airbnb', 0, 0)").run();
  createPlatformsModel(db).upsertByName('Airbnb');
  assert.deepEqual(rulesOf(db, 'Airbnb'), { chores: 0, relay: 0 });
});
