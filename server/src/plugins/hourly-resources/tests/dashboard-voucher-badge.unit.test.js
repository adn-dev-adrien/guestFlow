// specs/planning/dashboard-ical-new-reservations.md rule 13 and dashboard-upcoming-events.md rule 10 — a session paid with a gift voucher says so on the
// dashboard: beside its origin in « Nouvelles réservations », as a badge on its « Événements à venir » tile, for the reception too.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createNewBookings } = require('../newBookings');
const { createDayEvents } = require('../dayEvents');

const { answer } = fx.bookCovered({ resourceId: fx.newResource() });

test('« Nouvelles réservations » — the origin, and the voucher as its own badge', () => {
  const rows = createNewBookings(fx.db, { badgesOf: (id) => fx.bookings.findById(id).prepaid }).list({ since: '2000-01-01 00:00:00' }); // date-literal-ok: a lower bound, everything is after it
  const row = rows.find((r) => r.to === `/passages/${answer.bookingId}`);
  assert.doesNotMatch(row.platformLabel, /Bon cadeau/);
  assert.match(row.prepaid[0].text, /^Bon cadeau · \d/);
  assert.equal(row.prepaid[0].label, 'Bon cadeau');
});

test('« Événements à venir » — the tile carries the badge, for the administrator and the reception', () => {
  const events = createDayEvents({ bookings: () => fx.bookings, planningCards: () => ({ cardsInRange: () => ({}) }) });
  for (const reception of [false, true]) {
    const [event] = events.list({ from: fx.DAY, to: fx.DAY, reception }, fx.NOW);
    assert.deepEqual(event.item.badges, [{ label: 'Bon cadeau' }]);
  }
});
