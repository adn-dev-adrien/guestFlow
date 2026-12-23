/**
 * Reads `gf_guest`, loads the session and re-derives its stay's window on every request (specs/guest-app/guest-app.md
 * rules 1, 4, 9, 11quater). A dead session answers 401 `SESSION_EXPIRED` and loses its cookie; the app then
 * exchanges its stored stay link again, or falls back to the lodging's visitor mode. A session opened from a
 * stay link dies with that link (« Régénérer le lien »).
 */

const sdk = require('../../sdk');
const { deriveSession } = require('../currentStay');
const { demoSession, demoVisitSession } = require('../demoStay');

const { fail, refusal } = require('../refusals');
const { deriveVisit } = require('../visitResolver');

const COOKIE = 'gf_guest';
const COOKIE_PATH = '/public/v1/guest';

function readCookie(req) {
  const header = String(req.headers.cookie || '');
  const found = header.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`));
  return found ? found.slice(COOKIE.length + 1) : null;
}

// `Secure` exactly when the core's own session cookie is (`HTTPS_ENABLED`): over plain HTTP a browser drops a Secure
// cookie, and no guest session would ever hold.
const cookieOptions = (secure) => ({ httpOnly: true, secure: Boolean(secure), sameSite: 'strict', path: COOKIE_PATH });

const setSessionCookie = (res, token, expires, { secure = true } = {}) => res.cookie(COOKIE, token, { ...cookieOptions(secure), expires });
const clearSessionCookie = (res, { secure = true } = {}) => res.clearCookie(COOKIE, cookieOptions(secure));

const coreHttps = () => sdk.coreModule('securityConfig').shouldEnforceHttps();

function buildGuestSession({
  sessions, stays, stayLinks, lodgings, now, httpsEnabled = coreHttps, demoLinks = () => ({ isLive: () => false }), onDemoGone = () => {},
  sessionLinks = () => ({ isLive: () => false }), bathSpaces = () => ({ findEnabled: () => null }), bookingOf = () => null, demoExtraHours = () => 0,
}) {
  const setCookie = (res, token, expires) => setSessionCookie(res, token, expires, { secure: httpsEnabled() });
  const clearCookie = (res) => clearSessionCookie(res, { secure: httpsEnabled() });

  /**
   * Demo mode rules 5, 6 — a demo session reads no reservation: the fictitious stay is built from its lodging and moment, the mode
   * derived by the real helpers. A lodging switched off meanwhile falls back to the first one the app shows; none left, no session.
   */
  function loadDemo(session, token, at) {
    // Demo mode rule 11 — a demo session found expired or revoked takes its simulated orders with it.
    if (!demoLinks().isLive(session.demoLinkId) || at >= new Date(session.expiresAt)) {
      onDemoGone(session.id);
      return null;
    }
    // Demo mode rules 25-26 — a session on a « Mon bain » space reads a fictitious outside session; a space switched off meanwhile falls back to the first lodging below.
    const space = session.demoResourceId ? bathSpaces().findEnabled(session.demoResourceId) : null;
    if (space) {
      const built = demoVisitSession({
        space, moment: session.demoMoment, now: at, extraHours: demoExtraHours(session.id, `${space.resourceId}:${session.demoMoment}`),
      });
      if (!built) return null;
      return {
        kind: 'session',
        session: sessions().touch(session.id, { mode: built.mode, expiresAt: session.expiresAt, now: at }),
        token,
        stay: null,
        window: built.window,
        lodging: space,
        mode: built.mode,
        booking: built.booking,
        demo: true,
      };
    }
    let current = session;
    let lodging = session.propertyId ? lodgings().findEnabled(session.propertyId) : null;
    if (!lodging) {
      const [first] = lodgings().listEnabled();
      lodging = first ? lodgings().findEnabled(first.propertyId) : null;
      if (!lodging) return null;
      current = sessions().switchDemo(session.id, { propertyId: lodging.propertyId, moment: session.demoMoment });
    }
    const built = demoSession({
      propertyId: lodging.propertyId, moment: current.demoMoment, now: at, times: lodgings().checkTimes(lodging.propertyId),
    });
    if (!built) return null;
    return {
      session: sessions().touch(current.id, { mode: built.mode, expiresAt: current.expiresAt, now: at }),
      token,
      stay: built.stay,
      window: built.stay ? built.window : null,
      lodging,
      mode: built.mode,
      demo: true,
      ...(built.ended ? { ended: true } : {}),
    };
  }

  /**
   * specs/guest-app/guest-app-bath-session-access.md rules 7-8 — a session opened from an outside booking's link: re-derived from the live booking on every request. A cancelled or deleted
   * booking, a regenerated link, a space switched off, a phase that moved on: the session is dead and the app exchanges its stored link again.
   */
  function loadVisit(session, token, at) {
    if (session.stayLinkId === null || !sessionLinks().isLive(session.stayLinkId)) return null;
    const booking = bookingOf(session.resourceBookingId);
    const lodging = booking && bathSpaces().findEnabled(booking.resourceId);
    const derived = lodging ? deriveVisit(session, booking, at) : null;
    if (!derived) return null;
    return {
      kind: 'session',
      session: sessions().touch(session.id, { mode: derived.mode, expiresAt: derived.expiresAt, now: at }),
      token,
      stay: null,
      window: derived.window,
      lodging,
      mode: derived.mode,
      booking,
    };
  }

  /** → { session, token, stay, window, lodging, mode } or null. */
  function load(req) {
    const token = readCookie(req);
    const session = sessions().findByToken(token);
    if (!session) return null;
    const at = now();
    if (session.origin === 'demo') return loadDemo(session, token, at);
    if (session.resourceBookingId !== null && session.resourceBookingId !== undefined) return loadVisit(session, token, at);
    const lodging = lodgings().findEnabled(session.propertyId);
    if (!lodging) return null;
    if (session.stayLinkId !== null && !stayLinks().isLive(session.stayLinkId)) return null;
    if (session.reservationId === null) {
      if (at >= new Date(session.expiresAt)) return null;
      return { session: sessions().touch(session.id, { mode: 'visitor', expiresAt: session.expiresAt, now: at }), token, stay: null, window: null, lodging, mode: 'visitor' };
    }
    const stay = stays().byId(session.reservationId);
    const derived = deriveSession(session, stay, at);
    if (!derived) return null;
    return {
      session: sessions().touch(session.id, { mode: derived.mode, expiresAt: derived.expiresAt, now: at }),
      token,
      stay,
      window: derived.window,
      lodging,
      mode: derived.mode,
    };
  }

  function requireSession(req, res, next) {
    const guest = load(req);
    if (!guest) {
      clearCookie(res);
      return fail(res, refusal(401, 'SESSION_EXPIRED', 'sessionExpired'));
    }
    req.guest = guest;
    // The expiry follows the reservation: a moved stay moves the cookie with it.
    setCookie(res, guest.token, new Date(guest.session.expiresAt));
    return next();
  }

  /**
   * §4.3, rule 65 — what a session on a stay reaches (slots, delivery times, quote, orders): a stay session or, from
   * the booking, a pre-arrival one. A visitor has no stay. The gate is not among these: it reads the mode itself (rule 13).
   */
  function requireStayGuest(req, res, next) {
    if (!req.guest.stay || !['stay', 'preArrival'].includes(req.guest.mode)) return fail(res, refusal(403, 'STAY_REQUIRED', 'stayRequired'));
    return next();
  }

  return {
    load, requireSession, requireStayGuest, setCookie, clearCookie,
  };
}

/**
 * Rule 11bis — the endpoints of a module off for the lodging do not exist for its sessions. `shownKeysOf(req)`
 * hands the shown keys; hiding is enforced here, not only in the app.
 */
function requireModule(key, shownKeysOf) {
  return (req, res, next) => {
    if (shownKeysOf(req).includes(key)) return next();
    return fail(res, refusal(404, 'MODULE_OFF', 'moduleOff'));
  };
}

module.exports = { COOKIE, buildGuestSession, clearSessionCookie, readCookie, requireModule, setSessionCookie };
