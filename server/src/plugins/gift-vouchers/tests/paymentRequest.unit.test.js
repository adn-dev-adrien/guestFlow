// specs/site/payment-failure-fallback.md rules 7-11 — a buyer whose payment failed leaves a request: marked once, the owner told, the buyer mailed once; the owner turns it
// into a payment link or sets it aside; an unpaid request goes 30 days after it was made.
const test = require('node:test');
const assert = require('node:assert/strict');

const fx = require('./giftVoucherFixtures');
const { renderLikeCore } = require('../../../tests/outsideMailFixtures');
const { termsStub } = require('./termsFixture');

const DAY = 24 * 60 * 60 * 1000;
const IP = '10.0.0.1';

async function withShop(fn, { mailFails = false } = {}) {
  const notices = [];
  const mails = [];
  const links = [];
  const mail = { fail: mailFails };
  const bank = { link: 'expired' };
  const fixture = fx.buildApi(undefined, {
    deps: {
      notify: (notice) => notices.push(notice),
      onlineSaleAvailable: () => true,
      terms: termsStub({ lodging: 4 }),
      siteOrigin: () => 'https://site.example.test',
      payments: {
        saleLink: async (sale) => { links.push(sale); return { linkId: 40 + links.length, url: `https://pay.example.test/${links.length}`, amountCents: sale.amountCents }; },
        refreshLink: async () => bank.link,
      },
      sendTemplate: async (m) => {
        if (mail.fail) throw new Error('SMTP down');
        mails.push({ stableKey: m.stableKey, to: m.to, vars: m.vars, ...renderLikeCore(m) });
        return { messageId: 'm', sent: true };
      },
    },
  });
  const server = await fx.start(fixture);
  const placed = async (body = {}) => {
    const res = await server.call('POST', '/public/v1/gift-vouchers/orders', {
      amountCents: 15000, recipientFirstName: 'Marie', recipientLastName: 'Durand', senderName: 'Paul', email: 'paul@example.test', termsVersionId: 4, language: 'fr', ...body, ...fx.solvedProof({ ip: IP }),
    }, { 'x-test-ip': IP });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    // The buyer went to the bank and came back without paying (rule 6).
    fixture.db.prepare('UPDATE gift_voucher_orders SET linkId = 99 WHERE id = ?').run(res.body.data.orderId);
    return res.body.data;
  };
  const request = (id, token) => server.call('POST', `/public/v1/gift-vouchers/orders/${id}/request`, { token }, { 'x-test-ip': IP });
  try {
    await fn({
      ...fixture, server, notices, mails, links, mail, bank, placed, request,
    });
  } finally {
    await server.close();
  }
}

test('rules 7-8: the request marks the order, tells the owner and mails the buyer once; a second click changes nothing', () => withShop(async ({
  placed, request, notices, mails, db,
}) => {
  const { orderId, token } = await placed();
  const first = await request(orderId, token);
  assert.deepEqual([first.status, first.body.data], [200, { requested: true }]);
  assert.equal(notices.length, 1);
  assert.match(notices[0].title, /Demande de règlement/);
  assert.match(notices[0].lines.join('\n'), /paul@example\.test/);
  assert.equal(mails.length, 1);
  assert.deepEqual([mails[0].stableKey, mails[0].to], ['voucher_payment_request', 'paul@example.test']);
  assert.match(mails[0].vars.voucherLabel, /^Bon cadeau de 150,00\s€$/);
  assert.ok(db.prepare('SELECT paymentRequestedAt FROM gift_voucher_orders WHERE id = ?').get(orderId).paymentRequestedAt);
  assert.equal((await request(orderId, token)).status, 200);
  assert.equal(notices.length, 1, 'no second notice');
  assert.equal(mails.length, 1, 'no second mail');
}));

test('rule 7: a wrong token is a not-found; a failed buyer mail does not undo the request', () => withShop(async ({
  placed, request, notices, db,
}) => {
  const { orderId, token } = await placed();
  assert.equal((await request(orderId, 'nope')).status, 404);
  assert.equal(notices.length, 0);
  assert.equal((await request(orderId, token)).status, 200);
  assert.equal(notices.length, 1);
  assert.ok(db.prepare('SELECT paymentRequestedAt FROM gift_voucher_orders WHERE id = ?').get(orderId).paymentRequestedAt);
}, { mailFails: true }));

test('edge case: a request on an order already paid is refused, nothing is marked', () => withShop(async ({
  placed, request, notices, api, db,
}) => {
  const { orderId, token } = await placed();
  api.orderPaid({ ref: String(orderId), linkId: 41, amountCents: 15000 });
  const before = notices.length;
  const refused = await request(orderId, token);
  assert.deepEqual([refused.status, refused.body.error.code || refused.body.code], [409, 'VOUCHER_ALREADY_ISSUED']);
  assert.equal(notices.length, before, 'no request notice');
  assert.equal(db.prepare('SELECT paymentRequestedAt FROM gift_voucher_orders WHERE id = ?').get(orderId).paymentRequestedAt, null);
}));

test('rule 10: the admin lists the requests, sends a payment link (again on a second click) and sets one aside once the link is dead', () => withShop(async ({
  placed, request, server, mails, links, clock,
}) => {
  const requested = await placed();
  await placed({ senderName: 'Not asked' });
  await request(requested.orderId, requested.token);
  const list = (await server.call('GET', '/api/gift-vouchers/payment-requests')).body.data;
  assert.deepEqual(list.map((r) => [r.id, r.buyer, r.email, r.amountCents, r.linkSentAt]), [[requested.orderId, 'Paul', 'paul@example.test', 15000, null]]);
  const sent = await server.call('POST', `/api/gift-vouchers/payment-requests/${requested.orderId}/link`);
  assert.equal(sent.status, 200);
  assert.ok(sent.body.data.linkSentAt);
  assert.deepEqual(mails.map((m) => m.stableKey), ['voucher_payment_request', 'voucher_payment_link']);
  assert.equal(links.length, 1);
  assert.ok((await server.call('GET', '/api/gift-vouchers/payment-requests')).body.data[0].linkSentAt);
  assert.equal((await server.call('POST', '/api/gift-vouchers/payment-requests/999/link')).status, 404);
  const listed = (await server.call('GET', '/api/gift-vouchers/payment-requests')).body.data[0];
  assert.equal(listed.canDismiss, false);
  // The link mailed lives 48 h: the buyer may still pay it, so the request cannot go yet.
  const early = await server.call('DELETE', `/api/gift-vouchers/payment-requests/${requested.orderId}`);
  assert.deepEqual([early.status, early.body.code], [409, 'PAYMENT_LINK_OPEN']);
  clock.at = new Date(clock.at.getTime() + 49 * 60 * 60 * 1000);
  assert.equal((await server.call('GET', '/api/gift-vouchers/payment-requests')).body.data[0].canDismiss, true);
  assert.equal((await server.call('DELETE', `/api/gift-vouchers/payment-requests/${requested.orderId}`)).status, 204);
  assert.deepEqual((await server.call('GET', '/api/gift-vouchers/payment-requests')).body.data, []);
  assert.equal((await server.call('DELETE', `/api/gift-vouchers/payment-requests/${requested.orderId}`)).status, 404);
}));

test('rule 11: a request paid through the link issues the voucher and leaves the section', () => withShop(async ({
  placed, request, server, api,
}) => {
  const { orderId, token } = await placed();
  await request(orderId, token);
  await server.call('POST', `/api/gift-vouchers/payment-requests/${orderId}/link`);
  api.orderPaid({ ref: String(orderId), linkId: 41, amountCents: 15000 });
  assert.deepEqual((await server.call('GET', '/api/gift-vouchers/payment-requests')).body.data, []);
  assert.equal((await server.call('DELETE', `/api/gift-vouchers/payment-requests/${orderId}`)).status, 404, 'an issued order is never set aside');
}));

test('rule 9: a requested order is kept 30 days from its request, an unrequested one 7 days from its creation', () => withShop(async ({
  placed, request, clock, api, db,
}) => {
  const plain = await placed();
  const asked = await placed();
  clock.at = new Date(clock.at.getTime() + 20 * DAY);
  await request(asked.orderId, asked.token);
  assert.equal(api.purgeStaleOrders(), 1, 'the unrequested order is past 7 days');
  assert.deepEqual(db.prepare('SELECT id FROM gift_voucher_orders').all().map((r) => r.id), [asked.orderId]);
  assert.equal(plain.orderId === asked.orderId, false);
  clock.at = new Date(clock.at.getTime() + 29 * DAY);
  assert.equal(api.purgeStaleOrders(), 0, '29 days after the request');
  clock.at = new Date(clock.at.getTime() + 2 * DAY);
  assert.equal(api.purgeStaleOrders(), 1, '31 days after the request');
}));

test('rule 6: no request while the payment link is still open or was never opened — nothing marked, nobody mailed', () => withShop(async ({
  placed, request, notices, mails, bank, db,
}) => {
  const { orderId, token } = await placed();
  bank.link = 'open';
  const open = await request(orderId, token);
  assert.deepEqual([open.status, open.body.error && open.body.error.code], [409, 'PAYMENT_NOT_FAILED']);
  db.prepare('UPDATE gift_voucher_orders SET linkId = NULL WHERE id = ?').run(orderId);
  bank.link = 'expired';
  const never = await request(orderId, token);
  assert.equal(never.status, 409);
  assert.equal(db.prepare('SELECT paymentRequestedAt FROM gift_voucher_orders WHERE id = ?').get(orderId).paymentRequestedAt, null);
  assert.deepEqual([notices.length, mails.length], [0, 0]);
}));
