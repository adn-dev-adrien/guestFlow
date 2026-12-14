/**
 * Role-based access guard for `/api/*` — runs after `requireAuth`.
 *
 * Multi-role aware (specs/hosting/admin-account-management.md): a user holds an array `roles` (loaded from
 * the `user_roles` join table by `requireAuth`). `admin` short-circuits the check.
 *
 * - **Admin** → unrestricted (default).
 * - **Accountant** → may read the cancellation compensations (core) and call the self routes
 *   (`/auth/me`, `/auth/logout`, `/auth/change-password`, `/users/me`); the journal, the CSV and the
 *   account plan are the `accounting-export` plugin's entries, granted only while it is live
 *   (specs/plugins/plugins-phase-2-hosts.md rule 3). Anything else → **403 FORBIDDEN_ROLE**.
 * - **Reception** (specs/sas/reception-role-checkin-only.md) → may only reach the operational surface
 *   needed to run the on-site check-in / check-out: the finance-stripped reservation reads, the SAS
 *   read + commits, the check-in/out status toggle, the property list, and the Planning housekeeping
 *   reads + their done/skip writes. Anything else → **403 FORBIDDEN_ROLE**. Never any finance
 *   endpoint (the reservation payloads themselves are stripped in the controller).
 * - Combined roles → the union of each held role's allowlist (admin wins outright).
 *
 * Fail-closed: a user with no known role is rejected.
 */

const { ADMIN, ACCOUNTANT, RECEPTION, userHasRole } = require('../domains/settings/constants/roles');

// Endpoints any authenticated user may hit regardless of role (self-management + read-only health).
const SELF_ENDPOINTS = new Set([
  '/auth/me',
  '/auth/logout',
  '/auth/change-password',
  '/users/me',
  '/users/me/email-status',
  '/version',
  // The server's date (specs/design-system/ds-sweep-planning.md rule 28): every home page starts from it.
  '/today',
]);

// specs/payments/cancellation-compensation.md §6.3 — the accountant reads the compensations, on the core page
// « Indemnités d'annulation » (specs/plugins/plugins-phase-2-hosts.md rule 21). Every write stays admin-only.
const ACCOUNTANT_MATCHERS = [
  { method: 'GET', re: /^\/accounting\/cancellation-compensations$/ },
  // specs/payments/mollie-rolling-reserve-and-incoming-payments.md §4.3 — the accountant reads what the bank is about to receive.
  { method: 'GET', re: /^\/finance\/incoming$/ },
  // specs/accounting/vat-optional-mode.md §4.3 — the VAT regime in force is read-only for the accountant.
  { method: 'GET', re: /^\/settings\/vat-regime$/ },
  // Platform badge colours and names (non-sensitive display config, same entry as the reception role): the shell loads them for every role.
  { method: 'GET', re: /^\/properties\/platform-colors$/ },
];

// specs/sas/reception-role-checkin-only.md §3.6 rule 11 — the exact method+path allowlist for the
// reception role. Anchored regexes so `:id` params match but sibling paths (`/history`, `/search`,
// reservation create/update/delete, resource-booking CRUD) do NOT. A drift test pins this set.
const RECEPTION_MATCHERS = [
  // Reservations — finance-stripped reads (the controller applies the reception view).
  { method: 'GET', re: /^\/reservations$/ },
  { method: 'GET', re: /^\/reservations\/\d+$/ },
  // The calendar read shared by the Dashboard and the Calendrier page (same finance-free shaping).
  { method: 'GET', re: /^\/calendar$/ },
  // Its stamp check (rule 37 of calendar-property-parity): the same data, hashed.
  { method: 'GET', re: /^\/calendar\/stamps$/ },
  // Check-in / check-out status toggles only — the controller ignores any financial field in the
  // same payload for a reception-only requester (rule 10).
  { method: 'PATCH', re: /^\/reservations\/\d+\/payment$/ },
  // Property list — pricing-stripped (the controller applies the reception view).
  { method: 'GET', re: /^\/properties$/ },
  // Platform badge colours (non-sensitive display config used by the Planning cards + AppShell).
  { method: 'GET', re: /^\/properties\/platform-colors$/ },
  // Planning housekeeping reads + the two "done" toggles.
  { method: 'GET', re: /^\/planning\// },
  { method: 'POST', re: /^\/planning\/option-cards\/done$/ },
];

// Plugin modules add their own reception entries (specs/plugins/plugins-phase-1-sdk.md rule 5). An inactive
// plugin contributes none (specs/plugins/plugins-phase-2-hosts.md rule 33): its routes answer 403 FORBIDDEN_ROLE.
function isReceptionAllowed(method, path) {
  const pluginMatchers = require('../plugins/loader').roleMatchers('reception');
  return [...RECEPTION_MATCHERS, ...pluginMatchers].some((m) => m.method === method && m.re.test(path));
}

// specs/plugins/plugins-phase-2-hosts.md rule 3 — the core entries, plus those of the accounting export. While
// the plugin is inactive it contributes none: its routes answer 403 FORBIDDEN_ROLE (rule 33).
function isAccountantAllowed(method, path) {
  const pluginMatchers = require('../plugins/loader').roleMatchers('accountant');
  return [...ACCOUNTANT_MATCHERS, ...pluginMatchers].some((m) => m.method === method && m.re.test(path));
}

function isSelfPath(path) {
  return SELF_ENDPOINTS.has(path);
}

function enforceRoleAccess(req, res, next) {
  if (userHasRole(req.user, ADMIN)) return next();

  // Each held role's allowlist is evaluated; a combined account gets the union. Every branch only
  // grants (calls next) — none rejects — so the final fail-closed 403 fires when no branch matched.
  if (userHasRole(req.user, ACCOUNTANT)) {
    if (isSelfPath(req.path)) return next();
    if (isAccountantAllowed(req.method, req.path)) return next();
  }

  if (userHasRole(req.user, RECEPTION)) {
    if (isSelfPath(req.path)) return next();
    if (isReceptionAllowed(req.method, req.path)) return next();
  }

  // No known role, or a known role hitting a path outside its allowlist → fail-closed.
  return res.status(403).json({ error: 'FORBIDDEN_ROLE' });
}

module.exports = enforceRoleAccess;
module.exports.__test = {
  isSelfPath, isAccountantAllowed, isReceptionAllowed,
  SELF_ENDPOINTS, ACCOUNTANT_MATCHERS, RECEPTION_MATCHERS,
};
