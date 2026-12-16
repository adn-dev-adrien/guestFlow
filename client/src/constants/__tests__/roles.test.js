import {
  ADMIN, ACCOUNTANT, RECEPTION, ROLES, ROLE_LABELS, userHasRole, roleLabel,
  ROUTE_ROLES, canSeeRoute, canSeeAnyRoute, isReceptionOnly,
} from '../roles';
import { PLUGIN_IDS } from '../plugins';
import { visibleSettingsMenu } from '../settingsMenu';

describe('roles constants', () => {
  test('exports the frozen taxonomy', () => {
    expect(ADMIN).toBe('admin');
    expect(ACCOUNTANT).toBe('accountant');
    expect(RECEPTION).toBe('reception');
    expect([...ROLES]).toEqual(['admin', 'accountant', 'reception']);
    expect(() => ROLES.push('hacker')).toThrow();
  });

  test('roleLabel returns the French label, or echoes back unknown roles', () => {
    expect(roleLabel(ADMIN)).toBe('Admin');
    expect(roleLabel(ACCOUNTANT)).toBe('Comptable');
    expect(roleLabel(RECEPTION)).toBe('Accueil');
    expect(roleLabel('unknown-role')).toBe('unknown-role');
    expect(ROLE_LABELS[ADMIN]).toBe('Admin');
  });
});

describe('userHasRole', () => {
  // The default contract: post-M2 sessions carry `roles: string[]`.
  test('matches on the post-M2 roles array', () => {
    expect(userHasRole({ roles: ['admin'] }, ADMIN)).toBe(true);
    expect(userHasRole({ roles: ['accountant'] }, ADMIN)).toBe(false);
    expect(userHasRole({ roles: ['admin', 'accountant'] }, ACCOUNTANT)).toBe(true);
  });

  // Back-compat shim for in-flight legacy sessions that still carry `role: string`. Mirrors the
  // server-side shim in server/src/domains/settings/constants/roles.js. Documented so it's not silently regressed
  // when we eventually drop legacy support.
  test('falls back to the legacy `role` string when no roles array is present', () => {
    expect(userHasRole({ role: 'admin' }, ADMIN)).toBe(true);
    expect(userHasRole({ role: 'accountant' }, ADMIN)).toBe(false);
    expect(userHasRole({ role: 'accountant' }, ACCOUNTANT)).toBe(true);
  });

  // The post-M2 array always wins — even when both shapes are present, we never read the legacy
  // field. Protects against a malformed session re-grafting an old role onto a fresh user.
  test('post-M2 array takes precedence over a legacy `role` string', () => {
    const both = { roles: ['accountant'], role: 'admin' };
    expect(userHasRole(both, ADMIN)).toBe(false);
    expect(userHasRole(both, ACCOUNTANT)).toBe(true);
  });

  test('returns false for null / undefined / empty payloads', () => {
    expect(userHasRole(null, ADMIN)).toBe(false);
    expect(userHasRole(undefined, ADMIN)).toBe(false);
    expect(userHasRole({}, ADMIN)).toBe(false);
    expect(userHasRole({ roles: [] }, ADMIN)).toBe(false);
    expect(userHasRole({ role: '' }, ADMIN)).toBe(false);
  });
});

describe('ROUTE_ROLES + canSeeRoute', () => {
  // Server `enforceRoleAccess` is the authoritative gate; ROUTE_ROLES is the UI projection. Each
  // accountant-visible route MUST also be in the server's accountant allowlist
  // (see server/src/middleware/enforceRoleAccess.js). The test below pins the accountant scope so
  // any drift is caught here before it ships.

  // Every plugin active (the Solio configuration): the plugin gate has its own suite,
  // roles.plugins.test.js.
  const enabledPlugins = PLUGIN_IDS;
  // An admin of a managed instance, where « Accès du support » exists (specs/hosting/hosting-h2-account-security.md rule 17).
  const admin = { roles: ['admin'], enabledPlugins, supportAccessEnabled: true, pluginsManageable: true };
  const accountant = { roles: ['accountant'], enabledPlugins };
  const both = { roles: ['admin', 'accountant'], enabledPlugins, supportAccessEnabled: true, pluginsManageable: true };

  test('admin can see every registered route', () => {
    for (const path of Object.keys(ROUTE_ROLES)) {
      expect(canSeeRoute(admin, path)).toBe(true);
    }
  });

  // specs/accounting/accountant-accounting-export.md rule 22 — la barre latérale d'un comptable est minimale :
  // Comptabilité, son mot de passe, et se déconnecter. Tout le reste lui est fermé, et c'est cette
  // table — pas un `hidden` d'affichage — qui le décide.
  test('accountant sees ONLY /comptabilite, /comptabilite/plateformes, the compensations and /mon-compte', () => {
    // accounting-platform-commission-and-no-deposit.md §3.7 rule 20 — accountant gains
    // access to the dedicated per-platform commission config page; specs/plugins/plugins-phase-2-hosts.md
    // rule 21 — and reads the core « Indemnités d'annulation » page.
    const visible = Object.keys(ROUTE_ROLES).filter((p) => canSeeRoute(accountant, p));
    expect(visible.sort()).toEqual(['/comptabilite', '/comptabilite/plateformes', '/finance/indemnites', '/mon-compte']);
  });

  test('multi-role admin+accountant: admin scope (everything) wins', () => {
    for (const path of Object.keys(ROUTE_ROLES)) {
      expect(canSeeRoute(both, path)).toBe(true);
    }
  });

  test('reception sees ONLY /, /planning and /mon-compte (specs/sas/reception-role-checkin-only.md)', () => {
    const reception = { roles: ['reception'], enabledPlugins };
    const visible = Object.keys(ROUTE_ROLES).filter((p) => canSeeRoute(reception, p));
    expect(visible.sort()).toEqual(['/', '/mon-compte', '/planning']);
    // Never the finance / clients / settings surfaces.
    for (const path of ['/finance', '/clients', '/comptabilite', '/settings', '/devis', '/emails', '/calendar']) {
      expect(canSeeRoute(reception, path)).toBe(false);
    }
  });

  test('multi-role admin+reception: admin scope (everything) wins', () => {
    const adminReception = { roles: ['admin', 'reception'], enabledPlugins, supportAccessEnabled: true, pluginsManageable: true };
    for (const path of Object.keys(ROUTE_ROLES)) {
      expect(canSeeRoute(adminReception, path)).toBe(true);
    }
  });

  test('unknown route → false (deny by default)', () => {
    expect(canSeeRoute(admin, '/no-such-route')).toBe(false);
    expect(canSeeRoute(accountant, '/no-such-route')).toBe(false);
  });

  test('null user → false', () => {
    expect(canSeeRoute(null, '/mon-compte')).toBe(false);
  });
});

describe('canSeeAnyRoute', () => {
  const admin = { roles: ['admin'], enabledPlugins: PLUGIN_IDS };
  const accountant = { roles: ['accountant'], enabledPlugins: PLUGIN_IDS };

  test('returns true when at least one path is visible', () => {
    // Finance group: accountant reaches /comptabilite but not /finance.
    expect(canSeeAnyRoute(accountant, ['/finance', '/comptabilite'])).toBe(true);
  });

  test('returns false when no path is visible', () => {
    // Calendar group: accountant has no visible child → parent hides.
    expect(canSeeAnyRoute(accountant, ['/calendar', '/resource-planning'])).toBe(false);
  });

  test('admin sees the full group', () => {
    expect(canSeeAnyRoute(admin, ['/calendar', '/resource-planning'])).toBe(true);
  });
});

// reception-sas-lock-after-commit (spec never merged) §4.2 — mirror of the server predicate; every reception
// restriction (reduced home, inert fiche links, SAS re-edit lock) keys on it.
describe('isReceptionOnly', () => {
  test('reception alone (or with accountant) → true', () => {
    expect(isReceptionOnly({ roles: ['reception'] })).toBe(true);
    expect(isReceptionOnly({ roles: ['reception', 'accountant'] })).toBe(true);
  });

  test('admin always wins → false', () => {
    expect(isReceptionOnly({ roles: ['reception', 'admin'] })).toBe(false);
    expect(isReceptionOnly({ roles: ['admin'] })).toBe(false);
  });

  test('no reception role / no user → false', () => {
    expect(isReceptionOnly({ roles: ['accountant'] })).toBe(false);
    expect(isReceptionOnly({ roles: [] })).toBe(false);
    expect(isReceptionOnly(null)).toBe(false);
  });

  test('legacy single-role session shape still resolves', () => {
    expect(isReceptionOnly({ role: 'reception' })).toBe(true);
    expect(isReceptionOnly({ role: 'admin' })).toBe(false);
  });
});

// specs/hosting/hosting-h2-account-security.md rules 15 and 17 — Paramètres › Accès du support exists for an administrator of a managed
// instance only: the server says so in `/auth/me` (`supportAccessEnabled`).
describe('Accès du support', () => {
  const PATH = '/parametres/acces-support';

  test('rule 17 — hidden on an instance without a licence key', () => {
    expect(canSeeRoute({ roles: ['admin'], enabledPlugins: [], supportAccessEnabled: false }, PATH)).toBe(false);
    const menu = visibleSettingsMenu((p) => canSeeRoute({ roles: ['admin'], enabledPlugins: [] }, p));
    expect(menu.filter(Boolean).map((e) => e.path)).not.toContain(PATH);
  });

  test('rule 15 — listed for an administrator of a managed instance, never for another role', () => {
    expect(canSeeRoute({ roles: ['admin'], enabledPlugins: [], supportAccessEnabled: true }, PATH)).toBe(true);
    expect(canSeeRoute({ roles: ['accountant'], enabledPlugins: [], supportAccessEnabled: true }, PATH)).toBe(false);
    const menu = visibleSettingsMenu((p) => canSeeRoute({ roles: ['admin'], enabledPlugins: [], supportAccessEnabled: true }, p));
    expect(menu.filter(Boolean).map((e) => e.label)).toContain('Accès du support');
  });
});
