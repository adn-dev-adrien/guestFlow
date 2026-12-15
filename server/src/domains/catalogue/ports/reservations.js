/**
 * Reservations — what the catalogue asks of the stays, owned by the reservations domain (above the catalogue). `db/bootstrap.js`
 * (a composition root) wires each function, the one of the same name in the reservations domain.
 *
 *   toReceptionPropertyList(properties)   `reservations/utils/receptionView.js`
 *   strictestMinNights(db, arrival, ids)  `reservations/utils/strictestMinNights.js`
 *   dropInsurance(db, rows)               `reservations/utils/insuranceOffer.js`
 *   hasLineId(...)                        `reservations/utils/lineRowTarget.js`
 *   lockedResourceLines(db, bookingId)    `reservations/models/bookingLinesModel.js` (`getPricingSnapshot(bookingId).lockedResourceLines`)
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('CATALOGUE_RESERVATIONS_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  toReceptionPropertyList: (properties) => wired().toReceptionPropertyList(properties),
  strictestMinNights: (db, arrival, ids) => wired().strictestMinNights(db, arrival, ids),
  dropInsurance: (db, rows) => wired().dropInsurance(db, rows),
  hasLineId: (...args) => wired().hasLineId(...args),
  lockedResourceLines: (db, bookingId) => wired().lockedResourceLines(db, bookingId),
};
