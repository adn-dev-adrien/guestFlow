// specs/payments/cheque-planned-bank-date.md rules 26-28 — the receipts export explains a sale's cheque with the journal entry of that cheque.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, TODAY, dayAt, build, credit,
} = require('./reconciliationFixture');
const standaloneSale = require('../../../domains/payments/utils/standaloneSale');
const sales = require('../../../domains/payments/models/standaloneSalesModel');
const { journalEntries } = require('../../../domains/finance/utils/accounting/accountingOutput');
const { createReceiptsExportReader } = require('../reconciliation/receiptsExportReader');
const { skipWithout, optionalPlugin } = require('../../sdk/testing');

const { create: createAccountingModel } = optionalPlugin(() => require('../../accounting-export/accountingModel'));
const { csvJournal } = optionalPlugin(() => require('../../accounting-export/accountingExport'));

test('a sale\'s cheque credit carries the breakdown of its own entry, dated the day the cheque was received', { skip: skipWithout(['accounting-export']) }, () => {
  const option = Number(db.prepare("INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES ('Séance', 50, 'per_stay', 1, 'catering')").run().lastInsertRowid);
  sales.setExternalRate('catering', 20);
  const { document } = standaloneSale.sell({ lines: [{ articleRef: `option:${option}`, quantity: 1 }], customer: { email: 'client@exemple.fr' } });
  const saleId = document.document.id;
  standaloneSale.takePayment(saleId, { tenders: [{ method: 'card', amountCents: 2000 }], shortfall: { kind: 'due' }, paidAt: dayAt(-20) });
  const { paymentId } = standaloneSale.takePayment(saleId, { tenders: [{ method: 'cheque', amountCents: 3000, plannedBankDate: TODAY }], paidAt: dayAt(-10) });

  const { transactions, settings } = build();
  transactions.upsertMany([credit('tx-sale-cheque', 3000, { settledAt: `${TODAY}T08:00:00.000Z` })], { bankAccountId: 'acc-1' });
  db.prepare('INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents, createdAt) VALUES (?, 0, ?, 3000, datetime(\'now\'))')
    .run('tx-sale-cheque', `sale:standalone:${saleId}:cheque-${paymentId}`);
  settings.set('reconciliationBankAccountId', 'acc-1');
  const model = createAccountingModel(db);
  const journal = () => ({
    roleLinesOfMonth: (params) => journalEntries(params, model).map((entry) => ({
      reservationId: null, kind: entry.kind, direction: entry.direction, installmentNumber: null, standaloneKey: entry.standaloneKey || null, paidDate: entry.paidDate, lines: csvJournal.entryLines(entry),
    })),
  });
  const core = {
    buildLedger: () => ({ rows: [] }), parseGroup: () => null, listLinks: () => [], listInstallments: () => [], todayIso: () => TODAY,
  };
  const [creditRow] = createReceiptsExportReader({ db, settings, core, journal }).read(TODAY.slice(0, 7)).credits;
  const [draft] = creditRow.drafts;
  assert.equal(draft.saleDate, dayAt(-10), 'the cheque\'s own day, not the first payment\'s');
  assert.ok(draft.journal, 'the breakdown is found');
  const customer = draft.journal.lines.find((l) => l.role === 'customer');
  assert.equal(customer.amountCents, 3000);
});
