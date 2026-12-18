// specs/platforms/lodgify-decommission.md — Booking.com, Airbnb and Abritel back on their native iCal feeds:
// the Booking echo filter (rules 5-9), the takeover of stays imported through the Lodgify relay
// (rules 1-4, 2bis) and the export tombstones (rule 7).
const test = require('node:test');
const assert = require('node:assert/strict');

const propertyIcalModel = require('../domains/calendar/models/propertyIcalModel');
const { globalFetch } = require('./icalFetchFixture');
const icalExportRangesModel = require('../domains/calendar/models/icalExportRangesModel');
const { classifyBookingEvent } = require('../domains/calendar/utils/icalBookingEcho');
const notificationService = require('../domains/emails/utils/notificationService');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { testDb, property, reservation } = require('./testDb');

// Every stay hangs on a day 246 days out (specs/tech/server-test-isolation.md rule 6): `day(n)` is n days after it,
// `compact(n)` the same day as an iCal DATE.
const FIRST = addDaysToIsoDate(todayIso(), 246);
const day = (n) => addDaysToIsoDate(FIRST, n);
const compact = (n) => day(n).replace(/-/g, '');

const LODGIFY = { id: 1, propertyId: 1, url: 'http://lodgify/ical', platformKey: 'lodgify', platformLabel: 'Lodgify', name: 'Lodgify' };
const BOOKING = { id: 2, propertyId: 1, url: 'http://booking/ical', platformKey: 'booking', platformLabel: 'Booking', name: 'Booking' };
const GREENGO = { id: 3, propertyId: 1, url: 'http://greengo/ical', platformKey: 'greengo', platformLabel: 'Greengo', name: 'Greengo' };
const AIRBNB = { id: 4, propertyId: 1, url: 'http://airbnb/ical', platformKey: 'airbnb', platformLabel: 'Airbnb', name: 'Airbnb' };

function icsFeed(events) {
  const lines = ['BEGIN:VCALENDAR'];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTART;VALUE=DATE:${e.start}`, `DTEND;VALUE=DATE:${e.end}`, `SUMMARY:${e.summary}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
function stubFetch(events) { global.fetch = async () => ({ ok: true, text: async () => icsFeed(events) }); }
const closed = (uid, start, end) => ({ uid, start, end, summary: 'CLOSED - Not available' });

function fresh() {
  const db = testDb();
  property(db, { id: 1, name: 'Gite', defaultCheckIn: '15:00', defaultCheckOut: '10:00', defaultCautionAmount: 0 });
  const insertSource = db.prepare('INSERT INTO ical_sources (id, propertyId, name, url, platformKey, platformLabel) VALUES (?, 1, ?, ?, ?, ?)');
  for (const s of [LODGIFY, BOOKING, GREENGO, AIRBNB]) insertSource.run(s.id, s.name, s.url, s.platformKey, s.platformLabel);
  return { db, model: propertyIcalModel.buildModel(db, { fetchImpl: globalFetch }) };
}
const all = (db) => db.prepare('SELECT * FROM reservations ORDER BY id').all();

const origFetch = global.fetch;
test.afterEach(() => { global.fetch = origFetch; });

// ---------- pure echo classification ----------

test('classifyBookingEvent: echo, partial and free, counted in nights (checkout is not a night)', () => {
  const cover = [{ startDate: day(0), endDate: day(3) }];
  assert.equal(classifyBookingEvent({ startDate: day(0), endDate: day(3) }, cover), 'echo');
  assert.equal(classifyBookingEvent({ startDate: day(1), endDate: day(2) }, cover), 'echo');
  assert.equal(classifyBookingEvent({ startDate: day(2), endDate: day(5) }, cover), 'partial');
  // Arrival on the other stay's departure day: back to back, no shared night.
  assert.equal(classifyBookingEvent({ startDate: day(3), endDate: day(6) }, cover), 'free');
  assert.equal(classifyBookingEvent({ startDate: day(-2), endDate: day(0) }, cover), 'free');
});

test('classifyBookingEvent: two adjacent covering ranges together cover a merged Booking block', () => {
  const cover = [
    { startDate: day(0), endDate: day(2) },
    { startDate: day(2), endDate: day(5) },
  ];
  assert.equal(classifyBookingEvent({ startDate: day(0), endDate: day(5) }, cover), 'echo');
});

// ---------- Booking feed (rules 5, 6, 8, 9) ----------

test('rule 5/9 — a CLOSED event on free dates is a real Booking reservation, not dropped', async () => {
  const { db, model } = fresh();
  stubFetch([closed('B1', compact(4), compact(7))]);
  const r = await model.syncSource(BOOKING);
  assert.equal(r.createdCount, 1);
  const [resa] = all(db);
  assert.equal(resa.platform, 'Booking');
  assert.equal(resa.startDate, day(4));
  assert.equal(resa.bookingConflictAt, null);
});

test('rules 6 and 18 (amended 2026-10-28) — a Booking event wholly over a GreenGo stay is created and flagged, never dropped', async () => {
  const { db, model } = fresh();
  stubFetch([{ uid: 'G1', start: compact(0), end: compact(3), summary: 'Jean Dupont' }]);
  await model.syncSource(GREENGO);
  stubFetch([closed('B-echo', compact(0), compact(3))]);
  const r = await model.syncSource(BOOKING);
  assert.equal(r.createdCount, 1);
  assert.equal(r.conflictReservationIds.length, 1);
  assert.equal(all(db).length, 2);
  assert.ok(all(db).find((x) => x.platform === 'Booking').bookingConflictAt);
});

test('rule 6 (amended 2026-10-28) — a Booking block over a GreenGo stay and a hand-entered stay back to back is created and flagged', async () => {
  const { db, model } = fresh();
  stubFetch([{ uid: 'G1', start: compact(0), end: compact(2), summary: 'Jean Dupont' }]);
  await model.syncSource(GREENGO);
  reservation(db, { propertyId: 1, startDate: day(2), endDate: day(5), platform: 'direct', sourceType: 'manual' });
  stubFetch([closed('B-merged', compact(0), compact(5))]);
  const r = await model.syncSource(BOOKING);
  assert.equal(r.createdCount, 1);
  assert.equal(r.conflictReservationIds.length, 1);
  assert.equal(all(db).length, 3);
});

test('rule 8 — a Booking event partly over held nights is created AND flagged in conflict', async () => {
  const { db, model } = fresh();
  stubFetch([{ uid: 'G1', start: compact(1), end: compact(3), summary: 'Jean Dupont' }]);
  await model.syncSource(GREENGO);
  stubFetch([closed('B2', compact(1), compact(4))]);
  const r = await model.syncSource(BOOKING);
  assert.equal(r.createdCount, 1);
  assert.equal(r.conflictReservationIds.length, 1);
  const booking = all(db).find((x) => x.platform === 'Booking');
  assert.ok(booking.bookingConflictAt, 'the conflict flag drives the badge and the notification');
  assert.equal(r.conflictReservationIds[0], booking.id);
});

test('rule 5 — Airbnb keeps dropping its own « Not available » host blocks', async () => {
  const { db, model } = fresh();
  stubFetch([{ uid: 'A-block', start: compact(4), end: compact(7), summary: 'Airbnb (Not available)' }]);
  const r = await model.syncSource(AIRBNB);
  assert.equal(r.createdCount, 0);
  assert.equal(all(db).length, 0);
});

test('Booking re-issuing the UID of one of its own stays re-claims it — no duplicate, no cancellation', async () => {
  const { db, model } = fresh();
  stubFetch([closed('B1', compact(4), compact(7))]);
  await model.syncSource(BOOKING);
  stubFetch([closed('B1-new', compact(4), compact(7))]);
  const r = await model.syncSource(BOOKING);
  assert.equal(all(db).length, 1);
  assert.equal(r.removedCount, 0);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM ical_cancellation_alerts').get().c, 0);
});

test('rule 4bis — a cancelled Booking stay never hands its fiche to a new one arriving in the same sync', async () => {
  const { db, model } = fresh();
  stubFetch([closed('B-A', compact(4), compact(7))]);
  await model.syncSource(BOOKING);
  const idA = all(db)[0].id;
  stubFetch([closed('B-B', compact(48), compact(51))]);
  const r = await model.syncSource(BOOKING);
  assert.equal(r.createdCount, 1, 'B is a new stay');
  assert.equal(r.removedCount, 1, 'A goes to the cancellation approval');
  const a = db.prepare('SELECT startDate FROM reservations WHERE id = ?').get(idA);
  assert.equal(a.startDate, day(4), 'A keeps its own dates');
});

// ---------- tombstones (rule 7) ----------

test('rule 7 — a stay that just left the export still covers the dates (conflict flag); after 72 h it does not', async () => {
  const { db, model } = fresh();
  const ranges = icalExportRangesModel.create(db);
  reservation(db, { id: 50, propertyId: 1, startDate: day(6), endDate: day(8), platform: 'Greengo', sourceType: 'manual' });
  ranges.refresh(1); // the feed was served with this stay in it
  db.prepare('DELETE FROM reservations WHERE id = 50').run(); // cancelled in GuestFlow

  stubFetch([closed('B-ghost', compact(6), compact(8))]);
  const r1 = await model.syncSource(BOOKING);
  assert.equal(r1.createdCount, 1, 'never dropped');
  assert.equal(r1.conflictReservationIds.length, 1, 'inside the 72 h window the nights count as held');

  db.prepare('DELETE FROM reservations').run();
  db.prepare('DELETE FROM ical_import_events').run();
  db.prepare("UPDATE ical_export_tombstones SET removedAt = datetime('now', '-80 hours')").run();
  const r2 = await model.syncSource(BOOKING);
  assert.equal(r2.createdCount, 1, 'past the 72 h window, the dates are free again: a real Booking stay');
  assert.equal(r2.conflictReservationIds.length, 0);
});

test('rule 7 — refresh writes one tombstone per range that left the export; purge drops them after 7 days', () => {
  const { db } = fresh();
  const ranges = icalExportRangesModel.create(db);
  reservation(db, { id: 60, propertyId: 1, startDate: day(29), endDate: day(32), platform: 'Airbnb' });
  reservation(db, { id: 61, propertyId: 1, startDate: day(38), endDate: day(40), platform: 'Airbnb' });
  assert.equal(ranges.refresh(1), 0);
  db.prepare('UPDATE reservations SET startDate = ? WHERE id = 60').run(day(30)); // moved
  db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id = 61").run(); // cancelled
  assert.equal(ranges.refresh(1), 2);
  assert.equal(ranges.listActiveTombstones(1).length, 2);
  db.prepare("UPDATE ical_export_tombstones SET removedAt = datetime('now', '-8 days')").run();
  assert.equal(ranges.purge(), 2);
});

// ---------- takeover of Lodgify-relayed stays (rules 1-4) ----------

async function importThroughLodgify(db, model, platform) {
  stubFetch([{ uid: 'L1', start: compact(0), end: compact(3), summary: 'Marie Martin' }]);
  await model.syncSource(LODGIFY);
  // The operator relabels the relayed stay with its real channel, as done today.
  db.prepare('UPDATE reservations SET platform = ?').run(platform);
  return all(db)[0].id;
}

test('rules 1-2 — the native Booking feed takes over a stay relayed by Lodgify: no duplicate, history kept', async () => {
  const { db, model } = fresh();
  const id = await importThroughLodgify(db, model, 'Booking');

  stubFetch([closed('B-native', compact(0), compact(3))]);
  const r = await model.syncSource(BOOKING);
  assert.equal(r.takenOverCount, 1);
  const rows = all(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, id);
  assert.equal(rows[0].sourceIcalSourceId, BOOKING.id);
  assert.equal(rows[0].sourceIcalEventUid, 'B-native');
  assert.equal(db.prepare('SELECT COUNT(*) c FROM ical_import_events WHERE sourceId = ?').get(LODGIFY.id).c, 0);
  const history = db.prepare("SELECT changedFields FROM reservation_history WHERE reservationId = ? AND eventType = 'update'").get(id);
  assert.match(history.changedFields, /Import iCal \(Lodgify\).*Import iCal \(Booking\)/);
});

test('rule 2 — a still-active Lodgify source never re-imports nor cancels a stay taken over from it', async () => {
  const { db, model } = fresh();
  await importThroughLodgify(db, model, 'Booking');
  stubFetch([closed('B-native', compact(0), compact(3))]);
  await model.syncSource(BOOKING);

  stubFetch([{ uid: 'L1', start: compact(0), end: compact(3), summary: 'Marie Martin' }]);
  const again = await model.syncSource(LODGIFY);
  assert.equal(again.createdCount, 0);
  assert.equal(all(db).length, 1);

  stubFetch([{ uid: 'L-other', start: compact(90), end: compact(92), summary: 'Autre Client' }]);
  const dropped = await model.syncSource(LODGIFY);
  assert.equal(dropped.removedCount, 0);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM ical_cancellation_alerts').get().c, 0);
});

test('rule 1 — the native Airbnb feed takes over its stay the same way', async () => {
  const { db, model } = fresh();
  await importThroughLodgify(db, model, 'Airbnb');
  stubFetch([{ uid: 'A-native', start: compact(0), end: compact(3), summary: 'Reserved' }]);
  const r = await model.syncSource(AIRBNB);
  assert.equal(r.takenOverCount, 1);
  assert.equal(all(db).length, 1);
});

test('rule 4 — a relayed stay still labelled « Lodgify » is not taken over (Airbnb creates its own)', async () => {
  const { db, model } = fresh();
  await importThroughLodgify(db, model, 'Lodgify');
  stubFetch([{ uid: 'A-native', start: compact(0), end: compact(3), summary: 'Reserved' }]);
  const r = await model.syncSource(AIRBNB);
  assert.equal(r.takenOverCount, 0);
  assert.equal(all(db).length, 2, 'the runbook relabels these before the switch');
});

test('rule 1 — a GreenGo stay on the same dates is never taken over by Booking (platform differs)', async () => {
  const { db, model } = fresh();
  stubFetch([{ uid: 'G1', start: compact(0), end: compact(3), summary: 'Jean Dupont' }]);
  await model.syncSource(GREENGO);
  stubFetch([closed('B-echo', compact(0), compact(3))]);
  const r = await model.syncSource(BOOKING);
  assert.equal(r.takenOverCount, 0);
  assert.equal(all(db)[0].sourceIcalSourceId, GREENGO.id);
});

test('rule 1 — two candidates on the same dates: no takeover, the data is already ambiguous', async () => {
  const { db, model } = fresh();
  reservation(db, { propertyId: 1, startDate: day(0), endDate: day(3), platform: 'Airbnb', sourceType: 'ical', sourceIcalSourceId: 1 });
  reservation(db, { propertyId: 1, startDate: day(0), endDate: day(3), platform: 'Airbnb', sourceType: 'ical', sourceIcalSourceId: 3 });
  stubFetch([{ uid: 'A-native', start: compact(0), end: compact(3), summary: 'Reserved' }]);
  const r = await model.syncSource(AIRBNB);
  assert.equal(r.takenOverCount, 0);
});

// ---------- sync result reporting (rule 13) ----------

test('rule 13 — the recorded sync message and counts name the conflicts', async () => {
  const { db, model } = fresh();
  stubFetch([{ uid: 'G1', start: compact(0), end: compact(3), summary: 'Jean Dupont' }]);
  await model.syncSource(GREENGO);
  stubFetch([closed('B-echo', compact(0), compact(3))]);
  await model.syncSourceAndRecord(BOOKING);
  const row = db.prepare('SELECT lastSyncMessage, lastSyncCounts FROM ical_sources WHERE id = ?').get(BOOKING.id);
  assert.match(row.lastSyncMessage, /1 en conflit/);
  assert.doesNotMatch(row.lastSyncMessage, /reprise|écho/, 'zero counters stay silent');
  assert.deepEqual(
    (({ takenOver, conflicts }) => ({ takenOver, conflicts }))(JSON.parse(row.lastSyncCounts)),
    { takenOver: 0, conflicts: 1 },
  );
});

// ---------- conflict notification copy (rule 8) ----------

test('rule 8 — the conflict e-mail says it comes from the Booking feed, not from an online payment', () => {
  const resa = { id: 7, firstName: 'Booking', lastName: '', platform: 'Booking', propertyName: 'Gite', startDate: day(1), endDate: day(4) };
  const ical = notificationService.__test.buildConflictEmail(resa, 'https://gf.example', 'ical');
  assert.match(ical.subject, /flux Booking/);
  assert.doesNotMatch(ical.text, /paiement en ligne/);
  const payment = notificationService.__test.buildConflictEmail(resa, 'https://gf.example');
  assert.match(payment.subject, /paiement en ligne/);
});
