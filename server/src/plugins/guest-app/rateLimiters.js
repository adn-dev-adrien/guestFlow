/**
 * The guest app's own rate limits (specs/guest-app/guest-app.md §4.3, rules 6, 37). A phone calls these routes directly — no
 * site proxy relays them — so the key is the caller's address. Windows and maxima follow `GUEST_*_RATELIMIT_*`.
 * - session: opening a stay link or a lodging poster creates a session row (default 30 / hour / IP);
 * - lookup: the name + reservation number fallback, a guessable pair (rule 6, default 5 / 15 min / IP);
 * - order: a session's orders (rule 37, default 10 / hour / session) — two devices of one family count apart, and
 *   an order refused for its input gives its hit back;
 * - cardOrder: the card orders of a stay, whatever its sessions or addresses (rule 57, default 6 / hour / stay): each
 *   one mints a payment link at the provider, and a new session costs only a link exchange. A refused one is free.
 */
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { languageOf } = require('./language');
const { textOf } = require('./refusals');

const ONE_HOUR = 60 * 60 * 1000;
const FIFTEEN_MIN = 15 * 60 * 1000;

const callerKey = (req) => ipKeyGenerator(req.ip);
// A demo session has no stay (`stay.id` is null): it is counted on its own, so two phones on the demo link never share a budget.
// A session of an outside booking (specs/guest-app/guest-app-bath-session-access.md) counts per booking, as a stay's counts per stay.
const stayKey = (req) => {
  if (req.guest.demo) return `guest-demo:${req.guest.session.id}`;
  if (req.guest.kind === 'session') return `guest-booking:${req.guest.booking.bookingId}`;
  // A visitor (the lodging's QR, no stay link) reaches a stay route only to be refused by it: counted per session, never a 500.
  return req.guest.stay ? `guest-stay:${req.guest.stay.id}` : `guest-visitor:${req.guest.session.id}`;
};
// Rule 56 — in the guest's language, like every other refusal of the guest API.
const tooMany = (key) => (req) => ({ error: { code: 'TOO_MANY_REQUESTS', message: textOf(key, languageOf(req, req.guest && req.guest.stay)) } });

function createGuestLimiters() {
  return {
    session: rateLimit({
      keyGenerator: callerKey,
      windowMs: Number(process.env.GUEST_SESSION_RATELIMIT_WINDOW_MS) || ONE_HOUR,
      max: Number(process.env.GUEST_SESSION_RATELIMIT_MAX) || 30,
      standardHeaders: true,
      legacyHeaders: false,
      message: tooMany('tooManyRequests'),
    }),
    lookup: rateLimit({
      keyGenerator: callerKey,
      windowMs: Number(process.env.GUEST_LOOKUP_RATELIMIT_WINDOW_MS) || FIFTEEN_MIN,
      max: Number(process.env.GUEST_LOOKUP_RATELIMIT_MAX) || 5,
      standardHeaders: true,
      legacyHeaders: false,
      message: tooMany('tooManyAttempts'),
    }),
    // specs/platforms/airbnb-scheduled-messages.md rule 2 — a confirmation code is a guessable secret: 10 attempts / 15 min / IP, counted before the lookup.
    stayCode: rateLimit({
      keyGenerator: callerKey,
      windowMs: Number(process.env.GUEST_STAY_CODE_RATELIMIT_WINDOW_MS) || FIFTEEN_MIN,
      max: Number(process.env.GUEST_STAY_CODE_RATELIMIT_MAX) || 10,
      standardHeaders: true,
      legacyHeaders: false,
      message: tooMany('tooManyAttempts'),
    }),
    order: rateLimit({
      keyGenerator: (req) => (req.guest && req.guest.session ? `guest-session:${req.guest.session.id}` : callerKey(req)),
      windowMs: Number(process.env.GUEST_ORDER_RATELIMIT_WINDOW_MS) || ONE_HOUR,
      max: Number(process.env.GUEST_ORDER_RATELIMIT_MAX) || 10,
      standardHeaders: true,
      legacyHeaders: false,
      skipFailedRequests: true,
      message: tooMany('tooManyOrders'),
    }),
    // specs/guest-app/guest-app-home-automation.md rule 10 — the light taps of a stay: 6 in 10 minutes, a refused one is free.
    homeCommand: rateLimit({
      keyGenerator: stayKey,
      windowMs: Number(process.env.GUEST_HOME_COMMAND_RATELIMIT_WINDOW_MS) || 10 * 60 * 1000,
      max: Number(process.env.GUEST_HOME_COMMAND_RATELIMIT_MAX) || 6,
      standardHeaders: true,
      legacyHeaders: false,
      skipFailedRequests: true,
      // A tap the server merged with the one before it (rule 10) gives its hit back.
      requestWasSuccessful: (req, res) => res.statusCode < 400 && !res.locals.homeDeduped,
      message: tooMany('tooManyLightCommands'),
    }),
    // specs/guest-app/guest-app-heating-control.md rule 10 — the heating orders of a stay: 12 in 10 minutes, apart from the lights' 6.
    homeHeating: rateLimit({
      keyGenerator: stayKey,
      windowMs: Number(process.env.GUEST_HOME_HEATING_RATELIMIT_WINDOW_MS) || 10 * 60 * 1000,
      max: Number(process.env.GUEST_HOME_HEATING_RATELIMIT_MAX) || 12,
      standardHeaders: true,
      legacyHeaders: false,
      skipFailedRequests: true,
      // The same order again within 2 s is the same command: it gives its hit back.
      requestWasSuccessful: (req, res) => res.statusCode < 400 && !res.locals.homeDeduped,
      message: tooMany('tooManyLightCommands'),
    }),
    // Following a tap's answer, per stay: phones sharing the lodging's wifi do not share one address's budget.
    homeStatus: rateLimit({
      keyGenerator: stayKey,
      windowMs: Number(process.env.GUEST_HOME_STATUS_RATELIMIT_WINDOW_MS) || 10 * 60 * 1000,
      max: Number(process.env.GUEST_HOME_STATUS_RATELIMIT_MAX) || 300,
      standardHeaders: true,
      legacyHeaders: false,
      message: tooMany('tooManyRequests'),
    }),
    // specs/guest-app/guest-app-arrival-time.md — the saves of the arrival hour and of a bath shift: 20 an hour per stay, a refused one is free.
    arrivalTime: rateLimit({
      keyGenerator: stayKey,
      windowMs: Number(process.env.GUEST_ARRIVAL_TIME_RATELIMIT_WINDOW_MS) || ONE_HOUR,
      max: Number(process.env.GUEST_ARRIVAL_TIME_RATELIMIT_MAX) || 20,
      standardHeaders: true,
      legacyHeaders: false,
      skipFailedRequests: true,
      message: tooMany('tooManyArrival'),
    }),
    cardOrder: rateLimit({
      keyGenerator: stayKey,
      skip: (req) => !(req.body && req.body.payment === 'card'),
      windowMs: Number(process.env.GUEST_CARD_ORDER_RATELIMIT_WINDOW_MS) || ONE_HOUR,
      max: Number(process.env.GUEST_CARD_ORDER_RATELIMIT_MAX) || 6,
      standardHeaders: true,
      legacyHeaders: false,
      skipFailedRequests: true,
      message: tooMany('tooManyCardOrders'),
    }),
  };
}

module.exports = { createGuestLimiters };
