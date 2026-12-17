const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { validateRecipe } = require('../store');
const { buildYearPlan, materializeClosures, missingEventYears } = require('../seasonPlan');
const { createTariffRecipeModel } = require('../model');
const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing').__test;
const { shimReadViews } = require('../../../tests/readViewsFixture');

// specs/pricing/tariff-recipes.md (former plan step 43) — THE SHIPPED RECIPE FILE, end to end: the recipe is data,
// and data can be wrong. Load server/src/recipes/aventura-lodge-2026.json, derive 2026 (spec §3.7
// rule 44 to the day), apply it to a property, and quote the six D-cases of spec §3.10 rule 55.

const RECIPE_PATH = path.join(__dirname, '..', 'recipes', 'aventura-lodge-2026.json');

function loadShippedRecipe() {
  const out = validateRecipe(JSON.parse(fs.readFileSync(RECIPE_PATH, 'utf8')));
  assert.equal(out.valid, true, out.error);
  return out.recipe;
}

test('the shipped recipe validates and derives the spec rule 44 table for 2026', () => {
  const recipe = loadShippedRecipe();
  assert.equal(recipe.id, 'aventura-lodge-2026');
  const plan = buildYearPlan(recipe, 2026, materializeClosures(recipe, 2025, 2026));
  const r = (startDate, endDate, minNights) => (
    minNights ? { startDate, endDate, minNights } : { startDate, endDate }
  );
  // An event range carries the event that painted it, so the seasons table can name it.
  const ev = (startDate, endDate, minNights) => ({
    startDate, endDate, eventKey: 'ardechoise', eventLabel: "L'Ardéchoise", minNights,
  });
  assert.deepEqual(plan.low, [
    r('2026-01-01', '2026-04-03'), r('2026-04-06', '2026-04-30'), r('2026-05-03', '2026-05-07'),
    r('2026-05-10', '2026-05-13'), r('2026-05-17', '2026-05-22'),
    // L'Ardéchoise splits the long low-season run: 8-13 June is high season.
    r('2026-05-25', '2026-06-07'), r('2026-06-14', '2026-07-03'),
    r('2026-08-29', '2026-12-31'),
  ]);
  assert.deepEqual(plan.mid, [
    r('2026-04-04', '2026-04-05', 2), r('2026-05-01', '2026-05-02', 2), r('2026-05-08', '2026-05-09', 2),
    r('2026-05-14', '2026-05-16', 3), r('2026-05-23', '2026-05-24', 2),
    r('2026-07-04', '2026-07-10'), r('2026-08-22', '2026-08-28'),
  ]);
  assert.deepEqual(plan.high, [
    ev('2026-06-08', '2026-06-13', 1),
    r('2026-07-11', '2026-07-13', 3), r('2026-07-14', '2026-08-21'),
  ]);
});

test('the shipped recipe refuses a single night on a holiday block, allows the full pont', () => {
  const recipe = loadShippedRecipe();
  const plan = buildYearPlan(recipe, 2026, materializeClosures(recipe, 2025, 2026));
  // 1er mai 2026 is a Friday: the Friday + Saturday nights are mandatory together.
  const mayDay = plan.mid.find((range) => range.startDate === '2026-05-01');
  assert.equal(mayDay.minNights, 2);
  // Ascension (jeudi 14 mai) + pont: 3 nights.
  const ascension = plan.mid.find((range) => range.startDate === '2026-05-14');
  assert.equal(ascension.minNights, 3);
});

test('applied to a property, the shipped recipe quotes the six D-cases to the cent', () => {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE platforms (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, commissionPercent REAL DEFAULT 0);
    INSERT INTO platforms (name, commissionPercent) VALUES ('Airbnb', 15.5);
    CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY, name TEXT, depositPercent REAL DEFAULT 30,
      depositDaysBefore INTEGER DEFAULT 30, balanceDaysBefore INTEGER DEFAULT 7,
      defaultCheckIn TEXT DEFAULT '16:00', defaultCheckOut TEXT DEFAULT '10:00',
      touristTaxPerDayPerPerson REAL DEFAULT 0, touristTaxMode TEXT DEFAULT 'per_day_per_person',
      touristTaxPercentage REAL DEFAULT 0, touristTaxDepartmentPercentage REAL DEFAULT 0, touristTaxFixedAmount REAL DEFAULT 0,
      basePriceIncludedGuests INTEGER DEFAULT 0, extraGuestPrice REAL DEFAULT 0, extraGuestPriceUnit TEXT DEFAULT 'per_stay',
      tariffRecipeId TEXT DEFAULT '', tariffRecipeVersion TEXT DEFAULT '', welcomePackCost REAL DEFAULT 0, platformCleaningFees TEXT DEFAULT '[]', updatedAt TEXT);
    CREATE TABLE pricing_rules (id INTEGER PRIMARY KEY AUTOINCREMENT, propertyId INTEGER, label TEXT,
      pricePerNight REAL DEFAULT 100, pricingMode TEXT DEFAULT 'fixed', progressiveTiers TEXT DEFAULT '[]',
      dateRanges TEXT DEFAULT '[]', color TEXT DEFAULT '#1976d2', startDate TEXT, endDate TEXT, minNights INTEGER DEFAULT 1,
      seasonKey TEXT, seasonRank INTEGER, netTargetPerNight REAL, extraGuestPrice REAL, extraGuestNetTarget REAL, maxNights INTEGER,
      changeoverArrival INTEGER, changeoverDeparture INTEGER, extraGuestTiers TEXT);
    CREATE TABLE establishment_closures (id INTEGER PRIMARY KEY AUTOINCREMENT, propertyId INTEGER,
      label TEXT NOT NULL DEFAULT '', startDate TEXT NOT NULL, endDate TEXT NOT NULL, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, propertyId INTEGER, startDate TEXT, endDate TEXT,
      checkInTime TEXT, checkOutTime TEXT, kind TEXT NOT NULL DEFAULT 'reservation');
    CREATE TABLE tariff_recipe_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, propertyId INTEGER NOT NULL,
      recipeId TEXT NOT NULL, recipeVersion TEXT NOT NULL DEFAULT '', generatedYear INTEGER,
      note TEXT NOT NULL DEFAULT '', blocking INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT DEFAULT (datetime('now')), dismissedAt TEXT);
    CREATE TABLE options (id INTEGER PRIMARY KEY, title TEXT, priceType TEXT DEFAULT 'per_stay', price REAL DEFAULT 0,
      optionProgressiveTiers TEXT DEFAULT '[]', autoOptionType TEXT, autoEnabled INTEGER DEFAULT 0,
      autoPricingMode TEXT DEFAULT 'fixed', autoFullNightThreshold TEXT);
    CREATE TABLE property_options (propertyId INTEGER, optionId INTEGER, PRIMARY KEY (propertyId, optionId));
    CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT, quantity INTEGER DEFAULT 0, price REAL DEFAULT 0,
      priceType TEXT DEFAULT 'per_stay', isComplex INTEGER DEFAULT 0);
    CREATE TABLE app_settings (id INTEGER PRIMARY KEY, vatRate REAL NOT NULL DEFAULT 10);
  `);
  db.prepare('INSERT INTO app_settings (id, vatRate) VALUES (1, 10)').run();
  // The property config a recipe deliberately does NOT cover (spec rule 6) — set as the script would.
  db.prepare(`INSERT INTO properties (id, name, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit, welcomePackCost)
    VALUES (1, 'Aventura Lodge', 2, 27, 'per_night', 9.32)`).run();

  const recipe = loadShippedRecipe();
  const model = createTariffRecipeModel(db, { getRecipe: (id) => (id === recipe.id ? recipe : null) });
  const result = model.apply(1, 'aventura-lodge-2026');
  assert.equal(result.applied, true);

  // The horizon starts at the CURRENT year; the D-cases are 2026 dates. When the current year has
  // moved past 2026 this test would quote outside the generated horizon, so pin the ranges of 2026
  // explicitly: derive them and overwrite (the derivation itself is asserted by the test above).
  if (new Date().getFullYear() !== 2026) {
    const plan2026 = buildYearPlan(recipe, 2026, materializeClosures(recipe, 2025, 2026));
    for (const season of recipe.seasons) {
      db.prepare('UPDATE pricing_rules SET dateRanges = ? WHERE propertyId = 1 AND seasonKey = ?')
        .run(JSON.stringify(plan2026[season.key]), season.key);
    }
  }

  const BASE = {
    propertyId: 1, db, checkInTime: '16:00', checkOutTime: '10:00', children: 0, teens: 0, babies: 0,
    selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
  };
  const CASES = [
    ['D1', 2, '2026-04-07', '2026-04-08', 179.00],
    ['D2', 2, '2026-04-07', '2026-04-09', 272.08],
    ['D3', 2, '2026-07-04', '2026-07-07', 434.16],
    // D4-D6 carry extra guests, so they moved with the 15/8 tier table
    // (specs/tariff-events-and-extra-guest-tiers §3.1). Each delta is the OLD supplement
    // (27 € × Σ of the night ratios) minus the NEW one, derived by hand:
    //   D4  2 extra × 3 nights : 108,54 → 62,00  (Σratio 2,01)  → 605,01 − 46,54
    //   D5  3 extra × 7 nights : 311,85 → 189,00 (Σratio 3,85)  → 1 262,80 − 122,85
    //   D6  1 extra × 2 nights :  41,04 →  23,00 (Σratio 1,52)  → 369,36 − 18,04
    ['D4', 4, '2026-07-13', '2026-07-16', 558.47],
    ['D5', 5, '2026-07-13', '2026-07-20', 1139.95],
    ['D6', 3, '2026-07-04', '2026-07-06', 351.32],
  ];
  for (const [label, adults, startDate, endDate, expected] of CASES) {
    const q = calculateReservationQuote({ ...BASE, adults, startDate, endDate });
    assert.equal(q.finalPrice, expected, `${label}: expected ${expected}, got ${q.finalPrice}`);
  }
  db.close();
});

test("L'Ardéchoise: the June week is high season and a single night is bookable", () => {
  const recipe = loadShippedRecipe();
  const closures = materializeClosures(recipe, 2025, 2027);
  for (const [year, from, to] of [[2026, '2026-06-08', '2026-06-13'], [2027, '2027-06-07', '2027-06-12']]) {
    const plan = buildYearPlan(recipe, year, closures);
    const range = plan.high.find((x) => x.eventKey === 'ardechoise');
    assert.ok(range, `${year}: the event paints a high-season range`);
    assert.equal(range.startDate, from);
    assert.equal(range.endDate, to);
    // The whole point of the request: no minimum stay on the race week, even though the recipe's
    // holiday modifier imposes one on every « pont ».
    assert.equal(range.minNights, 1);
    assert.equal(range.eventLabel, "L'Ardéchoise");
  }
  // And 2028 is honestly reported as unknown rather than guessed from the 2nd-Saturday coincidence.
  assert.deepEqual(missingEventYears(recipe, 2026, 2028).map((m) => m.year), [2028]);
});
