// specs/resources/outside-booking-fiche-page.md rule 26 — an option bought on the site shows on the fiche: switched on in « Options », listed in « Ventes de la séance » with its status,
// and counted once in the summary, whether or not the operator's « Options proposées » still lists it.
process.env.DB_PATH = ':memory:';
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
const beer = fx.newOption({ title: 'Bière artisanale', price: 6 });
const version = fx.publishTerms();
const orders = createSessionOrdersModel(fx.db, { now: () => fx.NOW });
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
  now: () => fx.NOW,
});
const contact = {
  firstName: 'Claire', lastName: 'Martin', email: 'claire@example.test', phone: '0612345678', people: 2, termsVersionId: version.id, visitor: { ip: '203.0.113.9', userAgent: 't' },
};

async function siteBooking(hour) {
  const held = await service.confirm({
    resourceId: bath, start: `${fx.DAY}T${hour}`, minutes: 60, addOns: [{ articleRef: `option:${beer}`, qty: 2 }], ...contact,
  });
  assert.equal(held.ok, true, JSON.stringify(held));
  const order = fx.db.prepare("SELECT * FROM resource_session_orders WHERE state = 'held' ORDER BY id DESC").get();
  service.paid({ ref: order.ref, linkId: 1, amountCents: order.dueCents });
  const booked = fx.db.prepare('SELECT * FROM resource_session_orders WHERE ref = ?').get(order.ref);
  assert.equal(booked.state, 'booked', JSON.stringify(booked));
  return fx.db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(booked.bookingId);
}

test('rule 26 — a site booking\'s option is on in « Options », in « Ventes de la séance », and counted once', async () => {
  suggested.save('resource', bath, [`option:${beer}`]);
  const row = await siteBooking('10:00');
  const page = fx.fiche.pageOf(row);
  const card = fx.bookings.findById(row.id);
  assert.deepEqual(card.options.map((o) => [o.label, o.quantity]), [['Bière artisanale', 2]]);
  assert.deepEqual(page.lines.filter((l) => !l.session).map((l) => [l.label, l.quantity]), [['Bière artisanale', 2]]);
  const option = page.options.find((o) => o.articleRef === `option:${beer}`);
  assert.deepEqual([option.selected, option.quantity], [true, 2]);
  assert.equal(page.summary.options.length, 1);
  assert.equal(page.summary.totalCents, page.totals.totalCents, 'the summary counts the sale once');
});

test('rule 26 — an option bought on the site and no longer proposed still shows, on, in « Options » and « Ventes de la séance »', async () => {
  suggested.save('resource', bath, [`option:${beer}`]);
  const row = await siteBooking('12:00');
  suggested.save('resource', bath, []);
  const page = fx.fiche.pageOf(row);
  const option = page.options.find((o) => o.articleRef === `option:${beer}`);
  assert.ok(option, 'the bought option is listed even when the resource no longer proposes it');
  assert.deepEqual([option.selected, option.quantity, option.proposed], [true, 2, false]);
  assert.equal(page.lines.filter((l) => !l.session).length, 1);
});

test('rule 26 — the fiche\'s save sends the carried option back and is not refused as unknown, as for a proposed one', async () => {
  suggested.save('resource', bath, [`option:${beer}`]);
  const row = await siteBooking('14:00');
  const control = fx.visits.writeSale(row, { options: [{ articleRef: `option:${beer}`, quantity: 2 }] });
  suggested.save('resource', bath, []);
  const kept = fx.visits.writeSale(row, { options: [{ articleRef: `option:${beer}`, quantity: 2 }] });
  assert.notEqual(kept.code, 'OPTION_UNKNOWN', JSON.stringify(kept));
  assert.equal(kept.code, control.code, 'the answer is the one a proposed option gets');
});
