// specs/linen/bathrobe-stay-option.md rule 9 and 7bis — a fiche whose row of the equipment article holds only the sessions' managed units
// has no stay bathrobe: the arrival SAS still offers it, and selling it leaves the sessions' units alone.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['hourly-resources', 'linen'])) return;

const fx = require('../plugins/hourly-resources/tests/outsideBookingFixture');
const extraSale = require('../domains/reservations/utils/extraSale');
const reservationsModel = require('../domains/reservations/models/reservationsModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const { db } = fx;
db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled) VALUES (9291, 'Bain', 8, 0)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9291, 'Camille', 'Bain')").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (9291, 'Standard', 100)").run();
const robe = fx.newOption({ title: 'Peignoir', price: 8, vatClass: 'options' });
db.prepare("UPDATE options SET countsAsBathrobe = 1, autoOptionType = 'bathrobe', priceType = 'per_stay' WHERE id = ?").run(robe);
const bath = fx.newResource({ equipmentArticleRef: `option:${robe}`, sessionMaxPeople: 6 });
db.prepare('INSERT INTO resource_properties (resourceId, propertyId) VALUES (?, 9291)').run(bath);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (9291, ?)').run(robe);

const day = (n) => addDaysToIsoDate(todayIso(), n);
let next = 60;
function stayWithSessionUnits(units) {
  next += 5;
  const startDate = day(next);
  const id = Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, totalPrice, finalPrice, kind, checkInTime)
    VALUES (9291, 9291, ?, ?, 'direct', 2, 300, 300, 'reservation', '15:00')`).run(startDate, addDaysToIsoDate(startDate, 3)).lastInsertRowid);
  const sold = extraSale.sell(id, [{ articleRef: `resource:${bath}`, quantity: 1, sessions: [{ date: day(next + 1), start: '18:00', end: '19:00', equipment: units }] }], { source: 'shop', orderRef: `order:${id}` });
  assert.equal(sold.status, 200, JSON.stringify(sold.body));
  return id;
}
const rows = (id) => db.prepare('SELECT quantity, sasArrivalOrigin, sasSessionUnits FROM reservation_options WHERE reservationId = ? AND optionId = ? ORDER BY lineId').all(id, robe)
  .map((r) => ({ ...r }));

test('a row of the sessions\' units alone does not hide the offer', () => {
  const id = stayWithSessionUnits(3);
  assert.deepEqual(rows(id).map((r) => [r.quantity, r.sasArrivalOrigin]), [[3, 0]]);
  const offer = reservationsModel.getBathrobeOfferForReservation(reservationsModel.getByIdWithDetails(id));
  assert.equal(offer.available, true);
  assert.equal(reservationsModel.getSasUpsellOptions(id).bathrobe.present, false);
});

test('selling it adds the stay\'s own row and leaves the sessions\' units alone; undoing it gives the same state back', () => {
  const id = stayWithSessionUnits(3);
  reservationsModel.commitArrivalSas(id, { bathrobeAdded: true, bathrobeCount: 2 });
  assert.deepEqual(rows(id).map((r) => [r.quantity, r.sasArrivalOrigin, r.sasSessionUnits]), [[3, 0, null], [2, 1, 0]]);
  assert.equal(reservationsModel.getSasUpsellOptions(id).bathrobe.sasOrigin, true, 'its own row stays offerable, so it can be undone');
  reservationsModel.commitArrivalSas(id, { bathrobeAdded: false });
  assert.deepEqual(rows(id).map((r) => [r.quantity, r.sasArrivalOrigin]), [[3, 0]]);
});

test('a fiche that holds stay bathrobes next to the sessions\' units still hides the offer', () => {
  const id = stayWithSessionUnits(3);
  db.prepare('UPDATE reservation_options SET quantity = 5 WHERE reservationId = ? AND optionId = ?').run(id, robe);
  assert.equal(reservationsModel.getBathrobeOfferForReservation(reservationsModel.getByIdWithDetails(id)).available, false);
});
