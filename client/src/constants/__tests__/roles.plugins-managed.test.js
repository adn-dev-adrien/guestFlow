// specs/plugins/plugin-operator-provisioning.md rule 3 (amended 2026-12-19 by plugins-list-detail.md rule 15) — on an operator-managed space the list and the plugin pages
// exist; only « Ajouter un plugin » does not. The server says so in `/auth/me` (`pluginsManageable`).
import { describe, expect, test } from 'vitest';
import { canSeeRoute } from '../roles';
import { visibleSettingsGroups, visibleSettingsMenu } from '../settingsMenu';
import { settingsKeywordsOf } from '../settingsKeywords';

const PATH = '/parametres/plugins';
const admin = (pluginsManageable) => ({ roles: ['admin'], enabledPlugins: [], pluginsManageable });

describe('Paramètres › Plugins on an operator-managed space', () => {
  test('rule 15 — the list and the plugin pages are reachable, only « Ajouter » is refused', () => {
    expect(canSeeRoute(admin(false), PATH)).toBe(true);
    expect(canSeeRoute(admin(false), `${PATH}/ajouter`)).toBe(false);
    expect(canSeeRoute(admin(true), `${PATH}/ajouter`)).toBe(true);
  });

  test('rule 15 — the menu keeps its Plugins entry and the search words', () => {
    const managed = visibleSettingsMenu((p) => canSeeRoute(admin(false), p)).filter(Boolean);
    expect(managed.map((e) => e.path)).toContain(PATH);
    const words = visibleSettingsGroups((p) => canSeeRoute(admin(false), p)).flatMap((g) => g.entries).flatMap((e) => settingsKeywordsOf(e));
    ['Plugin', 'Extension', 'Module'].forEach((w) => expect(words).toContain(w));
  });
});
