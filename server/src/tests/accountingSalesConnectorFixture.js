/**
 * Shared fixture of the accounting sales connector suites (specs/accounting/accounting-sales-connector.md §7). Not a test file.
 *
 * The VAT golden database (`vatRegimeGoldenFixture`) with the online-payment plugin's tables and the accounting-export plugin registered on it, so the
 * real journal provider (`salesOfMonth`) answers; and the helpers that read a month the way the route does.
 */

const { buildVatGoldenDb } = require('./vatRegimeGoldenFixture');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { applyPluginSchema, optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const paymentLinks = require('../domains/payments/models/paymentLinksModel');
const installmentsModel = require('../domains/payments/models/installmentsModel');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');
const { parseGroup } = require('../domains/reservations/utils/arrivalPaymentGroup');

/** The readings the receipts of a stay are built from, bound to `db` (as `connectorRoutes` does for the route). */
const coreOf = (db) => ({
  buildLedger, parseGroup, todayIso: () => '2027-10-20', // date-literal-ok — the golden database's frozen day
  listLinks: (id) => paymentLinks.listForStay(id),
  listInstallments: (id) => installmentsModel.buildModel(db).listFor(id),
});

const SETTINGS = { get: () => '' };

/** The real journal provider of the accounting-export plugin, registered on `db`. */
function registerJournal(db) {
  registry.reset();
  optionalPlugin(() => require('../plugins/accounting-export')).register(createContext('accounting-export', { db }));
  return registry.get('accounting-export').accountingJournal;
}

/** The golden database, ready for the sales connector: `{ db, provider, read(month), bodyOf(month) }`. */
function goldenSalesDb() {
  if (skipWithout(['online-payment', 'accounting-export'])) throw new Error('the sales connector fixture needs online-payment and accounting-export');
  const db = buildVatGoldenDb();
  applyPluginSchema(db, 'online-payment');
  const provider = registerJournal(db);
  const { createSalesExportReader } = optionalPlugin(() => require('../plugins/online-payment/reconciliation/salesExportReader'));
  const { buildSalesExport } = optionalPlugin(() => require('../plugins/online-payment/reconciliation/salesExport'));
  const reader = () => createSalesExportReader({ db, settings: SETTINGS, core: coreOf(db), journal: () => provider });
  const read = (month) => reader().read(month);
  const bodyOf = (month, log = () => {}) => {
    const found = read(month);
    return buildSalesExport({ month, entries: found.entries, log });
  };
  return { db, provider, read, bodyOf, reader };
}

/** Every month of 2026 to 2028, `YYYY-MM`: the golden journal sits in 2027, the months around it must answer empty. */
function goldenMonths() {
  const months = [];
  for (let year = 2026; year <= 2028; year += 1) for (let month = 1; month <= 12; month += 1) months.push(`${year}-${String(month).padStart(2, '0')}`);
  return months;
}

const MOLLIE_PAYMENT_ID = 'tr_WDqYK6vllg';
const PAID_DAY = '2027-09-18'; // date-literal-ok — the day the added stay's balance was paid, in the golden September

/**
 * A direct stay at La Granja, its balance paid on the 18th of the golden September and taken by Mollie (the payment `tr_WDqYK6vllg`): September
 * then holds a platform-paid stay with its commission (102, Airbnb) and a direct one. Added in the suite's own process: the replay baseline is another file.
 */
function addMolliePaidDirectStay(db) {
  const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
  const { buildReservationEngineInput } = require('../domains/reservations/utils/reservationEngineInput');
  const id = 110;
  db.prepare(`INSERT INTO reservations (id, kind, propertyId, clientId, createdAt, finalPrice, checkInTime, checkOutTime, platform, adults, children, babies,
      doubleBeds, singleBeds, startDate, endDate, reservationNumber)
    VALUES (?, 'reservation', 1, 1, '2027-08-02 10:00:00', 1, '16:00', '10:00', 'direct', 2, 0, 0, 1, 0, '2027-09-24', '2027-09-27', 'GF-2027-110')`).run(id); // date-literal-ok — golden stays are in 2027
  const quote = calculateReservationQuote(buildReservationEngineInput(db, db.prepare('SELECT * FROM reservations WHERE id = ?').get(id)));
  db.prepare(`UPDATE reservations SET totalPrice = ?, finalPrice = ?, depositAmount = 0, balanceAmount = ?, balanceDueDate = ?, touristTaxRate = ?, touristTaxTotal = ?,
      balancePaid = 1, balancePaidDate = ? WHERE id = ?`).run(quote.totalPrice, quote.finalPrice, quote.finalPrice + quote.touristTaxTotal, PAID_DAY, quote.touristTaxRate, quote.touristTaxTotal, PAID_DAY, id);
  db.prepare(`INSERT INTO mollie_payment_splits (sourceType, sourceKey, reservationId, ledgerKey, grossCents, immediateCents, reserveCents, ratePercent, holdDays, paidAt, molliePaymentId, createdAt)
    VALUES ('manual', ?, ?, 'balance', ?, ?, 0, 0, 1, ?, ?, ?)`)
    .run(MOLLIE_PAYMENT_ID, id, Math.round((quote.finalPrice + quote.touristTaxTotal) * 100), Math.round((quote.finalPrice + quote.touristTaxTotal) * 100), `${PAID_DAY}T10:00:00.000Z`, MOLLIE_PAYMENT_ID, `${PAID_DAY}T10:00:00.000Z`);
  return { id, molliePaymentId: MOLLIE_PAYMENT_ID };
}

module.exports = { coreOf, addMolliePaidDirectStay, MOLLIE_PAYMENT_ID, registerJournal, goldenSalesDb, goldenMonths, SETTINGS };
