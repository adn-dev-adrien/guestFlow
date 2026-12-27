/**
 * The guest's arrival hour (specs/guest-app/guest-app-arrival-time.md): the home card, the hours offered, the quote, the save, the card payment of a surcharge
 * and the move of a bath session the hour calls for (rules 32-40; « Changer une séance » goes through the same code, `shifts` / `shift`).
 *
 *   GET  /arrival-time                    → { arrival, departure, refundNotice, footnote }: the hours offered (specs/guest-app/guest-app-early-late-booking.md), each with what it adds NOW
 *   POST /arrival-time/quote  { time?, checkOutTime?, bathShifts? } → { total, totalLabel, lines, canCard, canNote, noteLabel, termsRequired, bath, refundNotice }
 *   POST /arrival-time        { time?, checkOutTime?, bathShifts?, payment, acceptedTotal, acceptedTerms?, expectedCurrent } (Idempotency-Key) → { time, checkOutTime } | { orderId, paymentUrl }
 *   GET  /shop/resources/:id/shifts?date&start&notBefore · POST /shop/resources/:id/shifts { date, start, to, payment?, acceptedTotal }
 *
 * Every figure is the core service's (`arrivalTimeChange`, which writes the hour through the fiche's own save): this controller judges what only the plugin
 * knows (the card window, the bath shifts, the order row of a card payment, the push). The client computes nothing.
 */

const sdk = require('../../sdk');
const { parisDate } = require('../currentStay');
const { languageOf } = require('../language');
const { fail: failGuest, refusal, textOf } = require('../refusals');
const labels = require('../orderLabels');
const arrivalTime = require('../arrivalTime');
const { addDays: arrivalTimeAddDays } = require('../currentStay');
const bathShift = require('../bathShift');
const { LABELS: SHOP_LABELS, morningLabel } = require('./shopController');
const { ignitionInHours, openingOn } = require('../serviceHours');
const { isArrivalOrder } = require('../models/ordersModel');

const publicHttp = sdk.coreModule('publicHttp');
const addDaysIso = (date, days) => arrivalTimeAddDays(date, days);
const { roundMoney } = sdk.coreModule('money');
const paymentProviders = sdk.coreModule('paymentProviders');
const moveLock = sdk.coreModule('sessionMoveLock');
const termsModel = sdk.coreModule('termsModel');
const termsActivities = sdk.coreModule('termsActivities');
const { acceptTerms } = require('./guestTerms');
const { isObject, positiveInt, invalid } = require('./inputShape');
const { isReceptionOnly } = sdk.coreModule('roles');
const { dayReached } = sdk.coreModule('stayClock');
const { sasLockReason } = sdk.coreModule('sasEditWindow');
const change = () => sdk.coreModule('arrivalTimeChange');

const HOLD_MS = 30 * 60 * 1000;
const CLIENT_KEY = /^[A-Za-z0-9._:-]{8,100}$/;
const ORDER_SOURCE = 'guestOrder';
const PUSH_CHANNEL = 'guest-arrival-time';
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PAYMENTS = Object.freeze(['card', 'note', 'none']);
const HOURLY_ACTIVITY = 'resource';
const MAX_SHIFTS = 5;
const BOOKABLE = new Set(['free', 'evening']);
const LINE_TITLE = 'Heures d’arrivée et de départ';
const parisTime = (at) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
const OFF_REASONS = Object.freeze({
  taken: 'Réservé', staff: 'Réservé', heating: 'Chauffe', closed: 'Fermé', past: 'Passé', other: 'Indisponible',
});


// The core's refusals of an hour change, in the guest app's words (the codes never move: the app branches on them).
const CORE_REFUSALS = Object.freeze({
  ARRIVAL_DONE: [409, 'ARRIVAL_DONE', 'arrivalDone'],
  ARRIVAL_PASSED: [409, 'ARRIVAL_DONE', 'arrivalDone'],
  ARRIVAL_CLOSED: [409, 'ARRIVAL_CLOSED', 'arrivalClosed'],
  DEPARTURE_PASSED: [409, 'ARRIVAL_CLOSED', 'arrivalClosed'],
  DEPARTURE_CLOSED: [409, 'DEPARTURE_CLOSED', 'departureClosed'],
  FULL_NIGHT_LOCKED: [409, 'FULL_NIGHT_LOCKED', 'fullNightLocked'],
  MID_STAY_EXTRAS_CLOSED: [409, 'ARRIVAL_CLOSED', 'arrivalClosed'],
  TIME_UNAVAILABLE: [409, 'TIME_UNAVAILABLE', 'arrivalTimeGone'],
  PRICE_CHANGED: [409, 'PRICE_CHANGED', 'priceChanged'],
  PRICE_ROSE: [409, 'PRICE_CHANGED', 'arrivalPriceRose'],
  PAYMENT_REQUIRED: [409, 'PAYMENT_REQUIRED', 'arrivalPaymentRequired'],
  COMPLEMENT_OVERRIDDEN: [409, 'COMPLEMENT_OVERRIDDEN', 'arrivalOverridden'],
  SESSION_MOVE_LOCKED: [409, 'SESSION_MOVE_LOCKED', 'arrivalSessionLocked'],
  SLOT_UNAVAILABLE: [409, 'SLOT_UNAVAILABLE', 'arrivalNoShift'],
  SESSION_NOT_FOUND: [409, 'SESSION_NOT_FOUND', 'arrivalSessionGone'],
  SLOT_TAKEN: [409, 'SLOT_TAKEN', 'slotJustTaken'],
  RESOURCE_SLOT_TAKEN: [409, 'SLOT_TAKEN', 'slotJustTaken'],
  SESSIONS_OVERLAP: [409, 'SLOT_TAKEN', 'slotJustTaken'],
});

function buildArrivalTimeController({
  db, arrivals, orders, stays, stayLines, lodgings, shop, scheduler, serviceHours, payments, push, maxOrderTotal, guestHost, now,
  translator = null, demoPricing = null, demoOrders = () => null, replay = () => null, deliveries = () => [],
}) {
  const fail = failGuest;

  function guarded(handler) {
    return async (req, res) => {
      try {
        return await handler(req, res);
      } catch (err) {
        if (err && err.status && err.code && err.key) return fail(res, err);
        throw err;
      }
    };
  }

  /** The core's `{ status, body }` refusal as a guest refusal, plus the details the app may redraw from (fresh hours, new total). */
  function coreRefusal(result, lang, stay) {
    const body = (result && result.body) || {};
    const known = CORE_REFUSALS[body.code];
    const [status, code, key] = known || [409, 'STAY_NOT_WRITABLE', 'stayNotWritable'];
    const details = {};
    if (body.code === 'TIME_UNAVAILABLE' && Array.isArray(body.times)) {
      details.times = body.times.map((entry) => arrivalTime.timeView(entry, lang));
      if (body.availableFrom) details.availableFromLabel = arrivalTime.wordsOf(lang).availableFrom(labels.timeLabel(body.availableFrom, lang));
    }
    if (body.code === 'TIME_UNAVAILABLE' && Array.isArray(body.departureTimes)) {
      details.departureTimes = body.departureTimes.map((entry) => arrivalTime.timeView(entry, lang));
      if (body.availableUntil) details.availableUntilLabel = arrivalTime.wordsOf(lang).availableUntil(labels.timeLabel(body.availableUntil, lang));
    }
    if (['PRICE_CHANGED', 'PRICE_ROSE'].includes(body.code) && body.totalCents != null) {
      const owed = Math.max(0, body.totalCents) / 100;
      details.total = owed;
      details.totalLabel = labels.priceLabel(owed, lang);
    }
    return { refusal: refusal(status, code, key), details: Object.keys(details).length ? details : undefined, stay };
  }

  const answerWith = (res, out) => fail(res, out.refusal, out.details);
  const lodgingNameOf = (stay) => change().stayName(stay.id, 'fr') || (lodgings().get(stay.propertyId) || {}).name || '';
  const personOf = (stay) => [stay.clientFirstName, stay.clientLastName].filter(Boolean).join(' ');

  /** Rule 3 — a card payment awaited, still living (its 30 minutes): `{ orderId, paymentUrl, time }`. */
  function pendingOf(stayId, at) {
    const order = orders().listForStay(stayId)
      .find((o) => isArrivalOrder(o) && !o.lines[0].bathOnly && o.status === 'awaiting_payment' && o.heldUntil && Date.parse(o.heldUntil) > at.getTime());
    if (!order) return null;
    return { orderId: order.id, paymentUrl: order.paymentUrl || null, time: order.lines[0].time };
  }

  // The stay's resource lines with their stored sessions (ignition ticks included), as the fiche holds them.
  const resourceLinesOf = (stay) => (stay.demo ? [] : (stayLines().ofStay(stay.id) || { resourceLines: [] }).resourceLines);

  const resourceRow = (resourceId) => db().prepare('SELECT id, name, heatUpMinutes, slotDuration FROM read_resources WHERE id = ?').get(Number(resourceId)) || null;
  const resourceNameOf = (row, lang) => {
    const tr = typeof translator === 'function' ? translator(lang) : null;
    return (tr && typeof tr.resourceName === 'function' && tr.resourceName(Number(row.id), row.name)) || row.name;
  };

  const minutes = bathShift.minutesOf;
  const sessionsOfResource = (stay, resourceId) => resourceLinesOf(stay).filter((line) => Number(line.resourceId) === Number(resourceId)).flatMap((line) => line.sessions || []);

  /** The evening port of the core's service: what sessions owe in the evening, what the stay's lines bill of it (guest-bath-session-move rules 10-11), in cents. */
  function eveningPort(stay) {
    const provider = scheduler();
    const ready = provider && typeof provider.eveningNeed === 'function' && typeof provider.eveningLines === 'function';
    return {
      need: (resourceId, sessions) => (ready ? Math.round(provider.eveningNeed({ resourceId, propertyId: stay.propertyId, sessions }) * 100) : 0),
      lines: (reservationId, resourceId) => (ready && !stay.demo
        ? provider.eveningLines({ reservation: { id: reservationId, propertyId: stay.propertyId }, resourceId }).map((line) => ({ lineId: line.lineId, cents: Math.round(line.amount * 100) })) : []),
    };
  }

  /**
   * Guest-bath-session-move rules 1-4, 10-11 — what a stored session may be moved to, by its regime:
   * `{ movable, regime, reason, message, notice, session, days: [{ date, label, available, reasonLabel, slots }], targets }` or `{ missing: true }`.
   * `free`: any bookable slot of the stay (the scheduler's own, for the session's duration, the moved session ignored, the heat-up counted from now);
   * `heating`: later starts only, the same day, one hour at most from the first start of the heating shift, the heat-up not asked again; `started`: none.
   * `notBefore`: the new arrival. `targets` is the flat list of the days' slots, each with its `date`.
   */
  /**
   * The days and priced slots a bath session of `duration` minutes may take (the free regime of `shiftsOf`, and the first session of a stay that has none):
   * `nextSessions(placedAt)` is what the stay's sessions of the resource would be with that target. `operator` also lists the slots that cannot be chosen,
   * greyed with their reason (arrival-sas-rework rule 23); the guest's list holds the bookable ones only.
   */
  function slotDays({ stay, lodging }, {
    resourceId, duration, ignoreSessions = [], notBefore = null, nextSessions, operator = false, skip = null, viewOnly = false, atPayment = false,
  }, at, lang) {
    // specs/pricing/hourly-absences.md rules 7, 10, 11 — the guest's own choice only: not the operator's page, not a payment.
    const honourAbsences = !operator && !atPayment;
    const scheduleOf = shop.scheduleOf(lodging, at);
    const canIgnite = ignitionInHours(scheduleOf);
    const bounded = notBefore ? { ...stay, checkInTime: notBefore } : stay;
    const L = SHOP_LABELS[lang];
    const W = bathShift.wordsOf(lang);
    const port = eveningPort(stay);
    const placed = sessionsOfResource(stay, resourceId);
    const need = port.need(Number(resourceId), placed);
    const held = stay.demo ? { billedCents: 0, collectedCents: 0 } : change().eveningState(stay.id, resourceId, port);
    const view = (target) => {
      const placedAt = { date: target.date, start: target.start, end: target.end };
      const next = port.need(Number(resourceId), nextSessions(placedAt));
      const evening = port.need(Number(resourceId), [placedAt]) > 0;
      const step = change().eveningStep({ billed: held.billedCents, collected: held.collectedCents, need, next });
      const owed = step.oweCents / 100;
      const noteChangeLabel = step.lowerCents > 0 ? W.lowered(labels.priceLabel(step.lowerCents / 100, lang)) : (step.keptCents > 0 ? W.kept : null);
      return {
        date: target.date,
        start: target.start,
        end: target.end,
        label: `${labels.timeLabel(target.start, lang)} – ${labels.timeLabel(target.end, lang)}`,
        state: evening ? 'evening' : 'free',
        band: evening ? 'evening' : 'day',
        priceLabel: owed > 0 ? W.evening(labels.priceLabel(owed, lang)) : (noteChangeLabel || W.free),
        supplement: owed,
        ...(noteChangeLabel ? { noteChangeLabel } : {}),
      };
    };
    if (viewOnly) return { days: [], view };
    const found = scheduler() && scheduler().slotsForStay({
      resourceId: Number(resourceId), propertyId: stay.propertyId, stay: bounded, now: at, heatFrom: at, canIgnite, ignoreSessions, honourAbsences,
    });
    const endOf = (start) => bathShift.clockOf(minutes(start) + duration);
    const off = (date, slot, reasonLabel) => ({
      date, start: slot.start, end: endOf(slot.start), label: labels.timeLabel(slot.start, lang), state: 'unavailable', band: 'day', priceLabel: reasonLabel, supplement: 0, unavailable: true, reasonLabel,
    });
    const judged = (date, candidate) => {
      const verdict = scheduler().validateSessions({
        resourceId: Number(resourceId), propertyId: stay.propertyId, stay: bounded, sessions: [{ date, start: candidate.start, end: candidate.end }],
        now: at, heatFrom: at, canIgnite, ignoreSessions, honourAbsences,
      });
      return Boolean(verdict && verdict.ok);
    };
    const days = (found ? found.days : []).map((day) => {
      const fits = (slot) => minutes(slot.start) + duration <= 24 * 60;
      const own = (slot) => Boolean(skip) && day.date === skip.date && slot.start === skip.start;
      let slots;
      if (operator) {
        slots = day.slots.filter((slot) => !own(slot)).map((slot) => {
          if (!BOOKABLE.has(slot.state)) return off(day.date, slot, OFF_REASONS[slot.state] || OFF_REASONS.other);
          if (!fits(slot) || !judged(day.date, { start: slot.start, end: endOf(slot.start) })) return off(day.date, slot, OFF_REASONS.other);
          return view({ date: day.date, start: slot.start, end: endOf(slot.start) });
        });
      } else {
        // Every open slot is a start; the planning judges the session's whole duration, whatever the grid.
        slots = day.slots.filter((slot) => BOOKABLE.has(slot.state) && fits(slot) && !own(slot))
          .map((slot) => ({ start: slot.start, end: endOf(slot.start) }))
          .filter((candidate) => judged(day.date, candidate))
          .map((candidate) => view({ date: day.date, ...candidate }));
      }
      const open = slots.filter((slot) => !slot.unavailable);
      const reasonLabel = day.closed || day.slots.every((slot) => ['closed', 'past'].includes(slot.state)) ? L.bathClosed : L.bathFull;
      return {
        date: day.date, label: morningLabel(day.date, lang), available: open.length > 0, ...(open.length ? {} : { reasonLabel }), slots,
      };
    });
    return { days, view };
  }

  function shiftsOf({ stay, lodging }, {
    resourceId, date, start, notBefore = null, operator = false, atPayment = false,
  }, at, lang) {
    const W = bathShift.wordsOf(lang);
    const session = sessionsOfResource(stay, resourceId).find((s) => s.date === date && s.start === start);
    if (!session) return { missing: true };
    const row = resourceRow(resourceId);
    const base = { session: { resourceId: Number(resourceId), date, start, end: session.end }, days: [], targets: [] };
    if (!stay.demo) arrivals().pruneShifts(stay.id, resourceId, sessionsOfResource(stay, resourceId));
    const recorded = !stay.demo && arrivals().hasShift(stay.id, resourceId, date, start);
    const regime = bathShift.regimeOf({
      session, heatUpMinutes: row ? row.heatUpMinutes : 0, recorded, now: at,
    });
    if (regime === 'started' && !operator) return { ...base, regime, movable: false, reason: 'started', message: W.started, notice: null };
    // Arrival-sas-rework rule 23 — the operator may move a session that heats or has started, after the warning of its regime (`force` on the write lifts that refusal only).
    const warning = operator && regime !== 'free' ? OPERATOR_WORDS.warning[regime] : null;
    const guest = { stay, lodging };
    const placed = sessionsOfResource(stay, resourceId);
    const moved = (placedAt) => placed.map((s) => (s.date === date && s.start === start ? { ...s, ...placedAt } : s));

    let days;
    let notice = null;
    if (regime === 'heating') {
      notice = W.heating;
      const L = SHOP_LABELS[lang];
      const scheduleOf = shop.scheduleOf(lodging, at);
      const canIgnite = ignitionInHours(scheduleOf);
      const bounded = notBefore ? { ...stay, checkInTime: notBefore } : stay;
      const ignoreSessions = [{ date, start }];
      const { view } = slotDays(guest, {
        resourceId, duration: minutes(session.end) - minutes(start), ignoreSessions, notBefore, nextSessions: moved, viewOnly: true,
      }, at, lang);
      const candidates = bathShift.candidateStarts({
        originalStart: arrivals().originalStart(stay.id, resourceId, date, start), currentStart: start, end: session.end, notBefore: null,
      });
      const slots = candidates.filter((candidate) => {
        const verdict = scheduler() && scheduler().validateSessions({
          resourceId: Number(resourceId), propertyId: stay.propertyId, stay: bounded, sessions: [{ date, start: candidate.start, end: candidate.end }],
          now: at, heatFrom: at, canIgnite, ignoreSessions, alreadyHeating: true, honourAbsences: !operator && !atPayment,
        });
        return verdict && verdict.ok;
      }).map((candidate) => view({ date, ...candidate }));
      days = [{ date, label: morningLabel(date, lang), available: slots.length > 0, ...(slots.length ? {} : { reasonLabel: L.bathFull }), slots }];
    } else {
      days = slotDays(guest, {
        resourceId, duration: minutes(session.end) - minutes(start), ignoreSessions: [{ date, start }], notBefore, nextSessions: moved, operator, skip: { date, start }, atPayment,
      }, at, lang).days;
    }
    const targets = days.flatMap((day) => day.slots).filter((slot) => !slot.unavailable);
    if (targets.length) return { ...base, regime, movable: true, reason: null, message: null, notice, warning, days, targets };
    const reason = regime === 'heating' ? 'far' : 'none';
    return {
      ...base, regime, movable: false, reason, message: reason === 'far' ? W.tooFar : W.noneFree, notice, warning, days, targets: [],
    };
  }

  /** The line the sheet shows for a session: « Bain nordique · sam. 5 déc., 17 h – 18 h ». */
  function sessionLine(resourceId, session, lang) {
    const row = resourceRow(resourceId);
    const name = row ? resourceNameOf(row, lang) : bathShift.wordsOf(lang).resource;
    return `${name} · ${labels.sessionLabel(session, lang)}`;
  }

  /** Rules 32, 38 — the sessions of the arrival day that start before `time`, each with what may be done about it. */
  function bathInfo(guest, time, at, lang) {
    const { stay } = guest;
    const before = bathShift.sessionsBeforeArrival({ lines: resourceLinesOf(stay), startDate: stay.startDate, time });
    if (!before.length) return null;
    const W = bathShift.wordsOf(lang);
    return {
      sessions: before.map((s) => {
        const found = shiftsOf(guest, { resourceId: s.resourceId, date: s.date, start: s.start, notBefore: time }, at, lang);
        return {
          resourceId: s.resourceId,
          date: s.date,
          start: s.start,
          end: s.end,
          label: sessionLine(s.resourceId, s, lang),
          message: W.before(labels.timeLabel(s.start, lang)),
          movable: Boolean(found.movable),
          regime: found.regime,
          ...(found.notice ? { notice: found.notice } : {}),
          ...(found.movable ? {} : { reason: found.reason, reasonMessage: found.message }),
          days: (found.days || []).map((day) => ({ ...day, slots: day.slots.map((slot) => publicSlot(slot, lang)) })),
        };
      }),
    };
  }

  /**
   * The moves a request asks for, judged against the session's own regime and targets: `{ moves: [{ resourceId, date, start, to, toDate?, heating? }] }`
   * or a refusal. The evening money is the core's to apply (`arrivalTimeChange.eveningStep`), through `eveningPort`; `heating` is set here, from the judged
   * regime, and never from the request (guest-bath-session-move rule 8).
   */
  function movesOf(guest, asked, time, at, lang, { operator = false, force = false } = {}) {
    const moves = [];
    for (const want of asked) {
      const found = shiftsOf(guest, { ...want, notBefore: time, operator }, at, lang);
      if (found.missing) return { refusal: refusal(409, 'SESSION_NOT_FOUND', 'arrivalSessionGone') };
      if (found.regime === 'started' && !operator) return { refusal: refusal(409, 'SESSION_MOVE_LOCKED', 'arrivalSessionLocked') };
      const toDate = want.toDate || want.date;
      const target = (found.targets || []).find((t) => t.date === toDate && t.start === want.to);
      if (!target) return { refusal: refusal(409, 'SLOT_UNAVAILABLE', 'arrivalNoShift') };
      // The warning is the first answer and `force` answers it: nothing above (slot, other stays, price) is lifted by it.
      if (found.warning && !force) {
        return { refusal: refusal(409, found.regime === 'started' ? 'SESSION_STARTED' : 'SESSION_HEATING', 'arrivalSessionLocked'), details: { warning: found.warning } };
      }
      moves.push({
        resourceId: Number(want.resourceId),
        date: want.date,
        start: want.start,
        to: want.to,
        ...(toDate !== want.date ? { toDate } : {}),
        ...(found.regime !== 'free' ? { heating: true } : {}),
      });
    }
    return { moves, requests: [] };
  }

  function shiftsInputError(list) {
    if (list === undefined) return null;
    if (!Array.isArray(list) || list.length > MAX_SHIFTS) return invalid('invalidRequest');
    const bad = list.some((s) => !isObject(s) || Object.keys(s).some((k) => !['resourceId', 'date', 'start', 'to', 'toDate'].includes(k))
      || !positiveInt(s.resourceId) || !DAY.test(String(s.date)) || !HHMM.test(String(s.start)) || !HHMM.test(String(s.to))
      || (s.toDate !== undefined && !DAY.test(String(s.toDate))));
    return bad ? invalid('invalidRequest') : null;
  }

  // Rule 37 of the gift-voucher campaigns spec, as the shop asks it: a bath moved owes the terms of the `resource` activity once per published version and per stay.
  function termsOf(stay, moved) {
    const out = { required: [], accepted: [] };
    if (!moved) return out;
    const activity = termsActivities.find(HOURLY_ACTIVITY);
    const current = activity ? termsModel.getCurrent(HOURLY_ACTIVITY) : null;
    if (!current) return out;
    const previous = stay.demo ? null : termsModel.findAcceptanceByReservation(stay.id, HOURLY_ACTIVITY);
    if (previous && previous.termsVersionId === current.id) return out;
    out.required.push({
      activity: HOURLY_ACTIVITY, label: activity.label, version: current.version, versionId: current.id, url: `/terms/${HOURLY_ACTIVITY}`,
    });
    return out;
  }

  // The core's service, on the stored stay or — for a demo session — on the transient copy the demo pricing writes and rolls back.
  const withCore = (guest, at, run) => (guest.stay.demo ? demoPricing.onStay(guest.stay, at, run) : run(guest.stay.id));

  /** The opening of the service hours on the departure day (early-late-booking rule 8), or null: the core falls back on the default departure. */
  function openingOf(guest, at) {
    const { stay } = guest;
    if (!stay.endDate) return null;
    const lodging = { propertyId: stay.propertyId, ...(lodgings().findEnabled(stay.propertyId) || {}) };
    return openingOn(stay.endDate, shop.scheduleOf(lodging, at));
  }

  /** Rules 1, 3 — may this stay's hours be set now? `null` or the refusal: until the departure day, whatever the arrival says (the core judges each hour). The demo stay shows the card whenever it is not over. */
  function windowRefusal(guest, at) {
    const { stay } = guest;
    if (stay.demo) return null;
    const marks = arrivals().marks(stay.id);
    if (!marks) return refusal(404, 'STAY_NOT_FOUND', 'stayNotFound');
    if (dayReached(marks.endDate, parisDate(at))) return refusal(409, 'ARRIVAL_CLOSED', 'arrivalClosed');
    return null;
  }

  // ---------------------------------------------------------------------- the card

  /** `/me` — rules 1-4: the card, or null. */
  function cardOf(guest, at, lang) {
    const { stay } = guest;
    if (!stay || !['stay', 'preArrival'].includes(guest.mode)) return null;
    if (stay.demo) {
      if (guest.mode !== 'preArrival') return null;
      const simulated = demoOrders().answerOf(guest.session.id);
      return arrivalTime.cardView({
        answered: Boolean(simulated), time: simulated ? simulated.time : (stay.checkInTime || stay.defaultCheckIn || '15:00'), checkOutTime: (simulated && simulated.checkOutTime) || stay.checkOutTime || stay.defaultCheckOut, startDate: stay.startDate, lang,
      });
    }
    const marks = arrivals().marks(stay.id);
    if (!marks || stay.kind !== 'reservation') return null;
    const today = parisDate(at);
    if (!arrivalTime.cardShows({
      startDate: marks.startDate, endDate: marks.endDate, today, nowTime: parisTime(at), validated: marks.validated,
    })) return null;
    const arrivalPart = arrivalTime.arrivalPartShows({ startDate: marks.startDate, endDate: marks.endDate, today, validated: marks.validated });
    return arrivalTime.cardView({
      answered: Boolean(arrivals().answerOf(stay.id, marks.startDate, marks.endDate)),
      time: marks.checkInTime || stay.defaultCheckIn || '15:00',
      checkOutTime: marks.checkOutTime || stay.defaultCheckOut || '10:00',
      startDate: marks.startDate,
      pending: pendingOf(stay.id, at),
      arrivalPart,
      refundable: arrivalTime.refundableOn({ startDate: marks.startDate, today }),
      lang,
    });
  }

  // ---------------------------------------------------------------------- read

  /** Rule 16 — « Annulable et remboursable jusqu'au 3 décembre ; ensuite, plus de remboursement. », or « Non remboursable ». */
  function refundNoticeOf({ startDate, refundable, fullNight = false }, lang) {
    const W = arrivalTime.wordsOf(lang);
    if (!refundable || fullNight) return W.nonRefundable;
    // The server refuses a refund from J-2 00:00: the last refundable day is J-3.
    return W.refundable(arrivalTime.longDate(addDaysIso(startDate, -(arrivalTime.CARD_LEAD_DAYS + 1)), lang));
  }

  /** What the booked hour of one picker costs, to word the cheaper hours as what goes back. */
  function billedOf(times, refundable) {
    const current = times.find((entry) => entry.current);
    return { billedCents: current ? Number(current.surchargeCents) || 0 : 0, refundable: Boolean(refundable) };
  }

  /** The hours offered, as the page renders them: what `GET /arrival-time` answers, and what a `CURRENT_CHANGED` refusal carries to redraw from. */
  function listingView(guest, listing, lang) {
    const { stay } = guest;
    const answered = stay.demo ? Boolean(demoOrders().answerOf(guest.session.id)) : Boolean(arrivals().answerOf(stay.id, stay.startDate, stay.endDate));
    const W = arrivalTime.wordsOf(lang);
    const lbl = (time) => labels.timeLabel(time, lang);
    const { departure } = listing;
    const arrival = listing.closed ? null : {
      current: listing.current,
      currentLabel: lbl(listing.current),
      times: listing.times.map((entry) => arrivalTime.timeView(entry, lang, billedOf(listing.times, listing.refundable))),
      bound: listing.availableFrom ? W.availableFrom(lbl(listing.availableFrom)) : null,
      locked: listing.fullNightLocked ? W.fullNightLocked(lbl(listing.current)) : null,
    };
    return {
      answered,
      arrival,
      departure: departure ? {
        current: departure.current,
        currentLabel: lbl(departure.current),
        times: departure.times.map((entry) => arrivalTime.timeView(entry, lang, billedOf(departure.times, listing.refundable))),
        bound: departure.availableUntil ? W.availableUntil(lbl(departure.availableUntil)) : null,
        closedNotice: departure.lateClosed ? W.departureClosed : null,
        locked: departure.fullNightLocked ? W.fullNightLocked(lbl(departure.current)) : null,
      } : null,
      refundNotice: refundNoticeOf({ startDate: stay.startDate, refundable: listing.refundable, fullNight: Boolean(listing.fullNightLocked || (departure && departure.fullNightLocked)) }, lang),
      footnote: W.footnote,
    };
  }

  const read = guarded((req, res) => {
    const { stay } = req.guest;
    const lang = languageOf(req, stay);
    const at = now();
    const closed = windowRefusal(req.guest, at);
    if (closed) return fail(res, closed);
    const listing = withCore(req.guest, at, (id) => change().times(id, at, { departureOpening: openingOf(req.guest, at) }));
    if (listing.status !== 200) return fail(res, coreRefusal(listing, lang).refusal);
    if (listing.closed && !listing.departure) return fail(res, refusal(409, 'ARRIVAL_DONE', 'arrivalDone'));
    return publicHttp.ok(res, listingView(req.guest, listing, lang));
  });

  // ---------------------------------------------------------------------- quote

  function quoteBody(body) {
    if (!isObject(body) || Object.keys(body).some((k) => !['time', 'checkOutTime', 'bathShifts'].includes(k))) return invalid('invalidRequest');
    if (body.time === undefined && body.checkOutTime === undefined) return invalid('invalidTime');
    if ((body.time !== undefined && !HHMM.test(String(body.time))) || (body.checkOutTime !== undefined && !HHMM.test(String(body.checkOutTime)))) return invalid('invalidTime');
    return shiftsInputError(body.bathShifts);
  }

  // The hours the request keeps: the one not named stays the fiche's own (demo: the stay's).
  function hoursOf(guest, body) {
    const { stay } = guest;
    const marks = stay.demo ? null : arrivals().marks(stay.id);
    const simulated = stay.demo ? demoOrders().answerOf(guest.session.id) : null;
    const currentIn = marks ? marks.checkInTime : ((simulated && simulated.time) || stay.checkInTime || stay.defaultCheckIn || '15:00');
    const currentOut = marks ? marks.checkOutTime : ((simulated && simulated.checkOutTime) || stay.checkOutTime || stay.defaultCheckOut || '10:00');
    return { time: body.time || currentIn, checkOutTime: body.checkOutTime || currentOut, currentIn, currentOut };
  }

  // What the guest is asked: never negative (a lowered hour on the note owes nothing, rule 14); `rawCents` is the core's own signed figure, which its judge compares.
  const askedOf = (quoted) => {
    const totalCents = Math.max(0, quoted.totalCents);
    return { total: totalCents / 100, totalCents, rawCents: quoted.totalCents };
  };

  /** The priced change: `{ total (euros, never negative), totalCents, rawCents, dueTime, moves, requests, bath, terms }` or `{ refusal, details }`. */
  function priced(guest, body, at, lang) {
    const { stay } = guest;
    const closed = windowRefusal(guest, at);
    if (closed) return { refusal: closed };
    const { time, checkOutTime, currentIn } = hoursOf(guest, body);
    const bath = time === currentIn ? null : withCore(guest, at, () => bathInfo(guest, time, at, lang));
    const asked = movesOf(guest, body.bathShifts || [], time, at, lang);
    if (asked.refusal) return asked;
    const quoted = withCore(guest, at, (id) => change().quote(id, {
      time, checkOutTime, sessionMoves: asked.moves, requests: asked.requests, now: at, evening: eveningPort(stay), departureOpening: openingOf(guest, at),
    }));
    if (quoted.status !== 200) return coreRefusal(quoted, lang, stay);
    return {
      ...asked, ...askedOf(quoted), time, checkOutTime, dueTime: quoted.dueTime, changed: quoted.changed, bath, terms: termsOf(stay, asked.moves.length > 0),
      eveningLoweredCents: quoted.eveningLoweredCents, eveningKeptCents: quoted.eveningKeptCents, hours: quoted.hours, refundable: quoted.refundable, refundPaid: quoted.refundPaid,
    };
  }

  /** Guest-bath-session-move rule 11 — what a move to a cheaper band does to the money, said before the confirmation. */
  function bathNoticeOf(out, lang) {
    const W = bathShift.wordsOf(lang);
    if (out.eveningLoweredCents > 0) return { bathNotice: W.lowered(labels.priceLabel(out.eveningLoweredCents / 100, lang)) };
    if (out.eveningKeptCents > 0) return { bathNotice: W.kept };
    return {};
  }

  const quote = guarded((req, res) => {
    const error = quoteBody(req.body);
    if (error) return fail(res, error);
    const { stay } = req.guest;
    const lang = languageOf(req, stay);
    const at = now();
    const out = priced(req.guest, req.body, at, lang);
    if (out.refusal) return answerWith(res, out);
    const { currentIn, currentOut } = hoursOf(req.guest, req.body);
    const W = arrivalTime.wordsOf(lang);
    const hours = out.hours || { arrivalCents: 0, departureCents: 0 };
    const lines = [
      ...(hours.arrivalCents > 0 ? [{ key: 'arrival', label: `${W.arrivalTitle} · ${labels.timeLabel(out.time, lang)}`, amount: hours.arrivalCents / 100, amountLabel: labels.priceLabel(hours.arrivalCents / 100, lang) }] : []),
      ...(hours.departureCents > 0 ? [{ key: 'departure', label: `${W.departureHead} · ${labels.timeLabel(out.checkOutTime, lang)}`, amount: hours.departureCents / 100, amountLabel: labels.priceLabel(hours.departureCents / 100, lang) }] : []),
    ];
    const refundCents = out.refundable ? Math.max(0, -out.rawCents) : 0;
    return publicHttp.ok(res, {
      time: out.time,
      timeLabel: labels.timeLabel(out.time, lang),
      checkOutTime: out.checkOutTime,
      checkOutTimeLabel: labels.timeLabel(out.checkOutTime, lang),
      changed: Boolean(out.changed),
      total: out.total,
      totalLabel: labels.priceLabel(out.total, lang),
      lines,
      // Money paid comes back (« À rembourser »); lines still on the note simply go down (« Retiré de la note »).
      ...(refundCents > 0 ? (out.refundPaid
        ? { refund: refundCents / 100, refundLabel: labels.priceLabel(refundCents / 100, lang) }
        : { takenOff: refundCents / 100, takenOffLabel: labels.priceLabel(refundCents / 100, lang) }) : {}),
      canCard: out.total > 0 && Boolean(paymentProviders.active()),
      canNote: out.total > 0,
      noteLabel: SHOP_LABELS[lang].payOnArrival,
      ...(out.terms.required.length ? { termsRequired: out.terms.required } : {}),
      bath: out.bath,
      refundNotice: refundNoticeOf({ startDate: req.guest.stay.startDate, refundable: Boolean(out.refundable), fullNight: Boolean(hours.fullNight) }, lang),
      nonRefundableNotice: out.total > 0 && !out.refundable ? W.nonRefundable : null,
      ...bathNoticeOf(out, lang),
      ...(currentIn === out.time && currentOut === out.checkOutTime ? { unchanged: true } : {}),
    });
  });

  // ---------------------------------------------------------------------- save

  function saveBody(body, { withTime = true } = {}) {
    const allowed = withTime
      ? ['time', 'checkOutTime', 'bathShifts', 'payment', 'acceptedTotal', 'acceptedTerms', 'returnPath', 'expectedCurrent']
      : ['date', 'start', 'to', 'toDate', 'payment', 'acceptedTotal', 'acceptedTerms', 'returnPath'];
    if (!isObject(body) || Object.keys(body).some((k) => !allowed.includes(k))) return invalid('invalidRequest');
    if (withTime) {
      if (body.time === undefined && body.checkOutTime === undefined) return invalid('invalidTime');
      if ((body.time !== undefined && !HHMM.test(String(body.time))) || (body.checkOutTime !== undefined && !HHMM.test(String(body.checkOutTime)))) return invalid('invalidTime');
      const bad = shiftsInputError(body.bathShifts);
      if (bad) return bad;
      const expected = body.expectedCurrent;
      if (expected !== undefined && !(isObject(expected) && Object.keys(expected).every((k) => ['time', 'checkOutTime'].includes(k))
        && Object.values(expected).every((v) => HHMM.test(String(v))))) return invalid('invalidTime');
    }
    if (body.toDate !== undefined && !DAY.test(String(body.toDate))) return invalid('invalidRequest');
    if (body.payment !== undefined && !PAYMENTS.includes(body.payment)) return invalid('invalidPayment');
    if (body.acceptedTotal !== undefined && !(typeof body.acceptedTotal === 'number' && Number.isFinite(body.acceptedTotal) && body.acceptedTotal >= 0)) return invalid('invalidRequest');
    if (body.acceptedTerms !== undefined && !(Array.isArray(body.acceptedTerms) && body.acceptedTerms.length <= 5
      && body.acceptedTerms.every((t) => isObject(t) && typeof t.activity === 'string' && positiveInt(t.versionId) && Object.keys(t).length === 2))) return invalid('invalidRequest');
    if (body.returnPath !== undefined && (typeof body.returnPath !== 'string' || body.returnPath.length > 200)) return invalid('invalidRequest');
    return null;
  }

  /** Rule 21 — the facts of the staff's push: the hours before and after, and what each one adds. */
  function pushFacts({
    stay, previous, previousOut, asked, checkOutTime, out, hours,
  }) {
    const moneyCents = out.total > 0 ? out.totalCents : 0;
    return {
      from: previous,
      to: asked.time,
      endDate: stay.endDate,
      surchargeCents: moneyCents,
      ...(checkOutTime !== previousOut ? {
        departure: {
          from: previousOut, to: checkOutTime, date: stay.endDate, surchargeCents: hours ? Math.min(moneyCents, hours.departureCents) : 0,
        },
        arrivalCents: hours ? Math.min(moneyCents, hours.arrivalCents) : null,
      } : {}),
    };
  }

  /** Rule 25 — the staff's push, once the change is committed. Best effort. */
  function notify(stay, facts) {
    const text = arrivalTime.pushOf({
      lodging: lodgingNameOf(stay), name: personOf(stay), startDate: stay.startDate, ...facts,
    });
    Promise.resolve()
      .then(() => push().sendToPref(PUSH_CHANNEL, { ...text, url: `/reservations/${Number(stay.id)}` }))
      .catch(() => {});
  }

  /** Rule 38 — the sessions of the arrival day still before the new hour after the change: « Bain à 17 h non déplacé ». */
  function unmovedAfter(stay, time, moves) {
    const moved = new Set(moves.map((m) => `${m.resourceId}|${m.date}|${m.start}`));
    return bathShift.sessionsBeforeArrival({ lines: resourceLinesOf(stay), startDate: stay.startDate, time })
      .filter((s) => !moved.has(`${s.resourceId}|${s.date}|${s.start}`));
  }

  /** The order of a card payment, its snapshot: the hour, the one it replaces, the bath moves and the evening lines priced at the quote. `bathOnly`: a bath moved alone, the hour is the fiche's at payment. */
  const snapshotOf = (body, out, previous, bathOnly = false, previousOut = null) => [{
    kind: 'arrivalTime',
    title: LINE_TITLE,
    // Only the hours the guest changed: the other stays the fiche's own at payment (an operator change in between is never reverted).
    time: !bathOnly && body.time && body.time !== previous ? body.time : null,
    previousTime: previous,
    checkOutTime: !bathOnly && out.checkOutTime && out.checkOutTime !== previousOut ? out.checkOutTime : null,
    previousCheckOutTime: previousOut,
    bathShifts: out.moves,
    requests: out.requests,
    total: out.total,
    ...(bathOnly ? { bathOnly: true } : {}),
  }];

  /**
   * Rule 15 — what is on the note is ONE order of the guest like a shop item, kept in the transaction of the save: its lines and amount follow the hours still owed there
   * (the stay's stored lines), and it goes when nothing is. Card orders stay one per payment.
   */
  function syncNoteOrder({
    stayId, sessionId, at, collectAt,
  }) {
    const held = change().noteHours(stayId);
    const existing = orders().findNoteHours(stayId);
    if (!held) {
      if (existing) orders().removeNoteHours(existing.id);
      return;
    }
    const total = held.cents / 100;
    const lines = [{
      kind: 'arrivalTime',
      title: LINE_TITLE,
      time: held.arrivalTime,
      previousTime: held.defaultCheckIn,
      checkOutTime: held.departureTime,
      previousCheckOutTime: held.defaultCheckOut,
      bathShifts: [],
      requests: [],
      total,
    }];
    if (existing) orders().setHoursLines(existing.id, { lines, total });
    else orders().create({ reservationId: stayId, sessionId, payment: 'note', status: 'confirmed', lines, total, collectAt: collectAt || 'arrival', now: at });
  }

  const sessionKey = (m) => `${Number(m.resourceId)}|${m.date}|${m.start}`;

  /**
   * Rule 15 — a new change withdraws the arrival order still awaited and its link. A bath moved alone and an hour change are two gestures: they withdraw each other
   * only on a session both of them touch.
   */
  async function withdrawWaiting(stay, at, { bathOnly, moves }) {
    const touched = new Set(moves.map(sessionKey));
    for (const waiting of orders().listForStay(stay.id).filter((o) => isArrivalOrder(o) && o.status === 'awaiting_payment')) {
      const line = waiting.lines.find((l) => l.kind === 'arrivalTime') || {};
      if ((bathOnly || line.bathOnly) && !(line.bathShifts || []).some((m) => touched.has(sessionKey(m)))) continue;
      const moved = orders().markAbandoned(waiting.id, at);
      if (moved && waiting.paymentLinkId) {
        try { await payments().withdrawBasketLink(waiting.paymentLinkId); } catch { /* the link lapses within 30 minutes anyway */ }
      }
    }
  }

  const linkTitleOf = (body, out, bathOnly, lang) => (bathOnly
    ? `${bathShift.wordsOf(lang).linkTitle} — ${labels.lineLabel({ kind: 'arrivalTime', time: body.time, bathOnly: true, bathShifts: out.moves }, lang)}`
    : `${LINE_TITLE} — ${labels.lineLabel({ kind: 'arrivalTime', time: body.time !== out.currentIn ? body.time : null, previousTime: out.currentIn, checkOutTime: out.checkOutTime !== out.currentOut ? out.checkOutTime : null, previousCheckOutTime: out.currentOut }, lang)}`);

  /** Rule 15 — « Payer maintenant »: nothing changes before the payment; the order row only lets the payment find its hour. */
  async function cardPayment(req, res, body, {
    out, at, clientKey, previous, previousOut, bathOnly,
  }) {
    const { stay } = req.guest;
    if (!paymentProviders.active()) return fail(res, refusal(409, 'CARD_UNAVAILABLE', 'cardToNote'));
    await withdrawWaiting(stay, at, { bathOnly, moves: out.moves });
    let order;
    try {
      order = orders().create({
        reservationId: stay.id, sessionId: req.guest.session.id, payment: 'card', status: 'awaiting_payment', lines: snapshotOf(body, out, previous, bathOnly, previousOut), total: out.total,
        heldUntil: new Date(at.getTime() + HOLD_MS).toISOString(), clientKey, collectAt: 'arrival', now: at,
      });
    } catch (err) {
      if (clientKey && err && err.code === 'SQLITE_CONSTRAINT_UNIQUE') return replay(res, orders().findByClientKey(req.guest.session.id, clientKey));
      throw err;
    }
    const host = guestHost();
    try {
      const link = await payments().basketLink(stay.id, {
        source: ORDER_SOURCE,
        ref: order.id,
        title: `Commande #${order.id}`,
        lines: [{ title: linkTitleOf(body, out, bathOnly, 'fr'), amountCents: out.totalCents }],
      }, { redirectUrl: host ? `https://${host}/commande/${order.id}` : null });
      orders().setPaymentLink(order.id, link.linkId, link.url);
      return publicHttp.ok(res, { orderId: order.id, paymentUrl: link.url });
    } catch (err) {
      orders().markFailed(order.id, now());
      return fail(res, refusal((err && err.httpStatus) || 502, (err && err.error) || 'PAYMENT_UNAVAILABLE', 'cardUnavailable'));
    }
  }

  /**
   * The save for a demo session: judged and priced like a real one, answered, written nowhere (rule 31). A card payment is the only change that leaves an order to
   * show; a free change or a note sells nothing, and a bath moved alone never answers the hour.
   */
  function demoSave(req, res, body, { out, at, clientKey, bathOnly }) {
    const { stay } = req.guest;
    const sessionId = req.guest.session.id;
    const card = out.total > 0 && body.payment === 'card';
    if (card && !paymentProviders.active()) return fail(res, refusal(409, 'CARD_UNAVAILABLE', 'cardToNote'));
    if (!bathOnly) demoOrders().answer(sessionId, body.time, body.checkOutTime || null);
    if (!card) {
      const answer = { time: body.time, checkOutTime: body.checkOutTime || null, demo: true };
      if (clientKey) demoOrders().saveAnswer(sessionId, clientKey, answer);
      return publicHttp.ok(res, answer);
    }
    const simulated = demoOrders().add(sessionId, {
      reservationId: null,
      payment: 'card',
      status: 'confirmed',
      lines: snapshotOf(body, out, stay.checkInTime, bathOnly, stay.checkOutTime || stay.defaultCheckOut || null),
      arrivalTime: body.time,
      total: out.total,
      deliverAt: null,
      fulfilment: 'delivery',
      pickupPlace: null,
      clientKey,
      collectAt: 'arrival',
      createdAt: at.toISOString(),
      deliverMoved: 0,
      amendmentsJson: null,
    });
    return publicHttp.ok(res, { orderId: simulated.id, status: 'confirmed', demo: true });
  }

  /** « Changer une séance » alone: the hour stays the fiche's, only the sessions move (no window, a started stay included). */
  function pricedKeepingHour(guest, body, at, lang) {
    const { stay } = guest;
    const asked = movesOf(guest, body.bathShifts || [], null, at, lang);
    if (asked.refusal) return asked;
    const quoted = withCore(guest, at, (id) => change().quote(id, {
      time: body.time, sessionMoves: asked.moves, requests: asked.requests, now: at, evening: eveningPort(stay),
    }));
    if (quoted.status !== 200) return coreRefusal(quoted, lang, stay);
    return {
      ...asked, ...askedOf(quoted), time: body.time, checkOutTime: null, dueTime: quoted.dueTime, changed: false, bath: null, terms: termsOf(stay, asked.moves.length > 0),
      eveningLoweredCents: quoted.eveningLoweredCents, eveningKeptCents: quoted.eveningKeptCents,
    };
  }

  /**
   * Shared by `POST /arrival-time` and `POST /shop/resources/:id/shifts`: the hour (kept, for a bath moved alone: `windowed: false`) and the moves, paid or not.
   * `body` = `{ time, bathShifts, payment, acceptedTotal, acceptedTerms, expectedCurrent }`.
   */
  async function saveChange(req, res, body, { windowed = true } = {}) {
    const { stay } = req.guest;
    const bathOnly = !windowed;
    const rawKey = req.get('Idempotency-Key');
    if (rawKey !== undefined && !CLIENT_KEY.test(rawKey)) return fail(res, invalid('invalidRequest'));
    const clientKey = rawKey || null;
    const lang = languageOf(req, stay);
    const at = now();
    if (stay.demo && clientKey) {
      const simulated = demoOrders().findByClientKey(req.guest.session.id, clientKey);
      if (simulated) return publicHttp.ok(res, { orderId: simulated.id, status: 'confirmed', demo: true });
      const saved = demoOrders().savedAnswer(req.guest.session.id, clientKey);
      if (saved) return publicHttp.ok(res, saved);
    }
    const earlier = clientKey && !stay.demo ? orders().findByClientKey(req.guest.session.id, clientKey) : null;
    if (earlier) return replay(res, earlier);
    // Rule 41 — a change saved and answered once is answered again with the same result, whatever the stay says now (a retry after a lost answer).
    const savedAnswer = clientKey && !stay.demo ? arrivals().savedAnswer(req.guest.session.id, clientKey) : null;
    if (savedAnswer) return publicHttp.ok(res, savedAnswer);
    // Rule 42 — the hours the guest saw are the fiche's: another moved them since (the operator), so the page reads them again before anything is judged.
    if (windowed && body.expectedCurrent !== undefined) {
      const listing = withCore(req.guest, at, (id) => change().times(id, at, { departureOpening: openingOf(req.guest, at) }));
      const seen = body.expectedCurrent;
      const moved = (seen.time !== undefined && seen.time !== listing.current) || (seen.checkOutTime !== undefined && listing.departure && seen.checkOutTime !== listing.departure.current);
      if (listing.status === 200 && moved) {
        return fail(res, refusal(409, 'CURRENT_CHANGED', 'arrivalCurrentChanged'), listingView(req.guest, listing, lang));
      }
    }
    const asked = windowed ? { ...body, ...(({ time, checkOutTime }) => ({ time, checkOutTime }))(hoursOf(req.guest, body)) } : body;
    const out = windowed ? priced(req.guest, asked, at, lang) : pricedKeepingHour(req.guest, body, at, lang);
    if (out.refusal) return answerWith(res, out);
    const ceiling = Number(maxOrderTotal()) || 500;
    if (out.total > ceiling) return fail(res, refusal(400, 'ORDER_LIMIT', 'maxTotal', { amount: labels.priceLabel(ceiling, lang) }));
    const payment = body.payment || 'none';
    if (out.total > 0 && payment === 'none') return fail(res, invalid('choosePayment'));
    if (body.acceptedTotal !== undefined && Math.round(body.acceptedTotal * 100) !== out.totalCents) {
      return fail(res, refusal(409, 'PRICE_CHANGED', 'priceChanged'), { total: out.total, totalLabel: labels.priceLabel(out.total, lang) });
    }
    const termsRefusal = acceptTerms({ acceptedTerms: body.acceptedTerms, ip: req.ip, userAgent: req.get('user-agent') }, stay, out.terms, at);
    if (termsRefusal) return fail(res, termsRefusal);
    if (stay.demo) return demoSave(req, res, asked, { out, at, clientKey, bathOnly });
    const marks = arrivals().marks(stay.id);
    const previous = marks.checkInTime;
    const previousOut = marks.checkOutTime;
    const checkOutTime = windowed ? asked.checkOutTime : previousOut;
    if (out.total > 0 && payment === 'card') return cardPayment(req, res, asked, {
      out: { ...out, currentIn: previous, currentOut: previousOut }, at, clientKey, previous, previousOut, bathOnly,
    });

    const firstAnswer = windowed && !arrivals().answerOf(stay.id, marks.startDate, marks.endDate);
    let notes = [];
    const result = change().apply(stay.id, {
      time: asked.time,
      checkOutTime,
      sessionMoves: out.moves,
      requests: out.requests,
      payment: out.total > 0 ? 'note' : 'none',
      acceptedTotalCents: out.rawCents,
      now: at,
      evening: eveningPort(stay),
      departureOpening: openingOf(req.guest, at),
      within: (outcome) => {
        if (windowed) arrivals().record(stay.id, { startDate: marks.startDate, endDate: marks.endDate, time: asked.time, checkOutTime, now: at });
        if (windowed) syncNoteOrder({ stayId: stay.id, sessionId: req.guest.session.id, at, collectAt: outcome.collectAt });
        out.moves.forEach((m) => arrivals().recordMove(stay.id, m));
        if (windowed && asked.time !== previous) notes = deliveries(stays().byId(stay.id), { time: asked.time, at, lang });
      },
    });
    if (result.status !== 200) return answerWith(res, coreRefusal(result, lang, stay));
    if (previous !== asked.time || checkOutTime !== previousOut || out.moves.length || firstAnswer) {
      notify(stay, {
        ...pushFacts({ stay, previous, previousOut, asked, checkOutTime, out, hours: result.hours }),
        first: firstAnswer,
        settled: out.total > 0 ? 'note' : null,
        shifts: out.moves,
        unmoved: windowed ? unmovedAfter(stay, asked.time, out.moves) : [],
        bathOnly,
      });
    }
    await withdrawWaiting(stay, at, { bathOnly, moves: out.moves });
    const answer = { time: asked.time, checkOutTime, ...(notes.length ? { notes: notes.map((n) => n.text) } : {}) };
    if (clientKey) arrivals().saveAnswer(req.guest.session.id, clientKey, answer, at);
    return publicHttp.ok(res, answer);
  }

  const save = guarded(async (req, res) => {
    const error = saveBody(req.body);
    if (error) return fail(res, error);
    return saveChange(req, res, { ...req.body, bathShifts: req.body.bathShifts || [] });
  });

  // ---------------------------------------------------------------------- bath shifts (« Changer une séance »)

  /** A target as the app reads it: no internal figure, the supplement worded. */
  const publicSlot = (slot, lang) => ({
    start: slot.start,
    end: slot.end,
    label: slot.label,
    state: slot.state,
    band: slot.band,
    priceLabel: slot.priceLabel,
    supplement: slot.supplement,
    ...(slot.supplement > 0 ? { supplementLabel: labels.priceLabel(slot.supplement, lang) } : {}),
    ...(slot.noteChangeLabel ? { noteChangeLabel: slot.noteChangeLabel } : {}),
    ...(slot.unavailable ? { unavailable: true, reasonLabel: slot.reasonLabel } : {}),
  });

  const shifts = guarded((req, res) => {
    const { stay } = req.guest;
    const resourceId = /^\d+$/.test(String(req.params.id)) ? Number(req.params.id) : NaN;
    const { date, start, notBefore } = req.query;
    if (!Number.isInteger(resourceId) || resourceId <= 0) return fail(res, invalid('invalidId'));
    if (!DAY.test(String(date)) || !HHMM.test(String(start)) || (notBefore !== undefined && !HHMM.test(String(notBefore)))) return fail(res, invalid('invalidRequest'));
    const lang = languageOf(req, stay);
    const found = shiftsOf(req.guest, {
      resourceId, date, start, notBefore: notBefore || null,
    }, now(), lang);
    if (found.missing) return fail(res, refusal(404, 'ITEM_NOT_FOUND', 'arrivalSessionGone'));
    return publicHttp.ok(res, {
      movable: found.movable,
      regime: found.regime,
      message: found.message,
      notice: found.notice,
      days: found.days.map((day) => ({ ...day, slots: day.slots.map((slot) => publicSlot(slot, lang)) })),
    });
  });

  const shift = guarded(async (req, res) => {
    const error = saveBody(req.body, { withTime: false });
    if (error) return fail(res, error);
    const resourceId = /^\d+$/.test(String(req.params.id)) ? Number(req.params.id) : NaN;
    const {
      date, start, to, toDate,
    } = req.body;
    if (!Number.isInteger(resourceId) || resourceId <= 0 || !DAY.test(String(date)) || !HHMM.test(String(start)) || !HHMM.test(String(to))) return fail(res, invalid('invalidRequest'));
    const { stay } = req.guest;
    const time = stay.demo ? (stay.checkInTime || stay.defaultCheckIn || '15:00') : arrivals().marks(stay.id).checkInTime;
    return saveChange(req, res, {
      time,
      bathShifts: [{
        resourceId, date, start, to, ...(toDate && toDate !== date ? { toDate } : {}),
      }],
      ...(req.body.acceptedTotal !== undefined ? { acceptedTotal: req.body.acceptedTotal } : {}),
      ...(req.body.payment !== undefined ? { payment: req.body.payment } : {}),
      ...(req.body.acceptedTerms !== undefined ? { acceptedTerms: req.body.acceptedTerms } : {}),
    }, { windowed: false });
  });


  // ---------------------------------------------------------------------- the operator's side (arrival SAS bath page)

  /**
   * specs/sas/arrival-sas-rework.md rules 22-25 — the arrival SAS plans the bath through the guest app's own engine: the same days and slots (`shiftsOf`), the same prices, the same move and
   * price rules, for a reservation id and an operator instead of a guest session. The operator's list also names the slots that cannot be chosen, with their reason. Nothing is re-derived:
   * a supplement is the evening difference the core's service writes as a line of the arrival complement; a first session (a bath sold or offered and not placed yet) is priced the same way.
   *
   *   GET  /api/guest-app/reservations/:id/bath/shifts?resourceId&date&start   a session to move: `{ mode: 'move', movable, regime, message, notice, session, days }`
   *   GET  /api/guest-app/reservations/:id/bath/shifts?resourceId              the first session: `{ mode: 'plan', movable, message, days }`
   *   POST /api/guest-app/reservations/:id/bath/move/quote  { resourceId, date?, start?, to, toDate? } → what the write would owe
   *   POST /api/guest-app/reservations/:id/bath/move        the same + `acceptedTotal` (euros) → 409 `PRICE_CHANGED` (new price) / `SLOT_TAKEN` / `SLOT_UNAVAILABLE`
   */
  const OPERATOR_AUTHOR = 'SAS d’arrivée';
  const operatorFail = (res, status, code, error, extra = {}) => res.status(status).json({ error, code, ...extra });
  const OPERATOR_WORDS = Object.freeze({
    invalid: 'Requête invalide.',
    notFound: 'Séjour introuvable.',
    outsideScope: 'Cette action n’est pas accessible à la réception hors du jour d’arrivée.',
    closed: 'L’arrivée est déjà validée ou le complément d’arrivée encaissé : le bain se règle autrement.',
    allPlaced: 'Toutes les heures du bain sont planifiées.',
    noBath: 'Ce séjour ne comprend pas de bain à planifier.',
    supplement: (amount, where) => `Supplément soirée : ${amount}, ajouté ${where === 'departure' ? 'à la note de fin de séjour' : 'au complément d’arrivée'}.`,
    warning: Object.freeze({
      heating: 'Le bain est déjà en chauffe.',
      started: 'La séance a déjà commencé.',
    }),
  });

  // What a slot says on the page: the reason it cannot be chosen, the evening supplement, or that nothing is added (the mockup's « Soirée · +15 € » / « Inclus »).
  const pickLabelOf = (slot, lang) => {
    if (slot.unavailable) return slot.reasonLabel;
    return slot.supplement > 0 ? `Soirée · +${labels.priceLabel(slot.supplement, lang)}` : 'Inclus';
  };
  const publicDay = (day, lang) => ({
    ...day, slots: day.slots.map((slot) => ({ ...publicSlot(slot, lang), startLabel: labels.timeLabel(slot.start, lang), pickLabel: pickLabelOf(slot, lang) })),
  });

  /** The stay the operator plans, as `shiftsOf` reads a guest's; `{ refused }` when this operator may not plan it. */
  function operatorGuest(req, res) {
    const id = /^\d+$/.test(String(req.params.id)) ? Number(req.params.id) : NaN;
    const stay = Number.isInteger(id) ? stays().byId(id) : null;
    if (!stay || stay.kind !== 'reservation') return { refused: operatorFail(res, 404, 'RESERVATION_NOT_FOUND', OPERATOR_WORDS.notFound) };
    // Reception: the arrival day of a SAS not committed yet, as the SAS orders step (reception-sas-today-only.md).
    if (isReceptionOnly(req.user)) {
      const row = stays().arrivalRow(id);
      if (sasLockReason({
        stay, side: 'arrival', doneAt: row && row.arrivalSasDoneAt, now: now(),
      })) return { refused: operatorFail(res, 403, 'FORBIDDEN', OPERATOR_WORDS.outsideScope) };
    }
    return { guest: { stay, lodging: { propertyId: stay.propertyId, ...(lodgings().findEnabled(stay.propertyId) || {}) } } };
  }

  /** The bath resources of the stay with what is left to place: `{ row, soldMinutes, placedMinutes }`, or null when the stay holds no such line. */
  function bathLineOf(stay, resourceId) {
    const lines = resourceLinesOf(stay).filter((line) => Number(line.resourceId) === Number(resourceId));
    const row = lines.length ? db().prepare("SELECT id, name, heatUpMinutes, slotDuration FROM read_resources WHERE id = ? AND priceType = 'per_hour'").get(Number(resourceId)) : null;
    if (!row) return null;
    const placed = lines.flatMap((line) => line.sessions || []);
    return {
      row,
      soldMinutes: Math.round(lines.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0) * 60),
      placedMinutes: placed.reduce((sum, session) => sum + Math.max(0, minutes(session.end) - minutes(session.start)), 0),
    };
  }

  /** Rule 23 — the first session of a bath the stay holds hours of and has not placed: `{ missing }` | `{ movable: false, message }` | `{ movable, duration, days, targets }`. */
  function planOf(guest, resourceId, at, lang) {
    const held = bathLineOf(guest.stay, resourceId);
    if (!held) return { missing: true };
    const left = held.soldMinutes - held.placedMinutes;
    if (left <= 0) return { movable: false, message: OPERATOR_WORDS.allPlaced, days: [], targets: [] };
    // One block of everything left (a 2 h bath is one 2 h session): the engine judges it whole — bands, minimum usage, following hours — and offers the starts where it fits.
    const duration = left;
    const placed = sessionsOfResource(guest.stay, resourceId);
    const { days } = slotDays(guest, {
      resourceId, duration, nextSessions: (placedAt) => [...placed, placedAt], operator: true,
    }, at, lang);
    const targets = days.flatMap((day) => day.slots).filter((slot) => !slot.unavailable);
    return {
      movable: targets.length > 0, duration, durationLabel: bathShift.durationLabel(duration), days, targets, message: targets.length ? null : SHOP_LABELS[lang].bathFull,
    };
  }

  const adminShifts = guarded((req, res) => {
    const { refused, guest } = operatorGuest(req, res);
    if (refused) return refused;
    const resourceId = /^\d+$/.test(String(req.query.resourceId)) ? Number(req.query.resourceId) : NaN;
    const { date, start } = req.query;
    const sessionAsked = date !== undefined || start !== undefined;
    if (!Number.isInteger(resourceId) || resourceId <= 0 || (sessionAsked && (!DAY.test(String(date)) || !HHMM.test(String(start))))) return operatorFail(res, 400, 'INVALID_INPUT', OPERATOR_WORDS.invalid);
    const at = now();
    if (sessionAsked) {
      const found = shiftsOf(guest, {
        resourceId, date, start, operator: true,
      }, at, 'fr');
      if (found.missing) return operatorFail(res, 404, 'SESSION_NOT_FOUND', textOf('arrivalSessionGone', 'fr'));
      return res.json({
        mode: 'move', movable: found.movable, regime: found.regime, message: found.message, notice: found.notice, warning: found.warning || null, session: found.session, days: found.days.map((day) => publicDay(day, 'fr')),
      });
    }
    const plan = planOf(guest, resourceId, at, 'fr');
    if (plan.missing) return operatorFail(res, 404, 'ITEM_NOT_FOUND', OPERATOR_WORDS.noBath);
    return res.json({
      mode: 'plan', movable: plan.movable, message: plan.message, durationLabel: plan.durationLabel || null, days: plan.days.map((day) => publicDay(day, 'fr')),
    });
  });

  function operatorBody(body, { write = false } = {}) {
    if (!isObject(body) || Object.keys(body).some((k) => !['resourceId', 'date', 'start', 'to', 'toDate', 'acceptedTotal', 'force'].includes(k))) return false;
    if (body.force !== undefined && body.force !== true) return false;
    // The write names the price it was shown (rule 24): without it there is nothing to judge again.
    if (write && !Number.isFinite(body.acceptedTotal)) return false;
    const moving = body.date !== undefined || body.start !== undefined;
    return positiveInt(body.resourceId) && HHMM.test(String(body.to)) && (body.toDate === undefined || DAY.test(String(body.toDate)))
      && (moving ? DAY.test(String(body.date)) && HHMM.test(String(body.start)) : DAY.test(String(body.toDate)))
      && (body.acceptedTotal === undefined || Number.isFinite(body.acceptedTotal));
  }

  /** The write the SAS asks, judged by the planning: `{ moves, adds }` or `{ refusal }`. A first session is `toDate` + `to`, no `date` / `start`. */
  function operatorChange(guest, body, at) {
    if (body.date !== undefined) {
      const asked = movesOf(guest, [{
        resourceId: body.resourceId, date: body.date, start: body.start, to: body.to, ...(body.toDate ? { toDate: body.toDate } : {}),
      }], null, at, 'fr', { operator: true, force: body.force === true });
      return asked.refusal ? { refusal: asked.refusal, details: asked.details } : { moves: asked.moves, adds: [] };
    }
    const plan = planOf(guest, body.resourceId, at, 'fr');
    if (plan.missing) return { refusal: refusal(409, 'SESSION_NOT_FOUND', 'arrivalSessionGone') };
    const target = plan.targets.find((slot) => slot.date === body.toDate && slot.start === body.to);
    if (!target) return { refusal: refusal(409, 'SLOT_UNAVAILABLE', 'arrivalNoShift') };
    return { moves: [], adds: [{ resourceId: body.resourceId, date: target.date, start: target.start, end: target.end }] };
  }

  /** The planning's refusal in the operator's words; the price that moved is carried so the grid can show it before a second confirm. */
  function operatorRefusal(res, out) {
    const { status, code, key } = out.refusal;
    const details = out.details || {};
    const text = details.warning || (code === 'ARRIVAL_CLOSED' ? OPERATOR_WORDS.closed : textOf(key, 'fr'));
    return operatorFail(res, status, code, text, details);
  }

  function operatorPrice(guest, body, at) {
    const changed = operatorChange(guest, body, at);
    if (changed.refusal) return { refusal: changed.refusal, details: changed.details };
    const time = arrivals().marks(guest.stay.id).checkInTime;
    const quoted = change().quote(guest.stay.id, {
      time, sessionMoves: changed.moves, sessionAdds: changed.adds, requests: [], now: at, evening: eveningPort(guest.stay),
    });
    if (quoted.status !== 200) return coreRefusal(quoted, 'fr', guest.stay);
    return {
      ...changed, ...askedOf(quoted), time, collectAt: quoted.collectAt, eveningLoweredCents: quoted.eveningLoweredCents, eveningKeptCents: quoted.eveningKeptCents,
    };
  }

  // Where the line really goes: the arrival complement, or the end-of-stay note once the arrival's is collected (the bucket the core's service chose).
  const supplementNoticeOf = (total, collectAt) => (total > 0 ? OPERATOR_WORDS.supplement(labels.priceLabel(total, 'fr'), collectAt) : null);

  const quoteView = (out) => {
    const notice = out.eveningLoweredCents > 0 ? bathShift.wordsOf('fr').lowered(labels.priceLabel(out.eveningLoweredCents / 100, 'fr'))
      : (out.eveningKeptCents > 0 ? bathShift.wordsOf('fr').kept : null);
    return {
      total: out.total,
      totalLabel: labels.priceLabel(out.total, 'fr'),
      supplementNotice: supplementNoticeOf(out.total, out.collectAt),
      bathNotice: notice,
    };
  };

  const adminQuote = guarded((req, res) => {
    const { refused, guest } = operatorGuest(req, res);
    if (refused) return refused;
    if (!operatorBody(req.body)) return operatorFail(res, 400, 'INVALID_INPUT', OPERATOR_WORDS.invalid);
    const out = operatorPrice(guest, req.body, now());
    return out.refusal ? operatorRefusal(res, out) : res.json(quoteView(out));
  });

  const adminMove = guarded(async (req, res) => {
    const { refused, guest } = operatorGuest(req, res);
    if (refused) return refused;
    if (!operatorBody(req.body, { write: true })) return operatorFail(res, 400, 'INVALID_INPUT', OPERATOR_WORDS.invalid);
    const at = now();
    const out = operatorPrice(guest, req.body, at);
    if (out.refusal) return operatorRefusal(res, out);
    // The price the operator saw is judged again against today's (rule 24): a change answers the fresh price and writes nothing.
    if (Math.round(req.body.acceptedTotal * 100) !== out.totalCents) {
      return operatorFail(res, 409, 'PRICE_CHANGED', textOf('priceChanged', 'fr'), quoteView(out));
    }
    const { stay } = guest;
    const result = change().apply(stay.id, {
      time: out.time,
      sessionMoves: out.moves,
      sessionAdds: out.adds,
      requests: [],
      payment: out.total > 0 ? 'note' : 'none',
      acceptedTotalCents: out.rawCents,
      now: at,
      evening: eveningPort(stay),
      author: OPERATOR_AUTHOR,
      within: () => out.moves.forEach((move) => arrivals().recordMove(stay.id, move)),
    });
    if (result.status !== 200) {
      const refusalOut = coreRefusal(result, 'fr', stay);
      // The price moved between the quote and the write: the fresh figure comes with its notice, so the second confirmation shows it.
      if (refusalOut.details && refusalOut.details.total !== undefined) {
        refusalOut.details = { ...refusalOut.details, supplementNotice: supplementNoticeOf(refusalOut.details.total, out.collectAt), bathNotice: quoteView(out).bathNotice };
      }
      return operatorRefusal(res, refusalOut);
    }
    // Rule 15 of guest-bath-session-move — the guest's card payment still waiting on this session cannot be charged afterwards.
    await withdrawWaiting(stay, at, { bathOnly: true, moves: out.moves });
    return res.json({ ok: true, ...quoteView(out) });
  });

  // ---------------------------------------------------------------------- the paid card link

  /**
   * Rule 15 — the order's side of its paid link, inside the payment's transaction: the hour is judged and priced again and written with the surcharge already paid.
   * → `{ conflict: 'reason' }` | `{ overpaidCents, notify }` (`notify` is the push, sent once the transaction has committed).
   */
  function paid(order, {
    at, paidCents, paidDate, providerPaymentId,
  }) {
    const line = order.lines.find((l) => l.kind === 'arrivalTime');
    const stay = stays().byId(order.reservationId);
    const marks = arrivals().marks(order.reservationId);
    if (!stay || !marks) return { conflict: 'séjour introuvable, heure non enregistrée' };
    const bathShifts = Array.isArray(line.bathShifts) ? line.bathShifts : [];
    // A bath moved alone keeps the fiche's hour as it is at payment, whatever it was at the quote; so does an end the guest did not change (null on the line).
    const bathOnly = Boolean(line.bathOnly);
    const windowed = !bathOnly;
    const time = bathOnly || !line.time ? marks.checkInTime : line.time;
    const checkOutTime = bathOnly || !line.checkOutTime ? marks.checkOutTime : line.checkOutTime;
    // Guest-bath-session-move rule 9 — the right to move is judged again at the payment: a session that has started since, or a target no longer offered, is a conflict.
    const guest = { stay, lodging: { propertyId: stay.propertyId, ...(lodgings().findEnabled(stay.propertyId) || {}) } };
    const regimeNow = bathShifts.map((m) => shiftsOf(guest, {
      resourceId: m.resourceId, date: m.date, start: m.start, notBefore: bathOnly ? null : time, atPayment: true,
    }, at, 'fr'));
    const stillOffered = bathShifts.every((m, i) => {
      const found = regimeNow[i];
      return !found.missing && found.regime !== 'started' && Boolean(m.heating) === (found.regime === 'heating')
        && (found.targets || []).some((t) => t.date === (m.toDate || m.date) && t.start === m.to);
    });
    if (!stillOffered) return { conflict: 'heure ou séance plus disponible, heure non enregistrée' };
    const firstAnswer = windowed && !arrivals().answerOf(order.reservationId, marks.startDate, marks.endDate);
    const before = marks.checkInTime;
    const beforeOut = marks.checkOutTime;
    // Nothing to write (the fiche already holds the hours, no bath moves): judged before `within` runs, so the order is never marked paid for a payment that is owed back.
    if (!bathShifts.length && time === before && checkOutTime === beforeOut) return { conflict: 'heures déjà enregistrées sur la fiche, paiement non utilisé' };
    const result = change().apply(order.reservationId, {
      time,
      checkOutTime,
      departureOpening: openingOf({ stay }, at),
      sessionMoves: bathShifts,
      requests: Array.isArray(line.requests) ? line.requests : [],
      payment: 'card',
      paid: {
        amountCents: paidCents, paidDate, reference: providerPaymentId, ref: String(order.id), source: ORDER_SOURCE,
      },
      orderRef: `order:${order.id}`,
      now: at,
      evening: eveningPort(stay),
      within: () => {
        if (windowed) arrivals().record(order.reservationId, { startDate: marks.startDate, endDate: marks.endDate, time, checkOutTime, now: at });
        bathShifts.forEach((m) => arrivals().recordMove(order.reservationId, m));
        if (windowed && time !== before) deliveries(stay, { time, at });
        if (windowed) syncNoteOrder({ stayId: order.reservationId, sessionId: order.sessionId, at, collectAt: 'arrival' });
        orders().setCollectAt(order.id, 'arrival');
        orders().markPaid(order.id, {
          now: at, paidAt: at.toISOString(), deliverAt: null, deliverMoved: false,
        });
      },
    });
    if (result.status !== 200) {
      return { conflict: result.body && result.body.code === 'PRICE_ROSE' ? 'prix augmenté avant le paiement, heure non enregistrée' : 'heure ou séance plus disponible, heure non enregistrée' };
    }
    return {
      overpaidCents: result.overpaidCents || 0,
      notify: () => notify(stay, {
        from: before,
        to: time,
        endDate: stay.endDate,
        ...(checkOutTime !== beforeOut ? {
          departure: {
            from: beforeOut, to: checkOutTime, date: stay.endDate, surchargeCents: result.hours ? Math.min(Math.max(0, paidCents - (result.overpaidCents || 0)), result.hours.departureCents) : 0,
          },
          arrivalCents: result.hours ? result.hours.arrivalCents : null,
        } : {}),
        first: firstAnswer,
        surchargeCents: Math.max(0, paidCents - (result.overpaidCents || 0)),
        settled: 'card',
        shifts: bathShifts,
        unmoved: windowed ? unmovedAfter(stay, time, bathShifts) : [],
        bathOnly,
      }),
    };
  }

  return {
    cardOf, read, quote, save, shifts, shift, paid, pendingOf, shiftsOf, adminShifts, adminQuote, adminMove,
  };
}

module.exports = { buildArrivalTimeController, PUSH_CHANNEL };
