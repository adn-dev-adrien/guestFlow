/**
 * What another plugin may ask of the outside bookings of an hourly resource (rules 25, 29, 44-45, 53 of the campaigns spec), declared with
 * `ctx.resourceBookingOffer` and handed out as `ctx.core.resourceBookingOffer()`. It names no instrument of payment: a session is paid, in whole or in
 * part, by a prepaid tender some plugin holds, and what remains by a link.
 *
 *   freeSlots({ resourceId, from, to, minutes, band?, includeTaken?, excludeHoldRef?, now? })  → { horizonUntil, days: [{ date, slots: [{ start, end, taken? }] }] }
 *       the starts of a session of `minutes` the resource can take, inside its opening days and hours, on its grid, with its capacity, turnover, thermal readiness,
 *       existing bookings and active holds, never past the resource's booking horizon; `band` keeps the starts before (`day`) or from (`evening`) the evening switch;
 *       `includeTaken` also lists, marked `taken: true`, the starts that fit the opening hours but are taken by a booking or a hold (specs/site/site-outside-resource-booking.md rule 6); `excludeHoldRef` is the asker's own hold, which does not take its own slot
 *   quote({ resourceId, date, start, coveredBand, coveredMinutes, coveredPeriod?, extraMinutes, excludeHoldRef?, offeredHour?, memo?, judgeHeat?, weekendWindow?, now? }) → { ok: true, endTime, session, twoHours, extra } | { ok: false, code, message }
 *       the engine's price of a session placed at `start`: `coveredMinutes` first (already paid for in `coveredBand`, at the rank they take), then `extraMinutes` after
 *       them, their ranks continuing; `session.supplementCents` is what the covered slices cost above their band's price (a covered day session run into the evening, rule 45); `excludeHoldRef` is the buyer's own hold, which does not count against the doubled block (rule 17); `offeredHour` freezes the rule-17 decision of a choice already confirmed (`true`: the doubled block must still be free, else `OFFERED_HOUR_UNAVAILABLE`; `false`: not doubled, whatever has been freed since; `null`: decided now); `coveredPeriod: null` is a session with no reference period (the website's): no supplement, judged by its own placed price; `judgeHeat: false` is a payment's reading, which does not refuse the hour for the heating delay; `weekendWindow` is the window a prepaid sale or an order was sold with (specs/resources/hourly-weekend-window.md rules 8-9; none → the resource's); `memo` is a Map a caller pricing a long list of starts hands in so the same figure is asked of the engine once
 *   hold({ resourceId, date, start, end, ref, minutes?, now? }) → { ok: true, expiresAt } | { ok: false, code: 'SLOT_TAKEN', message }
 *   release(ref)
 *   bookingsIn({ from, to, fromTime?, toTime? }) → [{ bookingId, resourceId, resourceName, date, start, end, clientName }]   the outside bookings (no stay) whose day is in [from, to], both included; with `fromTime` / `toTime` (HH:MM) only those that overlap check-in on `from` → check-out on `to` (optional member of the offer)
 *   limits({ resourceId }) → { ok: true, stepMinutes, minMinutes, maxMinutes, maxPeople, equipment: { articleRef, label, included } | null } | { ok: false, code, message }   what a session of the resource may ask: the step and the shortest of its grid, the longest the opening hours hold, the party (20 when none is set), the equipment per person (specs/resources/per-person-equipment.md rule 1)
 *   weekendWindow({ resourceId }) → the weekend window in force on the resource, `{ startDay, startTime, endDay, endTime, holidays }` | null; `weekendText({ resourceId, band?, period?, lang? })` → the sentence that says it (specs/resources/hourly-weekend-window.md rule 12), optional members
 *   equipmentFor({ resourceId, people?, count?, customer?, fulfilmentRef?, propertyId? }) → { ok: true, units, label, line } | { ok: false, code, message }   the equipment a party owes (rules 5-7): `line` is the priced fulfilment the booking carries under `role: 'equipment'`, null when nothing is billed
 *   bookOutside({ resourceId, date, start, end, customer: { firstName?, lastName?, name?, email (required), phone?, language? }, people?, peopleLocked?, fulfilments, lines, tenders, holdRef?, channel, terms?, actor?, acceptedTotalCents?, discount?, atPayment?, billing?: { street, postcode, city, country }, weekendWindow?, now? })
 *     `discount: { cents, label }` is a promo code's discount, judged by the caller on `acceptedTotalCents` (the total before it): the sale stores each line at its discounted price (specs/site/promo-codes.md rule 14)
 *       → { ok: true, bookingId, saleId } | { ok: false, code, message }   everything in one transaction, or nothing; the customer becomes the booking's client record (the one of that e-mail, completed and renamed by what was typed, or a new one: specs/resources/outside-booking-client-record.md rules 11-13), `EMAIL_REQUIRED` / `EMAIL_INVALID` before anything is written; `people` is the party declared, for information
 *       (specs/site/site-outside-resource-booking.md rule 26); a booking of the channel `site` or `mon-bain` tells the operator once it is written (rule 23) — called
 *       inside the caller's own transaction it tells nobody, and returns `announce()` for the caller to run after its outermost transaction has committed (it also issues the invoice
 *       of a session paid through a payment link: online-sale-invoices rule 1)
 *
 * `atPayment: true` is the booking of a payment already taken: the hour is judged by what is booked and by the past, never by the heating delay. A line may carry `confirmed: true`
 * (what the buyer was sold at confirmation), which keeps it sellable outside a stay even if the catalogue has since switched that off.
 *
 * Priced lines are the engine's: `fulfilments` are the lines `quote` answered (`role: 'session' | 'extra'`), `lines` are `{ articleRef, quantity }` options. `tenders` are
 * `{ method: 'prepaid', source, ref, label, covers: [{ role | articleRef, amountCents }] }` — which line each prepaid cent pays — and `{ method: 'card', amountCents, source }`,
 * what a card payment of the remainder brought (a payment link).
 */

const sdk = require('../sdk');
const { eachDate } = require('./schedulingModel');
const {
  buildDays, validateBlock, isAllowedStart, toAbsMinutes, MINUTES_PER_DAY,
} = require('./availability');
const { toMinutes } = require('./hourlyPricing');
const { periodOf, windowOf, weekendWindowText } = require('./weekendWindow');
const { sessionModesOf, isBanded } = require('./sessionQuote');
const { rateGridOf } = require('./bookingPricing');
const { horizonUntil } = require('./horizon');
const { HOLD_MINUTES } = require('./holdsModel');
const { bookedNotice } = require('./sessionNotices');
const { createEquipment, billedUnits, EXTRA_PERSON_LABEL } = require('./equipment');
const { namesOf } = require('./clientNames');

const { toParisIso } = sdk.coreModule('stayWindow');

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const CHANNELS = Object.freeze({ 'mon-bain': 'Mon bain', site: 'site', 'guest-app': 'appli du séjour' });
const ANNOUNCED_CHANNELS = Object.freeze(['site', 'mon-bain']);
const DEFAULT_MAX_PEOPLE = 20;
const SLOT_TAKEN = 'Ce créneau n’est plus libre.';
const LINE_FIELDS = Object.freeze(['label', 'detail', 'quantity', 'unitCents', 'totalCents', 'catalogueCents', 'offered', 'vatClass', 'components', 'fulfilmentRef']);

const refuse = (code, message) => ({ ok: false, code, message });
const timeOf = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const sessionRefOf = (bookingId) => `hourly-slot:${Number(bookingId)}`;
const extraRefOf = (bookingId) => `${sessionRefOf(bookingId)}:extra`;
const offeredRefOf = (bookingId) => `${sessionRefOf(bookingId)}:offered`;
const equipmentRefOf = (bookingId) => `${sessionRefOf(bookingId)}:equipment`;
const FULFILMENT_REFS = Object.freeze({
  session: sessionRefOf, extra: extraRefOf, offered: offeredRefOf, equipment: equipmentRefOf,
});
const REASONS = Object.freeze({
  taken: SLOT_TAKEN, closed: 'Ce créneau est hors des horaires de la ressource.', past: 'Ce créneau est passé.', heating: 'Ce créneau est trop proche pour chauffer la ressource.',
  duration: 'Durée ou heure de début invalide pour cette ressource.', staff: SLOT_TAKEN, absent: SLOT_TAKEN,
});
// The refusals a customer reads as « taken »: nobody is told that nobody is there (specs/pricing/hourly-absences.md rule 9).
const READS_AS_TAKEN = Object.freeze(new Set(['taken', 'staff', 'absent']));

// specs/resources/outside-booking-client-record.md rules 11-12 — the e-mail of an outside booking, and the phone as a client record keeps it
// (a number that does not read as one is dropped: the money is already taken, the booking must not fail on it).
const { isValidEmailAddress } = sdk.coreModule('emailAddress');
const phoneOf = (value) => {
  const trimmed = String(value || '').trim();
  const normalized = trimmed.replace(/[\s().-]/g, '');
  if (!trimmed) return '';
  return (normalized.startsWith('+') ? /^\+[0-9]{8,15}$/ : /^[0-9]{10,15}$/).test(normalized) ? trimmed : '';
};

function createOutsideOffer({
  db, bookings, occupancy, holds, standaloneSale = () => sdk.coreModule('standaloneSale'), clients = () => sdk.core.clients, terms = null, notify = () => {}, invoiceAtPayment = null, now = () => new Date(),
}) {
  const resourceOf = (resourceId) => db.prepare('SELECT * FROM read_resources WHERE id = ?').get(Number(resourceId)) || null;
  const equipment = createEquipment({ db, standaloneSale });
  const absenceModel = sdk.models.absences(db);
  const absencesOn = (from, to, asked) => (asked ? absenceModel.blockingRanges({ from, to }) : []);
  const offerable = (resourceId) => {
    const resource = resourceOf(resourceId);
    return resource && isBanded(resource) ? resource : null;
  };
  const clockOf = (at) => (at instanceof Date ? at : now());
  const absNow = (at) => {
    const paris = toParisIso(at) || '';
    return toAbsMinutes(paris.slice(0, 10), paris.slice(11, 16));
  };
  const todayOf = (at) => (toParisIso(at) || '').slice(0, 10);

  // The bounds every read and the commit judge a block by: not before now, never past the resource's horizon.
  // `customerChannel` opts into the resource's booking notice (specs/resources/hourly-resource-booking-notice.md rule 2): counted from now.
  const boundsOf = (resource, at, customerChannel = false) => ({
    notBefore: absNow(at),
    notAfter: toAbsMinutes(horizonUntil(resource, at), '00:00') + MINUTES_PER_DAY,
    ...(customerChannel ? { noticeFrom: absNow(at) } : {}),
  });

  const eveningStartOf = (resource) => (resource.hourlyEveningStart ? toMinutes(resource.hourlyEveningStart) : null);

  function freeSlots({
    resourceId, from, to, minutes, band = null, includeTaken = false, excludeHoldRef = null, customerChannel = false, now: at,
  }) {
    const resource = offerable(resourceId);
    if (!resource) return refuse('RESOURCE_UNAVAILABLE', 'Cette ressource ne se réserve pas à l’heure.');
    const clock = clockOf(at);
    const horizon = horizonUntil(resource, clock);
    const lo = from > todayOf(clock) ? from : todayOf(clock);
    const hi = to < horizon ? to : horizon;
    const result = { ok: true, horizonUntil: horizon, days: [] };
    if (!ISO_DATE.test(String(from)) || !ISO_DATE.test(String(to)) || !Number.isInteger(minutes) || minutes <= 0 || lo > hi) return result;
    const dates = eachDate(lo, hi);
    const taken = occupancy.listForStay({
      resourceId: resource.id, startDate: lo, endDate: dates[dates.length - 1], excludeHoldRef,
    });
    const bounds = boundsOf(resource, clock, customerChannel);
    const absences = absencesOn(lo, dates[dates.length - 1], customerChannel);
    const evening = eveningStartOf(resource);
    const days = buildDays({
      resource, dayRate: resource.price, stayDates: dates, occupancy: taken, sessionMinutes: minutes, ...bounds,
    });
    days.forEach((day) => {
      const slots = day.slots
        .filter((slot) => {
          if (!band || evening === null) return true;
          return band === 'evening' ? toMinutes(slot.start) >= evening : toMinutes(slot.start) < evening;
        })
        .map((slot) => ({ start: slot.start, end: timeOf(toMinutes(slot.start) + minutes) }))
        .flatMap((slot) => {
          const block = { date: day.date, start: slot.start, end: slot.end };
          // Rule 11 — the slot the buyer holds already goes through.
          const verdict = validateBlock({
            resource, block, occupancy: taken, ...bounds, absences: startsOwnHold(resource, block, excludeHoldRef) ? [] : absences,
          });
          if (verdict.ok) return [slot];
          return includeTaken && READS_AS_TAKEN.has(verdict.reason) ? [{ ...slot, taken: true }] : [];
        });
      if (slots.length) result.days.push({ date: day.date, slots });
    });
    return result;
  }

  function limits({ resourceId }) {
    const resource = offerable(resourceId);
    const modes = resource ? sessionModesOf(resource, { period: 'any' }).filter((mode) => mode.sellable) : [];
    if (!modes.length) return refuse('RESOURCE_UNAVAILABLE', 'Cette ressource ne se réserve pas à l’heure.');
    return {
      ok: true,
      stepMinutes: modes[0].slotMinutes,
      minMinutes: modes[0].minimumMinutes,
      maxMinutes: toMinutes(resource.closeTime || '23:59') - toMinutes(resource.openTime || '00:00'),
      maxPeople: Number(resource.sessionMaxPeople) > 0 ? Number(resource.sessionMaxPeople) : DEFAULT_MAX_PEOPLE,
      equipment: equipmentOf(resource),
    };
  }

  // Rule 1 — `{ label, included }` of the resource's equipment per person, or null when it has none (rule 2).
  function equipmentOf(resource) {
    const found = equipment.of(resource);
    return found ? { articleRef: found.articleRef, label: found.label, included: found.included } : null;
  }

  /**
   * Rules 5-7 — the equipment an OUTSIDE session owes for `people` (or a hosted one for `count`): the units the engine bills and the priced line the sale takes, `ref` naming it
   * (`fulfilmentRef`). `people` missing prices the party the price already includes (an old connector sends none): no equipment line. → `{ ok, units, label, line|null }` | refusal.
   */
  function equipmentFor({
    resourceId, people = null, count = 0, customer = 'external', fulfilmentRef = null, propertyId = null,
  }) {
    const resource = offerable(resourceId);
    if (!resource) return refuse('RESOURCE_UNAVAILABLE', 'Cette ressource ne se réserve pas à l’heure.');
    const found = equipment.of(resource);
    if (!found) return { ok: true, units: 0, label: null, line: null };
    const units = billedUnits({
      customer, people: people === null || people === undefined ? found.included : people, count, included: found.included,
    });
    const label = customer === 'hosted' ? found.label : EXTRA_PERSON_LABEL;
    if (units === 0) return { ok: true, units: 0, label, line: null };
    const priced = equipment.line(resource, units, fulfilmentRef, customer === 'hosted' ? null : label, customer === 'hosted' ? propertyId : null);
    if (priced.refusal) return refuse(priced.refusal.code, priced.refusal.message);
    return {
      ok: true, units, label, line: priced.line,
    };
  }

  // The engine's price of one session of the resource, for the outside customer (week-weekend-and-print spec rule 30): the standalone sale's
  // quote asks the hourly family, with the date (or the period of a dateless session). The answer is the fulfilled line the sale takes.
  function priceSession(resource, session, memo = null) {
    const key = memo ? memoKeyOf(resource, session) : null;
    if (key !== null && memo.has(key)) return memo.get(key);
    // The window the resource is priced with travels with the session, so the window a prepaid sale or an order was sold with (not the resource's current one) prices it.
    const answer = standaloneSale().quote({ lines: [{ articleRef: `resource:${resource.id}`, session: { ...session, weekendWindow: windowOf(resource) } }] });
    let priced;
    if (answer.status !== 200) priced = refuse('PRICE_UNAVAILABLE', answer.body && answer.body.error ? answer.body.error : 'Prix indisponible.');
    else if (answer.refusals.length) priced = refuse(answer.refusals[0].code, answer.refusals[0].message);
    else if (!answer.document.lines[0]) priced = refuse('PRICE_UNAVAILABLE', 'Prix indisponible.');
    else {
      const line = answer.document.lines[0];
      priced = {
        ok: true,
        line: { articleRef: line.articleKey, family: 'hourly', ...Object.fromEntries(LINE_FIELDS.filter((field) => line[field] !== undefined).map((field) => [field, line[field]])) },
      };
    }
    if (key !== null) memo.set(key, priced);
    return priced;
  }

  // Everything a session's price depends on: the resource, the band, the minutes and their ranks, and — for a dated session — the period of each of its slices, never the date itself
  // (a list of 62 days asks the same few figures again and again).
  function memoKeyOf(resource, session) {
    let periods = session.period || null;
    if (session.date && session.start !== undefined) {
      const step = Math.max(1, Number(resource.slotDuration) || 30);
      const from = toMinutes(session.start) + (Number(session.rankOffsetMinutes) || 0);
      const window = windowOf(resource);
      periods = '';
      for (let t = from; t < from + Number(session.minutes); t += step) periods += periodOf(session.date, t, window) === 'weekend' ? 'e' : 'w';
    }
    return JSON.stringify([resource.id, session.band, session.start || null, session.minutes, session.rankOffsetMinutes || 0, periods, session.period ? null : JSON.stringify(windowOf(resource))]);
  }

  // Which parts of its price a placed session owes above its reference (rule 15): the evening band, the weekend period, or both.
  function placedOf(resource, date, line) {
    const window = windowOf(resource);
    const parts = (line.components || []).map((part) => String(part.key || '').split(':')).filter((bits) => bits[0] === 'band');
    const band = parts.some((bits) => bits[1] === 'evening') ? 'evening' : 'day';
    const period = parts.some((bits) => periodOf(date, `${bits[2]}:${bits[3]}`, window) === 'weekend') ? 'weekend' : 'week';
    return { band, period };
  }

  // What the supplement is named by (rule 15): the evening only when the slot is evening and the covered session day and the evening costs more at the slot's period; the weekend only when
  // the slot is weekend and the covered session week and the weekend costs more in the slot's band; both for « soirée week-end »; neither (an odd grid) for the plain « créneau ».
  const SUPPLEMENT_CAUSES = Object.freeze({
    evening: 'evening', weekend: 'weekend', eveningWeekend: 'eveningWeekend', slot: 'slot',
  });
  const firstHourOf = (resource, band, period) => {
    const grid = rateGridOf(resource, { external: true, period });
    return band === 'evening' ? grid.eveningRate : grid.dayRate;
  };
  // `options` (specs/options/option-day-evening-prices.md rule 8): the options a prepaid sale holds, priced by moment, join the session in this judgement.
  function causeOf(resource, { coveredBand, period, slot, options = null }) {
    const bandUp = slot.band === 'evening' && coveredBand === 'day' && (firstHourOf(resource, 'evening', slot.period) > firstHourOf(resource, 'day', slot.period) || Boolean(options && options.bandUp));
    const periodUp = slot.period === 'weekend' && period === 'week' && (firstHourOf(resource, slot.band, 'weekend') > firstHourOf(resource, slot.band, 'week') || Boolean(options && options.periodUp));
    if (bandUp && periodUp) return SUPPLEMENT_CAUSES.eveningWeekend;
    if (bandUp) return SUPPLEMENT_CAUSES.evening;
    return periodUp ? SUPPLEMENT_CAUSES.weekend : SUPPLEMENT_CAUSES.slot;
  }

  // The buyer's own live hold is exactly this block of this resource: its start stands even when the use it was chained to went away (session-start-after-reset rule 8).
  function isOwnHold(resource, { date, start, end }, holdRef) {
    const own = holdRef ? holds.find(holdRef) : null;
    return Boolean(own) && Number(own.resourceId) === Number(resource.id) && own.date === date && own.startTime === start && own.endTime === end;
  }

  // The slot listed starts the buyer's own live hold, whose end may also hold an offered hour: an absence entered since does not take it (hourly-absences rule 11).
  function startsOwnHold(resource, { date, start, end }, holdRef) {
    const own = holdRef ? holds.find(holdRef) : null;
    return Boolean(own) && Number(own.resourceId) === Number(resource.id) && own.date === date && own.startTime === start && end <= own.endTime;
  }

  // Rule 7 — a start off the grid is priced and held only when it is chained to a use (or is the buyer's own hold).
  function refuseOffGrid(resource, { date, start, end }, holdRef) {
    const block = { date, start, end };
    if (isOwnHold(resource, block, holdRef)) return null;
    const used = occupancy.listForStay({
      resourceId: resource.id, startDate: date, endDate: date, excludeHoldRef: holdRef,
    });
    return isAllowedStart({ resource, block, occupancy: used })
      ? null
      : refuse('SESSION_OFF_GRID', 'Cette heure de début ne tombe pas sur la grille des créneaux.');
  }

  function quote({
    resourceId, date, start, coveredBand, coveredMinutes, coveredPeriod = 'week', extraMinutes = 0, excludeHoldRef = null, offeredHour = null, memo = null, judgeHeat = true, weekendWindow = null, customerChannel = false, options = null, now: at,
  }) {
    const offered = offerable(resourceId);
    // Rules 8-9 — a prepaid sale or an order is judged with the weekend window it was sold with, whatever the resource's window is now.
    const resource = offered && weekendWindow ? { ...offered, hourlyWeekendWindow: weekendWindow } : offered;
    if (!resource) return refuse('RESOURCE_UNAVAILABLE', 'Cette ressource ne se réserve pas à l’heure.');
    if (!ISO_DATE.test(String(date)) || !CLOCK.test(String(start))) return refuse('SLOT_INVALID', 'Créneau invalide.');
    const covered = Number(coveredMinutes);
    const extra = Number(extraMinutes) || 0;
    // `coveredPeriod: null` is a session with no reference (the website's): it covers what it costs, owes no supplement, and is judged only by its own placed price.
    const period = coveredPeriod === null ? null : (coveredPeriod === 'weekend' ? 'weekend' : 'week');
    const placed = priceSession(resource, { band: coveredBand, start, minutes: covered, date }, memo);
    if (placed.code) return placed;
    const offGrid = refuseOffGrid(resource, { date, start, end: timeOf(toMinutes(start) + covered + extra) }, excludeHoldRef);
    if (offGrid) return offGrid;
    let referenceCents = placed.line.totalCents;
    if (period !== null) {
      const reference = priceSession(resource, { band: coveredBand, minutes: covered, period }, memo);
      if (reference.code) return reference;
      referenceCents = reference.line.totalCents;
    }
    // Rule 8 of specs/options/option-day-evening-prices.md — the options a prepaid sale holds are part of what it covers: the slot's total (session + options at the slot's moment) against
    // the reference (session + options at the sale's own moment), one comparison, so one supplement, one free drink and one cause.
    const optionsReferenceCents = options ? Number(options.referenceCents) || 0 : 0;
    const optionsSlotCents = options ? Number(options.slotCents) || 0 : 0;
    const placedCents = placed.line.totalCents + optionsSlotCents;
    referenceCents += optionsReferenceCents;
    const coveredCents = Math.min(referenceCents, placedCents);
    const supplementCents = placedCents - coveredCents;
    const slot = placedOf(resource, date, placed.line);
    const result = {
      ok: true,
      endTime: timeOf(toMinutes(start) + covered + extra),
      session: {
        line: placed.line,
        totalCents: placed.line.totalCents,
        coveredCents,
        supplementCents,
        leftoverCents: Math.max(0, referenceCents - placedCents),
        supplementCause: supplementCents > 0 ? causeOf(resource, { coveredBand, period, slot, options }) : null,
        // The supplement is « soirée » only for an evening slot against a covered day session.
        eveningOverDay: slot.band === 'evening' && coveredBand === 'day',
        slot,
      },
      twoHours: null,
      extra: null,
    };
    // Rule 17 — a covered evening-weekend session starting on a day-week slot (its band and period are those of its start): the session is doubled when the doubled block is free and
    // ends by closing time. The offered hour is decided first; extra time is offered only within what fits after the doubled block, never by giving the hour up.
    const clock = clockOf(at);
    const eveningStart = eveningStartOf(resource);
    const startBand = eveningStart !== null && toMinutes(start) >= eveningStart ? 'evening' : 'day';
    const startPeriod = periodOf(date, start, windowOf(resource));
    const blockFree = (endsAt) => {
      if (endsAt > toMinutes(resource.closeTime || '23:59')) return false;
      const taken = occupancy.listForStay({
        resourceId: resource.id, startDate: date, endDate: date, excludeHoldRef,
      });
      // `judgeHeat: false` is the confirmation of a payment: the hour offered at confirm is judged by what is booked and by the past, not by the heating, which « now » has moved past since.
      const block = { date, start, end: timeOf(endsAt) };
      return validateBlock({
        resource, block, occupancy: taken, ...boundsOf(resource, clock, customerChannel && judgeHeat), ...(judgeHeat ? {} : { heatFrom: -Infinity }),
        absences: isOwnHold(resource, block, excludeHoldRef) ? [] : absencesOn(date, date, customerChannel && judgeHeat),
      }).ok;
    };
    if (coveredBand === 'evening' && period === 'weekend' && startBand === 'day' && startPeriod === 'week') {
      const free = offeredHour === false ? false : blockFree(toMinutes(start) + 2 * covered);
      if (offeredHour === true && !free) return refuse('OFFERED_HOUR_UNAVAILABLE', 'L’heure offerte ne tient plus à ce créneau.');
      result.twoHours = {
        free, minutes: covered, endTime: timeOf(toMinutes(start) + 2 * covered), line: null,
      };
      if (free) {
        // The added time is priced like any other (so its value is the line's struck figure) and given away: a 0 € line of the booking.
        const added = priceSession(resource, {
          band: startBand, start, minutes: covered, rankOffsetMinutes: covered, date,
        }, memo);
        if (added.code) return added;
        result.twoHours.line = {
          ...added.line, label: 'Heure offerte', unitCents: 0, totalCents: 0, offered: true, catalogueCents: added.line.totalCents,
        };
        result.endTime = timeOf(toMinutes(start) + 2 * covered + extra);
        if (extra > 0 && !blockFree(toMinutes(start) + 2 * covered + extra)) {
          return refuse('EXTRA_TIME_UNAVAILABLE', 'Le temps supplémentaire ne tient pas après l’heure offerte à ce créneau.');
        }
      }
    }
    if (extra > 0) {
      const offered = result.twoHours && result.twoHours.free ? covered : 0;
      const added = priceSession(resource, {
        band: coveredBand, start, minutes: extra, rankOffsetMinutes: covered + offered, date,
      }, memo);
      if (added.code) return added;
      result.extra = { line: added.line, totalCents: added.line.totalCents };
      result.endTime = timeOf(toMinutes(start) + covered + offered + extra);
    }
    return result;
  }

  // The commit's own check of a block, the slot walk the reads use: a hold of `holdRef` is the buyer's own and does not count.
  function blockRefusal(resource, { date, start, end }, { holdRef = null, at, judgeHeat = true, customerChannel = false }) {
    const taken = occupancy.listForStay({
      resourceId: resource.id, startDate: date, endDate: date, excludeHoldRef: holdRef,
    });
    const heldStart = isOwnHold(resource, { date, start, end }, holdRef);
    const verdict = validateBlock({
      resource, block: { date, start, end }, occupancy: taken, ...boundsOf(resource, at, customerChannel && judgeHeat), heldStart, ...(judgeHeat ? {} : { heatFrom: -Infinity }),
      // Rule 11 — a payment already taken is never refused by an absence.
      absences: absencesOn(date, date, customerChannel && judgeHeat),
    });
    return verdict.ok ? null : refuse(READS_AS_TAKEN.has(verdict.reason) ? 'SLOT_TAKEN' : 'SLOT_UNAVAILABLE', REASONS[verdict.reason] || SLOT_TAKEN);
  }

  function hold({
    resourceId, date, start, end, ref, minutes = HOLD_MINUTES, customerChannel = false, now: at,
  }) {
    const resource = offerable(resourceId);
    if (!resource) return refuse('RESOURCE_UNAVAILABLE', 'Cette ressource ne se réserve pas à l’heure.');
    const clock = clockOf(at);
    const refusal = blockRefusal(resource, { date, start, end }, { holdRef: ref, at: clock, customerChannel });
    if (refusal) return refusal;
    return { ok: true, ...holds.hold({ resourceId: resource.id, date, start, end, ref, minutes }) };
  }

  const release = (ref) => holds.release(ref);

  function termsHistory(saleId, row) {
    standaloneSale().recordHistory(saleId, `Conditions générales du bain acceptées (version ${row.version}, ${CHANNELS[row.channel] || row.channel})`, 'public');
  }

  function recordTerms(bookingId, saleId, request, channel) {
    if (!terms || !request || request.versionId == null || !terms.current('resource')) return;
    try {
      terms.accept({
        activity: 'resource',
        versionId: request.versionId,
        subjectType: 'outsideBooking',
        subjectRef: bookingId,
        channel,
        ip: request.ip || null,
        userAgent: request.userAgent || null,
        onAccepted: (row) => termsHistory(saleId, row),
      });
    } catch (err) {
      if (!err || err.code !== 'TERMS_OUTDATED') throw err;
      standaloneSale().recordHistory(saleId, 'Conditions générales : la version a changé avant la confirmation, aucune acceptation enregistrée.', 'public');
    }
  }

  // The sale of the booking, priced lines first (the session under the name the visit model reads it by), then the options.
  function saleRequestOf({
    bookingId, customer, clientId, fulfilments, lines, acceptedTotalCents, discount,
  }) {
    return {
      fulfilments: fulfilments.map(({ role, ...line }) => ({ ...line, fulfilmentRef: (FULFILMENT_REFS[role] || sessionRefOf)(bookingId) })),
      lines,
      customer: { clientId, name: customer.name, email: customer.email },
      originRef: `resource-booking:${bookingId}`,
      source: 'visit',
      acceptedTotalCents,
      ...(discount ? { discount } : {}),
    };
  }

  const coverOf = (bookingId, cover) => (cover.role
    ? { fulfilmentRef: (FULFILMENT_REFS[cover.role] || sessionRefOf)(bookingId), amountCents: cover.amountCents }
    : { articleRef: cover.articleRef, amountCents: cover.amountCents });

  function applyTenders({ saleId, bookingId, tenders, day }) {
    const core = standaloneSale();
    for (const tender of tenders.filter((t) => t.method === 'prepaid')) {
      const taken = core.takePrepaid(saleId, {
        tender: { source: tender.source, ref: tender.ref, label: tender.label }, covers: tender.covers.map((cover) => coverOf(bookingId, cover)), paidAt: day, actor: 'public',
      });
      if (taken.status !== 200) return refuse('PRICE_CHANGED', 'Prix modifié : recommencer.');
    }
    for (const tender of tenders.filter((t) => t.method === 'card')) {
      core.receive(saleId, {
        method: 'card', amountCents: tender.amountCents, paidAt: day, source: tender.source, surplus: { paymentLinkId: null, reason: 'Paiement en ligne supérieur au reste' },
      });
    }
    return null;
  }

  function bookOutside({
    resourceId, date, start, end, customer: typed = {}, people = null, peopleLocked = false, fulfilments = [], lines = [], tenders = [], holdRef = null, channel = 'mon-bain', terms: termsRequest = null, actor = 'public',
    acceptedTotalCents, discount = null, atPayment = false, billing = null, weekendWindow = null, customerChannel = false, now: at,
  }) {
    const resource = offerable(resourceId);
    if (!resource) return refuse('RESOURCE_UNAVAILABLE', 'Cette ressource ne se réserve pas à l’heure.');
    const email = String(typed.email || '').trim();
    const customer = { ...typed, email, name: String(typed.name || '').trim() || [typed.firstName, typed.lastName].filter(Boolean).join(' ').trim() };
    if (!email) return refuse('EMAIL_REQUIRED', 'Adresse e-mail obligatoire.');
    if (!isValidEmailAddress(email)) return refuse('EMAIL_INVALID', 'Adresse e-mail invalide.');
    const clock = clockOf(at);
    const day = todayOf(clock);
    const nested = db.inTransaction;
    let outcome = null;
    const stop = (refusal) => { outcome = refusal; throw Object.assign(new Error(refusal.code), { refusal }); };
    try {
      db.transaction(() => {
        const blocked = blockRefusal(resource, { date, start, end }, { holdRef, at: clock, judgeHeat: !atPayment, customerChannel });
        if (blocked) stop(blocked);
        const held = holdRef ? holds.find(holdRef) : null;
        // Rules 11-12 — the booking's client: the one of that e-mail (completed, renamed by what was typed), or a new one.
        // A caller's fallback name (`nameIsFallback`) names a new record at most: it never renames a client already known.
        const names = customer.nameIsFallback ? { firstName: '', lastName: customer.name } : namesOf(customer);
        const client = clients().findOrCreate({
          ...names, email, phone: phoneOf(customer.phone), emailLanguage: customer.language === 'en' ? 'en' : 'fr',
        }, {
          reuseByEmail: true, fillEmpty: true, rename: customer.nameIsFallback !== true, address: billing, source: { type: 'online', resource: resource.name, channel: CHANNELS[channel] || channel },
        });
        const created = bookings().createBooking({
          resourceId: resource.id, date, startTime: start, endTime: end, clientId: client.id, notes: '',
        }, { excludeHoldRef: holdRef, weekendWindow });
        // A booking refused for a reason of its own (an outside band with no price) says so; only a capacity refusal is « slot taken ».
        if (created.error) stop(created.code ? refuse(created.code, created.error) : (created.status === 409 ? refuse('SLOT_TAKEN', SLOT_TAKEN) : refuse('BOOKING_REFUSED', created.error)));
        const bookingId = Number(created.id);
        if (billing && billing.country) db.prepare('UPDATE resource_bookings SET billingCountry = ? WHERE id = ?').run(billing.country, bookingId);
        if (people) db.prepare('UPDATE resource_bookings SET people = ?, peopleLocked = ? WHERE id = ?').run(Number(people), peopleLocked ? 1 : 0, bookingId);
        const core = standaloneSale();
        const sold = core.sell(saleRequestOf({
          bookingId, customer, clientId: client.id, fulfilments, lines, acceptedTotalCents, discount,
        }), { actor, now: clock });
        if (sold.status !== 200) stop(refuse(sold.body && sold.body.code === 'PRICE_CHANGED' ? 'PRICE_CHANGED' : 'SALE_REFUSED', sold.body && sold.body.error ? sold.body.error : 'Vente refusée.'));
        const saleId = Number(sold.document.document.id);
        const sessionTotal = fulfilments.filter((line) => line.role !== 'equipment').reduce((sum, line) => sum + line.totalCents, 0);
        db.prepare("UPDATE resource_bookings SET saleRef = ?, totalPrice = ?, updatedAt = datetime('now') WHERE id = ?").run(`standalone:${saleId}`, sessionTotal / 100, bookingId);
        core.recordHistory(saleId, `Séance réservée par ${customer.name || 'le client'} (canal : ${CHANNELS[channel] || channel})`, actor);
        if (held) core.recordHistory(saleId, `Créneau retenu de ${held.startTime} à ${held.endTime} le temps du paiement (jusqu’à ${(toParisIso(new Date(held.expiresAt)) || '').slice(11, 16)})`, actor);
        const refusal = applyTenders({
          saleId, bookingId, tenders, day,
        });
        if (refusal) stop(refusal);
        recordTerms(bookingId, saleId, termsRequest, channel);
        if (holdRef) holds.release(holdRef);
        outcome = { ok: true, bookingId, saleId };
      })();
    } catch (err) {
      if (err && err.code === 'INVALID_CLIENT') return refuse('EMAIL_INVALID', 'Adresse e-mail invalide.');
      if (!err || !err.refusal) throw err;
      return err.refusal;
    }
    // Online-sale-invoices rule 1 — a session whose payment link just confirmed is invoiced once the booking is committed, never from inside the transaction, and never awaited:
    // a Qonto that is slow or refuses leaves the booking and its payment intact (the retry is the hourly job's).
    const invoiced = atPayment && invoiceAtPayment && tenders.some((tender) => /^payment-link:/.test(String(tender.source || '')));
    const notice = ANNOUNCED_CHANNELS.includes(channel) ? bookedNotice({
      resourceName: resource.name, date, start, end, customer, people, tenders, bookingId: outcome.bookingId,
    }) : null;
    if (!notice && !invoiced) return outcome;
    const afterCommit = () => {
      if (notice) notify(notice);
      if (invoiced) Promise.resolve(invoiceAtPayment(outcome.bookingId)).catch(() => {});
    };
    if (nested) return { ...outcome, announce: afterCommit };
    afterCommit();
    return outcome;
  }

  // Rule 10 of specs/reservations/domain-privatization.md — the bookings made outside any stay (no reservation) whose day falls in [from, to], the days
  // of an event included: what a plugin that closes the resources for it has to see moved first.
  // `fromTime` / `toTime` (HH:MM, optional) are the window's own instants — check-in on `from`, check-out on `to`: a session that ends by `fromTime` on the first day
  // or starts from `toTime` on the last one is outside it (the same window `resourceHolds` closes), and is not listed.
  function bookingsIn({
    from, to, fromTime = null, toTime = null,
  }) {
    if (!ISO_DATE.test(String(from)) || !ISO_DATE.test(String(to))) return [];
    const rows = db.prepare(`
      SELECT b.id AS bookingId, b.resourceId, r.name AS resourceName, b.date, b.startTime AS start, b.endTime AS end,
             TRIM(COALESCE(c.firstName, '') || ' ' || COALESCE(c.lastName, '')) AS clientName
        FROM resource_bookings b JOIN read_resources r ON r.id = b.resourceId LEFT JOIN read_clients c ON c.id = b.clientId
       WHERE b.reservationId IS NULL AND b.date >= ? AND b.date <= ?
       ORDER BY b.date, b.startTime, b.id
    `).all(String(from), String(to));
    return rows.filter((b) => !(CLOCK.test(String(fromTime)) && b.date === from && b.end <= fromTime)
      && !(CLOCK.test(String(toTime)) && b.date === to && b.start >= toTime));
  }

  // specs/resources/hourly-weekend-window.md rules 9, 12 — the weekend window now in force on a resource (what a prepaid sale made today freezes), and the sentence that says it: the editor line,
  // or the hint of a `period` (`week` | `weekend`) for a `band` (`day` | `evening`), in `lang` (`fr` | `en`).
  function weekendWindow({ resourceId }) {
    const resource = offerable(resourceId);
    return resource ? windowOf(resource) : null;
  }

  function weekendText({
    resourceId, band = null, period = null, lang = 'fr',
  }) {
    const resource = offerable(resourceId);
    return resource ? weekendWindowText(windowOf(resource), { lang, band, period, eveningStart: resource.hourlyEveningStart || null }) : '';
  }

  return {
    freeSlots, quote, hold, release, bookOutside, limits, bookingsIn, equipmentFor, weekendWindow, weekendText,
  };
}

module.exports = {
  createOutsideOffer, sessionRefOf, extraRefOf, offeredRefOf, equipmentRefOf, SLOT_TAKEN,
};
