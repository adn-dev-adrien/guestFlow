// specs/resources/resource-hourly-scheduling.md rule 21 (loop Dec2 hourly-resources-b2) — the fiche payload flags, per resource line, the stored sessions the planning would not put on its
// grid (`sessionPlacements`: « chained » or « offGrid », keyed `date|start|end`), so the picker can show a stored session with its own hours. On-grid sessions carry no flag.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row } = require('./guestArrivalTimeFixture');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const sessionPlacement = require('../domains/reservations/utils/sessionPlacement');
const reservationsModel = require('../domains/reservations/models/reservationsModel');
const { liveHourlyResources } = require('./hourlyResourcesFixture');
const { skipWithout } = require('../plugins/sdk/testing');

seed();
liveHourlyResources();

// date-literal-ok: pure placement judgement, compared with nothing but its own sessions
const settings = { openTime: '08:00', closeTime: '23:00', slotDuration: 60, minimumUsageMinutes: 60, turnoverMinutes: 15 };

test('rule 21 — placementOf tells grid, chained and misplaced', () => {
  const at = (start, end) => ({ date: '2027-01-16', start, end }); // date-literal-ok: compared with nothing but its own sessions
  assert.equal(sessionPlacement.placementOf(at('16:00', '17:00'), settings, []), 'grid');
  assert.equal(sessionPlacement.placementOf(at('17:15', '18:15'), settings, [{ start: '16:00', end: '17:00' }]), 'chained');
  assert.equal(sessionPlacement.placementOf(at('17:15', '18:15'), settings, []), 'misplaced');
  assert.equal(sessionPlacement.placementOf(at('22:00', '23:30'), settings, []), 'misplaced');
});

test('rule 21 — offGridPlacements flags only the sessions off the grid, keyed date|start|end', () => {
  // date-literal-ok: pure placement judgement, compared with nothing
  const list = [{ date: '2027-01-16', start: '16:00', end: '17:00' }, { date: '2027-01-16', start: '17:15', end: '18:15' }, { date: '2027-01-17', start: '10:30', end: '11:30' }]; // date-literal-ok: compared with nothing but its own sessions
  assert.deepEqual(sessionPlacement.offGridPlacements(list, settings), { '2027-01-16|17:15|18:15': 'chained', '2027-01-17|10:30|11:30': 'offGrid' }); // date-literal-ok: compared with nothing but its own sessions
});

test('rule 21 — the fiche payload carries the flag of a stored chained session and of one left off the grid by a step change', { skip: skipWithout(['hourly-resources']) }, () => {
  const bathId = Number(db.prepare("INSERT INTO resources (name, price, priceType, quantity, openTime, closeTime, slotDuration, turnoverMinutes, showsPlanningCard, minimumUsageMinutes) VALUES ('Bain flags', 30, 'per_hour', 1, '08:00', '23:00', 60, 15, 1, 60)").run().lastInsertRowid);
  const id = stay({ propertyId: 9701 });
  const day = addDaysToIsoDate(row(id).startDate, 1);
  const sessions = [{ date: day, start: '16:00', end: '17:00' }, { date: day, start: '17:15', end: '18:15' }, { date: day, start: '20:30', end: '21:30' }];
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, sessions) VALUES (?, ?, 3, ?)').run(id, bathId, JSON.stringify(sessions));
  const line = reservationsModel.getByIdWithDetails(id).resources.find((r) => r.resourceId === bathId);
  assert.deepEqual(line.sessionPlacements, { [`${day}|17:15|18:15`]: 'chained', [`${day}|20:30|21:30`]: 'offGrid' });
});

// Reading 2026-12-09 (loop Dec2 round 2, hourly-resources-c3) — « chained » to ANY use: the stay's other lines of the resource and its linked outside bookings count, as the save counts them.
test('rule 21 — a first-line session chained to a session of a later line of the same stay reads chained', { skip: skipWithout(['hourly-resources']) }, () => {
  const bathId = Number(db.prepare("INSERT INTO resources (name, price, priceType, quantity, openTime, closeTime, slotDuration, turnoverMinutes, showsPlanningCard, minimumUsageMinutes) VALUES ('Bain two lines', 30, 'per_hour', 1, '08:00', '23:00', 60, 15, 1, 60)").run().lastInsertRowid);
  const id = stay({ propertyId: 9702 });
  const day = addDaysToIsoDate(row(id).startDate, 1);
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, sessions) VALUES (?, ?, 1, ?)').run(id, bathId, JSON.stringify([{ date: day, start: '17:15', end: '18:15' }]));
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, sessions) VALUES (?, ?, 1, ?)').run(id, bathId, JSON.stringify([{ date: day, start: '16:00', end: '17:00' }]));
  const first = reservationsModel.getByIdWithDetails(id).resources.filter((r) => r.resourceId === bathId).find((l) => !l.laterLine);
  assert.deepEqual(first.sessionPlacements, { [`${day}|17:15|18:15`]: 'chained' });
});

test('rule 21 — a session chained to an outside booking linked to the same stay reads chained', { skip: skipWithout(['hourly-resources']) }, () => {
  const bathId = Number(db.prepare("INSERT INTO resources (name, price, priceType, quantity, openTime, closeTime, slotDuration, turnoverMinutes, showsPlanningCard, minimumUsageMinutes) VALUES ('Bain linked', 30, 'per_hour', 1, '08:00', '23:00', 60, 15, 1, 60)").run().lastInsertRowid);
  db.exec('CREATE TABLE IF NOT EXISTS resource_bookings (id INTEGER PRIMARY KEY AUTOINCREMENT, resourceId INTEGER, reservationId INTEGER, date TEXT, startTime TEXT, endTime TEXT, clientName TEXT)');
  const id = stay({ propertyId: 9703 });
  const day = addDaysToIsoDate(row(id).startDate, 1);
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, sessions) VALUES (?, ?, 1, ?)').run(id, bathId, JSON.stringify([{ date: day, start: '17:15', end: '18:15' }]));
  db.prepare("INSERT INTO resource_bookings (resourceId, reservationId, date, startTime, endTime, clientName) VALUES (?, ?, ?, '16:00', '17:00', 'X')").run(bathId, id, day);
  const line = reservationsModel.getByIdWithDetails(id).resources.find((r) => r.resourceId === bathId);
  assert.deepEqual(line.sessionPlacements, { [`${day}|17:15|18:15`]: 'chained' });
});
