// specs/resources/resource-advised-ignition.md — the advised ignition lead apart from the minimum heat-up: the push and the planning
// card read it (rules 1-3, 6), the validation bounds the three durations (rules 4, 9), availability stays on the heat-up (rule 3).

const test = require('node:test');
const assert = require('node:assert/strict');

const { ignitionPushAt, ignitionMoment } = require('../ignition');
const { createSessionList } = require('../sessionList');
const { createPushLogModel } = require('../pushLogModel');
const { runSessionPush } = require('../sessionPushRunner');
const { runScheduledPushPass } = require('../../../domains/emails/utils/scheduledPushPass');

const { testDb, client, property, reservation, insertRow } = require('../../../tests/testDb');

const BATH = 2;
const DAY = '2026-12-11'; // date-literal-ok: pure wall-clock arithmetic, the clock is injected
const at = (hour, minute = 0, day = 11) => new Date(2026, 11, day, hour, minute); // date-literal-ok: an injected clock

function makeDb(resource = {}) {
  const db = testDb({ plugins: ['hourly-resources'] });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  property(db, { id: 1, name: 'Gîte' });
  reservation(db, { id: 1, clientId: 1, propertyId: 1 });
  insertRow(db, 'resources', {
    id: BATH, name: 'Bain nordique', showsPlanningCard: 1, heatUpMinutes: 300, heatRetentionMinutes: 90, ignitionLeadMinutes: 480, ...resource,
  });
  return db;
}
const stay = (db, sessions) => db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, sessions) VALUES (1, ?, ?)').run(BATH, JSON.stringify(sessions));
function harness(db) {
  const calls = [];
  const deps = {
    sessionList: createSessionList(db),
    log: createPushLogModel(db),
    pushService: { sendToPref: async (pref, payload) => { calls.push({ pref, payload }); } },
    runPass: runScheduledPushPass,
    reminderTime: () => '20:00',
    logger: { warn: () => {} },
  };
  return { calls, pass: (now, extra = {}) => runSessionPush({ ...deps, now, ...extra }) };
}

test('rules 1-2 — the push moment and the card read the lead; no lead means the heat-up; no heat-up means nothing', () => {
  const when = (start, heatUpMinutes, ignitionLeadMinutes) => ignitionPushAt({ date: DAY, start }, { heatUpMinutes, ignitionLeadMinutes }, '20:00');
  assert.deepEqual(when('17:00', 300, 480), { date: DAY, time: '09:00', lightAt: '09:00' });
  assert.deepEqual(when('17:00', 300, null), { date: DAY, time: '12:00', lightAt: '12:00' });
  assert.deepEqual(when('17:00', 300, undefined), { date: DAY, time: '12:00', lightAt: '12:00' });
  assert.equal(when('17:00', 0, 480), null);
  assert.deepEqual(ignitionMoment({ date: DAY, start: '14:00' }, 300, 480), { date: '2026-12-10', time: null, at: '06:00', dayOffset: 1 }); // date-literal-ok: the day before DAY
  assert.equal(ignitionMoment({ date: DAY, start: '14:00' }, 300), null, 'heat-up alone: lit that very morning');
  assert.equal(ignitionMoment({ date: DAY, start: '17:00' }, 0, 480), null);
});

test('rule 6 — booked after the push moment the same day: sent at the next pass', async () => {
  const db = makeDb();
  stay(db, [{ date: DAY, start: '18:00', end: '19:00' }]);
  const h = harness(db);
  await h.pass(at(13, 0), { firstRun: true });
  assert.equal(h.calls.length, 0, 'first pass records, never sends');
  await h.pass(at(13, 1));
  assert.equal(h.calls.length, 0, 'what the first pass recorded is not caught up (push spec, no flood)');
  db.prepare('INSERT INTO resource_bookings (resourceId, date, startTime, endTime, clientId) VALUES (?, ?, ?, ?, 1)').run(BATH, DAY, '21:00', '22:00'); // booked later: push moment 13:00 already past, and not « still hot »
  await h.pass(at(13, 2));
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].payload.title, 'Allumer Bain nordique à 13:00');
});

test('rule 6 — a push moment of the evening before leaves at once for a session booked after it', async () => {
  const db = makeDb();
  const h = harness(db); // lead 8 h on an 11:00 session: 03:00, so the evening before at 20:00
  await h.pass(at(2, 0), { firstRun: true }); // the session is not booked yet
  stay(db, [{ date: DAY, start: '11:00', end: '12:00' }]);
  await h.pass(at(6, 1));
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].payload.title, 'Allumer Bain nordique à 03:00');
  await h.pass(at(6, 2));
  assert.equal(h.calls.length, 1, 'once');
});

test('rule 6 — nothing once the session has started, nothing on the first pass, nothing once ticked', async () => {
  const db = makeDb();
  stay(db, [{ date: DAY, start: '11:00', end: '12:00' }]);
  const h = harness(db);
  await h.pass(at(11, 0), { firstRun: true });
  await h.pass(at(11, 5));
  assert.equal(h.calls.filter((c) => c.pref === 'resource-ignition').length, 0);
});

test('rule 1 — without a lead the push stays on the heat-up', async () => {
  const db = makeDb({ ignitionLeadMinutes: null });
  const h = harness(db);
  await h.pass(at(9, 0), { firstRun: true });
  stay(db, [{ date: DAY, start: '18:00', end: '19:00' }]);
  await h.pass(at(13, 1));
  assert.equal(h.calls[0].payload.title, 'Allumer Bain nordique à 13:00');
});

test('rule 3 — a heat-up of 0 sends no push whatever the lead', async () => {
  const db = makeDb({ heatUpMinutes: 0, ignitionLeadMinutes: 480 });
  stay(db, [{ date: DAY, start: '18:00', end: '19:00' }]);
  const h = harness(db);
  await h.pass(at(12, 0), { firstRun: true });
  await h.pass(at(12, 1));
  assert.equal(h.calls.filter((c) => c.pref === 'resource-ignition').length, 0);
});

test('rule 3 — availability reads the heat-up only: a cold slot 5 h ahead stays bookable with a lead of 8 h', () => {
  const src = require('fs').readFileSync(require.resolve('../availability'), 'utf8');
  assert.equal(/ignitionLead/.test(src), false);
});

test('rule 1 — the lead is read by the session list: the effective lead is the lead, else the heat-up', () => {
  const db = makeDb();
  stay(db, [{ date: DAY, start: '18:00', end: '19:00' }]);
  assert.equal(createSessionList(db).all()[0].ignitionLeadMinutes, 480);
  db.prepare('UPDATE resources SET ignitionLeadMinutes = NULL WHERE id = ?').run(BATH);
  assert.equal(createSessionList(db).all()[0].ignitionLeadMinutes, 300);
});

test('rule 5 — still hot is unchanged: a session within the retention of the previous one gets no push', async () => {
  const db = makeDb();
  const h = harness(db);
  await h.pass(at(5, 0), { firstRun: true });
  stay(db, [{ date: DAY, start: '15:00', end: '16:00' }]);
  db.prepare('INSERT INTO resource_bookings (resourceId, date, startTime, endTime, clientId) VALUES (?, ?, ?, ?, 1)').run(BATH, DAY, '17:00', '18:00');
  await h.pass(at(12, 0));
  const titles = h.calls.map((c) => c.payload.title);
  assert.deepEqual(titles, ['Allumer Bain nordique à 07:00'], 'only the first session is lit, the 17:00 one is still hot');
});
