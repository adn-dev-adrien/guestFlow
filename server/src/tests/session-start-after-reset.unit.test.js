// specs/resources/session-start-after-reset.md rules 1-10 — a session can start right after another use's reset, or end one reset before the next use, on every channel:
// the offer lists both starts, the quote prices them as the stored booking is priced, the commit accepts them (and the buyer's own hold), and nothing else off the grid.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('../plugins/hourly-resources/tests/outsideBookingFixture');
const { buildDays } = require('../plugins/hourly-resources/availability');
const { priceBookingLines } = require('../plugins/hourly-resources/bookingPricing');
const { quoteSession } = require('../plugins/hourly-resources/sessionQuote');

const DAY = fx.DAY;
const NEXT = '2026-11-17'; // date-literal-ok: the suite runs on its own clock, never the real today
// Open 11:00-22:00 (60-min step), evening from 20:00, 15-min reset: the bath of the spec.
const bath = fx.newResource({
  openTime: '11:00', closeTime: '22:00', hourlyEveningStart: '20:00', turnoverMinutes: 15,
});
const book = (date, startTime, endTime, resourceId = bath) => Number(fx.db.prepare(
  'INSERT INTO resource_bookings (resourceId, date, startTime, endTime, clientName) VALUES (?, ?, ?, ?, ?)',
).run(resourceId, date, startTime, endTime, 'Voisin').lastInsertRowid);
const cancel = (id) => fx.db.prepare('DELETE FROM resource_bookings WHERE id = ?').run(id);
const clear = () => {
  fx.db.prepare('DELETE FROM resource_bookings').run();
  fx.db.prepare('DELETE FROM resource_booking_holds').run();
};
const setReset = (minutes) => fx.db.prepare('UPDATE resources SET turnoverMinutes = ? WHERE id = ?').run(minutes, bath);
const slots = (minutes, { date = DAY, includeTaken = false } = {}) => {
  const answer = fx.offer.freeSlots({
    resourceId: bath, from: date, to: date, minutes, includeTaken, now: fx.NOW,
  });
  return answer.days.flatMap((day) => day.slots);
};
const starts = (minutes, options) => slots(minutes, options).filter((s) => !s.taken).map((s) => s.start);
const hold = (start, end, ref) => fx.offer.hold({
  resourceId: bath, date: DAY, start, end, ref, now: fx.NOW,
});
const priceOf = (resource, date, startTime, endTime) => Math.round(priceBookingLines({
  resource, startTime, endTime, external: true, date,
}).total * 100);

test('rule 1 — after a 14:00-16:00 booking (reset 15), 16:15 sits between 12:00 and 17:00 for 60 and 120 min', () => {
  clear();
  book(DAY, '14:00', '16:00');
  for (const minutes of [60, 120]) {
    const listed = starts(minutes);
    assert.ok(listed.includes('16:15'), `${minutes} min: ${listed}`);
    assert.equal(listed[listed.indexOf('16:15') + 1], '17:00');
    assert.ok(['13:00', '14:00', '15:00', '16:00'].every((taken) => !listed.includes(taken)), 'the reset keeps the hours around the booking closed');
  }
});

test('rule 2 — the reset is read at each request: 20 min moves it, 0 min shows no duplicate', () => {
  clear();
  book(DAY, '14:00', '16:00');
  setReset(20);
  assert.ok(starts(60).includes('16:20') && !starts(60).includes('16:15'));
  assert.ok(starts(60).includes('12:40'), 'and the before start follows: 14:00 - 20 - 60');
  setReset(0);
  assert.ok(!starts(60).some((s) => s === '16:15' || s === '16:20'));
  assert.equal(starts(60).filter((s) => s === '16:00').length, 1);
  clear();
  book(DAY, '14:00', '15:30');
  assert.ok(starts(60).includes('15:30'), 'off the grid with no reset: the previous end itself');
  setReset(15);
});

test('rule 3 — before a 14:00 use the start is 12:45 for 60 min and 11:45 for 120 min; a stay picker offers 12:45 flagged chained', () => {
  clear();
  book(DAY, '14:00', '15:00');
  assert.ok(starts(60).includes('12:45'));
  assert.ok(starts(120).includes('11:45'));
  assert.ok(!starts(120).includes('12:45'), '12:45 + 120 min would collide with the use');
  const resource = fx.db.prepare('SELECT * FROM resources WHERE id = ?').get(bath);
  const days = buildDays({
    resource, stayDates: [DAY], occupancy: [{ date: DAY, start: '14:00', end: '15:00' }], notBefore: 0,
  });
  const slot = days[0].slots.find((s) => s.start === '12:45');
  assert.equal(slot.state, 'free');
  assert.equal(slot.chained, true);
  assert.ok(days[0].slots.every((s) => !('afterReset' in s)));
});

test('rule 4 — a chained start that cannot hold 120 min is absent, even with includeTaken', () => {
  clear();
  book(DAY, '19:15', '20:15');
  // 20:30 + 120 min would end at 22:30, after closing.
  assert.ok(starts(60).includes('20:30'));
  const listed = slots(120, { includeTaken: true });
  assert.ok(!listed.some((s) => s.start === '20:30'));
  assert.ok(listed.filter((s) => s.taken).every((s) => s.start.endsWith(':00')), 'a taken slot is a grid start only');
});

test('rule 5 — chaining both ways, a gap holding one session offers both ends and a shorter gap neither', () => {
  clear();
  book(DAY, '14:00', '16:00');
  book(DAY, '16:15', '17:15');
  assert.ok(starts(60).includes('17:30'));
  clear();
  book(DAY, '14:00', '15:00');
  book(DAY, '12:45', '13:45');
  assert.ok(starts(60).includes('11:30'), 'before 12:45 - 15 - 60');
  clear();
  book(DAY, '14:00', '16:00');
  book(DAY, '18:30', '20:00');
  assert.ok(starts(60).includes('16:15') && starts(60).includes('17:15'), 'the gap holds exactly one session: both ends');
  clear();
  book(DAY, '14:00', '16:00');
  book(DAY, '17:15', '20:00');
  assert.ok(!starts(60).includes('16:15') && !starts(60).includes('16:00') && !starts(60).includes('15:15'), 'a gap too short for a session offers neither end');
});

test('rule 6 — the quote of an off-grid start is the stored booking\'s price, cut where the price changes', () => {
  clear();
  const resource = fx.db.prepare('SELECT * FROM resources WHERE id = ?').get(bath);
  const session = (start, minutes = 60, band = 'day') => quoteSession({ id: bath, resource, vatClass: 'resources' }, {
    band, start, minutes, date: DAY,
  });
  assert.equal(session('16:15').line.totalCents, 5000, 'day rate');
  assert.equal(session('19:15').line.totalCents, Math.round((50 * 45 / 60 + 70 * 15 / 60) * 100), '45 min at the day rate, 15 min at the evening rate');
  for (const [start, end] of [['16:15', '17:15'], ['19:15', '20:15'], ['12:45', '13:45'], ['19:15', '21:15']]) {
    const minutes = (Number(end.slice(0, 2)) * 60 + Number(end.slice(3))) - (Number(start.slice(0, 2)) * 60 + Number(start.slice(3)));
    assert.equal(session(start, minutes).line.totalCents, priceOf(resource, DAY, start, end), `${start}-${end}`);
  }
  assert.equal(session('16:00').line.totalCents, priceOf(resource, DAY, '16:00', '17:00'), 'a grid start is priced as before');
  book(DAY, '18:00', '19:00');
  const quoted = fx.offer.quote({
    resourceId: bath, date: DAY, start: '19:15', coveredBand: 'day', coveredMinutes: 60, coveredPeriod: null, now: fx.NOW,
  });
  assert.equal(quoted.session.totalCents, priceOf(resource, DAY, '19:15', '20:15'));
});

test('rule 6 — a voucher slot at 19:15 carries the evening supplement of the day session it covers', () => {
  clear();
  book(DAY, '17:00', '19:00');
  const quoted = fx.offer.quote({
    resourceId: bath, date: DAY, start: '19:15', coveredBand: 'day', coveredMinutes: 60, now: fx.NOW,
  });
  assert.equal(quoted.ok, true);
  assert.equal(quoted.session.supplementCents, Math.round((70 - 50) * 15 / 60 * 100), '15 min at the evening rate instead of the day rate');
});

test('rule 7 — 16:10 is refused at quote and hold, a 90-min block on a 60-min step too, a before block is accepted at commit', () => {
  clear();
  book(DAY, '14:00', '16:00');
  const quoteAt = (start, minutes = 60) => fx.offer.quote({
    resourceId: bath, date: DAY, start, coveredBand: 'day', coveredMinutes: minutes, coveredPeriod: null, now: fx.NOW,
  });
  assert.equal(quoteAt('16:10').code, 'SESSION_OFF_GRID');
  assert.equal(quoteAt('16:15').ok, true);
  assert.equal(hold('16:10', '17:10', 'r7-a').code, 'SLOT_UNAVAILABLE');
  assert.equal(hold('16:15', '17:30', 'r7-b').code, 'SLOT_UNAVAILABLE', '75 min is not a multiple of the step');
  assert.equal(hold('16:15', '17:15', 'r7-c').ok, true);
  fx.offer.release('r7-c');
  assert.equal(hold('12:45', '13:45', 'r7-d').ok, true, 'ends one reset before the 14:00 use');
  fx.offer.release('r7-d');
});

const bookWithHold = (start, end, holdRef) => {
  const quote = fx.offer.quote({
    resourceId: bath, date: DAY, start, coveredBand: 'day', coveredMinutes: 60, coveredPeriod: null, excludeHoldRef: 'r8', now: fx.NOW,
  });
  return fx.offer.bookOutside({
    resourceId: bath,
    date: DAY,
    start,
    end,
    customer: { name: 'Léa Martin', email: 'lea@example.test', phone: '0612345678' },
    fulfilments: [{ role: 'session', ...quote.session.line }],
    tenders: [{ method: 'card', amountCents: quote.session.totalCents, source: 'payment-link:1' }],
    holdRef,
    channel: 'mon-bain',
    atPayment: true,
    now: fx.NOW,
  });
};

test('rule 8 — the visitor keeps the held 16:15 when the booking it followed is cancelled; without the hold the block is refused', () => {
  clear();
  const first = book(DAY, '14:00', '16:00');
  assert.equal(hold('16:15', '17:15', 'r8').ok, true);
  cancel(first);
  const refused = bookWithHold('16:15', '17:15', null);
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'SLOT_UNAVAILABLE');
  const kept = bookWithHold('16:15', '17:15', 'r8');
  assert.equal(kept.ok, true, JSON.stringify(kept));
});

test('rule 9 — a stored booking is never re-judged when the reset changes', () => {
  clear();
  book(DAY, '14:00', '16:00');
  const stored = book(DAY, '16:15', '17:15');
  setReset(20);
  assert.equal(fx.db.prepare('SELECT startTime FROM resource_bookings WHERE id = ?').get(stored).startTime, '16:15');
  setReset(15);
});

test('rule 10 — the outside payload never carries chained / afterReset; the stay picker carries chained', () => {
  clear();
  book(DAY, '14:00', '16:00');
  const listed = slots(60, { includeTaken: true });
  assert.ok(listed.some((s) => s.start === '16:15'));
  assert.ok(listed.every((s) => !('chained' in s) && !('afterReset' in s)));
});

test('edge — two uses on the same day each open their own chained starts and the day is in time order', () => {
  clear();
  book(DAY, '12:00', '13:00');
  book(DAY, '17:00', '18:00');
  const listed = starts(60);
  for (const expected of ['13:15', '18:15', '15:45']) assert.ok(listed.includes(expected), `${expected} in ${listed}`);
  assert.deepEqual(listed, [...listed].sort());
  clear();
  assert.deepEqual(starts(60, { date: NEXT }).filter((s) => !s.endsWith(':00')), [], 'no use, no off-grid start');
});
