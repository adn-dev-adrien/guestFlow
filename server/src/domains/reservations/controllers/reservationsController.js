/**
 * Reservations controller — orchestrates each endpoint: parse input → finance validation → pricing
 * engine → occupancy/capacity checks → model writes → response shaping. Holds the flow that used to
 * live inline in routes/reservations.js; all SQL is in reservationsModel, all rules in utils.
 *
 * Façade (specs/tech/architecture-boundaries.md rule 9): the endpoints live in the `reservations*Controller.js` files of
 * this folder, by concern; this module re-exports them under their historical names.
 */
const { suggestBeds, platformCommission, previewMidStayNote, list, search, occupiedDates, getById, getHistory } = require('./reservationsReadController');
const { calculatePrice } = require('./reservationsQuoteController');
const { create, performCreate } = require('./reservationsCreateController');
const { update, performUpdate, staleFicheRefusal, ledgerAmountRefusal } = require('./reservationsUpdateController');
const { updatePayment, paymentMarkRefusal } = require('./reservationsPaymentController');
const { settleArrivalPayment, paymentPatchChanges } = require('./reservationsArrivalPaymentController');
const { remove, restoreSuperseded, setAsideAsDuplicate } = require('./reservationsLifecycleController');
const { refuseSessionConflict, refuseLockedSessionMove } = require('./reservationsSupport');
const { complementLeftOf, storedOverpayment } = require('./reservationsOverpayment');

module.exports = {
  suggestBeds, platformCommission, previewMidStayNote, list, search, occupiedDates, getById, getHistory, calculatePrice,
  create, performCreate, update, performUpdate, updatePayment, settleArrivalPayment, remove, restoreSuperseded, setAsideAsDuplicate,
};

// Test surface: the guard of a payment mark, exercised without an HTTP round-trip.
module.exports.__test = { refuseSessionConflict, refuseLockedSessionMove, paymentMarkRefusal, staleFicheRefusal, complementLeftOf, paymentPatchChanges, ledgerAmountRefusal };
module.exports.storedOverpayment = storedOverpayment;
