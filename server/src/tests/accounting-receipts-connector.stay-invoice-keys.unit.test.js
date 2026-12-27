// specs/accounting/accounting-receipts-connector.md rule 19 — the invoice of a stay credit is dated on its issue day and found whatever the receipt's key (checkoutComplement, settlement, group).
const test = require('node:test');
test.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-10T09:00:00.000Z') });
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['online-payment', 'gate-access'])) return;

const assert = require('node:assert/strict');
const { db, reset, addReservation } = require('../plugins/online-payment/tests/reconciliationFixture');
const { createReceiptsExportReader } = require('../plugins/online-payment/reconciliation/receiptsExportReader');
const { buildReceiptsExport } = require('../plugins/online-payment/reconciliation/receiptsExport');
const { createBankTransactionsModel } = require('../plugins/online-payment/reconciliation/bankTransactionsModel');
const { createReconciliationModel } = require('../plugins/online-payment/reconciliation/reconciliationModel');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');
const { parseGroup } = require('../domains/pricing/utils/arrivalPaymentGroup');
const paymentLinks = require('../domains/payments/models/paymentLinksModel');
const installmentsModel = require('../domains/payments/models/installmentsModel');

const settings = { get: (k) => ({ reconciliationBankAccountId: 'acc-1', reconciliationStartDate: '2026-01-01' }[k] || ''), set: () => {} };
const core = (numbers, days = {}) => ({
  buildLedger, parseGroup, todayIso: () => '2026-12-01', listLinks: (id) => paymentLinks.listForStay(id),
  listInstallments: (id) => installmentsModel.buildModel(db).listFor(id), ledgerInvoiceNumbers: () => numbers, ledgerInvoiceDays: () => days,
});


test.beforeEach(() => reset());

const credit = (id, key, cents) => {
  createBankTransactionsModel(db).upsertMany([{ id, amountCents: cents, currency: 'EUR', settledAt: '2026-12-01T06:00:00.000Z', operationType: 'income', label: 'X', counterpartyName: 'X', reference: 'R' }], { bankAccountId: 'acc-1' });
  createReconciliationModel(db).addLine({ transactionId: id, reservationId: 1001, ledgerKey: key, amountCents: cents });
};
const invoiceOf = (numbers, days) => buildReceiptsExport(createReceiptsExportReader({ db, settings, core: core(numbers, days), journal: () => null }).read('2026-12'), new Date('2026-12-10T09:00:00Z')).credits[0].allocations[0].invoice;

test('rule 19 — the invoice date is the day it was issued, not the payment day', () => {
  addReservation({ id: 1001, startDate: '2026-11-28', endDate: '2026-12-02', platform: 'direct', clientId: 1, finalPrice: 100, balanceAmount: 100, balancePaid: 1, balancePaidDate: '2026-11-29' });
  credit('tx', 'balance', 10000);
  assert.deepEqual(invoiceOf({ balance: 'F-2026-023' }, { balance: '2026-12-18' }), { number: 'F-2026-023', date: '2026-12-18' });
});

test('rule 19 — a complement deferred to the check-out finds the invoice of its complement row', () => {
  addReservation({ id: 1001, startDate: '2026-11-28', endDate: '2026-12-02', platform: 'direct', clientId: 1, finalPrice: 100, complementAmount: 100, complementPaid: 1, complementPaidDate: '2026-12-02' });
  credit('tx', 'checkoutComplement', 10000);
  assert.equal(invoiceOf({ complement: 'F-2026-030' }, {}).number, 'F-2026-030');
});

test('rule 19 — a split settlement finds the invoice of the bucket it paid', () => {
  addReservation({ id: 1001, startDate: '2026-11-28', endDate: '2026-12-02', platform: 'direct', clientId: 1, finalPrice: 100, balanceAmount: 100, balancePaid: 1, balancePaidDate: '2026-11-29' });
  const id = db.prepare("INSERT INTO payment_settlements (reservationId, targetKind, targetKey, paidDate, dueCents, parts) VALUES (1001, 'bucket', 'balance', '2026-11-29', 10000, '[{\"kind\":\"balance\",\"cents\":10000}]')").run().lastInsertRowid;
  db.prepare("INSERT INTO payment_tenders (settlementId, position, method, amountCents) VALUES (?, 0, 'transfer', 10000)").run(id);
  credit('tx', `settlement-${id}`, 10000);
  assert.equal(invoiceOf({ balance: 'F-2026-031' }, {}).number, 'F-2026-031');
});
