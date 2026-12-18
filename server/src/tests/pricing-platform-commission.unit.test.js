const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow } = require('./testDb');

// specs/platforms/platform-commission-line.md — the platform commission is operator-entered
// (`platformCommissionAmount`, €) and only applies to a non-direct platform. The engine echoes it back
// (clamped ≥ 0, 0 on direct) and returns `platformNetReceivedAmount = total séjour − commission` (null
// when no commission). The fiche summary shows « total séjour − commission = net perçu ».

function createDb() {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Gite' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  return db;
}

const BASE = {
  propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-12', // 2 nights → finalPrice 200
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
  depositPaid: false, balancePaid: false,
};

test('platform reservation with an entered commission → echoed back + net = total séjour − commission', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, db, platform: 'airbnb', platformCommissionAmount: 35 });
  assert.equal(q.finalPrice, 200);
  assert.equal(q.totalStayPrice, 200);
  assert.equal(q.platformCommissionAmount, 35);
  assert.equal(q.platformNetReceivedAmount, 165); // 200 − 35
  db.close();
});

test('direct reservation → no commission even with a value entered', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, db, platform: 'direct', platformCommissionAmount: 35 });
  assert.equal(q.platformCommissionAmount, 0);
  assert.equal(q.platformNetReceivedAmount, null);
  db.close();
});

test('platform reservation with no commission entered → commission 0, net null (single-line total)', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, db, platform: 'airbnb', platformCommissionAmount: '' });
  assert.equal(q.platformCommissionAmount, 0);
  assert.equal(q.platformNetReceivedAmount, null);
  db.close();
});

test('negative entered commission is clamped to 0 (no commission)', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, db, platform: 'airbnb', platformCommissionAmount: -10 });
  assert.equal(q.platformCommissionAmount, 0);
  assert.equal(q.platformNetReceivedAmount, null);
  db.close();
});

test('commission with options/resources → net = full total séjour − commission', () => {
  const db = createDb();
  insertRow(db, 'options', { id: 10, title: 'Lit', priceType: 'per_stay', price: 50 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 10 });
  const q = calculateReservationQuote({
    ...BASE, db, platform: 'airbnb',
    selectedOptions: [{ optionId: 10, quantity: 1, inComplement: 0 }],
    platformCommissionAmount: 40,
  });
  assert.equal(q.totalStayPrice, 250); // 200 nights + 50 option
  assert.equal(q.platformCommissionAmount, 40);
  assert.equal(q.platformNetReceivedAmount, 210); // 250 − 40
  db.close();
});

// specs/platforms/platform-per-echeance-commission.md (2026-06-22) — the acompte/solde now store the GROSS amounts
// (what the guest pays); the commission is tracked separately and booked per échéance. The « net perçu »
// = total − commission is a separate figure, no longer the stored solde.
test('platform reservation: the solde is the gross (commission tracked separately, net perçu = total − commission)', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, db, platform: 'airbnb', platformCommissionAmount: 35 });
  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 200);                            // GROSS — no longer net of commission
  assert.equal(q.platformNetReceivedAmount, 165);                // 200 − 35 (separate figure)
  assert.equal(q.complementAmount, 0, 'the commission does NOT leak into the complement');
  db.close();
});

test('platform reservation: a forced-complement extra stays in the complement; the solde is the gross pre-arrival', () => {
  const db = createDb();
  insertRow(db, 'options', { id: 10, title: 'Lit', priceType: 'per_stay', price: 50 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 10 });
  const q = calculateReservationQuote({
    ...BASE, db, platform: 'airbnb',
    selectedOptions: [{ optionId: 10, quantity: 1, inComplement: 1 }], // extra forced to complement
    platformCommissionAmount: 40,
  });
  assert.equal(q.totalStayPrice, 250);
  assert.equal(q.complementAmount, 50, 'the extra is the complement');
  assert.equal(q.balanceAmount, 200);                            // gross pre-arrival = 250 − 50 complement
  // The gross échéances sum to the total séjour; the commission is separate.
  assert.equal(q.balanceAmount + q.complementAmount, q.totalStayPrice);
  // Net perçu = the PRE-ARRIVAL the platform settles (200) − commission (40); the 50 complement extra is
  // collected by us on arrival, never by the platform (specs/platforms/platform-payment-entry.md — écart bug fix).
  assert.equal(q.platformNetReceivedAmount, 160);                // 200 pre-arrival − 40
  db.close();
});

test('direct reservation: the balance is untouched (no commission deducted)', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, db, platform: 'direct', platformCommissionAmount: 35 });
  assert.equal(q.platformCommissionAmount, 0);
  // Conservation: nothing is removed from a direct reservation's total.
  assert.equal(q.depositAmount + q.balanceAmount + q.complementAmount, 200);
  db.close();
});
