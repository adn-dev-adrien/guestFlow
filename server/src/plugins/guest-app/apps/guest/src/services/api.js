/**
 * The guest API client (specs/guest-app/guest-app.md §4.3): same origin, the `gf_guest` cookie, the `{ data }` /
 * `{ error: { code, message, details? } }` envelope turned into values and `ApiError`s.
 *
 * A dead session (401 `SESSION_EXPIRED`) is handed once to the registered `onSessionExpired` — the session
 * provider re-exchanges the stored stay link (rule 4, 9) — and the request is replayed once after it. The plugin
 * switched off (the loader's 404 `PLUGIN_INACTIVE` naming the guest app, any request) is handed to
 * `onPluginInactive`: the session provider shows the « app unavailable » screen (rule 63).
 */

export const BASE = '/public/v1/guest';

export class ApiError extends Error {
  constructor(status, code, message, details, plugin) {
    super(message || code || `HTTP ${status}`);
    this.status = status;
    this.code = code || null;
    this.details = details || null;
    this.plugin = plugin || null;
  }
}

// The guest app's own plugin id: `/gate` answers PLUGIN_INACTIVE for `gate-access`, which leaves the app open.
const OWN_PLUGIN = 'guest-app';

let currentLang = null;
let sessionExpiredHandler = null;
let pluginInactiveHandler = null;

/** The language every request asks for (`?lang=`): the guest's choice once made, else the server's. */
export function setLanguage(lang) { currentLang = lang; }

export function onSessionExpired(handler) { sessionExpiredHandler = handler; }

export function onPluginInactive(handler) { pluginInactiveHandler = handler; }

function urlOf(path, query) {
  const url = new URL(`${BASE}${path}`, window.location.origin);
  Object.entries({ ...(currentLang ? { lang: currentLang } : {}), ...(query || {}) })
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .forEach(([k, v]) => url.searchParams.set(k, v));
  return `${url.pathname}${url.search}`;
}

/** The reads the home needs offline, as absolute URLs (the page's `?lang=`): handed to the service worker's cache (guest-app rule 117). */
export function warmReads(extra = []) {
  return ['/me', '/lodging', '/booklet', ...extra].map((path) => `${window.location.origin}${urlOf(path)}`);
}

/** Hands the worker, once it controls the page, reads a module shown later needs offline (« Pratique » → `/places`): it fetches and keeps them itself. */
export function warmWorker(extra) {
  const worker = typeof navigator !== 'undefined' && navigator.serviceWorker && navigator.serviceWorker.controller;
  if (worker) worker.postMessage({ type: 'warm', urls: warmReads(extra).slice(3) });
}

async function readError(response) {
  let body = null;
  try { body = await response.json(); } catch { body = null; }
  // The plugin loader answers `{ error: 'PLUGIN_INACTIVE', plugin }` for every route of an inactive plugin.
  if (body && typeof body.error === 'string') return new ApiError(response.status, body.error, body.error, null, body.plugin);
  const err = (body && body.error) || {};
  return new ApiError(response.status, err.code, err.message, err.details);
}

async function once(method, path, { body, query, headers } = {}) {
  let response;
  try {
    response = await fetch(urlOf(path, query), {
      method,
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(headers || {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'network');
  }
  if (!response.ok) {
    const err = await readError(response);
    const ownPluginOff = err.code === 'PLUGIN_INACTIVE' && (!err.plugin || err.plugin === OWN_PLUGIN);
    if (ownPluginOff && pluginInactiveHandler) pluginInactiveHandler(err);
    throw err;
  }
  const payload = await response.json();
  return payload && Object.prototype.hasOwnProperty.call(payload, 'data') ? payload.data : payload;
}

/** `request('GET', '/me')`; a session the server declares dead is re-opened once, then the call replayed. */
export async function request(method, path, options = {}) {
  try {
    return await once(method, path, options);
  } catch (err) {
    if (err.status === 401 && err.code === 'SESSION_EXPIRED' && sessionExpiredHandler && !options.noRetry) {
      const reopened = await sessionExpiredHandler();
      if (reopened) return once(method, path, options);
    }
    throw err;
  }
}

export const api = {
  openStay: (stayToken) => once('POST', '/sessions', { body: { stayToken } }),
  // specs/guest-app/guest-app-bath-session-access.md — « Mon bain »: an outside booking's link opens a session; its card, and the extension of one hour (Idempotency-Key).
  openSession: (sessionToken) => once('POST', '/sessions', { body: { sessionToken } }),
  sessionCard: () => request('GET', '/me/session'),
  extendQuote: () => request('POST', '/session/extend/quote'),
  extend: (payment, { key, endTime } = {}) => request('POST', '/session/extend', { body: { payment, endTime }, ...(key ? { headers: { 'Idempotency-Key': key } } : {}) }),
  // specs/platforms/airbnb-scheduled-messages.md — a platform's confirmation code → the stay's link token.
  /** The establishment's name, from the install manifest (public, readable before any session); null when it cannot be read. */
  establishmentName: async () => {
    try {
      const body = await (await fetch(`${BASE}/manifest.webmanifest`, { credentials: 'same-origin' })).json();
      return (body && typeof body.name === 'string' && body.name) || null;
    } catch { return null; }
  },
  stayCode: (code) => once('POST', '/stay-code', { body: { code } }),
  openLodging: (lodgingCode) => once('POST', '/sessions', { body: { lodgingCode } }),
  // specs/guest-app/guest-app-demo-mode.md rules 1, 7 — the demo link opens a demo session; the demo bar switches its lodging and moment.
  openDemo: (demoToken) => once('POST', '/sessions/demo', { body: { demoToken } }),
  // `{ propertyId, moment }` for a lodging, `{ resourceId, moment }` for a « Mon bain » space (rule 27): exactly one target.
  switchDemo: (choice) => request('POST', '/sessions/demo/switch', { body: choice }),
  lookup: (lastName, reservationNumber) => once('POST', '/sessions/lookup', { body: { lastName, reservationNumber } }),
  me: (options) => request('GET', '/me', options),
  lodging: (options) => request('GET', '/lodging', options),
  gate: () => request('GET', '/gate'),
  booklet: () => request('GET', '/booklet'),
  bookletPage: (slug) => request('GET', `/booklet/pages/${encodeURIComponent(slug)}`),
  bookletSearch: (q) => request('GET', '/booklet/search', { query: { q } }),
  shop: () => request('GET', '/shop'),
  slots: (resourceId) => request('GET', `/shop/resources/${encodeURIComponent(resourceId)}/slots`),
  moveCheck: (resourceId) => request('GET', `/shop/resources/${encodeURIComponent(resourceId)}/move-check`),
  blocks: (resourceId, hours) => request('GET', `/shop/resources/${encodeURIComponent(resourceId)}/blocks`, { query: { hours } }),
  deliverySlots: (lines) => request('POST', '/shop/delivery-slots', { body: { lines } }),
  quote: (lines, deliverAt) => request('POST', '/orders/quote', { body: { lines, ...(deliverAt ? { deliverAt } : {}) } }),
  // §4.3 — `key` (Idempotency-Key): the same order sent again after a lost answer is not created twice.
  order: (body, { key } = {}) => request('POST', '/orders', { body, ...(key ? { headers: { 'Idempotency-Key': key } } : {}) }),
  // specs/gift-vouchers/gift-voucher-campaigns.md rule 37 — the text of the terms an activity of the cart asks the guest to accept.
  terms: (activity) => request('GET', `/terms/${encodeURIComponent(activity)}`),
  orders: () => request('GET', '/orders'),
  // specs/sas/arrival-sas-rework.md rules 14, 30 — « Ma note » and its card payment.
  note: () => request('GET', '/note'),
  payNote: () => request('POST', '/note/pay'),
  orderById: (id) => request('GET', `/orders/${encodeURIComponent(id)}`),
  abandon: (id) => request('POST', `/orders/${encodeURIComponent(id)}/abandon`),
  // specs/guest-app/guest-app-arrival-time.md §4.3 — the arrival hour: the hours offered, the quote, the save (Idempotency-Key), and the later-only shift of a bath session.
  arrivalTime: () => request('GET', '/arrival-time'),
  quoteArrival: (body) => request('POST', '/arrival-time/quote', { body }),
  saveArrival: (body, { key } = {}) => request('POST', '/arrival-time', { body, ...(key ? { headers: { 'Idempotency-Key': key } } : {}) }),
  // specs/guest-app/guest-app-arrival-signal.md §4.3 — « Signaler mon arrivée »: the one call, a stay's or a bath session's.
  // specs/guest-app/guest-app-baby-bed-offer.md §4.3 — the cots the guest books for the babies of the stay.
  bookBabyBed: (count) => request('POST', '/baby-bed', { body: { count } }),
  // specs/guest-app/guest-app-party-and-beds.md §4.3 — « Couchages »: the plan of the lodging with the stay's assignment, and its validation.
  // specs/guest-app/guest-app-party-and-beds.md §4.3 — « Voyageurs »: the party and its capacity, the server's quote of an addition, the addition (Idempotency-Key).
  party: () => request('GET', '/party'),
  partyQuote: (add, extra = {}) => request('POST', '/party/quote', { body: { add, ...extra } }),
  addParty: (body, { key } = {}) => request('POST', '/party', { body, ...(key ? { headers: { 'Idempotency-Key': key } } : {}) }),
  beds: () => request('GET', '/beds'),
  suggestBeds: (body) => request('POST', '/beds/suggest', { body }),
  saveBeds: (body) => request('PUT', '/beds', { body }),
  // Section D rules 33-37 — the overflow lodging's plan, an extra tab of « Couchages ».
  bedsOverflow: () => request('GET', '/beds/overflow'),
  suggestBedsOverflow: (body) => request('POST', '/beds/overflow/suggest', { body }),
  saveBedsOverflow: (body) => request('PUT', '/beds/overflow', { body }),
  signalArrival: () => request('POST', '/arrival-signal', { body: {} }),
  shifts: (resourceId, query) => request('GET', `/shop/resources/${encodeURIComponent(resourceId)}/shifts`, { query }),
  saveShift: (resourceId, body, { key } = {}) => request('POST', `/shop/resources/${encodeURIComponent(resourceId)}/shifts`, { body, ...(key ? { headers: { 'Idempotency-Key': key } } : {}) }),
  // specs/guest-app/guest-app-local-amenities.md §4.3 — the « Pratique » places, cached by the service worker.
  places: () => request('GET', '/places'),
  // specs/guest-app/guest-app-home-automation.md §4.3 — the « Domotique » page, a light tap, and that tap's state.
  home: () => request('GET', '/home'),
  evCharging: () => request('GET', '/ev-charging'),
  // specs/guest-app/guest-app-estate-map.md §4.3 — the cards of « Le domaine », cached by the service worker.
  estate: () => request('GET', '/estate'),
  switchLight: (lightId, on) => request('POST', `/home/lights/${encodeURIComponent(lightId)}`, { body: { on } }),
  // specs/guest-app/guest-app-heating-control.md §4.3 — a bedroom's heating: `{ on }` or `{ setpoint }`.
  switchHeating: (roomId, body) => request('POST', `/home/heating/${encodeURIComponent(roomId)}`, { body }),
  homeCommand: (id) => request('GET', `/home/commands/${encodeURIComponent(id)}`),
};
