// specs/guest-app/guest-app-arrival-time.md rule 9 — a composed stay (several properties, the whole domain): the event's own clock, the earliest of the latest arrivals,
// an early hour free on every property, one surcharge for the whole stay.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
  const atc = require('../../../domains/reservations/utils/arrivalTimeChange');

  const { db } = fx;
  fx.install();
  db.prepare("UPDATE properties SET latestCheckIn = '21:00', cleaningHours = 3 WHERE id = 1").run();
  db.prepare("UPDATE properties SET latestCheckIn = '19:00', cleaningHours = 3 WHERE id = 2").run();
  const earlyId = Number(db.prepare(`INSERT INTO options (title, priceType, price, autoOptionType, autoEnabled, autoPricingMode, autoFullNightThreshold, stayWide)
    VALUES ('Arrivée anticipée', 'per_stay', 0, 'early_check_in', 1, 'proportional', '09:00', 1)`).run().lastInsertRowid);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?), (2, ?)').run(earlyId, earlyId);
  const user = { email: 'admin@example.test' };
  const now = new Date();
  let slot = 0;

  function privatization(mode = null) {
    slot += 10;
    const res = fx.fakeRes();
    const composition = mode ? { ...fx.FULL.stayComposition, mode } : fx.FULL.stayComposition;
    reservationsController.create({ body: fx.body({ startDate: fx.inDays(500 + slot), endDate: fx.inDays(502 + slot), stayComposition: composition }), user, query: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    return res.body.id;
  }
  const hours = (listing) => listing.times.map((entry) => entry.time);

  test('rule 9 — the included hour is the event\'s clock (the latest default arrival of the included properties, composed-stay-solo-parity rule 12), the latest is the earliest of the properties\' latest arrivals, the threshold is the stay\'s', () => {
    const id = privatization();
    const listing = atc.times(id, now);
    assert.equal(listing.status, 200, JSON.stringify(listing));
    assert.deepEqual([listing.defaultCheckIn, listing.latestCheckIn, listing.earlyThreshold], ['16:00', '19:00', '09:00']);
    assert.equal(hours(listing)[0], '09:00');
    assert.equal(hours(listing).at(-1), '19:00');
    assert.equal(listing.times.find((entry) => entry.time === '14:30').state, 'early');
    assert.equal(listing.times.find((entry) => entry.time === '16:00').state, 'included');
  });

  test('rule 9 — an early hour must be free on every property: the neighbour of another property takes the hours its departure and cleaning forbid', () => {
    const id = privatization();
    const { startDate } = db.prepare('SELECT startDate FROM reservations WHERE id = ?').get(id);
    db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, platform, checkInTime, checkOutTime, reservationNumber)
      VALUES ('reservation', 2, 1, ?, ?, 2, 'direct', '15:00', '11:00', 'ZNEIGH1')`).run(fx.inDays(-10 + 0), startDate);
    const listing = atc.times(id, now);
    assert.equal(hours(listing)[0], '14:00', '11:00 departure + 3 h cleaning on the other property');
    assert.equal(listing.availableFrom, '14:00');
    assert.equal(atc.apply(id, { time: '13:00', payment: 'note', now }).body.code, 'TIME_UNAVAILABLE');
  });

  test('rule 9 — one surcharge for the whole stay, never one per property', () => {
    const id = privatization('multi');
    const quoted = atc.quote(id, { time: '13:00', now });
    assert.equal(quoted.status, 200, JSON.stringify(quoted));
    assert.ok(quoted.totalCents > 0);
    const done = atc.apply(id, { time: '13:00', payment: 'note', acceptedTotalCents: quoted.totalCents, now });
    assert.equal(done.status, 200, JSON.stringify(done));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(id, earlyId).n, 1);
    assert.equal(db.prepare('SELECT checkInTime FROM reservations WHERE id = ?').get(id).checkInTime, '13:00');
    assert.equal(db.prepare('SELECT inComplement FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(id, earlyId).inComplement, 1);
  });
}
