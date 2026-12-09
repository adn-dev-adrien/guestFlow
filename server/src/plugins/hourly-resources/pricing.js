/**
 * The `per_hour` price-line contributor (specs/plugins/plugins-phase-3c-hourly-resources.md rule 11).
 *
 * A resource that shows on the planning is sold by the hour and placed on real slots:
 *   - unsold, with sessions placed: priced from the time-banded grid (day and evening rates, minus the
 *     free minutes, applied once);
 *   - unsold without a valid session: the hours priced as the same hours placed in the day band (first-hour rate, then the following-hours rate, ranks after the free minutes), unless they cannot fit the day band, which keeps the engine's plain-quantity figure;
 *   - sold: a plain quantity of hours billed by the engine through the locked snapshot, so placing the hours never re-prices it
 *     (specs/resources/hourly-resource-quantity-and-sas-scheduling.md rules 30–31).
 * A `per_hour` resource that does not show on the planning is left to the engine (`null`).
 */

const { priceSessions, toMinutes, normalizeConfig } = require('./hourlyPricing');
const { rateGridOf } = require('./bookingPricing');
const { sessionModesOf } = require('./sessionQuote');

const schedulable = (resource) => Number(resource.showsPlanningCard || 0) === 1;
const sdk = require('../sdk');
const { roundMoneyOrZero: round2 } = sdk.coreModule('money');
const hours = (value) => `${String(round2(value)).replace('.', ',')} h`;

// What the summary says under the line: nothing once every hour sold sits on a slot.
function detailOf(placed, sold) {
  if (sold <= 0 || placed >= sold) return undefined;
  if (placed <= 0) return 'À planifier';
  return `${hours(placed)} / ${hours(sold)} planifiées`;
}

// specs/resources/hourly-extra-hour-rates.md rule 8 — what a sold line follows when its hours change: the day-band rates of today's guest grid, when
// the hours fit the day band. The engine prices the change as `D(target) − D(sold)` (first hour at the first-hour rate, the rest at the following rate).
function soldDayRates(resource, hoursAsked) {
  const dayBand = sessionModesOf(resource, { period: 'week' }).find((mode) => mode.band === 'day');
  if (!dayBand || Number(hoursAsked) * 60 > dayBand.lengthMinutes) return undefined;
  const { dayRate, dayNextRate } = normalizeConfig(rateGridOf(resource, { external: false }));
  return { first: dayRate, next: dayNextRate };
}

// Loop r3 R3-2 — the rank origin of a line: asked on the line, else stored on its sessions (a saved row replays as it was priced).
function rankAfterMinutesOf(selected, sessions) {
  return Math.max(0, Number(selected && selected.rankAfterMinutes) || 0, ...sessions.map((s) => Number(s && s.rankAfterMinutes) || 0));
}

function createHourlyContributor() {
  return {
    id: 'hourly-resources',
    priceTypes: ['per_hour'],
    priceLine({ resource, selected, sold }) {
      if (!schedulable(resource)) return null;
      const sessions = Array.isArray(selected && selected.sessions) ? selected.sessions : [];
      const declared = Math.max(0, Number(selected && selected.quantity) || 0);
      const priced = sessions.length > 0
        ? priceSessions(sessions, {
          ...rateGridOf(resource, { external: false }),
          eveningStart: resource.hourlyEveningStart,
          slotMinutes: resource.slotDuration,
          // specs/resources/resource-hourly-scheduling.md rule 30 — pricing never judges placement: a posted or stored session is priced where it is (cut where the price changes when it is
          // off the grid), never dropped for its hours, its step or its length; placement is judged where the occupancy is.
          anyStart: true,
        }, resource.freeMinutes, { firstRankAfterMinutes: rankAfterMinutesOf(selected, sessions) })
        : null;

      if (priced && priced.validSessions.length > 0) {
        const placed = priced.totalHours;
        const quantity = sold ? round2(Math.max(declared, placed)) : placed;
        const extra = { sessions: priced.validSessions, scheduledHours: placed, detail: detailOf(placed, quantity) };
        // Sold: the engine bills the sold hours through the lock; the sessions only say when.
        if (sold) return { quantity, extra, dayRates: soldDayRates(resource, quantity) };
        // The evening supplement of the offered minutes is not the line's (rule 37): a saved line replays its free minutes at 0, so that supplement is billed on
        // its own — by the arrival SAS's evening component, or by the charge of an app order (rule 38).
        const totalPrice = Math.max(0, round2(priced.totalPrice - priced.freeSupplement));
        return {
          quantity,
          unitPrice: priced.billedHours > 0 ? round2(totalPrice / priced.billedHours) : 0,
          billedUnits: priced.billedHours,
          totalPrice,
          extra,
        };
      }

      // No usable session (none yet, or a resource reconfigured under a saved booking): the hours are
      // still what was sold — derived from the sessions when no quantity came with them.
      const quantity = declared > 0
        ? declared
        : round2(sessions.reduce((sum, s) => sum + Math.max(0, toMinutes(s && s.end) - toMinutes(s && s.start)), 0) / 60);
      const extra = { scheduledHours: 0, detail: detailOf(0, quantity) };
      if (sold) return { quantity, extra, dayRates: soldDayRates(resource, quantity) };
      if (!(quantity > 0)) return { quantity, extra };
      // Hours that cannot fit the day band (the dateless day session would be refused out of band) keep the engine's plain-quantity figure.
      const dayBand = sessionModesOf(resource, { period: 'week' }).find((mode) => mode.band === 'day');
      if (!dayBand || quantity * 60 > dayBand.lengthMinutes) return { quantity, extra };
      // specs/resources/hourly-extra-hour-rates.md rule 8 — hours not yet placed are priced as the same hours placed in the day band: the first hour at the
      // first-hour rate, the following ones at the following-hours rate, the rank starting after the free minutes.
      const { dayRate, dayNextRate } = normalizeConfig(rateGridOf(resource, { external: false }));
      const paid = Math.max(0, round2(quantity - Math.max(0, Number(resource.freeMinutes) || 0) / 60));
      const totalPrice = Math.max(0, round2(dayRate * Math.min(1, paid) + dayNextRate * Math.max(0, paid - 1)));
      return {
        quantity,
        unitPrice: paid > 0 ? round2(totalPrice / paid) : totalPrice,
        billedUnits: paid,
        totalPrice,
        extra,
      };
    },
  };
}

module.exports = { createHourlyContributor, detailOf };
