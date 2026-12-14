// specs/reservations/domain-privatization.md rule 12bis (and rule 12) — a stay over a privatization's held (non-lead) property carries « Conflit de dates » like any
// double booking: approving an iCal date drift onto the held nights sets the flag (and keeps an existing one), and setting a copy aside keeps the
// keeper's flag while the keeper still sits on the privatization.

process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const { db, inDays } = fx;
  const drift = require('../../../domains/calendar/models/icalDateDriftModel').buildModel(db);
  const { setAsideOne } = require('../../../domains/reservations/utils/supersededDuplicates');

  fx.install();
  db.prepare("INSERT INTO properties (id, name, maxGuests, cleaningHours) VALUES (3, 'Lodge', 2, 3)").run();
  const [START, END] = [inDays(40), inDays(43)];
  const FLAG = '2026-11-01T00:00:00Z'; // date-literal-ok: a stored flag stamp, never compared to the clock

  const stay = ({ propertyId, startDate, endDate, platform = 'airbnb', flag = null }) => Number(db.prepare(`
    INSERT INTO reservations (propertyId, clientId, startDate, endDate, kind, checkInTime, checkOutTime, platform, bookingConflictAt)
    VALUES (?, 1, ?, ?, 'reservation', '16:00', '10:00', ?, ?)`).run(propertyId, startDate, endDate, platform, flag).lastInsertRowid);
  const flagOf = (id) => db.prepare('SELECT bookingConflictAt FROM reservations WHERE id = ?').get(id).bookingConflictAt;
  const approveDrift = (id, from, to) => {
    const row = db.prepare('SELECT startDate, endDate FROM reservations WHERE id = ?').get(id);
    drift.recordPending({ reservationId: id, previousStartDate: row.startDate, previousEndDate: row.endDate, newStartDate: from, newEndDate: to });
    const alert = db.prepare('SELECT id FROM ical_date_drift_alerts WHERE reservationId = ? AND acknowledgedAt IS NULL').get(id);
    return drift.approve(alert.id);
  };

  // Estiva leads, Granja occupied, Lodge blocked only.
  const priv = stay({ propertyId: 1, startDate: START, endDate: END, platform: 'direct' });
  db.prepare('INSERT INTO privatizations (reservationId) VALUES (?)').run(priv);
  [[1, 1], [2, 1], [3, 0]].forEach(([p, o]) => db.prepare('INSERT INTO privatization_properties (reservationId, propertyId, occupied) VALUES (?, ?, ?)').run(priv, p, o));

  test('rule 12 — approving a drift onto a blocked-only property of the privatization sets the flag', () => {
    const x = stay({ propertyId: 3, startDate: inDays(60), endDate: inDays(62) });
    const res = approveDrift(x, START, END);
    assert.equal(res.ok, true);
    assert.equal(res.conflict, true);
    assert.ok(flagOf(x));
  });

  test('rule 12 — approving a drift that stays on the privatization keeps an existing flag', () => {
    const y = stay({ propertyId: 2, startDate: START, endDate: inDays(42), platform: 'booking', flag: FLAG });
    approveDrift(y, inDays(41), END);
    assert.equal(flagOf(y), FLAG);
  });

  test('rule 12 — a drift that leaves the privatization still clears the flag', () => {
    const z = stay({ propertyId: 2, startDate: START, endDate: inDays(42), platform: 'booking', flag: FLAG });
    approveDrift(z, inDays(80), inDays(82));
    assert.equal(flagOf(z), null);
  });

  test('rule 12 — setting a copy aside keeps the keeper flag while it sits on the privatization', () => {
    db.prepare('DELETE FROM reservations WHERE propertyId = 2 AND id != ?').run(priv);
    const keeper = stay({ propertyId: 2, startDate: inDays(41), endDate: inDays(42), platform: 'booking', flag: FLAG });
    const copy = stay({ propertyId: 2, startDate: inDays(41), endDate: inDays(42), platform: 'booking', flag: FLAG });
    assert.equal(setAsideOne(db, copy).ok, true);
    assert.equal(flagOf(keeper), FLAG);
  });

  test('rule 12 — setting a copy aside clears the keeper flag when nothing else holds its nights', () => {
    const keeper = stay({ propertyId: 2, startDate: inDays(100), endDate: inDays(102), platform: 'booking', flag: FLAG });
    const copy = stay({ propertyId: 2, startDate: inDays(100), endDate: inDays(102), platform: 'booking', flag: FLAG });
    assert.equal(setAsideOne(db, copy).ok, true);
    assert.equal(flagOf(keeper), null);
  });
}
