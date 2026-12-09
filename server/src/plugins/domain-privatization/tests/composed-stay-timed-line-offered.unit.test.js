// specs/reservations/multi-property-stays.md rule 17 (amended 2026-12-09) — the stay's late departure is not a line of the fiche: it is offered through the page-wide `offeredOptionIds`,
// exactly as on a one-property fiche. Offered it bills nothing and keeps its original amount; the same id stored on the saved line comes back; leaving it out bills it again.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');

  test.afterEach(fx.unregister);

  const LATE_G = 60;
  const LATE_A = 61;
  const lateOf = (quote) => quote.optionLines.find((l) => l.autoOptionType === 'late_check_out');
  const base = { adults: 6, checkOutTime: '14:00' };

  function seed() {
    const db = fx.seed();
    db.prepare("UPDATE properties SET defaultCheckIn = '16:00', defaultCheckOut = '10:00'").run();
    [[LATE_G, fx.GRANJA], [LATE_A, fx.AVENTURA]].forEach(([id, propertyId]) => fx.addOption(db, {
      id, title: 'Départ tardif', extra: { autoOptionType: 'late_check_out', autoEnabled: 1, autoPricingMode: 'proportional', autoFullNightThreshold: '17:00' }, prices: { [propertyId]: [0] },
    }));
    fx.register(db);
    return db;
  }

  for (const mode of ['privatization', 'multi']) {
    test(`rule 17 — ${mode}: the stay-wide late departure follows the page-wide offered ids, and bills again without them`, () => {
      const db = seed();
      const estate = fx.composition(mode, 4, 2);
      const billed = fx.quoteOf(db, estate, base);
      const line = lateOf(billed);
      assert.ok(line.stayWide && line.totalPrice > 0 && !line.offered, 'billed by default');
      const offered = fx.quoteOf(db, estate, { ...base, offeredOptionIds: [line.optionId] });
      const free = lateOf(offered);
      assert.equal(free.offered, true);
      assert.equal(free.totalPrice, 0);
      assert.equal(free.originalTotalPrice, line.totalPrice);
      assert.equal(Math.round((billed.finalPrice - offered.finalPrice) * 100) / 100, line.totalPrice, 'the total drops by the line');
      assert.equal(lateOf(fx.quoteOf(db, estate, { ...base, offeredOptionIds: [] })).totalPrice, line.totalPrice);
    });
  }

  test('rule 17 — replaying the stored stay-wide line keeps it offered', () => {
    const db = seed();
    const estate = fx.composition('privatization', 4, 2);
    const first = fx.quoteOf(db, estate, base);
    const optionId = lateOf(first).optionId;
    const offered = fx.quoteOf(db, estate, { ...base, offeredOptionIds: [optionId] });
    const replay = offered.optionLines.map((l) => ({ optionId: l.optionId, unitPrice: l.unitPrice, stayWide: l.stayWide ? 1 : 0, propertyId: l.propertyId ?? null, offered: l.offered ? 1 : 0 }));
    const again = fx.quoteOf(db, estate, { ...base, lockedOptionLines: replay, offeredOptionIds: [optionId] });
    assert.equal(lateOf(again).offered, true);
    assert.equal(lateOf(again).totalPrice, 0);
  });
}
