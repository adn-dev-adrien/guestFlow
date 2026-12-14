// Shared fixture of the bank reconciliation suites: the app's own database (temp file, full schema), the
// real core ledger and the real payment mark, the plugin's tables. No Qonto call anywhere.
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DB_PATH = process.env.DB_PATH || path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-reco-')), 'reco.db');
const silent = console.log;
console.log = () => {};
const db = require('../../../database');
console.log = silent;

const { up, upV2, upV3, upV5, upV8 } = require('../reconciliation/schema');
const { setAcquiringSinceForTests } = require('../reconciliation/qontoAcquiring');
const { FAR_YEAR } = require('../../../tests/farYearFixture');
const { createSplitsModel } = require('../reconciliation/molliePaymentSplits');
const { createSettlementsModel } = require('../reconciliation/mollieSettlements');
const { createBankTransactionsModel } = require('../reconciliation/bankTransactionsModel');
const { createReconciliationModel } = require('../reconciliation/reconciliationModel');
const { createFicheWriter } = require('../reconciliation/ficheWriter');
const { createReconciliationController } = require('../reconciliation/controller');
const { buildLedger } = require('../../../domains/reservations/utils/reservationLedger');
const { parseGroup } = require('../../../domains/reservations/utils/arrivalPaymentGroup');
const { platformDisplay } = require('../../../domains/calendar/utils/platformDisplay');
const { applyPaymentMark, computePlatformCommission, takeBackRefusal } = require('../../../domains/reservations/utils/reservationPaymentMark');
const reservations = require('../../../domains/reservations/models/reservationsModel');
const paymentLinks = require('../../../domains/payments/models/paymentLinksModel');
const { todayIso } = require('../../../shared/localDate');
const { addDaysToIsoDate } = require('../../../domains/devis/utils/devisHelpers');

// The Mollie suites pay their links on the real day: until the qonto-online-payouts suite moves it back, Qonto acquires nothing here.
setAcquiringSinceForTests(`${FAR_YEAR}-01-01`);

up(db);
upV2(db);
upV3(db);
upV5(db);
upV8(db);
db.prepare("INSERT OR IGNORE INTO properties (id, name) VALUES (1, 'Gîte')").run();
db.prepare("INSERT OR IGNORE INTO clients (id, firstName, lastName, email) VALUES (1, 'Jean', 'Dupont', 'jean@x.fr')").run();
db.prepare("INSERT OR IGNORE INTO clients (id, firstName, lastName, email) VALUES (2, 'Lucia', 'Rossi', 'lucia@x.fr')").run();

db.prepare("INSERT OR IGNORE INTO platforms (name) VALUES ('Booking')").run();
db.prepare("UPDATE platforms SET commissionPercent = 16.44 WHERE name = 'Booking'").run();

const USER = { id: 1, role: 'admin' };
// Every date of these suites hangs on the real day (specs/tech/server-test-isolation.md rule 6): the controller's
// injected « today » and the payment mark's date window (rule 13 of reservations-backend-mvc) read the same one.
const TODAY = todayIso();
/** `YYYY-MM-DD`, `days` after TODAY. */
const dayAt = (days) => addDaysToIsoDate(TODAY, days);
/** `jj/mm` of `iso`, as the reconciliation labels print a day. */
const frShort = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

let nextId = 100;
function addReservation(over = {}) {
  const id = over.id || (nextId += 1);
  const row = {
    id, kind: 'reservation', propertyId: 1, clientId: 1, startDate: dayAt(-21), endDate: dayAt(-19), adults: 2, platform: 'direct',
    finalPrice: 700, depositAmount: 0, balanceAmount: 700, depositDueDate: null, balanceDueDate: dayAt(9), ...over,
  };
  const cols = Object.keys(row);
  db.prepare(`INSERT INTO reservations (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => row[c]));
  return id;
}

function credit(id, cents, over = {}) {
  return {
    id, amountCents: cents, currency: 'EUR', settledAt: `${dayAt(-11)}T08:00:00.000Z`, emittedAt: `${dayAt(-11)}T07:00:00.000Z`,
    updatedAt: `${dayAt(-11)}T08:00:00.000Z`, operationType: 'income', label: 'ACME', counterpartyName: 'ACME', reference: '', note: '', ...over,
  };
}

function build({ connected = true, qontoConfigured = true, startDate = dayAt(-22), mark = applyPaymentMark, withQonto, read, mollie = null, mollieStatements = null, withSplits = true, settings: extraSettings = {} } = {}) {
  const store = new Map([['reconciliationBankAccountId', 'acc-1'], ['reconciliationStartDate', startDate], ...Object.entries(extraSettings)]);
  const settings = { get: (k) => store.get(k) || '', set: (k, v) => store.set(k, v) };
  const transactions = createBankTransactionsModel(db);
  const model = createReconciliationModel(db);
  const writer = createFicheWriter({ model, applyPaymentMark: mark, computePlatformCommission, reservations, installments: require('../../../domains/payments/models/installmentsModel').buildModel(db), takeBackRefusal });
  const calls = { qonto: 0, read: 0 };
  const controller = createReconciliationController({
    db, settings, transactions, model, writer, mollie, mollieStatements,
    splits: withSplits ? createSplitsModel(db) : null, mollieSettlements: createSettlementsModel(db),
    read: read || (async () => { calls.read += 1; return { ok: true }; }),
    connected: () => connected,
    qontoConfigured: typeof qontoConfigured === 'function' ? qontoConfigured : () => qontoConfigured,
    withQonto: withQonto || (async () => { calls.qonto += 1; throw new Error('no Qonto call expected'); }),
    core: {
      buildLedger, parseGroup, platformDisplay, todayIso: () => TODAY,
      listLinks: (id) => paymentLinks.listForStay(id),
    },
  });
  // The payments the fixture holds were seen paid (`reservation.paid`) before the pass: their splits exist (rule 1). A suite
  // that pays a link AFTER `build` syncs again, as the event would.
  controller.syncSplits();
  return { controller, transactions, model, settings, store, calls };
}

function reset() {
  ['bank_reconciliation_lines', 'bank_reconciliation_fiche_writes', 'bank_reconciliation_discards', 'bank_transactions_outside', 'bank_transactions',
    'mollie_payment_splits', 'mollie_settlements', 'mollie_settlement_payments', 'mollie_balance_transactions', 'mollie_settlement_failures']
    .forEach((t) => db.prepare(`DELETE FROM ${t}`).run());
  db.prepare('DELETE FROM reservation_history').run();
  db.prepare('DELETE FROM payment_links WHERE reservationId >= 100').run();
  db.prepare('DELETE FROM reservations WHERE id >= 100').run();
}

const row = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);

module.exports = { db, USER, TODAY, dayAt, frShort, addReservation, credit, build, reset, row };
