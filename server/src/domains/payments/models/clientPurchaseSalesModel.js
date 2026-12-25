// The standalone sales of a client as the « Achats » list of the client sheet and the client merge read and move them (specs/clients/client-purchases-and-merge.md rules 2, 12):
// the clients domain sits below the payments, so it asks for these through its `clientPurchasesPort` (wired by `db/bootstrap.js`).

function salesOf(db, clientId) {
  return db.prepare('SELECT id, soldAt, totalCents, status, originRef, noShowAt FROM standalone_sales WHERE clientId = ?').all(Number(clientId));
}

function countOf(db, clientId) {
  return db.prepare('SELECT COUNT(*) AS n FROM standalone_sales WHERE clientId = ?').get(Number(clientId)).n;
}

function moveClient(db, fromId, toId) {
  return db.prepare('UPDATE standalone_sales SET clientId = ? WHERE clientId = ?').run(Number(toId), Number(fromId)).changes;
}

module.exports = { salesOf, countOf, moveClient };
