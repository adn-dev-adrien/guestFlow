// specs/pricing/hourly-absences.md rule 2 — an absence closes no night: the iCal export and the closures read by the calendars, the prices and the occupancy are untouched.
const test = require('node:test');
const assert = require('node:assert/strict');

const icalModel = require('../domains/calendar/models/icalModel');
const closuresModel = require('../domains/calendar/models/establishmentClosuresModel');
const absencesModel = require('../domains/calendar/models/operatorAbsencesModel');
const { testDb, property } = require('./testDb');

const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

test('rule 2 — an absence over several days changes neither the iCal feed nor the closures of a lodging', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const db = testDb();
  property(db, { id: 1, name: 'La Granja' });
  const feed = () => icalModel.buildModel(db).exportProperty(1);
  const before = feed();
  absencesModel.create(db).insert({ startAt: `${day(10)}T18:00`, endAt: `${day(14)}T09:00` });
  assert.equal(JSON.stringify(feed()), JSON.stringify(before));
  assert.deepEqual(closuresModel.create(db).list({ propertyId: 1 }), []);
});
