// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 5 + specs/accounting/accounting-books-the-money-collected.md — a quote converted by transfer with a voucher
// reaches the accounting export with the same receipts as the paid-link path: the transfer for what the bank received, the voucher for what it paid, the total being the stay's price.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins, skipWithout } = require('../../sdk/testing');

if (!requirePlugins(['gift-vouchers'])) return;

const fx = require('./redemptionFixture');
const devisModel = require('../../../domains/devis/models/devisModel');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');
const settlementsModel = require('../../../domains/payments/models/paymentSettlementsModel');
const publicPayment = require('../../../domains/payments/controllers/public/publicPaymentController');
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { optionalPlugin } = require('../../sdk/testing');
const { confirmDevisPayment } = require('../../../domains/devis/utils/devisPaymentConfirmation');

const {
  db, goLive, issueVoucher, seedQuote, hold,
} = fx;
const quotes = devisModel.buildModel(db);
const { create: createAccountingModel } = optionalPlugin(() => require('../../accounting-export/accountingModel'));
const { entryToStructured } = optionalPlugin(() => require('../../accounting-export/accountingExport'));
const BOOKS = { skip: skipWithout(['accounting-export']) };

/** What the export books for a stay in November 2026: the cents debited and credited per account. */
function exportOf(stayId) {
  const net = {};
  createAccountingModel(db).encaissementsByMonth({ month: 11, year: 2026 }).forEach((entry) => {
    if (Number(entry.reservationId || (entry.reservation && entry.reservation.id)) !== Number(stayId)) return;
    entryToStructured(entry).lines.forEach((l) => { net[l.compte] = Math.round(((net[l.compte] || 0) + Number(l.credit || 0) - Number(l.debit || 0)) * 100) / 100; });
  });
  return net;
}

const receiptsOf = (stayId) => settlementsModel.listFor(stayId).flatMap((s) => s.tenders.map((t) => [s.targetKey, t.method, t.amountCents]));

async function viaLink(code) {
  const quote = seedQuote({ deposit: 0, balance: 268, depositEnabled: 0 });
  hold(quote.id, code, 10000);
  const res = { code: 200, body: null, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; }, set() { return res; } };
  await publicPayment.pay({ params: { id: String(quote.id) }, body: { token: quote.token }, query: {}, headers: {}, get: () => '' }, res);
  const link = paymentLinksModel.findOpenForReservation(quote.id, 'full');
  await processPaidLink({
    database: db, devisModel: quotes, paymentLinksModel, link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay-${link.id}`, paidAt: '2026-11-20T10:30:00Z' }, // date-literal-ok: the suite runs on its own clock, never the real today
    sendConfirmation: async () => {}, emitPluginEvent: () => {}, notifyPaidAfterCancel: async () => {},
  });
  return db.prepare('SELECT convertedReservationId FROM reservations WHERE id = ?').get(quote.id).convertedReservationId;
}

function viaTransfer(code) {
  const quote = seedQuote({ deposit: 0, balance: 268, depositEnabled: 0 });
  hold(quote.id, code, 10000);
  const done = confirmDevisPayment(db, {
    devisId: quote.id, choice: 'full', amountCents: 16800, paidDate: '2026-11-20', method: 'transfer', source: 'transfer', announce: false, emitCreated: false, // date-literal-ok: the suite runs on its own clock, never the real today
  }, { emit: () => {}, notifyOperator: null, sendConfirmation: null });
  assert.equal(done.ok, true, done.reason);
  return done.reservationId;
}

test('the transfer path books a voucher stay like the paid-link path: voucher for what it paid, the rest by the way it came', BOOKS, async () => {
  goLive();
  const { code: linkCode } = issueVoucher(10000);
  const { code: transferCode } = issueVoucher(10000);
  const linkStay = await viaLink(linkCode);
  const transferStay = viaTransfer(transferCode);
  const linked = receiptsOf(linkStay);
  const transferred = receiptsOf(transferStay);
  assert.deepEqual(exportOf(transferStay), exportOf(linkStay), 'the same entries in the export: the bank part booked, the voucher part already booked by its own sale');
  const byMethod = (lines) => lines.reduce((acc, [, method, cents]) => ({ ...acc, [method]: (acc[method] || 0) + cents }), {});
  assert.equal(transferred.reduce((sum, [, , cents]) => sum + cents, 0), 26800, 'the stay price');
  assert.deepEqual(byMethod(linked), { prepaid: 10000, card: 16800 });
  assert.deepEqual(byMethod(transferred), { prepaid: 10000, transfer: 16800 });
  assert.deepEqual(transferred.map(([bucket, method]) => [bucket, method === 'transfer' ? 'card' : method]), linked.map(([bucket, method]) => [bucket, method]));
});
