// specs/accounting/accounting-sales-connector.md rules 17-18 — the payment ids and the ledger keys of `/sales` are the ones `/receipts` publishes for the same payment,
// computed by the same functions; the receipts contract itself does not move. Fictional data only.
const test = require('node:test');

// The whole file lives on 2026-12-10, as the receipts suite does: the November payments are facts, not offsets from today.
test.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-10T09:00:00.000Z') });
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['online-payment', 'gate-access'])) return;

const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { db, reset, addReservation } = require('../plugins/online-payment/tests/reconciliationFixture');
const { createReceiptsExportReader } = require('../plugins/online-payment/reconciliation/receiptsExportReader');
const { buildReceiptsExport } = require('../plugins/online-payment/reconciliation/receiptsExport');
const { createSalesExportReader } = require('../plugins/online-payment/reconciliation/salesExportReader');
const { buildSalesExport } = require('../plugins/online-payment/reconciliation/salesExport');
const { createBankTransactionsModel } = require('../plugins/online-payment/reconciliation/bankTransactionsModel');
const { createReconciliationModel } = require('../plugins/online-payment/reconciliation/reconciliationModel');
const { createPaymentIds } = require('../plugins/online-payment/reconciliation/paymentIds');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');
const { parseGroup } = require('../domains/reservations/utils/arrivalPaymentGroup');
const paymentLinks = require('../domains/payments/models/paymentLinksModel');
const installmentsModel = require('../domains/payments/models/installmentsModel');

const SETTINGS = new Map(Object.entries({ reconciliationBankAccountId: 'acc-1', reconciliationStartDate: '2026-01-01', reconciliationLastReadAt: '2026-12-01T07:10:12.000Z' }));
const settings = { get: (k) => SETTINGS.get(k) || '', set: () => { throw new Error('the export must not write a setting'); } };
const core = {
  buildLedger, parseGroup, todayIso: () => '2026-12-01',
  listLinks: (id) => paymentLinks.listForStay(id),
  listInstallments: (id) => installmentsModel.buildModel(db).listFor(id),
};
const transactions = createBankTransactionsModel(db);
const model = createReconciliationModel(db);

const DAY = '2026-11-08';
const MOLLIE_STAY = 'tr_StayPaidByMollie';
const MOLLIE_LINK = 'tr_SaleLinkPaidByMollie';
const QONTO_LINK = 'pay-qonto-link-0001';

function cleanSales() {
  db.prepare("DELETE FROM payment_allocations WHERE documentRef LIKE 'standalone:%'").run();
  ['bank_reconciliation_sale_payments', 'standalone_sale_obligations', 'standalone_sale_history', 'standalone_sale_payments', 'standalone_sale_lines', 'standalone_sales']
    .forEach((t) => db.prepare(`DELETE FROM ${t}`).run());
  db.prepare('DELETE FROM payment_links WHERE saleRef IS NOT NULL').run();
}
test.beforeEach(() => { reset(); cleanSales(); });

const tx = (id, amountCents, settledAt) => transactions.upsertMany([{
  id, amountCents, currency: 'EUR', settledAt, operationType: 'income', label: 'ACME', counterpartyName: 'ACME', reference: `REF-${id}`,
}], { bankAccountId: 'acc-1' });
const line = (transactionId, reservationId, ledgerKey, amountCents) => model.addLine({ transactionId, reservationId, ledgerKey, amountCents });
const stay = (id, over = {}) => addReservation({
  id, startDate: DAY, endDate: '2026-11-11', platform: 'direct', clientId: 1, finalPrice: 100, balanceAmount: 100, balancePaid: 1, balancePaidDate: '2026-11-09',
  reservationNumber: `202611${String(id).slice(-3)}`, ...over,
});
const split = (row) => db.prepare(`INSERT INTO mollie_payment_splits (sourceType, sourceKey, reservationId, ledgerKey, grossCents, immediateCents, reserveCents, ratePercent, holdDays, paidAt, molliePaymentId, createdAt)
  VALUES (@sourceType, @sourceKey, @reservationId, @ledgerKey, 10000, 10000, 0, 0, 1, '2026-11-09T10:00:00.000Z', @molliePaymentId, '2026-11-09T10:00:00.000Z')`).run({ reservationId: null, ...row });
const sale = (id) => db.prepare("INSERT INTO standalone_sales (id, soldAt, customerName, status, invoiceNumber, invoiceIssuedAt, totalCents) VALUES (?, ?, 'Exemple Client', 'paid', ?, ?, 0)")
  .run(id, `${DAY}T10:00:00Z`, `F-2026-0${id}`, DAY);
const salePayment = (id, saleId, source) => db.prepare(`INSERT INTO standalone_sale_payments (id, saleId, paidAt, tendersJson, receivedCents, source) VALUES (?, ?, ?, ?, 4000, ?)`)
  .run(id, saleId, DAY, JSON.stringify([{ method: 'card', amountCents: 4000, internal: false }]), source);
const link = (id, providerPaymentId, saleId) => db.prepare("INSERT INTO payment_links (id, reservationId, type, status, paidAt, saleRef, amountCents, providerPaymentId) VALUES (?, NULL, 'complement', 'paid', ?, ?, 4000, ?)")
  .run(id, `${DAY}T10:00:00.000Z`, `standalone:${saleId}`, providerPaymentId);

const receiptsOf = () => buildReceiptsExport(createReceiptsExportReader({ db, settings, core, journal: () => null }).read('2026-11'), new Date('2026-12-10T09:00:00Z'));
const ROWS = [{ role: 'client', cells: ['', '', '', 'VT', '', 'X', 'CX', 10, 0] }, { role: 'revenue', cells: ['', '', '', 'VT', '', 'X', '70600000', 0, 10] }];
const stayEntry = (reservationId, kind = 'balance') => ({
  identity: { reservationId, kind, direction: null, paidDate: '2026-11-09', clientAccount: 'CX', clientLabel: 'X' }, rows: ROWS,
});
const saleEntry = (saleId) => ({
  identity: { reservationId: null, kind: 'standalone', direction: 'standalone', standaloneKey: `standalone:${saleId}:${DAY}`, paidDate: DAY, piece: '', clientAccount: 'CX', clientLabel: 'X' }, rows: ROWS,
});
const salesOf = (entries) => {
  const provider = { salesOfMonth: () => ({ refusal: null, entries }) };
  const read = createSalesExportReader({ db, settings, core, journal: () => provider }).read('2026-11');
  return buildSalesExport({ month: '2026-11', entries: read.entries }).entries;
};
const allocationOf = (body, predicate) => body.credits.flatMap((c) => c.allocations).find(predicate);

test('rule 17 — a stay paid by Mollie: the id of /sales.paymentIds is the one of /receipts.allocations[].paymentId, and so is the ledger key', () => {
  stay(1001);
  split({ sourceType: 'manual', sourceKey: MOLLIE_STAY, reservationId: 1001, ledgerKey: 'balance', molliePaymentId: MOLLIE_STAY });
  tx('tx-mollie', 10000, '2026-11-10T06:00:00.000Z');
  line('tx-mollie', 1001, 'balance', 10000);
  const allocation = allocationOf(receiptsOf(), (a) => a.reservationId === 1001);
  assert.equal(allocation.paymentId, MOLLIE_STAY);
  const [entry] = salesOf([stayEntry(1001)]);
  assert.deepEqual(entry.paymentIds, [allocation.paymentId]);
  assert.equal(entry.ledgerKey, allocation.ledgerKey);
  assert.strictEqual(entry.reservationId, allocation.reservationId);
  assert.equal(entry.reservationNumber, '202611001');
});

test('rule 17 — a stay paid by a Qonto link: the provider payment id, the same one on both routes', () => {
  stay(1002);
  const created = paymentLinks.create({ reservationId: 1002, type: 'balance', provider: 'qonto', providerLinkId: 'lk-1', url: 'https://pay.example/1', amountCents: 10000, status: 'open' });
  paymentLinks.markPaid(created.id, { providerPaymentId: QONTO_LINK, paidAt: '2026-11-09T09:00:00.000Z' });
  tx('tx-qonto', 10000, '2026-11-10T06:00:00.000Z');
  line('tx-qonto', 1002, 'balance', 10000);
  const allocation = allocationOf(receiptsOf(), (a) => a.reservationId === 1002);
  assert.equal(allocation.paymentId, QONTO_LINK);
  assert.deepEqual(salesOf([stayEntry(1002)])[0].paymentIds, [QONTO_LINK]);
});

test('rule 17 — a sale outside a stay paid by a Qonto link, and one paid by a Mollie link: the same ids as /receipts, the same ledger keys', () => {
  sale(11);
  salePayment(111, 11, 'payment-link:5');
  link(5, QONTO_LINK, 11);
  sale(12);
  salePayment(121, 12, 'payment-link:6');
  link(6, null, 12);
  split({ sourceType: 'link', sourceKey: '6', ledgerKey: `sale:standalone:12:${DAY}:link-6`, molliePaymentId: MOLLIE_LINK });
  tx('tx-links', 8000, '2026-11-10T06:00:00.000Z');
  line('tx-links', 0, `sale:standalone:11:${DAY}:link-5`, 4000);
  line('tx-links', 0, `sale:standalone:12:${DAY}:link-6`, 4000);
  const body = receiptsOf();
  const qonto = allocationOf(body, (a) => a.ledgerKey === 'standalone-11');
  const mollie = allocationOf(body, (a) => a.ledgerKey === 'standalone-12');
  assert.deepEqual([qonto.paymentId, mollie.paymentId], [QONTO_LINK, MOLLIE_LINK]);
  const [first, second] = salesOf([saleEntry(11), saleEntry(12)]);
  assert.deepEqual([first.paymentIds, first.ledgerKey], [[qonto.paymentId], qonto.ledgerKey]);
  assert.deepEqual([second.paymentIds, second.ledgerKey], [[mollie.paymentId], mollie.ledgerKey]);
});

test('rule 18 — a platform payout has no payment id: paymentIds is [] (never null), with the same ledger key as its /receipts allocation, on the same stay', () => {
  stay(1003, { platform: 'booking', reservationNumber: '202611003' });
  tx('tx-booking', 10000, '2026-11-10T06:00:00.000Z');
  line('tx-booking', 1003, 'balance', 10000);
  const allocation = allocationOf(receiptsOf(), (a) => a.reservationId === 1003);
  assert.equal(allocation.paymentId, null);
  const [entry] = salesOf([stayEntry(1003)]);
  assert.deepEqual(entry.paymentIds, []);
  assert.equal(entry.ledgerKey, allocation.ledgerKey);
  assert.strictEqual(entry.reservationId, allocation.reservationId);
  assert.equal(entry.reservationNumber, db.prepare('SELECT reservationNumber FROM reservations WHERE id = 1003').get().reservationNumber);
});

test('rule 18 — an entry no bank credit carries (a refund, a discount, a tip, a tax fall, a mid-stay note) has a null ledger key and no payment id', () => {
  stay(1004);
  split({ sourceType: 'manual', sourceKey: 'tr_other', reservationId: 1004, ledgerKey: 'balance', molliePaymentId: 'tr_other' });
  const entries = [
    { kind: 'refund', direction: 'refund' }, { kind: 'discount', direction: 'discount' }, { kind: 'tip', direction: 'tip' }, { kind: 'taxFall', direction: 'taxFall' },
    { kind: 'midStayComplement', direction: null },
  ].map((identity) => ({ identity: { ...stayEntry(1004).identity, ...identity }, rows: ROWS }));
  salesOf(entries).forEach((entry) => assert.deepEqual([entry.ledgerKey, entry.paymentIds], [null, []]));
});

test('rules 16, 17 — a stay with no reservation number reads R<id> in reservationNumber, and a stay that is gone reads null in both', () => {
  stay(1005, { reservationNumber: null });
  const [legacy, gone] = salesOf([stayEntry(1005), { ...stayEntry(987654), identity: { ...stayEntry(987654).identity, kind: 'compensation', direction: 'compensation', compensationId: 3 } }]);
  assert.deepEqual([legacy.reservationId, legacy.reservationNumber], [1005, 'R1005']);
  assert.deepEqual([gone.reservationId, gone.reservationNumber], [null, null]);
});

test('rule 17 — the two readers share one definition of a payment id: the module both require', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'plugins', 'online-payment', 'reconciliation', file), 'utf8');
  assert.match(read('receiptsExportReader.js'), /require\('\.\/paymentIds'\)/);
  assert.match(read('salesExportReader.js'), /require\('\.\/paymentIds'\)/);
  assert.doesNotMatch(read('receiptsExportReader.js'), /function (stayPaymentId|salePaymentId)/);
  stay(1006);
  split({ sourceType: 'manual', sourceKey: 'tr_x', reservationId: 1006, ledgerKey: 'complement', molliePaymentId: 'tr_x' });
  assert.equal(createPaymentIds({ db, core }).stayPaymentId(1006, 'complement'), 'tr_x');
});

test('the receipts contract fixture is unchanged by this connector', () => {
  const bytes = fs.readFileSync(path.join(__dirname, 'fixtures', 'accounting-receipts-contract-v1.json'));
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), '5aa4f04a458adcb21868f8bcc5aee0a06d0e22ac41893f792bd0772c9f609d71');
});
