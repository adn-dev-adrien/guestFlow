// specs/site/site-outside-resource-booking.md rule 41 (amended 2026-11-28, loop R2, RR2-10 and RR2-16) — on the English voucher answers the operator's own texts are never rewritten by
// the sentence table (an add-on « Plateau en soirée » stays as written, a campaign « Bain en soirée » too), and the bath and the options follow the translation catalogue
// (English when it has one, French otherwise; campaign titles untouched). The French answer is unchanged.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./campaignFixtures');
const sale = require('./giftVoucherFixtures');
const sdk = require('../../sdk');
const campaignRules = require('../campaignRules');
const texts = require('../publicTextsEn');
const use = require('./useFixture');

const ids = fx.seedCatalogue();
const offerOfBath = use.bookingOffer();
const shop = fx.openShop({ resources: () => offerOfBath.offer, payments: use.paymentLinks().payments });
const { api } = shop;
api.campaigns.insert(campaignRules.validateCampaign(fx.bathCampaign(ids, { periods: ['week', 'weekend'] }), fx.rulesContext(api)).value);
const issued = api.offerService.issueDirect({
  request: { slug: 'bain-jour', period: 'week' },
  parties: { recipientFirstName: 'Léa', recipientLastName: 'Martin', senderName: 'Paul', message: '', email: 'paul@example.test', language: 'fr' },
  outcome: 'paid', paymentMethod: 'cash', actor: 'user:7',
});
const code = sdk.coreModule('encryption').safeDecrypt(api.vouchers.find(issued.voucherId).codeEncrypted).value;
let visitors = 0;

const translate = (entryKey, kind, sourceText, text) => {
  fx.db.prepare('INSERT OR REPLACE INTO translation_entries (entryKey, kind, sourceId, sourceText, seenAt) VALUES (?, ?, 0, ?, ?)').run(entryKey, kind, sourceText, 'x');
  fx.db.prepare("INSERT OR REPLACE INTO translation_values (entryKey, lang, text, sourceAtTime) VALUES (?, 'en', ?, ?)").run(entryKey, text, sourceText);
};

const names = { optionTitle: (id, fr) => (id === 7 ? 'Towel hire' : fr), resourceName: (id, fr) => (id === 2 ? 'Nordic bath' : fr) };

test('RR2-16 — a resource named like a service sentence keeps its name and still follows the catalogue', () => {
  const node = { kind: 'session', articleRef: 'resource:9', label: 'Bain en soirée · journée' };
  assert.equal(texts.localize(node, 'en', { names: { ...names, resourceName: (id) => (id === 9 ? 'Evening bath' : 'x') } }).label, 'Evening bath · day');
  assert.equal(texts.localize(node, 'en', { names }).label, 'Bain en soirée · day');
});

test('RR2-16 — an extra-time line names the service, not the bath: « Extra time · 1 h » with or without the catalogue', () => {
  const node = { kind: 'extra', articleRef: 'resource:2', label: 'Temps supplémentaire · 1 h' };
  assert.equal(texts.localize(node, 'en', { names }).label, 'Extra time · 1 h');
  assert.equal(texts.localize(node, 'en', {}).label, 'Extra time · 1 h');
  assert.equal(texts.localize(node, 'fr', { names }).label, 'Temps supplémentaire · 1 h');
});

test('RR2-10 — an option, an add-on and a campaign title that look like a service sentence stay as the operator wrote them', () => {
  const answer = {
    contents: [
      { kind: 'session', articleRef: 'resource:2', label: 'Bain nordique', detail: '2 h en journée · semaine', qty: 1 },
      { kind: 'addOn', articleRef: 'option:9', label: 'Plateau en soirée', detail: null, qty: 1 },
    ],
    lines: [{ kind: 'amount', label: 'Bain en soirée', detail: null, qty: 1 }],
    addOns: [{ articleRef: 'option:9', label: 'Plateau en soirée', unitLabel: 'plateau' }],
  };
  const en = texts.localize(answer, 'en');
  assert.equal(en.contents[1].label, 'Plateau en soirée');
  assert.equal(en.addOns[0].label, 'Plateau en soirée');
  assert.equal(en.lines[0].label, 'Bain en soirée');
  assert.equal(en.contents[0].detail, '2 h in the daytime · week', 'the session detail is still English');
});

test('RR2-16 — with the catalogue, the bath and the options are English when translated and French when not; a campaign title never changes', () => {
  const answer = {
    resource: { id: 2, name: 'Bain nordique' },
    contents: [
      { kind: 'session', articleRef: 'resource:2', label: 'Bain nordique', detail: '2 h en journée', qty: 1 },
      { kind: 'option', articleRef: 'option:7', label: 'Location de serviette', detail: null, qty: 1 },
      { kind: 'option', articleRef: 'option:8', label: 'Planche apéro', detail: null, qty: 1 },
    ],
    lines: [
      { kind: 'session', articleRef: 'resource:2', label: 'Bain nordique · journée · semaine', detail: 'Jour · 1 h × 50,00 €' },
      { kind: 'amount', label: 'Bain nordique', detail: null },
    ],
    resourceName: 'Bain nordique', resourceId: 2,
  };
  const en = texts.localize(answer, 'en', { names });
  assert.equal(en.resource.name, 'Nordic bath');
  assert.deepEqual(en.contents.map((c) => c.label), ['Nordic bath', 'Towel hire', 'Planche apéro']);
  assert.equal(en.lines[0].label, 'Nordic bath · day · week');
  assert.equal(en.lines[1].label, 'Bain nordique', 'a campaign amount line is the campaign title');
  assert.equal(en.resourceName, 'Nordic bath');
  const fr = texts.localize(answer, 'fr', { names });
  assert.equal(fr.resource.name, 'Bain nordique');
});

test('RR2-16 — « Mon bain » in English reads the catalogue; in French it does not; the stored contents stay French', async () => {
  translate(`resource:${ids.bath}:name`, 'resource.name', 'Bain nordique', 'Nordic bath');
  translate(`option:${ids.board}:title`, 'option.title', 'Planche apéro', 'Aperitif board');
  const server = await fx.serve(api);
  try {
    const ask = async (lang) => {
      visitors += 1;
      const ip = `10.0.9.${visitors}`;
      return (await server.call('POST', '/public/v1/gift-vouchers/use', { code, ...(lang ? { lang } : {}), ...sale.solvedProof({ ip }) }, { 'x-test-ip': ip })).body.data;
    };
    const en = await ask('en');
    assert.equal(en.resource.name, 'Nordic bath');
    assert.equal(en.contents[0].label, 'Nordic bath');
    assert.equal(en.contents[1].label, 'Aperitif board');
    const fr = await ask(null);
    assert.equal(fr.resource.name, 'Bain nordique');
    assert.equal(fr.contents[1].label, 'Planche apéro');
  } finally {
    await server.close();
  }
});
