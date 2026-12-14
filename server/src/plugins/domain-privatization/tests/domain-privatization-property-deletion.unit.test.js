// specs/reservations/domain-privatization.md edge case « A property deleted while a privatization references it » — a non-lead property of a privatization
// reservation cannot be deleted (it holds the event's block), like a property holding any reservation; a cancelled event releases it.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const propertiesModel = require('../../../domains/catalogue/models/propertiesModel');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');

  const { db } = fx;
  fx.install();

  test('a property held by a privatization reservation is not deletable, and is once the event is cancelled', () => {
    const res = fx.fakeRes();
    reservationsController.create({ body: fx.body({ startDate: fx.inDays(700), endDate: fx.inDays(702) }), user: { email: 'admin@example.test' }, query: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const model = propertiesModel.buildModel(db);
    assert.match(model.deletionBlocker(2), /privatisation/i, 'Granja is held by the event without being its lead property');
    db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id = ?").run(res.body.id);
    assert.doesNotMatch(String(model.deletionBlocker(2)), /privatisation/i);
  });
}
