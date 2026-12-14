// Vite injects build-time env vars via `import.meta.env`. CRA's `process.env.REACT_APP_*`
// equivalents become `VITE_*`.
import { DATA_CHANGED_EVENT } from '../constants/appEvents';

export const API = import.meta.env.VITE_API_URL || '/api';

// Identical GETs in flight at the same moment (the shell and a page both reading /properties or
// /system/version) are one request: the first caller gets the parsed body, each other its own copy.
// Any write empties the table when it starts and again when it settles, so a read started after the
// write never joins one started before it commits (specs/tech/inte-performance.md rule 8). A POST that writes
// nothing (`readOnly`) leaves it alone.
const inFlight = new Map();

export function request(path, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  if (method !== 'GET' || options.body) {
    if (options.readOnly) return send(path, options);
    inFlight.clear();
    const written = send(path, options);
    const settled = () => inFlight.clear();
    written.then(settled, settled);
    return written;
  }
  let shared = inFlight.get(path);
  if (!shared) {
    const promise = send(path, options);
    shared = { promise, taken: false };
    inFlight.set(path, shared);
    const forget = () => { if (inFlight.get(path) === shared) inFlight.delete(path); };
    promise.then(forget, forget);
  }
  const first = !shared.taken;
  shared.taken = true;
  // Both go through `then`, so every copy is made before any caller's continuation can touch the original.
  return shared.promise.then((body) => (first || body == null ? body : structuredClone(body)));
}

// The stay a write touched and its version before / after (specs/reservations/reservation-fiche-concurrency.md rule 4),
// so an open fiche can tell its own writes from a foreign one.
function ficheVersionOf(path, res) {
  const header = (name) => (res.headers && res.headers.get ? res.headers.get(name) : null);
  const match = /^\/(?:reservations|devis)\/(\d+)(?:[/?]|$)/.exec(path);
  const before = header('X-Fiche-Version-Before');
  const after = header('X-Fiche-Version-After');
  if (match && before !== null && after !== null) return { reservationId: Number(match[1]), before, after };
  // A write from outside the stay (bank reconciliation, payment poll) lists the stays it moved
  // (specs/reservations/reservation-fiche-concurrency.md rule 8).
  const trail = header('X-Stay-Versions');
  if (!trail) return null;
  try {
    const stays = JSON.parse(trail).map((s) => ({ reservationId: Number(s.id), before: s.before, after: s.after }));
    return { stays };
  } catch { return null; }
}

// What the operator reads when the server had no say (specs/design-system/ui-review-2026-10-19-operations.md rule 44).
const NETWORK_MESSAGE = 'Connexion au serveur impossible.';
const BAD_ANSWER_MESSAGE = 'Le serveur ne répond pas correctement.';
export const SESSION_MESSAGE = 'Session expirée.';
// The loader's bare code for every route of a plugin switched off (rule 53).
const PLUGIN_INACTIVE_MESSAGE = 'Module inactif.';

function badAnswerError() {
  return Object.assign(new Error(BAD_ANSWER_MESSAGE), { code: 'BAD_ANSWER' });
}

// `fetch` with the session cookie (same-origin in prod, credentialed CORS in dev); a server out of reach says so in French.
export async function reach(path, options = {}) {
  try {
    return await fetch(`${API}${path}`, { credentials: 'include', ...options });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw Object.assign(new Error(NETWORK_MESSAGE), { code: 'NETWORK' });
  }
}

async function send(path, options = {}) {
  const res = await reach(path, {
    headers: options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' },
    ...options,
    // A raw string body (the translation CSV) is sent as it is; everything else is JSON.
    body: options.body instanceof FormData || typeof options.body === 'string'
      ? options.body
      : (options.body ? JSON.stringify(options.body) : undefined),
  });
  if (!res.ok) {
    const parsed = await res.json().catch(() => null);
    const err = parsed && typeof parsed === 'object' ? parsed : {};
    // A code alone says nothing to an operator when it means the session is gone; `message`, when the
    // server sends one, still wins through the assign below.
    const sessionLost = res.status === 401 && !path.startsWith('/auth/');
    const said = err.error === 'PLUGIN_INACTIVE' && !err.message ? PLUGIN_INACTIVE_MESSAGE : (err.error || err.message);
    const apiError = sessionLost ? new Error(SESSION_MESSAGE) : (said ? new Error(said) : badAnswerError());
    Object.assign(apiError, err, { status: res.status });
    // A lost/absent session on any call (other than the auth probe itself) → tell the app to re-auth. A wrong current
    // password on a password change is the form's refusal, the session stands (rule 44, R24-C1).
    const wrongCurrentPassword = path === '/auth/change-password' && err.error === 'INVALID_CREDENTIALS';
    if (res.status === 401 && !wrongCurrentPassword && path !== '/auth/me' && path !== '/auth/login' && !path.startsWith('/auth/2fa/') && path !== '/auth/reset') {
      window.dispatchEvent(new CustomEvent('guestflow:unauthenticated'));
    }
    // An unpaid instance refuses writes (specs/hosting/control-plane-plans-and-access.md rule 14): the app
    // says so even on a page that does not show its own errors.
    if (res.status === 402 && err.error === 'SUBSCRIPTION_READ_ONLY') {
      window.dispatchEvent(new CustomEvent('guestflow:read-only', { detail: { message: err.message } }));
    }
    // specs/reservations/reservation-fiche-concurrency.md rule 12 — a refusal that still wrote a stay (409 LINK_ALREADY_PAID
    // booked the payment) hands the open fiche the versions it moved.
    const moved = ficheVersionOf(path, res);
    if (moved) window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: moved }));
    throw apiError;
  }
  // Every write that succeeded tells the open pages their counts may have moved: the home re-reads
  // its « À traiter » (specs/planning/shell-and-home-day-first.md rule 11).
  // A POST that writes nothing (`readOnly`, e.g. the SAS arrival preview) moves no count.
  const method = String(options.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && !options.readOnly) {
    window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: ficheVersionOf(path, res) }));
  }
  if (res.status === 204) return null;
  return res.json().catch(() => { throw badAnswerError(); });
}
