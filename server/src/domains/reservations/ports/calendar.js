/**
 * Calendar — what the reservations read of the calendar (above them): the platform rows and settings that shape a stay, the
 * establishment closures that block its nights, and the closing of an iCal drift entry once a stay's amounts are saved.
 * `db/bootstrap.js` (a composition root) wires it.
 *
 *   findForStay(platform) / getTouristTaxCollection(platform) / getDepositMode(platform) / getPayoutDueDays(platform)
 *                                                       `calendar/models/platformsModel.js` (default handle)
 *   closuresList(query) / expandClosuresToDates(closures, range) / findCoveringClosure(propertyId, start, end)
 *                                                       `calendar/models/establishmentClosuresModel.js` (default handle)
 *   findCoveringClosureOn(db, propertyId, start, end)   the same model on the handle the caller passes
 *   closeAmountsEntry(db, reservationId)                `calendar/models/icalDateDriftModel.js`
 *   listingOfReservation(db, reservationId)             the grouped listing a stay was imported from, `{ id, name }` or null (grouped-platform-listings rule 23)
 *   findPlatformCommission, findPlatforms, findDatesTakenNoticesByReservationIdAndConvertedReservationId, listDatesTakenNoticesByAcknowledgedAtAndKind, listNewReservationRows
 *                                                       the reads of the calendar tables the stays make (specs/tech/owner-read-views.md, rule 6), in `calendar/models/stayCalendarReadsModel.js`
 *   claimDatesTakenNotice, markDatesTakenNoticeSent, markDatesTakenNoticeNotSent, acknowledgeDatesTakenNotice (each takes the database as first argument)
 *                                                       `calendar/models/datesTakenNoticesModel.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('RESERVATIONS_CALENDAR_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  findForStay: (platform) => wired().findForStay(platform),
  getTouristTaxCollection: (platform) => wired().getTouristTaxCollection(platform),
  getDepositMode: (platform) => wired().getDepositMode(platform),
  getPayoutDueDays: (platform) => wired().getPayoutDueDays(platform),
  closuresList: (query) => wired().closuresList(query),
  expandClosuresToDates: (closures, range) => wired().expandClosuresToDates(closures, range),
  findCoveringClosure: (propertyId, start, end) => wired().findCoveringClosure(propertyId, start, end),
  findCoveringClosureOn: (db, propertyId, start, end) => wired().findCoveringClosureOn(db, propertyId, start, end),
  closeAmountsEntry: (db, reservationId) => wired().closeAmountsEntry(db, reservationId),
  claimDatesTakenNotice: (...args) => wired().claimDatesTakenNotice(...args),
  markDatesTakenNoticeSent: (...args) => wired().markDatesTakenNoticeSent(...args),
  markDatesTakenNoticeNotSent: (...args) => wired().markDatesTakenNoticeNotSent(...args),
  acknowledgeDatesTakenNotice: (...args) => wired().acknowledgeDatesTakenNotice(...args),
  findPlatformCommission: (...args) => wired().findPlatformCommission(...args),
  findPlatforms: (...args) => wired().findPlatforms(...args),
  listingOfReservation: (db, reservationId) => wired().listingOfReservation(db, reservationId),
  findDatesTakenNoticesByReservationIdAndConvertedReservationId: (...args) => wired().findDatesTakenNoticesByReservationIdAndConvertedReservationId(...args),
  listDatesTakenNoticesByAcknowledgedAtAndKind: (...args) => wired().listDatesTakenNoticesByAcknowledgedAtAndKind(...args),
  listNewReservationRows: (...args) => wired().listNewReservationRows(...args),
};
