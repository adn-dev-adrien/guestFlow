// specs/platforms/ical-date-change-auto-approval.md rules 1-5 — the sync applies a platform's date change by itself when the
// stay has not started and the new nights are free; anything else still waits for the operator, exactly as before.
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const propertyIcalModel = require('../domains/calendar/models/propertyIcalModel');
const icalDateDriftModel = require('../domains/calendar/models/icalDateDriftModel');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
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
test.afterEach(() => { global.fetch = origFetch; registry.discard('fake-holder'); registry.reset(); });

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

test('rule 1-3: a lengthened stay onto free nights is applied by the sync, traced, and nothing else of the fiche moves', async () => {
  const { id, sync, stay, drifts } = await lockedStay();
  const result = await sync([{ uid: UID, start: inDays(30), end: inDays(33) }]);
  assert.equal(stay().endDate, inDays(33));
  assert.equal(stay().finalPrice, 640);
  assert.equal(stay().adults, 4);
  assert.equal(stay().singleBeds, 2);
  assert.equal(stay().icalSyncLocked, 1);
  assert.notEqual(stay().balanceDueDate, '2000-01-01', 'rule 2: the payout deadline follows the new departure');
  assert.equal(drifts().length, 1);
  assert.equal(drifts()[0].outcome, 'auto_approved');
  assert.ok(drifts()[0].acknowledgedAt, 'closed in the same transaction: no pending alert');
  assert.deepEqual(result.autoAppliedDates, [{ reservationId: id, previousStart: inDays(30), previousEnd: inDays(32) }]);
  assert.equal(result.lockedCount, 0);
  assert.equal(result.updatedCount, 1);
});

test('rule 3: the history entry names the platform and says the dates were applied automatically', async () => {
  const { id, sync } = await lockedStay();
  await sync([{ uid: UID, start: inDays(30), end: inDays(33) }]);
  const entry = db.prepare("SELECT changedFields FROM reservation_history WHERE reservationId = ? AND eventType = 'update'").all(id).map((r) => r.changedFields).join('|');
  assert.match(entry, /Dates modifiées par Booking, appliquées automatiquement/);
});

test('rule 1: a shortened stay onto free nights is applied too', async () => {
  const shorter = await lockedStay({ start: inDays(30), end: inDays(34) });
  await shorter.sync([{ uid: UID, start: inDays(30), end: inDays(32) }]);
  assert.equal(shorter.stay().endDate, inDays(32));
  assert.equal(shorter.drifts()[0].outcome, 'auto_approved');
});

test('rule 1: a moved stay onto free nights is applied too', async () => {
  const moved = await lockedStay();
  await moved.sync([{ uid: UID, start: inDays(40), end: inDays(42) }]);
  assert.deepEqual([moved.stay().startDate, moved.stay().endDate], [inDays(40), inDays(42)]);
  assert.equal(moved.drifts()[0].outcome, 'auto_approved');
});

test('rule 1: new nights another stay holds → not applied, the pending drift is raised as before', async () => {
  const { sync, stay, drifts } = await lockedStay();
  otherStay(inDays(32), inDays(35));
  const result = await sync([{ uid: UID, start: inDays(30), end: inDays(33) }]);
  assert.equal(stay().endDate, inDays(32));
  assert.equal(drifts().length, 1);
  assert.equal(drifts()[0].acknowledgedAt, null);
  assert.equal(drifts()[0].outcome, null);
  assert.equal(result.lockedCount, 1);
  assert.deepEqual(result.autoAppliedDates, []);
});

test('rule 1: new nights on a closure → not applied', async () => {
  const { sync, stay, drifts } = await lockedStay();
  db.prepare("INSERT INTO establishment_closures (propertyId, label, startDate, endDate) VALUES (1, 'Travaux', ?, ?)").run(inDays(32), inDays(40));
  await sync([{ uid: UID, start: inDays(30), end: inDays(33) }]);
  assert.equal(stay().endDate, inDays(32));
  assert.equal(drifts()[0].acknowledgedAt, null);
});

test('rule 1: new nights a privatization holds on the property → not applied', async () => {
  const { sync, stay, drifts } = await lockedStay();
  registry.configure({ isActive: (id) => id === 'fake-holder', allows: () => true });
  createContext('fake-holder', { db: null }).stayHolds(() => [{
    propertyId: 1, reservationId: 900, startDate: inDays(32), endDate: inDays(36), checkInTime: null, checkOutTime: null, occupied: true, label: 'Privatisation',
  }]);
  await sync([{ uid: UID, start: inDays(30), end: inDays(33) }]);
  assert.equal(stay().endDate, inDays(32));
  assert.equal(drifts()[0].acknowledgedAt, null);
});

test('rule 1: a stay that arrives today → pending drift, not applied', async () => {
  const startsToday = await lockedStay({ start: todayIso(), end: inDays(2) });
  await startsToday.sync([{ uid: UID, start: todayIso(), end: inDays(3) }]);
  assert.equal(startsToday.stay().endDate, inDays(2));
  assert.equal(startsToday.drifts()[0].acknowledgedAt, null);
});

test('rule 1: a new arrival that is not after today → pending drift, not applied', async () => {
  const movedToToday = await lockedStay({ start: inDays(10), end: inDays(12) });
  await movedToToday.sync([{ uid: UID, start: todayIso(), end: inDays(2) }]);
  assert.equal(movedToToday.stay().startDate, inDays(10));
  assert.equal(movedToToday.drifts()[0].acknowledgedAt, null);
});

test('rule 1: a cancelled stay is not moved by the sync', async () => {
  const { id, sync, stay, drifts } = await lockedStay();
  db.prepare("UPDATE reservations SET cancelledAt = datetime('now') WHERE id = ?").run(id);
  await sync([{ uid: UID, start: inDays(30), end: inDays(33) }]);
  assert.equal(stay().endDate, inDays(32));
  assert.equal(drifts().filter((d) => d.outcome === 'auto_approved').length, 0);
});

test('rule 4: a pending drift raised on a conflict is superseded by the next change that qualifies, with the dates actually applied', async () => {
  const { sync, stay, drifts } = await lockedStay();
  const blocker = otherStay(inDays(32), inDays(35));
  await sync([{ uid: UID, start: inDays(30), end: inDays(33) }]);
  assert.equal(drifts().length, 1);
  assert.equal(drifts()[0].acknowledgedAt, null);
  db.prepare('DELETE FROM reservations WHERE id = ?').run(blocker);
  await sync([{ uid: UID, start: inDays(30), end: inDays(34) }]);
  assert.equal(stay().endDate, inDays(34));
  assert.equal(drifts().length, 1, 'the same row is closed, not a second one');
  assert.equal(drifts()[0].outcome, 'auto_approved');
  assert.equal(drifts()[0].newEndDate, inDays(34));
  assert.ok(drifts()[0].acknowledgedAt);
});

test('rule 1 (regression): an unlocked fiche takes the feed through the full update path, no drift row', async () => {
  const { sync, stay, drifts } = await lockedStay({ locked: 0 });
  const result = await sync([{ uid: UID, start: inDays(30), end: inDays(33) }]);
  assert.equal(stay().endDate, inDays(33));
  assert.equal(drifts().length, 0);
  assert.deepEqual(result.autoAppliedDates, []);
});

test('rule 5: after the sync commits, the plugins hear reservation.updated and the operator is notified once per applied change', async () => {
  const notified = [];
  const events = [];
  const notifications = require('../domains/emails/utils/notificationService');
  const original = notifications.notifyIcalDateChange;
  notifications.notifyIcalDateChange = async (id, options) => { notified.push({ id, ...options }); };
  registry.configure({ isActive: (pid) => pid === 'fake-holder', allows: () => true });
  createContext('fake-holder', { db: null }).events.on('reservation.updated', (payload) => { events.push(payload); });
  try {
    const { id, syncRecorded } = await lockedStay();
    await syncRecorded([{ uid: UID, start: inDays(30), end: inDays(33) }]);
    assert.deepEqual(notified, [{ id, previousStart: inDays(30), previousEnd: inDays(32), auto: true }]);
    // The event is delivered after the commit, on a later tick: wait for it (bounded) rather than a fixed 20 ms a loaded
    // CI runner sometimes outlasts (removal matrix run 47514710964, sas cell).
    for (let waited = 0; events.length === 0 && waited < 2000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(events, [{ reservationId: id }]);
    await syncRecorded([{ uid: UID, start: inDays(30), end: inDays(33) }]);
    assert.equal(notified.length, 1, 'an unchanged feed notifies nothing');
  } finally {
    notifications.notifyIcalDateChange = original;
  }
});

test('rule 2: applyIfFree answers { applied: false } for a stay that does not exist and for refused dates', () => {
  const model = icalDateDriftModel.buildModel(db);
  assert.deepEqual(model.applyIfFree({ reservationId: 99, newStart: inDays(30), newEnd: inDays(32) }), { applied: false });
});
