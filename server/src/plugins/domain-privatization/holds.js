/**
 * What a privatization closes to everybody else (specs/reservations/domain-privatization.md rules 9, 11, 12), declared to the core with
 * `ctx.stayHolds` and `ctx.resourceHolds`. Only reservations hold anything: a devis blocks nothing (rule 10).
 *
 *   stayHolds({ propertyId | null, from, to })     → one hold per property of the privatization except the fiche's own lead property
 *                                                    (the core already reads the fiche on it), read as a stay by every availability consumer
 *   resourceHolds({ resourceId, from, to })        → one row per day and per unit of the resource's `quantity` over the event, opening hours
 *                                                    untouched; `exemptReservationId` lets the event's own guest app and fiche through
 */

const LAST_MINUTE = '23:59';

const nameOf = (row) => `${row.firstName || ''} ${row.lastName || ''}`.trim() || `#${row.id}`;

function addDays(iso, days) {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function createHolds({ db, model }) {
  const resourceOf = (id) => db.prepare('SELECT quantity, priceType FROM read_resources WHERE id = ?').get(Number(id));

  function stayHolds({ propertyId = null, from, to }) {
    if (!from || !to) return [];
    return model.eventsIn(from, to).flatMap((event) => event.properties
      .filter((row) => Number(row.propertyId) !== Number(event.propertyId))
      .filter((row) => propertyId == null || Number(row.propertyId) === Number(propertyId))
      .map((row) => ({
        propertyId: Number(row.propertyId),
        reservationId: Number(event.id),
        startDate: event.startDate,
        endDate: event.endDate,
        checkInTime: event.checkInTime || null,
        checkOutTime: event.checkOutTime || null,
        occupied: row.occupied,
        label: `${event.mode === 'multi' ? 'Séjour multi-logements' : 'Privatisation'} ${nameOf(event)}`,
      })));
  }

  // The event runs from its check-in on the arrival day to its check-out on the departure day.
  function resourceHolds({ resourceId, from, to }) {
    if (!from || !to) return [];
    const resource = resourceOf(resourceId);
    if (!resource || resource.priceType !== 'per_hour') return [];
    const units = Math.max(1, Number(resource.quantity) || 1);
    const rows = [];
    // Multi-property-stays rule 11 — a multi stay holds its chosen properties only: every resource stays on sale.
    for (const event of model.eventsIn(from, to).filter((e) => e.mode !== 'multi')) {
      const label = `Privatisation ${nameOf(event)}`;
      for (let date = event.startDate; date <= event.endDate; date = addDays(date, 1)) {
        if (date < from || date > to) continue;
        const start = date === event.startDate ? (event.checkInTime || '15:00') : '00:00';
        const end = date === event.endDate ? (event.checkOutTime || '10:00') : LAST_MINUTE;
        for (let unit = 0; unit < units; unit += 1) {
          rows.push({
            date, start, end, reservationId: Number(event.id), label, exemptReservationId: Number(event.id),
          });
        }
      }
    }
    return rows;
  }

  return { stayHolds, resourceHolds };
}

module.exports = { createHolds };
