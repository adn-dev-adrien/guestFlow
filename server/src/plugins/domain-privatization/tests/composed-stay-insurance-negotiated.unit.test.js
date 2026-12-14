// specs/reservations/composed-stay-shared-options.md rule 4 (amended 2026-12-09, loop Dec r2 round 2 privatization-c1) — a « % du séjour » / insurance line sold on ONE property of a composed
// stay, under a negotiated price or a « Remise € » on the nights, bills what that property's own fiche bills at the same money: its nights share of (price − Σ surcharges), plus its own surcharge.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');
  const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');

  test.afterEach(fx.unregister);

  // 3 nights at 100 €, 3 included, 25 € / extra person / night: La Granja (5 adults) bills 150 € of surcharge, Aventura (4) 75 €.
  const setup = () => {
    const db = fx.seed();
    db.prepare("UPDATE properties SET basePriceIncludedGuests = 3, extraGuestPrice = 25, extraGuestPriceUnit = 'per_night'").run();
    fx.addOption(db, { id: 50, title: 'Assurance annulation', priceType: 'percent_of_stay', stayWide: 1, extra: { isCancellationInsurance: 1, price: 4 }, prices: { 1: [4], 2: [4] } });
    fx.register(db);
    return db;
  };
  const composition = (mode) => ({
    plugin: fx.ID, mode, properties: [{ propertyId: fx.GRANJA, occupied: true, adults: 5 }, { propertyId: fx.AVENTURA, occupied: true, adults: 4 }], extraBeds: [],
  });
  const insurance = (quote) => (quote.optionLines.find((line) => line.optionId === 50) || {}).totalPrice;
  const single = (db, propertyId, adults, money) => calculateReservationQuote({
    ...fx.FICHE, db, propertyId, adults, children: 0, teens: 0, babies: 0, platform: 'direct', kind: 'reservation', selectedOptions: [{ optionId: 50, quantity: 1 }], ...money,
  });

  for (const mode of ['multi', 'privatization']) {
    // Negotiated price N: each single is at the manual price (N − 225) / 2 on its nights.
    for (const price of [705, 825, 925]) {
      test(`rule 4 — ${mode}, negotiated ${price} €: the line on La Granja equals La Granja's own fiche at its nights share`, () => {
        const db = setup();
        const quote = fx.quoteOf(db, composition(mode), { adults: 9, kind: 'reservation', selectedOptions: [{ optionId: 50, quantity: 1, propertyId: fx.GRANJA }], customPrice: price });
        const own = single(db, fx.GRANJA, 5, { customPrice: (price - 225) / 2 });
        assert.equal(insurance(quote), insurance(own));
      });
      test(`rule 4 — ${mode}, negotiated ${price} €: a line on each property equals the two own fiches, and the sum is unchanged`, () => {
        const db = setup();
        const both = [{ optionId: 50, quantity: 1, propertyId: fx.GRANJA }, { optionId: 50, quantity: 1, propertyId: fx.AVENTURA }];
        const quote = fx.quoteOf(db, composition(mode), { adults: 9, kind: 'reservation', selectedOptions: both, customPrice: price });
        const lines = quote.optionLines.filter((line) => line.optionId === 50);
        const expected = [single(db, fx.GRANJA, 5, { customPrice: (price - 225) / 2 }), single(db, fx.AVENTURA, 4, { customPrice: (price - 225) / 2 })].map(insurance);
        assert.deepEqual(lines.map((line) => line.totalPrice), expected);
      });
    }
    // « Remise € » on the nights, split on the nights with the surcharge whole: each single takes half.
    for (const fixed of [60, 200]) {
      test(`rule 4 — ${mode}, « Remise € » ${fixed}: the line on La Granja equals La Granja's own fiche with half of the amount`, () => {
        const db = setup();
        const quote = fx.quoteOf(db, composition(mode), {
          adults: 9, kind: 'reservation', selectedOptions: [{ optionId: 50, quantity: 1, propertyId: fx.GRANJA }], discountFixedAmount: fixed, discountAmountCents: fixed * 100,
        });
        const own = single(db, fx.GRANJA, 5, { discountFixedAmount: fixed / 2, discountAmountCents: fixed * 50 });
        assert.equal(insurance(quote), insurance(own));
      });
    }
    // Rule 4 (2026-12-10, loop Dec r2 round 3 privatization-d2) — under Σ surcharges (225) the base is spread on the surcharges alone: the lines add up to the stay-wide line.
    for (const [price, wide] of [[200, 8], [100, 4], [0, 0]]) {
      test(`rule 4 — ${mode}, negotiated ${price} € (below the surcharges): a line on each property adds up to the stay-wide line ${wide}`, () => {
        const db = setup();
        const both = [{ optionId: 50, quantity: 1, propertyId: fx.GRANJA }, { optionId: 50, quantity: 1, propertyId: fx.AVENTURA }];
        const quote = fx.quoteOf(db, composition(mode), { adults: 9, kind: 'reservation', selectedOptions: both, customPrice: price });
        const lines = quote.optionLines.filter((line) => line.optionId === 50).map((line) => line.totalPrice);
        const sum = Math.round(lines.reduce((a, b) => a + b, 0) * 100) / 100;
        assert.equal(sum, wide);
        const stayWide = fx.quoteOf(db, composition(mode), { adults: 9, kind: 'reservation', selectedOptions: [{ optionId: 50, quantity: 1 }], customPrice: price });
        assert.equal(insurance(stayWide), wide);
      });
    }
  }
}
