// specs/reservations/composed-stay-solo-parity.md rule 4 (amended 2026-12-09, D-L2-1) — under a negotiated price a composed stay's percentage tourist tax is the sum of the
// one-property fiches' own: each property's base keeps the nights of its negotiated share (the extra-guest surcharge is never a percentage base), and the stay discount follows.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');
  const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');

  test.afterEach(fx.unregister);

  // 5 %, 3 nights at 100 €, 3 guests included, 25 € per extra guest and night: Granja 5 adults (300 + 150), Aventura 4 adults (300 + 75).
  function seed() {
    const db = fx.seed();
    db.prepare("UPDATE properties SET basePriceIncludedGuests = 3, extraGuestPrice = 25, extraGuestPriceUnit = 'per_night', touristTaxMode = 'percentage_accommodation', touristTaxPercentage = 5").run();
    return db;
  }
  const composition = (mode, aventuraOccupied = true) => ({
    plugin: fx.ID,
    mode,
    properties: [{ propertyId: fx.GRANJA, occupied: true, adults: 5 }, { propertyId: fx.AVENTURA, occupied: aventuraOccupied, adults: aventuraOccupied ? 4 : 0 }],
    extraBeds: [],
  });
  const alone = (db, propertyId, adults, extra) => calculateReservationQuote({
    ...fx.FICHE, db, propertyId, adults, children: 0, teens: 0, babies: 0, platform: 'direct', ...extra,
  });
  const discountOf = (amount) => (amount > 0 ? { stayDiscount: { mode: 'amount', value: amount } } : {});

  // [stay discount €, expected tax]: the figures of the auditor, the same money as two single fiches at a manual 240 € on their nights.
  for (const [discount, expected] of [[0, 21.87], [150, 17.19], [300, 12.54]]) {
    for (const mode of ['multi', 'privatization']) {
      test(`rule 4 — ${mode}, negotiated 705 €, stay discount ${discount} €: the tax is the sum of the two one-property fiches (${expected})`, () => {
        const db = seed();
        fx.register(db);
        const quote = fx.quoteOf(db, composition(mode), { adults: 9, customPrice: 705, ...discountOf(discount) });
        // A single fiche's discount is the one its own price carries: the amount split by price (390 / 315 of 705).
        const [granjaDiscount, aventuraDiscount] = [Math.round(discount * 390 / 705 * 100) / 100, 0];
        const granja = alone(db, fx.GRANJA, 5, { customPrice: 240, ...discountOf(granjaDiscount) });
        const aventura = alone(db, fx.AVENTURA, 4, { customPrice: 240, ...discountOf(Math.round((discount - granjaDiscount + aventuraDiscount) * 100) / 100) });
        const singles = Math.round((granja.touristTaxTotal + aventura.touristTaxTotal) * 100) / 100;
        assert.equal(singles, expected, 'the auditor\'s figure for the two single fiches');
        assert.equal(quote.composition.touristTax.total, expected);
        assert.equal(quote.touristTaxTotal, expected);
      });
    }
  }

  test('rule 4 — privatization with Aventura blocked, negotiated 750 €: the tax is the one of Granja alone (13,65)', () => {
    const db = seed();
    fx.register(db);
    const quote = fx.quoteOf(db, composition('privatization', false), { adults: 5, customPrice: 750 });
    assert.equal(quote.composition.touristTax.total, 13.65);
    assert.equal(quote.touristTaxTotal, 13.65);
  });

  test('rule 4 — the negotiated price equal to the list price taxes what the list price taxes', () => {
    const db = seed();
    fx.register(db);
    const plain = fx.quoteOf(db, composition('multi'), { adults: 9 });
    const negotiated = fx.quoteOf(db, composition('multi'), { adults: 9, customPrice: plain.totalPrice });
    assert.equal(plain.touristTaxTotal, 27.33);
    assert.equal(negotiated.touristTaxTotal, 27.33);
  });
}
