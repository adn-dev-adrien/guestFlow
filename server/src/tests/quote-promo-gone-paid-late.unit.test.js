// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 3 — a quote whose promo code is gone is paid at the price it showed:
// the stay is re-priced at the conversion, so what is recorded is what was received and the gap stays due on the fiche.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const devisModel = require('../domains/devis/models/devisModel');
const paymentLinksModel = require('../domains/payments/models/paymentLinksModel');
const { processPaidLink } = require('../domains/payments/utils/paymentPollRunner');
const { confirmDevisPayment } = require('../domains/devis/utils/devisPaymentConfirmation');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const propertyId = 9411;
db.prepare("INSERT INTO properties (id, name) VALUES (?, 'Code épuisé payé')").run(propertyId);
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 100)").run(propertyId);
const clientId = Number(db.prepare("INSERT INTO clients (firstName, lastName, email) VALUES ('Jo', 'Ng', 'jo@example.test')").run().lastInsertRowid);
const quotes = devisModel.buildModel(db);
let nth = 0;

function codeGone() {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  createContext('promo', {}).promoCodes({
    judge: () => ({ none: true }), hold: () => ({ none: true }), confirm: () => undefined, release: () => {}, activeKinds: () => [], reclaim: () => 'gone',
  });
}

function discountedQuote() {
  nth += 1;
  const start = addDaysToIsoDate(todayIso(), 150 + nth * 5);
  const id = quotes.create({
    propertyId, clientId, startDate: start, endDate: addDaysToIsoDate(start, 2), adults: 2, stayDiscountMode: 'percent', stayDiscountValue: 10, stayDiscountLabel: 'NOEL25',
  }).data.id;
  return id;
}
const stayOf = (devisId) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(db.prepare('SELECT convertedReservationId FROM reservations WHERE id = ?').get(devisId).convertedReservationId);
const due = (stay) => Number(stay.depositAmount || 0) + Number(stay.balanceAmount || 0) + Number(stay.complementAmount || 0);

test.beforeEach(() => codeGone());

test('item 1 — a paid link of 180 € on a quote whose code is gone: the stay is 200 €, 180 € received, 20 € due', async () => {
  const id = discountedQuote();
  assert.equal(db.prepare('SELECT finalPrice FROM reservations WHERE id = ?').get(id).finalPrice, 180);
  const link = paymentLinksModel.create({
    reservationId: id, type: 'full', amountCents: 18000, provider: 'qonto', providerLinkId: `gone-${id}`, url: 'https://pay.example.test/g', status: 'open',
    expiresAt: new Date(Date.now() + 30 * 3600 * 1000).toISOString(),
  });
  const done = await processPaidLink({
    database: db, devisModel: quotes, paymentLinksModel, link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `p-${id}`, paidAt: new Date().toISOString() },
    checkConflict: () => false, sendConfirmation: async () => {}, notifyPaidAfterCancel: async () => {}, emitPluginEvent: () => {},
  });
  const stay = stayOf(id);
  assert.equal(stay.finalPrice, 200);
  assert.notEqual(done.effect, 'converted', 'a gap is not a clean conversion');
  assert.equal(done.amountMismatch.expectedCents, 20000, 'item 7 — the operator is told the amount the stay asked, as for a voucher');
  assert.equal(done.amountMismatch.receivedCents, 18000);
  const paidCents = ['deposit', 'balance', 'complement'].reduce((sum, b) => sum + (Number(stay[`${b}Paid`]) === 1 ? Math.round(Number(stay[`${b}Amount`] || 0) * 100) : 0), 0);
  assert.equal(paidCents, 18000, 'what is marked paid is what was received');
  const open = Math.round(due(stay) * 100) - paidCents;
  assert.equal(open, 2000, '20 € stay due on the fiche');
});

test('item 1 — the same quote paid by a confirmation by hand at 180 €: 180 € recorded, 20 € due', () => {
  const id = discountedQuote();
  quotes.recordOfferSnapshot(id);
  const out = confirmDevisPayment(db, { devisId: id, choice: 'full', amountCents: 18000, source: 'transfer', announce: false, emitCreated: false });
  assert.equal(out.ok, true, JSON.stringify(out));
  const stay = stayOf(id);
  assert.equal(stay.finalPrice, 200);
  const paidCents = ['deposit', 'balance', 'complement'].reduce((sum, b) => sum + (Number(stay[`${b}Paid`]) === 1 ? Math.round(Number(stay[`${b}Amount`] || 0) * 100) : 0), 0);
  assert.equal(paidCents, 18000);
  assert.equal(Math.round(due(stay) * 100) - paidCents, 2000);
});

test('item 6 — the quote re-priced when « Payer » opens: a transfer at the new full price is accepted and the stay is fully paid', () => {
  const id = discountedQuote();
  quotes.recordOfferSnapshot(id);
  assert.equal(quotes.settleGonePromo(id), true);
  const out = confirmDevisPayment(db, { devisId: id, choice: 'full', amountCents: 20000, source: 'transfer', announce: false, emitCreated: false });
  assert.equal(out.ok, true, JSON.stringify(out));
  const stay = stayOf(id);
  assert.equal(stay.finalPrice, 200);
  assert.deepEqual([stay.depositPaid, stay.balancePaid], [Number(stay.depositAmount) > 0 ? 1 : 0, 1]);
});
