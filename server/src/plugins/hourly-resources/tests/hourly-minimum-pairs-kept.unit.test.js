// specs/settings/settings-fewer-fields.md rule 23 — « Durée minimale »: the pair (step `slotDuration`, minimum `minimumUsageMinutes`) of an existing
// resource is read exactly as before, so the column stays. The expected values are those origin/master gave, written out: the start times offered,
// the durations the availability accepts, the session quote, the placement of a stored session, the booking dialog's minimum, the catalogue footer.
// Each shape is one stored pair; the table shows why a single stored value cannot stand for all of them (slot 30 / minimum 90 sells 120 min, which a
// step of 90 would refuse; slot 5 / minimum 60 offers a start every 5 minutes, which a step of 60 would not).
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildDays, validateBlock } = require('../availability');
const { sessionModesOf, quoteSession } = require('../sessionQuote');
const { buildCatalogueLines } = require('../catalogueLines');
const { placementOf } = require('../../../domains/reservations/utils/sessionPlacement');
const resourceBookingsModel = require('../bookingsModel');
const { horizonStart } = require('../../../shared/stayDates');
const { testDb } = require('../../../tests/testDb');

const BASE = { openTime: '11:00', closeTime: '22:00', openDays: '[0,1,2,3,4,5,6]', closedDays: '[]', quantity: 1, price: 30, turnoverMinutes: 0, showsPlanningCard: 1, hourlyExternalDayRate: 30, hourlyExternalEveningRate: 30 };
const DAY = horizonStart();
const clock = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const DURATIONS = [30, 60, 90, 120];

// [shape, resource, first starts, accepted among 30/60/90/120, session quote refusals, placement of a session from 11:00, booking-dialog minimum, footer]
const SHAPES = [
  ['« Bain nordique » (slot 60, minimum 60, slotted)', { priceType: 'per_hour', isComplex: 1, slotDuration: 60, minimumUsageMinutes: 60 },
    ['11:00', '12:00', '13:00', '14:00'], [false, true, false, true], ['SESSION_STEP', 'ok', 'SESSION_STEP', 'ok'], ['misplaced', 'grid', 'misplaced', 'grid'], 60,
    'À l’heure · 11:00–22:00 · 1 h minimum · carte au planning'],
  ['« Lit bébé » (slot 5, minimum 0, per stay)', { priceType: 'per_stay', isComplex: 0, slotDuration: 5, minimumUsageMinutes: 0 },
    ['11:00', '11:05', '11:10', '11:15'], [true, true, true, true], ['SESSION_UNAVAILABLE', 'SESSION_UNAVAILABLE', 'SESSION_UNAVAILABLE', 'SESSION_UNAVAILABLE'], ['grid', 'grid', 'grid', 'grid'], 0,
    undefined],
  ['slot 30, minimum 90, slotted: 120 min is sellable', { priceType: 'per_hour', isComplex: 1, slotDuration: 30, minimumUsageMinutes: 90 },
    ['11:00', '11:30', '12:00', '12:30'], [false, false, true, true], ['SESSION_TOO_SHORT', 'SESSION_TOO_SHORT', 'ok', 'ok'], ['misplaced', 'misplaced', 'grid', 'grid'], 90,
    'À l’heure · 11:00–22:00 · 1 h 30 minimum · carte au planning'],
  ['slot 5, minimum 60, not slotted: the dialog asks 60 and ignores the step', { priceType: 'per_hour', isComplex: 0, slotDuration: 5, minimumUsageMinutes: 60 },
    ['11:00', '11:05', '11:10', '11:15'], [false, true, true, true], ['SESSION_TOO_SHORT', 'ok', 'ok', 'ok'], ['misplaced', 'grid', 'grid', 'grid'], 60,
    'À l’heure · 1 h minimum · carte au planning'],
  ['slot 5, minimum 0, not slotted: no minimum in the dialog, footer says « 1 h minimum »', { priceType: 'per_hour', isComplex: 0, slotDuration: 5, minimumUsageMinutes: 0 },
    ['11:00', '11:05', '11:10', '11:15'], [true, true, true, true], ['ok', 'ok', 'ok', 'ok'], ['grid', 'grid', 'grid', 'grid'], 0,
    'À l’heure · 1 h minimum · carte au planning'],
  ['slot 30, minimum 0, slotted', { priceType: 'per_hour', isComplex: 1, slotDuration: 30, minimumUsageMinutes: 0 },
    ['11:00', '11:30', '12:00', '12:30'], [true, true, true, true], ['ok', 'ok', 'ok', 'ok'], ['grid', 'grid', 'grid', 'grid'], 30,
    'À l’heure · 11:00–22:00 · 1 h minimum · carte au planning'],
];

const model = resourceBookingsModel.create(testDb({ plugins: ['hourly-resources'] }));

for (const [name, shape, starts, accepted, quotes, placements, dialogMinimum, footer] of SHAPES) {
  test(`rule 23 — ${name}: sold exactly as before`, () => {
    const resource = { ...BASE, ...shape };
    // date-literal-ok: input of pure functions, never compared with today
    const offered = buildDays({ resource, dayRate: 30, stayDates: ['2026-09-11'], occupancy: [], notBefore: 0 })[0].slots.map((s) => s.start);
    assert.deepEqual(offered.slice(0, 4), starts);
    // date-literal-ok: input of pure functions, never compared with today
    assert.deepEqual(DURATIONS.map((m) => validateBlock({ resource, block: { date: '2026-09-11', start: '11:00', end: clock(11 * 60 + m) } }).ok), accepted);
    assert.deepEqual(DURATIONS.map((m) => ((quoteSession({ resource }, { band: 'day', minutes: m }).refusal) || { code: 'ok' }).code), quotes);
    assert.deepEqual(DURATIONS.map((m) => placementOf({ start: '11:00', end: clock(11 * 60 + m) }, resource)), placements);
    assert.equal(model.minimumUsageMinutes(resource), dialogMinimum);
    assert.equal((buildCatalogueLines(resource) || {}).footer, footer);
  });
}

test('rule 23 — the booking dialog of a resource without slots judges the minimum alone; an existing 30-minute booking sent back unchanged is kept, a moved one is judged', () => {
  const resource = { ...BASE, id: 999, priceType: 'per_hour', isComplex: 0, slotDuration: 5, minimumUsageMinutes: 60 };
  const check = (extra) => (model.checkBookable({ resource, date: DAY, startTime: '11:00', endTime: '11:30', ...extra }) || {}).error || 'ok';
  assert.equal(check({}), 'Durée minimale 60 min requise');
  assert.equal(check({ storedDate: DAY, storedTimes: { startTime: '11:00', endTime: '11:30' } }), 'ok');
  assert.equal(check({ storedDate: DAY, storedTimes: { startTime: '10:00', endTime: '10:30' } }), 'Durée minimale 60 min requise');
  assert.equal(sessionModesOf(resource, {})[0].minimumMinutes, 60);
});
