// specs/planning/calendar-property-parity.md rules 22-24 — the stays the removed « platform disabled » filter used to
// hide are not all duplicates. A stay set aside as a duplicate names its keeper and is audited, it leaves every read,
// the iCal sync never resurrects it, and « Rétablir » undoes it when its dates are still free.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const assert = require('node:assert/strict');

const db = require('../database');
const calendarModel = require('../domains/calendar/models/calendarModel');
const reservationsModel = require('../domains/reservations/models/reservationsModel');
const { globalFetch } = require('./icalFetchFixture');
const propertyIcalModel = require('../domains/calendar/models/propertyIcalModel').buildModel(require('../database'), { fetchImpl: globalFetch });
const accountingModelFactory = optionalPlugin(() => require('../plugins/accounting-export/accountingModel'));
const reservationsController = require('../domains/reservations/controllers/reservationsController');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

// The future stays hang on a day 370 days out (specs/tech/server-test-isolation.md rule 6): `day(n)` is n days after
// it, `compact(n)` the same day as an iCal DATE.
const FIRST = addDaysToIsoDate(todayIso(), 370);
const day = (n) => addDaysToIsoDate(FIRST, n);
// The calendar-year fixture lies in last year: nothing in it is compared with today, it never meets the
// stays hung on FIRST, and its writes stay inside the five-year date window (specs/tech/server-test-isolation.md rule 6).
const Y = Number(todayIso().slice(0, 4)) - 1;
const compact = (n) => day(n).replace(/-/g, '');

function stay(id, propertyId, startDate, endDate, { platform = 'direct', balancePaid = 0 } = {}) {
  db.prepare(`INSERT INTO reservations (id, kind, clientId, propertyId, startDate, endDate, platform, adults, finalPrice, totalPrice, balancePaid, reservationNumber)
              VALUES (?, 'reservation', 1, ?, ?, ?, ?, 2, 300, 300, ?, ?)`).run(id, propertyId, startDate, endDate, platform, balancePaid, `2026${String(id).padStart(5, '0')}`);
  return id;
}
const kindOf = (id) => db.prepare('SELECT kind FROM reservations WHERE id = ?').get(id).kind;
const historyOf = (id) => db.prepare('SELECT eventType, changedFields FROM reservation_history WHERE reservationId = ? ORDER BY id').all(id);
const ids = (list) => list.map((s) => s.id).sort((a, b) => a - b);
const rm = reservationsModel.create(db);

function fakeRes() {
  return { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
const restore = (id, user = { id: 1, email: 'admin@example.com', roles: ['admin'] }) => {
  const res = fakeRes();
  reservationsController.restoreSuperseded({ params: { id: String(id) }, user }, res);
  return res;
};

db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Granja')").run();
db.prepare("INSERT INTO properties (id, name) VALUES (2, 'Estiva')").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Martin')").run();
// Lodgify is disabled for both logements: the old filter hid its stays from their calendars.
db.prepare("INSERT INTO ical_sources (propertyId, name, url, platformKey, platformLabel, isActive, disabled) VALUES (1, 'Lodgify', '', 'lodgify', 'Lodgify', 0, 1)").run();
db.prepare("INSERT INTO ical_sources (propertyId, name, url, platformKey, platformLabel, isActive, disabled) VALUES (2, 'Lodgify', '', 'lodgify', 'Lodgify', 0, 1)").run();

// Prod-shaped: one true duplicate on a direct stay, nine isolated past stays.
stay(14, 1, `${Y}-04-13`, `${Y}-04-16`, { platform: 'direct' });
// The real copy ended one night after its keeper (13→17 against 13→16) and is now flagged instead (rule 26);
// the fixture keeps the copy inside its keeper.
stay(22279, 1, `${Y}-04-13`, `${Y}-04-16`, { platform: 'Lodgify' });
const ISOLATED = [22201, 22224, 22226, 22227, 22229, 22242, 22269, 22271, 22272];
ISOLATED.forEach((id, i) => stay(id, 1, `${Y}-0${1 + (i % 3)}-${String(2 + i * 3).padStart(2, '0')}`, `${Y}-0${1 + (i % 3)}-${String(4 + i * 3).padStart(2, '0')}`, { platform: 'Lodgify' }));
// Estiva: three direct stays, no hidden one.
stay(30, 2, `${Y}-05-01`, `${Y}-05-04`);
stay(31, 2, `${Y}-05-10`, `${Y}-05-12`);
stay(32, 2, `${Y}-06-01`, `${Y}-06-03`);

// The fixture's year, as a calendar window: nothing compares it with today.
const YEAR = { from: `${Y}-01-01`, to: `${Y}-12-31` };
const allSet = (propertyId) => ids(calendarModel.listRange({ from: YEAR.from, to: YEAR.to, propertyId }).stays);

// The copy the boot pass of the release that removed the filter set aside: stored data from then on, read by everything below.
test('rule 23-24 — a copy set aside by that pass names its keeper and keeps its audit entry', () => {
  assert.equal(allSet(1).length, 11, 'the calendar shows everything, the duplicate included');
  db.prepare("UPDATE reservations SET kind = 'superseded', supersededByReservationId = 14, supersededReason = 'disabled-source-duplicate', supersededAt = datetime('now') WHERE id = 22279").run();
  db.prepare("INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (22279, 'superseded', ?)").run(JSON.stringify([
    { field: 'kind', label: 'Statut', fromText: 'Réservation', toText: 'Doublon écarté' },
    { field: 'supersededByReservationId', label: 'Doublon de', fromText: null, toText: 'Réservation 202600014' },
    { field: 'supersededReason', label: 'Motif', fromText: null, toText: "Copie d'un séjour visible" },
    { field: 'actor', label: 'Auteur', fromText: null, toText: 'migration' },
  ]));
  assert.equal(kindOf(22279), 'superseded');
  assert.deepEqual(allSet(1).filter((id) => id === 22279), []);
  assert.equal(historyOf(22279)[0].eventType, 'superseded');
});

test('rule 23 — prod-shaped fixture: every calendar shows today\'s set plus the isolated stays, minus the duplicate', () => {
  assert.deepEqual(allSet(1), [14, ...ISOLATED].sort((a, b) => a - b), 'Granja: the direct stay + the 9 isolated, not 22279');
  assert.deepEqual(allSet(2), [30, 31, 32]);
  const general = ids(calendarModel.listRange({ from: YEAR.from, to: YEAR.to }).stays);
  assert.deepEqual(general, [...allSet(1), ...allSet(2)].sort((a, b) => a - b), 'both calendars agree');
});

test('rule 22 — a stay set aside is absent from the calendar, the lists, the availability and the books; search flags it', { skip: skipWithout(['accounting-export']) }, () => {
  assert.ok(!allSet(1).includes(22279));
  assert.ok(!rm.list({ propertyId: 1 }).some((r) => r.id === 22279));
  assert.equal(rm.validateAvailability(1, day(-200), day(-199), '15:00', '10:00', null), null, 'a free night is free');
  assert.equal(rm.getOccupiedReservations(1, `${Y}-04-01`, `${Y}-04-30`).some((r) => r.id === 22279), false);
  const found = rm.search({ q: 'Camille' });
  assert.equal(found.find((r) => r.id === 22279).superseded, true);
  assert.equal(found.find((r) => r.id === 14).superseded, false);
  db.prepare(`UPDATE reservations SET depositPaid = 1, depositPaidDate = '${Y}-05-10', depositAmount = 100 WHERE id = 22279`).run();
  const accounting = accountingModelFactory.create(db);
  assert.equal(accounting.encaissementsByMonth({ month: 5, year: Y }).filter((e) => e.reservationId === 22279 || e.id === 22279).length, 0, 'the books skip it');
  db.prepare("UPDATE reservations SET kind = 'reservation' WHERE id = 22279").run();
  assert.ok(accounting.encaissementsByMonth({ month: 5, year: Y }).length > 0, 'the same row as a reservation would be booked');
  db.prepare("UPDATE reservations SET kind = 'superseded', depositPaid = 0, depositPaidDate = NULL, depositAmount = 0 WHERE id = 22279").run();
});

test('rule 22 — the fiche of a stay set aside opens with the number of its keeper, and refuses writes', () => {
  const fiche = rm.getByIdWithDetails(22279);
  assert.equal(fiche.kind, 'superseded');
  assert.equal(fiche.supersededByReservationId, 14);
  assert.equal(fiche.supersededByReservationNumber, '202600014');
  assert.equal(rm.getByIdWithDetails(14).supersededByReservationNumber, undefined);
});

test('rule 22-24 — « Rétablir » restores it with an audit entry; 409 when its dates were booked since', () => {
  const taken = restore(22279);
  assert.equal(taken.statusCode, 409, 'reservation 14 still holds the dates');
  assert.equal(taken.body.error, 'Ces dates sont déjà prises.');
  assert.equal(kindOf(22279), 'superseded', 'the stay stays set aside');

  db.prepare('DELETE FROM reservations WHERE id = 14').run();
  const ok = restore(22279);
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  assert.equal(kindOf(22279), 'reservation');
  assert.equal(db.prepare('SELECT supersededByReservationId s FROM reservations WHERE id = 22279').get().s, null);
  const events = historyOf(22279).map((e) => e.eventType);
  assert.deepEqual(events, ['superseded', 'unsuperseded']);
  const fields = JSON.parse(historyOf(22279)[1].changedFields);
  assert.equal(fields.find((f) => f.field === 'actor').toText, 'admin@example.com');
  assert.equal(restore(22279).statusCode, 400, 'a plain reservation is not restorable');
  assert.equal(restore(999999).statusCode, 404);
});

test('rule 22 — the iCal sync never updates, re-imports nor resurrects a stay set aside', async () => {
  const origFetch = global.fetch;
  const feed = (start, end, uid = 'L1') => {
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `UID:${uid}`, `DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`, 'SUMMARY:Jean Dupont', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    global.fetch = async () => ({ ok: true, status: 200, text: async () => ics });
  };
  try {
    const propertyId = Number(db.prepare("INSERT INTO properties (name, defaultCheckIn, defaultCheckOut) VALUES ('Tente', '16:00', '10:00')").run().lastInsertRowid);
    const sourceId = db.prepare("INSERT INTO ical_sources (propertyId, name, url, platformKey, platformLabel, isActive) VALUES (?, 'Greengo', 'http://x.test/f.ics', 'greengo', 'Greengo', 1)").run(propertyId).lastInsertRowid;
    const source = db.prepare('SELECT * FROM ical_sources WHERE id = ?').get(sourceId);
    feed(compact(0), compact(5));
    await propertyIcalModel.syncSourceAndRecord(source);
    const id = db.prepare('SELECT id FROM reservations WHERE propertyId = ?').get(propertyId).id;
    db.prepare("UPDATE reservations SET kind = 'superseded' WHERE id = ?").run(id);
    const dates = () => db.prepare('SELECT startDate, endDate, kind FROM reservations WHERE propertyId = ?').all(propertyId);

    feed(compact(1), compact(7));
    const moved = await propertyIcalModel.syncSourceAndRecord(source);
    assert.equal(moved.updatedCount, 0);
    assert.equal(moved.createdCount, 0);
    assert.deepEqual(dates(), [{ startDate: day(0), endDate: day(5), kind: 'superseded' }], 'untouched, no copy');

    db.prepare('DELETE FROM ical_import_events WHERE reservationId = ?').run(id);
    const lost = await propertyIcalModel.syncSourceAndRecord(source);
    assert.equal(lost.createdCount, 0, 'with the mapping memory lost, the UID still finds the row');
    assert.equal(dates().length, 1);

    feed(compact(26), compact(28), 'OTHER');
    const dropped = await propertyIcalModel.syncSourceAndRecord(source);
    assert.equal(dropped.removedCount, 0, 'leaving the feed raises no cancellation alert');
    assert.equal(kindOf(id), 'superseded');
  } finally {
    global.fetch = origFetch;
  }
});
