// Reads behind utils/resourceOffer.js: the resources catalogue and the resource lines a booking stored.

function listPriceTypes(db) {
  return db.prepare('SELECT id, priceType FROM resources').all();
}

function storedLines(db, bookingId) {
  return db.prepare('SELECT * FROM reservation_resources WHERE reservationId = ?').all(Number(bookingId));
}

function byId(db, id) {
  return db.prepare('SELECT * FROM resources WHERE id = ?').get(Number(id));
}

module.exports = { listPriceTypes, storedLines, byId };
