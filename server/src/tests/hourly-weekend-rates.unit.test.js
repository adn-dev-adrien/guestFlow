// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rules 1-9 — the period of a slice, the outside customer's weekend grid, guests untouched,
// every price required (the plugin's own check), and the migration that makes every price explicit.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const { priceSessions } = optionalPlugin(() => require('../plugins/hourly-resources/hourlyPricing'));
const { periodOf, legacyWindow } = optionalPlugin(() => require('../plugins/hourly-resources/weekendWindow'));
const { rateGridOf, rateConfigOf, priceBookingLines } = optionalPlugin(() => require('../plugins/hourly-resources/bookingPricing'));
const { validateHourlyRates } = optionalPlugin(() => require('../plugins/hourly-resources/resourceRates'));
const { buildCatalogueLines } = optionalPlugin(() => require('../plugins/hourly-resources/catalogueLines'));
const { testDb, insertRow, property } = require('./testDb');
const NEEDS_PLUGIN = { skip: skipWithout(['hourly-resources']) };

const BATH = {
  priceType: 'per_hour', showsPlanningCard: 1, price: 40, slotDuration: 30, hourlyEveningStart: '20:00', hourlyEveningRate: 55,
  hourlyNextDayRate: 35, hourlyNextEveningRate: 50,
  hourlyExternalDayRate: 50, hourlyExternalEveningRate: 70, hourlyExternalNextDayRate: 45, hourlyExternalNextEveningRate: 65,
  hourlyExternalWeekendDayRate: 70, hourlyExternalWeekendEveningRate: 90, hourlyExternalWeekendNextDayRate: 60, hourlyExternalWeekendNextEveningRate: 80,
};
const outside = (resource, date, start, end, extra = {}) => priceSessions([{ date, start, end }], {
  ...rateConfigOf(resource, { external: true }), eveningStart: resource.hourlyEveningStart, slotMinutes: 30, ...extra,
});

test('rule 6 — Friday from the evening switch, Saturday, Sunday and public holidays are weekend; the eve of a holiday is weekend from the evening switch', NEEDS_PLUGIN, () => {
  const at = (date, start) => periodOf(date, start, legacyWindow('20:00'));
  assert.equal(at('2026-11-25', '21:00'), 'week', 'Wednesday evening'); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
  assert.equal(at('2026-11-27', '14:00'), 'week', 'Friday day'); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
  assert.equal(at('2026-11-27', '20:00'), 'weekend', 'Friday evening'); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
  assert.equal(at('2026-11-28', '09:00'), 'weekend'); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
  assert.equal(at('2026-11-29', '09:00'), 'weekend'); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
  assert.equal(at('2026-04-06', '10:00'), 'weekend', 'Easter Monday, all day'); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
  assert.equal(at('2026-05-13', '19:30'), 'week', 'the eve of Ascension before the switch'); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
  assert.equal(at('2026-05-13', '20:00'), 'weekend', 'the eve of Ascension in the evening'); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
  assert.equal(periodOf('2026-11-27', '23:00', legacyWindow(null)), 'week', 'no evening switch, no Friday weekend'); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
  assert.equal(periodOf('pas une date', '12:00', legacyWindow('20:00')), 'week');
});

test('rule 6 — a session 19:30-21:00 on a Friday is priced week day then weekend evening, the ranks running on', NEEDS_PLUGIN, () => {
  const priced = outside(BATH, '2026-11-27', '19:30', '21:00'); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
  assert.deepEqual(priced.bands.map((b) => [b.band, b.from, b.to, b.rate]), [
    ['day', '19:30', '20:00', 50],
    ['evening', '20:00', '20:30', 90],
    ['evening', '20:30', '21:00', 80],
  ]);
  assert.equal(priced.grossPrice, 25 + 45 + 40);
});

test('rule 6 — the weekend first hour is the weekend grid\'s, the following hours too; a Wednesday is the week grid', NEEDS_PLUGIN, () => {
  assert.equal(outside(BATH, '2026-11-28', '10:00', '11:00').grossPrice, 70); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
  assert.equal(outside(BATH, '2026-11-28', '10:00', '12:00').grossPrice, 70 + 60); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
  assert.equal(outside(BATH, '2026-11-25', '10:00', '12:00').grossPrice, 50 + 45); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
  assert.equal(outside(BATH, '2026-11-28', '20:00', '21:00').grossPrice, 90); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
});

test('rule 7 — guests pay the same price every day', NEEDS_PLUGIN, () => {
  const guest = (date) => priceSessions([{ date, start: '10:00', end: '12:00' }], { ...rateConfigOf(BATH, { external: false }), eveningStart: '20:00', slotMinutes: 30 }).grossPrice;
  assert.equal(guest('2026-11-28'), guest('2026-11-25')); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
  assert.equal(guest('2026-11-28'), 40 + 35); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
});

test('rule 8 — a dateless quote takes an explicit period, week without one', NEEDS_PLUGIN, () => {
  const dateless = (period) => priceSessions([{ date: '2000-01-01', start: '10:00', end: '11:00' }], {
    ...rateConfigOf(BATH, { external: true, period }), eveningStart: '20:00', slotMinutes: 30,
  }).grossPrice;
  assert.equal(dateless('week'), 50);
  assert.equal(dateless('weekend'), 70);
  const booking = (date) => priceBookingLines({ resource: BATH, startTime: '10:00', endTime: '11:00', external: true, date }).total;
  assert.equal(booking(null), 50, 'no date: the week grid, never the placeholder day');
  assert.equal(booking('2026-11-28'), 70); // date-literal-ok: a calendar fact (a weekday or a holiday of that very date), not a day relative to today
});

test('rule 2 — an outside first-hour rate at 0 is not sold: no fallback to the guests\' rate', NEEDS_PLUGIN, () => {
  const grid = rateGridOf({ ...BATH, hourlyExternalDayRate: 0 }, { external: true });
  assert.equal(grid.dayRate, 0);
  assert.equal(rateGridOf(BATH, { external: true, period: 'weekend' }).eveningRate, 90);
});

const REQUIRED = { ...BATH, name: 'Bain', quantity: 1, sellableExternally: 1 };
const fields = (details) => details.map((d) => d.field).sort();

test('rule 2 — every price is required: a blank grid field is refused on its own field, naming it', NEEDS_PLUGIN, () => {
  assert.deepEqual(validateHourlyRates(REQUIRED), []);
  const blank = validateHourlyRates({ ...REQUIRED, hourlyExternalWeekendNextEveningRate: '', hourlyNextDayRate: null });
  assert.deepEqual(fields(blank), ['hourlyExternalWeekendNextEveningRate', 'hourlyNextDayRate']);
  assert.equal(blank.find((d) => d.field === 'hourlyExternalWeekendNextEveningRate').message, 'Le tarif extérieurs (week-end, soirée, heures suivantes) doit être un montant positif.');
});

test('rule 2 — a number from 0 to 10 000 with two decimals; 0 is explicit for the guests; the outside grid only when the resource is sold outside a stay, and above 0 (K2)', NEEDS_PLUGIN, () => {
  [-1, 'abc', 10000.5, 12.345, 1e300].forEach((bad) => {
    assert.deepEqual(fields(validateHourlyRates({ ...REQUIRED, hourlyExternalWeekendDayRate: bad })), ['hourlyExternalWeekendDayRate'], String(bad));
  });
  [0, '0'].forEach((zero) => {
    assert.deepEqual(fields(validateHourlyRates({ ...REQUIRED, hourlyExternalWeekendDayRate: zero })), ['hourlyExternalWeekendDayRate'], `outside ${zero}`);
    assert.deepEqual(validateHourlyRates({ ...REQUIRED, hourlyNextDayRate: zero }), [], `guests ${zero}`);
  });
  assert.equal(validateHourlyRates({ ...REQUIRED, hourlyExternalWeekendDayRate: 0 })[0].message, 'Le tarif extérieurs (week-end, journée, 1re heure) doit être un montant positif.');
  ['37,50', 10000].forEach((fine) => assert.deepEqual(validateHourlyRates({ ...REQUIRED, hourlyExternalWeekendDayRate: fine }), [], String(fine)));
  assert.deepEqual(validateHourlyRates({ ...REQUIRED, sellableExternally: 0, hourlyExternalWeekendDayRate: '' }), []);
  assert.deepEqual(validateHourlyRates({ ...REQUIRED, hourlyEveningStart: '', hourlyEveningRate: '', hourlyNextEveningRate: '' }), [], 'no evening band, no evening price');
  assert.deepEqual(validateHourlyRates({ priceType: 'per_stay', price: '' }), []);
  assert.deepEqual(fields(validateHourlyRates({ ...REQUIRED, price: '' })), ['price']);
});

test('rule 2 — a stored value sent back unchanged is not judged again', NEEDS_PLUGIN, () => {
  assert.deepEqual(validateHourlyRates({ ...REQUIRED, hourlyExternalWeekendDayRate: 12.345 }, { hourlyExternalWeekendDayRate: 12.345 }), []);
});

test('rule 9 — the card of the resource shows the week and the weekend outside grids, without a fallback', NEEDS_PLUGIN, () => {
  const line = buildCatalogueLines(BATH).lines.find((l) => l.label === 'Extérieurs');
  assert.match(line.value, /semaine 50 € \/ h puis 45 € \/ h · soir 70 € \/ h puis 65 € \/ h · week-end 70 € \/ h puis 60 € \/ h · soir 90 € \/ h puis 80 € \/ h/);
  assert.equal(buildCatalogueLines({ ...BATH, hourlyExternalDayRate: 0, hourlyExternalEveningRate: 0, hourlyExternalWeekendDayRate: 0, hourlyExternalWeekendEveningRate: 0 }).lines.find((l) => l.label === 'Extérieurs'), undefined);
});
