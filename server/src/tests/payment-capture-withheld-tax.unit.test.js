// A platform booking whose tourist tax the platform withheld can be marked paid
// (specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rule 25).
//
// The fiche prices the solde as « brut − taxe retenue », but `buildReservationEngineInput` never
// selected `platformTouristTaxAmount`, so the contribution capture replayed the booking with the
// tax back in the solde and refused the flip on its conservation invariant (409). Measured on a
// copy of production on 2026-10-23: reservation 202609003 (Airbnb, 24 € withheld) and 11773
// (Gîtes de France, 19,20 €) could not be marked paid from the fiche.
// Amended 2026-11-26 (specs/platforms/platform-host-statement-and-commission-vat.md rules 1, 5): the brut is the host amount, tax out of it, and the box
// only says what the platform kept — the replay still has to carry it, and the solde is the same.

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildReservationEngineInput } = require('../domains/reservations/utils/reservationEngineInput');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { captureContribsOnFlip } = require('../domains/payments/utils/forceItemContribsCapture');
const { testDb, insertRow, property, reservation } = require('./testDb');

const GROSS = 600;
const WITHHELD = 20;

function seedDb() {
  const db = testDb();
  property(db, { id: 1, name: 'Gîte test', maxGuests: 10, defaultCheckIn: '16:00', touristTaxPerDayPerPerson: 1.20 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 300, minNights: 1 });
  // The platforms table is empty → the legacy default for a non-direct platform: it collects AND remits the
  // tax itself (the OFFERED case, the only one in which a withheld amount is read).
  reservation(db, {
    id: 1, propertyId: 1, startDate: '2027-03-08', endDate: '2027-03-10', checkInTime: '16:00', checkOutTime: '10:00',
    adults: 4, children: 0, teens: 0, babies: 0, platform: 'Airbnb', platformGrossAmount: GROSS - WITHHELD,
    platformTouristTaxAmount: WITHHELD, balanceAmount: GROSS - WITHHELD, finalPrice: GROSS - WITHHELD,
  });
  return db;
}

const row = (db) => db.prepare('SELECT * FROM reservations WHERE id = 1').get();

test('the engine input carries the tourist tax the platform withheld', () => {
  const db = seedDb();
  assert.equal(buildReservationEngineInput(db, row(db)).platformTouristTaxAmount, WITHHELD);
});

test('the replayed solde is the host amount, the box enters nothing, as on the fiche', () => {
  const db = seedDb();
  const quote = calculateReservationQuote(buildReservationEngineInput(db, row(db)));
  assert.equal(quote.balanceAmount, GROSS - WITHHELD);
});

test('marking the solde paid captures its contributions instead of refusing the flip', () => {
  const db = seedDb();
  assert.doesNotThrow(() => captureContribsOnFlip({ db, reservation: row(db), bucket: 'balance' }));
  assert.equal(row(db).accommodationSoldeContribTtc, GROSS - WITHHELD);
});
