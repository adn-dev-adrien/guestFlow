const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel: buildBreakfastModel } = require('../domains/catalogue/models/breakfastModel');
const { buildModel: buildOptionCardsModel } = require('../domains/reservations/models/planningOptionCardsModel');
const { buildController } = require('../domains/calendar/controllers/planningController');
const { testDb, property, client, option, reservation, insertRow } = require('./testDb');

// specs/options/breakfast-option-planning-card.md rule 8 — added at the 2026-10-27 spec review (F5): a breakfast
// sold without chosen mornings shows a card every morning (fallback) and its « préparé » toggle must
// work; it used to answer 404 OCCURRENCE_NOT_FOUND.

function freshDb() {
  const db = testDb();
  option(db, { id: 1, title: 'Petit déjeuner', autoOptionType: 'breakfast', breakfastTime: '09:00', showsPlanningCard: 1 });
  option(db, { id: 2, title: 'Repas', autoOptionType: null });
  property(db, { id: 10, name: 'Gîte' });
  client(db, { id: 100, firstName: 'Jean', lastName: 'Fontaine' });
  reservation(db, { id: 2, propertyId: 10, clientId: 100, startDate: '2026-10-29', endDate: '2026-11-03', adults: 2 });
  return db;
}

function controllerFor(db) {
  return buildController({ breakfastModel: buildBreakfastModel(db), planningOptionCardsModel: buildOptionCardsModel(db) });
}

function call(handler, body) {
  let status = 200; let payload;
  handler({ body }, { status(s) { status = s; return this; }, json(p) { payload = p; return this; } });
  return { status, payload };
}

test('a fallback breakfast card (no chosen mornings) can be ticked and unticked, morning by morning', () => {
  const db = freshDb();
  insertRow(db, 'reservation_options', { reservationId: 2, optionId: 1, quantity: 1 });
  const controller = controllerFor(db);
  const done = call(controller.setOptionCardDone, { reservationId: 2, optionId: 1, date: '2026-10-30', time: '09:00', done: true });
  assert.equal(done.status, 200);
  assert.deepEqual(done.payload, { ok: true, done: true });

  const cards = buildBreakfastModel(db).breakfastByDate({ from: '2026-10-30', to: '2026-10-31' });
  assert.equal(cards['2026-10-30'].items[0].done, true);
  assert.equal(cards['2026-10-31'].items[0].done, false, 'only that morning is ticked');

  call(controller.setOptionCardDone, { reservationId: 2, optionId: 1, date: '2026-10-30', time: '09:00', done: false });
  assert.equal(buildBreakfastModel(db).breakfastByDate({ from: '2026-10-30', to: '2026-10-30' })['2026-10-30'].items[0].done, false);
});

test('a property-default breakfast (no reservation option row at all) can be ticked too', () => {
  const db = freshDb();
  insertRow(db, 'property_option_defaults', { propertyId: 10, optionId: 1 });
  const res = call(controllerFor(db).setOptionCardDone, { reservationId: 2, optionId: 1, date: '2026-11-01', time: '09:00', done: true });
  assert.equal(res.status, 200);
  assert.equal(buildBreakfastModel(db).breakfastByDate({ from: '2026-11-01', to: '2026-11-01' })['2026-11-01'].items[0].done, true);
});

test('no card that morning → still 404: arrival morning, a morning outside the stay, a non-breakfast option', () => {
  const db = freshDb();
  insertRow(db, 'reservation_options', { reservationId: 2, optionId: 1, quantity: 1 });
  const controller = controllerFor(db);
  assert.equal(call(controller.setOptionCardDone, { reservationId: 2, optionId: 1, date: '2026-10-29', time: '09:00', done: true }).status, 404);
  assert.equal(call(controller.setOptionCardDone, { reservationId: 2, optionId: 1, date: '2026-11-04', time: '09:00', done: true }).status, 404);
  assert.equal(call(controller.setOptionCardDone, { reservationId: 2, optionId: 2, date: '2026-10-30', time: '09:00', done: true }).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM breakfast_fallback_done').get().n, 0);
});

test('chosen mornings keep their own flag: a morning that was not chosen is not a fallback card', () => {
  const db = freshDb();
  insertRow(db, 'reservation_options', { reservationId: 2, optionId: 1, quantity: 1, cardOccurrences: JSON.stringify([{ date: '2026-10-31', time: '08:30', done: false }]) });
  const controller = controllerFor(db);
  assert.equal(call(controller.setOptionCardDone, { reservationId: 2, optionId: 1, date: '2026-10-30', time: '09:00', done: true }).status, 404);
  assert.equal(call(controller.setOptionCardDone, { reservationId: 2, optionId: 1, date: '2026-10-31', time: '08:30', done: true }).status, 200);
});
