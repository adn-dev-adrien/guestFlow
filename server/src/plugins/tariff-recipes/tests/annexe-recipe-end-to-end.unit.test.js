const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { validateRecipe } = require('../store');
const { buildYearPlan, materializeClosures } = require('../seasonPlan');
const { createTariffRecipeModel } = require('../model');
const { grossFromNet } = require('../../../domains/pricing/utils/pricing');
const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing').__test;
const { testDb } = require('../../../tests/testDb');
const { todayIso } = require('../../../shared/localDate');
const { addDaysToIsoDate } = require('../../../shared/dateDays');
const inDays = (n) => addDaysToIsoDate(todayIso(), n);

// specs/platforms/grouped-listing-price-grid.md rule 12 — THE SHIPPED FILE, end to end: the annexe's year-round tariff.
const out = validateRecipe(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'recipes', 'annexe-granja.json'), 'utf8')));

test('the recipe loads and its single season covers the whole year', () => {
  assert.equal(out.valid, true, out.error);
  const { recipe } = out;
  assert.deepEqual(recipe.seasons.map((s) => s.label), ['Tarif annuel']);
  for (const year of [2026, 2027]) {
    const plan = buildYearPlan(recipe, year, materializeClosures(recipe, year - 1, year));
    assert.deepEqual(plan.annual, [{ startDate: `${year}-01-01`, endDate: `${year}-12-31` }]);
  }
});

test('applied to a property, one night is 130 €, three nights 310 €, and the stored Airbnb chores are 12,50 €', () => {
  const db = testDb({ plugins: ['tariff-recipes'] });
  db.prepare('INSERT INTO app_settings (id, vatRate) VALUES (1, 10)').run();
  db.prepare("INSERT INTO properties (id, name, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit, welcomePackCost) VALUES (1, 'Annexe', 0, 0, 'per_stay', 0)").run();
  db.prepare("INSERT INTO platforms (name) VALUES ('Airbnb')").run();
  const { recipe } = out;
  const model = createTariffRecipeModel(db, { getRecipe: (id) => (id === recipe.id ? recipe : null) });
  assert.equal(model.apply(1, 'annexe-granja').applied, true);

  const BASE = {
    propertyId: 1, db, checkInTime: '16:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
    selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
  };
  const quote = (startDate, endDate) => calculateReservationQuote({ ...BASE, startDate, endDate }).finalPrice;
  assert.equal(quote(inDays(60), inDays(61)), 130);
  assert.equal(quote(inDays(60), inDays(63)), 310);
  assert.equal(quote(inDays(200), inDays(203)), 310);

  const season = db.prepare("SELECT netTargetPerNight, minNights FROM pricing_rules WHERE propertyId = 1 AND label = 'Tarif annuel'").get();
  assert.equal(season.minNights, 1);
  assert.equal(grossFromNet(season.netTargetPerNight, 5), 130);
  const fee = JSON.parse(db.prepare('SELECT platformCleaningFees FROM properties WHERE id = 1').get().platformCleaningFees);
  assert.deepEqual(fee, [{ platform: 'Airbnb', cleaningNet: 30, choresNet: 12.5, net: 42.5 }]);
  db.close();
});
