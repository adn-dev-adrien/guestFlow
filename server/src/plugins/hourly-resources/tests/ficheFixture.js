// Shared fixture of the outside-booking fiche page suites (specs/resources/outside-booking-fiche-page.md §7): the visit fixture's database and clock, the plugin's booking controller (what every
// booking payload goes through), the fiche model and the visit controller wired the way the plugin's `index.js` wires them. Not a test file.
const f = require('./visitFixture');
const { createController } = require('../controller');
const { createFicheModel } = require('../ficheModel');
const { createLineMarksModel } = require('../lineMarksModel');
const { createVisitController } = require('../visitController');
const suggestedArticles = require('../../../domains/emails/utils/suggestedArticles');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');

const marks = createLineMarksModel(f.db);
const fiche = createFicheModel({
  db: f.db, visits: () => f.visits, marks: () => marks, bookings: () => f.bookings,
});
const hourly = createController({ bookings: () => f.bookings, now: f.now });
const page = createVisitController({
  bookings: () => f.bookings, visits: () => f.visits, invoicing: () => f.invoicing, fiche: () => fiche, bookingPayload: (booking, req) => hourly.bookingPayload(booking, req),
});

const reply = () => ({
  code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; },
});

/** One handler of the visit controller (`page`) as `user`: `{ code, body }`. */
async function callPage(handler, { id, paymentId, body = {}, user = f.ADMIN }) {
  const res = reply();
  await page[handler]({ params: { id: String(id), paymentId: paymentId == null ? undefined : String(paymentId) }, body, query: {}, user }, res);
  return res;
}

/** One handler of the plugin's booking controller as `user`. */
function callHourly(handler, { id, query = {}, body = {}, user = f.ADMIN }) {
  const res = reply();
  hourly[handler]({ params: { id: String(id) }, query, body, user }, res);
  return res;
}

/** The bath's « Options proposées »: the two drinks, in that order. */
const proposeDrinks = (resourceId) => suggestedArticles.save('resource', String(resourceId), [`option:${f.beer}`, `option:${f.lemonade}`]);

/** A walk-in on a bath of its own whose « Options proposées » are the two drinks (one slot per resource: each test books its own). → the booking id. */
function bookWithDrinks(extra = {}) {
  const resourceId = f.newResource();
  proposeDrinks(resourceId);
  return f.book({ resourceId, ...extra });
}

/** What the online-payment plugin declares while it follows the bank (payment-row-status rule 9): the suites whose badges rest on a reconciliation call it once. */
function watchBank() {
  registry.configure({ isActive: () => true, allows: () => true });
  createContext('online-payment', { db: null }).ledgerBankStates(() => null, { watches: () => true });
}

// The rows of a ledger that carry a payment (payment-row-status rule 1): one per payment received.
const paidRows = (ledger) => ledger.rows.filter((row) => row.paymentId != null);

module.exports = {
  ...f, watchBank, paidRows, fiche, hourly, page, callPage, callHourly, proposeDrinks, bookWithDrinks, reply,
};
