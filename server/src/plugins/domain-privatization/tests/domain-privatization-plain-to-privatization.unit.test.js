// specs/reservations/domain-privatization.md rule 32 (loop r5 pass 3) — a plain stay saved as a privatization on the same dates is judged on every property the
// save names that no stored composition holds: a property set « Bloqué seulement » over another stay is refused, not blocked on top of it.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');

  const { db } = fx;
  fx.install();
  const user = { email: 'admin@example.test', role: 'admin' };
  const range = { startDate: fx.inDays(1100), endDate: fx.inDays(1102) };

  test('rule 32 — plain stay turned into a privatization with property 2 « Bloqué seulement » over another stay: 409 PRIVATIZATION_CONFLICTS', async () => {
    const plain = fx.fakeRes();
    reservationsController.create({ body: { clientId: 1, propertyId: 1, ...range, adults: 2, children: 0, babies: 0, platform: 'direct' }, user, query: {} }, plain);
    assert.equal(plain.statusCode, 200);
    db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, platform, reservationNumber)
      VALUES ('reservation', 2, 1, ?, ?, 2, 'direct', 'PB2')`).run(range.startDate, range.endDate);
    const stored = db.prepare('SELECT checkInTime, checkOutTime FROM reservations WHERE id = ?').get(plain.body.id);
    const composition = {
      plugin: fx.ID,
      properties: [
        { propertyId: 1, occupied: true, adults: 4, children: 1, babies: 0 },
        { propertyId: 2, occupied: false, adults: 0, children: 0, babies: 0 },
      ],
      extraBeds: [],
    };
    const res = fx.fakeRes();
    await reservationsController.update({
      params: { id: String(plain.body.id) },
      body: { ...fx.body({ ...range, ...stored, adults: 4, children: 1, babies: 0, stayComposition: composition }), id: plain.body.id },
      user,
      query: {},
    }, res);
    assert.equal(res.statusCode, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, 'PRIVATIZATION_CONFLICTS');
  });
}
