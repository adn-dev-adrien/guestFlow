const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { validateRecipe } = require('../store');
const { buildYearPlan, materializeClosures } = require('../seasonPlan');
const { createTariffRecipeModel } = require('../model');
const { grossFromNet } = require('../../../domains/pricing/utils/pricing');
const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing').__test;
const { shimReadViews } = require('../../../tests/readViewsFixture');

// specs/pricing/tariff-recipe-gite.md — THE SHIPPED RECIPE FILE, end to end. A recipe is data, and
// data can be wrong: load server/src/recipes/gite-2027.json, derive 2026 and 2027 to the day,
// check the two arithmetic identities the whole grid rests on (a week is four nights; the direct
// row reproduces its own displayed price), then apply it to a property and quote the control cases.

const RECIPE_PATH = path.join(__dirname, '..', 'recipes', 'gite-2027.json');

function loadShippedRecipe() {
  const out = validateRecipe(JSON.parse(fs.readFileSync(RECIPE_PATH, 'utf8')));
  assert.equal(out.valid, true, out.error);
  return out.recipe;
}

const round2 = (v) => Math.round(v * 100) / 100;

function cumulativeTotals(season, upTo) {
  const totals = [season.pricePerNight];
  let last = season.pricePerNight;
  for (let night = 2; night <= upTo; night += 1) {
    const tier = season.progressiveTiers.find((t) => Number(t.nightNumber) === night);
    last = Number(tier ? tier.extraNightPrice : season.progressiveTiers[season.progressiveTiers.length - 1].extraNightPrice);
    totals.push(round2(totals[totals.length - 1] + last));
  }
  return totals;
}

// specs/pricing/tariff-recipe-gite.md §3.2 rules 26, 27, 7 and 8 — the week-based degressivity.
test('the shipped recipe validates and prices a week at exactly four nights', () => {
  const recipe = loadShippedRecipe();
  assert.equal(recipe.id, 'gite-2027');
  assert.deepEqual(recipe.seasons.map((s) => s.label), ['Très basse', 'Moyenne', 'Haute', 'Très haute', 'Nouvel An', 'Noël']);
  // A `fixed` season opts OUT of the curve on purpose — the réveillon is billed flat, every night at
  // the full rate — so it has no tiers to walk and must not be held to the week-is-four-nights rule.
  const progressive = recipe.seasons.filter((s) => s.pricingMode === 'progressive');
  assert.deepEqual(recipe.seasons.filter((s) => s.pricingMode === 'fixed').map((s) => s.label), ['Nouvel An', 'Noël']);
  for (const season of progressive) {
    const totals = cumulativeTotals(season, 14);
    // The whole grid in one line: nights 1-2 at the full rate, a week at four times it.
    assert.equal(totals[1], round2(season.pricePerNight * 2), `${season.label}: 2 nights = 2 × base`);
    assert.equal(totals[6], round2(season.pricePerNight * 4), `${season.label}: 7 nights = 4 × base`);
    // Past a week each further night is a seventh of one — NOT the 7th night's marginal price,
    // which the carry-forward would repeat if the table stopped at 7 nights.
    const weeklyNight = round2((season.pricePerNight * 4) / 7);
    assert.equal(round2(totals[7] - totals[6]), weeklyNight, `${season.label}: night 8 = week / 7`);
    assert.equal(round2(totals[13] - totals[12]), weeklyNight, `${season.label}: night 14 = week / 7`);
    // A longer stay never costs less than a shorter one.
    for (let i = 1; i < totals.length; i += 1) assert.ok(totals[i] > totals[i - 1], `${season.label}: night ${i + 1} adds money`);
  }
});

test('the direct price is the net target grossed up WITH the direct-channel uplift', () => {
  const recipe = loadShippedRecipe();
  const uplift = recipe.welcomePack.cost;
  assert.equal(uplift, 15);
  for (const season of recipe.seasons) {
    // The identity that proves the net was stored rather than silently dropped — and that the grid's
    // direct row reproduces what the engine bills. The uplift is what puts the direct price level
    // with the cheapest channel while the operator still pays only 5 %.
    assert.equal(grossFromNet(season.netTargetPerNight, 5, { fixedCost: uplift }), season.pricePerNight,
      `${season.label}: ceil((net + ${uplift}) / 0,95) = prix direct`);
    // …and it must never land ABOVE the cheapest platform, or booking direct costs the guest more.
    // Abritel/Vrbo at 9,7 % is now the lowest commission that sells the Gîte; the direct price must
    // stay at or below it, or booking direct costs the guest more than a platform.
    const cheapest = grossFromNet(season.netTargetPerNight, 9.7);
    assert.ok(season.pricePerNight <= cheapest,
      `${season.label}: direct ${season.pricePerNight} € doit rester ≤ ${cheapest} € (Abritel, le moins cher)`);
  }
});

test('the season colours are distinguishable ON THE CALENDAR, green to red by price', () => {
  // The calendar composites the season colour over white at 55 % opacity, so the palette must be
  // judged AS RENDERED, never at full strength. At the old 13 % the six seasons came out #E3F3E3,
  // #E9F3E3, #EEF1E2, #F1EEE1, #F5E9E1, #F6E1E1 — six near-whites two ΔE apart, which no choice of
  // colour could have fixed. That is why this test measures the composite.
  const recipe = loadShippedRecipe();
  const ALPHA = 0x8c / 255;
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const overWhite = (hex) => rgb(hex).map((c) => c * ALPHA + 255 * (1 - ALPHA));
  const lab = (c) => {
    const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
    const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
  };
  const dE = (p, q) => Math.hypot(...lab(p).map((v, i) => v - lab(q)[i]));
  const hue = (hex) => {
    const [r, g, b] = rgb(hex).map((v) => v / 255);
    const max = Math.max(r, g, b); const d = max - Math.min(r, g, b);
    if (!d) return 0;
    return 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
  };

  const byPrice = [...recipe.seasons].sort((a, b) => a.pricePerNight - b.pricePerNight);
  // Cheapest green, dearest red, and every step redder than the one before — a colour that stops
  // following the price is worse than none, because it keeps being read as though it did.
  assert.ok(hue(byPrice[0].color) > 100, `la moins chère doit être verte, obtenu ${hue(byPrice[0].color).toFixed(0)}°`);
  assert.ok(hue(byPrice[byPrice.length - 1].color) < 15, 'la plus chère doit être rouge');
  for (let i = 1; i < byPrice.length; i += 1) {
    assert.ok(hue(byPrice[i].color) < hue(byPrice[i - 1].color),
      `${byPrice[i].label} (${byPrice[i].pricePerNight} €) doit être plus rouge que ${byPrice[i - 1].label}`);
  }
  // Adjacent seasons must be clearly apart once composited: ΔE under 5 reads as the same colour.
  const rendus = byPrice.map((s) => overWhite(s.color));
  for (let i = 1; i < rendus.length; i += 1) {
    const ecart = dE(rendus[i - 1], rendus[i]);
    assert.ok(ecart >= 12,
      `${byPrice[i - 1].label} et ${byPrice[i].label} trop proches sur le calendrier : ΔE ${ecart.toFixed(1)}`);
  }
  // …and the ink stays readable on every one of them (WCAG AA is 4,5:1).
  const lum = (c) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  for (const s of byPrice) {
    const ratio = (lum(overWhite(s.color)) + 0.05) / (lum([39, 37, 31]) + 0.05);
    assert.ok(ratio >= 4.5, `${s.label} : encre à ${ratio.toFixed(1)}:1, sous les 4,5:1 requis`);
  }
});

test('the shipped recipe derives the 2026 and 2027 calendars to the day', () => {
  const recipe = loadShippedRecipe();
  const r = (startDate, endDate, minNights) => (minNights ? { startDate, endDate, minNights } : { startDate, endDate });
  // An event range carries its identity through the plan so the fiche and the Dashboard can flag a
  // year whose dates were never declared.
  const ev = (startDate, endDate, minNights) => ({ startDate, endDate, eventKey: 'ardechoise', eventLabel: "L'Ardéchoise", minNights });

  const plan2026 = buildYearPlan(recipe, 2026, materializeClosures(recipe, 2025, 2026));
  // The four rules, then the holiday blocks cutting into them one rank up, capped at Haute.
  // April no longer has a season of its own: « Basse » was merged into Très basse on 2026-08-28,
  // the owner's own takings making the two indistinguishable.
  assert.deepEqual(plan2026['very-low'], [
    r('2026-01-04', '2026-04-03'), r('2026-04-06', '2026-04-30'), r('2026-10-31', '2026-12-18'),
  ]);
  assert.deepEqual(plan2026.mid, [
    r('2026-01-02', '2026-01-03', 3),  // Jour de l'an (jeudi) + pont du vendredi, un rang plus haut
    r('2026-04-04', '2026-04-05'),     // Pâques (lundi 6) — 2 nuits, soit le minimum de la saison
    r('2026-05-03', '2026-05-07'), r('2026-05-10', '2026-05-13'), r('2026-05-17', '2026-05-22'),
    // L'Ardéchoise cuts a Haute week out of the middle of the Moyenne stretch.
    r('2026-05-25', '2026-06-07'), r('2026-06-14', '2026-07-03'), r('2026-08-29', '2026-10-30'),
    // The lull between Christmas and the réveillon, dropped a rank on purpose.
    r('2026-12-27', '2026-12-29'),
  ]);
  assert.deepEqual(plan2026.high, [
    r('2026-01-01', '2026-01-01', 3),  // 1 January: back in Haute, the réveillon is the 31st alone
    // Only minimums STRONGER than Haute's own 2 are recorded; a 2-night block adds nothing.
    r('2026-05-01', '2026-05-02'),     // Fête du Travail (vendredi)
    r('2026-05-08', '2026-05-09'),     // Victoire (vendredi)
    r('2026-05-14', '2026-05-16', 3),  // Ascension (jeudi) + pont
    r('2026-05-23', '2026-05-24'),     // Pentecôte (lundi 25)
    ev('2026-06-08', '2026-06-13', 2),  // L'Ardéchoise — declared dates, never derived
    r('2026-07-04', '2026-07-10'), r('2026-08-22', '2026-08-28'),
    // What is LEFT of the year-end block once the two peaks and the lull are cut out of it:
    // 19-23 December, then 26 December alone, then 30 December alone.
    r('2026-12-19', '2026-12-23'), r('2026-12-26', '2026-12-26'), r('2026-12-30', '2026-12-30'),
  ]);
  // Très haute demands 4 nights, declared on BOTH the season and the period (see the recipe comment:
  // a period minimum reaches the holiday comparison on every engine version, a season minimum only
  // since the clamp). Neither the 14-juillet nor the 15-août block can lower it, and the ranges that
  // split here differ only in where the redundant override is recorded — the effective minimum is 4
  // from 11 July to 21 August, which is what the quote assertions below pin down.
  assert.deepEqual(plan2026.peak, [
    // One range: the 14-juillet block and the Saturday 15 August add nothing to the summer core's
    // 4-night minimum, so they no longer split it (tariff-recipes rule 16c, spec review 2026-10-27).
    r('2026-07-11', '2026-08-21', 4),
    // 25 December, out of Noël since 3.7.0: Très haute price, but the 2 nights its period declares
    // and not the season's 4 — the holiday modifier must not fold the season minimum back in.
    r('2026-12-25', '2026-12-25', 2), // date-literal-ok: a recipe's calendar for a fixed year, compared with nothing of today
  ]);
  // The two peaks: only the nights that carry the premium. Since 3.7.0 Noël is the 24th alone.
  assert.deepEqual(plan2026.christmas, [r('2026-12-24', '2026-12-24')]); // date-literal-ok: a recipe's calendar for a fixed year, compared with nothing of today
  assert.deepEqual(plan2026['new-year'], [r('2026-12-31', '2026-12-31')]);

  // 2027 — the year the grid is written for, derived from the same rules, nothing painted.
  const plan2027 = buildYearPlan(recipe, 2027, materializeClosures(recipe, 2026, 2027));
  assert.deepEqual(plan2027.high, [
    r('2027-01-01', '2027-01-01'), r('2027-05-01', '2027-05-01'),
    r('2027-05-06', '2027-05-08', 3), r('2027-05-15', '2027-05-16'),
    ev('2027-06-07', '2027-06-12', 2),  // L'Ardéchoise
    r('2027-07-03', '2027-07-09'), r('2027-08-21', '2027-08-27'),
    r('2027-10-30', '2027-10-30'),
    r('2027-12-19', '2027-12-23'), r('2027-12-26', '2027-12-26'), r('2027-12-30', '2027-12-30'),
  ]);
  // 2027: 25 December is a Saturday, a one-night « block » — the period's 2 nights stand alone.
  assert.deepEqual(plan2027.peak, [r('2027-07-10', '2027-08-20', 4), r('2027-12-25', '2027-12-25', 2)]); // date-literal-ok: a recipe's calendar for a fixed year, compared with nothing of today
  assert.deepEqual(plan2027.christmas, [r('2027-12-24', '2027-12-24')]); // date-literal-ok: a recipe's calendar for a fixed year, compared with nothing of today
  assert.deepEqual(plan2027['new-year'], [r('2027-12-31', '2027-12-31')]);
  assert.deepEqual(plan2027.mid, [
    r('2027-01-02', '2027-01-02'), r('2027-03-27', '2027-03-28'),
    r('2027-05-02', '2027-05-05'), r('2027-05-09', '2027-05-14'),
    r('2027-05-17', '2027-06-06'), r('2027-06-13', '2027-07-02'), r('2027-08-28', '2027-10-29'),
    r('2027-10-31', '2027-10-31'), r('2027-11-11', '2027-11-13', 3), r('2027-12-27', '2027-12-29'),
  ]);
  assert.deepEqual(plan2027['very-low'], [
    r('2027-01-03', '2027-03-26'), r('2027-03-29', '2027-04-30'),
    r('2027-11-01', '2027-11-10'), r('2027-11-14', '2027-12-18'),
  ]);
});

test('a holiday raise stops at Haute, and never demotes a night above it', () => {
  const recipe = loadShippedRecipe();
  const plan = buildYearPlan(recipe, 2026, materializeClosures(recipe, 2025, 2026));
  // 25 December is a public holiday and it sits in Très haute, ABOVE the cap: it keeps its price and
  // its period's 2-night minimum. 26 December, the bridge day, would climb to Très haute without the
  // cap and is held at Haute — the two halves of the rule, one block, one assertion each.
  assert.ok(plan.peak.some((x) => x.startDate === '2026-12-25' && x.endDate === '2026-12-25' && x.minNights === 2)); // date-literal-ok: a recipe's calendar for a fixed year, compared with nothing of today
  assert.ok(plan.high.some((x) => x.startDate === '2026-12-26' && x.endDate === '2026-12-26'));
  assert.equal(plan.peak.some((x) => x.startDate === '2026-12-26'), false); // date-literal-ok: a recipe's calendar for a fixed year, compared with nothing of today
  // 14 juillet sits in Très haute, ABOVE the cap. It keeps its price and takes a minimum; a cap
  // implemented as min(cap, rank + 1) would have moved these three nights down to Haute.
  // The minimum is 4, not the block's own 3: a holiday block may RAISE a season's minimum, never
  // lower it, or those three days would be the only short stays allowed in the whole summer.
  assert.ok(plan.peak.some((x) => x.startDate <= '2026-07-11' && x.endDate >= '2026-07-13' && x.minNights === 4));
  assert.equal(plan.high.some((x) => x.startDate.startsWith('2026-07-1')), false);
});

test('the whole year is covered, with no gap and no overlap, over the horizon', () => {
  const recipe = loadShippedRecipe();
  // A day nobody paints falls back to the engine's 100 €/night default — silently.
  for (const year of [2026, 2027, 2028]) {
    const plan = buildYearPlan(recipe, year, materializeClosures(recipe, year - 1, year));
    const painted = new Map();
    for (const season of recipe.seasons) {
      for (const range of plan[season.key] || []) {
        for (let t = Date.parse(`${range.startDate}T00:00:00Z`); t <= Date.parse(`${range.endDate}T00:00:00Z`); t += 86400000) {
          const day = new Date(t).toISOString().slice(0, 10);
          assert.equal(painted.has(day), false, `${day} peint deux fois (${painted.get(day)} et ${season.key})`);
          painted.set(day, season.key);
        }
      }
    }
    const days = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
    assert.equal(painted.size, days, `${year}: ${days} jours couverts`);
  }
});

test('applied to a property, the shipped recipe quotes the control cases to the cent', () => {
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
  // The Gîte prices the whole house: no included-guest threshold, no extra-guest supplement, no
  // welcome pack — exactly what the recipe does NOT own (specs/pricing/tariff-recipes.md §3.1 rule 6).
  db.prepare(`INSERT INTO properties (id, name, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit, welcomePackCost)
    VALUES (1, 'Gite', 0, 0, 'per_stay', 0)`).run();

  const recipe = loadShippedRecipe();
  const model = createTariffRecipeModel(db, { getRecipe: (id) => (id === recipe.id ? recipe : null) });
  assert.equal(model.apply(1, 'gite-2027').applied, true);

  // The horizon starts at the CURRENT year; the control cases are 2026-2027 dates. Pin both years
  // explicitly so the test does not rot on 1 January (the derivation itself is asserted above).
  for (const year of [2026, 2027]) {
    const plan = buildYearPlan(recipe, year, materializeClosures(recipe, year - 1, year));
    for (const season of recipe.seasons) {
      const existing = JSON.parse(db.prepare('SELECT dateRanges FROM pricing_rules WHERE propertyId = 1 AND seasonKey = ?').get(season.key).dateRanges);
      const kept = existing.filter((range) => !range.startDate.startsWith(String(year)));
      db.prepare('UPDATE pricing_rules SET dateRanges = ? WHERE propertyId = 1 AND seasonKey = ?')
        .run(JSON.stringify([...kept, ...(plan[season.key] || [])].sort((a, b) => a.startDate.localeCompare(b.startDate))), season.key);
    }
  }

  const BASE = {
    propertyId: 1, db, checkInTime: '16:00', checkOutTime: '10:00', adults: 4, children: 0, teens: 0, babies: 0,
    selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
  };
  const CASES = [
    // Party size never moves the price: the Gîte is sold whole, up to 10 people.
    ['G1 · 2 nuits Très basse', 2, '2026-02-20', '2026-02-22', 638.00],
    ['G2 · 3 nuits en avril, désormais Très basse', 10, '2026-04-11', '2026-04-14', 765.60],
    // A « pont » one rank up: three Haute nights inside what would otherwise be Moyenne.
    ['G3 · pont de l\'Ascension', 6, '2026-05-14', '2026-05-17', 900.00],
    ['G4 · la semaine de plein été', 8, '2026-07-19', '2026-07-26', 1804.00],
    ['G5 · deux semaines de plein été', 5, '2026-08-01', '2026-08-15', 3607.97],
    // Straddles the peak/high boundary: 5 nights in Très haute then 2 in Haute, the discount tier
    // being taken from the position in the STAY and the price from the season of each night.
    ['G6 · à cheval sur la fin du cœur d\'été', 7, '2026-08-17', '2026-08-24', 1743.20],
    // Since 3.7.0 only the 24th carries the Noël premium; the 25th is a Très haute night, billed at
    // its position in the stay — full price as the 2nd night, the 60 % tier as the 3rd. The first
    // case is the owner's own devis of 2026-10-29 (n° 2026-10-008), to the cent.
    ['G7 · Noël, les deux nuits', 9, '2026-12-24', '2026-12-26', 1423.00], // date-literal-ok: a recipe's calendar for a fixed year, compared with nothing of today
    ['G7b · Noël, du 23 au 26', 9, '2026-12-23', '2026-12-26', 1527.40], // date-literal-ok: a recipe's calendar for a fixed year, compared with nothing of today
    ['G7d · Noël 2027, les deux nuits', 9, '2027-12-24', '2027-12-26', 1423.00], // date-literal-ok: a recipe's calendar for a fixed year, compared with nothing of today
    // The lull the owner asked for: 27-29 December a rank down, in Moyenne.
    ['G7c · le creux entre les fêtes', 6, '2026-12-27', '2026-12-30', 801.60],
    // The réveillon is the night of the 31st and nothing else; 30 December and 1 January fall back
    // to Haute. This is the 2025 stay re-priced: the channel billed 1 222 € tourist tax included, so
    // 1 201 € of rental, and +20 % of that is 1 441,20 € — which 938 € hits exactly.
    ['G8 · réveillon, arrivée le 31 (la référence 2025)', 10, '2026-12-31', '2027-01-03', 1412.60],
    ['G8b · réveillon, du 30 au 2', 10, '2026-12-30', '2027-01-02', 1429.00],
    // Whoever books the whole festive run pays the two peaks and nothing else out of the ordinary.
    ['G8c · toutes les fêtes, du 23 au 2', 10, '2026-12-23', '2027-01-02', 3410.78], // date-literal-ok: a recipe's calendar for a fixed year, compared with nothing of today
    // 14 juillet keeps its Très haute price despite the cap at Haute.
    ['G9 · le bloc du 14 juillet', 4, '2026-07-11', '2026-07-14', 1082.40],
    // 2027, derived and never painted by anyone.
    ['G10 · la semaine de plein été 2027', 4, '2027-07-17', '2027-07-24', 1804.00],
    // L'Ardéchoise: Haute instead of the Moyenne that surrounds it — the week the Domaine fills.
    ['G11 · L\'Ardéchoise', 8, '2026-06-12', '2026-06-14', 750.00],
  ];
  for (const [label, adults, startDate, endDate, expected] of CASES) {
    const quote = calculateReservationQuote({ ...BASE, adults, startDate, endDate });
    assert.equal(quote.finalPrice, expected, `${label}: attendu ${expected}, obtenu ${quote.finalPrice}`);
  }

  // 2 nights everywhere, except the summer core which demands 4 — the owner's call: the peak season
  // is not sold by the weekend. No ceiling and no imposed changeover day anywhere.
  const février = calculateReservationQuote({ ...BASE, startDate: '2026-02-20', endDate: '2026-02-21' });
  assert.equal(février.requiredMinNights, 2);
  assert.equal(février.requiredMaxNights, null);
  const plein_été = calculateReservationQuote({ ...BASE, startDate: '2026-07-19', endDate: '2026-07-20' });
  assert.equal(plein_été.requiredMinNights, 4);
  // The 14 juillet « pont » is a 3-night block sitting INSIDE that season: it must not license a
  // shorter stay than the season it falls in, or those three days would be the only ones all summer
  // where two nights were bookable.
  const bastille = calculateReservationQuote({ ...BASE, startDate: '2026-07-11', endDate: '2026-07-12' });
  assert.equal(bastille.requiredMinNights, 4);
  db.close();
});
