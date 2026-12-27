// specs/pricing/hourly-absences.md rules 7-11, 15, 16 — the absences on the offer (website, gift vouchers, « Mon bain »), one more hour, the guest app's
// scheduler, and what is already booked; the operator's calls are unaffected. Every date is the suite's own.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createSessionAccess } = require('../sessionAccess');
const { createScheduler } = require('../scheduler');
const { createAbsenceImpact } = require('../absenceImpactModel');
const { seed } = require('./hourlySchedulingFixture');
const { insertRow } = require('../../../tests/testDb');

const bath = fx.newResource({ openTime: '10:00', closeTime: '22:00', heatUpMinutes: 0 });
const absent = (database, from, to, day = fx.DAY) => {
  database.prepare('DELETE FROM operator_absences').run();
  database.prepare('INSERT INTO operator_absences (startAt, endAt) VALUES (?, ?)').run(`${day}T${from}`, `${day}T${to}`);
};
const clear = (database) => database.prepare('DELETE FROM operator_absences').run();
const offered = (extra = {}) => fx.offer.freeSlots({
  resourceId: bath, from: fx.DAY, to: fx.DAY, minutes: 60, now: fx.NOW, ...extra,
}).days.flatMap((day) => day.slots);
const startsOf = (slots) => slots.filter((slot) => !slot.taken).map((slot) => slot.start);

test('rules 5, 7, 9 — the offer: a customer does not get the absent slots, listed as taken; the operator gets them all', () => {
  absent(fx.db, '14:00', '16:00');
  const customer = offered({ customerChannel: true });
  assert.equal(startsOf(customer).includes('14:00'), false);
  assert.equal(startsOf(customer).includes('13:00'), true);
  assert.equal(startsOf(customer).includes('16:00'), true);
  assert.ok(startsOf(offered()).includes('14:00'));
  const listed = offered({ customerChannel: true, includeTaken: true }).find((slot) => slot.start === '14:00');
  assert.equal(listed.taken, true);
  assert.equal(JSON.stringify(listed).includes('absent'), false);
  clear(fx.db);
});

test('rule 8 — another day stays on sale', () => {
  absent(fx.db, '14:00', '16:00', '2026-11-20'); // date-literal-ok: another day of the suite's own clock
  assert.ok(startsOf(offered({ customerChannel: true })).includes('14:00'));
  clear(fx.db);
});

test('rules 9, 11 — hold and booking refuse as a taken slot, a booking at payment and the buyer’s own hold go through', () => {
  const block = { resourceId: bath, date: fx.DAY, start: '14:00', end: '15:00' };
  const hold = (extra = {}) => fx.offer.hold({ ...block, ref: 'absence-hold', now: fx.NOW, customerChannel: true, ...extra });
  assert.equal(hold().ok, true, 'held before the absence is entered');
  absent(fx.db, '14:00', '16:00');
  assert.equal(hold().ok, true, 'the buyer’s own hold');
  const other = hold({ ref: 'someone-else', start: '15:00', end: '16:00' });
  assert.deepEqual([other.ok, other.code], [false, 'SLOT_TAKEN']);
  assert.doesNotMatch(other.message, /absen/i);
  const book = (extra = {}) => fx.offer.bookOutside({
    resourceId: bath, date: fx.DAY, start: '15:00', end: '16:00', customer: { name: 'Zoé Client', email: 'zoe@example.test', phone: '0612345678' },
    fulfilments: [], lines: [], tenders: [], channel: 'site', customerChannel: true, now: fx.NOW, ...extra,
  });
  assert.equal(book().code, 'SLOT_TAKEN');
  assert.notEqual(book({ atPayment: true }).code, 'SLOT_TAKEN', 'a payment under way is not refused');
  fx.offer.release('absence-hold');
  clear(fx.db);
});

test('rule 15 — a closure of every lodging blocks the offer for a customer only; a lodging’s own does not', () => {
  const close = (propertyId) => insertRow(fx.db, 'establishment_closures', { propertyId, label: 'Congés', startDate: fx.DAY, endDate: '2026-11-17' }); // date-literal-ok: the day after
  const lodging = insertRow(fx.db, 'properties', { name: 'Gîte' });
  const one = close(lodging);
  assert.ok(startsOf(offered({ customerChannel: true })).length > 0);
  const all = close(null);
  assert.deepEqual(startsOf(offered({ customerChannel: true })), []);
  assert.ok(startsOf(offered()).length > 0);
  fx.db.prepare('DELETE FROM establishment_closures WHERE id IN (?, ?)').run(one, all);
});

test('rule 7 — one more hour is refused when it runs into an absence, as if taken; an hour already paid for is not', () => {
  const access = createSessionAccess({
    db: fx.db, offer: fx.offer, bookings: () => fx.bookings, visits: () => fx.visits,
  });
  const room = fx.newResource({ hourlyEveningStart: '20:00' });
  const made = fx.bookCovered({
    resourceId: room, start: '14:00', minutes: 60, ref: 'ABS-1', card: false,
  });
  assert.equal(made.answer.ok, true, JSON.stringify(made.answer));
  const id = made.answer.bookingId;
  const at = new Date(`${fx.DAY}T13:30:00Z`); // 14:30 in Paris
  absent(fx.db, '15:00', '16:00');
  assert.equal(access.extendQuote({ bookingId: id, now: at }).code, 'NEXT_HOUR_TAKEN');
  assert.equal(access.extend({ bookingId: id, now: at }).code, 'NEXT_HOUR_TAKEN');
  assert.equal(access.extendQuote({ bookingId: id, atPayment: true, now: at }).ok, true);
  clear(fx.db);
});

test('rules 7, 10 — the guest app’s scheduler: a customer’s choice and a move are refused « absent », the operator’s call is not', () => {
  const ctx = seed({ hoursSold: 3, sessions: [], resource: { openTime: '08:00', closeTime: '22:00', heatUpMinutes: 180 } });
  const scheduler = createScheduler(ctx.db);
  const stay = { id: 500, ...ctx.reservation };
  const at = new Date('2026-09-12T06:00:00+02:00'); // date-literal-ok: the suite's own clock
  const day = '2026-09-12'; // date-literal-ok: the suite's own clock
  absent(ctx.db, '10:00', '12:00', day);
  const ask = (start, end, extra = {}) => scheduler.validateSessions({
    resourceId: ctx.resourceId, propertyId: 1, stay, now: at, heatFrom: at, sessions: [{ date: day, start, end }], ...extra,
  });
  const reason = (verdict) => verdict.results[0].reason;
  assert.equal(reason(ask('11:00', '12:00', { customerChannel: true })), 'absent');
  assert.equal(reason(ask('13:00', '14:00', { customerChannel: true })), 'absent', 'lit at 10:00, during the absence');
  assert.equal(ask('15:00', '16:00', { customerChannel: true }).ok, true);
  assert.equal(ask('11:00', '12:00').ok, true, 'the arrival SAS');
  assert.equal(reason(ask('11:00', '12:00', { honourAbsences: true })), 'absent');
  assert.equal(ask('13:00', '14:00', { honourAbsences: true, alreadyHeating: true }).ok, true, 'already lit: the overlap alone');
  const states = (extra) => scheduler.slotsForStay({
    resourceId: ctx.resourceId, propertyId: 1, stay, now: at, heatFrom: at, ...extra,
  }).days.find((d) => d.date === day).slots;
  assert.equal(states({ customerChannel: true }).find((s) => s.start === '11:00').state, 'absent');
  assert.notEqual(states({}).find((s) => s.start === '11:00').state, 'absent');
});

test('rule 16 — what is already booked: the outside booking and the stay session rules 5-6 would refuse, each with its guest and link', () => {
  const room = fx.newResource({ openTime: '10:00', closeTime: '22:00', heatUpMinutes: 180 });
  const made = fx.bookCovered({
    resourceId: room, start: '17:00', minutes: 60, ref: 'ABS-2', card: false,
  });
  const lodging = insertRow(fx.db, 'properties', { name: 'Lodge' });
  const stayId = insertRow(fx.db, 'reservations', {
    propertyId: lodging, clientId: fx.newClient({ firstName: 'Ana', lastName: 'Sejour', email: 'ana@example.test' }), startDate: '2026-11-15', endDate: '2026-11-18', kind: 'reservation', // date-literal-ok: the suite's own clock
  });
  insertRow(fx.db, 'reservation_resources', {
    reservationId: stayId, resourceId: room, quantity: 1, unitPrice: 30, billedUnits: 2, priceType: 'per_hour', totalPrice: 60,
    sessions: JSON.stringify([{ date: fx.DAY, start: '11:00', end: '12:00' }, { date: fx.DAY, start: '13:00', end: '14:00' }]),
  });
  const impact = createAbsenceImpact(fx.db);
  const range = { startAt: `${fx.DAY}T13:30`, endAt: `${fx.DAY}T15:00` };
  const found = impact.impactOf(range).sessions.filter((s) => s.key.startsWith(`${room}-`));
  // 11:00 is over before; 13:00 overlaps; 17:00 is lit at 14:00, during the absence.
  assert.equal(found.length, 2, JSON.stringify(found));
  assert.match(found[0].label, /13 h · Ana Sejour$/);
  assert.equal(found[0].url, `/reservations/${stayId}`);
  assert.match(found[1].label, /17 h · Léa Martin$/);
  assert.equal(found[1].url, `/passages/${made.answer.bookingId}`);
  assert.deepEqual(impact.impactOf({ startAt: '2026-12-01T10:00', endAt: '2026-12-01T12:00' }).sessions, []); // date-literal-ok: nothing booked then
});
