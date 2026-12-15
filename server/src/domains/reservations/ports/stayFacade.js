/**
 * StayFacade — what the lower parts of the reservations domain (the quote and sale helpers, the extra-sales model) call of the
 * facades built above them: the reservations model (`models/reservationsModel.js`) and the update controller
 * (`controllers/reservationsController.js`). Going through it keeps those lower parts from importing the facades that import them.
 *
 *   getRow, getByIdWithDetails, getPropertyCapacity, extrasCarvedOut, addHistoryEntry, settleMidStayNote,
 *   buildArrivalComplementDetail, installmentRestLinesOf, resolveArrivalExtrasBaseline, peekArrivalExtrasBaseline
 *       `models/reservationsModel.js`, on the application database
 *   getRowIn, releaseStayBucketIn, releaseComplementBucketIn, captureArrivalExtrasBaselineIn, addHistoryEntryIn
 *       the same model built on the database given as first argument (the application database gets the default model)
 *   performUpdate
 *       `controllers/reservationsController.js`
 * `db/bootstrap.js` (a composition root) wires it, lazily; an unwired port throws `RESERVATIONS_STAY_FACADE_PORT_UNWIRED`.
 * Each function delegates with the arguments and the return value of the function it names.
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('RESERVATIONS_STAY_FACADE_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  getRow: (...args) => wired().getRow(...args),
  getByIdWithDetails: (...args) => wired().getByIdWithDetails(...args),
  getPropertyCapacity: (...args) => wired().getPropertyCapacity(...args),
  extrasCarvedOut: (...args) => wired().extrasCarvedOut(...args),
  addHistoryEntry: (...args) => wired().addHistoryEntry(...args),
  settleMidStayNote: (...args) => wired().settleMidStayNote(...args),
  buildArrivalComplementDetail: (...args) => wired().buildArrivalComplementDetail(...args),
  installmentRestLinesOf: (...args) => wired().installmentRestLinesOf(...args),
  resolveArrivalExtrasBaseline: (...args) => wired().resolveArrivalExtrasBaseline(...args),
  peekArrivalExtrasBaseline: (...args) => wired().peekArrivalExtrasBaseline(...args),
  getRowIn: (...args) => wired().getRowIn(...args),
  releaseComplementBucketIn: (...args) => wired().releaseComplementBucketIn(...args),
  captureArrivalExtrasBaselineIn: (...args) => wired().captureArrivalExtrasBaselineIn(...args),
  addHistoryEntryIn: (...args) => wired().addHistoryEntryIn(...args),
  releaseStayBucketIn: (...args) => wired().releaseStayBucketIn(...args),
  performUpdate: (...args) => wired().performUpdate(...args),
};
