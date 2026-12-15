// specs/guest-app/guest-app-arrival-time.md rules 19, 37 — a bath session moved in the same save as the hour: same duration, attributes kept, the session lock and the
// overlap refusals unchanged, both or neither.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

// Every case here moves a bath session: the session is hourly-resources' own.
if (!requirePlugins(['hourly-resources'])) return;
const { db, seed, stay, row } = require('./guestArrivalTimeFixture');
const atc = require('../domains/reservations/utils/arrivalTimeChange');
const extraSale = require('../domains/reservations/utils/extraSale');
const { wallClockToDate } = require('../domains/reservations/utils/stayWindow');
const { liveHourlyResources } = require('./hourlyResourcesFixture');

seed();
liveHourlyResources();
const now = new Date();
const bath = Number(db.prepare("INSERT INTO resources (name, price, priceType, quantity, heatUpMinutes) VALUES ('Bain', 30, 'per_hour', 1, 0)").run().lastInsertRowid);
for (const propertyId of [9701, 9702, 9703, 9704]) db.prepare('INSERT INTO resource_properties (propertyId, resourceId) VALUES (?, ?)').run(propertyId, bath);

function stayWithBath(propertyId = 9701, start = '17:00', startDate = null) {
  const id = stay({ propertyId, startDate });
  const day = row(id).startDate;
  const sold = extraSale.sell(id, [{ articleRef: `resource:${bath}`, quantity: 1, sessions: [{ date: day, start, end: `${String(Number(start.slice(0, 2)) + 1).padStart(2, '0')}:${start.slice(3)}`, equipment: 2 }] }], { source: 'shop', now });
  assert.equal(sold.status, 200, JSON.stringify(sold));
  return { id, day };
}
const sessionsOf = (id) => JSON.parse(db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ?').get(id).sessions);

test('the session moves with the hour: same duration, equipment kept, one save', () => {
  const { id, day } = stayWithBath();
  const done = atc.apply(id, { time: '18:00', payment: 'none', sessionMoves: [{ resourceId: bath, date: day, start: '17:00', to: '18:00' }], now });
  assert.equal(done.status, 200, JSON.stringify(done));
  assert.equal(row(id).checkInTime, '18:00');
  const [session] = sessionsOf(id);
  assert.deepEqual([session.start, session.end, session.equipment], ['18:00', '19:00', 2]);
});

test('a session that is not on the stay is refused and the hour is not written either', () => {
  const { id, day } = stayWithBath(9702);
  const refused = atc.apply(id, { time: '18:00', payment: 'none', sessionMoves: [{ resourceId: bath, date: day, start: '16:00', to: '18:00' }], now });
  assert.deepEqual([refused.status, refused.body.code], [409, 'SESSION_NOT_FOUND']);
  assert.equal(row(id).checkInTime, '16:00');
});

test('a session already heating cannot move (SESSION_MOVE_LOCKED) and the hour stays', () => {
  const { id, day } = stayWithBath(9703);
  const sessions = sessionsOf(id).map((session) => ({ ...session, ignitionDone: true }));
  db.prepare('UPDATE reservation_resources SET sessions = ? WHERE reservationId = ?').run(JSON.stringify(sessions), id);
  const refused = atc.apply(id, { time: '18:30', payment: 'none', sessionMoves: [{ resourceId: bath, date: day, start: '17:00', to: '18:30' }], now: wallClockToDate(day, '09:00') });
  assert.deepEqual([refused.status, refused.body && refused.body.code], [409, 'SESSION_MOVE_LOCKED'], JSON.stringify(refused));
  assert.equal(row(id).checkInTime, '16:00');
});

test('a move onto another booking of the bath is refused as the fiche refuses it, both or neither', () => {
  const first = stayWithBath(9701, '17:00');
  const second = stayWithBath(9704, '18:00', first.day);
  const before = row(first.id).checkInTime;
  const refused = atc.apply(first.id, { time: '18:30', payment: 'none', sessionMoves: [{ resourceId: bath, date: first.day, start: '17:00', to: '18:00' }], now });
  assert.equal(refused.status >= 400, true, JSON.stringify(refused));
  assert.equal(row(first.id).checkInTime, before);
  assert.deepEqual(sessionsOf(first.id).map((s) => s.start), ['17:00']);
  assert.ok(second.id);
});
