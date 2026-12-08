/**
 * `guest_sessions` — a session is a stay capability (specs/guest-app/guest-app.md rules 4, 9). The cookie holds 32
 * random bytes; only their SHA-256 is stored, so a stolen backup opens nothing.
 */

const crypto = require('crypto');

const TOKEN_BYTES = 32;
const DAY_MS = 24 * 60 * 60 * 1000;
const PURGE_AFTER_DAYS = 30;

const hashToken = (token) => crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');
const iso = (date) => (date instanceof Date ? date.toISOString() : date);

function createSessionsModel(db) {
  const byId = (id) => db.prepare('SELECT * FROM guest_sessions WHERE id = ?').get(Number(id)) || null;

  /**
   * → { token, session }. The token leaves here once, for the cookie. `origin`: 'link' (a stay link,
   * `stayLinkId` set), 'poster' (a lodging code), 'lookup' (rule 6) or 'demo' (`demoLinkId`, `demoMoment`, no reservation).
   */
  function create({
    propertyId = null, reservationId = null, resourceBookingId = null, mode, origin, stayLinkId = null, demoLinkId = null, demoMoment = null, expiresAt, now,
  }) {
    const token = crypto.randomBytes(TOKEN_BYTES).toString('base64url');
    const { lastInsertRowid } = db.prepare(`
      INSERT INTO guest_sessions (tokenHash, propertyId, reservationId, resourceBookingId, mode, origin, stayLinkId, demoLinkId, demoMoment, createdAt, lastSeenAt, expiresAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(hashToken(token), propertyId === null ? null : Number(propertyId), reservationId, resourceBookingId, mode, origin, stayLinkId, demoLinkId, demoMoment, iso(now), iso(now), iso(expiresAt));
    return { token, session: byId(lastInsertRowid) };
  }

  function findByToken(token) {
    if (!token) return null;
    return db.prepare('SELECT * FROM guest_sessions WHERE tokenHash = ?').get(hashToken(token)) || null;
  }

  /** The mode and the expiry follow the live reservation (the « dates changed » edge case). */
  function touch(id, { mode, expiresAt, now }) {
    db.prepare('UPDATE guest_sessions SET mode = ?, expiresAt = ?, lastSeenAt = ? WHERE id = ?')
      .run(mode, iso(expiresAt), iso(now), Number(id));
    return byId(id);
  }

  /** D28, rule 54 — « Régénérer le lien » also ends every session the lookup opened on that stay. */
  function endLookupSessions(reservationId) {
    return db.prepare("DELETE FROM guest_sessions WHERE reservationId = ? AND origin = 'lookup'").run(Number(reservationId)).changes;
  }

  /** Demo mode — a session that could not open is taken back. */
  const remove = (id) => db.prepare('DELETE FROM guest_sessions WHERE id = ?').run(Number(id)).changes;

  /** Demo mode rules 7, 27 — the lodging (`propertyId`) or the « Mon bain » space (`resourceId`) and the moment a demo session shows: exactly one of the two targets. */
  function switchDemo(id, { propertyId = null, resourceId = null, moment }) {
    db.prepare("UPDATE guest_sessions SET propertyId = ?, demoResourceId = ?, demoMoment = ? WHERE id = ? AND origin = 'demo'")
      .run(resourceId === null ? Number(propertyId) : null, resourceId === null ? null : Number(resourceId), moment, Number(id));
    return byId(id);
  }

  /** Demo mode rule 1 — « Régénérer le lien » ends every session opened from the old demo link. → the ids ended. */
  function endDemoSessions(demoLinkId) {
    const ids = db.prepare("SELECT id FROM guest_sessions WHERE origin = 'demo' AND demoLinkId = ?").all(Number(demoLinkId)).map((row) => row.id);
    db.prepare("DELETE FROM guest_sessions WHERE origin = 'demo' AND demoLinkId = ?").run(Number(demoLinkId));
    return ids;
  }

  /** Rule 4 data model — a session row goes 30 days after its expiry. */
  function purgeExpired(now) {
    const before = new Date(now.getTime() - PURGE_AFTER_DAYS * DAY_MS).toISOString();
    return db.prepare('DELETE FROM guest_sessions WHERE expiresAt < ?').run(before).changes;
  }

  return {
    create, endDemoSessions, remove, endLookupSessions, findByToken, hashToken, purgeExpired, switchDemo, touch,
  };
}

module.exports = createSessionsModel;
module.exports.hashToken = hashToken;
