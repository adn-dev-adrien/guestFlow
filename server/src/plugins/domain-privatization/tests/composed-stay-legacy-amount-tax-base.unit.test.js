// specs/reservations/composed-stay-solo-parity.md rule 13 (amended 2026-12-10, privatization-e2 = finance-devis-e1) and specs/pricing/pricing-components.md rule 16 (D-L2-6):
// a legacy « Remise € » (`discountAmountCents`) aimed at the nights or at Tout lowers a composed stay's PERCENTAGE tourist tax like it lowers each single fiche's,
// so the stay's tax is the sum of its single fiches' (the amount shared between them by their nights); the body is never refused.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');
  const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');

  test.afterEach(fx.unregister);

  const r2 = (x) => Math.round(Number(x || 0) * 100) / 100;
  const comp = (mode) => ({ plugin: fx.ID, mode, properties: [{ propertyId: fx.GRANJA, occupied: true, adults: 5 }, { propertyId: fx.AVENTURA, occupied: true, adults: 4 }], extraBeds: [] });
  const alone = (db, propertyId, adults, over) => calculateReservationQuote({
    ...fx.FICHE, db, propertyId, adults, children: 0, teens: 0, babies: 0, platform: 'direct', kind: 'reservation', ...over,
  });

  for (const mode of ['multi', 'privatization']) {
    for (const target of ['nights', 'all']) {
      for (const [amount, expected] of [[0, 27.33], [50, 24.93], [200, 18.27]]) {
        test(`rule 13 — ${mode}, legacy « Remise € » ${amount} on ${target}: the percentage tax is ${expected}, the sum of the single fiches`, () => {
          const db = fx.seed();
          db.prepare("UPDATE properties SET basePriceIncludedGuests = 3, extraGuestPrice = 25, extraGuestPriceUnit = 'per_night', touristTaxMode = 'percentage_accommodation', touristTaxPercentage = 5").run();
          fx.register(db);
          const legacy = (value) => (value ? { discountAmountCents: Math.round(value * 100), discountFixedAmount: value, discountTarget: target } : {});
          const quote = fx.quoteOf(db, comp(mode), { adults: 9, kind: 'reservation', ...legacy(amount) });
          const nights = [[fx.GRANJA, 5], [fx.AVENTURA, 4]].map(([pid, n]) => alone(db, pid, n, {}).nightlyBreakdown.reduce((sum, night) => sum + night.price, 0));
          const first = Math.round((amount * 100 * nights[0]) / (nights[0] + nights[1])) / 100;
          const shares = [first, r2(amount - first)];
          const singles = [[fx.GRANJA, 5], [fx.AVENTURA, 4]].map(([pid, n], i) => alone(db, pid, n, legacy(shares[i])));
          assert.equal(quote.touristTaxTotal, expected);
          assert.equal(quote.touristTaxTotal, r2(singles[0].touristTaxTotal + singles[1].touristTaxTotal), 'composed == Σ single fiches');
          assert.equal(quote.finalPrice, r2(singles[0].finalPrice + singles[1].finalPrice), 'the price follows the sum too');
          assert.equal(r2(quote.composition.touristTax.perProperty.reduce((sum, r) => sum + r.share, 0)), expected, 'the per-property rows');
        });
      }
    }
  }

  for (const mode of ['multi', 'privatization']) {
    for (const target of ['nights', 'all']) {
      test(`rule 13 — ${mode}, legacy « Réduction % » 10 AND « Remise € » 50 on ${target}: the amount wins as on a single fiche, the tax is 24.93, the sum of the single fiches`, () => {
        const db = fx.seed();
        db.prepare("UPDATE properties SET basePriceIncludedGuests = 3, extraGuestPrice = 25, extraGuestPriceUnit = 'per_night', touristTaxMode = 'percentage_accommodation', touristTaxPercentage = 5").run();
        fx.register(db);
        const both = (value) => ({ discountPercent: 10, discountAmountCents: Math.round(value * 100), discountFixedAmount: value, discountTarget: target });
        const quote = fx.quoteOf(db, comp(mode), { adults: 9, kind: 'reservation', ...both(50) });
        const nights = [[fx.GRANJA, 5], [fx.AVENTURA, 4]].map(([pid, n]) => alone(db, pid, n, {}).nightlyBreakdown.reduce((sum, night) => sum + night.price, 0));
        const first = Math.round((50 * 100 * nights[0]) / (nights[0] + nights[1])) / 100;
        const singles = [[fx.GRANJA, 5], [fx.AVENTURA, 4]].map(([pid, n], i) => alone(db, pid, n, both([first, r2(50 - first)][i])));
        assert.equal(quote.touristTaxTotal, 24.93);
        assert.equal(quote.touristTaxTotal, r2(singles[0].touristTaxTotal + singles[1].touristTaxTotal), 'composed == Σ single fiches');
        assert.equal(quote.finalPrice, r2(singles[0].finalPrice + singles[1].finalPrice), 'the price follows the sum too');
      });
    }
  }

  for (const mode of ['multi', 'privatization']) {
    for (const target of ['nights', 'all']) {
      for (const pct of [10, 30]) {
        test(`rule 13 — ${mode}, legacy « Réduction % » ${pct} on ${target}: the percentage tax is the sum of the single fiches (a percentage is never counted twice)`, () => {
          const db = fx.seed();
          db.prepare("UPDATE properties SET basePriceIncludedGuests = 3, extraGuestPrice = 25, extraGuestPriceUnit = 'per_night', touristTaxMode = 'percentage_accommodation', touristTaxPercentage = 5").run();
          fx.register(db);
          const over = { discountPercent: pct, discountTarget: target };
          const quote = fx.quoteOf(db, comp(mode), { adults: 9, kind: 'reservation', ...over });
          const singles = [[fx.GRANJA, 5], [fx.AVENTURA, 4]].map(([pid, n]) => alone(db, pid, n, over));
          assert.equal(quote.touristTaxTotal, r2(singles[0].touristTaxTotal + singles[1].touristTaxTotal), 'composed == Σ single fiches');
          assert.equal(quote.finalPrice, r2(singles[0].finalPrice + singles[1].finalPrice), 'the price follows the sum too');
        });
      }
    }
  }
}
