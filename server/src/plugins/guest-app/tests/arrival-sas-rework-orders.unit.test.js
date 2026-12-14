// specs/sas/arrival-sas-rework.md rules 9-11 — what the arrival SAS lists of the orders (no 0 € order, items on one line), and the operator's
// cancellation of any standing order: on the note the amount leaves the complement, paid by card it is cancelled without refund and the sale stays.
const fx = require('./guestOrderFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addOption, db, fakeProvider, openOrdering, seedStay, sell,
} = fx;
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');

const CIDER = addOption({ id: 981, title: 'Cidre', price: 6 });
const JUICE = addOption({ id: 982, title: 'Jus de pomme', price: 4 });
sell('option', CIDER);
sell('option', JUICE);

function withStay(name, fn) {
  test(name, async () => {
    const stayId = seedStay({ start: 5, end: 9, checkedIn: 0 });
    const card = fakeProvider();
    const ctx = await openOrdering(stayId, { card, guestHost: 'sejour.example.test' });
    try {
      await fn({ stayId, card, ...ctx });
    } finally {
      await ctx.close();
    }
  });
}

const orderRow = (id) => db.prepare('SELECT * FROM guest_orders WHERE id = ?').get(id);
const stayRow = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
const place = (call, lines, payment = 'note') => call('POST', '/public/v1/guest/orders', { lines, payment });
const cancel = (call, id) => call('POST', `/api/guest-app/orders/${id}/cancel`);

async function payCard(call, card, lines) {
  const { orderId } = (await place(call, lines, 'card')).body.data;
  const link = db.prepare('SELECT * FROM payment_links WHERE id = ?').get(orderRow(orderId).paymentLinkId);
  card.pay(link.providerLinkId);
  await processPaidLink({
    ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
  });
  return orderId;
}

withStay('rule 10 — one line per order: the items on one comma-separated line, « À régler » / « Payée », no number in the label', async ({ stayId, call, card, api }) => {
  await place(call, [{ kind: 'option', id: CIDER, quantity: 2 }, { kind: 'option', id: JUICE, quantity: 1 }]);
  await payCard(call, card, [{ kind: 'option', id: CIDER, quantity: 1 }]);
  const data = api.ordersAtArrival(stayId);
  assert.deepEqual(data.orders.map((o) => [o.itemsLabel, o.statusLabel]), [['2 × Cidre, 1 × Jus de pomme', 'À régler'], ['1 × Cidre', 'Payée']]);
  assert.ok(data.orders.every((o) => o.cancellable === true));
  assert.equal(data.orders[1].cancelWarning, 'Payée par carte : pas de remboursement.');
});

withStay('rule 11 — an order on the note is cancelled: its amount leaves the complement, `cancelReason` is « operator »', async ({ stayId, call, api }) => {
  const orderId = (await place(call, [{ kind: 'option', id: CIDER, quantity: 2 }])).body.data.orderId;
  const before = Number(stayRow(stayId).complementAmount);
  assert.ok(before >= 12);
  const out = await cancel(call, orderId);
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(out.body.refunded, false);
  assert.equal(Number(stayRow(stayId).complementAmount), before - 12);
  assert.deepEqual([orderRow(orderId).status, orderRow(orderId).cancelReason], ['cancelled', 'operator']);
  assert.equal(api.ordersAtArrival(stayId), null, 'a cancelled order is not listed');
});

withStay('rule 11 — an order paid by card is cancelled WITHOUT refund: the sale stays in the books (its lines stay on the fiche)', async ({ stayId, call, card }) => {
  const orderId = await payCard(call, card, [{ kind: 'option', id: CIDER, quantity: 1 }]);
  const linesBefore = db.prepare("SELECT COUNT(*) AS n FROM reservation_options WHERE reservationId = ? AND orderRef LIKE 'order:%'").get(stayId).n;
  assert.ok(linesBefore >= 1);
  const out = await cancel(call, orderId);
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(out.body.refunded, false);
  assert.deepEqual([orderRow(orderId).status, orderRow(orderId).cancelReason, orderRow(orderId).payment], ['cancelled', 'operator', 'card']);
  const linesAfter = db.prepare("SELECT COUNT(*) AS n FROM reservation_options WHERE reservationId = ? AND orderRef LIKE 'order:%'").get(stayId).n;
  assert.equal(linesAfter, linesBefore);
});

withStay('rule 11 — a delivered order can be cancelled too; a cancelled one cannot be cancelled again', async ({ call }) => {
  const orderId = (await place(call, [{ kind: 'option', id: JUICE, quantity: 1 }])).body.data.orderId;
  db.prepare("UPDATE guest_orders SET status = 'delivered' WHERE id = ?").run(orderId);
  assert.equal((await cancel(call, orderId)).status, 200);
  assert.equal(orderRow(orderId).status, 'cancelled');
  assert.equal((await cancel(call, orderId)).status, 409);
  assert.equal((await cancel(call, 999999)).status, 404);
});
