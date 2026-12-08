// specs/reservations/composed-stay-shared-options.md rules 3-8 — an article flagged « Commune à tout le séjour » is ONE line for the whole stay: offered when any included
// property offers it, priced at the highest of them, counting the whole party, its free units summed (multi) or none (privatization) — a « Comprise » counts in both.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');

  const [BREAKFAST, SPA, INSURANCE, EARLY_G, EARLY_A, PACK, NIGHT_FEE] = [10, 11, 12, 13, 14, 15, 16];
  const stayLine = (quote, optionId) => quote.optionLines.find((l) => l.optionId === optionId && l.stayWide);
  const breakfastOf = (db, granja, aventura) => fx.addOption(db, {
    id: BREAKFAST, title: 'Petit déjeuner', priceType: 'per_person_per_night', prices: { [fx.GRANJA]: [granja], [fx.AVENTURA]: [aventura] },
  });

  test.afterEach(fx.unregister);

  test('rule 7 — « Comprise » at Aventura: 30 units, 12 free (4 people × 3 nights), 18 × 8 € = 144 €', () => {
    const db = fx.seed();
    breakfastOf(db, 8, 8);
    db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (?, ?, 1)').run(fx.AVENTURA, BREAKFAST);
    fx.register(db);
    const quote = fx.quoteOf(db, fx.MULTI, { selectedOptions: [{ optionId: BREAKFAST, quantity: 1, stayWide: true }] });
    const line = stayLine(quote, BREAKFAST);
    assert.deepEqual([line.billedUnits, line.freeUnits, line.chargedUnits, line.totalPrice], [30, 12, 18, 144]);
    assert.equal(line.propertyId, undefined, 'a stay line names no property');
    assert.equal(line.offered, false, 'a « Comprise » is free units, not an offer of the whole line');
    assert.equal(quote.optionLines.filter((l) => l.optionId === BREAKFAST).length, 1, 'one line, not one per property');
  });

  test('rule 4 — priced at the highest of the properties that offer it', () => {
    const db = fx.seed();
    breakfastOf(db, 8, 12);
    fx.register(db);
    const line = stayLine(fx.quoteOf(db, fx.MULTI, { selectedOptions: [{ optionId: BREAKFAST, quantity: 1, stayWide: true }] }), BREAKFAST);
    assert.equal(line.unitPrice, 12);
    assert.equal(line.totalPrice, 30 * 12);
  });

  test('rule 3 — a property that does not offer the article brings neither its price nor its free units', () => {
    const db = fx.seed();
    fx.addOption(db, { id: SPA, title: 'Bain', priceType: 'per_person', prices: { [fx.GRANJA]: [20, 1] } });
    fx.register(db);
    const quote = fx.quoteOf(db, fx.MULTI, { selectedOptions: [{ optionId: SPA, quantity: 1, stayWide: true }] });
    const line = stayLine(quote, SPA);
    assert.deepEqual([line.unitPrice, line.billedUnits, line.freeUnits], [20, 10, 1], 'the whole party, one free unit (Granja\'s)');
    assert.equal(quote.composedStayOptions.options.length, 1);
    const aventuraOnly = { ...fx.MULTI, properties: [{ propertyId: fx.AVENTURA, occupied: true, adults: 4 }] };
    assert.equal(stayLine(fx.quoteOf(db, aventuraOnly, { adults: 4, selectedOptions: [{ optionId: SPA, quantity: 1, stayWide: true }] }), SPA), undefined, 'offered by no included property: not priced');
  });

  test('rule 5 — the quantity counts the whole party for each price type', () => {
    const db = fx.seed();
    fx.addOption(db, { id: SPA, title: 'Per stay', priceType: 'per_stay', prices: { [fx.GRANJA]: [50], [fx.AVENTURA]: [50] } });
    fx.addOption(db, { id: NIGHT_FEE, title: 'Per night', priceType: 'per_night', prices: { [fx.GRANJA]: [10], [fx.AVENTURA]: [10] } });
    breakfastOf(db, 8, 8);
    fx.register(db);
    const quote = fx.quoteOf(db, fx.MULTI, {
      selectedOptions: [SPA, NIGHT_FEE, BREAKFAST].map((optionId) => ({ optionId, quantity: 1, stayWide: true })),
    });
    assert.equal(stayLine(quote, SPA).totalPrice, 50);
    assert.equal(stayLine(quote, NIGHT_FEE).totalPrice, 30);
    assert.equal(stayLine(quote, BREAKFAST).billedUnits, 30);
  });

  test('rule 4 — a percentage (cancellation insurance) applies to the whole stay at the highest rate', () => {
    const db = fx.seed();
    fx.addOption(db, {
      id: INSURANCE, title: 'Assurance annulation', priceType: 'percent_of_stay', extra: { isCancellationInsurance: 1 }, prices: { [fx.GRANJA]: [3], [fx.AVENTURA]: [5] },
    });
    fx.register(db);
    const line = stayLine(fx.quoteOf(db, fx.MULTI, { selectedOptions: [{ optionId: INSURANCE, quantity: 1, stayWide: true }] }), INSURANCE);
    assert.equal(line.totalPrice, 30, '5 % of the 600 € of the two properties, not 3 %');
    assert.equal(line.quantity, 1);
  });

  test('rule 6 — free units are the sum of the included properties\' (multi), keyed stay:<optionId>', () => {
    const db = fx.seed();
    fx.addOption(db, { id: PACK, title: 'Pack', priceType: 'per_stay', prices: { [fx.GRANJA]: [10, 1], [fx.AVENTURA]: [10, 2] } });
    fx.register(db);
    const quote = fx.quoteOf(db, fx.MULTI, { selectedOptions: [{ optionId: PACK, quantity: 3, stayWide: true }] });
    const line = stayLine(quote, PACK);
    assert.equal(line.freeUnits, 3);
    assert.equal(line.totalPrice, 0);
    assert.equal(quote.tariffSnapshot.grantedFreeUnitsByOption[`stay:${PACK}`], 3);
  });

  test('rules 6, 7 — a privatization grants no catalogue free unit, but a property\'s « Comprise » still counts (amended 2026-12-07)', () => {
    const db = fx.seed();
    breakfastOf(db, 8, 8);
    db.prepare('INSERT INTO property_option_prices (propertyId, optionId, price, freeUnits) VALUES (?, ?, 8, 5) ON CONFLICT(propertyId, optionId) DO UPDATE SET freeUnits = 5').run(fx.GRANJA, BREAKFAST);
    db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (?, ?, 1)').run(fx.AVENTURA, BREAKFAST);
    fx.register(db);
    const line = stayLine(fx.quoteOf(db, fx.ESTATE, { selectedOptions: [{ optionId: BREAKFAST, quantity: 1, stayWide: true }] }), BREAKFAST);
    assert.deepEqual([line.freeUnits || 0, line.totalPrice, line.offered], [12, 144, false], 'Granja\'s 5 free units are not granted; Aventura\'s 4 people × 3 nights are');
  });

  test('rules 3, 10, 11 (amended 2026-12-08) — arrival and departure articles are matched by type: one line, the sum of each property\'s own article', () => {
    const db = fx.seed();
    fx.addOption(db, { id: EARLY_G, title: 'Arrivée anticipée', extra: { autoOptionType: 'early_check_in', autoEnabled: 1, autoPricingMode: 'fixed' }, prices: { [fx.GRANJA]: [20] } });
    fx.addOption(db, { id: EARLY_A, title: 'Arrivée anticipée', extra: { autoOptionType: 'early_check_in', autoEnabled: 1, autoPricingMode: 'fixed' }, prices: { [fx.AVENTURA]: [30] } });
    fx.register(db);
    const quote = fx.quoteOf(db, fx.MULTI, { checkInTime: '12:00' });
    const early = quote.optionLines.filter((l) => [EARLY_G, EARLY_A].includes(l.optionId));
    assert.equal(early.length, 1, 'one arrival line for the stay');
    assert.deepEqual([early[0].optionId, early[0].stayWide, early[0].unitPrice], [EARLY_G, true, 50]);
    assert.deepEqual(early[0].perProperty.map((p) => [p.propertyName, p.amount]), [['La Granja', 20], ['Aventura', 30]]);
  });

  test('rule 4 — a timed line stored before the flag (stayWide 0, no property) keeps each property\'s sold price on a re-quote', () => {
    const db = fx.seed();
    fx.addOption(db, { id: EARLY_G, title: 'Arrivée anticipée', extra: { autoOptionType: 'early_check_in', autoEnabled: 1, autoPricingMode: 'fixed' }, prices: { [fx.GRANJA]: [20] } });
    fx.addOption(db, { id: EARLY_A, title: 'Arrivée anticipée', extra: { autoOptionType: 'early_check_in', autoEnabled: 1, autoPricingMode: 'fixed' }, prices: { [fx.AVENTURA]: [30] } });
    fx.register(db);
    const first = fx.quoteOf(db, fx.MULTI, { checkInTime: '12:00' });
    const replay = fx.quoteOf(db, fx.MULTI, {
      checkInTime: '12:00',
      lockedOptionLines: [
        { optionId: EARLY_G, stayWide: 0, quantity: 1, unitPrice: 20, billedUnits: 1, priceType: 'per_stay', totalPrice: 20 },
        { optionId: EARLY_A, stayWide: 0, quantity: 1, unitPrice: 25, billedUnits: 1, priceType: 'per_stay', totalPrice: 25 },
      ],
      lockedTariff: first.tariffSnapshot,
    });
    const early = replay.optionLines.find((l) => l.optionId === EARLY_G);
    assert.equal(early.unitPrice, 45, 'the sold 20 € and 25 €, not today\'s 20 € and 30 €');
  });

  test('rule 4 — a sold line keeps its sold unit price when a property price changes (price lock)', () => {
    const db = fx.seed();
    breakfastOf(db, 8, 8);
    fx.register(db);
    const first = fx.quoteOf(db, fx.MULTI, { selectedOptions: [{ optionId: BREAKFAST, quantity: 1, stayWide: true }] });
    const sold = stayLine(first, BREAKFAST);
    db.prepare('UPDATE property_option_prices SET price = 20 WHERE optionId = ?').run(BREAKFAST);
    const replay = stayLine(fx.quoteOf(db, fx.MULTI, {
      selectedOptions: [{ optionId: BREAKFAST, quantity: 1, stayWide: true }],
      lockedOptionLines: [{ optionId: BREAKFAST, stayWide: 1, quantity: 1, unitPrice: sold.unitPrice, billedUnits: sold.billedUnits, priceType: sold.priceType, totalPrice: sold.totalPrice }],
      lockedTariff: first.tariffSnapshot,
    }), BREAKFAST);
    assert.equal(replay.unitPrice, 8);
  });

  test('regression — a one-property quote reads the same with the flag set: no stay line, the property\'s own price', () => {
    const db = fx.seed();
    breakfastOf(db, 8, 12);
    fx.register(db);
    const one = fx.quoteOf(db, undefined, { adults: 4, selectedOptions: [{ optionId: BREAKFAST, quantity: 1 }] });
    const line = one.optionLines.find((l) => l.optionId === BREAKFAST);
    assert.deepEqual([line.unitPrice, line.billedUnits, line.stayWide, line.propertyId], [8, 12, undefined, undefined]);
    assert.equal(one.composedStayOptions, undefined);
    assert.equal(one.composition, undefined);
  });
}
