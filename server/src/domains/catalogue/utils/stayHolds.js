/**
 * The ranges a live reservation holds on properties other than its own `propertyId`, declared with `ctx.stayHolds(source)`
 * (specs/reservations/domain-privatization.md rules 9, 11; SDK 2.41.0). A hold is a reservation seen from a property it does not sit on:
 * the same overlap, cleaning and iCal rules apply to it as to a stay of that property.
 *
 * `source({ propertyId | null, from, to })` answers, for `kind = 'reservation'` fiches only and never for the fiche's own lead property:
 *   [{ propertyId, reservationId, startDate, endDate, checkInTime, checkOutTime, occupied, label, exemptReservationId? }]
 * `heldStays` returns them in the shape of a reservation row (`id` is the holder's reservation id, `held: true`), so the consumers that read
 * `reservations` rows read these too.
 */

const { registry } = require('../../settings/ports/pluginHost');

function holdsOf({ propertyId = null, from, to }) {
  return registry.all()
    .filter((r) => r.stayHolds && registry.isLive(r.id))
    .flatMap((r) => {
      try {
        const held = r.stayHolds({ propertyId: propertyId == null ? null : Number(propertyId), from, to });
        return Array.isArray(held) ? held : [];
      } catch (err) {
        console.error(`[plugin:${r.id}] stay holds failed:`, err && err.message); // eslint-disable-line no-console
        return [];
      }
    });
}

function heldStays({ propertyId = null, from, to, excludeIds = [] } = {}) {
  const excluded = new Set((excludeIds || []).filter(Boolean).map(Number));
  return holdsOf({ propertyId, from, to })
    .filter((hold) => !excluded.has(Number(hold.reservationId)))
    .map((hold) => ({
      id: Number(hold.reservationId),
      propertyId: Number(hold.propertyId),
      startDate: hold.startDate,
      endDate: hold.endDate,
      checkInTime: hold.checkInTime || null,
      checkOutTime: hold.checkOutTime || null,
      occupied: hold.occupied !== false,
      label: hold.label || '',
      held: true,
    }));
}

// Every range a property is ever held on — the iCal export and the import's cover check publish and judge all of a feed, not a window.
const EVER = Object.freeze({ from: '0000-01-01', to: '9999-12-31' });

module.exports = { heldStays, holdsOf, EVER };
