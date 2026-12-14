// specs/guest-app/guest-bath-session-move.md rule 8 (replaces the refusal of resource-ignition-task rule 9) — the staff is warned, never refused:
// 409 SESSION_MOVE_LOCKED first, then the save carrying `confirmHeatingMove: true` passes; the tick of the moved session follows its day.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const lock = require('../domains/reservations/utils/sessionMoveLock');
const { __test } = require('../domains/reservations/controllers/reservationsController');

const HEAT = 480;
const DAY = '2026-12-11'; // date-literal-ok: a fixed winter day the pinned clocks below are built on
const NEXT = '2026-12-12'; // date-literal-ok: the day after DAY
const at = (time) => new Date(`${DAY}T${time}:00+01:00`);
const BATH = db.prepare("INSERT INTO resources (name, price, priceType, quantity, heatUpMinutes) VALUES ('Bain', 30, 'per_hour', 1, ?)").run(HEAT).lastInsertRowid;
const PROPERTY = db.prepare("INSERT INTO properties (name) VALUES ('Lodge')").run().lastInsertRowid;
const CLIENT = db.prepare("INSERT INTO clients (firstName, lastName) VALUES ('Claire', 'Martin')").run().lastInsertRowid;
let next = 700;
function stay(sessions) {
  next += 1;
  db.prepare('INSERT INTO reservations (id, propertyId, clientId, startDate, endDate) VALUES (?, ?, ?, ?, ?)').run(next, PROPERTY, CLIENT, '2026-12-10', '2026-12-14'); // date-literal-ok: the stay around DAY
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, sessions) VALUES (?, ?, ?)').run(next, BATH, JSON.stringify(sessions));
  return next;
}
const attempt = (id, posted, now, confirmed) => {
  const out = { status: 200, body: null };
  const res = { status(code) { out.status = code; return this; }, json(body) { out.body = body; return this; } };
  const lines = [{ resourceId: BATH, sessions: posted }];
  const ok = __test.refuseLockedSessionMove(res, lines, id, now, { confirmed });
  return { ok, ...out, lines };
};
const STORED = { date: DAY, start: '17:00', end: '18:00', ignitionDone: true };

test('rule 8 — the first answer is the 409 and nothing is settled; the confirmed save passes', () => {
  const id = stay([STORED]);
  const posted = [{ date: DAY, start: '18:00', end: '19:00' }];
  const first = attempt(id, posted, at('12:00'), false);
  assert.deepEqual([first.ok, first.status, first.body.code], [false, 409, 'SESSION_MOVE_LOCKED']);
  assert.equal(posted[0].ignitionDone, undefined, 'a refused save settles nothing');
  assert.equal(attempt(id, posted, at('12:00'), true).ok, true);
});

test('rule 8 — a session moved the same day keeps « Démarrer », another day clears it', () => {
  const id = stay([STORED]);
  const same = attempt(id, [{ date: DAY, start: '18:00', end: '19:00', ignitionDone: false }], at('12:00'), true);
  assert.equal(same.lines[0].sessions[0].ignitionDone, true);
  const other = attempt(id, [{ date: NEXT, start: '17:00', end: '18:00', ignitionDone: true }], at('12:00'), true);
  assert.equal(other.lines[0].sessions[0].ignitionDone, undefined);
});

test('rule 8 — the flag is a boolean true only', () => {
  assert.equal(lock.confirmedMove({ confirmHeatingMove: true }), true);
  for (const bad of ['true', 1, 'yes', null, undefined, {}]) assert.equal(lock.confirmedMove({ confirmHeatingMove: bad }), false);
  assert.equal(lock.confirmedMove(null), false);
});

test('rule 4 — a session whose start has passed is started', () => {
  assert.equal(lock.hasStarted({ date: DAY, start: '17:00', now: at('16:59') }), false);
  assert.equal(lock.hasStarted({ date: DAY, start: '17:00', now: at('17:00') }), true);
});

test('rule 8 — the confirmed save lifts only the lock: a move onto a taken slot is still refused', () => {
  const id = stay([STORED]);
  const other = stay([{ date: DAY, start: '18:00', end: '19:00' }]);
  const posted = [{ date: DAY, start: '18:00', end: '19:00' }];
  assert.equal(attempt(id, posted, at('12:00'), true).ok, true, 'the lock alone passes');
  const conflict = __test.refuseSessionConflict({ status() { return this; }, json() { return this; } }, [{ resourceId: BATH, sessions: posted }], id);
  assert.equal(conflict, false, 'the slot judgement still refuses it');
  assert.ok(other);
});
