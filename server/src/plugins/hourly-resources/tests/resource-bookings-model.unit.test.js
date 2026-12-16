const test = require('node:test');
const assert = require('node:assert/strict');
const { bookingsV2, bookingsV5 } = require('../migrations');
const Database = require('better-sqlite3');

const resourceBookingsModel = require('../bookingsModel');
const { FAR_YEAR, farDay } = require('../../../tests/farYearFixture');
const { shimReadViews } = require('../../../tests/readViewsFixture');

const DDL = `
  CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT);
  CREATE TABLE clients (id INTEGER PRIMARY KEY AUTOINCREMENT, firstName TEXT, lastName TEXT, email TEXT);
  INSERT INTO clients (id, firstName, lastName, email) VALUES (900, 'Alex', 'Passant', 'alex.passant@example.test');
  CREATE TABLE resources (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, quantity INTEGER DEFAULT 1, price REAL DEFAULT 0,
    priceType TEXT DEFAULT 'per_stay', turnoverMinutes INTEGER DEFAULT 0, minimumUsageMinutes INTEGER DEFAULT 0,
    slotDuration INTEGER DEFAULT 60, isComplex INTEGER DEFAULT 0, openTime TEXT DEFAULT '08:00',
    closeTime TEXT DEFAULT '22:00', openDays TEXT DEFAULT '[0,1,2,3,4,5,6]',
    showsPlanningCard INTEGER DEFAULT 0, hourlyEveningStart TEXT, hourlyEveningRate REAL DEFAULT 0,
    hourlyExternalDayRate REAL DEFAULT 0, hourlyExternalEveningRate REAL DEFAULT 0,
    hourlyExternalWeekendDayRate REAL, hourlyExternalWeekendEveningRate REAL
  );
  CREATE TABLE property_resource_prices (
    propertyId INTEGER NOT NULL, resourceId INTEGER NOT NULL, price REAL DEFAULT 0, freeMinutes INTEGER DEFAULT 0,
    PRIMARY KEY (propertyId, resourceId)
  );
  CREATE TABLE resource_bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT, resourceId INTEGER NOT NULL, reservationId INTEGER, clientId INTEGER,
    clientName TEXT, clientPhone TEXT, propertyId INTEGER, date TEXT, startTime TEXT, endTime TEXT,
    notes TEXT DEFAULT '', totalPrice REAL DEFAULT 0, paid INTEGER DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now')), updatedAt TEXT DEFAULT (datetime('now'))
  );
`;

// specs/resources/resource-supplements-total-server-side.md rule 2 — the total is `priceBooking(draft).total`.
function priced(model, resourceId, { startTime, endTime, propertyId, bookingId }) {
  return model.priceBooking({ resourceId, date: `${FAR_YEAR}-06-01`, startTime, endTime, propertyId, bookingId }).total;
}

// A booking tied to a reservation: the server prices it on the guest grid.
function tiedBooking(db, resourceId) {
  return Number(db.prepare(`INSERT INTO resource_bookings (resourceId, reservationId, date, startTime, endTime) VALUES (?, 7, '${FAR_YEAR}-05-01', '08:00', '09:00')`).run(resourceId).lastInsertRowid);
}

function freshModel(resourceOverrides = {}) {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(DDL);
  bookingsV2(db);
  bookingsV5(db);
  db.exec("INSERT INTO properties (id, name) VALUES (1, 'Ombre')");
  const r = {
    name: 'Spa', quantity: 1, price: 60, priceType: 'per_hour', turnoverMinutes: 0,
    minimumUsageMinutes: 0, slotDuration: 60, isComplex: 0,
    showsPlanningCard: 0, hourlyEveningStart: null, hourlyEveningRate: 0,
    hourlyExternalDayRate: 0, hourlyExternalEveningRate: 0, hourlyExternalWeekendDayRate: null, hourlyExternalWeekendEveningRate: null, ...resourceOverrides,
  };
  const info = db.prepare(`
    INSERT INTO resources (name, quantity, price, priceType, turnoverMinutes, minimumUsageMinutes, slotDuration, isComplex, showsPlanningCard, hourlyEveningStart, hourlyEveningRate, hourlyExternalDayRate, hourlyExternalEveningRate, hourlyExternalWeekendDayRate, hourlyExternalWeekendEveningRate)
    VALUES (@name, @quantity, @price, @priceType, @turnoverMinutes, @minimumUsageMinutes, @slotDuration, @isComplex, @showsPlanningCard, @hourlyEveningStart, @hourlyEveningRate, @hourlyExternalDayRate, @hourlyExternalEveningRate, @hourlyExternalWeekendDayRate, @hourlyExternalWeekendEveningRate)
  `).run(r);
  return { model: resourceBookingsModel.create(db), db, resourceId: Number(info.lastInsertRowid) };
}

test('priceBooking total: per_hour bills duration minus freeMinutes', () => {
  const { model, db, resourceId } = freshModel();
  assert.equal(priced(model, resourceId, { startTime: '10:00', endTime: '11:00' }), 60);
  db.prepare('INSERT INTO property_resource_prices (propertyId, resourceId, price, freeMinutes) VALUES (1, ?, 60, 60)').run(resourceId);
  // 90 min - 60 free = 30 billed → 30€
  assert.equal(priced(model, resourceId, { startTime: '10:00', endTime: '11:30', propertyId: 1 }), 30);
});

test('priceBooking total: per_stay returns the flat price, free returns 0', () => {
  const flat = freshModel({ priceType: 'per_stay', price: 50 });
  assert.equal(priced(flat.model, flat.resourceId, { startTime: '10:00', endTime: '12:00' }), 50);

  const free = freshModel({ priceType: 'free', price: 99 });
  assert.equal(priced(free.model, free.resourceId, { startTime: '10:00', endTime: '12:00' }), 0);
});

// specs/resources/resource-hourly-scheduling.md §3.5 — time-banded grid + external/guest rate selection.
test('priceBooking total: hourly-scheduled uses the banded grid; external vs guest rate', () => {
  const { model, db, resourceId } = freshModel({
    priceType: 'per_hour', slotDuration: 30, showsPlanningCard: 1,
    price: 30, hourlyEveningStart: '20:00', hourlyEveningRate: 50,
    hourlyExternalDayRate: 40, hourlyExternalEveningRate: 60, hourlyExternalWeekendDayRate: 40, hourlyExternalWeekendEveningRate: 60,
  });
  // Guest (tied to a reservation), 19:00–21:00 = 2×15 + 2×25 = 80.
  assert.equal(priced(model, resourceId, { startTime: '19:00', endTime: '21:00', bookingId: tiedBooking(db, resourceId) }), 80);
  // External (no reservation), 19:00–21:00 = 2×20 + 2×30 = 100.
  assert.equal(priced(model, resourceId, { startTime: '19:00', endTime: '21:00' }), 100);
});

// Amended 2026-11-27 (gift-voucher-week-weekend-and-print rules 2, 28): no fallback — an outside grid left unset sells nothing, and says so (never a 0 € price).
test('priceBooking: an unset external grid is not sold, it no longer takes the guest grid — the booking is refused with a sentence', () => {
  const { model, resourceId } = freshModel({
    priceType: 'per_hour', slotDuration: 30, showsPlanningCard: 1,
    price: 30, hourlyEveningStart: '20:00', hourlyEveningRate: 50,
  });
  const answer = model.priceBooking({ resourceId, date: farDay(-1), startTime: '19:00', endTime: '21:00' });
  assert.equal(answer.status, 409);
  assert.equal(answer.code, 'BAND_NOT_SOLD');
  assert.match(answer.error, /n’a pas de tarif extérieur pour la journée en semaine\./);
  const created = model.createBooking({ clientId: 900, resourceId, date: farDay(-1), startTime: '19:00', endTime: '21:00' });
  assert.equal(created.code, 'BAND_NOT_SOLD');
});

test('priceBooking total: non-scheduled hourly resource keeps the flat price (regression)', () => {
  const { model, resourceId } = freshModel({ priceType: 'per_hour', price: 60, showsPlanningCard: 0 });
  assert.equal(priced(model, resourceId, { startTime: '10:00', endTime: '11:00' }), 60);
});

test('createBooking: missing fields → 400', () => {
  const { model } = freshModel();
  const r = model.createBooking({ clientId: 900, resourceId: null, date: '', startTime: '', endTime: '' });
  assert.equal(r.status, 400);
});

test('createBooking: below minimum usage → 400', () => {
  const { model, resourceId } = freshModel({ priceType: 'per_hour', minimumUsageMinutes: 60 });
  const r = model.createBooking({ clientId: 900, resourceId, date: `${FAR_YEAR}-06-01`, startTime: '10:00', endTime: '10:30' });
  assert.equal(r.status, 400);
});

test('createBooking: success then overlapping slot → 409 (capacity 1)', () => {
  const { model, resourceId } = freshModel();
  const ok = model.createBooking({ clientId: 900, resourceId, date: `${FAR_YEAR}-06-01`, startTime: '10:00', endTime: '11:00' });
  assert.equal(ok.ok, true);
  const conflict = model.createBooking({ clientId: 900, resourceId, date: `${FAR_YEAR}-06-01`, startTime: '10:30', endTime: '11:30' });
  assert.equal(conflict.status, 409);
  // Non-overlapping slot is fine.
  const ok2 = model.createBooking({ clientId: 900, resourceId, date: `${FAR_YEAR}-06-01`, startTime: '11:00', endTime: '12:00' });
  assert.equal(ok2.ok, true);
});

test('update: missing booking → 404', () => {
  const { model } = freshModel();
  assert.equal(model.update(999, {}).status, 404);
});
