// specs/options/option-day-evening-prices.md rules 1-2, 5-7, 9, 10 — the price of an option by moment: the pure helpers, the card occurrences priced one by one,
// the fallback, the lock, the switch off (byte-identical) and the authoritative validation.
const test = require('node:test');
const assert = require('node:assert/strict');
const articles = require('../domains/pricing/utils/pricing/articles');
const { setMomentClock } = require('../domains/catalogue/ports/momentClockProvider');
const moment = require('../domains/catalogue/utils/optionMoment');
const { validateOptionPayload } = require('../domains/catalogue/utils/optionValidation');
const { STAY, optionRow } = require('./articlesFixtures');

const GRID = { weekDay: 12, weekEvening: 15, weekendDay: 14, weekendEvening: 18 };
const momentRow = (over = {}) => optionRow({
  priceType: 'per_stay', showsPlanningCard: 1, price: 12, momentPricing: 1, momentPrices: JSON.stringify(GRID), ...over,
});

// A clock: Saturday and Sunday are the weekend, the evening starts at 18:00.
const clock = {
  momentOf: ({ date, time }) => ({
    band: time >= '18:00' ? 'evening' : 'day',
    period: [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay()) ? 'weekend' : 'week',
  }),
};
test.before(() => setMomentClock(clock));
test.after(() => setMomentClock(null));

const SAT = '2027-07-03'; // date-literal-ok: a Saturday
const MON = '2027-07-05'; // date-literal-ok: a Monday
const price = (row, request, ctx = STAY) => articles.quote({
  requests: [{ article: articles.makeArticle(row), portions: () => ({ quantity: request.quantity || 0, clampedFrom: null }), ...request }], stayContext: ctx,
}).lines[0];

test('rule 1 — the grid is read by cell: period × band', () => {
  assert.equal(moment.cellOf({ band: 'evening', period: 'weekend' }), 'weekendEvening');
  assert.equal(moment.momentPriceOf(momentRow(), { band: 'day', period: 'week' }), 12);
  assert.equal(moment.momentPriceOf(momentRow(), { band: 'evening', period: 'week' }), 15);
  assert.equal(moment.momentPriceOf(momentRow(), { band: 'day', period: 'weekend' }), 14);
  assert.equal(moment.momentPriceOf(momentRow(), { band: 'evening', period: 'weekend' }), 18);
});

test('rule 1 — switch off: the plain price, whatever the moment and whatever the stored grid', () => {
  const off = momentRow({ momentPricing: 0, price: 9 });
  assert.equal(moment.momentPriceOf(off, { band: 'evening', period: 'weekend' }), 9);
  assert.equal(moment.momentPriceOf(momentRow({ momentPrices: 'not json' }), { band: 'evening', period: 'weekend' }), 12);
});

test('rule 6 — each occurrence is priced at its own date and time; the detail groups the units by price', () => {
  const line = price(momentRow(), {
    quantity: 3,
    occurrences: [{ date: SAT, time: '12:30' }, { date: SAT, time: '19:30' }, { date: MON, time: '12:30' }],
  });
  assert.deepEqual(line.figures.cardOccurrences.map((o) => o.unitPrice), [14, 18, 12]);
  assert.equal(line.offeredFigures.totalPrice, 44);
  assert.equal(line.figures.unitPrice, 12, 'a mixed line keeps the Journée · Semaine price as its unit price');
  assert.deepEqual(line.figures.priceDetail.map((d) => [d.count, d.unitPrice]), [[1, 14], [1, 18], [1, 12]]);
});

test('rule 6 — two lunches and one dinner at the same price read as one group', () => {
  const line = price(momentRow({ momentPrices: JSON.stringify({ ...GRID, weekDay: 12, weekEvening: 18 }) }), {
    quantity: 3, occurrences: [{ date: MON, time: '12:30' }, { date: MON, time: '12:45' }, { date: MON, time: '19:30' }],
  });
  assert.deepEqual(line.figures.priceDetail.map((d) => [d.count, d.unitPrice]), [[2, 12], [1, 18]]);
  assert.equal(line.offeredFigures.totalPrice, 42);
});

test('rule 6 — a per-person card multiplies each occurrence by its covers', () => {
  const line = price(momentRow({ priceType: 'per_person' }), { quantity: 2, occurrences: [{ date: MON, time: '12:30' }, { date: MON, time: '19:30' }] });
  assert.equal(line.figures.billedUnits, 8);
  assert.equal(line.offeredFigures.totalPrice, 4 * 12 + 4 * 15);
  assert.deepEqual(line.figures.priceDetail.map((d) => d.count), [4, 4]);
});

test('rule 6 — occurrences at the same price keep the plain figures and no detail', () => {
  const line = price(momentRow(), { quantity: 2, occurrences: [{ date: MON, time: '12:30' }, { date: MON, time: '13:00' }] });
  assert.equal(line.figures.unitPrice, 12);
  assert.equal(line.offeredFigures.totalPrice, 24);
  assert.equal(line.figures.priceDetail, undefined);
});

test('rule 7 — an occurrence the clock cannot read, and an option with no clock at all, are Journée · Semaine', () => {
  setMomentClock(null);
  const line = price(momentRow(), { quantity: 1, occurrences: [{ date: SAT, time: '19:30' }] });
  assert.equal(line.offeredFigures.totalPrice, 12);
  setMomentClock(clock);
});

test('rule 7 — not planned yet: the Journée · Semaine price, and the line says which moment was used', () => {
  const line = price(momentRow(), { quantity: 2, occurrences: [] });
  assert.equal(line.figures.unitPrice, 12);
  assert.equal(line.offeredFigures.totalPrice, 24);
  assert.equal(line.figures.priceMoment, 'Journée · semaine (à planifier)');
});

test('rule 9 — a stored occurrence keeps its price after the grid changes; one added or moved takes the new grid', () => {
  const locked = {
    unitPrice: 14, billedUnits: 2, totalPrice: 32, quantity: 2,
    cardOccurrences: JSON.stringify([{ date: SAT, time: '12:30', unitPrice: 14 }, { date: SAT, time: '19:30', unitPrice: 18 }]),
  };
  const raised = momentRow({ momentPrices: JSON.stringify({ weekDay: 20, weekEvening: 25, weekendDay: 30, weekendEvening: 40 }) });
  const line = price(raised, {
    quantity: 3, locked, occurrences: [{ date: SAT, time: '12:30' }, { date: SAT, time: '19:30' }, { date: MON, time: '12:30' }],
  });
  assert.deepEqual(line.figures.cardOccurrences.map((o) => o.unitPrice), [14, 18, 20]);
  const moved = price(raised, { quantity: 1, locked, occurrences: [{ date: SAT, time: '13:00' }] });
  assert.equal(moved.figures.cardOccurrences[0].unitPrice, 30, 'a moved occurrence is a new one');
});

test('rule 9 — a line sold before the switch keeps its price on the occurrences it already holds', () => {
  const locked = { unitPrice: 10, billedUnits: 1, totalPrice: 10, quantity: 1, cardOccurrences: JSON.stringify([{ date: SAT, time: '12:30' }]) };
  const line = price(momentRow(), { quantity: 1, locked, occurrences: [{ date: SAT, time: '12:30' }] });
  assert.equal(line.offeredFigures.totalPrice, 10);
});

test('the operator\'s typed price applies to every occurrence', () => {
  const line = price(momentRow(), { quantity: 2, unitOverride: 7, occurrences: [{ date: SAT, time: '12:30' }, { date: SAT, time: '19:30' }] });
  assert.equal(line.offeredFigures.totalPrice, 14);
});

test('free units are taken on the first units of a mixed line', () => {
  const allowance = { grantedFreeUnitsFor: () => 1, consumedFreeUnitsFor: () => 0 };
  const line = articles.quote({
    requests: [{
      article: articles.makeArticle(momentRow()), portions: () => ({ quantity: 0 }), quantity: 2, occurrences: [{ date: SAT, time: '12:30' }, { date: SAT, time: '19:30' }],
    }],
    stayContext: STAY,
    allowance,
  }).lines[0];
  assert.equal(line.offeredFigures.totalPrice, 18);
  assert.equal(line.figures.freeUnits, 1);
});

test('switch off — a card line is priced exactly as before (same figures, no detail, no moment keys)', () => {
  const row = optionRow({ priceType: 'per_person', showsPlanningCard: 1, price: 6.5, momentPricing: 0, momentPrices: JSON.stringify(GRID) });
  const plain = optionRow({ priceType: 'per_person', showsPlanningCard: 1, price: 6.5 });
  const request = { quantity: 2, occurrences: [{ date: SAT, time: '12:30' }, { date: SAT, time: '19:30' }] };
  const off = price(row, request);
  const before = price(plain, request);
  assert.deepEqual(off.figures, before.figures);
  assert.deepEqual(off.offeredFigures, before.offeredFigures);
  assert.equal(off.figures.priceDetail, undefined);
});

test('switch off — a non-card option is priced exactly as before', () => {
  const row = optionRow({ priceType: 'per_person', price: 6.5, momentPricing: 0, momentPrices: JSON.stringify(GRID) });
  assert.deepEqual(price(row, { quantity: 2 }).figures, price(optionRow({ priceType: 'per_person', price: 6.5 }), { quantity: 2 }).figures);
});

test('rule 7 — with the switch on, a line that names no moment reads the Journée · Semaine price (the plain price follows it)', () => {
  const line = price(momentRow({ showsPlanningCard: 0, priceType: 'per_person', price: 99 }), { quantity: 1 });
  assert.equal(line.figures.unitPrice, 12);
});

// ── rule 2 and validation ───────────────────────────────────────────────────────────────────────────────────────────────
const refused = (body, context) => validateOptionPayload({ title: 'Plateau', ...body }, context).filter((d) => /^moment/.test(d.field));

test('rule 2 — allowed on a price per stay, per person, or a planning card; refused elsewhere', () => {
  const grid = { momentPricing: true, momentPrices: GRID };
  assert.deepEqual(refused({ ...grid, priceType: 'per_stay' }), []);
  assert.deepEqual(refused({ ...grid, priceType: 'per_person' }), []);
  assert.deepEqual(refused({ ...grid, priceType: 'per_night', showsPlanningCard: true }), []);
  for (const priceType of ['per_night', 'per_person_per_night', 'per_participant_progressive', 'percent_of_stay', 'free']) {
    assert.deepEqual(refused({ ...grid, priceType }).map((d) => d.field), ['momentPricing'], priceType);
  }
});

test('rule 1 — the four cells are required, not negative, two decimals; the comma is accepted', () => {
  const base = { momentPricing: true, priceType: 'per_stay' };
  assert.deepEqual(refused({ ...base, momentPrices: { ...GRID, weekEvening: '' } }).map((d) => d.field), ['momentPrices.weekEvening']);
  assert.deepEqual(refused({ ...base, momentPrices: { weekDay: 1 } }).map((d) => d.field), ['momentPrices.weekEvening', 'momentPrices.weekendDay', 'momentPrices.weekendEvening']);
  assert.deepEqual(refused({ ...base, momentPrices: { ...GRID, weekDay: -1 } }).map((d) => d.field), ['momentPrices.weekDay']);
  assert.deepEqual(refused({ ...base, momentPrices: { ...GRID, weekDay: '1,234' } }).map((d) => d.field), ['momentPrices.weekDay']);
  assert.deepEqual(refused({ ...base, momentPrices: { ...GRID, weekDay: '12,50', weekendDay: 'x' } }).map((d) => d.field), ['momentPrices.weekendDay']);
});

test('rule 1 — switch off: the grid is not judged', () => {
  assert.deepEqual(refused({ momentPricing: false, priceType: 'per_night', momentPrices: { weekDay: 'x' } }), []);
});

test('rule 3 — the clock is a known hourly resource', () => {
  const base = { momentPricing: true, priceType: 'per_stay', momentPrices: GRID };
  assert.deepEqual(refused({ ...base, momentClockResourceId: 5 }, { hourlyResourceIds: [5] }), []);
  assert.deepEqual(refused({ ...base, momentClockResourceId: null }, { hourlyResourceIds: [5] }), []);
  assert.deepEqual(refused({ ...base, momentClockResourceId: 9 }, { hourlyResourceIds: [5] }).map((d) => d.field), ['momentClockResourceId']);
});

test('a save that does not send the switch keeps the stored one and judges it against the new price type', () => {
  const stored = { priceType: 'per_stay', momentPricing: 1, momentPrices: GRID };
  assert.deepEqual(refused({ priceType: 'per_night' }, { stored }).map((d) => d.field), ['momentPricing']);
  assert.deepEqual(refused({ priceType: 'per_person' }, { stored }), []);
});
