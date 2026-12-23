// specs/accounting/sale-invoice-billing-address.md rule 12 — the voucher mail waits for the invoice's PDF (Qonto renders it after the invoice exists), asked again every interval;
// at the end of the wait it leaves without it and the reason is logged.
const test = require('node:test');
const assert = require('node:assert/strict');

const fx = require('./giftVoucherFixtures');
const { termsStub } = require('./termsFixture');

const IP = '10.0.0.1';
const BILLING = { name: 'Camille Durand', street: '3 rue des Lilas', postcode: '07000', city: 'Privas', country: 'FR' };
const PDF = { bytes: Buffer.from('%PDF-invoice') };

async function withShop(fn, { pdfs }) {
  let asked = 0;
  const issuer = {
    id: 'stub',
    isReady: () => true,
    async issue(request) { return { invoiceId: 'inv-1', number: 'F-2026-0001', totalCents: request.expectedTotalCents, clientId: 'c', markedPaid: true }; },
    async findCardBatch() { return null; },
    async invoiceStatus() { return 'unpaid'; },
    async invoicePdf() { const next = pdfs[Math.min(asked, pdfs.length - 1)]; asked += 1; return next; },
    invoiceAppUrl: () => 'https://app.qonto.test/invoices',
  };
  const payments = { attachToCredits: async () => ({ attached: 0 }), attachInvoice: async () => ({ state: 'attached' }), attachmentView: () => ({ state: 'pending', creditLabel: null, parts: [], error: null }) };
  const mails = [];
  const fixture = fx.buildApi(undefined, {
    deps: {
      issuers: () => issuer,
      corePayments: payments,
      invoiceWaitMs: 150,
      invoiceEveryMs: 40,
      onlineSaleAvailable: () => true,
      terms: termsStub({ lodging: 4 }),
      siteOrigin: () => 'https://site.example.test',
      sendTemplate: async (m) => { mails.push(m); return { messageId: 'm', sent: true }; },
    },
  });
  const server = await fx.start(fixture);
  try {
    const res = await server.call('POST', '/public/v1/gift-vouchers/orders', {
      amountCents: 15000, recipientFirstName: 'Marie', recipientLastName: 'Durand', senderName: 'Paul', email: 'paul@example.test', termsVersionId: 4, language: 'fr', billing: BILLING, ...fx.solvedProof({ ip: IP }),
    }, { 'x-test-ip': IP });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    fixture.api.orderPaid({ ref: String(res.body.data.orderId), linkId: 41, amountCents: 15000 });
    await fixture.api.receipt.idle();
    await fn({ mails: mails.filter((m) => m.stableKey === 'voucher_receipt'), asked: () => asked });
  } finally {
    await server.close();
  }
}

const attachmentNames = (mail) => mail.attachments.map((a) => a.filename);

test('rule 12 — a PDF Qonto has not rendered yet is asked again and joined to the voucher mail', async () => {
  await withShop(({ mails, asked }) => {
    assert.equal(mails.length, 1);
    assert.deepEqual(attachmentNames(mails[0]), [`${mails[0].attachments[0].filename}`, 'F-2026-0001.pdf']);
    assert.ok(asked() >= 3, 'asked at once, then at each interval');
  }, { pdfs: [null, null, PDF] });
});

test('rule 12 — a PDF that never comes: the mail leaves at the end of the wait without it, and says why', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  await withShop(({ mails }) => {
    assert.equal(mails.length, 1);
    assert.equal(mails[0].attachments.length, 1, 'the voucher PDF only');
    const line = warn.mock.calls.map((c) => c.arguments.join(' ')).find((l) => l.includes('[gift-vouchers]'));
    assert.match(line, /mailed without its invoice: ISSUER_PDF_PENDING/);
  }, { pdfs: [null] });
});

test('rule 12 — with no invoicing plugin no invoice is due: the voucher mail leaves at once, nothing logged', async () => {
  const mails = [];
  const logged = [];
  const fixture = fx.buildApi(undefined, {
    deps: {
      invoiceWaitMs: 5000,
      invoiceEveryMs: 1000,
      onlineSaleAvailable: () => true,
      terms: termsStub({ lodging: 4 }),
      siteOrigin: () => 'https://site.example.test',
      sendTemplate: async (m) => { mails.push(m); return { messageId: 'm', sent: true }; },
    },
  });
  const server = await fx.start(fixture);
  const original = console.warn;
  console.warn = (...args) => { logged.push(args.join(' ')); };
  try {
    const res = await server.call('POST', '/public/v1/gift-vouchers/orders', {
      amountCents: 15000, recipientFirstName: 'Marie', recipientLastName: 'Durand', senderName: 'Paul', email: 'paul@example.test', termsVersionId: 4, language: 'fr', billing: BILLING, ...fx.solvedProof({ ip: IP }),
    }, { 'x-test-ip': IP });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const started = Date.now();
    fixture.api.orderPaid({ ref: String(res.body.data.orderId), linkId: 42, amountCents: 15000 });
    await fixture.api.receipt.idle();
    assert.ok(Date.now() - started < 1000, 'no wait without an invoicing plugin');
    const receipts = mails.filter((m) => m.stableKey === 'voucher_receipt');
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].attachments.length, 1);
    assert.equal(logged.filter((l) => l.includes('without its invoice')).length, 0);
  } finally {
    console.warn = original;
    await server.close();
  }
});
