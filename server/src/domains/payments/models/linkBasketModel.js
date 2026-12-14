// The basket stored on a payment link (finance/controllers/refundObligationsController.js clears its refund flag).

function basketOf(database, linkId) {
  return database.prepare('SELECT basketJson FROM payment_links WHERE id = ?').get(Number(linkId));
}

function setBasket(database, linkId, basketJson) {
  database.prepare('UPDATE payment_links SET basketJson = ? WHERE id = ?').run(basketJson, Number(linkId));
}

module.exports = { basketOf, setBasket };
