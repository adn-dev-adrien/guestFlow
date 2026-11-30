// specs/site/site-outside-resource-booking.md rule 39 — a TERMS_OUTDATED refusal of the session confirmation names the CURRENT version (`details: [{ field: 'terms', currentVersionId, currentVersion }]`),
// so the site's block can adopt it instead of re-sending the outdated id forever. The refusal is the 422 of the confirmation; the other terms refusals keep their `field` alone.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createSessionOrdersModel } = require('../sessionOrdersModel');
const { createPublicSessionService } = require('../publicSessionService');
const { buildPublicSessionController } = require('../publicSessionController');

const bath = fx.newResource({ hourlyEveningStart: '20:00' });
const first = fx.publishTerms();
const service = createPublicSessionService({
  db: fx.db,
  offer: fx.offer,
  orders: createSessionOrdersModel(fx.db, { now: () => fx.NOW }),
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
const contact = {
  resourceId: bath, start: `${fx.DAY}T10:00`, minutes: 60, firstName: 'Marie', lastName: 'Dupont', email: 'marie@example.test', phone: '06 12 34 56 78', people: 2, visitor: { ip: '203.0.113.9' },
};

test('rule 39 — an outdated version is refused with the current version’s id and number, over HTTP details too', async () => {
  const second = fx.sdk.coreModule('termsModel').publishVersion({
    activity: 'resource', markdownFr: 'CGV 2', markdownEn: 'T&C 2', htmlFr: '<p>CGV 2</p>', htmlEn: '<p>T&C 2</p>', contentHash: 'hash-2', publishedAt: fx.NOW.toISOString(),
  });
  assert.notEqual(second.id, first.id);
  const refusal = await service.confirm({ ...contact, termsVersionId: first.id });
  assert.deepEqual([refusal.ok, refusal.code, refusal.field], [false, 'TERMS_OUTDATED', 'terms']);
  assert.equal(refusal.currentVersionId, second.id);
  assert.equal(refusal.currentVersion, second.version);

  const sent = [];
  const controller = buildPublicSessionController({
    service: { confirm: async () => refusal },
    proof: () => ({ ok: true }),
    respond: { ok: () => {}, fail: (res, status, code, message, details) => sent.push({ status, code, details }) },
    siteOrigin: () => 'https://site.example.test',
  });
  await controller.confirm({ body: { start: `${fx.DAY}T10:00` }, visitor: {} }, { set() {} });
  assert.deepEqual(sent, [{ status: 422, code: 'TERMS_OUTDATED', details: [{ field: 'terms', currentVersionId: second.id, currentVersion: second.version }] }]);

  const missing = await service.confirm({ ...contact, termsVersionId: null });
  assert.deepEqual([missing.code, missing.field, missing.currentVersionId], ['TERMS_NOT_ACCEPTED', 'terms', undefined], 'only an outdated version names the current one');
});
