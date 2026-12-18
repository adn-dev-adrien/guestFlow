const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { testDb, settings, property, insertRow } = require('./testDb');

// accounting-platform-commission-and-no-deposit.md §3.3 + §7.1.
// The pricing engine enforces depositAmount = 0 on non-direct platforms; the whole
// pre-arrival amount lands on the balance. Direct bookings keep the regular split.

function createDb() {
  const db = testDb();
  settings(db, { vatRate: 10, directDepositEnabled: 1 }); // the hand-built table had no such column: the engine read it as enabled
  // depositEnabled: the hand-built table had no such column, so the engine read the deposit as enabled.
  property(db, { id: 1, name: 'Tente', depositEnabled: 1, depositPercent: 30, touristTaxMode: 'none', defaultCheckIn: '15:00' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  return db;
}

const BASE_INPUTS = {
  propertyId: 1, startDate: '2026-09-15', endDate: '2026-09-17',
  checkInTime: '15:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [],
  discountPercent: 0, customPrice: '',
  depositPaid: false, balancePaid: false,
};

test('Direct booking → standard 30 / 70 deposit/balance split (unchanged)', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'direct' });
  assert.equal(q.finalPrice, 200);
  assert.equal(q.depositAmount, 60);
  assert.equal(q.balanceAmount, 140);
  db.close();
});

test('Non-direct platform → depositAmount = 0, balance = full pre-arrival amount', () => {
  const db = createDb();
  for (const platform of ['airbnb', 'Booking', 'Gîtes de France']) {
    const q = calculateReservationQuote({ ...BASE_INPUTS, db, platform });
    assert.equal(q.depositAmount, 0, `depositAmount should be 0 on '${platform}'`);
    assert.equal(q.balanceAmount, 200, `balanceAmount should equal preArrival on '${platform}'`);
  }
  db.close();
});

test('Platform rule wins even when caller passes depositPaid + depositAmount (legacy form payload)', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE_INPUTS,
    db,
    platform: 'Airbnb',
    depositPaid: true,
    depositAmount: 60,
  });
  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 200);
  db.close();
});

test("'direct' is case-insensitive — 'Direct' / 'DIRECT' all get the standard split", () => {
  const db = createDb();
  for (const platform of ['direct', 'Direct', 'DIRECT']) {
    const q = calculateReservationQuote({ ...BASE_INPUTS, db, platform });
    assert.equal(q.depositAmount, 60, `'${platform}' should split deposit`);
  }
  db.close();
});
