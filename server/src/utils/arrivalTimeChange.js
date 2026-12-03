/**
 * arrivalTimeChange — the guest's change of arrival hour on a stay that exists (specs/guest-app/guest-app-arrival-time.md rules 5-9, 11-18, 19, 21).
 *
 *   times(reservationId, now)  → { status: 200, current, defaultCheckIn, latestCheckIn, earlyThreshold, times: [{ time, state, surchargeCents }], availableFrom, closed } | { status, body }
 *        `state`: `included` (from the lodging's default arrival to its latest) or `early` (from the early option's « Seuil nuit complète », with its surcharge); `current`: the fiche's own hour (always listed);
 *        `surchargeCents`: what that hour costs in full (0 when included or offered), `owedCents` what the hour adds to what is billed now (the difference); `availableFrom`: the first hour the lodging is free when availability removed some,
 *        else null; `closed`: `ARRIVAL_DONE` (the arrival is validated) or `ARRIVAL_PASSED` (the arrival day is over), with an empty list.
 *   stayName(reservationId, lang) → the lodging's name, or a composed stay's own (rule 9).
 *   defaultCheckInOf(reservationId, db?) → a composed stay's event clock (earliest default check-in), or null: the readers of the guest app and of the gate use it.
 *   quote(reservationId, { time, sessionMoves?, requests?, now })  → { status: 200, totalCents, collectAt, dueTime } | { status, body }     writes nothing
 *   apply(reservationId, { time, sessionMoves?, requests?, payment, paid?, acceptedTotalCents?, orderRef?, now, history?, within? })
 *        → { status: 200, changed, time, totalCents, collectAt, settledCents, overpaidCents, dueTime } | { status, body }
 *        `payment`: `none` (nothing to pay: a surcharge is then refused, 409 `PAYMENT_REQUIRED`), `note` (the surcharge joins the arrival complement), `card`
 *        (needs `paid` = { amountCents, paidDate?, reference?, ref?, source? }, the money received: settled through `extraSale`'s own card settlement).
 *        `sessionMoves`: [{ resourceId, date, start, to, toDate?, heating?, eveningDeltaCents?, eveningNeedCents? }] — the stay's stored session moves to `to` (on `toDate`, the same day when absent),
 *        same duration and attributes, in the same save (specs/guest-app/guest-bath-session-move.md). `heating: true` — set by the caller that judged rule 2 of that spec, never read from a request —
 *        lifts the move lock for it alone. The evening money follows `eveningDeltaCents` (what the new hours owe in the evening band beyond the old ones, signed) and `eveningNeedCents`
 *        (what the resource's sessions owe in all before the moves): see `eveningAdjust`. Quote and apply answer `eveningLoweredCents` / `eveningKeptCents` when a move lowers it.
 *        `requests`: extra lines in `extraSale`'s request format (the evening difference of a moved bath), priced and written in the same transaction.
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
  storedBody, mergeOrderLines, optionRows, remainderByKey, deltaOf,
} = require('./stayOrderLines');
const { toCents } = require('./pricing/money');
const { settledByKey } = require('./pricing/storedLines');
const { parseNotes } = require('./midStayExtras');
const { earlierTime } = require('./pricing/timedOptions');
const { isArrivalValidated, dayReached, dayPassed } = require('./pricing/stayClock');
const { localNow } = require('./localDate');
const { getNightBlocksFromTimes } = require('./occupancy');
const { nextLineId } = require('./lineRowTarget');
const extraSale = require('./extraSale');
const { notDepartureCharge } = require('./departureChargeLines');

const database = () => require('../database');
const reservations = () => require('../models/reservationsModel');
const controller = () => require('../controllers/reservationsController');
const stayClock = () => require('../models/stayClockModel');
const extraSalesModel = () => require('../models/extraSalesModel');
const eveningLabelOf = (resourceId) => {
  const row = database().prepare('SELECT name FROM resources WHERE id = ?').get(Number(resourceId));
  return `${row && row.name ? row.name : 'Bain'} — supplément soirée`;
};
const staySeams = () => require('./staySeams');
const { composes } = require('./stayComposers');

const ROLLBACK = Symbol('arrival-time-rollback');
const STEP_MINUTES = 30;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const EARLY = 'early_check_in';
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
  const latests = propertyIds.map((propertyId) => (db.prepare('SELECT latestCheckIn FROM properties WHERE id = ?').get(propertyId) || {}).latestCheckIn)
    .filter((time) => TIME_PATTERN.test(String(time || '')));
  const defaultCheckIn = (loaded.settings.stayClock && loaded.settings.stayClock.defaultCheckIn) || '15:00';
  const earliestLatest = latests.length ? latests.reduce((a, b) => (a < b ? a : b)) : DEFAULT_LATEST;
  return {
    row,
    defaultCheckIn,
    latestCheckIn: earliestLatest < defaultCheckIn ? defaultCheckIn : earliestLatest,
    earlyOption,
    earlyThreshold: earlyOption ? (TIME_PATTERN.test(String(earlyOption.autoFullNightThreshold || '')) ? earlyOption.autoFullNightThreshold : DEFAULT_THRESHOLD) : null,
    composed: Boolean(composed && composed.length) || composes(db, id),
  };
}

// Rule 7 — the judge is `reservationsModel.validateAvailability`, and the composition's own judge on every property of a composed stay.
function isFree(row, time, composed) {
  const blocks = getNightBlocksFromTimes(time, row.checkOutTime);
  if (reservations().validateAvailability(row.propertyId, row.startDate, row.endDate, time, row.checkOutTime, row.id, blocks, { allowPastDates: true })) return false;
  if (!composed) return true;
  return !staySeams().availabilityRefusal({
    propertyId: row.propertyId, startDate: row.startDate, endDate: row.endDate, checkInTime: time, checkOutTime: row.checkOutTime,
  }, row);
}

// What an hour costs in full: the early line of the stay re-priced at that hour, the surcharge of nothing else.
function earlySurchargeCents(row, time) {
  const { quoteStoredReservation } = require('./storedReservationQuote');
  const quote = quoteStoredReservation(database(), row, { checkInTime: time, earlyArrivalDueTime: null });
  if (!quote || quote.error) return 0;
  const line = (quote.optionLines || []).find((candidate) => candidate.autoOptionType === EARLY);
  return line ? toCents(line.totalPrice) : 0;
}

function timesAt(reservationId, now) {
  const id = Number(reservationId);
  const facts = factsOf(id);
  if (!facts) return refuse(404, 'RESERVATION_NOT_FOUND', 'Réservation introuvable');
  const { row } = facts;
  const base = {
    status: 200, current: row.checkInTime || facts.defaultCheckIn, defaultCheckIn: facts.defaultCheckIn, latestCheckIn: facts.latestCheckIn, earlyThreshold: facts.earlyThreshold, times: [], availableFrom: null, closed: null,
  };
  if (isArrivalValidated(row)) return { ...base, closed: 'ARRIVAL_DONE' };
  const { today, nowTime } = localNow(now);
  if (dayPassed(row.startDate, today)) return { ...base, closed: 'ARRIVAL_PASSED' };

  const defaultMin = minutesOf(facts.defaultCheckIn);
  const candidates = [];
  if (facts.earlyOption) for (let m = minutesOf(facts.earlyThreshold); m < defaultMin; m += STEP_MINUTES) candidates.push({ time: timeOf(m), state: 'early' });
  for (let m = defaultMin; m <= minutesOf(facts.latestCheckIn); m += STEP_MINUTES) candidates.push({ time: timeOf(m), state: 'included' });

  // Rule 8 — on the arrival day an hour already past is not offered.
  const ahead = String(row.startDate) === today ? candidates.filter((candidate) => candidate.time > nowTime) : candidates;
  const free = ahead.filter((candidate) => isFree(row, candidate.time, facts.composed));
  // `owedCents`: what choosing the hour adds NOW — the surcharge of the hour less what the stay already bills for its early arrival (rule 16), nothing when offered.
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
  return { ...base, times: listed, availableFrom: free.length && free.length < ahead.length ? free[0].time : null };
}

// The stored early line of the stay (the first one), or null: where it sits, whether it is offered, what it contributes to the acompte and the solde.
function storedEarlyLine(reservationId) {
  return database().prepare(`SELECT ro.lineId, ro.inComplement, ro.offered, ro.acompteContribTtc, ro.soldeContribTtc FROM reservation_options ro JOIN options o ON o.id = ro.optionId
    WHERE ro.reservationId = ? AND o.autoOptionType = ? ORDER BY ro.lineId LIMIT 1`).get(reservationId, EARLY) || null;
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
  const heating = moves.some((move) => move && move.heating === true);
  return { body: { ...body, resources, ...(heating ? { confirmHeatingMove: true } : {}) } };
}

/**
 * The evening money of the moves (guest-bath-session-move rules 10-11). The evening supplement of a bath is custom lines of the stay named by their stable key
 * `evening:resource:<id>`; a move changes what the sessions owe in the evening band by `eveningDeltaCents`, from `eveningNeedCents` (the resource's whole need before the moves).
 *   - dearer: owes what the new need exceeds both what the lines bill and the old need (so a supplement collected earlier and no longer needed is not asked twice);
 *   - cheaper: the lines not yet collected go down to the new need, never below what is collected; what is collected is kept, never refunded nor credited.
 * An offered line stays offered: nothing is owed nor lowered on a bath whose supplement was offered.
 * → `{ body, requests, loweredCents, keptCents }`: `requests` are the new lines, in `extraSale`'s request format. `eveningStep` is one move's arithmetic (pure), shared with the
 * guest app's sheet, which words it before anything is written.
 */
function eveningStep({
  billed, collected, need, delta, offered = false,
}) {
  const none = { oweCents: 0, lowerCents: 0, keptCents: 0 };
  if (offered || !delta) return none;
  const next = need + delta;
  if (delta > 0) return { ...none, oweCents: Math.max(0, next - Math.max(billed, need)) };
  const lowerCents = billed - Math.max(collected, Math.min(billed, next));
  return { ...none, lowerCents, keptCents: Math.max(0, Math.min(-delta - lowerCents, collected)) };
}

/** What the stay's evening supplement lines of a resource hold: `{ billedCents, collectedCents, offered }` (the lines not offered count). */
function eveningState(id, resourceId) {
  const db = database();
  const hasRef = db.prepare('PRAGMA table_info(reservation_custom_options)').all().some((c) => c.name === 'fulfilmentRef');
  const stay = reservations().getRow(Number(id));
  const lines = hasRef && stay ? db.prepare('SELECT lineId FROM reservation_custom_options WHERE reservationId = ? AND fulfilmentRef = ?' + notDepartureCharge(db) + ' ORDER BY lineId').all(Number(id), `evening:resource:${Number(resourceId)}`)
    .map((row) => extraSalesModel().findLine(id, `custom:${row.lineId}`)).filter(Boolean) : [];
  const live = lines.filter((line) => !line.offered);
  const collectedOf = (line) => line.settledCents > 0 || line.paidCents > 0 || earlyLineCollected(stay, line.row);
  return {
    billedCents: live.reduce((sum, line) => sum + line.totalCents, 0),
    collectedCents: live.filter(collectedOf).reduce((sum, line) => sum + line.totalCents, 0),
    offered: lines.some((line) => line.offered),
  };
}

/** The evening money of the moves, applied to the PUT body: see `eveningStep`. */
function eveningAdjust(id, body, moves, labelOf) {
  const plan = { body, requests: [], loweredCents: 0, keptCents: 0 };
  const asked = moves.filter((move) => Number.isFinite(Number(move.eveningDeltaCents)) && Number(move.eveningDeltaCents) !== 0);
  if (!asked.length) return plan;
  const db = database();
  const hasRef = db.prepare('PRAGMA table_info(reservation_custom_options)').all().some((c) => c.name === 'fulfilmentRef');
  const byResource = new Map();
  asked.forEach((move) => byResource.set(Number(move.resourceId), [...(byResource.get(Number(move.resourceId)) || []), move]));
  const newAmounts = new Map();
  for (const [resourceId, list] of byResource) {
    const ref = `evening:resource:${resourceId}`;
    const rows = hasRef ? db.prepare('SELECT lineId, id FROM reservation_custom_options WHERE reservationId = ? AND fulfilmentRef = ?' + notDepartureCharge(db) + ' ORDER BY lineId').all(Number(id), ref) : [];
    const stay = reservations().getRow(id);
    const lines = rows.map((row) => extraSalesModel().findLine(id, `custom:${row.lineId}`)).filter(Boolean)
      .map((line) => ({
        line, amount: line.totalCents, collected: line.settledCents > 0 || line.paidCents > 0 || earlyLineCollected(stay, line.row), offered: line.offered,
      }));
    const offered = lines.some((entry) => entry.offered);
    const live = lines.filter((entry) => !entry.offered);
    let need = Number(list[0].eveningNeedCents) || 0;
    const billed = () => live.reduce((sum, entry) => sum + entry.amount, 0);
    const collected = () => live.filter((entry) => entry.collected).reduce((sum, entry) => sum + entry.amount, 0);
    for (const move of list) {
      const delta = Number(move.eveningDeltaCents);
      const step = eveningStep({
        billed: billed(), collected: collected(), need, delta, offered,
      });
      if (step.oweCents > 0) {
        const request = {
          articleRef: 'custom', label: labelOf(resourceId), amount: step.oweCents / 100, quantity: 1, fulfilmentRef: ref,
        };
        plan.requests.push(request);
        live.push({ pseudo: request, amount: step.oweCents, collected: false });
      }
      let cut = step.lowerCents;
      for (let i = live.length - 1; i >= 0 && cut > 0; i -= 1) {
        if (live[i].collected) continue;
        const take = Math.min(live[i].amount, cut);
        live[i].amount -= take;
        cut -= take;
      }
      plan.loweredCents += step.lowerCents;
      plan.keptCents += step.keptCents;
      const next = need + delta;
      need = next;
    }
    live.forEach((entry) => {
      if (entry.pseudo) entry.pseudo.amount = entry.amount / 100;
      else if (entry.amount !== entry.line.totalCents) newAmounts.set(Number(entry.line.row.id), entry.amount);
    });
  }
  plan.requests = plan.requests.filter((request) => request.amount > 0);
  if (newAmounts.size) {
    plan.body = {
      ...body,
      customOptions: (body.customOptions || [])
        .filter((c) => newAmounts.get(Number(c.customOptionId)) !== 0)
        .map((c) => (newAmounts.has(Number(c.customOptionId)) ? { ...c, amount: newAmounts.get(Number(c.customOptionId)) / 100 } : c)),
    };
  }
  return plan;
}

// The evening difference of a moved bath, or any extra line: `extraSale`'s request format, appended as a sale appends it (the arrival complement, or the departure's once the stay's extras are carved out).
function withRequests(body, requests, where = 'arrival') {
  if (!requests.length) return { body, lines: [] };
  const parsed = extraSale.parseRequests(requests);
  if (parsed.error) return { error: parsed.error };
  const { withArrivalRouting, withCustomLine } = extraSale.__sale;
  const db = database();
  const rows = optionRows(db, parsed.lines);
  let next = body;
  for (const line of parsed.lines) {
    next = line.kind === 'custom' ? withCustomLine(next, line) : mergeOrderLines(next, [line], rows, (table) => nextLineId(db, table));
  }
  return { body: where === 'arrival' ? withArrivalRouting(next) : next, lines: parsed.lines };
}

/**
 * Prices the change inside the caller's transaction: the stored stay restated as the engine of today prices it (the base), then the same stay at the new hour.
 * With `write`, the save is real; otherwise a dry run. → `{ error }` | `{ facts, base, written, totalCents, dueTime, body, lines }`.
 */
function priced(id, {
  time, sessionMoves, requests, now, write, paid,
}) {
  const facts = factsOf(id);
  if (!facts) return { error: refuse(404, 'RESERVATION_NOT_FOUND', 'Réservation introuvable') };
  const { row } = facts;
  if (!TIME_PATTERN.test(String(time || ''))) return { error: refuse(400, 'INVALID_REQUEST', 'Heure invalide.') };
  // A bath moved alone (the hour kept) is allowed to a stay that has started too (rule 35).
  if (time !== row.checkInTime && isArrivalValidated(row)) return { error: refuse(409, 'ARRIVAL_DONE', 'Votre arrivée est déjà enregistrée.') };
  if (time !== row.checkInTime) {
    const listing = timesAt(id, now);
    if (listing.status !== 200) return { error: listing };
    if (!listing.times.some((entry) => entry.time === time)) return { error: refuse(409, 'TIME_UNAVAILABLE', 'Cette heure n’est plus disponible.', { times: listing.times, availableFrom: listing.availableFrom }) };
  }
  const stored = storedBody(id);
  // An early option the stay does not store was never billed: its base is the stay at the default hour (no early line), and only a changed hour sells the line (rule 14).
  const unstoredEarly = Boolean(facts.earlyOption) && time !== row.checkInTime && !storedEarlyLine(id);
  const base = unstoredEarly
    ? extraSale.__sale.dryRunFor(id, { ...stored, checkInTime: facts.defaultCheckIn, restatePricing: true }, 'shop')
    : extraSale.__sale.restatedBase(id, 'shop');
  if (base.refused) return { error: base.refused };
  const moved = withSessionMoves(stored, sessionMoves);
  if (moved.error) return { error: moved.error };
  const where = extraSale.collectionOf(id, now);
  const evening = eveningAdjust(id, moved.body, sessionMoves, eveningLabelOf);
  const asked = withRequests(evening.body, [...requests, ...evening.requests], where);
  if (asked.error) return { error: asked.error };

  const { today } = localNow(now);
  const dueTime = dueTimeAfter(facts, time, { paid, today });
  if (dueTime !== (row.earlyArrivalDueTime || null)) {
    database().prepare("UPDATE reservations SET earlyArrivalDueTime = ?, updatedAt = datetime('now') WHERE id = ?").run(dueTime, id);
  }
  // A line the stay already stores stays where it sits (rule 14): only the line this gesture sells joins the arrival complement.
  const autoInComplement = unstoredEarly ? [...new Set([...(stored.autoOptionsInComplement || []), Number(facts.earlyOption.id)])] : stored.autoOptionsInComplement;
  const body = { ...asked.body, checkInTime: time, ...(autoInComplement ? { autoOptionsInComplement: autoInComplement } : {}) };
  const options = {
    sale: 'shop', saleBase: base.row, now, arrivalTimeChange: { keepEarly: time !== row.checkInTime },
  };
  const written = controller().performUpdate(id, structuredClone(body), write ? options : { ...options, dryRun: true });
  if (written.status !== 200) return { error: { status: written.status, body: written.body } };
  const finalOf = (stay) => toCents(stay && stay.finalPrice);
  const totalCents = write ? null : finalOf(written.row) - finalOf(row);
  return {
    facts, base, written, totalCents, dueTime, body, lines: asked.lines, where, evening,
  };
}

function quoteAt(reservationId, {
  time, sessionMoves = [], requests = [], now,
} = {}) {
  const id = Number(reservationId);
  let outcome = null;
  try {
    database().transaction(() => {
      const result = priced(id, { time, sessionMoves, requests, now });
      if (result.error) outcome = result.error;
      else {
        const complement = collectionRefusal(id, result.totalCents, { time, checkInTime: result.facts.row.checkInTime, now });
        outcome = complement || {
          status: 200, totalCents: result.totalCents, collectAt: result.where, dueTime: result.dueTime, changed: time !== result.facts.row.checkInTime,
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
  time, sessionMoves = [], requests = [], payment = 'none', paid = null, acceptedTotalCents = null, orderRef = null, now, history = null, within = null,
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
      // Nothing to write: the hour is the fiche's already and nothing else is asked.
      if (time === before.checkInTime && !sessionMoves.length && !requests.length) {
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
          dry = priced(id, { time, sessionMoves, requests, now, paid: cardPaid });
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
      const result = priced(id, {
        time, sessionMoves, requests, now, write: true, paid: cardPaid,
      });
      if (result.error) fail(result.error);
      const ref = typeof orderRef === 'function' ? orderRef() : orderRef;
      const added = extraSalesModel().stampNewLines(id, lineIdsBefore, {
        source: 'shop', collectAt: result.where, soldAt: now.toISOString(), orderRef: ref,
      });
      extraSalesModel().stampCustomQuantities(id, added, result.lines.filter((line) => line.kind === 'custom'));
      reservations().addHistoryEntry(id, 'update', [(typeof history === 'function' ? history() : history) || {
        field: 'arrivalTimeBy', label: 'Heure arrivée', from: before.checkInTime, to: `${time} — ${AUTHOR}`,
      }]);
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
      outcome = {
        status: 200,
        changed: true,
        time,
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

/** The stay as a message names it: its lodging, or its composer's name (« Domaine entier », « La Granja et Aventura Lodge »), in the language asked. */
function stayName(reservationId, lang = 'fr') {
  const id = Number(reservationId);
  const composed = require('./stayComposers').displayOfStay(id);
  if (composed) return (lang === 'en' && composed.stayNameEn) || composed.stayName || composed.propertyLabel || '';
  const row = database().prepare('SELECT p.name FROM reservations r LEFT JOIN properties p ON p.id = r.propertyId WHERE r.id = ?').get(id);
  return row && row.name ? row.name : '';
}

/** The arrival the stay's clock starts from when it is a composed one (the event's earliest default check-in), else null: the readers of the guest app and of the gate use it in place of the lead's. */
const defaultCheckInOf = (reservationId, db = database()) => require('./stayComposers').defaultCheckInOfStay(db, reservationId);

const nowOf = (options) => (options && options.now) || new Date();
const times = (reservationId, now = new Date()) => stayClock().withNow(now, () => timesAt(reservationId, now));
const quote = (reservationId, options = {}) => stayClock().withNow(nowOf(options), () => quoteAt(reservationId, { ...options, now: nowOf(options) }));
const apply = (reservationId, options = {}) => stayClock().withNow(nowOf(options), () => applyAt(reservationId, { ...options, now: nowOf(options) }));

module.exports = {
  times, quote, apply, stayName, defaultCheckInOf, eveningState, eveningStep,
};
