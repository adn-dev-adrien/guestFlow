/**
 * Reads of the privatization tables (specs/reservations/domain-privatization.md §5). Plugin tables are queried here and nowhere else.
 */

const byName = (a, b) => String(a.name).localeCompare(String(b.name), 'fr', { sensitivity: 'base' }) || a.id - b.id;

function createModel(db) {
  const prepared = new Map();
  const stmt = (sql) => {
    if (!prepared.has(sql)) prepared.set(sql, db.prepare(sql));
    return prepared.get(sql);
  };

  // Every property of the establishment, in name order (rules 2, 5).
  function establishmentProperties() {
    return stmt('SELECT id, name, maxGuests, maxBabies, defaultCheckIn, defaultCheckOut FROM properties')
      .all()
      .sort(byName)
      .map((p) => ({
        id: Number(p.id), name: p.name, maxGuests: Number(p.maxGuests) || 2, maxBabies: Number(p.maxBabies) || 0,
        defaultCheckIn: p.defaultCheckIn || '15:00', defaultCheckOut: p.defaultCheckOut || '10:00',
      }));
  }

  const isPrivatization = (reservationId) => Boolean(reservationId)
    && Boolean(stmt('SELECT 1 FROM privatizations WHERE reservationId = ?').get(Number(reservationId)));

  // The composition a saved privatization holds: its property rows (with their frozen nights and tariff) and its extra beds.
  function stored(reservationId) {
    if (!isPrivatization(reservationId)) return null;
    const id = Number(reservationId);
    const nights = stmt('SELECT propertyId, date, seasonLabel, pricingMode, price FROM privatization_property_nights WHERE reservationId = ? ORDER BY date').all(id);
    const properties = stmt('SELECT * FROM privatization_properties WHERE reservationId = ?').all(id).map((row) => ({
      propertyId: Number(row.propertyId),
      occupied: Number(row.occupied) === 1,
      adults: Number(row.adults),
      children: Number(row.children),
      babies: Number(row.babies),
      price: Number(row.price),
      touristTax: Number(row.touristTax),
      tariffSnapshot: row.tariffSnapshot ? JSON.parse(row.tariffSnapshot) : null,
      nights: nights.filter((n) => Number(n.propertyId) === Number(row.propertyId)).map((n) => ({
        date: n.date, seasonLabel: n.seasonLabel, pricingMode: n.pricingMode, price: Number(n.price),
      })),
    }));
    const extraBeds = stmt('SELECT * FROM privatization_extra_beds WHERE reservationId = ? ORDER BY id').all(id).map((b) => ({
      id: Number(b.id), propertyId: Number(b.propertyId), label: b.label, beds: Number(b.beds),
      adults: Number(b.adults), children: Number(b.children), pricePerPersonNight: Number(b.pricePerPersonNight),
    }));
    return { properties, extraBeds };
  }

  return { establishmentProperties, isPrivatization, stored };
}

module.exports = { createModel };
