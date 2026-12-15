// Catalogue reads of the pricing utils: price-bearing columns of a logement, its cancellation-insurance option, its name.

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

module.exports = { priceBearingRow, insuranceOptionOfProperty, firstInsuranceOption, propertyName };
