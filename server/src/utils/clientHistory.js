/**
 * The one writer of `client_history` (specs/resources/outside-booking-client-record.md rule 17).
 *
 * `record(db, clientId, before, after, eventType, source)` writes one entry holding the rows between the two states
 * (`clientAudit.diffClient`); a write that changed nothing leaves none, and a schema without the table leaves none either.
 * It needs no model: the clients model calls it, and so does the startup pass that runs before the model can be loaded.
 */
const clientAudit = require('./clientAudit');

function record(db, clientId, before, after, eventType, source = {}) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'client_history'").get()) return;
  const changes = clientAudit.diffClient(before, after);
  if (changes.length === 0) return;
  db.prepare('INSERT INTO client_history (clientId, eventType, source, actor, changesJson) VALUES (?,?,?,?,?)')
    .run(Number(clientId), eventType, clientAudit.sourceLabel(source), source.actor ? String(source.actor) : null, JSON.stringify(changes));
}

module.exports = { record };
