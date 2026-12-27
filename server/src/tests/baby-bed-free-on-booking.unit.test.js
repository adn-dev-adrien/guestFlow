const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { setBabyBedFreeChannels } = require('../domains/catalogue/utils/platformNameFormat');
const { testDb, settings, property, option, reservation, insertRow } = require('./testDb');

const STAY_START = addDaysToIsoDate(todayIso(), 60);
const STAY_END = addDaysToIsoDate(STAY_START, 3);

// specs/options/baby-bed-supplement.md §3.7 rules 20-21 — a Booking.com reservation bills no cot (same
// effect as a 0 € unit price: no line), unless the stored reservation already holds a cot line, which
// then stays and follows the cot count. Every other channel, direct included, is unchanged at 5 € per cot.

// The channel is the platform setting « Lit bébé gratuit », ticked for Booking by the boot step (genericity-7): the table here holds no platform, so the set is given.
setBabyBedFreeChannels(['Booking']);

const BABY_BED_OPTION_ID = 30;

function createDb({ price = 5, propertyPrice = null } = {}) {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, { id: 1, name: 'Aventura Lodge', depositPercent: 0 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, dateRanges: JSON.stringify([{ startDate: todayIso(), endDate: addDaysToIsoDate(todayIso(), 365) }]) });
  option(db, { id: BABY_BED_OPTION_ID, title: 'Lit bébé', priceType: 'per_stay', price, autoOptionType: 'baby_bed', autoEnabled: 1 });
  option(db, { id: 20, title: 'Ménage', priceType: 'per_stay', price: 80 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: BABY_BED_OPTION_ID });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 20 });
  if (propertyPrice != null) insertRow(db, 'property_option_prices', { propertyId: 1, optionId: BABY_BED_OPTION_ID, price: propertyPrice });
  return db;
}

const BASE = {
  propertyId: 1, adults: 2, children: 0, teens: 0, babies: 1,
  checkInTime: '15:00', checkOutTime: '10:00',
  startDate: STAY_START, endDate: STAY_END, // 3 nights × 100 € = 300 €
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
};

const cotLine = (q) => q.optionLines.find((l) => Number(l.optionId) === BABY_BED_OPTION_ID);

const quote = (db, extra) => calculateReservationQuote({ ...BASE, db, babyBeds: 2, ...extra });

test('Booking, nothing stored: no cot line, the total is the nights alone (rule 20)', () => {
  const db = createDb();
  const q = quote(db, { platform: 'Booking' });
  assert.equal(cotLine(q), undefined);
  assert.equal(q.finalPrice, 300);
  db.close();
});

test('the platform is compared case-insensitively (rule 20)', () => {
  const db = createDb();
  assert.equal(cotLine(quote(db, { platform: 'booking' })), undefined);
  assert.equal(cotLine(quote(db, { platform: ' BOOKING ' })), undefined);
  assert.equal(cotLine(quote(db, { platform: 'Booking.com' })), undefined);
  db.close();
});

test('Booking with a stored reservation holding no cot line (cots added later): still free (rule 20)', () => {
  const db = createDb();
  reservation(db, { id: 1, babyBeds: 0 });
  assert.equal(cotLine(quote(db, { platform: 'Booking', bookingId: 1 })), undefined);
  db.close();
});

test('Booking with a cot line already stored: the line stays and follows the count (rule 21)', () => {
  const db = createDb();
  reservation(db, { id: 1, babyBeds: 2 });
  insertRow(db, 'reservation_options', { reservationId: 1, optionId: BABY_BED_OPTION_ID, quantity: 2, totalPrice: 10 });
  const q = quote(db, { platform: 'Booking', bookingId: 1, babyBeds: 3 });
  assert.equal(cotLine(q).quantity, 3);
  assert.equal(cotLine(q).totalPrice, 15);
  db.close();
});

test('Airbnb and direct still pay 5 € per cot', () => {
  const db = createDb();
  assert.equal(cotLine(quote(db, { platform: 'Airbnb' })).totalPrice, 10);
  assert.equal(cotLine(quote(db, { platform: 'direct' })).totalPrice, 10);
  assert.equal(cotLine(quote(db, {})).totalPrice, 10);
  db.close();
});

test('preview and save agree: the same engine input gives the same verdict, new or stored', () => {
  const db = createDb();
  reservation(db, { id: 1, babyBeds: 0 });
  const preview = quote(db, { platform: 'Booking' });
  const save = quote(db, { platform: 'Booking', bookingId: 1 });
  assert.equal(cotLine(preview), undefined);
  assert.equal(cotLine(save), undefined);
  assert.equal(preview.finalPrice, save.finalPrice);
  db.close();
});
