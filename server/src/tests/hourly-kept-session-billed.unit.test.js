// specs/resources/resource-hourly-scheduling.md rule 19 (loop r5 round 5, bath-slots-2) — the hours a kept stored session holds are hours the stay is billed:
// adding a valid session next to a stored one the hours reject always adds its hours; lengthening a stored session on the same start is allowed for the part inside the hours.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const { createHourlyContributor } = optionalPlugin(() => require('../plugins/hourly-resources/pricing'));
const NEEDS_PLUGIN = { skip: skipWithout(['hourly-resources']) };
const { storedBody } = require('../utils/stayOrderLines');
const { stayWithTwoSales, db } = require('./trueLinesFixture');
const controller = require('../controllers/reservationsController');

const R = db.prepare("INSERT INTO resources (name, priceType, price, showsPlanningCard, quantity, propertyId, openTime, closeTime, slotDuration, minimumUsageMinutes) VALUES ('Bain', 'per_hour', 40, 1, 1, 9301, '11:00', '22:00', 60, 60)").run().lastInsertRowid;
db.prepare('INSERT OR IGNORE INTO resource_properties (resourceId, propertyId) VALUES (?, 9301)').run(R);

function stay(sessions) {
  require('./hourlyResourcesFixture').liveHourlyResources();
  const id = stayWithTwoSales();
  db.prepare('DELETE FROM reservation_resources WHERE resourceId = ?').run(R);
  const { startDate } = db.prepare('SELECT startDate FROM reservations WHERE id = ?').get(id);
  const stored = sessions.map((s) => ({ date: startDate, ...s }));
  db.prepare("INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice, sessions) VALUES (?, ?, ?, 40, ?, 'per_hour', ?, ?)").run(id, R, stored.length, stored.length, stored.length * 40, JSON.stringify(stored));
  return { id, startDate };
}
const lineOf = (id) => db.prepare('SELECT quantity, billedUnits, totalPrice FROM reservation_resources WHERE reservationId = ? AND resourceId = ?').get(id, R);
const bath = (b) => b.resources.find((l) => Number(l.resourceId) === R);
const hour = (h) => `${String(h).padStart(2, '0')}:00`;
function save(id, startDate, sessions) {
  const body = storedBody(id);
  bath(body).sessions = sessions.map((s) => ({ date: startDate, ...s }));
  return controller.performUpdate(id, body);
}

test('rule 19 — a valid new 17:00 next to the stored 10:00 the hours reject: 2 h / 80 EUR', NEEDS_PLUGIN, () => {
  const { id, startDate } = stay([{ start: '10:00', end: '11:00' }]);
  const saved = save(id, startDate, [{ start: '10:00', end: '11:00' }, { start: '17:00', end: '18:00' }]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const line = lineOf(id);
  assert.equal(Number(line.quantity), 2);
  assert.equal(Number(line.totalPrice), 80);
});

test('rule 19 — control: a valid stored session plus a valid new one is 2 h / 80 EUR', NEEDS_PLUGIN, () => {
  const { id, startDate } = stay([{ start: '12:00', end: '13:00' }]);
  const saved = save(id, startDate, [{ start: '12:00', end: '13:00' }, { start: '19:00', end: '20:00' }]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(Number(lineOf(id).quantity), 2);
  assert.equal(Number(lineOf(id).totalPrice), 80);
});

test('rule 19 — lengthening a stored out-of-hours session on the same start is allowed for the part inside the hours', NEEDS_PLUGIN, () => {
  const { id, startDate } = stay([{ start: '10:00', end: '11:00' }]);
  const saved = save(id, startDate, [{ start: '10:00', end: '12:00' }]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const sessions = JSON.parse(db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ? AND resourceId = ?').get(id, R).sessions);
  assert.deepEqual(sessions.map((s) => [s.start, s.end]), [['10:00', '12:00']]);
  assert.equal(Number(lineOf(id).quantity), 2);
});

test('rule 19 — lengthening past the closing time (new out-of-hours part) is refused 400', NEEDS_PLUGIN, () => {
  const { id, startDate } = stay([{ start: '21:00', end: '22:00' }]);
  db.prepare('UPDATE resources SET openTime = ? WHERE id = ?').run('22:00', R); // the stored 21:00 is now before opening
  const saved = save(id, startDate, [{ start: '21:00', end: '23:00' }]);
  assert.equal(saved.status, 400);
  assert.equal(saved.body.code, 'SESSION_OUT_OF_HOURS');
  db.prepare('UPDATE resources SET openTime = ? WHERE id = ?').run('11:00', R);
});

test('rule 19 — contributor: kept hours are a floor on a sold line and are billed on an unsold one', NEEDS_PLUGIN, () => {
  const contributor = createHourlyContributor();
  const resource = { priceType: 'per_hour', showsPlanningCard: 1, price: 40, slotDuration: 60, openTime: '11:00', closeTime: '22:00', minimumUsageMinutes: 60, freeMinutes: 0 };
  const day = '2030-01-02'; // date-literal-ok: a fixed day for a pure contributor call
  const early = { date: day, start: hour(10), end: hour(11) };
  const late = { date: day, start: hour(17), end: hour(18) };
  const sold = contributor.priceLine({ resource, selected: { quantity: 1, sessions: [early, late], storedSessions: [early] }, sold: true });
  assert.equal(sold.quantity, 2);
  const unsold = contributor.priceLine({ resource, selected: { quantity: 1, sessions: [early, late], storedSessions: [early] }, sold: false });
  assert.equal(unsold.quantity, 2);
  assert.equal(unsold.totalPrice, 80);
});

test('rule 19 — the fiche preview announces what the save bills (the stored session counts in both)', NEEDS_PLUGIN, async () => {
  const { id, startDate } = stay([{ start: '10:00', end: '11:00' }]);
  const body = storedBody(id);
  bath(body).sessions = [{ date: startDate, start: '10:00', end: '11:00' }, { date: startDate, start: '17:00', end: '18:00' }];
  const asked = JSON.parse(JSON.stringify({ ...body, selectedOptions: body.options, selectedResources: body.resources, reservationId: id }));
  const out = { status: 200, body: null };
  await controller.calculatePrice({ body: asked, user: { role: 'admin' } }, { status(code) { out.status = code; return this; }, json(b) { out.body = b; return this; } });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  const saved = controller.performUpdate(id, body);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(Number(out.body.finalPrice), Number(db.prepare('SELECT finalPrice FROM reservations WHERE id = ?').get(id).finalPrice));
});
