// specs/resources/resource-hourly-scheduling.md rule 19 (loop r5 bath-slots-9) — a stored bath session survives a re-pricing save even when today's hours, grid or
// minimum no longer accept it; a NEW session the hours reject is refused 400 SESSION_OUT_OF_HOURS instead of being dropped with a 200.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const db = require('../database');
const { __test } = require('../controllers/reservationsController');

const { createHourlyContributor } = optionalPlugin(() => require('../plugins/hourly-resources/pricing'));
const NEEDS_PLUGIN = { skip: skipWithout(['hourly-resources']) };
const contributor = createHourlyContributor ? createHourlyContributor() : null;

const DAY = '2030-01-02'; // date-literal-ok: a fixed day, the suite builds its own stay around it
const resource = {
  priceType: 'per_hour', showsPlanningCard: 1, price: 30, hourlyEveningRate: 50, hourlyEveningStart: '20:00',
  slotDuration: 60, openTime: '11:00', closeTime: '22:00', minimumUsageMinutes: 60, freeMinutes: 0,
};
const EARLY = { date: DAY, start: '10:00', end: '11:00', ignitionDone: true }; // before today's opening
const LATE = { date: DAY, start: '17:00', end: '18:00' };
const price = (selected, sold = false) => contributor.priceLine({ resource, selected, sold });

test('rule 19 — a stored session today\'s hours reject is kept with its ticks, unpriced, beside a valid new one', NEEDS_PLUGIN, () => {
  const out = price({ quantity: 1, sessions: [EARLY, LATE], storedSessions: [EARLY] });
  assert.deepEqual(out.extra.sessions, [EARLY, LATE]);
  assert.equal(out.totalPrice, 30, 'only the valid session is priced');
  assert.equal(out.extra.scheduledHours, 1);
});

test('rule 19 — a re-pricing save with only the stored session keeps it (sold line: no money moves)', NEEDS_PLUGIN, () => {
  const out = price({ quantity: 1, sessions: [EARLY], storedSessions: [EARLY] }, true);
  assert.deepEqual(out.extra.sessions, [EARLY]);
  assert.equal(out.quantity, 1);
  assert.equal(out.totalPrice, undefined);
});

test('rule 19 — without the stored copy the session is dropped as before (a NEW invalid session is never kept)', NEEDS_PLUGIN, () => {
  const out = price({ quantity: 1, sessions: [EARLY, LATE] });
  assert.deepEqual(out.extra.sessions, [LATE]);
});

test('rule 19 — removing the stored session removes it', NEEDS_PLUGIN, () => {
  const out = price({ quantity: 1, sessions: [LATE], storedSessions: [EARLY] });
  assert.deepEqual(out.extra.sessions, [LATE]);
});

const BATH = db.prepare("INSERT INTO resources (name, price, priceType, quantity) VALUES ('Bain', 30, 'per_hour', 1)").run().lastInsertRowid;
const PROPERTY = db.prepare("INSERT INTO properties (name) VALUES ('Lodge')").run().lastInsertRowid;
const CLIENT = db.prepare("INSERT INTO clients (firstName, lastName) VALUES ('Claire', 'Martin')").run().lastInsertRowid;
const STAY = db.prepare('INSERT INTO reservations (propertyId, clientId, startDate, endDate) VALUES (?, ?, ?, ?)').run(PROPERTY, CLIENT, '2030-01-01', '2030-01-04').lastInsertRowid; // date-literal-ok: the stay around DAY
db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, sessions) VALUES (?, ?, ?)').run(STAY, BATH, JSON.stringify([EARLY]));

const answer = () => {
  const out = { status: 200, body: null };
  const res = { status(code) { out.status = code; return this; }, json(body) { out.body = body; return this; } };
  return { out, res };
};

test('rule 19 — the save hands the engine what is stored, so the contributor can keep it', () => {
  const [line] = __test.withStoredSessions([{ resourceId: BATH, sessions: [EARLY, LATE] }], STAY);
  assert.deepEqual(line.storedSessions.map((s) => s.start), ['10:00']);
  assert.equal(__test.withStoredSessions([{ resourceId: BATH, sessions: [LATE] }], null)[0].storedSessions, undefined);
});

test('rule 19 — a NEW session the priced quote dropped is refused 400 SESSION_OUT_OF_HOURS, a stored one is not', () => {
  const quote = { resourceLines: [{ resourceId: BATH, sessions: [LATE] }] };
  const fresh = { date: DAY, start: '23:00', end: '23:30' };
  const refused = answer();
  assert.equal(__test.refuseDroppedNewSession(refused.res, [{ resourceId: BATH, sessions: [LATE, fresh] }], quote, STAY), false);
  assert.equal(refused.out.status, 400);
  assert.equal(refused.out.body.code, 'SESSION_OUT_OF_HOURS');
  const stored = answer();
  assert.equal(__test.refuseDroppedNewSession(stored.res, [{ resourceId: BATH, sessions: [LATE, EARLY] }], quote, STAY), true);
  assert.equal(stored.out.status, 200);
});

test('rule 19 — a session carried as it is (no live pricing plugin) is never refused', () => {
  const quote = { resourceLines: [{ resourceId: BATH, sessions: [LATE] }] };
  assert.equal(__test.refuseDroppedNewSession(answer().res, [{ resourceId: BATH, sessions: [LATE] }], quote, STAY), true);
});
