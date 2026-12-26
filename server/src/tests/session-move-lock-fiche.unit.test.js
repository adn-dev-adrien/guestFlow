// specs/resources/hourly-resource-quantity-and-sas-scheduling.md rule 42 and specs/resources/resource-ignition-task.md rule 9 — the fiche's save (`PUT /reservations/:id`) refuses to move a stay's bath session once its
// ignition time has passed or its « Démarrer » is ticked: 409 SESSION_MOVE_LOCKED. The stored ticks and heat-up decide, never the posted ones.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const { __test } = require('../domains/reservations/controllers/reservationsController');

const HEAT = 480;
const DAY = '2026-12-11'; // date-literal-ok: a fixed winter day the pinned clocks below are built on
const NEXT = '2026-12-12'; // date-literal-ok: the day after DAY
const STAY_FROM = '2026-12-10'; // date-literal-ok: the stay around DAY
const STAY_TO = '2026-12-14'; // date-literal-ok: the stay around DAY
const at = (time) => new Date(`${DAY}T${time}:00+01:00`);
const BATH = db.prepare("INSERT INTO resources (name, price, priceType, quantity, heatUpMinutes) VALUES ('Bain', 30, 'per_hour', 1, ?)").run(HEAT).lastInsertRowid;
const STORED = { date: DAY, start: '17:00', end: '18:00' };
const PROPERTY = db.prepare("INSERT INTO properties (name) VALUES ('Lodge')").run().lastInsertRowid;
const CLIENT = db.prepare("INSERT INTO clients (firstName, lastName) VALUES ('Claire', 'Martin')").run().lastInsertRowid;
let next = 900;
function stay(sessions) {
  next += 1;
  db.prepare('INSERT INTO reservations (id, propertyId, clientId, startDate, endDate) VALUES (?, ?, ?, ?, ?)').run(next, PROPERTY, CLIENT, STAY_FROM, STAY_TO);
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, sessions) VALUES (?, ?, ?)').run(next, BATH, JSON.stringify(sessions));
  return next;
}
const attempt = (reservationId, posted, now) => {
  const out = { status: 200, body: null };
  const res = { status(code) { out.status = code; return this; }, json(body) { out.body = body; return this; } };
  const ok = __test.refuseLockedSessionMove(res, [{ resourceId: BATH, sessions: posted }], reservationId, now);
  return { ok, ...out };
};
const MOVED = [{ date: NEXT, start: '17:00', end: '18:00' }];

test('rule 9 — the fiche moves a session before its ignition time', () => {
  assert.equal(attempt(stay([STORED]), MOVED, at('08:59')).ok, true);
});

test('rule 9 — from the ignition time on, the same save is refused 409 SESSION_MOVE_LOCKED', () => {
  const result = attempt(stay([STORED]), MOVED, at('09:00'));
  assert.equal(result.ok, false);
  assert.equal(result.status, 409);
  assert.equal(result.body.code, 'SESSION_MOVE_LOCKED');
  assert.equal(result.body.error, 'La séance est déjà en chauffe : l’heure ne peut plus être changée.');
  assert.deepEqual(result.body.session, { resourceId: BATH, date: DAY, start: '17:00' });
});

test('rule 9 — a ticked « Démarrer » refuses it days before, and the posted copy cannot clear the stored tick', () => {
  const id = stay([{ ...STORED, ignitionDone: true }]);
  assert.equal(attempt(id, MOVED, at('00:00')).ok, false);
  assert.equal(attempt(id, MOVED.map((s) => ({ ...s, ignitionDone: false })), at('00:00')).ok, false);
});

test('rule 9 — a start moved on the same day is a move; a longer session on the same start is not', () => {
  const id = stay([STORED]);
  assert.equal(attempt(id, [{ ...STORED, start: '18:00', end: '19:00' }], at('12:00')).ok, false);
  assert.equal(attempt(id, [{ ...STORED, end: '19:00' }], at('12:00')).ok, true);
});

test('rule 9 — a save that leaves, removes or adds sessions around a locked one passes', () => {
  const id = stay([STORED]);
  assert.equal(attempt(id, [STORED], at('12:00')).ok, true);
  assert.equal(attempt(id, [], at('12:00')).ok, true);
  assert.equal(attempt(id, [STORED, ...MOVED], at('12:00')).ok, true);
});

test('rule 9 — a new stay (no reservation id) has nothing to lock', () => {
  assert.equal(attempt(null, MOVED, at('12:00')).ok, true);
});
