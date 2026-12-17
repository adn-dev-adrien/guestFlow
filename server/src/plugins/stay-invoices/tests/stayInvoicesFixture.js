// Shared fixture of the stay-invoices suites: a direct stay, a fake issuer and the plugin built on them (specs/accounting/stay-invoices.md).
process.env.DB_PATH = ':memory:';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

require('../../../db/bootstrap').wirePorts();
const { paidPaymentsOf } = require('../../../domains/payments/utils/stayPaymentsRead');
const { refreshReadViews } = require('../../../db/readViews');
const { MIGRATIONS } = require('../migrations');
const { create: createModel } = require('../stayInvoicesModel');
const { createStayInvoicing, START } = require('../invoicing');
const { addDaysToIsoDate } = require('../../../shared/dateDays');

/** The day `n` days after the plugin's start date (negative: before it). */
const day = (n) => addDaysToIsoDate(START, n);
/** `YYYY-MM-DD` as the invoice notes write it: `DD/MM`. */
const fr = (iso) => `${iso.slice(8)}/${iso.slice(5, 7)}`;
const STAY_START = day(62);
const STAY_END = day(65);

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'schema.sql'), 'utf8');
const quiet = { log() {}, warn() {}, error() {} };

function setup({ platform = 'direct', client = { firstName: 'Camille', lastName: 'Test', email: 'camille@example.fr' }, mailAuto = false } = {}) {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  MIGRATIONS[0].up(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gîte Test')").run();
  db.prepare('INSERT INTO clients (id, firstName, lastName, email, street, postalCode, city) VALUES (1, ?, ?, ?, ?, ?, ?)')
    .run(client.firstName, client.lastName, client.email, client.street || '', client.postalCode || '', client.city || '');
  db.prepare(`INSERT INTO reservations (id, kind, propertyId, clientId, startDate, endDate, platform, reservationNumber, finalPrice, totalPrice, touristTaxTotal,
      depositAmount, balanceAmount, touristTaxAcompteContribTtc, touristTaxSoldeContribTtc)
    VALUES (10, 'reservation', 1, 1, ?, ?, ?, '202610002', 914, 914, 12, 274, 640, 4, 8)`).run(STAY_START, STAY_END, platform);
  const model = createModel(db);
  const issued = [];
  const cancelled = [];
  const mailed = [];
  let now = new Date(`${day(13)}T10:00:00Z`);
  const clock = { advance: (ms) => { now = new Date(now.getTime() + ms); } };
  const state = { transferState: 'pending', mailAuto };
  const calls = { attachToLedger: 0, attachToCredits: 0 };
  const issuer = {
    isReady: () => true,
    issue: async (request) => { issued.push(request); return { invoiceId: `Q${issued.length}`, number: `F-2026-00${issued.length}`, clientId: 'QC1' }; },
    cancel: async (invoiceId) => { cancelled.push(invoiceId); },
    invoicePdf: async () => ({ bytes: Buffer.from('%PDF') }),
    findCardBatch: async () => null,
  };
  const invoicing = createStayInvoicing({
    db,
    model,
    issuers: () => issuer,
    payments: () => ({
      paidPaymentsOf: (id, _db, options) => paidPaymentsOf(id, db, options),
      attachToCredits: async () => { calls.attachToCredits += 1; },
      attachToLedger: async () => { calls.attachToLedger += 1; state.transferState = 'attached'; },
      attachInvoice: async () => {},
      attachmentView: () => ({ state: 'pending', creditLabel: 'Mollie', parts: [] }),
      ledgerAttachmentView: () => ({ state: state.transferState, creditLabel: '', transfer: true, parts: [] }),
    }),
    setQontoClientId: (database, clientId, qontoClientId) => database.prepare('UPDATE clients SET qontoClientId = ? WHERE id = ?').run(qontoClientId, clientId),
    refunds: () => [],
    mailAuto: () => state.mailAuto,
    sendMail: async (rowId) => { mailed.push(rowId); return { sent: true }; },
    now: () => now,
    logger: quiet,
  });
  return {
    db, model, invoicing, issuer, issued, cancelled, mailed, calls, state, clock,
  };
}

const payDeposit = (db, date = day(1)) => db.prepare('UPDATE reservations SET depositPaid = 1, depositPaidDate = ? WHERE id = 10').run(date);
const payBalance = (db, date = day(40)) => db.prepare('UPDATE reservations SET balancePaid = 1, balancePaidDate = ? WHERE id = 10').run(date);
const total = (request) => request.items.reduce((sum, item) => sum + item.amountCents, 0);

module.exports = {
  setup, payDeposit, payBalance, total, START, quiet, paidPaymentsOf, day, fr, STAY_START, STAY_END,
};
