// Reads of the quote transfer matching (server/src/domains/devis/utils/quoteTransferMatching.js): the open devis a bank
// transfer may settle, and whether a devis number is taken.

function openDevisCandidates(db) {
  return db.prepare(`
    SELECT r.id, r.devisNumber, r.devisStatus, r.startDate, c.firstName, c.lastName
      FROM read_reservations r LEFT JOIN read_clients c ON c.id = r.clientId
     WHERE r.kind = 'devis' AND r.convertedReservationId IS NULL AND COALESCE(r.devisStatus, 'draft') <> 'converted'
       AND r.devisNumber IS NOT NULL AND r.devisNumber <> ''
     ORDER BY r.id`).all();
}

function devisNumberExists(db, number) {
  return db.prepare('SELECT 1 FROM read_reservations WHERE devisNumber = ? LIMIT 1').get(number);
}

module.exports = { openDevisCandidates, devisNumberExists };
