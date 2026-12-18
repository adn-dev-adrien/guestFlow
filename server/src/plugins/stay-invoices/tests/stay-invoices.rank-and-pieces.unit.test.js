// specs/accounting/stay-invoices.md rules 8b and 16-18 — the rank of the payment on the invoice, and the invoice number in the accounting exports.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['stay-invoices', 'accounting-export', 'online-payment'])) return;

const { setup, payDeposit, payBalance, day } = require('./stayInvoicesFixture');
const { buildModel: buildInstallmentsModel } = require('../../../domains/payments/models/installmentsModel');
const { recordInstallmentPayment } = require('../../../domains/payments/utils/installmentPayment');
const registry = require('../../sdk/registry');
const { ledgerInvoiceNumbers } = require('../../../domains/payments/utils/pluginLedgerTranches');
const { csvJournal, salesJson } = require('../../accounting-export/accountingExport');
const { __test: { withStayPieces } } = require('../../accounting-export/controller');
const { buildSalesExport } = require('../../online-payment/reconciliation/salesExport');
const { buildQontoClient } = require('../../../domains/payments/utils/qonto/qontoClient');

const quiet = { error() {} };
const headingOf = (request) => request.items[0].description.split('\n')[0];

test('rule 8b — the heading names the kind then the rank, and is sent as the invoice header', async () => {
  const t = setup();
  const plan = buildInstallmentsModel(t.db).replacePlan(10, [
    { number: 1, dueDate: day(-30), amountCents: 60300 }, { number: 2, dueDate: day(0), amountCents: 60300 }, { number: 3, dueDate: day(31), amountCents: 60300 },
  ], 180900);
  t.db.prepare('UPDATE reservations SET depositAmount = 0, balanceAmount = 0 WHERE id = 10').run();
  recordInstallmentPayment({ db: t.db }, { installmentId: plan[0].id, paidDate: day(-16), method: 'transfer' });
  recordInstallmentPayment({ db: t.db }, { installmentId: plan[1].id, paidDate: day(4), method: 'transfer' });
  recordInstallmentPayment({ db: t.db }, { installmentId: plan[2].id, paidDate: day(13), method: 'transfer' });
  await t.invoicing.syncStay(10);
  assert.equal(headingOf(t.issued[0]), 'Facture d’acompte · Échéance 2/3 · Séjour 202610002 · Gîte Test');
  assert.equal(headingOf(t.issued[1]), 'Facture de solde · Échéance 3/3 · Séjour 202610002 · Gîte Test');
  t.issued.forEach((request) => assert.equal(request.header, headingOf(request)));
});

test('rule 8b — a rank that repeats the kind is left out; an acompte and a solde paid at once read « Acompte et solde »', async () => {
  const split = setup();
  payDeposit(split.db);
  payBalance(split.db);
  await split.invoicing.syncStay(10);
  assert.equal(headingOf(split.issued[0]), 'Facture d’acompte · Séjour 202610002 · Gîte Test');
  assert.equal(headingOf(split.issued[1]), 'Facture de solde · Séjour 202610002 · Gîte Test');

  const full = setup();
  payDeposit(full.db);
  payBalance(full.db, day(1));
  full.db.prepare(`INSERT INTO payment_links (reservationId, type, providerLinkId, amountCents, status, paidAt) VALUES (10, 'full', 'LF', 91400, 'paid', '${day(1)}T10:00:00Z')`).run();
  await full.invoicing.syncStay(10);
  assert.equal(headingOf(full.issued[0]), 'Facture · Acompte et solde · Séjour 202610002 · Gîte Test');
  assert.deepEqual(full.invoicing.ledgerRows({ reservationId: 10 }).numbers, { deposit: 'F-2026-001', balance: 'F-2026-001' });
});

test('rule 16 — a stay cancelled after its acompte was invoiced keeps the number in the exports', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  t.db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id = 10").run();
  const answer = t.invoicing.ledgerRows({ reservationId: 10 });
  assert.deepEqual(answer.rows, {});
  assert.deepEqual(answer.numbers, { deposit: 'F-2026-001' });
});

test('the Qonto client sends `header` only when given', async () => {
  const bodies = [];
  const client = buildQontoClient({
    fetchImpl: async (url, init) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ client_invoice: { id: 'i', number: 'F-1', total_amount: { value: '1.00' } } }), text: async () => '' }; },
  });
  const base = { accessToken: 't', clientId: 'c', issueDate: day(0), dueDate: day(0), performanceStart: day(0), performanceEnd: day(1), iban: 'FR76', items: [{ title: 'x', amountCents: 100, vatRate: 0 }] };
  await client.createClientInvoice({ ...base, header: 'Facture · Séjour 1' });
  await client.createClientInvoice(base);
  assert.equal(bodies[0].header, 'Facture · Séjour 1');
  assert.equal('header' in bodies[1], false);
});

test('rules 16-18 — the core answers the live invoices of the rows; a cancelled invoice, a plugin off or removed answer nothing', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  registry.ensure('stay-invoices').ledgerInvoices = (args) => t.invoicing.ledgerRows(args);
  assert.deepEqual(ledgerInvoiceNumbers(10, quiet), { deposit: 'F-2026-001' });
  registry.configure({ isActive: () => false });
  assert.deepEqual(ledgerInvoiceNumbers(10, quiet), {});
  registry.configure({ isActive: () => true });
  t.db.prepare('UPDATE reservations SET depositPaid = 0, depositPaidDate = NULL WHERE id = 10').run();
  await t.invoicing.syncStay(10);
  assert.deepEqual(ledgerInvoiceNumbers(10, quiet), {});
  registry.reset();
  assert.deepEqual(ledgerInvoiceNumbers(10, quiet), {});
});

const stayEntry = (over = {}) => ({
  reservationId: 10, kind: 'deposit', direction: 'sale', paidDate: '2026-12-05', // date-literal-ok — a pure builder input
  client: { firstName: 'A', lastName: 'B' }, encaissementTtc: 220, encaissementNetTtc: 220, taxTtc: 0, fraction: 1, finalPrice: 220,
  buckets: [{ name: 'accommodation', ht: 200, vat: 20, ratePercent: 10, ttc: 220 }], ...over,
});

test('rule 16 — the CSV « Pièce » and the JSON invoiceNumber carry the number of a stay entry; none without one', () => {
  assert.equal(csvJournal.entryToRows(stayEntry({ piece: 'F-2026-007' }))[0][4], 'F-2026-007');
  assert.equal(csvJournal.entryToRows(stayEntry())[0][4], '');
  assert.equal(salesJson.entryToStructured(stayEntry({ piece: 'F-2026-007' }), {}).invoiceNumber, 'F-2026-007');
  assert.equal('invoiceNumber' in salesJson.entryToStructured(stayEntry(), {}), false);
});

test('rules 16-17 — the journal gives a payment entry its ledger row\'s number, never a refund or a tip', () => {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  registry.ensure('stay-invoices').ledgerInvoices = () => ({ numbers: { deposit: 'F-1', balance: 'F-1', 'installment-2': 'F-2', 'note-4': 'F-3' } });
  const entries = [stayEntry(), stayEntry({ kind: 'balance' }), stayEntry({ kind: 'installment', installment: { number: 2 } }), stayEntry({ kind: 'midStayComplement', noteId: 4 }),
    stayEntry({ kind: 'installment', installment: { number: 3 } }), stayEntry({ direction: 'refund' }), stayEntry({ direction: 'tip' })];
  assert.deepEqual(withStayPieces(entries).map((e) => e.piece || ''), ['F-1', 'F-1', 'F-2', 'F-3', '', '', '']);
  registry.reset();
  assert.deepEqual(withStayPieces(entries).map((e) => e.piece || ''), ['', '', '', '', '', '', '']);
});

const ROWS = [
  { role: 'client', cells: ['', '', '', 'VT', '', 'X', 'CX', 10, 0] },
  { role: 'revenue', cells: ['', '', '', 'VT', '', 'X', '70600000', 0, 10] },
];
const connectorEntry = (identity, resolved = {}) => ({
  identity: { reservationId: 10, kind: 'deposit', direction: null, paidDate: '2026-12-05', clientAccount: 'CX', clientLabel: 'X', ...identity }, // date-literal-ok — a pure builder input
  rows: ROWS,
  resolved: { reservationNumber: '202610002', paymentIds: [], ledgerKey: null, invoiceNumber: null, documentCode: null, documentOrdinal: 1, ...resolved },
});

test('rule 16 — the connector: invoice and pieceRef of an invoiced stay entry (-2 for the next entry of the same invoice), today\'s reference otherwise', () => {
  const built = buildSalesExport({
    month: '2026-12',
    entries: [
      connectorEntry({ piece: 'F-2026-001' }, { invoiceNumber: 'F-2026-001' }),
      connectorEntry({ kind: 'balance', piece: 'F-2026-001' }, { invoiceNumber: 'F-2026-001' }),
      connectorEntry({ kind: 'installment', installmentNumber: 2 }),
      connectorEntry({ kind: 'tip', direction: 'tip' }),
    ],
  }).entries;
  assert.deepEqual(built.map((e) => e.pieceRef), ['F-2026-001', 'F-2026-001-2', '202610002-ECH2-2612', '202610002-PB-2612']);
  assert.deepEqual(built.map((e) => e.invoice), [{ number: 'F-2026-001', hasPdf: false }, { number: 'F-2026-001', hasPdf: false }, null, null]);
});

test('rule 8b — complements and notes have their own rank', () => {
  const { invoicing } = setup();
  const rank = (ledgerKey, kind = 'deposit', ledgerKeys) => invoicing.rankOf({ kind, ledgerKey, ledgerKeys }, 10);
  assert.equal(rank('complement'), 'Complément');
  assert.equal(rank('checkoutComplement'), 'Complément');
  assert.equal(rank('endOfStayComplement', 'final'), 'Complément de fin de séjour');
  assert.equal(rank('note-7'), 'Note de séjour');
  assert.equal(rank('balance', 'final'), '');
  assert.equal(rank('deposit'), '');
});
