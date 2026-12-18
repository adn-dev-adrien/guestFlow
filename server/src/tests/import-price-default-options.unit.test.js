const test = require('node:test');
const assert = require('node:assert/strict');

const propertyIcalModel = require('../domains/calendar/models/propertyIcalModel');
const { globalFetch } = require('./icalFetchFixture');
const { testDb, insertRow, settings, property, option } = require('./testDb');

// specs/options/import-price-default-options.md — an iCal/Lodgify import must materialise a PAID default
// option (property_option_defaults.offered = 0) at its REAL amount, not 0 (which used to force the
// operator to open + save the reservation just to price it). Free defaults (offered = 1) stay 0.
// The reservation ROW stays intentionally unpriced (finalPrice = 0) — only the option lines get amounts.
//
// Schema = the iCal-sync import tables (so `syncSource` runs) + the pricing-engine tables (so
// `calculateReservationQuote` can price the default lines). A minimal schema without the pricing
// tables is exercised by property-ical-sync.unit.test.js, where the guarded engine call falls back
// to the legacy zero insert (import never breaks) — that regression stays green.

function icsFeed(events) {
  const lines = ['BEGIN:VCALENDAR'];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTART;VALUE=DATE:${e.start}`, `DTEND;VALUE=DATE:${e.end}`, `SUMMARY:${e.summary}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

function buildDb() {
  const db = testDb();
  insertRow(db, 'line_id_sequence', { tbl: 'reservation_options', last: 0 }); // the line-number trigger of a first boot
  property(db, { id: 1, name: 'Logement', defaultCheckIn: '15:00', defaultCheckOut: '10:00', defaultCautionAmount: 500 });
  settings(db, { vatRate: 10 });
  insertRow(db, 'ical_sources', { id: 1, propertyId: 1, name: 'Airbnb', url: 'http://feed.test/ical', platformKey: 'airbnb', platformLabel: 'Airbnb' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  // Paid default « obligatoire mais payante »: Ménage, per_stay, base 40, per-property override 60, offered = 0.
  option(db, { id: 10, title: 'Ménage', priceType: 'per_stay', price: 40 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 10 });
  insertRow(db, 'property_option_prices', { propertyId: 1, optionId: 10, price: 60 });
  insertRow(db, 'property_option_defaults', { propertyId: 1, optionId: 10, offered: 0 });
  // Free default « comprise »: Linge, per_stay, base 25, offered = 1.
  option(db, { id: 11, title: 'Linge', priceType: 'per_stay', price: 25 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 11 });
  insertRow(db, 'property_option_defaults', { propertyId: 1, optionId: 11, offered: 1 });
  return db;
}

function stubFetch(events) {
  global.fetch = async () => ({ ok: true, text: async () => icsFeed(events) });
}

const origFetch = global.fetch;
test.afterEach(() => { global.fetch = origFetch; });

const source = { id: 1, propertyId: 1, url: 'http://feed.test/ical', platformKey: 'airbnb', platformLabel: 'Airbnb', name: 'Airbnb' };

test('import prices a paid default at its per-property amount; a free default stays 0; the reservation stays unpriced', async () => {
  const db = buildDb();
  const model = propertyIcalModel.buildModel(db, { fetchImpl: globalFetch });
  stubFetch([{ uid: 'E1', start: '20260710', end: '20260712', summary: 'Jean Dupont' }]); // 2 nights
  const result = await model.syncSource(source);
  assert.equal(result.createdCount, 1);

  const paid = db.prepare('SELECT * FROM reservation_options WHERE optionId = 10').get();
  assert.ok(paid, 'the paid default option line was created');
  assert.equal(paid.offered, 0);
  assert.equal(paid.totalPrice, 60, 'per-property override (60 €) is materialised at import, not 0');
  assert.equal(paid.unitPrice, 60);
  assert.equal(paid.billedUnits, 1); // per_stay → ×1

  const free = db.prepare('SELECT * FROM reservation_options WHERE optionId = 11').get();
  assert.ok(free, 'the free default option line was created');
  assert.equal(free.offered, 1);
  assert.equal(free.totalPrice, 0, 'offered = 1 default stays free');

  // The reservation ROW stays intentionally unpriced (platform booking) — only lines are priced.
  const resa = db.prepare('SELECT finalPrice, totalPrice FROM reservations').get();
  assert.equal(resa.finalPrice, 0);
  assert.equal(resa.totalPrice, 0);
});

test('import prices a per_night paid default across the stay length', async () => {
  const db = buildDb();
  db.prepare("UPDATE options SET priceType = 'per_night', price = 20 WHERE id = 10").run();
  db.prepare('UPDATE property_option_prices SET price = 20 WHERE optionId = 10').run();
  const model = propertyIcalModel.buildModel(db, { fetchImpl: globalFetch });
  stubFetch([{ uid: 'E2', start: '20260801', end: '20260804', summary: 'Marie Durand' }]); // 3 nights
  await model.syncSource(source);

  const paid = db.prepare('SELECT * FROM reservation_options WHERE optionId = 10').get();
  assert.equal(paid.billedUnits, 3, 'per_night → billed for the 3 nights');
  assert.equal(paid.totalPrice, 60, '3 × 20 €');
});

test('re-sync with changed dates reprices a pristine per_night default to the new stay length', async () => {
  const db = buildDb();
  db.prepare("UPDATE options SET priceType = 'per_night', price = 20 WHERE id = 10").run();
  db.prepare('UPDATE property_option_prices SET price = 20 WHERE optionId = 10').run();
  const model = propertyIcalModel.buildModel(db, { fetchImpl: globalFetch });

  stubFetch([{ uid: 'E3', start: '20260801', end: '20260804', summary: 'Léa Martin' }]); // 3 nights
  await model.syncSource(source);
  assert.equal(db.prepare('SELECT billedUnits FROM reservation_options WHERE optionId = 10').get().billedUnits, 3);

  // The platform pushes a longer stay → the (still pristine, non-locked) reservation is updated and its
  // per_night option is repriced to 5 nights.
  stubFetch([{ uid: 'E3', start: '20260801', end: '20260806', summary: 'Léa Martin' }]); // 5 nights
  const result = await model.syncSource(source);
  assert.equal(result.updatedCount, 1);
  const paid = db.prepare('SELECT * FROM reservation_options WHERE optionId = 10').get();
  assert.equal(paid.billedUnits, 5, 'repriced to the new 5-night stay');
  assert.equal(paid.totalPrice, 100, '5 × 20 €');
});

test('re-sync does NOT reprice a LOCKED reservation (operator work is protected)', async () => {
  const db = buildDb();
  db.prepare("UPDATE options SET priceType = 'per_night', price = 20 WHERE id = 10").run();
  db.prepare('UPDATE property_option_prices SET price = 20 WHERE optionId = 10').run();
  const model = propertyIcalModel.buildModel(db, { fetchImpl: globalFetch });

  stubFetch([{ uid: 'E4', start: '20260801', end: '20260804', summary: 'Paul Roux' }]); // 3 nights
  await model.syncSource(source);
  const resaId = db.prepare('SELECT id FROM reservations').get().id;
  // Simulate an operator edit → the reservation is now sync-locked.
  db.prepare('UPDATE reservations SET icalSyncLocked = 1 WHERE id = ?').run(resaId);

  // A longer stay arrives, but the locked reservation must NOT be touched: dates unchanged, option
  // amount unchanged, and the date change is recorded as a pending drift instead.
  stubFetch([{ uid: 'E4', start: '20260801', end: '20260806', summary: 'Paul Roux' }]); // 5 nights
  const result = await model.syncSource(source);
  assert.equal(result.lockedCount, 1);
  assert.equal(result.updatedCount, 0);

  const paid = db.prepare('SELECT * FROM reservation_options WHERE optionId = 10').get();
  assert.equal(paid.billedUnits, 3, 'locked → option NOT repriced');
  assert.equal(paid.totalPrice, 60, 'locked → amount left as the operator had it');
  assert.equal(db.prepare('SELECT endDate FROM reservations').get().endDate, '2026-08-04', 'locked → dates untouched');
  assert.equal(db.prepare('SELECT COUNT(*) c FROM ical_date_drift_alerts').get().c, 1, 'a pending drift alert was recorded');
});
