const test = require('node:test');
const assert = require('node:assert/strict');

const { buildYearPlan } = require('../seasonPlan');
const { validateRecipe } = require('../store');

// specs/pricing/tariff-recipes.md §3.3 rules 16, 16bis — a bridge before 1 January belongs to the year that holds its nights: the nights of
// 30-31 December (Monday 1 January) or 29-31 December (Tuesday 1 January) are raised, with the block's minimum stay, by the PREVIOUS year's plan.
const recipe = validateRecipe({
  id: 'new-year-bridge-test', version: '1.0.0', label: 'Test', horizonYears: 1,
  seasons: [
    { key: 'low', label: 'Basse', rank: 1, color: '#1B9E3E', pricePerNight: 100 },
    { key: 'high', label: 'Haute', rank: 2, color: '#D4C11A', pricePerNight: 200 },
  ],
  calendar: {
    baseSeason: 'low',
    periods: [],
    modifiers: [{ type: 'public_holiday_bridge', effect: 'raise_rank', amount: 1, capSeason: 'high', minNights: 'block' }],
  },
}).recipe;

const rangeStarting = (plan, startDate) => (plan.high || []).find((r) => r.startDate === startDate);

test('1 January on a Monday: 30 and 31 December of the year before are raised, minimum 2 nights', () => {
  assert.deepEqual(rangeStarting(buildYearPlan(recipe, 2028, []), '2028-12-30'), // date-literal-ok: a recipe's calendar for a fixed year
    { startDate: '2028-12-30', endDate: '2028-12-31', minNights: 2 });
});

test('1 January on a Tuesday: 29, 30 and 31 December are raised, minimum 3 nights', () => {
  assert.deepEqual(rangeStarting(buildYearPlan(recipe, 2029, []), '2029-12-29'), // date-literal-ok: a recipe's calendar for a fixed year
    { startDate: '2029-12-29', endDate: '2029-12-31', minNights: 3 });
});

test('1 January on a Thursday: the January nights stay in their own year, the December ones are untouched', () => {
  assert.equal(rangeStarting(buildYearPlan(recipe, 2025, []), '2025-12-30'), undefined); // date-literal-ok: a recipe's calendar for a fixed year
  assert.ok(rangeStarting(buildYearPlan(recipe, 2026, []), '2026-01-01')); // date-literal-ok: a recipe's calendar for a fixed year
});
