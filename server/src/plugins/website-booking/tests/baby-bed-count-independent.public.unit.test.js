require('./isolatedDb');
const test = require('node:test');
const assert = require('node:assert/strict');

// date-literal-ok: the clock is pinned to 2026-01-01 in this file; the stay sits after it
require('../../../domains/reservations/utils/reservationHelpers').getTodayIsoDate = () => '2026-01-01';
const Module = require('module');
const { validateStayInput } = require('../publicInputValidation');
const { toPublicResource } = require('../../../domains/catalogue/utils/publicCatalogProjection');

// specs/options/baby-bed-count-independent.md §7 items 4-5 (rules 6, 7) — the public API no longer ties the cots to the babies: the
// validation keeps what the visitor asked (zero on a party with no baby and no child), the quote answers the free cots and clamps to them.

// date-literal-ok: the clock is pinned to 2026-01-01 in this file; the stay sits after it
const STAY = { propertyId: 1, startDate: '2026-09-10', endDate: '2026-09-17', adults: 2 };
// date-literal-ok: the clock is pinned to 2026-01-01 in this file; the stay sits after it
const TODAY = '2026-01-01';

test('rule 7 — babyBeds above the babies is kept; a party with no baby and no child is zero', () => {
  assert.equal(validateStayInput({ ...STAY, babies: 1, babyBeds: 2 }, { todayIso: TODAY }).value.babyBeds, 2);
  assert.equal(validateStayInput({ ...STAY, children: 1, babyBeds: 1 }, { todayIso: TODAY }).value.babyBeds, 1);
  assert.equal(validateStayInput({ ...STAY, babyBeds: 2 }, { todayIso: TODAY }).value.babyBeds, 0);
});

test('rule 6 — the cot resource carries its stock, and no other resource does', () => {
  assert.equal(toPublicResource({ id: 1, name: 'Lit bébé', quantity: 3, priceType: 'per_stay', price: 0 }, 'fr').stock, 3);
  assert.equal('stock' in toPublicResource({ id: 2, name: 'Vélo', quantity: 3, priceType: 'per_stay', price: 5 }, 'fr'), false);
});

function withMocks(modules, fn) {
  const origRequire = Module.prototype.require;
  Module.prototype.require = function patched(id) {
    if (Object.prototype.hasOwnProperty.call(modules, id)) return modules[id];
    return origRequire.call(this, id);
  };
  try { return fn(); } finally { Module.prototype.require = origRequire; }
}

function quoteController(captures, available) {
  return withMocks({
    '../../database': { prepare: () => ({ get: () => ({ maxBabies: 2 }) }) },
    '../../domains/pricing/utils/pricing': {
      calculateReservationQuote: (input) => {
        captures.engineInput = input;
        return {
          property: { id: 1, maxGuests: 4, maxBabies: 2 }, nights: 7, persons: 2, requiredMinNights: 1, minNightsBreached: false,
          // date-literal-ok: the clock is pinned to 2026-01-01 in this file; the stay sits after it
          nightlyBreakdown: [{ date: '2026-09-10', price: 100 }], totalPrice: 700, extraGuestSurcharge: 0, optionLines: [], optionsTotal: 0,
          touristTaxTotal: 0, touristTaxLabel: null, touristTaxCollectedOnArrival: false, finalPrice: 700, depositAmount: 0, depositDueDate: null,
          balanceAmount: 700, balanceDueDate: null, complementAmount: 0, error: null,
        };
      },
    },
    '../../domains/catalogue/models/optionsModel': { listForProperty: () => [], getCancellationInsurance: () => null },
    '../../domains/catalogue/models/resourcesModel': { list: () => [], getBabyBedAvailability: () => ({ available }) },
    '../../domains/catalogue/models/propertyOptionDefaultsModel': { listForProperty: () => [] },
    './publicCatalogController': { computeBlockedDates: () => [], rangeHasBlockedNight: () => false },
  }, () => {
    const m = '../controllers/publicQuoteController';
    delete require.cache[require.resolve(m)];
    return require(m);
  });
}

const fakeRes = () => ({
  statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; },
});

test('rules 6-7 — the quote answers the free cots and clamps the request to them', async () => {
  const captures = {};
  const res = fakeRes();
  await quoteController(captures, 2).quote({ body: { ...STAY, babies: 1, babyBeds: 5 } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.babyBeds, { available: 2 });
  assert.equal(captures.engineInput.babyBeds, 2, 'clamped to the free cots, not refused');
});

test('rule 7 — within the free cots, the count the visitor chose reaches the engine', async () => {
  const captures = {};
  const res = fakeRes();
  await quoteController(captures, 3).quote({ body: { ...STAY, babies: 1, babyBeds: 2 } }, res);
  assert.equal(captures.engineInput.babyBeds, 2);
});
