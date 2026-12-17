// The statements behind utils/splitReceived.js: what each settlement of a stay received, and the amounts its buckets are stored at.

function bucketAmountsOf(db, reservationId) {
  return require('../ports/reservations').bucketAmountsOf(db, reservationId);
}

function settlementReceipts(db, reservationId) {
  return require('../ports/payments').settlementReceipts(db, reservationId);
}

module.exports = { bucketAmountsOf, settlementReceipts };
