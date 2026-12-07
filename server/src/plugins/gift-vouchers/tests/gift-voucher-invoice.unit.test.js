// specs/accounting/online-sale-invoices.md rules 5-11, 12-15 — the invoice of a gift voucher: which vouchers get one (every sale but « Offert » and the caisse interne), when, its content,
// its number in the books, its retry, its cancellation in Qonto, and where its PDF is joined.
const test = require('node:test');
const assert = require('node:assert/strict');

const fx = require('./giftVoucherFixtures');

// A stand-in for Qonto and for the payment provider's side of `core.payments`.
function stubs() {
  const qonto = {
    ready: true, failWith: null, issued: [], batchLookups: [], batch: null, status: 'unpaid', pdf: { bytes: Buffer.from('%PDF'), fileName: 'x.pdf' },
  };
  const issuer = {
    id: 'stub',
    isReady: () => qonto.ready,
    async issue(request) {
      if (qonto.failWith) throw qonto.failWith;
      qonto.issued.push(request);
      return { invoiceId: `inv-${qonto.issued.length}`, number: `F-2026-${String(qonto.issued.length).padStart(4, '0')}`, totalCents: request.expectedTotalCents, clientId: 'c', markedPaid: true };
    },
    async findCardBatch(date) { qonto.batchLookups.push(date); return qonto.batch; },
    async attach() { return { attachmentId: 'a' }; },
    async invoiceStatus() { return qonto.status; },
    async invoicePdf() { return qonto.pdf; },
    invoiceAppUrl: () => 'https://app.qonto.test/invoices',
  };
  const provider = { joined: [], attached: [], view: { state: 'pending', creditLabel: 'Mollie', parts: [], error: null } };
  const payments = {
    attachToCredits: async (args) => { provider.joined.push(args); return { attached: 0 }; },
    attachInvoice: async (args) => { provider.attached.push(args); return { state: 'attached' }; },
    attachmentView: () => provider.view,
  };
  return { qonto, issuer, provider, payments };
}

async function withShop(fn) {
  const s = stubs();
  const fixture = fx.buildApi(undefined, { deps: { issuers: () => s.issuer, corePayments: s.payments } });
  const server = await fx.start(fixture);
  // Rule 6 — the desk answers before Qonto does: `sellNow` is that answer, `sell` the voucher once the invoice attempt has run.
  const sellNow = (body = {}) => server.call('POST', '/api/gift-vouchers', {
    amountCents: 15000, recipientFirstName: 'Marie', recipientLastName: 'Durand', senderName: 'Paul Martin', email: 'paul@example.test', paymentMethod: 'transfer', ...body,
  });
  const sell = async (body = {}) => {
    const answered = await sellNow(body);
    if (answered.status !== 201) return answered;
    await new Promise((resolve) => { setImmediate(resolve); });
    return { ...answered, body: (await server.call('GET', `/api/gift-vouchers/${answered.body.id}`)).body };
  };
  const row = (id) => fixture.db.prepare('SELECT * FROM gift_vouchers WHERE id = ?').get(id);
  const books = () => fixture.api.salesBetween({ from: '2026-11-01', to: '2026-11-30' }); // date-literal-ok: the suite runs on its own clock, never the real today
  try {
    await fn({
      ...fixture, ...s, server, sell, sellNow, row, books,
    });
  } finally {
    await server.close();
  }
}

test('rule 5 — a voucher sold at the desk by card, cheque, transfer or cash is invoiced; one given away, or sold into the caisse interne, is not', () => withShop(async ({ sell, qonto, row }) => {
  for (const method of ['card', 'cheque', 'transfer', 'cash']) {
    const sold = await sell({ paymentMethod: method });
    assert.equal(sold.status, 201, method);
    assert.equal(sold.body.invoice.state, 'issued', method);
    assert.match(row(sold.body.id).invoiceNumber, /^F-2026-/);
  }
  const issuedBefore = qonto.issued.length;
  const offered = await sell({ outcome: 'offered' });
  assert.equal(offered.body.invoice.state, 'offered');
  const internal = await sell({ paymentMethod: 'cash', internalCash: true });
  assert.equal(internal.body.invoice.state, 'internal');
  assert.equal(internal.body.internalCash, true);
  assert.equal(qonto.issued.length, issuedBefore, 'nothing was sent to Qonto for either');
}));

test('rules 7-8 — « Caisse interne » belongs to a sale in cash only, and is fixed at the sale: out of the books, never invoiced', () => withShop(async ({ sell, books, row }) => {
  const refused = await sell({ paymentMethod: 'card', internalCash: true });
  assert.deepEqual([refused.status, refused.body.code], [400, 'INTERNAL_CASH_INVALID']);
  assert.equal((await sell({ paymentMethod: 'cash', internalCash: 'yes' })).body.code, 'FIELD_INVALID');
  const kept = await sell({ paymentMethod: 'cash', internalCash: true });
  assert.equal(row(kept.body.id).internalCash, 1);
  assert.deepEqual(books().filter((sale) => sale.label === `Bon cadeau ${kept.body.number}`), [], 'the books list nothing for it');
  const ordinary = await sell({ paymentMethod: 'cash' });
  assert.equal(row(ordinary.body.id).internalCash, 0);
  assert.equal(books().filter((sale) => sale.label === `Bon cadeau ${ordinary.body.number}`).length, 1);
}));

test('rule 9 — one invoice per voucher in the buyer\'s name, one line per VAT rate it carries, dated the day the money was collected, for the voucher\'s amount', () => withShop(async ({ sell, qonto, api, db }) => {
  const sold = await sell({ paymentMethod: 'transfer', senderName: 'Jean-Baptiste Lefebvre-Montarnal' });
  const request = qonto.issued.at(-1);
  assert.deepEqual([request.client.firstName, request.client.lastName], ['Jean-Baptiste', 'Lefebvre-Montarnal']);
  assert.deepEqual([request.paid, request.expectedTotalCents, request.issueDate, request.performanceDate], [true, 15000, '2026-11-15', '2026-11-15']); // date-literal-ok: the suite runs on its own clock, never the real today
  assert.equal(request.items.length, 1);
  assert.match(request.items[0].title, new RegExp(`Bon cadeau ${sold.body.number}`));
  assert.equal(request.idempotencyKey, `gift-voucher:${sold.body.id}:invoice:0`);
  // Three VAT rates and a rounding cent: the lines add up to the voucher's amount, each group named for the issuer's per-group solver.
  db.prepare('UPDATE gift_vouchers SET vatLines = ? WHERE id = ?').run(JSON.stringify([
    { ratePercent: 20, htCents: 5000, vatCents: 1000 }, { ratePercent: 10, htCents: 4545, vatCents: 455 }, { ratePercent: 5.5, htCents: 3791, vatCents: 209 },
  ]), sold.body.id);
  const three = api.invoicing.requestOf(api.vouchers.find(sold.body.id));
  assert.deepEqual(three.items.map((item) => [item.vatRate, item.amountCents]), [[20, 6000], [10, 5000], [5.5, 4000]]);
  assert.equal(three.items.reduce((sum, item) => sum + item.amountCents, 0), 15000);
  assert.deepEqual(three.items.map((item) => item.vatGroup), ['voucher:20', 'voucher:10', 'voucher:5.5']);
}));

test('rule 10 — once issued, the voucher\'s entries in the books carry the invoice number, and lose it when Qonto cancels the invoice', () => withShop(async ({ sell, books, qonto, api }) => {
  const sold = await sell({ paymentMethod: 'transfer' });
  const [entry] = books().filter((sale) => sale.label === `Bon cadeau ${sold.body.number}`);
  assert.match(entry.invoiceNumber, /^F-2026-/);
  qonto.status = 'canceled';
  await api.invoicing.watch();
  const [after] = books().filter((sale) => sale.label === `Bon cadeau ${sold.body.number}`);
  assert.equal(after.invoiceNumber, null);
}));

test('rule 11 — cancelling an invoiced voucher does not cancel its invoice: the detail says the credit note is the operator\'s; an invoice cancelled by hand in Qonto shows as cancelled', () => withShop(async ({ sell, server, qonto, api }) => {
  const sold = await sell({ paymentMethod: 'transfer' });
  const cancelled = await server.call('POST', `/api/gift-vouchers/${sold.body.id}/cancel`, { reason: 'Erreur de saisie' });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  const detail = await server.call('GET', `/api/gift-vouchers/${sold.body.id}`);
  assert.deepEqual([detail.body.invoice.state, detail.body.invoice.creditNoteDue, detail.body.invoice.number], ['issued', true, sold.body.invoice.number]);
  qonto.status = 'canceled';
  await api.invoicing.watch();
  assert.equal((await server.call('GET', `/api/gift-vouchers/${sold.body.id}`)).body.invoice.state, 'cancelled');
}));

test('rule 2, 6 — a Qonto that refuses leaves the voucher sold and « Facture en attente »; the hourly job issues it; an address is asked for, not retried', () => withShop(async ({ sell, qonto, api, row }) => {
  qonto.failWith = Object.assign(new Error('boom'), { status: 500 });
  const sold = await sell({ paymentMethod: 'transfer' });
  assert.equal(sold.status, 201, 'the sale stands');
  assert.deepEqual([sold.body.invoice.state, row(sold.body.id).qontoInvoiceId], ['pending', null]);
  qonto.failWith = null;
  await api.invoicing.watch();
  assert.equal(row(sold.body.id).invoiceState, 'issued');
  qonto.failWith = Object.assign(new Error('adresse'), { code: 'ISSUER_NEEDS_ADDRESS' });
  const asking = await sell({ paymentMethod: 'transfer' });
  assert.equal(asking.body.invoice.state, 'needs-address');
  qonto.failWith = null;
  const count = qonto.issued.length;
  await api.invoicing.watch();
  assert.equal(qonto.issued.length, count, 'not retried until an address is typed');
}));

test('rule 6 — Qonto not connected: « Facturation Qonto non connectée », no attempt, issued once it is', () => withShop(async ({ sell, qonto, api }) => {
  qonto.ready = false;
  const sold = await sell({ paymentMethod: 'transfer' });
  assert.deepEqual([sold.body.invoice.state, sold.body.invoice.error, qonto.issued.length], ['pending', 'Facturation Qonto non connectée.', 0]);
  qonto.ready = true;
  await api.invoicing.watch();
  assert.equal(api.vouchers.find(sold.body.id).invoiceState, 'issued');
}));

test('rule 19 — the detail asks for an address, then the typed one is sent with the retry and the invoice is made', () => withShop(async ({ sell, qonto, server }) => {
  qonto.failWith = Object.assign(new Error('adresse'), { code: 'ISSUER_NEEDS_ADDRESS' });
  const sold = await sell({ paymentMethod: 'transfer' });
  assert.deepEqual(sold.body.invoice.billing, { street: '', postcode: '', city: '' });
  qonto.failWith = null;
  const bad = await server.call('POST', `/api/gift-vouchers/${sold.body.id}/invoice`, { billing: { postcode: '12' } });
  assert.deepEqual([bad.status, bad.body.code], [400, 'BILLING_INVALID']);
  const fixed = await server.call('POST', `/api/gift-vouchers/${sold.body.id}/invoice`, { billing: { street: '1 rue du Lac', postcode: '20100', city: 'Sartène' } });
  assert.equal(fixed.status, 200);
  assert.equal(fixed.body.invoice.state, 'issued');
  assert.deepEqual([qonto.issued.at(-1).client.street, qonto.issued.at(-1).client.city], ['1 rue du Lac', 'Sartène']);
}));

test('rule 12 — a desk card payment is joined to the day\'s card batch; cash, cheque and transfer to nothing', () => withShop(async ({ sell, qonto, provider }) => {
  qonto.batch = { transactionId: 'tx-batch', settledAt: '2026-11-15T09:00:00Z' }; // date-literal-ok: the suite runs on its own clock, never the real today
  await sell({ paymentMethod: 'card' });
  assert.deepEqual(provider.attached.map((call) => [call.transactionId, call.part]), [['tx-batch', 'batch']]);
  provider.attached.length = 0;
  qonto.batchLookups.length = 0;
  for (const method of ['cash', 'cheque', 'transfer']) await sell({ paymentMethod: method });
  assert.deepEqual([provider.attached, qonto.batchLookups], [[], []]);
}));

test('rules 12, 14 — a voucher paid through a payment link is joined to the provider\'s credits of that link, never to the card batch, and is found from the link', () => withShop(async ({ api, qonto, provider, db }) => {
  const parties = api.offerService.partiesOf({ recipientFirstName: 'Marie', recipientLastName: 'Durand', senderName: 'Paul Martin', email: 'paul@example.test' }, { emailRequired: true });
  const created = api.offerService.createOrder({ request: { amountCents: 15000 }, parties: parties.value, source: 'site', createdBy: 'public' });
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.deepEqual(api.orderPaid({ ref: String(created.order.id), linkId: 77, amountCents: 15000 }), { effect: 'voucher-issued' });
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  const voucher = db.prepare('SELECT * FROM gift_vouchers').get();
  assert.equal(voucher.invoiceState, 'issued');
  assert.deepEqual(provider.joined.map((call) => call.paymentLinkId), ['77']);
  assert.deepEqual(qonto.batchLookups, []);
  assert.deepEqual(api.invoicing.invoiceOfLink({ paymentLinkId: '77' }), { invoiceId: voucher.qontoInvoiceId });
  assert.equal(api.invoicing.invoiceOfLink({ paymentLinkId: '78' }), null);
}));

test('rule 12 — « Choisir la transaction » joins the PDF to the one the operator names', () => withShop(async ({ sell, provider, server }) => {
  const sold = await sell({ paymentMethod: 'transfer' });
  const picked = await server.call('POST', `/api/gift-vouchers/${sold.body.id}/invoice/attach`, { transactionId: 'tx-picked' });
  assert.equal(picked.status, 200);
  assert.deepEqual(provider.attached.at(-1), { invoiceId: 'inv-1', transactionId: 'tx-picked', part: 'manual' });
}));

test('rule 21 — a voucher sold before the invoices shows no invoice; a voucher with no Qonto on the install is never touched', async () => {
  const fixture = fx.buildApi();
  const server = await fx.start(fixture);
  try {
    const sold = await fx.issueManual(server, { paymentMethod: 'transfer' });
    assert.equal(sold.invoice, null);
    assert.equal(fixture.db.prepare('SELECT invoiceState FROM gift_vouchers WHERE id = ?').get(sold.id).invoiceState, null);
  } finally {
    await server.close();
  }
});

test('rule 6 — the desk sale answers at once with « Facture en attente »: Qonto\'s latency is never the desk\'s, and the invoice follows', () => withShop(async ({ sellNow, issuer, qonto, row }) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const issueNow = issuer.issue;
  issuer.issue = async (request) => { await gate; return issueNow(request); };
  const answered = await sellNow({ paymentMethod: 'card' });
  assert.equal(answered.status, 201, 'the response did not wait for Qonto');
  assert.equal(answered.body.invoice.state, 'pending');
  assert.equal(qonto.issued.length, 0);
  release();
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.equal(row(answered.body.id).invoiceState, 'issued');
  assert.equal(qonto.issued.length, 1);
}));

test('rule 6 — an unexpected failure of the attempt at sale is recorded as « Facture en attente », never thrown into the response', () => withShop(async ({ sellNow, issuer, row }) => {
  issuer.issue = async () => { throw new TypeError('unexpected'); };
  const answered = await sellNow({ paymentMethod: 'transfer' });
  assert.equal(answered.status, 201);
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(row(answered.body.id).invoiceState, 'pending');
}));

test('rules 2, 6 — Qonto\'s own 4xx refusal is shown on the voucher (« failed ») and not retried; a network error stays « pending » and is', () => withShop(async ({ sell, qonto, api, row }) => {
  qonto.failWith = Object.assign(new Error('Qonto a refusé la facture : nom invalide.'), { code: 'ISSUER_REFUSED' });
  const refused = await sell({ paymentMethod: 'transfer' });
  assert.deepEqual([refused.body.invoice.state, refused.body.invoice.error], ['failed', 'Qonto a refusé la facture : nom invalide.']);
  qonto.failWith = null;
  await api.invoicing.watch();
  assert.equal(row(refused.body.id).invoiceState, 'failed', 'not retried by the hourly job');
  assert.equal(qonto.issued.length, 0);
  qonto.failWith = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
  const down = await sell({ paymentMethod: 'transfer' });
  assert.equal(down.body.invoice.state, 'pending');
  qonto.failWith = null;
  await api.invoicing.watch();
  assert.equal(row(down.body.id).invoiceState, 'issued');
}));

test('rule 11 — a voucher cancelled while its invoice waits drops « Facture en attente »: nothing shows, nothing is retried', () => withShop(async ({ sell, qonto, api, row, db }) => {
  qonto.ready = false;
  const sold = await sell({ paymentMethod: 'transfer' });
  assert.equal(row(sold.body.id).invoiceState, 'pending');
  db.prepare("UPDATE gift_vouchers SET cancelledAt = '2026-11-16T10:00:00.000Z' WHERE id = ?").run(sold.body.id); // date-literal-ok: its own clock
  qonto.ready = true;
  await api.invoicing.watch();
  assert.deepEqual([row(sold.body.id).invoiceState, row(sold.body.id).invoiceError], [null, null]);
  assert.equal(api.invoicing.view(api.vouchers.find(sold.body.id)), null);
  assert.equal(qonto.issued.length, 0);
  const again = await api.invoicing.issue(sold.body.id);
  assert.equal(again.code, 'VOUCHER_CANCELLED');
}));
