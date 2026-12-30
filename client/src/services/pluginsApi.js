import { request } from './http';

export const pluginsApi = {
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
  // Saisie Abritel plugin (specs/platforms/abritel-mail-intake.md §4.3).
  getAbritelIntakeForReservation: (reservationId) => request(`/abritel-intake/reservation/${reservationId}`),
  applyAbritelIntake: (intakeId) => request(`/abritel-intake/${intakeId}/apply`, { method: 'POST', body: {} }),
  dismissAbritelIntake: (intakeId) => request(`/abritel-intake/${intakeId}/dismiss`, { method: 'POST' }),
  getAbritelIntakeAlerts: () => request('/abritel-intake'),
  getAbritelIntakeMailbox: () => request('/abritel-intake/mailbox'),
  testAbritelIntakeMailbox: () => request('/abritel-intake/test-mailbox', { method: 'POST' }),
  runAbritelIntake: () => request('/abritel-intake/run', { method: 'POST' }),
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
  createAirbnbIntakeSecret: () => request('/airbnb-intake/secret', { method: 'POST' }),
  regenerateAirbnbIntakeSecret: () => request('/airbnb-intake/secret/regenerate', { method: 'POST' }),
  getAirbnbIntakeAlerts: () => request('/airbnb-intake'),
  getAirbnbIntakeMailbox: () => request('/airbnb-intake/mailbox'),
  testAirbnbIntakeMailbox: () => request('/airbnb-intake/test-mailbox', { method: 'POST' }),
  runAirbnbIntake: () => request('/airbnb-intake/run', { method: 'POST' }),
  getAirbnbScheduledMessages: () => request('/airbnb-intake/scheduled-messages'),
  markAirbnbMessageCopied: (propertyId, message, textHash) => request(`/airbnb-intake/scheduled-messages/${propertyId}/${message}/copied`, { method: 'POST', body: { textHash } }),
  // Google Vacation Rentals plugin (specs/site/google-vacation-rentals-feed.md §4.3).
  getGoogleVrStatus: () => request('/google-vacation-rentals/status'),
  pushGoogleVr: ({ propertyId, full } = {}) => request('/google-vacation-rentals/push', { method: 'POST', body: { propertyId, full: Boolean(full) } }),
  checkGoogleVr: ({ propertyId, samples } = {}) => request('/google-vacation-rentals/check', { method: 'POST', body: { propertyId, samples }, readOnly: true }),
  getGoogleVrLog: (limit = 20) => request(`/google-vacation-rentals/log?limit=${limit}`),
  testMollieConnection: (token) => request('/plugins/online-payment/mollie/test', { method: 'POST', body: token ? { token } : {} }),
  getPluginSettings: (id) => request(`/plugins/${encodeURIComponent(id)}/settings`),
  savePluginSettings: (id, payload) => request(`/plugins/${encodeURIComponent(id)}/settings`, { method: 'PUT', body: payload }),
  // School holidays — getSchoolHolidays now returns { periods, syncState }.
  getSchoolHolidays: () => request('/school-holidays'),
  createSchoolHoliday: (data) => request('/school-holidays', { method: 'POST', body: data }),
  updateSchoolHoliday: (id, data) => request(`/school-holidays/${id}`, { method: 'PUT', body: data }),
  deleteSchoolHoliday: (id) => request(`/school-holidays/${id}`, { method: 'DELETE' }),
  unlockSchoolHoliday: (id) => request(`/school-holidays/${id}/unlock`, { method: 'PUT' }),
  syncSchoolHolidays: () => request('/school-holidays/sync', { method: 'POST' }),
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
  // Google Calendar sync (specs/settings/google-calendar-oauth-rework.md §4.3). The OAuth authorize
  // redirect is a full-page navigation (window.location), not an XHR — no helper for it.
  getGoogleCalendarStatus: () => request('/google-calendar/status'),
  getGoogleCalendars: () => request('/google-calendar/calendars'),
  setGoogleCalendar: (calendarId) => request('/google-calendar/calendar', { method: 'PUT', body: { calendarId } }),
  disconnectGoogleCalendar: () => request('/google-calendar/oauth/disconnect', { method: 'POST' }),
  googleCalendarSyncNow: () => request('/google-calendar/sync-now', { method: 'POST' }),
  testGoogleCalendarConnection: () => request('/google-calendar/test-connection', { method: 'POST' }),
  // Neat cancellation-insurance integration (specs/plugins/neat-cancellation-insurance-subscription.md §4.3).
  getNeatSettings: () => request('/neat/settings'),
  updateNeatSettings: (payload) => request('/neat/settings', { method: 'PUT', body: payload }),
  testNeatConnection: () => request('/neat/test-connection', { method: 'POST' }),
  getNeatDiscovery: (salesChannelId) => request(`/neat/discovery${salesChannelId ? `?salesChannelId=${encodeURIComponent(salesChannelId)}` : ''}`),
  updateNeatSelection: (payload) => request('/neat/selection', { method: 'PUT', body: payload }),
  updateNeatMapping: (mapping) => request('/neat/mapping', { method: 'PUT', body: { mapping } }),
  retryNeatSubscription: (reservationId) => request(`/neat/reservations/${reservationId}/retry`, { method: 'POST' }),
  voidNeatSubscription: (reservationId) => request(`/neat/reservations/${reservationId}/void`, { method: 'POST' }),
  // Meetch cancellation insurance (specs/plugins/meetch-cancellation-insurance.md §4.4).
  getMeetchSettings: () => request('/meetch/settings'),
  updateMeetchSettings: (payload) => request('/meetch/settings', { method: 'PUT', body: payload }),
  testMeetchConnection: (payload) => request('/meetch/test-connection', { method: 'POST', body: payload || {} }),
  selectMeetchProduct: (productId) => request('/meetch/product', { method: 'PUT', body: { productId } }),
  retryMeetchSubscription: (reservationId) => request(`/meetch/reservations/${reservationId}/retry`, { method: 'POST' }),
  sendMeetchRefundableAmount: (reservationId) => request(`/meetch/reservations/${reservationId}/refundable-amount`, { method: 'POST' }),
  cancelMeetchSubscription: (reservationId) => request(`/meetch/reservations/${reservationId}/cancel`, { method: 'POST' }),
};
