// specs/accounting/accounting-receipts-connector.md rules 19, 29 — the credit of a gift voucher sold online is explained by the plugin's sale: buyer, « Bon cadeau BC-… », invoice, breakdown.
const test = require('node:test');
test.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-20T09:00:00.000Z') });
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['online-payment'])) return;

const assert = require('node:assert/strict');
const { db, reset } = require('../plugins/online-payment/tests/reconciliationFixture');
const { createReceiptsExportReader } = require('../plugins/online-payment/reconciliation/receiptsExportReader');
const { buildReceiptsExport } = require('../plugins/online-payment/reconciliation/receiptsExport');
const { createBankTransactionsModel } = require('../plugins/online-payment/reconciliation/bankTransactionsModel');
const { createReconciliationModel } = require('../plugins/online-payment/reconciliation/reconciliationModel');

const settings = { get: (k) => ({ reconciliationBankAccountId: 'acc-1', reconciliationStartDate: '2026-01-01', reconciliationLastReadAt: '2026-12-16T07:00:00.000Z' }[k] || ''), set: () => {} };
const VOUCHER = { key: 'giftVoucher:4', creditKey: 'giftVoucher:6', date: '2026-12-12', label: 'Bon cadeau BC-2026-0004', client: { firstName: '', lastName: 'Camille Acheteur' }, invoiceNumber: 'F-2026-022' };
const core = (sales) => ({ todayIso: () => '2026-12-20', listLinks: () => [], listInstallments: () => [], listStandaloneSales: ({ from }) => sales.filter((s) => s.date === from) });

test.beforeEach(() => reset());

function creditOfVoucher() {
  createBankTransactionsModel(db).upsertMany([{ id: 'tx-v', amountCents: 7000, currency: 'EUR', settledAt: '2026-12-14T07:00:00.000Z', operationType: 'income', label: 'MOLLIE', counterpartyName: 'MOLLIE', reference: 'R' }], { bankAccountId: 'acc-1' });
  createReconciliationModel(db).addLine({ transactionId: 'tx-v', reservationId: 0, ledgerKey: 'sale:giftVoucher:6:2026-12-12:link-31', amountCents: 7000 });
}
const allocations = (sales, journal) => {
  const reader = createReceiptsExportReader({ db, settings, core: core(sales), journal: () => ({ roleLinesOfMonth: () => journal }) });
  return buildReceiptsExport(reader.read('2026-12'), new Date('2026-12-20T09:00:00Z')).credits[0].allocations;
};

test('rule 19 — the credit of a voucher names its buyer, its label and its invoice, with the journal breakdown', () => {
  creditOfVoucher();
  const journal = [{ reservationId: null, kind: 'standalone', direction: 'standalone', standaloneKey: 'giftVoucher:4', paidDate: '2026-12-14', lines: [
    { role: 'customer', side: 'debit', amountCents: 7000 }, { role: 'revenue:catering', side: 'credit', amountCents: 5833, vatRate: 20, vatCents: 1167 }, { role: 'vat:20', side: 'credit', amountCents: 1167, vatRate: 20 },
  ] }];
  const [a] = allocations([VOUCHER], journal);
  assert.deepEqual([a.kind, a.client, a.object, a.invoice, a.saleDate, a.amountCents], ['standalone_sale', 'Camille Acheteur', 'Bon cadeau BC-2026-0004', { number: 'F-2026-022', date: '2026-12-12' }, '2026-12-12', 7000]);
  assert.ok(a.breakdown.length > 0);
});

test('rule 19 — a voucher of two VAT rates is one allocation named by the document; the plugin lists nothing: the allocation stays unexplained', () => {
  creditOfVoucher();
  const two = [{ ...VOUCHER, key: 'giftVoucher:4:20' }, { ...VOUCHER, key: 'giftVoucher:4:5.5', invoiceNumber: null }];
  assert.deepEqual(allocations(two, []).map((a) => [a.client, a.object, a.invoice && a.invoice.number, a.breakdown]), [['Camille Acheteur', 'Bon cadeau BC-2026-0004', 'F-2026-022', []]]);
  assert.deepEqual(allocations([], []).map((a) => [a.client, a.object, a.invoice]), [['', '', null]]);
});
