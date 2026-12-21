// Client-side mirror of server/src/domains/settings/constants/roles.js. The server is the single source of truth
// (a server unit test snapshots ROLES + ROLE_LABELS to catch drift); this file is the read-only
// projection used by the UI (sidebar gating, role multi-select, status chips).

import { isRouteEnabled, MODULE_ROUTE_ROLES } from './plugins';
import liveRecord from '../utils/liveRecord';

export const ADMIN = 'admin';
export const ACCOUNTANT = 'accountant';
// specs/sas/reception-role-checkin-only.md — on-site check-in/out staff, no financial access.
export const RECEPTION = 'reception';

export const ROLES = Object.freeze([ADMIN, ACCOUNTANT, RECEPTION]);

export const ROLE_LABELS = Object.freeze({
  [ADMIN]: 'Admin',
  [ACCOUNTANT]: 'Comptable',
  [RECEPTION]: 'Accueil',
});

export function userHasRole(user, role) {
  if (!user) return false;
  if (Array.isArray(user.roles)) return user.roles.includes(role);
  // Back-compat shim for in-flight sessions persisted before M2 deployed the multi-role shape.
  // Mirrors the server-side userHasRole; can be removed once every session has cycled
  // (re-login or session-cookie expiry).
  if (typeof user.role === 'string' && user.role) return user.role === role;
  return false;
}

// Mirror of the server helper (server/src/domains/settings/constants/roles.js). Every reception restriction — the
// reduced home page, the inert client/reservation links, the SAS re-edit lock — keys on the same
// predicate: holds `reception` and NOT `admin` (a combined account is a full admin).
export function isReceptionOnly(user) {
  return userHasRole(user, RECEPTION) && !userHasRole(user, ADMIN);
}

// Per-route role allowlist used by the sidebar to filter items without forking the render path.
// Single source of truth so every "is X visible to Y?" decision answers consistently. New routes
// MUST be registered here (defaults to "hidden for everyone").
//
// Server-side `enforceRoleAccess` middleware enforces the same rules at the API boundary; this map
// only controls UI visibility. A user that hits a hidden route directly via URL still gets the
// server's 403 (and the client-side AccountantConfinement guard sends them home).
const CORE_ROUTE_ROLES = Object.freeze({
  // specs/sas/reception-role-checkin-only.md — the reception role sees only the finance-free home
  // (arrivals/departures), the Planning (+ SAS), and « Mon compte ».
  '/':                       [ADMIN, RECEPTION],
  '/planning':               [ADMIN, RECEPTION],
  '/reservations/upcoming':  [ADMIN],
  '/finance':                [ADMIN],
  '/finance/tourist-tax':    [ADMIN],
  '/finance/canaux':         [ADMIN],
  // specs/plugins/plugins-phase-2-hosts.md rule 21 — core; read-only for the accountant. Comptabilité and
  // Plan comptable are pages of the accounting-export module (MODULE_ROUTE_ROLES below).
  '/finance/indemnites':     [ADMIN, ACCOUNTANT],
  '/devis':                  [ADMIN],
  // specs/emails/email-automation.md — admin-only Emails page + history.
  '/emails':                 [ADMIN],
  '/emails/historique':      [ADMIN],
  '/settings':               [ADMIN],
  '/properties':             [ADMIN],
  '/options':                [ADMIN],
  '/resources':              [ADMIN],
  '/clients':                [ADMIN],
  '/establishment-closures': [ADMIN],
  // Combined menu pages (tabs over the standalone pages above).
  '/parametres/options-ressources':  [ADMIN],
  '/parametres/vacances-fermetures': [ADMIN],
  // specs/reservations/terms-acceptance-record.md — the CGV the site shows and the guests accept.
  '/parametres/conditions-generales': [ADMIN],
  // specs/settings/settings-rationalization.md rule 2 — the pages split out of the former « Générale ».
  '/settings/etablissement': [ADMIN],
  '/settings/plateformes':   [ADMIN],
  '/settings/tva-exercice':  [ADMIN],
  '/settings/emails':        [ADMIN],
  '/settings/systeme':       [ADMIN],
  '/settings/utilisateurs':  [ADMIN],
  // specs/plugins/plugins-phase-0-foundation.md rule 21, plugins-list-detail.md rules 15, 19 — the Plugins page, and « Ajouter un plugin ».
  '/parametres/plugins':     [ADMIN],
  '/parametres/plugins/ajouter': [ADMIN],
  // specs/hosting/hosting-h2-account-security.md rules 15, 17 — on a managed instance only (ROUTE_CONDITIONS).
  '/parametres/acces-support': [ADMIN],
  // Rule 6 — « Mon compte » (my information, my password) for every role.
  '/mon-compte':             [ADMIN, ACCOUNTANT, RECEPTION],
});

// Pages of plugin modules, with the roles each declares (specs/plugins/plugins-phase-1-sdk.md rule 15) —
// read live, since a production build loads the modules after this file
// (specs/plugins/plugins-phase-4-registry.md rule 18).
export const ROUTE_ROLES = liveRecord(() => ({ ...CORE_ROUTE_ROLES, ...MODULE_ROUTE_ROLES }), () => Object.keys(MODULE_ROUTE_ROLES).length);

// A page also needs its plugin active (specs/plugins/plugins-phase-0-foundation.md rule 16): the sidebar, the
// settings submenu and the route guard all go through this one predicate.
// Routes that also need something of the instance, as the server says in `/auth/me`.
const ROUTE_CONDITIONS = Object.freeze({
  '/parametres/acces-support': (user) => Boolean(user && user.supportAccessEnabled),
  // specs/plugins/plugin-operator-provisioning.md rule 3 (amended 2026-12-19) — « Ajouter un plugin » exists only where the administrator
  // manages the plugins; the list and the plugin pages stay everywhere.
  '/parametres/plugins/ajouter': (user) => Boolean(user && user.pluginsManageable),
});

export function canSeeRoute(user, path) {
  const allowed = ROUTE_ROLES[path];
  if (!allowed) return false;
  if (ROUTE_CONDITIONS[path] && !ROUTE_CONDITIONS[path](user)) return false;
  return allowed.some((role) => userHasRole(user, role)) && isRouteEnabled(user, path);
}

// `paths` is the set of children a parent submenu wraps. The parent is visible iff at least one
// child is visible (so a role that reaches one child of a submenu keeps the parent even when the
// admin-only children are filtered out).
export function canSeeAnyRoute(user, paths) {
  return paths.some((path) => canSeeRoute(user, path));
}
