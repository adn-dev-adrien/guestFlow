// specs/planning/calendar-property-parity.md rule 33 (loop r2 R2-5, R2-8, 2026-11-28): « Écarter comme doublon » refuses a copy that holds a
// present or future night its keeper does not, and set-aside / restore announce themselves to the plugins.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const bus = require('../plugins/sdk/eventBus');

const events = [];
bus.emit = (name, payload) => { events.push([name, payload && payload.reservationId]); };

const { db, inDays, createStay, rowOf } = require('./ledgerFixture');
const controller = require('../domains/reservations/controllers/reservationsController');

function call(handler, params) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  handler({ params, body: {}, user: { role: 'admin', email: 'admin@test' } }, res);
  return res;
}

function pair(keeperRange, copyRange) {
  const keeper = createStay({ platform: 'Booking', customPrice: 300, propertyId: 1 });
  const copy = createStay({ platform: 'direct', customPrice: 300, propertyId: 1 });
  const set = db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?');
  set.run(inDays(keeperRange[0]), inDays(keeperRange[1]), keeper);
  set.run(inDays(copyRange[0]), inDays(copyRange[1]), copy);
  return { keeper, copy };
}

test('R2-5: a future copy one night longer than its keeper is refused, nothing written', () => {
  const { copy } = pair([40, 43], [40, 44]);
  events.length = 0;
  const res = call(controller.setAsideAsDuplicate, { id: String(copy) });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'COPY_LONGER_THAN_KEEPER');
  assert.equal(rowOf(copy).kind, 'reservation');
  assert.deepEqual(events, []);
});

test('R3-6: the refusal prints both ranges as dd/mm/yyyy, with « du » on both', () => {
  const { copy, keeper } = pair([200, 203], [200, 204]);
  const fr = (iso) => iso.split('-').reverse().join('/');
  const k = rowOf(keeper);
  const c = rowOf(copy);
  const res = call(controller.setAsideAsDuplicate, { id: String(copy) });
  assert.match(res.body.error, new RegExp(`\\(du ${fr(c.startDate)} au ${fr(c.endDate)}, contre du ${fr(k.startDate)} au ${fr(k.endDate)}\\)`));
  assert.doesNotMatch(res.body.error, /\d{4}-\d{2}-\d{2}/);
});

test('R2-5: a future copy starting one night earlier is refused', () => {
  const { copy } = pair([70, 73], [69, 73]);
  assert.equal(call(controller.setAsideAsDuplicate, { id: String(copy) }).body.code, 'COPY_LONGER_THAN_KEEPER');
});

test('R2-5: a copy longer only on nights already past is set aside', () => {
  const { copy } = pair([-10, -7], [-12, -7]);
  assert.equal(call(controller.setAsideAsDuplicate, { id: String(copy) }).statusCode, 200);
});

test('R2-5: a copy strictly inside its keeper is set aside', () => {
  const { copy } = pair([90, 96], [91, 94]);
  assert.equal(call(controller.setAsideAsDuplicate, { id: String(copy) }).statusCode, 200);
});

test('R2-8: set-aside emits reservation.cancelled once, restore reservation.updated once', () => {
  const { copy } = pair([110, 113], [110, 113]);
  events.length = 0;
  assert.equal(call(controller.setAsideAsDuplicate, { id: String(copy) }).statusCode, 200);
  assert.deepEqual(events, [['reservation.cancelled', copy]]);
  events.length = 0;
  assert.equal(call(controller.restoreSuperseded, { id: String(copy) }).statusCode, 200);
  assert.deepEqual(events, [['reservation.updated', copy]]);
});
