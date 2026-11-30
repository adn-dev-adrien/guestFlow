// specs/reservations/composed-stay-shared-options.md rule 20 — composed fiches (multi and privatization): « Ménage » and « Linge de lit » are mandatory for each included property whose catalogue offers them — the server forces the
// lines, like the « Forfait privatisation » (multi-property-stays rule 13): added when the body omits them, never the body's quantity or « offered »,
// a property's « Comprise » stays offered, a stored fiche never takes lines it does not hold.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');

  const [MENAGE, LINEN] = [20, 21];
  const lineOn = (quote, propertyId, optionId) => quote.optionLines.find((l) => l.propertyId === propertyId && l.optionId === optionId);

  function seed({ aventuraLinen = true } = {}) {
    const db = fx.seed();
    fx.addOption(db, {
      id: MENAGE, title: 'Ménage', stayWide: 0, extra: { autoOptionType: 'cleaning' }, prices: { [fx.GRANJA]: [90], [fx.AVENTURA]: [60] },
    });
    fx.addOption(db, {
      id: LINEN, title: 'Linge de lit', priceType: 'per_person', stayWide: 0, extra: { countsAsBedLinen: 1 }, prices: { [fx.GRANJA]: [10], ...(aventuraLinen ? { [fx.AVENTURA]: [10] } : {}) },
    });
    return db;
  }

  test.afterEach(fx.unregister);

  for (const [name, composition] of [['multi', fx.MULTI], ['privatization', fx.ESTATE]]) {
    test(`${name} — the cleaning and the bed linen of each property are added when the body omits them`, () => {
      const db = seed();
      fx.register(db);
      const quote = fx.quoteOf(db, composition);
      [fx.GRANJA, fx.AVENTURA].forEach((pid) => {
        [MENAGE, LINEN].forEach((oid) => {
          const line = lineOn(quote, pid, oid);
          assert.ok(line, `property ${pid}, option ${oid}`);
          assert.equal(line.mandatory, true);
        });
      });
      assert.equal(lineOn(quote, fx.GRANJA, LINEN).billedUnits, 6, 'the people placed there');
      assert.equal(lineOn(quote, fx.AVENTURA, MENAGE).totalPrice, 60, 'the property\'s own price');
    });
  }

  test('the body\'s quantity and « offered » are ignored on a mandatory line', () => {
    const db = seed();
    fx.register(db);
    const quote = fx.quoteOf(db, fx.MULTI, {
      selectedOptions: [{ optionId: MENAGE, propertyId: fx.GRANJA, quantity: 5, offered: true }, { optionId: LINEN, propertyId: fx.AVENTURA, quantity: 0 }],
    });
    assert.deepEqual([lineOn(quote, fx.GRANJA, MENAGE).quantity, lineOn(quote, fx.GRANJA, MENAGE).offered, lineOn(quote, fx.GRANJA, MENAGE).totalPrice], [1, false, 90]);
    assert.ok(lineOn(quote, fx.AVENTURA, LINEN), 'a quantity 0 does not switch it off');
  });

  test('a « Comprise » of the property stays offered', () => {
    const db = seed();
    db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (?, ?, 1)').run(fx.AVENTURA, MENAGE);
    fx.register(db);
    const quote = fx.quoteOf(db, fx.MULTI, { selectedOptions: [{ optionId: MENAGE, propertyId: fx.AVENTURA, quantity: 1, offered: false }] });
    const line = lineOn(quote, fx.AVENTURA, MENAGE);
    assert.deepEqual([line.offered, line.includedInRate, line.totalPrice], [true, true, 0]);
    assert.equal(lineOn(quote, fx.GRANJA, MENAGE).offered, false);
  });

  test('a property whose catalogue does not offer the linen gets none', () => {
    const db = seed({ aventuraLinen: false });
    fx.register(db);
    const quote = fx.quoteOf(db, fx.MULTI);
    assert.ok(lineOn(quote, fx.GRANJA, LINEN));
    assert.equal(lineOn(quote, fx.AVENTURA, LINEN), undefined);
  });

  test('a stored fiche never takes the lines it does not hold, and keeps the ones it holds', () => {
    const db = seed();
    db.prepare("INSERT INTO clients (id, firstName, lastName, email) VALUES (1, 'Lina', 'Exemple', 'l@example.test')").run();
    db.prepare(`INSERT INTO reservations (id, propertyId, clientId, startDate, endDate, adults, children, babies, kind, platform)
      VALUES (50, ?, 1, ?, ?, 10, 0, 0, 'reservation', 'direct')`).run(fx.GRANJA, fx.D0, fx.D3);
    db.prepare('INSERT INTO privatizations (reservationId, mode) VALUES (50, ?)').run('multi');
    db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, propertyId) VALUES (50, ?, 1, 90, 1, ?, 90, ?)').run(MENAGE, 'per_stay', fx.GRANJA);
    fx.register(db);
    const quote = fx.quoteOf(db, fx.MULTI, { bookingId: 50, kind: 'reservation' });
    assert.ok(lineOn(quote, fx.GRANJA, MENAGE), 'held: kept, mandatory');
    assert.equal(lineOn(quote, fx.GRANJA, LINEN), undefined, 'not held: never added');
    assert.equal(lineOn(quote, fx.AVENTURA, MENAGE), undefined);
  });
}
