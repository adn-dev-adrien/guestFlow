// specs/payments/quote-full-or-installments.md rule 4 — the single payment already stored on a direct stay is the promise of the arrival it was stored with:
// a stay whose arrival moved falls back to the rule (the booking day). Fictional dates.
const test = require('node:test');
const assert = require('node:assert/strict');
const { planSchedule } = require('../domains/pricing/utils/pricing/schedule');

// date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
const BOOKING = '2027-01-04';
const STORED_DUE = '2027-02-01'; // date-literal-ok: pure date arithmetic
const input = (policy = {}) => ({
  totals: {
    finalPrice: 1000, totalStayPrice: 1040, touristTaxTotal: 40, touristTaxAddedGuestsAmount: 0, touristTaxInComplement: false,
    isTouristTaxCollectedOnArrival: false, forcedItemsTotal: 0, complementForcedItemsTotal: 0, platformGrossPin: null,
  },
  policy: {
    settings: { depositPercent: 30, depositEnabled: 1, depositDueDays: 7, balanceDaysBefore: 30, directDepositEnabled: 0 },
    channel: { platformSale: false, ownChannel: true, namedChannel: false },
    platform: 'direct', platformTakesDeposit: false, quoteKind: 'reservation', devisPromise: null, validUntil: null,
    bookingDate: BOOKING, startDate: '2027-04-10', endDate: '2027-04-14', bookingId: 22300, depositDisabled: false, // date-literal-ok: pure date arithmetic
    existingBalanceDueDate: STORED_DUE, today: '2027-01-04', // date-literal-ok: pure date arithmetic
    ...policy,
  },
  planLines: {
    midStayExtras: { lines: [], byKey: {} }, midStayTotal: 0, midStayUnforced: 0, midStaySettledTotal: 0,
    midStayRemainingTotal: 0, midStaySettledNotes: [], endOfStaySasAmount: 0, endOfStaySasAmountAuto: null,
  },
  overrides: { depositAmountOverride: null, complementAmountOverride: null },
  receipts: {
    depositPaid: 0, balancePaid: 0, complementPaid: 0, depositAmount: null, balanceAmount: 0, complementAmount: 0,
    existingDepositDueDate: null, paidSoldeCaptured: false, endOfStayComplementSettled: false,
  },
  ledger: { splitReceived: null, installmentPlan: null },
});

test('rule 4 — the arrival unchanged since the row was stored: the stored date stays', () => {
  assert.equal(planSchedule(input({ existingStartDate: '2027-04-10' })).balanceDueDate, STORED_DUE); // date-literal-ok: pure date arithmetic
  assert.equal(planSchedule(input()).balanceDueDate, STORED_DUE, 'no stored arrival known: the stored date stays');
});

test('rule 4 — the arrival moved since the row was stored: the rule gives the date again (the booking day)', () => {
  assert.equal(planSchedule(input({ existingStartDate: '2027-03-20' })).balanceDueDate, BOOKING); // date-literal-ok: pure date arithmetic
});
