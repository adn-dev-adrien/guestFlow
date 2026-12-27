// specs/sas/sas-cleaning-platform-price.md rules 1-3, 5 — the arrival SAS offers the cleaning at the platform's fee, the catalogue price elsewhere.

process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const model = require('../domains/reservations/models/reservationsModel');

const PROPERTY = 8811;
db.prepare("INSERT INTO properties (id, name, maxGuests, defaultCautionAmount, platformCleaningFees) VALUES (?, 'Gite', 6, 0, ?)")
  .run(PROPERTY, JSON.stringify([{ platform: 'Airbnb', cleaningNet: 80, choresNet: 22.92, net: 102.92 }, { platform: 'Estiva Bnb', cleaningNet: 0, choresNet: 20, net: 20 }]));
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (8811, 'Test', 'Sas')").run();
db.prepare("INSERT INTO platforms (name, commissionPercent) VALUES ('Airbnb', 15.5) ON CONFLICT(name) DO UPDATE SET commissionPercent = 15.5").run();
const CLEANING = 8811;
db.prepare("INSERT INTO options (id, title, price, priceType, autoOptionType) VALUES (?, 'Ménage', 80, 'per_stay', 'cleaning')").run(CLEANING);
db.prepare('INSERT OR IGNORE INTO property_options (propertyId, optionId) VALUES (?, ?)').run(PROPERTY, CLEANING);
db.prepare('DELETE FROM property_option_prices WHERE propertyId = ? AND optionId = ?').run(PROPERTY, CLEANING);

let day = 0;
function seedStay(platform) {
  day += 1;
  const start = `2097-07-${String(day).padStart(2, '0')}`;
  const end = `2097-07-${String(day + 2).padStart(2, '0')}`;
  return Number(db.prepare(`INSERT INTO reservations
      (propertyId, clientId, startDate, endDate, adults, children, teens, babies, platform, totalPrice, discountPercent, finalPrice, depositAmount, balanceAmount, kind, checkInTime, checkOutTime, complementAmount)
      VALUES (?, 8811, ?, ?, 2, 0, 0, 0, ?, 0, 0, 0, 0, 0, 'reservation', '16:00', '10:00', 0)`).run(PROPERTY, start, end, platform).lastInsertRowid);
}

test('rules 1, 3: an Airbnb stay is offered the cleaning at 122, whatever the case of its platform', () => {
  assert.equal(model.getSasUpsellOptions(seedStay('Airbnb')).cleaning.unitPrice, 122);
  assert.equal(model.getSasUpsellOptions(seedStay('airbnb')).cleaning.totalPrice, 122);
});

test('rule 2: a chores-only entry, another channel and a direct stay keep the catalogue price', () => {
  ['Estiva Bnb', 'Booking.com', 'direct'].forEach((platform) => {
    assert.equal(model.getSasUpsellOptions(seedStay(platform)).cleaning.unitPrice, 80, platform);
  });
});

test('rule 1: the commission is read now — a new rate moves the offer', () => {
  db.prepare("UPDATE platforms SET commissionPercent = 0 WHERE name = 'Airbnb'").run();
  try {
    assert.equal(model.getSasUpsellOptions(seedStay('Airbnb')).cleaning.unitPrice, 103);
  } finally {
    db.prepare("UPDATE platforms SET commissionPercent = 15.5 WHERE name = 'Airbnb'").run();
  }
});

test('rule 5: a line written at 80 keeps its price when the stay is offered the cleaning again', () => {
  const id = seedStay('Airbnb');
  db.prepare(`INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice)
    VALUES (?, ?, 1, 80, 1, 'per_stay', 80)`).run(id, CLEANING);
  assert.equal(db.prepare('SELECT totalPrice FROM reservation_options WHERE reservationId = ?').get(id).totalPrice, 80);
  assert.equal(model.getSasUpsellOptions(id).cleaning.present, true);
});

test('rule 3: the SAS page price and the departure price read the platform fee too', () => {
  const airbnb = seedStay('Airbnb');
  assert.equal(model.getStayCleaningPrice(airbnb), 122);
  assert.equal(model.getCleaningPriceForProperty(PROPERTY, 'Airbnb'), 122);
  assert.equal(model.getStayCleaningPrice(seedStay('Booking.com')), null);
  assert.equal(model.getCleaningPriceForProperty(PROPERTY, 'Booking.com'), 80);
  assert.equal(model.getCleaningPriceForProperty(PROPERTY), 80);
});
