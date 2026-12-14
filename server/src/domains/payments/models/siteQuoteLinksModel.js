// The payment links the site quote mail mints or withdraws (emails/utils/siteQuoteMail.js).

function markOrigin(db, id) {
  db.prepare("UPDATE payment_links SET origin = 'site-quote-mail' WHERE id = ?").run(id);
}

function openLinksOf(db, reservationId) {
  return db.prepare("SELECT * FROM payment_links WHERE reservationId = ? AND status = 'open' ORDER BY id").all(reservationId);
}

module.exports = { markOrigin, openLinksOf };
