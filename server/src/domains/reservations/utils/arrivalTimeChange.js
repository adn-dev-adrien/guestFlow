/**
 * arrivalTimeChange — the guest's change of arrival hour on a stay that exists (specs/guest-app/guest-app-arrival-time.md rules 5-9, 11-18, 19, 21).
 *
 *   times(reservationId, now)  → { status: 200, current, defaultCheckIn, latestCheckIn, earlyThreshold, times: [{ time, state, surchargeCents }], availableFrom, closed } | { status, body }
 *        `state`: `included` (from the lodging's default arrival to its latest) or `early` (from the early option's « Seuil nuit complète », with its surcharge); `current`: the fiche's own hour (always listed);
 *        `surchargeCents`: what that hour costs in full (0 when included or offered), `owedCents` what the hour adds to what is billed now (the difference); `availableFrom`: the first hour the lodging is free when availability removed some,
 *        else null; `closed`: `ARRIVAL_DONE` (the arrival is validated) or `ARRIVAL_PASSED` (the arrival day is over), with an empty list.
 *   stayName(reservationId, lang) → the lodging's name, or a composed stay's own (rule 9).
 *   stayName(…, { composedOnly, after }) — `composedOnly`: null for a plain stay; `after`: the composed name as it follows a preposition (« au domaine »).
 *   defaultCheckInOf(reservationId, db?) → a composed stay's event clock (latest default check-in), or null: the readers of the guest app and of the gate use it.
 *   quote(reservationId, { time, sessionMoves?, requests?, now })  → { status: 200, totalCents, collectAt, dueTime } | { status, body }     writes nothing
 *   apply(reservationId, { time, sessionMoves?, requests?, payment, paid?, acceptedTotalCents?, orderRef?, now, history?, within? })
 *        → { status: 200, changed, time, totalCents, collectAt, settledCents, overpaidCents, dueTime } | { status, body }
 *        `payment`: `none` (nothing to pay: a surcharge is then refused, 409 `PAYMENT_REQUIRED`), `note` (the surcharge joins the arrival complement), `card`
 *        (needs `paid` = { amountCents, paidDate?, reference?, ref?, source? }, the money received: settled through `extraSale`'s own card settlement).
 *        `sessionMoves`: [{ resourceId, date, start, to, toDate?, heating? }] — the stay's stored session moves to `to` (on `toDate`, the same day when absent), same duration and
 *        attributes, in the same save (specs/guest-app/guest-bath-session-move.md). `heating: true` — set by the caller that judged rule 2 of that spec, never read from a request —
 *        lifts the move lock for it alone. `evening` = `{ need, lines }`, the port on the hourly plugin the evening money is read through (`eveningAdjust`), always on the stay of the
 *        moment. Quote and apply answer `eveningLoweredCents` / `eveningKeptCents` when a move lowers it.
 *        `requests`: extra lines in `extraSale`'s request format (the evening difference of a moved bath), priced and written in the same transaction.
 *        `sessionAdds`: [{ resourceId, date, start, end }] — a first session placed on a stay that sold the bath and has none (specs/sas/arrival-sas-rework.md rule 23); `author`: the history's author (the guest's « Client — Mon séjour » by default, the operator's SAS otherwise).
 *        Refusals: 409 `ARRIVAL_DONE`, `TIME_UNAVAILABLE`, `PRICE_CHANGED` (`totalCents` of today), `PRICE_ROSE`, `PAYMENT_REQUIRED`, `COMPLEMENT_OVERRIDDEN`,
 *        `ARRIVAL_CLOSED`, and the save's own (`SESSION_MOVE_LOCKED`, a taken slot).
 *
 * The hour is `reservations.checkInTime` itself, written by the fiche's own save (`performUpdate`, sale pipeline `shop`, `saleBase`) in one transaction with the
 * early-arrival line this hour calls for — a named exemption of the sale pipeline keeps that line (`arrivalTimeChange`). A line this gesture sells sits in the arrival
 * complement whatever the channel; one the stay already stores stays where it sits (only the difference is asked, rule 14). `reservations.earlyArrivalDueTime` is the hour a surcharge was paid or became due for: the engine bills the early option on the earlier of
 * it and `checkInTime`, so a later hour never removes a surcharge that is collected (rule 16).
 * Money is integer cents; nothing here names a platform.
 */
const {
  storedBody, mergeOrderLines, optionRows, composedScope, remainderByKey, deltaOf,
} = require('./stayOrderLines');
const { toCents } = require('../../../shared/money');
const { settledByKey } = require('../../pricing/utils/pricing/storedLines');
const { parseNotes } = require('../../pricing/utils/midStayExtras');
const { earlierTime, laterTime } = require('../../pricing/utils/pricing/timedOptions');
const { isArrivalValidated, dayReached, dayPassed } = require('../../pricing/utils/pricing/stayClock');
const { localNow } = require('../../../shared/localDate');
const { addDaysToIsoDate } = require('../../pricing/utils/devisHelpers');
const { getNightBlocksFromTimes, timeToHour, EARLY_CHECKIN_BLOCK_HOUR, LATE_CHECKOUT_BLOCK_HOUR } = require('./occupancy');
const { nextLineId } = require('./lineRowTarget');
const extraSale = require('./extraSale');
const { notDepartureCharge } = require('./departureChargeLines');

const database = () => require('../../../database');
const reservations = () => require('../models/reservationsModel');
const controller = () => require('../controllers/reservationsController');
const stayClock = () => require('../models/stayClockModel');
const extraSalesModel = () => require('../models/extraSalesModel');
const arrivalTimeChangeModel = require('../models/arrivalTimeChangeModel');
const eveningLabelOf = (resourceId) => {
  const row = arrivalTimeChangeModel.findResourcesById(database(), Number(resourceId));
  return `${row && row.name ? row.name : 'Séance'} — supplément soirée`;
};
const staySeams = () => require('./staySeams');
const { composes } = require('../../catalogue/utils/stayComposers');

const ROLLBACK = Symbol('arrival-time-rollback');
const STEP_MINUTES = 30;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const frDate = (iso) => `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}`;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const EARLY = 'early_check_in';
const LATE = 'late_check_out';
const DEFAULT_EARLIEST = '13:00';
const DEFAULT_LATEST_OUT = '13:00';
const DEFAULT_LATE_THRESHOLD = '17:00';
const LATE_CLOSES_AT = '20:00';
const REFUND_LEAD_DAYS = 2;
const EARLIEST_FLOOR = 6 * 60;
const DEFAULT_LATEST = '17:00';
const DEFAULT_THRESHOLD = '10:00';
const AUTHOR = 'Client — Mon séjour';

const refuse = (status, code, error, extra = {}) => ({ status, body: { error, code, ...extra } });
const minutesOf = (time) => { const [h, m] = String(time).split(':').map(Number); return h * 60 + m; };
const timeOf = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

// The stay as the engine reads it: the clock of its event (a composed stay's own), its early option, the properties it occupies (rule 9).
function factsOf(id) {
  const db = database();
  const row = reservations().getRow(id);
  if (!row || row.kind !== 'reservation') return null;
  const { storedEngineInput } = require('./storedReservationQuote');
  const loaded = require('../models/pricingInputModel').load(storedEngineInput(db, row));
  if (!loaded || loaded.error) return null;
  const earlyOption = [...loaded.optionsById.values()].find((option) => Number(option.autoEnabled || 0) === 1 && option.autoOptionType === EARLY) || null;
  const composed = loaded.composedStay && Array.isArray(loaded.composedStay.optionProperties) ? loaded.composedStay.optionProperties : null;
  const propertyIds = composed && composed.length ? composed.map((entry) => Number(entry.propertyId)) : [Number(row.propertyId)];
  const props = propertyIds.map((propertyId) => arrivalTimeChangeModel.findPropertiesById(db, propertyId) || {});
  const valid = (key) => props.map((p) => p[key]).filter((time) => TIME_PATTERN.test(String(time || '')));
  const earliestOf = (list, fallback, pick) => (list.length ? list.reduce(pick) : fallback);
  const latests = valid('latestCheckIn');
  const defaultCheckIn = (loaded.settings.stayClock && loaded.settings.stayClock.defaultCheckIn) || '15:00';
  const defaultCheckOut = (loaded.settings.stayClock && loaded.settings.stayClock.defaultCheckOut) || '10:00';
  const earliestLatest = latests.length ? latests.reduce((a, b) => (a < b ? a : b)) : DEFAULT_LATEST;
  const lateOption = [...loaded.optionsById.values()].find((option) => Number(option.autoEnabled || 0) === 1 && option.autoOptionType === LATE) || null;
  const latestOut = earliestOf(valid('latestCheckOut'), DEFAULT_LATEST_OUT, (a, b) => (a < b ? a : b));
  return {
    row,
    defaultCheckIn,
    defaultCheckOut,
    propertyIds,
    cleaningHours: Math.max(0, ...props.map((p) => (p.cleaningHours == null ? 3 : Number(p.cleaningHours)))),
    // Rule 7 — « Arrivée anticipée au plus tôt »: the latest of the properties' own (a composed stay needs every one ready).
    earliestCheckIn: earliestOf(valid('earliestCheckIn'), DEFAULT_EARLIEST, (a, b) => (a > b ? a : b)),
    // Rule 8 — « Départ tardif au plus tard », never before the default departure.
    latestCheckOut: latestOut < defaultCheckOut ? defaultCheckOut : latestOut,
    lateOption,
    lateThreshold: lateOption ? (TIME_PATTERN.test(String(lateOption.autoFullNightThreshold || '')) ? lateOption.autoFullNightThreshold : DEFAULT_LATE_THRESHOLD) : null,
    latestCheckIn: earliestLatest < defaultCheckIn ? defaultCheckIn : earliestLatest,
    earlyOption,
    earlyThreshold: earlyOption ? (TIME_PATTERN.test(String(earlyOption.autoFullNightThreshold || '')) ? earlyOption.autoFullNightThreshold : DEFAULT_THRESHOLD) : null,
    composed: Boolean(composed && composed.length) || composes(db, id),
  };
}

// Rule 7 — the judge is `reservationsModel.validateAvailability`, and the composition's own judge on every property of a composed stay.
function isFree(row, time, composed, outTime = row.checkOutTime) {
  const blocks = getNightBlocksFromTimes(time, outTime);
  if (reservations().validateAvailability(row.propertyId, row.startDate, row.endDate, time, outTime, row.id, blocks, { allowPastDates: true })) return false;
  if (!composed) return true;
  return !staySeams().availabilityRefusal({
    propertyId: row.propertyId, startDate: row.startDate, endDate: row.endDate, checkInTime: time, checkOutTime: outTime,
  }, row);
}

// Rule 16 — the refund window: until J-2 (00:00) before the arrival, for both ends.
const refundableAt = (row, today) => !dayReached(addDaysToIsoDate(row.startDate, -REFUND_LEAD_DAYS), today);
// Rule 7 — a full night (arrival at the block hour, or a departure from it) is never cancelled by the guest: it holds the neighbouring night.
const holdsPreviousNight = (row) => timeToHour(row.checkInTime || '15:00') <= EARLY_CHECKIN_BLOCK_HOUR;
const holdsNextNight = (row) => timeToHour(row.checkOutTime || '10:00') >= LATE_CHECKOUT_BLOCK_HOUR;

// What an hour costs in full: the auto line of the stay re-priced at that hour as if the stay did not store it (a stored line is a frozen snapshot, it would answer its own price
// whatever the hour), the surcharge of nothing else.
function autoLineCents(row, type, overrides) {
  const { quoteStoredReservation } = require('./storedReservationQuote');
  const stored = storedLine(row.id, type);
  const quote = quoteStoredReservation(database(), row, (base) => ({
    ...overrides,
    ...(stored ? {
      selectedOptions: (base.selectedOptions || []).filter((entry) => Number(entry.optionId) !== Number(stored.optionId)),
      lockedOptionLines: (base.lockedOptionLines || []).filter((line) => Number(line.optionId) !== Number(stored.optionId)),
    } : {}),
  }));
  if (!quote || quote.error) return 0;
  const line = (quote.optionLines || []).find((candidate) => candidate.autoOptionType === type);
  return line ? toCents(line.totalPrice) : 0;
}
const earlySurchargeCents = (row, time) => autoLineCents(row, EARLY, { checkInTime: time, earlyArrivalDueTime: null });
// The same for the departure (rule 14).
const lateSurchargeCents = (row, time) => autoLineCents(row, LATE, { checkOutTime: time, lateDepartureDueTime: null });

/**
 * Rule 7 — the arrival hours: every 30 minutes from the earliest to the lodging's latest. The night before booked: from the previous departure + cleaning (the planning's
 * own judge); free: from « Arrivée anticipée au plus tôt », plus the full-night threshold hour alone. The fiche's own hour is always listed.
 */
function arrivalListing(facts, { today, nowTime }) {
  const { row } = facts;
  const locked = Boolean(facts.earlyOption) && holdsPreviousNight(row) && Boolean(row.checkInTime) && row.checkInTime < facts.defaultCheckIn;
  const defaultMin = minutesOf(facts.defaultCheckIn);
  const previous = arrivalTimeChangeModel.findStayLeavingOn(database(), facts.propertyIds, row.startDate, row.id);
  const candidates = [];
  if (facts.earlyOption && !locked) {
    const thresholdMin = minutesOf(facts.earlyThreshold);
    const floorMin = previous ? EARLIEST_FLOOR : Math.min(minutesOf(facts.earliestCheckIn), defaultMin);
    // One rule for list, label, blocking and lock: a full previous night is offered only at an hour that blocks it (`getNightBlocksFromTimes`).
    if (!previous && thresholdMin < floorMin && thresholdMin <= EARLY_CHECKIN_BLOCK_HOUR * 60) candidates.push({ time: timeOf(thresholdMin), state: 'early', fullNight: true });
    for (let m = floorMin; m < defaultMin; m += STEP_MINUTES) candidates.push({ time: timeOf(m), state: 'early' });
  }
  if (!locked) for (let m = defaultMin; m <= minutesOf(facts.latestCheckIn); m += STEP_MINUTES) candidates.push({ time: timeOf(m), state: 'included' });
  const ahead = String(row.startDate) === today ? candidates.filter((candidate) => candidate.time > nowTime) : candidates;
  const free = ahead.filter((candidate) => isFree(row, candidate.time, facts.composed));
  const billed = earlierTime(row.checkInTime, row.earlyArrivalDueTime || null);
  const earlyLine = facts.earlyOption ? storedEarlyLine(row.id) : null;
  // An early option the stay does not store was never billed: the whole surcharge of the hour is owed.
  const billedCents = earlyLine && billed < facts.defaultCheckIn ? earlySurchargeCents(row, billed) : 0;
  const offered = Boolean(earlyLine) && Number(earlyLine.offered || 0) === 1;
  const listed = free.map((candidate) => {
    const surchargeCents = candidate.state === 'early' ? earlySurchargeCents(row, candidate.time) : 0;
    return {
      time: candidate.time,
      state: candidate.state,
      ...(candidate.fullNight ? { fullNight: true } : {}),
      surchargeCents,
      owedCents: offered ? 0 : Math.max(0, surchargeCents - billedCents),
      current: candidate.time === row.checkInTime,
    };
  });
  // The fiche's own hour is always confirmable (an operator's hour off the half-hour grid, or one already past): listed as the current one, it changes nothing to the bill.
  if (row.checkInTime && !listed.some((entry) => entry.time === row.checkInTime)) {
    const early = facts.earlyOption && row.checkInTime < facts.defaultCheckIn;
    listed.push({
      time: row.checkInTime, state: early ? 'early' : 'included', surchargeCents: early ? earlySurchargeCents(row, row.checkInTime) : 0, owedCents: 0, current: true,
    });
    listed.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  }
  return { times: listed, availableFrom: free.length && free.length < ahead.length ? free[0].time : null, locked };
}

/**
 * Rule 8 — the departure hours: every 30 minutes from the opening of the day's service hours (`opening`, else the default departure) to « Départ tardif au plus tard »,
 * lowered by the next stay already booked (the planning's judge); the hours up to the default departure are included. A later departure closes the evening before, 20:00.
 */
function departureListing(facts, { today, nowTime }, opening) {
  const { row } = facts;
  const locked = holdsNextNight(row);
  const defaultMin = minutesOf(facts.defaultCheckOut);
  const startMin = Math.min(opening && TIME_PATTERN.test(opening) ? minutesOf(opening) : defaultMin, defaultMin);
  // Symmetric: an hour from which the engine bills the full next night is offered only when it blocks that night (`LATE_CHECKOUT_BLOCK_HOUR`).
  const fullNightFrom = facts.lateThreshold ? minutesOf(facts.lateThreshold) : Infinity;
  const endMin = facts.lateOption
    ? Math.max(defaultMin, Math.min(minutesOf(facts.latestCheckOut), fullNightFrom < LATE_CHECKOUT_BLOCK_HOUR * 60 ? fullNightFrom - STEP_MINUTES : Infinity))
    : defaultMin;
  const candidates = [];
  if (!locked) for (let m = startMin; m <= endMin; m += STEP_MINUTES) candidates.push({ time: timeOf(m), state: m <= defaultMin ? 'included' : 'late' });
  const lateClosed = dayReached(addDaysToIsoDate(row.endDate, -1), today) && (dayReached(row.endDate, today) || nowTime >= LATE_CLOSES_AT);
  const current = row.checkOutTime || facts.defaultCheckOut;
  const ahead = String(row.endDate) === today ? candidates.filter((candidate) => candidate.time > nowTime) : candidates;
  const open = lateClosed ? ahead.filter((candidate) => candidate.time <= current) : ahead;
  const free = open.filter((candidate) => isFree(row, row.checkInTime, facts.composed, candidate.time) || candidate.time === current);
  const billed = laterTime(row.checkOutTime, row.lateDepartureDueTime || null);
  const lateLine = facts.lateOption ? storedLine(row.id, LATE) : null;
  const billedCents = lateLine && billed > facts.defaultCheckOut ? lateSurchargeCents(row, billed) : 0;
  const offered = Boolean(lateLine) && Number(lateLine.offered || 0) === 1;
  const listed = free.map((candidate) => {
    const surchargeCents = candidate.state === 'late' ? lateSurchargeCents(row, candidate.time) : 0;
    return {
      time: candidate.time, state: candidate.state, surchargeCents, owedCents: offered ? 0 : Math.max(0, surchargeCents - billedCents), current: candidate.time === current,
    };
  });
  if (!listed.some((entry) => entry.current)) {
    const late = facts.lateOption && current > facts.defaultCheckOut;
    listed.push({
      time: current, state: late ? 'late' : 'included', surchargeCents: late ? lateSurchargeCents(row, current) : 0, owedCents: 0, current: true,
    });
    listed.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  }
  const cut = open.length && free.length < open.length ? free.filter((entry) => entry.time > current || entry.state === 'late').at(-1) : null;
  return { times: listed, availableUntil: cut ? cut.time : null, lateClosed, locked };
}

function timesAt(reservationId, now, { departureOpening = null } = {}) {
  const id = Number(reservationId);
  const facts = factsOf(id);
  if (!facts) return refuse(404, 'RESERVATION_NOT_FOUND', 'Réservation introuvable');
  const { row } = facts;
  const { today, nowTime } = localNow(now);
  const base = {
    status: 200,
    current: row.checkInTime || facts.defaultCheckIn,
    defaultCheckIn: facts.defaultCheckIn,
    latestCheckIn: facts.latestCheckIn,
    earlyThreshold: facts.earlyThreshold,
    earliestCheckIn: facts.earliestCheckIn,
    times: [],
    availableFrom: null,
    closed: null,
    refundable: refundableAt(row, today),
    fullNightLocked: false,
    departure: null,
  };
  const departurePassed = dayPassed(row.endDate, today);
  if (!departurePassed) {
    const listing = departureListing(facts, { today, nowTime }, departureOpening);
    base.departure = {
      current: row.checkOutTime || facts.defaultCheckOut,
      defaultCheckOut: facts.defaultCheckOut,
      latestCheckOut: facts.latestCheckOut,
      times: listing.times,
      availableUntil: listing.availableUntil,
      lateClosed: listing.lateClosed,
      fullNightLocked: listing.locked,
    };
  }
  if (isArrivalValidated(row)) return { ...base, closed: 'ARRIVAL_DONE', departureClosed: departurePassed };
  if (dayPassed(row.startDate, today)) return { ...base, closed: 'ARRIVAL_PASSED', departureClosed: departurePassed };
  // Rule 4 — on the eve of the departure the card speaks of the departure only.
  if (dayReached(addDaysToIsoDate(row.endDate, -1), today)) return { ...base, closed: 'ARRIVAL_DONE', departureClosed: departurePassed };
  const arrival = arrivalListing(facts, { today, nowTime });
  return {
    ...base, times: arrival.times, availableFrom: arrival.availableFrom, fullNightLocked: arrival.locked, departureClosed: departurePassed,
  };
}

// The stored early line of the stay (the first one), or null: where it sits, whether it is offered, what it contributes to the acompte and the solde.
function storedLine(reservationId, type) {
  return arrivalTimeChangeModel.findReservationOptionsByReservationIdAndAutoOptionType(database(), reservationId, type) || null;
}
const storedEarlyLine = (reservationId) => storedLine(reservationId, EARLY);

// Is the money of an hour line the guest's already: paid by card, or collected where the line sits.
function lineMoneyPaid(row, line) {
  const key = extraSalesModel().keyOfLine(row.id, 'option', line.lineId);
  return (Boolean(key) && Number(settledByKey(row.midStaySettledNotes)[key] || 0) > 0) || earlyLineCollected(row, line);
}

// Rule 16 — is the money of the early line collected where the line sits: the arrival complement, or the acompte / the solde it contributes to.
function earlyLineCollected(row, line) {
  if (Number(line.inComplement || 0) === 1) return Number(row.complementPaid || 0) === 1 || Number(row.complementPaidCash || 0) === 1;
  const inAcompte = Number(line.acompteContribTtc || 0) > 0;
  const inSolde = Number(line.soldeContribTtc || 0) > 0 || !inAcompte;
  return (inAcompte && Number(row.depositPaid || 0) === 1) || (inSolde && Number(row.balancePaid || 0) === 1);
}

// The hour a surcharge stays due for (rule 16): paid by card, or collected (the arrival complement, the acompte or the solde), or the arrival day reached with the line still on the note.
function dueTimeAfter(facts, time, { paid, today }) {
  const { row } = facts;
  const stored = row.earlyArrivalDueTime || null;
  const billed = earlierTime(row.checkInTime, stored);
  // Rule 16 — until J-2 a later hour lowers or removes the surcharge (what was collected comes back as a refund obligation); from J-2 the surcharge stays due.
  if (time > billed && storedEarlyLine(row.id) && !Number((storedEarlyLine(row.id) || {}).offered || 0)) {
    if (refundableAt(row, today)) return time < facts.defaultCheckIn ? time : null;
    return billed;
  }
  // The card paid a surcharge only when the hour adds early-arrival money to what is billed (an evening difference alone settles nothing of it).
  const addsEarlyMoney = () => earlySurchargeCents(row, time) > (billed < facts.defaultCheckIn ? earlySurchargeCents(row, billed) : 0);
  if (paid && facts.earlyOption && time < facts.defaultCheckIn && addsEarlyMoney()) return earlierTime(time, stored);
  if (!(time > billed)) return stored;
  const line = storedEarlyLine(row.id);
  if (!line || Number(line.offered || 0) === 1) return stored;
  const key = extraSalesModel().keyOfLine(row.id, 'option', line.lineId);
  const cardPaid = Boolean(key) && Number(settledByKey(row.midStaySettledNotes)[key] || 0) > 0;
  return cardPaid || earlyLineCollected(row, line) || dayReached(row.startDate, today) ? billed : stored;
}

// The late departure's due hour (rule 16), as the early one: lowered freely until J-2, kept from J-2 on, and kept by a card payment or a collected line.
function lateDueTimeAfter(facts, checkOutTime, { paid, today }) {
  const { row } = facts;
  const stored = row.lateDepartureDueTime || null;
  const billed = laterTime(row.checkOutTime, stored);
  const line = storedLine(row.id, LATE);
  const sold = Boolean(line) && !Number(line.offered || 0);
  const addsLateMoney = () => lateSurchargeCents(row, checkOutTime) > (billed > facts.defaultCheckOut ? lateSurchargeCents(row, billed) : 0);
  if (checkOutTime < billed && sold) {
    if (refundableAt(row, today)) return checkOutTime > facts.defaultCheckOut ? checkOutTime : null;
    return billed;
  }
  if (paid && facts.lateOption && checkOutTime > facts.defaultCheckOut && addsLateMoney()) return laterTime(checkOutTime, stored);
  return stored;
}

// Rule `sessionMoves` — the stored session moves, same duration, every attribute kept (equipment included). Another day clears its « Démarrer » tick (guest-bath-session-move rule 8).
function withSessionMoves(body, moves) {
  let resources = body.resources;
  for (const move of moves) {
    const start = String(move && move.start);
    const to = String(move && move.to);
    const toDate = move && move.toDate ? String(move.toDate) : String(move && move.date);
    if (!TIME_PATTERN.test(start) || !TIME_PATTERN.test(to) || !DAY_PATTERN.test(toDate)) return { error: refuse(400, 'INVALID_REQUEST', 'Heure de séance invalide.') };
    let found = false;
    resources = resources.map((line) => {
      if (Number(line.resourceId) !== Number(move.resourceId) || !Array.isArray(line.sessions)) return line;
      const sessions = line.sessions.map((session) => {
        if (found || session.date !== move.date || session.start !== start) return session;
        found = true;
        const { ignitionDone, ...kept } = session;
        return {
          ...kept,
          ...(ignitionDone && toDate === move.date ? { ignitionDone } : {}),
          date: toDate,
          start: to,
          end: timeOf(minutesOf(to) + minutesOf(session.end) - minutesOf(session.start)),
        };
      });
      return { ...line, sessions: sessions.sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`)) };
    });
    if (!found) return { error: refuse(409, 'SESSION_NOT_FOUND', 'Séance introuvable sur ce séjour.') };
  }
  return { body: { ...body, resources } };
}

// Arrival-sas-rework rule 23 — a first session placed on a stay that sold the bath but has none: it joins the resource's first line, same attributes as a session the fiche's own picker writes.
function withSessionAdds(body, adds) {
  let resources = body.resources;
  for (const add of adds) {
    const date = String(add && add.date);
    const start = String(add && add.start);
    const end = String(add && add.end);
    if (!DAY_PATTERN.test(date) || !TIME_PATTERN.test(start) || !TIME_PATTERN.test(end)) return { error: refuse(400, 'INVALID_REQUEST', 'Heure de séance invalide.') };
    const first = resources.find((line) => Number(line.resourceId) === Number(add.resourceId));
    if (!first) return { error: refuse(409, 'SESSION_NOT_FOUND', 'Ressource introuvable sur ce séjour.') };
    resources = resources.map((line) => (line === first
      ? { ...line, sessions: [...(line.sessions || []), { date, start, end }].sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`)) }
      : line));
  }
  return { body: { ...body, resources } };
}

/**
 * The evening money of the moves (guest-bath-session-move rules 10-11), resource by resource. What the stay already bills of it sits in two places: the custom lines
 * named by their stable key (`evening:resource:<id>`, or the arrival SAS's own `evening:<id>`), and the resource lines themselves (a session sold in the evening, the
 * evening component the SAS wrote). `evening` is the caller's port on the hourly plugin: `need(resourceId, sessions)` → what those sessions owe in the evening beyond
 * the day, in cents; `lines(reservationId, resourceId)` → `[{ lineId, cents }]`, the evening each resource line bills.
 *   - dearer: owes what the new need exceeds both what is billed and the old need (a supplement collected earlier and no longer needed is not asked twice);
 *   - cheaper: what is not collected goes down to the new need, what is collected is kept, never refunded nor credited;
 *   - an offered line covers its own amount, and no more: it counts as collected.
 * `eveningStep` is the arithmetic (pure), shared with the guest app's sheet, which words it before anything is written.
 */
function eveningStep({
  billed, collected, need, next,
}) {
  const delta = next - need;
  const none = { oweCents: 0, lowerCents: 0, keptCents: 0 };
  if (!delta) return none;
  if (delta > 0) return { ...none, oweCents: Math.max(0, next - Math.max(billed, need)) };
  const lowerCents = Math.max(0, Math.min(-delta, billed - Math.max(collected, Math.min(billed, next))));
  return { ...none, lowerCents, keptCents: Math.max(0, Math.min(-delta - lowerCents, collected)) };
}

// The stay's evening entries of a resource: `[{ line, kind, amount, collected }]` (custom lines first, then the evening inside resource lines).
function eveningEntries(id, resourceId, evening) {
  const db = database();
  const stay = reservations().getRow(Number(id));
  if (!stay) return [];
  const rows = arrivalTimeChangeModel.listReservationCustomOptionsByReservationId(db, 'fulfilmentRef = ? OR sasLineKey = ?', notDepartureCharge(db), Number(id), `evening:resource:${Number(resourceId)}`, `evening:${Number(resourceId)}`);
  const collectedOf = (line) => line.offered || line.settledCents > 0 || line.paidCents > 0 || earlyLineCollected(stay, line.row);
  const custom = rows.map((row) => extraSalesModel().findLine(id, `custom:${row.lineId}`)).filter(Boolean)
    .map((line) => ({ kind: 'custom', line, amount: line.totalCents, collected: collectedOf(line) }));
  const inside = evening.lines(Number(id), Number(resourceId)).filter((entry) => entry.cents > 0)
    .map((entry) => ({ line: extraSalesModel().findLine(id, `resource:${entry.lineId}`), cents: entry.cents })).filter((entry) => entry.line)
    .map(({ line, cents }) => ({ kind: 'resource', line, amount: cents, collected: collectedOf(line) }));
  return [...custom, ...inside];
}

const sumOf = (entries) => entries.reduce((sum, entry) => sum + entry.amount, 0);

/** What the stay bills of a resource's evening: `{ billedCents, collectedCents }`. */
function eveningState(id, resourceId, evening) {
  const entries = eveningEntries(id, resourceId, evening);
  return { billedCents: sumOf(entries), collectedCents: sumOf(entries.filter((entry) => entry.collected)) };
}

// The evening inside an uncollected resource line goes down on the stored line, as the arrival SAS writes it: its component first, then the rate it was sold at.
function lowerResourceLine(id, entry, cutCents) {
  const db = database();
  const { row } = entry.line;
  const hasComponents = row.components !== undefined;
  let components = [];
  try { components = JSON.parse(row.components || '[]') || []; } catch { components = []; }
  let left = cutCents;
  components = components.map((component) => {
    if (!component || component.kind !== 'evening') return component;
    const take = Math.min(left, Number(component.cents) || 0);
    left -= take;
    return { ...component, cents: (Number(component.cents) || 0) - take };
  });
  const hours = Number(row.billedUnits) || 0;
  const unitPrice = left > 0 && hours > 0 ? Math.round(Number(row.unitPrice) * 100 - left / hours) / 100 : Number(row.unitPrice);
  const total = (toCents(row.totalPrice) - cutCents) / 100;
  if (left > 0) components = components.map((component) => (component && component.kind === 'base' ? { ...component, unitPrice, ...(component.cents != null ? { cents: Number(component.cents) - left } : {}) } : component));
  arrivalTimeChangeModel.updateReservationResourcesTotalPrice(db, hasComponents ? ', components = ?' : '', total, unitPrice, ...(hasComponents ? [row.components == null ? null : JSON.stringify(components)] : []), Number(id), entry.line.lineId);
  return { lineId: entry.line.lineId, unitPrice };
}

/** The evening money of the moves, applied to the PUT body and the stored resource lines (inside the caller's transaction): see `eveningStep`. */
function eveningAdjust(id, stored, moved, moves, evening) {
  const plan = { body: moved, requests: [], loweredCents: 0, keptCents: 0 };
  if (!evening || !moves.length) return plan;
  const sessionsOf = (body, resourceId) => (body.resources || []).filter((line) => Number(line.resourceId) === resourceId).flatMap((line) => line.sessions || []);
  const newAmounts = new Map();
  const newUnits = new Map();
  for (const resourceId of new Set(moves.map((move) => Number(move.resourceId)))) {
    const entries = eveningEntries(id, resourceId, evening);
    const step = eveningStep({
      billed: sumOf(entries), collected: sumOf(entries.filter((entry) => entry.collected)), need: evening.need(resourceId, sessionsOf(stored, resourceId)), next: evening.need(resourceId, sessionsOf(moved, resourceId)),
    });
    if (step.oweCents > 0) {
      plan.requests.push({
        articleRef: 'custom', label: eveningLabelOf(resourceId), amount: step.oweCents / 100, quantity: 1, fulfilmentRef: `evening:resource:${resourceId}`,
      });
    }
    let cut = step.lowerCents;
    for (const entry of entries) {
      if (cut <= 0) break;
      if (entry.collected) continue;
      const take = Math.min(entry.amount, cut);
      cut -= take;
      if (entry.kind === 'custom') newAmounts.set(Number(entry.line.row.id), entry.amount - take);
      else {
        const lowered = lowerResourceLine(id, entry, take);
        newUnits.set(lowered.lineId, lowered.unitPrice);
      }
    }
    plan.loweredCents += step.lowerCents;
    plan.keptCents += step.keptCents;
  }
  if (newAmounts.size) {
    plan.body = {
      ...plan.body,
      customOptions: (plan.body.customOptions || [])
        .filter((c) => newAmounts.get(Number(c.customOptionId)) !== 0)
        .map((c) => (newAmounts.has(Number(c.customOptionId)) ? { ...c, amount: newAmounts.get(Number(c.customOptionId)) / 100 } : c)),
    };
  }
  if (newUnits.size) plan.body = { ...plan.body, resources: plan.body.resources.map((line) => (newUnits.has(Number(line.lineId)) ? { ...line, unitPrice: newUnits.get(Number(line.lineId)) } : line)) };
  return plan;
}

// The evening difference of a moved bath, or any extra line: `extraSale`'s request format, appended as a sale appends it (the arrival complement, or the departure's once the stay's extras are carved out).
function withRequests(body, requests, where = 'arrival', reservationId = null) {
  if (!requests.length) return { body, lines: [] };
  const parsed = extraSale.parseRequests(requests);
  if (parsed.error) return { error: parsed.error };
  const { withArrivalRouting, withCustomLine } = extraSale.__sale;
  const db = database();
  const rows = optionRows(db, parsed.lines);
  const scope = composedScope(db, reservationId);
  let next = body;
  for (const line of parsed.lines) {
    next = line.kind === 'custom' ? withCustomLine(next, line) : mergeOrderLines(next, [line], rows, (table) => nextLineId(db, table), scope);
  }
  return { body: where === 'arrival' ? withArrivalRouting(next) : next, lines: parsed.lines };
}

/**
 * Prices the change inside the caller's transaction: the stored stay restated as the engine of today prices it (the base), then the same stay at the new hour.
 * With `write`, the save is real; otherwise a dry run. → `{ error }` | `{ facts, base, written, totalCents, dueTime, body, lines }`.
 */
function priced(id, {
  time, checkOutTime: askedOut, sessionMoves, sessionAdds = [], requests, now, write, paid, evening: port, departureOpening = null,
}) {
  const facts = factsOf(id);
  if (!facts) return { error: refuse(404, 'RESERVATION_NOT_FOUND', 'Réservation introuvable') };
  const { row } = facts;
  if (!TIME_PATTERN.test(String(time || ''))) return { error: refuse(400, 'INVALID_REQUEST', 'Heure invalide.') };
  const checkOutTime = askedOut == null ? row.checkOutTime : askedOut;
  if (!TIME_PATTERN.test(String(checkOutTime || ''))) return { error: refuse(400, 'INVALID_REQUEST', 'Heure de départ invalide.') };
  const outMoved = checkOutTime !== row.checkOutTime;
  // What each hour adds to the bill now (the lists' own figures), for the quote's lines and the staff's push.
  const hours = { arrivalCents: 0, departureCents: 0, fullNight: false };
  // A bath moved alone (the hour kept) is allowed to a stay that has started too (rule 35).
  if (time !== row.checkInTime && isArrivalValidated(row)) return { error: refuse(409, 'ARRIVAL_DONE', 'Votre arrivée est déjà enregistrée.') };
  if (time !== row.checkInTime || outMoved) {
    const listing = timesAt(id, now, { departureOpening });
    if (listing.status !== 200) return { error: listing };
    if (time !== row.checkInTime) {
      if (listing.fullNightLocked) return { error: refuse(409, 'FULL_NIGHT_LOCKED', 'Une nuit complète réservée ne s’annule pas.') };
      if (listing.closed) return { error: refuse(409, 'ARRIVAL_CLOSED', 'Arrivée déjà validée ou complément d’arrivée encaissé.') };
      const chosen = listing.times.find((entry) => entry.time === time);
      if (!chosen) return { error: refuse(409, 'TIME_UNAVAILABLE', 'Cette heure n’est plus disponible.', { times: listing.times, availableFrom: listing.availableFrom }) };
      hours.arrivalCents = chosen.owedCents;
      hours.fullNight = Boolean(chosen.fullNight);
    }
    if (outMoved) {
      const departure = listing.departure;
      if (!departure) return { error: refuse(409, 'DEPARTURE_PASSED', 'Le départ est passé.') };
      if (departure.fullNightLocked) return { error: refuse(409, 'FULL_NIGHT_LOCKED', 'Une nuit complète réservée ne s’annule pas.') };
      if (departure.lateClosed && checkOutTime > row.checkOutTime) return { error: refuse(409, 'DEPARTURE_CLOSED', 'Le départ tardif ne se réserve plus.') };
      const chosen = departure.times.find((entry) => entry.time === checkOutTime);
      if (!chosen) return { error: refuse(409, 'TIME_UNAVAILABLE', 'Cette heure n’est plus disponible.', { departureTimes: departure.times, availableUntil: departure.availableUntil }) };
      hours.departureCents = chosen.owedCents;
    }
  }
  const stored = storedBody(id);
  // An early option the stay does not store was never billed: its base is the stay at the default hour (no early line), and only a changed hour sells the line (rule 14).
  const unstoredEarly = Boolean(facts.earlyOption) && time !== row.checkInTime && !storedEarlyLine(id);
  const unstoredLate = Boolean(facts.lateOption) && outMoved && !storedLine(id, LATE);
  const base = unstoredEarly || unstoredLate
    ? extraSale.__sale.dryRunFor(id, {
      ...stored, ...(unstoredEarly ? { checkInTime: facts.defaultCheckIn } : {}), ...(unstoredLate ? { checkOutTime: facts.defaultCheckOut } : {}), restatePricing: true,
    }, 'shop')
    : extraSale.__sale.restatedBase(id, 'shop');
  if (base.refused) return { error: base.refused };
  const shifted = withSessionMoves(stored, sessionMoves);
  if (shifted.error) return { error: shifted.error };
  const moved = withSessionAdds(shifted.body, sessionAdds);
  if (moved.error) return { error: moved.error };
  const where = extraSale.collectionOf(id, now);
  const evening = eveningAdjust(id, stored, moved.body, [...sessionMoves, ...sessionAdds], port);
  const asked = withRequests(evening.body, [...requests, ...evening.requests], where, id);
  if (asked.error) return { error: asked.error };

  const { today } = localNow(now);
  const dueTime = dueTimeAfter(facts, time, { paid, today });
  if (dueTime !== (row.earlyArrivalDueTime || null)) {
    arrivalTimeChangeModel.updateReservationsEarlyArrivalDueTime(database(), dueTime, id);
  }
  const lateDueTime = lateDueTimeAfter(facts, checkOutTime, { paid, today });
  if (lateDueTime !== (row.lateDepartureDueTime || null)) {
    arrivalTimeChangeModel.updateReservationsLateDepartureDueTime(database(), lateDueTime, id);
  }
  // A line the stay already stores stays where it sits (rule 14): only the line this gesture sells joins the arrival complement.
  const autoInComplement = [...new Set([
    ...(stored.autoOptionsInComplement || []),
    ...(unstoredEarly ? [Number(facts.earlyOption.id)] : []),
    ...(unstoredLate ? [Number(facts.lateOption.id)] : []),
  ])];
  const body = {
    ...asked.body, checkInTime: time, checkOutTime, ...(autoInComplement.length ? { autoOptionsInComplement: autoInComplement } : {}),
  };
  const options = {
    sale: 'shop', saleBase: base.row, now, arrivalTimeChange: { keepEarly: time !== row.checkInTime, keepLate: outMoved, refund: refundableAt(row, today) && (time > earlierTime(row.checkInTime, row.earlyArrivalDueTime || null) || checkOutTime < laterTime(row.checkOutTime, row.lateDepartureDueTime || null)), heatingMove: sessionMoves.some((move) => move.heating === true) },
  };
  const written = controller().performUpdate(id, structuredClone(body), write ? options : { ...options, dryRun: true });
  if (written.status !== 200) return { error: { status: written.status, body: written.body } };
  const finalOf = (stay) => toCents(stay && stay.finalPrice);
  const totalCents = write ? null : finalOf(written.row) - finalOf(row);
  return {
    facts, base, written, totalCents, dueTime, lateDueTime, body, lines: asked.lines, where, evening, hours,
  };
}

/**
 * Rule 15 — the hours the guest put on the app's note and that are still owed there: the stored early / late lines sold by the shop and not settled by card.
 * → `{ cents, arrivalTime, departureTime, defaultCheckIn, defaultCheckOut }` (an hour is null when its line is not on the note), or null when nothing is on the note.
 */
function noteHours(reservationId) {
  const id = Number(reservationId);
  const facts = factsOf(id);
  if (!facts) return null;
  const { row } = facts;
  const onNote = (type) => {
    const line = storedLine(id, type);
    const key = line ? extraSalesModel().keyOfLine(id, 'option', line.lineId) : null;
    return line && line.source === 'shop' && !Number(line.offered || 0) && Number(line.totalPrice || 0) > 0 && !(key && Number(settledByKey(row.midStaySettledNotes)[key] || 0) > 0) ? line : null;
  };
  const early = onNote(EARLY);
  const late = onNote(LATE);
  if (!early && !late) return null;
  return {
    cents: (early ? toCents(early.totalPrice) : 0) + (late ? toCents(late.totalPrice) : 0),
    arrivalTime: early ? earlierTime(row.checkInTime, row.earlyArrivalDueTime || null) : null,
    departureTime: late ? laterTime(row.checkOutTime, row.lateDepartureDueTime || null) : null,
    defaultCheckIn: facts.defaultCheckIn,
    defaultCheckOut: facts.defaultCheckOut,
  };
}

// Rule 16 — does the lowering a quote asks take off money the guest already paid (then it comes back as a refund), or only lines still on the note.
function loweringPaid(row, today, time, checkOutTime) {
  if (!refundableAt(row, today)) return false;
  const early = storedLine(row.id, EARLY);
  const late = storedLine(row.id, LATE);
  const lowersEarly = early && !Number(early.offered || 0) && time > earlierTime(row.checkInTime, row.earlyArrivalDueTime || null);
  const lowersLate = late && !Number(late.offered || 0) && checkOutTime != null && checkOutTime < laterTime(row.checkOutTime, row.lateDepartureDueTime || null);
  return Boolean((lowersEarly && lineMoneyPaid(row, early)) || (lowersLate && lineMoneyPaid(row, late)));
}

function quoteAt(reservationId, {
  time, checkOutTime, sessionMoves = [], sessionAdds = [], requests = [], now, evening = null, departureOpening = null,
} = {}) {
  const id = Number(reservationId);
  let outcome = null;
  try {
    database().transaction(() => {
      const result = priced(id, {
        time, checkOutTime, sessionMoves, sessionAdds, requests, now, evening, departureOpening,
      });
      if (result.error) outcome = result.error;
      else {
        const complement = collectionRefusal(id, result.totalCents, { time, checkInTime: result.facts.row.checkInTime, now });
        outcome = complement || {
          status: 200,
          totalCents: result.totalCents,
          collectAt: result.where,
          dueTime: result.dueTime,
          lateDueTime: result.lateDueTime,
          hours: result.hours,
          changed: time !== result.facts.row.checkInTime || (checkOutTime != null && checkOutTime !== result.facts.row.checkOutTime),
          refundable: refundableAt(result.facts.row, localNow(now).today),
          refundPaid: loweringPaid(result.facts.row, localNow(now).today, time, checkOutTime),
          eveningLoweredCents: result.evening.loweredCents, eveningKeptCents: result.evening.keptCents,
        };
      }
      throw ROLLBACK;
    })();
  } catch (err) {
    if (err !== ROLLBACK) throw err;
  }
  return outcome;
}

// Where the money of the change is collected: a surcharge of the hour needs the arrival complement (a hand-typed one has nowhere to take it, rule 17), while the
// evening difference of a bath moved alone follows `extraSale.collectionOf` — the arrival complement, the departure's once the extras are carved out, nothing once closed.
function collectionRefusal(id, totalCents, { time, checkInTime, now }) {
  if (!(totalCents > 0)) return null;
  const where = extraSale.collectionOf(id, now);
  if (where === 'closed' || (where === 'departure' && time < checkInTime)) return refuse(409, 'ARRIVAL_CLOSED', 'Arrivée déjà validée ou complément d’arrivée encaissé.');
  if (where === 'arrival') return extraSale.__sale.complementPinnedRefusal(id);
  return null;
}

function applyAt(reservationId, {
  time, checkOutTime: askedOut, sessionMoves = [], sessionAdds = [], requests = [], payment = 'none', paid = null, acceptedTotalCents = null, orderRef = null, now, history = null, within = null, evening = null, author = AUTHOR, departureOpening = null,
} = {}) {
  const id = Number(reservationId);
  if (!['none', 'note', 'card'].includes(payment)) return refuse(400, 'PAYMENT_MODE_UNSUPPORTED', 'Mode de paiement inconnu.');
  if (payment === 'card' && !paid) return refuse(400, 'INVALID_REQUEST', 'Paiement par carte sans montant reçu.');
  const db = database();
  const sale = extraSale.__sale;
  const cardPaid = payment === 'card' ? paid : null;
  let outcome = null;
  try {
    db.transaction(() => {
      const fail = (error) => { outcome = error; throw ROLLBACK; };
      const before = reservations().getRow(id);
      if (!before || before.kind !== 'reservation') fail(refuse(404, 'RESERVATION_NOT_FOUND', 'Réservation introuvable'));
      const checkOutTime = askedOut == null ? before.checkOutTime : askedOut;
      // Nothing to write: the hours are the fiche's already and nothing else is asked.
      if (time === before.checkInTime && checkOutTime === before.checkOutTime && !sessionMoves.length && !sessionAdds.length && !requests.length) {
        outcome = {
          status: 200, changed: false, time, totalCents: 0, collectAt: 'arrival', settledCents: 0, overpaidCents: 0, dueTime: before.earlyArrivalDueTime || null,
        };
        if (typeof within === 'function') within(outcome);
        return;
      }
      // The price is judged first, on a play that is rolled back: a refusal leaves nothing behind, and the real save reads the same base.
      let dry = null;
      try {
        db.transaction(() => {
          dry = priced(id, {
            time, checkOutTime, sessionMoves, sessionAdds, requests, now, paid: cardPaid, evening, departureOpening,
          });
          throw ROLLBACK;
        })();
      } catch (err) {
        if (err !== ROLLBACK) throw err;
      }
      if (dry.error) fail(dry.error);
      const total = dry.totalCents;
      if (acceptedTotalCents != null && Number(acceptedTotalCents) !== total) fail(refuse(409, 'PRICE_CHANGED', 'Prix modifié.', { totalCents: total }));
      if (payment === 'card' && total > Number(paid.amountCents || 0)) fail(refuse(409, 'PRICE_ROSE', 'Le prix a augmenté avant le paiement.', { totalCents: total }));
      if (payment === 'none' && total > 0) fail(refuse(409, 'PAYMENT_REQUIRED', 'Cette heure demande un paiement.', { totalCents: total }));
      const refusal = collectionRefusal(id, total, { time, checkInTime: before.checkInTime, now });
      if (refusal) fail(refusal);

      const lineIdsBefore = extraSalesModel().lineIds(id);
      const factsBefore = cardPaid ? sale.lineFactsOf(id) : null;
      const owedBefore = Number(require('../ports/finance').sumOpenLoweredObligations(db, id).cents || 0);
      const result = priced(id, {
        time, checkOutTime, sessionMoves, sessionAdds, requests, now, write: true, paid: cardPaid, evening, departureOpening,
      });
      if (result.error) fail(result.error);
      const ref = typeof orderRef === 'function' ? orderRef() : orderRef;
      const added = extraSalesModel().stampNewLines(id, lineIdsBefore, {
        source: 'shop', collectAt: result.where, soldAt: now.toISOString(), orderRef: ref,
      });
      extraSalesModel().stampCustomQuantities(id, added, result.lines.filter((line) => line.kind === 'custom'));
      // Guest-bath-session-move rule 14 — each session moved is named; the hour only when it changed.
      const given = typeof history === 'function' ? history() : history;
      reservations().addHistoryEntry(id, 'update', given ? [given] : [
        ...(time !== before.checkInTime || (!sessionMoves.length && !sessionAdds.length && checkOutTime === before.checkOutTime) ? [{
          field: 'arrivalTimeBy', label: 'Heure arrivée', from: before.checkInTime, to: `${time} — ${author}`,
        }] : []),
        ...(checkOutTime !== before.checkOutTime ? [{
          field: 'departureTimeBy', label: 'Heure départ', from: before.checkOutTime, to: `${checkOutTime} — ${author}`,
        }] : []),
        ...sessionMoves.map((move) => ({
          field: 'sessionMovedBy', label: 'Séance', from: `${frDate(move.date)} ${move.start}`, to: `${frDate(move.toDate || move.date)} ${move.to} — ${author}`,
        })),
        ...sessionAdds.map((add) => ({
          field: 'sessionMovedBy', label: 'Séance', from: '', to: `${frDate(add.date)} ${add.start} — ${author}`,
        })),
      ]);
      let money = { settledCents: 0, overpaidCents: 0 };
      if (cardPaid) {
        const started = result.where === 'departure';
        money = sale.settleCard(id, added, {
          ...paid,
          source: paid.source || 'shop',
          ref: paid.ref || ref,
          started,
          now,
          byKey: started ? deltaOf(remainderByKey(result.base.row), remainderByKey(reservations().getRow(id))).byKey : null,
          grown: started ? [] : sale.grownLines(factsBefore, sale.lineFactsOf(id)),
        });
        if (money.error) fail(money.error);
      }
      const after = reservations().getRow(id);
      // Rule 16 — a lowered hour, until J-2: what the guest had paid of the lines that went down is owed back (the fiche's own `lineLowered` obligation, refunded by hand).
      const refundCents = Math.max(0, Number(require('../ports/finance').sumOpenLoweredObligations(db, id).cents || 0) - owedBefore);
      outcome = {
        status: 200,
        changed: true,
        refundCents,
        hours: result.hours,
        time,
        checkOutTime,
        totalCents: toCents(after.finalPrice) - toCents(before.finalPrice),
        collectAt: result.where,
        dueTime: after.earlyArrivalDueTime || null,
        ...(ref ? { orderRef: ref } : {}),
        eveningLoweredCents: result.evening.loweredCents,
        eveningKeptCents: result.evening.keptCents,
        ...money,
      };
      if (typeof within === 'function') within(outcome);
    })();
  } catch (err) {
    if (err !== ROLLBACK) throw err;
  }
  return outcome;
}

/**
 * Composed-stay-guest-lifecycle rule 2 — the name a composed stay goes by in the guest app and its staff notifications, in the language asked:
 * `{ name, to }` — `name` opens a line or a title (« Le domaine », « La Granja et Estiva »), `to` follows a preposition (« au domaine », « à La Granja et Estiva »; « the estate »).
 * Null when the stay is a plain one or no composer is live.
 */
function composedStayName(reservationId, lang = 'fr') {
  const composed = require('../../catalogue/utils/stayComposers').displayOfStay(Number(reservationId));
  if (!composed) return null;
  const en = lang === 'en';
  const raw = (en && composed.stayNameEn) || composed.stayName || composed.propertyLabel || '';
  if (!raw) return null;
  return { name: raw.charAt(0).toUpperCase() + raw.slice(1), to: en ? raw : require('../../catalogue/utils/propertyArticle').format(raw, composed.nameArticle || 'au', 'fr') };
}

/**
 * Composed-stay-guest-lifecycle rule 4 — the price a stay-wide article is billed at on a composed stay (the highest of its properties': the engine's own stay-wide catalogue),
 * as `{ [optionId]: price }`. Empty for any other stay: the lodging's catalogue price is the one.
 */
function stayWidePrices(reservationId) {
  const db = database();
  const row = reservations().getRow(Number(reservationId));
  if (!row || row.kind !== 'reservation' || !require('../../catalogue/utils/stayComposers').composes(db, Number(reservationId))) return {};
  const { storedEngineInput } = require('./storedReservationQuote');
  const loaded = require('../models/pricingInputModel').load(storedEngineInput(db, row));
  const wide = loaded && !loaded.error && loaded.stayWide ? loaded.stayWide.optionsById : null;
  return wide ? Object.fromEntries([...wide.entries()].map(([id, option]) => [Number(id), Number(option.price) || 0])) : {};
}

/** The stay as a message names it: its lodging, or its composer's name (« Le domaine », « La Granja et Aventura Lodge »), in the language asked. */
function stayName(reservationId, lang = 'fr', { composedOnly = false, after = false } = {}) {
  const composed = composedStayName(reservationId, lang);
  if (composed) return after ? composed.to : composed.name;
  if (composedOnly) return null;
  const row = arrivalTimeChangeModel.findReservationsById(database(), Number(reservationId));
  return row && row.name ? row.name : '';
}

/** The arrival the stay's clock starts from when it is a composed one (the event's latest default check-in), else null: the readers of the guest app and of the gate use it in place of the lead's. */
const defaultCheckInOf = (reservationId, db = database()) => require('../../catalogue/utils/stayComposers').defaultCheckInOfStay(db, reservationId);

const nowOf = (options) => (options && options.now) || new Date();
const times = (reservationId, now = new Date(), options = {}) => stayClock().withNow(now, () => timesAt(reservationId, now, options));
const quote = (reservationId, options = {}) => stayClock().withNow(nowOf(options), () => quoteAt(reservationId, { ...options, now: nowOf(options) }));
const apply = (reservationId, options = {}) => stayClock().withNow(nowOf(options), () => applyAt(reservationId, { ...options, now: nowOf(options) }));

module.exports = {
  times, quote, apply, noteHours, stayName, composedStayName, stayWidePrices, defaultCheckInOf, eveningState, eveningStep,
};
