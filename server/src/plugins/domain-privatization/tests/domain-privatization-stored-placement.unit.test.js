// specs/reservations/domain-privatization.md rules 3, 5, 7 — a save of a saved privatization that carries no composition is judged against the STORED one: the
// party must stay the placed one and the fiche stays filed under its lead property.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');

  const { db } = fx;
  fx.install();

  const user = { email: 'admin@example.test' };
  const stored = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  const { stayComposition, ...WITHOUT_COMPOSITION } = fx.body();
  let slot = 0;

  function saved() {
    slot += 10;
    const range = { startDate: fx.inDays(500 + slot), endDate: fx.inDays(502 + slot) };
    const res = fx.fakeRes();
    reservationsController.create({ body: fx.body(range), user, query: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    return { id: res.body.id, range };
  }

  async function put(id, range, extra) {
    const res = fx.fakeRes();
    await reservationsController.update({ params: { id: String(id) }, body: { ...WITHOUT_COMPOSITION, ...range, id, ...extra }, user, query: {} }, res);
    return res;
  }

  test('rules 5, 7 — a save with no composition and a party that is not the placed one is refused, nothing written', async () => {
    const { id, range } = saved();
    const res = await put(id, range, { adults: 50 });
    assert.equal(res.statusCode, 400, JSON.stringify(res.body));
    assert.equal(res.body.code, 'UNPLACED');
    assert.equal(stored(id).adults, 8);
  });

  test('rule 3 — a save with no composition keeps the fiche under its lead property, whatever propertyId it carries', async () => {
    const { id, range } = saved();
    const res = await put(id, range, { propertyId: 2 });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(stored(id).propertyId, 1);
  });

  test('rule 5 — a save that sends the placed party back, or none at all, goes through unchanged', async () => {
    const { id, range } = saved();
    assert.equal((await put(id, range, {})).statusCode, 200);
    const { adults, children, babies, ...partial } = WITHOUT_COMPOSITION;
    const res = fx.fakeRes();
    await reservationsController.update({ params: { id: String(id) }, body: { ...partial, ...range, id }, user, query: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual([stored(id).adults, stored(id).children, stored(id).babies], [8, 2, 1]);
  });
}
