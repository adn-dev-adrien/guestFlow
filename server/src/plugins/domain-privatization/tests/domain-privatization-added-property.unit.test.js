// specs/reservations/domain-privatization.md rule 32 (the « added after the reservation » edge case; loop r5 pass 2) — a property the stored composition does
// not hold (it joined the establishment after the booking) is stripped from a save that names it, blocked-only or occupied: never stored, never blocked,
// never judged, so a stay standing on it is no conflict.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');

  const { db } = fx;
  fx.install();
  const user = { email: 'admin@example.test', role: 'admin' };
  const range = { startDate: fx.inDays(900), endDate: fx.inDays(902) };

  test('rule 32 — a property added after the booking is stripped from a save that names it, and does not block the save', async () => {
    const created = fx.fakeRes();
    reservationsController.create({ body: fx.body(range), user, query: {} }, created);
    assert.equal(created.statusCode, 200);
    const id = created.body.id;
    // The property joins the establishment after the event was booked, so the stored composition does not hold it.
    db.prepare(`INSERT OR IGNORE INTO properties (id, name, maxGuests, maxBabies, touristTaxPerDayPerPerson, defaultCheckIn, defaultCheckOut)
      VALUES (3, 'Cabane', 2, 0, 1, '15:00', '11:00')`).run();
    db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, platform, reservationNumber)
      VALUES ('reservation', 3, 1, ?, ?, 2, 'direct', 'ADD3')`).run(range.startDate, range.endDate);
    const stored = db.prepare('SELECT checkInTime, checkOutTime FROM reservations WHERE id = ?').get(id);
    const composition = JSON.parse(JSON.stringify(fx.FULL.stayComposition));
    composition.properties.push({ propertyId: 3, occupied: false, adults: 0, children: 0, babies: 0 });

    const added = fx.fakeRes();
    await reservationsController.update({ params: { id: String(id) }, body: { ...fx.body({ ...range, ...stored, stayComposition: composition }), id }, user, query: {} }, added);
    assert.equal(added.statusCode, 200);
    assert.deepEqual(db.prepare('SELECT propertyId FROM privatization_properties WHERE reservationId = ? ORDER BY propertyId').all(id).map((row) => row.propertyId), [1, 2]);

    const unchanged = fx.fakeRes();
    await reservationsController.update({ params: { id: String(id) }, body: { ...fx.body({ ...range, ...stored }), id }, user, query: {} }, unchanged);
    assert.equal(unchanged.statusCode, 200);
  });
}
