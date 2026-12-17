// specs/platforms/ical-sync-override-locked-dates.md rule 12 — a pending drift closes itself when the feed returns to the stay's stored dates:
// approving it later would move the stay onto dates the platform no longer holds.
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const propertyIcalModel = require('../domains/calendar/models/propertyIcalModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { globalFetch } = require('./icalFetchFixture');

const inDays = (days) => addDaysToIsoDate(todayIso(), days);
const compact = (iso) => iso.replace(/-/g, '');

const icsFeed = (events) => ['BEGIN:VCALENDAR', ...events.flatMap((e) => [
  'BEGIN:VEVENT', `UID:${e.uid}`, `DTSTART;VALUE=DATE:${compact(e.start)}`, `DTEND;VALUE=DATE:${compact(e.end)}`, `SUMMARY:${e.summary || 'Reserved'}`, 'END:VEVENT']),
'END:VCALENDAR'].join('\r\n');
const stubFeed = (events) => { global.fetch = async () => ({ ok: true, text: async () => icsFeed(events) }); };
const origFetch = global.fetch;
const TABLES = ['reservation_history', 'ical_date_drift_alerts', 'ical_import_events', 'ical_sources', 'establishment_closures', 'reservations', 'properties'];
const wipe = () => TABLES.forEach((t) => db.prepare(`DELETE FROM ${t}`).run());
test.beforeEach(wipe);
test.afterEach(() => { global.fetch = origFetch });

const UID = 'bk-1';

// A stay of another reservation on the property, for the nights a change would land on.
const otherStay = (start, end) => Number(db.prepare(
  "INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, platform) VALUES ('reservation', 1, (SELECT clientId FROM reservations LIMIT 1), ?, ?, 'Airbnb')",
).run(start, end).lastInsertRowid);

// One Booking stay imported by the feed, then locked the way a saved fiche is, with a price the date change must not touch.
async function lockedStay({ start = inDays(30), end = inDays(32), locked = 1 } = {}) {
  db.prepare("INSERT INTO properties (id, name, defaultCheckIn, defaultCheckOut) VALUES (1, 'La Granja', '15:00', '10:00')").run();
  db.prepare("INSERT INTO ical_sources (id, propertyId, name, url, platformKey, platformLabel) VALUES (1, 1, 'Booking', 'http://feed.test/ical', 'booking', 'Booking')").run();
  const model = propertyIcalModel.buildModel(db, { fetchImpl: globalFetch });
  const source = db.prepare('SELECT * FROM ical_sources WHERE id = 1').get();
  stubFeed([{ uid: UID, start, end }]);
  await model.syncSource(source);
  const id = db.prepare('SELECT id FROM reservations').get().id;
  db.prepare("UPDATE reservations SET icalSyncLocked = ?, finalPrice = 640, adults = 4, singleBeds = 2, balanceDueDate = '2000-01-01', platform = 'Booking' WHERE id = ?").run(locked, id);
  const sync = async (events) => { stubFeed(events); return model.syncSource(source); };
  const syncRecorded = async (events) => { stubFeed(events); return model.syncSourceAndRecord(source); };
  const stay = () => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  const drifts = () => db.prepare('SELECT * FROM ical_date_drift_alerts ORDER BY id').all();
  return { id, sync, syncRecorded, stay, drifts };
}

test('a refused date change that the feed takes back leaves no pending drift', async () => {
  const { sync, stay, drifts } = await lockedStay({ start: inDays(10), end: inDays(12) });
  otherStay(inDays(14), inDays(16));
  await sync([{ uid: UID, start: inDays(14), end: inDays(16) }]);
  assert.equal(drifts().filter((d) => d.acknowledgedAt === null).length, 1, 'the change onto taken nights waits for the operator');

  await sync([{ uid: UID, start: inDays(10), end: inDays(12) }]);
  assert.deepEqual(drifts().filter((d) => d.acknowledgedAt === null), [], 'the platform is back on the stored dates: nothing to approve');
  assert.equal(drifts()[0].outcome, 'resolved');
  assert.deepEqual([stay().startDate, stay().endDate], [inDays(10), inDays(12)]);
});
