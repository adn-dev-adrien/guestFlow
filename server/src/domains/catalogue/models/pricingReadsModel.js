// Reads of the pricing utils (quote post-processors, quote transfer matching, price-bearing columns).

function priceBearingRow(db, columns, propertyId) {
  return db.prepare(`SELECT ${columns.join(', ')} FROM properties WHERE id = ?`).get(Number(propertyId));
}

function insuranceOptionOfProperty(db, propertyId) {
  return db.prepare(`SELECT o.id FROM options o
        JOIN property_options po ON po.optionId = o.id AND po.propertyId = ?
       WHERE o.isCancellationInsurance = 1 ORDER BY o.id LIMIT 1`).get(Number(propertyId));
}

function firstInsuranceOption(db) {
  return db.prepare('SELECT id FROM options WHERE isCancellationInsurance = 1 ORDER BY id LIMIT 1').get();
}

function propertyName(db, propertyId) {
  return db.prepare('SELECT name FROM properties WHERE id = ?').get(Number(propertyId));
}

function openDevisCandidates(db) {
  return db.prepare(`
    SELECT r.id, r.devisNumber, r.devisStatus, r.startDate, c.firstName, c.lastName
      FROM reservations r LEFT JOIN clients c ON c.id = r.clientId
     WHERE r.kind = 'devis' AND r.convertedReservationId IS NULL AND COALESCE(r.devisStatus, 'draft') <> 'converted'
       AND r.devisNumber IS NOT NULL AND r.devisNumber <> ''
     ORDER BY r.id`).all();
}

function devisNumberExists(db, number) {
  return db.prepare('SELECT 1 FROM reservations WHERE devisNumber = ? LIMIT 1').get(number);
}

module.exports = { priceBearingRow, insuranceOptionOfProperty, firstInsuranceOption, propertyName, openDevisCandidates, devisNumberExists };
