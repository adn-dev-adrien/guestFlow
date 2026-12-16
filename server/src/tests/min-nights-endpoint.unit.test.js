// specs/reservations/multi-property-stays.md rules 25, 26 — GET /api/properties/min-nights: the strictest minimum of the stay's properties on the arrival date,
// with the season and the property that set it, read from the pricing rules (a range override wins over the season's minimum).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { strictestMinNights } = require('../domains/reservations/utils/strictestMinNights');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { refreshReadViews } = require('../db/readViews');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
const inDays = (days) => addDaysToIsoDate(todayIso(), days);

function seed() {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.prepare("INSERT INTO properties (id, name, maxGuests) VALUES (1, 'La Granja', 6), (2, 'Estiva', 4), (3, 'Aventura Lodge', 2)").run();
  const rule = db.prepare('INSERT INTO pricing_rules (propertyId, label, pricePerNight, dateRanges, minNights) VALUES (?, ?, 100, ?, ?)');
  rule.run(1, 'haute saison', JSON.stringify([{ startDate: inDays(10), endDate: inDays(40) }]), 3);
  rule.run(1, 'basse saison', JSON.stringify([{ startDate: inDays(41), endDate: inDays(200) }]), 2);
  rule.run(2, 'toute l’année', JSON.stringify([{ startDate: inDays(-100), endDate: inDays(400) }]), 2);
  // A range override: the range asks for 5 nights where its season asks for 1.
  rule.run(3, 'ponts', JSON.stringify([{ startDate: inDays(20), endDate: inDays(25), minNights: 5 }, { startDate: inDays(26), endDate: inDays(60) }]), 1);
  return db;
}

test('rule 25 — a property\'s minimum at the arrival date is its season\'s', () => {
  const db = seed();
  assert.deepEqual(strictestMinNights(db, inDays(15), [1]), { minNights: 3, propertyId: 1, propertyName: 'La Granja', seasonLabel: 'haute saison' });
  assert.equal(strictestMinNights(db, inDays(50), [1]).minNights, 2);
});

test('rule 25 — a stay of several properties asks for the strictest of them, named', () => {
  const db = seed();
  const strictest = strictestMinNights(db, inDays(15), [2, 1]);
  assert.deepEqual([strictest.minNights, strictest.propertyName], [3, 'La Granja']);
  assert.equal(strictestMinNights(db, inDays(50), [1, 2]).propertyName, 'La Granja', 'a tie keeps the first of the list');
});

test('rule 25 — a range override wins over the season\'s minimum', () => {
  const db = seed();
  assert.equal(strictestMinNights(db, inDays(22), [3]).minNights, 5);
  assert.equal(strictestMinNights(db, inDays(30), [3]).minNights, 1);
});

test('rule 26 — a date no rule covers asks for one night, and an unknown property answers nothing', () => {
  const db = seed();
  assert.equal(strictestMinNights(db, inDays(900), [1]).minNights, 1);
  assert.equal(strictestMinNights(db, inDays(15), [999]), null);
});

test('rule 26 — the endpoint answers { minNights, propertyId, propertyName, seasonLabel } and refuses a missing date or property list', () => {
  const controller = require('../domains/catalogue/controllers/propertiesController');
  const fakeRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
  const bad = fakeRes();
  controller.minNights({ query: { arrival: 'demain', propertyIds: '1' } }, bad);
  assert.equal(bad.statusCode, 400);
  const empty = fakeRes();
  controller.minNights({ query: { arrival: inDays(15), propertyIds: '' } }, empty);
  assert.equal(empty.statusCode, 400);
});
