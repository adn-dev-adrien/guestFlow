// specs/planning/dashboard-upcoming-events.md rules 3, 5-7 — the bath on the home's « Événements à venir », declared through `ctx.dayEvents`:
// an arrival per outside booking and, once arrived, its departure (specs/planning/dashboard-events-fiche-and-sas.md rule 1), one « Séance » per session placed on a stay, the reception's finance-free
// projection, and nothing when the plugin is off.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');
const registry = require('../../sdk/registry');
const coreServices = require('../../sdk/coreServices');
const { createDayEvents } = require('../dayEvents');
const { farDay } = require('../../../tests/farYearFixture');

const { DAY, NEXT_DAY } = f;
const ahead = (n) => farDay(n);

f.db.prepare("INSERT INTO properties (id, name, maxGuests) VALUES (7790, 'Gîte du bain', 6)").run();
f.db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (7790, 'Léa', 'Session')").run();
const stay = Number(f.db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, adults, kind) VALUES (7790, 7790, '${ahead(-1)}', '${ahead(4)}', 2, 'reservation')`).run().lastInsertRowid);

const window = (extra = {}) => ({ from: DAY, to: ahead(6), reception: false, ...extra });
const collect = (extra) => coreServices.dayEvents(window(extra)).filter((event) => event.pluginId === 'hourly-resources');
const arrive = (id) => f.db.prepare('UPDATE resource_bookings SET arrivedAt = ? WHERE id = ?').run(`${DAY}T08:00:00Z`, id);
const bookingEvents = (events, id) => events.filter((event) => event.key.startsWith(`booking-${id}-`));

test('rule 3 — an arrived outside booking gives two events on its date: an arrival at its start and a departure at its end', () => {
  f.setNow(`${DAY}T09:00:00Z`);
  const id = f.book({ startTime: '10:00', endTime: '11:30', clientName: 'Adam', people: 2 });
  arrive(id);
  const [arrival, departure] = bookingEvents(collect(), id);
  assert.deepEqual([arrival.kind, arrival.time, arrival.date, arrival.done, arrival.place], ['arrival', '10:00', DAY, true, 'Bain fictif']);
  assert.deepEqual([departure.kind, departure.time, departure.date, departure.done, departure.place], ['departure', '11:30', DAY, false, 'Bain fictif']);
  assert.equal(arrival.item.id, id);
  assert.equal(arrival.item.displayName, 'Adam');
  assert.equal(arrival.item.party, '2 pers.');
  assert.ok(arrival.item.cardState, 'the administrator reads the payment state');
  assert.equal(arrival.slotKey, 'bath');
});

test('rule 3 — the window is the one asked for: the 7 days are in, the day after is out', () => {
  f.setNow(`${DAY}T09:00:00Z`);
  const inside = f.book({ date: ahead(6), clientName: 'Dans 6 jours' });
  const outside = f.book({ date: ahead(7), clientName: 'Dans 7 jours' });
  arrive(inside);
  arrive(outside);
  const events = collect();
  assert.equal(bookingEvents(events, inside).length, 2);
  assert.equal(bookingEvents(events, outside).length, 0);
});

test('rule 5 — the arrival is done once its SAS is, the departure once its SAS is', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book({ clientName: 'Arrivé' });
  await f.call('commit', { id, body: {} });
  const [arrival, departure] = bookingEvents(collect(), id);
  assert.equal(arrival.done, true);
  assert.equal(departure.done, false);
  f.db.prepare('UPDATE resource_bookings SET departedAt = ? WHERE id = ?').run(`${DAY}T11:00:00Z`, id);
  const [, left] = bookingEvents(collect(), id);
  assert.equal(left.done, true);
});

test('rule 3 — a session running past midnight departs on the next day, and one started the day before the window departs inside it', () => {
  f.setNow(`${DAY}T09:00:00Z`);
  // The writer refuses an end before the start; such a row only comes from older data, read as departureSas.endPassed reads it.
  const pastMidnight = (date, start, end, clientName) => {
    const id = f.book({ date, startTime: '10:00', endTime: '11:00', clientName });
    f.db.prepare('UPDATE resource_bookings SET startTime = ?, endTime = ? WHERE id = ?').run(start, end, id);
    arrive(id);
    return id;
  };
  const late = pastMidnight(ahead(2), '22:00', '00:30', 'Minuit');
  const [arrival, departure] = bookingEvents(collect(), late);
  assert.deepEqual([arrival.date, arrival.time], [ahead(2), '22:00']);
  assert.deepEqual([departure.date, departure.time], [ahead(3), '00:30']);
  const eve = pastMidnight(ahead(-1), '23:00', '01:00', 'Veille');
  const events = bookingEvents(collect(), eve);
  assert.deepEqual(events.map((e) => [e.kind, e.date]), [['departure', DAY]], 'only the departure falls in the window');
});

test('rule 3 — a booking marked absent gives no event', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book({ clientName: 'Absent' });
  await f.call('noShow', { id });
  assert.equal(bookingEvents(collect(), id).length, 0);
});

test('rule 3 — a session placed on a stay gives one « Séance » event at its start, labelled with the stay\'s property', () => {
  const resourceId = f.newResource();
  f.db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, sessions) VALUES (?, ?, 1, ?)').run(stay, resourceId, JSON.stringify([
    { date: ahead(1), start: '18:00', end: '19:30', done: false },
    { date: ahead(2), start: '09:00', end: '10:00', done: true },
    { date: ahead(9), start: '09:00', end: '10:00', done: false },
  ]));
  const sessions = collect().filter((event) => event.kind === 'session' && event.item.reservationId === stay);
  assert.deepEqual(sessions.map((event) => [event.date, event.time, event.place, event.done]), [[ahead(1), '18:00', 'Gîte du bain', false], [ahead(2), '09:00', 'Gîte du bain', true]]);
  assert.equal(sessions[0].item.displayName, 'Léa Session');
  assert.equal(sessions[0].item.resourceName, 'Bain fictif');
  assert.equal(new Set(sessions.map((event) => event.key)).size, 2, 'each session has its own key');
});

test('rule 7 — the reception\'s events carry no payment state and the lock of the SAS; the administrator\'s carry none of the lock', () => {
  f.setNow(`${DAY}T09:00:00Z`);
  const id = f.book({ startTime: '12:00', endTime: '13:00', clientName: 'Porte', clientPhone: '0600000000' });
  arrive(id);
  const reception = bookingEvents(collect({ reception: true }), id);
  assert.equal(reception.length, 2);
  reception.forEach((event) => {
    ['cardState', 'paid', 'totalPrice', 'resourcePrice', 'clientPhone', 'notes'].forEach((field) => assert.ok(!(field in event.item), `${field} must not reach the reception`));
    assert.ok('arrivalSasLock' in event.item);
    assert.ok('departureSasLock' in event.item);
  });
  const admin = bookingEvents(collect(), id);
  assert.ok(!('arrivalSasLock' in admin[0].item));
  assert.ok('cardState' in admin[0].item);
});

test('rule 7 — the reception\'s lock is the stay SAS\'s window, judged on the clock it is given', () => {
  f.setNow(`${DAY}T09:00:00Z`);
  const id = f.book({ startTime: '14:00', endTime: '15:00', clientName: 'Horloge' });
  const source = createDayEvents({ bookings: () => f.bookings, planningCards: () => ({ cardsInRange: () => ({}) }) });
  const later = source.list({ from: DAY, to: NEXT_DAY, reception: true }, new Date(`${NEXT_DAY}T10:00:00Z`)).find((event) => event.key === `booking-${id}-arrival`);
  assert.equal(later.item.arrivalSasLock, 'past');
});

test('rule 6 — with the plugin off the bath brings no event, no error', () => {
  f.setNow(`${DAY}T09:00:00Z`);
  f.book({ clientName: 'Fantôme' });
  assert.ok(collect().length > 0);
  registry.configure({ isActive: () => false, allows: () => true });
  try {
    assert.deepEqual(coreServices.dayEvents(window()), []);
  } finally {
    registry.configure({ isActive: () => true, allows: () => true });
  }
});
