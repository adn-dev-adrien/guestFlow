// specs/site/promo-codes.md rules 6, 8, 9, 14 — a bath session ordered on the site with a code: the discount is applied in the composition, stored on the order and re-applied from it when the bank
// pays (the window is not judged again); the sale carries it as line discounts, its totals and VAT on the net; a session a code makes free is booked at once with no tender; the use follows the order.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const { renderLikeCore } = require('../../../tests/outsideMailFixtures');
const fx = require('../../hourly-resources/tests/outsideBookingFixture');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');
const promoCodes = require('../../../domains/pricing/utils/promoCodes');
const { createSessionOrdersModel } = require('../../hourly-resources/sessionOrdersModel');
const { createPublicSessionService } = require('../../hourly-resources/publicSessionService');
const { MIGRATIONS } = require('../migrations');
const { create: createModel } = require('../model');
const { createProvider } = require('../provider');

const bath = fx.newResource({ hourlyEveningStart: '20:00', sessionMaxPeople: 8 });
const board = fx.newOption();
const version = fx.publishTerms();
MIGRATIONS.forEach((m) => m.up(fx.db));
const model = createModel(fx.db);
// date-literal-ok: the suite runs on its own injected clock, never the real today
const clock = { today: '2026-11-15', nowTime: '10:00' };
const provider = createProvider({ model, clock: () => ({ ...clock }), declared: () => promoCodes.declaredTargets() });
createContext('promo-codes', {}).promoCodes({
  judge: provider.judge, hold: provider.hold, confirm: provider.confirm, release: provider.release, activeKinds: provider.activeKinds,
});

const minted = [];
const mails = [];
const orders = createSessionOrdersModel(fx.db, { now: () => fx.NOW });
const service = createPublicSessionService({
  db: fx.db,
  offer: fx.offer,
  orders,
  terms: fx.ctx.terms,
  payments: {
    saleLink: async (sale, options) => { minted.push({ sale, options }); return { linkId: minted.length, url: `https://pay.example.test/${minted.length}` }; },
    refreshLink: async () => 'open',
    withdrawLink: async () => 'cancelled',
  },
  engine: { quote: (request) => fx.standaloneSale.quote(request) },
  suggest: () => [{ articleRef: `option:${board}`, label: 'Planche apéro', unitCents: fx.optionCents(board), max: 4 }],
  notify: () => {},
  sendTemplate: async (mail) => { mails.push(renderLikeCore(mail)); },
  address: () => '1 chemin du Lac',
  companyName: () => 'Solio',
  basketSource: 'outsideSession',
  now: () => fx.NOW,
});

const visitor = { ip: '203.0.113.9', userAgent: 'test' };
const contact = {
  firstName: 'Marie', lastName: 'Dupont', email: 'marie@example.test', phone: '06 12 34 56 78', people: 3, termsVersionId: version.id, visitor,
};
const cursor = new Date(`${fx.DAY}T12:00:00Z`);
cursor.setUTCDate(cursor.getUTCDate() - 1);
// Each order books the first two hours of a weekday of its own: the suite never meets a slot another test took, nor a weekend price.
const startOf = () => {
  do { cursor.setUTCDate(cursor.getUTCDate() + 1); } while ([0, 6].includes(cursor.getUTCDay()));
  return `${cursor.toISOString().slice(0, 10)}T10:00`;
};
const asked = (over = {}) => ({
  resourceId: bath, start: over.start || startOf(), minutes: 120, ...over,
});
const confirm = (over = {}) => service.confirm({ ...asked(over), ...contact, ...over });
const code = (over = {}) => model.insert({
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  code: 'NOEL25', mode: 'percent', value: 10, startsAt: '2026-11-01 00:00', endsAt: '2027-12-31 23:59', maxUses: null, note: '', targets: [{ kind: 'session', items: 'all' }], ...over,
});
const reset = () => ['promo_code_uses', 'promo_code_targets', 'promo_codes'].forEach((t) => fx.db.prepare(`DELETE FROM ${t}`).run());
const orderOf = (ref) => fx.db.prepare('SELECT * FROM resource_session_orders WHERE ref = ?').get(ref);
const refOf = (placed) => /gf_session=([0-9a-f]{32})/.exec(JSON.stringify(placed)) || null;
const linesOf = (saleId) => fx.db.prepare('SELECT label, totalCents, catalogueCents, discountCents, components FROM standalone_sale_lines WHERE saleId = ? ORDER BY id').all(saleId);

test('rule 14 — the quote says the code\'s line, the net amount due and the VAT cut on the net; a refused code never fails the quote', () => {
  reset();
  code();
  const plain = service.quote(asked({ start: `${fx.DAY}T10:00`, people: 3 }));
  assert.equal(plain.data.dueCents, 9500);
  assert.equal(plain.data.promo, undefined);
  assert.deepEqual(plain.data.promoCodeTargets, ['session']);
  const priced = service.quote({ ...asked({ start: `${fx.DAY}T10:00`, people: 3 }), promoCode: ' noel25 ', visitor, language: 'fr' });
  assert.equal(priced.ok, true);
  assert.deepEqual(priced.data.promo, { code: 'NOEL25', label: 'Code NOEL25 (−10 %)', discountCents: 950 });
  assert.equal(priced.data.subtotalCents, 9500);
  assert.equal(priced.data.dueCents, 8550);
  assert.deepEqual(priced.data.vat, [{ rate: 20, cents: 1425 }], '8 550 € TTC at 20 % : 14,25 of VAT');
  const refused = service.quote({ ...asked({ start: `${fx.DAY}T10:00`, people: 3 }), promoCode: 'NOPE', visitor, language: 'en' });
  assert.equal(refused.data.dueCents, 9500);
  assert.deepEqual(refused.data.promoRefusal, { code: 'PROMO_UNKNOWN', message: 'This code is not valid.' });
});

test('rules 6, 9, 14 — the order stores the code and what it took off, holds the use, and the payment link asks the net amount, item by item', async () => {
  reset();
  const id = code({ maxUses: 5 });
  minted.length = 0;
  const placed = await confirm({ promoCode: 'NOEL25', addOns: [{ articleRef: `option:${board}`, qty: 1 }] });
  assert.equal(placed.ok, true, JSON.stringify(placed));
  const gross = 9500 + fx.optionCents(board);
  const discount = Math.round((gross * 10) / 100);
  assert.equal(placed.data.dueCents, gross - discount);
  const { sale } = minted.at(-1);
  assert.equal(sale.amountCents, gross - discount);
  assert.equal(sale.items.reduce((sum, item) => sum + item.totalCents, 0), gross - discount, 'the discount is shared over the items');
  const [use] = model.usesOf(id);
  assert.deepEqual([use.state, use.discountCents, use.kind], ['held', discount, 'session']);
  const order = orderOf(use.ref.replace('session:', ''));
  assert.deepEqual([order.promoCode, order.discountCents, order.dueCents, order.state], ['NOEL25', discount, gross - discount, 'held']);
  assert.equal(JSON.parse(order.recap).promo.discountCents, discount);
});

test('rules 6, 14 — the bank\'s payment books the session: the sale carries the discount on its lines, totals and VAT on the net, and the code\'s use is confirmed — even if the code has ended since', async () => {
  reset();
  const id = code();
  const placed = await confirm({ promoCode: 'NOEL25' });
  assert.equal(placed.ok, true);
  const [use] = model.usesOf(id);
  const ref = use.ref.replace('session:', '');
  model.setDisabled(id, true);
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  clock.today = '2028-01-01';
  try {
    const gross = service.paid({ ref, linkId: 1, amountCents: 9500 });
    assert.deepEqual([gross.refundOwed, gross.reason], [true, 'montant payé différent du prix de la séance'], 'the gross price is not what the order asks');
    assert.deepEqual(service.paid({ ref, linkId: 1, amountCents: 8550 }), { effect: 'session-booked' });
  } finally {
    // date-literal-ok: the suite runs on its own injected clock, never the real today
    clock.today = '2026-11-15';
  }
  const order = orderOf(ref);
  assert.equal(order.state, 'booked');
  const lines = linesOf(order.saleId);
  assert.deepEqual(lines.map((l) => [l.totalCents, l.discountCents]), [[8550, 950]]);
  assert.ok(JSON.parse(lines[0].components).some((part) => part.label === 'Code NOEL25' && part.amountCents === -950), 'the invoice reads the code as a deduction');
  const document = fx.standaloneSale.documentOf(order.saleId);
  assert.equal(document.totals.totalCents, 8550);
  assert.equal(document.totals.remainingCents, 0, 'paid by the card of the link');
  assert.deepEqual(document.vatByRate.map((v) => [v.rate, v.vatCents]), [[20, 1425]], 'the VAT is cut on the net');
  assert.equal(model.usesOf(id)[0].state, 'confirmed');
  assert.equal(model.usesOf(id)[0].subject.path, `/passages/${order.bookingId}`);
  // Rule 17 — the fiche of the session names the code and what it took off, worded by the server.
  const fiche = fx.fiche.ficheOf(fx.bookings.rawById(order.bookingId));
  assert.deepEqual(fiche.promo, { code: 'NOEL25', discountCents: 950, label: 'Code promo NOEL25 : −9,50\u00a0€' });
});

test('rule 8, 14 — a code worth more than the session makes it free: no link, booked at once with no tender, the sale at 0 with its line discounts, the use confirmed', async () => {
  reset();
  const id = code({ mode: 'amount', value: 500 });
  minted.length = 0;
  const placed = await confirm({ promoCode: 'NOEL25' });
  assert.equal(placed.ok, true, JSON.stringify(placed));
  assert.deepEqual([placed.data.free, placed.data.booked, placed.data.dueCents, placed.data.payUrl], [true, true, 0, undefined]);
  assert.deepEqual([placed.data.date, placed.data.start, placed.data.end], [orderOf(placed.data.ref).date, '10:00', '12:00'], 'the page says the day and the hours at once');
  assert.equal(minted.length, 0, 'no payment link');
  const order = orderOf(placed.data.ref);
  assert.equal(order.state, 'booked');
  assert.equal(order.dueCents, 0);
  assert.equal(order.discountCents, 9500, 'the remainder of the code is lost');
  assert.deepEqual(linesOf(order.saleId).map((l) => [l.totalCents, l.discountCents]), [[0, 9500]]);
  assert.equal(fx.standaloneSale.documentOf(order.saleId).totals.totalCents, 0);
  assert.deepEqual(model.usesOf(id).map((u) => [u.state, u.discountCents]), [['confirmed', 9500]]);
  const status = await service.status(placed.data.ref);
  assert.equal(status.data.state, 'booked');
  assert.equal(fx.holdRows(`site-session:${placed.data.ref}`).every((hold) => hold.releasedAt), true, 'the slot is booked, not held');
});

test('rule 9 — the cap holds for the last order; a lapsed order gives its use back; a payment that comes after the lapse counts the use again', async () => {
  reset();
  const id = code({ maxUses: 1 });
  const first = await confirm({ promoCode: 'NOEL25' });
  assert.equal(first.ok, true);
  const second = await confirm({ promoCode: 'NOEL25' });
  assert.deepEqual([second.ok, second.code, second.field], [false, 'PROMO_UNAVAILABLE', 'promoCode']);
  const [use] = model.usesOf(id);
  const ref = use.ref.replace('session:', '');
  fx.db.prepare("UPDATE resource_session_orders SET heldUntil = '2000-01-01T00:00:00.000Z' WHERE ref = ?").run(ref);
  fx.db.prepare("UPDATE resource_booking_holds SET expiresAt = '2000-01-01T00:00:00.000Z' WHERE ref = ?").run(`site-session:${ref}`);
  assert.equal(service.lapseDue() >= 1, true);
  assert.deepEqual(model.usesOf(id).map((u) => u.state), ['released']);
  assert.equal(service.paid({ ref, linkId: 3, amountCents: 8550 }).effect, 'session-booked', 'a late payment still books the session');
  assert.deepEqual(model.usesOf(id).map((u) => u.state), ['confirmed'], 'the same use, counted again');
});

test('rule 7 — a code for another product is refused on the code only, nothing is held and no order is made', async () => {
  reset();
  code({ code: 'STAYONLY', targets: [{ kind: 'lodging', items: 'all' }] });
  const before = fx.db.prepare('SELECT COUNT(*) AS n FROM resource_session_orders').get().n;
  const refused = await confirm({ promoCode: 'STAYONLY' });
  assert.deepEqual([refused.ok, refused.code, refused.field, refused.message], [false, 'PROMO_NOT_FOR_PRODUCT', 'promoCode', 'Ce code ne s’applique pas à cette séance.']);
  assert.equal(fx.db.prepare('SELECT COUNT(*) AS n FROM resource_session_orders').get().n, before);
  assert.equal((await confirm()).ok, true, 'the same session without the code goes on');
});

test('rule 18 — with the plugin off a typed code is said unavailable and an order with no code is placed as before', async () => {
  reset();
  code();
  registry.configure({ isActive: (pluginId) => pluginId !== 'promo-codes', allows: () => true });
  try {
    const refused = await confirm({ promoCode: 'NOEL25' });
    assert.deepEqual([refused.ok, refused.code], [false, 'PROMO_UNAVAILABLE']);
    assert.equal((await confirm()).ok, true);
  } finally {
    registry.configure({ isActive: () => true, allows: () => true });
  }
});

// The invoice of the booking (specs/sas/outside-booking-sas.md rule 31): a code's share is a deduction of its line, sent to Qonto as the one discount when the lines share a VAT group, and each line at its net price otherwise.
const { createInvoicing } = require('../../hourly-resources/invoicing');

const sent = [];
const issuer = {
  id: 'fake',
  isReady: () => true,
  async issue(request) {
    sent.push(request);
    const total = request.items.reduce((sum, item) => sum + item.amountCents, 0) - (request.discount ? request.discount.amountCents : 0);
    if (total !== request.expectedTotalCents) throw Object.assign(new Error('écart'), { code: 'ISSUER_AMOUNT_MISMATCH' });
    return { invoiceId: `inv-${sent.length}`, number: `F-${sent.length}`, clientId: 'c', markedPaid: true };
  },
  async findCardBatch() { return null; },
  async attach() { return { attachmentId: 'a' }; },
  async invoiceStatus() { return 'paid'; },
};
const invoicing = createInvoicing({ bookings: () => fx.bookings, visits: () => fx.visits, issuers: () => issuer });

async function paidWith(body) {
  const placed = await confirm({ promoCode: 'NOEL25', ...body });
  assert.equal(placed.ok, true, JSON.stringify(placed));
  const [use] = model.usesOf(model.findByCode('NOEL25').id).filter((u) => u.state === 'held');
  const ref = use.ref.replace('session:', '');
  const { dueCents } = orderOf(ref);
  assert.equal(service.paid({ ref, linkId: 90, amountCents: dueCents }).effect, 'session-booked');
  return orderOf(ref);
}

test('rule 14 — the Qonto invoice of a discounted session: the parts at their price and the code as its one discount; the total is the document\'s net', async () => {
  reset();
  code();
  sent.length = 0;
  const order = await paidWith({});
  const issued = await invoicing.issue(order.bookingId);
  assert.equal(issued.ok, true, JSON.stringify(issued));
  const [request] = sent;
  assert.equal(request.expectedTotalCents, 8550);
  assert.equal(request.items.reduce((sum, item) => sum + item.amountCents, 0), 9500);
  assert.deepEqual([request.discount.title, request.discount.amountCents, request.discount.vatRate], ['Code NOEL25', 950, 20]);
});

test('rule 14 — a code over lines of two VAT rates: the session keeps its discount in its own VAT group, the add-on is invoiced at its net price, the total is the document\'s', async () => {
  reset();
  code();
  sent.length = 0;
  const order = await paidWith({ addOns: [{ articleRef: `option:${board}`, qty: 1 }] });
  const issued = await invoicing.issue(order.bookingId);
  assert.equal(issued.ok, true, JSON.stringify(issued));
  const [request] = sent;
  assert.equal(request.expectedTotalCents, 9810);
  assert.equal(request.items.reduce((sum, item) => sum + item.amountCents, 0) - request.discount.amountCents, 9810);
  assert.deepEqual([request.discount.vatRate, request.discount.amountCents], [20, 950], 'the session\'s share, at the session\'s rate');
  assert.deepEqual([...new Set(request.items.map((item) => item.vatRate))].sort(), [10, 20]);
});
