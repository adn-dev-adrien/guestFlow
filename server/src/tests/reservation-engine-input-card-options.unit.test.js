// The stored moments ride with the engine input (specs/options/unscheduled-card-option.md rule 10).
//
// `buildReservationEngineInput` is « the one way to re-price a booking exactly as its fiche does » —
// the finance page, the per-bucket contribution capture and the Neat runner all replay through it.
// It never selected `cardOccurrences`, so every planning-card line vanished from those replays,
// scheduled or not. Measured on a copy of production before the fix: 635 € of option lines missing
// across 13 bookings, and a tourist-tax declaration 9,74 € above what the fiches themselves say —
// the taxable base grows as the services drop out of it.

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildReservationEngineInput } = require('../domains/reservations/utils/reservationEngineInput');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { shimReadViews } = require('./readViewsFixture');
const { testDb, insertRow, property, option, reservation } = require('./testDb');
const { dropReadViews } = require('../db/readViews');

function seedDb() {
  const db = testDb();
  // the old hand-built columns read as these defaults; the real table's differ, so the test's own are written out
  property(db, {
    id: 1, name: 'Gîte test', maxGuests: 10, depositPercent: 30, balanceDaysBefore: 7, defaultCheckIn: '16:00', defaultCheckOut: '10:00',
    touristTaxPerDayPerPerson: 1.10, touristTaxMode: 'per_day_per_person', touristTaxPercentage: 0, touristTaxDepartmentPercentage: 0,
    touristTaxFixedAmount: 0, basePriceIncludedGuests: 0, extraGuestPrice: 0, depositEnabled: 1,
  });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  option(db, { id: 6, title: 'Petit déjeuner', priceType: 'per_person_per_night', price: 8, showsPlanningCard: 1, autoOptionType: 'breakfast' });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 6 });
  reservation(db, {
    id: 1, propertyId: 1, startDate: '2027-03-08', endDate: '2027-03-11', checkInTime: '16:00', checkOutTime: '10:00',
    adults: 2, children: 0, teens: 0, babies: 0, finalPrice: 348,
  });
  return db;
}

const MORNINGS = JSON.stringify([
  { date: '2027-03-09', time: '09:00' },
  { date: '2027-03-10', time: '09:00' },
  { date: '2027-03-11', time: '09:00' },
]);

function addBreakfast(db, { cardOccurrences, quantity, billedUnits, cardPersons = null }) {
  insertRow(db, 'reservation_options', {
    reservationId: 1, optionId: 6, quantity, unitPrice: 8, billedUnits, priceType: 'per_person_per_night', totalPrice: billedUnits * 8, cardOccurrences, cardPersons,
  });
}

const replay = (db) => calculateReservationQuote(
  buildReservationEngineInput(db, db.prepare('SELECT * FROM reservations WHERE id = 1').get()),
);

test('a SCHEDULED card option survives the replay with its own amount', () => {
  const db = seedDb();
  addBreakfast(db, { cardOccurrences: MORNINGS, quantity: 3, billedUnits: 6 });
  const q = replay(db);
  const line = q.optionLines.find((l) => Number(l.optionId) === 6);
  assert.ok(line, 'this is the line that used to vanish from every replay');
  assert.deepEqual(line.cardOccurrences.map((o) => o.date), ['2027-03-09', '2027-03-10', '2027-03-11']);
  assert.equal(line.billedUnits, 6);
  assert.equal(line.totalPrice, 48);
  assert.equal(q.finalPrice, 348, 'the replay reproduces the stored total');
  db.close();
});

test('the taxable base of the replay is the fiche\'s, not one inflated by the missing service', () => {
  // Where production was actually bitten (« Suivi taxe de séjour », 9,74 € over-declared across 7
  // stays): a platform booking pins `finalPrice` on the gross the guest paid, so the accommodation
  // absorbs whatever the lines do not account for. A card option that falls out of the quote does
  // not lower the total — it enlarges the accommodation, and the tax is a share of it
  // (`percentage_accommodation`, L'Estiva's mode). On reservation 22226 the page declared 4,86 €
  // where the fiche says 1,56 €.
  const db = seedDb();
  db.prepare("UPDATE properties SET touristTaxMode = 'percentage_accommodation', touristTaxPercentage = 5 WHERE id = 1").run();
  db.prepare("UPDATE reservations SET platform = 'Abracadaroom', platformGrossAmount = 348 WHERE id = 1").run();
  addBreakfast(db, { cardOccurrences: MORNINGS, quantity: 3, billedUnits: 6 });
  const withLine = replay(db).touristTaxBaseHt;
  // What the declaration page replayed before the fix: the card line simply absent.
  db.prepare('DELETE FROM reservation_options WHERE reservationId = 1').run();
  const withoutLine = replay(db).touristTaxBaseHt;
  assert.ok(withoutLine > withLine,
    `losing the 48 € service inflated the taxable base (${withoutLine} € instead of ${withLine} €)`);
  db.close();
});

test('the served covers ride along too', () => {
  const db = seedDb();
  addBreakfast(db, { cardOccurrences: MORNINGS, quantity: 3, billedUnits: 3, cardPersons: 1 });
  const line = replay(db).optionLines.find((l) => Number(l.optionId) === 6);
  assert.equal(line.billedUnits, 3, '3 mornings × 1 cover — the party would have billed 6');
  assert.equal(line.cardPersons, 1);
  db.close();
});

test('an UNSCHEDULED card option replays on the portions it was sold at', () => {
  const db = seedDb();
  addBreakfast(db, { cardOccurrences: null, quantity: 6, billedUnits: 6 });
  const q = replay(db);
  const line = q.optionLines.find((l) => Number(l.optionId) === 6);
  assert.equal(line.toBeScheduled, true);
  assert.equal(line.totalPrice, 48);
  assert.equal(q.finalPrice, 348);
  db.close();
});

test('a schema without the two columns still builds an input', () => {
  // legacy schema: minimal test schemas predate `cardOccurrences` / `cardPersons`; the SELECT must not fail on them.
  const db = seedDb();
  dropReadViews(db);
  db.exec(`
    CREATE TABLE ro_min (lineId INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, optionId INTEGER, quantity REAL, unitPrice REAL,
      billedUnits REAL, priceType TEXT, totalPrice REAL, offered INTEGER DEFAULT 0, inComplement INTEGER DEFAULT 0,
      acompteContribTtc REAL, soldeContribTtc REAL);
    DROP TABLE reservation_options;
    ALTER TABLE ro_min RENAME TO reservation_options;
  `);
  shimReadViews(db);
  db.prepare(`INSERT INTO reservation_options
    (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice)
    VALUES (1, 6, 6, 8, 6, 'per_person_per_night', 48)`).run();
  const input = buildReservationEngineInput(db, db.prepare('SELECT * FROM reservations WHERE id = 1').get());
  assert.equal(input.selectedOptions[0].cardOccurrences, undefined);
  assert.equal(calculateReservationQuote(input).finalPrice, 348);
  db.close();
});
