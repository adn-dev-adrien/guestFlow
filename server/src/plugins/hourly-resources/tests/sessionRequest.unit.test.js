// specs/site/payment-failure-fallback.md rules 12-14 — a visitor whose payment lapsed leaves a request: the owner is told once, the visitor mailed once, the slot stays free;
// nothing is accepted unless the order lapsed.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { renderLikeCore } = require('../../../tests/outsideMailFixtures');
const { createSessionOrdersModel } = require('../sessionOrdersModel');
const { createPublicSessionService } = require('../publicSessionService');

const bath = fx.newResource({ name: 'Bain nordique', hourlyEveningStart: '20:00', sessionMaxPeople: 8 });
const version = fx.publishTerms();
const orders = createSessionOrdersModel(fx.db, { now: () => fx.NOW });
const sent = [];
const told = [];
const behaviour = { fail: false };
const service = createPublicSessionService({
  db: fx.db,
  offer: fx.offer,
  orders,
  terms: fx.ctx.terms,
  payments: { saleLink: async () => ({ linkId: 1, url: 'https://pay.example.test/1' }), refreshLink: async () => 'open', withdrawLink: async () => 'cancelled' },
  engine: { quote: (request) => fx.standaloneSale.quote(request) },
  suggest: () => [],
  notify: (notice) => told.push(notice),
  sendTemplate: async (mail) => {
    if (behaviour.fail) throw new Error('SMTP down');
    sent.push({ stableKey: mail.stableKey, to: mail.to, ...renderLikeCore(mail) });
    return { sent: true };
  },
  names: () => null,
  money: (cents) => `€${cents / 100}`,
  address: () => '1 chemin du Lac',
  companyName: () => 'Solio',
  basketSource: 'outsideSession',
  now: () => fx.NOW,
});

let hour = 10;
async function lapsedOrder() {
  const answer = await service.confirm({
    resourceId: bath, minutes: 60, firstName: 'Marie', lastName: 'Dupont', email: 'marie@example.test', phone: '06 12 34 56 78', people: 2, termsVersionId: version.id, visitor: { ip: '203.0.113.9' }, start: `${fx.DAY}T${String(hour++).padStart(2, '0')}:00`,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  return fx.db.prepare('SELECT * FROM resource_session_orders ORDER BY id DESC').get();
}
const reset = () => { sent.length = 0; told.length = 0; behaviour.fail = false; };

test('rules 13-14: the request tells the owner and mails the visitor once; a second call changes nothing', async () => {
  reset();
  const o = await lapsedOrder();
  orders.setState(o.ref, 'lapsed', 'expired');
  const first = await service.request(o.ref);
  assert.deepEqual(first, { ok: true, data: { requested: true } });
  assert.equal(told.length, 1);
  assert.match(told[0].title, /Demande de séance · Bain nordique/);
  assert.match(told[0].lines.join('\n'), /marie@example\.test/);
  assert.deepEqual(sent.map((m) => [m.stableKey, m.to]), [['session_payment_request', 'marie@example.test']]);
  assert.match(sent[0].text, /Le créneau n’est pas bloqué/);
  assert.match(sent[0].text, /sous 24 h/);
  assert.ok(fx.db.prepare('SELECT requestedAt FROM resource_session_orders WHERE ref = ?').get(o.ref).requestedAt);
  assert.equal((await service.request(o.ref)).ok, true);
  assert.equal(told.length, 1);
  assert.equal(sent.length, 1);
});

test('rule 13: refused unless the order lapsed, and for an unknown ref; nothing is marked', async () => {
  reset();
  const held = await lapsedOrder();
  const refused = await service.request(held.ref);
  assert.deepEqual([refused.ok, refused.code, refused.status], [false, 'NOT_LAPSED', 409]);
  assert.equal((await service.request('0'.repeat(32))).status, 404);
  assert.equal((await service.request('nope')).status, 404);
  assert.equal(told.length, 0);
  assert.equal(fx.db.prepare('SELECT requestedAt FROM resource_session_orders WHERE ref = ?').get(held.ref).requestedAt, null);
});

test('rule 14: a mail that fails does not undo the request', async () => {
  reset();
  behaviour.fail = true;
  const o = await lapsedOrder();
  orders.setState(o.ref, 'lapsed', 'expired');
  assert.equal((await service.request(o.ref)).ok, true);
  assert.equal(told.length, 1);
  assert.ok(fx.db.prepare('SELECT requestedAt FROM resource_session_orders WHERE ref = ?').get(o.ref).requestedAt);
});
