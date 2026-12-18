const test = require('node:test');
const assert = require('node:assert/strict');

const { resolveChangeover, checkChangeover } = require('../domains/pricing/utils/changeover');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, settings, property, insertRow } = require('./testDb');

// specs/pricing/tariff-recipes.md §3.4 rules 21-24 — arrival resolved on the FIRST night, departure on
// the LAST night; per-range override wins over the season default; unrestricted by default; the quote
// exposes the breach beside the min-nights fields. (2026-08-15 is a samedi.)

const SAT = 6; const SUN = 0; const WED = 3;

const rule = (over = {}) => ({
  id: 1, pricePerNight: 100, pricingMode: 'fixed',
  dateRanges: JSON.stringify([{ startDate: '2026-08-01', endDate: '2026-08-31' }]),
  changeoverArrival: null, changeoverDeparture: null, ...over,
});

test('unrestricted by default: no rule constraint → never breached', () => {
  const out = checkChangeover([rule()], '2026-08-12', '2026-08-14');
  assert.equal(out.breached, false);
  assert.equal(out.requiredArrivalWeekday, null);
  assert.equal(out.requiredDepartureWeekday, null);
});

test('Saturday-to-Saturday: a Saturday week passes, a Wednesday arrival breaches', () => {
  const rules = [rule({ changeoverArrival: SAT, changeoverDeparture: SAT })];
  const ok = checkChangeover(rules, '2026-08-15', '2026-08-22'); // sam → sam
  assert.equal(ok.breached, false);
  const bad = checkChangeover(rules, '2026-08-12', '2026-08-19'); // mer → mer
  assert.equal(bad.breached, true);
  assert.equal(bad.arrivalBreached, true);
  assert.equal(bad.departureBreached, true);
  assert.equal(bad.requiredArrivalDayLabel, 'samedi');
});

test('departure weekday applies to the CHECKOUT date, resolved on the last night', () => {
  const rules = [rule({ changeoverDeparture: SUN })];
  // 2026-08-15 (sam) → 2026-08-16 (dim): last night sam 15, checkout dimanche → OK.
  assert.equal(checkChangeover(rules, '2026-08-15', '2026-08-16').breached, false);
  // checkout samedi → breach.
  assert.equal(checkChangeover(rules, '2026-08-14', '2026-08-15').departureBreached, true);
});

test('a stay spanning two seasons takes the arrival rule from the first, the departure from the last', () => {
  const rules = [
    { id: 1, pricePerNight: 100, dateRanges: JSON.stringify([{ startDate: '2026-08-01', endDate: '2026-08-15' }]), changeoverArrival: SAT, changeoverDeparture: SAT },
    { id: 2, pricePerNight: 120, dateRanges: JSON.stringify([{ startDate: '2026-08-16', endDate: '2026-08-31' }]), changeoverArrival: WED, changeoverDeparture: WED },
  ];
  // Arrive sam 15/08 (season 1 wants samedi ✓), leave mer 19/08 (last night 18/08 in season 2, wants mercredi ✓).
  const out = checkChangeover(rules, '2026-08-15', '2026-08-19');
  assert.equal(out.breached, false);
  assert.equal(out.requiredArrivalWeekday, SAT);
  assert.equal(out.requiredDepartureWeekday, WED);
});

test('per-range override wins over the season default, blank inherits', () => {
  const rules = [{
    id: 1, pricePerNight: 100, changeoverArrival: SAT,
    dateRanges: JSON.stringify([
      { startDate: '2026-08-01', endDate: '2026-08-15', changeoverArrival: WED },
      { startDate: '2026-08-16', endDate: '2026-08-31' },
    ]),
  }];
  assert.equal(resolveChangeover(rules, '2026-08-12', '2026-08-14').requiredArrivalWeekday, WED); // override
  assert.equal(resolveChangeover(rules, '2026-08-22', '2026-08-24').requiredArrivalWeekday, SAT); // inherit
});

test('the quote exposes the breach beside the min-nights fields', () => {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, { id: 1, name: 'Lodge', depositPercent: 30 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, dateRanges: '[{"startDate":"2026-08-01","endDate":"2026-08-31"}]', changeoverArrival: 6 });

  const q = calculateReservationQuote({
    propertyId: 1, db, startDate: '2026-08-12', endDate: '2026-08-14',
    checkInTime: '16:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
    selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
  });
  assert.equal(q.changeoverBreached, true);
  assert.equal(q.changeoverArrivalBreached, true);
  assert.equal(q.changeoverDepartureBreached, false);
  assert.equal(q.requiredArrivalDayLabel, 'samedi');
  // The price is still computed — the breach is a save-time guard, not a quote failure.
  assert.equal(q.finalPrice, 200);
  db.close();
});
