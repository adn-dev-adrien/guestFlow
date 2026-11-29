// specs/reservations/domain-privatization.md rules 9, 10 and the « Event dates moved » edge case — the ONE availability judgement of an event (every property,
// as the core judges a stay of its own: overlap, hours and cleaning, closures), at conversion, creation and update; 409 PRIVATIZATION_CONFLICTS.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../models/devisModel');
  const reservationsController = require('../../../controllers/reservationsController');

  const { db } = fx;
  fx.install();

  let slot = 0;
  const nextRange = () => { slot += 10; return { startDate: fx.inDays(300 + slot), endDate: fx.inDays(302 + slot) }; };
  const stayOn = (propertyId, range, { checkInTime = '16:00', checkOutTime = '10:00', kind = 'reservation' } = {}) => Number(db.prepare(`INSERT INTO reservations
    (kind, propertyId, clientId, startDate, endDate, adults, platform, checkInTime, checkOutTime, reservationNumber)
    VALUES (?, ?, 1, ?, ?, 2, 'direct', ?, ?, ?)`).run(kind, propertyId, range.startDate, range.endDate, checkInTime, checkOutTime, `A${Math.random().toString(36).slice(2, 7)}`).lastInsertRowid);
  const user = { email: 'admin@example.test' };

  function createReservation(range) {
    const res = fx.fakeRes();
    reservationsController.create({ body: fx.body(range), user, query: {} }, res);
    return res;
  }

  async function updateReservation(id, extra) {
    const res = fx.fakeRes();
    await reservationsController.update({ params: { id: String(id) }, body: { ...fx.body(), id, ...extra }, user, query: {} }, res);
    return res;
  }

  test('rule 10 — a departure on the arrival day is refused when its check-out plus the cleaning leaves no room for the arrival (hours, not only dates)', () => {
    const range = nextRange();
    const id = devisModel.create(fx.body(range)).data.id;
    const holder = stayOn(2, { startDate: fx.inDays(298 + slot), endDate: range.startDate }, { checkOutTime: '14:00' });
    const refused = devisModel.convertToReservation(id);
    assert.equal(refused.code, 'PRIVATIZATION_CONFLICTS', JSON.stringify(refused));
    assert.deepEqual(refused.details.properties.map((p) => [p.propertyId, p.reservationId]), [[2, holder]]);
    db.prepare('UPDATE reservations SET checkOutTime = ? WHERE id = ?').run('10:00', holder);
    assert.equal(devisModel.convertToReservation(id).ok, true, 'a 10:00 check-out leaves the cleaning window before the 15:00 arrival');
  });
}
