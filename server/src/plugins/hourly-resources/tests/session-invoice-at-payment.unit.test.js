// specs/accounting/online-sale-invoices.md rules 1-4, 12, 18 — the invoice of a session paid online: issued right after the booking commits, retried when Qonto refuses, left to the
// voucher for the voucher's part, issued once, and joined to the payment provider's credits — never to the on-site card batch.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createInvoicing } = require('../invoicing');
const { createOutsideOffer } = require('../outsideOffer');
const { createHoldsModel } = require('../holdsModel');

// The weekend grid repeats the week's: the suite books on any day of the week.
const bath = fx.newResource({
  hourlyExternalWeekendDayRate: 50, hourlyExternalWeekendEveningRate: 70, hourlyExternalWeekendNextDayRate: 45, hourlyExternalWeekendNextEveningRate: 63,
});
const silent = { error() {}, warn() {} };

// A stand-in for Qonto: what it was asked, what it answers next.
const qonto = {
  ready: true, failWith: null, issued: [], batchLookups: [], attached: [], pdf: { bytes: Buffer.from('%PDF') },
};
const issuer = {
  id: 'stub',
  isReady: () => qonto.ready,
  async issue(request) {
    if (qonto.failWith) throw qonto.failWith;
    qonto.issued.push(request);
    return {
      invoiceId: `inv-${qonto.issued.length}`, number: `F-2026-${String(qonto.issued.length).padStart(4, '0')}`, totalCents: request.expectedTotalCents, clientId: 'client-1', markedPaid: true,
    };
  },
  async findCardBatch(date) { qonto.batchLookups.push(date); return null; },
  async attach(args) { qonto.attached.push(args); return { attachmentId: 'att-1' }; },
  async invoiceStatus() { return 'unpaid'; },
  async invoicePdf() { return qonto.pdf; },
  invoiceAppUrl: (invoiceId) => `https://app.qonto.test/invoices#${invoiceId}`,
};
const invoicing = createInvoicing({
  bookings: () => fx.bookings, visits: () => fx.visits, issuers: () => issuer, now: () => fx.NOW, logger: silent,
});

// The payment provider's side, as `core.payments` reaches it: which credits it carries and what it was asked to join.
const provider = { joined: [], credits: [] };
const live = fx.registry.ensure('stub-payment-credits');
live.paymentCredits = {
  creditsOf: () => provider.credits,
  attachmentView: ({ paymentLinkId }) => ({
    state: 'pending', creditLabel: 'Mollie', parts: [], error: null, attempts: 0, paymentLinkId,
  }),
  attachToCredits: async (args) => { provider.joined.push(args); return { attached: 0 }; },
  attachInvoice: async () => ({ state: 'attached', error: null }),
};

// A session paid by one card payment through a payment link, booked on the day `date` (each on a day of its own so no two bookings meet).
let dayShift = 0;
function bookPaid({ linkId, atPayment = true } = {}) {
  dayShift += 1;
  const date = new Date(Date.parse(`${fx.DAY}T12:00:00Z`) + dayShift * 86400000).toISOString().slice(0, 10);
  const at = '10:00';
  const quote = fx.offer.quote({
    resourceId: bath, date, start: at, coveredBand: 'day', coveredMinutes: 60, coveredPeriod: null,
  });
  const answer = fx.offer.bookOutside({
    resourceId: bath,
    date,
    start: at,
    end: quote.endTime,
    customer: { name: 'Léa Martin', email: 'lea@example.test', phone: '0612345678' },
    fulfilments: [{ role: 'session', ...quote.session.line }],
    lines: [],
    tenders: [{ method: 'card', amountCents: quote.session.totalCents, source: `payment-link:${linkId}` }],
    channel: 'guest-app',
    atPayment,
    now: fx.NOW,
  });
  assert.equal(answer.ok, true, answer.message);
  return { id: answer.bookingId, totalCents: quote.session.totalCents };
}

test('rule 1 — a session paid through a link is invoiced once the booking is written: marked paid, one item per money line, the total the payment', async () => {
  const { id, totalCents } = bookPaid({ linkId: 11 });
  const result = await invoicing.issueAtPayment(id);
  assert.equal(result.ok, true);
  const request = qonto.issued.at(-1);
  assert.equal(request.paid, true);
  assert.equal(request.expectedTotalCents, totalCents);
  assert.equal(request.items.reduce((sum, item) => sum + item.amountCents, 0), totalCents);
  const raw = fx.bookings.rawById(id);
  assert.match(raw.invoiceNumber, /^F-2026-/);
  assert.equal(raw.invoiceAutoState, null, 'nothing left to retry');
});

test('rule 1 — the hook of bookOutside issues the invoice after the commit only for a payment link confirmed (atPayment), and never waits for Qonto', async () => {
  const asked = [];
  const offer = createOutsideOffer({
    db: fx.db, bookings: () => fx.bookings, occupancy: fx.occupancy, holds: createHoldsModel(fx.db), terms: fx.ctx.terms, now: () => fx.NOW, invoiceAtPayment: (id) => { asked.push(id); return new Promise(() => {}); },
  });
  const book = ({ date, tenders, atPayment }) => {
    const quote = offer.quote({
      resourceId: bath, date, start: '10:00', coveredBand: 'day', coveredMinutes: 60, coveredPeriod: null,
    });
    return offer.bookOutside({
      resourceId: bath, date, start: '10:00', end: quote.endTime, customer: { name: 'Léa Martin' }, fulfilments: [{ role: 'session', ...quote.session.line }], lines: [], tenders: tenders(quote.session.totalCents), channel: 'guest-app', atPayment, now: fx.NOW,
    });
  };
  const day = (n) => new Date(Date.parse(`${fx.DAY}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const online = book({ date: day(40), atPayment: true, tenders: (cents) => [{ method: 'card', amountCents: cents, source: 'payment-link:31' }] });
  const desk = book({ date: day(41), atPayment: false, tenders: (cents) => [{ method: 'card', amountCents: cents }] });
  assert.equal(online.ok && desk.ok, true);
  assert.deepEqual(asked, [online.bookingId], 'the desk card payment is no link: nothing is issued by this path');
});

test('rule 2 — a Qonto that refuses is recorded on the booking and tried again by the hourly job; the booking and its payment stay', async () => {
  const { id } = bookPaid({ linkId: 12 });
  qonto.failWith = Object.assign(new Error('boom'), { status: 500 });
  await invoicing.issueAtPayment(id);
  assert.deepEqual([fx.bookings.rawById(id).invoiceAutoState, fx.bookings.rawById(id).qontoInvoiceId], ['pending', null]);
  assert.equal(fx.bookings.findById(id).invoiceAuto.state, 'pending');
  assert.equal(fx.visits.moneyOf(fx.bookings.rawById(id)).remainingCents, 0, 'the payment is intact');
  qonto.failWith = null;
  await invoicing.watch();
  assert.match(fx.bookings.rawById(id).invoiceNumber, /^F-2026-/);
  assert.equal(fx.bookings.rawById(id).invoiceAutoState, null);
});

test('rule 2 — Qonto not connected at payment: no attempt, « Facturation Qonto non connectée », the job issues once it is connected', async () => {
  const { id } = bookPaid({ linkId: 13 });
  const before = qonto.issued.length;
  qonto.ready = false;
  await invoicing.issueAtPayment(id);
  assert.equal(qonto.issued.length, before, 'no attempt');
  assert.deepEqual([fx.bookings.rawById(id).invoiceAutoState, fx.bookings.rawById(id).invoiceAutoError], ['pending', 'Facturation Qonto non connectée.']);
  qonto.ready = true;
  await invoicing.watch();
  assert.ok(fx.bookings.rawById(id).qontoInvoiceId);
});

test('rule 2 — a Qonto that asks for an address is not retried: the booking asks for it, and the job resumes once it is typed', async () => {
  const { id } = bookPaid({ linkId: 14 });
  qonto.failWith = Object.assign(new Error('adresse'), { code: 'ISSUER_NEEDS_ADDRESS' });
  await invoicing.issueAtPayment(id);
  assert.equal(fx.bookings.rawById(id).invoiceAutoState, 'needs-address');
  qonto.failWith = null;
  const before = qonto.issued.length;
  await invoicing.watch();
  assert.equal(qonto.issued.length, before, 'not retried without an address');
  fx.bookings.recordArrivalBilling(id, { street: '1 rue du Lac', postcode: '20100', city: 'Sartène' });
  await invoicing.watch();
  assert.ok(fx.bookings.rawById(id).qontoInvoiceId);
});

test('rule 3 — a session paid partly with a gift voucher is invoiced for the card part only; one paid entirely with a voucher gets no invoice', async () => {
  const partly = fx.bookCovered({
    resourceId: bath, date: '2027-01-12', start: '10:00', band: 'day', minutes: 120, extraMinutes: 60, ref: 'BC-2026-0101', // date-literal-ok: its own booking day
  });
  assert.equal(partly.answer.ok, true, partly.answer.message);
  assert.ok(partly.dueCents > 0, 'a card remainder');
  const result = await invoicing.issue(partly.answer.bookingId);
  assert.equal(result.ok, true, result.error);
  assert.equal(qonto.issued.at(-1).expectedTotalCents, partly.dueCents, 'the voucher part is left to the voucher\'s own invoice');
  const whole = fx.bookCovered({
    resourceId: bath, date: '2027-01-13', start: '10:00', band: 'day', minutes: 120, ref: 'BC-2026-0102', card: false, // date-literal-ok: its own booking day
  });
  const none = await invoicing.issueAtPayment(whole.answer.bookingId);
  assert.equal(none.code, 'NOTHING_TO_INVOICE');
  assert.equal(fx.bookings.rawById(whole.answer.bookingId).invoiceAutoState, null, 'nothing to retry, nothing to show');
});

test('rule 4 — the webhook and the polling backup confirming the same payment make one invoice: the key is the booking\'s', async () => {
  const { id } = bookPaid({ linkId: 15 });
  await invoicing.issueAtPayment(id);
  const count = qonto.issued.length;
  const again = await invoicing.issueAtPayment(id);
  assert.equal(again.skipped, true);
  assert.equal(qonto.issued.length, count);
  assert.match(qonto.issued.at(-1).idempotencyKey, new RegExp(`^resource-booking:${id}:invoice:`));
});

test('rule 12 — an online payment never looks for the on-site card batch: its PDF goes to the provider\'s credits of the link', async () => {
  const { id } = bookPaid({ linkId: 16 });
  qonto.batchLookups.length = 0;
  provider.joined.length = 0;
  await invoicing.issueAtPayment(id);
  assert.deepEqual(qonto.batchLookups, [], 'no card batch lookup');
  assert.deepEqual(provider.joined.map((call) => call.paymentLinkId), ['16']);
  assert.equal(invoicing.routeOf(id).kind, 'link');
  const attempt = await invoicing.attach(id);
  assert.equal(attempt.ok, true);
  assert.deepEqual(qonto.batchLookups, [], 'nor does « Réessayer »');
});

test('rule 18 — the booking reads its attachment from the provider: the credit label and the parts, the server\'s', async () => {
  const { id } = bookPaid({ linkId: 17 });
  await invoicing.issueAtPayment(id);
  const decorated = invoicing.decorate(fx.bookings.findById(id));
  assert.equal(decorated.invoice.attachment.creditLabel, 'Mollie');
  assert.deepEqual(decorated.invoice.attachment.parts, []);
});

test('rules 24, 25 — the invoice\'s PDF is read from Qonto under its number, a PDF not rendered is a 409, and « Ouvrir dans Qonto » is the issuer\'s URL; nothing without an invoice or a connection', async () => {
  const { id } = bookPaid({ linkId: 18 });
  assert.equal(invoicing.invoicePdf(id) instanceof Promise, true);
  assert.equal((await invoicing.invoicePdf(id)).code, 'NO_INVOICE');
  assert.equal(invoicing.invoiceAppUrl(id).code, 'NO_INVOICE');
  await invoicing.issueAtPayment(id);
  const number = fx.bookings.rawById(id).invoiceNumber;
  const pdf = await invoicing.invoicePdf(id);
  assert.deepEqual([pdf.fileName, pdf.bytes.toString()], [`${number}.pdf`, '%PDF']);
  assert.equal(invoicing.invoiceAppUrl(id).url, `https://app.qonto.test/invoices#${fx.bookings.rawById(id).qontoInvoiceId}`);
  qonto.pdf = null;
  assert.deepEqual([(await invoicing.invoicePdf(id)).status, (await invoicing.invoicePdf(id)).code], [409, 'ISSUER_PDF_PENDING']);
  qonto.pdf = { bytes: Buffer.from('%PDF') };
  qonto.ready = false;
  assert.equal((await invoicing.invoicePdf(id)).code, 'ISSUER_UNAVAILABLE');
  assert.equal(invoicing.invoiceAppUrl(id).code, 'ISSUER_UNAVAILABLE');
  qonto.ready = true;
});
