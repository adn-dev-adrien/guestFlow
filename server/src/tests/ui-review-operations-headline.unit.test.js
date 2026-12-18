// specs/design-system/ui-review-2026-10-19-operations.md rule 10 — the headline figure of a quote, what the fiche's
// sticky total bar prints below 1200 px (decision 6 of the UI/UX review).
const test = require('node:test');
const assert = require('node:assert/strict');

const { quoteHeadline, stayGross } = require('../domains/pricing/utils/quoteHeadline');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { testDb, insertRow, settings, property } = require('./testDb');

test('rule 10 — a platform stay leads with « Vous percevez », the guest-paid total second', () => {
  const h = quoteHeadline({
    finalPrice: 959.39, touristTaxOriginalTotal: 28, touristTaxTotal: 28, sejourNetTotal: 829.42,
  }, { isPlatform: true });
  assert.deepEqual(h, {
    label: 'Vous percevez', amount: 829.42, secondary: { label: 'Total du séjour', amount: 987.39 },
  });
});

test('rule 10 — a direct stay leads with « Total du séjour » and no second figure', () => {
  const h = quoteHeadline({ finalPrice: 500, touristTaxOriginalTotal: 12, touristTaxTotal: 12, sejourNetTotal: 512 }, { isPlatform: false });
  assert.deepEqual(h, { label: 'Total du séjour', amount: 512, secondary: null });
});

test('rule 10 — a refund, a reduction or a tip makes a direct stay name « Total perçu »', () => {
  for (const extra of [{ refundsTotal: 40 }, { arrivalPaymentReduction: 10 }, { arrivalPaymentTip: 5 }]) {
    const h = quoteHeadline({ finalPrice: 500, touristTaxOriginalTotal: 0, sejourNetTotal: 460, ...extra }, { isPlatform: false });
    assert.equal(h.label, 'Total du séjour');
    assert.deepEqual(h.secondary, { label: 'Total perçu', amount: 460 });
  }
});

test('rule 10 — direct with commission (Lodgify counted as direct): « Total perçu » shows the net', () => {
  const h = quoteHeadline({ finalPrice: 243.55, touristTaxOriginalTotal: 0, sejourNetTotal: 237.21 }, { isPlatform: false });
  assert.equal(h.amount, 243.55);
  assert.deepEqual(h.secondary, { label: 'Total perçu', amount: 237.21 });
});

test('rule 10 — over-collected: money received above the stay shows as « Total perçu »', () => {
  const h = quoteHeadline({ finalPrice: 300, touristTaxOriginalTotal: 0, sejourNetTotal: 320 }, { isPlatform: false });
  assert.deepEqual(h.secondary, { label: 'Total perçu', amount: 320 });
  // Under a cent: no second figure.
  assert.equal(quoteHeadline({ finalPrice: 300, sejourNetTotal: 300.004 }, { isPlatform: false }).secondary, null);
});

test('rule 10 — the gross is the summary\'s first line: withheld tax wins, only the SAS half of the end-of-stay', () => {
  assert.equal(stayGross({ finalPrice: 100, touristTaxOriginalTotal: 8, platformTouristTaxWithheld: 6 }), 106);
  assert.equal(stayGross({ finalPrice: 100, touristTaxOriginalTotal: 0, endOfStayComplementTotal: 50, midStayRemainingTotal: 20 }), 130);
  assert.equal(stayGross({ finalPrice: 100, touristTaxOriginalTotal: 0, endOfStayComplementTotal: 10, midStayRemainingTotal: 20 }), 100);
});

function createDb() {
  const db = testDb();
  settings(db, { vatRate: 10 });
  // the old hand-built columns read as these defaults; the real table's differ, so the test's own are written out
  property(db, {
    id: 1, name: 'Tente', depositPercent: 30, balanceDaysBefore: 7, defaultCheckIn: '15:00', defaultCheckOut: '10:00', touristTaxPerDayPerPerson: 0,
    touristTaxMode: 'none', touristTaxPercentage: 0, touristTaxDepartmentPercentage: 0, touristTaxFixedAmount: 0,
    basePriceIncludedGuests: 0, extraGuestPrice: 0, depositEnabled: 1,
  });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  return db;
}

const INPUTS = {
  propertyId: 1, startDate: '2026-09-15', endDate: '2026-09-17', checkInTime: '15:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, babies: 0, selectedOptions: [], customOptions: [], selectedResources: [],
  discountPercent: 0, customPrice: '', depositPaid: false, balancePaid: false,
};

test('rule 10 — every quote carries its headline: the net for a platform, the gross for direct', () => {
  const db = createDb();
  const direct = calculateReservationQuote({ ...INPUTS, db, platform: 'direct' });
  assert.equal(direct.headline.label, 'Total du séjour');
  assert.equal(direct.headline.amount, 200);
  const booking = calculateReservationQuote({ ...INPUTS, db, platform: 'Booking', platformCommissionAmount: 30 });
  assert.equal(booking.headline.label, 'Vous percevez');
  assert.equal(booking.headline.amount, booking.sejourNetTotal);
  assert.equal(booking.headline.amount, 170);
  assert.deepEqual(booking.headline.secondary, { label: 'Total du séjour', amount: 200 });
  db.close();
});
