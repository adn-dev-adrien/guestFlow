// specs/site/site-outside-resource-booking.md rule 41 — the public voucher endpoints answer in the page's language (`lang=en`): the refusals of « Mon bain » and of the sale, the band and period
// words, the period hints and the labels of a session's contents. The French answer — the default, and what a connector that does not state a language reads — is unchanged.
// specs/tech/server-test-isolation.md rule 25 — no premise rests on the real date.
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

async function ask(server, route, body, lang) {
  visitors += 1;
  const ip = `10.0.7.${visitors}`;
  return server.call('POST', `/public/v1/gift-vouchers/${route}`, {
    code, ...(lang ? { lang } : {}), ...body, ...sale.solvedProof({ ip }),
  }, { 'x-test-ip': ip });
}

test('rule 41 — « Mon bain » says its contents and its refusals in English when asked, and in French otherwise', async () => {
  const server = await fx.serve(api);
  try {
    const en = (await ask(server, 'use', {}, 'en')).body.data;
    assert.match(en.contents[0].detail, /^2 h in the daytime · week/);
    const fr = (await ask(server, 'use', {})).body.data;
    assert.match(fr.contents[0].detail, /^2 h en journée · semaine/);
    const refusedEn = await ask(server, 'use/quote', { start: 'nope' }, 'en');
    assert.deepEqual([refusedEn.body.error.code, refusedEn.body.error.message], ['SLOT_INVALID', 'Invalid slot.']);
    const refusedFr = await ask(server, 'use/quote', { start: 'nope' });
    assert.equal(refusedFr.body.error.message, 'Créneau invalide.');
    const unknown = await server.call('POST', '/public/v1/gift-vouchers/use', { code: 'AAAA', lang: 'en', ...sale.solvedProof({ ip: '10.0.7.99' }) }, { 'x-test-ip': '10.0.7.99' });
    assert.equal(unknown.body.error.message, 'Code mistyped: please check every character.');
  } finally {
    await server.close();
  }
});

test('rule 41 — the offer carries its band, period labels and period hints in English, the hints naming public holidays', async () => {
  const server = await fx.serve(api);
  try {
    const read = async (query) => (await server.call('GET', `/public/v1/gift-vouchers/offer${query}`, undefined, { 'x-test-ip': '10.0.7.200' })).body.data;
    const campaign = (await read('?lang=en')).campaigns.find((c) => c.slug === 'bain-jour');
    assert.equal(campaign.band.label, 'day');
    assert.deepEqual(campaign.periods.map((p) => p.label).sort(), ['week', 'weekend']);
    campaign.periods.forEach((p) => assert.match(p.hint, /^(Week|Weekend):/));
    assert.match(campaign.periods.find((p) => p.period === 'week').hint, /public holidays excepted/);
    const french = (await read('')).campaigns.find((c) => c.slug === 'bain-jour');
    assert.equal(french.band.label, 'journée');
    assert.match(french.periods[0].hint, /^Semaine|^Week-end/);
  } finally {
    await server.close();
  }
});

test('rule 41 — the sentences that carry a figure, a date or a name keep them in English', () => {
  const say = (result) => texts.messageOf(result, 'en');
  assert.equal(say({ code: 'VOUCHER_EXPIRED', message: 'Ce bon a expiré le 15/11/2027.' }), 'This voucher expired on 15 November 2027.');
  assert.equal(say({ code: 'VOUCHER_EXHAUSTED', message: 'Ce bon a déjà été utilisé le 02/03/2027.' }), 'This voucher was already used on 2 March 2027.');
  // date-literal-ok: the text of a refusal, translated by a pure function; nothing compares it with today.
  assert.equal(say({ code: 'BEYOND_HORIZON', message: 'Réservable jusqu’au 15 février 2027.', horizonUntil: '2027-02-15' }), 'Bookable until 15 February 2027.');
  assert.equal(say({ code: 'PEOPLE_INVALID', message: 'Nombre de personnes : de 1 à 8.' }), 'Number of people: from 1 to 8.');
  assert.equal(say({ code: 'PERIOD_TOO_LONG', message: 'Période trop longue : 62 jours au plus.' }), 'Period too long: 62 days at most.');
  assert.equal(say({ code: 'ADDON_QTY_INVALID', message: 'Option choisie : la quantité de « Boisson » va de 1 à 20.' }), 'Chosen option: the quantity of “Boisson” goes from 1 to 20.');
  assert.equal(say({ code: 'VOUCHER_WRONG_KIND', message: 'Ce bon est valable pour « Bain nordique », pas pour un séjour.' }), 'This voucher is valid for “Bain nordique”, not for a stay.');
  assert.equal(say({ code: 'SESSION_STEP', message: '« Bain » se réserve par tranches de 60 min : 45 min ne convient pas.' }), '“Bain” is booked in steps of 60 min: 45 min does not fit.');
  assert.equal(say({ code: 'SLOT_UNAVAILABLE', message: 'Ce créneau est passé.' }), 'This slot has already passed.');
  assert.equal(say({ code: 'SESSION_OUT_OF_BAND', message: '« Bain » : 4 h ne tiennent pas dans la journée (10:00–19:00).' }), 'This duration does not fit in the day or evening band.');
  assert.equal(texts.messageOf({ code: 'X', message: 'Ce bon a expiré.' }, 'fr'), 'Ce bon a expiré.', 'French is what the service wrote');
  assert.equal(say({ code: 'UNKNOWN_CODE', message: 'Une phrase inconnue.' }), 'Une phrase inconnue.', 'a sentence the table does not know is left as written');
  const recap = texts.localize({ supplement: { label: 'Supplément soirée', cents: 2000 }, gifts: [{ label: 'Heure offerte', detail: '1 h' }], extras: [{ label: 'Temps supplémentaire · 1 h 30' }] }, 'en');
  assert.deepEqual([recap.supplement.label, recap.gifts[0].label, recap.extras[0].label], ['Evening supplement', 'Complimentary hour', 'Extra time · 1 h 30']);
});

test('rule 41 — the priced lines of the offer and the recap of a use quote carry no French band word in English', async () => {
  const server = await fx.serve(api);
  try {
    const price = async (lang, body) => (await server.call('POST', `/public/v1/gift-vouchers/offer/price${lang ? '?lang=en' : ''}`, body, { 'x-test-ip': `10.0.8.${visitors += 1}` })).body;
    const en = (await price(true, { slug: 'bain-jour', period: 'weekend' })).data.lines[0];
    assert.match(en.label, / · day · weekend$/);
    assert.doesNotMatch(en.detail, /Jour|Soir/);
    assert.match(en.detail, /^Day · 1 h × /);
    const fr = (await price(false, { slug: 'bain-jour', period: 'weekend' })).data.lines[0];
    assert.match(fr.label, / · journée · week-end$/);
    assert.match(fr.detail, /^Jour · /);
    const refused = (await price(true, { slug: 'bain-jour', period: 'weekend', addOns: [{ articleRef: 'nope:1' }] })).error;
    assert.equal(refused.message, 'Chosen option: “nope:1” is not offered.');
    assert.equal(texts.messageOf({ code: 'ADDON_NOT_OFFERED', message: 'autre' }, 'en'), 'This option is not offered with this voucher.');
    const tuesday = new Date(shop.clock.at.getTime() + 8 * 86400000); // the suite's own clock: the horizon is judged against it, never the real today
    tuesday.setUTCDate(tuesday.getUTCDate() + ((2 - tuesday.getUTCDay() + 7) % 7));
    const quote = (await ask(server, 'use/quote', { start: `${tuesday.toISOString().slice(0, 10)}T18:00` }, 'en')).body;
    assert.ok(quote.data, JSON.stringify(quote));
    assert.match(quote.data.included[0].detail, /^Day · 18:00–19:00 · 1 h × .* ; Evening · 19:00–20:00/);
  } finally {
    await server.close();
  }
});

test('rule 41 — the band words of a session detail and the drink gift are said in English; the French text is untouched', () => {
  const recap = texts.localize({ included: [{ label: 'Bain · 2 h', detail: 'Jour · 18:00–19:00 · 1 h × 50,00 € ; Soir · 19:00–20:00 · 1 h × 63,00 €' }], gifts: [{ label: 'Boisson offerte', detail: null }] }, 'en');
  assert.equal(recap.included[0].detail, 'Day · 18:00–19:00 · 1 h × 50,00 € ; Evening · 19:00–20:00 · 1 h × 63,00 €');
  assert.equal(recap.gifts[0].label, 'Complimentary drink');
  assert.equal(texts.localize({ label: 'Bain nordique · soirée' }, 'en').label, 'Bain nordique · evening');
  assert.equal(texts.localize({ a: 'Jour · 1 h' }, 'fr').a, 'Jour · 1 h');
});
