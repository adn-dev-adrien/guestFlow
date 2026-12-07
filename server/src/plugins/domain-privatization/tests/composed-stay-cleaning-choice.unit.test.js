// specs/reservations/composed-stay-shared-options.md rule 20 (amended 2026-12-07) and specs/reservations/multi-property-stays.md rule 17 (amended 2026-12-07):
// each included property's « Ménage » is its live article at its own price, never a retired one it is still linked to; a « Comprise » stays offered in a
// privatization too; a stored devis gets the cleaning of a property it lacks, a stored reservation does not.

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./composedStayFixture');

const [RETIRED, MENAGE, BREAKFAST] = [3, 7, 9];
const cleaningOf = (quote, propertyId) => quote.optionLines.filter((l) => l.propertyId === propertyId && [RETIRED, MENAGE].includes(l.optionId))
  .map((l) => [l.optionId, Boolean(l.offered), l.totalPrice]);

describe('composed stay — each property\'s cleaning', () => {
  let db;
  beforeEach(() => {
    db = fx.seed();
    // The retired « Ménage » sorts first (same title, lower id) and is still linked to Aventura, as in production.
    // date-literal-ok: an archive stamp, only tested for presence, never compared with today
    fx.addOption(db, { id: RETIRED, title: 'Ménage', stayWide: 0, extra: { autoOptionType: 'cleaning', archivedAt: '2026-06-15 19:48:47' }, prices: { [fx.AVENTURA]: [30] } });
    fx.addOption(db, { id: MENAGE, title: 'Ménage', stayWide: 0, extra: { autoOptionType: 'cleaning' }, prices: { [fx.GRANJA]: [80], [fx.AVENTURA]: [30] } });
    fx.addOption(db, { id: BREAKFAST, title: 'Petit-déjeuner', priceType: 'per_person_per_night', stayWide: 1, prices: { [fx.GRANJA]: [8], [fx.AVENTURA]: [8] } });
    db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (?, ?, 1)').run(fx.AVENTURA, MENAGE);
    fx.register(db);
  });
  afterEach(() => fx.unregister());

  for (const [label, composition] of [['multi', fx.MULTI], ['privatization', fx.ESTATE]]) {
    test(`${label}: the live article at each property's price, the « Comprise » one offered, never the retired one`, () => {
      const quote = fx.quoteOf(db, composition);
      assert.deepEqual(cleaningOf(quote, fx.GRANJA), [[MENAGE, false, 80]]);
      assert.deepEqual(cleaningOf(quote, fx.AVENTURA), [[MENAGE, true, 0]]);
    });
  }

  test('privatization: a stay-wide « Comprise » gives free units for the people placed there', () => {
    db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (?, ?, 1)').run(fx.AVENTURA, BREAKFAST);
    const quote = fx.quoteOf(db, fx.ESTATE, { selectedOptions: [{ optionId: BREAKFAST, quantity: 1, stayWide: true }] });
    const line = quote.optionLines.find((l) => l.optionId === BREAKFAST);
    assert.ok(line, 'the common line');
    assert.equal(line.totalPrice, (10 - 4) * 3 * 8, 'the 4 people placed at Aventura are included, 3 nights');
  });

  const storeWithoutAventuraCleaning = (kind) => {
    db.prepare("INSERT INTO clients (id, firstName, lastName, email) VALUES (1, 'Lina', 'Exemple', 'l@example.test')").run();
    db.prepare(`INSERT INTO reservations (id, propertyId, clientId, startDate, endDate, adults, children, babies, kind, platform)
      VALUES (50, ?, 1, ?, ?, 10, 0, 0, ?, 'direct')`).run(fx.GRANJA, fx.D0, fx.D3, kind);
    db.prepare(`INSERT INTO privatizations (reservationId, mode) VALUES (50, 'privatization')`).run();
    [[fx.GRANJA, 6], [fx.AVENTURA, 4]].forEach(([propertyId, adults]) => db.prepare('INSERT INTO privatization_properties (reservationId, propertyId, occupied, adults) VALUES (50, ?, 1, ?)').run(propertyId, adults));
    db.prepare(`INSERT INTO reservation_options (reservationId, optionId, propertyId, quantity, unitPrice, billedUnits, totalPrice, priceType) VALUES (50, ?, ?, 1, 80, 1, 80, 'per_stay')`).run(MENAGE, fx.GRANJA);
  };

  test('a stored devis gets the cleaning of a property it lacks', () => {
    storeWithoutAventuraCleaning('devis');
    const quote = fx.quoteOf(db, fx.ESTATE, { bookingId: 50, kind: 'devis' });
    assert.deepEqual(cleaningOf(quote, fx.AVENTURA), [[MENAGE, true, 0]]);
  });

  test('a stored devis that already carries another cleaning for a property gets no second one', () => {
    storeWithoutAventuraCleaning('devis');
    db.prepare(`INSERT INTO reservation_options (reservationId, optionId, propertyId, quantity, unitPrice, billedUnits, totalPrice, priceType) VALUES (50, ?, ?, 1, 30, 1, 30, 'per_stay')`).run(RETIRED, fx.AVENTURA);
    const quote = fx.quoteOf(db, fx.ESTATE, {
      bookingId: 50, kind: 'devis', selectedOptions: [{ optionId: MENAGE, propertyId: fx.GRANJA, quantity: 1 }, { optionId: RETIRED, propertyId: fx.AVENTURA, quantity: 1 }],
    });
    assert.deepEqual(cleaningOf(quote, fx.AVENTURA), [[RETIRED, false, 30]]);
  });

  test('a stored reservation does not', () => {
    storeWithoutAventuraCleaning('reservation');
    const quote = fx.quoteOf(db, fx.ESTATE, { bookingId: 50, kind: 'reservation' });
    assert.deepEqual(cleaningOf(quote, fx.AVENTURA), []);
  });
});
