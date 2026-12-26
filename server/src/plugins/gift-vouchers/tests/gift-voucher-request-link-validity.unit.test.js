// specs/site/payment-failure-fallback.md rule 16 — the link mailed in answer to a payment REQUEST lives 48 h (the buyer was told « sous 24 h »), « Écarter » waits as long,
// the mail says it through {{linkValidity}}; a boot migration swaps the shipped sentence of the stored template and leaves a rewritten one alone.
const test = require('node:test');
const assert = require('node:assert/strict');

const fx = require('./giftVoucherFixtures');
const { renderLikeCore } = require('../../../tests/outsideMailFixtures');
const { termsStub } = require('./termsFixture');
const { paymentLinkFacts } = require('../mailTemplate');
const { DEFAULT_TEMPLATES } = require('../../../domains/emails/utils/defaultEmailTemplatesRegistry');
const { run: runMigration } = require('../../../migrations/voucherLinkValidityMigration');

const IP = '10.0.0.1';
const HOUR = 60 * 60 * 1000;

async function withShop(fn) {
  const mails = [];
  const links = [];
  const fixture = fx.buildApi(undefined, {
    deps: {
      notify: () => {},
      onlineSaleAvailable: () => true,
      terms: termsStub({ lodging: 4 }),
      siteOrigin: () => 'https://site.example.test',
      payments: {
        saleLink: async (sale) => { links.push(sale); return { linkId: 40 + links.length, url: `https://pay.example.test/${links.length}`, amountCents: sale.amountCents }; },
        refreshLink: async () => 'expired',
      },
      sendTemplate: async (m) => { mails.push({ stableKey: m.stableKey, ...renderLikeCore(m) }); return { messageId: 'm', sent: true }; },
    },
  });
  const server = await fx.start(fixture);
  try { await fn({ ...fixture, server, mails, links }); } finally { await server.close(); }
}

async function requested({ server, db }, body = {}) {
  const res = await server.call('POST', '/public/v1/gift-vouchers/orders', {
    amountCents: 15000, recipientFirstName: 'Marie', recipientLastName: 'Durand', senderName: 'Paul', email: 'paul@example.test', termsVersionId: 4, language: 'fr', ...body, ...fx.solvedProof({ ip: IP }),
  }, { 'x-test-ip': IP });
  const { orderId, token } = res.body.data;
  db.prepare('UPDATE gift_voucher_orders SET linkId = 99 WHERE id = ?').run(orderId);
  await server.call('POST', `/public/v1/gift-vouchers/orders/${orderId}/request`, { token }, { 'x-test-ip': IP });
  return orderId;
}

test('rule 16: the link of a request is asked for 48 h, the mail says « 48 heures », « Écarter » waits 48 h', () => withShop(async (shop) => {
  const { server, mails, links, clock } = shop;
  const id = await requested(shop);
  assert.equal((await server.call('POST', `/api/gift-vouchers/payment-requests/${id}/link`)).status, 200);
  assert.equal(links[0].validityMinutes, 2880);
  const mail = mails.find((m) => m.stableKey === 'voucher_payment_link');
  assert.match(mail.text, /valable 48 heures/);
  clock.at = new Date(clock.at.getTime() + 47 * HOUR);
  assert.equal((await server.call('GET', '/api/gift-vouchers/payment-requests')).body.data[0].canDismiss, false);
  assert.equal((await server.call('DELETE', `/api/gift-vouchers/payment-requests/${id}`)).status, 409);
  clock.at = new Date(clock.at.getTime() + 2 * HOUR);
  assert.equal((await server.call('GET', '/api/gift-vouchers/payment-requests')).body.data[0].canDismiss, true);
}));

test('rule 16: the link of a direct sale keeps its hour and its mail says « une heure »', () => withShop(async (shop) => {
  const { api, links, mails } = shop;
  const placed = await shop.server.call('POST', '/public/v1/gift-vouchers/orders', {
    amountCents: 15000, recipientFirstName: 'Marie', recipientLastName: 'Durand', senderName: 'Paul', email: 'paul@example.test', termsVersionId: 4, language: 'fr', ...fx.solvedProof({ ip: IP }),
  }, { 'x-test-ip': IP });
  assert.equal(placed.status, 201);
  assert.equal(links.length === 0 || links[0].validityMinutes === 60, true);
  await api.offerService.startPayment(placed.body.data.orderId);
  assert.equal(links[links.length - 1].validityMinutes, 60);
  assert.equal(mails.length, 0);
  const facts = paymentLinkFacts({ url: 'u', label: 'l' });
  assert.equal(facts.vars.linkValidity, 'une heure');
  assert.equal(paymentLinkFacts({ url: 'u', label: 'l', language: 'en', validityMinutes: 2880 }).vars.linkValidity, '48 hours');
}));

test('rule 16: the default template carries the token in both languages', () => {
  const t = DEFAULT_TEMPLATES.find((x) => x.stableKey === 'voucher_payment_link');
  assert.match(t.body, /valable \{\{linkValidity\}\}\./);
  assert.match(t.bodyEn, /valid for \{\{linkValidity\}\}\./);
});

test('rule 16: the migration swaps the shipped sentence only, and a rewritten sentence stays', () => {
  const rows = [];
  const makeDb = (row) => ({
    prepare: (sql) => (sql.startsWith('SELECT') ? { get: () => row } : { run: (b, e, id) => rows.push([b, e, id]) }),
  });
  const shipped = { id: 1, body: 'A\nLe lien reste valable une heure. B', bodyEn: 'The link stays valid for one hour. C' };
  assert.equal(runMigration(makeDb(shipped)).updated, true);
  assert.deepEqual(rows[0].slice(0, 2), ['A\nLe lien reste valable {{linkValidity}}. B', 'The link stays valid for {{linkValidity}}. C']);
  const custom = { id: 2, body: 'Le lien dure 1 h.', bodyEn: null };
  assert.equal(runMigration(makeDb(custom)).updated, false);
  assert.equal(runMigration(makeDb(undefined)).updated, false);
});
