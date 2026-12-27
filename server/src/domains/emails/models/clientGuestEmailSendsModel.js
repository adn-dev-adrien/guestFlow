// The guest e-mails sent to a client (`guest_email_sends`) as the client merge counts and moves them (specs/clients/client-purchases-and-merge.md rule 12):
// the clients domain sits below the emails, so it asks for these through its `clientPurchasesPort` (wired by `db/bootstrap.js`).

function countOf(db, clientId) {
  return db.prepare('SELECT COUNT(*) AS n FROM guest_email_sends WHERE clientId = ?').get(Number(clientId)).n;
}

function moveClient(db, fromId, toId) {
  return db.prepare('UPDATE guest_email_sends SET clientId = ? WHERE clientId = ?').run(Number(toId), Number(fromId)).changes;
}

module.exports = { countOf, moveClient };
