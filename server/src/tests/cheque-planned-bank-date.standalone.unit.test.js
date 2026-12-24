// specs/payments/cheque-planned-bank-date.md rules 26-29 — a cheque taken on a sale outside a stay.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const { db, connect } = require('./chequePlannedBankDateFixture');
const standaloneSale = require('../domains/payments/utils/standaloneSale');
const sales = require('../domains/payments/models/standaloneSalesModel');
const pendingCheques = require('../domains/finance/models/pendingChequesModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const { frDate } = require('../domains/pricing/utils/paymentTenders');
const today = todayIso();
const option = Number(db.prepare("INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES ('Séance', 50, 'per_stay', 1, 'catering')").run().lastInsertRowid);
sales.setExternalRate('catering', 20);

// specs/payments/cheque-planned-bank-date.md rules 26, 27
test('rules 26, 27 — the cheque carries its planned date and waits under its own key until the bank credits it', () => {
  connect();
  const planned = addDaysToIsoDate(today, 10);
  const { document } = standaloneSale.sell({ lines: [{ articleRef: `option:${option}`, quantity: 1 }], customer: { email: 'client@exemple.fr' } });
  const saleId = document.document.id;
  const missing = standaloneSale.takePayment(saleId, { tenders: [{ method: 'cheque', amountCents: 5000 }], paidAt: today });
  assert.equal(missing.status, 400);
  const taken = standaloneSale.takePayment(saleId, { tenders: [{ method: 'cheque', amountCents: 5000, plannedBankDate: planned }], paidAt: today });
  const [cheque] = pendingCheques.pending(db);
  assert.equal(cheque.ledgerKey, `sale:standalone:${saleId}:cheque-${taken.paymentId}`);
  assert.equal(cheque.plannedBankDate, planned);
  assert.equal(cheque.amountCents, 5000);
});

const { journalEntries, buildStandaloneEntry } = require('../domains/finance/utils/accounting/accountingOutput');
const { list } = require('../domains/payments/utils/standaloneSales');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const { entryToStructured } = optionalPlugin(() => require('../plugins/accounting-export/accountingExport'));
const BOOKS = { skip: skipWithout(['accounting-export']) };

const drink = Number(db.prepare("INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES ('Bière', 6.67, 'per_stay', 1, 'drinks')").run().lastInsertRowid);
sales.setExternalRate('drinks', 5.5);

// A sale of two VAT rates paid by two methods on `today`: the second one `method`.
function mixedSale(method, planned) {
  const { document } = standaloneSale.sell({ lines: [{ articleRef: `option:${option}`, quantity: 1 }, { articleRef: `option:${drink}`, quantity: 1 }], customer: { email: 'client@exemple.fr' } });
  const saleId = document.document.id;
  const total = document.totals.totalCents;
  const taken = standaloneSale.takePayment(saleId, {
    tenders: [{ method: 'card', amountCents: total - 3333 }, { method, amountCents: 3333, ...(planned ? { plannedBankDate: planned } : {}) }], paidAt: today,
  });
  return { saleId, paymentId: taken.paymentId, total };
}

const model = () => ({
  bankDatabase: () => db,
  encaissementsByMonth: () => [],
  standaloneSalesByMonth: ({ month, year, windowFrom }) => {
    const from = windowFrom || `${year}-${String(month).padStart(2, '0')}-01`;
    return list({ from, to: `${year}-${String(month).padStart(2, '0')}-31`, datedCheques: Boolean(windowFrom) }).filter((sale) => sale.booksCents > 0).map(buildStandaloneEntry);
  },
});
const monthOf = (day) => ({ month: Number(day.slice(5, 7)), year: Number(day.slice(0, 4)) });
const netByAccount = (saleId, days) => {
  const net = {};
  const seen = new Set();
  for (const day of days) {
    const params = monthOf(day);
    if (seen.has(`${params.year}-${params.month}`)) continue;
    seen.add(`${params.year}-${params.month}`);
    for (const e of journalEntries(params, model()).filter((x) => String(x.standaloneKey).startsWith(`standalone:${saleId}:`))) {
      const structured = entryToStructured(e);
      assert.ok(structured.balanced, JSON.stringify(structured.lines));
      for (const l of structured.lines) net[l.compte] = Math.round((net[l.compte] || 0) * 100 + (Number(l.debit || 0) - Number(l.credit || 0)) * 100) / 100;
    }
  }
  return net;
};
const creditSale = (saleId, paymentId, day) => {
  db.prepare("INSERT INTO bank_transactions (id, settledAt, operationType) VALUES (?, ?, 'cheque')").run(`tx-sale-${paymentId}`, `${day}T08:00:00.000Z`);
  db.prepare('INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents) VALUES (?, 0, ?, 3333)')
    .run(`tx-sale-${paymentId}`, `sale:standalone:${saleId}:cheque-${paymentId}`);
};

// specs/payments/cheque-planned-bank-date.md rule 28
test('rule 28 — the sale day is cut in two entries that add up to the uncut day, to the cent, per account and VAT rate', BOOKS, () => {
  connect();
  const credit = addDaysToIsoDate(today, 40);
  const uncut = mixedSale('transfer');
  const cut = mixedSale('cheque', addDaysToIsoDate(today, 3));
  const whole = netByAccount(uncut.saleId, [today]);
  const awaiting = netByAccount(cut.saleId, [today]);
  assert.notDeepEqual(awaiting, whole, 'the cheque is left out while awaited');
  creditSale(cut.saleId, cut.paymentId, credit);
  assert.deepEqual(netByAccount(cut.saleId, [today, credit]), whole);
});

// specs/payments/cheque-planned-bank-date.md rule 29
test('rule 29 — a payment whose cheque the bank credited can no longer be corrected', () => {
  connect();
  const planned = addDaysToIsoDate(today, 3);
  const sale = mixedSale('cheque', planned);
  const amend = () => standaloneSale.amendPayment(sale.saleId, sale.paymentId, {
    tenders: [{ method: 'card', amountCents: sale.total }], paidAt: today,
  });
  creditSale(sale.saleId, sale.paymentId, addDaysToIsoDate(today, 4));
  const refused = amend();
  assert.deepEqual([refused.status, refused.body.code], [409, 'PAYMENT_RECONCILED']);
  db.prepare('DELETE FROM bank_reconciliation_lines WHERE transactionId = ?').run(`tx-sale-${sale.paymentId}`);
  assert.equal(amend().status, 200);
});

// specs/payments/cheque-planned-bank-date.md rule 23
test('rule 23 — correcting a sale payment keeps an older cheque without a date; a new cheque line asks for one', () => {
  const sale = mixedSale('transfer');
  const amend = (paymentId, tenders) => standaloneSale.amendPayment(sale.saleId, paymentId, { tenders, paidAt: today });
  const payments = () => standaloneSale.paymentsOf(sale.saleId);
  const refused = amend(sale.paymentId, [{ method: 'cheque', amountCents: sale.total }]);
  assert.equal(refused.body.code, 'TENDERS_INVALID');
  db.prepare('UPDATE standalone_sale_payments SET tendersJson = ? WHERE id = ?').run(JSON.stringify([{ method: 'cheque', amountCents: sale.total, internal: false }]), sale.paymentId);
  const [old] = payments();
  assert.equal(amend(old.id, [{ method: 'cheque', amountCents: sale.total }]).status, 200);
  assert.equal(payments()[0].tenders[0].plannedBankDate, undefined);
});

// specs/payments/cheque-planned-bank-date.md rule 10
test('rule 10 — a sale payment\'s planned date corrected: the history says the old and the new day', () => {
  const first = addDaysToIsoDate(today, 3);
  const second = addDaysToIsoDate(today, 30);
  const sale = mixedSale('cheque', first);
  const amended = standaloneSale.amendPayment(sale.saleId, sale.paymentId, {
    tenders: [{ method: 'cheque', amountCents: sale.total, plannedBankDate: second }], paidAt: today,
  });
  assert.equal(amended.status, 200, JSON.stringify(amended.body));
  const words = db.prepare('SELECT * FROM standalone_sale_history WHERE saleId = ?').all(sale.saleId).map((r) => JSON.stringify(r)).join(' ');
  assert.ok(words.includes(frDate(first)) && words.includes(frDate(second)), words);
});

// specs/payments/cheque-planned-bank-date.md rule 16
test('rule 16 — a sale\'s cheque credited before the day it was received is booked on that day, once', () => {
  connect();
  const sale = mixedSale('cheque', today);
  const early = addDaysToIsoDate(today, -30);
  creditSale(sale.saleId, sale.paymentId, early);
  const chequesIn = (day) => journalEntries(monthOf(day), model()).filter((e) => e.cheque && e.cheque.ledgerKey.endsWith(`cheque-${sale.paymentId}`));
  assert.deepEqual(chequesIn(today).map((e) => e.paidDate), [today]);
  if (early.slice(0, 7) !== today.slice(0, 7)) assert.deepEqual(chequesIn(early), []);
  assert.equal(pendingCheques.list(db).find((c) => c.paymentId === sale.paymentId).creditDay, today);
});
