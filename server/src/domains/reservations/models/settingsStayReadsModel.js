// What the settings screens read of the stays, which sit above settings: the reservations domain answers, `db/bootstrap.js` (a
// composition root) wires it into the settings `foreignTables` port (specs/tech/owner-read-views.md, rule 6). Same statements as the
// settings models ran, the settings tables read through their views.

/** The privatizations (a plugin table) that still hold their properties: a stay, not ended. */
function countUpcomingPrivatizations(database, today) {
  return database.prepare(`
        SELECT COUNT(*) AS n FROM privatizations pr JOIN reservations r ON r.id = pr.reservationId
         WHERE r.kind = 'reservation' AND r.endDate >= ?
      `).get(today).n;
}

/** The latest acceptance of a stay's terms, or of the devis it was converted from (terms-acceptance-record rule 29). */
function findTermsAcceptanceOfStay(database, { id, activity }) {
  return database.prepare(`
    SELECT a.*, v.version, v.publishedAt, v.contentHash
      FROM read_terms_acceptances a
      JOIN read_terms_versions v ON v.id = a.termsVersionId
     WHERE a.activity = @activity
       AND (a.reservationId = @id
            OR a.reservationId IN (SELECT id FROM reservations WHERE convertedReservationId = @id))
     ORDER BY a.id DESC
     LIMIT 1
  `).get({ id, activity });
}

module.exports = { countUpcomingPrivatizations, findTermsAcceptanceOfStay };
