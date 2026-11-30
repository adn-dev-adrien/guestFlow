// specs/site/site-outside-resource-booking.md rule 41 — `/public/v1/sessions/*` answers in the page's language (`lang=en`): the refusals and the band words of a recap are English, and the
// French answer — the default, and what a connector that does not state a language reads — is unchanged. The recap stored with an order stays French (the mail and the back-office read it).
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createSessionOrdersModel } = require('../sessionOrdersModel');
const { createPublicSessionService } = require('../publicSessionService');
const { buildPublicSessionController } = require('../publicSessionController');
const texts = require('../publicTextsEn');

const bath = fx.newResource({ hourlyEveningStart: '20:00', sessionMaxPeople: 8 });
const version = fx.publishTerms();
const orders = createSessionOrdersModel(fx.db, { now: () => fx.NOW });
const service = createPublicSessionService({
  db: fx.db,
  offer: fx.offer,
  orders,
  terms: fx.ctx.terms,
  payments: { saleLink: async () => ({ linkId: 1, url: 'https://pay.example.test/1' }), refreshLink: async () => 'open', withdrawLink: async () => 'cancelled' },
  engine: { quote: (request) => fx.standaloneSale.quote(request) },
  suggest: () => [],
  notify: () => {},
  sendTemplate: async () => {},
  address: () => '1 chemin du Lac',
  companyName: () => 'Solio',
  basketSource: 'outsideSession',
  now: () => fx.NOW,
});

const answers = [];
const controller = buildPublicSessionController({
  service,
  proof: () => ({ ok: true }),
  respond: { ok: (res, data) => answers.push({ data }), fail: (res, status, code, message, details) => answers.push({ status, code, message, details }) },
  siteOrigin: () => 'https://site.example.test',
});
const call = async (route, body, lang) => {
  answers.length = 0;
  await controller[route]({ body, query: lang ? { lang } : {}, visitor: { ip: '203.0.113.9' }, params: body && body.ref ? { ref: body.ref } : {} }, { set() {} });
  return answers[0];
};
const contact = {
  resourceId: bath, start: `${fx.DAY}T10:00`, minutes: 60, firstName: 'Marie', lastName: 'Dupont', email: 'marie@example.test', phone: '06 12 34 56 78', people: 2, termsVersionId: version.id,
};

test('rule 41 — a recap names its bands in English on an English page, in French otherwise', async () => {
  const french = await call('quote', { ...contact, start: `${fx.DAY}T19:00`, minutes: 120 });
  assert.deepEqual(french.data.parts.map((p) => p.label.split(' · ')[1]), ['journée', 'soirée']);
  const english = await call('quote', { ...contact, start: `${fx.DAY}T19:00`, minutes: 120 }, 'en');
  assert.deepEqual(english.data.parts.map((p) => p.label.split(' · ')[1]), ['day', 'evening']);
  assert.deepEqual(english.data.parts.map((p) => p.band), ['day', 'evening'], 'the machine keys do not change');
});

test('rule 41 — the refusals of the slots, the recap and the confirmation are English on an English page, with the same code and fields', async () => {
  const refusal = async (route, body, lang) => { const a = await call(route, body, lang); return [a.code, a.message, a.details]; };
  assert.deepEqual(await refusal('slots', { resourceId: bath, from: 'x', to: 'y', minutes: 60 }, 'en'), ['PERIOD_INVALID', 'Invalid period.', undefined]);
  assert.deepEqual(await refusal('slots', { resourceId: bath, from: 'x', to: 'y', minutes: 60 }), ['PERIOD_INVALID', 'Période invalide.', undefined]);
  assert.deepEqual(await refusal('quote', { ...contact, start: 'nope' }, 'en'), ['SLOT_INVALID', 'Invalid slot.', undefined]);
  assert.deepEqual(await refusal('confirm', { ...contact, firstName: ' ' }, 'en'), ['NAME_REQUIRED', 'The first name is required.', [{ field: 'firstName' }]]);
  assert.deepEqual(await refusal('confirm', { ...contact, email: 'marie@' }, 'en'), ['EMAIL_INVALID', 'Invalid e-mail address: check the @ and the domain.', [{ field: 'email' }]]);
  assert.deepEqual(await refusal('confirm', { ...contact, people: 9 }, 'en'), ['PEOPLE_INVALID', 'Number of people: from 1 to 8.', [{ field: 'people' }]]);
  assert.deepEqual(await refusal('confirm', { ...contact, termsVersionId: null }, 'en'), ['TERMS_NOT_ACCEPTED', 'The terms must be accepted.', [{ field: 'terms' }]]);
  assert.deepEqual(await refusal('confirm', { ...contact, minutes: 45 }, 'en'), ['SESSION_STEP', '“Bain nordique” is booked in steps of 60 min: 45 min does not fit.', undefined]);
  assert.equal((await call('confirm', { ...contact, people: 9 })).message, 'Nombre de personnes : de 1 à 8.');
  assert.equal((await call('status', { ref: 'zz' }, 'en')).message, 'Booking not found.');
});

test('rule 41 — the horizon and the proof refusals carry their figure and their own words in English', async () => {
  const beyond = await call('slots', {
    resourceId: bath, from: '2030-01-01', to: '2030-01-02', minutes: 60, // date-literal-ok: far beyond the horizon of the suite's own clock
  }, 'en');
  assert.deepEqual([beyond.code, beyond.message], ['BEYOND_HORIZON', 'Bookable until 15 February 2027.']);
  assert.equal(texts.messageOf({ message: 'Phrase inconnue.' }, 'en'), 'Phrase inconnue.', 'a sentence the table does not know is left as written');
  const unproven = buildPublicSessionController({
    service, proof: () => ({ ok: false }), respond: { ok: () => {}, fail: (res, status, code, message) => answers.push({ status, code, message }) }, siteOrigin: () => 'https://site.example.test',
  });
  answers.length = 0;
  await unproven.confirm({ body: { start: `${fx.DAY}T10:00` }, query: { lang: 'en' }, visitor: {} }, { set() {} });
  assert.deepEqual(answers[0], { status: 422, code: 'PROOF_INVALID', message: 'Verification failed, please try again.' });
});
