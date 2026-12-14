// specs/reservations/domain-privatization.md rule 32 (rules 9, 10 and the « Event dates moved » edge case) — switching a property from « Bloqué seulement » to
// « Occupé » with the same dates is judged again for that property: a blocked-only hold has no cleaning window, an occupied one does.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');

  const { db } = fx;
  fx.install();
  db.prepare('UPDATE properties SET cleaningHours = 3').run();
  const user = { email: 'admin@example.test', role: 'admin' };
  const range = { startDate: fx.inDays(700), endDate: fx.inDays(702) };

  const composition = (granjaOccupied) => ({
    plugin: fx.ID,
    properties: [
      { propertyId: 1, occupied: true, adults: granjaOccupied ? 4 : 6, children: 0, babies: 0 },
      { propertyId: 2, occupied: granjaOccupied, adults: granjaOccupied ? 2 : 0, children: 0, babies: 0 },
    ],
    extraBeds: [],
  });
  const bodyWith = (granjaOccupied) => fx.body({
    ...range, adults: 6, children: 0, babies: 0, stayComposition: composition(granjaOccupied),
  });

  test('rule 32 — a neighbour leaving at 14:00 is accepted next to a blocked-only property, and the flip to Occupé is then refused (409)', async () => {
    const created = fx.fakeRes();
    reservationsController.create({ body: bodyWith(false), user, query: {} }, created);
    assert.equal(created.statusCode, 200);
    const id = created.body.id;
    db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, platform, checkInTime, checkOutTime, reservationNumber)
      VALUES ('reservation', 2, 1, ?, ?, 2, 'direct', '15:00', '14:00', 'FLIP1')`).run(fx.inDays(698), range.startDate);
    const stored = db.prepare('SELECT checkInTime, checkOutTime FROM reservations WHERE id = ?').get(id);

    const flipped = fx.fakeRes();
    await reservationsController.update({ params: { id: String(id) }, body: { ...bodyWith(true), ...stored, id }, user, query: {} }, flipped);
    assert.equal(flipped.statusCode, 409);
    assert.equal(flipped.body.code, 'PRIVATIZATION_CONFLICTS');

    const unchanged = fx.fakeRes();
    await reservationsController.update({ params: { id: String(id) }, body: { ...bodyWith(false), ...stored, id }, user, query: {} }, unchanged);
    assert.equal(unchanged.statusCode, 200);
  });
}
