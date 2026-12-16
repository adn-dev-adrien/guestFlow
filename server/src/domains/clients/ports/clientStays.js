/**
 * ClientStays — the stays of a client, joined to the property's name, that the client lists and the client fiche show: they read
 * the stays and the catalogue, both above clients, so the reservations domain answers and `db/bootstrap.js` (a composition root)
 * wires it (the owner-read-views spec, rule 6).
 *
 *   listStayRowsWithPlatform(db) / listStayRows(db)                  `reservations/models/clientStayReadsModel.js`
 *   listReservationRowsOfClient(db, clientId) / listDevisRowsOfClient(db, clientId)   idem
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
};
