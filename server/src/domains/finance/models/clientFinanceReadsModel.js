/**
 * What the client delete guard reads of the finance (specs/tech/owner-read-views.md, rule 6): the refunds and the platform penalties are above
 * the clients, so the clients ask through their `finance` port, wired by `db/bootstrap.js`. Same statement text as before the move.
 */

function findRefunds(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM reservation_refunds WHERE reservationId IN (${marks})`).get(...ids);
}

function findPlatformPenalties(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM reservation_platform_penalties WHERE reservationId IN (${marks})`).get(...ids);
}

module.exports = { findRefunds, findPlatformPenalties };
