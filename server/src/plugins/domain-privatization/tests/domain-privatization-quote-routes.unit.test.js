// specs/reservations/domain-privatization.md rules 5, 7, 24 and §4.3 — `POST /api/privatizations/quote` answers the live quote and the counter's numbers,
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
  const { todayIso } = require('../../../utils/localDate');
  const { addDaysToIsoDate } = require('../../../utils/devisHelpers');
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
    return { call };
  }

  const FICHE = { startDate: inDays(60), endDate: inDays(62), adults: 8, children: 1, babies: 1 };

  test.afterEach(() => { registry.discard(ID); registry.reset(); });

  test('rule 5 — the placement route proposes the party over every property, in name order, occupied by default', async () => {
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
    assert.deepEqual(Object.keys(body).sort(), ['accommodationTotal', 'customPrice', 'info', 'lines', 'placement', 'refusals', 'subtotal', 'total', 'touristTax', 'touristTaxTotal']);
    assert.deepEqual(body.lines.map((l) => [l.label, l.amount]), [['Estiva', 400], ['Granja', 300]]);
    assert.equal(body.subtotal, 700);
    assert.deepEqual(body.touristTax.map((t) => [t.propertyName, t.share]), [['Estiva', 18], ['Granja', 4]]);
    assert.equal(body.touristTaxTotal, 22);
    assert.equal(body.total, 722);
    assert.deepEqual(body.placement.babies, { party: 1, placed: 1, gapText: null });
    assert.deepEqual(body.refusals, []);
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
}
