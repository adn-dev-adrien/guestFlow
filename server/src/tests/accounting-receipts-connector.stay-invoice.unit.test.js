// specs/accounting/accounting-receipts-connector.md rule 19 — the allocation of a stay payment carries the live invoice of its ledger row (`{ number, date }`), like the sales connector's `Pièce`.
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
const core = (numbers) => ({
  buildLedger, parseGroup, todayIso: () => '2026-12-01', listLinks: (id) => paymentLinks.listForStay(id),
  listInstallments: (id) => installmentsModel.buildModel(db).listFor(id), ledgerInvoiceNumbers: () => numbers,
});

test.beforeEach(() => reset());

test('rule 19 — the credit of a stay balance names the live invoice of that row, dated on its payment day; no invoice, no object', () => {
  addReservation({ id: 1001, startDate: '2026-11-28', endDate: '2026-12-02', platform: 'direct', clientId: 1, finalPrice: 100, balanceAmount: 100, balancePaid: 1, balancePaidDate: '2026-11-29' });
  createBankTransactionsModel(db).upsertMany([{ id: 'tx', amountCents: 10000, currency: 'EUR', settledAt: '2026-12-01T06:00:00.000Z', operationType: 'income', label: 'X', counterpartyName: 'X', reference: 'R' }], { bankAccountId: 'acc-1' });
  createReconciliationModel(db).addLine({ transactionId: 'tx', reservationId: 1001, ledgerKey: 'balance', amountCents: 10000 });
  const invoices = (numbers) => buildReceiptsExport(createReceiptsExportReader({ db, settings, core: core(numbers), journal: () => null }).read('2026-12'), new Date('2026-12-10T09:00:00Z')).credits[0].allocations[0].invoice;
  assert.deepEqual(invoices({ balance: 'F-2026-023' }), { number: 'F-2026-023', date: '2026-11-29' });
  assert.equal(invoices({}), null);
});
