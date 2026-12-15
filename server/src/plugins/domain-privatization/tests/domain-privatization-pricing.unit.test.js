// specs/reservations/domain-privatization.md rules 2, 13, 14, 15, 16, 16bis, 17, 18, 20 — the price of the whole domain: each property's normal engine price for the
// people placed there (rule 13, amended 2026-12-08 by composed-stay-solo-parity rule 1; it was the maxGuests), the extra beds, the stay rules as information, the negotiated price, the lock, and a tourist tax per occupied property.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');
  const { todayIso } = require('../../../shared/localDate');
  const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
  const plugin = require('../index');
  const { negotiatedShares } = require('../pricing');

  const SCHEMA = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'schema.sql'), 'utf8');
  const ID = 'domain-privatization';
  const inDays = (days) => addDaysToIsoDate(todayIso(), days);
  const [D0, D1, D2] = [inDays(60), inDays(61), inDays(62)];
  const RANGE = JSON.stringify([{ startDate: inDays(-365), endDate: inDays(730) }]);

  // Estiva: 6 beds, 4 included, +20 € a head above that, 1,50 € of tax; Granja: 4 beds, 3 nights minimum, 1 € of tax; Lodge: 2 beds, 4 % of the price as tax.
  function seed() {
    const db = new Database(':memory:');
    db.exec(SCHEMA);
    const property = db.prepare(`INSERT INTO properties (id, name, maxGuests, maxBabies, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit,
      touristTaxMode, touristTaxPerDayPerPerson, touristTaxPercentage, depositPercent) VALUES (?, ?, ?, ?, ?, ?, 'per_stay', ?, ?, ?, 50)`);
    property.run(1, 'Estiva', 6, 1, 4, 20, 'per_day_per_person', 1.5, 0);
    property.run(2, 'Granja', 4, 2, 4, 0, 'per_day_per_person', 1, 0);
    property.run(3, 'Lodge', 2, 0, 2, 0, 'percentage_accommodation', 0, 4);
    const rule = db.prepare('INSERT INTO pricing_rules (id, propertyId, pricePerNight, dateRanges, minNights) VALUES (?, ?, ?, ?, ?)');
    rule.run(1, 1, 200, RANGE, 1);
    rule.run(2, 2, 150, RANGE, 3);
    rule.run(3, 3, 80, RANGE, 1);
    applyPluginSchema(db, ID);
    return db;
  }

  function register(db, settings = {}) {
    registry.configure({ isActive: (id) => id === ID, allows: () => true });
    plugin.register(createContext(ID, { db, settingsModel: () => ({ get: (_, key) => settings[key] ?? '', set() {}, raw() {} }) }));
  }

  const FICHE = {
    startDate: D0, endDate: D2, checkInTime: '16:00', checkOutTime: '10:00', adults: 5, children: 0, babies: 0,
    selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '', kind: 'devis',
  };
  const composition = (properties, extraBeds = []) => ({ plugin: ID, properties, extraBeds });
  const ALL = composition([
    { propertyId: 1, occupied: true, adults: 3 }, { propertyId: 2, occupied: true, adults: 2 }, { propertyId: 3, occupied: false },
  ]);
  const quoteOf = (db, extra = {}) => calculateReservationQuote({ ...FICHE, propertyId: 1, db, stayComposition: ALL, ...extra });
  const engine = (db, propertyId, maxGuests) => calculateReservationQuote({
    ...FICHE, db, propertyId, adults: maxGuests, children: 0, teens: 0, babies: 0, platform: 'direct',
  });
  const priceOf = (q) => q.nightlyBreakdown.reduce((s, n) => s + n.price, 0) + q.extraGuestSurcharge;

  test.afterEach(() => { registry.discard(ID); registry.reset(); });

  test('rule 13 (amended 2026-12-08, solo-parity rule 1) — the price is the sum of each property\'s normal engine price for the people placed there', () => {
    const db = seed();
    register(db);
    const expected = priceOf(engine(db, 1, 3)) + priceOf(engine(db, 2, 2)) + priceOf(engine(db, 3, 0));
    assert.equal(priceOf(engine(db, 1, 6)), 2 * 200 + 40, 'two guests above the four included: 20 € each, once');
    const quote = quoteOf(db);
    assert.equal(quote.composition.subtotal, expected);
    assert.equal(quote.totalPrice, expected);
    const six = quoteOf(db, { adults: 6, stayComposition: composition([{ propertyId: 1, occupied: true, adults: 6 }, { propertyId: 2, occupied: false }, { propertyId: 3, occupied: false }]) });
    assert.equal(six.composition.subtotal, priceOf(engine(db, 1, 6)) + priceOf(engine(db, 2, 0)) + priceOf(engine(db, 3, 0)), 'six placed at Estiva: its surcharge, the others at base');
  });

  test('rule 13 — a blocked-only property is priced like an occupied one; the nights follow the seasons of every property', () => {
    const db = seed();
    register(db);
    const quote = quoteOf(db);
    const byLabel = Object.fromEntries(quote.composition.lines.map((l) => [l.label, l]));
    assert.equal(byLabel.Lodge.amount, 160);
    assert.equal(byLabel.Lodge.status, 'Bloqué seulement');
    assert.equal(byLabel.Estiva.status, 'Occupé');
    assert.equal(quote.nights, 2);
    assert.deepEqual(quote.nightlyBreakdown.map((n) => n.date), [D0, D1]);
    assert.equal(quote.nightlyBreakdown.reduce((s, n) => s + n.price, 0), quote.composition.subtotal);
  });

  test('rules 2, 13 — every property is included: one the body leaves out is priced and closed to others, without being occupied', () => {
    const db = seed();
    register(db);
    const quote = quoteOf(db, { stayComposition: composition([{ propertyId: 1, occupied: true, adults: 5 }]) });
    const lines = quote.composition.lines.filter((l) => l.kind === 'property');
    assert.deepEqual(lines.map((l) => [l.label, l.status]), [['Estiva', 'Occupé'], ['Granja', 'Bloqué seulement'], ['Lodge', 'Bloqué seulement']]);
  });

  test('rule 14 — an extra bed adds people × nights × price per person per night', () => {
    const db = seed();
    register(db);
    const base = quoteOf(db).composition.subtotal;
    const bed = { label: 'Chambre du haut', propertyId: 1, beds: 3, adults: 2, children: 1, pricePerPersonNight: 15 };
    const quote = quoteOf(db, { stayComposition: composition(ALL.properties, [bed]) });
    const line = quote.composition.lines.find((l) => l.kind === 'extraBed');
    assert.equal(line.amount, 3 * 2 * 15);
    assert.equal(line.propertyName, 'Estiva');
    assert.equal(quote.composition.subtotal, base + 90);
    const free = quoteOf(db, { stayComposition: composition(ALL.properties, [{ ...bed, pricePerPersonNight: 0 }]) });
    assert.equal(free.composition.subtotal, base, 'a price of 0 is allowed');
  });

  test('rule 21 — a bed with no typed label carries the English default for the English PDF, a typed one does not', () => {
    const db = seed();
    register(db);
    const bed = { propertyId: 1, beds: 1, adults: 1, children: 0, pricePerPersonNight: 10 };
    const lineOf = (extra) => quoteOf(db, { stayComposition: composition(ALL.properties, [{ ...bed, ...extra }]) }).composition.lines.find((l) => l.kind === 'extraBed');
    assert.equal(lineOf({}).labelEn, 'Extra bed');
    assert.equal(lineOf({}).label, 'Couchage d’appoint');
    assert.equal(lineOf({ label: 'Lit bébé' }).labelEn, undefined);
    assert.equal(quoteOf(db).composition.display.documentTitleEn, 'Estate privatization');
    assert.equal(quoteOf(db).composition.display.propertyLabelEn, 'Entire estate');
  });

  test('rule 15 — a property\'s minimum stay is information, never a refusal', () => {
    const db = seed();
    register(db);
    const quote = quoteOf(db);
    assert.ok(quote.composition.info.includes('Granja : 3 nuits minimum'), JSON.stringify(quote.composition.info));
    assert.equal(quote.minNightsBreached, false);
  });

  test('rule 16 — the lines name each property, its nights and amount, then the extra beds, then the subtotal', () => {
    const db = seed();
    register(db);
    const quote = quoteOf(db, { stayComposition: composition(ALL.properties, [{ label: 'Salon', propertyId: 2, beds: 2, adults: 2, children: 0, pricePerPersonNight: 10 }]) });
    assert.deepEqual(quote.composition.lines.map((l) => [l.kind, l.label, l.nights]), [
      ['property', 'Estiva', 2], ['property', 'Granja', 2], ['property', 'Lodge', 2], ['extraBed', 'Salon', 2],
    ]);
    assert.equal(quote.composition.accommodationTotal, quote.composition.subtotal);
    assert.deepEqual(quote.composition.display, { propertyLabel: 'Domaine entier', stayName: 'le domaine', stayNameEn: 'the estate', documentTitle: 'Privatisation du domaine', documentTitleEn: 'Estate privatization', propertyLabelEn: 'Entire estate', nameArticle: 'au' });
  });

  test('rule 16 — a negotiated price replaces the total and the detail stays', () => {
    const db = seed();
    register(db);
    const quote = quoteOf(db, { customPrice: 700 });
    assert.equal(quote.composition.customPrice, 700);
    assert.equal(quote.composition.accommodationTotal, 700);
    assert.equal(quote.finalPrice, 700);
    assert.ok(quote.composition.lines.length >= 3);
    assert.equal(quote.composition.subtotal, 860);
  });

  test('rule 16bis — a negotiated price is shared over the properties on their own prices, the remainder on the last', () => {
    assert.deepEqual(negotiatedShares([30000, 20000, 10000], 500), [25000, 16667, 8333]);
    assert.equal(negotiatedShares([30000, 20000, 10000], 500).reduce((a, b) => a + b, 0), 50000);
    assert.deepEqual(negotiatedShares([0, 0], 10), [0, 1000], 'no price to prorate on: the last property takes it');
  });

  test('rule 18 — the tax is computed per occupied property, on the people placed there, with its own rate; none on blocked-only properties', () => {
    const db = seed();
    register(db);
    const quote = quoteOf(db);
    assert.deepEqual(quote.composition.touristTax.perProperty.map((r) => [r.propertyName, r.adults, r.share]), [['Estiva', 3, 9], ['Granja', 2, 4]]);
    assert.equal(quote.touristTaxTotal, 13);
    assert.equal(quote.composition.touristTax.total, 13);
  });

  test('rule 18 — a percentage rate reads the property\'s share of the price, and minors and extra beds owe nothing', () => {
    const db = seed();
    register(db);
    const placed = composition([
      { propertyId: 1, occupied: false }, { propertyId: 2, occupied: false }, { propertyId: 3, occupied: true, adults: 2 },
    ], [{ label: 'Salon', propertyId: 3, beds: 2, adults: 2, children: 0, pricePerPersonNight: 10 }]);
    const quote = quoteOf(db, { adults: 4, stayComposition: placed });
    const lodge = quote.composition.touristTax.perProperty[0];
    const alone = calculateReservationQuote({
      ...FICHE, db, propertyId: 3, adults: 2, children: 0, teens: 0, babies: 0, platform: 'direct',
    });
    assert.equal(lodge.share, alone.touristTaxTotal, 'the tax of the Lodge alone — the extra bed adds nothing to its base');
    const kids = quoteOf(db, { adults: 0, children: 2, stayComposition: composition([{ propertyId: 3, occupied: true, children: 2 }]) });
    assert.equal(kids.touristTaxTotal, 0, 'minors owe none');
  });

  test('rule 18 — with a negotiated price the percentage base is the property\'s prorated share', () => {
    const db = seed();
    register(db);
    const placed = composition([{ propertyId: 1, occupied: false }, { propertyId: 2, occupied: false }, { propertyId: 3, occupied: true, adults: 2 }]);
    const full = quoteOf(db, { adults: 2, stayComposition: placed });
    const half = quoteOf(db, { adults: 2, stayComposition: placed, customPrice: full.composition.subtotal / 2 });
    const share = (q) => q.composition.touristTax.perProperty[0].share;
    assert.ok(share(half) > 0 && share(half) < share(full), `${share(half)} < ${share(full)}`);
  });

  test('rule 18 — without a negotiated price the percentage base is the price the property is billed at for the party placed, surcharge included', () => {
    const db = seed();
    db.prepare('UPDATE properties SET basePriceIncludedGuests = 1, extraGuestPrice = 20 WHERE id = 3').run();
    register(db);
    const placed = composition([{ propertyId: 1, occupied: false }, { propertyId: 2, occupied: false }, { propertyId: 3, occupied: true, adults: 1 }]);
    const quote = quoteOf(db, { adults: 1, stayComposition: placed });
    const billed = priceOf(engine(db, 3, 1));
    assert.equal(billed, 2 * 80);
    const alone = calculateReservationQuote({
      ...FICHE, db, propertyId: 3, adults: 1, children: 0, teens: 0, babies: 0, platform: 'direct', customPrice: billed,
    });
    assert.equal(quote.composition.touristTax.perProperty[0].share, alone.touristTaxTotal);
  });

  test('rule 16bis — a negotiated price is prorated over the properties AND the extra beds; the beds\' share owes no tax', () => {
    const db = seed();
    db.prepare('UPDATE properties SET basePriceIncludedGuests = 1, extraGuestPrice = 20 WHERE id = 3').run();
    register(db);
    const placed = composition(
      [{ propertyId: 1, occupied: false }, { propertyId: 2, occupied: false }, { propertyId: 3, occupied: true, adults: 2 }],
      [{ label: 'Salon', propertyId: 3, beds: 2, adults: 2, children: 0, pricePerPersonNight: 10 }],
    );
    // Composed-stay-solo-parity rule 4 (amended 2026-12-09) — the negotiated price replaces the nights: what it holds beyond the surcharge is shared on the properties' nights and the beds.
    const nightsOf = (q) => q.nightlyBreakdown.reduce((sum, n) => sum + n.price, 0);
    const own = engine(db, 3, 2);
    const beds = 2 * 2 * 10;
    const quote = quoteOf(db, { adults: 4, stayComposition: placed, customPrice: 110 });
    const alone = calculateReservationQuote({
      ...FICHE, db, propertyId: 3, adults: 2, children: 0, teens: 0, babies: 0, platform: 'direct',
      customPrice: ((110 - own.extraGuestSurcharge) * nightsOf(own)) / (nightsOf(own) + beds + nightsOf(engine(db, 1, 0)) + nightsOf(engine(db, 2, 0))),
    });
    assert.equal(quote.composition.touristTax.perProperty[0].share, alone.touristTaxTotal);
  });

  test('rule 20 — the schedule is the plugin\'s own, not the lead property\'s', () => {
    const db = seed();
    register(db, { depositPercent: '20' });
    const quote = quoteOf(db);
    assert.equal(db.prepare('SELECT depositPercent FROM properties WHERE id = 1').get().depositPercent, 50);
    assert.equal(Math.round((quote.depositAmount / quote.totalStayPrice) * 100), 20);
  });

  test('rule 17 — a saved devis replays each property\'s own stored nights and tariff when the price is locked', () => {
    const db = seed();
    register(db);
    const first = quoteOf(db);
    db.prepare("INSERT INTO clients (id, firstName, lastName, email) VALUES (1, 'A', 'B', 'a@b.fr')").run();
    const id = Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults)
      VALUES ('devis', 1, 1, ?, ?, 5)`).run(D0, D2).lastInsertRowid);
    db.prepare('INSERT INTO privatizations (reservationId) VALUES (?)').run(id);
    for (const part of [{ id: 1, occupied: 1, adults: 3 }, { id: 2, occupied: 1, adults: 2 }, { id: 3, occupied: 0, adults: 0 }]) {
      const snapshot = engine(db, part.id, 1).tariffSnapshot;
      db.prepare('INSERT INTO privatization_properties (reservationId, propertyId, occupied, adults, tariffSnapshot) VALUES (?, ?, ?, ?, ?)')
        .run(id, part.id, part.occupied, part.adults, JSON.stringify(snapshot));
      engine(db, part.id, 1).nightlyBreakdown.forEach((n) => db.prepare(
        'INSERT INTO privatization_property_nights (reservationId, propertyId, date, seasonLabel, pricingMode, price) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(id, part.id, n.date, n.seasonLabel, n.pricingMode, n.price));
    }
    db.prepare('UPDATE pricing_rules SET pricePerNight = pricePerNight * 2').run();
    const locked = calculateReservationQuote({
      ...FICHE, propertyId: 1, db, bookingId: id, stayComposition: ALL, lockedNightlyBreakdown: [{ date: D0, price: 1 }],
    });
    assert.equal(locked.composition.subtotal, first.composition.subtotal, 'the nights keep the price they were sold at');
    const refreshed = calculateReservationQuote({ ...FICHE, propertyId: 1, db, bookingId: id, stayComposition: ALL, lockedNightlyBreakdown: [] });
    assert.ok(refreshed.composition.subtotal > first.composition.subtotal, 'unlocked (« Actualiser les tarifs »): today\'s tariff');
  });

  test('edge — a property added after the booking is not part of it and says so', () => {
    const db = seed();
    register(db);
    db.prepare("INSERT INTO clients (id, firstName, lastName, email) VALUES (1, 'A', 'B', 'a@b.fr')").run();
    const id = Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults)
      VALUES ('reservation', 1, 1, ?, ?, 3)`).run(D0, D2).lastInsertRowid);
    db.prepare('INSERT INTO privatizations (reservationId) VALUES (?)').run(id);
    db.prepare('INSERT INTO privatization_properties (reservationId, propertyId, occupied, adults) VALUES (?, 1, 1, 3), (?, 2, 0, 0)').run(id, id);
    const quote = calculateReservationQuote({ ...FICHE, propertyId: 1, db, bookingId: id, kind: 'reservation' });
    assert.deepEqual(quote.composition.lines.map((l) => l.label), ['Estiva', 'Granja']);
    assert.ok(quote.composition.info.includes('Lodge : ajouté après la réservation, non inclus'));
  });

  test('a fiche that is not a privatization is priced by the one-property engine, with no composition', () => {
    const db = seed();
    register(db);
    const quote = calculateReservationQuote({ ...FICHE, propertyId: 1, db, adults: 4, children: 0, teens: 0, babies: 0 });
    assert.equal('composition' in quote, false);
    assert.equal(quote.totalPrice, 400);
  });
}
