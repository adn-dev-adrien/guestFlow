// specs/reservations/domain-privatization.md rules 4, 5, 24, 26, 27 (V4, « saisie simplifiée ») — the server chooses the fewest properties that sleep the
// party, places it, answers the strip's sentence, the ready extra-bed suggestion and the tile data; the extra-bed price is the plugin setting.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const placement = require('../placement');
  const view = require('../placementView');
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const { todayIso } = require('../../../utils/localDate');
  const { addDaysToIsoDate } = require('../../../utils/devisHelpers');
  const plugin = require('../index');

  const property = (propertyId, name, maxGuests, maxBabies, extra = {}) => ({
    propertyId, name, maxGuests, maxBabies, occupied: true, adults: 0, children: 0, babies: 0, ...extra,
  });
  const DOMAIN = [property(1, 'Granja', 10, 2), property(2, 'Estiva', 5, 1), property(3, 'Lodge', 4, 1)];
  const party = (adults, children = 0, babies = 0) => ({ adults, children, babies });
  const occupiedOf = (rows) => rows.filter((r) => r.occupied).map((r) => r.propertyId);
  const peopleOf = (rows) => rows.map((r) => r.adults + r.children);

  test('rule 4 — the default is the fewest properties that sleep the party, largest capacity first', () => {
    assert.deepEqual(occupiedOf(placement.propose({ party: party(8), properties: DOMAIN, auto: true })), [1], 'the largest property alone');
    assert.deepEqual(occupiedOf(placement.propose({ party: party(14), properties: DOMAIN, auto: true })), [1, 2]);
    assert.deepEqual(occupiedOf(placement.propose({ party: party(19), properties: DOMAIN, auto: true })), [1, 2, 3]);
    assert.deepEqual(occupiedOf(placement.propose({ party: party(30), properties: DOMAIN, auto: true })), [1, 2, 3], 'a party too big for the domain takes everything');
  });

  test('rule 4 — ties on capacity are broken by name', () => {
    const rows = [property(1, 'Zèbre', 4, 0), property(2, 'Aigle', 4, 0)];
    assert.deepEqual(occupiedOf(placement.propose({ party: party(3), properties: rows, auto: true })), [2]);
  });

  test('rule 4 — babies beyond the baby beds of the chosen set add the next property that has some', () => {
    const rows = [property(1, 'Granja', 10, 1), property(2, 'Estiva', 5, 0), property(3, 'Lodge', 4, 2)];
    const placed = placement.propose({ party: party(6, 0, 3), properties: rows, auto: true });
    assert.deepEqual(occupiedOf(placed), [1, 3], 'Estiva has no baby bed: Lodge is taken');
    assert.deepEqual(placed.map((r) => r.babies), [1, 0, 2]);
  });

  test('rule 4 — the people on extra beds are not slept by the properties: the set follows what is left', () => {
    const placed = placement.propose({ party: party(12), properties: DOMAIN, extraBeds: [{ beds: 3, adults: 3, children: 0 }], auto: true });
    assert.deepEqual(occupiedOf(placed), [1], '9 people left for the 10 beds of Granja');
  });

  test('rule 4 — an operator who fixed the occupied set keeps it, whatever the party', () => {
    const rows = [property(1, 'Granja', 10, 2, { occupied: false }), property(2, 'Estiva', 5, 1), property(3, 'Lodge', 4, 1)];
    const placed = placement.propose({ party: party(8), properties: rows });
    assert.deepEqual(occupiedOf(placed), [2, 3]);
    assert.deepEqual(peopleOf(placed), [0, 5, 3]);
  });

  test('rule 5 — an adjustment pins the people of one property and the others are placed around it, inside the same occupied set', () => {
    const placed = placement.propose({ party: party(12, 2), properties: DOMAIN, auto: true, override: { propertyId: 1, people: 6 } });
    assert.deepEqual(occupiedOf(placed), [1, 2], 'the adjustment does not open a property');
    assert.deepEqual(peopleOf(placed), [6, 5, 0]);
    assert.equal(placed[0].children, 2, 'the children go first on the adjusted property');
    const small = placement.propose({ party: party(8), properties: DOMAIN, auto: true, override: { propertyId: 1, people: 3 } });
    assert.deepEqual(peopleOf(small), [3, 0, 0], 'what the occupied set cannot hold stays unplaced: the gap is the suggestion\'s to answer');
  });

  test('rule 5 — an adjustment never exceeds the property\'s beds', () => {
    const placed = placement.propose({ party: party(6), properties: DOMAIN, auto: true, override: { propertyId: 1, people: 40 } });
    assert.equal(placed[0].adults, 6);
  });

  test('rule 24 — the strip sentence says everybody is placed, counting the occupied properties and the extra beds', () => {
    const rows = placement.propose({ party: party(12, 1, 1), properties: DOMAIN, auto: true }).map((r, i) => ({ ...DOMAIN[i], ...r }));
    const ok = view.describe({ party: party(12, 1, 1), rows }).summary;
    assert.deepEqual(ok, { ok: true, text: '14 personnes, toutes couchées · 2 logements occupés' });
    const bed = { beds: 3, adults: 3, children: 0 };
    const withBed = view.describe({ party: party(13), rows: [{ ...DOMAIN[0], adults: 10 }], extraBeds: [bed] }).summary;
    assert.deepEqual(withBed, { ok: true, text: '13 personnes, toutes couchées · 1 logement occupé (+ 1 appoint)' });
    assert.equal(view.describe({ party: party(12), rows: [{ ...DOMAIN[0], adults: 10 }], extraBeds: [bed] }).summary.text, '1 couchage adulte de trop', 'a surplus is a gap, not a success');
    assert.deepEqual(view.describe({ party: party(1), rows: [{ ...DOMAIN[0], adults: 1 }] }).summary, { ok: true, text: '1 personne, couchée · 1 logement occupé' });
  });

  test('rule 24 — the first gap leads: people without a bed, then a baby without a baby bed', () => {
    const rows = [{ ...DOMAIN[0], adults: 8 }];
    assert.deepEqual(view.describe({ party: party(11), rows }).summary, { ok: false, text: '3 personnes sans couchage' });
    assert.deepEqual(view.describe({ party: party(8, 0, 3), rows }).summary, { ok: false, text: '3 bébés sans lit bébé' });
    assert.deepEqual(view.describe({ party: party(8, 0, 1), rows }).summary, { ok: false, text: '1 bébé sans lit bébé' });
  });

  test('rule 26 — missing beds come with « Ouvrir <logement> » and an extra bed pre-filled with the setting\'s price', () => {
    const rows = [{ ...DOMAIN[0], adults: 8, children: 2 }, { ...DOMAIN[1], occupied: false }, { ...DOMAIN[2], occupied: false }];
    const { suggestion } = view.describe({ party: party(11, 2), rows, extraBedPrice: 42 });
    assert.equal(suggestion.missing, 3);
    assert.equal(suggestion.text, 'Il manque 3 couchages.');
    assert.deepEqual(suggestion.actions, [
      { kind: 'openProperty', propertyId: 2, label: 'Ouvrir Estiva' },
      {
        kind: 'addExtraBed',
        label: 'Couchage d’appoint (3 lits)',
        extraBed: { label: 'Couchage d’appoint', propertyId: 1, beds: 3, adults: 3, children: 0, pricePerPersonNight: 42 },
      },
    ]);
  });

  test('rule 26 — with every property occupied only the extra bed is proposed; nothing is missing, no suggestion', () => {
    const full = DOMAIN.map((r) => ({ ...r, adults: r.maxGuests }));
    const { suggestion } = view.describe({ party: party(22), rows: full, extraBedPrice: 35 });
    assert.deepEqual(suggestion.actions.map((a) => a.kind), ['addExtraBed']);
    assert.equal(suggestion.actions[0].label, 'Couchage d’appoint (3 lits)');
    assert.equal(view.describe({ party: party(19), rows: full, extraBedPrice: 35 }).suggestion, null);
  });

  test('rule 26 — a baby with no baby bed gets its own sentence, and a blocked property that has one to open', () => {
    const rows = [{ ...DOMAIN[0], adults: 4, maxBabies: 0 }, { ...DOMAIN[1], occupied: false }];
    const { suggestion } = view.describe({ party: party(4, 0, 2), rows });
    assert.equal(suggestion.text, '2 bébés sans lit bébé.');
    assert.deepEqual(suggestion.actions, [{ kind: 'openProperty', propertyId: 2, label: 'Ouvrir Estiva' }]);
  });

  test('rule 27 — the tiles carry the beds, the people, the baby beds and the readable capacity', () => {
    const rows = [{ ...DOMAIN[0], adults: 9, children: 1, babies: 1 }, { ...DOMAIN[1], occupied: false }];
    const { tiles } = view.describe({
      party: party(9, 1, 1), rows, extraBeds: [{ id: 4, label: 'Chambre du haut', propertyId: 1, propertyName: 'Granja', beds: 3, adults: 2, children: 0, pricePerPersonNight: 35 }],
    });
    // multi-property-stays rule 3 — « 10 / 10 personnes · 1 / 2 bébés », the inventory beside it, no drawn beds.
    assert.deepEqual(tiles.properties[0], {
      propertyId: 1, name: 'Granja', occupied: true, beds: 10, taken: 10, babyBeds: 2, babiesTaken: 1, doubleBeds: 0, singleBeds: 0, inventoryText: '0 double · 0 simple · 2 lits bébé', capacityText: '10 / 10 personnes · 1 / 2 bébés',
      cots: {
        value: 1, max: 2, typed: false, price: 0, helper: 'Un par bébé',
      }, // multi-property-stays rule 32
    });
    assert.equal(tiles.properties[1].capacityText, 'Bloqué · personne, pas de ménage');
    assert.equal(tiles.properties[1].occupied, false);
    assert.equal(tiles.extraBeds[0].capacityText, '2 / 3 lits · Granja');
    assert.match(tiles.extraBeds[0].priceText, /^35,00\s€\/pers\.\/nuit · sans taxe$/);
  });

  const SCHEMA = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'schema.sql'), 'utf8');
  const ID = 'domain-privatization';
  const inDays = (days) => addDaysToIsoDate(todayIso(), days);

  function setup(settings = {}) {
    const db = new Database(':memory:');
    db.exec(SCHEMA);
    db.prepare("INSERT INTO properties (id, name, maxGuests, maxBabies, touristTaxPerDayPerPerson) VALUES (1, 'Granja', 10, 2, 1), (2, 'Estiva', 5, 1, 1), (3, 'Lodge', 4, 1, 1)").run();
    const range = JSON.stringify([{ startDate: inDays(-365), endDate: inDays(730) }]);
    db.prepare('INSERT INTO pricing_rules (id, propertyId, pricePerNight, dateRanges) VALUES (1, 1, 300, ?), (2, 2, 140, ?), (3, 3, 125, ?)').run(range, range, range);
    applyPluginSchema(db, ID);
    registry.configure({ isActive: (id) => id === ID, allows: () => true });
    plugin.register(createContext(ID, { db, settingsModel: () => ({ get: (_id, key) => settings[key] ?? '', set() {}, raw() {} }) }));
    const router = registry.get(ID).mounts.find((m) => m.path === '/api/privatizations').router;
    return (route, body) => new Promise((resolve) => {
      const layer = router.stack.find((l) => l.route && l.route.path === route);
      layer.route.stack[0].handle({ body }, { status(code) { this.code = code; return this; }, json(payload) { resolve({ status: this.code || 200, body: payload }); return this; } });
    });
  }

  const DATES = { startDate: inDays(60), endDate: inDays(62) };

  test.afterEach(() => { registry.discard(ID); registry.reset(); });

  test('rule 4 — the placement route chooses the occupied properties unless the operator fixed them', async () => {
    const call = setup();
    const auto = (await call('/placement', { ...DATES, adults: 8, children: 0, babies: 0, properties: [] })).body;
    assert.deepEqual(auto.placed.filter((r) => r.occupied).map((r) => r.name), ['Granja']);
    assert.equal(auto.summary.text, '8 personnes, toutes couchées · 1 logement occupé');
    const fixed = (await call('/placement', { ...DATES, adults: 8, children: 0, babies: 0, occupiedFixed: true, properties: [] })).body;
    assert.equal(fixed.placed.every((r) => r.occupied), true, 'a fixed set leaves the properties the body does not name occupied');
  });

  test('rule 5 — the placement route honours an adjustment and re-places the rest around it', async () => {
    const call = setup();
    const { body } = await call('/placement', { ...DATES, adults: 12, children: 0, babies: 0, override: { propertyId: 1, people: 4 }, properties: [] });
    assert.deepEqual(body.placed.map((r) => [r.name, r.occupied, r.adults]), [['Granja', true, 4], ['Estiva', true, 5], ['Lodge', false, 0]]);
    assert.equal(body.suggestion.missing, 3);
  });

  test('rule 26 — the quote answers the suggestion with the price of the plugin setting (35 € by default)', async () => {
    const rowsFor = (ids) => [1, 2, 3].map((id) => ({ propertyId: id, occupied: ids.includes(id), adults: id === 1 ? 10 : 0, children: 0, babies: 0 }));
    const fiche = { ...DATES, adults: 13, children: 0, babies: 0 };
    const byDefault = (await setup()('/quote', { ...fiche, stayComposition: { properties: rowsFor([1]), extraBeds: [] } })).body;
    assert.equal(byDefault.summary.text, '3 personnes sans couchage');
    assert.equal(byDefault.suggestion.actions.find((a) => a.kind === 'addExtraBed').extraBed.pricePerPersonNight, 35);
    registry.discard(ID); registry.reset();
    const custom = (await setup({ extraBedPricePerPersonNight: '42,5' })('/quote', { ...fiche, stayComposition: { properties: rowsFor([1]), extraBeds: [] } })).body;
    assert.equal(custom.suggestion.actions.find((a) => a.kind === 'addExtraBed').extraBed.pricePerPersonNight, 42.5);
    assert.equal(custom.tiles.properties.find((t) => t.name === 'Estiva').capacityText, 'Bloqué · personne, pas de ménage');
  });

  test('rule 26 — the setting refuses a negative price and accepts a comma', () => {
    const { SETTING_KEYS, extraBedPrice } = require('../settings');
    const setting = SETTING_KEYS.find((s) => s.key === 'extraBedPricePerPersonNight');
    assert.equal(setting.validate('-1') !== null, true);
    assert.equal(setting.validate('abc') !== null, true);
    assert.equal(setting.validate('42,5'), null);
    assert.equal(extraBedPrice(() => '42,5'), 42.5);
    assert.equal(extraBedPrice(() => ''), 35);
    assert.equal(extraBedPrice(() => '-3'), 35);
  });
}
