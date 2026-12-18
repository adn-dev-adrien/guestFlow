const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow } = require('./testDb');

// specs/platforms/platform-payout-due-date.md §3.1 — end-to-end through the engine: on a NON-direct booking the
// solde is the platform's payout and falls `payoutDueDays` AFTER the departure, instead of the
// guest-facing `arrival − balanceDaysBefore`. Own channels (direct, Lodgify) are unchanged.

function createDb() {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10, directDepositEnabled: 1 }); // the hand table lacked the switch (read as on); the real default is 0
  insertRow(db, 'properties', { depositEnabled: 1, id: 1, name: 'Gite' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  return db;
}

// A stay booked well ahead, so the guest-facing rule (arrival − 30) and the payout rule
// (departure + N) land on visibly different dates.
const BASE = {
  propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-12',
  bookingDate: '2026-03-01',
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
  depositPaid: false, balancePaid: false,
};

// specs/platforms/platform-payout-due-date.md rules 4 + 5 — le solde bascule après le départ ; l'ACOMPTE, lui,
// n'est pas touché par cette règle et garde son propre calendrier (ici : une plateforme n'en prend pas).
// Lodgify counted as a direct sale, as productisation_v1 sets it on Solio (specs/plugins/plugins-phase-p-productisation.md rule 19).
require('../domains/catalogue/utils/platformNameFormat').setDirectChannels(['lodgify']);

test('a platform booking owes its solde after the departure, not a month before the arrival', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, db, platform: 'Airbnb' });
  assert.equal(q.balanceDueDate, '2026-07-22', 'departure + the default 10 days');
  assert.equal(q.depositDueDate, null, 'a platform takes no acompte by default');
  assert.equal(q.balanceAmount, 200, 'the whole stay rides the solde');
  db.close();
});

test('the platform’s own delay drives the deadline', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, db, platform: 'Booking', platformPayoutDueDays: 45 });
  assert.equal(q.balanceDueDate, '2026-08-26');
  db.close();
});

test('own channels keep the guest-facing schedule (rule 2)', () => {
  const db = createDb();
  for (const platform of ['direct', 'Lodgify']) {
    const q = calculateReservationQuote({ ...BASE, db, platform, platformPayoutDueDays: 45 });
    assert.equal(q.balanceDueDate, '2026-06-10', `${platform}: arrival − 30, payout delay ignored`);
  }
  db.close();
});

test('the deadline follows the departure when the stay moves (rule 8)', () => {
  const db = createDb();
  const moved = calculateReservationQuote({ ...BASE, db, platform: 'Airbnb', startDate: '2026-07-10', endDate: '2026-07-18' });
  assert.equal(moved.balanceDueDate, '2026-07-28');
  db.close();
});

test('a devis is never put on the payout schedule (rule 3)', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, db, platform: 'Airbnb', kind: 'devis', validUntil: '2026-04-01',
  });
  assert.equal(q.balanceDueDate, '2026-06-10', 'a quote owes its solde on the guest-facing schedule');
  db.close();
});

// specs/platforms/platform-payout-due-date.md rule 11
test('nothing left to collect → no deadline at all', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, db, platform: 'Airbnb', customPrice: 0 });
  assert.equal(q.balanceAmount, 0);
  assert.equal(q.balanceDueDate, null);
  db.close();
});
