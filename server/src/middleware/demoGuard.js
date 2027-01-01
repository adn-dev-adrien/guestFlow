/**
 * Public demo guard (specs/hosting/public-demo-mode.md rules 6-9). In demo mode it refuses what an
 * instance with a published password must not allow: taking over the account, uploading files,
 * changing plugins or wiring an outside connection. Everything else stays writable (rule 10).
 *
 * Mounted before every router, it refuses whole families rather than single routes, on the path
 * Express will route (any case, trailing slash). `error` is the French sentence the client shows.
 */

const { isDemo } = require('../shared/demoMode');
const { normalizePath, isRead, defaultIsSecretRoute } = require('../domains/settings/utils/supportSessionPolicy');

const BLOCKED = Object.freeze({ error: 'Désactivé dans la démo', code: 'demo_blocked' });

const under = (path, prefixes) => prefixes.some((p) => path === p || path.startsWith(`${p}/`));

// No write at all under these.
const NO_WRITE = [
  '/api/users', '/api/plugins', '/api/system', '/api/push', '/api/support-access',
  // The start assistant writes the SMTP identity and installs plugins.
  '/api/onboarding',
  // Plugins that hold a secret or an outside connection. Their settings under /api/plugins are refused above.
  '/api/payments/qonto', '/api/google-calendar', '/api/google-vacation-rentals', '/api/neat', '/api/meetch',
  '/api/booking-intake', '/api/airbnb-intake', '/api/abritel-intake', '/api/gites-de-france-intake',
  '/api/settings/gate-connector', '/api/settings/website-connection',
];
const AUTH_WRITES_ALLOWED = ['/api/auth/login', '/api/auth/logout'];
// Refused whatever the method: a GET that signs in, stores tokens or returns a credential.
const NO_ACCESS = [
  '/api/auth/support', '/api/google-calendar/oauth', '/api/payments/qonto/authorize', '/api/payments/qonto/callback',
  '/api/payments/qonto/refresh-connection', '/api/payments/qonto/credentials',
];
const NO_WRITE_PATTERNS = [
  /^\/api\/settings\/smtp-(test|detect)$/,
  // iCal sources: create, change, synchronise. Removing one reaches nothing outside.
  { re: /^\/api\/properties\/[^/]+\/ical-sources(\/|$)/, except: 'DELETE' },
  { re: /^\/api\/ical-listings\/[^/]+\/sources(\/|$)/, except: 'DELETE' },
];

// Free texts have no length limit of their own: past this, a body only serves to fill the disk.
const MAX_BODY_BYTES = 32 * 1024;

function isRefused(req, path) {
  const contentType = String(req.headers['content-type'] || '');
  // Every upload: multipart whatever the request, and any other non-JSON body on a write (CSV, zip, raw).
  if (/^\s*multipart\//i.test(contentType)) return true;
  const write = !isRead(req.method);
  if (write && contentType && !/^\s*application\/json\s*(;|$)/i.test(contentType)) return true;
  if (under(path, NO_ACCESS)) return true;
  // The routes each plugin declares as handing out a secret (`ctx.secretRoutes`).
  if (path.startsWith('/api/') && defaultIsSecretRoute(req.method, path.slice('/api'.length))) return true;
  if (!write) return false;
  if (req.rawBody && req.rawBody.length > MAX_BODY_BYTES) return true;
  if (under(path, ['/api/auth'])) return !AUTH_WRITES_ALLOWED.includes(path);
  if (under(path, NO_WRITE)) return true;
  return NO_WRITE_PATTERNS.some((p) => (p.re ? p.except !== req.method && p.re.test(path) : p.test(path)));
}

function demoGuard(req, res, next) {
  if (!isDemo()) return next();
  const path = normalizePath(req.path);
  if (under(path, ['/public', '/connector'])) return res.status(404).json({ error: 'NOT_FOUND' });
  if (isRefused(req, path)) return res.status(403).json(BLOCKED);
  // Rule 7: a save of Paramètres keeps the stored sending server and saves the rest; with nothing else to save, it is refused.
  if (req.method === 'PUT' && path === '/api/settings' && req.body && req.body.smtp !== undefined) {
    if (Object.keys(req.body).length === 1) return res.status(403).json(BLOCKED);
    delete req.body.smtp;
  }
  return next();
}

module.exports = demoGuard;
module.exports.BLOCKED = BLOCKED;
