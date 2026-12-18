const test = require('node:test');
const assert = require('node:assert/strict');

const propertyIcalModel = require('../domains/calendar/models/propertyIcalModel');
const { globalFetch } = require('./icalFetchFixture');
const { testDb, insertRow, property } = require('./testDb');

function icsFeed(events) {
  const lines = ['BEGIN:VCALENDAR'];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTART;VALUE=DATE:${e.start}`, `DTEND;VALUE=DATE:${e.end}`, `SUMMARY:${e.summary}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

function stubFetch(events) { const body = icsFeed(events); global.fetch = async () => ({ ok: true, text: async () => body }); }

function freshModel() {
  const db = testDb();
  property(db, { id: 1, defaultCheckIn: '15:00', defaultCheckOut: '10:00', defaultCautionAmount: 500 });
  db.prepare("INSERT INTO ical_sources (id, propertyId, name, url, platformKey, platformLabel) VALUES (1, 1, 'GitesDeFrance', 'http://feed.test/ical', 'gitesdefrance', 'GitesDeFrance')").run();
  const model = propertyIcalModel.buildModel(db, { fetchImpl: globalFetch });
  const source = { id: 1, propertyId: 1, url: 'http://feed.test/ical', platformKey: 'gitesdefrance', platformLabel: 'GitesDeFrance', name: 'GitesDeFrance' };
  return { db, model, source };
}

// A future stay so the soft-cancellation flow is armed (past stays are carved out).
function isoOffset(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return { dash: `${y}-${m}-${day}`, compact: `${y}${m}${day}` };
}

const resCount = (db) => db.prepare('SELECT COUNT(*) c FROM reservations').get().c;

const origFetch = global.fetch;
test.afterEach(() => { global.fetch = origFetch; });

// specs/reservations/reservation-fiche-concurrency.md rule 6 (audit R2 B) — a sync that writes nothing must not
// move `updatedAt`, otherwise every open fiche is refused as stale after each 5-minute pass.
test('an identical re-sync leaves updatedAt untouched, locked or not', async () => {
  const { db, model, source } = freshModel();
  const stay = { start: isoOffset(30).compact, end: isoOffset(33).compact };
  const other = { start: isoOffset(50).compact, end: isoOffset(52).compact };
  stubFetch([
    { uid: 'GDF1', start: stay.start, end: stay.end, summary: 'BOOKED' },
    { uid: 'GDF2', start: other.start, end: other.end, summary: 'BOOKED' },
  ]);
  await model.syncSource(source);
  db.prepare("UPDATE reservations SET icalSyncLocked = 1 WHERE sourceIcalEventUid = 'GDF2'").run();
  db.prepare("UPDATE reservations SET updatedAt = '2020-01-01 00:00:00'").run();

  const result = await model.syncSource(source);
  assert.equal(result.createdCount, 0);
  const stamps = db.prepare('SELECT updatedAt u FROM reservations').all().map((r) => r.u);
  assert.deepEqual(stamps, ['2020-01-01 00:00:00', '2020-01-01 00:00:00']);
});

test('a re-sync under a NEW uid for the same stay does move updatedAt (a real write)', async () => {
  const { db, model, source } = freshModel();
  const stay = { start: isoOffset(30).compact, end: isoOffset(33).compact };
  stubFetch([{ uid: 'GDF1', start: stay.start, end: stay.end, summary: 'BOOKED' }]);
  await model.syncSource(source);
  db.prepare("UPDATE reservations SET updatedAt = '2020-01-01 00:00:00'").run();
  stubFetch([{ uid: 'GDF1b', start: stay.start, end: stay.end, summary: 'BOOKED' }]);
  await model.syncSource(source);
  assert.equal(resCount(db), 1);
  assert.notEqual(db.prepare('SELECT updatedAt u FROM reservations').get().u, '2020-01-01 00:00:00');
});
