/**
 * ClientPurchases — what the « Achats » list of the client sheet and the client merge read and move in the tables owned above the clients
 * (specs/clients/client-purchases-and-merge.md rules 2, 12; specs/tech/owner-read-views.md rule 6). `db/bootstrap.js` (a composition root) wires it.
 *
 *   stays(db, clientId) / stayBaths(db, clientId) / countStays(db, clientId) → { stays, devis } / moveStays(db, fromId, toId)   `reservations/models/reservationClientPurchasesModel.js`
 *   sales(db, clientId) / countSales(db, clientId) / moveSales(db, fromId, toId)                       `payments/models/clientPurchaseSalesModel.js`
 *   tablesStillNaming(db, clientId) → ['table.column', …]                                             `db/clientReferences.js` (the tables that still hold the client after the moves)
 *   countEmails(db, clientId) / moveEmails(db, fromId, toId)                                          `emails/models/clientGuestEmailSendsModel.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('CLIENT_PURCHASES_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  stays: (...args) => wired().stays(...args),
  stayBaths: (...args) => wired().stayBaths(...args),
  countStays: (...args) => wired().countStays(...args),
  moveStays: (...args) => wired().moveStays(...args),
  sales: (...args) => wired().sales(...args),
  countSales: (...args) => wired().countSales(...args),
  moveSales: (...args) => wired().moveSales(...args),
  tablesStillNaming: (...args) => wired().tablesStillNaming(...args),
  countEmails: (...args) => wired().countEmails(...args),
  moveEmails: (...args) => wired().moveEmails(...args),
};
