// specs/reservations/composed-stay-shared-options.md rule 4 + composed-stay-solo-parity.md rule 1 (loop Dec r2 privatization-8) — a « % du séjour » line sold on a property of a
// composed stay is a percentage of THAT property's accommodation, exactly what its own one-property fiche bills; a line on each property bills what the stay-wide line bills.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');
  const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');

  test.afterEach(fx.unregister);

  const setup = (stayWide) => {
    const db = fx.seed();
    db.prepare("UPDATE properties SET basePriceIncludedGuests = 3, extraGuestPrice = 25, extraGuestPriceUnit = 'per_night'").run();
    fx.addOption(db, { id: 50, title: 'Assurance annulation', priceType: 'percent_of_stay', stayWide, extra: { isCancellationInsurance: 1, price: 4 }, prices: { 1: [4], 2: [4] } });
    fx.register(db);
    return db;
  };
  const insurance = (quote) => (quote.optionLines || []).filter((line) => line.optionId === 50).map((line) => line.totalPrice);
  const sum = (values) => Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100;

  for (const mode of ['multi', 'privatization']) {
    for (const extra of [{}, { discountPercent: 10 }, { customPrice: 700 }]) {
      test(`rule 4 — ${mode} ${JSON.stringify(extra)}: a line on each property bills what the two single fiches bill, and what the stay-wide line bills`, () => {
        const db = setup(1);
        const comp = { plugin: fx.ID, mode, properties: [{ propertyId: fx.GRANJA, occupied: true, adults: 5 }, { propertyId: fx.AVENTURA, occupied: true, adults: 4 }], extraBeds: [] };
        const onProperties = fx.quoteOf(db, comp, {
          adults: 9, kind: 'reservation', ...extra, selectedOptions: [{ optionId: 50, quantity: 1, propertyId: fx.GRANJA }, { optionId: 50, quantity: 1, propertyId: fx.AVENTURA }],
        });
        const wide = fx.quoteOf(db, comp, { adults: 9, kind: 'reservation', ...extra, selectedOptions: [{ optionId: 50, quantity: 1, stayWide: 1 }] });
        assert.equal(sum(insurance(onProperties)), sum(insurance(wide)), 'property lines = the stay-wide line');
        if (!extra.customPrice) {
          const alone = (propertyId, adults) => calculateReservationQuote({
            ...fx.FICHE, db, propertyId, adults, children: 0, teens: 0, babies: 0, platform: 'direct', kind: 'reservation', ...extra, selectedOptions: [{ optionId: 50, quantity: 1 }],
          });
          assert.deepEqual(insurance(onProperties), [insurance(alone(fx.GRANJA, 5))[0], insurance(alone(fx.AVENTURA, 4))[0]], 'each = its own fiche');
        }
      });
    }
  }

  // loop Dec r3 pricing-r3-1 — a blocked (priced, unoccupied) property keeps its share of the base: the occupied property's line is rate x ITS share, never the whole negotiated price.
  test('rule 4 — a blocked property: the line on the occupied one bills rate x its own share of a negotiated price', () => {
    const db = setup(1);
    const comp = { plugin: fx.ID, mode: 'privatization', properties: [{ propertyId: fx.GRANJA, occupied: true, adults: 5 }, { propertyId: fx.AVENTURA, occupied: false, adults: 0 }], extraBeds: [] };
    const on = (propertyId) => sum(insurance(fx.quoteOf(db, comp, {
      adults: 5, kind: 'reservation', customPrice: 700, selectedOptions: [propertyId ? { optionId: 50, quantity: 1, propertyId } : { optionId: 50, quantity: 1, stayWide: 1 }],
    })));
    const wide = on(null);
    const onGranja = on(fx.GRANJA);
    // 4 % of Granja's own part of the 700 € — its nights share of (700 − 150 surcharge) = 275 €, plus its 150 € surcharge (privatization-c1) = 425 € → 17 €; the stay-wide line bills 4 % of the whole 700 €.
    assert.equal(onGranja, 17);
    assert.equal(wide, 28);
  });
}
