// specs/reservations/multi-property-stays.md rules 6, 14, 21, 22, 23, 27 — one fiche for several rentals, the privatization sum unchanged, early/late read on
// the lead property, the lead is the largest included property, a multi stay named by its properties, the stay-rule information of a privatization.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const stayComposers = require('../../../domains/reservations/utils/stayComposers');
  const { displayFor } = require('../pricing');

  const { db } = fx;
  fx.install();
  const MULTI = {
    adults: 8, children: 0, babies: 0,
    stayComposition: { plugin: fx.ID, mode: 'multi', properties: [{ propertyId: 1, occupied: true, adults: 5 }, { propertyId: 2, occupied: true, adults: 3 }] },
  };
  const row = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);

  test('rule 6 — a multi fiche is one devis with one client, one schedule and one arrival and departure, its properties stored apart', () => {
    const created = devisModel.create(fx.body({ ...MULTI, startDate: fx.inDays(40), endDate: fx.inDays(43) }));
    const stored = row(created.data.id);
    assert.deepEqual([stored.clientId, stored.startDate, stored.endDate], [1, fx.inDays(40), fx.inDays(43)]);
    assert.equal(fx.rowsOf('privatization_properties', created.data.id).length, 2);
    assert.equal(db.prepare('SELECT mode FROM privatizations WHERE reservationId = ?').get(created.data.id).mode, 'multi');
  });

  test('rule 22 — the lead (filing) is the largest included property', () => {
    const created = devisModel.create(fx.body({ ...MULTI, startDate: fx.inDays(40), endDate: fx.inDays(43) }));
    assert.equal(row(created.data.id).propertyId, 1, 'Estiva (6) leads Granja (4)');
    const one = devisModel.create(fx.body({
      ...MULTI, adults: 3, stayComposition: { ...MULTI.stayComposition, properties: [{ propertyId: 2, occupied: true, adults: 3 }] }, startDate: fx.inDays(40), endDate: fx.inDays(43),
    }));
    assert.equal(row(one.data.id).propertyId, 2, 'a multi fiche of one property is filed under it');
  });

  test('rule 21 — early arrival and late departure are read once, on the lead property night', () => {
    const composer = require('../pricing').createComposer({ db, model: require('../privatizationModel').createModel(db), schedule: () => ({}) });
    const composed = composer.compose({ input: { ...fx.body({ ...MULTI, startDate: fx.inDays(40), endDate: fx.inDays(43) }), db, kind: 'devis', propertyId: 1 } });
    assert.equal(composed.leadNightlyBreakdown.length, 3);
    assert.ok(composed.leadNightlyBreakdown.every((n) => n.price === 200), 'Estiva\'s own night price (200 €), not the sum of the properties');
  });

  test('rule 23 — a multi stay is named by its properties, « Plusieurs logements » on the PDF; a privatization stays « le domaine »', () => {
    const created = devisModel.create(fx.body({ ...MULTI, startDate: fx.inDays(40), endDate: fx.inDays(43) }));
    const display = stayComposers.displayOf(db, [created.data.id]).get(created.data.id);
    assert.deepEqual([display.propertyLabel, display.stayNameEn, display.documentTitle], ['Estiva et Granja', 'Estiva and Granja', 'Plusieurs logements']);
    assert.equal(displayFor('multi', ['La Granja', 'Estiva', 'Aventura Lodge']).propertyLabel, 'La Granja, Estiva et Aventura Lodge');
    assert.equal(displayFor('privatization', []).stayName, 'le domaine');
  });

  test('rules 14, 27 — a privatization keeps the sum of each property at its maxGuests and only informs of a stay rule', () => {
    const created = devisModel.create(fx.body({ startDate: fx.inDays(40), endDate: fx.inDays(41) }));
    assert.ok(created.data && created.data.id, 'a one-night privatization is saved whatever the minimum stay');
    const parts = fx.rowsOf('privatization_properties', created.data.id);
    assert.deepEqual(parts.map((p) => [p.propertyId, p.price]), [[1, 200], [2, 150]]);
  });

  test('rule 21 — the clock of a multi fiche is its chosen properties\' own, not the whole domain\'s', () => {
    const only = (propertyId, adults) => devisModel.create(fx.body({
      adults, children: 0, babies: 0, stayComposition: { ...MULTI.stayComposition, properties: [{ propertyId, occupied: true, adults }] }, startDate: fx.inDays(40), endDate: fx.inDays(43),
    })).data.id;
    assert.deepEqual([row(only(1, 4)).checkInTime, row(only(1, 4)).checkOutTime], ['16:00', '10:00'], 'Estiva alone: its own 16:00 / 10:00');
    assert.deepEqual([row(only(2, 3)).checkInTime, row(only(2, 3)).checkOutTime], ['15:00', '11:00'], 'Granja alone: its own 15:00 / 11:00');
    const both = devisModel.create(fx.body({ ...MULTI, startDate: fx.inDays(40), endDate: fx.inDays(43) })).data.id;
    assert.deepEqual([row(both).checkInTime, row(both).checkOutTime], ['16:00', '10:00'], 'both chosen: the latest check-in, the earliest check-out (composed-stay-solo-parity rule 12)');
  });
}
