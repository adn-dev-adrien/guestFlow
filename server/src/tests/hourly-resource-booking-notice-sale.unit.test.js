// specs/resources/hourly-resource-booking-notice.md rules 2 and 6 — a session sold on a stay through the sale service: the guest's own quote
// and order are held by the notice, the staff's re-sale of an order (`source: 'shop'` without the flag) and a paid sale never are.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row } = require('./guestArrivalTimeFixture');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const extraSale = require('../domains/reservations/utils/extraSale');
const { liveHourlyResources, registerHourlySlotFulfilment } = require('./hourlyResourcesFixture');
const { skipWithout } = require('../plugins/sdk/testing');

seed();
liveHourlyResources();
const skip = skipWithout(['hourly-resources']);
if (!skip) registerHourlySlotFulfilment(db);
const bathId = Number(db.prepare("INSERT INTO resources (name, price, priceType, quantity, heatUpMinutes, bookingNoticeHours, hourlyEveningStart, hourlyEveningRate, openTime, closeTime, slotDuration, turnoverMinutes, showsPlanningCard, minimumUsageMinutes) VALUES ('Bain prévenu', 30, 'per_hour', 1, 0, 5, '18:00', 50, '11:00', '22:00', 60, 15, 1, 60)").run().lastInsertRowid);
for (let p = 9701; p <= 9704; p += 1) db.prepare('INSERT INTO resource_properties (propertyId, resourceId) VALUES (?, ?)').run(p, bathId);

// The second day of the stay, 10:00 Paris: 12:00 is within the 5 h notice, 16:00 is past it.
function onSecondDay(id) {
  const day = addDaysToIsoDate(row(id).startDate, 1);
  return { day, now: new Date(`${day}T10:00:00+01:00`) };
}
const request = (day, start, end) => [{ articleRef: `resource:${bathId}`, quantity: 1, sessions: [{ date: day, start, end }] }];

test('rule 2 — the guest\'s quote is held by the notice within 5 h, not past it; the same quote without the flag is not', { skip }, () => {
  const a = stay({ propertyId: 9701 });
  const { day, now } = onSecondDay(a);
  const within = extraSale.quote(a, request(day, '12:00', '13:00'), { source: 'shop', now, customerChannel: true });
  assert.equal(within.status, 200, JSON.stringify(within.body));
  assert.equal(within.refusals.length, 1, JSON.stringify(within.refusals));
  const past = extraSale.quote(a, request(day, '16:00', '17:00'), { source: 'shop', now, customerChannel: true });
  assert.deepEqual(past.refusals, []);
  const staff = extraSale.quote(a, request(day, '12:00', '13:00'), { source: 'shop', now });
  assert.deepEqual(staff.refusals, []);
});

test('rule 2 — the guest\'s order is refused within the notice; the staff re-selling an order (source shop, no flag) is not', { skip }, () => {
  const a = stay({ propertyId: 9702 });
  const { day, now } = onSecondDay(a);
  const guest = extraSale.sell(a, request(day, '12:00', '13:00'), { source: 'shop', now, customerChannel: true });
  assert.equal(guest.status, 409, JSON.stringify(guest.body));
  const staff = extraSale.sell(a, request(day, '12:00', '13:00'), { source: 'shop', now });
  assert.equal(staff.status, 200, JSON.stringify(staff.body));
});

test('rule 6 — a sale already paid is never refused by the notice, even when the caller says customer', { skip }, () => {
  const a = stay({ propertyId: 9703 });
  const { day, now } = onSecondDay(a);
  const paid = extraSale.sell(a, request(day, '12:00', '13:00'), {
    source: 'shop', now, customerChannel: true, paid: { amountCents: 1000000, source: 'shop', ref: 'notice-paid' },
  });
  assert.notEqual(paid.status === 409 && /HEATING|heating/.test(JSON.stringify(paid.body)), true, JSON.stringify(paid.body));
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
});
