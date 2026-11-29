// specs/plugins/plugin-removal-resilience.md rule 11 — a privatization fiche with its composition: properties, nights, an extra bed.
module.exports = {
  seed(db, { stays } = {}) {
    const stay = stays && stays.direct;
    if (!stay) return;
    const id = stay.id;
    db.prepare('INSERT OR IGNORE INTO privatizations (reservationId) VALUES (?)').run(id);
    db.prepare('INSERT OR IGNORE INTO privatization_properties (reservationId, propertyId, occupied, adults, price) VALUES (?, ?, 1, 2, 100)').run(id, stay.propertyId);
    // date-literal-ok: a row of the removal matrix, compared with nothing
    db.prepare("INSERT OR IGNORE INTO privatization_property_nights (reservationId, propertyId, date, seasonLabel, pricingMode, price) VALUES (?, ?, '2030-01-01', 'Standard', 'fixed', 100)").run(id, stay.propertyId);
    db.prepare("INSERT INTO privatization_extra_beds (reservationId, propertyId, label, beds, adults, pricePerPersonNight) VALUES (?, ?, 'Chambre du haut', 2, 2, 15)").run(id, stay.propertyId);
  },
};
