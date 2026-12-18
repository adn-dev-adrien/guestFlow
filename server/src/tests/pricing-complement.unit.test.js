const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow, settings, property } = require('./testDb');

// Complément à percevoir: the engine surfaces the gap that appears when the deposit + balance are
// frozen-paid and the stay total has since grown. Auto-derived while unpaid; frozen once paid.

function createDb({ totalStayPriceOverride } = {}) {
  const db = testDb();
  settings(db, { vatRate: 10 });
  // Property pays 100 €/night × 2 nights = 200 TTC by default; tests can override via the totalStayPriceOverride.
  property(db, { id: 1, name: 'Tente' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: totalStayPriceOverride ? totalStayPriceOverride / 2 : 100, minNights: 1 });
  return db;
}

const BASE_INPUTS = {
  propertyId: 1,
  startDate: '2026-07-10',
  endDate: '2026-07-12', // 2 nights → accommodation 200 TTC
  checkInTime: '15:00',
  checkOutTime: '10:00',
  adults: 2,
  children: 0,
  teens: 0,
  selectedOptions: [],
  customOptions: [],
  selectedResources: [],
  discountPercent: 0,
  customPrice: '',
};

test('complement = 0 when neither deposit nor balance is paid (defaults)', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, depositPaid: false, balancePaid: false });
  assert.equal(q.complementAmount, 0);
  // Sanity: deposit + balance = totalStayPrice automatically.
  assert.equal(q.depositAmount + q.balanceAmount, q.totalStayPrice);
  db.close();
});

test('complement = 0 when only the deposit is paid (engine recomputes the balance from the new total)', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE_INPUTS, db,
    depositPaid: true, balancePaid: false,
    depositAmount: 60, // frozen at 60; balance auto-recomputed to totalStayPrice − 60
  });
  assert.equal(q.complementAmount, 0);
  assert.equal(q.depositAmount, 60);
  assert.equal(q.depositAmount + q.balanceAmount, q.totalStayPrice);
  db.close();
});

test('complement = max(0, totalStayPrice − deposit − balance) when BOTH are paid and the total has grown', () => {
  const db = createDb(); // totalStayPrice = 200
  const q = calculateReservationQuote({
    ...BASE_INPUTS, db,
    depositPaid: true, balancePaid: true,
    depositAmount: 30,   // both stored from an earlier 100 € total
    balanceAmount: 70,
  });
  assert.equal(q.depositAmount, 30);
  assert.equal(q.balanceAmount, 70);
  assert.equal(q.complementAmount, 100); // 200 (current total) − 100 (stored paid) = 100 to bill
  db.close();
});

test('complement is zero when frozen deposit + balance already cover the total', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE_INPUTS, db,
    depositPaid: true, balancePaid: true,
    depositAmount: 60, balanceAmount: 140, // sum = 200 = totalStayPrice
  });
  assert.equal(q.complementAmount, 0);
  db.close();
});

test('complement is frozen once complementPaid = true (mirrors deposit/balance)', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE_INPUTS, db,
    depositPaid: true, balancePaid: true, complementPaid: true,
    depositAmount: 30, balanceAmount: 70,
    complementAmount: 50, // user paid 50 even though current gap is 100 — frozen at 50.
  });
  assert.equal(q.complementAmount, 50);
  db.close();
});

test('complement is never negative — a total drop after payment does NOT erode received amounts', () => {
  const db = createDb({ totalStayPriceOverride: 100 }); // total dropped to 100
  const q = calculateReservationQuote({
    ...BASE_INPUTS, db,
    depositPaid: true, balancePaid: true,
    depositAmount: 60, balanceAmount: 140, // overpaid: total now 100 but we collected 200
  });
  assert.equal(q.complementAmount, 0); // no negative complement
  db.close();
});

test('the 3 encaissement amounts sum back to the total stay price (deposit + balance + complement)', () => {
  const db = createDb(); // total 200
  const q = calculateReservationQuote({
    ...BASE_INPUTS, db,
    depositPaid: true, balancePaid: true,
    depositAmount: 30, balanceAmount: 70,
  });
  const sum = q.depositAmount + q.balanceAmount + q.complementAmount;
  assert.equal(sum, q.totalStayPrice);
  db.close();
});

// specs/sas/force-extras-complement-on-platform.md — prod regression fix (2026-06-08): on a non-direct
// platform reservation (incl. iCal imports), an option whose payload carries NO inComplement flag
// (the UI hides the toggle) must STILL be forced into the Complément bucket by the engine — so
// complementAmount reflects it and it never leaks into the deposit/balance split.
test('platform reservation: an option with no inComplement flag is forced into the complément', () => {
  const db = createDb();
  db.prepare("INSERT INTO options (id, title, priceType, price) VALUES (1, 'Ménage', 'per_stay', 50)").run();
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, 1)').run();
  const q = calculateReservationQuote({
    ...BASE_INPUTS, db,
    platform: 'airbnb', // non-direct → force extras to complément
    selectedOptions: [{ optionId: 1, quantity: 1 }], // NO inComplement flag (hidden on platform)
    depositPaid: false, balancePaid: false,
  });
  const optionLine = q.optionLines.find((l) => Number(l.optionId) === 1);
  assert.equal(optionLine.inComplement, 1, 'option forced into complément by the engine');
  assert.equal(q.complementAmount, 50, 'complementAmount includes the forced option');
  // The option price must NOT inflate the deposit/balance split (platform deposit = 0).
  assert.equal(q.depositAmount, 0, 'non-direct platform → no deposit');
  assert.equal(q.balanceAmount, q.totalPrice, 'balance = accommodation only, option excluded');
});

test('direct reservation: an option stays out of the complément unless explicitly flagged', () => {
  const db = createDb();
  db.prepare("INSERT INTO options (id, title, priceType, price) VALUES (1, 'Ménage', 'per_stay', 50)").run();
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, 1)').run();
  const q = calculateReservationQuote({
    ...BASE_INPUTS, db,
    platform: 'direct',
    selectedOptions: [{ optionId: 1, quantity: 1 }],
    depositPaid: false, balancePaid: false,
  });
  const optionLine = q.optionLines.find((l) => Number(l.optionId) === 1);
  assert.equal(optionLine.inComplement, 0, 'direct → not forced');
  assert.equal(q.complementAmount, 0);
});
