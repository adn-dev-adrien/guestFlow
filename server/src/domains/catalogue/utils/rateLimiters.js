const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { langOf } = require('./publicHttp');
const { errorMessage } = require('./publicLabels');

// The admin API and login limiters live with the authentication (settings); re-exported here, where the SDK's `rateLimiters` core module points.
const { apiLimiter, loginLimiter } = require('../../settings/utils/authRateLimiters');

const FIFTEEN_MIN = 15 * 60 * 1000;

const ONE_HOUR = 60 * 60 * 1000;

/**
 * Public limiters count per website VISITOR, not per caller (specs/reservations/terms-acceptance-record.md rule 24):
 * every public call comes from the one WordPress host, so keying on `req.ip` capped the whole site at
 * the per-visitor budget. `req.visitor` is set by plugins/website-booking/visitorContext.js AFTER the API-key check,
 * so the relayed address is only ever honoured for the authenticated proxy.
 */
function publicVisitorKey(req) {
  return ipKeyGenerator(req.visitor?.ip || req.ip);
}

// specs/site/site-english-version.md rule 8: only the message follows the visitor's language.
const tooMany = (messageKey) => (req) => ({ error: { code: 'TOO_MANY_REQUESTS', message: errorMessage(langOf(req), messageKey) } });

/**
 * Public API limiters (specs/site/public-api.md §3 rule 9). The public surface is consumed by a single
 * trusted proxy, so the limits are intentionally tighter than the admin SPA's `apiLimiter`.
 *
 * - publicApiLimiter: broad protection across all `/public/v1` routes (default 600 / 15 min / visitor).
 * - bookingRequestLimiter: anti-spam on the only public write (default 5 / hour / visitor), next to
 *   the honeypot.
 * - contactMessageLimiter: the contact form's own budget (5 / hour / visitor), so a message never spends
 *   the booking budget and the reverse (specs/site/site-welcome-badges-groups-contact.md rule 29).
 *
 * All three key on the relayed visitor (publicVisitorKey below) and run after the API-key check.
 *
 * They emit the uniform public error envelope so the client parses one shape everywhere.
 */
const publicApiLimiter = rateLimit({
  keyGenerator: publicVisitorKey,
  windowMs: Number(process.env.PUBLIC_API_RATELIMIT_WINDOW_MS) || FIFTEEN_MIN,
  max: Number(process.env.PUBLIC_API_RATELIMIT_MAX) || 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: tooMany('tooManyRequests'),
});

const bookingRequestLimiter = rateLimit({
  keyGenerator: publicVisitorKey,
  windowMs: Number(process.env.BOOKING_REQUEST_RATELIMIT_WINDOW_MS) || ONE_HOUR,
  max: Number(process.env.BOOKING_REQUEST_RATELIMIT_MAX) || 5,
  standardHeaders: true,
  legacyHeaders: false,
  // D18 (specs/site/public-api.md rule 9): a form refused for its input stored nothing and gives its hit back.
  skipFailedRequests: true,
  requestWasSuccessful: (req, res) => res.statusCode !== 422,
  message: tooMany('tooManyBookingRequests'),
});

const contactMessageLimiter = rateLimit({
  keyGenerator: publicVisitorKey,
  windowMs: ONE_HOUR,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  // Same as the booking request: a form refused for its input sent nothing and gives its hit back.
  skipFailedRequests: true,
  requestWasSuccessful: (req, res) => res.statusCode !== 422,
  message: tooMany('tooManyContactMessages'),
});

/**
 * Payment-start limiter (POST /booking-requests/:id/pay). Kept apart from the booking-request
 * anti-spam budget: a guest who sends a request and then retries a failed or abandoned payment a
 * few times must not be refused for having sent the request. Each call still costs a payment-link
 * creation at the provider, so it stays capped (default 20 / hour / visitor) and the per-devis
 * capability token remains required.
 */
const paymentStartLimiter = rateLimit({
  keyGenerator: publicVisitorKey,
  windowMs: Number(process.env.PAYMENT_START_RATELIMIT_WINDOW_MS) || ONE_HOUR,
  max: Number(process.env.PAYMENT_START_RATELIMIT_MAX) || 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: tooMany('tooManyPayments'),
});

/**
 * Payment-status poll limiter (specs/site/public-online-payment.md §7, resolves §9 Q3). GET /status is a
 * read that also drives external Qonto calls + a devis→reservation conversion when a link is paid, so
 * it must be capped tighter than the broad public limiter to prevent a Qonto-quota / cost DoS. A legit
 * success page polls every 3 s for ~1 min (≈20 hits) then stops, so the default 120 / 5 min / IP leaves
 * ample headroom for reloads while blocking abusive bursts.
 */
const paymentStatusLimiter = rateLimit({
  keyGenerator: publicVisitorKey,
  windowMs: Number(process.env.PAYMENT_STATUS_RATELIMIT_WINDOW_MS) || (5 * 60 * 1000),
  max: Number(process.env.PAYMENT_STATUS_RATELIMIT_MAX) || 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: tooMany('tooManyRequests'),
});

module.exports = { apiLimiter, loginLimiter, publicApiLimiter, bookingRequestLimiter, contactMessageLimiter, paymentStartLimiter, paymentStatusLimiter };
