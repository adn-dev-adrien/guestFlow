// specs/guest-app/guest-app-demo-mode.md rule 30 — `extendQuote({ session })` judges a fictitious session (the demo of « Mon bain ») on the real planning and the real
// closing hour, prices it like a booking with the same hours, and has no booking to exclude or to write.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createSessionAccess } = require('../sessionAccess');

const access = createSessionAccess({
  db: fx.db, offer: fx.offer, bookings: () => fx.bookings, visits: () => fx.visits,
});
const at = (clock) => new Date(`${fx.DAY}T${String(Number(clock.slice(0, 2)) - 1).padStart(2, '0')}${clock.slice(2)}:00Z`);
const book = (bath, start, minutes, ref) => {
  const made = fx.bookCovered({
    resourceId: bath, start, minutes, ref, card: false,
  });
  assert.equal(made.answer.ok, true, JSON.stringify(made.answer));
  return made.answer.bookingId;
};
const fictitious = (resourceId, start, end) => ({
  resourceId, date: fx.DAY, start, end,
});

test('rule 30: a fictitious session is priced like a booking with the same hours, and nothing is written', () => {
  const room = fx.newResource({ hourlyEveningStart: '20:00' });
  const id = book(room, '10:00', 120, 'DEMO-1');
  const real = access.extendQuote({ bookingId: id, now: at('10:30') });
  const demo = access.extendQuote({ session: fictitious(room, '10:00', '12:00'), now: at('10:30') });
  assert.deepEqual([demo.ok, demo.endTime, demo.minutes, demo.totalCents, demo.vatRate], [real.ok, real.endTime, real.minutes, real.totalCents, real.vatRate]);
  assert.equal(fx.db.prepare('SELECT endTime FROM resource_bookings WHERE id = ?').get(id).endTime, '12:00');
  assert.equal(fx.db.prepare('SELECT COUNT(*) AS n FROM resource_bookings WHERE resourceId = ?').get(room).n, 1, 'no booking row appears');
});

test('rule 30: a real booking on the next hour refuses it, and a fictitious session excludes none — not even one at its own hours', () => {
  const room = fx.newResource({ hourlyEveningStart: '20:00' });
  book(room, '12:00', 60, 'DEMO-2');
  assert.equal(access.extendQuote({ session: fictitious(room, '10:00', '12:00'), now: at('10:30') }).code, 'NEXT_HOUR_TAKEN');
  book(room, '14:00', 120, 'DEMO-3');
  assert.equal(access.extendQuote({ session: fictitious(room, '14:00', '16:00'), now: at('14:10') }).ok, true, 'a booking at the same hours does not block the hour after it');
  assert.equal(access.extendQuote({ session: fictitious(room, '13:00', '14:00'), now: at('13:10') }).code, 'NEXT_HOUR_TAKEN', 'the hour after is that real booking');
});

test('rule 30: with a turnover, a real session at the same hours does not block the hour after, a real one starting within the turnover does', () => {
  const room = fx.newResource({ hourlyEveningStart: '20:00', turnoverMinutes: 30 });
  book(room, '14:00', 120, 'DEMO-T1');
  assert.equal(access.extendQuote({ session: fictitious(room, '14:00', '16:00'), now: at('14:10') }).ok, true, 'a real session ending at the fictitious end leaves the hour after free');
  const other = fx.newResource({ hourlyEveningStart: '20:00', turnoverMinutes: 45 });
  book(other, '17:00', 60, 'DEMO-T2');
  assert.equal(access.extendQuote({ session: fictitious(other, '13:30', '15:30'), now: at('13:40') }).code, 'NEXT_HOUR_TAKEN', 'a real session starting within the turnover after the new end takes it');
});

test('rule 30: the closing hour, the 15-minute rule and the end of the session are the real ones', () => {
  const room = fx.newResource({ hourlyEveningStart: '20:00' });
  const late = fictitious(room, '23:00', '24:00');
  assert.equal(access.extendQuote({ session: late, now: at('23:10') }).code, 'CLOSED');
  const day = fictitious(room, '16:00', '17:00');
  assert.equal(access.extendQuote({ session: day, now: at('16:45') }).ok, true);
  assert.equal(access.extendQuote({ session: day, now: at('16:46') }).code, 'TOO_LATE');
  assert.equal(access.extendQuote({ session: day, now: at('17:00') }).code, 'ENDED');
});
