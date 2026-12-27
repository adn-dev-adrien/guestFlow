/**
 * SQL moved out of server/src/domains/clients/utils/clientHistory.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function insertClientHistory(db, value, eventType, clientAudit, pa3, json) {
  return db.prepare('INSERT INTO client_history (clientId, eventType, source, actor, changesJson) VALUES (?,?,?,?,?)').run(value, eventType, clientAudit, pa3, json);
}

/** The `changesJson` of the merge lines of a client's history (rule 15 of specs/clients/client-purchases-and-merge.md). */
function listMergeChanges(db, clientId) {
  return db.prepare("SELECT changesJson FROM client_history WHERE clientId = ? AND eventType = 'merge' ORDER BY id").all(Number(clientId)).map((row) => row.changesJson);
}

/** The client a merge line names the unsubscribe token of (a record merged into it, rule 15): lets the link of an e-mail sent to the merged record keep working. */
function findKeptByMergedToken(db, token) {
  const rows = db.prepare("SELECT clientId, changesJson FROM client_history WHERE eventType = 'merge' AND changesJson LIKE ? ORDER BY id").all(`%"mergedEmailToken"%`);
  const hit = rows.find((row) => {
    try { return JSON.parse(row.changesJson || '[]').some((change) => change && change.field === 'mergedEmailToken' && change.toText === token); } catch { return false; }
  });
  return hit ? hit.clientId : null;
}

/** A merged client's lines follow it to the kept record, before the delete whose trigger would erase them. */
function moveClientHistory(db, fromId, toId) {
  return db.prepare('UPDATE client_history SET clientId = ? WHERE clientId = ?').run(Number(toId), Number(fromId)).changes;
}

function countClientHistory(db, clientId) {
  return db.prepare('SELECT COUNT(*) AS n FROM client_history WHERE clientId = ?').get(Number(clientId)).n;
}

module.exports = {
  insertClientHistory,
  listMergeChanges,
  findKeptByMergedToken,
  moveClientHistory,
  countClientHistory,
};
