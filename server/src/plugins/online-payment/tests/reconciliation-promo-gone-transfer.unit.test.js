// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 3 — a quote whose promo code is gone, paid by a bank transfer at the price it showed
// (the reconciliation confirms with `markPaid: false`): the stay is re-priced, never shows as fully paid, and the gap stays due on the fiche.
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, credit, build, reset, row, dayAt } = require('./reconciliationFixture');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');
const devisModel = require('../../../domains/devis/models/devisModel');

db.prepare("INSERT OR IGNORE INTO pricing_rules (propertyId, label, pricePerNight) VALUES (1, 'Standard', 100)").run();
db.prepare('UPDATE app_settings SET directDepositEnabled = 0, quoteInstallmentsEnabled = 1, quoteValidityDays = 30 WHERE id = 1').run();

function codeGone() {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  createContext('promo', {}).promoCodes({
    judge: () => ({ none: true }), hold: () => ({ none: true }), confirm: () => undefined, release: () => {}, activeKinds: () => [], reclaim: () => 'gone',
  });
}

test.beforeEach(() => {
  reset();
  ['reservation_installments', 'devis_payment_events', 'reservation_nights'].forEach((t) => { try { db.prepare(`DELETE FROM ${t}`).run(); } catch { /* table absent */ } });
  db.prepare('DELETE FROM reservations').run();
  codeGone();
});

function discountedQuote() {
  const created = devisModel.create({
    propertyId: 1, clientId: 1, startDate: dayAt(180), endDate: dayAt(182), adults: 2, stayDiscountMode: 'percent', stayDiscountValue: 10, stayDiscountLabel: 'NOEL25',
  });
  assert.ok(created.data, JSON.stringify(created));
  const snapshot = devisModel.recordOfferSnapshot(created.data.id);
  return { id: created.data.id, number: db.prepare('SELECT devisNumber FROM reservations WHERE id = ?').get(created.data.id).devisNumber, total: Math.round(snapshot.total * 100) };
}

test('item 1 — the transfer of the discounted price: the stay is re-priced, not fully paid, and the gap stays due', async () => {
  const quote = discountedQuote();
  assert.equal(quote.total, 18000);
  const { controller, transactions } = build();
  transactions.upsertMany([credit('t1', quote.total, { label: `Séjour ${quote.number} INTEGRAL`, counterpartyName: 'M. DUPONT' })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const stay = row(db.prepare('SELECT convertedReservationId AS id FROM reservations WHERE id = ?').get(quote.id).id);
  assert.equal(stay.finalPrice, 200);
  assert.deepEqual([stay.depositPaid, stay.balancePaid, stay.complementPaid], [0, 0, 0], 'the stay does not show as paid');
  const received = db.prepare('SELECT COALESCE(SUM(amountCents), 0) AS cents FROM bank_reconciliation_lines').get().cents;
  assert.equal(received, 18000, 'what the bank received is what is recorded');
  const due = Math.round((Number(stay.depositAmount || 0) + Number(stay.balanceAmount || 0) + Number(stay.complementAmount || 0)) * 100);
  assert.equal(due - received, 2000, 'the gap stays due on the fiche');
});
