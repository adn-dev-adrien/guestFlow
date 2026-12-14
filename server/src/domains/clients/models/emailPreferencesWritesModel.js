// The e-mail preference columns of a client (emails/models/emailPreferencesModel.js).

function setToken(database, token, clientId) {
  database.prepare("UPDATE clients SET emailPreferencesToken = ? WHERE id = ? AND COALESCE(emailPreferencesToken, '') = ''")
    .run(token, Number(clientId));
}

function markUnsubscribed(database, clientId) {
  return database.prepare(
    "UPDATE clients SET marketingUnsubscribedAt = datetime('now') WHERE id = ? AND marketingUnsubscribedAt IS NULL"
  ).run(Number(clientId));
}

module.exports = { setToken, markUnsubscribed };
