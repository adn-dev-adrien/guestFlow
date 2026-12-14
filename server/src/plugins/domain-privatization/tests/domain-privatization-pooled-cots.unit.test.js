// specs/reservations/domain-privatization.md rule 30 (loop r5 pass 4) — the cot stock is POOLED over the composition: 0 babies on one
// property and 2 on the other are accepted when two scoped stocks of 1 exist, on the fiche save, the devis conversion and « Rétablir ».
// The refusal of three beds for two is locked by the scoped-cots suite (1 + 2); 0 + 3 would be refused by Granja's own capacity, not by the stock.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
  const devisModel = require('../../../domains/devis/models/devisModel');

  const { db } = fx;
  fx.install();
  const user = { email: 'admin@example.test', role: 'admin' };
  const create = (body) => { const res = fx.fakeRes(); reservationsController.create({ body, user, query: {} }, res); return res; };

  test('rule 30 — pooled stock: 0 + 2 babies on two scoped stocks of 1 is accepted on create, devis conversion and restore', () => {
    db.prepare("DELETE FROM resources WHERE lower(name) = 'lit bébé'").run();
    const a = db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', 1, 0, 'per_stay')").run().lastInsertRowid;
    const b = db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', 1, 0, 'per_stay')").run().lastInsertRowid;
    db.prepare('INSERT INTO resource_properties (resourceId, propertyId) VALUES (?, 1), (?, 2)').run(a, b);
    const withBabies = (range, estiva, granja) => fx.body({
      ...range, adults: 7, children: 1, babies: estiva + granja,
      stayComposition: { plugin: fx.ID, properties: [
        { propertyId: 1, occupied: true, adults: 4, children: 1, babies: estiva },
        { propertyId: 2, occupied: true, adults: 3, children: 0, babies: granja },
      ], extraBeds: [] },
    });
    assert.equal(create(withBabies({ startDate: fx.inDays(830), endDate: fx.inDays(832) }, 0, 2)).statusCode, 200);
    const devis = devisModel.create(withBabies({ startDate: fx.inDays(840), endDate: fx.inDays(842) }, 0, 2));
    assert.ok(devis.data, JSON.stringify(devis.error));
    const converted = devisModel.convertToReservation(devis.data.id);
    assert.equal(converted.error, undefined, converted.error);
    const created = create(withBabies({ startDate: fx.inDays(850), endDate: fx.inDays(852) }, 0, 2));
    db.prepare("UPDATE reservations SET kind = 'superseded', supersededReason = 'operator' WHERE id = ?").run(created.body.id);
    const restored = fx.fakeRes();
    reservationsController.restoreSuperseded({ params: { id: String(created.body.id) }, body: {}, user, headers: {}, query: {} }, restored);
    assert.equal(restored.statusCode, 200, JSON.stringify(restored.body));
    db.prepare('DELETE FROM resource_properties').run();
  });
}
