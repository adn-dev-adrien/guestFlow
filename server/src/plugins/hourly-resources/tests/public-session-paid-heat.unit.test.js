// specs/site/site-outside-resource-booking.md rule 45 (loop r1 M1, path b) — a site session confirmed at the first listed start of a resource that needs heating is booked when the bank answers five
// minutes later: the payment judges the hour by what is booked and by the past, never by the heating delay (`atPayment`).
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
const bath = fx.newResource({ hourlyEveningStart: '20:00', sessionMaxPeople: 8 });
fx.db.prepare('UPDATE resources SET heatUpMinutes = 120 WHERE id = ?').run(bath);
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

async function confirmedAtFirstStart() {
  const listed = service.slots({ resourceId: bath, from: fx.DAY, to: fx.DAY, minutes: 60 });
  const first = listed.data.days[0].slots[0].start;
  const held = await service.confirm({
    resourceId: bath, start: `${fx.DAY}T${first}`, minutes: 60, firstName: 'A', lastName: 'B', email: 'a@example.test', phone: '0612345678', people: 2, termsVersionId: version.id, visitor: { ip: '203.0.113.9', userAgent: 't' },
  });
  assert.equal(held.ok, true, JSON.stringify(held));
  return fx.db.prepare("SELECT * FROM resource_session_orders WHERE state = 'held' ORDER BY id DESC").get();
}

test('rule 45 — a session confirmed at the first heated start is booked when the bank answers five minutes later', async () => {
  const order = await confirmedAtFirstStart();
  clock = new Date(clock.getTime() + 5 * 60000);
  const out = service.paid({ ref: order.ref, linkId: 1, amountCents: order.dueCents });
  const after = fx.db.prepare('SELECT state, note FROM resource_session_orders WHERE ref = ?').get(order.ref);
  assert.equal(after.state, 'booked', JSON.stringify([out, after]));
});
