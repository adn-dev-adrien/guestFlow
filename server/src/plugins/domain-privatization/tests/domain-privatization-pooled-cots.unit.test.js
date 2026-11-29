// specs/reservations/domain-privatization.md rule 30 (loop r5 pass 4) — the cot stock is POOLED over the composition: 0 babies on one
// property and 2 on the other are accepted when two scoped stocks of 1 exist (three beds for two stay refused, see the scoped-cots suite).

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const reservationsController = require('../../../controllers/reservationsController');

  const { db } = fx;
  fx.install();
  const user = { email: 'admin@example.test', role: 'admin' };
  const create = (body) => { const res = fx.fakeRes(); reservationsController.create({ body, user, query: {} }, res); return res; };

  test('rule 30 — pooled stock: 0 + 2 babies on two scoped stocks of 1 is accepted, 0 + 3 is refused', () => {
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
    assert.equal(create(withBabies({ startDate: fx.inDays(840), endDate: fx.inDays(842) }, 0, 3)).statusCode, 400);
    db.prepare('DELETE FROM resource_properties').run();
  });
}
