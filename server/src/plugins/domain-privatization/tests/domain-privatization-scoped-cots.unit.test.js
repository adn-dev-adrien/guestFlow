// specs/reservations/domain-privatization.md rule 30 (loop r5 pass 2) — the « Lit bébé » stock a composed stay is judged on is the global stock plus the
// scoped stock of every occupied property of the composition, not the lead property's alone.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');

  const { db } = fx;
  fx.install();
  const user = { email: 'admin@example.test', role: 'admin' };
  const create = (body) => { const res = fx.fakeRes(); reservationsController.create({ body, user, query: {} }, res); return res; };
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

  test('rule 30 — one cot scoped to each property: two babies placed one per property are accepted, three are refused', () => {
    db.prepare("DELETE FROM resources WHERE lower(name) = 'lit bébé'").run();
    const a = db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', 1, 0, 'per_stay')").run().lastInsertRowid;
    const b = db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', 1, 0, 'per_stay')").run().lastInsertRowid;
    db.prepare('INSERT INTO resource_properties (resourceId, propertyId) VALUES (?, 1), (?, 2)').run(a, b);
    const ok = create(withBabies({ startDate: fx.inDays(800), endDate: fx.inDays(802) }, 1, 1));
    assert.equal(ok.statusCode, 200);
    const refused = create(withBabies({ startDate: fx.inDays(810), endDate: fx.inDays(812) }, 1, 2));
    assert.equal(refused.statusCode, 400);
    assert.match(refused.body.error, /lit/i);
    db.prepare('DELETE FROM resource_properties').run();
  });
}
