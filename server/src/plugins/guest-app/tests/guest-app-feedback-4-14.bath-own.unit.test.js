// specs/guest-app/guest-app-feedback-4-14.md rules 2, 3, 5 — the bath's slots and blocks carry the guest's own sessions on their day and the day
// the calendar opens on, through the real routes and the plugin hourly-resources' own scheduler.
process.env.TZ = 'Europe/Paris'; // the zone the server declares at boot (shared/serverTimezone.js): the day these tests read is Paris's
const fx = require('./guestOrderFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addBath, db, isoPlus, openOrdering, seedStay, sell,
} = fx;
const { skipWithout } = require('../../sdk/testing');

const SPEC = 'specs/guest-app/guest-app-feedback-4-14.md';
const BATH = addBath({ id: 72, freeMinutes: { 1: 120 } });
sell('resource', BATH);
db.prepare('UPDATE resources SET heatUpMinutes = 0, heatRetentionMinutes = 120, turnoverMinutes = 0, showsPlanningCard = 1 WHERE id = ?').run(BATH);

function withBath(name, fn, stay) {
  test(name, { skip: skipWithout(['hourly-resources']) }, async () => {
    db.prepare('DELETE FROM resource_bookings').run();
    db.prepare('DELETE FROM reservation_resources').run();
    const ctx = await openOrdering(seedStay({ checkedIn: 0, ...stay }), { guestHost: 'sejour.example.test' });
    try {
      await fn(ctx);
    } finally {
      await ctx.close();
    }
  });
}

const slotsOf = async (call) => (await call('GET', `/public/v1/guest/shop/resources/${BATH}/slots`)).body.data;
const place = (call, session) => call('POST', '/public/v1/guest/orders', { lines: [{ kind: 'resource', id: BATH, sessions: [session] }], payment: 'note' });

withBath(`${SPEC} rules 2, 3: a placed session comes back on its day, « Votre séance », movable; the other days carry none`, async ({ call }) => {
  const placed = await place(call, { date: isoPlus(6), start: '12:00', end: '13:00' });
  assert.equal(placed.status, 200, JSON.stringify(placed.body));
  const data = await slotsOf(call);
  const own = (date) => data.days.find((d) => d.date === date).own;
  assert.deepEqual(own(isoPlus(6)), [{ id: `${isoPlus(6)}|12:00|13:00`, start: '12:00', end: '13:00', label: 'Votre séance', movable: true }]);
  assert.deepEqual(own(isoPlus(7)), []);
}, { start: 5, end: 9 });

// The server's « today » is Paris's; the machine's (UTC on CI) is another day between midnight and 1 h, Paris time.
const parisToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date());

withBath(`${SPEC} rule 5: the calendar opens on today when today is a day of the stay`, async ({ call }) => {
  assert.equal((await slotsOf(call)).openOn, parisToday());
}, { start: 0, end: 4 });

withBath(`${SPEC} rule 5: before the stay it opens on the stay's first day`, async ({ call }) => {
  assert.equal((await slotsOf(call)).openOn, isoPlus(5));
}, { start: 5, end: 9 });

withBath(`${SPEC} rule 2: in « à la suite » mode with no block left anywhere, the day holding the guest's session still comes back`, async ({ call }) => {
  // One session mid-day on every full day of the stay (the arrival day opens at 16:00 and the departure day closes in the
  // morning, both shorter than 12 h): no day keeps 12 free hours in a row.
  const sessions = [6, 7, 8].map((d) => ({ date: isoPlus(d), start: '14:00', end: '15:00' }));
  const placed = await call('POST', '/public/v1/guest/orders', { lines: [{ kind: 'resource', id: BATH, sessions }], payment: 'note' });
  assert.equal(placed.status, 200, JSON.stringify(placed.body));
  const data = (await call('GET', `/public/v1/guest/shop/resources/${BATH}/blocks?hours=12`)).body.data;
  assert.equal(data.anyStart, false);
  assert.equal(data.days.find((d) => d.date === isoPlus(6)).own.length, 1);
}, { start: 5, end: 9 });
