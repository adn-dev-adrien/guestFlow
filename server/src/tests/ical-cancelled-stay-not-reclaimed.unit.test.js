// specs/platforms/ical-sync-mapping-resilience.md rule 9 — a stay kept as cancelled (it carries money) is never re-claimed by the feed:
// the platform reselling the same nights under the same UID creates a live stay beside it.
const test = require('node:test');
const assert = require('node:assert/strict');

const propertyIcalModel = require('../domains/calendar/models/propertyIcalModel');
const { globalFetch } = require('./icalFetchFixture');
const icalExportRangesModel = require('../domains/calendar/models/icalExportRangesModel');
const icalCancellationModel = require('../domains/calendar/models/icalCancellationModel');
const { localIsoDate } = require('../shared/localDate');
const { testDb, property } = require('./testDb');

// Every date is relative to the clock: a cancellation alert is only raised for a stay still to come,
// so a literal date would turn this suite red the day it passes.
const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localIsoDate(d); };
const compact = (iso) => iso.replace(/-/g, '');
const S = inDays(60);
const E = inDays(62);

const BOOKING = { id: 12, propertyId: 1, url: 'http://booking/ical', platformKey: 'booking', platformLabel: 'Booking', name: 'Booking' };
const GREENGO = { id: 7, propertyId: 1, url: 'http://greengo/ical', platformKey: 'greengo', platformLabel: 'Greengo', name: 'Greengo' };
const LODGIFY = { id: 10, propertyId: 1, url: 'http://lodgify/ical', platformKey: 'lodgify', platformLabel: 'Lodgify', name: 'Lodgify' };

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

// A Booking stay that stays in the feed throughout, so removing the incident's stay never trips the
// empty-feed guard.
const ANCHOR = closed('anchor@booking.com', compact(inDays(220)), compact(inDays(222)));
const STAY = closed('7ab42760@booking.com', compact(S), compact(E));

function fresh() {
  const db = testDb();
  property(db, { id: 1, name: 'Gite', defaultCheckIn: '15:00', defaultCheckOut: '10:00', defaultCautionAmount: 0 });
  const insertSource = db.prepare('INSERT INTO ical_sources (id, propertyId, name, url, platformKey, platformLabel) VALUES (?, 1, ?, ?, ?, ?)');
  for (const s of [BOOKING, GREENGO, LODGIFY]) insertSource.run(s.id, s.name, s.url, s.platformKey, s.platformLabel);
  return { db, model: propertyIcalModel.buildModel(db, { fetchImpl: globalFetch }), ranges: icalExportRangesModel.create(db) };
}
const stayOn = (db, startDate) => db.prepare("SELECT * FROM reservations WHERE startDate = ? AND kind = 'reservation'").all(startDate);

const origFetch = global.fetch;
test.afterEach(() => { global.fetch = origFetch; });

test('a cancelled stay kept for its money is not re-claimed when the platform resells the nights under the same UID', async () => {
  const { db, model } = fresh();
  stubFetch([ANCHOR, STAY]);
  await model.syncSource(BOOKING);
  const kept = db.prepare("SELECT id FROM reservations WHERE startDate = ?").get(S);
  // What approving a cancellation on a stay that carries money leaves behind (icalCancellationModel.approve).
  db.prepare("UPDATE reservations SET kind = 'cancelled', finalPrice = 300 WHERE id = ?").run(kept.id);
  db.prepare('DELETE FROM ical_import_events WHERE reservationId = ?').run(kept.id);
  await model.syncSource(BOOKING);
  const live = stayOn(db, S);
  assert.equal(live.length, 1, 'a live stay now holds the resold nights');
  assert.notEqual(live[0].id, kept.id);
  const row = db.prepare('SELECT kind, startDate, endDate, finalPrice FROM reservations WHERE id = ?').get(kept.id);
  assert.deepEqual({ ...row }, { kind: 'cancelled', startDate: S, endDate: E, finalPrice: 300 });
});
