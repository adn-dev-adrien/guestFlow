// specs/sas/sas-breakfast-time-applies.md — the breakfast hour set in the check-in SAS must actually apply.
//
// Operator report (issue #426): « Si on change l'heure du petit déj dans la SAS Check in ce n'est pas
// pris en compte. » Since the breakfast planning cards shipped, the hour lives in TWO places: the
// reservation (`reservations.breakfastTime`) and each served morning (the `time` of the breakfast
// option's `cardOccurrences`). The card, the sort and the push notice read the OCCURRENCE, so an hour
// that only landed on the reservation was invisible.

const test = require('node:test');
const assert = require('node:assert/strict');

const { create: createReservationsModel } = require('../domains/reservations/models/reservationsModel');
const breakfastModel = require('../domains/catalogue/models/breakfastModel');
const { testDb, insertRow, property, client, option, reservation } = require('./testDb');

const BREAKFAST_OPTION = 6;

function makeDb({ occurrences } = {}) {
  const db = testDb();
  property(db, { id: 7, name: 'Gite', defaultCautionAmount: 500 });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  option(db, { id: BREAKFAST_OPTION, title: 'Petit déjeuner', autoOptionType: 'breakfast', breakfastTime: '09:00', showsPlanningCard: 1 });
  reservation(db, { id: 1, clientId: 1, propertyId: 7, startDate: '2026-07-10', endDate: '2026-07-13', adults: 2 });
  insertRow(db, 'reservation_options', {
    reservationId: 1, optionId: BREAKFAST_OPTION, quantity: 1,
    cardOccurrences: occurrences === undefined ? JSON.stringify([
      { date: '2026-07-11', time: '09:00', done: false },
      { date: '2026-07-12', time: '09:00', done: true },
      { date: '2026-07-13', time: '09:00', done: false },
    ]) : occurrences,
  });
  return db;
}

const occurrencesOf = (db) => JSON.parse(
  db.prepare(`SELECT cardOccurrences FROM reservation_options WHERE reservationId = 1 AND optionId = ${BREAKFAST_OPTION}`).get().cardOccurrences || '[]',
);
const reservationTime = (db) => db.prepare('SELECT breakfastTime FROM reservations WHERE id = 1').get().breakfastTime;

test('REGRESSION: the hour set in the check-in SAS reaches every breakfast morning of the stay', () => {
  const db = makeDb();
  createReservationsModel(db).commitArrivalSas(1, { breakfastTime: '08:30' });

  assert.equal(reservationTime(db), '08:30');
  assert.deepEqual(occurrencesOf(db).map((o) => o.time), ['08:30', '08:30', '08:30'],
    'the planning card + the push notice read the occurrence — that is what had to move');
});

test('the « done » flags and the dates survive the rewrite', () => {
  const db = makeDb();
  createReservationsModel(db).commitArrivalSas(1, { breakfastTime: '07:45' });
  assert.deepEqual(occurrencesOf(db), [
    { date: '2026-07-11', time: '07:45', done: false },
    { date: '2026-07-12', time: '07:45', done: true },
    { date: '2026-07-13', time: '07:45', done: false },
  ]);
});

test('clearing the hour puts the mornings back on the option default', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  model.commitArrivalSas(1, { breakfastTime: '08:30' });
  model.commitArrivalSas(1, { breakfastTime: '' });
  assert.equal(reservationTime(db), null, 'NULL = « use the option default »');
  assert.deepEqual(occurrencesOf(db).map((o) => o.time), ['09:00', '09:00', '09:00']);
});

test('a commit that does not carry the hour leaves the mornings alone', () => {
  const db = makeDb();
  createReservationsModel(db).commitArrivalSas(1, { cautionReceived: true });
  assert.deepEqual(occurrencesOf(db).map((o) => o.time), ['09:00', '09:00', '09:00']);
  assert.equal(reservationTime(db), null);
});

test('a stay with no stored occurrence still records the hour (legacy reservation)', () => {
  const db = makeDb({ occurrences: null });
  createReservationsModel(db).commitArrivalSas(1, { breakfastTime: '08:00' });
  assert.equal(reservationTime(db), '08:00');
  assert.deepEqual(occurrencesOf(db), [], 'nothing to rewrite — the card falls back to the reservation hour');
});

test('breakfastModel serves the new hour on the planning card AND in the SAS payload', () => {
  const db = makeDb();
  createReservationsModel(db).commitArrivalSas(1, { breakfastTime: '08:30' });
  const model = breakfastModel.buildModel(db);

  const byDate = model.breakfastByDate({ from: '2026-07-10', to: '2026-07-14' });
  assert.deepEqual(Object.keys(byDate).sort(), ['2026-07-11', '2026-07-12', '2026-07-13']);
  for (const date of Object.keys(byDate)) {
    assert.equal(byDate[date].items[0].breakfastTime, '08:30', `card of ${date} still on the old hour`);
  }
  assert.equal(model.getForReservation(1).time, '08:30', 'and the SAS reopens on the hour it recorded');
});
