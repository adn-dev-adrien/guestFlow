// The reads of finance/models/ledgerLinks.js on reservations and payment links.

function depositPaidRow(database, reservationId) {
  return database.prepare('SELECT depositPaid FROM read_reservations WHERE id = ?').get(Number(reservationId));
}

function stayRow(database, id) {
  return database.prepare('SELECT * FROM read_reservations WHERE id = ?').get(Number(id));
}

function otherPaidDepositLink(database, owners, linkId) {
  return database.prepare(
    `SELECT 1 FROM read_payment_links WHERE reservationId IN (${owners.map(() => '?').join(',')}) AND type IN ('deposit', 'full') AND status = 'paid' AND id <> ? LIMIT 1`,
  ).get(...owners, Number(linkId));
}

function paidDepositLinkExists(database, owners) {
  return Boolean(database.prepare(`SELECT 1 FROM read_payment_links WHERE reservationId IN (${owners.map(() => '?').join(',')})
    AND type IN ('deposit', 'full') AND status = 'paid' LIMIT 1`).get(...owners));
}

module.exports = { depositPaidRow, stayRow, otherPaidDepositLink, paidDepositLinkExists };
