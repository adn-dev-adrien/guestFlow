// specs/site/site-outside-resource-booking.md rule 45 (loop r1 M1, path a) — the payment of a site session books the options the visitor confirmed, whatever the operator did to the offered list
// between the confirmation and the bank's word: removed, reordered, archived or no longer sold outside. Only the shape of the stored choice is judged again.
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
const board = fx.newOption({ title: 'Planche apéro' });
const juice = fx.newOption({ title: 'Jus', price: 6 });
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
  firstName: 'A', lastName: 'B', email: 'a@example.test', phone: '0612345678', people: 2, termsVersionId: version.id, visitor: { ip: '203.0.113.9', userAgent: 't' },
};

const CASES = [
  ['removed from the list', '10:00', () => suggested.save('resource', bath, [`option:${juice}`])],
  ['reordered', '12:00', () => suggested.save('resource', bath, [`option:${juice}`, `option:${board}`])],
  ['archived', '14:00', () => fx.db.prepare("UPDATE options SET archivedAt = datetime('now') WHERE id = ?").run(board)],
];

for (const [label, hour, edit] of CASES) {
  test(`rule 45 — an option ${label} between the confirmation and the payment is still booked`, async () => {
    fx.db.prepare('UPDATE options SET archivedAt = NULL, sellableExternally = 1 WHERE id = ?').run(board);
    assert.equal(suggested.save('resource', bath, [`option:${board}`, `option:${juice}`]).status, 200);
    const held = await service.confirm({
      resourceId: bath, start: `${fx.DAY}T${hour}`, minutes: 60, addOns: [{ articleRef: `option:${board}`, qty: 1 }], ...contact, email: `${hour.slice(0, 2)}@example.test`,
    });
    assert.equal(held.ok, true, JSON.stringify(held));
    const order = fx.db.prepare("SELECT * FROM resource_session_orders WHERE state = 'held' ORDER BY id DESC").get();
    edit();
    const out = service.paid({ ref: order.ref, linkId: 1, amountCents: order.dueCents });
    const after = fx.db.prepare('SELECT state, note FROM resource_session_orders WHERE ref = ?').get(order.ref);
    assert.equal(after.state, 'booked', JSON.stringify([out, after]));
  });
}

test('rule 45 — a stored choice of a malformed shape is still refused at payment', async () => {
  fx.db.prepare('UPDATE options SET archivedAt = NULL, sellableExternally = 1 WHERE id = ?').run(board);
  suggested.save('resource', bath, [`option:${board}`]);
  const held = await service.confirm({
    resourceId: bath, start: `${fx.DAY}T18:00`, minutes: 60, addOns: [{ articleRef: `option:${board}`, qty: 1 }], ...contact, email: 'shape@example.test',
  });
  assert.equal(held.ok, true, JSON.stringify(held));
  const order = fx.db.prepare("SELECT * FROM resource_session_orders WHERE state = 'held' ORDER BY id DESC").get();
  fx.db.prepare('UPDATE resource_session_orders SET addOns = ? WHERE ref = ?').run(JSON.stringify([{ articleRef: `option:${board}`, qty: 0 }]), order.ref);
  service.paid({ ref: order.ref, linkId: 1, amountCents: order.dueCents });
  assert.equal(fx.db.prepare('SELECT state FROM resource_session_orders WHERE ref = ?').get(order.ref).state, 'refund_owed');
});

test('rule 45 — an option switched to « not sellable outside a stay » between the confirmation and the payment is still booked', async () => {
  fx.db.prepare('UPDATE options SET archivedAt = NULL, sellableExternally = 1 WHERE id = ?').run(board);
  suggested.save('resource', bath, [`option:${board}`]);
  const held = await service.confirm({
    resourceId: bath, start: `${fx.DAY}T16:00`, minutes: 60, addOns: [{ articleRef: `option:${board}`, qty: 1 }], ...contact, email: 'unsold@example.test',
  });
  assert.equal(held.ok, true, JSON.stringify(held));
  const order = fx.db.prepare("SELECT * FROM resource_session_orders WHERE state = 'held' ORDER BY id DESC").get();
  fx.db.prepare('UPDATE options SET sellableExternally = 0 WHERE id = ?').run(board);
  const out = service.paid({ ref: order.ref, linkId: 1, amountCents: order.dueCents });
  const after = fx.db.prepare('SELECT state, note FROM resource_session_orders WHERE ref = ?').get(order.ref);
  assert.equal(after.state, 'booked', JSON.stringify([out, after]));
  fx.db.prepare('UPDATE options SET sellableExternally = 1 WHERE id = ?').run(board);
});

test('rule 45 — control: a NEW confirmation of an option no longer sold outside a stay is still refused', async () => {
  suggested.save('resource', bath, [`option:${board}`]);
  fx.db.prepare('UPDATE options SET sellableExternally = 0 WHERE id = ?').run(board);
  const refused = await service.confirm({
    resourceId: bath, start: `${fx.DAY}T17:00`, minutes: 60, addOns: [{ articleRef: `option:${board}`, qty: 1 }], ...contact, email: 'new@example.test',
  });
  assert.equal(refused.ok, false);
  fx.db.prepare('UPDATE options SET sellableExternally = 1 WHERE id = ?').run(board);
});
