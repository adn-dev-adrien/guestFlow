// specs/plugins/plugin-removal-resilience.md rule 11 — a privatization fiche with its composition: properties, nights, an extra bed.
module.exports = {
  seed(db, { stays } = {}) {
    const stay = stays && stays.direct;
    if (!stay) return;
    const id = stay.id;
    db.prepare('INSERT OR IGNORE INTO privatizations (reservationId) VALUES (?)').run(id);
    // The stored placement matches the stay's party (rule 7), or the fiche could not be saved again.
    const party = db.prepare('SELECT adults, children, babies FROM reservations WHERE id = ?').get(id) || {};
    db.prepare('INSERT OR IGNORE INTO privatization_properties (reservationId, propertyId, occupied, adults, children, babies, price) VALUES (?, ?, 1, ?, ?, ?, 100)')
      .run(id, stay.propertyId, Number(party.adults) || 0, Number(party.children) || 0, Number(party.babies) || 0);
    // date-literal-ok: a row of the removal matrix, compared with nothing
    db.prepare("INSERT OR IGNORE INTO privatization_property_nights (reservationId, propertyId, date, seasonLabel, pricingMode, price) VALUES (?, ?, '2030-01-01', 'Standard', 'fixed', 100)").run(id, stay.propertyId);
    // The party sleeps in the property: the extra bed stays empty.
    db.prepare("INSERT INTO privatization_extra_beds (reservationId, propertyId, label, beds, adults, pricePerPersonNight) VALUES (?, ?, 'Chambre du haut', 2, 0, 15)").run(id, stay.propertyId);
  },
};
