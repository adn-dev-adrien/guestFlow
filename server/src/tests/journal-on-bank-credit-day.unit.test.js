// specs/accounting/journal-on-bank-credit-day.md — a sale of the journal is dated on the day its money reached the bank: the month it belongs to, the invoice number beside it,
// the VAT cut kept on the payment day, Mollie and the months before November 2026 untouched.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { shimReadViews } = require('./readViewsFixture');

const db = require('../database');
const standaloneSale = require('../domains/payments/utils/standaloneSale');
const links = require('../domains/payments/utils/standaloneSaleLinks');
const sales = require('../domains/payments/models/standaloneSalesModel');
const { list } = require('../domains/payments/utils/standaloneSales');
const { journalEntries, buildStandaloneEntry } = require('../domains/finance/utils/accounting/accountingOutput');
const { place, monthWindow, parisDayOf } = require('../domains/finance/models/bankCreditDays');
const { skipWithout } = require('../plugins/sdk/testing');

const BANK_SQL = `
  CREATE TABLE IF NOT EXISTS bank_transactions (id TEXT PRIMARY KEY, settledAt TEXT, operationType TEXT, label TEXT, reference TEXT);
  CREATE TABLE IF NOT EXISTS bank_reconciliation_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, transactionId TEXT NOT NULL, reservationId INTEGER NOT NULL, ledgerKey TEXT NOT NULL, amountCents INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS bank_reconciliation_sale_payments (transactionId TEXT NOT NULL, salePaymentId INTEGER NOT NULL, amountCents INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (transactionId, salePaymentId));
  CREATE TABLE IF NOT EXISTS mollie_payment_splits (sourceType TEXT NOT NULL, sourceKey TEXT NOT NULL, PRIMARY KEY (sourceType, sourceKey));
  CREATE TABLE IF NOT EXISTS resource_bookings (id INTEGER PRIMARY KEY, invoiceNumber TEXT, qontoInvoiceId TEXT, invoiceCancelledAt TEXT);`;
db.exec(BANK_SQL);

const credit = (id, settledAt) => db.prepare("INSERT INTO bank_transactions (id, settledAt, operationType) VALUES (?, ?, 'card_acquirer_online_payout')").run(id, settledAt);
const option = Number(db.prepare("INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES ('Séance', 50, 'per_stay', 1, 'catering')").run().lastInsertRowid);
sales.setExternalRate('catering', 20);
let nextLink = 27;

// A 50 € session sold outside any stay and paid through a Qonto link.
function paidSession({ paidDate = null, paidAt = null }) {
  const { document } = standaloneSale.sell({ lines: [{ articleRef: `option:${option}`, quantity: 1 }], customer: { email: 'client@exemple.fr' } });
  const saleId = document.document.id;
  nextLink += 1;
  links.settlePaidLink({ link: { id: nextLink, saleRef: sales.documentRef(saleId), amountCents: 5000 }, paidDate, paidAt });
  return { saleId, linkId: nextLink };
}
const linkRow = (saleId, linkId, paidAt) => db.prepare("INSERT INTO payment_links (id, reservationId, type, status, paidAt, saleRef, amountCents) VALUES (?, NULL, 'complement', 'paid', ?, ?, 5000)")
  .run(linkId, paidAt, sales.documentRef(saleId));
const payment = (saleId) => db.prepare('SELECT * FROM standalone_sale_payments WHERE saleId = ?').get(saleId);
const invoice = (saleId, number) => db.prepare('UPDATE standalone_sales SET invoiceNumber = ? WHERE id = ?').run(number, saleId);

// What the accounting plugin's model hands the journal for the standalone sales of a month (its `standaloneSalesByMonth`).
const modelOf = (bank) => ({
  bankDatabase: () => bank,
  encaissementsByMonth: () => [],
  standaloneSalesByMonth: ({ month, year, windowFrom }) => list({
    from: windowFrom || `${year}-${String(month).padStart(2, '0')}-01`,
    to: `${year}-${String(month).padStart(2, '0')}-31`,
  }).filter((sale) => sale.booksCents > 0).map(buildStandaloneEntry),
});
const mine = (entries, saleId) => entries.filter((e) => e.standaloneKey && e.standaloneKey.startsWith(`standalone:${saleId}:`));
const NOV = { month: 11, year: 2026 };
const DEC = { month: 12, year: 2026 };

// specs/accounting/journal-on-bank-credit-day.md rules 1, 2, 7
test('1 — paid at 23:30 on the last day of the month, credited at 07:00 on the 1st: December, the 01/12, with its invoice number; not in November', () => {
  const { saleId, linkId } = paidSession({ paidDate: '2026-11-30' }); // date-literal-ok — fixture day of the scenario, never compared with today
  invoice(saleId, 'F-2026-020');
  linkRow(saleId, linkId, '2026-11-30T22:30:00.000Z'); // date-literal-ok — fixture day of the scenario, never compared with today
  credit('tx-kieffer', '2026-12-01T06:00:50.000Z'); // date-literal-ok — fixture day of the scenario, never compared with today
  db.prepare('INSERT INTO bank_reconciliation_sale_payments (transactionId, salePaymentId) VALUES (?, ?)').run('tx-kieffer', payment(saleId).id);
  const december = mine(journalEntries(DEC, modelOf(db)), saleId);
  assert.equal(december.length, 1);
  assert.deepEqual([december[0].paidDate, december[0].piece], ['2026-12-01', 'F-2026-020']); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(mine(journalEntries(NOV, modelOf(db)), saleId), []);
  assert.equal(monthWindow(DEC).windowFrom, '2026-11-01'); // date-literal-ok — fixture day of the scenario, never compared with today
});

// specs/accounting/journal-on-bank-credit-day.md rule 5
test('2 — the same payment not yet reconciled: dated on the expected payout day, the Paris day after the payment', () => {
  const { saleId, linkId } = paidSession({ paidDate: '2026-11-30' }); // date-literal-ok — fixture day of the scenario, never compared with today
  linkRow(saleId, linkId, '2026-11-30T22:30:00.000Z'); // date-literal-ok — fixture day of the scenario, never compared with today
  const december = mine(journalEntries(DEC, modelOf(db)), saleId);
  assert.deepEqual(december.map((e) => e.paidDate), ['2026-12-01']); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(mine(journalEntries(NOV, modelOf(db)), saleId), []);
});

// specs/accounting/journal-on-bank-credit-day.md rules 3, 5
test('2 — a link paid on Mollie (a stored split) is not expected the next day: it keeps its payment day', () => {
  const { saleId, linkId } = paidSession({ paidDate: '2026-11-20' }); // date-literal-ok — fixture day of the scenario, never compared with today
  linkRow(saleId, linkId, '2026-11-20T10:00:00.000Z'); // date-literal-ok — fixture day of the scenario, never compared with today
  db.prepare("INSERT INTO mollie_payment_splits (sourceType, sourceKey) VALUES ('link', ?)").run(String(linkId));
  assert.deepEqual(mine(journalEntries(NOV, modelOf(db)), saleId).map((e) => e.paidDate), ['2026-11-20']); // date-literal-ok — fixture day of the scenario, never compared with today
});

// specs/accounting/journal-on-bank-credit-day.md rule 11
test('3 — paid at 00:30 Paris on the 1st (23:30Z the 30th): the payment day is the 01/12, never the UTC 30/11', () => {
  assert.equal(parisDayOf('2026-11-30T23:30:00.000Z'), '2026-12-01'); // date-literal-ok — fixture day of the scenario, never compared with today
  const { saleId } = paidSession({ paidAt: '2026-11-30T23:30:00.000Z' }); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.equal(payment(saleId).paidAt, '2026-12-01'); // date-literal-ok — fixture day of the scenario, never compared with today
});

// specs/accounting/journal-on-bank-credit-day.md rules 1, 2, 7
test('4 — a stay balance marked paid on 28/11 and credited on 02/12 is a December entry, on the 02/12', () => {
  const bank = new Database(':memory:');
  bank.exec(BANK_SQL);
  shimReadViews(bank);
  bank.prepare("INSERT INTO bank_transactions (id, settledAt) VALUES ('tx-virement', '2026-12-02T08:15:00.000Z')").run(); // date-literal-ok — fixture day of the scenario, never compared with today
  bank.prepare("INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents) VALUES ('tx-virement', 5, 'balance', 30000)").run();
  const entry = {
    reservationId: 5, kind: 'balance', direction: 'balance', paidDate: '2026-11-28', encaissementTtc: 300, taxTtc: 0, fraction: 1, // date-literal-ok — fixture day of the scenario, never compared with today
    buckets: [{ name: 'accommodation', ratePercent: 10, ht: 272.73, vat: 27.27 }],
  };
  const model = { bankDatabase: () => bank, encaissementsByMonth: () => [entry], standaloneSalesByMonth: () => [] };
  const december = journalEntries(DEC, model);
  assert.deepEqual(december, [{ ...entry, paidDate: '2026-12-02' }]); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(journalEntries(NOV, model), []);
});

// specs/accounting/journal-on-bank-credit-day.md rule 1
test('4 — several credits on one receipt: the latest wins; a credit earlier than the payment day moves nothing', () => {
  const bank = new Database(':memory:');
  bank.exec(BANK_SQL);
  shimReadViews(bank);
  bank.prepare("INSERT INTO bank_transactions (id, settledAt) VALUES ('a', '2026-12-02T08:00:00.000Z'), ('b', '2026-12-09T08:00:00.000Z'), ('c', '2026-11-20T08:00:00.000Z')").run(); // date-literal-ok — fixture day of the scenario, never compared with today
  const lines = bank.prepare('INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey) VALUES (?, ?, ?)');
  lines.run('a', 7, 'installment-2'); lines.run('b', 7, 'installment-2'); lines.run('c', 8, 'deposit');
  const split = { reservationId: 7, kind: 'installment', installment: { number: 2, count: 3 }, paidDate: '2026-11-28' }; // date-literal-ok — fixture day of the scenario, never compared with today
  const early = { reservationId: 8, kind: 'deposit', paidDate: '2026-11-28' }; // date-literal-ok — fixture day of the scenario, never compared with today
  const placed = place([split, early], DEC, bank);
  assert.deepEqual(placed.map((e) => [e.reservationId, e.paidDate]), [[7, '2026-12-09']]); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(place([split, early], NOV, bank).map((e) => [e.reservationId, e.paidDate]), [[8, '2026-11-28']]); // date-literal-ok — fixture day of the scenario, never compared with today
});

// specs/accounting/journal-on-bank-credit-day.md rule 3
test('5 — a receipt split by Mollie keeps the payment day: only its #immediat / #retenue lines exist, none is read', () => {
  const bank = new Database(':memory:');
  bank.exec(BANK_SQL);
  shimReadViews(bank);
  bank.prepare("INSERT INTO bank_transactions (id, settledAt) VALUES ('m1', '2026-12-04T08:00:00.000Z')").run(); // date-literal-ok — fixture day of the scenario, never compared with today
  bank.prepare("INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey) VALUES ('m1', 9, 'balance#immediat')").run();
  const entry = { reservationId: 9, kind: 'balance', paidDate: '2026-11-25' }; // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(place([entry], NOV, bank), [entry]);
  assert.deepEqual(place([entry], DEC, bank), []);
});

// specs/accounting/journal-on-bank-credit-day.md rule 6
test('6 — paid on 31/10 and credited on 02/11: October is not rewritten, the entry stays in October', () => {
  const bank = new Database(':memory:');
  bank.exec(BANK_SQL);
  shimReadViews(bank);
  bank.prepare("INSERT INTO bank_transactions (id, settledAt) VALUES ('o1', '2026-11-02T08:00:00.000Z')").run(); // date-literal-ok — fixture day of the scenario, never compared with today
  bank.prepare("INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey) VALUES ('o1', 3, 'balance')").run();
  const entry = { reservationId: 3, kind: 'balance', paidDate: '2026-10-31' }; // date-literal-ok — fixture day of the scenario, never compared with today
  const october = { month: 10, year: 2026 };
  assert.equal(monthWindow(october).windowFrom, '2026-10-01'); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(place([entry], october, bank), [entry], 'its credit, on the 02/11, moves nothing');
});

// specs/accounting/journal-on-bank-credit-day.md rule 4
test('rule 4 — a mid-stay complement and an avoir are not tied to a credit: they keep their day; a settlement discount follows its settlement', () => {
  const bank = new Database(':memory:');
  bank.exec(BANK_SQL);
  shimReadViews(bank);
  bank.prepare("INSERT INTO bank_transactions (id, settledAt) VALUES ('x', '2026-12-05T08:00:00.000Z')").run(); // date-literal-ok — fixture day of the scenario, never compared with today
  bank.prepare("INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey) VALUES ('x', 4, 'balance'), ('x', 4, 'settlement-12')").run();
  const kept = [
    { reservationId: 4, kind: 'midStayComplement', paidDate: '2026-12-01' }, // date-literal-ok — fixture day of the scenario, never compared with today
    { reservationId: null, kind: 'standaloneRefund', direction: 'standalone', standaloneKey: 'standalone:1:2026-12-01:refund', paidDate: '2026-12-01' }, // date-literal-ok — fixture day of the scenario, never compared with today
  ];
  assert.deepEqual(place(kept, DEC, bank), kept);
  const settlement = [
    { reservationId: 4, kind: 'balance', settlementId: 12, paidDate: '2026-11-30' }, // date-literal-ok — fixture day of the scenario, never compared with today
    { reservationId: 4, kind: 'discount', settlementId: 12, paidDate: '2026-11-30' }, // date-literal-ok — fixture day of the scenario, never compared with today
  ];
  assert.deepEqual(place(settlement, DEC, bank).map((e) => [e.kind, e.paidDate]), [['balance', '2026-12-05'], ['discount', '2026-12-05']]); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(place(settlement, NOV, bank), [], 'the discount never stays behind in November while its sale left');
});

// specs/accounting/journal-on-bank-credit-day.md rule 5
test('rule 5 — a « full » link not yet reconciled pays the deposit and the balance on one credit: both move to the next day, together', () => {
  const bank = new Database(':memory:');
  bank.exec(BANK_SQL);
  shimReadViews(bank);
  bank.exec('CREATE TABLE payment_links (id INTEGER PRIMARY KEY, reservationId INTEGER, type TEXT, status TEXT, paidAt TEXT, saleRef TEXT, basketJson TEXT, installmentId INTEGER, amountCents INTEGER)');
  bank.prepare("INSERT INTO payment_links (id, reservationId, type, status, paidAt, amountCents) VALUES (90, 11, 'full', 'paid', '2026-11-30T19:00:00Z', 40000)").run(); // date-literal-ok — fixture day of the scenario, never compared with today
  const both = [
    { reservationId: 11, kind: 'deposit', paidDate: '2026-11-30' }, // date-literal-ok — fixture day of the scenario, never compared with today
    { reservationId: 11, kind: 'balance', paidDate: '2026-11-30' }, // date-literal-ok — fixture day of the scenario, never compared with today
  ];
  assert.deepEqual(place(both, NOV, bank), []);
  assert.deepEqual(place(both, DEC, bank).map((e) => [e.kind, e.paidDate]), [['deposit', '2026-12-01'], ['balance', '2026-12-01']]); // date-literal-ok — fixture day of the scenario, never compared with today
});

// specs/accounting/journal-on-bank-credit-day.md rule 7
test('rule 7 — a credit so late its month no longer reads the payment day: the entry keeps its payment day rather than leave every month', () => {
  const bank = new Database(':memory:');
  bank.exec(BANK_SQL);
  shimReadViews(bank);
  bank.prepare("INSERT INTO bank_transactions (id, settledAt) VALUES ('late', '2027-02-01T08:00:00.000Z')").run(); // date-literal-ok — fixture day of the scenario, never compared with today
  bank.prepare("INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey) VALUES ('late', 12, 'balance')").run();
  const entry = { reservationId: 12, kind: 'balance', paidDate: '2026-11-15' }; // date-literal-ok — fixture day of the scenario, never compared with today
  assert.ok(monthWindow({ month: 2, year: 2027 }).windowFrom > entry.paidDate);
  assert.deepEqual(place([entry], NOV, bank), [entry]);
  assert.deepEqual(place([entry], { month: 2, year: 2027 }, bank), []);
});

// specs/accounting/journal-on-bank-credit-day.md rule 10
test('8 — a session sold on the website: « Pièce » is the booking\'s live invoice number, empty once the invoice is cancelled', () => {
  const { saleId } = paidSession({ paidDate: '2026-12-03' }); // date-literal-ok — fixture day of the scenario, never compared with today
  db.prepare('INSERT INTO resource_bookings (id, invoiceNumber, qontoInvoiceId, invoiceCancelledAt) VALUES (4001, ?, ?, NULL)').run('F-2026-019', 'qonto-1');
  db.prepare("UPDATE standalone_sales SET originRef = 'resource-booking:4001' WHERE id = ?").run(saleId);
  assert.equal(mine(journalEntries(DEC, modelOf(db)), saleId)[0].piece, 'F-2026-019');
  // date-literal-ok — fixture day of the scenario, never compared with today
  const ownSale = list({ from: '2026-12-03', to: '2026-12-03' }).find((sale) => sale.key.startsWith(`standalone:${saleId}:`));
  assert.equal(ownSale.invoiceNumber, null, 'the sale the card reconciliation reads keeps its own (empty) number: only the journal shows the booking\'s');
  db.prepare("UPDATE resource_bookings SET invoiceCancelledAt = '2026-12-04 10:00:00' WHERE id = 4001").run(); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.equal(mine(journalEntries(DEC, modelOf(db)), saleId)[0].piece, '');
  db.prepare('UPDATE standalone_sales SET invoiceNumber = ? WHERE id = ?').run('F-OWN', saleId);
  assert.equal(mine(journalEntries(DEC, modelOf(db)), saleId)[0].piece, 'F-OWN', 'a number on the document itself wins');
});

// specs/accounting/journal-on-bank-credit-day.md rules 6, 7
test('the window: a month before November is read as it always was; later months look back 62 days, never before 2026-11-01', () => { // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(monthWindow({ month: 9, year: 2026 }), { from: '2026-09-01', nextMonth: '2026-10-01', windowFrom: '2026-09-01' }); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.equal(monthWindow(NOV).windowFrom, '2026-11-01'); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.equal(monthWindow({ month: 3, year: 2027 }).windowFrom, '2026-12-29'); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.equal(monthWindow({ month: 12, year: 2027 }).nextMonth, '2028-01-01'); // date-literal-ok — fixture day of the scenario, never compared with today
});

// specs/accounting/journal-on-bank-credit-day.md rules 1, 2, 7, 8
test('4, 8 — through the accounting model: the widened read finds a balance paid on 28/11, credited on 02/12, and its VAT is the one November would have booked', { skip: skipWithout(['accounting-export']) }, () => {
  const { create: createAccountingModel } = require('../plugins/accounting-export/accountingModel');
  const propertyId = Number(db.prepare("INSERT INTO properties (name) VALUES ('Gîte du test')").run().lastInsertRowid);
  const clientId = Number(db.prepare("INSERT INTO clients (firstName, lastName) VALUES ('Anna', 'Lima')").run().lastInsertRowid);
  const reservationId = Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, finalPrice, totalPrice,
    balanceAmount, balancePaid, balancePaidDate) VALUES (?, ?, '2026-12-20', '2026-12-22', 'direct', 300, 300, 300, 1, '2026-11-28')`).run(propertyId, clientId).lastInsertRowid); // date-literal-ok — fixture day of the scenario, never compared with today
  const model = createAccountingModel(db);
  const ofStay = (entries) => entries.filter((e) => e.reservationId === reservationId);
  const before = ofStay(journalEntries(NOV, model));
  assert.equal(before.length, 1, 'not reconciled yet, not a link: November, on its payment day');
  credit('tx-stay-balance', '2026-12-02T08:15:00.000Z'); // date-literal-ok — fixture day of the scenario, never compared with today
  db.prepare("INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents) VALUES ('tx-stay-balance', ?, 'balance', 30000)").run(reservationId);
  assert.deepEqual(ofStay(journalEntries(NOV, model)), []);
  const december = ofStay(journalEntries(DEC, model));
  assert.equal(december.length, 1);
  assert.equal(december[0].paidDate, '2026-12-02'); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(december[0].buckets, before[0].buckets, 'the VAT cut is the payment day\'s, unchanged by the move');
  assert.equal(december[0].encaissementTtc, before[0].encaissementTtc);
});
