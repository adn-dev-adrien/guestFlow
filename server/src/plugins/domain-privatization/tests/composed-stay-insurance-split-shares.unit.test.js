// specs/payments/cancellation-insurance.md rule 36 (loop dec3 insurance-8, round 2) — on a composed stay the split of a processor-priced insurance line is shared
// over the property lines: the premiums add up to the processor's premium and the margins to price − premium, to the cent.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');

  test.afterEach(fx.unregister);

  const comp = { plugin: fx.ID, mode: 'multi', properties: [{ propertyId: fx.GRANJA, occupied: true, adults: 5 }, { propertyId: fx.AVENTURA, occupied: true, adults: 4 }], extraBeds: [] };
  const quoteOf = (selectedOptions, price = 80, premium = 60) => {
    const db = fx.seed();
    fx.addOption(db, { id: 50, title: 'Assurance annulation', priceType: 'percent_of_stay', stayWide: 1, extra: { isCancellationInsurance: 1, price: 4 }, prices: { 1: [4], 2: [4] } });
    fx.register(db);
    return fx.quoteOf(db, comp, {
      adults: 9, kind: 'reservation', cancellationInsurancePriceOverride: price, cancellationInsuranceExempt: true,
      cancellationInsuranceSplit: { premium, marginVatRate: 20 }, selectedOptions,
    });
  };
  const lines = (quote) => quote.optionLines.filter((line) => line.optionId === 50);
  const cents = (euros) => Math.round(euros * 100);

  test('rule 36 — a line on each property: premiums add up to the premium, margins to price − premium', () => {
    const both = lines(quoteOf([{ optionId: 50, quantity: 1, propertyId: fx.GRANJA }, { optionId: 50, quantity: 1, propertyId: fx.AVENTURA }]));
    assert.equal(both.length, 2);
    assert.equal(both.reduce((s, l) => s + l.insurancePremiumCents, 0), 6000);
    assert.equal(both.reduce((s, l) => s + (cents(l.totalPrice) - l.insurancePremiumCents), 0), 2000);
  });

  test('rule 36 — shares add up to the cent when the premium does not divide', () => {
    const both = lines(quoteOf([{ optionId: 50, quantity: 1, propertyId: fx.GRANJA }, { optionId: 50, quantity: 1, propertyId: fx.AVENTURA }], 80.01, 33.33));
    assert.equal(both.reduce((s, l) => s + l.insurancePremiumCents, 0), 3333);
    assert.equal(both.reduce((s, l) => s + cents(l.totalPrice), 0), 8001);
  });

  test('rule 36 — one line on one of two properties carries the whole premium', () => {
    const [line] = lines(quoteOf([{ optionId: 50, quantity: 1, propertyId: fx.GRANJA }]));
    assert.deepEqual([line.totalPrice, line.insurancePremiumCents], [80, 6000]);
  });
}
