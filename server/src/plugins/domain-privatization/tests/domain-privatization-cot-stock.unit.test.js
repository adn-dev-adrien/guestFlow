// specs/reservations/domain-privatization.md rule 30 (rule 25's baby beds) — the « Lit bébé » STOCK is the establishment's: a privatization placing more
// baby beds than the stock is refused (400), on creation and on the update that raises them.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');

  const { db } = fx;
  fx.install();
  db.prepare("DELETE FROM resources WHERE lower(name) = 'lit bébé'").run();
  db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', 2, 0, 'per_stay')").run();

  let slot = 0;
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
  const nextRange = () => { slot += 10; return { startDate: fx.inDays(500 + slot), endDate: fx.inDays(502 + slot) }; };
  const create = (body) => { const res = fx.fakeRes(); reservationsController.create({ body, user, query: {} }, res); return res; };

  test('rule 30 — three baby beds placed over a stock of two are refused, two are accepted', () => {
    const refused = create(withBabies(nextRange(), 1, 2));
    assert.equal(refused.statusCode, 400);
    assert.match(refused.body.error, /lit/i);
    assert.equal(create(withBabies(nextRange(), 1, 1)).statusCode, 200);
  });

  test('rule 30 — raising the baby beds of a saved privatization past the stock is refused on update', async () => {
    const range = nextRange();
    const created = create(withBabies(range, 1, 1));
    assert.equal(created.statusCode, 200);
    const res = fx.fakeRes();
    await reservationsController.update({ params: { id: String(created.body.id) }, body: { ...withBabies(range, 1, 2), id: created.body.id }, user, query: {} }, res);
    assert.equal(res.statusCode, 400);
  });
}
