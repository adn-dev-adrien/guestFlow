// Shared fixture of the cheque suites that drive the two SAS and the accounting download (specs/payments/cheque-planned-bank-date.md
// rules 10 and 23). The caller sets DB_PATH before requiring it.
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['accounting-export', 'sas'])) return;
const {
  db, NO_ACOMPTE, TODAY, forced, fiche,
} = require('./moneyLedgerFixture');
require('../plugins/sdk/registry').configure({ isActive: () => true, allows: () => true });
const sas = require('../plugins/sas/controller');
const settlements = require('../domains/payments/models/paymentSettlementsModel');
const createAccountingModel = require('../plugins/accounting-export/accountingModel').create;
const { storeLastCsvExport } = require('../plugins/accounting-export/settings');
const { journalEntries } = require('../domains/finance/utils/accounting/accountingOutput');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

db.exec(`
  CREATE TABLE IF NOT EXISTS plugin_settings (plugin_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL DEFAULT '', PRIMARY KEY (plugin_id, key));
  CREATE TABLE IF NOT EXISTS bank_transactions (id TEXT PRIMARY KEY, settledAt TEXT, operationType TEXT, label TEXT, reference TEXT);
  CREATE TABLE IF NOT EXISTS bank_reconciliation_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, transactionId TEXT NOT NULL, reservationId INTEGER NOT NULL, ledgerKey TEXT NOT NULL,
    amountCents INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE TABLE IF NOT EXISTS bank_reconciliation_sale_payments (transactionId TEXT NOT NULL, salePaymentId INTEGER NOT NULL, amountCents INTEGER NOT NULL DEFAULT 0, createdAt TEXT);
`);
db.prepare("INSERT INTO options (title, priceType, price, autoOptionType) VALUES ('Ménage de fin de séjour', 'per_stay', 20, 'cleaning')").run();

const planned = addDaysToIsoDate(TODAY, 20);
const cheque = { plannedBankDate: planned };
const MONTH = TODAY.slice(0, 7);

const answer = (handler, id, { body = {}, query = {}, role = 'admin' } = {}) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  handler({ params: { id: String(id) }, body, query, user: { id: 1, role } }, res);
  return res;
};
const arrive = (id, body, role) => answer(sas.commitArrival, id, { body, role });
const arrivalTotalCents = (id) => Math.round(answer(sas.previewArrival, id).body.totalAtArrival * 100);
const depart = (id, body, role) => answer(sas.commitDeparture, id, { body: { storedLines: [], ...body }, role });
const opened = (id, mode, role) => answer(sas.getSas, id, { query: { mode }, role }).body;

// A stay arriving today with its solde due and 30,00 € of arrival complement.
function arrivingToday() {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(30)] });
  db.prepare("UPDATE reservations SET startDate = ?, endDate = date(?, '+2 day') WHERE id = ?").run(TODAY, TODAY, stay.id);
  return stay.id;
}
const row = (id) => db.prepare(`SELECT balancePaid, balancePaidDate, complementPaid, complementPaidCash, complementPaidDate, complementAmount,
  endOfStayComplementPaid, endOfStayComplementAmount FROM reservations WHERE id = ?`).get(id);
const stored = (id) => settlements.listFor(id).map((s) => [s.targetKind, s.dueCents, s.tenders.map((t) => [t.method, t.amountCents, t.plannedBankDate])]);
const chequeCents = (id) => settlements.listFor(id).filter((s) => s.tenders[0].method === 'cheque').map((s) => [s.parts.map((p) => p.kind).join('+'), s.dueCents]);
const state = (id) => [row(id), stored(id)];

const entriesOf = (month) => journalEntries({ month: Number(month.slice(5)), year: Number(month.slice(0, 4)) }, createAccountingModel(db));
const download = (month = MONTH, at = new Date()) => storeLastCsvExport(db, month, at, entriesOf(month));

function reconcile(reservationId, ledgerKey) {
  const transactionId = `tx-${reservationId}-${ledgerKey}`;
  db.prepare('INSERT INTO bank_transactions (id, settledAt) VALUES (?, ?)').run(transactionId, `${TODAY}T08:00:00.000Z`);
  db.prepare('INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents) VALUES (?, ?, ?, 0)').run(transactionId, reservationId, ledgerKey);
}

const forgetDownloads = () => db.prepare("DELETE FROM plugin_settings WHERE plugin_id = 'accounting-export'").run();

module.exports = {
  db, TODAY, MONTH, planned, cheque, settlements, arrive, arrivalTotalCents, depart, opened, arrivingToday, row, stored, chequeCents, state, entriesOf, download, reconcile, forgetDownloads,
};
