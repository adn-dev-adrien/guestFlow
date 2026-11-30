// specs/site/site-outside-resource-booking.md rule 41 (amended 2026-11-28, loop R2, RR2-16) — on the English page of the bath, the bath, its add-ons and the status' resource name follow the
// translation catalogue (English when it has one, French otherwise); French answers and the stored recap are untouched.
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
fx.publishTerms();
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

const names = { optionTitle: (id, fr) => (id === 35 ? 'Towel hire' : fr), resourceName: (id, fr) => (id === bath ? 'Nordic bath' : fr) };
const answers = [];
const controller = buildPublicSessionController({
  service,
  proof: () => ({ ok: true }),
  respond: { ok: (res, data) => answers.push({ data }), fail: (res, status, code, message) => answers.push({ status, code, message }) },
  siteOrigin: () => 'https://site.example.test',
  names: () => names,
});

test('RR2-16 — the resource list names the bath from the catalogue on an English page only', async () => {
  answers.length = 0;
  await controller.resources({ body: {}, query: { lang: 'en' }, visitor: {} }, { set() {} });
  assert.equal(answers[0].data.find((r) => r.id === bath).name, 'Nordic bath');
  answers.length = 0;
  await controller.resources({ body: {}, query: {}, visitor: {} }, { set() {} });
  assert.notEqual(answers[0].data.find((r) => r.id === bath).name, 'Nordic bath');
});

test('RR2-16 — add-ons, recap extras and the status resource name follow the catalogue, and a name it lacks stays French', () => {
  const data = {
    addOns: [{ articleRef: 'option:35', label: 'Location de serviette', unitLabel: 'serviette', maxQty: 3 }, { articleRef: 'option:36', label: 'Planche apéro', maxQty: 2 }],
    extras: [{ articleRef: 'option:35', label: 'Location de serviette', qty: 1, cents: 300 }],
    parts: [{ label: '10:00 – 11:00 · journée', band: 'day' }],
    resourceId: bath, resourceName: 'Bain nordique',
  };
  const en = texts.localize(data, 'en', names);
  assert.deepEqual(en.addOns.map((a) => a.label), ['Towel hire', 'Planche apéro']);
  assert.equal(en.addOns[0].unitLabel, 'serviette', 'the unit word is compared by the connector: untouched');
  assert.equal(en.extras[0].label, 'Towel hire');
  assert.equal(en.resourceName, 'Nordic bath');
  assert.equal(en.parts[0].label, '10:00 – 11:00 · day');
  assert.equal(texts.localize(data, 'fr', names).addOns[0].label, 'Location de serviette');
  assert.equal(texts.localize(data, 'en').addOns[0].label, 'Location de serviette', 'without a catalogue the French stays');
});
