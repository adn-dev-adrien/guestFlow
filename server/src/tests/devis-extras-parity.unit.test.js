/**
 * specs/devis/devis-extras-parity-and-price-lock.md — a devis must keep everything a reservation keeps.
 *
 * Pins the five losses measured in §1: the planning-card occurrences and the hourly-resource sessions
 * used to be stripped before the engine ran (so the lines returned `null` and vanished with their
 * money), and `breakfastTime` / `extraGuestSurchargeOffered` / `touristTaxInComplement` /
 * `tariffSnapshot` were simply absent from the devis INSERT.
 *
 * The schema below is the FULL one (occurrences, sessions, routing columns) — that is the whole point:
 * these columns exist on both sides of the fusion and the devis stack must write them.
 */

const test = require('node:test');
const { skipWithout } = require('../plugins/sdk/testing');
const assert = require('node:assert/strict');

const devisModel = require('../domains/devis/models/devisModel');
const { liveHourlyResources } = require('./hourlyResourcesFixture');

// `per_hour` lines are priced by the `hourly-resources` plugin (specs/plugins/plugins-phase-3c-hourly-resources.md rule 11).
liveHourlyResources();
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { testDb, insertRow, settings, property, client, option } = require('./testDb');

const CLEANING = 1;   // plain per-stay option, the control
const BREAKFAST = 2;  // planning-card option, per person per night
const NORDIC_BATH = 1; // hourly-scheduled resource

function freshModel() {
  const db = testDb();
  settings(db, { quoteValidityDays: 30 });
  let serial = 0;
  db.generateDevisNumber = () => `D-TEST-${++serial}`;
  property(db, { id: 1, name: 'Aventura Lodge' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  option(db, { id: CLEANING, title: 'Ménage', priceType: 'per_stay', price: 80 });
  option(db, { id: BREAKFAST, title: 'Petit déjeuner', priceType: 'per_person_per_night', price: 8, showsPlanningCard: 1 }); // the harness' cardFrequency / cardTime columns do not exist on the real table and nothing reads them
  insertRow(db, 'property_options', { propertyId: 1, optionId: CLEANING });
  insertRow(db, 'property_options', { propertyId: 1, optionId: BREAKFAST });
  insertRow(db, 'resources', { id: NORDIC_BATH, name: 'Bain nordique', quantity: 1, price: 30, priceType: 'per_hour', showsPlanningCard: 1, openTime: '09:00', closeTime: '22:00', slotDuration: 30, minimumUsageMinutes: 60 });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  return { model: devisModel.buildModel(db), db };
}

// The exact basket of the §1 measurement: a plain option + a scheduled breakfast + one bath session.
const OCCURRENCES = [
  { date: '2027-03-09', time: '08:30' },
  { date: '2027-03-10', time: '08:30' },
  { date: '2027-03-11', time: '08:30' },
];
// A devis sells the hours and never places them (specs/devis/devis-accept-to-reservation.md rule 11): two sold hours, no session.
const SOLD_HOURS = 2;

const BASKET = {
  propertyId: 1,
  clientId: 1,
  startDate: '2027-03-08',
  endDate: '2027-03-11',
  adults: 2,
  checkInTime: '16:00',
  checkOutTime: '10:00',
  platform: 'direct',
  selectedOptions: [
    { optionId: BREAKFAST, quantity: 3, cardOccurrences: OCCURRENCES },
    { optionId: CLEANING, quantity: 1 },
  ],
  customOptions: [],
  selectedResources: [{ resourceId: NORDIC_BATH, quantity: SOLD_HOURS }],
};

// The same basket priced by the engine directly — « la vérité se trouve sur la fiche résa ».
function reservationTruth(db, overrides = {}) {
  return calculateReservationQuote({
    db,
    propertyId: 1,
    startDate: BASKET.startDate,
    endDate: BASKET.endDate,
    checkInTime: BASKET.checkInTime,
    checkOutTime: BASKET.checkOutTime,
    adults: BASKET.adults,
    children: 0,
    teens: 0,
    babies: 0,
    selectedOptions: BASKET.selectedOptions,
    customOptions: [],
    selectedResources: BASKET.selectedResources,
    platform: 'direct',
    ...overrides,
  });
}

test('a devis prices the same basket as a reservation, to the cent (rules 6-7)', { skip: skipWithout(['hourly-resources']) }, () => {
  const { model, db } = freshModel();
  const created = model.create(BASKET);
  assert.equal(created.error, undefined);

  const truth = reservationTruth(db);
  assert.equal(created.data.finalPrice, truth.finalPrice);

  const byId = new Map(created.data.options.filter((o) => !o.isCustom).map((o) => [Number(o.optionId), o]));
  assert.equal(byId.get(CLEANING).totalPrice, 80, 'plain option unchanged');
  // 3 mornings × 2 guests × 8 € — the line used to be dropped entirely.
  assert.ok(byId.has(BREAKFAST), 'the planning-card option must survive the save');
  assert.equal(byId.get(BREAKFAST).billedUnits, 6);
  assert.equal(byId.get(BREAKFAST).totalPrice, 48);
  assert.equal(created.data.resources.length, 1, 'the hourly resource must survive the save');
  // 2 sold hours at 30 €/h.
  assert.equal(created.data.resources[0].totalPrice, 60);
  assert.equal(created.data.resources[0].totalPrice, truth.resourceLines[0].totalPrice);
});

test('the scheduled mornings and the sold hours are stored, not just priced (rule 12)', { skip: skipWithout(['hourly-resources']) }, () => {
  const { model, db } = freshModel();
  const created = model.create(BASKET);

  const stored = db.prepare('SELECT cardOccurrences FROM reservation_options WHERE reservationId = ? AND optionId = ?')
    .get(created.data.id, BREAKFAST);
  const dates = JSON.parse(stored.cardOccurrences).map((o) => o.date);
  assert.deepEqual(dates, ['2027-03-09', '2027-03-10', '2027-03-11']);

  const resource = db.prepare('SELECT quantity, totalPrice, sessions FROM reservation_resources WHERE reservationId = ?').get(created.data.id);
  assert.equal(resource.quantity, SOLD_HOURS);
  assert.equal(resource.totalPrice, 60);
  assert.deepEqual(JSON.parse(resource.sessions || '[]'), [], 'a devis places no session');
});

test('the devis row carries breakfastTime, the offered surcharge, the tax routing and its tariff (rules 8-11)', { skip: skipWithout(['hourly-resources']) }, () => {
  const { model, db } = freshModel();
  const created = model.create({
    ...BASKET,
    breakfastTime: '08:30',
    extraGuestSurchargeOffered: true,
    touristTaxInComplement: 1,
  });

  const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(created.data.id);
  assert.equal(row.breakfastTime, '08:30');
  assert.equal(row.extraGuestSurchargeOffered, 1);
  assert.equal(row.touristTaxInComplement, 1);
  assert.ok(row.tariffSnapshot, 'the tariff the quote was issued under is recorded');
});

test('an update keeps the schedule and the row-level fields (rule 12)', { skip: skipWithout(['hourly-resources']) }, () => {
  const { model, db } = freshModel();
  const created = model.create({ ...BASKET, breakfastTime: '08:30', extraGuestSurchargeOffered: true });

  // Re-save the devis as the fiche does: same lines, one edited field.
  const updated = model.update(created.data.id, {
    ...BASKET,
    breakfastTime: '09:15',
    extraGuestSurchargeOffered: true,
    notes: 'Arrivée tardive',
  });
  assert.equal(updated.error, undefined);

  const breakfast = updated.data.options.find((o) => Number(o.optionId) === BREAKFAST);
  assert.equal(breakfast.totalPrice, 48);
  // The API hands the fiche parsed arrays, exactly like `GET /reservations/:id` does.
  assert.equal(breakfast.cardOccurrences.length, 3);
  assert.equal(updated.data.resources[0].totalPrice, 60);

  const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(created.data.id);
  assert.equal(row.breakfastTime, '09:15');
  assert.equal(row.extraGuestSurchargeOffered, 1);
});

test('on a devis an unflagged extra stays OUT of the Complément (rule 17)', { skip: skipWithout(['hourly-resources']) }, () => {
  const { model } = freshModel();
  const created = model.create({ ...BASKET });

  for (const line of created.data.options.filter((o) => !o.isCustom)) {
    assert.equal(Number(line.inComplement || 0), 0, `${line.title} must not default into Complément on a devis`);
  }
  assert.equal(Number(created.data.resources[0].inComplement || 0), 0);
});

test('an explicit « Compl. » on a devis line is persisted (rule 18)', () => {
  const { model } = freshModel();
  const created = model.create({
    ...BASKET,
    selectedOptions: [{ optionId: CLEANING, quantity: 1, inComplement: 1 }],
    selectedResources: [],
  });

  const cleaning = created.data.options.find((o) => Number(o.optionId) === CLEANING);
  assert.equal(Number(cleaning.inComplement), 1);
});

test('converting carries the whole graph and the row fields into the reservation (rules 19-20)', { skip: skipWithout(['hourly-resources']) }, () => {
  const { model, db } = freshModel();
  const created = model.create({
    ...BASKET,
    breakfastTime: '08:30',
    extraGuestSurchargeOffered: true,
    pdfLanguage: 'en',
  });

  const converted = model.convertToReservation(created.data.id);
  assert.equal(converted.error, undefined);
  const reservationId = converted.data.reservationId;

  const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
  assert.equal(row.kind, 'reservation');
  assert.equal(row.breakfastTime, '08:30');
  assert.equal(row.extraGuestSurchargeOffered, 1);
  assert.ok(row.tariffSnapshot, 'the reservation is sold under the tariff that was quoted');
  assert.equal(row.emailLanguage, 'en', 'an English quote makes an English reservation');

  const breakfast = db.prepare('SELECT * FROM reservation_options WHERE reservationId = ? AND optionId = ?')
    .get(reservationId, BREAKFAST);
  assert.equal(breakfast.totalPrice, 48);
  assert.equal(JSON.parse(breakfast.cardOccurrences).length, 3, 'the planning cards follow the conversion');

  const resource = db.prepare('SELECT * FROM reservation_resources WHERE reservationId = ?').get(reservationId);
  assert.equal(resource.quantity, SOLD_HOURS, 'the sold hours follow the conversion');
  assert.equal(resource.totalPrice, 60);
});

test('a reservation turned into a devis keeps its schedule too', { skip: skipWithout(['hourly-resources']) }, () => {
  const { model, db } = freshModel();
  const devis = model.create(BASKET);
  const reservationId = model.convertToReservation(devis.data.id).data.reservationId;

  const back = model.convertFromReservation(reservationId);
  assert.equal(back.error, undefined);
  const breakfast = back.data.options.find((o) => Number(o.optionId) === BREAKFAST);
  assert.equal(breakfast.cardOccurrences.length, 3);
  assert.equal(back.data.resources[0].quantity, SOLD_HOURS);
  assert.equal(back.data.resources[0].totalPrice, 60);
});

test('a stay with placed sessions cannot be turned into a devis (rule 11)', { skip: skipWithout(['hourly-resources']) }, () => {
  const { model, db } = freshModel();
  const devis = model.create(BASKET);
  const reservationId = model.convertToReservation(devis.data.id).data.reservationId;
  db.prepare('UPDATE reservation_resources SET sessions = ? WHERE reservationId = ?')
    .run(JSON.stringify([{ date: '2027-03-09', start: '18:00', end: '20:00' }]), reservationId); // date-literal-ok: opaque stored payload

  const back = model.convertFromReservation(reservationId);
  assert.equal(back.status, 409);
  assert.equal(back.code, 'DEVIS_NO_SESSIONS');
});

test('the API hands the fiche parsed arrays, like GET /reservations/:id does (§4.3)', { skip: skipWithout(['hourly-resources']) }, () => {
  const { model } = freshModel();
  const created = model.create(BASKET);

  const fresh = model.findById(created.data.id);
  const breakfast = fresh.options.find((o) => Number(o.optionId) === BREAKFAST);
  // A JSON string here is what left the fiche unable to rebuild the occurrence checklist on reopen:
  // `buildGridFromStored` takes an array and silently returns an empty grid for anything else.
  assert.ok(Array.isArray(breakfast.cardOccurrences), 'cardOccurrences must arrive parsed');
  assert.equal(breakfast.cardOccurrences.length, 3);
  assert.ok(Array.isArray(fresh.resources[0].sessions), 'sessions must arrive parsed');
  assert.equal(fresh.resources[0].sessions.length, 0);
});
