// specs/site/site-outside-resource-booking.md rule 46 (§3.L) — the opening answer of a voucher carries, beside `addOns`, each entry's category and alwaysVisible and `addOnGroups` in the campaign's order.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./campaignFixtures');
const sdk = require('../../sdk');
const campaignRules = require('../campaignRules');
const use = require('./useFixture');

const ids = fx.seedCatalogue();
const wine = fx.option({ title: 'Vin', price: 8, vatClass: 'drinks', category: 'Boissons' });
const cake = fx.option({ title: 'Gâteau', price: 6, category: 'Restauration', alwaysVisible: 1 });
const candle = fx.option({ title: 'Bougie bain', price: 3, vatClass: 'options' });
const offerOfBath = use.bookingOffer();
const { api } = fx.openShop({ resources: () => offerOfBath.offer, payments: use.paymentLinks().payments });
const refs = [`option:${wine}`, `option:${cake}`, `option:${candle}`];
const checked = campaignRules.validateCampaign(fx.bathCampaign(ids, { addOns: refs }), fx.rulesContext(api));
assert.equal(checked.ok, true, JSON.stringify(checked.errors));
api.campaigns.insert(checked.value);

test('rule 46 — the opening answer groups the offered add-ons: ungrouped first, then the categories in the campaign order, with category and alwaysVisible on each entry', () => {
  const out = api.offerService.issueDirect({
    request: { slug: 'bain-jour' },
    parties: { recipientFirstName: 'Léa', recipientLastName: 'Martin', senderName: 'Paul', message: '', email: '', language: 'fr' },
    outcome: 'paid', paymentMethod: 'cash', actor: 'user:7', admin: true,
  });
  assert.equal(out.ok, true, JSON.stringify(out));
  const code = sdk.coreModule('encryption').safeDecrypt(api.vouchers.find(out.voucherId).codeEncrypted).value;
  const { data } = api.useService.open({ code, visitor: { ip: '10.0.0.9' } });
  assert.deepEqual(data.addOns.map((a) => [a.articleRef, a.category, a.alwaysVisible]), [[refs[0], 'Boissons', false], [refs[1], 'Restauration', false], [refs[2], '', false]]);
  assert.deepEqual(data.addOnGroups, [
    { category: '', articleRefs: [refs[2]] },
    { category: 'Boissons', articleRefs: [refs[0]] },
    { category: 'Restauration', articleRefs: [refs[1]] },
  ]);
});
