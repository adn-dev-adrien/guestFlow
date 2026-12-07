/**
 * `guest_session_links` — one link per outside booking, the twin of `guest_stay_links` (specs/guest-app/guest-app-bath-session-access.md rule 2). 128 random bits, kept as their SHA-256
 * to find the link a guest opens and encrypted to be shown again on the fiche « Passage » and in the confirmation e-mail. Never logged.
 */

const crypto = require('crypto');
const sdk = require('../../sdk');

const { encrypt, safeDecrypt } = sdk.coreModule('encryption');

const TOKEN_BYTES = 16;

const hashToken = (token) => crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');
const iso = (date) => (date instanceof Date ? date.toISOString() : date);

function createSessionLinksModel(db) {
  const liveRow = (bookingId) => db.prepare('SELECT * FROM guest_session_links WHERE resourceBookingId = ? AND revokedAt IS NULL').get(Number(bookingId)) || null;

  function insert(bookingId, now) {
    const token = crypto.randomBytes(TOKEN_BYTES).toString('base64url');
    const { lastInsertRowid } = db.prepare('INSERT INTO guest_session_links (resourceBookingId, tokenEnc, tokenHash, createdAt) VALUES (?, ?, ?, ?)')
      .run(Number(bookingId), encrypt(token), hashToken(token), iso(now));
    return { id: Number(lastInsertRowid), token, createdAt: iso(now) };
  }

  const revoke = (id, now) => db.prepare('UPDATE guest_session_links SET revokedAt = ? WHERE id = ? AND revokedAt IS NULL').run(iso(now), Number(id));

  /** The booking's live link, created the first time it is needed; a token that no longer decrypts is replaced like a regeneration. */
  const ensure = (bookingId, now) => db.transaction(() => {
    const row = liveRow(bookingId);
    if (row) {
      const read = safeDecrypt(row.tokenEnc);
      if (read.ok && read.value) return { id: row.id, token: read.value, createdAt: row.createdAt };
      revoke(row.id, now);
    }
    return insert(bookingId, now);
  })();

  /** « Régénérer le lien » — the old link and every session opened from it die at once. */
  const regenerate = (bookingId, now) => db.transaction(() => {
    const row = liveRow(bookingId);
    if (row) revoke(row.id, now);
    return insert(bookingId, now);
  })();

  /** The live link a guest opened → { id, resourceBookingId }, or null for a guessed, stale or revoked token. */
  function findLiveByToken(token) {
    if (!token) return null;
    return db.prepare('SELECT id, resourceBookingId FROM guest_session_links WHERE tokenHash = ? AND revokedAt IS NULL').get(hashToken(token)) || null;
  }

  const isLive = (id) => Boolean(db.prepare('SELECT 1 FROM guest_session_links WHERE id = ? AND revokedAt IS NULL').get(Number(id)));

  return {
    ensure, findLiveByToken, isLive, regenerate,
  };
}

module.exports = createSessionLinksModel;
module.exports.hashToken = hashToken;
