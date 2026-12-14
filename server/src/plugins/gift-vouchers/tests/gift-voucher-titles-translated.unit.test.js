// specs/gift-vouchers/gift-voucher-titles-translated.md rules 6-8 — the campaign names of the gift-vouchers plugin in the translation catalogue: one-shots left out,
// a renamed campaign flagged to re-check, the English answers of the offer and of the order status naming a campaign by its English title (French when untranslated),
// the French answers unchanged, and the voucher itself keeping the French title.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./campaignFixtures');
const sale = require('./giftVoucherFixtures');
const campaignRules = require('../campaignRules');
const { campaignTitleKey, KIND } = require('../translationKeys');
const translationsModel = require('../../../domains/emails/models/translationsModel');

const ids = fx.seedCatalogue();
const shop = fx.openShop();
const { api, db } = shop;
const bath = api.campaigns.find(api.campaigns.insert(campaignRules.validateCampaign(fx.bathCampaign(ids), fx.rulesContext(api)).value));
const draft = api.campaigns.find(api.campaigns.insert(campaignRules.validateCampaign(
  fx.bathCampaign(ids, { name: 'Brouillon', title: 'Un bain en brouillon', state: 'draft', slug: 'bain-brouillon' }), fx.rulesContext(api),
).value));
const oneShot = api.campaigns.find(api.campaigns.insert(campaignRules.validateCampaign(
  fx.bathCampaign(ids, { name: 'Sur mesure', title: 'Bain pour Marie', slug: 'bain-sur-mesure' }), fx.rulesContext(api),
).value));
db.prepare('UPDATE gift_voucher_campaigns SET oneShot = 1, slug = NULL WHERE id = ?').run(oneShot.id);

const model = translationsModel.create(db);
const translate = (campaign, text) => {
  db.prepare('INSERT OR REPLACE INTO translation_entries (entryKey, kind, sourceId, sourceText, seenAt) VALUES (?, ?, NULL, ?, ?)')
    .run(campaignTitleKey(campaign.id), KIND, campaign.title, 'x');
  db.prepare("INSERT OR REPLACE INTO translation_values (entryKey, lang, text, sourceAtTime) VALUES (?, 'en', ?, ?)")
    .run(campaignTitleKey(campaign.id), text, campaign.title);
};
const clearTranslations = () => { db.prepare('DELETE FROM translation_values').run(); db.prepare('DELETE FROM translation_entries').run(); };

test('rule 6 — the source lists every non-one-shot campaign, whatever its state, with its title; a one-shot is left out', () => {
  const titles = api.campaigns.titles();
  assert.deepEqual(titles.filter((c) => [bath.id, draft.id].includes(c.id)), [
    { id: bath.id, title: 'Un bain nordique' },
    { id: draft.id, title: 'Un bain en brouillon' },
  ]);
  assert.ok(!titles.some((c) => c.id === oneShot.id), 'a one-shot is bound to its voucher and never collected');
  assert.equal(campaignTitleKey(bath.id), `gift-vouchers:campaign:${bath.id}:title`);
});

test('rule 6 — a renamed campaign keeps its translation and is flagged « à revérifier »', () => {
  clearTranslations();
  translate(bath, 'A nordic bath');
  db.prepare('UPDATE gift_voucher_campaigns SET title = ? WHERE id = ?').run('Un bain nordique renommé', bath.id);
  model.collect(api.campaigns.titles().map((c) => ({ entryKey: campaignTitleKey(c.id), kind: KIND, sourceId: null, sourceText: c.title })));
  const entry = model.listEntries().find((e) => e.entryKey === campaignTitleKey(bath.id));
  assert.equal(entry.values.en.text, 'A nordic bath');
  assert.notEqual(entry.values.en.sourceAtTime, entry.sourceText);
  db.prepare('UPDATE gift_voucher_campaigns SET title = ? WHERE id = ?').run('Un bain nordique', bath.id);
  clearTranslations();
});

test('rule 7 — GET /offer in English names a campaign by its English title when translated and by its French one otherwise; French is unchanged', async () => {
  clearTranslations();
  const server = await fx.serve(api);
  try {
    const read = async (query) => (await server.call('GET', `/public/v1/gift-vouchers/offer${query}`, undefined, { 'x-test-ip': '10.0.6.1' })).body.data;
    const titleOf = (data, slug) => data.campaigns.find((c) => c.slug === slug).title;
    assert.equal(titleOf(await read('?lang=en'), 'bain-jour'), 'Un bain nordique', 'untranslated: the French title, never empty');
    translate(bath, 'Nordic bath by day');
    assert.equal(titleOf(await read('?lang=en'), 'bain-jour'), 'Nordic bath by day');
    assert.equal(titleOf(await read(''), 'bain-jour'), 'Un bain nordique', 'the French answer does not read the catalogue');
  } finally {
    await server.close();
  }
});

test('rule 7 — the order status in English carries the English campaign title; in French, and in the stored voucher, the French one (rule 8)', async () => {
  clearTranslations();
  translate(bath, 'Nordic bath by day');
  const server = await fx.serve(api);
  try {
    const placed = (await server.call('POST', '/public/v1/gift-vouchers/orders', {
      slug: bath.slug, recipientFirstName: 'Marie', recipientLastName: 'Durand', senderName: 'Paul', message: '', email: 'paul@example.test', language: 'en', termsVersionId: 9, ...sale.solvedProof({ ip: '10.0.6.2' }),
    }, { 'x-test-ip': '10.0.6.2' })).body.data;
    const amount = db.prepare('SELECT amountCents FROM gift_voucher_orders WHERE id = ?').get(placed.orderId).amountCents;
    api.orderPaid({ ref: String(placed.orderId), linkId: 31, amountCents: amount });
    const status = async (lang) => (await server.call('GET', `/public/v1/gift-vouchers/orders/${placed.orderId}?token=${placed.token}${lang}`, undefined, { 'x-test-ip': '10.0.6.3' })).body.data;
    assert.equal((await status('&lang=en')).voucher.title, 'Nordic bath by day');
    assert.equal((await status('')).voucher.title, 'Un bain nordique');
    assert.equal(api.campaigns.find(bath.id).title, 'Un bain nordique', 'the campaign — and so the card back, the PDF and the mail — keeps the French title');
  } finally {
    await server.close();
  }
});

test('rule 7 — the amount line of a lodging voucher priced in English carries the English title; in French, the French one', async () => {
  clearTranslations();
  const lodging = api.campaigns.firstLodging();
  translate(lodging, 'Gift voucher');
  const server = await fx.serve(api);
  try {
    const price = async (lang) => (await server.call('POST', '/public/v1/gift-vouchers/offer/price', { slug: lodging.slug, amountCents: 10000, ...lang }, { 'x-test-ip': '10.0.6.4' })).body.data;
    const amountLabel = (data) => data.lines.find((l) => l.kind === 'amount').label;
    assert.equal(amountLabel(await price({ lang: 'en' })), 'Gift voucher');
    assert.equal(amountLabel(await price({})), lodging.title);
  } finally {
    await server.close();
  }
});
