// specs/plugins/meetch-cancellation-insurance.md rule 31 — on a composed stay the insured booking is the whole stay without the insurance lines, whatever they are
// priced, and the lines add up to the processor's premium to the cent.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');

  test.afterEach(fx.unregister);

  const cents = (euros) => Math.round(euros * 100);

  test('rule 31 — composed stay: no line insures itself, the lines add up to the premium', () => {
    const db = fx.seed();
    [133.33, 77.77].forEach((rate, index) => db.prepare('UPDATE pricing_rules SET pricePerNight = ? WHERE id = ?').run(rate, index + 1));
    fx.addOption(db, { id: 50, title: 'Assurance annulation', priceType: 'percent_of_stay', stayWide: 1, extra: { isCancellationInsurance: 1, price: 4 }, prices: { 1: [4], 2: [4] } });
    fx.addOption(db, { id: 51, title: 'Ménage', priceType: 'per_stay', extra: { price: 45.55 }, prices: { 1: [45.55], 2: [45.55] } });
    fx.register(db);
    const comp = { plugin: fx.ID, mode: 'multi', properties: [1, 2].map((propertyId) => ({ propertyId, occupied: true, adults: 3 })), extraBeds: [] };
    const quoteAt = (price) => fx.quoteOf(db, comp, {
      adults: 6, kind: 'reservation', cancellationInsurancePriceOverride: price, cancellationInsuranceExempt: true, cancellationInsuranceSplit: { premium: price, marginVatRate: 0 },
      selectedOptions: [...[1, 2].map((propertyId) => ({ optionId: 50, quantity: 1, propertyId })), { optionId: 51, quantity: 1, propertyId: 1 }],
    });
    const insured = quoteAt(0).cancellationInsuredBookingAmount;
    assert.ok(insured > 0);
    const premium = Math.round(insured * 5.5) / 100;
    const quote = quoteAt(premium);
    assert.equal(quote.cancellationInsuredBookingAmount, insured);
    const lines = quote.optionLines.filter((line) => line.optionId === 50);
    assert.equal(lines.length, 2);
    assert.equal(lines.reduce((sum, line) => sum + cents(line.totalPrice), 0), cents(premium));
    assert.equal(cents(quote.finalPrice), cents(insured) + cents(premium));
  });
}
