/**
 * The conversion of a privatization devis (specs/reservations/domain-privatization.md rules 10, 10bis): « Accepté » is refused while a property of the
 * event is taken by another stay or an outside resource booking falls in its dates, and the composition follows the fiche to its new id.
 */

const sdk = require('../sdk');
const { channelRefusal } = require('./save');

const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

function createConversion({ db, model, resourceBookings = () => sdk.core.resourceBookingOffer() }) {
  const stays = () => sdk.coreModule('reservationsModel').create(db);

  // The stays that stand in the way of the event on one property, each with what the operator needs to find it: the ones overlapping its dates, and the
  // neighbours whose hours leave no room for the arrival or the departure (a check-out at 14:00 + the cleaning against a 15:00 arrival).
  function holdersOn(propertyId, { startDate, endDate, excludeId, alsoExcludeId }) {
    const found = new Map();
    stays().getOccupiedReservations(propertyId, startDate, endDate, excludeId).forEach((stay) => found.set(Number(stay.id), stay));
    db.prepare(`SELECT id, startDate, endDate FROM read_reservations
      WHERE kind = 'reservation' AND propertyId = ? AND id != ? AND (endDate = ? OR startDate = ?)`)
      .all(propertyId, Number(excludeId) || 0, startDate, endDate).forEach((stay) => found.set(Number(stay.id), stay));
    if (alsoExcludeId) found.delete(Number(alsoExcludeId));
    return [...found.values()];
  }

  // Rules 9, 10 — each property judged as the core judges a stay of its own (overlap, hours and cleaning, closures): → the entries to list, [] when free.
  function takenProperties(event, propertyIds) {
    const names = new Map(model.establishmentProperties().map((p) => [p.id, p.name]));
    const label = db.prepare(`SELECT r.reservationNumber, c.firstName, c.lastName FROM read_reservations r LEFT JOIN read_clients c ON c.id = r.clientId WHERE r.id = ?`);
    const taken = [];
    propertyIds.forEach((propertyId) => {
      const refusal = stays().validateAvailability(
        propertyId, event.startDate, event.endDate, event.checkInTime, event.checkOutTime, event.excludeId || null, undefined,
        { allowPastDates: true, alsoExcludeId: event.alsoExcludeId || null },
      );
      if (!refusal) return;
      const propertyName = names.get(propertyId) || '';
      const holders = holdersOn(propertyId, event);
      if (!holders.length) {
        taken.push({
          propertyId, propertyName, reservationId: null, label: refusal.error, startDate: event.startDate, endDate: event.endDate, ...(refusal.code === 'CLOSURE_COVERS_DATE' ? { closed: true } : {}),
        });
      }
      holders.forEach((stay) => {
        const found = label.get(Number(stay.id)) || {};
        const guest = [found.firstName, found.lastName].filter(Boolean).join(' ');
        taken.push({
          propertyId,
          propertyName,
          reservationId: Number(stay.id),
          label: [found.reservationNumber || `#${stay.id}`, guest].filter(Boolean).join(' · '),
          guestName: guest || found.reservationNumber || `#${stay.id}`,
          startDate: stay.startDate,
          endDate: stay.endDate,
        });
      });
    });
    return taken;
  }

  // Rule 10 — the outside bookings of the resources, asked of the plugin that owns them (never read from its tables).
  function outsideBookings(event) {
    const offer = resourceBookings();
    if (!offer || typeof offer.bookingsIn !== 'function') return [];
    return offer.bookingsIn({
      from: event.startDate, to: event.endDate, fromTime: event.checkInTime || null, toTime: event.checkOutTime || null,
    });
  }

  /**
   * THE availability judgement of an event, at conversion, creation and update (rules 9, 10): `{ startDate, endDate, checkInTime, checkOutTime, excludeId? }` over
   * `propertyIds` (those the core already judged are left out by the caller).
   * → null | { status: 409, code: 'PRIVATIZATION_CONFLICTS', error, details: { properties[], resourceBookings[] } }
   */
  function judge(event, propertyIds) {
    const properties = takenProperties(event, propertyIds);
    // Multi-property-stays rule 11 — a multi stay blocks no resource: an outside booking never refuses it.
    const sessions = event.mode === 'multi' ? [] : outsideBookings(event);
    if (!properties.length && !sessions.length) return null;
    const parts = [];
    // A closure is named as one, never as another reservation (rule 10).
    const closed = new Set(properties.filter((p) => p.closed).map((p) => p.propertyId));
    const taken = new Set(properties.filter((p) => !p.closed).map((p) => p.propertyId));
    if (taken.size) parts.push(`${plural(taken.size, 'logement pris', 'logements pris')} par une autre réservation`);
    if (closed.size) parts.push(`${plural(closed.size, 'logement fermé', 'logements fermés')}`);
    if (sessions.length) parts.push(`${plural(sessions.length, 'séance extérieure', 'séances extérieures')} pendant l’événement`);
    return {
      status: 409,
      code: 'PRIVATIZATION_CONFLICTS',
      error: `${event.mode === 'multi' ? 'Séjour impossible' : 'Privatisation impossible'} : ${parts.join(' et ')}. Déplacez-les d’abord.`,
      details: { properties, resourceBookings: sessions },
    };
  }

  // The stored composition's properties over the row's own dates: the devis conversion, and (rule 29) a reservation a path other than the fiche save brings
  // to `kind='reservation'`. `alsoExcludeId` is a stay the row may legitimately stand beside (the keeper a set-aside copy returns to).
  // `channelOnly` — multi-property-stays rule 4 (amended 2026-12-10): a composed devis stored on a named channel (before the server refused it) is not converted as it is.
  // Only the conversion asks for it; every other reader of `refuse` reads dates and holds, and a channel is never « dates taken ».
  function refuse(devisRow, { alsoExcludeId = null, channelOnly = false } = {}) {
    const stored = model.stored(devisRow.id);
    if (!stored) return null;
    if (channelOnly) {
      const [channelProblem] = channelRefusal(devisRow.platform, 'devis');
      return channelProblem ? { status: 400, code: channelProblem.code, error: channelProblem.message } : null;
    }
    return judge(
      { ...devisRow, mode: stored.mode, excludeId: devisRow.id, alsoExcludeId },
      stored.properties.map((row) => row.propertyId),
    );
  }

  // Rule 30 — the properties a stored composed stay occupies (the « Lit bébé » stock a conversion or a « Rétablir » takes is judged over them), or null.
  function stockProperties(row) {
    const stored = model.stored(row.id);
    const ids = stored ? stored.properties.filter((p) => p.occupied).map((p) => Number(p.propertyId)) : [];
    return ids.length ? ids : null;
  }

  return { refuse, judge, takenProperties, carry: (fromId, toId) => model.carry(fromId, toId), stockProperties };
}

module.exports = { createConversion };
