// specs/reservations/composed-stay-solo-parity.md rules 10-11 — the early arrival of a composed stay is stored as ONE line (the sum), so replaying it must not read that sum
// as each property's own fixed price; and one stay bills one line per timed type, whatever the number of articles that reach the loop.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');

  test.afterEach(fx.unregister);

  const early = (quote) => quote.optionLines.filter((l) => l.autoOptionType === 'early_check_in');
  const replayOf = (quote) => quote.optionLines.map((l) => ({ optionId: l.optionId, unitPrice: l.unitPrice, stayWide: l.stayWide ? 1 : 0, propertyId: l.propertyId ?? null }));
  const at14 = { adults: 6, checkInTime: '14:00', checkOutTime: '10:00' };
  const estate = fx.composition('privatization', 4, 2);
  const fixed = { autoOptionType: 'early_check_in', autoEnabled: 1, autoPricingMode: 'fixed', autoFullNightThreshold: '10:00' };

  function seed(articles) {
    const db = fx.seed();
    db.prepare("UPDATE properties SET defaultCheckIn = '16:00', defaultCheckOut = '10:00'").run();
    articles.forEach((a) => fx.addOption(db, { title: 'Arrivée anticipée', ...a }));
    return db;
  }

  for (const [label, articles] of [
    ['one article linked to both properties', [{ id: 40, extra: { ...fixed, price: 30 }, prices: { [fx.GRANJA]: [30], [fx.AVENTURA]: [30] } }]],
    ['two articles, one per property', [
      { id: 40, extra: { ...fixed, price: 30 }, prices: { [fx.GRANJA]: [30] } },
      { id: 41, extra: { ...fixed, price: 30 }, prices: { [fx.AVENTURA]: [30] } },
    ]],
  ]) {
    test(`fixed price — ${label}: 60 € at the first quote, still 60 € replayed with the stored line`, () => {
      const db = seed(articles);
      fx.register(db);
      const first = fx.quoteOf(db, estate, at14);
      assert.equal(early(first).length, 1);
      assert.equal(early(first)[0].totalPrice, 60);
      const again = fx.quoteOf(db, estate, { ...at14, lockedOptionLines: replayOf(first) });
      assert.equal(early(again)[0].totalPrice, 60);
      const third = fx.quoteOf(db, estate, { ...at14, lockedOptionLines: replayOf(again) });
      assert.equal(early(third)[0].totalPrice, 60);
    });
  }

  test('two different early articles (lead not stay-wide, other property stay-wide) bill one line, not two', () => {
    const db = seed([
      { id: 40, stayWide: 0, extra: { ...fixed, price: 25 }, prices: { [fx.GRANJA]: [25] } },
      { id: 41, stayWide: 1, extra: { ...fixed, price: 25 }, prices: { [fx.AVENTURA]: [25] } },
    ]);
    fx.register(db);
    const quote = fx.quoteOf(db, estate, at14);
    assert.equal(early(quote).length, 1, 'one early arrival line for the stay');
    assert.equal(early(quote)[0].totalPrice, 50);
  });
}
