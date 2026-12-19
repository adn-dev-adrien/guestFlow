// specs/site/promo-codes.md rules 5-9, 12 — a stay with a code, through the real public quote and booking request: the code fills the stay's discount line, the quote and the devis
// agree, a refusal creates nothing, the use is held with the request, released when the devis goes, confirmed when it becomes a stay.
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

test('rules 8, 12 — a percentage fills the stay discount line: the quote says the code, the line and the net price; the base is the engine\'s', async () => {
  reset();
  code();
  const plain = (await quote(stay())).body.data;
  const res = await quote({ ...stay(), promoCode: ' noel25 ' });
  assert.equal(res.statusCode, 200);
  const data = res.body.data;
  assert.equal(plain.finalPrice, 200);
  assert.deepEqual(data.promo, { code: 'NOEL25', label: 'Code NOEL25 (−10 %)', discountCents: 2000 });
  assert.equal(data.finalPrice, 180, 'the net price');
  assert.equal(data.promoRefusal, undefined);
  assert.deepEqual(data.promoCodeTargets, ['lodging']);
  assert.equal(plain.promo, undefined);
});

test('rule 8 — an amount above the base makes the stay free and is spent: the discount line shows the capped amount', async () => {
  reset();
  code({ mode: 'amount', value: 500 });
  const { body: { data } } = await quote({ ...stay(), promoCode: 'NOEL25' });
  assert.equal(data.promo.discountCents, 20000);
  assert.equal(data.finalPrice, 0);
});

test('rules 8, 12 — an amount that takes the whole stay is stored as 100 %, so later edits of the fiche keep the stay free', async () => {
  reset();
  code({ mode: 'amount', value: 500 });
  const res = await request({ ...stay(), ...guest(7), promoCode: 'NOEL25' });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(res.body.data.requestId);
  assert.deepEqual([row.stayDiscountMode, row.stayDiscountValue, row.stayDiscountLabel, row.finalPrice], ['percent', 100, 'Code NOEL25', 0]);
});

test('rule 9 — a devis holds its use while it lives, unpaid or past its validity: only a deleted one gives it back', async () => {
  reset();
  code();
  const res = await request({ ...stay(), ...guest(8), promoCode: 'NOEL25' });
  const ref = `lodging:${res.body.data.requestId}`;
  assert.equal(publicPromo.stillHeld(db, ref), true);
  db.prepare('UPDATE reservations SET validUntil = ? WHERE id = ?').run(addDaysToIsoDate(todayIso(), -30), res.body.data.requestId);
  assert.equal(publicPromo.stillHeld(db, ref), true, 'past its validity and unpaid: the code stays on the stay');
  assert.equal(publicPromo.stillHeld(db, 'lodging:999999'), false, 'gone');
});

test('rule 7 — a refused code never fails the quote: the stay stays priced and the refusal travels, in the page language', async () => {
  reset();
  code({ code: 'ONLY2', targets: [{ kind: 'lodging', items: [otherPropertyId] }] });
  const unknown = (await quote({ ...stay(), promoCode: 'NOPE' })).body.data;
  assert.equal(unknown.finalPrice, 200);
  assert.deepEqual(unknown.promoRefusal, { code: 'PROMO_UNKNOWN', message: 'Ce code n’est pas valide.' });
  const product = (await quote({ ...stay(), promoCode: 'only2' })).body.data;
  assert.equal(product.promoRefusal.message, 'Ce code ne s’applique pas à ce logement.');
  const english = (await requestOf('NOPE', 'en')).body.data;
  assert.equal(english.promoRefusal.message, 'This code is not valid.');
});
async function requestOf(promoCode, lang) {
  const res = resOf();
  const req = reqOf({ ...stay(), promoCode });
  req.query = { lang };
  req.get = (name) => (String(name).toLowerCase() === 'accept-language' ? lang : '');
  await quoteController.quote(req, res);
  return res;
}

test('rules 6, 9, 12 — the request creates the devis with the code\'s discount, equal to the quote, and holds the use', async () => {
  reset();
  const id = code({ maxUses: 5 });
  const quoted = (await quote({ ...stay(), promoCode: 'NOEL25' })).body.data;
  const res = await request({ ...stay(), ...guest(1), promoCode: 'NOEL25' });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  const created = res.body.data;
  assert.equal(created.finalPrice, quoted.finalPrice);
  assert.deepEqual(created.promo, { code: 'NOEL25', label: 'Code NOEL25 (−10 %)', discountCents: 2000 });
  const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(created.requestId);
  assert.deepEqual([row.stayDiscountMode, row.stayDiscountValue, row.stayDiscountLabel, row.stayDiscountAmount], ['percent', 10, 'Code NOEL25', 20]);
  assert.equal(row.finalPrice, quoted.finalPrice);
  const uses = model.usesOf(id);
  assert.deepEqual(uses.map((u) => [u.ref, u.state, u.discountCents]), [[`lodging:${created.requestId}`, 'held', 2000]]);
  assert.equal(uses[0].subject.path, `/reservations/new?mode=devis&devisId=${created.requestId}`);
  assert.equal(uses[0].subject.clientName, 'Claire Martin');
  assert.equal(model.usedOf(id), 1);
});

test('rule 6 — a code whose window closed between the quote and the request refuses the request on the code only: nothing is created', async () => {
  reset();
  code({ endsAt: `${todayIso()} 12:00` });
  assert.ok((await quote({ ...stay(), promoCode: 'NOEL25' })).body.data.promo);
  clock.nowTime = '12:00';
  const before = db.prepare("SELECT COUNT(*) AS n FROM reservations WHERE kind = 'devis'").get().n;
  const clients = db.prepare('SELECT COUNT(*) AS n FROM clients').get().n;
  const res = await request({ ...stay(), ...guest(2), promoCode: 'NOEL25' });
  assert.equal(res.statusCode, 422);
  assert.equal(res.body.error.code, 'PROMO_ENDED');
  assert.equal(res.body.error.details[0].field, 'promoCode');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reservations WHERE kind = 'devis'").get().n, before);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clients').get().n, clients, 'the client of the refused request is not kept');
  const without = await request({ ...stay(), ...guest(2) });
  assert.equal(without.statusCode, 201, 'the same request without the code goes through');
});

test('rule 9 — two visitors cannot both take the last use; a refused or deleted devis gives it back', async () => {
  reset();
  const id = code({ maxUses: 1 });
  const first = await request({ ...stay(), ...guest(3), promoCode: 'NOEL25' });
  assert.equal(first.statusCode, 201);
  const second = await request({ ...stay({ startDate: addDaysToIsoDate(START, 10), endDate: addDaysToIsoDate(START, 12) }), ...guest(4), promoCode: 'NOEL25' });
  assert.equal(second.statusCode, 422);
  assert.equal(second.body.error.code, 'PROMO_UNAVAILABLE');
  assert.equal(model.usedOf(id), 1);
  const removed = devisModel.remove(first.body.data.requestId);
  assert.equal(removed.ok, true, JSON.stringify(removed));
  assert.deepEqual(model.usesOf(id).map((u) => u.state), ['released']);
  const again = await request({ ...stay({ startDate: addDaysToIsoDate(START, 10), endDate: addDaysToIsoDate(START, 12) }), ...guest(4), promoCode: 'NOEL25' });
  assert.equal(again.statusCode, 201, 'the freed use is taken by the other');
});

test('rule 9 — when the devis becomes a stay the use is confirmed and names the reservation', async () => {
  reset();
  const id = code();
  const created = (await request({ ...stay(), ...guest(5), promoCode: 'NOEL25' })).body.data;
  const converted = devisModel.convertToReservation(created.requestId);
  assert.equal(converted.ok, true, JSON.stringify(converted));
  const [use] = model.usesOf(id);
  assert.equal(use.state, 'confirmed');
  assert.match(use.subject.label, /^Réservation /);
  assert.equal(use.subject.path, `/reservations/${converted.data.reservationId}`);
  const stayRow = db.prepare('SELECT stayDiscountLabel, stayDiscountAmount, finalPrice FROM reservations WHERE id = ?').get(converted.data.reservationId);
  assert.deepEqual([stayRow.stayDiscountLabel, stayRow.stayDiscountAmount, stayRow.finalPrice], ['Code NOEL25', 20, 180], 'the stay keeps the discount line');
});

test('rules 5, 9 — a second request of the same stay replaces the code: the first use goes back, the new one is held; without code the discount is cleared', async () => {
  reset();
  const first = code({ code: 'FIRST' });
  const second = code({ code: 'SECOND', value: 20 });
  const a = (await request({ ...stay(), ...guest(6), promoCode: 'FIRST' })).body.data;
  const b = await request({ ...stay({ adults: 3 }), ...guest(6), promoCode: 'SECOND', publicToken: a.publicToken });
  assert.equal(b.statusCode, 201, JSON.stringify(b.body));
  assert.equal(b.body.data.updated, true);
  assert.deepEqual(model.usesOf(first).map((u) => u.state), ['released']);
  assert.deepEqual(model.usesOf(second).map((u) => u.state), ['held']);
  assert.equal(db.prepare('SELECT stayDiscountLabel FROM reservations WHERE id = ?').get(a.requestId).stayDiscountLabel, 'Code SECOND');
  const c = await request({ ...stay({ adults: 4 }), ...guest(6), publicToken: a.publicToken });
  assert.equal(c.body.data.updated, true);
  assert.deepEqual(model.usesOf(second).map((u) => u.state), ['released']);
  assert.equal(db.prepare('SELECT stayDiscountLabel, stayDiscountMode FROM reservations WHERE id = ?').get(a.requestId).stayDiscountMode, null);
});

test('rule 18 — with the plugin off the quote carries no code block and a typed code is said unavailable; nothing is held', async () => {
  reset();
  code();
  registry.configure({ isActive: (id) => id !== 'promo-codes', allows: () => true });
  try {
    const data = (await quote({ ...stay(), promoCode: 'NOEL25' })).body.data;
    assert.equal(data.finalPrice, 200);
    assert.equal(data.promoRefusal.code, 'PROMO_UNAVAILABLE');
    assert.deepEqual(data.promoCodeTargets, []);
    const res = await request({ ...stay(), ...guest(7), promoCode: 'NOEL25' });
    assert.equal(res.statusCode, 422);
  } finally {
    registry.configure({ isActive: () => true, allows: () => true });
  }
});

test('rule 5 — a promoCode that is not text is no code', async () => {
  reset();
  code();
  for (const typed of [12, { code: 'NOEL25' }, ['NOEL25'], '', '   ']) {
    const data = (await quote({ ...stay(), promoCode: typed })).body.data;
    assert.equal(data.promo, undefined);
    assert.equal(data.promoRefusal, undefined);
    assert.equal(data.finalPrice, 200);
  }
});

test('rule 12 — an unpaid quote keeps its code, and its fiche payload carries the labelled discount line', async () => {
  reset();
  code();
  const res = await request({ ...stay(), ...guest(9), promoCode: 'NOEL25' });
  const id = res.body.data.requestId;
  const aged = db.prepare("UPDATE promo_code_uses SET at = datetime('now', '-30 days') WHERE ref = ?").run(`lodging:${id}`);
  assert.equal(aged.changes, 1);
  provider.reconcile();
  assert.equal(model.usesOf(model.findByCode('NOEL25').id)[0].state, 'held', 'no clock gives the use back');
  const fiche = devisModel.buildModel(db).findById(id);
  assert.deepEqual([fiche.stayDiscountMode, fiche.stayDiscountValue, fiche.stayDiscountLabel], ['percent', 10, 'Code NOEL25']);
});
