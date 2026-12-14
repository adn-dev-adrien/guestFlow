// specs/reservations/composed-stay-solo-parity.md rule 7 — « Forcer l'enregistrement » (`forceCapacity`) lifts the beds guard too, on a creation, on an update and on a devis
// conversion; without it the refusal stays (edit-reservation-blocked-by-overlap rule 2).
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { FAR_YEAR } = require('./farYearFixture');

const db = require('../database');
const controller = require('../domains/reservations/controllers/reservationsController');
const devisModel = require('../domains/devis/models/devisModel');

const ADMIN = { role: 'admin', roles: ['admin'] };
function reply() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}
const call = async (fn, req) => { const r = reply(); await fn({ user: ADMIN, headers: {}, query: {}, ...req }, r); return r; };

const propertyId = Number(db.prepare("INSERT INTO properties (name, maxGuests, singleBeds, doubleBeds, maxBabies) VALUES ('Gîte', 4, 1, 1, 1)").run().lastInsertRowid);
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 100)").run(propertyId);
const clientId = Number(db.prepare("INSERT INTO clients (firstName, lastName) VALUES ('Camille', 'Revue')").run().lastInsertRowid);
const bedLinen = Number(db.prepare("INSERT INTO options (title, priceType, price, countsAsBedLinen) VALUES ('Linge de lit', 'per_stay', 0, 1)").run().lastInsertRowid);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(propertyId, bedLinen);
test.afterEach(() => { db.prepare('DELETE FROM reservations').run(); });

const body = (extra = {}) => ({
  propertyId, clientId, platform: 'direct', startDate: `${FAR_YEAR}-10-05`, endDate: `${FAR_YEAR}-10-08`, checkInTime: '16:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, babies: 0, singleBeds: 1, doubleBeds: 0, babyBeds: 0, depositDisabled: 1,
  options: [{ optionId: bedLinen, quantity: 1 }], ...extra,
});
const makeDevis = (singleBeds) => Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, children, teens, babies,
  singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, platform, devisStatus)
  VALUES ('devis', ?, ?, ?, ?, 2, 0, 0, 0, ?, 0, 0, '16:00', '10:00', 'direct', 'sent')`)
  .run(propertyId, clientId, `${FAR_YEAR}-11-05`, `${FAR_YEAR}-11-08`, singleBeds).lastInsertRowid);

test('rule 7 — create: beds above the inventory are refused, and saved when the operator forces', async () => {
  const refused = await call(controller.create, { body: body({ singleBeds: 5 }) });
  assert.equal(refused.statusCode, 400, JSON.stringify(refused.body));
  assert.match(refused.body.error, /lits simples/);
  const forced = await call(controller.create, { body: body({ singleBeds: 5, forceCapacity: true }) });
  assert.equal(forced.statusCode < 300, true, JSON.stringify(forced.body));
  assert.equal(db.prepare('SELECT singleBeds FROM reservations WHERE id = ?').get(forced.body.id).singleBeds, 5);
});

test('rule 7 — update: raising the beds above the inventory is refused, and saved when the operator forces', async () => {
  const created = await call(controller.create, { body: body() });
  const id = created.body.id;
  const update = (extra) => call(controller.update, { params: { id: String(id) }, body: body({ reservationId: id, ...extra }) });
  const refused = await update({ doubleBeds: 3 });
  assert.equal(refused.statusCode, 400, JSON.stringify(refused.body));
  assert.match(refused.body.error, /lits doubles/);
  const forced = await update({ doubleBeds: 3, forceCapacity: true });
  assert.equal(forced.statusCode < 300, true, JSON.stringify(forced.body));
  assert.equal(db.prepare('SELECT doubleBeds FROM reservations WHERE id = ?').get(id).doubleBeds, 3);
});

test('rule 7 — update: a stored excess that moves is still refused without « Forcer », even when the guests are not judged', async () => {
  const id = (await call(controller.create, { body: body() })).body.id;
  db.prepare('UPDATE reservations SET singleBeds = NULL, doubleBeds = NULL WHERE id = ?').run(id);
  const update = (extra) => call(controller.update, { params: { id: String(id) }, body: body({ reservationId: id, ...extra }) });
  assert.equal((await update({ singleBeds: 5 })).statusCode, 400);
  assert.equal((await update({ singleBeds: 5, forceCapacity: true })).statusCode < 300, true);
});

test('rule 7 — conversion: a devis whose beds exceed the inventory converts once forced, never silently', () => {
  const refused = devisModel.convertToReservation(makeDevis(5));
  assert.equal(refused.code, 'BEDS_OVER_CAPACITY');
  const forced = devisModel.convertToReservation(makeDevis(5), { forceCapacity: true });
  assert.equal(forced.error, undefined, JSON.stringify(forced));
  assert.equal(db.prepare('SELECT singleBeds FROM reservations WHERE id = ?').get(forced.data.reservationId).singleBeds, 5);
});
