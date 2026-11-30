// specs/site/site-outside-resource-booking.md rule 43 (loop r1 C8) — the website judges a session by what the session itself costs, never against a week reference: a band sold in one period only
// (weekend-only day, weekend-only evening) or a short day band stays bookable, and every listed start quotes the figure the planning booking prices.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createSessionOrdersModel } = require('../sessionOrdersModel');
const { createPublicSessionService } = require('../publicSessionService');

const WEEKEND = {
  hourlyExternalWeekendDayRate: 60, hourlyExternalWeekendEveningRate: 90, hourlyExternalWeekendNextDayRate: 55, hourlyExternalWeekendNextEveningRate: 80,
};
// C: the day is sold on weekends only. A: the evening is sold on weekends only. B: a short day band (open 17:00, evening from 18:00).
const dayOnWeekends = fx.newResource({ name: 'C', hourlyExternalDayRate: 0, hourlyExternalNextDayRate: 0, ...WEEKEND });
const eveningOnWeekends = fx.newResource({
  name: 'A', hourlyEveningStart: '19:00', hourlyExternalEveningRate: 0, hourlyExternalNextEveningRate: 0, ...WEEKEND,
});
const shortDay = fx.newResource({ name: 'B', openTime: '17:00', hourlyEveningStart: '18:00', ...WEEKEND });

const orders = createSessionOrdersModel(fx.db, { now: () => fx.NOW });
const service = createPublicSessionService({
  db: fx.db,
  offer: fx.offer,
  orders,
  terms: fx.ctx.terms,
  payments: { saleLink: async () => ({ linkId: 1, url: 'x' }), refreshLink: async () => 'open', withdrawLink: async () => 'cancelled' },
  engine: { quote: (request) => fx.standaloneSale.quote(request) },
  suggest: () => [],
  notify: () => {},
  sendTemplate: async () => {},
  address: () => '',
  companyName: () => 'Solio',
  basketSource: 'outsideSession',
  now: () => fx.NOW,
});

const SATURDAY = '2026-11-21'; // date-literal-ok: the suite runs on its own clock, never the real today
const MONDAY = fx.DAY;
const addMinutes = (clock, minutes) => {
  const total = Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)) + minutes;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};
const bookingCents = (resourceId, date, start, minutes) => Math.round(fx.bookings.priceBooking({
  resourceId, date, startTime: start, endTime: addMinutes(start, minutes),
}).total * 100);
const quoteOf = (resourceId, date, start, minutes) => service.quote({ resourceId, start: `${date}T${start}`, minutes });
const slotsOf = (resourceId, date, minutes) => service.slots({
  resourceId, from: date, to: date, minutes,
}).data.days.flatMap((day) => day.slots);

test('rule 43 — C: a day sold on weekends only lists, quotes and prices its Saturday slots like the planning booking', () => {
  const slots = slotsOf(dayOnWeekends, SATURDAY, 60);
  assert.ok(slots.some((slot) => slot.start === '11:00'), 'Saturday 11:00 is listed');
  const quote = quoteOf(dayOnWeekends, SATURDAY, '11:00', 60);
  assert.equal(quote.ok, true, quote.message);
  assert.equal(quote.data.dueCents, 6000);
  assert.equal(quote.data.dueCents, bookingCents(dayOnWeekends, SATURDAY, '11:00', 60));
});

test('rule 43 — C: the weekday evening of that resource is still sold and bookable', () => {
  const quote = quoteOf(dayOnWeekends, MONDAY, '19:00', 120);
  assert.equal(quote.ok, true, quote.message);
  assert.equal(quote.data.dueCents, bookingCents(dayOnWeekends, MONDAY, '19:00', 120));
});

test('rule 43 — A: an evening sold on weekends only is listed and quoted on Saturday at the booking figure', () => {
  assert.ok(slotsOf(eveningOnWeekends, SATURDAY, 60).some((slot) => slot.start === '19:00'), 'Saturday 19:00 is listed');
  const quote = quoteOf(eveningOnWeekends, SATURDAY, '19:00', 60);
  assert.equal(quote.ok, true, quote.message);
  assert.equal(quote.data.dueCents, 9000);
  const long = quoteOf(eveningOnWeekends, SATURDAY, '20:00', 120);
  assert.equal(long.ok, true, long.message);
  assert.equal(long.data.dueCents, bookingCents(eveningOnWeekends, SATURDAY, '20:00', 120));
});

test('rule 43 — B: a session longer than a short day band is judged by its own price', () => {
  const monday = quoteOf(shortDay, MONDAY, '17:00', 180);
  assert.equal(monday.ok, true, monday.message);
  assert.equal(monday.data.dueCents, bookingCents(shortDay, MONDAY, '17:00', 180));
  const saturday = quoteOf(shortDay, SATURDAY, '17:00', 180);
  assert.equal(saturday.ok, true, saturday.message);
  assert.equal(saturday.data.dueCents, bookingCents(shortDay, SATURDAY, '17:00', 180));
  assert.ok(slotsOf(shortDay, MONDAY, 180).some((slot) => slot.start === '17:00'));
});

test('rule 43 — every listed start of a day quotes the figure the list printed', () => {
  for (const id of [dayOnWeekends, eveningOnWeekends, shortDay]) {
    for (const slot of slotsOf(id, SATURDAY, 60)) {
      if (slot.taken) continue;
      const quote = quoteOf(id, SATURDAY, slot.start, 60);
      assert.equal(quote.ok, true, `${id} ${slot.start}: ${quote.message}`);
      assert.equal(quote.data.dueCents, slot.dueCents, `${id} ${slot.start}`);
    }
  }
});

test('rule 43 — control: a voucher-style quote (covered period « week ») is unchanged — the weekend slot still owes its supplement, the website reference (null) owes none', () => {
  const ask = (coveredPeriod) => fx.offer.quote({
    resourceId: shortDay, date: SATURDAY, start: '17:00', coveredBand: 'day', coveredMinutes: 60, coveredPeriod, extraMinutes: 0, now: fx.NOW,
  });
  const voucher = ask('week');
  const site = ask(null);
  assert.equal(voucher.ok, true, voucher.message);
  assert.equal(site.ok, true, site.message);
  assert.equal(voucher.session.totalCents, 6000);
  assert.ok(voucher.session.supplementCents > 0, 'the week-covered voucher session pays the weekend difference');
  assert.equal(voucher.session.coveredCents + voucher.session.supplementCents, voucher.session.totalCents);
  assert.equal(site.session.supplementCents, 0);
  assert.equal(site.session.totalCents, voucher.session.totalCents);
});
