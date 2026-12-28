const test = require('node:test');
const assert = require('node:assert/strict');

const { computeListingPriceGrid } = require('../domains/pricing/utils/listingPriceGrid');
const { testDb } = require('./testDb');
const { requirePlugins } = require('../plugins/sdk/testing');
const priceGridModel = require('../domains/calendar/models/icalListingPriceGridModel');

// specs/platforms/grouped-listing-price-grid.md §7 — La Granja XXL: La Granja (10 included, 13 guests) + its annexe (2 guests).
const TIERS_GRANJA = [{ nightNumber: 2, extraNightPrice: 319 }, { nightNumber: 3, extraNightPrice: 127.6 }];
const granja = (over = {}) => ({
  name: 'La Granja',
  maxGuests: 13,
  includedGuests: 10,
  extraGuestPrice: 25,
  extraGuestPriceUnit: 'per_night',
  welcomePackCost: 15,
  cleaningPrice: 80,
  cleaningFees: JSON.stringify([{ platform: 'Airbnb', cleaningNet: 80, choresNet: 22.92, net: 102.92 }]),
  seasons: [{
    id: 1, label: 'Très basse', pricePerNight: 319, netTargetPerNight: 288, pricingMode: 'progressive', minNights: 2,
    progressiveTiers: JSON.stringify(TIERS_GRANJA),
  }],
  ...over,
});
const annexe = (over = {}) => ({
  name: 'Annexe Granja',
  maxGuests: 2,
  includedGuests: 0,
  extraGuestPrice: 0,
  extraGuestPriceUnit: 'per_stay',
  welcomePackCost: 0,
  cleaningPrice: 30,
  cleaningFees: JSON.stringify([{ platform: 'Airbnb', cleaningNet: 30, choresNet: 12.5, net: 42.5 }]),
  seasons: [{
    id: 2, label: 'Tarif annuel', pricePerNight: 130, netTargetPerNight: 123.5, pricingMode: 'progressive', minNights: 1,
    progressiveTiers: JSON.stringify([{ nightNumber: 2, extraNightPrice: 90 }]),
  }],
  ...over,
});
const CHANNELS = [
  { id: 'direct', name: 'Direct', commissionPercent: 5, isDirect: true, directVia: [] },
  { id: 2, name: 'Airbnb', commissionPercent: 15.5, isDirect: false },
  { id: 3, name: 'Booking', commissionPercent: 16.44, isDirect: false },
];
const grid = (members, channels = CHANNELS) => computeListingPriceGrid({ members, channels });

// specs/platforms/grouped-listing-price-grid.md rules 1, 2, 5, 6, 7, 8 — full capacity, nets and cleaning composed, base length, gross-up, discounts, rows, caption figures.
test('the control case: Très basse prices 566 / 640 / 626 and the discounts 18 / 27 / 33 / 37 / 39', () => {
  const out = grid([granja(), annexe()]);
  assert.equal(out.computable, true);
  assert.equal(out.guests, 15);
  assert.equal(out.cleaningTotal, 110);
  assert.equal(out.baseNights, 2);
  assert.deepEqual(out.seasons, [{ id: 1, label: 'Très basse', minNights: 2, byChannel: { direct: 566, 2: 640, 3: 626 } }]);
  assert.deepEqual(out.discounts, [
    { nights: 3, percent: 18 }, { nights: 4, percent: 27 }, { nights: 5, percent: 33 }, { nights: 6, percent: 37 }, { nights: 7, percent: 39 },
  ]);
});

// specs/platforms/grouped-listing-price-grid.md rule 6.
test('the discount of a length is the smallest saving among the degressive seasons, so the dearest one keeps its net', () => {
  const season = (id, price) => ({ id, label: `S${id}`, pricePerNight: price, pricingMode: 'progressive', minNights: 2, progressiveTiers: JSON.stringify([{ nightNumber: 2, extraNightPrice: price }, { nightNumber: 3, extraNightPrice: price * 0.9 }]) });
  const flat = { id: 9, label: 'Tarif annuel', pricePerNight: 50, pricingMode: 'fixed', minNights: 1, progressiveTiers: '[]' };
  const out = grid(
    [granja({ maxGuests: 10, welcomePackCost: 0, seasons: [season(1, 100), season(2, 400)] }), annexe({ seasons: [flat] })],
    [{ id: 'x', name: 'X', commissionPercent: 0, isDirect: false }],
  );
  // Haute, 7 nights: 400 × 2 + 360 × 5 + 50 × 7 + 110 = 3 060 € of net, against 505 € a night typed: at most 13 % may go.
  assert.equal(out.seasons[1].byChannel.x, 505);
  assert.equal(out.discounts.at(-1).percent, 13);
  assert.ok(7 * 505 * (1 - out.discounts.at(-1).percent / 100) >= 3060);
});

// specs/platforms/grouped-listing-price-grid.md rule 3.
test('chores enter only the channels that store a cleaning fee', () => {
  const noChores = grid([granja({ cleaningFees: '[]' }), annexe({ cleaningFees: '[]' })]);
  assert.equal(noChores.seasons[0].byChannel[2], Math.ceil(522.5 / (1 - 0.155)));
  const annexeOnly = grid([granja({ cleaningFees: '[]' }), annexe()]);
  assert.equal(annexeOnly.seasons[0].byChannel[2], Math.ceil((522.5 + 6.25) / (1 - 0.155)));
  assert.equal(annexeOnly.seasons[0].byChannel[3], 626);
});

// specs/platforms/grouped-listing-price-grid.md rule 2.
test('a fixed-mode season is billed flat and its supplement follows', () => {
  const fixed = granja({ seasons: [{ label: 'Noël', pricePerNight: 972, netTargetPerNight: 908, pricingMode: 'fixed', minNights: 2, progressiveTiers: '[]' }] });
  const out = grid([fixed, annexe()], [CHANNELS[0]]);
  // two flat nights of 908 + 75, the cleaning of 80, and the annexe's 239
  assert.equal(out.seasons[0].byChannel.direct, Math.ceil((((908 + 75) * 2 + 80 + 239) / 2 + 15) / 0.95));
});

// specs/platforms/grouped-listing-price-grid.md rule 2.
test('a tiered supplement does not compose with the ratio; a per-stay supplement counts once', () => {
  const tiers = JSON.stringify([{ fromNight: 1, price: 30, netPrice: 28 }, { fromNight: 2, price: 10, netPrice: 8 }]);
  const base = { label: 'S', pricePerNight: 100, netTargetPerNight: 100, pricingMode: 'progressive', minNights: 2, progressiveTiers: JSON.stringify([{ nightNumber: 2, extraNightPrice: 50 }]) };
  const tiered = grid([granja({ cleaningPrice: 0, welcomePackCost: 0, seasons: [{ ...base, extraGuestTiers: tiers }] }), annexe({ cleaningPrice: 0, seasons: [{ ...annexe().seasons[0], pricePerNight: 0, netTargetPerNight: 0 }] })], [{ id: 'd', name: 'D', commissionPercent: 0, isDirect: false }]);
  // nights 100 + 50, supplement 3 × (28 + 8)
  assert.equal(tiered.seasons[0].byChannel.d, (150 + 108) / 2);
  const perStay = grid([granja({ cleaningPrice: 0, welcomePackCost: 0, extraGuestPriceUnit: 'per_stay', seasons: [base] }), annexe({ cleaningPrice: 0, seasons: [{ ...annexe().seasons[0], pricePerNight: 0, netTargetPerNight: 0 }] })], [{ id: 'd', name: 'D', commissionPercent: 0, isDirect: false }]);
  assert.equal(perStay.seasons[0].byChannel.d, Math.ceil((150 + 75) / 2));
});

// specs/platforms/grouped-listing-price-grid.md rule 4.
test('a member other than the lead with several seasons, or none, is refused with its reason', () => {
  const two = annexe({ seasons: [...annexe().seasons, { ...annexe().seasons[0], label: 'Été' }] });
  assert.deepEqual(grid([granja(), two]), { computable: false, reason: 'Grille non calculée : Annexe Granja a plusieurs saisons.' });
  assert.deepEqual(grid([granja(), annexe({ seasons: [] })]), { computable: false, reason: "Annexe Granja n'a pas de tarif." });
  assert.equal(grid([granja()]).computable, false);
});

test('a commission of 100 % leaves the cell empty', () => {
  const out = grid([granja(), annexe()], [{ id: 9, name: 'X', commissionPercent: 100, isDirect: false }]);
  assert.equal(out.seasons[0].byChannel[9], null);
});

// The report and its comparison, over the real read views.
function listingFixture() {
  const db = testDb();
  db.prepare("INSERT INTO platforms (name, commissionPercent) VALUES ('Direct', 5), ('Airbnb', 15.5), ('Booking', 16.44)").run();
  db.prepare('INSERT INTO app_settings (id, vatRate) VALUES (1, 10)').run();
  db.prepare("INSERT INTO properties (id, name, maxGuests, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit, welcomePackCost) VALUES (1, 'La Granja', 13, 10, 25, 'per_night', 15), (2, 'Annexe Granja', 2, 0, 0, 'per_stay', 0)").run();
  db.prepare("INSERT INTO options (id, title, price, priceType, autoOptionType) VALUES (1, 'Ménage', 80, 'per_stay', 'cleaning')").run();
  db.prepare('INSERT INTO property_option_prices (propertyId, optionId, price) VALUES (2, 1, 30)').run();
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, 1), (2, 1)').run();
  // A season whose dates are all past: it must neither add a column nor refuse the annexe for « plusieurs saisons ».
  db.prepare("INSERT INTO pricing_rules (id, propertyId, label, pricePerNight, dateRanges, startDate, endDate) VALUES (8, 1, 'Ancienne', 50, '[]', '2020-01-01', '2020-12-31'), (9, 2, 'Ancienne', 50, '[]', '2020-01-01', '2020-12-31')").run();
  db.prepare(`INSERT INTO pricing_rules (id, propertyId, label, pricePerNight, pricingMode, progressiveTiers, dateRanges, minNights, netTargetPerNight)
    VALUES (1, 1, 'Très basse', 319, 'progressive', ?, '[]', 2, 288), (2, 2, 'Tarif annuel', 130, 'progressive', ?, '[]', 1, 123.5)`)
    .run(JSON.stringify(TIERS_GRANJA), JSON.stringify([{ nightNumber: 2, extraNightPrice: 90 }]));
  db.prepare("INSERT INTO ical_listings (id, name, leadPropertyId, icalToken) VALUES (1, 'La Granja XXL', 1, 'tok')").run();
  db.prepare('INSERT INTO ical_listing_properties (listingId, propertyId) VALUES (1, 1), (1, 2)').run();
  return db;
}

// specs/platforms/grouped-listing-price-grid.md rules 9, 10 — the report, its stamp, and the comparison on the shown values.
test('the model reads the live tariffs, and a later difference shows the reported value beside the new one', () => {
  const db = listingFixture();
  const model = priceGridModel.buildModel(db);
  const direct = db.prepare("SELECT id FROM platforms WHERE name = 'Direct'").get().id;
  const before = model.get(1);
  assert.equal(before.computable, true, before.reason);
  assert.deepEqual(before.seasons.map((s) => s.label), ['Très basse']);
  assert.equal(before.cleaningTotal, 110);
  assert.equal(before.seasons[0].byChannel[direct], 566);
  assert.equal(before.seasons[0].byChannel[db.prepare("SELECT id FROM platforms WHERE name = 'Booking'").get().id], 626);
  assert.equal(before.changed, false);
  assert.equal(before.reportedAt, null);
  assert.equal(before.channels[0].isDirect, true);

  assert.equal(model.markReported(1, 'stale').code, 'LISTING_PRICES_MOVED');
  const reported = model.markReported(1, before.stamp);
  assert.equal(reported.changed, false);
  assert.match(reported.reportedAt, /^\d{4}-\d{2}-\d{2}$/);

  db.prepare('UPDATE pricing_rules SET netTargetPerNight = 300 WHERE id = 1').run();
  const after = model.get(1);
  assert.equal(after.changed, true);
  assert.equal(after.seasons[0].reportedByChannel[direct], 566);
  assert.ok(after.seasons[0].byChannel[direct] > 566);
  assert.match(after.notice, /^Prix modifiés depuis le report du \d{2}\/\d{2}\/\d{4} : à saisir sur les plateformes\.$/);

  assert.equal(model.markReported(1, after.stamp).changed, false);
  assert.equal(model.get(99), null);

  // A cleaning option that is not attached to a property is not billed there, so it is not in the grid either.
  db.prepare('DELETE FROM property_options WHERE propertyId = 2').run();
  assert.equal(model.get(1).cleaningTotal, 80);
  db.close();
});

// specs/platforms/grouped-listing-price-grid.md rule 12 — the annexe's recipe applied, then the whole listing.
test('with the annexe recipe applied, the listing prices as the control case', () => {
  if (!requirePlugins(['tariff-recipes'])) return;
  const { createTariffRecipeModel } = require('../plugins/tariff-recipes/model');
  const { validateRecipe } = require('../plugins/tariff-recipes/store');
  const annexeRecipe = require('../plugins/tariff-recipes/recipes/annexe-granja.json');
  const db = listingFixture();
  db.prepare('DELETE FROM pricing_rules WHERE propertyId = 2').run();
  const recipe = validateRecipe(annexeRecipe).recipe;
  const recipes = createTariffRecipeModel(db, { getRecipe: (id) => (id === recipe.id ? recipe : null) });
  assert.equal(recipes.apply(2, 'annexe-granja').applied, true);
  const stored = JSON.parse(db.prepare('SELECT platformCleaningFees FROM properties WHERE id = 2').get().platformCleaningFees);
  assert.equal(stored.find((f) => f.platform === 'Airbnb').choresNet, 12.5);
  db.prepare("UPDATE properties SET platformCleaningFees = ? WHERE id = 1").run(JSON.stringify([{ platform: 'Airbnb', cleaningNet: 80, choresNet: 22.92, net: 102.92 }]));
  const out = priceGridModel.buildModel(db).get(1);
  const byName = Object.fromEntries(out.channels.map((c) => [c.name, c.id]));
  assert.deepEqual([out.seasons[0].byChannel[byName.Direct], out.seasons[0].byChannel[byName.Airbnb]], [566, 640]);
  db.close();
});
