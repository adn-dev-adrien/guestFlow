// specs/planning/calendar-property-parity.md rule 34 (loop r3 RL3-10) — « Rétablir » on a set-aside duplicate judges the bath sessions
// the copy still holds, like it judges its dates and its stock: a slot another stay now holds answers 409 RESOURCE_SLOT_TAKEN and
// nothing is written; a free slot restores.
const test = require('node:test');
const assert = require('node:assert/strict');

const { db, inDays, freshProperty, addStay } = require('./datesTakenFixture');
const reservationsController = require('../controllers/reservationsController');

const SLOT = { date: inDays(80), start: '10:00', end: '11:00' };

function bath() {
  return Number(db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Bain', 1, 30, 'per_hour')").run().lastInsertRowid);
}

function holdSessions(reservationId, resourceId, sessions) {
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, priceType, sessions) VALUES (?, ?, 1, ?, ?)')
    .run(reservationId, resourceId, 'per_hour', JSON.stringify(sessions));
}

function restore(id) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  reservationsController.restoreSuperseded({ params: { id: String(id) }, user: { email: 'admin@example.test' } }, res);
  return res;
}

const kindOf = (id) => db.prepare('SELECT kind FROM reservations WHERE id = ?').get(id).kind;

function scenario(copySession) {
  const resourceId = bath();
  const other = addStay({ propertyId: freshProperty(), start: inDays(80), end: inDays(83) });
  holdSessions(other, resourceId, [SLOT]);
  const copy = addStay({ propertyId: freshProperty(), kind: 'superseded', start: inDays(90), end: inDays(93) });
  holdSessions(copy, resourceId, [copySession]);
  return copy;
}

test('RL3-10: a set-aside copy whose session slot is now held by another stay is refused, row stays superseded', () => {
  const copy = scenario(SLOT);
  const res = restore(copy);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'RESOURCE_SLOT_TAKEN');
  assert.equal(kindOf(copy), 'superseded');
});

test('RL3-10: a set-aside copy whose session slot is free is restored', () => {
  const copy = scenario({ ...SLOT, start: '14:00', end: '15:00' });
  const res = restore(copy);
  assert.equal(res.statusCode, 200);
  assert.equal(kindOf(copy), 'reservation');
});
