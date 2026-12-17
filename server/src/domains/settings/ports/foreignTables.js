/**
 * ForeignTables — the few rows the settings keep consistent in, and read from, tables other domains own (specs/tech/architecture-boundaries.md
 * rule 5): the owners sit above settings, so `db/bootstrap.js` (a composition root) wires their model functions here.
 *
 *   addReservationHistory(db, reservationId, eventType, changedFieldsJson)   `reservations/models/financeWritesModel.js`
 *   dropPushDevicesOfUser(db, userId)                                        `emails/models/pushSubscriptionsCleanup.js`
 *   dropPushDevicesOfSupportAccounts(db)                                     `emails/models/pushSubscriptionsCleanup.js`
 *   countUpcomingPrivatizations(db, today)                                   `reservations/models/settingsStayReadsModel.js`
 *   findTermsAcceptanceOfStay(db, { id, activity })                          idem
 *   countOpenPaymentLinks(db) / countRemoteCancelPending(db) / countPendingLastLooks(db)   `payments/models/settingsPaymentReadsModel.js`
 *   countPlatforms(db) / countClosuresFrom(db, today)                        `calendar/models/settingsCalendarReadsModel.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('SETTINGS_FOREIGN_TABLES_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  addReservationHistory: (db, reservationId, eventType, changedFieldsJson) => wired().addReservationHistory(db, reservationId, eventType, changedFieldsJson),
  dropPushDevicesOfUser: (db, userId) => wired().dropPushDevicesOfUser(db, userId),
  dropPushDevicesOfSupportAccounts: (db) => wired().dropPushDevicesOfSupportAccounts(db),
  countUpcomingPrivatizations: (db, today) => wired().countUpcomingPrivatizations(db, today),
  findTermsAcceptanceOfStay: (db, args) => wired().findTermsAcceptanceOfStay(db, args),
  countOpenPaymentLinks: (...args) => wired().countOpenPaymentLinks(...args),
  countRemoteCancelPending: (...args) => wired().countRemoteCancelPending(...args),
  countPendingLastLooks: (...args) => wired().countPendingLastLooks(...args),
  countPlatforms: (...args) => wired().countPlatforms(...args),
  countClosuresFrom: (...args) => wired().countClosuresFrom(...args),
};
