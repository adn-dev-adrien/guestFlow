/**
 * The payment-link counts the settings read of the links (specs/tech/owner-read-views.md, rule 6): the links are above the settings, so
 * the settings ask through their `foreignTables` port, wired by `db/bootstrap.js`. Same statement text as before the move.
 */

function countOpenPaymentLinks(db) {
  return db.prepare("SELECT COUNT(*) AS n FROM payment_links WHERE status = 'open'").get().n;
}

function countRemoteCancelPending(db) {
  return db.prepare('SELECT COUNT(*) AS n FROM payment_links WHERE remoteCancelPendingAt IS NOT NULL').get().n;
}

function countPendingLastLooks(db) {
  return db.prepare(`
        SELECT COUNT(*) AS n FROM payment_links
         WHERE (status = 'expired' OR (status = 'cancelled' AND cancelReason = 'dates-taken'))
           AND lastLookAt IS NOT NULL AND remoteCancelPendingAt IS NULL
      `).get().n;
}

module.exports = { countOpenPaymentLinks, countRemoteCancelPending, countPendingLastLooks };
