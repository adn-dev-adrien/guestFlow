// specs/resources/resource-ignition-task.md §4.3 — POST /planning/resource-cards/done with `{ bookingId, done, kind: 'ignition' }` (RL3-3).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createController } = require('../controller');

function post(body, result = { ok: true, done: true }) {
  const calls = [];
  const controller = createController({ planningCards: () => ({ setBookingIgnitionDone: (a) => { calls.push(a); return result; } }) });
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  controller.setResourceCardDone({ body }, res);
  return { res, calls };
}

test('a valid tick reaches the model with the booking id and answers 200', () => {
  const { res, calls } = post({ bookingId: 5, done: true, kind: 'ignition' });
  assert.equal(res.code, 200);
  assert.deepEqual(calls, [{ bookingId: 5, done: true }]);
});

test('a missing done unticks', () => {
  assert.deepEqual(post({ bookingId: 5, kind: 'ignition' }).calls, [{ bookingId: 5, done: false }]);
});

test('a bad id, a missing or wrong kind, a non-boolean done are 400 INVALID_PAYLOAD and touch nothing', () => {
  for (const body of [
    { bookingId: 'x', done: true, kind: 'ignition' },
    { bookingId: 0, done: true, kind: 'ignition' },
    { bookingId: 5, done: true },
    { bookingId: 5, done: true, kind: 'session' },
    { bookingId: 5, done: 'false', kind: 'ignition' },
  ]) {
    const { res, calls } = post(body);
    assert.equal(res.code, 400, JSON.stringify(body));
    assert.equal(res.body.error, 'INVALID_PAYLOAD');
    assert.equal(calls.length, 0);
  }
});

test('an unknown booking is 404 NOT_FOUND', () => {
  const { res } = post({ bookingId: 999, done: true, kind: 'ignition' }, { error: 'NOT_FOUND' });
  assert.equal(res.code, 404);
  assert.equal(res.body.error, 'NOT_FOUND');
});
