// specs/reservations/composed-stay-party-per-property.md rules 7, 8, 9, 10, 11, 13, 14, 15 — the party placed by hand per property: the rows keep the operator's numbers,
// the counters are bounded by the property's beds only, a group rise goes to « Reste à placer » and a drop is trimmed smallest property first, « Répartir
// automatiquement » gives the placement back to the server, a property opened starts at 0, and the stored split reopens as typed.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const { reservationBlocks } = require('../../../domains/settings/utils/pluginReservationBlocks');

  const { db } = fx;
  fx.install();

  // Estiva (1): 6 places, 1 baby bed, 3 doubles. Granja (2): 4 places, 2 baby beds.
  db.prepare('UPDATE properties SET doubleBeds = 3, singleBeds = 0 WHERE id = 1').run();
  const router = fx.registry.get(fx.ID).mounts.find((m) => m.path === '/api/privatizations').router;
  const call = (route, payload) => new Promise((resolve) => {
    const layer = router.stack.find((l) => l.route && l.route.path === route);
    layer.route.stack[0].handle({ body: payload }, { status(code) { this.code = code; return this; }, json(answer) { resolve({ status: this.code || 200, body: answer }); return this; } });
  });

  let slot = 0;
  const range = () => { slot += 5; return { startDate: fx.inDays(400 + slot), endDate: fx.inDays(402 + slot) }; };
  const row = (propertyId, extra = {}) => ({
    propertyId, occupied: true, adults: 0, children: 0, babies: 0, ...extra,
  });
  const placement = (party, properties, extra = {}) => call('/placement', {
    ...range(), adults: 0, children: 0, babies: 0, ...party, properties, occupiedFixed: true, ...extra,
  });
  const peopleOf = (answer) => answer.body.placed.map((r) => [r.adults, r.children, r.babies]);

  test('rule 7 — by hand the server moves nobody: the rows keep their numbers where the server would have filled the largest property first', async () => {
    // Estiva's beds are typed: in server mode the party is placed afresh, largest property first.
    const rows = [row(1, { adults: 2, doubleBeds: 3, singleBeds: 0 }), row(2, { adults: 3 })];
    const served = await placement({ adults: 5 }, rows);
    assert.deepEqual(peopleOf(served).map((p) => p[0]), [5, 0], 'server mode: largest property first');
    const byHand = await placement({ adults: 5 }, rows, { byHand: true });
    assert.deepEqual(peopleOf(byHand).map((p) => p[0]), [2, 3]);
    assert.equal(byHand.body.byHand, true);
    assert.equal(byHand.body.summary.remaining.tone, 'success');
  });

  test('rule 9 — a group rise goes to « Reste à placer », nobody moves', async () => {
    const answer = await placement({ adults: 7, children: 1 }, [row(1, { adults: 2 }), row(2, { adults: 3 })], { byHand: true });
    assert.deepEqual(peopleOf(answer), [[2, 0, 0], [3, 0, 0]]);
    assert.deepEqual(
      [answer.body.summary.remaining.adults, answer.body.summary.remaining.children, answer.body.summary.remaining.text],
      [2, 1, 'Reste à placer : 3 — 2 adultes · 1 enfant'],
    );
  });

  test('rule 9 — a group drop is taken off the smallest properties first, band by band, the others staying as typed', async () => {
    const rows = [row(1, { adults: 3, children: 1 }), row(2, { adults: 2, children: 1, babies: 1 })];
    const answer = await placement({ adults: 3, children: 1, babies: 0 }, rows, { byHand: true });
    // 5 adults → 3: Granja (smallest) gives 2 first; 2 children → 1: Granja gives its child; its baby goes.
    assert.deepEqual(peopleOf(answer), [[3, 1, 0], [0, 0, 0]]);
    const partial = await placement({ adults: 4, children: 2, babies: 1 }, rows, { byHand: true });
    assert.deepEqual(peopleOf(partial), [[3, 1, 0], [1, 1, 1]], 'only the adult band is over: Granja gives one adult');
  });

  test('rule 8 — a counter is bounded by the beds of the property alone, the group never bounds it', async () => {
    const { body } = await call('/quote', {
      ...range(), adults: 2, children: 0, babies: 0, mode: 'privatization',
      stayComposition: { plugin: fx.ID, byHand: true, properties: [row(1, { adults: 2 }), row(2, { adults: 4 })], extraBeds: [] },
    });
    const [estiva, granja] = body.tiles.properties;
    assert.deepEqual(estiva.bounds, { adults: 6 - 0, children: 6 - 2, babies: 1 }, 'Estiva is not full: the group of 2 does not cap its counter at 2');
    assert.deepEqual(estiva.helpers, { people: null, babies: null, minors: null });
    assert.deepEqual(granja.bounds, { adults: 4, children: 0, babies: 2 });
    assert.equal(granja.helpers.people, 'Plus de place ici');
    assert.equal(granja.babyBeds, 2);
    assert.equal(body.summary.remaining.tone, 'error', '4 adults over the group of 2');
    assert.equal(body.summary.remaining.text, '4 adultes de trop');
  });

  test('rule 8 — a baby counter at its baby beds says « Plus de lit bébé ici »; a body over the beds is refused on the field', async () => {
    const { body } = await call('/quote', {
      ...range(), adults: 7, children: 0, babies: 3, mode: 'privatization',
      stayComposition: { plugin: fx.ID, byHand: true, properties: [row(1, { adults: 7, babies: 2 }), row(2, { adults: 0, babies: 2 })], extraBeds: [] },
    });
    assert.equal(body.tiles.properties[0].helpers.babies, 'Plus de lit bébé ici');
    assert.deepEqual(body.refusals.filter((r) => r.code === 'OVER_CAPACITY').map((r) => r.field).sort(), ['properties.1.adults', 'properties.1.babies']);
  });

  test('rule 11 — « Répartir automatiquement » gives the placement back to the server and clears the hand split', async () => {
    const rows = [row(1, { adults: 2 }), row(2, { adults: 3 })];
    const auto = await placement({ adults: 5 }, rows, { byHand: true, resetBeds: true, occupiedFixed: false });
    assert.equal(auto.body.byHand, false);
    assert.deepEqual(auto.body.placed.filter((r) => r.occupied).map((r) => r.adults), [5], 'the server chose the fewest properties and filled the largest');
  });

  test('rule 13 — a property switched off sends its people to « Reste à placer »; one opened starts at 0 and keeps the others as they are', async () => {
    const off = await placement({ adults: 5 }, [row(1, { adults: 2 }), row(2, { occupied: false, adults: 3 })], { byHand: true });
    assert.deepEqual(peopleOf(off), [[2, 0, 0], [0, 0, 0]]);
    assert.equal(off.body.summary.remaining.text, 'Reste à placer : 3 — 3 adultes');
    const opened = await placement({ adults: 5 }, [row(1, { adults: 5 }), row(2, { occupied: true })], { byHand: true });
    assert.deepEqual(peopleOf(opened), [[5, 0, 0], [0, 0, 0]], 'a property just opened holds nobody until the operator raises it');
  });

  test('rule 16 — by hand, free places elsewhere are not a missing-beds suggestion: « Reste à placer » says it', async () => {
    const { body } = await call('/quote', {
      ...range(), adults: 5, children: 0, babies: 0, mode: 'privatization',
      stayComposition: { plugin: fx.ID, byHand: true, properties: [row(1, { adults: 2 }), row(2, { adults: 0 })], extraBeds: [] },
    });
    assert.equal(body.suggestion, null, '3 people to place, 8 free places');
    const lacking = await call('/quote', {
      ...range(), adults: 12, children: 0, babies: 0, mode: 'privatization',
      stayComposition: { plugin: fx.ID, byHand: true, properties: [row(1, { adults: 2 }), row(2, { adults: 0 })], extraBeds: [] },
    });
    assert.equal(lacking.body.suggestion.text, 'Il manque 2 couchages.', 'capacity 10, group of 12: missing capacity');
  });

  test('rule 14 — the split is stored with its mode, reopened as typed, kept by the conversion; an old fiche reads server mode', async () => {
    const stayComposition = { plugin: fx.ID, byHand: true, properties: [row(1, { adults: 2, children: 1 }), row(2, { adults: 3, babies: 1 })], extraBeds: [] };
    const created = devisModel.create(fx.body({ adults: 5, children: 1, babies: 1, stayComposition }));
    assert.equal(created.status, 201, JSON.stringify(created));
    assert.equal(db.prepare('SELECT placementByHand FROM privatizations WHERE reservationId = ?').get(created.data.id).placementByHand, 1);
    const block = reservationBlocks(devisModel.findById(created.data.id))[fx.ID].stayComposition;
    assert.equal(block.byHand, true);
    assert.deepEqual(block.properties.map((r) => [r.adults, r.children, r.babies]), [[2, 1, 0], [3, 0, 1]]);
    const converted = devisModel.convertToReservation(created.data.id);
    assert.equal(db.prepare('SELECT placementByHand FROM privatizations WHERE reservationId = ?').get(converted.data.reservationId).placementByHand, 1);
    const old = devisModel.create(fx.body({ stayComposition: fx.FULL.stayComposition }));
    assert.equal(db.prepare('SELECT placementByHand FROM privatizations WHERE reservationId = ?').get(old.data.id).placementByHand, 0);
    assert.equal(reservationBlocks(devisModel.findById(old.data.id))[fx.ID].stayComposition.byHand, false);
  });

  test('rule 10 — the beds follow the people: beds typed lower than the people placed refuse the save on the property; the cots follow the babies', async () => {
    const { body } = await call('/quote', {
      ...range(), adults: 5, children: 0, babies: 0, mode: 'privatization',
      stayComposition: { plugin: fx.ID, byHand: true, properties: [row(1, { adults: 5, doubleBeds: 2, singleBeds: 0 }), row(2)], extraBeds: [] },
    });
    assert.deepEqual(body.refusals.filter((r) => r.field.startsWith('properties.1')).map((r) => [r.field, r.message]), [['properties.1.adults', 'Estiva : 4 personnes au plus (lits tapés)']]);
    const cots = await placement({ adults: 2, babies: 1 }, [row(1, { adults: 2, babies: 1, babyBeds: 1 }), row(2)], { byHand: true });
    assert.equal(cots.body.placed[0].babyBeds, 1, 'a typed cot follows its baby');
    const dropped = await placement({ adults: 2, babies: 0 }, [row(1, { adults: 2, babies: 1, babyBeds: 1 }), row(2)], { byHand: true });
    assert.deepEqual([dropped.body.placed[0].babies, dropped.body.placed[0].babyBeds], [0, null], 'the baby leaves, the typed cot with it');
  });

  test('rule 15 — the rest of the fiche reads the split: the stored rows, the option groups and the lead property follow what was placed per property', async () => {
    const stayComposition = { plugin: fx.ID, byHand: true, properties: [row(1, { adults: 1 }), row(2, { adults: 3, children: 1 })], extraBeds: [] };
    const created = devisModel.create(fx.body({ adults: 4, children: 1, babies: 0, startDate: fx.inDays(950), endDate: fx.inDays(952), stayComposition }));
    assert.equal(created.status, 201, JSON.stringify(created));
    assert.deepEqual(fx.rowsOf('privatization_properties', created.data.id).map((r) => [r.propertyId, r.adults, r.children]).sort(), [[1, 1, 0], [2, 3, 1]]);
    const { body } = await call('/quote', {
      ...range(), adults: 4, children: 1, babies: 0, mode: 'privatization', stayComposition,
    });
    assert.deepEqual(body.optionGroups.map((g) => [g.propertyId, g.persons]), [[1, 1], [2, 4]]);
  });

  test('rule 14 — the dates moving does not re-place a hand split: the placement keeps the stored rows', async () => {
    const answer = await placement({ adults: 5 }, [row(1, { adults: 1 }), row(2, { adults: 4 })], { byHand: true, startDate: fx.inDays(700), endDate: fx.inDays(703) });
    assert.deepEqual(peopleOf(answer).map((p) => p[0]), [1, 4]);
  });

  test('migration party_by_hand_v1 — the column exists, defaulting to 0', () => {
    const column = db.prepare('PRAGMA table_info(privatizations)').all().find((c) => c.name === 'placementByHand');
    assert.ok(column);
    assert.equal(column.dflt_value, '0');
  });
}
