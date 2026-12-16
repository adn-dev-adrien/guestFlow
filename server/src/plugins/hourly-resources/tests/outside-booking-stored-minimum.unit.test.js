// specs/resources/resource-supplements-total-server-side.md rule 23 (reading 2026-12-09, loop Dec2 hourly-resources-b1) — the stored start/end pair of an outside booking is exempt
// from the minimum duration exactly as it is from « end after start »: a booking sold below a minimum the operator later raised can still be saved (notes, offered minutes,
// tariff refresh) and previewed as stored; a MOVED booking is judged by today's settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { bookingsV2, bookingsV5 } = require('../migrations');
const bookingsModel = require('../bookingsModel');
const { FAR_YEAR } = require('../../../tests/farYearFixture');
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
const DATE = `${FAR_YEAR}-06-01`;

function raised() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(DDL);
  bookingsV2(db);
  bookingsV5(db);
  const resourceId = Number(db.prepare("INSERT INTO resources (name, quantity, price, priceType, minimumUsageMinutes, slotDuration, hourlyExternalDayRate) VALUES ('Bain', 1, 30, 'per_hour', 60, 60, 30)").run().lastInsertRowid);
  const model = bookingsModel.create(db);
  const created = model.createBooking({ resourceId, date: DATE, startTime: '18:00', endTime: '19:00', clientId: 900 });
  assert.ok(created.id, JSON.stringify(created));
  db.prepare('UPDATE resources SET minimumUsageMinutes = 120 WHERE id = ?').run(resourceId);
  return { model, resourceId, id: created.id };
}

test('rule 23 — a stored booking below the raised minimum still saves its notes', () => {
  const { model, id } = raised();
  const updated = model.update(id, { notes: 'code portail' });
  assert.equal(updated.error, undefined, JSON.stringify(updated));
});

test('rule 23 — the preview of the unchanged stored slot answers its price, not the minimum', () => {
  const { model, resourceId, id } = raised();
  const preview = model.priceBooking({ resourceId, bookingId: id, date: DATE, startTime: '18:00', endTime: '19:00' });
  assert.equal(preview.error, undefined, JSON.stringify(preview));
  assert.equal(preview.total, 30);
});

test('rule 23 — offered minutes on the stored slot save', () => {
  const { model, id } = raised();
  const updated = model.update(id, { offeredMinutes: 15 });
  assert.equal(updated.error, undefined, JSON.stringify(updated));
});

test('rule 23 — a MOVED or lengthened-short booking is still judged by today\'s minimum', () => {
  const { model, resourceId, id } = raised();
  const moved = model.update(id, { startTime: '19:00', endTime: '20:00' });
  assert.equal(moved.status, 400);
  assert.match(moved.error, /Durée minimale 120 min/);
  const created = model.createBooking({ resourceId, date: DATE, startTime: '10:00', endTime: '11:00', clientId: 900 });
  assert.equal(created.status, 400);
});

// Reading 2026-12-09 (loop Dec2 round 2, hourly-resources-c2) — the stored pair means the same DAY too.
test('rule 23 — moved to another day at the same hours is judged by today\'s minimum', () => {
  const { model, resourceId, id } = raised();
  const next = `${FAR_YEAR}-06-02`;
  const preview = model.priceBooking({ resourceId, bookingId: id, date: next, startTime: '18:00', endTime: '19:00' });
  assert.equal(preview.status, 400, JSON.stringify(preview));
  const moved = model.update(id, { date: next });
  assert.equal(moved.status, 400);
  assert.match(moved.error, /Durée minimale 120 min/);
});
