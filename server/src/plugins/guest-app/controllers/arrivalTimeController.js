/**
 * The guest's arrival hour (specs/guest-app/guest-app-arrival-time.md): the home card, the hours offered, the quote, the save, the card payment of a surcharge
 * and the move of a bath session the hour calls for (rules 32-40; « Changer une séance » goes through the same code, `shifts` / `shift`).
 *
 *   GET  /arrival-time                    → the hours offered, each with what it adds NOW (`surchargeLabel`)
 *   POST /arrival-time/quote  { time, bathShifts? } → { total, totalLabel, canCard, canNote, noteLabel, termsRequired, bath, nonRefundableNotice }
 *   POST /arrival-time        { time, bathShifts?, payment, acceptedTotal, acceptedTerms? } (Idempotency-Key) → { time } | { orderId, paymentUrl }
 *   GET  /shop/resources/:id/shifts?date&start&notBefore · POST /shop/resources/:id/shifts { date, start, to, payment?, acceptedTotal }
 *
 * Every figure is the core service's (`arrivalTimeChange`, which writes the hour through the fiche's own save): this controller judges what only the plugin
 * knows (the card window, the bath shifts, the order row of a card payment, the push). The client computes nothing.
 */

const sdk = require('../../sdk');
const { parisDate } = require('../currentStay');
const { languageOf } = require('../language');
const { fail: failGuest, refusal } = require('../refusals');
const labels = require('../orderLabels');
const arrivalTime = require('../arrivalTime');
const bathShift = require('../bathShift');
const { LABELS: SHOP_LABELS, morningLabel } = require('./shopController');
const bathPlan = require('../bathPlan');
const { ignitionInHours } = require('../serviceHours');
const { isArrivalOrder } = require('../models/ordersModel');

const publicHttp = sdk.coreModule('publicHttp');
const { roundMoney } = sdk.coreModule('money');
const paymentProviders = sdk.coreModule('paymentProviders');
const moveLock = sdk.coreModule('sessionMoveLock');
const termsModel = sdk.coreModule('termsModel');
const termsActivities = sdk.coreModule('termsActivities');
const { requireAccepted } = sdk.coreModule('termsAcceptance');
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
const LINE_TITLE = 'Heure d’arrivée';

const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
const invalid = (key) => refusal(400, 'INVALID_INPUT', key);
const positiveInt = (v) => Number.isInteger(v) && v > 0;

// The core's refusals of an hour change, in the guest app's words (the codes never move: the app branches on them).
const CORE_REFUSALS = Object.freeze({
  ARRIVAL_DONE: [409, 'ARRIVAL_DONE', 'arrivalDone'],
  ARRIVAL_PASSED: [409, 'ARRIVAL_DONE', 'arrivalDone'],
  ARRIVAL_CLOSED: [409, 'ARRIVAL_CLOSED', 'arrivalClosed'],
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

  const resourceRow = (resourceId) => db().prepare('SELECT id, name, heatUpMinutes FROM resources WHERE id = ?').get(Number(resourceId)) || null;
  const resourceNameOf = (row, lang) => {
    const tr = typeof translator === 'function' ? translator(lang) : null;
    return (tr && typeof tr.resourceName === 'function' && tr.resourceName(Number(row.id), row.name)) || row.name;
  };

  const minutes = bathShift.minutesOf;
  const sessionsOfResource = (stay, resourceId) => resourceLinesOf(stay).filter((line) => Number(line.resourceId) === Number(resourceId)).flatMap((line) => line.sessions || []);

  /** What a session owes in the evening band alone, by the scheduler's own `orderSupplement` (the one the shop's order prices with), in cents. */
  function eveningCents({ resourceId, propertyId, session }) {
    const provider = scheduler();
    if (!provider || typeof provider.orderSupplement !== 'function') return 0;
    return Math.round(provider.orderSupplement({
      resourceId, propertyId, sessions: [session], split: { placed: [session], rest: [], rankAfterMinutes: 0, freeLeftMinutes: 0, freeUsedMinutes: 0 },
    }) * 100);
  }

  /**
   * Guest-bath-session-move rules 1-4, 10-11 — what a stored session may be moved to, by its regime:
   * `{ movable, regime, reason, message, notice, session, days: [{ date, label, available, reasonLabel, slots }], targets }` or `{ missing: true }`.
   * `free`: any bookable slot of the stay (the scheduler's own, for the session's duration, the moved session ignored, the heat-up counted from now);
   * `heating`: later starts only, the same day, one hour at most from the first start of the heating shift, the heat-up not asked again; `started`: none.
   * `notBefore`: the new arrival. `targets` is the flat list of the days' slots, each with its `date`.
   */
  function shiftsOf({ stay, lodging }, {
    resourceId, date, start, notBefore = null,
  }, at, lang) {
    const W = bathShift.wordsOf(lang);
    const session = sessionsOfResource(stay, resourceId).find((s) => s.date === date && s.start === start);
    if (!session) return { missing: true };
    const row = resourceRow(resourceId);
    const base = { session: { resourceId: Number(resourceId), date, start, end: session.end }, days: [], targets: [] };
    const recorded = !stay.demo && arrivals().hasShift(stay.id, resourceId, date, start);
    const regime = bathShift.regimeOf({
      session, heatUpMinutes: row ? row.heatUpMinutes : 0, recorded, now: at,
    });
    if (regime === 'started') return { ...base, regime, movable: false, reason: 'started', message: W.started, notice: null };
    const scheduleOf = shop.scheduleOf(lodging, at);
    const canIgnite = ignitionInHours(scheduleOf);
    const bounded = notBefore ? { ...stay, checkInTime: notBefore } : stay;
    const ignoreSessions = [{ date, start }];
    const duration = minutes(session.end) - minutes(start);
    const L = SHOP_LABELS[lang];
    const need = sessionsOfResource(stay, resourceId).reduce((sum, s) => sum + eveningCents({ resourceId: Number(resourceId), propertyId: stay.propertyId, session: s }), 0);
    const held = stay.demo ? { billedCents: 0, collectedCents: 0, offered: false } : change().eveningState(stay.id, resourceId);
    const fromCents = eveningCents({ resourceId: Number(resourceId), propertyId: stay.propertyId, session: { date, start, end: session.end } });

    const view = (target) => {
      const toCents = eveningCents({ resourceId: Number(resourceId), propertyId: stay.propertyId, session: { date: target.date, start: target.start, end: target.end } });
      const deltaCents = toCents - fromCents;
      const step = change().eveningStep({
        billed: held.billedCents, collected: held.collectedCents, need, delta: deltaCents, offered: held.offered,
      });
      const owed = step.oweCents / 100;
      const noteChangeLabel = step.lowerCents > 0 ? W.lowered(labels.priceLabel(step.lowerCents / 100, lang)) : (step.keptCents > 0 ? W.kept : null);
      return {
        date: target.date,
        start: target.start,
        end: target.end,
        label: `${labels.timeLabel(target.start, lang)} – ${labels.timeLabel(target.end, lang)}`,
        state: target.state || (target.band === 'evening' ? 'evening' : 'free'),
        band: target.band || (toCents > 0 ? 'evening' : 'day'),
        priceLabel: owed > 0 ? W.evening(labels.priceLabel(owed, lang)) : (noteChangeLabel || W.free),
        supplement: owed,
        ...(noteChangeLabel ? { noteChangeLabel } : {}),
        eveningDeltaCents: deltaCents,
        eveningNeedCents: need,
      };
    };

    let days;
    let notice = null;
    if (regime === 'heating') {
      notice = W.heating;
      const candidates = bathShift.candidateStarts({
        originalStart: arrivals().originalStart(stay.id, resourceId, date, start), currentStart: start, end: session.end, notBefore: null,
      });
      const slots = candidates.filter((candidate) => {
        const verdict = scheduler() && scheduler().validateSessions({
          resourceId: Number(resourceId), propertyId: stay.propertyId, stay: bounded, sessions: [{ date, start: candidate.start, end: candidate.end }],
          now: at, heatFrom: at, canIgnite, ignoreSessions, alreadyHeating: true,
        });
        return verdict && verdict.ok;
      }).map((candidate) => view({ date, ...candidate }));
      days = [{ date, label: morningLabel(date, lang), available: slots.length > 0, ...(slots.length ? {} : { reasonLabel: L.bathFull }), slots }];
    } else {
      const found = scheduler() && scheduler().slotsForStay({
        resourceId: Number(resourceId), propertyId: stay.propertyId, stay: bounded, now: at, heatFrom: at, canIgnite, ignoreSessions,
      });
      const open = (found ? found.days : []).map((day) => ({ date: day.date, closed: day.closed, all: day.slots, slots: day.slots.filter((slot) => BOOKABLE.has(slot.state)) }));
      const blocks = bathPlan.consecutiveBlocks(open, duration / 60);
      days = open.map((day) => {
        const block = blocks.find((b) => b.date === day.date);
        const slots = ((block && block.starts) || [])
          .filter((candidate) => !(day.date === date && candidate.start === start))
          .filter((candidate) => {
            const verdict = scheduler().validateSessions({
              resourceId: Number(resourceId), propertyId: stay.propertyId, stay: bounded, sessions: [{ date: day.date, start: candidate.start, end: candidate.end }],
              now: at, heatFrom: at, canIgnite, ignoreSessions,
            });
            return Boolean(verdict && verdict.ok);
          })
          .map((candidate) => view({
            date: day.date, start: candidate.start, end: candidate.end, band: candidate.eveningMinutes > 0 ? 'evening' : 'day',
          }));
        const reasonLabel = day.closed || day.all.every((slot) => ['closed', 'past'].includes(slot.state)) ? L.bathClosed : L.bathFull;
        return { date: day.date, label: morningLabel(day.date, lang), available: slots.length > 0, ...(slots.length ? {} : { reasonLabel }), slots };
      });
    }
    const targets = days.flatMap((day) => day.slots);
    if (targets.length) return { ...base, regime, movable: true, reason: null, message: null, notice, days, targets };
    const reason = regime === 'heating' ? 'far' : 'none';
    return {
      ...base, regime, movable: false, reason, message: reason === 'far' ? W.tooFar : W.noneFree, notice, days, targets: [],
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
   * The moves a request asks for, judged against the session's own regime and targets: `{ moves: [{ resourceId, date, start, to, toDate?, heating?, eveningDeltaCents, eveningNeedCents }] }`
   * or a refusal. The evening money (`eveningDeltaCents`, both ways) is the core's to apply (`arrivalTimeChange.eveningStep`); `heating` is set here, from the judged
   * regime, and never from the request (guest-bath-session-move rule 8).
   */
  function movesOf(guest, asked, time, at, lang) {
    const moves = [];
    for (const want of asked) {
      const found = shiftsOf(guest, { ...want, notBefore: time }, at, lang);
      if (found.missing) return { refusal: refusal(409, 'SESSION_NOT_FOUND', 'arrivalSessionGone') };
      if (found.regime === 'started') return { refusal: refusal(409, 'SESSION_MOVE_LOCKED', 'arrivalSessionLocked') };
      const toDate = want.toDate || want.date;
      const target = (found.targets || []).find((t) => t.date === toDate && t.start === want.to);
      if (!target) return { refusal: refusal(409, 'SLOT_UNAVAILABLE', 'arrivalNoShift') };
      moves.push({
        resourceId: Number(want.resourceId),
        date: want.date,
        start: want.start,
        to: want.to,
        ...(toDate !== want.date ? { toDate } : {}),
        ...(found.regime === 'heating' ? { heating: true } : {}),
        eveningDeltaCents: target.eveningDeltaCents,
        eveningNeedCents: target.eveningNeedCents,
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

  function acceptTerms({ acceptedTerms, ip, userAgent }, stay, terms, at) {
    const sent = Array.isArray(acceptedTerms) ? acceptedTerms : [];
    for (const owed of terms.required) {
      const given = sent.find((t) => t.activity === owed.activity);
      const code = requireAccepted({
        activity: owed.activity, versionId: given ? given.versionId : null, subjectType: 'reservation', subjectRef: stay.id,
      });
      if (code === 'TERMS_NOT_ACCEPTED') return refusal(422, code, 'termsNotAccepted');
      if (code) return refusal(409, code, 'termsOutdated');
      if (stay.demo) continue;
      termsModel.insertAcceptance({
        activity: owed.activity,
        subjectType: 'reservation',
        reservationId: stay.id,
        termsVersionId: owed.versionId,
        version: owed.version,
        acceptedAt: at.toISOString(),
        ip: ip || null,
        userAgent: String(userAgent || '').slice(0, 300) || null,
        channel: 'guest-app',
        historyLabel: `Conditions générales — ${owed.label}`,
      });
    }
    return null;
  }

  // The core's service, on the stored stay or — for a demo session — on the transient copy the demo pricing writes and rolls back.
  const withCore = (guest, at, run) => (guest.stay.demo ? demoPricing.onStay(guest.stay, at, run) : run(guest.stay.id));

  /** Rule 1-2 — may this stay's hour be set now? `null` or the refusal. The demo stay shows the card whenever it is not over. */
  function windowRefusal(guest, at) {
    const { stay } = guest;
    if (stay.demo) return null;
    const marks = arrivals().marks(stay.id);
    if (!marks) return refusal(404, 'STAY_NOT_FOUND', 'stayNotFound');
    if (marks.validated) return refusal(409, 'ARRIVAL_DONE', 'arrivalDone');
    if (!arrivalTime.cardShows({ startDate: marks.startDate, today: parisDate(at), validated: false })) return refusal(409, 'ARRIVAL_CLOSED', 'arrivalClosed');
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
        answered: Boolean(simulated), time: simulated ? simulated.time : (stay.checkInTime || stay.defaultCheckIn || '15:00'), startDate: stay.startDate, lang,
      });
    }
    const marks = arrivals().marks(stay.id);
    if (!marks || stay.kind !== 'reservation') return null;
    if (!arrivalTime.cardShows({ startDate: marks.startDate, today: parisDate(at), validated: marks.validated })) return null;
    const pending = pendingOf(stay.id, at);
    return arrivalTime.cardView({
      answered: Boolean(arrivals().answerOf(stay.id, marks.startDate)), time: marks.checkInTime || stay.defaultCheckIn || '15:00', startDate: marks.startDate, pending, lang,
    });
  }

  // ---------------------------------------------------------------------- read

  /** The hours offered, as the app renders them: what `GET /arrival-time` answers, and what a `CURRENT_CHANGED` refusal carries to redraw from. */
  function listingView(guest, listing, lang) {
    const { stay } = guest;
    const answered = stay.demo ? Boolean(demoOrders().answerOf(guest.session.id)) : Boolean(arrivals().answerOf(stay.id, stay.startDate));
    const W = arrivalTime.wordsOf(lang);
    return {
      current: listing.current,
      currentLabel: labels.timeLabel(listing.current, lang),
      answered,
      times: listing.times.map((entry) => arrivalTime.timeView(entry, lang)),
      notes: listing.availableFrom ? [W.availableFrom(labels.timeLabel(listing.availableFrom, lang))] : [],
    };
  }

  const read = guarded((req, res) => {
    const { stay } = req.guest;
    const lang = languageOf(req, stay);
    const at = now();
    const closed = windowRefusal(req.guest, at);
    if (closed) return fail(res, closed);
    const listing = withCore(req.guest, at, (id) => change().times(id, at));
    if (listing.status !== 200) return fail(res, coreRefusal(listing, lang).refusal);
    if (listing.closed) return fail(res, refusal(409, 'ARRIVAL_DONE', 'arrivalDone'));
    return publicHttp.ok(res, listingView(req.guest, listing, lang));
  });

  // ---------------------------------------------------------------------- quote

  function quoteBody(body) {
    if (!isObject(body) || Object.keys(body).some((k) => !['time', 'bathShifts'].includes(k))) return invalid('invalidRequest');
    if (!HHMM.test(String(body.time))) return invalid('invalidTime');
    return shiftsInputError(body.bathShifts);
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
    const bath = withCore(guest, at, () => bathInfo(guest, body.time, at, lang));
    const asked = movesOf(guest, body.bathShifts || [], body.time, at, lang);
    if (asked.refusal) return asked;
    const quoted = withCore(guest, at, (id) => change().quote(id, {
      time: body.time, sessionMoves: asked.moves, requests: asked.requests, now: at,
    }));
    if (quoted.status !== 200) return coreRefusal(quoted, lang, stay);
    return {
      ...asked, ...askedOf(quoted), dueTime: quoted.dueTime, changed: quoted.changed, bath, terms: termsOf(stay, asked.moves.length > 0),
      eveningLoweredCents: quoted.eveningLoweredCents, eveningKeptCents: quoted.eveningKeptCents,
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
    const W = arrivalTime.wordsOf(lang);
    const early = out.total > 0 || (out.dueTime && req.body.time > out.dueTime);
    return publicHttp.ok(res, {
      time: req.body.time,
      timeLabel: labels.timeLabel(req.body.time, lang),
      changed: Boolean(out.changed),
      total: out.total,
      totalLabel: labels.priceLabel(out.total, lang),
      canCard: out.total > 0 && Boolean(paymentProviders.active()),
      canNote: out.total > 0,
      noteLabel: SHOP_LABELS[lang].payOnArrival,
      ...(out.terms.required.length ? { termsRequired: out.terms.required } : {}),
      bath: out.bath,
      nonRefundableNotice: early ? W.nonRefundable : null,
      ...bathNoticeOf(out, lang),
    });
  });

  // ---------------------------------------------------------------------- save

  function saveBody(body, { withTime = true } = {}) {
    const allowed = withTime
      ? ['time', 'bathShifts', 'payment', 'acceptedTotal', 'acceptedTerms', 'returnPath', 'expectedCurrent']
      : ['date', 'start', 'to', 'toDate', 'payment', 'acceptedTotal', 'acceptedTerms', 'returnPath'];
    if (!isObject(body) || Object.keys(body).some((k) => !allowed.includes(k))) return invalid('invalidRequest');
    if (withTime && !HHMM.test(String(body.time))) return invalid('invalidTime');
    if (withTime) {
      const bad = shiftsInputError(body.bathShifts);
      if (bad) return bad;
      if (body.expectedCurrent !== undefined && !HHMM.test(String(body.expectedCurrent))) return invalid('invalidTime');
    }
    if (body.toDate !== undefined && !DAY.test(String(body.toDate))) return invalid('invalidRequest');
    if (body.payment !== undefined && !PAYMENTS.includes(body.payment)) return invalid('invalidPayment');
    if (body.acceptedTotal !== undefined && !(typeof body.acceptedTotal === 'number' && Number.isFinite(body.acceptedTotal) && body.acceptedTotal >= 0)) return invalid('invalidRequest');
    if (body.acceptedTerms !== undefined && !(Array.isArray(body.acceptedTerms) && body.acceptedTerms.length <= 5
      && body.acceptedTerms.every((t) => isObject(t) && typeof t.activity === 'string' && positiveInt(t.versionId) && Object.keys(t).length === 2))) return invalid('invalidRequest');
    if (body.returnPath !== undefined && (typeof body.returnPath !== 'string' || body.returnPath.length > 200)) return invalid('invalidRequest');
    return null;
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
  const snapshotOf = (body, out, previous, bathOnly = false) => [{
    kind: 'arrivalTime',
    title: LINE_TITLE,
    time: body.time,
    previousTime: previous,
    bathShifts: out.moves,
    requests: out.requests,
    total: out.total,
    ...(bathOnly ? { bathOnly: true } : {}),
  }];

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
    : `${LINE_TITLE} — ${labels.timeLabel(body.time, lang)}`);

  /** Rule 15 — « Payer maintenant »: nothing changes before the payment; the order row only lets the payment find its hour. */
  async function cardPayment(req, res, body, { out, at, clientKey, previous, bathOnly }) {
    const { stay } = req.guest;
    if (!paymentProviders.active()) return fail(res, refusal(409, 'CARD_UNAVAILABLE', 'cardToNote'));
    await withdrawWaiting(stay, at, { bathOnly, moves: out.moves });
    let order;
    try {
      order = orders().create({
        reservationId: stay.id, sessionId: req.guest.session.id, payment: 'card', status: 'awaiting_payment', lines: snapshotOf(body, out, previous, bathOnly), total: out.total,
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
    if (!bathOnly) demoOrders().answer(sessionId, body.time);
    if (!card) {
      const answer = { time: body.time, demo: true };
      if (clientKey) demoOrders().saveAnswer(sessionId, clientKey, answer);
      return publicHttp.ok(res, answer);
    }
    const simulated = demoOrders().add(sessionId, {
      reservationId: null,
      payment: 'card',
      status: 'confirmed',
      lines: snapshotOf(body, out, stay.checkInTime, bathOnly),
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
      time: body.time, sessionMoves: asked.moves, requests: asked.requests, now: at,
    }));
    if (quoted.status !== 200) return coreRefusal(quoted, lang, stay);
    return {
      ...asked, ...askedOf(quoted), dueTime: quoted.dueTime, changed: false, bath: null, terms: termsOf(stay, asked.moves.length > 0),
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
    // Rule 42 — the hour the guest saw is the fiche's: another moved it since (the operator), so the sheet reads it again before anything is judged.
    if (windowed && body.expectedCurrent !== undefined) {
      const listing = withCore(req.guest, at, (id) => change().times(id, at));
      if (listing.status === 200 && !listing.closed && listing.current !== body.expectedCurrent) {
        return fail(res, refusal(409, 'CURRENT_CHANGED', 'arrivalCurrentChanged'), listingView(req.guest, listing, lang));
      }
    }
    const out = windowed ? priced(req.guest, body, at, lang) : pricedKeepingHour(req.guest, body, at, lang);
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
    if (stay.demo) return demoSave(req, res, body, { out, at, clientKey, bathOnly });
    const marks = arrivals().marks(stay.id);
    const previous = marks.checkInTime;
    if (out.total > 0 && payment === 'card') return cardPayment(req, res, body, { out, at, clientKey, previous, bathOnly });

    const firstAnswer = windowed && !arrivals().answerOf(stay.id, marks.startDate);
    let notes = [];
    const result = change().apply(stay.id, {
      time: body.time,
      sessionMoves: out.moves,
      requests: out.requests,
      payment: out.total > 0 ? 'note' : 'none',
      acceptedTotalCents: out.rawCents,
      now: at,
      within: () => {
        if (windowed) arrivals().record(stay.id, { startDate: marks.startDate, time: body.time, now: at });
        out.moves.filter((m) => m.heating).forEach((m) => arrivals().recordShift(stay.id, { resourceId: m.resourceId, date: m.date, from: m.start, to: m.to }));
        if (windowed && body.time !== previous) notes = deliveries(stays().byId(stay.id), { time: body.time, at, lang });
      },
    });
    if (result.status !== 200) return answerWith(res, coreRefusal(result, lang, stay));
    if (previous !== body.time || out.moves.length || firstAnswer) {
      notify(stay, {
        from: previous,
        to: body.time,
        first: firstAnswer,
        surchargeCents: out.total > 0 ? out.totalCents : 0,
        settled: out.total > 0 ? 'note' : null,
        shifts: out.moves,
        unmoved: windowed ? unmovedAfter(stay, body.time, out.moves) : [],
        bathOnly,
      });
    }
    await withdrawWaiting(stay, at, { bathOnly, moves: out.moves });
    const answer = { time: body.time, ...(notes.length ? { notes: notes.map((n) => n.text) } : {}) };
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
    // Guest-bath-session-move rule 9 — the right to move is judged again at the payment: a session that has started since, or a target no longer offered, is a conflict.
    const guest = { stay, lodging: { propertyId: stay.propertyId, ...(lodgings().findEnabled(stay.propertyId) || {}) } };
    const regimeNow = bathShifts.map((m) => shiftsOf(guest, {
      resourceId: m.resourceId, date: m.date, start: m.start, notBefore: line.bathOnly ? null : line.time,
    }, at, 'fr'));
    const stillOffered = bathShifts.every((m, i) => {
      const found = regimeNow[i];
      return !found.missing && found.regime !== 'started' && Boolean(m.heating) === (found.regime === 'heating')
        && (found.targets || []).some((t) => t.date === (m.toDate || m.date) && t.start === m.to);
    });
    if (!stillOffered) return { conflict: 'heure ou séance plus disponible, heure non enregistrée' };
    // A bath moved alone is no answer to « À quelle heure arrivez-vous ? » and keeps the fiche's hour as it is at payment, whatever it was at the quote.
    const bathOnly = Boolean(line.bathOnly);
    const windowed = !bathOnly;
    const time = bathOnly ? marks.checkInTime : line.time;
    const firstAnswer = windowed && !arrivals().answerOf(order.reservationId, marks.startDate);
    const before = marks.checkInTime;
    const result = change().apply(order.reservationId, {
      time,
      sessionMoves: bathShifts,
      requests: Array.isArray(line.requests) ? line.requests : [],
      payment: 'card',
      paid: {
        amountCents: paidCents, paidDate, reference: providerPaymentId, ref: String(order.id), source: ORDER_SOURCE,
      },
      orderRef: `order:${order.id}`,
      now: at,
      within: () => {
        if (windowed) arrivals().record(order.reservationId, { startDate: marks.startDate, time, now: at });
        bathShifts.filter((m) => m.heating).forEach((m) => arrivals().recordShift(order.reservationId, { resourceId: m.resourceId, date: m.date, from: m.start, to: m.to }));
        if (windowed && time !== before) deliveries(stay, { time, at });
        orders().setCollectAt(order.id, 'arrival');
        orders().markPaid(order.id, {
          now: at, paidAt: at.toISOString(), deliverAt: null, deliverMoved: false,
        });
      },
    });
    if (result.status !== 200) {
      return { conflict: result.body && result.body.code === 'PRICE_ROSE' ? 'prix augmenté avant le paiement, heure non enregistrée' : 'heure ou séance plus disponible, heure non enregistrée' };
    }
    if (!result.changed) return { conflict: 'heure déjà enregistrée sur la fiche, paiement non utilisé' };
    return {
      overpaidCents: result.overpaidCents || 0,
      notify: () => notify(stay, {
        from: before,
        to: time,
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
    cardOf, read, quote, save, shifts, shift, paid, pendingOf, shiftsOf,
  };
}

module.exports = { buildArrivalTimeController, PUSH_CHANNEL };
