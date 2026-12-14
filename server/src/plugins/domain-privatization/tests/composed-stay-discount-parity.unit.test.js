// specs/reservations/composed-stay-solo-parity.md rules 1 and 5ter (amended 2026-12-09, loop Dec r1 privatization-4) — « Remise % » never takes anything off the extra-guest
// surcharge of a composed fiche, exactly like a one-property fiche: the composed stay costs what the properties' own fiches cost, in multi and in privatization.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');
  const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');

  test.afterEach(fx.unregister);

  for (const mode of ['multi', 'privatization']) {
    for (const unit of ['per_night', 'per_stay']) {
      test(`rule 1 — 10 % on a ${mode} stay (surcharge ${unit}) equals the sum of the properties' own fiches, tourist tax unchanged`, () => {
        const db = fx.seed();
        db.prepare("UPDATE properties SET basePriceIncludedGuests = 3, extraGuestPrice = 25, extraGuestPriceUnit = ?, touristTaxMode = 'per_day_per_person', touristTaxPerDayPerPerson = 1.1, defaultCheckIn = '16:00', defaultCheckOut = '10:00'").run(unit);
        fx.register(db);
        const comp = { plugin: fx.ID, mode, properties: [{ propertyId: fx.GRANJA, occupied: true, adults: 5 }, { propertyId: fx.AVENTURA, occupied: true, adults: 4 }], extraBeds: [] };
        const alone = (propertyId, adults, discountPercent) => calculateReservationQuote({
          ...fx.FICHE, db, propertyId, adults, children: 0, teens: 0, babies: 0, platform: 'direct', discountPercent, kind: 'reservation',
        });
        for (const discount of [0, 10]) {
          const quote = fx.quoteOf(db, comp, { adults: 9, discountPercent: discount, kind: 'reservation' });
          const granja = alone(fx.GRANJA, 5, discount);
          const aventura = alone(fx.AVENTURA, 4, discount);
          assert.equal(quote.finalPrice, Math.round((granja.finalPrice + aventura.finalPrice) * 100) / 100, `discount ${discount}`);
          assert.equal(quote.composition.accommodationTotal, quote.finalPrice, 'the card shows what the save stores');
          assert.deepEqual(quote.composition.touristTax.perProperty.map((r) => r.share), [granja.touristTaxTotal, aventura.touristTaxTotal]);
        }
      });
    }
  }

  test('rule 1 — a fixed « Remise € » on the nights leaves the surcharge whole too', () => {
    const db = fx.seed();
    db.prepare("UPDATE properties SET basePriceIncludedGuests = 3, extraGuestPrice = 25, extraGuestPriceUnit = 'per_night', defaultCheckIn = '16:00', defaultCheckOut = '10:00'").run();
    fx.register(db);
    const comp = { plugin: fx.ID, mode: 'multi', properties: [{ propertyId: fx.GRANJA, occupied: true, adults: 5 }, { propertyId: fx.AVENTURA, occupied: true, adults: 4 }], extraBeds: [] };
    const none = fx.quoteOf(db, comp, { adults: 9, kind: 'reservation' });
    const off = fx.quoteOf(db, comp, { adults: 9, kind: 'reservation', discountFixedAmount: 40, discountTarget: 'nights' });
    assert.equal(Math.round((none.finalPrice - off.finalPrice) * 100) / 100, 40);
  });
}
