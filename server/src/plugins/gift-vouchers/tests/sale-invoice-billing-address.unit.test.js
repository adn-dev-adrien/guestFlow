// specs/accounting/sale-invoice-billing-address.md — gift vouchers: the billing details judged on the order (rules 1-2), kept on the order and copied to the voucher (5), the name of the invoice (6),
// the end of `needs-address` (9-10) and the invoice joined to, or sent after, the voucher's mail (11-14).
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const fx = require('./giftVoucherFixtures');
const { termsStub } = require('./termsFixture');
const { readBilling } = require('../../../shared/billingAddress');
const { MIGRATIONS } = require('../migrations');

const SENT_AT = new Date().toISOString();

const IP = '10.0.0.1';
const BILLING = { name: 'Camille Durand', street: '3 rue des Lilas', postcode: '07000', city: 'Privas', country: 'FR' };

test('rules 1-2 — the five fields are judged: France wants 5 digits, a foreign postcode 1 to 20 characters, texts 200 at most, the country is on the list', () => {
  assert.deepEqual(readBilling(BILLING), { ok: true, value: BILLING });
  assert.equal(readBilling({ ...BILLING, country: 'BE', postcode: '1000' }).ok, true);
  assert.equal(readBilling({ ...BILLING, country: undefined }).value.country, 'FR', 'the select defaults to France');
  const refused = (over) => { const r = readBilling({ ...BILLING, ...over }); return r.ok ? null : r.field; };
  assert.equal(refused({ postcode: '750' }), 'billing.postcode');
  assert.equal(refused({ country: 'BE', postcode: 'x'.repeat(21) }), 'billing.postcode');
  assert.equal(refused({ name: '   ' }), 'billing.name');
  assert.equal(refused({ street: '' }), 'billing.street');
  assert.equal(refused({ city: 'x'.repeat(201) }), 'billing.city');
  assert.equal(refused({ city: 12 }), 'billing.city');
  assert.equal(refused({ country: 'ZZ' }), 'billing.country');
  assert.equal(readBilling('texte').ok, false);
  assert.equal(readBilling(null).ok, false);
  assert.match(readBilling({ ...BILLING, postcode: '75' }).message.en, /5 digits/);
});

function stubs() {
  const qonto = { ready: true, issued: [], hang: false, pdf: { bytes: Buffer.from('%PDF-invoice'), fileName: 'x.pdf' } };
  const issuer = {
    id: 'stub',
    isReady: () => qonto.ready,
    async issue(request) {
      if (qonto.hang) await new Promise((resolve) => { qonto.release = resolve; });
      qonto.issued.push(request);
      return { invoiceId: `inv-${qonto.issued.length}`, number: `F-2026-${String(qonto.issued.length).padStart(4, '0')}`, totalCents: request.expectedTotalCents, clientId: 'c', markedPaid: true };
    },
    async findCardBatch() { return null; },
    async invoiceStatus() { return 'unpaid'; },
    async invoicePdf() { return qonto.pdf; },
    invoiceAppUrl: () => 'https://app.qonto.test/invoices',
  };
  const payments = { attachToCredits: async () => ({ attached: 0 }), attachInvoice: async () => ({ state: 'attached' }), attachmentView: () => ({ state: 'pending', creditLabel: null, parts: [], error: null }) };
  return { qonto, issuer, payments };
}

async function withShop(fn, { invoiceWaitMs } = {}) {
  const s = stubs();
  const mails = [];
  const fixture = fx.buildApi(undefined, {
    deps: {
      issuers: () => s.issuer,
      corePayments: s.payments,
      invoiceWaitMs,
      onlineSaleAvailable: () => true,
      terms: termsStub({ lodging: 4 }),
      siteOrigin: () => 'https://site.example.test',
      sendTemplate: async (m) => { mails.push(m); return { messageId: 'm', sent: true }; },
    },
  });
  const server = await fx.start(fixture);
  const order = (body = {}) => server.call('POST', '/public/v1/gift-vouchers/orders', {
    amountCents: 15000, recipientFirstName: 'Marie', recipientLastName: 'Durand', senderName: 'Paul', email: 'paul@example.test', termsVersionId: 4, language: 'fr', billing: BILLING, ...body, ...fx.solvedProof({ ip: IP }),
  }, { 'x-test-ip': IP });
  const placed = async (body) => { const res = await order(body); assert.equal(res.status, 201, JSON.stringify(res.body)); return res.body.data; };
  const paid = (orderId, linkId = 41) => fixture.api.orderPaid({ ref: String(orderId), linkId, amountCents: 15000 });
  const voucherOf = (orderId) => fixture.db.prepare('SELECT * FROM gift_vouchers WHERE orderId = ?').get(orderId);
  const receiptMails = () => mails.filter((m) => m.stableKey === 'voucher_receipt');
  const invoiceMails = () => mails.filter((m) => m.stableKey === 'outside_invoice');
  try {
    await fn({
      ...fixture, ...s, server, order, placed, paid, voucherOf, mails, receiptMails, invoiceMails,
    });
  } finally {
    await server.close();
  }
}

test('rules 2, 5 — the order keeps the billing details; a wrong one is refused with the field named, in the page\'s language; an older connector sending none still orders', () => withShop(async ({ order, db }) => {
  const ok = await order();
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.deepEqual(JSON.parse(db.prepare('SELECT billing FROM gift_voucher_orders').get().billing), BILLING);
  const bad = await order({ billing: { ...BILLING, postcode: '750' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'BILLING_INVALID');
  assert.deepEqual(bad.body.error.details, [{ field: 'billing.postcode' }]);
  assert.match(bad.body.error.message, /5 chiffres/);
  const en = await order({ language: 'en', billing: { ...BILLING, name: '' } });
  assert.match(en.body.error.message, /Required/);
  assert.equal((await order({ billing: undefined })).status, 201, 'no billing key: the placeholder covers it');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM gift_voucher_orders').get().n, 2, 'a refused order stores nothing');
}));

test('rules 5-6, 11 — a paid order copies its billing to the voucher; the invoice is made out to the billing name, with its address and country', () => withShop(async ({
  placed, paid, voucherOf, qonto, api,
}) => {
  const { orderId } = await placed({ billing: { ...BILLING, country: 'BE', postcode: '1000', city: 'Bruxelles' } });
  paid(orderId);
  await api.receipt.idle();
  const v = voucherOf(orderId);
  assert.equal(JSON.parse(v.invoiceBilling).country, 'BE');
  assert.equal(v.invoiceState, 'issued');
  const { client } = qonto.issued[0];
  assert.deepEqual([client.firstName, client.lastName, client.street, client.postcode, client.city, client.countryCode], ['Camille', 'Durand', '3 rue des Lilas', '1000', 'Bruxelles', 'BE']);
}));

test('rule 6 — the name is the billing name, else « De la part de », else nothing (the issuer\'s placeholder)', () => withShop(async ({ api, db }) => {
  const sold = (extra) => {
    const id = Number(db.prepare("INSERT INTO gift_voucher_orders (amountCents, state, source, createdAt, contents) VALUES (15000, 'issued', 'site', '" + SENT_AT + "', '{}')").run().lastInsertRowid);
    return { id, extra };
  };
  const base = sold();
  const row = (billing, senderName) => ({
    id: base.id, orderId: base.id, senderName, invoiceBilling: billing ? JSON.stringify(billing) : null, amountCents: 15000, issuedAt: SENT_AT, contents: '{}', vatLines: null, number: 'BC-1', invoiceCancelledAt: null,
  });
  const who = (v) => { const { client } = api.invoicing.requestOf(v); return [client.firstName, client.lastName]; };
  assert.deepEqual(who(row({ name: 'Camille Durand' }, 'Fabienne')), ['Camille', 'Durand']);
  assert.deepEqual(who(row(null, 'Fabienne Roux')), ['Fabienne', 'Roux']);
  assert.deepEqual(who(row(null, '')), ['', '']);
}));

test('rules 9-10 — the catch-up: the vouchers that waited for an address go back to « pending », their typed address kept', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE gift_vouchers (id INTEGER PRIMARY KEY, invoiceState TEXT, invoiceBilling TEXT);
    CREATE TABLE gift_voucher_orders (id INTEGER PRIMARY KEY);
    CREATE TABLE email_log (id INTEGER PRIMARY KEY, mailKey TEXT, status TEXT, sentAt TEXT);
    CREATE VIEW read_email_log AS SELECT * FROM email_log;`);
  db.prepare("INSERT INTO gift_vouchers VALUES (1, 'needs-address', '{\"street\":\"1 rue\"}'), (2, 'issued', NULL), (3, 'failed', NULL)").run();
  db.prepare("INSERT INTO email_log (mailKey, status, sentAt) VALUES ('voucher-invoice:2', 'sent', '" + SENT_AT + "')").run();
  const step = MIGRATIONS.find((m) => m.name === 'gift_vouchers_billing_address_v12');
  step.up(db);
  step.up(db);
  assert.deepEqual(db.prepare('SELECT id, invoiceState, invoiceBilling, invoiceMailedAt FROM gift_vouchers ORDER BY id').all(), [
    { id: 1, invoiceState: 'pending', invoiceBilling: '{"street":"1 rue"}', invoiceMailedAt: null },
    { id: 2, invoiceState: 'issued', invoiceBilling: null, invoiceMailedAt: SENT_AT },
    { id: 3, invoiceState: 'failed', invoiceBilling: null, invoiceMailedAt: null },
  ]);
  assert.ok(db.prepare('PRAGMA table_info(gift_voucher_orders)').all().some((c) => c.name === 'billing'));
});

test('rules 11-12 — the voucher mail carries <number>.pdf of the invoice when it is issued within the wait, and the invoice mail never goes a second time', () => withShop(async ({
  placed, paid, voucherOf, receiptMails, invoiceMails, api,
}) => {
  const { orderId } = await placed();
  paid(orderId);
  await api.receipt.idle();
  await new Promise((resolve) => { setImmediate(resolve); });
  const v = voucherOf(orderId);
  assert.equal(receiptMails().length, 1);
  assert.deepEqual(receiptMails()[0].attachments.map((a) => a.filename), [`${v.number}.pdf`, 'F-2026-0001.pdf'], 'the voucher, then the invoice');
  assert.ok(v.invoiceMailedAt, 'recorded: the customer has it');
  assert.equal(invoiceMails().length, 0, 'no second mail');
}));

test('rules 12-13 — a slow Qonto: the voucher mail leaves without the invoice after the wait; the invoice is issued later, no mail goes by itself, the sale says it was not sent', () => withShop(async ({
  placed, paid, voucherOf, receiptMails, invoiceMails, qonto, api,
}) => {
  qonto.hang = true;
  const { orderId } = await placed();
  paid(orderId);
  await api.receipt.idle();
  assert.equal(receiptMails().length, 1);
  assert.equal(receiptMails()[0].attachments.length, 1, 'the voucher only');
  assert.equal(voucherOf(orderId).invoiceMailedAt, null);
  qonto.release();
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.equal(voucherOf(orderId).invoiceState, 'issued');
  await api.invoicing.watch();
  await new Promise((resolve) => { setTimeout(resolve, 30); });
  assert.equal(invoiceMails().length, 0, 'nothing leaves by itself');
  assert.equal(voucherOf(orderId).invoiceMailedAt, null);
  assert.equal(api.invoicing.view(voucherOf(orderId)).notice, 'Facture non envoyée au client');
}, { invoiceWaitMs: 20 }));

test('rule 13 — a voucher sold at the desk: its invoice sends no mail; « Envoyer par mail » records it and the notice goes', () => withShop(async ({
  server, invoiceMails, api, db,
}) => {
  const sold = await server.call('POST', '/api/gift-vouchers', {
    amountCents: 15000, recipientFirstName: 'Marie', recipientLastName: 'Durand', senderName: 'Paul Martin', email: 'paul@example.test', paymentMethod: 'transfer',
  });
  assert.equal(sold.status, 201, JSON.stringify(sold.body));
  await settleSoon();
  await api.invoicing.watch();
  await settleSoon();
  assert.equal(invoiceMails().length, 0, 'the template is manual: nothing leaves by itself');
  const voucher = () => db.prepare('SELECT * FROM gift_vouchers WHERE id = ?').get(sold.body.id);
  assert.equal(voucher().invoiceMailedAt, null);
  assert.equal(api.invoicing.view(voucher()).notice, 'Facture non envoyée au client');
  assert.equal((await api.invoiceMail.send(sold.body.id, {})).status, 200);
  assert.ok(voucher().invoiceMailedAt);
  assert.equal(api.invoicing.view(voucher()).notice, null);
}));

test('rule 13 — a voucher mail resent: it joins the invoice only to the buyer and only while the buyer has not had it', () => withShop(async ({
  server, receiptMails, db,
}) => {
  const sold = await server.call('POST', '/api/gift-vouchers', {
    amountCents: 15000, recipientFirstName: 'Marie', recipientLastName: 'Durand', senderName: 'Paul Martin', email: 'paul@example.test', paymentMethod: 'transfer',
  });
  await settleSoon();
  const resend = (body) => server.call('POST', `/api/gift-vouchers/${sold.body.id}/resend`, body);
  assert.equal((await resend({ email: 'other@example.test' })).status, 200);
  assert.equal(receiptMails().at(-1).attachments.length, 1, 'another address: the voucher only');
  assert.equal(db.prepare('SELECT invoiceMailedAt FROM gift_vouchers WHERE id = ?').get(sold.body.id).invoiceMailedAt, null);
  assert.equal((await resend({})).status, 200);
  assert.equal(receiptMails().at(-1).attachments.length, 2, 'the buyer: the voucher and the invoice');
  assert.ok(db.prepare('SELECT invoiceMailedAt FROM gift_vouchers WHERE id = ?').get(sold.body.id).invoiceMailedAt);
  assert.equal((await resend({})).status, 200);
  assert.equal(receiptMails().at(-1).attachments.length, 1, 'the buyer already has it');
}));

function settleSoon() { return new Promise((resolve) => { setTimeout(resolve, 60); }); }
