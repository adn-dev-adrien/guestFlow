// specs/platforms/grouped-platform-listings.md rules 14-19 — a composed reservation on a platform: the platform statement's pinned rent is shared over the properties on their tariff
// prices (to the cent), the percentage tourist tax follows each share, the guests added since the statement owe their surcharge property by property, and the platform's own
// deposit rules apply; a composed devis stays direct.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');
  const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');
  const { detailOf } = require('../pricing');
  const { channelRefusal } = require('../save');

  test.afterEach(fx.unregister);

  // Granja 100 €/night (300 € for 3 nights), Aventura 50 €/night (150 €): tariff 450 €. « Booking » collects nothing itself (owner mode: the tax is ours, collected on arrival).
  function seed({ tax = 'none', included = 4, extra = 0 } = {}) {
    const db = fx.seed();
    db.prepare("UPDATE pricing_rules SET pricePerNight = 50 WHERE propertyId = ?").run(fx.AVENTURA);
    db.prepare("UPDATE properties SET touristTaxMode = ?, touristTaxPercentage = 5, basePriceIncludedGuests = ?, extraGuestPrice = ?, extraGuestPriceUnit = 'per_night'").run(tax, included, extra);
    db.prepare("INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform, platformTakesDeposit) VALUES ('Booking', 0, 0, 0), ('Airbnb', 0, 0, 1)").run();
    fx.register(db);
    return db;
  }
  const composition = (granja = 5, aventura = 3) => ({ ...fx.composition('multi', granja, aventura) });
  const onPlatform = (db, extra = {}, party = [5, 3]) => calculateReservationQuote({
    ...fx.FICHE, kind: 'reservation', propertyId: fx.GRANJA, db, adults: party[0] + party[1], stayComposition: composition(...party), platform: 'Booking', ...extra,
  });
  const cents = (euros) => Math.round(euros * 100);
  const lineOf = (quote, propertyId) => quote.composition.lines.find((line) => line.kind === 'property' && line.propertyId === propertyId);

  test('rule 15 — before the statement is typed, each property keeps its tariff price', () => {
    const quote = onPlatform(seed());
    assert.equal(lineOf(quote, fx.GRANJA).amount, 300);
    assert.equal(lineOf(quote, fx.AVENTURA).amount, 150);
    assert.equal(quote.totalPrice, 450);
  });

  test('rule 15 — the pinned rent is shared on the tariff prices to the cent, the remainder on the last property', () => {
    const db = seed();
    const quote = onPlatform(db, { platformGrossAmount: 460 });
    const [granja, aventura] = [lineOf(quote, fx.GRANJA).amount, lineOf(quote, fx.AVENTURA).amount];
    assert.equal(granja, 306.67);
    assert.equal(aventura, 153.33);
    assert.equal(cents(granja) + cents(aventura), 46000);
    assert.equal(quote.finalPrice, 460);
    assert.equal(quote.composition.accommodationTotal, 460);
  });

  test('rule 15 — the stored parts and their nights follow the shares, whose sum is the rent', () => {
    const db = seed();
    const quote = onPlatform(db, { platformGrossAmount: 460 });
    const saved = detailOf(quote.composition);
    const prices = saved.parts.map((part) => cents(part.price));
    assert.deepEqual(prices, [30667, 15333]);
    saved.parts.forEach((part) => {
      assert.equal(part.nights.length, 3);
      assert.equal(part.nights.reduce((sum, night) => sum + cents(night.price), 0), cents(part.price));
    });
  });

  test('rule 15 — a pinned rent equal to the tariff changes nothing', () => {
    const quote = onPlatform(seed(), { platformGrossAmount: 450 });
    assert.equal(lineOf(quote, fx.GRANJA).amount, 300);
    assert.equal(lineOf(quote, fx.AVENTURA).amount, 150);
  });

  test('rule 16 — the percentage tax of each property is on its share of the pinned rent, never on its tariff nights', () => {
    const db = seed({ tax: 'percentage_accommodation' });
    const quote = onPlatform(db, { platformGrossAmount: 460 });
    const alone = (propertyId, adults, share) => calculateReservationQuote({
      ...fx.FICHE, kind: 'reservation', db, propertyId, adults, children: 0, teens: 0, babies: 0, platform: 'direct', customPrice: share,
    }).touristTaxTotal;
    const rows = quote.composition.touristTax.perProperty;
    assert.equal(rows.find((r) => r.propertyId === fx.GRANJA).share, alone(fx.GRANJA, 5, 306.67));
    assert.equal(rows.find((r) => r.propertyId === fx.AVENTURA).share, alone(fx.AVENTURA, 3, 153.33));
    const tariff = onPlatform(db);
    assert.notEqual(quote.composition.touristTax.total, tariff.composition.touristTax.total);
    assert.equal(quote.touristTaxTotal, quote.composition.touristTax.total);
    const saved = detailOf(quote.composition);
    assert.deepEqual(saved.parts.map((part) => part.touristTax), rows.map((row) => row.share));
  });

  test('rule 17 — the guests added since the statement owe the surcharge of the live party less the paid one, property by property', () => {
    // Two guests included, 25 €/night each beyond. Paid: 6 people, placed as 5 on Granja and 1 on Aventura; live: 5 + 4.
    const db = seed({ included: 2, extra: 25 });
    const quote = onPlatform(db, { platformGrossAmount: 500, platformPaidGuests: 6 }, [5, 4]);
    // Aventura: 4 live -> 2 beyond, 1 paid -> 0 beyond: 2 guests added x 25 x 3 nights. Granja: no one added.
    assert.equal(quote.extraGuestComplementSurcharge, 150);
    assert.equal(quote.extraGuestInBrutSurcharge, 0);
    const rows = quote.composition.lines.filter((line) => line.kind === 'extraGuests');
    assert.deepEqual(rows.map((row) => [row.propertyId, row.amount]), [[fx.AVENTURA, 150]]);
    assert.equal(quote.finalPrice, 650);
  });

  test('rule 17 — offering the added guests of a property takes them off the total, the paid party never', () => {
    const db = seed({ included: 2, extra: 25 });
    const offered = { ...composition(5, 4), properties: composition(5, 4).properties.map((row) => (row.propertyId === fx.AVENTURA ? { ...row, extraGuestSurchargeOffered: true } : row)) };
    const quote = onPlatform(db, { platformGrossAmount: 500, platformPaidGuests: 6, stayComposition: offered }, [5, 4]);
    assert.equal(quote.extraGuestComplementSurcharge, 0);
    assert.equal(quote.finalPrice, 500);
  });

  test('rule 17 — no one added: the pinned rent alone is the total', () => {
    const db = seed({ included: 2, extra: 25 });
    const quote = onPlatform(db, { platformGrossAmount: 500, platformPaidGuests: 8 }, [5, 3]);
    assert.equal(quote.extraGuestComplementSurcharge, 0);
    assert.equal(quote.finalPrice, 500);
  });

  test('rule 17 — the tax of the added guests is what the live party owes beyond the paid one, on each property', () => {
    const db = seed({ tax: 'per_day_per_person' });
    db.prepare('UPDATE properties SET touristTaxPerDayPerPerson = 2');
    db.prepare('UPDATE properties SET touristTaxPerDayPerPerson = 2').run();
    db.prepare("UPDATE platforms SET collectsTouristTax = 1, touristTaxRemittedByPlatform = 1 WHERE name = 'Booking'").run();
    const quote = onPlatform(db, { platformGrossAmount: 450, platformPaidGuests: 6, platformPaidAdults: 6, platformPaidOccupants: 6 }, [5, 4]);
    // The platform remits the tax of the 6 it sold; the 3 added adults owe 2 € x 3 nights each.
    assert.equal(quote.touristTaxAddedGuestsAmount, 18);
  });

  test('rule 18 — a composed stay on a platform takes the platform\'s deposit rules, never the plugin\'s own schedule', () => {
    const db = seed();
    db.prepare("UPDATE properties SET depositEnabled = 1").run();
    const direct = calculateReservationQuote({
      ...fx.FICHE, kind: 'reservation', propertyId: fx.GRANJA, db, adults: 8, stayComposition: composition(), platform: 'direct',
    });
    assert.ok(direct.depositAmount > 0, 'a direct composed stay keeps the plugin schedule');
    const withoutDeposit = onPlatform(db, { platformGrossAmount: 450, platformTakesDeposit: false });
    assert.equal(withoutDeposit.depositAmount, 0);
    const withDeposit = onPlatform(db, { platformGrossAmount: 450, platformTakesDeposit: true });
    const planned = withDeposit.depositAmount / (withDeposit.depositAmount + withDeposit.balanceAmount);
    assert.equal(Math.round(planned * 100), 50, 'the property\'s own 50 %, not the plugin\'s 30 %');
  });

  test('rule 19 — the commission and the net total stay fiche-level: the pinned rent less the commission, whatever the split', () => {
    const db = seed();
    const single = calculateReservationQuote({
      ...fx.FICHE, kind: 'reservation', propertyId: fx.GRANJA, db, adults: 5, platform: 'Booking', platformGrossAmount: 460, platformCommissionAmount: 46,
    });
    const composed = onPlatform(db, { platformGrossAmount: 460, platformCommissionAmount: 46 });
    assert.equal(composed.sejourNetTotal, single.sejourNetTotal);
    assert.equal(composed.sejourNetTotal, 414);
  });

  test('rule 14 — a composed reservation may carry a platform channel, a composed devis stays direct', () => {
    assert.deepEqual(channelRefusal('Booking', 'reservation'), []);
    assert.deepEqual(channelRefusal('Booking'), []);
    assert.equal(channelRefusal('Booking', 'devis')[0].code, 'COMPOSED_STAY_DIRECT_ONLY');
    assert.deepEqual(channelRefusal('direct', 'devis'), []);
  });
}
