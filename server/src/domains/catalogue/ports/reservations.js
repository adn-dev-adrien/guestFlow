/**
 * Reservations — what the catalogue asks of the stays, owned by the reservations domain (above the catalogue). `db/bootstrap.js`
 * (a composition root) wires each function, the one of the same name in the reservations domain.
 *
 *   toReceptionPropertyList(properties)   `reservations/utils/receptionView.js`
 *   strictestMinNights(db, arrival, ids)  `reservations/utils/strictestMinNights.js`
 *   dropInsurance(db, rows)               `reservations/utils/insuranceOffer.js`
 *   lockedResourceLines(db, bookingId)    `reservations/models/bookingLinesModel.js` (`getPricingSnapshot(bookingId).lockedResourceLines`)
 *
 * What the catalogue reads of the stays' tables (specs/tech/owner-read-views.md, rule 6), all in `reservations/models/catalogueStayReadsModel.js`:
 *   findBabyBedsOfStay(db, id) / isUnpaidReservation(db, id) / isStoredReservationBeforeArrival(db, id, startDate) / findOptionLineOfStay(db, id, optionId) / listClientIdsOfProperty(db, propertyId)
 *   listStoredResourceLines(db, bookingId) / listSessionsOfStaysUsingResource(db, resourceId) / listStoredSessionsOfStay(db, reservationId, resourceId)
 *   listStaysUsingResource(db, resourceId) / listCotsHeldRows(db, args) / listResourceHeldRows(db, args)
 * and `prepareBreakfastReads(db)` (`reservations/models/breakfastStayReadsModel.js`): the two prepared breakfast statements.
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
  lockedResourceLines: (db, bookingId) => wired().lockedResourceLines(db, bookingId),
  findBabyBedsOfStay: (db, id) => wired().findBabyBedsOfStay(db, id),
  findOptionLineOfStay: (db, id, optionId) => wired().findOptionLineOfStay(db, id, optionId),
  isUnpaidReservation: (db, bookingId) => wired().isUnpaidReservation(db, bookingId),
  isStoredReservationBeforeArrival: (db, bookingId, startDate) => wired().isStoredReservationBeforeArrival(db, bookingId, startDate),
  listClientIdsOfProperty: (db, propertyId) => wired().listClientIdsOfProperty(db, propertyId),
  listStoredResourceLines: (db, bookingId) => wired().listStoredResourceLines(db, bookingId),
  listSessionsOfStaysUsingResource: (db, resourceId) => wired().listSessionsOfStaysUsingResource(db, resourceId),
  listStoredSessionsOfStay: (db, reservationId, resourceId) => wired().listStoredSessionsOfStay(db, reservationId, resourceId),
  listStaysUsingResource: (db, resourceId) => wired().listStaysUsingResource(db, resourceId),
  listCotsHeldRows: (db, args) => wired().listCotsHeldRows(db, args),
  listResourceHeldRows: (db, args) => wired().listResourceHeldRows(db, args),
  prepareBreakfastReads: (db) => wired().prepareBreakfastReads(db),
};
