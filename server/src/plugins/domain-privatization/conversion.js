/**
 * The conversion of a privatization devis (specs/reservations/domain-privatization.md rules 10, 10bis): « Accepté » is refused while a property of the
 * event is taken by another stay or an outside resource booking falls in its dates, and the composition follows the fiche to its new id.
 */

const sdk = require('../sdk');

const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

function createConversion({ db, model, resourceBookings = () => sdk.core.resourceBookingOffer() }) {
  const stays = () => sdk.coreModule('reservationsModel').create(db);

  // The stays that hold a night of the event on one of its properties, each with what the operator needs to find it.
  function takenProperties(devisRow, rows) {
    const names = new Map(model.establishmentProperties().map((p) => [p.id, p.name]));
    const label = db.prepare(`SELECT r.reservationNumber, c.firstName, c.lastName FROM reservations r LEFT JOIN clients c ON c.id = r.clientId WHERE r.id = ?`);
    const taken = [];
    rows.forEach((row) => {
      stays().getOccupiedReservations(row.propertyId, devisRow.startDate, devisRow.endDate, devisRow.id).forEach((stay) => {
        const found = label.get(Number(stay.id)) || {};
        const guest = [found.firstName, found.lastName].filter(Boolean).join(' ');
        taken.push({
          propertyId: row.propertyId,
          propertyName: names.get(row.propertyId) || '',
          reservationId: Number(stay.id),
          label: [found.reservationNumber || `#${stay.id}`, guest].filter(Boolean).join(' · '),
          startDate: stay.startDate,
          endDate: stay.endDate,
        });
      });
    });
    return taken;
  }

  // Rule 10 — the outside bookings of the resources, asked of the plugin that owns them (never read from its tables).
  function outsideBookings(devisRow) {
    const offer = resourceBookings();
    if (!offer || typeof offer.bookingsIn !== 'function') return [];
    return offer.bookingsIn({
      from: devisRow.startDate, to: devisRow.endDate, fromTime: devisRow.checkInTime || null, toTime: devisRow.checkOutTime || null,
    });
  }

  // → null | { status: 409, code: 'PRIVATIZATION_CONFLICTS', error, details: { properties[], resourceBookings[] } }
  function refuse(devisRow) {
    const stored = model.stored(devisRow.id);
    if (!stored) return null;
    const properties = takenProperties(devisRow, stored.properties);
    const sessions = outsideBookings(devisRow);
    if (!properties.length && !sessions.length) return null;
    const parts = [];
    if (properties.length) parts.push(`${plural(new Set(properties.map((p) => p.propertyId)).size, 'logement pris', 'logements pris')} par une autre réservation`);
    if (sessions.length) parts.push(`${plural(sessions.length, 'séance extérieure', 'séances extérieures')} pendant l’événement`);
    return {
      status: 409,
      code: 'PRIVATIZATION_CONFLICTS',
      error: `Privatisation impossible à confirmer : ${parts.join(' et ')}. Déplacez-les d’abord.`,
      details: { properties, resourceBookings: sessions },
    };
  }

  return { refuse, carry: (fromId, toId) => model.carry(fromId, toId) };
}

module.exports = { createConversion };
