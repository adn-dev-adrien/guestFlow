// specs/site/site-outside-resource-booking.md rule 39 — a TERMS_OUTDATED refusal of the voucher purchase (`POST /orders`) and of « Mon bain » (`/use/confirm`) names the CURRENT version
// (`details: [{ field: 'terms', currentVersionId, currentVersion }]`), so the site's block adopts it instead of re-sending the outdated id forever.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./campaignFixtures');
const sale = require('./giftVoucherFixtures');
const campaignRules = require('../campaignRules');
const { buildPublicUseController } = require('../controllers/publicUseController');
const use = require('./useFixture');
const sdk = require('../../sdk');

const ids = fx.seedCatalogue();
const offerOfBath = use.bookingOffer();
const shop = fx.openShop({ resources: () => offerOfBath.offer, payments: use.paymentLinks().payments });
const { api } = shop;
api.campaigns.insert(campaignRules.validateCampaign(fx.bathCampaign(ids), fx.rulesContext(api)).value);

test('rule 39 — the order endpoint answers an outdated version with the current one in its details; a missing version names only the field', async () => {
  const server = await fx.serve(api);
  try {
    const place = async (termsVersionId, ip) => (await server.call('POST', '/public/v1/gift-vouchers/orders', {
      slug: 'bain-jour', recipientFirstName: 'Marie', recipientLastName: 'Durand', email: 'paul@example.test', termsVersionId, ...sale.solvedProof({ ip }),
    }, { 'x-test-ip': ip }));
    const outdated = await place(4, '10.0.9.1');
    assert.deepEqual([outdated.status, outdated.body.error.code], [400, 'TERMS_OUTDATED']);
    assert.deepEqual(outdated.body.error.details, [{ field: 'terms', currentVersionId: 9, currentVersion: 1 }]);
    const missing = await place(undefined, '10.0.9.2');
    assert.deepEqual([missing.body.error.code, missing.body.error.details], ['TERMS_NOT_ACCEPTED', [{ field: 'terms' }]]);
  } finally {
    await server.close();
  }
});

test('rule 39 — « Mon bain » refuses an outdated version with the current one, and its controller puts it in the details', async () => {
  const out = api.offerService.issueDirect({
    request: { slug: 'bain-jour' },
    parties: { recipientFirstName: 'Léa', recipientLastName: 'Martin', senderName: 'Paul', message: '', email: 'paul@example.test', language: 'fr' },
    outcome: 'paid', paymentMethod: 'cash', actor: 'user:7',
  });
  const code = sdk.coreModule('encryption').safeDecrypt(api.vouchers.find(out.voucherId).codeEncrypted).value;
  const refusal = await api.useService.confirm({
    // date-literal-ok: the terms version is judged before the slot, so the refusal never reaches the date.
    code, start: '2026-11-17T10:00', email: 'lea@example.test', phone: '06 12 34 56 78', termsVersionId: 3, visitor: { ip: '10.0.0.9' },
  });
  assert.deepEqual([refusal.ok, refusal.code, refusal.field, refusal.currentVersionId, refusal.currentVersion], [false, 'TERMS_OUTDATED', 'terms', 9, 1]);
  const sent = [];
  const controller = buildPublicUseController({
    useService: { confirm: async () => refusal },
    proof: () => ({ ok: true }),
    respond: { ok: () => {}, fail: (res, status, errorCode, message, details) => sent.push({ status, errorCode, details }) },
    siteOrigin: () => 'https://site.example.test',
  });
  // date-literal-ok: the controller refuses on the terms before it reads the slot.
  await controller.confirm({ body: { code: 'X', start: '2026-11-17T10:00' }, visitor: {} }, { set() {} });
  assert.deepEqual(sent, [{ status: 400, errorCode: 'TERMS_OUTDATED', details: [{ field: 'terms', currentVersionId: 9, currentVersion: 1 }] }]);
});
