// Vite injects build-time env vars via `import.meta.env`. CRA's `process.env.REACT_APP_*`
// equivalents become `VITE_*`.
import { DATA_CHANGED_EVENT } from './constants/appEvents';

const API = import.meta.env.VITE_API_URL || '/api';

// Identical GETs in flight at the same moment (the shell and a page both reading /properties or
// /system/version) are one request: the first caller gets the parsed body, each other its own copy.
// Any write empties the table when it starts and again when it settles, so a read started after the
// write never joins one started before it commits (specs/tech/inte-performance.md rule 8). A POST that writes
// nothing (`readOnly`) leaves it alone.
const inFlight = new Map();

function request(path, options = {}) {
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
const SESSION_MESSAGE = 'Session expirée.';
// The loader's bare code for every route of a plugin switched off (rule 53).
const PLUGIN_INACTIVE_MESSAGE = 'Module inactif.';

function badAnswerError() {
  return Object.assign(new Error(BAD_ANSWER_MESSAGE), { code: 'BAD_ANSWER' });
}

// `fetch` with the session cookie (same-origin in prod, credentialed CORS in dev); a server out of reach says so in French.
async function reach(path, options = {}) {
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

// Query string of the Suivi financier: window, logement and detail options; empty values are left out.
function financeQuery(params) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => { if (value != null && value !== '') q.set(key, String(value)); });
  return q.toString();
}

const api = {
  // Système et mises à jour (specs/hosting/self-update-and-releases.md §4.3). Admin-only server-side; the
  // client gates on the role before calling so a non-admin never sees a 403 in the console.
  getSystemVersion: () => request('/system/version'),
  // The running process's start time: the Plugins page waits for it to change after a restart.
  getRuntimeVersion: () => request('/version'),
  checkSystemVersion: () => request('/system/version/check', { method: 'POST' }),
  getUpdateStatus: () => request('/system/update/status'),
  startUpdate: (targetVersion) => request('/system/update/start', { method: 'POST', body: { targetVersion } }),
  dismissUpdate: (version) => request('/system/update/dismiss', { method: 'POST', body: { version } }),
  acknowledgeUpdateFailure: () => request('/system/update/acknowledge', { method: 'POST' }),

  // Traductions (specs/site/translation-catalogue.md §4.3). The catalogue is filled in outside GuestFlow:
  // one file down, one file up.
  getTranslationSummary: () => request('/translations/summary'),
  // Raw CSV text rather than a multipart upload: the browser already holds the file as a string.
  importTranslations: (csv, { confirmRemovals = false } = {}) => request(
    `/translations/import${confirmRemovals ? '?confirmRemovals=true' : ''}`,
    { method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: csv },
  ),
  // Downloaded through fetch rather than a bare link so the session cookie travels and a failure is
  // an error we can show, not a browser error page.
  downloadTranslations: async () => {
    const res = await reach('/translations/export');
    if (!res.ok) throw new Error('Téléchargement impossible.');
    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = /filename="([^"]+)"/.exec(disposition);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = match ? match[1] : 'traductions.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return a.download;
  },

  // Auth
  login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password } }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  getMe: () => request('/auth/me'),
  // specs/hosting/hosting-h2-account-security.md — the forgotten password (rules 1-5), the second step of the
  // login (rules 6-10) and the support access (rules 12-17).
  getAuthOptions: () => request('/auth/options'),
  forgotPassword: (email) => request('/auth/forgot', { method: 'POST', body: { email } }),
  checkResetToken: (token) => request(`/auth/reset?token=${encodeURIComponent(token)}`),
  resetPassword: (token, password) => request('/auth/reset', { method: 'POST', body: { token, password } }),
  verifySecondFactor: (code, trustDevice) => request('/auth/2fa/verify', { method: 'POST', body: { code, trustDevice } }),
  resendSecondFactor: () => request('/auth/2fa/resend', { method: 'POST' }),
  getTwoFactorStatus: () => request('/auth/2fa/status'),
  startTwoFactor: (method, password, code, enrolmentToken) => request('/auth/2fa/start', { method: 'POST', body: { method, password, code, enrolmentToken } }),
  cancelTwoFactor: () => request('/auth/2fa/cancel', { method: 'POST' }),
  sendTwoFactorActionCode: () => request('/auth/2fa/code', { method: 'POST' }),
  confirmTwoFactor: (code, options = {}) => request('/auth/2fa/confirm', { method: 'POST', body: { code, ...options } }),
  disableTwoFactor: (password, code) => request('/auth/2fa/disable', { method: 'POST', body: { password, code } }),
  regenerateBackupCodes: (password, code) => request('/auth/2fa/backup-codes', { method: 'POST', body: { password, code } }),
  snoozeTwoFactor: () => request('/auth/2fa/snooze', { method: 'POST' }),
  disableUserTwoFactor: (id) => request(`/users/${id}/two-factor`, { method: 'DELETE' }),
  getSupportBanner: () => request('/support-access/banner'),
  getSupportAccesses: () => request('/support-access'),
  getSupportAccessLog: (id) => request(`/support-access/${id}/log`),
  decideSupportAccess: (id, decision, hours) => request(`/support-access/${id}/decide`, { method: 'POST', body: { decision, hours } }),
  revokeSupportAccess: (id) => request(`/support-access/${id}/revoke`, { method: 'POST' }),
  logSupportPage: (path) => request('/support-access/page', { method: 'POST', body: { path } }),

  // Plugins (specs/plugins/plugins-phase-0-foundation.md §4.3) — admin only.
  getPlugins: () => request('/plugins'),
  // specs/plugins/plugins-phase-p-productisation.md rule 40 — which plugin an address belongs to.
  getPluginPage: (path) => request(`/plugins/page?path=${encodeURIComponent(path)}`),
  // `withRequirements` / `withDependents` are the ids the operator confirmed; the server refuses when the
  // closure has changed since (specs/plugins/plugin-dependencies.md rule 22).
  installPlugin: (id, { withRequirements = [] } = {}) => request(`/plugins/${encodeURIComponent(id)}/install`, { method: 'POST', body: { withRequirements } }),
  // specs/plugins/plugins-phase-4-registry.md rules 9, 13, 16, 20 — versions, updates, rollback.
  getPluginsStatus: () => request('/plugins/status'),
  refreshPlugins: () => request('/plugins/refresh', { method: 'POST' }),
  updatePlugin: (id, { version } = {}) => request(`/plugins/${encodeURIComponent(id)}/update`, { method: 'POST', body: version ? { version } : {} }),
  updateAllPlugins: () => request('/plugins/update-all', { method: 'POST' }),
  rollbackPlugin: (id) => request(`/plugins/${encodeURIComponent(id)}/rollback`, { method: 'POST' }),
  activatePlugin: (id, { withRequirements = [] } = {}) => request(`/plugins/${encodeURIComponent(id)}/activate`, { method: 'POST', body: { withRequirements } }),
  deactivatePlugin: (id, { withDependents = [] } = {}) => request(`/plugins/${encodeURIComponent(id)}/deactivate`, { method: 'POST', body: { withDependents } }),
  // `purge` also erases a plugin module's data (specs/plugins/plugins-phase-1-sdk.md rules 12, 21).
  uninstallPlugin: (id, { purge = false } = {}) => request(`/plugins/${encodeURIComponent(id)}${purge ? '?purge=1' : ''}`, { method: 'DELETE' }),
  // A plugin module's own settings (specs/plugins/plugins-phase-1-sdk.md rule 7): a secret reads `<key>Set`.
  getPluginSettings: (id) => request(`/plugins/${encodeURIComponent(id)}/settings`),
  savePluginSettings: (id, values) => request(`/plugins/${encodeURIComponent(id)}/settings`, { method: 'PUT', body: values }),
  // A plugin's own routes under `/api` (its `ctx.mount`), through the same session, errors and data-changed event as
  // every core call — so a plugin keeps its endpoints in its own folder instead of this file (SDK 2.26.0).
  pluginRequest: (path, options) => request(path, options),
  // Saisie Gîtes de France plugin (specs/platforms/gites-de-france-mail-intake.md §4.4).
  getGdfIntakeForReservation: (reservationId) => request(`/gdf-intake/reservation/${reservationId}`),
  applyGdfIntake: (intakeId, body = {}) => request(`/gdf-intake/${intakeId}/apply`, { method: 'POST', body }),
  dismissGdfIntake: (intakeId) => request(`/gdf-intake/${intakeId}/dismiss`, { method: 'POST' }),
  getGdfIntakeAlerts: () => request('/gdf-intake'),
  getGdfIntakeMailbox: () => request('/gdf-intake/mailbox'),
  testGdfIntakeMailbox: () => request('/gdf-intake/test-mailbox', { method: 'POST' }),
  runGdfIntake: () => request('/gdf-intake/run', { method: 'POST' }),
  // Saisie Booking plugin (specs/platforms/booking-extranet-intake.md §4.4).
  getBookingIntakeForReservation: (reservationId) => request(`/booking-intake/reservation/${reservationId}`),
  applyBookingIntake: (intakeId) => request(`/booking-intake/${intakeId}/apply`, { method: 'POST' }),
  ignoreBookingIntake: (intakeId) => request(`/booking-intake/${intakeId}/ignore`, { method: 'POST' }),
  hideBookingIntake: (intakeId) => request(`/booking-intake/${intakeId}/hide`, { method: 'POST' }),
  getBookingIntakePending: () => request('/booking-intake/pending'),
  dismissBookingIntakePending: (reservationId) => request(`/booking-intake/pending/${reservationId}/dismiss`, { method: 'POST' }),
  getBookingIntakeLog: (limit = 10) => request(`/booking-intake/intakes?limit=${limit}`),
  createBookingIntakeSecret: () => request('/booking-intake/secret', { method: 'POST' }),
  regenerateBookingIntakeSecret: () => request('/booking-intake/secret/regenerate', { method: 'POST' }),
  // Saisie Airbnb plugin (specs/platforms/airbnb-mail-intake.md §4.4).
  getAirbnbIntakeForReservation: (reservationId) => request(`/airbnb-intake/reservation/${reservationId}`),
  applyAirbnbIntake: (intakeId) => request(`/airbnb-intake/${intakeId}/apply`, { method: 'POST' }),
  dismissAirbnbIntake: (intakeId) => request(`/airbnb-intake/${intakeId}/dismiss`, { method: 'POST' }),
  getAirbnbIntakeAlerts: () => request('/airbnb-intake'),
  getAirbnbIntakeMailbox: () => request('/airbnb-intake/mailbox'),
  testAirbnbIntakeMailbox: () => request('/airbnb-intake/test-mailbox', { method: 'POST' }),
  runAirbnbIntake: () => request('/airbnb-intake/run', { method: 'POST' }),
  // Google Vacation Rentals plugin (specs/site/google-vacation-rentals-feed.md §4.3).
  getGoogleVrStatus: () => request('/google-vacation-rentals/status'),
  pushGoogleVr: ({ propertyId, full } = {}) => request('/google-vacation-rentals/push', { method: 'POST', body: { propertyId, full: Boolean(full) } }),
  checkGoogleVr: ({ propertyId, samples } = {}) => request('/google-vacation-rentals/check', { method: 'POST', body: { propertyId, samples }, readOnly: true }),
  getGoogleVrLog: (limit = 20) => request(`/google-vacation-rentals/log?limit=${limit}`),
  changePassword: (currentPassword, newPassword) =>
    request('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } }),

  // Clients
  getClients: (q) => request(`/clients${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  getClientPicker: (date) => request(`/clients/picker${date ? `?date=${encodeURIComponent(date)}` : ''}`),
  // specs/clients/clients-upcoming-past-directory.md §4.3 — the Clients page read: the three views with their
  // groups (stay, `whenLabel`, `stayCount` per row), counts, `elsewhere` and `orphanCount`.
  getClientsDirectory: ({ q, view, sort, dir } = {}) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (view) params.set('view', view);
    if (sort) params.set('sort', sort);
    if (dir) params.set('dir', dir);
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/clients/directory${suffix}`);
  },
  getClient: (id) => request(`/clients/${id}`),
  // specs/resources/outside-booking-client-record.md rule 18 — `{ entries }` newest first, rows built by the server.
  getClientHistory: (id) => request(`/clients/${id}/history`),
  // specs/clients/clients.md rule 12 — the existing client a record being typed would duplicate ({ client: null } if none).
  findDuplicateClient: ({ email = '', phone = '' } = {}) => {
    const params = new URLSearchParams();
    if (email) params.set('email', email);
    if (phone) params.set('phone', phone);
    return request(`/clients/duplicate?${params.toString()}`);
  },
  getClientDeleteImpact: (id) => request(`/clients/${id}/delete-impact`),
  cleanupOrphanClients: () => request('/clients/cleanup-orphans', { method: 'POST' }),
  getOrphanClientsPreview: () => request('/clients/cleanup-orphans/preview'),
  cleanupOrphanClientsByIds: (ids) => request('/clients/cleanup-orphans/delete', { method: 'POST', body: { ids } }),
  // Server-side cleanup of a dropped/typed raw string → clean field values
  // (specs/clients/client-contact-smart-input.md). Send any of { address, email, phone }.
  parseClientContact: (payload) => request('/clients/parse-contact', { method: 'POST', body: payload, readOnly: true }),
  createClient: (data) => request('/clients', { method: 'POST', body: data }),
  updateClient: (id, data) => request(`/clients/${id}`, { method: 'PUT', body: data }),
  deleteClient: (id, options = {}) => {
    const params = new URLSearchParams();
    if (options.force) params.set('force', 'true');
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/clients/${id}${suffix}`, { method: 'DELETE' });
  },

  // Properties
  getProperties: () => request('/properties'),
  savePropertyOrder: (ids) => request('/properties/order', { method: 'PUT', body: { ids } }),
  getProperty: (id, view) => request(`/properties/${id}${view ? `?view=${view}` : ''}`),
  getPlatformColors: () => request('/properties/platform-colors'),
  getPropertyLimits: () => request('/properties/limits'),
  getArticleLabels: (name) => request(`/properties/article-labels?name=${encodeURIComponent(name || '')}`),
  createProperty: (formData) => request('/properties', { method: 'POST', body: formData }),
  updateProperty: (id, formData) => request(`/properties/${id}`, { method: 'PUT', body: formData }),
  deleteProperty: (id) => request(`/properties/${id}`, { method: 'DELETE' }),
  // specs/platforms/platforms-and-ical-rework.md — merged per-property platform list (built-ins ∪ DB + this
  // property's iCal-source config + global colour) and the global per-platform colour setter.
  getPropertyPlatforms: (propId) => request(`/properties/${propId}/platforms`),
  setPlatformColor: (platformKey, color) => request(`/platforms/${encodeURIComponent(platformKey)}/color`, { method: 'PUT', body: { color } }),
  createPropertyIcalSource: (propId, data) => request(`/properties/${propId}/ical-sources`, { method: 'POST', body: data }),
  updatePropertyIcalSource: (propId, sourceId, data) => request(`/properties/${propId}/ical-sources/${sourceId}`, { method: 'PUT', body: data }),
  deletePropertyIcalSource: (propId, sourceId) => request(`/properties/${propId}/ical-sources/${sourceId}`, { method: 'DELETE' }),
  syncPropertyIcalSource: (propId, sourceId) => request(`/properties/${propId}/ical-sources/${sourceId}/sync`, { method: 'POST' }),
  syncAllPropertyIcalSources: (propId) => request(`/properties/${propId}/ical-sources/sync-all`, { method: 'POST' }),

  // Pricing
  addPricingRule: (propId, data) => request(`/properties/${propId}/pricing`, { method: 'POST', body: data }),
  updatePricingRule: (propId, ruleId, data) => request(`/properties/${propId}/pricing/${ruleId}`, { method: 'PUT', body: data }),
  deletePricingRule: (propId, ruleId) => request(`/properties/${propId}/pricing/${ruleId}`, { method: 'DELETE' }),
  applyPricingRulesToProperty: (sourcePropId, data) => request(`/properties/${sourcePropId}/pricing/apply-to`, { method: 'POST', body: data }),
  // specs/pricing/pricing-min-nights-per-range.md — calendar season painting: (re)assign a selected period to
  // a season (existing/new) with a minimum-nights; the server carves/splits the covering season(s).
  assignPricingDateRange: (propId, data) => request(`/properties/${propId}/pricing/assign-dates`, { method: 'POST', body: data }),
  previewProgressivePricing: (propId, data) => request(`/properties/${propId}/pricing/progressive-preview`, { method: 'POST', body: data, readOnly: true }),
  // specs/platforms/platform-price-from-commission.md — « prix plateformes » grid (seasons × platforms gross-up).
  getPlatformPrices: (propId) => request(`/properties/${propId}/platform-prices`),
  // Tariff recipes (specs/pricing/tariff-recipes.md §3.5)
  getTariffRecipes: () => request('/tariff-recipes'),
  getTariffRecipe: (recipeId) => request(`/tariff-recipes/${recipeId}`),
  previewTariffRecipe: (propId, recipeId) => request(`/properties/${propId}/tariff-recipe/preview?recipeId=${encodeURIComponent(recipeId)}`),
  applyTariffRecipe: (propId, recipeId) => request(`/properties/${propId}/tariff-recipe/apply`, { method: 'POST', body: { recipeId } }),
  detachTariffRecipe: (propId) => request(`/properties/${propId}/tariff-recipe/detach`, { method: 'POST' }),
  getTariffRecipeRuns: () => request('/tariff-recipes/runs'),
  dismissTariffRecipeRun: (runId) => request(`/tariff-recipes/runs/${runId}/dismiss`, { method: 'POST' }),
  // Rapprochement bancaire Qonto (specs/accounting/qonto-bank-reconciliation.md §4.3) + the generic plugin settings
  getReconciliation: (view, filter) => request(`/payments/reconciliation?view=${encodeURIComponent(view || 'todo')}${filter ? `&filter=${encodeURIComponent(filter)}` : ''}`),
  getMollieReserveAttention: () => request('/payments/reconciliation/reserve-attention'),
  readReconciliation: (view, filter) => request(`/payments/reconciliation/read?view=${encodeURIComponent(view || 'todo')}${filter ? `&filter=${encodeURIComponent(filter)}` : ''}`, { method: 'POST' }),
  confirmReconciliation: (payload) => request('/payments/reconciliation/links', { method: 'POST', body: payload }),
  undoReconciliation: (transactionId) => request(`/payments/reconciliation/links/${encodeURIComponent(transactionId)}`, { method: 'DELETE' }),
  discardReconciliation: (payload) => request('/payments/reconciliation/discards', { method: 'POST', body: payload }),
  setReconciliationOutside: (transactionId, outside) => request(`/payments/reconciliation/transactions/${encodeURIComponent(transactionId)}/outside`, { method: outside ? 'POST' : 'DELETE' }),
  getReconciliationCandidates: ({ transactionId, q, offset, othersOffset } = {}) => request(`/payments/reconciliation/candidates?transactionId=${encodeURIComponent(transactionId || '')}&q=${encodeURIComponent(q || '')}&offset=${Number(offset) || 0}&othersOffset=${Number(othersOffset) || 0}`),
  getReconciliationFicheCredits: (reservationId, { q, offset } = {}) => request(`/payments/reconciliation/reservations/${encodeURIComponent(reservationId)}/credits?q=${encodeURIComponent(q || '')}&offset=${Number(offset) || 0}`),
  previewReconciliationAllocation: (payload) => request('/payments/reconciliation/allocation-preview', { method: 'POST', body: payload }),
  linkReconciliationBatch: (payload) => request('/payments/reconciliation/links/batch', { method: 'POST', body: payload }),
  confirmAllReconciliation: (payload) => request('/payments/reconciliation/confirm-all', { method: 'POST', body: payload }),
  listPlatformPenalties: (reservationId) => request(`/reservations/${reservationId}/platform-penalties`),
  previewPlatformPenalty: (reservationId, payload) => request(`/reservations/${reservationId}/platform-penalties/preview`, { method: 'POST', body: payload }),
  declarePlatformPenalty: (reservationId, payload) => request(`/reservations/${reservationId}/platform-penalties`, { method: 'POST', body: payload }),
  removePlatformPenalty: (reservationId, penaltyId) => request(`/reservations/${reservationId}/platform-penalties/${penaltyId}`, { method: 'DELETE' }),
  // specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 15 — « Tester » on the optional Mollie account (the typed token, else the stored one).
  // specs/accounting/mollie-settlement-receipts.md §4.3 — the card's counters, and « Réessayer » on one credit.
  getMollieStatementsStatus: () => request('/payments/reconciliation/mollie-statements/status'),
  mollieStatementUrl: (transactionId) => `${API}/payments/reconciliation/mollie-statements/${encodeURIComponent(transactionId)}.pdf`,
  retryMollieStatement: (transactionId) => request(`/payments/reconciliation/mollie-statements/${encodeURIComponent(transactionId)}/retry`, { method: 'POST', body: {} }),
  testMollieConnection: (token) => request('/plugins/online-payment/mollie/test', { method: 'POST', body: token ? { token } : {} }),
  getReconciliationBankAccounts: () => request('/payments/reconciliation/bank-accounts'),
  getPluginSettings: (id) => request(`/plugins/${encodeURIComponent(id)}/settings`),
  savePluginSettings: (id, payload) => request(`/plugins/${encodeURIComponent(id)}/settings`, { method: 'PUT', body: payload }),
  // Journal des changements tarifaires (specs/pricing/tariff-change-journal.md §4.3)
  getTariffChangeJournal: (propId) => request(`/tariff-recipes/journal${propId ? `?propertyId=${propId}` : ''}`),
  addTariffChangeEvent: (payload) => request('/tariff-recipes/journal', { method: 'POST', body: payload }),
  deleteTariffChangeEvent: (eventId) => request(`/tariff-recipes/journal/${eventId}`, { method: 'DELETE' }),

  // Documents
  uploadDocument: (propId, formData) => request(`/properties/${propId}/documents`, { method: 'POST', body: formData }),
  deleteDocument: (propId, docId) => request(`/properties/${propId}/documents/${docId}`, { method: 'DELETE' }),

  // Per-property option DEFAULTS (specs/linen/weekly-bed-linen-tracking.md §3.7,
  // specs/reservations/reservation-option-immutability.md). `getPropertyOptionDefaults` feeds the reservation form
  // (forced-option detection when CREATING a reservation) and the read-only mirror on the Options
  // page. The defaults are edited from the Options page (the per-property grid on an option); the
  // former PropertyDetail "Options incluses" card was removed, so no per-property write endpoint is
  // exposed here anymore.
  getPropertyOptionDefaults: (propId) => request(`/properties/${propId}/option-defaults`),
  // specs/reservations/multi-property-stays.md rules 25-26 — the strictest minimum stay of the given properties on an arrival date, from the server.
  getMinNights: (arrival, propertyIds) => request(`/properties/min-nights?arrival=${encodeURIComponent(arrival)}&propertyIds=${(propertyIds || []).join(',')}`),
  // specs/options/welcome-pack-auto-options.md §4.3 — the option lines a brand-new own-channel reservation
  // may apply as-is. The server decides eligibility and quantities; `params` is the form's context
  // (platform, dates, check-in/out, guests).
  getWelcomePack: (propId, params = {}) => request(`/properties/${propId}/welcome-pack?${new URLSearchParams(
    Object.entries(params).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)])
  ).toString()}`),
  getOptionPropertyDefaults: (optionId) => request(`/options/${optionId}/property-defaults`),

  // Options
  getOptions: () => request('/options'),
  // The options catalogue page: without the early / late options edited on each property (rule 15).
  // specs/options/options-resources-ux.md — the catalogue shaped by the server, one option for the editor, restore.
  getOptionsCatalogueView: (propertyId) => request(`/options/catalogue-view${propertyId ? `?propertyId=${propertyId}` : ''}`),
  getOption: (id) => request(`/options/${id}`),
  restoreOption: (id) => request(`/options/${id}/restore`, { method: 'POST' }),
  getResourcesCatalogueView: () => request('/resources/catalogue-view'),
  getResource: (id) => request(`/resources/${id}`),
  createOption: (data) => request('/options', { method: 'POST', body: data }),
  updateOption: (id, data) => request(`/options/${id}`, { method: 'PUT', body: data }),
  deleteOption: (id) => request(`/options/${id}`, { method: 'DELETE' }),

  // Resources
  getResources: (propertyId) => request(`/resources${propertyId ? `?propertyId=${propertyId}` : ''}`),
  getResourcesAvailability: (params) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/resources/availability${qs ? `?${qs}` : ''}`);
  },
  getBabyBedAvailability: (params) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/resources/baby-bed-availability${qs ? `?${qs}` : ''}`);
  },
  createResource: (data) => request('/resources', { method: 'POST', body: data }),
  updateResource: (id, data) => request(`/resources/${id}`, { method: 'PUT', body: data }),
  getResourceDeleteImpact: (id) => request(`/resources/${id}/delete-impact`),
  deleteResource: (id, options = {}) => {
    const suffix = options.force ? '?force=true' : '';
    return request(`/resources/${id}${suffix}`, { method: 'DELETE' });
  },

  // Resource bookings (complex resources — time slots)
  getResourceBookings: (params) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/resource-bookings?${qs}`);
  },
  getResourceBookingPlanningEvents: (from, to) => request(`/resource-bookings/planning-events?from=${from}&to=${to}`),
  // specs/planning/calendar-bath-sessions.md rule 2 — the hourly-resource sessions of a window, shaped by the server.
  getResourceBookingCalendarItems: (from, to, { signal } = {}) => request(`/resource-bookings/calendar-items?from=${from}&to=${to}`, { signal }),
  getOccupiedSlots: (resourceId, date) => request(`/resource-bookings/occupied-slots?resourceId=${resourceId}&date=${date}`),
  getResourceProposedOptions: (resourceId) => request(`/resource-bookings/proposed-options?resourceId=${resourceId}`),
  // specs/resources/resource-supplements-total-server-side.md rule 21 — the price of a booking draft, written nowhere.
  previewResourceBooking: (draft, { signal } = {}) => request('/resource-bookings/preview', {
    method: 'POST', body: draft, signal, readOnly: true,
  }),
  getResourceBooking: (id) => request(`/resource-bookings/${id}`),
  createResourceBooking: (data) => request('/resource-bookings', { method: 'POST', body: data }),
  updateResourceBooking: (id, data) => request(`/resource-bookings/${id}`, { method: 'PUT', body: data }),
  // specs/emails/stay-confirmation-calendar-invitation.md rule 10 — `notifyClient`: the operator ticked « Prévenir le client par email »; → `{ ok, mail: { sent, warning? } }`.
  deleteResourceBooking: (id, { notifyClient = false } = {}) => request(`/resource-bookings/${id}`, { method: 'DELETE', body: { notifyClient } }),
  // specs/resources/resource-booking-pricing-and-invoicing.md §4.3 — payment, arrival and Qonto invoice of a booking.
  recordResourceBookingPayment: (id, body) => request(`/resource-bookings/${id}/payment`, { method: 'POST', body }),
  clearResourceBookingPayment: (id) => request(`/resource-bookings/${id}/payment`, { method: 'DELETE' }),
  // specs/sas/outside-booking-sas.md §4.3 — the mini SAS of an outside visit: one payload, a quote that writes nothing, one commit, explicit actions on stored lines.
  getResourceVisit: (id) => request(`/resource-bookings/${id}/visit`),
  searchResourceVisitArticles: (id, q = '') => request(`/resource-bookings/${id}/visit/articles?q=${encodeURIComponent(q)}`),
  quoteResourceVisit: (id, body, { signal } = {}) => request(`/resource-bookings/${id}/visit/quote`, {
    method: 'POST', body, signal, readOnly: true,
  }),
  commitResourceVisit: (id, body) => request(`/resource-bookings/${id}/visit`, { method: 'POST', body }),
  patchResourceVisitLine: (id, lineId, body) => request(`/resource-bookings/${id}/visit/lines/${lineId}`, { method: 'PATCH', body }),
  markResourceVisitLineNotTaken: (id, lineId) => request(`/resource-bookings/${id}/visit/lines/${lineId}/not-taken`, { method: 'POST' }),
  getResourceBookingFiche: (id) => request(`/resource-bookings/${id}/fiche`),
  // specs/resources/outside-booking-fiche-page.md rules 26-27 — the fiche's sale (options, adjusted price, reduction, frozen ledger amount), « Marquer payé » and « Modifier » a payment; each answers `{ fiche }`
  // except « Marquer payé » (the existing visit payment, which answers the visit: read the fiche again).
  writeResourceVisitSale: (id, body) => request(`/resource-bookings/${id}/visit/sale`, { method: 'PUT', body }),
  payResourceVisit: (id, body) => request(`/resource-bookings/${id}/visit/payment`, { method: 'POST', body }),
  amendResourceVisitPayment: (id, paymentId, body) => request(`/resource-bookings/${id}/visit/payment/${paymentId}`, { method: 'PATCH', body }),
  // `propertyId`: a hosted guest pays the stay's property price for the equipment (specs/linen/bathrobe-stay-option.md rule 2).
  getResourceEquipmentPrice: (id, count, propertyId) => request(`/resources/${id}/equipment-price?count=${count}${propertyId != null ? `&propertyId=${propertyId}` : ''}`),
  // specs/resources/hourly-weekend-window.md rules 11-12 — the sentence and the refusal of a weekend window, written by the server as the editor is typed in.
  describeResourceWeekendWindow: (body) => request('/resources/weekend-window', { method: 'POST', body, readOnly: true }),
  setResourceBookingPeople: (id, people) => request(`/resource-bookings/${id}/people`, { method: 'PATCH', body: { people } }),
  getResourceDeparture: (id) => request(`/resource-bookings/${id}/departure`),
  quoteResourceDeparture: (id, body, { signal } = {}) => request(`/resource-bookings/${id}/departure/quote`, {
    method: 'POST', body, signal, readOnly: true,
  }),
  commitResourceDeparture: (id, body) => request(`/resource-bookings/${id}/departure`, { method: 'POST', body }),
  markResourceNoShow: (id) => request(`/resource-bookings/${id}/no-show`, { method: 'POST' }),
  mintVisitPaymentLink: (id, body = {}) => request(`/resource-bookings/${id}/visit/payment-link`, { method: 'POST', body }),
  withdrawVisitPaymentLink: (id, linkId) => request(`/resource-bookings/${id}/visit/payment-link/${linkId}`, { method: 'DELETE' }),
  emailVisitPaymentLink: (id, linkId) => request(`/resource-bookings/${id}/visit/payment-link/${linkId}/email`, { method: 'POST' }),
  // « Vente hors séjour » (specs/pricing/pricing-components.md rules 53, 74): the counter's quote, sale, day list and link.
  getStandaloneSales: (day) => request(`/standalone-sales${day ? `?day=${day}` : ''}`),
  getStandaloneVatRates: () => request('/standalone-sales/vat-rates'),
  getOutsideSellability: (params) => request(`/standalone-sales/sellability?${new URLSearchParams(params)}`),
  quoteStandaloneSale: (body, { signal } = {}) => request('/standalone-sales/quote', {
    method: 'POST', body, signal, readOnly: true,
  }),
  sellStandaloneSale: (body) => request('/standalone-sales', { method: 'POST', body }),
  mintStandaloneSaleLink: (id, body = {}) => request(`/standalone-sales/${id}/payment-link`, { method: 'POST', body }),
  withdrawStandaloneSaleLink: (id, linkId) => request(`/standalone-sales/${id}/payment-link/${linkId}`, { method: 'DELETE' }),
  emailStandaloneSaleLink: (id, linkId) => request(`/standalone-sales/${id}/payment-link/${linkId}/email`, { method: 'POST' }),
  closeStandaloneSaleObligation: (id, obligationId, status = 'settled') => request(`/standalone-sales/${id}/obligations/${obligationId}`, { method: 'PATCH', body: { status } }),
  // specs/sas/outside-booking-sas.md rules 36-37 — the « Options proposées » lists and the articles that can join them.
  getSuggestedArticlesSettings: () => request('/settings/suggested-articles'),
  saveSuggestedArticles: (kind, id, articleRefs) => request(`/settings/suggested-articles/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, { method: 'PUT', body: { articleRefs } }),
  // `context` ('<kind>:<id>') makes the server take the customer from the kind; `all` adds the articles that kind cannot sell, greyed with their reason (site-outside-resource-booking rule 36).
  getSuggestedArticlesCatalogue: ({
    customerContext = 'external', q = '', context = null, all = false,
  } = {}) => request(`/suggested-articles/catalogue?${new URLSearchParams({
    customerContext, q, ...(context ? { context } : {}), ...(all ? { all: '1' } : {}),
  })}`),
  issueResourceBookingInvoice: (id) => request(`/resource-bookings/${id}/invoice`, { method: 'POST', body: {} }),
  attachResourceBookingInvoice: (id, body = {}) => request(`/resource-bookings/${id}/invoice/attach`, { method: 'POST', body }),

  // Reservations
  getReservations: (params) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/reservations${qs ? `?${qs}` : ''}`);
  },
  // The one read both calendars share: stays + closures of a range, every bar shaped by the server
  // (specs/planning/calendar-property-parity.md rule 1). `propertyId` restricts it to one logement.
  getCalendar: ({ from, to, propertyId, signal }) => {
    const qs = new URLSearchParams({ from, to, ...(propertyId ? { propertyId } : {}) });
    return request(`/calendar?${qs}`, { signal });
  },
  // The stamp of each range, to learn which loaded months changed without downloading them (rule 37).
  getCalendarStamps: ({ ranges, propertyId, signal }) => {
    const qs = new URLSearchParams({ ranges: ranges.map(({ from, to }) => `${from}:${to}`).join(','), ...(propertyId ? { propertyId } : {}) });
    return request(`/calendar/stamps?${qs}`, { signal });
  },
  // « Rétablir » on a duplicate set aside (rule 22).
  restoreSupersededReservation: (id) => request(`/reservations/${id}/restore`, { method: 'POST' }),
  setAsideReservationAsDuplicate: (id) => request(`/reservations/${id}/set-aside`, { method: 'POST' }),
  // Canonical platform-name list for the dropdowns (built-ins ∪ DB platforms, incl. iCal-added).
  // specs/platforms/ical-platforms-in-dropdowns.md.
  getPlatforms: () => request('/platforms'),
  // Paramètres → Plateformes (specs/settings/settings-rationalization.md rule 17).
  getPlatformSettings: () => request('/platforms/settings'),
  savePlatformSettings: (platforms) => request('/platforms/settings', { method: 'PUT', body: { platforms } }),
  // J-7 hooks per property, edited from the J-7 template (rule 17c).
  getReservation: (id) => request(`/reservations/${id}`),
  // Every arrival from today on, grouped by day and detailed, in one call (specs/planning/upcoming-reservations-cards.md rule 6).
  getUpcomingReservations: (day) => request(day ? `/reservations/upcoming?day=${encodeURIComponent(day)}` : '/reservations/upcoming'),
  // The server's calendar day (specs/planning/upcoming-reservations-cards.md rule 7).
  getToday: () => request('/today'),
  // Live "jump to a reservation" search by number / name (specs/reservations/reservation-number-and-search.md).
  searchReservations: (q) => request(`/reservations/search?q=${encodeURIComponent(q || '')}`),
  getReservationHistory: (id) => request(`/reservations/${id}/history`),
  // Gate keys (specs/guest-app/gate-access-sowel-connector.md §3.5): the stored key of a stay — the fiche's
  // card and the SAS step (code + QR). Read-only: every action lives in Sowel.
  getReservationGateAccess: (id) => request(`/reservations/${id}/gate-access`),
  // The connector's state (§3.6 rule 29) — no secret value — and the dashboard alert (§3.3).
  getGateConnector: () => request('/settings/gate-connector'),
  // Admin-only: guestFlow's address + both secrets, for the Sowel plugin's settings (§3.6 rule 29b).
  getGateConnectorSecrets: () => request('/settings/gate-connector/secrets'),
  getGateKeysAlerts: () => request('/dashboard/gate-keys'),
  // domain-privatization (specs/reservations/domain-privatization.md §4.3): the live preview of the composition (feeds the sleeping
  // counter) and the server's proposed placement. Both write nothing.
  // The quote reads the composition under `stayComposition`, like the fiche's own body; the placement endpoint takes it flat.
  previewPrivatizationQuote: ({ mode, byHand, properties, extraBeds, ...fiche }, options = {}) => request('/privatizations/quote', { method: 'POST', body: { ...fiche, stayComposition: { mode, byHand, properties, extraBeds } }, readOnly: true, ...options }),
  proposePrivatizationPlacement: (body) => request('/privatizations/placement', { method: 'POST', body, readOnly: true }),
  // Admin-only: the address and the key the WordPress plugin is given (specs/plugins/plugins-phase-2-hosts.md
  // rules 30-31).
  getWebsiteConnection: () => request('/settings/website-connection'),
  regenerateWebsiteKey: () => request('/settings/website-connection/regenerate', { method: 'POST' }),
  calculatePrice: (data) => request('/reservations/calculate-price', { method: 'POST', body: data, readOnly: true }),
  suggestBeds: (data) => request('/reservations/suggest-beds', { method: 'POST', body: data, readOnly: true }),
  // specs/sas/mid-stay-notes.md rule 22 — the « Nouvelle note » items and total, derived by the server.
  previewMidStayNote: (data, { signal } = {}) => request('/reservations/mid-stay-note/preview', {
    method: 'POST', body: data, signal, readOnly: true,
  }),
  computePlatformCommission: (figures) => request('/reservations/platform-commission', { method: 'POST', body: figures, readOnly: true }),
  createReservation: (data) => request('/reservations', { method: 'POST', body: data }),
  updateReservation: (id, data) => request(`/reservations/${id}`, { method: 'PUT', body: data }),
  markPayment: (id, data) => request(`/reservations/${id}/payment`, { method: 'PATCH', body: data }),
  // specs/platforms/platform-statement-after-payout.md §4.3 — the platform statement on a received payout or a locked fiche.
  previewPlatformStatement: (id, statement) => request(`/reservations/${id}/platform-statement/preview`, { method: 'POST', body: statement, readOnly: true }),
  updatePlatformStatement: (id, statement) => request(`/reservations/${id}/platform-statement`, { method: 'PATCH', body: statement }),
  // specs/payments/single-payment-from-the-fiche.md §4.3 — the stay and the complement collected as ONE
  // payment, at a date the operator chooses. `mode` is 'card' | 'cash' | 'undo'.
  // specs/payments/mixed-method-payments.md — `extra` carries `{ expectedAmountCents, tenders, shortfall }` with mode 'split'.
  settleArrivalPayment: (id, mode, date, extra = {}) => request(`/reservations/${id}/arrival-payment`, { method: 'POST', body: { mode, date, ...extra } }),
  // specs/payments/mixed-method-payments.md §4.3 — collect the reste of a split payment, or correct one.
  collectSettlementRemainder: (id, body) => request(`/reservations/${id}/settlements`, { method: 'POST', body }),
  modifySettlement: (id, settlementId, body) => request(`/reservations/${id}/settlements/${settlementId}`, { method: 'PUT', body }),
  // specs/sas/arrival-payment-detail-and-adjustment.md §3.2 — what the guest actually handed over. `total`
  // null restores the computed total; the réduction / pourboire is derived and clamped server-side.
  adjustArrivalPayment: (id, total) => request(`/reservations/${id}/arrival-payment`, { method: 'POST', body: { mode: 'adjust', total } }),
  // `unlockPast` — an admin's per-fiche unlock of a past reservation (specs/settings/settings-rationalization.md rule 17a).
  deleteReservation: (id, { unlockPast = false } = {}) => request(`/reservations/${id}${unlockPast ? '?unlockPast=1' : ''}`, { method: 'DELETE' }),

  // Remboursements (specs/payments/reservation-refunds.md §4.3). The register also rides the reservation
  // payload, so the fiche only calls these two on a mutation.
  createReservationRefund: (id, data) => request(`/reservations/${id}/refunds`, { method: 'POST', body: data }),
  closeRefundObligation: (id, obligationId, status) => request(`/reservations/${id}/refund-obligations/${obligationId}`, { method: 'PATCH', body: { status } }),
  deleteReservationRefund: (id, refundId) => request(`/reservations/${id}/refunds/${refundId}`, { method: 'DELETE' }),
  getOccupiedDates: (propertyId, from, to, excludeReservationId) => {
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    if (excludeReservationId) params.set('excludeReservationId', excludeReservationId);
    return request(`/reservations/occupied-dates/${propertyId}?${params.toString()}`);
  },

  // Finance
  // `fiscalYear` = END year of the exercise to report on (specs/accounting/fiscal-year-and-nights-sold.md §4.3).
  // Omitted → the server answers on the current exercise.
  // specs/accounting/finance-dashboard-redesign.md §4.3 — the Suivi financier and the table behind each tile.
  getFinanceDashboard: (params = {}) => request(`/finance/dashboard?${financeQuery(params)}`),
  // specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 21-26 — what the bank is still to receive, by client.
  getIncomingPayments: ({ recent = false } = {}) => request(`/finance/incoming${recent ? '?recent=1' : ''}`),
  getFinanceDashboardDetail: (tile, params = {}) => request(`/finance/dashboard/detail/${encodeURIComponent(tile)}?${financeQuery(params)}`),
  // specs/accounting/stay-profile.md §4.3 — the « Profil des séjours »: same window and logement parameters as the dashboard.
  getFinanceStayProfile: (params = {}) => request(`/finance/stay-profile?${financeQuery(params)}`),
  // specs/accounting/platform-monthly-nights-and-revenue.md §4.3 — « Plateformes par mois »: `{ exercice, logement, rang }` (rang: 1 | 2 | all).
  getPlatformsMonthly: (params = {}) => request(`/finance/platforms-monthly?${financeQuery(params)}`),
  // specs/accounting/finance-data-checks.md §4.3 — « À vérifier » of the exercise: `{ fiscalYear, propertyId }`.
  getFinanceDataChecks: (params = {}) => request(`/finance/data-checks?${financeQuery(params)}`),
  // specs/accounting/finance-data-checks.md rule 24 — accept (or restore) the missing tourist tax of one stay.
  setTouristTaxMissingAccepted: (reservationId, accepted) => request(`/finance/data-checks/tourist-tax-missing/${reservationId}`, { method: 'PATCH', body: { accepted } }),
  // specs/pricing/booking-pace-readability.md §4.3 — réservations à date vs last year (`horizon`: year | rolling), and one month's answer and curve.
  getFinancePace: (params = {}) => request(`/finance/pace?${financeQuery(params)}`),
  getFinancePaceMonth: (month, params = {}) => request(`/finance/pace/${encodeURIComponent(month)}?${financeQuery(params)}`),
  getFinanceGoalContext: () => request('/finance/goal-context'),
  // specs/accounting/vat-optional-mode.md rules 35-44 — the franchise threshold card (`{ applies: false }` outside the franchise).
  getVatFranchise: () => request('/finance/vat-franchise'),
  // specs/accounting/vat-optional-mode.md §4.3 — the VAT regime, its switch and the undo of an unused one.
  getVatRegime: () => request('/settings/vat-regime'),
  previewVatSwitch: (input) => request('/settings/vat-regime/preview', { method: 'POST', body: input }),
  switchVatRegime: (input) => request('/settings/vat-regime/switch', { method: 'POST', body: input }),
  deleteVatPeriod: (id) => request(`/settings/vat-regime/periods/${id}`, { method: 'DELETE' }),
  getTouristTaxExtraction: (month) => request(`/finance/tourist-tax?month=${encodeURIComponent(month)}`),
  // specs/tourist-tax/tourist-tax-declared-checkbox.md — tick / untick « Déclarée » for one reservation.
  setTouristTaxDeclared: (reservationId, declared, { addedGuests = false, propertyId = null } = {}) => request(`/finance/tourist-tax/${reservationId}/declared`, { method: 'PATCH', body: { declared, addedGuests, ...(propertyId == null ? {} : { propertyId }) } }),
  // specs/tourist-tax/tourist-tax-report-v2.md §4.3 — the report over a month, quarter, year or du / au, by logement and
  // declaration status: `{ period, month | quarter | year | from + to, propertyId, declaration }`.
  // specs/tourist-tax/tourist-tax-report-v2.md rule 57 — « Marquer {logement} déclaré »: ONE call ticks that logement's declarable rows
  // of the window (the same query as the report, the logement in the path).
  declareTouristTaxProperty: (propertyId, params = {}) => request(`/finance/tourist-tax/property/${propertyId}/declared?${financeQuery(params)}`, { method: 'POST' }),
  // specs/tourist-tax/tourist-tax-declaration-due-alert.md §4.3 — the (month, logement) declarations still to make, for the home's card.
  getTouristTaxDeclarationsDue: () => request('/finance/tourist-tax/declarations-due'),
  getTouristTaxReport: (params = {}) => request(`/finance/tourist-tax/report?${financeQuery(params)}`),
  // The CSV of the same selection (`view`: 'list' | 'night'), saved under the server's file name. A refusal
  // throws the server's French reason.
  downloadTouristTaxReportCsv: async (params = {}, view = 'list') => {
    const res = await reach(`/finance/tourist-tax/report.csv?${financeQuery({ ...params, view })}`);
    if (!res.ok) {
      // specs/tourist-tax/tourist-tax-report-v2.md rule 36 (review R1-06) — the refusals read as everywhere else: a lost session
      // says « Session expirée. » and sends the app back to the login; a code alone never reaches the operator.
      const parsed = await res.json().catch(() => null);
      if (res.status === 401) {
        window.dispatchEvent(new CustomEvent('guestflow:unauthenticated'));
        throw Object.assign(new Error(SESSION_MESSAGE), { status: 401 });
      }
      const said = parsed && (parsed.message || (/^[A-Z0-9_]+$/.test(String(parsed.error || '')) ? '' : parsed.error));
      throw Object.assign(new Error(said || 'Téléchargement impossible.'), { status: res.status });
    }
    const blob = await res.blob();
    const match = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = match ? match[1] : 'taxe-de-sejour.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return a.download;
  },

  // School holidays — getSchoolHolidays now returns { periods, syncState }.
  getSchoolHolidays: () => request('/school-holidays'),
  createSchoolHoliday: (data) => request('/school-holidays', { method: 'POST', body: data }),
  updateSchoolHoliday: (id, data) => request(`/school-holidays/${id}`, { method: 'PUT', body: data }),
  deleteSchoolHoliday: (id) => request(`/school-holidays/${id}`, { method: 'DELETE' }),
  unlockSchoolHoliday: (id) => request(`/school-holidays/${id}/unlock`, { method: 'PUT' }),
  syncSchoolHolidays: () => request('/school-holidays/sync', { method: 'POST' }),

  // Public holidays — server-computed for the given years; returns [{ date, label }].
  getPublicHolidays: (years) => request(`/public-holidays?years=${[...new Set(years)].join(',')}`),

  // Calendar notes
  getCalendarNotes: (propertyId, from, to) => {
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    return request(`/calendar-notes/${propertyId}?${params}`);
  },
  upsertCalendarNote: (propertyId, date, note) => request(`/calendar-notes/${propertyId}/${date}`, { method: 'PUT', body: { note } }),
  deleteCalendarNote: (propertyId, date) => request(`/calendar-notes/${propertyId}/${date}`, { method: 'DELETE' }),

  // iCal Export
  getIcalToken: (propertyId) => request(`/ical/token/${propertyId}`),

  // App settings
  getSettings: () => request('/settings'),
  // specs/settings/settings-rationalization.md rule 25 — one line of state per Paramètres page.
  getSettingsSummary: () => request('/settings/summary'),
  updateSettings: (payload) => request('/settings', { method: 'PUT', body: payload }),

  // PWA Web Push (specs/guest-app/pwa-push-notifications.md §4.3). Per-user (the session cookie identifies the user).
  getPushPublicKey: () => request('/push/public-key'),
  subscribePush: (subscription) => request('/push/subscribe', { method: 'POST', body: { subscription } }),
  unsubscribePush: (endpoint) => request('/push/subscribe', { method: 'DELETE', body: { endpoint } }),
  getPushPreferences: () => request('/push/preferences'),
  updatePushPreferences: (prefs) => request('/push/preferences', { method: 'PUT', body: prefs }),
  sendPushTest: () => request('/push/test', { method: 'POST' }),
  // Online payments (specs/payments/online-payments-qonto.md). Qonto connection state + configurable timings.
  getPaymentSettings: () => request('/payments/settings'),
  getQontoStatus: () => request('/payments/qonto/status'),
  // The Qonto application settings + the connection test (specs/settings/qonto-settings-in-app.md §4.3).
  // Secrets travel one way only: written here, never read back.
  updateQontoCredentials: (payload) => request('/payments/qonto/credentials', { method: 'PUT', body: payload }),
  testQontoConnection: () => request('/payments/qonto/test', { method: 'POST' }),
  getQontoBankAccounts: () => request('/payments/qonto/bank-accounts'),
  connectQontoProvider: (payload) => request('/payments/qonto/connect-provider', { method: 'POST', body: payload }),
  refreshQontoConnection: () => request('/payments/qonto/refresh-connection'),
  // Payment links on a reservation/devis + manual poll (specs/payments/online-payments-qonto.md §3.4/§7).
  // specs/payments/deposit-blocks-the-dates.md rule 10 — no type: the server asks for the acompte when there
  // is one, for the whole stay otherwise, and says which in its response.
  sendPaymentRequestEmail: (id) => request(`/payments/reservations/${id}/payment-emails`, { method: 'POST', body: {} }),
  // specs/resources/outside-booking-fiche-page.md rule 34 — mints (or reuses) the stay's link of `type` ('balance' | 'full' | 'deposit') WITHOUT any e-mail: answers
  // `{ id, type, amountCents, url, status, expiresAt, reused }`; the e-mail leaves only on the explicit `sendPaymentRequestOfType(id, type)` that follows, which reuses that same link.
  createStayPaymentLink: (id, type) => request(`/payments/reservations/${id}/payment-links`, { method: 'POST', body: { type } }),
  sendBalanceRequestEmail: (id) => request(`/payments/reservations/${id}/payment-emails`, { method: 'POST', body: { type: 'balance' } }),
  // specs/payments/reservation-payment-ledger.md rule 28 — « Renvoyer la demande » of a ledger row.
  sendPaymentRequestOfType: (id, type) => request(`/payments/reservations/${id}/payment-emails`, { method: 'POST', body: { type } }),
  // specs/payments/payment-link-lifecycle.md rule 42 — « Retirer le lien »; answers `{ link }`, 409 LINK_ALREADY_PAID / STAY_READ_ONLY.
  withdrawPaymentLink: (linkId) => request(`/payments/links/${linkId}/withdraw`, { method: 'POST', body: {} }),
  // Rule 56 — a payment received after a withdrawal by hand: `outcome` 'stay' or 'refunded'; answers `{ link }`.
  settlePaymentLink: (linkId, outcome) => request(`/payments/links/${linkId}/settle`, { method: 'POST', body: { outcome } }),
  // Échéancier d'une réservation directe (specs/payments/direct-installments.md §4.3). Each answers `{ installmentPlan }`.
  putInstallments: (id, body) => request(`/reservations/${id}/installments`, { method: 'PUT', body }),
  deleteInstallments: (id) => request(`/reservations/${id}/installments`, { method: 'DELETE' }),
  markInstallmentPaid: (id, installmentId, body) => request(`/reservations/${id}/installments/${installmentId}/payment`, { method: 'POST', body }),
  sendInstallmentRequest: (id, installmentId) => request(`/payments/reservations/${id}/payment-emails`, { method: 'POST', body: { type: 'installment', installmentId } }),
  pollPayments: () => request('/payments/poll', { method: 'POST' }),
  uploadCompanyLogo: (formData) => request('/settings/logo', { method: 'POST', body: formData }),
  deleteCompanyLogo: () => request('/settings/logo', { method: 'DELETE' }),
  uploadCompanyLogoDark: (formData) => request('/settings/logo-dark', { method: 'POST', body: formData }),
  deleteCompanyLogoDark: () => request('/settings/logo-dark', { method: 'DELETE' }),

  // Devis (quotes)
  getDevis: (params) => {
    const qs = new URLSearchParams(params || {}).toString();
    return request(`/devis${qs ? `?${qs}` : ''}`);
  },
  getDevisById: (id) => request(`/devis/${id}`),
  createDevis: (data) => request('/devis', { method: 'POST', body: data }),
  updateDevis: (id, data) => request(`/devis/${id}`, { method: 'PUT', body: data }),
  // specs/design-system/ui-review-2026-10-19-operations.md rule 20 — what « prolonger » would change, then do it.
  getDevisExtension: (id) => request(`/devis/${id}/extension`),
  extendDevis: (id) => request(`/devis/${id}/extend`, { method: 'POST' }),
  deleteDevis: (id) => request(`/devis/${id}`, { method: 'DELETE' }),
  convertDevisToReservation: (id, options = {}) => request(`/devis/${id}/convert-to-reservation`, {
    method: 'POST',
    ...(options.forceCapacity ? { body: { forceCapacity: true } } : {}),
  }),
  createDevisFromReservation: (reservationId) => request(`/devis/from-reservation/${reservationId}`, { method: 'POST' }),
  // Fetch the devis PDF as a blob. Uses credentials so the session cookie is sent — required because
  // VITE_API_URL can be absolute (cross-origin in dev), where a default fetch would omit the cookie.
  getDevisPdfBlob: async (id) => {
    const res = await reach(`/devis/${id}/pdf`);
    if (!res.ok) throw new Error('Impossible de générer le PDF.');
    return res.blob();
  },

  // Accounting (read-only; admin + accountant)
  getAccountingSales: (month, year) => request(`/accounting/sales?month=${month}&year=${year}`),
  getAccountingPlatforms: (month, year) => request(`/accounting/platforms?month=${month}&year=${year}`),
  // specs/accounting/accounting-synthesis.md §4.3 — `{ period: 'month'|'quarter'|'fy'|'custom', month, quarter, fiscalYear, from, to }`;
  // only the keys given are sent, the server judges them (400 `{ error }` with the French refusal).
  getAccountingSynthesis: (params = {}) => {
    const query = new URLSearchParams();
    ['period', 'month', 'quarter', 'fiscalYear', 'from', 'to'].forEach((key) => {
      if (params[key] != null && params[key] !== '') query.set(key, String(params[key]));
    });
    const qs = query.toString();
    return request(`/accounting/synthesis${qs ? `?${qs}` : ''}`);
  },
  downloadAccountingSalesCsv: async (month, year) => {
    // specs/accounting/accounting-synthesis.md rule 48 — the app's own download: the server stamps « Dernier export CSV ».
    const res = await reach(`/accounting/sales.csv?month=${month}&year=${year}`, { headers: { 'X-GuestFlow-Download': '1' } });
    if (!res.ok) throw new Error("Impossible de générer le CSV.");
    return res.blob();
  },
  // Per-platform commission accounting config — admin + accountant (PUT whitelisted on the
  // accountant role guard, see middleware/enforceRoleAccess.js).
  // accounting-platform-commission-and-no-deposit.md §4.3.
  getPlatformAccounts: () => request('/accounting/platform-accounts'),
  // Pass the raw payload — the `request` helper above JSON.stringifies it once. The earlier
  // version of this line also called JSON.stringify, which produced a double-encoded body
  // (`"{\"defaultAccount\":...}"`) → body-parser rejected with 400, no row ever got persisted,
  // and the page silently appeared to save while actually doing nothing (see 2026-06-05 bug
  // report).
  savePlatformAccounts: (payload) => request('/accounting/platform-accounts', { method: 'PUT', body: payload }),
  // Rescan the union of `ical_sources` + `reservations.platform` so any platform that wasn't
  // ramassée at boot (e.g. fresh manual reservation) appears on the page without a server
  // restart. Returns `{ defaultAccount, vatRateCommission, platforms, newCount }`.
  refreshPlatformAccounts: () => request('/accounting/platform-accounts/refresh', { method: 'POST' }),

  // Cancellation compensations (specs/payments/cancellation-compensation.md §4.3). The month filters only the
  // received ones — a pending compensation has no accounting date, so it is always returned.
  getSaleDetail: (reservationId) => request(`/reservations/${reservationId}/sale-detail`),
  quoteExtraSale: (reservationId, payload) => request(`/reservations/${reservationId}/extras/quote`, { method: 'POST', body: payload }),
  sellExtra: (reservationId, payload) => request(`/reservations/${reservationId}/extras`, { method: 'POST', body: payload }),
  patchExtraLine: (reservationId, ref, payload) => request(`/reservations/${reservationId}/extras/${encodeURIComponent(ref)}`, { method: 'PATCH', body: payload }),
  getCancellationCompensations: (month, year) => request(`/accounting/cancellation-compensations?month=${month}&year=${year}`),
  createCancellationCompensation: (payload) => request('/accounting/cancellation-compensations', { method: 'POST', body: payload }),
  updateCancellationCompensation: (id, payload) => request(`/accounting/cancellation-compensations/${id}`, { method: 'PUT', body: payload }),
  receiveCancellationCompensation: (id, payload) => request(`/accounting/cancellation-compensations/${id}/receive`, { method: 'POST', body: payload }),
  reopenCancellationCompensation: (id) => request(`/accounting/cancellation-compensations/${id}/reopen`, { method: 'POST' }),
  deleteCancellationCompensation: (id) => request(`/accounting/cancellation-compensations/${id}`, { method: 'DELETE' }),

  // User management (admin-only). resetUserPassword no longer takes a password — the server
  // generates the temp password and emails it (specs/hosting/admin-account-management.md M2).
  listUsers: () => request('/users'),
  // Self-service profile update — every authenticated role can call this on their own row.
  // Email IS editable since 2026-06-02 (the bootstrap admin must be able to replace the
  // `admin@guestflow.local` seed). Roles stay locked server-side (privilege guard).
  updateSelf: (payload) => request('/users/me', { method: 'PUT', body: payload }),
  // Lightweight status feed for the email field's "you still use the default admin seed"
  // red warning. Returns `{ myEmail, defaultStillUsed }`.
  getMyEmailStatus: () => request('/users/me/email-status'),
  // specs/hosting/control-plane-plans-and-access.md — the admin subscription banner.
  getSubscription: () => request('/subscription'),
  // The laundry cards of the Planning for [from, to] (specs/linen/linen-laundry-days.md §4.3): `{ days: { date: card } }`
  // holding only the dates to draw, each card ready to render — the weekly bed-linen summary, the
  // « disponible après ce dépôt » projection, the skips, manual lines and extra trips in one answer.
  // Both bounds are required; any window, past or future.
  getLaundryPlanningDays: ({ from, to }) =>
    request(`/planning/laundry/days?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  // Kept for `linen` 1.1.x, still installable from the registry: its own server answers these two URLs
  // (specs/linen/linen-laundry-days.md §4.2). `linen` 1.2.0 does not call them; remove at the next major SDK.
  getLaundryPlanningSummary: ({ from, to } = {}) => {
    const params = [`from=${encodeURIComponent(from)}`];
    if (to) params.push(`to=${encodeURIComponent(to)}`);
    return request(`/planning/laundry?${params.join('&')}`);
  },
  getLinenInventory: () => request('/planning/linen-inventory'),
  // Per-day breakfast list (specs/options/breakfast-option-and-planning-card.md §4.3). Returns the
  // dates in [from, to] where ≥1 reservation has the breakfast option AND the customer is
  // present in the morning (= `startDate < D AND endDate >= D`). Payload:
  // `{ breakfastByDate: { 'YYYY-MM-DD': { items: [{ clientName, propertyName, persons }], totalPersons } } }`.
  getBreakfastPlanningSummary: ({ from, to }) =>
    request(`/planning/breakfast?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  // The home's day lists in one call (specs/planning/dashboard-planning-scroll.md rules 1-3): today's departures
  // and arrivals, and the next arrival day when nobody arrives. Payload:
  // `{ today, departures, arrivals, nextArrival: null | { date, label, relativeLabel, reservations } }`.
  getPlanningToday: () => request('/planning/today'),
  // Every day of a window of at most 31 days, cards and cleaning alerts included (rules 8-9). Payload:
  // `{ from, to, today, days: [{ date, label, shortLabel, isToday, isPast, arrivals, departures, breakfast,
  // optionCards }], alerts: { arrivals, departures } }`.
  getPlanningDays: ({ from, to }) =>
    request(`/planning/days?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  // Toggle the « préparé » flag of one option-card occurrence (specs/options/option-planning-card.md §3.5).
  setPlanningOptionCardDone: ({ reservationId, optionId, date, time, done }) =>
    request('/planning/option-cards/done', {
      method: 'POST',
      body: { reservationId, optionId, date, time, done },
    }),
  // Resource-driven planning cards (specs/resources/resource-hourly-scheduling.md §3.4). One card per session of a
  // « carte planning » resource whose date ∈ [from, to]. Payload:
  // `{ resourceCardsByDate: { 'YYYY-MM-DD': { items: [{ reservationId, resourceId, name, clientName, propertyName, date, start, end, done }] } } }`.
  getPlanningResourceCards: ({ from, to }) =>
    request(`/planning/resource-cards?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  // `kind: 'ignition'` ticks the « démarrer » task rather than the session's « préparé »
  // (specs/resources/resource-ignition-task.md §4.3).
  // An outside booking's ignition is addressed by `bookingId` (rule 8).
  setPlanningResourceCardDone: ({ reservationId, bookingId, resourceId, lineId, date, start, done, kind }) =>
    request('/planning/resource-cards/done', {
      method: 'POST',
      body: bookingId != null
        ? { bookingId, done, kind }
        : { reservationId, resourceId, lineId, date, start, done, ...(kind ? { kind } : {}) },
    }),
  // Dashboard linen shortage alert. Returns the grouped-by-type list of projected shortages,
  // empty when nothing is in shortage.
  getLinenShortageAlert: () => request('/dashboard/linen-shortage'),
  // Arrival / departure SAS (specs/sas/arrival-departure-sas.md). One GET to assemble the wizard
  // data, one POST to commit each SAS (single write, no per-step persistence).
  // `mode` matters: the server hides the departure ménage step when the cleaning is already sold,
  // and skips the arrival-only resource-scheduling payload (specs/sas/sas-departure-mode-param.md).
  getReservationSas: (id, mode) => request(
    `/reservations/${encodeURIComponent(id)}/sas${mode ? `?mode=${encodeURIComponent(mode)}` : ''}`,
  ),
  // specs/sas/sas-arrival-total-server-side.md rule 3 — the recap of a draft (the commit body), priced by
  // the server and written nowhere. `signal` lets a newer draft abort a stale request (rule 18).
  previewArrivalSas: (id, body, { signal } = {}) => request(`/reservations/${encodeURIComponent(id)}/sas/arrival/preview`, {
    method: 'POST', body, signal, readOnly: true,
  }),
  commitArrivalSas: (id, body) => request(`/reservations/${encodeURIComponent(id)}/sas/arrival`, { method: 'POST', body }),
  previewDepartureSas: (id, body, { signal } = {}) => request(`/reservations/${encodeURIComponent(id)}/sas/departure/preview`, {
    method: 'POST', body, signal, readOnly: true,
  }),
  commitDepartureSas: (id, body) => request(`/reservations/${encodeURIComponent(id)}/sas/departure`, { method: 'POST', body }),
  // Weather-alert page for the arrival SAS (specs/guest-app/checkin-weather-alerts.md). Fired in the
  // background when the check-in opens; returns { configured, resolved, department, alerts:[] }.
  getReservationWeatherAlerts: (id) => request(`/reservations/${encodeURIComponent(id)}/weather-alerts`),
  // Priced linen items + repair amounts (« Tarifs facturables » — specs/options/extinguisher-seal-and-repair-amounts.md).
  getLinenItems: () => request('/settings/linen-items'),
  updateLinenItems: (items) => request('/settings/linen-items', { method: 'PUT', body: items }),
  getRepairAmounts: () => request('/settings/repair-amounts'),
  updateRepairAmounts: (items) => request('/settings/repair-amounts', { method: 'PUT', body: items }),
  // The laundry schedule (specs/linen/linen-laundry-days.md §4.3): `{ current, pending, tomorrow }`; PUT writes
  // the version effective tomorrow, the preview describes the cycle of a candidate without writing.
  getLaundrySchedule: () => request('/laundry/schedule'),
  saveLaundrySchedule: (schedule) => request('/laundry/schedule', { method: 'PUT', body: schedule }),
  previewLaundrySchedule: (schedule) => request('/laundry/schedule/preview', { method: 'POST', body: schedule, readOnly: true }),
  // Laundry trip skips — admin-only toggle on `/api/laundry/skips`. Marking a date as
  // skipped tells the linen inventory engine to defer drop-off + pick-up to the next
  // non-skipped trip. Global per date (one human, one trip). Spec
  // specs/linen/skip-laundry-trip.md §4.3.
  listLaundrySkips: () => request('/laundry/skips'),
  addLaundrySkip: (date) => request('/laundry/skips', { method: 'POST', body: { date } }),
  removeLaundrySkip: (date) => request(`/laundry/skips/${date}`, { method: 'DELETE' }),
  // Per-trip manual linen additions — `{ additions: { 'YYYY-MM-DD': {6 counts} } }`. PUT upserts a
  // trip's six per-type counts (all-zero deletes). Spec specs/linen/manual-laundry-additions.md §4.3.
  getLaundryManualAdditions: () => request('/laundry/manual-additions'),
  // Kept for the published linen 1.2.6 package, which brings its own PUT route (laundry-inline-quantities).
  setLaundryManualAddition: (date, counts) => request(`/laundry/manual-additions/${date}`, { method: 'PUT', body: counts }),
  // The totals to bring (`{ doubleBeds: 5, largeTowels: null }`, `null` = back to the computed quantity); the server derives the manual line.
  // Spec specs/linen/laundry-inline-quantities.md §4.3 (SDK 2.54.0).
  setLaundryDropOff: (date, counts) => request(`/laundry/drop-off/${date}`, { method: 'PUT', body: { counts } }),
  // Extra laundry trips on a free date (early pick-up) — `{ trips: [{ date, pickUpAll, pickUp }] }`.
  // PUT upserts `{ pickUpAll, pickUp? }` (admin only), DELETE removes (admin only), the preview tells
  // what a trip on `date` would drop + what is at the laundry. Spec specs/linen/laundry-extra-trip.md §4.3.
  getLaundryExtraTrips: () => request('/laundry/extra-trips'),
  previewLaundryExtraTrip: (date) => request(`/laundry/extra-trips/preview?date=${encodeURIComponent(date)}`),
  setLaundryExtraTrip: (date, payload) => request(`/laundry/extra-trips/${date}`, { method: 'PUT', body: payload }),
  deleteLaundryExtraTrip: (date) => request(`/laundry/extra-trips/${date}`, { method: 'DELETE' }),
  // Dashboard iCal date-drift approvals — pending date-change proposals on locked iCal
  // reservations (specs/platforms/ical-sync-override-locked-dates.md §4.3).
  getIcalDateDriftAlert: () => request('/dashboard/ical-date-drift'),
  approveIcalDateDrift: (id) => request(`/dashboard/ical-date-drift/${id}/approve`, { method: 'POST' }),
  rejectIcalDateDrift: (id) => request(`/dashboard/ical-date-drift/${id}/reject`, { method: 'POST' }),
  // The stays whose dates a platform changed and whose platform amounts are still to update
  // (specs/platforms/ical-date-change-auto-approval.md rule 11).
  getAmountsToUpdate: () => request('/dashboard/amounts-to-update'),
  markAmountsToUpdateDone: (reservationId) => request(`/dashboard/amounts-to-update/${reservationId}/done`, { method: 'POST' }),
  // Dashboard iCal cancellation approvals — pending deletion proposals when a reservation's
  // UID has fallen out of every source feed (specs/platforms/ical-cancellation-approval.md §4.3).
  getIcalCancellationAlert: () => request('/dashboard/ical-cancellation'),
  // `compensation` (optional) = { expectedAmount, expectedDate, notes } when the platform owes an
  // indemnity for the cancelled stay (specs/payments/cancellation-compensation.md §3.2). Omitted ⇒ the
  // historical delete-only approval.
  approveIcalCancellation: (id, compensation = null) => request(
    `/dashboard/ical-cancellation/${id}/approve`,
    { method: 'POST', body: compensation ? { compensation } : {} },
  ),
  rejectIcalCancellation: (id) => request(`/dashboard/ical-cancellation/${id}/reject`, { method: 'POST' }),
  // Dashboard "new iCal reservations today" — read-only notification of bookings imported via
  // iCal during the current day (specs/planning/dashboard-ical-new-reservations.md).
  getNewReservations: () => request('/dashboard/new-reservations'),
  // The website requests still waiting to be handled, newest first (specs/site/site-booking-notifications.md rule 5).
  getPublicDevisPending: () => request('/dashboard/public-devis-pending'),
  // The online payments recorded in the last 24 h (specs/payments/online-payment-notices.md rule 5).
  getPaymentsReceived: () => request('/dashboard/payments-received'),
  // The devis a payment turned into a reservation, and the transfers that name a devis without confirming it (specs/payments/quote-full-or-installments.md rules 18-20).
  getDevisConfirmed: () => request('/dashboard/devis-confirmed'),
  getDevisTransfersToLink: () => request('/dashboard/devis-transfer-to-link'),
  confirmDevisTransfer: (creditId, payload) => request(`/payments/reconciliation/devis-match/${encodeURIComponent(creditId)}/confirm`, { method: 'POST', body: payload }),
  // Stays numbered by the boot repair, listed until checked (specs/reservations/reservation-number-and-search.md rule 15).
  getRepairedReservationNumbers: () => request('/dashboard/repaired-reservation-numbers'),
  acknowledgeRepairedReservationNumber: (id) => request(`/dashboard/repaired-reservation-numbers/${id}/acknowledge`, { method: 'POST' }),
  // Stays whose dates another stay took, told or not, until « Vu » (specs/payments/payment-link-lifecycle.md rule 43).
  getDatesTakenAlerts: () => request('/dashboard/dates-taken'),
  getPaymentDeactivations: () => request('/dashboard/payment-deactivations'),
  acknowledgeDatesTaken: (id) => request(`/dashboard/dates-taken/${id}/acknowledge`, { method: 'POST' }),

  // Échéances de paiement (specs/payments/payment-schedule-and-cancellation.md §3.4 / §3.5). Rows arrive
  // ready to render — the client decides nothing about states, amounts or available actions.
  getPaymentDeadlines: () => request('/dashboard/payment-deadlines'),
  // The home's pinned subjects and « À traiter », counted and ordered by the server
  // (specs/planning/shell-and-home-day-first.md §3.B).
  getAttention: () => request('/dashboard/attention'),
  snoozePaymentDeadline: (id, days) => request(`/dashboard/payment-deadlines/${id}/snooze`, { method: 'POST', body: { days } }),
  remindPaymentDeadline: (id, type) => request(`/dashboard/payment-deadlines/${id}/remind`, { method: 'POST', body: { type } }),
  cancelReservation: (id, payload) => request(`/reservations/${id}/cancel`, { method: 'POST', body: payload }),
  // What the cancel would keep and write off, from its own figures (specs/payments/payment-schedule-and-cancellation.md rule 60).
  getCancellationPreview: (id) => request(`/reservations/${id}/cancel-preview`),
  createUser: (payload) => request('/users', { method: 'POST', body: payload }),
  updateUser: (id, payload) => request(`/users/${id}`, { method: 'PUT', body: payload }),
  resetUserPassword: (id) => request(`/users/${id}/reset-password`, { method: 'POST' }),
  deleteUser: (id, { hard = false } = {}) => request(`/users/${id}${hard ? '?hard=1' : ''}`, { method: 'DELETE' }),

  // SMTP test (specs/hosting/admin-account-management.md M3) — sends "Email de test GuestFlow" to the
  // current admin so they can verify the SMTP block before inviting anyone.
  sendSmtpTest: () => request('/settings/smtp-test', { method: 'POST' }),
  // specs/settings/settings-rationalization.md rule 28 — the server found from the sending address.
  detectSmtp: (address) => request('/settings/smtp-detect', { method: 'POST', body: { address }, readOnly: true }),

  // Google Calendar sync (specs/settings/google-calendar-oauth-rework.md §4.3). The OAuth authorize
  // redirect is a full-page navigation (window.location), not an XHR — no helper for it.
  getGoogleCalendarStatus: () => request('/google-calendar/status'),
  getGoogleCalendars: () => request('/google-calendar/calendars'),
  setGoogleCalendar: (calendarId) => request('/google-calendar/calendar', { method: 'PUT', body: { calendarId } }),
  disconnectGoogleCalendar: () => request('/google-calendar/oauth/disconnect', { method: 'POST' }),
  googleCalendarSyncNow: () => request('/google-calendar/sync-now', { method: 'POST' }),
  testGoogleCalendarConnection: () => request('/google-calendar/test-connection', { method: 'POST' }),

  // CGV — draft, preview, publication, versions, enforcement (specs/reservations/terms-acceptance-record.md §4.4).
  getTermsActivities: () => request('/terms/activities'),
  getTerms: (activity = 'lodging') => request(`/terms?activity=${encodeURIComponent(activity)}`),
  saveTermsDraft: (payload) => request('/terms/draft', { method: 'PUT', body: payload }),
  // specs/plugins/plugins-phase-3a-online-payment.md rule 15.
  saveTermsPublicSiteOrigin: (publicSiteOrigin) => request('/terms/public-site-origin', { method: 'PUT', body: { publicSiteOrigin } }),
  previewTerms: (payload) => request('/terms/preview', { method: 'POST', body: payload, readOnly: true }),
  publishTerms: (activity = 'lodging') => request('/terms/publish', { method: 'POST', body: { activity } }),
  getTermsVersion: (version, activity = 'lodging') => request(`/terms/versions/${version}?activity=${encodeURIComponent(activity)}`),
  // The « Réservation en ligne » card of the website-booking plugin (specs/plugins/plugins-phase-2-hosts.md rule 25).
  getOnlineBooking: () => request('/terms/online-booking'),
  updateTermsEnforcement: (requireTermsAcceptance) => request('/terms/enforcement', { method: 'PUT', body: { requireTermsAcceptance } }),

  // Neat cancellation-insurance integration (specs/plugins/neat-cancellation-insurance-subscription.md §4.3).
  getNeatSettings: () => request('/neat/settings'),
  updateNeatSettings: (payload) => request('/neat/settings', { method: 'PUT', body: payload }),
  testNeatConnection: () => request('/neat/test-connection', { method: 'POST' }),
  getNeatDiscovery: (salesChannelId) => request(`/neat/discovery${salesChannelId ? `?salesChannelId=${encodeURIComponent(salesChannelId)}` : ''}`),
  updateNeatSelection: (payload) => request('/neat/selection', { method: 'PUT', body: payload }),
  updateNeatMapping: (mapping) => request('/neat/mapping', { method: 'PUT', body: { mapping } }),
  retryNeatSubscription: (reservationId) => request(`/neat/reservations/${reservationId}/retry`, { method: 'POST' }),
  voidNeatSubscription: (reservationId) => request(`/neat/reservations/${reservationId}/void`, { method: 'POST' }),

  // Establishment closures
  getEstablishmentClosures: (params = {}) => {
    const filtered = Object.entries(params)
      .filter(([, v]) => v != null && v !== '')
      .reduce((acc, [k, v]) => { acc[k] = String(v); return acc; }, {});
    const qs = new URLSearchParams(filtered).toString();
    return request(`/establishment-closures${qs ? `?${qs}` : ''}`);
  },
  // specs/payments/payment-link-lifecycle.md rules 41, 49 — what a closure would meet: `{ reservations, requests, devis }`.
  getClosureConflicts: ({ propertyId = null, startDate, endDate }) => {
    const qs = new URLSearchParams({ ...(propertyId != null ? { propertyId: String(propertyId) } : {}), startDate, endDate }).toString();
    return request(`/establishment-closures/conflicts?${qs}`);
  },
  createEstablishmentClosure: (data) => request('/establishment-closures', { method: 'POST', body: data }),
  updateEstablishmentClosure: (id, data) => request(`/establishment-closures/${id}`, { method: 'PUT', body: data }),
  deleteEstablishmentClosure: (id) => request(`/establishment-closures/${id}`, { method: 'DELETE' }),

  // Email automation (specs/emails/email-automation.md)
  getEmailTemplates:        (view) => request(`/email-templates${view ? `?view=${view}` : ''}`),
  getEmailTemplatesTimeline: () => request('/email-templates?view=timeline'),
  describeTemplateWhen:     (body) => request('/email-templates/when', { method: 'POST', body, readOnly: true }),
  getEmailMentions: () => request('/email-mentions'),
  createEmailMention: (body) => request('/email-mentions', { method: 'POST', body }),
  updateEmailMention: (id, body) => request(`/email-mentions/${id}`, { method: 'PUT', body }),
  deleteEmailMention: (id) => request(`/email-mentions/${id}`, { method: 'DELETE' }),
  reorderEmailMentions: (ids) => request('/email-mentions/order', { method: 'PUT', body: { ids } }),
  saveConfirmationOrder: (items) => request('/email-mentions/confirmation-order', { method: 'PUT', body: { items } }),
  // specs/emails/guest-email-texts-made-simple.md — « Textes des emails », one page, one file.
  getEmailTexts: (propertyId) => request(`/email-texts${propertyId ? `?propertyId=${encodeURIComponent(propertyId)}` : ''}`),
  saveEmailTexts: (changes) => request('/email-texts', { method: 'PUT', body: { changes } }),
  confirmEmailText: (key) => request('/email-texts/confirm', { method: 'POST', body: { key } }),
  translateEmailTexts: () => request('/email-texts/translate', { method: 'POST' }),
  importEmailTexts: (csv, { confirm = false } = {}) => request(
    `/email-texts/import${confirm ? '?confirm=true' : ''}`,
    { method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: csv },
  ),
  downloadEmailTexts: async () => {
    const res = await reach('/email-texts/export');
    if (!res.ok) throw new Error('Téléchargement impossible.');
    const blob = await res.blob();
    const match = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = match ? match[1] : 'textes-emails.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return a.download;
  },
  getEmailReadiness: () => request('/email-readiness'),
  previewEmailDraft: (body) => request('/emails/preview', { method: 'POST', body, readOnly: true }),
  sendTestEmail: (body) => request('/emails/test', { method: 'POST', body }),
  getEmailTemplateVariables: (id) => request(`/email-templates/${id || 'new'}/variables`),
  getPropertyArrivalFacts: (id) => request(`/properties/${id}/arrival-facts`),
  savePropertyArrivalFacts: (id, body) => request(`/properties/${id}/arrival-facts`, { method: 'PUT', body }),
  // specs/plugins/plugins-phase-p-productisation.md §3.D — the start assistant.
  saveOnboardingEmails: (body) => request('/onboarding/emails', { method: 'PUT', body }),
  getOnboarding: () => request('/onboarding'),
  saveOnboardingCompany: (body) => request('/onboarding/company', { method: 'PUT', body }),
  saveOnboardingProperty: (body) => request('/onboarding/property', { method: 'PUT', body }),
  // specs/plugins/plugins-phase-p-productisation.md rule 21 — the capacity the beds propose: { maxGuests }.
  getOnboardingDefaultCapacity: (doubleBeds, singleBeds) =>
    request(`/onboarding/default-capacity?${new URLSearchParams({ doubleBeds: String(doubleBeds ?? ''), singleBeds: String(singleBeds ?? '') })}`),
  // specs/plugins/plugins-phase-p-productisation.md rule 43 — { options, website, payment } yes/no.
  saveOnboardingPlugins: (answers) => request('/onboarding/plugins', { method: 'PUT', body: { answers } }),
  completeOnboarding: () => request('/onboarding/done', { method: 'POST' }),
  getEmailTemplate:         (id) => request(`/email-templates/${id}`),
  createEmailTemplate:      (data) => request('/email-templates', { method: 'POST', body: data }),
  updateEmailTemplate:      (id, data) => request(`/email-templates/${id}`, { method: 'PUT', body: data }),
  deleteEmailTemplate:      (id) => request(`/email-templates/${id}`, { method: 'DELETE' }),

  // `lang` overrides the language for THIS preview only (specs/site/site-english-version.md §6). Absent,
  // the server resolves it as a real send would: the client's language, then the reservation's.
  // `occurrenceKey` names which installment an installment request is for (specs/payments/direct-installments.md rule 19).
  previewEmail: ({ reservationId, templateId, lang, occurrenceKey }) =>
    request(`/emails/preview?reservationId=${encodeURIComponent(reservationId)}&templateId=${encodeURIComponent(templateId)}${lang ? `&lang=${encodeURIComponent(lang)}` : ''}${occurrenceKey ? `&occurrenceKey=${encodeURIComponent(occurrenceKey)}` : ''}`),
  // `confirmResend` — explicit resend of a guest-sequence email already sent (specs/emails/guest-email-sequence.md
  // rule 13bis); without it the server answers 409 ALREADY_SENT.
  sendEmail:    ({ reservationId, templateId, overrides, confirmResend, lang, occurrenceKey }) =>
    request('/emails/send', { method: 'POST', body: { reservationId, templateId, overrides, confirmResend: Boolean(confirmResend), ...(lang ? { lang } : {}), ...(occurrenceKey ? { occurrenceKey } : {}) } }),
  // Guest email sequence simulation (specs/emails/guest-email-sequence.md §4.3) — nothing sent, nothing written.
  getEmailSequenceSimulation: ({ from, to }) =>
    request(`/email-sequence/simulation?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  getPendingEmails:          () => request('/emails/pending'),
  acknowledgePendingEmail:   ({ templateId, reservationId, occurrenceKey }) =>
    request(`/emails/pending/${encodeURIComponent(templateId)}/${encodeURIComponent(reservationId)}/acknowledge${occurrenceKey ? `?occurrenceKey=${encodeURIComponent(occurrenceKey)}` : ''}`, { method: 'POST' }),
  // Mark a pending email as sent outside GuestFlow (specs/emails/mark-email-sent-manually.md).
  markEmailSent:             ({ templateId, reservationId, occurrenceKey }) =>
    request(`/emails/pending/${encodeURIComponent(templateId)}/${encodeURIComponent(reservationId)}/mark-sent${occurrenceKey ? `?occurrenceKey=${encodeURIComponent(occurrenceKey)}` : ''}`, { method: 'POST' }),
  // Manual email compose (specs/emails/manual-email-from-template.md)
  getEmailEligibleReservations: (q) =>
    request(`/emails/eligible-reservations${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  queueEmail: ({ templateId, reservationId, force }) =>
    request('/emails/queue', { method: 'POST', body: { templateId, reservationId, force: Boolean(force) } }),
  getEmailHistory: (params = {}) => {
    const filtered = Object.entries(params)
      .filter(([, v]) => v != null && v !== '')
      .reduce((acc, [k, v]) => { acc[k] = String(v); return acc; }, {});
    const qs = new URLSearchParams(filtered).toString();
    return request(`/emails/history${qs ? `?${qs}` : ''}`);
  },
  // The e-mail of a history row as the guest read it: HTML rebuilt by the server from the stored text.
  getHistoryEmailHtml: (id) => request(`/emails/history/${encodeURIComponent(id)}/html`),
  // specs/emails/outside-stay-email-log.md rule 9 — « Renvoyer » on an e-mail of no stay: the owner of its kind sends it again to the same address.
  resendHistoryEmail: (id) => request(`/emails/history/${encodeURIComponent(id)}/resend`, { method: 'POST', body: {} }),
};

export default api;
