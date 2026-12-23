// specs/site/promo-codes.md rules 6, 9, 13 — a content voucher bought with a code: the voucher keeps its full contents and face value, only the price paid falls; the link, the books, the
// VAT and the invoice follow what was paid; a voucher a code made free is issued at once, with no sale; an amount voucher takes no code; the use is held with the order and settled with it.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources', 'gift-vouchers'])) return;

const fx = require('../../gift-vouchers/tests/campaignFixtures');
const sale = require('../../gift-vouchers/tests/giftVoucherFixtures');
const campaignRules = require('../../gift-vouchers/campaignRules');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');
const promoCodes = require('../../../domains/pricing/utils/promoCodes');
const { MIGRATIONS } = require('../migrations');
const { create: createModel } = require('../model');
const { createProvider } = require('../provider');

const ids = fx.seedCatalogue();
const invoices = [];
const issuer = {
  isReady: () => true,
  issue: async (request) => { invoices.push(request); return { invoiceId: `inv-${invoices.length}`, number: `F-${invoices.length}` }; },
  // The voucher mail waits for the invoice's PDF (sale-invoice-billing-address rule 12): rendered at once here.
  invoicePdf: async () => ({ bytes: Buffer.from('%PDF-invoice') }),
};
const shop = fx.openShop({ issuers: () => issuer });
const { api, db, clock } = shop;
MIGRATIONS.forEach((m) => m.up(db));
const model = createModel(db);
const today = () => clock.at.toISOString().slice(0, 10);
const checked = campaignRules.validateCampaign(fx.bathCampaign(ids), fx.rulesContext(api));
const bath = api.campaigns.find(api.campaigns.insert(checked.value));
const lodgingCampaign = api.campaigns.firstLodging();

// The registry the suite's shop left: the sellers' targets and the plugin that judges.
createContext('gift-vouchers', {}).promoTarget({
  kind: 'voucher', label: 'Bons cadeaux', items: () => api.campaigns.list().filter((c) => c.kind === 'resource').map((c) => ({ id: c.id, label: c.name })),
});
const provider = createProvider({
  model,
  clock: () => ({ today: today(), nowTime: clock.at.toISOString().slice(11, 16) }),
  declared: () => promoCodes.declaredTargets(),
});
createContext('promo-codes', {}).promoCodes({
  judge: provider.judge, hold: provider.hold, confirm: provider.confirm, release: provider.release, activeKinds: provider.activeKinds,
});

const code = (over = {}) => model.insert({
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  code: 'NOEL25', mode: 'percent', value: 10, startsAt: '2026-11-01 00:00', endsAt: '2027-12-31 23:59', maxUses: null, note: '', targets: [{ kind: 'voucher', items: 'all' }], ...over,
});
const reset = () => {
  ['promo_code_uses', 'promo_code_targets', 'promo_codes'].forEach((t) => db.prepare(`DELETE FROM ${t}`).run());
};

let visitors = 0;
async function withServer(fn) {
  const server = await fx.serve(api);
  const site = (method, path, body) => server.call(method, `/public/v1/gift-vouchers${path}`, body, { 'x-test-ip': '10.0.0.7' });
  const place = (body = {}) => {
    visitors += 1;
    const ip = `10.0.1.${visitors}`;
    return server.call('POST', '/public/v1/gift-vouchers/orders', {
      slug: bath.slug, recipientFirstName: 'Marie', recipientLastName: 'Durand', senderName: 'Paul', message: '', email: 'paul@example.test', language: 'fr', termsVersionId: 9, ...body, ...sale.solvedProof({ ip }),
    }, { 'x-test-ip': ip });
  };
  try { await fn({ server, site, place }); } finally { await server.close(); }
}
const paid = (orderId, linkId, amountCents) => api.orderPaid({ ref: String(orderId), linkId, amountCents });
const order = (id) => db.prepare('SELECT * FROM gift_voucher_orders WHERE id = ?').get(id);
const voucherOf = (orderId) => db.prepare('SELECT * FROM gift_vouchers WHERE orderId = ?').get(orderId);

test('rule 13 — the price keeps the face value and says what is paid: the code\'s line, the discount, the amount due; a refused code never fails the price', () => withServer(async ({ site }) => {
  reset();
  code();
  const plain = (await site('POST', '/offer/price', { slug: bath.slug })).body.data;
  assert.deepEqual(Object.keys(plain).sort(), ['extrasCents', 'lines', 'totalCents', 'vat'], 'with no code typed the answer is the one it always was');
  const priced = (await site('POST', '/offer/price', { slug: bath.slug, promoCode: ' noel25 ' })).body.data;
  assert.equal(priced.totalCents, 10900, 'the face value is the contents\' price');
  assert.equal(priced.discountCents, 1090);
  assert.equal(priced.dueCents, 9810);
  assert.deepEqual(priced.promo, { code: 'NOEL25', label: 'Code NOEL25 (−10 %)', discountCents: 1090 });
  const vatOf = (answer) => answer.vat.reduce((sum, row) => sum + row.cents, 0);
  assert.ok(vatOf(priced) < vatOf(plain) && vatOf(priced) > 0, 'the VAT shown is the VAT of what is paid');
  const refused = (await site('POST', '/offer/price', { slug: bath.slug, promoCode: 'NOPE' })).body.data;
  assert.equal(refused.dueCents, 10900);
  assert.equal(refused.discountCents, 0);
  assert.deepEqual(refused.promoRefusal, { code: 'PROMO_UNKNOWN', message: 'Ce code n’est pas valide.' });
  const english = (await site('POST', '/offer/price', { slug: bath.slug, promoCode: 'NOPE', language: 'en' })).body.data;
  assert.equal(english.promoRefusal.message, 'This code is not valid.');
  assert.deepEqual((await site('GET', '/offer')).body.data.promoCodeTargets, ['voucher']);
}));

test('rule 13 — an amount voucher never takes a code: refused for the product, at the price and at the order', () => withServer(async ({ site, place }) => {
  reset();
  code();
  const priced = (await site('POST', '/offer/price', { slug: lodgingCampaign.slug, amountCents: 10000, promoCode: 'NOEL25' })).body.data;
  assert.equal(priced.dueCents, 10000);
  assert.equal(priced.promoRefusal.code, 'PROMO_NOT_FOR_PRODUCT');
  assert.equal(priced.promoRefusal.message, 'Ce code ne s’applique pas à ce bon.');
  const before = db.prepare('SELECT COUNT(*) AS n FROM gift_voucher_orders').get().n;
  const placed = await place({ slug: lodgingCampaign.slug, amountCents: 10000, promoCode: 'NOEL25', termsVersionId: 4 });
  assert.equal(placed.status, 422);
  assert.equal(placed.body.error.code, 'PROMO_NOT_FOR_PRODUCT');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM gift_voucher_orders').get().n, before, 'no order');
}));

test('rules 6, 9, 13 — the order stores the discount and holds the use; the link asks what is due, item by item at each VAT rate; the payment issues the voucher with the face value and confirms the use', () => withServer(async ({ server, site, place }) => {
  reset();
  const id = code({ maxUses: 3 });
  const placed = await place({ promoCode: 'noel25' });
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  const { orderId, token } = placed.body.data;
  assert.equal(placed.body.data.dueCents, 9810);
  const row = order(orderId);
  assert.deepEqual([row.amountCents, row.discountCents, row.promoCode], [10900, 1090, 'NOEL25']);
  assert.deepEqual(model.usesOf(id).map((u) => [u.ref, u.state, u.discountCents]), [[`voucher:${orderId}`, 'held', 1090]]);
  assert.equal((await site('POST', `/orders/${orderId}/pay`, { token })).status, 200);
  const { items, ...link } = shop.links.at(-1).sale;
  assert.equal(link.amountCents, 9810);
  assert.equal(items.reduce((sum, item) => sum + item.totalCents, 0), 9810, 'the discount is shared over the items');
  assert.deepEqual([...new Set(items.map((i) => i.vatRatePercent))].sort(), [10, 20]);
  assert.deepEqual(paid(orderId, 41, 10900), { reason: 'montant payé différent de celui du bon cadeau', refundOwed: true }, 'the face value is not what was asked');
  assert.deepEqual(paid(orderId, 42, 9810), { effect: 'voucher-issued' });
  const voucher = voucherOf(orderId);
  assert.deepEqual([voucher.amountCents, voucher.discountCents, voucher.promoCode], [10900, 1090, 'NOEL25']);
  assert.equal(JSON.parse(voucher.contents).resource.includedMinutes, 120, 'the full contents');
  assert.deepEqual(db.prepare('SELECT kind, amountCents FROM gift_voucher_movements WHERE voucherId = ?').all(voucher.id), [{ kind: 'issue', amountCents: 10900 }], 'the ledger keeps the face value');
  assert.equal(api.vouchers.find(voucher.id).balanceCents, 10900);
  const [use] = model.usesOf(id);
  assert.equal(use.state, 'confirmed');
  assert.equal(use.subject.label, `Bon ${voucher.number}`);
  assert.equal(use.subject.path, `/bons-cadeaux?bon=${voucher.id}`);
  // Rule 17 — the fiche of the voucher says what was paid and the code behind it.
  const read = (await server.call('GET', `/api/gift-vouchers/${voucher.id}`)).body;
  assert.deepEqual([read.amountCents, read.paidCents, read.promo], [10900, 9810, { code: 'NOEL25', discountCents: 1090, label: 'Code promo NOEL25 : −10,90 €' }]);
  await api.receipt.idle();
}));

test('rule 13 — the books, the VAT and the Qonto invoice use what was paid, the discount shared over the VAT lines', () => withServer(async ({ place }) => {
  reset();
  code();
  const { orderId } = (await place({ promoCode: 'NOEL25' })).body.data;
  paid(orderId, 51, 9810);
  const voucher = voucherOf(orderId);
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  const sales = api.salesBetween({ from: '2026-11-15', to: '2026-11-15' }).filter((s) => s.key.startsWith(`giftVoucher:${voucher.id}`));
  assert.deepEqual(sales.map((s) => s.vatRate).sort(), [10, 20]);
  assert.equal(sales.reduce((sum, s) => sum + s.booksCents, 0), 9810);
  const rules = require('../../gift-vouchers/voucherRules');
  const net = rules.vatLinesOf(api.vouchers.find(voucher.id));
  assert.equal(net.reduce((sum, l) => sum + l.htCents + l.vatCents, 0), 9810);
  assert.ok(net.every((l) => l.vatCents >= 0));
  // The invoice leaves right after the sale (online-sale-invoices rule 6): never awaited by the payment, so the suite waits for the issuer to be asked.
  for (let waited = 0; waited < 50 && !invoices.length; waited += 1) await new Promise((resolve) => { setTimeout(resolve, 10); }); // eslint-disable-line no-await-in-loop
  const request = invoices.at(-1);
  assert.equal(request.items.reduce((sum, item) => sum + item.amountCents, 0), 9810);
  assert.equal(request.expectedTotalCents, 9810);
  await api.receipt.idle();
}));

test('rule 8, 13 — a code worth more than the voucher makes it free: no link, issued at once, books and VAT at 0, no invoice, the use confirmed', () => withServer(async ({ place }) => {
  reset();
  const id = code({ mode: 'amount', value: 500 });
  const linksBefore = shop.links.length;
  const placed = await place({ promoCode: 'NOEL25' });
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  assert.equal(placed.body.data.free, true);
  assert.equal(placed.body.data.dueCents, 0);
  const { orderId } = placed.body.data;
  assert.equal(order(orderId).state, 'issued');
  assert.equal(shop.links.length, linksBefore, 'no payment link');
  const voucher = voucherOf(orderId);
  assert.deepEqual([voucher.amountCents, voucher.discountCents], [10900, 10900], 'the remainder of the code is lost, never kept');
  assert.equal(api.vouchers.find(voucher.id).balanceCents, 10900, 'the voucher is worth its full contents');
  assert.deepEqual(model.usesOf(id).map((u) => [u.state, u.discountCents]), [['confirmed', 10900]]);
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  assert.deepEqual(api.salesBetween({ from: '2026-11-15', to: '2026-11-15' }).filter((s) => s.key.startsWith(`giftVoucher:${voucher.id}`)), [], 'no sale, no VAT');
  const refused = await api.invoicing.issue(voucher.id);
  assert.equal(refused.code, 'NOTHING_TO_INVOICE');
  await api.receipt.idle();
}));

test('rule 9 — the cap holds for the last order; an abandoned order gives its use back with the purge', () => withServer(async ({ place }) => {
  reset();
  const id = code({ maxUses: 1 });
  const first = await place({ promoCode: 'NOEL25' });
  assert.equal(first.status, 201);
  const second = await place({ promoCode: 'NOEL25' });
  assert.equal(second.status, 422);
  assert.equal(second.body.error.code, 'PROMO_UNAVAILABLE');
  assert.equal(second.body.error.details[0].field, 'promoCode');
  const orders = db.prepare('SELECT COUNT(*) AS n FROM gift_voucher_orders WHERE promoCode IS NOT NULL').get().n;
  assert.ok(orders >= 1);
  const saved = clock.at;
  clock.at = new Date(saved.getTime() + 8 * 24 * 60 * 60 * 1000);
  try {
    api.purgeStaleOrders();
  } finally {
    clock.at = saved;
  }
  assert.deepEqual(model.usesOf(id).map((u) => u.state), ['released']);
}));

test('rule 6 — the order keeps its discount when the code has ended or been switched off since: the link and the payment still follow', () => withServer(async ({ site, place }) => {
  reset();
  const id = code();
  const { orderId, token } = (await place({ promoCode: 'NOEL25' })).body.data;
  model.setDisabled(id, true);
  assert.equal((await site('POST', `/orders/${orderId}/pay`, { token })).status, 200);
  assert.equal(shop.links.at(-1).sale.amountCents, 9810);
  assert.deepEqual(paid(orderId, 61, 9810), { effect: 'voucher-issued' });
  assert.equal(model.usesOf(id)[0].state, 'confirmed');
}));

test('rule 6 — a payment that comes after the use was given back counts the use again from what the order stored', () => withServer(async ({ place }) => {
  reset();
  const id = code();
  const { orderId } = (await place({ promoCode: 'NOEL25' })).body.data;
  provider.release(`voucher:${orderId}`, 'lapsed');
  assert.deepEqual(model.usesOf(id).map((u) => u.state), ['released']);
  assert.deepEqual(paid(orderId, 71, 9810), { effect: 'voucher-issued' });
  assert.deepEqual(model.usesOf(id).map((u) => [u.state, u.discountCents]), [['confirmed', 1090]], 'the same use, counted again');
}));

test('rule 13 — an order whose contents fell to its discount before payment is issued at once, never given a 0 € link', () => withServer(async ({ site, place }) => {
  reset();
  const id = code();
  const { orderId, token } = (await place({ promoCode: 'NOEL25' })).body.data;
  db.prepare('UPDATE gift_voucher_orders SET discountCents = amountCents WHERE id = ?').run(orderId);
  const linksBefore = shop.links.length;
  const answer = await site('POST', `/orders/${orderId}/pay`, { token });
  assert.equal(answer.body.error.code, 'VOUCHER_ALREADY_ISSUED');
  assert.equal(order(orderId).state, 'issued');
  assert.equal(shop.links.length, linksBefore, 'no payment link');
  assert.equal(model.usesOf(id)[0].state, 'confirmed');
  await api.receipt.idle();
}));

test('rule 13 — cancelling a voucher a code made free owes no refund', () => withServer(async ({ server, place }) => {
  reset();
  code({ mode: 'amount', value: 500 });
  const { orderId } = (await place({ promoCode: 'NOEL25' })).body.data;
  const voucher = voucherOf(orderId);
  const cancelled = await server.call('POST', `/api/gift-vouchers/${voucher.id}/cancel`, {});
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM gift_voucher_refunds WHERE voucherId = ?').get(voucher.id).n, 0);
  await api.receipt.idle();
}));

test('rule 13 — cancelling the voucher refunds what was paid, never the face value', () => withServer(async ({ server, place }) => {
  reset();
  code();
  const { orderId } = (await place({ promoCode: 'NOEL25' })).body.data;
  paid(orderId, 81, 9810);
  const voucher = voucherOf(orderId);
  const cancelled = await server.call('POST', `/api/gift-vouchers/${voucher.id}/cancel`, {});
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal(db.prepare('SELECT amountCents FROM gift_voucher_refunds WHERE voucherId = ?').get(voucher.id).amountCents, 9810);
}));

test('rule 13 — without the plugin the order is placed at its price and a typed code is said unavailable', () => withServer(async ({ site, place }) => {
  reset();
  code();
  registry.configure({ isActive: (pluginId) => pluginId !== 'promo-codes', allows: () => true });
  try {
    const priced = (await site('POST', '/offer/price', { slug: bath.slug, promoCode: 'NOEL25' })).body.data;
    assert.equal(priced.dueCents, 10900);
    assert.equal(priced.promoRefusal.code, 'PROMO_UNAVAILABLE');
    assert.equal((await place({ promoCode: 'NOEL25' })).status, 422);
    assert.equal((await place()).status, 201, 'a purchase with no code goes on');
  } finally {
    registry.configure({ isActive: () => true, allows: () => true });
  }
}));
