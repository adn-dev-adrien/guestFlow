// specs/site/site-outside-resource-booking.md rule 44 (loop r1 R8) — the site's slot list asks the engine for each distinct figure once, like « Mon bain »: 62 days of 30-minute starts cost a few
// dozen quotes, not thousands, and each start still carries the figure a single quote gives.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createSessionOrdersModel } = require('../sessionOrdersModel');
const { createPublicSessionService } = require('../publicSessionService');

const bath = fx.newResource({ hourlyEveningStart: '20:00', slotDuration: 30, bookingHorizonMonths: 6 });
const service = createPublicSessionService({
  db: fx.db,
  offer: fx.offer,
  orders: createSessionOrdersModel(fx.db, { now: () => fx.NOW }),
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

test('rule 44 — 62 days of starts are priced with a bounded number of engine quotes, each start matching the quote of that start alone', () => {
  const original = fx.standaloneSale.quote;
  let quotes = 0;
  fx.standaloneSale.quote = (...args) => { quotes += 1; return original(...args); };
  let listed;
  try {
    listed = service.slots({
      resourceId: bath, from: '2026-11-16', to: '2027-01-16', minutes: 60, // date-literal-ok: the suite runs on its own clock, never the real today
    });
  } finally {
    fx.standaloneSale.quote = original;
  }
  assert.equal(listed.ok, true);
  const starts = listed.data.days.reduce((sum, day) => sum + day.slots.length, 0);
  assert.ok(starts > 500, `${starts} starts listed`);
  assert.ok(quotes < 250, `${quotes} engine quotes for ${starts} starts`);
  for (const [date, start] of [['2026-11-17', '14:00'], ['2026-11-18', '19:00'], ['2026-12-02', '10:00']]) { // date-literal-ok: a Tuesday, an evening start, a Wednesday of the suite's clock
    const slot = listed.data.days.find((day) => day.date === date)?.slots.find((x) => x.start === start);
    const alone = service.quote({ resourceId: bath, start: `${date}T${start}`, minutes: 60 });
    assert.ok(slot, `${date} ${start} listed`);
    assert.equal(slot.dueCents, alone.data.dueCents, `${date} ${start}`);
  }
});
