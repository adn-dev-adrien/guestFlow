// specs/resources/resource-hourly-scheduling.md rule 19 (loop r5 round 5, bath-slots-2 second pass) — a kept stored session is priced with the valid ones (first-hour
// vs following-hours rate, ranks once); shortening on the same start is kept; an off-grid stored session lengthens by whole grid steps.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const { createHourlyContributor } = optionalPlugin(() => require('../plugins/hourly-resources/pricing'));
const NEEDS_PLUGIN = { skip: skipWithout(['hourly-resources']) };
const { storedBody } = require('../utils/stayOrderLines');
const { stayWithTwoSales, db } = require('./trueLinesFixture');
const controller = require('../controllers/reservationsController');

const R = db.prepare("INSERT INTO resources (name, priceType, price, showsPlanningCard, quantity, propertyId, openTime, closeTime, slotDuration, minimumUsageMinutes, hourlyNextDayRate) VALUES ('Bain', 'per_hour', 50, 1, 1, 9301, '11:00', '22:00', 60, 60, 30)").run().lastInsertRowid;
db.prepare('INSERT OR IGNORE INTO resource_properties (resourceId, propertyId) VALUES (?, 9301)').run(R);

function stay(sessions) {
  require('./hourlyResourcesFixture').liveHourlyResources();
  const id = stayWithTwoSales();
  db.prepare('DELETE FROM reservation_resources WHERE resourceId = ?').run(R);
  const { startDate } = db.prepare('SELECT startDate FROM reservations WHERE id = ?').get(id);
  const stored = sessions.map((s) => ({ date: startDate, ...s }));
  const minutes = stored.reduce((a, s) => a + (Number(s.end.slice(0, 2)) * 60 + Number(s.end.slice(3)) - Number(s.start.slice(0, 2)) * 60 - Number(s.start.slice(3))), 0);
  const h = minutes / 60;
  db.prepare("INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice, sessions) VALUES (?, ?, ?, 40, ?, 'per_hour', ?, ?)").run(id, R, h, h, 50 + 30 * (h - 1), JSON.stringify(stored));
  return { id, startDate };
}
const bath = (b) => b.resources.find((l) => Number(l.resourceId) === R);
const storedSessions = (id) => JSON.parse(db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ? AND resourceId = ?').get(id, R).sessions).map((s) => [s.start, s.end]);
function save(id, startDate, sessions) {
  const body = storedBody(id);
  bath(body).sessions = sessions.map((s) => ({ date: startDate, ...s }));
  return controller.performUpdate(id, body);
}

const RESOURCE = { priceType: 'per_hour', showsPlanningCard: 1, price: 50, hourlyNextDayRate: 30, slotDuration: 60, openTime: '11:00', closeTime: '22:00', minimumUsageMinutes: 60, freeMinutes: 0 };
const DAY = '2030-01-02'; // date-literal-ok: a fixed day for a pure contributor call

test('rule 19 — unsold: a kept session earlier than the valid one pays its own first hour (50 + 50) like a valid separate session, not the following-hours rate', NEEDS_PLUGIN, () => {
  const early = { date: DAY, start: '10:00', end: '11:00' };
  const late = { date: DAY, start: '17:00', end: '18:00' };
  const out = createHourlyContributor().priceLine({ resource: RESOURCE, selected: { quantity: 1, sessions: [early, late], storedSessions: [early] }, sold: false });
  assert.equal(out.totalPrice, 100);
  assert.equal(out.billedUnits, 2);
  const control = createHourlyContributor().priceLine({ resource: RESOURCE, selected: { quantity: 1, sessions: [{ ...early, start: '12:00', end: '13:00' }, late], storedSessions: [] }, sold: false });
  assert.equal(control.totalPrice, 100);
});

test('rule 19 — unsold: a kept session after the valid one is priced like a valid one too', NEEDS_PLUGIN, () => {
  const a = { date: DAY, start: '12:00', end: '13:00' };
  const kept = { date: DAY, start: '22:00', end: '23:00' };
  const out = createHourlyContributor().priceLine({ resource: RESOURCE, selected: { quantity: 1, sessions: [a, kept], storedSessions: [kept] }, sold: false });
  assert.equal(out.totalPrice, 100);
});

test('rule 19 — shortening a kept session on the same start is allowed (200, shortened session stored)', NEEDS_PLUGIN, () => {
  const { id, startDate } = stay([{ start: '10:00', end: '12:00' }]);
  db.prepare('UPDATE resources SET openTime = ? WHERE id = ?').run('11:00', R);
  const saved = save(id, startDate, [{ start: '10:00', end: '11:00' }]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(storedSessions(id), [['10:00', '11:00']]);
});

test('rule 19 — an off-grid stored session lengthens by whole grid steps', NEEDS_PLUGIN, () => {
  const { id, startDate } = stay([{ start: '10:15', end: '11:15' }]);
  const saved = save(id, startDate, [{ start: '10:15', end: '12:15' }]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(storedSessions(id), [['10:15', '12:15']]);
});
