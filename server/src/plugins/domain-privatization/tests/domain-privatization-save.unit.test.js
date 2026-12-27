// specs/reservations/domain-privatization.md rules 3, 5-8, 17, 25 and §4.3 — the save of a privatization fiche, devis and reservation: the columns the plugin sets,
// the refusals per field, the composition it stores, the block every fiche payload carries, the guests judged per property rather than against the lead one.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
  const { reservationBlocks } = require('../../../domains/settings/utils/pluginReservationBlocks');

  const { db } = fx;
  fx.install();

  const createDevis = (extra) => devisModel.create(fx.body(extra));
  const stored = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);

  function createReservation(extra) {
    const res = fx.fakeRes();
    reservationsController.create({ body: fx.body(extra), user: { email: 'admin@example.test' }, query: {} }, res);
    return res;
  }

  test('rules 3, 5, 8, 25 — the plugin sets the lead property, the party, the times and the baby beds placed', () => {
    const created = createDevis({ propertyId: undefined, children: 0, teens: 2, babyBeds: 5 });
    assert.equal(created.status, 201, JSON.stringify(created));
    const row = stored(created.data.id);
    assert.equal(row.propertyId, 1, 'the largest occupied property');
    // Grouped-platform-listings rule 22: the 2 teens of the body are placed, and stored, as children.
    assert.deepEqual([row.adults, row.children, row.teens, row.babies], [8, 2, 0, 1]);
    assert.equal(row.babyBeds, 1, 'the baby beds are the babies placed');
    assert.deepEqual([row.checkInTime, row.checkOutTime], ['16:00', '10:00'], 'the latest default check-in, the earliest default check-out (solo-parity rule 12)');
  });

  test('rule 3 — the lead property is the largest occupied one, not the first by name', () => {
    db.prepare('UPDATE properties SET maxGuests = 8 WHERE id = 2').run();
    try {
      const composition = { ...fx.FULL.stayComposition, properties: [{ propertyId: 1, occupied: true, adults: 4, children: 0, babies: 0 }, { propertyId: 2, occupied: true, adults: 4, children: 0, babies: 0 }] };
      const row = stored(createDevis({ stayComposition: composition, adults: 8, children: 0, babies: 0 }).data.id);
      assert.equal(row.propertyId, 2, 'Granja (8) leads Estiva (6) although Estiva comes first by name');
    } finally {
      db.prepare('UPDATE properties SET maxGuests = 4 WHERE id = 2').run();
    }
  });

  test('rule 3 — a property that is not occupied cannot be the lead property', () => {
    const composition = { ...fx.FULL.stayComposition, properties: [{ propertyId: 1, occupied: false }, { propertyId: 2, occupied: true, adults: 4, children: 0, babies: 0 }] };
    const row = stored(createDevis({ stayComposition: composition, adults: 4, children: 0, babies: 0 }).data.id);
    assert.equal(row.propertyId, 2);
  });

  test('rule 3 — the composition is stored: each property with its price, tax, frozen nights and tariff, and the extra beds with their id', () => {
    const extraBeds = [{ propertyId: 1, label: 'Chambre du haut', beds: 2, adults: 0, children: 0, pricePerPersonNight: 20 }];
    const created = createDevis({ stayComposition: { ...fx.FULL.stayComposition, extraBeds } });
    const id = created.data.id;
    const properties = fx.rowsOf('privatization_properties', id);
    assert.deepEqual(properties.map((r) => [r.propertyId, r.occupied, r.adults, r.children, r.babies, r.price]), [[1, 1, 5, 1, 1, 400], [2, 1, 3, 1, 0, 300]]);
    assert.ok(properties.every((r) => r.touristTax >= 0 && JSON.parse(r.tariffSnapshot)));
    assert.equal(fx.rowsOf('privatization_property_nights', id).length, 4, 'two nights for each of the two properties');
    assert.equal(fx.rowsOf('privatizations', id).length, 1);
    const beds = fx.rowsOf('privatization_extra_beds', id);
    assert.deepEqual(beds.map((b) => [b.label, b.beds, b.pricePerPersonNight]), [['Chambre du haut', 2, 20]]);
    assert.ok(beds[0].id > 0);
  });

  test('§4.3 — every fiche payload carries the composition in the draft\'s shape, extra beds with their id', () => {
    const extraBeds = [{ propertyId: 2, label: 'Salon', beds: 1, adults: 1, children: 0, pricePerPersonNight: 10 }];
    const created = createDevis({ adults: 9, stayComposition: { ...fx.FULL.stayComposition, extraBeds } });
    const block = reservationBlocks(devisModel.findById(created.data.id))[fx.ID];
    assert.equal(block.stayComposition.plugin, fx.ID);
    assert.deepEqual(block.stayComposition.properties, [
      { propertyId: 1, occupied: true, adults: 5, children: 1, babies: 1, doubleBeds: null, singleBeds: null },
      { propertyId: 2, occupied: true, adults: 3, children: 1, babies: 0, doubleBeds: null, singleBeds: null },
    ]);
    assert.deepEqual(block.stayComposition.extraBeds.map((b) => [b.label, b.propertyId, b.beds, b.adults, b.pricePerPersonNight]), [['Salon', 2, 1, 1, 10]]);
    assert.ok(block.stayComposition.extraBeds[0].id > 0);
    assert.equal(reservationBlocks({ id: 999999 })[fx.ID], null, 'a fiche that is not a privatization has no block');
  });

  test('rules 5-7 — the refusals name the band or the row: a gap in a band, a property over capacity, an extra bed over its beds, nobody occupied', () => {
    const count = () => db.prepare('SELECT COUNT(*) AS n FROM reservations').get().n;
    const before = count();
    const refusal = (extra) => devisModel.create(fx.body(extra));
    const unplaced = refusal({ adults: 9 });
    assert.equal(unplaced.status, 400);
    assert.deepEqual([unplaced.code, unplaced.field, unplaced.error], ['UNPLACED', 'adults', '1 adulte sans couchage']);
    const over = refusal({ stayComposition: { ...fx.FULL.stayComposition, properties: [{ propertyId: 1, occupied: true, adults: 8, children: 2, babies: 1 }, { propertyId: 2, occupied: true }] } });
    assert.ok(over.refusals.some((r) => r.field === 'properties.1.adults' && r.code === 'OVER_CAPACITY'));
    const bed = refusal({ stayComposition: { ...fx.FULL.stayComposition, extraBeds: [{ propertyId: 1, label: 'Salon', beds: 1, adults: 1, children: 1, pricePerPersonNight: 0 }] } });
    assert.ok(bed.refusals.some((r) => r.field === 'extraBeds.0' && r.code === 'OVER_CAPACITY'));
    const none = refusal({ stayComposition: { ...fx.FULL.stayComposition, properties: [{ propertyId: 1, occupied: false }, { propertyId: 2, occupied: false }] } });
    assert.ok(none.refusals.some((r) => r.field === 'properties' && r.code === 'NONE_OCCUPIED'));
    const negative = refusal({ stayComposition: { ...fx.FULL.stayComposition, extraBeds: [{ propertyId: 1, label: 'Salon', beds: 2, adults: 0, children: 0, pricePerPersonNight: -5 }] } });
    assert.ok(negative.refusals.some((r) => r.field === 'extraBeds.0' && r.code === 'INVALID_EXTRA_BED'));
    assert.equal(count(), before, 'a refused save writes nothing');
  });

  test('rule 7 — the reservation save answers the same refusals, with their field', () => {
    const res = createReservation({ adults: 9 });
    assert.equal(res.statusCode, 400);
    assert.deepEqual([res.body.code, res.body.field], ['UNPLACED', 'adults']);
  });

  test('rule 5 — a reservation whose party exceeds the lead property is saved: the guests are judged property by property, cots included', () => {
    const res = createReservation();
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const row = stored(res.body.id);
    assert.deepEqual([row.kind, row.propertyId, row.adults + row.children, row.babyBeds], ['reservation', 1, 10, 1]);
    assert.equal(fx.rowsOf('privatization_properties', res.body.id).length, 2);
  });

  test('rules 3, 7 — editing the placement of a saved reservation rewrites its rows; a save with no composition leaves them as they are', async () => {
    const later = { startDate: fx.inDays(200), endDate: fx.inDays(202) };
    const created = createReservation(later);
    const id = created.body.id;
    const move = { ...fx.body(later), id, stayComposition: { ...fx.FULL.stayComposition, properties: [{ propertyId: 1, occupied: true, adults: 6, children: 0, babies: 1 }, { propertyId: 2, occupied: true, adults: 2, children: 2, babies: 0 }] } };
    const res = fx.fakeRes();
    await reservationsController.update({ params: { id: String(id) }, body: move, user: { email: 'admin@example.test' }, query: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual(fx.rowsOf('privatization_properties', id).map((r) => [r.propertyId, r.adults]), [[1, 6], [2, 2]]);

    const bare = fx.fakeRes();
    const { stayComposition, ...withoutComposition } = move;
    await reservationsController.update({ params: { id: String(id) }, body: { ...withoutComposition, propertyId: 1 }, user: { email: 'admin@example.test' }, query: {} }, bare);
    assert.equal(bare.statusCode, 200, JSON.stringify(bare.body));
    assert.deepEqual(fx.rowsOf('privatization_properties', id).map((r) => [r.propertyId, r.adults]), [[1, 6], [2, 2]]);
  });

  test('rule 17 — a valid devis keeps each property\'s stored nights across a tariff rise, until the prices are refreshed', () => {
    const created = createDevis();
    const id = created.data.id;
    const quoted = stored(id).finalPrice;
    db.prepare('UPDATE pricing_rules SET pricePerNight = pricePerNight * 2').run();
    try {
      const again = devisModel.update(id, { ...fx.body(), id });
      assert.equal(again.ok, true, JSON.stringify(again));
      assert.equal(stored(id).finalPrice, quoted, 'the quote holds its price');
      assert.deepEqual(fx.rowsOf('privatization_properties', id).map((r) => r.price), [400, 300]);
      const refreshed = devisModel.update(id, { ...fx.body(), id, refreshPricingToCurrent: true });
      assert.equal(refreshed.ok, true, JSON.stringify(refreshed));
      assert.deepEqual(fx.rowsOf('privatization_properties', id).map((r) => r.price), [800, 600], 'the refresh prices at today\'s tariffs');
    } finally {
      db.prepare('UPDATE pricing_rules SET pricePerNight = pricePerNight / 2').run();
    }
  });

  test('a plugin that is not live refuses a body that carries its composition, never saving it as a one-property stay', () => {
    fx.registry.configure({ isActive: () => false, allows: () => true });
    try {
      const refused = devisModel.create(fx.body({ propertyId: 1 }));
      assert.equal(refused.status, 400);
      assert.equal(refused.code, 'STAY_COMPOSITION_UNAVAILABLE');
    } finally {
      fx.registry.configure({ isActive: (id) => id === fx.ID, allows: () => true });
    }
  });
}
