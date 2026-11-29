// specs/reservations/domain-privatization.md rule 1 — while the plugin is off, a stored privatization keeps its figures: any save that would re-price it is refused
// 400 STAY_COMPOSITION_UNAVAILABLE instead of re-pricing it as a one-property stay.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../models/devisModel');
  const reservationsController = require('../../../controllers/reservationsController');

  const { db } = fx;
  fx.install();

  const user = { email: 'admin@example.test' };
  const MESSAGE = 'Le module Privatisation est désactivé : cette fiche ne peut pas être modifiée.';
  const { stayComposition, ...WITHOUT_COMPOSITION } = fx.body();
  const live = (on) => fx.registry.configure({ isActive: (id) => (id === fx.ID ? on : false), allows: () => true });

  test('rule 1 — a stored privatization reservation is not re-priced while the plugin is off: the save is refused, the figures stay', async () => {
    const created = fx.fakeRes();
    reservationsController.create({ body: fx.body({ startDate: fx.inDays(800), endDate: fx.inDays(802) }), user, query: {} }, created);
    const id = created.body.id;
    const before = db.prepare('SELECT adults, finalPrice, propertyId FROM reservations WHERE id = ?').get(id);
    live(false);
    try {
      const res = fx.fakeRes();
      await reservationsController.update({ params: { id: String(id) }, body: { ...WITHOUT_COMPOSITION, startDate: fx.inDays(800), endDate: fx.inDays(802), id }, user, query: {} }, res);
      assert.equal(res.statusCode, 400, JSON.stringify(res.body));
      assert.deepEqual([res.body.code, res.body.error], ['STAY_COMPOSITION_UNAVAILABLE', MESSAGE]);
      assert.deepEqual(db.prepare('SELECT adults, finalPrice, propertyId FROM reservations WHERE id = ?').get(id), before);
    } finally {
      live(true);
    }
    const again = fx.fakeRes();
    await reservationsController.update({ params: { id: String(id) }, body: { ...fx.body({ startDate: fx.inDays(800), endDate: fx.inDays(802) }), id }, user, query: {} }, again);
    assert.equal(again.statusCode, 200, 'the plugin back on, the fiche is editable again');
  });

  test('rule 1 — the same for a stored privatization devis', () => {
    const id = devisModel.create(fx.body()).data.id;
    live(false);
    try {
      const refused = devisModel.update(id, { ...WITHOUT_COMPOSITION, id });
      assert.equal(refused.status, 400);
      assert.deepEqual([refused.code, refused.error], ['STAY_COMPOSITION_UNAVAILABLE', MESSAGE]);
    } finally {
      live(true);
    }
  });

  test('rule 1 — an ordinary fiche is untouched by the plugin being off', async () => {
    live(false);
    try {
      const plain = Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, platform, reservationNumber)
        VALUES ('reservation', 1, 1, ?, ?, 2, 'direct', 'PLAIN1')`).run(fx.inDays(900), fx.inDays(902)).lastInsertRowid);
      const res = fx.fakeRes();
      await reservationsController.update({ params: { id: String(plain) }, body: { clientId: 1, propertyId: 1, startDate: fx.inDays(900), endDate: fx.inDays(902), adults: 2, platform: 'direct', id: plain }, user, query: {} }, res);
      assert.notEqual(res.body && res.body.code, 'STAY_COMPOSITION_UNAVAILABLE');
    } finally {
      live(true);
    }
  });
}
