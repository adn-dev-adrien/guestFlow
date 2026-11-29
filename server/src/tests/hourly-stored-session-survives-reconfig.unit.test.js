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

test('rule 19 — a stored session today\'s hours reject is kept with its ticks, billed as held, beside a valid new one', NEEDS_PLUGIN, () => {
  const out = price({ quantity: 1, sessions: [EARLY, LATE], storedSessions: [EARLY] });
  assert.deepEqual(out.extra.sessions, [EARLY, LATE]);
  assert.equal(out.totalPrice, 60, 'the kept hour is billed beside the placed one (hourly-kept-session-billed)');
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

// Through the real fiche save (performUpdate): the replay of the stored stay and the save's quote must agree on the stored session.
const { storedBody } = require('../utils/stayOrderLines');
const { stayWithTwoSales, db: fixtureDb } = require('./trueLinesFixture');
const SAVE_DAY_RESOURCE = fixtureDb.prepare("INSERT INTO resources (name, priceType, price, showsPlanningCard, quantity, propertyId, openTime, closeTime, slotDuration, minimumUsageMinutes) VALUES ('Bain réglages', 'per_hour', 40, 1, 1, 9301, '11:00', '22:00', 60, 60)").run().lastInsertRowid;
fixtureDb.prepare('INSERT OR IGNORE INTO resource_properties (resourceId, propertyId) VALUES (?, 9301)').run(SAVE_DAY_RESOURCE);

function stayHolding(sessions) {
  require('./hourlyResourcesFixture').liveHourlyResources();
  const id = stayWithTwoSales();
  const { startDate } = fixtureDb.prepare('SELECT startDate FROM reservations WHERE id = ?').get(id);
  const stored = sessions.map((s) => ({ date: startDate, ...s }));
  fixtureDb.prepare("INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice, sessions) VALUES (?, ?, ?, 40, ?, 'per_hour', ?, ?)")
    .run(id, SAVE_DAY_RESOURCE, stored.length, stored.length, stored.length * 40, JSON.stringify(stored));
  return { id, startDate };
}
const bathOf = (body) => body.resources.find((l) => Number(l.resourceId) === SAVE_DAY_RESOURCE);
const storedSessionsOn = (id) => fixtureDb.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ? AND resourceId = ?').all(id, SAVE_DAY_RESOURCE).flatMap((r) => JSON.parse(r.sessions || '[]'));
const moneyOf = (id) => JSON.stringify(fixtureDb.prepare('SELECT totalPrice, finalPrice, depositAmount, balanceAmount FROM reservations WHERE id = ?').get(id));
const linesOf = (id) => JSON.stringify(fixtureDb.prepare('SELECT * FROM reservation_resources WHERE reservationId = ? ORDER BY lineId').all(id));
const controller = require('../controllers/reservationsController');

test('rule 19 — a save that changes only the notes keeps the stay as priced, whatever a stored session says of today\'s hours', NEEDS_PLUGIN, () => {
  const { id } = stayHolding([{ start: '10:00', end: '11:00', ignitionDone: true }]);
  const moneyBefore = moneyOf(id);
  const linesBefore = linesOf(id);
  const saved = controller.performUpdate(id, { ...storedBody(id), notes: 'rule 19 notes' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(moneyOf(id), moneyBefore);
  assert.equal(linesOf(id), linesBefore, 'no line rewritten');
});

test('rule 19 — removing the only stored session today\'s hours reject: 200, and it is gone', NEEDS_PLUGIN, () => {
  const { id } = stayHolding([{ start: '10:00', end: '11:00' }]);
  const body = storedBody(id);
  bathOf(body).sessions = [];
  const saved = controller.performUpdate(id, body);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(storedSessionsOn(id), []);
});

test('rule 19 — a re-pricing save (a valid new session) keeps the stored session with its tick', NEEDS_PLUGIN, () => {
  const { id, startDate } = stayHolding([{ start: '10:00', end: '11:00', ignitionDone: true }]);
  const body = storedBody(id);
  bathOf(body).sessions = [...bathOf(body).sessions, { date: startDate, start: '17:00', end: '18:00' }];
  const saved = controller.performUpdate(id, body);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const kept = storedSessionsOn(id);
  assert.deepEqual(kept.map((s) => s.start).sort(), ['10:00', '17:00']);
  assert.equal(kept.find((s) => s.start === '10:00').ignitionDone, true);
});

test('rule 19 — a party change keeps the stored session with its tick', NEEDS_PLUGIN, () => {
  const { id } = stayHolding([{ start: '10:00', end: '11:00', ignitionDone: true }]);
  const body = storedBody(id);
  const saved = controller.performUpdate(id, { ...body, adults: Number(body.adults) + 1 });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(storedSessionsOn(id).map((s) => [s.start, s.ignitionDone]), [['10:00', true]]);
});

test('rule 19 — a NEW 23:00 session is refused 400 SESSION_OUT_OF_HOURS', NEEDS_PLUGIN, () => {
  const { id, startDate } = stayHolding([{ start: '17:00', end: '18:00' }]);
  const body = storedBody(id);
  bathOf(body).sessions = [...bathOf(body).sessions, { date: startDate, start: '23:00', end: '23:59' }];
  const saved = controller.performUpdate(id, body);
  assert.equal(saved.status, 400);
  assert.equal(saved.body.code, 'SESSION_OUT_OF_HOURS');
});
