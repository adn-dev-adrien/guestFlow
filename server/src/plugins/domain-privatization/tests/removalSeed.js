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
    // One row per night of the stay, as a save writes them: the snapshot step saves this fiche with the plugin on, and a
    // single placeholder night came back as three, so the removal run counted rows the plugin itself had written.
    const { startDate, endDate } = db.prepare('SELECT startDate, endDate FROM reservations WHERE id = ?').get(id);
    const insertNight = db.prepare("INSERT OR IGNORE INTO privatization_property_nights (reservationId, propertyId, date, seasonLabel, pricingMode, price) VALUES (?, ?, ?, 'Standard', 'fixed', 100)");
    for (let d = new Date(`${startDate}T12:00:00Z`); d.toISOString().slice(0, 10) < endDate; d.setUTCDate(d.getUTCDate() + 1)) {
      insertNight.run(id, stay.propertyId, d.toISOString().slice(0, 10));
    }
    // The party sleeps in the property: the extra bed stays empty.
    db.prepare("INSERT INTO privatization_extra_beds (reservationId, propertyId, label, beds, adults, pricePerPersonNight) VALUES (?, ?, 'Chambre du haut', 2, 0, 15)").run(id, stay.propertyId);
  },
};
