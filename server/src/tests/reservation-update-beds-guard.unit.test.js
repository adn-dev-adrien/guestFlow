// specs/reservations/edit-reservation-blocked-by-overlap.md rule 2 (loop r1, C11, reading of 2026-11-28) — the bed counts are part of the
// occupancy comparison of an update, so raising them above the property's with the party unchanged is refused like on a creation;
// a stored excess sent back unchanged still saves (rule 2 « pre-existing » clause), a platform stay still gets the beds guard
// (specs/reservations/platform-stays-always-saveable.md rule 4), and a devis whose beds exceed the property's is not converted.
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

const DATES = [`${FAR_YEAR}-10-05`, `${FAR_YEAR}-10-08`];
const body = (platform, extra = {}) => ({
  propertyId, clientId, platform, startDate: DATES[0], endDate: DATES[1], checkInTime: '16:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, babies: 0, singleBeds: 1, doubleBeds: 0, babyBeds: 0, depositDisabled: 1,
  options: [{ optionId: bedLinen, quantity: 1 }], ...extra,
});
async function created(platform = 'direct', extra = {}) {
  const r = await call(controller.create, { body: body(platform, extra) });
  assert.equal(r.statusCode < 300, true, JSON.stringify(r.body));
  return r.body.id;
}
const update = (id, platform, extra) => call(controller.update, { params: { id: String(id) }, body: body(platform, { reservationId: id, ...extra }) });

test('rule 2 — beds raised above the property with the party unchanged are refused, as on a creation', async () => {
  const id = await created();
  const refused = await update(id, 'direct', { singleBeds: 5 });
  assert.equal(refused.statusCode, 400, JSON.stringify(refused.body));
  assert.match(refused.body.error, /lits simples/);
  const doubles = await update(id, 'direct', { doubleBeds: 3 });
  assert.equal(doubles.statusCode, 400);
  assert.match(doubles.body.error, /lits doubles/);
  assert.equal(db.prepare('SELECT singleBeds FROM reservations WHERE id = ?').get(id).singleBeds, 1, 'nothing was stored');
});

test('rule 2 — a stored excess sent back unchanged still saves (a finance-only edit)', async () => {
  const id = await created();
  db.prepare('UPDATE reservations SET singleBeds = 5 WHERE id = ?').run(id);
  const saved = await update(id, 'direct', { singleBeds: 5, customPrice: 450 });
  assert.equal(saved.statusCode < 300, true, JSON.stringify(saved.body));
  assert.equal(db.prepare('SELECT singleBeds FROM reservations WHERE id = ?').get(id).singleBeds, 5);
});

test('rule 2 + platform rule 4 — a platform stay raised above the beds is refused too, but its party is never judged', async () => {
  const id = await created('Booking');
  const refused = await update(id, 'Booking', { singleBeds: 5 });
  assert.equal(refused.statusCode, 400, JSON.stringify(refused.body));
  assert.match(refused.body.error, /lits simples/);
  const overParty = await update(id, 'Booking', { adults: 6 });
  assert.equal(overParty.statusCode < 300, true, 'a platform stay above capacity is saved');
});

test('rule 2 — a NULL stored bed count (an import) is « not set »: saving the fiche is not a move', async () => {
  const id = await created();
  db.prepare('UPDATE reservations SET singleBeds = NULL, doubleBeds = NULL WHERE id = ?').run(id);
  const saved = await update(id, 'direct', { singleBeds: 1, customPrice: 450 });
  assert.equal(saved.statusCode < 300, true, JSON.stringify(saved.body));
});

test('rule 2 — beds raised on a stay whose stored bed counts are NULL are refused; the same row saved within capacity still saves', async () => {
  const id = await created();
  db.prepare('UPDATE reservations SET singleBeds = NULL, doubleBeds = NULL WHERE id = ?').run(id);
  const refused = await update(id, 'direct', { singleBeds: 5, doubleBeds: 4 });
  assert.equal(refused.statusCode, 400, JSON.stringify(refused.body));
  assert.match(refused.body.error, /lits simples/);
  const doublesOnly = await update(id, 'direct', { singleBeds: 1, doubleBeds: 4 });
  assert.equal(doublesOnly.statusCode, 400, JSON.stringify(doublesOnly.body));
  assert.match(doublesOnly.body.error, /lits doubles/);
  const row = db.prepare('SELECT singleBeds, doubleBeds FROM reservations WHERE id = ?').get(id);
  assert.deepEqual(row, { singleBeds: null, doubleBeds: null }, 'nothing was stored');
  const within = await update(id, 'direct', { singleBeds: 1, doubleBeds: 1 });
  assert.equal(within.statusCode < 300, true, JSON.stringify(within.body));
});

test('rule 2 — a devis whose beds exceed the property is not converted; within the limits it still is', () => {
  const make = (singleBeds) => {
    const info = db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, children, teens, babies,
      singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, platform, devisStatus)
      VALUES ('devis', ?, ?, ?, ?, 2, 0, 0, 0, ?, 0, 0, '16:00', '10:00', 'direct', 'sent')`)
      .run(propertyId, clientId, `${FAR_YEAR}-11-05`, `${FAR_YEAR}-11-08`, singleBeds);
    return Number(info.lastInsertRowid);
  };
  const over = devisModel.convertToReservation(make(5));
  assert.equal(over.status, 400, JSON.stringify(over));
  assert.equal(over.code, 'BEDS_OVER_CAPACITY');
  assert.match(over.error, /lits simples \(5\)/);
  const fine = devisModel.convertToReservation(make(1));
  assert.equal(fine.error, undefined, JSON.stringify(fine));
});

test('rule 2 — the paid-link conversion (allowConflict) skips the beds check: the money is already in', () => {
  const info = db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, children, teens, babies,
    singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, platform, devisStatus)
    VALUES ('devis', ?, ?, ?, ?, 2, 0, 0, 0, 5, 0, 0, '16:00', '10:00', 'direct', 'sent')`)
    .run(propertyId, clientId, `${FAR_YEAR}-12-05`, `${FAR_YEAR}-12-08`);
  const out = devisModel.convertToReservation(Number(info.lastInsertRowid), { allowConflict: true });
  assert.equal(out.error, undefined, JSON.stringify(out));
});
