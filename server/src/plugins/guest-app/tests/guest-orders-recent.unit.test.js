// specs/guest-app/guest-app.md rules 44, 44bis — the staff push opens the stay's fiche; the home's card lists the orders that pushed in the last 24 hours.
const fx = require('./guestOrderFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const { summarizeRecent } = require('../controllers/ordersAdminController');
const labels = require('../orderLabels');

const { addOption, db, openOrdering, seedStay, sell } = fx;

const CIDER = addOption({ id: 311, title: 'Cidre', price: 6 });
sell('option', CIDER, { maxQuantity: 6 });

const HOUR = 3600 * 1000;
const alertsOf = (api) => {
  let body = null;
  api.recentOrders({}, { json: (payload) => { body = payload; } });
  return body.alerts;
};

async function withOrder(name, fn) {
  test(name, async () => {
    db.prepare('DELETE FROM guest_orders').run();
    const stayId = seedStay();
    const ctx = await openOrdering(stayId);
    try {
      const res = await ctx.call('POST', '/public/v1/guest/orders', { lines: [{ kind: 'option', id: CIDER, quantity: 2 }], payment: 'note' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      await new Promise((resolve) => { setImmediate(resolve); });
      await fn({ stayId, orderId: res.body.data.orderId, ...ctx });
    } finally {
      await ctx.close();
    }
  });
}

withOrder('rule 44: the push of an order of a stay opens the stay\'s fiche', async ({ stayId, pushes }) => {
  assert.equal(pushes[0].payload.url, `/reservations/${stayId}`);
});

test('rule 44: an order to refund, or one of an outside session, opens the order on « Commandes clients »', () => {
  assert.equal(labels.staffTarget({ id: 7, reservationId: 3 }, { conflict: true }), '/commandes-app?order=7');
  assert.equal(labels.staffTarget({ id: 7, reservationId: null, resourceBookingId: 9 }), '/commandes-app?order=7');
  assert.equal(labels.staffTarget({ id: 7, reservationId: 3 }), '/reservations/3');
});

withOrder('rule 44bis: an order of the last 24 hours is listed in the words of its push, with the fiche as target', async ({ stayId, orderId, api }) => {
  const [alert] = alertsOf(api);
  assert.deepEqual([alert.key, alert.to, alert.linesLabel], [`guest-order:${orderId}`, `/reservations/${stayId}`, '2 × Cidre (sur la note)']);
  assert.ok(alert.clientName && alert.propertyName && alert.createdAt);
});

withOrder('rule 44bis: the window is 24 hours from the moment the order pushed (23 h in, 25 h out)', async ({ orderId, api }) => {
  const at = (hours) => new Date(Date.now() - hours * HOUR).toISOString();
  db.prepare('UPDATE guest_orders SET confirmedAt = ? WHERE id = ?').run(at(23), orderId);
  assert.equal(alertsOf(api).length, 1);
  db.prepare('UPDATE guest_orders SET confirmedAt = ? WHERE id = ?').run(at(25), orderId);
  assert.equal(alertsOf(api).length, 0);
});

withOrder('rule 44bis: a cancelled order leaves, and a card order still awaiting its payment is never listed', async ({ stayId, orderId, api }) => {
  db.prepare("UPDATE guest_orders SET status = 'cancelled' WHERE id = ?").run(orderId);
  assert.equal(alertsOf(api).length, 0);
  const now = new Date().toISOString();
  db.prepare("INSERT INTO guest_orders (reservationId, payment, status, linesJson, total, createdAt, confirmedAt) VALUES (?, 'card', 'awaiting_payment', '[]', 6, ?, ?)").run(stayId, now, now);
  assert.equal(alertsOf(api).length, 0);
});

withOrder('rule 44bis: an order to refund is dated by its closing and listed even for an arrival hour; a card order by the moment GuestFlow saw its payment', async ({ stayId, api }) => {
  const now = new Date().toISOString();
  const old = new Date(Date.now() - 30 * HOUR).toISOString();
  const insert = db.prepare('INSERT INTO guest_orders (reservationId, payment, status, linesJson, total, createdAt, confirmedAt, paidAt, closedAt) VALUES (?, \'card\', ?, ?, 6, ?, ?, ?, ?)');
  const conflict = Number(insert.run(stayId, 'paid_conflict', '[]', old, old, old, now).lastInsertRowid);
  const arrival = Number(insert.run(stayId, 'paid_conflict', '[{"kind":"arrivalTime","title":"Arrivée 14 h","quantity":1,"total":6}]', old, null, old, now).lastInsertRowid);
  const lateSeen = Number(insert.run(stayId, 'paid', '[]', old, now, old, null).lastInsertRowid);
  const keys = alertsOf(api).map((a) => a.key);
  for (const id of [conflict, arrival, lateSeen]) assert.ok(keys.includes(`guest-order:${id}`), `order ${id} listed`);
  assert.equal(alertsOf(api).find((a) => a.key === `guest-order:${conflict}`).to, `/commandes-app?order=${conflict}`);
});

test('rule 44bis: the subject is information, and absent when nothing was ordered', () => {
  assert.equal(summarizeRecent({ alerts: [] }), null);
  assert.equal(summarizeRecent(null), null);
  assert.deepEqual(summarizeRecent({ alerts: [{}, {}] }), { count: 2, title: 'Commandes clients', detail: 'Sur les dernières 24 h', severity: 'info' });
});
