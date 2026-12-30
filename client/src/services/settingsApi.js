import { request } from './http';

export const settingsApi = {
  // Système et mises à jour (specs/hosting/self-update-and-releases.md §4.3). Admin-only server-side; the
  // client gates on the role before calling so a non-admin never sees a 403 in the console.
  getSystemVersion: () => request('/system/version'),
  // The running process's start time: the Plugins page waits for it to change after a restart.
  getRuntimeVersion: () => request('/version'),
  checkSystemVersion: () => request('/system/version/check', { method: 'POST' }),
  getUpdateStatus: () => request('/system/update/status'),
  startUpdate: (targetVersion) => request('/system/update/start', { method: 'POST', body: { targetVersion } }),
  dismissUpdate: (version) => request('/system/update/dismiss', { method: 'POST', body: { version } }),
  // Every update on offer: GuestFlow, plugins, site connector (specs/plugins/plugin-updates-signalled.md §4.3).
  getUpdates: () => request('/system/updates'),
  dismissUpdates: (versions) => request('/system/updates/dismiss', { method: 'POST', body: { versions } }),
  acknowledgeUpdateFailure: () => request('/system/update/acknowledge', { method: 'POST' }),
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
  changePassword: (currentPassword, newPassword) =>
    request('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } }),
  // specs/sas/outside-booking-sas.md rules 36-37 — the « Options proposées » lists and the articles that can join them.
  getSuggestedArticlesSettings: () => request('/settings/suggested-articles'),
  saveSuggestedArticles: (kind, id, articleRefs) => request(`/settings/suggested-articles/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, { method: 'PUT', body: { articleRefs } }),
  // `context` ('<kind>:<id>') makes the server take the customer from the kind; `all` adds the articles that kind cannot sell, greyed with their reason (site-outside-resource-booking rule 36).
  getSuggestedArticlesCatalogue: ({
    customerContext = 'external', q = '', context = null, all = false,
  } = {}) => request(`/suggested-articles/catalogue?${new URLSearchParams({
    customerContext, q, ...(context ? { context } : {}), ...(all ? { all: '1' } : {}),
  })}`),
  // The connector's state (§3.6 rule 29) — no secret value — and the dashboard alert (§3.3).
  getGateConnector: () => request('/settings/gate-connector'),
  // Admin-only: guestFlow's address + both secrets, for the Sowel plugin's settings (§3.6 rule 29b).
  getGateConnectorSecrets: () => request('/settings/gate-connector/secrets'),
  // Admin-only: the address and the key the WordPress plugin is given (specs/plugins/plugins-phase-2-hosts.md
  // rules 30-31).
  getWebsiteConnection: () => request('/settings/website-connection'),
  regenerateWebsiteKey: () => request('/settings/website-connection/regenerate', { method: 'POST' }),
  // specs/accounting/vat-optional-mode.md §4.3 — the VAT regime, its switch and the undo of an unused one.
  getVatRegime: () => request('/settings/vat-regime'),
  previewVatSwitch: (input) => request('/settings/vat-regime/preview', { method: 'POST', body: input }),
  switchVatRegime: (input) => request('/settings/vat-regime/switch', { method: 'POST', body: input }),
  deleteVatPeriod: (id) => request(`/settings/vat-regime/periods/${id}`, { method: 'DELETE' }),
  getSettings: () => request('/settings'),
  // specs/settings/settings-rationalization.md rule 25 — one line of state per Paramètres page.
  getSettingsSummary: () => request('/settings/summary'),
  updateSettings: (payload) => request('/settings', { method: 'PUT', body: payload }),
  uploadCompanyLogo: (formData) => request('/settings/logo', { method: 'POST', body: formData }),
  deleteCompanyLogo: () => request('/settings/logo', { method: 'DELETE' }),
  uploadCompanyLogoDark: (formData) => request('/settings/logo-dark', { method: 'POST', body: formData }),
  deleteCompanyLogoDark: () => request('/settings/logo-dark', { method: 'DELETE' }),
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
  // Priced linen items + repair amounts (« Tarifs facturables » — specs/options/extinguisher-seal-and-repair-amounts.md).
  getLinenItems: () => request('/settings/linen-items'),
  updateLinenItems: (items) => request('/settings/linen-items', { method: 'PUT', body: items }),
  getRepairAmounts: () => request('/settings/repair-amounts'),
  updateRepairAmounts: (items) => request('/settings/repair-amounts', { method: 'PUT', body: items }),
  createUser: (payload) => request('/users', { method: 'POST', body: payload }),
  updateUser: (id, payload) => request(`/users/${id}`, { method: 'PUT', body: payload }),
  resetUserPassword: (id) => request(`/users/${id}/reset-password`, { method: 'POST' }),
  deleteUser: (id, { hard = false } = {}) => request(`/users/${id}${hard ? '?hard=1' : ''}`, { method: 'DELETE' }),
  // SMTP test (specs/hosting/admin-account-management.md M3) — sends "E-mail de test GuestFlow" to the
  // current admin so they can verify the SMTP block before inviting anyone.
  sendSmtpTest: () => request('/settings/smtp-test', { method: 'POST' }),
  // specs/settings/settings-rationalization.md rule 28 — the server found from the sending address.
  detectSmtp: (address) => request('/settings/smtp-detect', { method: 'POST', body: { address }, readOnly: true }),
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
};
