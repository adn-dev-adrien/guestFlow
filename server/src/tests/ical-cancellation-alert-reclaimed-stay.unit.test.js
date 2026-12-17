// specs/platforms/lodgify-decommission.md rule 15 — a stay the native feed re-claimed while its old relay alert was pending is never deleted
// by approving that alert.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const propertyIcalModel = require('../domains/calendar/models/propertyIcalModel');
const { globalFetch } = require('./icalFetchFixture');
const icalExportRangesModel = require('../domains/calendar/models/icalExportRangesModel');
const icalCancellationModel = require('../domains/calendar/models/icalCancellationModel');
const { localIsoDate } = require('../shared/localDate');
const { shimReadViews } = require('./readViewsFixture');

// Every date is relative to the clock: a cancellation alert is only raised for a stay still to come,
// so a literal date would turn this suite red the day it passes.
const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localIsoDate(d); };
const compact = (iso) => iso.replace(/-/g, '');
const S = inDays(60);
const E = inDays(62);

const DDL = `
  CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY, name TEXT, defaultCheckIn TEXT, defaultCheckOut TEXT, defaultCautionAmount REAL);
  CREATE TABLE clients (id INTEGER PRIMARY KEY AUTOINCREMENT, firstName TEXT, lastName TEXT, notes TEXT);
  CREATE TABLE reservations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, propertyId INTEGER, clientId INTEGER,
    startDate TEXT, endDate TEXT, adults INTEGER, children INTEGER, teens INTEGER, babies INTEGER,
    singleBeds INTEGER, doubleBeds INTEGER, babyBeds INTEGER, checkInTime TEXT, checkOutTime TEXT,
    platform TEXT, totalPrice REAL, discountPercent REAL, finalPrice REAL,
    depositAmount REAL, depositDueDate TEXT, depositPaid INTEGER,
    balanceAmount REAL, balanceDueDate TEXT, balancePaid INTEGER,
    sourceType TEXT, sourcePlatformKey TEXT, sourceIcalSourceId INTEGER, sourceIcalEventUid TEXT, icalSyncLocked INTEGER,
    notes TEXT, cautionAmount REAL, icalOriginalSummary TEXT, updatedAt TEXT,
    kind TEXT NOT NULL DEFAULT 'reservation', bookingConflictAt TEXT
  );
  CREATE TABLE ical_sources (id INTEGER PRIMARY KEY, propertyId INTEGER, name TEXT, url TEXT, isActive INTEGER DEFAULT 1, platformKey TEXT, platformLabel TEXT, emptyFeedStreak INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE ical_import_events (
    sourceId INTEGER, eventUid TEXT, reservationId INTEGER, eventHash TEXT,
    startDate TEXT, endDate TEXT, summaryNormalized TEXT, lastSeenAt TEXT,
    UNIQUE(sourceId, eventUid)
  );
  CREATE TABLE reservation_history (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, eventType TEXT, changedFields TEXT);
  CREATE TABLE ical_date_drift_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER NOT NULL,
    previousStartDate TEXT NOT NULL, previousEndDate TEXT NOT NULL, newStartDate TEXT NOT NULL, newEndDate TEXT NOT NULL,
    detectedAt TEXT NOT NULL DEFAULT (datetime('now')), acknowledgedAt TEXT, outcome TEXT
  );
  CREATE TABLE ical_cancellation_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER NOT NULL, sourceId INTEGER NOT NULL, eventUid TEXT NOT NULL,
    detectedAt TEXT NOT NULL DEFAULT (datetime('now')), acknowledgedAt TEXT, outcome TEXT
  );
  CREATE TABLE establishment_closures (
    id INTEGER PRIMARY KEY AUTOINCREMENT, propertyId INTEGER,
    label TEXT NOT NULL DEFAULT 'Fermeture établissement',
    startDate TEXT NOT NULL, endDate TEXT NOT NULL,
    createdAt TEXT DEFAULT (datetime('now')), updatedAt TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE ical_export_ranges (propertyId INTEGER NOT NULL, startDate TEXT NOT NULL, endDate TEXT NOT NULL, sourceIcalSourceId INTEGER, PRIMARY KEY (propertyId, startDate, endDate));
  CREATE TABLE ical_export_tombstones (
    id INTEGER PRIMARY KEY AUTOINCREMENT, propertyId INTEGER NOT NULL, startDate TEXT NOT NULL, endDate TEXT NOT NULL,
    removedAt TEXT NOT NULL DEFAULT (datetime('now')), sourceIcalSourceId INTEGER
  );
  CREATE TABLE ical_superseded_events (
    sourceId INTEGER NOT NULL, eventUid TEXT NOT NULL, reservationId INTEGER NOT NULL, supersededBySourceId INTEGER NOT NULL,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (sourceId, eventUid)
  );
`;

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
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(DDL);
  db.prepare("INSERT INTO properties (id, name, defaultCheckIn, defaultCheckOut, defaultCautionAmount) VALUES (1, 'Gite', '15:00', '10:00', 0)").run();
  const insertSource = db.prepare('INSERT INTO ical_sources (id, propertyId, name, url, platformKey, platformLabel) VALUES (?, 1, ?, ?, ?, ?)');
  for (const s of [BOOKING, GREENGO, LODGIFY]) insertSource.run(s.id, s.name, s.url, s.platformKey, s.platformLabel);
  return { db, model: propertyIcalModel.buildModel(db, { fetchImpl: globalFetch }), ranges: icalExportRangesModel.create(db) };
}
const stayOn = (db, startDate) => db.prepare("SELECT * FROM reservations WHERE startDate = ? AND kind = 'reservation'").all(startDate);

const origFetch = global.fetch;
test.afterEach(() => { global.fetch = origFetch; });

test('approving the relay alert of a stay Booking re-claimed keeps the stay and its Booking mapping', async () => {
  const { db, model } = fresh();
  const lodgifyAnchor = { uid: 'anchor@lodgify', start: compact(inDays(220)), end: compact(inDays(222)), summary: 'Closed' };
  stubFetch([lodgifyAnchor, { uid: 'L1', start: compact(S), end: compact(E), summary: 'Closed' }]);
  await model.syncSource(LODGIFY);
  db.prepare("UPDATE reservations SET platform = 'Booking' WHERE startDate = ?").run(S);
  const [stay] = stayOn(db, S);
  stubFetch([lodgifyAnchor]);
  await model.syncSource(LODGIFY);
  const alert = db.prepare('SELECT id FROM ical_cancellation_alerts WHERE acknowledgedAt IS NULL AND reservationId = ?').get(stay.id);
  assert.ok(alert, 'the relay dropping the stay raises an alert');

  stubFetch([ANCHOR, STAY]);
  const r = await model.syncSource(BOOKING);
  assert.equal(r.takenOverCount, 1);

  icalCancellationModel.buildModel(db).approve(alert.id);
  assert.equal(stayOn(db, S).length, 1, 'the re-claimed stay survives the approval');
  assert.equal(db.prepare('SELECT COUNT(*) c FROM ical_import_events WHERE reservationId = ? AND sourceId = 12').get(stay.id).c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM ical_cancellation_alerts WHERE acknowledgedAt IS NULL').get().c, 0);
});
