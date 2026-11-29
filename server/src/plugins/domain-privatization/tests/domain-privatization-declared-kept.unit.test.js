// specs/reservations/domain-privatization.md rule 19bis — « Déclaré » of a property row survives every later save of the fiche: the save rewrites
// the stored composition, it must not wipe the stamps.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../models/devisModel');

  const { db } = fx;
  fx.install();

  const stamps = (id) => Object.fromEntries(fx.rowsOf('privatization_properties', id).map((r) => [r.propertyId, r.touristTaxDeclaredAt]));

  test('rule 19bis — saving the fiche again keeps the « Déclaré » stamp of each property', () => {
    const { id } = devisModel.create(fx.body()).data;
    db.prepare("UPDATE privatization_properties SET touristTaxDeclaredAt = '2026-11-01 10:00:00' WHERE reservationId = ? AND propertyId = 1").run(id);
    const saved = devisModel.update(id, { ...fx.body(), id });
    assert.equal(saved.ok, true, JSON.stringify(saved).slice(0, 300));
    assert.deepEqual(stamps(id), { 1: '2026-11-01 10:00:00', 2: null });
  });

  test('rule 19bis — a property switched to blocked-only keeps its row and its stamp', () => {
    const { id } = devisModel.create(fx.body()).data;
    db.prepare("UPDATE privatization_properties SET touristTaxDeclaredAt = '2026-11-01 10:00:00' WHERE reservationId = ?").run(id);
    const composition = { ...fx.FULL.stayComposition, properties: [{ propertyId: 1, occupied: true, adults: 6, children: 0, babies: 1 }, { propertyId: 2, occupied: false }] };
    const saved = devisModel.update(id, { ...fx.body({ stayComposition: composition, adults: 6, children: 0, babies: 1 }), id });
    assert.equal(saved.ok, true, JSON.stringify(saved).slice(0, 300));
    assert.deepEqual(Object.keys(stamps(id)), ['1', '2'], 'a blocked-only property still has its row');
    assert.equal(stamps(id)[1], '2026-11-01 10:00:00');
  });
}
