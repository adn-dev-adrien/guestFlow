// specs/reservations/composed-stay-guest-lifecycle.md rule 7 — marking the caution received (the home « Reçue », the arrival SAS commit) freezes the stay's caution: on a composed stay the
// sum of its properties' cautions (multi-property-stays rule 19), not the lead property's default; on a one-property stay the property's own.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
  const reservationsModel = require('../../../domains/reservations/models/reservationsModel');

  const { db } = fx;
  fx.install();
  db.prepare('UPDATE properties SET defaultCautionAmount = 500 WHERE id = 1').run();
  db.prepare('UPDATE properties SET defaultCautionAmount = 400 WHERE id = 2').run();
  const user = { email: 'admin@example.test' };
  let slot = 0;

  function privatization() {
    slot += 10;
    const res = fx.fakeRes();
    reservationsController.create({ body: fx.body({ startDate: fx.inDays(300 + slot), endDate: fx.inDays(302 + slot) }), user, query: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    return res.body.id;
  }
  const plain = () => Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, platform, checkInTime, checkOutTime, reservationNumber)
    VALUES ('reservation', 1, 1, ?, ?, 2, 'direct', '16:00', '10:00', ?)`).run(fx.inDays(20), fx.inDays(22), `PL${(slot += 1)}`).lastInsertRowid);
  const stored = (id) => db.prepare('SELECT cautionReceived, cautionAmount FROM reservations WHERE id = ?').get(id);

  test('rule 7 — « Reçue » on the home freezes the sum of the stay\'s cautions, 500 + 400 and not the lead\'s 500', () => {
    const id = privatization();
    assert.equal(reservationsModel.settleCaution(id, { received: true }), true);
    assert.deepEqual(stored(id), { cautionReceived: 1, cautionAmount: 900 });
  });

  test('rule 7 — the arrival SAS commit freezes the same sum', () => {
    const id = privatization();
    reservationsModel.commitArrivalSas(id, { cautionReceived: true });
    assert.deepEqual(stored(id), { cautionReceived: 1, cautionAmount: 900 });
  });

  test('rule 7 — a one-property stay freezes its property\'s caution, home and SAS alike', () => {
    const home = plain();
    reservationsModel.settleCaution(home, { received: true });
    assert.deepEqual(stored(home), { cautionReceived: 1, cautionAmount: 500 });
    const sas = plain();
    reservationsModel.commitArrivalSas(sas, { cautionReceived: true });
    assert.deepEqual(stored(sas), { cautionReceived: 1, cautionAmount: 500 });
  });
}
