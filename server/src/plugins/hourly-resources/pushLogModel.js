/**
 * `hourly_resource_push_log` — which ignition / session-start pushes have left, once per session and kind
 * (specs/resources/resource-ignition-and-session-push.md rule 12, §5).
 *
 * A stay's sessions live in a JSON column the SAS rewrites, so a per-minute job stamping it would race those writes; one table keyed by
 * the session's identity serves stay and outside sessions alike, and a session moved to another day or hour is a new key (it pushes at
 * its new time). `delivered = 0` marks a first-run record: stamped at boot without sending (rule 11).
 *
 *   has(key)                  → whether this push was already recorded
 *   record(key, delivered, at) → records it (a second record of the same key is ignored)
 *   prune(before)             → drops the records sent before the ISO moment
 *
 * `key` is `{ kind: 'ignition'|'start', source: 'stay'|'outside', sourceId, resourceId, date, start }`.
 */

const CREATE_SQL = `
  CREATE TABLE IF NOT EXISTS hourly_resource_push_log (
    kind TEXT NOT NULL CHECK (kind IN ('ignition', 'start')),
    source TEXT NOT NULL CHECK (source IN ('stay', 'outside')),
    sourceId INTEGER NOT NULL,
    resourceId INTEGER NOT NULL,
    date TEXT NOT NULL,
    start TEXT NOT NULL,
    sentAt TEXT NOT NULL,
    delivered INTEGER NOT NULL DEFAULT 1,
    UNIQUE (kind, source, sourceId, resourceId, date, start)
  )`;

const params = (key) => [key.kind, key.source, Number(key.sourceId), Number(key.resourceId), key.date, key.start];

function createPushLogModel(db) {
  return {
    has: (key) => Boolean(db.prepare(
      'SELECT 1 FROM hourly_resource_push_log WHERE kind = ? AND source = ? AND sourceId = ? AND resourceId = ? AND date = ? AND start = ?',
    ).get(...params(key))),
    record: (key, delivered, at) => {
      db.prepare('INSERT OR IGNORE INTO hourly_resource_push_log (kind, source, sourceId, resourceId, date, start, sentAt, delivered) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(...params(key), at, delivered ? 1 : 0);
    },
    prune: (before) => db.prepare('DELETE FROM hourly_resource_push_log WHERE sentAt < ?').run(before).changes,
  };
}

module.exports = { CREATE_SQL, createPushLogModel };
