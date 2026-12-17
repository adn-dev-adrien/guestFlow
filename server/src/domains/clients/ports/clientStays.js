/**
 * ClientStays — the stays of a client, joined to the property's name, that the client lists and the client fiche show: they read
 * the stays and the catalogue, both above clients, so the reservations domain answers and `db/bootstrap.js` (a composition root)
 * wires it (specs/tech/owner-read-views.md, rule 6).
 *
 *   listStayRowsWithPlatform(db) / listStayRows(db)                  `reservations/models/clientStayReadsModel.js`
 *   listReservationRowsOfClient(db, clientId) / listDevisRowsOfClient(db, clientId)   idem
 *   listOpenDevisRows(db) / listOrphanClients(db, noBookingSql) / isOrphanClient(db, clientId, noBookingSql) / countOrphanClients(db, noBookingSql)   idem
 *   countClientsKeptForTheirDevis(db) / listOrphanClientIds(db, noBookingSql) / listClientIdsWithoutStay(db, clientIds)   idem
 *   the delete guard's reads of the stays   `reservations/models/clientDeletionReadsModel.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('CLIENT_STAYS_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  listStayRowsWithPlatform: (db) => wired().listStayRowsWithPlatform(db),
  listStayRows: (db) => wired().listStayRows(db),
  listReservationRowsOfClient: (db, clientId) => wired().listReservationRowsOfClient(db, clientId),
  listDevisRowsOfClient: (db, clientId) => wired().listDevisRowsOfClient(db, clientId),
  listOpenDevisRows: (...args) => wired().listOpenDevisRows(...args),
  listOrphanClients: (...args) => wired().listOrphanClients(...args),
  isOrphanClient: (...args) => wired().isOrphanClient(...args),
  countOrphanClients: (...args) => wired().countOrphanClients(...args),
  countClientsKeptForTheirDevis: (...args) => wired().countClientsKeptForTheirDevis(...args),
  listOrphanClientIds: (...args) => wired().listOrphanClientIds(...args),
  listClientIdsWithoutStay: (...args) => wired().listClientIdsWithoutStay(...args),
  listReservationsByKindAndConvertedReservationId: (...args) => wired().listReservationsByKindAndConvertedReservationId(...args),
  findReservationsById: (...args) => wired().findReservationsById(...args),
  listReservationsByColumn: (...args) => wired().listReservationsByColumn(...args),
  findReservationsPaidFlag: (...args) => wired().findReservationsPaidFlag(...args),
  findCancellationCompensations: (...args) => wired().findCancellationCompensations(...args),
  findReservationsSettledNotes: (...args) => wired().findReservationsSettledNotes(...args),
  findCancelledReservations: (...args) => wired().findCancelledReservations(...args),
  findSupersededReservations: (...args) => wired().findSupersededReservations(...args),
  listConvertedDevisAmong: (...args) => wired().listConvertedDevisAmong(...args),
};
