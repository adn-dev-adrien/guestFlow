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

// Loop r5 bath-slots-9 — a session the stay already holds is kept as it was booked, whatever today's opening hours, grid or minimum say: it holds its slot and its
// ticks, and (unsold) is priced with the valid sessions so ranks and free minutes are taken once. `selected.storedSessions` is what the save found stored for the resource.
const sessionKeyOf = (s) => `${String((s && s.date) || '').slice(0, 10)}|${String((s && s.start) || '').slice(0, 5)}|${String((s && s.end) || '').slice(0, 5)}`;
// Lengthening a stored session on the same start is allowed (resource-ignition-task rule 9) as long as the part it adds is itself in today's hours and on the grid.
function lengthenedStored(s, stored, resource) {
  const from = stored.find((t) => String(t.date).slice(0, 10) === String(s.date).slice(0, 10) && String(t.start).slice(0, 5) === String(s.start).slice(0, 5));
  if (!from) return null;
  const slot = Math.max(1, Number(resource.slotDuration) || 30);
  const addedFrom = toMinutes(from.end);
  const addedTo = toMinutes(s.end);
  // Shortening on the same start adds no out-of-hours part (rule 9 « durée à début égal »): it is kept as asked.
  if (addedTo < addedFrom && addedTo > toMinutes(s.start)) return { ...from, end: s.end };
  if (!(addedTo > addedFrom)) return null;
  if (resource.openTime && addedFrom < toMinutes(resource.openTime)) return null;
  if (resource.closeTime && addedTo > toMinutes(resource.closeTime)) return null;
  // Only the added part must sit on today's grid: an off-grid stored session keeps its own start and end.
  if ((addedTo - addedFrom) % slot !== 0) return null;
  return { ...from, end: s.end };
}
function keptStoredSessions(selected, sessions, valid, resource) {
  const stored = Array.isArray(selected && selected.storedSessions) ? selected.storedSessions : [];
  if (stored.length === 0) return [];
  const priced = new Set(valid.map(sessionKeyOf));
  const storedByKey = new Map(stored.map((s) => [sessionKeyOf(s), s]));
  const seen = new Set();
  const kept = [];
  sessions.forEach((s) => {
    const key = sessionKeyOf(s);
    if (priced.has(key) || seen.has(key)) return;
    seen.add(key);
    if (storedByKey.has(key)) kept.push(storedByKey.get(key));
    else {
      const longer = lengthenedStored(s, stored, resource);
      if (longer) kept.push(longer);
    }
  });
  return kept;
}
// Loop r5 round 5 — the hours a kept session holds are hours the stay carries: they count in the line's quantity (a floor on a sold line, billed at the following-hours rate on an unsold one).
const keptHoursOf = (kept) => round2(kept.reduce((sum, s) => sum + Math.max(0, toMinutes(s && s.end) - toMinutes(s && s.start)), 0) / 60);
const byWhen = (a, b) => String(a.date).localeCompare(String(b.date)) || toMinutes(a.start) - toMinutes(b.start);

function createHourlyContributor() {
  return {
    id: 'hourly-resources',
    priceTypes: ['per_hour'],
    priceLine({ resource, selected, sold }) {
      if (!schedulable(resource)) return null;
      const sessions = Array.isArray(selected && selected.sessions) ? selected.sessions : [];
      const declared = Math.max(0, Number(selected && selected.quantity) || 0);
      const pricingCfg = {
        ...rateGridOf(resource, { external: false }),
        eveningStart: resource.hourlyEveningStart,
        slotMinutes: resource.slotDuration,
        openTime: resource.openTime,
        closeTime: resource.closeTime,
        minMinutes: resource.minimumUsageMinutes,
      };
      const priced = sessions.length > 0
        ? priceSessions(sessions, pricingCfg, resource.freeMinutes, { firstRankAfterMinutes: rankAfterMinutesOf(selected, sessions) })
        : null;

      const kept = priced ? keptStoredSessions(selected, sessions, priced.validSessions, resource) : [];

      if (priced && priced.validSessions.length > 0) {
        const placed = priced.totalHours;
        const keptHours = keptHoursOf(kept);
        const quantity = sold ? round2(Math.max(declared, placed + keptHours)) : round2(placed + keptHours);
        const extra = { sessions: kept.length > 0 ? [...priced.validSessions, ...kept].sort(byWhen) : priced.validSessions, scheduledHours: placed, detail: detailOf(placed, quantity) };
        // Sold: the engine bills the sold hours through the lock; the sessions only say when.
        if (sold) return { quantity, extra, dayRates: soldDayRates(resource, quantity) };
        // The evening supplement of the offered minutes is not the line's (rule 37): a saved line replays its free minutes at 0, so that supplement is billed on
        // its own — by the arrival SAS's evening component, or by the charge of an app order (rule 38).
        const all = kept.length > 0 ? priceSessions([...priced.validSessions, ...kept], pricingCfg, resource.freeMinutes, { firstRankAfterMinutes: rankAfterMinutesOf(selected, sessions), exempt: new Set(kept) }) : priced;
        const totalPrice = Math.max(0, round2(all.totalPrice - all.freeSupplement));
        const billedUnits = round2(all.billedHours);
        return {
          quantity,
          unitPrice: billedUnits > 0 ? round2(totalPrice / billedUnits) : 0,
          billedUnits,
          totalPrice,
          extra,
        };
      }

      // No usable session (none yet, or a resource reconfigured under a saved booking): the hours are
      // still what was sold — derived from the sessions when no quantity came with them.
      const keptFloor = keptHoursOf(kept);
      const quantity = declared > 0
        ? Math.max(declared, keptFloor)
        : round2(sessions.reduce((sum, s) => sum + Math.max(0, toMinutes(s && s.end) - toMinutes(s && s.start)), 0) / 60);
      const extra = { ...(kept.length > 0 ? { sessions: kept.sort(byWhen) } : {}), scheduledHours: 0, detail: detailOf(0, quantity) };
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
