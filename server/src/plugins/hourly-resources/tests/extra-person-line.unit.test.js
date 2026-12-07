// specs/resources/per-person-equipment.md §3.H, rules 27-33 — the extra people an outside customer pays are a line of their own, « Personne supplémentaire », like an option: the site
// session's recap, its payment link (one item per line), the stored recap, the confirmation mail, the team's sale line; the hosted guests' count keeps the article's name.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const { renderLikeCore } = require('../../../tests/outsideMailFixtures');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const sdk = require('../../sdk');
const { createSessionOrdersModel } = require('../sessionOrdersModel');
const { createPublicSessionService } = require('../publicSessionService');

const ROBE_PRICE = 8;
const LABEL = 'Personne supplémentaire';
const suggested = sdk.coreModule('suggestedArticles');
const robe = fx.newOption({ title: 'Peignoir', price: ROBE_PRICE, sellableExternally: 0 });
const board = fx.newOption({ title: 'Planche apéro' });
const freebie = fx.newOption({ title: 'Carafe d\'eau', price: 0 });
const bath = fx.newResource({ equipmentArticleRef: `option:${robe}`, equipmentIncludedExternal: 2, sessionMaxPeople: 8 });
const version = fx.publishTerms();
suggested.save('resource', bath, [`option:${board}`, `option:${freebie}`]);

const minted = [];
const mails = [];
const service = createPublicSessionService({
  db: fx.db,
  offer: fx.offer,
  orders: createSessionOrdersModel(fx.db, { now: () => fx.NOW }),
  terms: fx.ctx.terms,
  payments: {
    saleLink: async (sale) => { minted.push(sale); return { linkId: minted.length, url: `https://pay.example.test/${minted.length}` }; },
    refreshLink: async () => 'open',
    withdrawLink: async () => 'cancelled',
  },
  engine: { quote: (request) => fx.standaloneSale.quote(request) },
  suggest: (resourceId) => suggested.resolve({ context: { kind: 'resource', id: resourceId }, customerContext: 'external' }),
  notify() {},
  sendTemplate: async (mail) => { mails.push(renderLikeCore(mail)); },
  address: () => '',
  companyName: () => 'Solio',
  basketSource: 'outsideSession',
  now: () => fx.NOW,
});
const START = `${fx.DAY}T10:00`;
const quoteFor = (people, addOns) => service.quote({
  resourceId: bath, start: START, minutes: 120, people, ...(addOns ? { addOns } : {}),
});
const BOARD = [{ articleRef: `option:${board}`, qty: 1 }];

test('rules 27, 28 — 4 people with 2 included: one line « Personne supplémentaire » × 2 at the article\'s price, no detail, after the session and before the add-ons', () => {
  const view = quoteFor(4, BOARD).data;
  assert.deepEqual(view.extras.map((e) => e.label), [LABEL, 'Planche apéro']);
  const [line] = view.extras;
  assert.deepEqual([line.qty, line.cents, line.detail], [2, 2 * ROBE_PRICE * 100, null]);
  assert.equal(view.parts.reduce((sum, part) => sum + part.cents, 0) + view.extras.reduce((sum, e) => sum + e.cents, 0), view.dueCents);
  assert.doesNotMatch(JSON.stringify(view), /Peignoir|inclus/i);
});

test('rule 27 — zero billed units (the included party or fewer) give no line', () => {
  assert.deepEqual([quoteFor(1).data.extras, quoteFor(2).data.extras], [[], []]);
  assert.equal(quoteFor(2, BOARD).data.extras.length, 1);
});

test('rule 30 — the session\'s price is the session\'s: the session parts do not move with the people, and the slot buttons price the session alone', () => {
  const [two, six] = [quoteFor(2).data, quoteFor(6).data];
  assert.deepEqual(six.parts, two.parts);
  const slot = service.slots({
    resourceId: bath, from: fx.DAY, to: fx.DAY, minutes: 120,
  }).data.days.flatMap((day) => day.slots).find((s) => s.start === '10:00');
  assert.equal(slot.dueCents, two.parts.reduce((sum, part) => sum + part.cents, 0));
});

test('rule 29 — the payment link lists one item per line (session, « Personne supplémentaire », add-on) summing to the total; the stored recap, the return page and the mail say the same', async () => {
  const people = 5;
  const contact = {
    firstName: 'Marie', lastName: 'Dupont', email: 'marie@example.test', phone: '06 12 34 56 78', people, termsVersionId: version.id, visitor: { ip: '203.0.113.9', userAgent: 't' },
  };
  const answer = await service.confirm({
    resourceId: bath, start: START, minutes: 120, addOns: BOARD, ...contact,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  const sale = minted[minted.length - 1];
  assert.deepEqual(sale.items.map((i) => [i.title, i.quantity]), [['Bain nordique · lundi 16 novembre', 1], [LABEL, 3], ['Planche apéro', 1]]);
  assert.equal(sale.items.reduce((sum, item) => sum + item.totalCents, 0), sale.amountCents);
  assert.equal(sale.items[1].totalCents, 3 * ROBE_PRICE * 100);
  const order = fx.db.prepare("SELECT * FROM resource_session_orders WHERE state = 'held' ORDER BY id DESC").get();
  assert.equal(JSON.parse(order.recap).extras[0].label, LABEL);
  assert.deepEqual(service.paid({ ref: order.ref, linkId: 1, amountCents: order.dueCents }), { effect: 'session-booked' });
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.doesNotMatch(mails[0].text, new RegExp(LABEL), 'the warm mail carries no price per line and no extra-person line');
  assert.match(mails[0].text, /- Compris : .*planche apéro/i);
  const status = (await service.status(order.ref)).data;
  assert.deepEqual(status.recap.extras.map((e) => e.label), [LABEL, 'Planche apéro']);
  // Rule 32 — the sale of the booking, hence the visit fiche and the invoice, carries the same label.
  const lines = fx.db.prepare("SELECT label, quantity FROM standalone_sale_lines WHERE fulfilmentRef LIKE '%:equipment'").all();
  assert.deepEqual(lines.map((l) => [l.label, l.quantity]), [[LABEL, 3]]);
});

test('rule 33 — a sale line written before the amendment keeps its label: reading the visit and syncing its unchanged people rewrite nothing', () => {
  const booking = fx.db.prepare('SELECT * FROM resource_bookings WHERE people = 5 ORDER BY id DESC').get();
  fx.db.prepare("UPDATE standalone_sale_lines SET label = 'Peignoir' WHERE fulfilmentRef LIKE '%:equipment'").run();
  const labels = () => fx.visits.view(fx.bookings.rawById(booking.id)).body.lines.filter((l) => l.status !== 'cancelled' && /Peignoir|Personne/.test(l.label)).map((l) => l.label);
  assert.deepEqual(labels(), ['Peignoir']);
  assert.equal(fx.bookings.setPeople(booking.id, 5).ok, true);
  assert.deepEqual(labels(), ['Peignoir']);
});

test('rule 32 — the hosted guests\' count keeps the article\'s name; the equipment the resource declares is still named by the article', () => {
  const hosted = fx.offer.equipmentFor({ resourceId: bath, count: 3, customer: 'hosted' });
  assert.deepEqual([hosted.units, hosted.label, hosted.line.label], [3, 'Peignoir', 'Peignoir']);
  assert.equal(fx.offer.limits({ resourceId: bath }).equipment.label, 'Peignoir');
  const outside = fx.offer.equipmentFor({ resourceId: bath, people: 4 });
  assert.deepEqual([outside.units, outside.label, outside.line.label], [2, LABEL, LABEL]);
});

test('rule 27 — in English the session recap says « Extra person », never the article\'s translated name', () => {
  const { localize } = require('../publicTextsEn');
  const quoted = service.quote({ resourceId: bath, start: `${fx.DAY}T17:00`, minutes: 60, people: 4, addOns: BOARD });
  assert.equal(quoted.ok, true, JSON.stringify(quoted));
  const view = quoted.data;
  const names = { optionTitle: (id, fr) => (id === robe ? 'Bathrobe' : fr), resourceName: (id, fr) => fr };
  assert.deepEqual(localize(view, 'en', names).extras.map((e) => e.label), ['Extra person', 'Planche apéro']);
});

test('rule 29 — a 0 € add-on is no item of the payment link (the provider refuses a 0 € item); the items still sum to the amount', async () => {
  const answer = await service.confirm({
    resourceId: bath, start: `${fx.DAY}T15:00`, minutes: 60, people: 4, addOns: [{ articleRef: `option:${freebie}`, qty: 1 }],
    firstName: 'Paul', lastName: 'Durand', email: 'paul@example.test', phone: '06 12 34 56 79', termsVersionId: version.id, visitor: { ip: '203.0.113.10', userAgent: 't' },
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  const sale = minted[minted.length - 1];
  assert.equal(sale.items.some((item) => item.totalCents <= 0), false);
  assert.equal(sale.items.reduce((sum, item) => sum + item.totalCents, 0), sale.amountCents);
});
