// specs/gift-vouchers/gift-voucher-campaigns.md rule 37 — a voucher order accepts the CURRENT terms of its campaign's activity (the lodging terms for a lodging campaign, the resource's for
// a composed one) through the core's record, with the visitor's address and agent; a bath cannot be sold before its terms are published; the operator's payment link records
// the acceptance at the payment, channel « lien de paiement »; 
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { shimReadViews } = require('../../../tests/readViewsFixture');
const { testDb, insertRow } = require('../../../tests/testDb');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./campaignFixtures');
const sale = require('./giftVoucherFixtures');
const { termsStub } = require('./termsFixture');
const campaignRules = require('../campaignRules');

const ids = fx.seedCatalogue();
const published = {};
const terms = termsStub(published);
const shop = fx.openShop({ terms });
const { api, db } = shop;
const checked = campaignRules.validateCampaign(fx.bathCampaign(ids), fx.rulesContext(api));
const bath = api.campaigns.find(api.campaigns.insert(checked.value));
let visitors = 0;

/** One shop for the suite; each test states which terms are published (an activity → its current version id). */
async function withShop(versions, fn) {
  Object.keys(published).forEach((key) => delete published[key]);
  Object.assign(published, versions);
  terms.accepted.length = 0;
  db.prepare('DELETE FROM gift_voucher_orders').run();
  const server = await fx.serve(api);
  const place = (body = {}) => {
    visitors += 1;
    const ip = `10.0.2.${visitors}`;
    return server.call('POST', '/public/v1/gift-vouchers/orders', {
      slug: bath.slug, recipientFirstName: 'Marie', recipientLastName: 'Durand', senderName: 'Paul', email: 'paul@example.test', language: 'fr', ...body, ...sale.solvedProof({ ip }),
    }, { 'x-test-ip': ip });
  };
  try { await fn({ ...shop, terms, bath, server, place }); } finally { await server.close(); }
}

const orders = (db) => db.prepare('SELECT * FROM gift_voucher_orders ORDER BY id').all();

test('a composed campaign asks the resource terms: not sent is TERMS_NOT_ACCEPTED, another version TERMS_OUTDATED, and no order is stored for a refusal', () => withShop({ lodging: 4, resource: 9 }, async ({ place, db, terms }) => {
  const missing = await place();
  assert.deepEqual([missing.status, missing.body.error.code], [400, 'TERMS_NOT_ACCEPTED']);
  const outdated = await place({ termsVersionId: 4 });
  assert.deepEqual([outdated.status, outdated.body.error.code], [400, 'TERMS_OUTDATED'], 'the lodging version is not the resource’s');
  assert.deepEqual(orders(db), []);
  assert.deepEqual(terms.accepted, []);
}));

test('the current version of the campaign’s activity is recorded through the core: activity, order, channel « site », the visitor’s address and agent', () => withShop({ lodging: 4, resource: 9 }, async ({ place, db, terms, server }) => {
  const res = await server.call('POST', '/public/v1/gift-vouchers/orders', {
    slug: 'bain-jour', recipientFirstName: 'Marie', recipientLastName: 'Durand', email: 'paul@example.test', termsVersionId: 9, ...sale.solvedProof({ ip: '10.0.3.1' }),
  }, { 'x-test-ip': '10.0.3.1' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const [row] = orders(db);
  assert.deepEqual(terms.accepted, [{
    activity: 'resource', versionId: 9, subjectType: 'voucherOrder', subjectRef: row.id, channel: 'site', ip: '10.0.3.1', userAgent: null, pluginVersion: null,
  }]);
  assert.deepEqual([row.termsVersionId, row.termsAcceptedAt], [null, null], 'the order’s old columns are no longer written');
  assert.ok((await place({ termsVersionId: 9 })).status === 201);
}));

test('a lodging campaign asks the lodging terms; with none published it asks nothing and records nothing', async () => {
  await withShop({ lodging: 4, resource: 9 }, async ({ server, terms }) => {
    const order = (termsVersionId) => server.call('POST', '/public/v1/gift-vouchers/orders', {
      slug: 'sejour', amountCents: 15000, recipientFirstName: 'Marie', recipientLastName: 'Durand', email: 'paul@example.test', termsVersionId, ...sale.solvedProof({ ip: '10.0.4.1' }),
    }, { 'x-test-ip': '10.0.4.1' });
    assert.equal((await order(9)).body.error.code, 'TERMS_OUTDATED');
    assert.equal((await order(4)).status, 201);
    assert.deepEqual(terms.accepted.map((a) => [a.activity, a.versionId]), [['lodging', 4]]);
  });
  await withShop({ resource: 9 }, async ({ server, terms, db }) => {
    const res = await server.call('POST', '/public/v1/gift-vouchers/orders', {
      slug: 'sejour', amountCents: 15000, recipientFirstName: 'Marie', recipientLastName: 'Durand', email: 'paul@example.test', ...sale.solvedProof({ ip: '10.0.4.2' }),
    }, { 'x-test-ip': '10.0.4.2' });
    assert.equal(res.status, 201, 'lodging behaves as before');
    assert.deepEqual([terms.accepted, orders(db).length], [[], 1]);
  });
});

test('specs/gift-vouchers/gift-voucher-campaigns.md rule 60 — a bath cannot be sold before its terms are published: the order is refused with a sentence, the offer leaves the campaign out, the lodging campaign stays', () => withShop({ lodging: 4 }, async ({ place, db, server }) => {
  const res = await place({ termsVersionId: 9 });
  assert.deepEqual([res.status, res.body.error.code], [409, 'TERMS_UNPUBLISHED']);
  assert.equal(res.body.error.message, 'Ce bon ne peut pas encore être vendu : les conditions de l’activité ne sont pas encore publiées.');
  assert.deepEqual(orders(db), []);
  const offer = (await server.call('GET', '/public/v1/gift-vouchers/offer', undefined, { 'x-test-ip': '10.0.5.1' })).body.data;
  assert.deepEqual(offer.campaigns.map((c) => c.slug), ['sejour']);
  const english = await server.call('POST', '/public/v1/gift-vouchers/orders', {
    slug: 'bain-jour', recipientFirstName: 'Marie', recipientLastName: 'Durand', email: 'paul@example.test', language: 'en', ...sale.solvedProof({ ip: '10.0.5.2' }),
  }, { 'x-test-ip': '10.0.5.2' });
  assert.equal(english.body.error.message, 'This voucher cannot be sold yet: the terms of the activity are not published yet.');
}));

test('the operator’s payment link records the acceptance at the payment, channel « lien de paiement », for the campaign’s activity — once, and never for a site order', () => withShop({ lodging: 4, resource: 9 }, async ({ server, api, terms, place }) => {
  const sent = await server.call('POST', '/api/gift-vouchers', { slug: 'bain-jour', outcome: 'link', email: 'paul@example.test', recipientFirstName: 'Marie', recipientLastName: 'Durand' });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.deepEqual(terms.accepted, [], 'nothing is accepted by sending the link');
  const { orderId } = sent.body;
  const paidLink = () => api.orderPaid({ ref: String(orderId), linkId: 91, amountCents: sent.body.totalCents });
  paidLink();
  paidLink();
  assert.deepEqual(terms.accepted.map((a) => [a.activity, a.versionId, a.subjectType, a.subjectRef, a.channel]), [['resource', 9, 'voucherOrder', orderId, 'payment-link']]);
  const site = (await place({ termsVersionId: 9 })).body.data;
  terms.accepted.length = 0;
  api.orderPaid({ ref: String(site.orderId), linkId: 92, amountCents: sent.body.totalCents });
  assert.deepEqual(terms.accepted, [], 'a site order recorded its own when it was placed');
}));
