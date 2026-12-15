// specs/accounting/accounting-sales-connector.md rules 16-18, 21-23 — every entry a bank credit can carry has, on `/sales`, the reservation id, the ledger key and the
// payment ids `/receipts` publishes for the same credit (the single arrival payment, a split payment, the deferred complement, a guest-note link, a Mollie link),
// and a gift voucher has its own document code. Fictional data only.
const test = require('node:test');

test.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-10T09:00:00.000Z') });
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['online-payment', 'gate-access'])) return;

const assert = require('node:assert/strict');

const { db, reset, addReservation } = require('../plugins/online-payment/tests/reconciliationFixture');
const { createReceiptsExportReader } = require('../plugins/online-payment/reconciliation/receiptsExportReader');
const { buildReceiptsExport } = require('../plugins/online-payment/reconciliation/receiptsExport');
const { createSalesExportReader } = require('../plugins/online-payment/reconciliation/salesExportReader');
const { buildSalesExport } = require('../plugins/online-payment/reconciliation/salesExport');
const { createBankTransactionsModel } = require('../plugins/online-payment/reconciliation/bankTransactionsModel');
const { createReconciliationModel } = require('../plugins/online-payment/reconciliation/reconciliationModel');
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
test.beforeEach(() => reset());

const tx = (id, amountCents) => transactions.upsertMany([{
  id, amountCents, currency: 'EUR', settledAt: '2026-11-10T06:00:00.000Z', operationType: 'income', label: 'ACME', counterpartyName: 'ACME', reference: `REF-${id}`,
}], { bankAccountId: 'acc-1' });
const stay = (id, over = {}) => addReservation({
  id, startDate: DAY, endDate: '2026-11-11', platform: 'direct', clientId: 1, finalPrice: 100, balanceAmount: 100, balancePaid: 1, balancePaidDate: '2026-11-09',
  reservationNumber: `202611${String(id).slice(-3)}`, ...over,
});
const split = (reservationId, ledgerKey, molliePaymentId) => db.prepare(`INSERT INTO mollie_payment_splits (sourceType, sourceKey, reservationId, ledgerKey, grossCents, immediateCents, reserveCents, ratePercent, holdDays, paidAt, molliePaymentId, createdAt)
  VALUES ('manual', ?, ?, ?, 10000, 10000, 0, 0, 1, '2026-11-09T10:00:00.000Z', ?, '2026-11-09T10:00:00.000Z')`).run(molliePaymentId, reservationId, ledgerKey, molliePaymentId);
const noteLink = (id, reservationId, basket, providerPaymentId) => db.prepare(`INSERT INTO payment_links (id, reservationId, type, providerLinkId, url, amountCents, currency, status, createdAt, paidAt, basketJson, providerPaymentId)
  VALUES (?, ?, 'complement', ?, 'https://pay.example.test', 3200, 'EUR', 'paid', '2026-11-09 10:00:00', '2026-11-09T10:05:00Z', ?, ?)`)
  .run(id, reservationId, `pl_n${id}`, JSON.stringify(basket), providerPaymentId);

const ROWS = [{ role: 'client', cells: ['', '', '', 'VT', '', 'X', 'CX', 10, 0] }, { role: 'revenue', cells: ['', '', '', 'VT', '', 'X', '70600000', 0, 10] }];
const identityOf = (reservationId, over) => ({ reservationId, kind: 'balance', direction: null, paidDate: '2026-11-09', clientAccount: 'CX', clientLabel: 'X', ...over });
const salesOf = (identities) => {
  const provider = { salesOfMonth: () => ({ refusal: null, entries: identities.map((identity) => ({ identity, rows: ROWS })) }) };
  const read = createSalesExportReader({ db, settings, core, journal: () => provider }).read('2026-11');
  return buildSalesExport({ month: '2026-11', entries: read.entries }).entries;
};
const receiptsReader = () => createReceiptsExportReader({ db, settings, core, journal: () => null });
const allocationsOf = () => buildReceiptsExport(receiptsReader().read('2026-11'), new Date('2026-12-10T09:00:00Z')).credits.flatMap((c) => c.allocations);
const credit = (id, reservationId, ledgerKey) => {
  tx(id, 10000);
  model.addLine({ transactionId: id, reservationId, ledgerKey, amountCents: 10000 });
};
/** What `/sales` must carry for the entry: exactly the id, the key and the payment ids of the `/receipts` allocation of the same credit. */
function assertSameAsReceipts(entry, allocation) {
  assert.ok(allocation, '/receipts has the allocation');
  assert.strictEqual(entry.reservationId, allocation.reservationId);
  assert.equal(entry.ledgerKey, allocation.ledgerKey);
  assert.deepEqual(entry.paymentIds, allocation.paymentId ? [allocation.paymentId] : []);
}

test('rule 18 — the single arrival payment: ledger key group, the payment id /receipts finds for it', () => {
  stay(2001, { arrivalPaymentGroup: JSON.stringify({ at: '2026-11-09', cash: 0, total: 100, buckets: ['balance', 'complement'] }) });
  split(2001, 'group', 'tr_GroupPayment');
  credit('tx-group', 2001, 'group');
  assert.ok(receiptsReader().receiptsOf(2001).some((r) => r.ledgerKey === 'group'), 'the stay expects a group receipt');
  const allocation = allocationsOf().find((a) => a.reservationId === 2001);
  assert.equal(allocation.paymentId, 'tr_GroupPayment');
  const [entry, complement, cash] = salesOf([
    identityOf(2001, { paymentGroup: true }), identityOf(2001, { kind: 'complement', paymentGroup: true }), identityOf(2001, { paymentGroup: false }),
  ]);
  assertSameAsReceipts(entry, allocation);
  assertSameAsReceipts(complement, allocation);
  assert.equal(cash.ledgerKey, 'balance', 'an entry outside a group keeps its own row');
});

test('rule 18 — a split payment: settlement-<id> for its cheque and transfer lines, settlement-<id>-card (and the Mollie id) for its card tranche', () => {
  stay(2002);
  split(2002, 'settlement-7-card', 'tr_SettlementCard');
  credit('tx-card', 2002, 'settlement-7-card');
  credit('tx-bank', 2002, 'settlement-8');
  const allocations = allocationsOf().filter((a) => a.reservationId === 2002);
  const card = allocations.find((a) => a.ledgerKey === 'settlement-7-card');
  const bank = allocations.find((a) => a.ledgerKey === 'settlement-8');
  assert.equal(card.paymentId, 'tr_SettlementCard');
  const [first, second] = salesOf([identityOf(2002, { settlementId: 7 }), identityOf(2002, { settlementId: 8, kind: 'installment', installmentNumber: 2 })]);
  assertSameAsReceipts(first, card);
  assertSameAsReceipts(second, bank);
});

test('rule 18 — a complement deferred to the check-out: checkoutComplement, with its payment id', () => {
  stay(2003, { complementDeferredToCheckout: 1, complementAmount: 20, complementPaid: 1, complementPaidDate: '2026-11-10', complementPaidCash: 0 });
  split(2003, 'checkoutComplement', 'tr_CheckoutComplement');
  credit('tx-checkout', 2003, 'checkoutComplement');
  assert.ok(receiptsReader().receiptsOf(2003).some((r) => (r.baseKey || r.ledgerKey) === 'checkoutComplement'));
  const allocation = allocationsOf().find((a) => a.reservationId === 2003);
  assert.equal(allocation.paymentId, 'tr_CheckoutComplement');
  assertSameAsReceipts(salesOf([identityOf(2003, { kind: 'complement' })])[0], allocation);
});

test('rule 18 — a mid-stay note paid by a guest-note link, and the arrival complement that link carried: basket-<linkId>, with the link\'s payment id', () => {
  stay(2004, {
    complementAmount: 20, complementPaid: 1, complementPaidDate: '2026-11-09',
    midStaySettledNotes: JSON.stringify([{ id: 1, paidDate: '2026-11-09', paidCash: 0, method: 'card', source: 'guestNote', ref: '3', total: 12, lines: [] }]),
  });
  noteLink(41, 2004, { source: 'guestNote', ref: '3', carries: ['complement'] }, 'pay-note-0001');
  credit('tx-note', 2004, 'basket-41');
  const allocation = allocationsOf().find((a) => a.reservationId === 2004);
  assert.deepEqual([allocation.ledgerKey, allocation.paymentId], ['basket-41', 'pay-note-0001']);
  const [note, complement, desk] = salesOf([
    identityOf(2004, { kind: 'midStayComplement', noteId: 1 }), identityOf(2004, { kind: 'complement' }), identityOf(2004, { kind: 'midStayComplement', noteId: 99 }),
  ]);
  assertSameAsReceipts(note, allocation);
  assertSameAsReceipts(complement, allocation);
  assert.deepEqual([desk.ledgerKey, desk.paymentIds], [null, []], 'a note settled at the desk reaches no credit');
});

test('rule 18 — the Mollie journal\'s paid link: group, basket, settlement and checkoutComplement are read like a reconciliation line', () => {
  stay(2005);
  split(2005, 'group', 'tr_G');
  split(2005, 'basket-9', 'tr_B');
  split(2005, 'settlement-3-card', 'tr_S');
  split(2005, 'checkoutComplement', 'tr_C');
  const link = (mollieLedgerKey) => identityOf(2005, { kind: 'link', direction: 'mollie', mollieKind: 'link', mollieLedgerKey });
  const entries = salesOf([link('group#immediat'), link('basket-9#retenue'), link('settlement-3-card#immediat'), link('checkoutComplement'), link('midStayNotes')]);
  assert.deepEqual(entries.map((e) => [e.ledgerKey, e.paymentIds]), [['group', ['tr_G']], ['basket-9', ['tr_B']], ['settlement-3-card', ['tr_S']], ['checkoutComplement', ['tr_C']], [null, []]]);
});

test('rules 21-23 — a gift voucher: BC<id>-<YYMMDD>, its avoir BC<id>-AV-<YYMMDD>, two VAT rates on a day never share a reference, no credit key', () => {
  const voucher = (standaloneKey, over = {}) => ({
    reservationId: null, kind: 'standalone', direction: 'standalone', standaloneKey, paidDate: '2026-11-09', piece: '', clientAccount: 'CX', clientLabel: 'X', ...over,
  });
  const entries = salesOf([
    voucher('giftVoucher:5:10'), voucher('giftVoucher:5:20'),
    voucher('giftVoucher:5:refund:10', { standaloneRole: 'refund', paidDate: '2026-11-20' }), voucher('giftVoucher:5:refund:20', { standaloneRole: 'refund', paidDate: '2026-11-20' }),
    voucher('giftVoucher:6', { piece: 'F-2026-030' }), voucher('giftVoucher:7:refund', { standaloneRole: 'refund' }),
  ]);
  assert.deepEqual(entries.map((e) => e.pieceRef), ['BC5-261109', 'BC5-261109-2', 'BC5-AV-261120', 'BC5-AV-261120-2', 'F-2026-030', 'BC7-AV-261109']);
  entries.forEach((e) => assert.deepEqual([e.ledgerKey, e.paymentIds, e.reservationId, e.reservationNumber], [null, [], null, null]));
  assert.deepEqual(entries[4].invoice, { number: 'F-2026-030', hasPdf: false });
});
