// specs/resources/resource-ignition-task.md rule 9 — an outside booking (`resource_bookings`) cannot change its day or its start once its
// ignition time has passed or its « Démarrer » is ticked; the operator's update, the planning's and any caller of `update` answer 409
// SESSION_MOVE_LOCKED. Any other edit, a removal and a move before the ignition time are untouched.
const test = require('node:test');
const assert = require('node:assert/strict');
const { seed, book, DAY } = require('./standaloneBookingFixture');
const { farDay } = require('../../../tests/farYearFixture');
const { migrationsFor } = require('../migrations');
const { buildModel } = require('../planningCardsModel');
const { createController } = require('../controller');

const HEAT = 480; // 8 h: the booking at 18:00 is lit from 10:00
const NEXT_DAY = farDay(1);
const parisAt = (time) => new Date(`${DAY}T${time}:00+01:00`); // February: UTC+1

function fixture(clock) {
  const state = { now: parisAt(clock) };
  const { db, model, resourceId } = seed({ now: () => state.now });
  db.exec('ALTER TABLE resources ADD COLUMN heatUpMinutes INTEGER DEFAULT 0');
  db.prepare('UPDATE resources SET heatUpMinutes = ? WHERE id = ?').run(HEAT, resourceId);
  migrationsFor(() => null).find((m) => m.name === 'resource_bookings_ignition_done_v15').up(db);
  const id = book(model, resourceId);
  return { db, model, id, resourceId, state, tick: () => buildModel(db).setBookingIgnitionDone({ bookingId: id, done: true }) };
}
const slot = (db, id) => db.prepare('SELECT date, startTime, endTime FROM resource_bookings WHERE id = ?').get(id);

test('rule 9 — before the ignition time and unticked, the booking moves', () => {
  const { db, model, id } = fixture('09:59');
  assert.equal(model.update(id, { date: NEXT_DAY }).ok, true);
  assert.equal(slot(db, id).date, NEXT_DAY);
});

test('rule 9 — from the ignition time on, a new day or a new start is refused 409 SESSION_MOVE_LOCKED and nothing is written', () => {
  const { db, model, id } = fixture('10:00');
  for (const change of [{ date: NEXT_DAY }, { startTime: '17:00', endTime: '19:00' }]) {
    const out = model.update(id, change);
    assert.equal(out.status, 409);
    assert.equal(out.code, 'SESSION_MOVE_LOCKED');
    assert.equal(out.error, 'Le bain est déjà en chauffe : l’heure ne peut plus être changée.');
  }
  assert.deepEqual(slot(db, id), { date: DAY, startTime: '18:00', endTime: '20:00' });
});

test('rule 9 — a ticked « Démarrer » locks the booking before the ignition time', () => {
  const { db, model, id, tick } = fixture('08:00');
  assert.equal(model.update(id, { date: NEXT_DAY }).ok, true, 'unticked: free');
  assert.equal(model.update(id, { date: DAY }).ok, true);
  assert.equal(tick().ok, true);
  const out = model.update(id, { startTime: '19:00', endTime: '21:00' });
  assert.equal(out.code, 'SESSION_MOVE_LOCKED');
  assert.equal(slot(db, id).startTime, '18:00');
});

test('rule 9 — a locked booking still takes every edit that does not move it', () => {
  const { db, model, id } = fixture('12:00');
  assert.equal(model.update(id, { notes: 'allergie' }).ok, true);
  assert.equal(model.update(id, { date: DAY, startTime: '18:00', endTime: '20:00', notes: 'allergie' }).ok, true, 'the stored slot sent back');
  assert.equal(db.prepare('SELECT notes FROM resource_bookings WHERE id = ?').get(id).notes, 'allergie');
});

test('rule 9 — removing a locked booking is not a move', () => {
  const { model, id } = fixture('12:00');
  assert.equal(model.remove(id).ok, true);
});

test('rule 9 — a database whose resource has no heat-up column still moves a booking before its start', () => {
  const { db, model, resourceId } = seed({ now: () => parisAt('17:00') });
  const id = book(model, resourceId);
  assert.equal(model.update(id, { date: NEXT_DAY }).ok, true);
  assert.equal(db.prepare('SELECT date FROM resource_bookings WHERE id = ?').get(id).date, NEXT_DAY);
});

test('rule 9 — the controller answers the refusal 409 with the sentence and the code', () => {
  const { model, id } = fixture('12:00');
  const controller = createController({ bookings: () => model });
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  controller.update({ params: { id }, body: { date: NEXT_DAY } }, res);
  assert.equal(res.code, 409);
  assert.deepEqual(res.body, { error: 'Le bain est déjà en chauffe : l’heure ne peut plus être changée.', code: 'SESSION_MOVE_LOCKED' });
});

test('rule 9, rule 8 of guest-bath-session-move — the preview prices a locked move (the warning is the save\'s), the stored slot is priced as before', () => {
  const { model, id, resourceId } = fixture('12:00');
  const draft = { resourceId, bookingId: id, date: NEXT_DAY, startTime: '18:00', endTime: '20:00' };
  const preview = model.priceBooking(draft);
  assert.equal(preview.code, undefined);
  assert.equal(preview.error, undefined);
  assert.equal(model.priceBooking({ ...draft, date: DAY }).error, undefined, 'the stored slot is priced as before');
});
