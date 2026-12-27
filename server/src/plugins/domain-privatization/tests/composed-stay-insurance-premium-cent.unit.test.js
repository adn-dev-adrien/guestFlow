// specs/payments/cancellation-insurance.md rule 36 (loop dec3 round 2, r2-insurance-3) — on a composed stay of three lodgings the premium is spread over the PRICE shares, so a
// line never carries more premium than its price and the premiums add up to the processor's premium to the cent.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');

  test.afterEach(fx.unregister);

  // Three occupied lodgings at 1 €, 1 300 € and 1 100 € a night: the insurance bases are far apart, so the rounded shares of the price and of the premium part ways.
  const quoteOf = (price, premium) => {
    const db = fx.seed();
    db.prepare(`INSERT INTO properties (id, name, maxGuests, maxBabies, singleBeds, doubleBeds, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit, touristTaxMode, defaultCautionAmount, depositPercent)
      VALUES (3, 'Tiers', 4, 2, 2, 4, 4, 0, 'per_stay', 'none', 100, 50)`).run();
    db.prepare('INSERT INTO pricing_rules (id, propertyId, pricePerNight, dateRanges, minNights) VALUES (3, 3, 100, ?, 1)').run(JSON.stringify([{ startDate: fx.inDays(-365), endDate: fx.inDays(730) }]));
    [1, 1300, 1100].forEach((rate, index) => db.prepare('UPDATE pricing_rules SET pricePerNight = ? WHERE id = ?').run(rate, index + 1));
    fx.addOption(db, { id: 50, title: 'Assurance annulation', priceType: 'percent_of_stay', stayWide: 1, extra: { isCancellationInsurance: 1, price: 4 }, prices: { 1: [4], 2: [4], 3: [4] } });
    fx.register(db);
    const comp = { plugin: fx.ID, mode: 'multi', properties: [1, 2, 3].map((propertyId) => ({ propertyId, occupied: true, adults: 3 })), extraBeds: [] };
    const quote = fx.quoteOf(db, comp, {
      adults: 9, kind: 'reservation', cancellationInsurancePriceOverride: price, cancellationInsuranceExempt: true,
      cancellationInsuranceSplit: { premium, marginVatRate: 20 }, selectedOptions: [1, 2, 3].map((propertyId) => ({ optionId: 50, quantity: 1, propertyId })),
    });
    return quote.optionLines.filter((line) => line.optionId === 50);
  };
  const cents = (euros) => Math.round(euros * 100);

  test('rule 36 — 80,41 € with a premium of 80,31 € on three lodgings: the premiums add up to 80,31 €, no line over its price', () => {
    const lines = quoteOf(80.41, 80.31);
    assert.equal(lines.length, 3);
    assert.equal(lines.reduce((sum, line) => sum + cents(line.totalPrice), 0), 8041);
    assert.equal(lines.reduce((sum, line) => sum + line.insurancePremiumCents, 0), 8031);
    lines.forEach((line) => assert.ok(line.insurancePremiumCents <= cents(line.totalPrice), `${line.totalPrice} € line carries ${line.insurancePremiumCents} cents of premium`));
  });

  test('rule 36 — a sweep of prices and premiums: the premiums always add up, no line over its price', () => {
    for (let price = 8000; price < 8040; price += 3) {
      for (const margin of [10, 30, 50]) {
        const lines = quoteOf(price / 100, (price - margin) / 100);
        fx.unregister();
        assert.equal(lines.reduce((sum, line) => sum + line.insurancePremiumCents, 0), price - margin, `${price} / ${price - margin}`);
        lines.forEach((line) => assert.ok(line.insurancePremiumCents <= cents(line.totalPrice)));
      }
    }
  });
}
