// specs/reservations/domain-privatization.md rules 5, 7, 17, 24 and §4.3 — `POST /api/privatizations/quote` answers the live quote and the counter's numbers,
// `POST /api/privatizations/placement` the server's proposal; both are read-only and refuse bad dates.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const { todayIso } = require('../../../shared/localDate');
  const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
  const plugin = require('../index');

  const SCHEMA = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'schema.sql'), 'utf8');
  const ID = 'domain-privatization';
  const inDays = (days) => addDaysToIsoDate(todayIso(), days);

  function setup() {
    const db = new Database(':memory:');
    db.exec(SCHEMA);
    db.prepare("INSERT INTO properties (id, name, maxGuests, maxBabies, touristTaxPerDayPerPerson) VALUES (1, 'Estiva', 6, 1, 1.5), (2, 'Granja', 4, 2, 1)").run();
    const range = JSON.stringify([{ startDate: inDays(-365), endDate: inDays(730) }]);
    db.prepare('INSERT INTO pricing_rules (id, propertyId, pricePerNight, dateRanges) VALUES (1, 1, 200, ?), (2, 2, 150, ?)').run(range, range);
    applyPluginSchema(db, ID);
    registry.configure({ isActive: (id) => id === ID, allows: () => true });
    plugin.register(createContext(ID, { db, settingsModel: () => ({ get: () => '', set() {}, raw() {} }) }));
    const router = registry.get(ID).mounts.find((m) => m.path === '/api/privatizations').router;
    const call = (route, body) => new Promise((resolve) => {
      const layer = router.stack.find((l) => l.route && l.route.path === route);
      layer.route.stack[0].handle({ body }, { status(code) { this.code = code; return this; }, json(payload) { resolve({ status: this.code || 200, body: payload }); return this; } });
    });
    return { call, db };
  }

  const FICHE = { startDate: inDays(60), endDate: inDays(62), adults: 8, children: 1, babies: 1 };

  test.afterEach(() => { registry.discard(ID); registry.reset(); });

  test('rules 4, 5 — the placement route proposes the party over the properties it takes (both are needed for 9 people), in capacity order', async () => {
    const { call } = setup();
    const { status, body } = await call('/placement', { ...FICHE, properties: [] });
    assert.equal(status, 200);
    assert.deepEqual(body.placed.map((r) => [r.name, r.occupied, r.adults, r.children, r.babies, r.maxGuests, r.maxBabies]), [
      ['Estiva', true, 6, 0, 1, 6, 1], ['Granja', true, 2, 1, 0, 4, 2],
    ]);
    assert.deepEqual(body.refusals, []);
    assert.equal(body.placement.adults.gapText, null);
  });

  test('rules 5, 7 — a party that does not fit is proposed as far as it goes, and the gap is told', async () => {
    const { call } = setup();
    const { body } = await call('/placement', { startDate: FICHE.startDate, endDate: FICHE.endDate, adults: 12, children: 0, babies: 0, properties: [] });
    assert.equal(body.placement.adults.placed, 10);
    assert.deepEqual(body.refusals.map((r) => [r.code, r.message]), [['UNPLACED', '2 adultes sans couchage']]);
  });

  test('§4.3 — the quote route answers the lines, the tax per property, the total, the info and the counter', async () => {
    const { call } = setup();
    const placed = (await call('/placement', { ...FICHE, properties: [] })).body.placed;
    const { status, body } = await call('/quote', { ...FICHE, stayComposition: { properties: placed, extraBeds: [] } });
    assert.equal(status, 200);
    assert.deepEqual(Object.keys(body).sort(), ['accommodationTotal', 'bedInventory', 'bedRecap', 'byHand', 'cautionAmount', 'customPrice', 'fee', 'info', 'lines', 'minNights', 'mode', 'optionGroups', 'placement', 'refusals', 'subtotal', 'suggestion', 'summary', 'tiles', 'total', 'touristTax', 'touristTaxTotal']);
    assert.deepEqual(body.lines.map((l) => [l.label, l.amount]), [['Estiva', 400], ['Granja', 300]]);
    assert.equal(body.subtotal, 700);
    assert.deepEqual(body.touristTax.map((t) => [t.propertyName, t.share]), [['Estiva', 18], ['Granja', 4]]);
    assert.equal(body.touristTaxTotal, 22);
    assert.equal(body.total, 722);
    assert.deepEqual(body.placement.babies, { party: 1, placed: 1, gapText: null, remedy: null });
    assert.deepEqual(body.refusals, []);
  });

  test('§4.3 — the lines and the tax rows come ready to print: key, detail, tag, label, amount', async () => {
    const { call } = setup();
    const placed = (await call('/placement', { ...FICHE, properties: [] })).body.placed;
    const extraBeds = [{ propertyId: 2, label: 'Salon', beds: 2, adults: 0, children: 0, pricePerPersonNight: 0 }];
    const { body } = await call('/quote', { ...FICHE, adults: 9, children: 1, babies: 1, stayComposition: { properties: placed.map((r) => ({ ...r, adults: r.maxGuests - r.children })), extraBeds: [{ ...extraBeds[0], adults: 0 }] } });
    assert.deepEqual(body.lines.map((l) => [l.key, l.label, l.tag]), [['property-1', 'Estiva', 'Occupé'], ['property-2', 'Granja', 'Occupé'], ['extra-bed-new-0', 'Salon', 'Appoint']]);
    assert.match(body.lines[0].detail, /^2 nuits( · saison .+)?$/u);
    assert.equal(body.lines[2].detail, '0 pers. × 2 nuits × 0,00\u00a0€ · sans taxe');
    assert.deepEqual(body.touristTax.map((t) => [t.propertyId, t.label, t.amount, t.detail]), [
      [1, 'Taxe de séjour — Estiva', 18, '6 adultes × 2 nuits × 1,50\u00a0€'], [2, 'Taxe de séjour — Granja', 6, '3 adultes × 2 nuits × 1,00\u00a0€'],
    ]);
  });

  test('§4.3 — a property with no adult reads « Aucun adulte », in the same words whatever the engine labelled', async () => {
    const { call } = setup();
    const { body } = await call('/quote', {
      ...FICHE, adults: 4, children: 2, babies: 0,
      stayComposition: { properties: [{ propertyId: 1, occupied: true, adults: 4 }, { propertyId: 2, occupied: true, adults: 0, children: 2 }], extraBeds: [] },
    });
    assert.deepEqual(body.touristTax.map((t) => [t.propertyId, t.detail]), [[1, '4 adultes × 2 nuits × 1,50\u00a0€'], [2, 'Aucun adulte']]);
  });

  test('§4.3 — a property no one sleeps in is tagged « Bloqué seulement », and the refusals name the property by its id', async () => {
    const { call } = setup();
    const { body } = await call('/quote', {
      ...FICHE, adults: 7, children: 0, babies: 0,
      stayComposition: { properties: [{ propertyId: 1, occupied: true, adults: 7 }, { propertyId: 2, occupied: false }], extraBeds: [{ propertyId: 1, label: 'Salon', beds: 1, adults: 1, children: 1 }] },
    });
    assert.deepEqual(body.lines.filter((l) => l.kind === 'property').map((l) => l.tag), ['Occupé', 'Bloqué seulement']);
    assert.ok(body.refusals.some((r) => r.field === 'properties.1.adults' && r.code === 'OVER_CAPACITY'));
    assert.ok(body.refusals.some((r) => r.field === 'extraBeds.0' && r.code === 'OVER_CAPACITY'));
  });

  test('rule 24 — the counter numbers come from the server: an unplaced adult shows in the quote answer', async () => {
    const { call } = setup();
    const { body } = await call('/quote', { ...FICHE, stayComposition: { properties: [{ propertyId: 1, occupied: true, adults: 5 }], extraBeds: [] } });
    assert.equal(body.placement.adults.placed, 5);
    assert.equal(body.placement.adults.gapText, '3 adultes sans couchage');
    assert.ok(body.refusals.some((r) => r.code === 'UNPLACED' && r.field === 'adults'));
  });

  test('the quote route refuses dates that are not a stay, and a stay with no night', async () => {
    const { call } = setup();
    const { status, body } = await call('/quote', { ...FICHE, endDate: inDays(60), stayComposition: { properties: [] } });
    assert.equal(status, 400);
    assert.equal(body.code, 'INVALID_STAY_DATES');
  });

  // A saved privatization devis whose nights were sold at 999 € for Estiva, the tariffs since being 200 €.
  function savedDevis(db, { validUntil, startDate = FICHE.startDate, endDate = FICHE.endDate }) {
    db.prepare("INSERT INTO clients (id, firstName, lastName, email) VALUES (1, 'A', 'B', 'a@b.fr')").run();
    const id = Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, validUntil)
      VALUES ('devis', 1, 1, ?, ?, 8, ?)`).run(startDate, endDate, validUntil).lastInsertRowid);
    db.prepare('INSERT INTO privatizations (reservationId) VALUES (?)').run(id);
    [[1, 999], [2, 150]].forEach(([propertyId, price]) => {
      db.prepare('INSERT INTO privatization_properties (reservationId, propertyId, occupied, adults, price) VALUES (?, ?, 1, 2, ?)').run(id, propertyId, price * 2);
      [startDate, inDays(61)].forEach((date) => {
        db.prepare("INSERT INTO privatization_property_nights (reservationId, propertyId, date, seasonLabel, pricingMode, price) VALUES (?, ?, ?, 'Standard', 'fixed', ?)").run(id, propertyId, date, price);
        if (propertyId === 1) db.prepare("INSERT INTO reservation_nights (reservationId, date, seasonLabel, pricingMode, price) VALUES (?, ?, 'Standard', 'fixed', ?)").run(id, date, price);
      });
    });
    return id;
  }
  const PLACED = { properties: [{ propertyId: 1, occupied: true, adults: 2 }, { propertyId: 2, occupied: true, adults: 2 }], extraBeds: [] };

  test('rule 17 — the quote route replays the stored nights of a devis whose price still holds, and reprices an expired one', async () => {
    const { call, db } = setup();
    const id = savedDevis(db, { validUntil: inDays(10) });
    const held = await call('/quote', { ...FICHE, bookingId: id, kind: 'devis', stayComposition: PLACED });
    assert.equal(held.body.lines.find((l) => l.propertyId === 1).amount, 1998, 'the stored nights, not today\'s tariff');
    db.prepare('UPDATE reservations SET validUntil = ? WHERE id = ?').run(inDays(-1), id);
    const expired = await call('/quote', { ...FICHE, bookingId: id, kind: 'devis', stayComposition: PLACED });
    assert.equal(expired.body.lines.find((l) => l.propertyId === 1).amount, 400);
  });

  test('rule 17 — « Actualiser les tarifs » asks the quote at today\'s tariffs', async () => {
    const { call, db } = setup();
    const id = savedDevis(db, { validUntil: inDays(10) });
    const { body } = await call('/quote', { ...FICHE, bookingId: id, kind: 'devis', refreshPricingToCurrent: true, stayComposition: PLACED });
    assert.equal(body.lines.find((l) => l.propertyId === 1).amount, 400);
  });

  test('the past-dates guard only lifts for the dates the fiche already stored, not for any fiche that exists', async () => {
    const { call, db } = setup();
    const id = savedDevis(db, { validUntil: inDays(10) });
    const past = { ...FICHE, startDate: inDays(-2200), endDate: inDays(-2198), bookingId: id, stayComposition: PLACED };
    const { status, body } = await call('/quote', past);
    assert.equal(status, 400);
    assert.equal(body.code, 'INVALID_STAY_DATES');
  });
}
