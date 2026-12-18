// specs/reservations/multi-property-stays.md §5 — `reservation_options.propertyId` is NULL for every line written before it (the fiche's own property), carries
// the property a composed stay sold the line on, and a stored privatization's lines without a property are read as the lead's.

const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow, option, reservation } = require('./testDb');

const bookingLinesModel = require('../domains/reservations/models/bookingLinesModel');

test('data model — the column exists after the boot migration, nullable, with no default (existing rows keep their meaning)', () => {
  process.env.DB_PATH = ':memory:';
  const db = require('../database');
  const column = db.prepare('PRAGMA table_info(reservation_options)').all().find((c) => c.name === 'propertyId');
  assert.ok(column, 'the boot migration adds the column');
  assert.equal(column.notnull, 0);
  assert.equal(column.dflt_value, null);
});

function seed() {
  const db = testDb();
  option(db, { id: 1, title: 'Ménage' });
  reservation(db, { id: 1 });
  return db;
}

test('data model — a line stored without a property reads NULL; the writer stores the property of a composed line', () => {
  const db = seed();
  bookingLinesModel.buildModel(db).insertOptions(1, [
    { optionId: 1, quantity: 1, unitPrice: 90, billedUnits: 1, priceType: 'per_stay', totalPrice: 90 },
    { optionId: 1, quantity: 1, unitPrice: 60, billedUnits: 1, priceType: 'per_stay', totalPrice: 60, propertyId: 2 },
  ]);
  const rows = db.prepare('SELECT propertyId, totalPrice FROM reservation_options WHERE reservationId = 1 ORDER BY rowid').all();
  assert.deepEqual(rows.map((r) => [r.propertyId, r.totalPrice]), [[null, 90], [2, 60]]);
});

test('data model — the stored lines come back as engine input with their property, a NULL one staying the fiche\'s own', () => {
  const db = seed();
  insertRow(db, 'reservation_options', { reservationId: 1, optionId: 1, quantity: 1, propertyId: null });
  insertRow(db, 'reservation_options', { reservationId: 1, optionId: 1, quantity: 1, propertyId: 2 });
  const rows = require('../domains/reservations/ports/stayRepository').create(db).optionRows(1);
  assert.deepEqual(rows.map((r) => r.propertyId ?? null), [null, 2]);
});
