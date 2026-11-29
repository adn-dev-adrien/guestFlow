/**
 * What the tiles of a multi fiche say about each property over the dates (specs/reservations/multi-property-stays.md rule 7): taken or free, judged by the
 * core's `validateAvailability` exactly as for a one-property stay (overlap, cleaning window, closures). Reads nothing the conversion does not already read.
 */

function createAvailabilityPreview({ model, conversion }) {
  /**
   * `(event, propertyIds?)` → `[{ propertyId, taken: { label, startDate, endDate } | null }]`, one entry per property of the establishment (or of `propertyIds`).
   * Without dates every property is free. `event.excludeId` is the fiche being edited, which never takes a property from itself.
   */
  function availabilityOf(event, propertyIds = null) {
    const ids = propertyIds || model.establishmentProperties().map((p) => p.id);
    if (!event.startDate || !event.endDate) return ids.map((propertyId) => ({ propertyId, taken: null }));
    const taken = new Map();
    conversion.takenProperties(event, ids).forEach((entry) => {
      if (!taken.has(entry.propertyId)) taken.set(entry.propertyId, { label: entry.guestName || entry.label, startDate: entry.startDate, endDate: entry.endDate });
    });
    return ids.map((propertyId) => ({ propertyId, taken: taken.get(propertyId) || null }));
  }

  return { availabilityOf };
}

module.exports = { createAvailabilityPreview };
