// specs/reservations/composed-stay-solo-parity.md rules 1-4, 10-12 — a property of a composed fiche costs what its own one-property fiche would cost for the people placed
// there (extra-guest surcharge included, privatization as multi), and it bills its own early arrival / late departure; the composed fiche's default times are the latest
// check-in and the earliest check-out of the included properties.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');
  const { defaultTimesOf } = require('../pricing');
  const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');

  const [EARLY_G, EARLY_A, LATE_G, LATE_A] = [30, 31, 32, 33];

  test.afterEach(fx.unregister);

  // La Granja: 6 places, 4 included, 25 € per extra guest and night, 100 €/night; Aventura: 4 places, 2 included, 15 € then 8 € per extra guest from night 2.
  function seed() {
    const db = fx.seed();
    db.prepare("UPDATE properties SET basePriceIncludedGuests = 4, extraGuestPrice = 25, extraGuestPriceUnit = 'per_night', defaultCheckIn = '16:00', defaultCheckOut = '10:00' WHERE id = ?").run(fx.GRANJA);
    db.prepare("UPDATE properties SET basePriceIncludedGuests = 2, extraGuestPrice = 15, extraGuestPriceUnit = 'per_night', defaultCheckIn = '15:00', defaultCheckOut = '10:00' WHERE id = ?").run(fx.AVENTURA);
    return db;
  }
  const placed = (granja, aventura, extra = {}) => ({
    plugin: fx.ID,
    mode: 'multi',
    properties: [{ propertyId: fx.GRANJA, occupied: Boolean(granja), adults: granja || 0 }, { propertyId: fx.AVENTURA, occupied: Boolean(aventura), adults: aventura || 0 }],
    extraBeds: [],
    ...extra,
  });
  const estate = (granja, aventura) => ({ ...placed(granja, aventura), mode: 'privatization' });
  const alone = (db, propertyId, adults, extra = {}) => calculateReservationQuote({
    ...fx.FICHE, db, propertyId, adults, children: 0, teens: 0, babies: 0, platform: 'direct', ...extra,
  });
  const priceOf = (q) => q.nightlyBreakdown.reduce((s, n) => s + n.price, 0) + q.extraGuestSurcharge;
  const lineOf = (quote, propertyId) => quote.composition.lines.find((l) => l.kind === 'property' && l.propertyId === propertyId);
  const surchargeOf = (quote, propertyId) => quote.composition.lines.find((l) => l.kind === 'extraGuests' && l.propertyId === propertyId);

  for (const [mode, build] of [['multi', placed], ['privatization', estate]]) {
    test(`rule 1 — ${mode}: each property is priced for the people placed there, its own fiche's price`, () => {
      const db = seed();
      fx.register(db);
      const quote = fx.quoteOf(db, build(5, 3), { adults: 8 });
      const granja = alone(db, fx.GRANJA, 5);
      const aventura = alone(db, fx.AVENTURA, 3);
      assert.equal(granja.extraGuestSurcharge, 75, 'one guest above 4 × 25 € × 3 nights');
      assert.equal(priceOf(granja), 300 + 75);
      const parts = quote.composition.lines.filter((l) => l.kind === 'property' || l.kind === 'extraGuests');
      const total = parts.reduce((sum, l) => sum + l.amount, 0);
      assert.equal(Math.round(total * 100), Math.round((priceOf(granja) + priceOf(aventura)) * 100));
      assert.equal(quote.composition.subtotal, priceOf(granja) + priceOf(aventura));
      assert.equal(lineOf(quote, fx.GRANJA).amount, 300, 'the line carries its nights only');
      assert.equal(surchargeOf(quote, fx.GRANJA).amount, 75);
    });
  }

  test('rule 1 — a privatization does not bill the maxGuests any more: 4 placed in a 6-place property owe no surcharge', () => {
    const db = seed();
    fx.register(db);
    const quote = fx.quoteOf(db, estate(4, 2), { adults: 6 });
    assert.equal(surchargeOf(quote, fx.GRANJA), undefined);
    assert.equal(quote.composition.subtotal, 300 + 300);
  });

  test('rule 2 — a property « Bloqué seulement » is priced for nobody: its base price, no surcharge', () => {
    const db = seed();
    fx.register(db);
    const quote = fx.quoteOf(db, estate(5, 0), { adults: 5 });
    assert.equal(lineOf(quote, fx.AVENTURA).amount, 300);
    assert.equal(surchargeOf(quote, fx.AVENTURA), undefined);
    assert.equal(lineOf(quote, fx.AVENTURA).status, 'Bloqué seulement');
  });

  test('rule 3 — people on an extra bed never count in the surcharge', () => {
    const db = seed();
    fx.register(db);
    const withBed = estate(4, 2);
    withBed.extraBeds = [{ propertyId: fx.GRANJA, label: 'Salon', beds: 1, adults: 2, children: 0, pricePerPersonNight: 10 }];
    const quote = fx.quoteOf(db, withBed, { adults: 8 });
    assert.equal(surchargeOf(quote, fx.GRANJA), undefined);
    assert.equal(quote.composition.lines.find((l) => l.kind === 'extraBed').amount, 2 * 3 * 10);
  });

  test('rule 4 — the percentage tourist tax of a property is the one its own one-property fiche computes for the people placed (nights only, no surcharge in the base)', () => {
    const db = seed();
    db.prepare("UPDATE properties SET touristTaxMode = 'percentage_accommodation', touristTaxPercentage = 5 WHERE id = ?").run(fx.GRANJA);
    fx.register(db);
    const quote = fx.quoteOf(db, estate(5, 0), { adults: 5 });
    const own = alone(db, fx.GRANJA, 5);
    assert.ok(own.extraGuestSurcharge > 0, 'the fiche has a surcharge that must stay out of the base');
    assert.equal(own.touristTaxTotal, 13.65);
    assert.equal(quote.composition.touristTax.perProperty[0].share, 13.65);
    assert.equal(quote.composition.touristTax.total, 13.65);
  });

  {
    const seedTimed = () => {
      const db = seed();
      const timed = (id, title, type, propertyId, threshold) => fx.addOption(db, {
        id, title, extra: { autoOptionType: type, autoEnabled: 1, autoPricingMode: 'proportional', autoFullNightThreshold: threshold }, prices: { [propertyId]: [0] },
      });
      timed(EARLY_G, 'Arrivée anticipée', 'early_check_in', fx.GRANJA, '10:00');
      timed(EARLY_A, 'Arrivée anticipée', 'early_check_in', fx.AVENTURA, '10:00');
      timed(LATE_G, 'Départ tardif', 'late_check_out', fx.GRANJA, '17:00');
      timed(LATE_A, 'Départ tardif', 'late_check_out', fx.AVENTURA, '17:00');
      return db;
    };
    const timedLine = (quote, type) => quote.optionLines.find((l) => l.autoOptionType === type);

    for (const [mode, build] of [['multi', placed], ['privatization', estate]]) {
      test(`rules 10, 11 — ${mode}: the early arrival is the sum of each property's own, with its detail per property`, () => {
        const db = seedTimed();
        fx.register(db);
        const quote = fx.quoteOf(db, build(4, 2), { adults: 6, checkInTime: '14:00', checkOutTime: '10:00' });
        const line = timedLine(quote, 'early_check_in');
        const ownOf = (propertyId, optionId) => alone(db, propertyId, propertyId === fx.GRANJA ? 4 : 2, { checkInTime: '14:00' }).optionLines.find((l) => l.optionId === optionId).totalPrice;
        const granja = ownOf(fx.GRANJA, EARLY_G);
        const aventura = ownOf(fx.AVENTURA, EARLY_A);
        assert.ok(granja > 0 && aventura > 0 && granja !== aventura, 'two different defaults, two different amounts');
        assert.equal(line.totalPrice, Math.round((granja + aventura) * 100) / 100);
        assert.deepEqual(line.perProperty.map((p) => [p.propertyId, p.propertyName, p.amount]), [[fx.GRANJA, 'La Granja', granja], [fx.AVENTURA, 'Aventura', aventura]]);
        assert.equal(quote.optionLines.filter((l) => l.autoOptionType === 'early_check_in').length, 1, 'one line for the stay');
      });
    }

    test('rules 10, 11 — the late departure reads each property\'s own night after the stay; a property « Bloqué seulement » bills neither', () => {
      const db = seedTimed();
      fx.register(db);
      db.prepare('UPDATE pricing_rules SET pricePerNight = 160 WHERE propertyId = ?').run(fx.AVENTURA);
      const both = fx.quoteOf(db, placed(4, 2), { adults: 6, checkOutTime: '14:00' });
      const g = alone(db, fx.GRANJA, 4, { checkOutTime: '14:00' }).optionLines.find((l) => l.optionId === LATE_G).totalPrice;
      const a = alone(db, fx.AVENTURA, 2, { checkOutTime: '14:00' }).optionLines.find((l) => l.optionId === LATE_A).totalPrice;
      assert.equal(timedLine(both, 'late_check_out').totalPrice, Math.round((g + a) * 100) / 100);
      const blocked = fx.quoteOf(db, estate(4, 0), { adults: 4, checkOutTime: '14:00' });
      assert.deepEqual(timedLine(blocked, 'late_check_out').perProperty.map((p) => p.propertyName), ['La Granja'], 'Aventura is blocked only: it bills nothing');
    });

    test('rule 12 — the default times bill nothing on any included property: the latest default check-in, the earliest default check-out', () => {
      assert.deepEqual(defaultTimesOf([
        { defaultCheckIn: '16:00', defaultCheckOut: '11:00' }, { defaultCheckIn: '15:00', defaultCheckOut: '10:00' }, { defaultCheckIn: '15:30', defaultCheckOut: '10:30' },
      ]), { checkInTime: '16:00', checkOutTime: '10:00' });
      const db = seedTimed();
      fx.register(db);
      const atDefault = fx.quoteOf(db, estate(4, 2), { adults: 6, checkInTime: '16:00', checkOutTime: '10:00' });
      assert.equal(timedLine(atDefault, 'early_check_in'), undefined);
      assert.equal(timedLine(atDefault, 'late_check_out'), undefined);
      const atAventuraDefault = fx.quoteOf(db, estate(4, 2), { adults: 6, checkInTime: '15:00' });
      assert.deepEqual(timedLine(atAventuraDefault, 'early_check_in').perProperty.map((p) => p.propertyName), ['La Granja'], 'only the property whose default is later than 15:00');
    });
  }
}
