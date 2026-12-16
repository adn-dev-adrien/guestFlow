// specs/resources/resource-ignition-and-session-push.md — the push at the moment a resource must be lit (rules 3-7) and at the start of each session
// (rules 8-9), stay or outside, once, never after a restart (rules 10-13), through the core's scheduled-push pass.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { migrationsFor } = require('../migrations');
const { buildModel } = require('../planningCardsModel');
const { createSessionList } = require('../sessionList');
const { createPushLogModel } = require('../pushLogModel');
const { runSessionPush, createSessionPushJob, RESUME_GAP_MS } = require('../sessionPushRunner');
const { ignitionPushAt } = require('../ignition');
const { runScheduledPushPass } = require('../../../domains/emails/utils/scheduledPushPass');
const { shimReadViews } = require('../../../tests/readViewsFixture');

const BATH = 2;
const DAY = '2026-12-11'; // date-literal-ok: pure wall-clock arithmetic, the clock is injected
const NEXT = '2026-12-12'; // date-literal-ok: the day after DAY
const at = (hour, minute = 0, day = 11) => new Date(2026, 11, day, hour, minute); // date-literal-ok: an injected clock

function makeDb({ heatUpMinutes = 240, heatRetentionMinutes = 90 } = {}) {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT, showsPlanningCard INTEGER DEFAULT 0,
      heatUpMinutes INTEGER NOT NULL DEFAULT 0, heatRetentionMinutes INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE reservation_resources (reservationId INTEGER, resourceId INTEGER, sessions TEXT);
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, kind TEXT DEFAULT 'reservation', clientId INTEGER, propertyId INTEGER, icalOriginalSummary TEXT);
    CREATE TABLE clients (id INTEGER PRIMARY KEY, firstName TEXT, lastName TEXT);
    CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE resource_bookings (id INTEGER PRIMARY KEY AUTOINCREMENT, resourceId INTEGER NOT NULL, reservationId INTEGER,
      clientId INTEGER, propertyId INTEGER, date TEXT NOT NULL, startTime TEXT NOT NULL, endTime TEXT NOT NULL, noShowAt TEXT);
    INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Jean', 'Dupont'), (2, 'Alice', 'Martin');
    INSERT INTO properties (id, name) VALUES (1, 'Gîte');
    INSERT INTO reservations (id, clientId, propertyId) VALUES (1, 1, 1);
  `);
  const wanted = ['resource_bookings_ignition_done_v15', 'hourly_resource_push_log_v24'];
  migrationsFor(() => null).filter((m) => wanted.includes(m.name)).forEach((m) => m.up(db));
  db.prepare('INSERT INTO resources (id, name, showsPlanningCard, heatUpMinutes, heatRetentionMinutes) VALUES (?, ?, 1, ?, ?)')
    .run(BATH, 'Bain nordique', heatUpMinutes, heatRetentionMinutes);
  return db;
}
const stay = (db, sessions) => db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, sessions) VALUES (1, ?, ?)').run(BATH, JSON.stringify(sessions));
const outside = (db, date, startTime, endTime, extra = {}) => db.prepare(
  'INSERT INTO resource_bookings (resourceId, date, startTime, endTime, clientId, noShowAt, ignitionDoneAt) VALUES (?, ?, ?, ?, 2, ?, ?)',
).run(BATH, date, startTime, endTime, extra.noShowAt ?? null, extra.ignitionDoneAt ?? null).lastInsertRowid;

function harness(db, { reminder = '20:00' } = {}) {
  const calls = [];
  const deps = {
    sessionList: createSessionList(db),
    log: createPushLogModel(db),
    pushService: { sendToPref: async (pref, payload) => { calls.push({ pref, payload }); } },
    runPass: runScheduledPushPass,
    reminderTime: () => reminder,
    logger: { warn: () => {} },
  };
  return { calls, deps, pass: (now, extra = {}) => runSessionPush({ ...deps, now, ...extra }) };
}
const titles = (calls) => calls.map((c) => c.payload.title);

test('rule 5 — the ignition push leaves at the ignition moment from 08:00, the evening before at the reminder time before it', () => {
  const when = (start, heat, date = DAY) => ignitionPushAt({ date, start }, { heatUpMinutes: heat }, '20:00');
  assert.deepEqual(when('18:00', 240), { date: DAY, time: '14:00', lightAt: '14:00' });
  assert.deepEqual(when('09:00', 240), { date: '2026-12-10', time: '20:00', lightAt: '05:00' }); // date-literal-ok: the evening before DAY
  assert.deepEqual(when('03:00', 240), { date: '2026-12-10', time: '23:00', lightAt: '23:00' }); // date-literal-ok: the day before DAY
  assert.deepEqual(when('08:30', 30), { date: DAY, time: '08:00', lightAt: '08:00' });
  assert.deepEqual(when('08:29', 30), { date: '2026-12-10', time: '20:00', lightAt: '07:59' }); // date-literal-ok: the evening before DAY
  assert.deepEqual(when('12:00', 30 * 60), { date: '2026-12-09', time: '20:00', lightAt: '06:00' }); // date-literal-ok: heat-up longer than a day
  assert.equal(when('18:00', 0), null);
});

test('the reminder time is the plugin setting', () => {
  assert.equal(ignitionPushAt({ date: DAY, start: '09:00' }, { heatUpMinutes: 240 }, '21:30').time, '21:30');
});

test('rules 3, 7 — a stay session at 18:00 with 240 min of heat-up: one push at 14:00, then the start push at 18:00', async () => {
  const db = makeDb();
  stay(db, [{ date: DAY, start: '18:00', end: '19:00' }]);
  const h = harness(db);
  await h.pass(at(13, 59));
  assert.equal(h.calls.length, 0, 'before the ignition moment');
  await h.pass(at(14, 0));
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].pref, 'resource-ignition');
  assert.equal(h.calls[0].payload.title, 'Allumer Bain nordique à 14:00');
  assert.equal(h.calls[0].payload.body, 'Séance aujourd’hui 18:00 — Jean Dupont · Gîte');
  assert.equal(h.calls[0].payload.url, `/planning?date=${DAY}`);
  await h.pass(at(14, 1));
  assert.equal(h.calls.length, 1, 'once');
  await h.pass(at(18, 0));
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].pref, 'resource-session-start');
  assert.equal(h.calls[1].payload.title, 'Bain nordique 18:00');
  assert.equal(h.calls[1].payload.body, 'Jean Dupont · Gîte');
  assert.equal(h.calls[1].payload.url, '/reservations/1', 'a stay session opens its stay (rule 8)');
  assert.notEqual(h.calls[0].payload.tag, h.calls[1].payload.tag);
});

test('rules 5, 7 — an outside session at 09:00 tomorrow is announced this evening at the reminder time', async () => {
  const db = makeDb();
  outside(db, NEXT, '09:00', '10:00');
  const h = harness(db);
  await h.pass(at(19, 59));
  assert.equal(h.calls.length, 0);
  await h.pass(at(20, 0));
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].payload.title, 'Allumer Bain nordique à 05:00');
  assert.equal(h.calls[0].payload.body, 'Séance demain 09:00 — Alice Martin · hors séjour');
  assert.equal(h.calls[0].payload.url, `/planning?date=${DAY}`);
});

test('rule 15 — a later reminder time holds the push back', async () => {
  const db = makeDb();
  outside(db, NEXT, '09:00', '10:00');
  const h = harness(db, { reminder: '21:30' });
  await h.pass(at(20, 0));
  assert.equal(h.calls.length, 0);
  await h.pass(at(21, 30));
  assert.equal(h.calls.length, 1);
});

test('rule 7 — a session further away is dated « le JJ/MM »', async () => {
  const db = makeDb({ heatUpMinutes: 2 * 24 * 60 + 60 });
  outside(db, '2026-12-14', '15:00', '16:00'); // date-literal-ok: three days after DAY
  const h = harness(db);
  await h.pass(at(14, 0, 12)); // lit 49 h before 15:00 on the 14th: 14:00 on the 12th
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].payload.body, 'Séance le 14/12 15:00 — Alice Martin · hors séjour');
});

test('rule 4 — a stay session that ends within the retention window warms an outside one: no ignition push for it', async () => {
  const db = makeDb();
  stay(db, [{ date: DAY, start: '14:00', end: '16:00', ignitionDone: true }]);
  outside(db, DAY, '17:00', '18:00');
  const h = harness(db);
  await h.pass(at(13, 0));
  await h.pass(at(10, 0, 11));
  assert.equal(titles(h.calls).filter((t) => t.startsWith('Allumer')).length, 0);
});

test('rule 4 — and the other way round: an outside session warms a stay one', async () => {
  const db = makeDb();
  outside(db, DAY, '14:00', '16:00', { ignitionDoneAt: '2026-12-11T10:00:00.000Z' }); // date-literal-ok: a stored tick
  stay(db, [{ date: DAY, start: '17:00', end: '18:00' }]);
  const h = harness(db);
  await h.pass(at(13, 0));
  assert.equal(titles(h.calls).filter((t) => t.startsWith('Allumer')).length, 0);
});

test('rule 4 — two sessions sharing one fire push once, the first\'s', async () => {
  const db = makeDb();
  outside(db, DAY, '18:00', '19:00');
  stay(db, [{ date: DAY, start: '19:30', end: '20:30' }]);
  const h = harness(db);
  await h.pass(at(16, 0));
  assert.deepEqual(titles(h.calls), ['Allumer Bain nordique à 14:00']);
});

test('rule 6 — an ignition card ticked « fait » cancels the push (stay, then outside)', async () => {
  const db = makeDb();
  stay(db, [{ date: DAY, start: '18:00', end: '19:00', ignitionDone: true }]);
  outside(db, DAY, '21:00', '22:00', { ignitionDoneAt: '2026-12-11T09:00:00.000Z' }); // date-literal-ok: a stored tick
  const h = harness(db);
  await h.pass(at(17, 0));
  assert.equal(h.calls.length, 0);
});

test('rule 3 — a resource without heat-up has no ignition push, still a start push', async () => {
  const db = makeDb({ heatUpMinutes: 0 });
  stay(db, [{ date: DAY, start: '18:00', end: '19:00' }]);
  const h = harness(db);
  await h.pass(at(17, 0));
  assert.equal(h.calls.length, 0);
  await h.pass(at(18, 0));
  assert.deepEqual(titles(h.calls), ['Bain nordique 18:00']);
});

test('rule 8 — an outside session opens its arrival SAS from the start push', async () => {
  const db = makeDb({ heatUpMinutes: 0 });
  const id = outside(db, DAY, '18:00', '19:00');
  const h = harness(db);
  await h.pass(at(18, 0));
  assert.equal(h.calls[0].pref, 'resource-session-start');
  assert.equal(h.calls[0].payload.url, `/passages/${id}?sas=arrival`);
  assert.equal(h.calls[0].payload.body, 'Alice Martin · hors séjour');
});

test('rule 9 — a no-show outside session is pushed neither at ignition nor at its start', async () => {
  const db = makeDb();
  outside(db, DAY, '18:00', '19:00', { noShowAt: '2026-12-11T12:00:00.000Z' }); // date-literal-ok: a stored no-show
  const h = harness(db);
  await h.pass(at(14, 0));
  await h.pass(at(18, 0));
  assert.equal(h.calls.length, 0);
});

test('rule 2 — one list of stay and outside sessions: a devis\'s session and a no-show booking are not in it', () => {
  const db = makeDb();
  stay(db, [{ date: DAY, start: '18:00', end: '19:00' }]);
  const kept = outside(db, DAY, '10:00', '11:00');
  outside(db, DAY, '12:00', '13:00', { noShowAt: '2026-12-11T09:00:00.000Z' }); // date-literal-ok: a stored no-show
  db.prepare("INSERT INTO reservations (id, kind, clientId) VALUES (9, 'devis', 1)").run();
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, sessions) VALUES (9, ?, ?)').run(BATH, JSON.stringify([{ date: DAY, start: '15:00', end: '16:00' }]));
  const list = createSessionList(db).all();
  assert.deepEqual(list.map((s) => `${s.source}:${s.sourceId}:${s.start}`).sort(), ['outside:' + kept + ':10:00', 'stay:1:18:00']);
});

test('rule 14 — the planning card and the push read the same list: one card the evening before, one push that evening, none once ticked', async () => {
  const db = makeDb();
  const id = outside(db, NEXT, '09:00', '10:00');
  const cards = buildModel(db).cardsInRange({ from: DAY, to: NEXT }); // date-literal-ok: the window around DAY
  const card = cards[DAY].items.find((item) => item.kind === 'ignition');
  assert.equal(card.bookingId, id);
  assert.equal(card.ignitionAt, '05:00');
  const h = harness(db);
  await h.pass(at(20, 0));
  assert.equal(h.calls.length, 1, 'the push leaves the day of the card');
  assert.equal(h.calls[0].payload.url, `/planning?date=${card.cardDate}`);
  const other = makeDb();
  const ticked = outside(other, NEXT, '09:00', '10:00');
  assert.deepEqual(buildModel(other).setBookingIgnitionDone({ bookingId: ticked, done: true }), { ok: true, done: true });
  const h2 = harness(other);
  await h2.pass(at(20, 0));
  assert.equal(h2.calls.length, 0, 'the tick on the card cancels the push (rule 6)');
});

test('rule 11 — the first pass after boot records what is due without sending, later passes send only what comes due', async () => {
  const db = makeDb({ heatUpMinutes: 0 });
  stay(db, [{ date: DAY, start: '09:00', end: '13:00' }, { date: DAY, start: '18:00', end: '19:00' }]);
  const h = harness(db);
  const first = await h.pass(at(12, 0), { firstRun: true });
  assert.equal(first.sent, 0);
  assert.equal(first.stamped, 1);
  assert.equal(db.prepare('SELECT delivered FROM hourly_resource_push_log').get().delivered, 0);
  await h.pass(at(12, 1));
  assert.equal(h.calls.length, 0, 'no catch-up of the 09:00 start');
  await h.pass(at(18, 0));
  assert.deepEqual(titles(h.calls), ['Bain nordique 18:00']);
  assert.equal(db.prepare("SELECT delivered FROM hourly_resource_push_log WHERE start = '18:00'").get().delivered, 1);
});

test('rule 12 — a moved session pushes at its new time, a session left alone never twice', async () => {
  const db = makeDb({ heatUpMinutes: 0 });
  const id = outside(db, DAY, '10:00', '11:00');
  const h = harness(db);
  await h.pass(at(10, 0));
  await h.pass(at(10, 5));
  assert.equal(h.calls.length, 1);
  db.prepare("UPDATE resource_bookings SET startTime = '16:00', endTime = '17:00' WHERE id = ?").run(id);
  await h.pass(at(15, 59));
  assert.equal(h.calls.length, 1);
  await h.pass(at(16, 0));
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].payload.title, 'Bain nordique 16:00');
  await h.pass(at(16, 1));
  assert.equal(h.calls.length, 2);
});

test('rule 13 — a session created after its push time is notified at the next pass', async () => {
  const db = makeDb();
  const h = harness(db);
  await h.pass(at(16, 0));
  stay(db, [{ date: DAY, start: '18:00', end: '19:00' }]);
  await h.pass(at(16, 1));
  assert.deepEqual(titles(h.calls), ['Allumer Bain nordique à 14:00']);
});

test('rule 13 — nothing to light once the session has begun, no start push once it is over', async () => {
  const db = makeDb();
  const h = harness(db);
  await h.pass(at(17, 0));
  outside(db, DAY, '14:00', '16:00');
  await h.pass(at(17, 1));
  assert.deepEqual(h.calls, [], 'entered after the fact: neither push');
  outside(db, DAY, '16:30', '18:00');
  await h.pass(at(17, 2));
  assert.deepEqual(titles(h.calls), ['Bain nordique 16:30'], 'begun: the start push, not the ignition');
});

test('rule 13 — a session running past midnight still has its start push before its end', async () => {
  const db = makeDb({ heatUpMinutes: 0 });
  const h = harness(db);
  outside(db, DAY, '23:00', '01:00');
  await h.pass(at(23, 30));
  assert.deepEqual(titles(h.calls), ['Bain nordique 23:00']);
});

test('rule 12 — two lines of one resource at the same hour of one stay push once', async () => {
  const db = makeDb({ heatUpMinutes: 0 });
  stay(db, [{ date: DAY, start: '18:00', end: '19:00' }]);
  stay(db, [{ date: DAY, start: '18:00', end: '19:00' }]);
  const h = harness(db);
  const result = await h.pass(at(18, 0));
  assert.equal(h.calls.length, 1);
  assert.equal(result.sent, 1);
});

test('rule 7 — the ignition push opens the planning on the day of its card', async () => {
  const db = makeDb({ heatUpMinutes: 24 * 60 });
  stay(db, [{ date: NEXT, start: '05:00', end: '06:00' }]);
  const h = harness(db);
  await h.pass(at(19, 59, 10));
  await h.pass(at(20, 0, 10));
  assert.equal(h.calls[0].payload.url, `/planning?date=${DAY}`);
});

test('rule 11 — after a gap (the plugin was off) the next pass records without sending, like a restart', async () => {
  const db = makeDb({ heatUpMinutes: 0 });
  outside(db, DAY, '15:00', '19:00');
  const h = harness(db);
  const clock = [at(10, 0)];
  const job = createSessionPushJob({ ...h.deps, clock: () => clock[0] });
  await job();
  clock[0] = at(16, 0);
  const resumed = await job();
  assert.ok(at(16, 0) - at(10, 0) > RESUME_GAP_MS);
  assert.equal(resumed.firstRun, true);
  assert.deepEqual(h.calls, []);
  clock[0] = at(16, 1);
  assert.equal((await job()).firstRun, false);
});

test('the log keeps 60 days', async () => {
  const db = makeDb();
  const log = createPushLogModel(db);
  log.record({ kind: 'start', source: 'stay', sourceId: 1, resourceId: BATH, date: '2026-09-01', start: '10:00' }, true, '2026-09-01T08:00:00.000Z'); // date-literal-ok: an old record
  const h = harness(db);
  await h.pass(at(12, 0));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM hourly_resource_push_log').get().n, 0);
});

test('the job flags its first pass, as the core runners do, and skips a pass still running', async () => {
  const db = makeDb({ heatUpMinutes: 0 });
  stay(db, [{ date: DAY, start: '09:00', end: '10:00' }]);
  const h = harness(db);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const clock = [at(12, 0), at(12, 1)];
  const job = createSessionPushJob({
    ...h.deps,
    clock: () => clock[0],
    runPass: async (args) => { await gate; return runScheduledPushPass(args); },
  });
  const running = job();
  assert.equal(await job(), null, 'overlap skipped');
  release();
  const first = await running;
  assert.equal(first.firstRun, true);
  assert.equal(first.sent, 0);
  clock.shift();
  const second = await job();
  assert.equal(second.firstRun, false);
});

test('rule 1 — the plugin declares both channels (default ON: the core\'s per-user default) and the per-minute job', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  assert.match(source, /ctx\.pushChannel\(\{ key: IGNITION_PREF, label: 'Allumage des ressources' \}\)/);
  assert.match(source, /ctx\.pushChannel\(\{ key: START_PREF, label: 'Début des séances' \}\)/);
  assert.match(source, /name: 'resource-session-push', intervalMs: 60 \* 1000/);
  const runner = fs.readFileSync(path.join(__dirname, '..', 'sessionPushRunner.js'), 'utf8');
  assert.match(runner, /const IGNITION_PREF = 'resource-ignition'/);
  assert.match(runner, /const START_PREF = 'resource-session-start'/);
  assert.match(source, /sdk\.coreModule\('scheduledPushPass'\)/);
});
