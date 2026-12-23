// specs/accounting/sale-invoice-billing-address.md rule 12 — baths: the confirmation waits for the invoice's PDF (Qonto renders it after the invoice exists), asked again every interval;
// at the end of the wait it leaves without it and the reason is logged.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow } = require('../../../tests/testDb');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createSessionOrdersModel } = require('../sessionOrdersModel');

const SENT_AT = new Date().toISOString();
const { createPublicSessionService } = require('../publicSessionService');

const bath = fx.newResource({ name: 'Bain nordique', hourlyEveningStart: '20:00', sessionMaxPeople: 8 });
const version = fx.publishTerms();
const orders = createSessionOrdersModel(fx.db, { now: () => fx.NOW });

const sent = [];
const marked = [];
const invoice = { file: { bytes: Buffer.from('%PDF-invoice'), fileName: 'F-2026-0042.pdf' }, issuing: Promise.resolve(), asked: 0, read: () => null };
const service = createPublicSessionService({
  db: fx.db,
  offer: fx.offer,
  orders,
  terms: fx.ctx.terms,
  payments: { saleLink: async () => ({ linkId: 1, url: 'https://pay.example.test/1' }), refreshLink: async () => 'open', withdrawLink: async () => 'cancelled' },
  engine: { quote: (request) => fx.standaloneSale.quote(request) },
  suggest: () => [],
  notify: () => {},
  sendTemplate: async (mail) => { sent.push(mail); return { sent: true }; },
  names: () => null,
  money: (cents) => `€${cents / 100}`,
  address: () => '1 chemin du Lac',
  companyName: () => 'Solio',
  basketSource: 'outsideSession',
  now: () => fx.NOW,
  invoiceFile: async () => { invoice.asked += 1; return invoice.read(invoice.asked); },
  invoiceIssuing: () => invoice.issuing,
  invoiceMailed: (bookingId) => marked.push(bookingId),
  invoiceWaitMs: 150,
  invoiceEveryMs: 40,
});

let nextHour = 10;
const orderPaid = async () => {
  const start = `${fx.DAY}T${String(nextHour).padStart(2, '0')}:00`;
  nextHour += 1;
  const answer = await service.confirm({
    resourceId: bath, minutes: 60, firstName: 'Marie', lastName: 'Dupont', email: 'marie@example.test', phone: '06 12 34 56 78', people: 2, termsVersionId: version.id, visitor: { ip: '203.0.113.9', userAgent: 'test' }, start,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  const order = fx.db.prepare('SELECT * FROM resource_session_orders ORDER BY id DESC').get();
  service.paid({ ref: order.ref, linkId: 1, amountCents: order.dueCents });
  return order;
};
const settle = (ms = 300) => new Promise((resolve) => { setTimeout(resolve, ms); });
const reset = () => { sent.length = 0; marked.length = 0; invoice.asked = 0; };

test('rule 12 — a PDF Qonto has not rendered yet is asked again and joined to the confirmation', async () => {
  reset();
  invoice.read = (asked) => { if (asked < 3) throw new Error('not rendered'); return invoice.file; };
  await orderPaid();
  await settle();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].attachments.map((a) => a.filename), ['F-2026-0042.pdf']);
  assert.ok(invoice.asked >= 3);
  assert.equal(marked.length, 1);
});

test('rule 12 — a PDF that never comes: the confirmation leaves at the end of the wait without it, says why, and nothing is asked afterwards', async (t) => {
  reset();
  const warn = t.mock.method(console, 'warn', () => {});
  invoice.read = () => { throw new Error('ISSUER_PDF_PENDING: pas encore prête'); };
  await orderPaid();
  await settle(400);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].attachments, undefined);
  assert.equal(marked.length, 0);
  assert.match(warn.mock.calls.map((c) => c.arguments.join(' ')).find((l) => l.includes('[hourly-resources]')), /confirmed without its invoice: ISSUER_PDF_PENDING/);
  const asked = invoice.asked;
  await settle(200);
  assert.equal(invoice.asked, asked, 'no polling left running');
});
