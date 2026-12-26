// specs/reservations/composed-stay-shared-options.md rule 23 (loop dec3 insurance-5) — the insurance price a processor sets is the WHOLE stay's: a line sold on
// each property of a composed stay carries that property's share, so the guest never pays the whole-stay price twice.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');

  test.afterEach(fx.unregister);

  const insurance = (quote) => (quote.optionLines || []).filter((line) => line.optionId === 50).map((line) => line.totalPrice);
  const sum = (values) => Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100;

  test('rule 23 — a processor price on a line per property adds up to the stay-wide price', () => {
    const db = fx.seed();
    fx.addOption(db, { id: 50, title: 'Assurance annulation', priceType: 'percent_of_stay', stayWide: 1, extra: { isCancellationInsurance: 1, price: 4 }, prices: { 1: [4], 2: [4] } });
    fx.register(db);
    const comp = { plugin: fx.ID, mode: 'multi', properties: [{ propertyId: fx.GRANJA, occupied: true, adults: 5 }, { propertyId: fx.AVENTURA, occupied: true, adults: 4 }], extraBeds: [] };
    const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');
    const quote = (selectedOptions) => fx.quoteOf(db, comp, { adults: 9, kind: 'reservation', cancellationInsurancePriceOverride: 80, selectedOptions });
    assert.equal(sum(insurance(quote([{ optionId: 50, quantity: 1, stayWide: 1 }]))), 80);
    const onProperties = insurance(quote([{ optionId: 50, quantity: 1, propertyId: fx.GRANJA }, { optionId: 50, quantity: 1, propertyId: fx.AVENTURA }]));
    assert.equal(onProperties.length, 2);
    assert.equal(sum(onProperties), 80, `lines ${onProperties} must add up to 80`);
    assert.ok(typeof calculateReservationQuote === 'function');
  });

  test('rule 23 — the net insured line total counts every property line, not the first only', () => {
    const db = fx.seed();
    fx.addOption(db, { id: 50, title: 'Assurance annulation', priceType: 'percent_of_stay', stayWide: 1, extra: { isCancellationInsurance: 1, price: 4 }, prices: { 1: [4], 2: [4] } });
    fx.register(db);
    const comp = { plugin: fx.ID, mode: 'multi', properties: [{ propertyId: fx.GRANJA, occupied: true, adults: 5 }, { propertyId: fx.AVENTURA, occupied: true, adults: 4 }], extraBeds: [] };
    const quote = fx.quoteOf(db, comp, { adults: 9, kind: 'reservation', cancellationInsurancePriceOverride: 80, selectedOptions: [{ optionId: 50, quantity: 1, propertyId: fx.GRANJA }, { optionId: 50, quantity: 1, propertyId: fx.AVENTURA }] });
    assert.equal(insurance(quote).length, 2);
    assert.equal(quote.cancellationInsuredLineTotal, 80);
  });

  test('rule 23 — one line on one of two occupied properties carries the whole stay-wide price', () => {
    const db = fx.seed();
    fx.addOption(db, { id: 50, title: 'Assurance annulation', priceType: 'percent_of_stay', stayWide: 1, extra: { isCancellationInsurance: 1, price: 4 }, prices: { 1: [4], 2: [4] } });
    fx.register(db);
    const comp = { plugin: fx.ID, mode: 'multi', properties: [{ propertyId: fx.GRANJA, occupied: true, adults: 5 }, { propertyId: fx.AVENTURA, occupied: true, adults: 4 }], extraBeds: [] };
    const quote = fx.quoteOf(db, comp, { adults: 9, kind: 'reservation', cancellationInsurancePriceOverride: 80, selectedOptions: [{ optionId: 50, quantity: 1, propertyId: fx.GRANJA }] });
    assert.deepEqual(insurance(quote), [80]);
    assert.equal(quote.cancellationInsuredLineTotal, 80);
  });
}
