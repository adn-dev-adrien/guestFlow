// specs/reservations/domain-privatization.md rule 30 (loop r5 pass 3) — the « Lit bébé » stock a composed stay takes when a stored row becomes a stay (a devis
// converted, « Rétablir » of a copy set aside) is judged over every occupied property of its stored composition, as the fiche save does. Two babies placed
// one per property with a cot of 1 scoped to each property are accepted; three babies for two cots are refused (the stock is pooled, rule 30).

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
  const withBabies = (range, estiva, granja) => fx.body({
    ...range,
    adults: 7,
    children: 1,
    babies: estiva + granja,
    stayComposition: {
      plugin: fx.ID,
      properties: [
        { propertyId: 1, occupied: true, adults: 4, children: 1, babies: estiva },
        { propertyId: 2, occupied: true, adults: 3, children: 0, babies: granja },
      ],
      extraBeds: [],
    },
  });
  function scopedCots() {
    db.prepare("DELETE FROM resources WHERE lower(name) = 'lit bébé'").run();
    db.prepare('DELETE FROM resource_properties').run();
    const a = db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', 1, 0, 'per_stay')").run().lastInsertRowid;
    const b = db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', 1, 0, 'per_stay')").run().lastInsertRowid;
    db.prepare('INSERT INTO resource_properties (resourceId, propertyId) VALUES (?, 1), (?, 2)').run(a, b);
  }

  test('rule 30 — converting a privatization devis with one cot scoped to each property placed one per property is accepted', () => {
    scopedCots();
    const devis = devisModel.create(withBabies({ startDate: fx.inDays(1000), endDate: fx.inDays(1002) }, 1, 1));
    assert.ok(devis.data, JSON.stringify(devis.error));
    const converted = devisModel.convertToReservation(devis.data.id);
    assert.equal(converted.error, undefined, converted.error);
    db.prepare('DELETE FROM resource_properties').run();
  });

  test('rule 30 — « Rétablir » of a set-aside privatization copy takes the cots of every property of its composition', () => {
    scopedCots();
    const created = fx.fakeRes();
    reservationsController.create({ body: withBabies({ startDate: fx.inDays(1010), endDate: fx.inDays(1012) }, 1, 1), user, query: {} }, created);
    assert.equal(created.statusCode, 200);
    db.prepare("UPDATE reservations SET kind = 'superseded', supersededReason = 'operator' WHERE id = ?").run(created.body.id);
    const restored = fx.fakeRes();
    reservationsController.restoreSuperseded({ params: { id: String(created.body.id) }, body: {}, user, headers: {}, query: {} }, restored);
    assert.equal(restored.statusCode, 200, JSON.stringify(restored.body));
    db.prepare('DELETE FROM resource_properties').run();
  });

  test('rule 30 — three babies placed over two cots (1 + 2) are refused on the fiche: the stock of the composition is pooled, not per property', () => {
    scopedCots();
    const refused = fx.fakeRes();
    reservationsController.create({ body: withBabies({ startDate: fx.inDays(1020), endDate: fx.inDays(1022) }, 1, 2), user, query: {} }, refused);
    assert.equal(refused.statusCode, 400);
    db.prepare('DELETE FROM resource_properties').run();
  });
}
