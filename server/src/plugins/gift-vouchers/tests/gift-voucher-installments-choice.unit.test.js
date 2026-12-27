// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 8 (loop dec3 money-3) — a quote that holds a voucher and is converted by the
// « Acompte » of the installment offer (transfer, home « Confirmer », paid link: one entry point) gives the voucher back: the offer splits the whole
// price and ignores prepaid money, so the hold would otherwise stay frozen on a stay no screen can free.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['gift-vouchers'])) return;

const fx = require('./redemptionFixture');
const devisModel = require('../../../domains/devis/models/devisModel');
const { confirmDevisPayment } = require('../../../domains/devis/utils/devisPaymentConfirmation');
const { todayIso } = require('../../../shared/localDate');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');

const {
  db, api, goLive, issueVoucher, hold,
} = fx;

const movementsOf = (voucherId) => api.movements.list(voucherId).map((m) => [m.kind, m.amountCents]);
const wiring = { emit: () => {}, notifyOperator: null, sendConfirmation: null };
const propertyId = 9414;

let nth = 0;
function installmentQuote() {
  nth += 1;
  db.prepare("INSERT OR IGNORE INTO properties (id, name) VALUES (?, 'Bon et échéances')").run(propertyId);
  db.prepare("INSERT OR IGNORE INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 100)").run(propertyId);
  db.prepare('UPDATE app_settings SET directDepositEnabled = 0, quoteInstallmentsEnabled = 1, quoteValidityDays = 30 WHERE id = 1').run();
  const clientId = Number(db.prepare("INSERT INTO clients (firstName, lastName, email) VALUES ('Jo', 'Ng', 'jo@example.test')").run().lastInsertRowid);
  const quotes = devisModel.buildModel(db);
  const start = addDaysToIsoDate(todayIso(), 200 + nth * 10);
  const id = quotes.create({ propertyId, clientId, startDate: start, endDate: addDaysToIsoDate(start, 2), adults: 2 }).data.id;
  const snapshot = quotes.recordOfferSnapshot(id);
  assert.ok(snapshot.installments && snapshot.installments.length >= 2, 'the quote offers installments');
  return { id, first: Math.round(Number(snapshot.installments[0].amount) * 100) };
}

test.beforeEach(() => { goLive(); });

for (const [road, source, method] of [['transfer', 'transfer', 'transfer'], ['paid link', 'link', 'link']]) {
  test(`rule 8 — the « Acompte » of the installment offer (${road}) gives the held voucher back: nothing is redeemed, the balance is whole`, () => {
    const { voucherId, code } = issueVoucher(5000);
    const quote = installmentQuote();
    hold(quote.id, code, 5000);
    assert.deepEqual(movementsOf(voucherId), [['issue', 5000], ['hold', -5000]]);
    const done = confirmDevisPayment(db, {
      devisId: quote.id, choice: 'installments', amountCents: quote.first, method, source, allowConflict: true, announce: false, emitCreated: false,
    }, wiring);
    assert.equal(done.ok, true, done.reason);
    assert.deepEqual(movementsOf(voucherId), [['issue', 5000], ['hold', -5000], ['release', 5000]]);
    assert.equal(api.vouchers.find(voucherId).balanceCents, 5000);
  });
}

test('rule 8 — the « Acompte » of a quote that holds nothing moves no voucher', () => {
  const { voucherId } = issueVoucher(5000);
  const quote = installmentQuote();
  const done = confirmDevisPayment(db, { devisId: quote.id, choice: 'installments', amountCents: quote.first, announce: false, emitCreated: false }, wiring);
  assert.equal(done.ok, true, done.reason);
  assert.deepEqual(movementsOf(voucherId), [['issue', 5000]]);
});
