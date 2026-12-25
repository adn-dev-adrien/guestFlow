// specs/site/promo-codes.md rule 20 — the holder of a code's last use keeps it when they change or resend their request; another visitor is still refused.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['website-booking'])) return;

const db = require('../../../database');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');
const promoCodes = require('../../../domains/pricing/utils/promoCodes');
const { MIGRATIONS } = require('../migrations');
const { create: createModel } = require('../model');
const { createProvider } = require('../provider');
const websiteSettings = require('../../website-booking/settings');
const requestStore = require('../../website-booking/requestStore');
const quoteMail = require('../../website-booking/quoteMail');
const { todayIso } = require('../../../shared/localDate');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
const devisModel = require('../../../domains/devis/models/devisModel');
const quoteController = require('../../website-booking/controllers/publicQuoteController');
const requestController = require('../../website-booking/controllers/publicBookingRequestController');
const publicPromo = require('../../website-booking/publicPromo');

// The CGV are out of this suite's scope: the request needs none.
websiteSettings.termsSettings = () => ({ requireTermsAcceptance: false, lastSeenPluginVersion: '' });

const START = addDaysToIsoDate(todayIso(), 150);
const END = addDaysToIsoDate(START, 2);
const propertyId = 9701;
const otherPropertyId = 9702;
db.prepare("INSERT INTO properties (id, name, maxGuests, maxBabies) VALUES (?, 'Gîte promo', 6, 1)").run(propertyId);
db.prepare("INSERT INTO properties (id, name, maxGuests, maxBabies) VALUES (?, 'Autre gîte', 6, 1)").run(otherPropertyId);
[propertyId, otherPropertyId].forEach((id) => db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 100)").run(id));
MIGRATIONS.forEach((m) => m.up(db));
db.exec(requestStore.TABLES_SQL);
db.exec(quoteMail.TABLE_SQL);

const clock = { today: todayIso(), nowTime: '10:00' };
const model = createModel(db);
registry.reset();
registry.configure({ isActive: () => true, allows: () => true });
createContext('website-booking', {}).promoTarget({
  kind: 'lodging', label: 'Séjours', items: () => [{ id: propertyId, label: 'Gîte promo' }, { id: otherPropertyId, label: 'Autre gîte' }],
});
const provider = createProvider({ model, clock: () => ({ ...clock }), declared: () => promoCodes.declaredTargets() });
createContext('promo-codes', {}).promoCodes({
  judge: provider.judge, hold: provider.hold, confirm: provider.confirm, release: provider.release, activeKinds: provider.activeKinds,
});

const code = (over = {}) => model.insert({
  code: 'NOEL25', mode: 'percent', value: 10, startsAt: `${todayIso()} 00:00`, endsAt: `${addDaysToIsoDate(todayIso(), 400)} 23:59`, maxUses: null, note: '', targets: [{ kind: 'lodging', items: 'all' }], ...over,
});

const reqOf = (body, visitor = { ip: '203.0.113.5' }) => ({
  body, query: {}, headers: {}, get: () => '', visitor, publicApiCaller: 'site',
});
const resOf = () => ({
  statusCode: 200, body: null, headers: {}, set(k, v) { this.headers[k] = v; return this; }, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; },
});
const stay = (extra = {}) => ({
  propertyId, startDate: START, endDate: END, adults: 2, children: 0, teens: 0, babies: 0, options: [], resources: [], ...extra,
});
const guest = (n = 1) => ({
  guest: { firstName: 'Claire', lastName: 'Martin', email: `claire${n}@example.com`, phone: '+33612345678' },
});

async function quote(body) {
  const res = resOf();
  await quoteController.quote(reqOf(body), res);
  return res;
}
async function request(body, visitor) {
  const res = resOf();
  await requestController.create(reqOf(body, visitor), res);
  return res;
}
const reset = () => {
  db.prepare('DELETE FROM promo_code_uses').run();
  db.prepare('DELETE FROM promo_code_targets').run();
  db.prepare('DELETE FROM promo_codes').run();
  db.prepare('DELETE FROM reservations').run();
  clock.nowTime = '10:00';
};


const LAST = (extra = {}) => ({ promoCode: 'LAST', ...extra });
const uses = () => db.prepare("SELECT state FROM promo_code_uses WHERE state != 'released'").all().length;

test('rule 20 — the holder of the last use changes, resends and re-quotes with their token: the code stays, held once', async () => {
  reset();
  code({ code: 'LAST', maxUses: 1 });
  const first = await request({ ...stay(), ...guest(1), ...LAST() });
  assert.equal(first.statusCode, 201, JSON.stringify(first.body));
  const { publicToken, requestId } = first.body.data;
  assert.equal(uses(), 1);

  const quoted = (await quote({ ...stay(), ...LAST(), publicToken })).body.data;
  assert.equal(quoted.promoRefusal, undefined);
  assert.equal(quoted.finalPrice, 180);

  const changed = await request({ ...stay({ adults: 3 }), ...guest(1), ...LAST(), publicToken });
  assert.equal(changed.statusCode, 201, JSON.stringify(changed.body));
  assert.equal(changed.body.data.requestId, requestId);
  assert.equal(uses(), 1, 'held once');
  assert.equal(db.prepare('SELECT stayDiscountLabel FROM reservations WHERE id = ?').get(requestId).stayDiscountLabel, 'Code LAST');

  const again = await request({ ...stay({ adults: 3 }), ...guest(1), ...LAST(), publicToken });
  assert.equal(again.statusCode, 201, JSON.stringify(again.body));
  assert.equal(uses(), 1);
});

test('rule 20 — a different visitor, or the same address without the token, is still refused the last use', async () => {
  reset();
  code({ code: 'LAST', maxUses: 1 });
  const first = await request({ ...stay(), ...guest(1), ...LAST() });
  assert.equal(first.statusCode, 201);
  assert.equal((await quote({ ...stay(), ...LAST(), publicToken: 'f'.repeat(32) })).body.data.promoRefusal.code, 'PROMO_UNAVAILABLE');
  assert.equal((await quote({ ...stay(), ...LAST() })).body.data.promoRefusal.code, 'PROMO_UNAVAILABLE');
  const other = await request({ ...stay(), ...guest(2), ...LAST() });
  assert.equal(other.statusCode, 422);
  const sameAddressNoToken = await request({ ...stay({ adults: 3 }), ...guest(1), ...LAST() });
  assert.equal(sameAddressNoToken.statusCode, 422);
  assert.equal(uses(), 1);
});

test('rule 20 — the token spares the quote only for the open quote of this same stay: another stay or a closed quote is refused', async () => {
  reset();
  code({ code: 'LAST', maxUses: 1 });
  const first = await request({ ...stay(), ...guest(1), ...LAST() });
  const { publicToken, requestId } = first.body.data;
  const START2 = addDaysToIsoDate(START, 10);
  const refusal = async (extra) => (await quote({ ...stay(extra), ...LAST(), publicToken })).body.data.promoRefusal;

  assert.equal((await refusal({ startDate: START2, endDate: addDaysToIsoDate(START2, 2) })).code, 'PROMO_UNAVAILABLE');
  assert.equal((await refusal({ propertyId: otherPropertyId })).code, 'PROMO_UNAVAILABLE');
  assert.equal(await refusal({}), undefined, 'the same stay is still spared');

  db.prepare("UPDATE reservations SET devisStatus = 'expired' WHERE id = ?").run(requestId);
  assert.equal((await refusal({})).code, 'PROMO_UNAVAILABLE', 'a closed quote is no holder');
  assert.equal(uses(), 1);
});
