// specs/tech/tests-on-the-full-schema.md rule 7
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow, settings, property, client, reservation, option } = require('./testDb');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../shared/dateDays');

test('rule 7: every seeder inserts a row the real schema accepts (NOT NULL, foreign keys)', () => {
  const db = testDb();
  settings(db);
  const p = property(db);
  const c = client(db);
  const o = option(db);
  const r = reservation(db, { propertyId: p, clientId: c });
  const ro = insertRow(db, 'reservation_options', { reservationId: r, optionId: o });
  assert.deepEqual([p, c, o, r].every((id) => id > 0), true);
  assert.ok(ro > 0);
  assert.match(db.prepare('SELECT name FROM properties WHERE id = ?').pluck().get(p), /^Logement \d+$/);
});

test('rule 7: reservation() without parents creates them; dates follow today, never a literal', () => {
  const db = testDb();
  const r = reservation(db);
  const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(r);
  assert.equal(db.prepare('SELECT COUNT(*) FROM properties').pluck().get(), 1);
  assert.equal(db.prepare('SELECT COUNT(*) FROM clients').pluck().get(), 1);
  assert.equal(row.startDate, addDaysToIsoDate(todayIso(), 30));
  assert.equal(row.endDate, addDaysToIsoDate(todayIso(), 33));
});

test('rule 7: overrides win; the end date follows an overridden start', () => {
  const db = testDb();
  const r = reservation(db, { startDate: addDaysToIsoDate(todayIso(), 10), platform: 'airbnb' });
  const row = db.prepare('SELECT startDate, endDate, platform FROM reservations WHERE id = ?').get(r);
  assert.equal(row.endDate, addDaysToIsoDate(todayIso(), 13));
  assert.equal(row.platform, 'airbnb');
  assert.equal(db.prepare('SELECT name FROM properties WHERE id = ?').pluck().get(property(db, { name: 'Gîte X' })), 'Gîte X');
});

test('rule 7: settings() inserts the row on a bare copy and updates it on a seeded one', () => {
  const bare = testDb();
  settings(bare, { googleCalendarId: 'cal-1' });
  assert.equal(bare.prepare('SELECT googleCalendarId FROM app_settings WHERE id = 1').pluck().get(), 'cal-1');
  const seeded = testDb({ seeded: true });
  settings(seeded, { googleCalendarId: 'cal-2' });
  assert.equal(seeded.prepare('SELECT COUNT(*) FROM app_settings').pluck().get(), 1);
  assert.equal(seeded.prepare('SELECT googleCalendarId FROM app_settings WHERE id = 1').pluck().get(), 'cal-2');
});

test('rule 7: insertRow returns the id and refuses a row the schema refuses', () => {
  const db = testDb();
  assert.equal(insertRow(db, 'properties', { name: 'A' }), 1);
  assert.throws(() => insertRow(db, 'reservations', { propertyId: 999, clientId: 999, startDate: addDaysToIsoDate(todayIso(), 1), endDate: addDaysToIsoDate(todayIso(), 2) }), /FOREIGN KEY/);
  assert.throws(() => insertRow(db, 'properties', {}), /NOT NULL/);
});
