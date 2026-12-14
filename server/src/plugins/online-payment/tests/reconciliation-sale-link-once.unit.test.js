// specs/accounting/reconciliation-row-opens-fiche.md rules 1-4 — a card tender recorded by a payment link (`source: payment-link:<id>`) is the
// link's to expect, never an on-site card payment: a sale day paid by link only has no Mollie source, a mixed day keeps the on-site part only,
// and the card batch of the matcher no longer counts the link money. Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const registry = require('../../sdk/registry');
const { db, dayAt, build, reset } = require('./mollieFixture');
const standaloneSale = require('../../../domains/payments/utils/standaloneSale');
const payments = require('../../../domains/payments/models/standalonePaymentsModel');
const sales = require('../../../domains/payments/models/standaloneSalesModel');
const { cardCandidates, salesSince } = require('../reconciliation/mollieCardSources');

const option = Number(db.prepare("INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES ('Panier test', 100, 'per_stay', 1, 'drinks')").run().lastInsertRowid);
sales.setExternalRate('drinks', 20);

function clearSales() {
  db.prepare("DELETE FROM payment_allocations WHERE documentRef LIKE 'standalone:%'").run();
  ['standalone_sale_obligations', 'standalone_sale_history', 'standalone_sale_payments', 'standalone_sale_lines', 'standalone_sales'].forEach((t) => db.prepare(`DELETE FROM ${t}`).run());
}

test.beforeEach(() => { reset(); clearSales(); registry.reset(); registry.configure({ isActive: () => true, allows: () => true }); });
test.afterEach(() => { registry.reset(); });

const SETTINGS = { mollieCardOnSiteSince: dayAt(-30) };
const PAID = dayAt(-10);
const newSale = () => standaloneSale.sell({ lines: [{ articleRef: `option:${option}`, quantity: 1 }], customerName: 'Exemple' }).document.document.id;
const pay = (saleId, cents, source = null) => payments.record({ saleId, paidAt: PAID, tenders: [{ method: 'card', amountCents: cents }], receivedCents: cents, source, allocations: [] });
const candidates = () => cardCandidates({ rows: [], linksOf: () => [], installmentsOf: () => [], settlementsOf: () => [], startDate: dayAt(-60), today: dayAt(0) });
const splits = () => db.prepare("SELECT sourceType, sourceKey, grossCents FROM mollie_payment_splits WHERE sourceType IN ('tender', 'invoice')").all();

test('rule 1 — a sale day paid by link only is no Mollie source and keeps its card amount off the batch', () => {
  const id = newSale();
  pay(id, 5000, 'payment-link:28');
  assert.deepEqual(candidates(), []);
  const [sale] = salesSince(dayAt(-60), dayAt(0)).map((s) => s.sale);
  assert.equal(sale.cardCents, 0);
  assert.deepEqual(sale.cardPayments, []);
});

test('rule 1 — a sale day paid by link only has no sale receipt, the stored estimate is dropped (rule 3)', () => {
  const id = newSale();
  const key = `sale:standalone:${id}:${PAID}`;
  db.prepare(`INSERT INTO mollie_payment_splits (sourceType, sourceKey, reservationId, ledgerKey, grossCents, immediateCents, reserveCents, ratePercent, holdDays, paidAt, createdAt)
    VALUES ('tender', ?, NULL, ?, 5000, 4000, 1000, 20, 90, ?, datetime('now'))`).run(`sale:standalone:${id}:${PAID}`, key, PAID);
  pay(id, 5000, 'payment-link:28');
  const { controller } = build({ startDate: dayAt(-60), settings: SETTINGS });
  controller.syncSplits();
  assert.deepEqual(splits(), []);
  const items = ['todo', 'waiting', 'done'].flatMap((view) => controller.list({ view }).body.items);
  assert.deepEqual(items.filter((i) => String(i.ledgerKey).startsWith(key)), []);
});

test('rule 2 — a mixed day (link 50 € + on-site card 30 €) keeps a source of 30 € only', () => {
  const id = newSale();
  pay(id, 5000, 'payment-link:28');
  pay(id, 3000);
  assert.deepEqual(candidates().map((c) => [c.sourceType, c.grossCents]), [['tender', 3000]]);
  const { controller } = build({ startDate: dayAt(-60), settings: SETTINGS });
  controller.syncSplits();
  assert.deepEqual(splits().map((s) => s.grossCents), [3000]);
});

test('rule 3 — a stored estimate of a link-only day with a bank line on a tranche is kept', () => {
  const id = newSale();
  pay(id, 5000, 'payment-link:28');
  const key = `sale:standalone:${id}:${PAID}`;
  const { controller, transactions } = build({ startDate: dayAt(-60), settings: SETTINGS });
  db.prepare(`INSERT INTO mollie_payment_splits (sourceType, sourceKey, reservationId, ledgerKey, grossCents, immediateCents, reserveCents, ratePercent, holdDays, paidAt, createdAt)
    VALUES ('tender', ?, NULL, ?, 5000, 4000, 1000, 20, 90, ?, datetime('now'))`).run(key, key, PAID);
  transactions.upsertMany([{ id: 'c1', amountCents: 4000, currency: 'EUR', settledAt: `${dayAt(-8)}T08:00:00.000Z`, operationType: 'income', label: 'Mollie', counterpartyName: 'Mollie', reference: 'REF' }], { bankAccountId: 'acc-1' });
  db.prepare('INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents, auto, createdAt) VALUES (?, 0, ?, 4000, 0, ?)').run('c1', `${key}#immediat`, new Date().toISOString());
  controller.syncSplits();
  assert.equal(splits().length, 1);
  // Review 2026-12-14 — the receipt the line rests on stays listed (reconciled, undoable), never an orphan line.
  const done = controller.list({ view: 'done' }).body.items.filter((i) => i.key === `0|${key}#immediat`);
  assert.equal(done.length, 1);
  assert.equal(done[0].canUndo, true);
});

test('rule 4 — the day\'s card batch counts the on-site card payments only, never the link money', () => {
  const id = newSale();
  const linkPay = pay(id, 5000, 'payment-link:28');
  const sitePay = pay(id, 3000);
  const [sale] = salesSince(dayAt(-60), dayAt(0)).map((s) => s.sale);
  assert.equal(sale.cardCents, 3000);
  assert.deepEqual(sale.cardPayments.map((p) => p.id), [sitePay]);
  assert.ok(!sale.cardPayments.some((p) => p.id === linkPay));
});
