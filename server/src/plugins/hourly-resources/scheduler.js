/**
 * The resource scheduler this plugin declares to the core (specs/guest-app/guest-app.md rules 28-31, SDK 2.26.0): the
 * slots of an hourly resource over a stay, and the authoritative check of the sessions a guest asks for. Built
 * on the plugin's own functions, so a guest sees exactly what the SAS picker and Calendrier › Ressources see:
 *   - occupancy = `occupancyModel.listForStay` — every guest session, every outside booking, every held slot,
 *     the stay's own sessions included (a guest order adds to them, it never replaces them);
 *   - slots = `availability.buildDays` / `validateBlock` — grid, opening, closed days, turnover, capacity,
 *     heat-up and retention, the past, check-in → check-out;
 *   - prices = `hourlyPricing` — the lodging's day rate, the evening rate after `hourlyEveningStart`.
 *
 * A customer's slot an absence refuses is `absent` (specs/pricing/hourly-absences.md).
 *
 * `canIgnite({ date, time })` is the caller's: whether someone is there to light a cold resource at
 * `start − heatUpMinutes` (rule 31). A slot it refuses is `staff`. No identity ever leaves this module.
 */

const sdk = require('../sdk');
const occupancyModel = require('./occupancyModel');
const schedulingModel = require('./schedulingModel');

const { eachDate } = schedulingModel;
const {
  buildDays, validateBlock, toAbsMinutes, minutesToTime, MINUTES_PER_DAY,
} = require('./availability');
const {
  normalizeConfig, slotPrice, toMinutes, eveningSupplement, eveningCreditOf, priceSessions,
} = require('./hourlyPricing');

const resourcesModel = sdk.coreModule('resourcesModel');
const { roundMoney } = sdk.coreModule('money');
const { toParisIso } = sdk.coreModule('stayWindow');
const { horizonUntil } = require('./horizon');
const { rateGridOf } = require('./bookingPricing');

const HOURLY = 'per_hour';

const dateOfAbsolute = (minutes) => new Date(Math.floor(minutes / MINUTES_PER_DAY) * 86400000).toISOString().slice(0, 10);

/**
 * `notBefore` = max(now, check-in), `notAfter` = check-out, in absolute minutes of the Paris wall clock. `heatFrom`
 * (hourly-resource-quantity-and-sas-scheduling.md rule 36) is the moment the heating can begin, when the caller counts it
 * from somewhere other than `notBefore`: the guest app passes the present moment. The resource's booking horizon ends
 * the window early (specs/gift-vouchers/gift-voucher-campaigns.md rule 51): a slot past it reads `closed`.
 */
function boundsOf(stay, now, heatFrom = null, resource = null, customerChannel = false) {
  const paris = toParisIso(now) || '';
  const nowAbs = toAbsMinutes(paris.slice(0, 10), paris.slice(11, 16));
  const checkIn = toAbsMinutes(stay.startDate, stay.checkInTime || '15:00');
  const checkOut = toAbsMinutes(stay.endDate || stay.startDate, stay.checkOutTime || '10:00');
  const horizonEnd = resource ? toAbsMinutes(horizonUntil(resource, now), '00:00') + MINUTES_PER_DAY : Infinity;
  const bounds = { notBefore: Math.max(checkIn, nowAbs), notAfter: Math.min(checkOut, horizonEnd) };
  // `customerChannel` (hourly-resource-booking-notice.md rule 2): the chooser is a customer, who gives the resource's booking notice from now.
  if (customerChannel) bounds.noticeFrom = nowAbs;
  if (heatFrom) {
    const heat = toParisIso(heatFrom) || '';
    bounds.heatFrom = toAbsMinutes(heat.slice(0, 10), heat.slice(11, 16));
  }
  return bounds;
}

const igniterOf = (canIgnite) => (typeof canIgnite === 'function'
  ? (minutes) => Boolean(canIgnite({ date: dateOfAbsolute(minutes), time: minutesToTime(minutes) }))
  : null);

const rateOf = (resource) => ({
  ...rateGridOf(resource, { external: false }),
  eveningStart: resource.hourlyEveningStart,
  slotMinutes: resource.slotDuration,
});

const asSession = (s) => ({ date: String((s && s.date) || ''), start: String((s && s.start) || ''), end: String((s && s.end) || '') });

function createScheduler(database) {
  const resources = resourcesModel.create(database);
  const occupancy = occupancyModel.create(database);
  const absenceModel = sdk.models.absences(database);
  // specs/pricing/hourly-absences.md rule 7 — a customer's choice only; the operator's screens pass neither flag.
  const absencesOf = (stay, asked) => (asked ? absenceModel.blockingRanges({ from: stay.startDate, to: stay.endDate || stay.startDate }) : []);

  /** The hourly resource, with the lodging's effective price, or null. */
  function hourlyResource(resourceId, propertyId) {
    return resources.list(Number(propertyId))
      .find((r) => Number(r.id) === Number(resourceId) && r.priceType === HOURLY) || null;
  }

  // `ignoreSessions` = `[{ date, start }]`: stored sessions of the stay itself that the request moves — they hold the bath no longer (a session is not its own neighbour).
  const occupancyOf = (resource, stay, ignoreSessions = []) => {
    const ignored = new Set((Array.isArray(ignoreSessions) ? ignoreSessions : []).map((s) => `${s.date}|${String(s.start || '').slice(0, 5)}`));
    return occupancy.listForStay({
      resourceId: resource.id, startDate: stay.startDate, endDate: stay.endDate, forReservationId: stay.id ?? null,
    }).filter((o) => !(ignored.size && o.kind === 'session' && stay.id != null && Number(o.reservationId) === Number(stay.id) && ignored.has(`${o.date}|${String(o.start || '').slice(0, 5)}`)));
  };

  /**
   * `ignoreSessions`: see `occupancyOf` — the session a guest moves is not in the way of its own new place.
   * → `{ resourceId, days: [{ date, closed, slots: [{ start, end, state, price }] }] }`, or null when the
   * resource is not an hourly resource of the lodging. `state ∈ free | evening | taken | closed | heating |
   * staff | past`; `evening` is a free slot that reaches the evening rate; `price` is the slot's gross price.
   */
  function slotsForStay({
    resourceId, propertyId, stay, now = new Date(), canIgnite = null, heatFrom = null, ignoreSessions = [], customerChannel = false, honourAbsences = false,
  }) {
    const resource = hourlyResource(resourceId, propertyId);
    if (!resource) return null;
    const rate = rateOf(resource);
    const eveningFrom = normalizeConfig(rate).eveningStart;
    const days = buildDays({
      resource,
      dayRate: resource.price,
      stayDates: eachDate(stay.startDate, stay.endDate),
      occupancy: occupancyOf(resource, stay, ignoreSessions),
      ...boundsOf(stay, now, heatFrom, resource, customerChannel),
      canIgnite: igniterOf(canIgnite),
      absences: absencesOf(stay, customerChannel || honourAbsences),
    });
    return {
      resourceId: Number(resource.id),
      horizonUntil: horizonUntil(resource, now),
      // The resource's own opening, for the thin bar of the day (guest-app rule 78): closed hours are greyed by the app.
      opening: { from: resource.openTime || '00:00', to: resource.closeTime || '23:59' },
      days: days.map((day) => ({
        date: day.date,
        closed: day.closed,
        slots: day.slots.map((slot) => ({
          start: slot.start,
          end: slot.end,
          state: slot.state === 'free' && toMinutes(slot.end) > eveningFrom ? 'evening' : slot.state,
          // The slot's band and its evening difference (guest-app rule 84): the app words them, the plugin prices them.
          band: toMinutes(slot.end) > eveningFrom ? 'evening' : 'day',
          supplement: slot.supplement,
          price: slotPrice(slot.start, slot.end, rate),
        })),
      })),
    };
  }

  /**
   * The authoritative check of the sessions of one request (rule 29), in their order:
   * `{ ok, results: [{ date, start, end, ok, reason? }] }`, or null when the resource is not hourly here.
   * Taken in time order, each against the planning plus the sessions accepted before it: a session of the
   * request occupies the resource and keeps it warm for the next one, and a session warm only thanks to one
   * that was refused is judged cold — its ignition is checked again.
   * `reason ∈ duration | closed | past | taken | heating | staff`.
   * `ignoreSessions` = `[{ date, start }]`: stored sessions of the stay itself that the request moves — they hold the bath no longer
   * (guest-app-arrival-time rule 33: a session moved later is not its own neighbour). `alreadyHeating` (guest-bath-session-move rule 2): the
   * resource is heating for the session being moved — the heat-up (and the customer's booking notice) is not asked again and nobody has to light it; every other judgement stands.
   * `customerChannel`: the sessions are a customer's choice, so the resource's `bookingNoticeHours` applies to a cold one (hourly-resource-booking-notice.md)
   * and the operator's absences refuse (hourly-absences.md rules 5-7). `honourAbsences`: a customer's choice the booking notice does not bind (the arrival
   * hour's moves); with `alreadyHeating`, the ignition is not judged against the absences either.
   */
  function validateSessions({
    resourceId, propertyId, stay, sessions = [], now = new Date(), canIgnite = null, heatFrom = null, ignoreSessions = [], alreadyHeating = false, customerChannel = false, honourAbsences = false,
  }) {
    const resource = hourlyResource(resourceId, propertyId);
    if (!resource) return null;
    const bounds = boundsOf(stay, now, heatFrom, resource, customerChannel);
    if (alreadyHeating) {
      bounds.heatFrom = -Infinity;
      delete bounds.noticeFrom;
    }
    const stored = occupancyOf(resource, stay, ignoreSessions);
    const ignite = alreadyHeating ? null : igniterOf(canIgnite);
    const absences = absencesOf(stay, customerChannel || honourAbsences);
    const asked = (Array.isArray(sessions) ? sessions : []).map(asSession);
    const startOf = (s) => toAbsMinutes(s.date, s.start) || 0;
    const order = asked.map((session, index) => ({ session, index })).sort((a, b) => startOf(a.session) - startOf(b.session));
    const accepted = [];
    const results = [];
    order.forEach(({ session, index }) => {
      const verdict = validateBlock({
        resource, block: session, occupancy: [...stored, ...accepted], ...bounds, canIgnite: ignite, neighbours: asked.filter((other) => other !== session), absences, ignitionAsked: !alreadyHeating,
      });
      results[index] = { ...session, ok: verdict.ok, ...(verdict.ok ? {} : { reason: verdict.reason }) };
      if (verdict.ok) accepted.push(session);
    });
    return { ok: results.every((r) => r.ok), results };
  }

  /**
   * The evening supplement of an order's sessions (guest-app rules 81-83): the evening of the hours that no line of the order already bills.
   * The sessions beyond the hours the stay holds are the order's own line, priced from its sessions by the engine, ranks and evening included, so the
   * supplement never bills that evening again; what is left is the evening of the hours the stay holds (sold at the day rate) and of the offered
   * minutes (hourly-extra-hour-rates rule 37). `split` = `{ placed, rest, rankAfterMinutes, freeLeftMinutes, freeUsedMinutes }` is the order's own cut of its
   * sessions (loop r2 R2-2); without it every session is read as the order's line and `lineGain` = `{ amount, hours }` is the credit: what the line bills above
   * the same hours in the day band.
   */
  function orderSupplement({
    resourceId, propertyId, sessions = [], lineGain = {}, split = null,
  }) {
    const resource = hourlyResource(resourceId, propertyId);
    if (!resource) return 0;
    const grid = {
      ...rateGridOf(resource, { external: false }),
      eveningStart: resource.hourlyEveningStart || null,
      slotMinutes: Number(resource.slotDuration || 60),
      anyStart: true,
    };
    const asked = (Array.isArray(sessions) ? sessions : []).map(asSession);
    if (split) {
      const rest = priceSessions((split.rest || []).map(asSession), grid, Number(split.freeLeftMinutes) || 0, { firstRankAfterMinutes: Number(split.rankAfterMinutes) || 0 });
      const held = eveningSupplement((split.placed || []).map(asSession), grid, Number(split.freeUsedMinutes) || 0);
      return Math.max(0, roundMoney(held + rest.freeSupplement));
    }
    const credit = eveningCreditOf({ amount: Number(lineGain.amount) || 0, sessions: asked, hours: Number(lineGain.hours) || 0 }, grid, 0);
    return Math.max(0, roundMoney(eveningSupplement(asked, grid) - credit));
  }

  // The evening of a moved session (specs/guest-app/guest-bath-session-move.md rules 10-11), read as the arrival SAS reads it.
  const scheduling = schedulingModel.create(database);

  return {
    slotsForStay, validateSessions, orderSupplement, eveningNeed: scheduling.eveningNeed, eveningLines: scheduling.eveningLines,
  };
}

module.exports = { createScheduler };
