// specs/accounting/sale-invoice-billing-address.md rules 9-14 — baths: the confirmation of a session paid on the site carries the invoice when it is issued within the wait and leaves without it
// otherwise; the bookings that waited for an address go back to « pending »; the later invoice mail needs a booking not yet mailed.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createSessionOrdersModel } = require('../sessionOrdersModel');

const SENT_AT = new Date().toISOString();
const { createPublicSessionService } = require('../publicSessionService');
const { migrationsFor } = require('../migrations');

const bath = fx.newResource({ name: 'Bain nordique', hourlyEveningStart: '20:00', sessionMaxPeople: 8 });
const version = fx.publishTerms();
const orders = createSessionOrdersModel(fx.db, { now: () => fx.NOW });

const sent = [];
const marked = [];
const invoice = { file: { bytes: Buffer.from('%PDF-invoice'), fileName: 'F-2026-0042.pdf' }, issuing: Promise.resolve(), waited: false };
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
  invoiceFile: async () => invoice.file,
  invoiceIssuing: () => invoice.issuing,
  invoiceMailed: (bookingId) => marked.push(bookingId),
  invoiceWaitMs: 40,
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
const settle = (ms = 120) => new Promise((resolve) => { setTimeout(resolve, ms); });
const reset = () => { sent.length = 0; marked.length = 0; invoice.file = { bytes: Buffer.from('%PDF-invoice'), fileName: 'F-2026-0042.pdf' }; invoice.issuing = Promise.resolve(); };

test('rule 11 — the confirmation of a session paid on the site carries the invoice as <number>.pdf, and records that the customer has it', async () => {
  reset();
  await orderPaid();
  await settle();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].attachments.map((a) => [a.filename, a.contentType]), [['F-2026-0042.pdf', 'application/pdf']]);
  assert.equal(marked.length, 1);
});

test('rule 12 — the confirmation waits for the invoice being issued, then carries it; a late invoice never holds the confirmation back', async () => {
  reset();
  let release;
  invoice.issuing = new Promise((resolve) => { release = resolve; });
  invoice.file = null;
  await orderPaid();
  await settle(10);
  assert.equal(sent.length, 0, 'still waiting for the invoice');
  invoice.file = { bytes: Buffer.from('%PDF-invoice'), fileName: 'F-2026-0043.pdf' };
  release();
  await settle(30);
  assert.deepEqual(sent[0].attachments.map((a) => a.filename), ['F-2026-0043.pdf']);
  reset();
  invoice.issuing = new Promise(() => {});
  invoice.file = null;
  await orderPaid();
  await settle(150);
  assert.equal(sent.length, 1, 'the wait is over: the confirmation leaves');
  assert.equal(sent[0].attachments, undefined, 'without the invoice');
  assert.equal(marked.length, 0, 'the invoice is still to be sent alone');
});

test('rule 13 — a confirmation resent to another address never carries the invoice', async () => {
  reset();
  const order = await orderPaid();
  await settle();
  const before = sent.length;
  await service.resendConfirmation({ mailKey: `session-booking:${order.ref}`, to: 'other@example.test' });
  assert.equal(sent.length, before + 1);
  assert.equal(sent.at(-1).to, 'other@example.test');
  assert.equal(sent.at(-1).attachments, undefined);
});

test('rules 9-10 — the catch-up: bookings that waited for an address go back to « pending »; the invoice mails already sent by hand are recorded', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE resource_bookings (id INTEGER PRIMARY KEY, invoiceAutoState TEXT);
    CREATE TABLE email_log (id INTEGER PRIMARY KEY, mailKey TEXT, status TEXT, sentAt TEXT);
    CREATE VIEW read_email_log AS SELECT * FROM email_log;`);
  db.prepare("INSERT INTO resource_bookings VALUES (1, 'needs-address'), (2, 'failed'), (3, NULL)").run();
  db.prepare("INSERT INTO email_log (mailKey, status, sentAt) VALUES ('bath-invoice:3', 'sent', '" + SENT_AT + "')").run();
  const step = migrationsFor(() => 20).find((m) => m.name === 'resource_bookings_invoice_mailed_v26');
  step.up(db);
  step.up(db);
  assert.deepEqual(db.prepare('SELECT id, invoiceAutoState, invoiceMailedAt FROM resource_bookings ORDER BY id').all(), [
    { id: 1, invoiceAutoState: 'pending', invoiceMailedAt: null },
    { id: 2, invoiceAutoState: 'failed', invoiceMailedAt: null },
    { id: 3, invoiceAutoState: null, invoiceMailedAt: SENT_AT },
  ]);
});
