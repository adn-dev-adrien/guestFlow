const { isControllerPart, forgetControllerParts } = require('./reservationsControllerParts');
const test = require('node:test');
const { FAR_YEAR } = require('./farYearFixture');
const assert = require('node:assert/strict');

// specs/reservations/edit-reservation-blocked-by-overlap.md — editing an EXISTING reservation must not be rejected
// by an availability/capacity conflict the edit didn't introduce. When the placement (property + dates +
// times) is unchanged, a pre-existing overlap is NOT re-checked (so a finance-only edit, e.g. the
// platform payment, saves). Moving the reservation INTO a conflict still validates.

const Module = require('module');

function withMocks(modules, fn) {
  const origRequire = Module.prototype.require;
  Module.prototype.require = function patched(id) {
    if (!isControllerPart(this.filename)) return origRequire.call(this, id);
    if (Object.prototype.hasOwnProperty.call(modules, id)) return modules[id];
    return origRequire.call(this, id);
  };
  try { return fn(); } finally { Module.prototype.require = origRequire; }
}

function fakeRes() {
  return {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

// `stored` = what getForUpdate returns (the reservation as persisted). `availabilityError` /
// `capacityCfg` let a test force a conflict. `captures.validateCalled` tracks whether the guard ran.
function buildController({ stored, availabilityError = null, capacity, captures }) {
  const pricingMock = {
    calculateReservationQuote() {
      return {
        totalPrice: 0, finalPrice: 100, depositAmount: 0, balanceAmount: 100,
        optionLines: [], resourceLines: [], nightlyBreakdown: [],
        depositDueDate: null, balanceDueDate: null, nights: 2, error: null,
      };
    },
  };
  const dbMock = { prepare() { return { get: () => ({}), run: () => ({ changes: 0 }), all: () => [] }; } };
  const cap = capacity || { maxGuests: 99, maxBabies: 99, singleBeds: 99, doubleBeds: 99, babyBeds: 99 };

  return withMocks({
    '../../pricing/utils/pricing': pricingMock,
    '../../pricing/utils/financeValidation': require('../domains/pricing/utils/financeValidation'),
    '../utils/occupancy': { getNightBlocksFromTimes: () => ({}), buildOccupiedDatesFromReservations: () => [] },
    '../utils/reservationHelpers': { computeNextIcalSyncLocked: () => 0, getTodayIsoDate: () => '2026-06-04' },
    '../utils/reservationAudit': { buildAuditSnapshotFromPayload: () => ({}), computeAuditChanges: () => [] },
    '../utils/bedDistribution': { suggestBedDistribution: () => null },
    '../ports/payments': Object.assign(Object.create(require('../domains/reservations/ports/payments')), { captureContribsOnFlip: () => null, clearContribsOnUnflip: () => null }),
    '../../calendar/models/establishmentClosuresModel': new Proxy({}, { get: () => () => null }),
    '../models/reservationsModel': new Proxy({}, { get: (_, k) => {
      // The stay exists: an unknown id is refused 404 first (reservations-backend-mvc rule 26, audit R44-C-L3).
      if (k === 'getRow') return (id) => ({ id: Number(id), kind: 'reservation', platform: (stored && stored.platform) || 'Airbnb' });
      if (k === 'getPropertyCapacity') return () => cap;
      if (k === 'getPropertyBeds') return () => ({ singleBeds: cap.singleBeds, doubleBeds: cap.doubleBeds, babyBeds: cap.babyBeds });
      if (k === 'getBabyBedAvailability') return () => ({ availableBabyBeds: cap.babyBeds });
      if (k === 'validateAvailability') return () => { captures.validateCalled = true; return availabilityError; };
      if (k === 'updateReservation') return (id) => { captures.updated = { id }; };
      if (k === 'addHistoryEntry') return () => null;
      if (k === 'insertNights') return () => null;
      if (k === 'replaceOptions') return () => null;
      if (k === 'getReservationNumber') return () => 'R-1';
      if (k === 'getForUpdate') return () => stored;
      if (k === 'getAuditSnapshotFromDb') return () => ({ startDate: `${FAR_YEAR}-09-10` });
      if (k === 'getPricingSnapshot') return () => ({ lockedNightlyBreakdown: [], lockedOptionLines: [], lockedResourceLines: [] });
      return () => null;
    } }),
    '../../settings/models/settingsModel': { read: () => ({}) },
    '../../catalogue/models/propertyOptionDefaultsModel': { listForProperty: () => [] },
    '../../../database': dbMock,
  }, () => {
    forgetControllerParts();
    return require('../domains/reservations/controllers/reservationsController');
  });
}

const PLACEMENT = {
  propertyId: 1, startDate: `${FAR_YEAR}-09-10`, endDate: `${FAR_YEAR}-09-12`, checkInTime: '15:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, babies: 0, singleBeds: 0, doubleBeds: 0, babyBeds: 0,
};
function body(over = {}) {
  return { clientId: 1, platform: 'Airbnb', options: [], ...PLACEMENT, ...over };
}

test('edit with unchanged placement: a pre-existing overlap does NOT block the save', () => {
  const captures = {};
  const controller = buildController({ stored: { ...PLACEMENT }, availabilityError: { error: 'Ce logement est déjà réservé pour ces dates.' }, captures });
  const res = fakeRes();
  controller.update({ params: { id: '7' }, body: body() }, res);
  assert.equal(res.statusCode, 200, 'save succeeds despite the pre-existing overlap');
  assert.ok(captures.updated, 'updateReservation was called');
  assert.notEqual(captures.validateCalled, true, 'the availability guard was skipped (placement unchanged)');
});

test('moving the reservation into a conflict IS still rejected', () => {
  const captures = {};
  const controller = buildController({ stored: { ...PLACEMENT }, availabilityError: { error: 'Ce logement est déjà réservé pour ces dates.' }, captures });
  const res = fakeRes();
  // endDate changed → placement changed → the guard runs and the conflict is enforced.
  controller.update({ params: { id: '7' }, body: body({ endDate: `${FAR_YEAR}-09-14` }) }, res);
  assert.equal(captures.validateCalled, true, 'the availability guard ran (dates changed)');
  assert.equal(res.statusCode, 409, 'the conflict is rejected');
});

test('edit with unchanged occupancy: a pre-existing capacity excess does NOT block the save', () => {
  const captures = {};
  // Property allows 0 babies but the stored reservation already has 1 (e.g. an iCal import).
  const controller = buildController({
    stored: { ...PLACEMENT, babies: 1 },
    capacity: { maxGuests: 99, maxBabies: 0, singleBeds: 99, doubleBeds: 99, babyBeds: 0 },
    captures,
  });
  const res = fakeRes();
  controller.update({ params: { id: '7' }, body: body({ babies: 1 }) }, res);
  assert.equal(res.statusCode, 200, 'finance-only edit saves despite the pre-existing capacity excess');
  assert.ok(captures.updated, 'updateReservation was called');
});

test('increasing occupancy beyond capacity IS still rejected', () => {
  const captures = {};
  const controller = buildController({
    stored: { ...PLACEMENT, babies: 0, platform: 'direct' },
    capacity: { maxGuests: 99, maxBabies: 0, singleBeds: 99, doubleBeds: 99, babyBeds: 0 },
    captures,
  });
  const res = fakeRes();
  // A direct stay: the capacity of a platform stay is never judged (specs/reservations/platform-stays-always-saveable.md rule 3).
  controller.update({ params: { id: '7' }, body: body({ babies: 1, platform: 'direct' }) }, res); // babies 0 → 1, over capacity
  assert.equal(res.statusCode, 400, 'the capacity excess introduced by the edit is rejected');
});
