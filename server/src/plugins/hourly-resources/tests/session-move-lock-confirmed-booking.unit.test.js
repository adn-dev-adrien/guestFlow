// specs/guest-app/guest-bath-session-move.md rule 8 — an outside booking that heats or is lit: the first save answers 409 SESSION_MOVE_LOCKED, the save carrying
// `confirmHeatingMove: true` passes, nothing is written before it; the « Démarrer » tick stays on the same day and is cleared on another.
const test = require('node:test');
const assert = require('node:assert/strict');
const { seed, book, DAY } = require('./standaloneBookingFixture');
const { farDay } = require('../../../tests/farYearFixture');
const { migrationsFor } = require('../migrations');
const { buildModel } = require('../planningCardsModel');

const HEAT = 480;
const NEXT_DAY = farDay(1);
const parisAt = (time) => new Date(`${DAY}T${time}:00+01:00`);

function fixture(clock) {
  const state = { now: parisAt(clock) };
  const { db, model, resourceId } = seed({ now: () => state.now });
  db.exec('ALTER TABLE resources ADD COLUMN heatUpMinutes INTEGER DEFAULT 0');
  db.prepare('UPDATE resources SET heatUpMinutes = ? WHERE id = ?').run(HEAT, resourceId);
  migrationsFor(() => null).find((m) => m.name === 'resource_bookings_ignition_done_v15').up(db);
  const id = book(model, resourceId);
  buildModel(db).setBookingIgnitionDone({ bookingId: id, done: true });
  return { db, model, id };
}
const row = (db, id) => db.prepare('SELECT date, startTime, ignitionDoneAt FROM resource_bookings WHERE id = ?').get(id);

test('rule 8 — warned first, nothing written; the confirmed save moves it and the tick follows the day', () => {
  const { db, model, id } = fixture('12:00');
  const first = model.update(id, { startTime: '19:00', endTime: '21:00' });
  assert.deepEqual([first.status, first.code], [409, 'SESSION_MOVE_LOCKED']);
  assert.equal(row(db, id).startTime, '18:00');
  const sameDay = model.update(id, { startTime: '19:00', endTime: '21:00', confirmHeatingMove: true });
  assert.equal(sameDay.ok, true, JSON.stringify(sameDay));
  assert.equal(row(db, id).startTime, '19:00');
  assert.ok(row(db, id).ignitionDoneAt, 'the same day keeps « Démarrer »');
  const other = model.update(id, { date: NEXT_DAY, confirmHeatingMove: true });
  assert.equal(other.ok, true, JSON.stringify(other));
  assert.deepEqual([row(db, id).date, row(db, id).ignitionDoneAt], [NEXT_DAY, null]);
});

test('rule 8 — the flag lifts the lock only: a move onto a taken slot is still refused', () => {
  const { db, model, id } = fixture('12:00');
  const other = book(model, db.prepare('SELECT resourceId FROM resource_bookings WHERE id = ?').get(id).resourceId, { startTime: '20:00', endTime: '22:00' });
  assert.ok(other);
  const out = model.update(id, { startTime: '20:00', endTime: '22:00', confirmHeatingMove: true });
  assert.notEqual(out.ok, true);
  assert.notEqual(out.code, 'SESSION_MOVE_LOCKED');
});
