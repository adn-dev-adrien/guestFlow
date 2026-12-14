// specs/reservations/domain-privatization.md rule 31 (rules 3, 17) — a save of a stored privatization that carries no `stayComposition` and moves its dates
// re-stores the per-property rows (price, tax, frozen nights) with the fiche: they never stay on the dates the stay no longer has.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
  const { reservations: sdkReservations } = require('../../sdk/coreServices');

  const { db } = fx;
  fx.install();
  const user = { email: 'admin@example.test', role: 'admin' };

  test('rule 31 — moving the dates of a stored privatization with a body that has no composition re-stores its property rows and nights', () => {
    const created = fx.fakeRes();
    reservationsController.create({ body: fx.body({ startDate: fx.inDays(600), endDate: fx.inDays(602) }), user, query: {} }, created);
    const id = created.body.id;
    const rowsBefore = db.prepare('SELECT SUM(price) AS price FROM privatization_properties WHERE reservationId = ?').get(id).price;
    const moved = { ...sdkReservations.updateBody(id), startDate: fx.inDays(610), endDate: fx.inDays(613) };
    delete moved.stayComposition;
    const updated = reservationsController.performUpdate(id, moved, {});
    assert.equal(updated.status, 200);
    const fiche = db.prepare('SELECT finalPrice, touristTaxTotal FROM reservations WHERE id = ?').get(id);
    const rows = db.prepare('SELECT SUM(price) AS price, SUM(touristTax) AS tax FROM privatization_properties WHERE reservationId = ?').get(id);
    assert.ok(rows.price > rowsBefore);
    assert.equal(Number(rows.price.toFixed(2)), Number(fiche.finalPrice.toFixed(2)));
    assert.equal(Number(rows.tax.toFixed(2)), Number(fiche.touristTaxTotal.toFixed(2)));
    const nights = db.prepare('SELECT MIN(date) AS first, MAX(date) AS last, COUNT(DISTINCT date) AS n FROM privatization_property_nights WHERE reservationId = ?').get(id);
    assert.equal(nights.first, fx.inDays(610));
    assert.equal(nights.n, 3);
  });
}
