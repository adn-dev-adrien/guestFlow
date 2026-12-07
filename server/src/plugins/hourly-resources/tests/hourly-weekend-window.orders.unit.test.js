// specs/resources/hourly-weekend-window.md rules 8, 10 — an order not yet paid keeps the price it was shown: it carries the weekend window in force when it was made, the payment books it with that
// window and that price whatever the resource's window has become, and the booking it creates carries the same snapshot.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const sdk = require('../../sdk');
const { createSessionOrdersModel } = require('../sessionOrdersModel');
const { createPublicSessionService } = require('../publicSessionService');

const suggested = sdk.coreModule('suggestedArticles');
// The 16th is a Monday: week under the window the order is made with, weekend (70 €) under the one the owner sets afterwards.
const bath = fx.newResource({
  hourlyEveningStart: '20:00', sessionMaxPeople: 8, hourlyExternalWeekendDayRate: 70, hourlyExternalWeekendEveningRate: 90, hourlyExternalWeekendNextDayRate: 60, hourlyExternalWeekendNextEveningRate: 80,
});
const version = fx.publishTerms();
let clock = new Date('2026-11-16T08:00:00Z'); // date-literal-ok: the suite runs on its own clock
const orders = createSessionOrdersModel(fx.db, { now: () => clock });
const service = createPublicSessionService({
  db: fx.db,
  offer: fx.offer,
  orders,
  terms: fx.ctx.terms,
  payments: { saleLink: async () => ({ linkId: 1, url: 'https://pay.example.test/1' }), refreshLink: async () => 'open', withdrawLink: async () => 'cancelled' },
  engine: { quote: (request) => fx.standaloneSale.quote(request) },
  suggest: (id) => suggested.resolve({ context: { kind: 'resource', id }, customerContext: 'external' }),
  notify: () => {},
  sendTemplate: async () => {},
  address: () => '',
  companyName: () => 'Solio',
  basketSource: 'outsideSession',
  now: () => clock,
});


const LEGACY = {
  startDay: 5, startTime: '20:00', endDay: 0, endTime: '24:00', holidays: true,
};
const MONDAY_WEEKEND = {
  startDay: 1, startTime: '00:00', endDay: 2, endTime: '00:30', holidays: false,
};

const order = async (start = '10:00') => {
  const held = await service.confirm({
    resourceId: bath, start: `${fx.DAY}T${start}`, minutes: 60, firstName: 'A', lastName: 'B', email: 'a@example.test', phone: '0612345678', people: 2, termsVersionId: version.id, visitor: { ip: '203.0.113.9', userAgent: 't' },
  });
  assert.equal(held.ok, true, JSON.stringify(held));
  return fx.db.prepare("SELECT * FROM resource_session_orders WHERE state = 'held' ORDER BY id DESC").get();
};

test('rule 8 — an order carries the window it was made with, and is booked at its price after the owner moves the weekend', async () => {
  const placed = await order();
  assert.deepEqual(JSON.parse(placed.weekendWindow), LEGACY, 'the window in force at the order');
  assert.equal(placed.dueCents, 5000, 'Monday 10:00 is week');
  fx.db.prepare('UPDATE resources SET hourlyWeekendWindow = ? WHERE id = ?').run(JSON.stringify(MONDAY_WEEKEND), bath);
  clock = new Date(clock.getTime() + 5 * 60000);
  const out = service.paid({ ref: placed.ref, linkId: 1, amountCents: placed.dueCents });
  const after = fx.db.prepare('SELECT * FROM resource_session_orders WHERE ref = ?').get(placed.ref);
  assert.equal(after.state, 'booked', JSON.stringify([out, after.note]));
  const booking = fx.db.prepare('SELECT weekendWindow, totalPrice FROM resource_bookings WHERE id = ?').get(after.bookingId);
  assert.deepEqual(JSON.parse(booking.weekendWindow), LEGACY, 'the booking carries the window of the order');
  assert.equal(booking.totalPrice, 50);
});

test('rule 8 — an order made after the change is priced with the new window', async () => {
  const placed = await order('12:00');
  assert.deepEqual(JSON.parse(placed.weekendWindow), MONDAY_WEEKEND);
  assert.equal(placed.dueCents, 7000, 'Monday 10:00 is now weekend');
});
