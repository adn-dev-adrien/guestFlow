// specs/platforms/ical-date-change-auto-approval.md rule 1 (amended) — the sync leaves the change pending when the stay's stock is gone on the new nights, or a dated line falls outside them (loop-dec finance-devis-4).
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


const cotStay = (id, cots = 1) => db.prepare('UPDATE reservations SET babyBeds = ?, babies = ? WHERE id = ?').run(cots, cots, id);
const sharedCot = () => {
  db.prepare("UPDATE resources SET quantity = 1 WHERE lower(name) = lower('Lit bébé')").run();
  db.prepare("DELETE FROM resources WHERE id > (SELECT MIN(id) FROM resources WHERE lower(name)=lower('Lit bébé')) AND lower(name)=lower('Lit bébé')").run();
};
const otherPropertyStayWithCot = (start, end) => {
  db.prepare("INSERT OR IGNORE INTO properties (id, name, defaultCheckIn, defaultCheckOut, maxBabies) VALUES (2, 'B', '15:00', '10:00', 2)").run();
  return Number(db.prepare(
    "INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, platform, babies, babyBeds) VALUES ('reservation', 2, (SELECT clientId FROM reservations LIMIT 1), ?, ?, 'direct', 1, 1)",
  ).run(start, end).lastInsertRowid);
};

test('rule 1 (stock) — new nights where the shared cot the stay holds is taken → not applied, the pending drift is raised', async () => {
  const { id, sync, stay, drifts } = await lockedStay();
  sharedCot();
  cotStay(id);
  otherPropertyStayWithCot(inDays(40), inDays(42));
  const result = await sync([{ uid: UID, start: inDays(40), end: inDays(42) }]);
  assert.equal(stay().startDate, inDays(30));
  assert.equal(drifts().length, 1);
  assert.equal(drifts()[0].outcome, null);
  assert.deepEqual(result.autoAppliedDates, []);
});

test('rule 1 (stock) — the stay\'s own cot never counts against itself: a lengthened stay with a cot, stock enough, is applied', async () => {
  const { id, sync, stay } = await lockedStay();
  sharedCot();
  cotStay(id);
  await sync([{ uid: UID, start: inDays(30), end: inDays(33) }]);
  assert.equal(stay().endDate, inDays(33));
});

test('rule 1 (dated lines) — a stay holding a session or an occurrence on a day the new dates drop → not applied', async () => {
  const { id, sync, stay, drifts } = await lockedStay({ start: inDays(30), end: inDays(33) });
  const option = Number(db.prepare("INSERT INTO options (title, price, priceType) VALUES ('Petit-déjeuner', 10, 'per_person')").run().lastInsertRowid);
  db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, totalPrice, cardOccurrences) VALUES (?, ?, 1, 10, 10, ?)')
    .run(id, option, JSON.stringify([{ date: inDays(32) }]));
  await sync([{ uid: UID, start: inDays(30), end: inDays(31) }]);
  assert.equal(stay().endDate, inDays(33));
  assert.equal(drifts().length, 1);
  assert.equal(drifts()[0].outcome, null);
});

test('rule 1 (dated lines) — a bath session on a day the new dates drop → not applied', async () => {
  const { id, sync, stay, drifts } = await lockedStay({ start: inDays(30), end: inDays(33) });
  const bath = Number(db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Bain', 0, 40, 'per_stay')").run().lastInsertRowid);
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, priceType, sessions) VALUES (?, ?, 1, ?, ?)')
    .run(id, bath, 'per_stay', JSON.stringify([{ date: inDays(32), start: '18:00', end: '19:00' }]));
  await sync([{ uid: UID, start: inDays(30), end: inDays(31) }]);
  assert.equal(stay().endDate, inDays(33));
  assert.equal(drifts().length, 1);
  assert.equal(drifts()[0].outcome, null);
});

test('rule 1 (dated lines) — a malformed occurrence date holds the change back too', async () => {
  const { id, sync, stay } = await lockedStay({ start: inDays(30), end: inDays(33) });
  const option = Number(db.prepare("INSERT INTO options (title, price, priceType) VALUES ('Petit-déjeuner', 10, 'per_person')").run().lastInsertRowid);
  db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, totalPrice, cardOccurrences) VALUES (?, ?, 1, 10, 10, ?)')
    .run(id, option, JSON.stringify([{ date: 'not-a-date' }]));
  await sync([{ uid: UID, start: inDays(30), end: inDays(32) }]);
  assert.equal(stay().endDate, inDays(33));
});

test('rule 1 (dated lines) — occurrences that still lie on the new dates (departure morning included) do not hold the change back', async () => {
  const { id, sync, stay } = await lockedStay({ start: inDays(30), end: inDays(33) });
  const option = Number(db.prepare("INSERT INTO options (title, price, priceType) VALUES ('Petit-déjeuner', 10, 'per_person')").run().lastInsertRowid);
  db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, totalPrice, cardOccurrences) VALUES (?, ?, 1, 10, 10, ?)')
    .run(id, option, JSON.stringify([{ date: inDays(31) }, { date: inDays(32) }]));
  await sync([{ uid: UID, start: inDays(30), end: inDays(32) }]);
  assert.equal(stay().endDate, inDays(32));
});

test('rule 1 (stock) — a stock line (a bike, quantity 1) the stay holds and another stay holds on the new nights → not applied', async () => {
  const { id, sync, stay, drifts } = await lockedStay();
  const bike = Number(db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Vélo', 1, 10, 'per_stay')").run().lastInsertRowid);
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, priceType) VALUES (?, ?, 1, ?)').run(id, bike, 'per_stay');
  const other = otherPropertyStayWithCot(inDays(40), inDays(42));
  db.prepare('UPDATE reservations SET babyBeds = 0, babies = 0 WHERE id = ?').run(other);
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, priceType) VALUES (?, ?, 1, ?)').run(other, bike, 'per_stay');
  await sync([{ uid: UID, start: inDays(40), end: inDays(42) }]);
  assert.equal(stay().startDate, inDays(30));
  assert.equal(drifts().length, 1);
});
