/**
 * Whether any of the given reservations carries a terms acceptance: the owner's answer to a point check another domain
 * used to make with `EXISTS (… FROM terms_acceptances …)`, which a read view would deprive of SQLite's semi-join
 * (specs/tech/owner-read-views.md, rule 9).
 */
function hasTermsAcceptanceIn(database, reservationIds) {
  if (reservationIds.length === 0) return false;
  const marks = reservationIds.map(() => '?').join(', ');
  return Boolean(database.prepare(`SELECT 1 FROM terms_acceptances WHERE reservationId IN (${marks}) LIMIT 1`).get(...reservationIds));
}

module.exports = { hasTermsAcceptanceIn };
