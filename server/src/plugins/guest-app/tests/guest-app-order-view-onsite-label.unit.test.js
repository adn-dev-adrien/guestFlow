// specs/guest-app/guest-app.md rule 119 (loop December 2 round 2, guest-app-stay-c2) — the order page draws no status chip beside its timeline, so a note
// order's payment step must wear the words of the chip it replaces (« À régler à l'arrivée », « Sur votre note », « Réglée »), never a generic fallback.
const fx = require('./guestOrderFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addOption, db, fakeProvider, openOrdering, seedStay, sell,
} = fx;

const CIDER = addOption({ id: 961, title: 'Cidre fermier', price: 6 });
sell('option', CIDER, { maxQuantity: 5 });

test('rule 119: a note order carries onSiteLabel = its statusLabel; an arrival-collected one says « À régler à l\'arrivée »', async () => {
  db.prepare('DELETE FROM reservation_resources').run();
  const stayId = seedStay({ start: 5, end: 9, checkedIn: 0 });
  const ctx = await openOrdering(stayId, { card: fakeProvider(), guestHost: 'sejour.example.test' });
  try {
    const placed = await ctx.call('POST', '/public/v1/guest/orders', { lines: [{ kind: 'option', id: CIDER, quantity: 1 }], payment: 'note' });
    const orderId = placed.body.data.orderId;
    const read = async () => (await ctx.call('GET', '/public/v1/guest/orders')).body.data.orders.find((o) => o.id === orderId);
    const before = await read();
    assert.equal(before.payment, 'note');
    assert.ok(before.onSiteLabel);
    assert.equal(before.onSiteLabel, before.statusLabel);
    db.prepare("UPDATE guest_orders SET collectAt = 'arrival' WHERE id = ?").run(orderId);
    const arrival = await read();
    assert.equal(arrival.collectAt, 'arrival');
    assert.equal(arrival.onSiteLabel, arrival.statusLabel);
    assert.match(arrival.onSiteLabel, /arrivée/);
  } finally {
    await ctx.close();
  }
});

test('rule 119: a cancelled note order carries no onSiteLabel — its one « Annulée » is the chip', async () => {
  db.prepare('DELETE FROM reservation_resources').run();
  const stayId = seedStay({ start: 5, end: 9, checkedIn: 0 });
  const ctx = await openOrdering(stayId, { card: fakeProvider(), guestHost: 'sejour.example.test' });
  try {
    const placed = await ctx.call('POST', '/public/v1/guest/orders', { lines: [{ kind: 'option', id: CIDER, quantity: 1 }], payment: 'note' });
    const orderId = placed.body.data.orderId;
    db.prepare("UPDATE guest_orders SET status = 'cancelled' WHERE id = ?").run(orderId);
    const row = (await ctx.call('GET', '/public/v1/guest/orders')).body.data.orders.find((o) => o.id === orderId);
    assert.equal(row.status, 'cancelled');
    assert.equal(row.statusLabel, 'Annulée');
    assert.equal(row.onSiteLabel, undefined);
  } finally {
    await ctx.close();
  }
});
