// specs/reservations/multi-property-stays.md rules 10, 13, 15, 16, 17, 18, 19, 20 — the price of several properties gathered on one fiche (multi) and of the
// whole domain (privatization): each property priced for the people placed there, its options sold from its own catalogue, its own defaults, the sum of the
// cautions, a tourist tax per property.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');
  const { todayIso } = require('../../../shared/localDate');
  const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
  const plugin = require('../index');
  const { ensureFeeOption } = require('../feeOption');

  const SCHEMA = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'schema.sql'), 'utf8');
  const ID = 'domain-privatization';
  const inDays = (days) => addDaysToIsoDate(todayIso(), days);
  const [D0, D2] = [inDays(60), inDays(62)];
  const RANGE = JSON.stringify([{ startDate: inDays(-365), endDate: inDays(730) }]);

  // Estiva: 6 beds, 4 included, +20 € a head above that, 1,50 € of tax, caution 500; Granja: 4 beds, 1 € of tax, caution 300; Lodge: 2 beds, caution 200.
  // Options: « Ménage » (Estiva 90 €, Granja 60 € by override — Lodge does not offer it), « Linge » per person per night (Estiva only, 5 €), « Bar » (Granja only).
  function seed() {
    const db = new Database(':memory:');
    db.exec(SCHEMA);
    const property = db.prepare(`INSERT INTO properties (id, name, maxGuests, maxBabies, singleBeds, doubleBeds, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit,
      touristTaxMode, touristTaxPerDayPerPerson, defaultCautionAmount, depositPercent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'per_stay', 'per_day_per_person', ?, ?, 50)`);
    property.run(1, 'Estiva', 6, 1, 2, 2, 4, 20, 1.5, 500);
    property.run(2, 'Granja', 4, 2, 2, 1, 4, 0, 1, 300);
    property.run(3, 'Lodge', 2, 0, 0, 1, 2, 0, 0, 200);
    const rule = db.prepare('INSERT INTO pricing_rules (id, propertyId, pricePerNight, dateRanges, minNights) VALUES (?, ?, ?, ?, ?)');
    rule.run(1, 1, 200, RANGE, 1);
    rule.run(2, 2, 150, RANGE, 3);
    rule.run(3, 3, 80, RANGE, 1);
    const option = db.prepare('INSERT INTO options (id, title, priceType, price, autoOptionType) VALUES (?, ?, ?, ?, ?)');
    option.run(1, 'Ménage', 'per_stay', 90, 'cleaning');
    option.run(2, 'Linge', 'per_person_per_night', 5, null);
    option.run(3, 'Bar', 'per_stay', 40, null);
    const link = db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)');
    [[1, 1], [2, 1], [1, 2], [2, 3]].forEach(([p, o]) => link.run(p, o));
    db.prepare('INSERT INTO property_option_prices (propertyId, optionId, price) VALUES (2, 1, 60)').run();
    applyPluginSchema(db, ID);
    return db;
  }

  function register(db) {
    registry.configure({ isActive: (id) => id === ID, allows: () => true });
    plugin.register(createContext(ID, { db, settingsModel: () => ({ get: () => '', set() {}, raw() {} }) }));
  }

  const FICHE = {
    startDate: D0, endDate: D2, checkInTime: '16:00', checkOutTime: '10:00', adults: 5, children: 0, babies: 0,
    selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '', kind: 'devis',
  };
  const MULTI = { plugin: ID, mode: 'multi', properties: [{ propertyId: 1, occupied: true, adults: 3 }, { propertyId: 2, occupied: true, adults: 2 }], extraBeds: [] };
  const ESTATE = { plugin: ID, mode: 'privatization', properties: [{ propertyId: 1, occupied: true, adults: 3 }, { propertyId: 2, occupied: true, adults: 2 }, { propertyId: 3, occupied: false }], extraBeds: [] };
  const quoteOf = (db, stayComposition, extra = {}) => calculateReservationQuote({ ...FICHE, propertyId: 1, db, stayComposition, ...extra });
  const alone = (db, propertyId, adults) => calculateReservationQuote({
    ...FICHE, db, propertyId, adults, children: 0, teens: 0, babies: 0, platform: 'direct',
  });
  const priceOf = (q) => q.nightlyBreakdown.reduce((s, n) => s + n.price, 0) + q.extraGuestSurcharge;

  test.afterEach(() => { registry.discard(ID); registry.reset(); });

  test('rule 10 — multi prices each chosen property for the people placed there, the price its own fiche shows', () => {
    const db = seed();
    register(db);
    const quote = quoteOf(db, MULTI);
    assert.equal(quote.composition.mode, 'multi');
    assert.deepEqual(quote.composition.lines.map((l) => l.label), ['Estiva', 'Granja']);
    assert.equal(quote.composition.subtotal, priceOf(alone(db, 1, 3)) + priceOf(alone(db, 2, 2)));
    assert.ok(quote.composition.subtotal < priceOf(alone(db, 1, 6)) + priceOf(alone(db, 2, 4)), 'a privatization would bill the full capacity');
  });

  test('rule 10 — a property above its included guests carries its own extra-guest surcharge', () => {
    const db = seed();
    register(db);
    const quote = quoteOf(db, { ...MULTI, properties: [{ propertyId: 1, occupied: true, adults: 6 }] }, { adults: 6 });
    assert.equal(quote.composition.subtotal, priceOf(alone(db, 1, 6)));
    assert.equal(priceOf(alone(db, 1, 6)), 2 * 200 + 40);
  });

  test('rule 15 — an option line is sold on its property, from that property\'s catalogue and price override', () => {
    const db = seed();
    register(db);
    const quote = quoteOf(db, MULTI, {
      selectedOptions: [{ optionId: 1, propertyId: 1, quantity: 1 }, { optionId: 1, propertyId: 2, quantity: 1 }],
    });
    const cleaning = quote.optionLines.filter((l) => l.optionId === 1);
    assert.deepEqual(cleaning.map((l) => [l.propertyId, l.totalPrice]), [[1, 90], [2, 60]]);
  });

  test('rule 15 — an option is never applied to a property that does not offer it', () => {
    const db = seed();
    register(db);
    const quote = quoteOf(db, MULTI, { selectedOptions: [{ optionId: 3, propertyId: 1, quantity: 1 }, { optionId: 3, propertyId: 2, quantity: 1 }] });
    assert.deepEqual(quote.optionLines.filter((l) => l.optionId === 3).map((l) => [l.optionId, l.propertyId]), [[3, 2]], 'the bar is Granja\'s only');
  });

  test('rule 16 — a per-person-per-night article counts the people placed in its property, times the nights', () => {
    const db = seed();
    register(db);
    const quote = quoteOf(db, MULTI, { selectedOptions: [{ optionId: 2, propertyId: 1, quantity: 1 }] });
    const line = quote.optionLines.find((l) => l.optionId === 2);
    assert.equal(line.totalPrice, 3 * 2 * 5, '3 people placed on Estiva, 2 nights, 5 €');
  });

  test('rule 17 — multi: each property\'s defaults apply to its own group; an offered one is « Comprise » there only', () => {
    const db = seed();
    db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (1, 1, 1), (2, 3, 0)').run();
    register(db);
    const quote = quoteOf(db, MULTI, { selectedOptions: [{ optionId: 1, propertyId: 1, quantity: 1, offered: true }, { optionId: 1, propertyId: 2, quantity: 1 }], offeredOptionIds: [1] });
    const groups = quote.composition.optionGroups;
    assert.deepEqual(groups.map((g) => [g.propertyId, g.defaults]), [
      [1, [{ optionId: 1, quantity: 1, offered: true }]],
      [2, [{ optionId: 3, quantity: 1, offered: false }]],
    ]);
    const lines = quote.optionLines.filter((l) => l.optionId === 1);
    assert.equal(lines.find((l) => l.propertyId === 1).includedInRate, true);
    assert.equal(lines.find((l) => l.propertyId === 2).includedInRate, undefined, 'offered on Estiva only');
  });

  test('rule 17 — privatization: the cleaning of each occupied property and its « Comprise » defaults, nothing else (amended 2026-12-07)', () => {
    const db = seed();
    db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (1, 2, 1), (2, 3, 1)').run();
    register(db);
    const groups = quoteOf(db, ESTATE).composition.optionGroups;
    assert.deepEqual(groups.map((g) => [g.propertyId, g.defaults]), [
      [1, [{ optionId: 1, quantity: 1, offered: false }, { optionId: 2, quantity: 1, offered: true }]],
      [2, [{ optionId: 1, quantity: 1, offered: false }, { optionId: 3, quantity: 1, offered: true }]],
    ], 'Lodge is blocked only: no group, no cleaning (Q2)');
  });

  test('rule 18 — the cleaning of each included property is billed at its own price', () => {
    const db = seed();
    register(db);
    const quote = quoteOf(db, ESTATE, { selectedOptions: [{ optionId: 1, propertyId: 1, quantity: 1 }, { optionId: 1, propertyId: 2, quantity: 1 }], discountPercent: 10, discountTarget: 'all' });
    const total = quote.optionLines.filter((l) => l.optionId === 1).reduce((s, l) => s + l.totalPrice, 0);
    assert.equal(total, 150 - 15, 'the 10 % discount aimed at everything is shared over both lines');
  });

  test('rule 19 — the caution of a composed stay is the sum of the cautions of the chosen or occupied properties', () => {
    const db = seed();
    register(db);
    assert.equal(quoteOf(db, MULTI).composition.cautionAmount, 800);
    assert.equal(quoteOf(db, ESTATE).composition.cautionAmount, 800, 'Lodge is blocked only: not occupied, no caution');
    assert.equal(quoteOf(db, { ...ESTATE, properties: [...ESTATE.properties.slice(0, 2), { propertyId: 3, occupied: true, adults: 0 }] }).composition.cautionAmount, 1000);
  });

  test('rule 20 — the tourist tax is one row per chosen property, on the people placed there', () => {
    const db = seed();
    register(db);
    const rows = quoteOf(db, MULTI).composition.touristTax.perProperty;
    assert.deepEqual(rows.map((r) => [r.propertyName, r.adults, r.share]), [['Estiva', 3, 9], ['Granja', 2, 4]]);
  });

  test('rule 12 — a multi stay under the strictest chosen minimum is flagged on the nights (the core refuses it, « Forcer » lifts it)', () => {
    const db = seed();
    register(db);
    const quote = quoteOf(db, MULTI);
    assert.equal(quote.minNightsBreached, true);
    assert.equal(quote.requiredMinNights, 3, 'Granja asks for 3 nights');
    assert.equal(quote.composition.minNights.propertyName, 'Granja');
    const privatization = quoteOf(db, ESTATE);
    assert.equal(privatization.minNightsBreached, false, 'a privatization only informs (privatization rule 15)');
  });

  test('rule 13 — the forfait is added to every privatization, once, at its per-night price', () => {
    const db = seed();
    register(db);
    const feeId = ensureFeeOption(db);
    assert.equal(ensureFeeOption(db), feeId, 'idempotent');
    db.prepare('UPDATE options SET price = 250 WHERE id = ?').run(feeId);
    const quote = quoteOf(db, ESTATE);
    const line = quote.optionLines.find((l) => l.optionId === feeId);
    assert.equal(line.totalPrice, 500, '2 nights × 250 €');
    assert.equal(line.mandatory, true);
    assert.equal(quote.composition.fee.amount, 500);
    assert.equal(quoteOf(db, MULTI).optionLines.some((l) => l.optionId === feeId), false, 'never on a multi fiche');
  });
}
