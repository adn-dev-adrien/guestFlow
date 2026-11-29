// specs/reservations/multi-property-stays.md rules 13, 16, 17, 18, 30 (« sold lines kept ») — ONE article sold on two properties is two lines with
// their own « offered », their own free units, their own cots and their own sold price: option state is keyed by (propertyId, optionId), never by optionId
// against the lead's catalogue. Every case here shares ONE option between La Granja and Aventura (the earlier suites gave each property its own).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const { calculateReservationQuote } = require('../../../utils/pricing');
  const { todayIso } = require('../../../utils/localDate');
  const { addDaysToIsoDate } = require('../../../utils/devisHelpers');
  const plugin = require('../index');
  const { ensureFeeOption } = require('../feeOption');

  const SCHEMA = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'schema.sql'), 'utf8');
  const ID = 'domain-privatization';
  const inDays = (days) => addDaysToIsoDate(todayIso(), days);
  const [D0, D2] = [inDays(60), inDays(62)];
  const RANGE = JSON.stringify([{ startDate: inDays(-365), endDate: inDays(730) }]);
  const [GRANJA, AVENTURA] = [1, 2];
  const [MENAGE, PACK, COT] = [1, 2, 3];

  // « Ménage » (90 € at La Granja, 60 € at Aventura), « Pack bienvenue » (10 €, one free unit at La Granja only), « Lit bébé » (a cot: 8 € at La Granja, 12 € at Aventura).
  function seed() {
    const db = new Database(':memory:');
    db.exec(SCHEMA);
    if (!db.prepare('PRAGMA table_info(reservation_options)').all().some((c) => c.name === 'propertyId')) db.exec('ALTER TABLE reservation_options ADD COLUMN propertyId INTEGER');
    const property = db.prepare(`INSERT INTO properties (id, name, maxGuests, maxBabies, singleBeds, doubleBeds, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit,
      touristTaxMode, defaultCautionAmount, depositPercent) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'per_stay', 'none', 100, 50)`);
    property.run(GRANJA, 'La Granja', 4, 2, 2, 1, 4);
    property.run(AVENTURA, 'Aventura', 4, 2, 2, 1, 4);
    const rule = db.prepare('INSERT INTO pricing_rules (id, propertyId, pricePerNight, dateRanges, minNights) VALUES (?, ?, 100, ?, 1)');
    rule.run(1, GRANJA, RANGE);
    rule.run(2, AVENTURA, RANGE);
    const option = db.prepare('INSERT INTO options (id, title, priceType, price, autoOptionType, autoEnabled) VALUES (?, ?, ?, ?, ?, ?)');
    option.run(MENAGE, 'Ménage', 'per_stay', 90, 'cleaning', 0);
    option.run(PACK, 'Pack bienvenue', 'per_stay', 10, null, 0);
    option.run(COT, 'Lit bébé', 'per_stay', 8, 'baby_bed', 1);
    const link = db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)');
    [GRANJA, AVENTURA].forEach((pid) => [MENAGE, PACK, COT].forEach((oid) => link.run(pid, oid)));
    const price = db.prepare('INSERT INTO property_option_prices (propertyId, optionId, price, freeUnits) VALUES (?, ?, ?, ?)');
    price.run(AVENTURA, MENAGE, 60, 0);
    price.run(GRANJA, PACK, 10, 1);
    price.run(AVENTURA, PACK, 10, 0);
    price.run(GRANJA, COT, 8, 0);
    price.run(AVENTURA, COT, 12, 0);
    applyPluginSchema(db, ID);
    return db;
  }

  function register(db) {
    registry.configure({ isActive: (id) => id === ID, allows: () => true });
    plugin.register(createContext(ID, { db, settingsModel: () => ({ get: () => '', set() {}, raw() {} }) }));
  }

  const FICHE = {
    startDate: D0, endDate: D2, checkInTime: '16:00', checkOutTime: '10:00', adults: 4, children: 0, babies: 0,
    selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '', kind: 'devis',
  };
  const MULTI = { plugin: ID, mode: 'multi', properties: [{ propertyId: GRANJA, occupied: true, adults: 2 }, { propertyId: AVENTURA, occupied: true, adults: 2 }], extraBeds: [] };
  const ESTATE = { plugin: ID, mode: 'privatization', properties: [{ propertyId: GRANJA, occupied: true, adults: 2 }, { propertyId: AVENTURA, occupied: true, adults: 2 }], extraBeds: [] };
  const quoteOf = (db, stayComposition, extra = {}) => calculateReservationQuote({ ...FICHE, propertyId: GRANJA, db, stayComposition, ...extra });
  const lineOn = (quote, propertyId, optionId) => quote.optionLines.find((l) => l.propertyId === propertyId && l.optionId === optionId);

  test.afterEach(() => { registry.discard(ID); registry.reset(); });

  test('rule 17 — offered is per line: a default offered at La Granja is offered there only, whatever the page-wide set says', () => {
    const db = seed();
    db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (?, ?, 1)').run(GRANJA, MENAGE);
    register(db);
    const quote = quoteOf(db, MULTI, {
      selectedOptions: [{ optionId: MENAGE, propertyId: GRANJA, quantity: 1 }, { optionId: MENAGE, propertyId: AVENTURA, quantity: 1 }],
      offeredOptionIds: [MENAGE],
    });
    assert.equal(lineOn(quote, GRANJA, MENAGE).offered, true, 'offered by La Granja\'s own default');
    assert.equal(lineOn(quote, GRANJA, MENAGE).includedInRate, true);
    assert.equal(lineOn(quote, AVENTURA, MENAGE).offered, false, 'the shared article is not offered at Aventura: its default says no, the page-wide set is not read');
    assert.equal(lineOn(quote, AVENTURA, MENAGE).totalPrice, 60);
  });

  test('rule 17 — an explicit « offered » on a line carrying a property is honoured, new or stored', () => {
    const db = seed();
    db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (?, ?, 1)').run(GRANJA, MENAGE);
    register(db);
    const quote = quoteOf(db, MULTI, {
      selectedOptions: [{ optionId: MENAGE, propertyId: GRANJA, quantity: 1, offered: false }, { optionId: MENAGE, propertyId: AVENTURA, quantity: 1, offered: true }],
    });
    assert.equal(lineOn(quote, GRANJA, MENAGE).offered, false, 'the operator un-offered the default');
    assert.equal(lineOn(quote, GRANJA, MENAGE).totalPrice, 90);
    assert.equal(lineOn(quote, AVENTURA, MENAGE).offered, true, 'a geste at Aventura');
    assert.equal(lineOn(quote, AVENTURA, MENAGE).totalPrice, 0);
    assert.equal(lineOn(quote, AVENTURA, MENAGE).includedInRate, undefined, 'a geste is « Offert », not « Comprise »');
  });

  test('rule 17 — a privatization offers nothing by itself: the page-wide set does not offer a line of the whole domain', () => {
    const db = seed();
    db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (?, ?, 1)').run(GRANJA, MENAGE);
    register(db);
    const quote = quoteOf(db, ESTATE, {
      selectedOptions: [{ optionId: MENAGE, propertyId: GRANJA, quantity: 1 }, { optionId: MENAGE, propertyId: AVENTURA, quantity: 1 }],
      offeredOptionIds: [MENAGE],
    });
    assert.deepEqual(quote.optionLines.filter((l) => l.optionId === MENAGE).map((l) => [l.propertyId, l.offered, l.totalPrice]), [[GRANJA, false, 90], [AVENTURA, false, 60]]);
  });

  test('rule 17 — a one-property fiche keeps reading the page-wide offered set', () => {
    const db = seed();
    const quote = calculateReservationQuote({
      ...FICHE, propertyId: GRANJA, db, selectedOptions: [{ optionId: MENAGE, quantity: 1 }], offeredOptionIds: [MENAGE],
    });
    assert.equal(quote.optionLines.find((l) => l.optionId === MENAGE).offered, true);
  });

  test('rule 17 — the welcome pack\'s free unit is La Granja\'s own: Aventura\'s line of the same article is billed in full', () => {
    const db = seed();
    register(db);
    const quote = quoteOf(db, MULTI, { selectedOptions: [{ optionId: PACK, propertyId: AVENTURA, quantity: 1 }, { optionId: PACK, propertyId: GRANJA, quantity: 1 }] });
    assert.equal(lineOn(quote, GRANJA, PACK).totalPrice, 0, 'one free unit at La Granja, even when Aventura\'s line is priced first');
    assert.equal(lineOn(quote, GRANJA, PACK).freeUnits, 1);
    assert.equal(lineOn(quote, AVENTURA, PACK).totalPrice, 10, 'Aventura grants none');
    assert.equal(lineOn(quote, AVENTURA, PACK).freeUnits || 0, 0);
  });

  test('rule 17 — each property\'s grant is recorded under its own key, so a re-save does not spend it twice', () => {
    const db = seed();
    register(db);
    const first = quoteOf(db, MULTI, { selectedOptions: [{ optionId: PACK, propertyId: AVENTURA, quantity: 1 }, { optionId: PACK, propertyId: GRANJA, quantity: 1 }] });
    assert.deepEqual(first.tariffSnapshot.grantedFreeUnitsByOption, { [`${AVENTURA}:${PACK}`]: 0, [`${GRANJA}:${PACK}`]: 1 });
    assert.deepEqual(first.tariffSnapshot.freeUnitsByOption, { [`${GRANJA}:${PACK}`]: 1 });
  });

  test('rule 17 — a privatization grants no free unit at all, even where the property\'s catalogue does', () => {
    const db = seed();
    register(db);
    const quote = quoteOf(db, ESTATE, { selectedOptions: [{ optionId: PACK, propertyId: GRANJA, quantity: 1 }, { optionId: PACK, propertyId: AVENTURA, quantity: 1 }] });
    assert.deepEqual(quote.optionLines.filter((l) => l.optionId === PACK).map((l) => [l.propertyId, l.totalPrice]), [[GRANJA, 10], [AVENTURA, 10]]);
  });

  test('rule 16 — a baby-bed line is the property\'s own: its price, its babies, its own cot option', () => {
    const db = seed();
    register(db);
    const party = { adults: 4, children: 0, babies: 3, babyBeds: 3 };
    const quote = quoteOf(db, { ...MULTI, properties: [{ propertyId: GRANJA, occupied: true, adults: 2, babies: 1 }, { propertyId: AVENTURA, occupied: true, adults: 2, babies: 2 }] }, party);
    assert.deepEqual([lineOn(quote, GRANJA, COT), lineOn(quote, AVENTURA, COT)].map((l) => [l.quantity, l.unitPrice, l.totalPrice]), [[1, 8, 8], [2, 12, 24]]);
  });

  test('rule 16 — a property whose cot option is not enabled bills no cot, whatever the other property does', () => {
    const db = seed();
    db.prepare('DELETE FROM property_options WHERE propertyId = ? AND optionId = ?').run(GRANJA, COT);
    register(db);
    const party = { adults: 4, children: 0, babies: 3, babyBeds: 3 };
    const quote = quoteOf(db, { ...MULTI, properties: [{ propertyId: GRANJA, occupied: true, adults: 2, babies: 1 }, { propertyId: AVENTURA, occupied: true, adults: 2, babies: 2 }] }, party);
    assert.equal(lineOn(quote, GRANJA, COT), undefined);
    assert.equal(lineOn(quote, AVENTURA, COT).totalPrice, 24);
  });

  test('rule 16 — a stored baby-bed line keeps the price it was sold at when the catalogue moves', () => {
    const db = seed();
    register(db);
    const party = { adults: 4, children: 0, babies: 2, babyBeds: 2 };
    const composition = { ...MULTI, properties: [{ propertyId: GRANJA, occupied: true, adults: 2, babies: 1 }, { propertyId: AVENTURA, occupied: true, adults: 2, babies: 1 }] };
    db.prepare('UPDATE property_option_prices SET price = 20 WHERE propertyId = ? AND optionId = ?').run(AVENTURA, COT);
    const quote = quoteOf(db, composition, {
      ...party,
      lockedOptionLines: [{ lineId: 9, optionId: COT, propertyId: AVENTURA, quantity: 1, unitPrice: 12, billedUnits: 1, priceType: 'per_stay', totalPrice: 12, offered: 0 }],
    });
    assert.equal(lineOn(quote, AVENTURA, COT).unitPrice, 12, 'sold at 12 €');
    assert.equal(lineOn(quote, GRANJA, COT).unitPrice, 8, 'La Granja has no stored line: today\'s catalogue');
  });

  test('rule 30 — sold lines kept: an option a property no longer offers keeps its sold price on that property\'s line', () => {
    const db = seed();
    db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Lina', 'Exemple')").run();
    db.prepare('INSERT INTO reservations (id, clientId, propertyId, startDate, endDate, kind) VALUES (50, 1, ?, ?, ?, ?)').run(GRANJA, D0, D2, 'reservation');
    db.prepare('INSERT INTO privatizations (reservationId, mode) VALUES (50, ?)').run('multi');
    db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, propertyId) VALUES (50, ?, 1, 60, 1, ?, 60, ?)')
      .run(MENAGE, 'per_stay', AVENTURA);
    db.prepare('DELETE FROM property_options WHERE propertyId = ? AND optionId = ?').run(AVENTURA, MENAGE);
    register(db);
    const quote = quoteOf(db, MULTI, {
      bookingId: 50,
      selectedOptions: [{ optionId: MENAGE, propertyId: AVENTURA, quantity: 1 }],
      lockedOptionLines: [{ optionId: MENAGE, propertyId: AVENTURA, quantity: 1, unitPrice: 60, billedUnits: 1, priceType: 'per_stay', totalPrice: 60, offered: 0 }],
    });
    assert.equal(lineOn(quote, AVENTURA, MENAGE).totalPrice, 60, 'not dropped when Aventura stops offering the cleaning');
  });

  test('rule 13 — the forfait is the server\'s: never offered, one unit, no typed count, whatever the body carries', () => {
    const db = seed();
    register(db);
    const feeId = ensureFeeOption(db);
    db.prepare('UPDATE options SET price = 100 WHERE id = ?').run(feeId);
    const quote = quoteOf(db, ESTATE, {
      selectedOptions: [{ optionId: feeId, quantity: 7, offered: true, cardNights: 1 }],
      offeredOptionIds: [feeId],
    });
    const line = quote.optionLines.find((l) => l.optionId === feeId);
    assert.equal(line.offered, false);
    assert.equal(line.totalPrice, 200, '2 nights × 100 €, whatever the body\'s quantity');
    assert.equal(line.mandatory, true);
  });

  test('rule 18 — the merged « Ménage » line is the server\'s: one total, each property\'s own amount, cleaning judged by isCleaningOption', () => {
    const db = seed();
    db.prepare("UPDATE options SET autoOptionType = NULL, title = 'Ménage de fin de séjour' WHERE id = ?").run(MENAGE);
    register(db);
    const quote = quoteOf(db, MULTI, {
      selectedOptions: [{ optionId: MENAGE, propertyId: GRANJA, quantity: 1 }, { optionId: MENAGE, propertyId: AVENTURA, quantity: 1 }, { optionId: PACK, propertyId: AVENTURA, quantity: 1 }],
    });
    assert.deepEqual(quote.composedCleaning, {
      total: 150,
      lines: [{ optionId: MENAGE, propertyId: GRANJA, propertyName: 'La Granja', totalPrice: 90 }, { optionId: MENAGE, propertyId: AVENTURA, propertyName: 'Aventura', totalPrice: 60 }],
    });
  });

  test('rule 18 — one cleaning alone needs no merging, and a one-property fiche has none', () => {
    const db = seed();
    register(db);
    assert.equal(quoteOf(db, MULTI, { selectedOptions: [{ optionId: MENAGE, propertyId: GRANJA, quantity: 1 }] }).composedCleaning, undefined);
    assert.equal(calculateReservationQuote({ ...FICHE, propertyId: GRANJA, db, selectedOptions: [{ optionId: MENAGE, quantity: 1 }] }).composedCleaning, undefined);
  });
}
