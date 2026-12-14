// specs/guest-app/guest-app.md rule 111 b, reading of rule 110 b (owner 2026-11-16, loop t2 AG2-2) — a card order paid before its stay was cancelled reads
// « Payée · à rembourser » in the staff list until the cancellation's refund dialog has given its lines back, then « Remboursée ». A part
// given back leaves it « à rembourser ». Two orders of the same article are two lines with keys of their own (pricing-components rule 85; guest-app rule 112 b, loop t3
// A3-2): giving one back never reads the other « Remboursée ».
const fx = require('./guestOrderFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const { addOption, db, fakeProvider, openOrdering, seedStay, sell } = fx;
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');
const refundsController = require('../../../domains/finance/controllers/refundsController');
const { localIsoDate } = require('../../../shared/localDate');
const { refGivenBack } = require('../../../domains/finance/utils/refundGivenBack');
const { wallClockToDate } = require('../../../domains/reservations/utils/stayWindow');

// The clock is pinned to noon of the Paris day (loop t3 P6): a `paidAt` read from the wall clock between 00:00 and 01:00 Paris falls on the previous
// UTC day, the window that broke a sibling suite in round 2.
const pinNoon = (t) => t.mock.timers.enable({ apis: ['Date'], now: wallClockToDate(fx.isoPlus(0), '12:00') });

const CIDER = addOption({ id: 813, title: 'Cidre', price: 6 });
sell('option', CIDER);

const cancel = (stayId) => db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id = ?").run(stayId);

function refund(stayId, amountTtc, key = `opt:${CIDER}`) {
  let sent = null;
  const res = { status(status) { return { json(body) { sent = { status, body }; } }; }, json(body) { sent = { status: 200, body }; } };
  refundsController.create({
    params: { id: String(stayId) }, user: { role: 'admin' },
    body: { refundDate: localIsoDate(), method: 'transfer', lines: [{ key, amountTtc }] },
  }, res);
  return sent;
}

async function placePaid({ call, card }, quantity) {
  const placed = await call('POST', '/public/v1/guest/orders', { lines: [{ kind: 'option', id: CIDER, quantity }], payment: 'card' });
  const { orderId } = placed.body.data;
  const link = db.prepare('SELECT * FROM payment_links WHERE id = ?').get(db.prepare('SELECT paymentLinkId FROM guest_orders WHERE id = ?').get(orderId).paymentLinkId);
  card.pay(link.providerLinkId);
  await processPaidLink({
    ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
  });
  return orderId;
}

test('rule 110 b reading — « Payée · à rembourser » until the dialog gives the order back, « Remboursée » after; a part given back is not enough', async (t) => {
  pinNoon(t);
  const stayId = seedStay({ start: 5, end: 9, checkedIn: 0 });
  const card = fakeProvider();
  const { call, api, close } = await openOrdering(stayId, { card, guestHost: 'sejour.example.test' });
  try {
    const orderId = await placePaid({ call, card }, 3);
    cancel(stayId);
    api.cancelOrdersOf(stayId);
    const label = async () => (await call('GET', '/api/guest-app/orders?status=all')).body.orders.find((o) => o.id === orderId).statusLabel;

    assert.equal(await label(), 'Payée · à rembourser');
    assert.equal(refund(stayId, 6).status, 201);
    assert.equal(await label(), 'Payée · à rembourser', '6 € of 18 € given back: still owed');
    assert.equal(refund(stayId, 12).status, 201);
    assert.equal(await label(), 'Remboursée');
  } finally { await close(); }
});

test('rule 110 b reading — the reading needs lines of that order: another order of the stay is never « given back » by it', () => {
  const stayId = seedStay({ start: 5, end: 9, checkedIn: 0 });
  assert.equal(refGivenBack(stayId, 'order:999999:'), false);
});

test('A3-2 — two paid orders of the same article: giving back the first order\'s line leaves the second « à rembourser » until its own line is given back', async (t) => {
  pinNoon(t);
  const stayId = seedStay({ start: 5, end: 9, checkedIn: 0 });
  const card = fakeProvider();
  const { call, api, close } = await openOrdering(stayId, { card, guestHost: 'sejour.example.test' });
  try {
    const first = await placePaid({ call, card }, 3);
    const second = await placePaid({ call, card }, 2);
    cancel(stayId);
    api.cancelOrdersOf(stayId);
    const refundable = refundsController.buildRegister(stayId).payload.refundableLines.map((l) => [l.key, Number(l.refundableTtc)]);
    const laterKey = refundable.find(([key]) => key.startsWith('line:reservation_options:'));
    assert.ok(laterKey, JSON.stringify(refundable));
    assert.deepEqual(refundable.filter(([key]) => key === `opt:${CIDER}` || key === laterKey[0]), [[`opt:${CIDER}`, 18], [laterKey[0], 12]]);
    const labels = async () => {
      const rows = (await call('GET', '/api/guest-app/orders?status=all')).body.orders;
      return [first, second].map((id) => rows.find((o) => o.id === id).statusLabel);
    };

    assert.equal(refund(stayId, 18).status, 201);
    assert.deepEqual(await labels(), ['Remboursée', 'Payée · à rembourser'], '12 € still refundable on the second order\'s line');
    assert.equal(refund(stayId, 12, laterKey[0]).status, 201);
    assert.deepEqual(await labels(), ['Remboursée', 'Remboursée']);
  } finally { await close(); }
});
