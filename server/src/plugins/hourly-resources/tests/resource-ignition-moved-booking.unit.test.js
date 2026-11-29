// specs/resources/resource-ignition-task.md rule 8 — the « Démarrer » tick of an outside booking records « I lit the bath for THAT slot »:
// moving the booking (date or start time) resets it, any other edit keeps it (bath-slots-8).
const test = require('node:test');
const assert = require('node:assert/strict');
const { seed, book, DAY } = require('./standaloneBookingFixture');
const { migrationsFor } = require('../migrations');
const { buildModel } = require('../planningCardsModel');

const NEXT_DAY = DAY.replace(/-13$/, '-14');
const tickOf = (db, id) => db.prepare('SELECT ignitionDoneAt AS v FROM resource_bookings WHERE id = ?').get(id).v;

function ticked() {
  const { db, model, resourceId } = seed();
  migrationsFor(() => null).find((m) => m.name === 'resource_bookings_ignition_done_v15').up(db);
  const id = book(model, resourceId);
  assert.equal(buildModel(db).setBookingIgnitionDone({ bookingId: id, done: true }).ok, true);
  assert.ok(tickOf(db, id));
  return { db, model, id };
}

test('rule 8 — moving the date resets the tick', () => {
  const { db, model, id } = ticked();
  assert.equal(model.update(id, { date: NEXT_DAY }).ok, true);
  assert.equal(tickOf(db, id), null);
});

test('rule 8 — moving the start time resets the tick', () => {
  const { db, model, id } = ticked();
  assert.equal(model.update(id, { startTime: '17:00', endTime: '19:00' }).ok, true);
  assert.equal(tickOf(db, id), null);
});

test('rule 8 — an edit that does not move the slot keeps the tick', () => {
  const { db, model, id } = ticked();
  assert.equal(model.update(id, { notes: 'allergie' }).ok, true);
  assert.equal(model.update(id, { date: DAY, startTime: '18:00', endTime: '20:00' }).ok, true);
  assert.ok(tickOf(db, id));
});

test('rule 8 — a database without the column still moves a booking', () => {
  const { db, model, resourceId } = seed();
  const id = book(model, resourceId);
  assert.equal(model.update(id, { date: NEXT_DAY }).ok, true);
  assert.equal(db.prepare('SELECT date FROM resource_bookings WHERE id = ?').get(id).date, NEXT_DAY);
});
