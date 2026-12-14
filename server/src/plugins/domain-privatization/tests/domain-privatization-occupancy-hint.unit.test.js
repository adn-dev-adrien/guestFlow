// specs/reservations/domain-privatization.md rule 12bis (and rule 12) — the fiche's conflict hint (`GET /api/reservations?propertyId=…&view=occupancy`) sees the stays a
// privatization holds on a non-lead property, like the calendar does.

process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
  const { db, inDays } = fx;
  fx.install();

  const privId = Number(db.prepare(`
    INSERT INTO reservations (propertyId, clientId, startDate, endDate, kind, checkInTime, checkOutTime, platform)
    VALUES (1, 1, ?, ?, 'reservation', '16:00', '10:00', 'direct')`).run(inDays(40), inDays(43)).lastInsertRowid);
  db.prepare('INSERT INTO privatizations (reservationId) VALUES (?)').run(privId);
  [[1, 1], [2, 0]].forEach(([p, o]) => db.prepare('INSERT INTO privatization_properties (reservationId, propertyId, occupied) VALUES (?, ?, ?)').run(privId, p, o));

  const occupancy = (query) => {
    const res = fx.fakeRes();
    reservationsController.list({ query: { view: 'occupancy', ...query }, user: { email: 'admin@example.test' } }, res);
    return res.body;
  };

  test('rule 12 — the occupancy view of a held property lists the privatization that holds it', () => {
    const rows = occupancy({ propertyId: '2' });
    assert.deepEqual(rows.map((r) => [r.id, r.propertyId, r.startDate, r.endDate, r.platform, r.firstName]),
      [[privId, 2, inDays(40), inDays(43), 'direct', 'Lina']]);
    assert.equal(rows[0].past, false);
  });

  test('rule 12 — the lead property lists its row once, a window outside the event lists nothing held', () => {
    assert.equal(occupancy({ propertyId: '1' }).length, 1);
    assert.deepEqual(occupancy({ propertyId: '2', from: inDays(60), to: inDays(70) }), []);
  });

  test('rule 12bis — a held row says whether it is occupied: a blocked-only property adds no cleaning window', () => {
    const rm = require('../../../domains/reservations/models/reservationsModel');
    assert.equal(occupancy({ propertyId: '2' })[0].occupied, false);
    assert.equal(rm.validateAvailability(2, inDays(43), inDays(45), '11:00', '10:00', null), null);
    assert.equal(rm.validateAvailability(2, inDays(38), inDays(40), '16:00', '15:00', null), null);
    db.prepare('UPDATE privatization_properties SET occupied = 1 WHERE propertyId = 2').run();
    assert.equal(occupancy({ propertyId: '2' })[0].occupied, true);
    assert.ok(rm.validateAvailability(2, inDays(43), inDays(45), '11:00', '10:00', null));
    db.prepare('UPDATE privatization_properties SET occupied = 0 WHERE propertyId = 2').run();
  });
}
