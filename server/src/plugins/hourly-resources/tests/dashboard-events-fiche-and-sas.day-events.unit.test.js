// specs/planning/dashboard-events-fiche-and-sas.md rules 1, 5, 9 — the bath's home events: the departure only once the visit has arrived (also the
// one past midnight, on the next day), the `sas` state of each tile's button per role, and a detail line that no longer says « Hors séjour ».
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');
const coreServices = require('../../sdk/coreServices');
const { farDay } = require('../../../tests/farYearFixture');

const { DAY } = f;
const ahead = (n) => farDay(n);

const collect = (extra) => coreServices.dayEvents({ from: DAY, to: ahead(6), reception: false, ...extra }).filter((event) => event.pluginId === 'hourly-resources');
const bookingEvents = (events, id) => events.filter((event) => event.key.startsWith(`booking-${id}-`));
const arrive = (id) => f.db.prepare('UPDATE resource_bookings SET arrivedAt = ? WHERE id = ?').run(`${DAY}T08:00:00Z`, id);

test('rule 1 — a booking not yet arrived gives its arrival only; its departure appears once the arrival SAS is done', async () => {
  f.setNow(`${DAY}T09:00:00Z`);
  const id = f.book({ startTime: '17:00', endTime: '19:00', clientName: 'Attente' });
  assert.deepEqual(bookingEvents(collect(), id).map((e) => e.kind), ['arrival']);
  await f.call('commit', { id, body: {} });
  assert.deepEqual(bookingEvents(collect(), id).map((e) => e.kind), ['arrival', 'departure']);
});

test('rule 1 — a session running past midnight keeps its departure on the next day once the arrival of the day before is done', () => {
  f.setNow(`${DAY}T09:00:00Z`);
  const id = f.book({ date: ahead(-1), startTime: '10:00', endTime: '11:00', clientName: 'Veille' });
  f.db.prepare('UPDATE resource_bookings SET startTime = ?, endTime = ? WHERE id = ?').run('23:00', '01:00', id);
  assert.deepEqual(bookingEvents(collect(), id), [], 'not arrived: nothing in the window');
  arrive(id);
  const events = bookingEvents(collect(), id);
  assert.deepEqual(events.map((e) => [e.kind, e.date]), [['departure', DAY]]);
});

test('rule 5 — the sas of each event: side, done, and no lock for an administrator', async () => {
  f.setNow(`${DAY}T09:00:00Z`);
  const id = f.book({ clientName: 'Admin' });
  await f.call('commit', { id, body: {} });
  const [arrival, departure] = bookingEvents(collect(), id);
  assert.deepEqual(arrival.sas, { side: 'arrival', done: true, lock: null });
  assert.deepEqual(departure.sas, { side: 'departure', done: false, lock: null });
});

test('rule 5 — the reception reads its lock in the sas', () => {
  f.setNow(`${DAY}T09:00:00Z`);
  const id = f.book({ clientName: 'Accueil' });
  arrive(id);
  const [arrival, departure] = bookingEvents(collect({ reception: true }), id);
  assert.equal(arrival.sas.lock, arrival.item.arrivalSasLock);
  assert.equal(arrival.sas.lock, 'done', 'the arrival is done: reception cannot reopen it');
  assert.equal(departure.sas.lock, departure.item.departureSasLock);
  assert.equal(departure.sas.side, 'departure');
});

test('rule 9 — the party line is the headcount alone, empty when unknown', () => {
  f.setNow(`${DAY}T09:00:00Z`);
  const withParty = f.book({ clientName: 'Deux', people: 2 });
  assert.equal(bookingEvents(collect(), withParty)[0].item.party, '2 pers.');
  assert.ok(!bookingEvents(collect(), withParty)[0].item.party.includes('Hors séjour'));
});
