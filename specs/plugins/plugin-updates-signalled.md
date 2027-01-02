# Updates — one place for GuestFlow, the plugins and the site connector

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `inte/plugin-repositories` |
| **Created** | 2026-12-29 |
| **Author** | Adrien |
| **Related PR** | |
| **Summary for review** | [`docs/specs/2026-12-29-plugin-updates-signalled.html`](../../docs/specs/2026-12-29-plugin-updates-signalled.html) |
| **Builds on** | [`plugin-repositories.md`](plugin-repositories.md), [`plugins-phase-4-registry.md`](plugins-phase-4-registry.md) rules 9, 13, 16, 20, 22, [`plugins-list-detail.md`](plugins-list-detail.md), [`self-update-and-releases.md`](../hosting/self-update-and-releases.md) §6.1, §6.5 |

---

## 1. Context

A plugin can now be published without a GuestFlow release (`plugin-repositories.md`). The instance reads the registry at boot and
every 6 hours, but only the Plugins page says that an update exists: the owner would have to open it to find out. A GuestFlow
update is announced on the home and in the top bar.

The owner asked (2026-12-29) for plugin updates to be signalled like GuestFlow's, and for Sowel's plugin screens to be the model.
In Sowel (`ui/src/components/layout/UpdatesSheet.tsx`, `ui/src/pages/PluginsPage.tsx`): one pill counts every update, core
included; it opens a panel with one line per component (installed version → new version, notes, « Mettre à jour »); each installed
plugin is a tile that carries its version and its update button.

## 2. Goal

The owner learns of any update without looking for it, sees which version replaces which, and installs it in one click from where
it is announced.

## 3. Functional rules

### 3.A Signalling

1. **One pill in the top bar** counts every update on offer: GuestFlow (0 or 1), each plugin that can be updated, the site
   connector (0 or 1). It replaces the GuestFlow-only pill. Administrator only; absent at 0 and while an update runs. A plugin
   whose update is refused (GuestFlow too old, missing requirement), that is incompatible as installed or out of plan is not
   counted, as in the existing banner.
   On a managed space the plugins are not counted: the administrator does not manage them there.
2. **The pill opens the « Mises à jour » panel**: one line per component, GuestFlow first, then the plugins by name, then the
   site connector. A line shows the name, « 1.8.0 → 1.8.1 », « Nouveautés » (unfolds the notes in place) and its action.
3. **Actions of the panel.** GuestFlow: « Voir et installer » opens its existing dialog. Plugin: « Mettre à jour ». Two plugins
   or more: « Mettre à jour les plugins » below the lines, one restart for all. Site connector: « Ouvrir WordPress », because
   WordPress installs it. One action at a time: the others are disabled while one runs. A refusal is said on its line.
4. **A home card**, « 2 mises à jour de plugins », names them in its detail (« Saisie Airbnb 1.8.1 · Linge et blanchisserie 1.6.1 »)
   with « Voir » (opens the panel) and « Plus tard ». GuestFlow's own card is unchanged.
5. **« Plus tard »** hides the card for exactly the versions it named; a new version of any plugin brings it back. The pill
   ignores it, as for GuestFlow.
6. **The « Plugins » entry of the settings** carries the number of plugin updates.
7. The count, the lines, their order and their words come from the server.

### 3.B The Plugins page

8. **Each installed plugin is a tile**: icon, name, version, state (« À configurer », « Désactivé », « Erreur », or nothing) and, when
   an update exists, « 1.8.1 » in a chip and the button « Mettre à jour ». The version is always shown, and an update no longer
   competes with the state for one place.
9. **The page is the list of tiles**, grouped by the four themes, with the search and « À configurer (n) ». A tile opens the page
   of its plugin, with a back arrow, at every width. This replaces rule 1 of `plugins-list-detail.md` (list and detail side by side from 1200 px).
10. **« Mettre à jour » acts at once**, from a tile, the panel or the plugin's page; « Nouveautés » beside it shows the notes first.
    The restart screen of phase 4 rule 13 follows, then the page comes back where it was with « Saisie Airbnb mis à jour en 1.8.1 ».
    An unsaved draft in the page asks before the restart.
11. **« Tout mettre à jour »** stays above the tiles from the first update on: with every theme on the page, the tile that
    offers it may be far below.
    > **2027-01-02 (owner):** it used to wait for two updates; with one, the owner looked for it at the top and found nothing.
12. On a phone a tile keeps icon, name, version and state on the first line and the button full width under it, 44 px high.

### 3.C The site connector

13. GuestFlow keeps the connector version the site sends with each call (`X-GuestFlow-Plugin`), written only when it changes. The
    connector is counted and listed when that version is older than the published one, and never when no site has called.
14. « Ouvrir WordPress » goes to `<site address>/wp-admin/plugins.php`; without a site address the line says « À installer depuis
    WordPress › Extensions ».

**Edge cases:**
- Registry unreachable → plugins count 0, no error in the top bar; the Plugins page says it, as today.
- The same plugin updated from another tab → the server refuses a version already installed; the line leaves on the next read.
- A plugin update that fails to start → its tile says « Erreur » and the message after the restart says it too; the return to the
  previous version stays the owner's (« Revenir à la version … » in its menu).

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| plugin host | `server/src/plugins/hostSupport/pluginsController.js` | T | `update.installable` on each view, no « Mise à jour » state |
| settings | `server/src/domains/settings/controllers/systemController.js` | T | Answers the lines of the three kinds in one read |
| settings | `server/src/domains/settings/models/updateStateModel.js` | T | Postponed plugin versions, connector version seen |
| settings | `server/src/domains/settings/routes/system.js` | T | `/api/system/updates` and its dismissal |
| settings | `server/src/domains/settings/utils/connectorVisitorContext.js` | C | Keeps the version the connector sends |
| plugin host | `server/src/plugins/sdk/index.js` | T | `middleware.visitorContext` is that wrapper |
| dashboard | `server/src/domains/dashboard/utils/dashboardAttention.js`, `server/src/domains/dashboard/routes/dashboard.js` | T | Subject `plugin-updates` |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| components | `client/src/components/AppVersionBadge.jsx` | T | The pill counts everything and opens the panel |
| components | `client/src/components/UpdatesPanel.jsx` | C | The lines and their actions, on `SidePanel` |
| components | `client/src/components/UpdateActions.jsx` | C | « Nouveautés » unfolding in place beside the button, shared by the panel, the tiles and the plugin page |
| components | `client/src/components/PluginUpdatesAlert.jsx`, `client/src/components/PluginUpdatesCount.jsx` | C | The home card, on `AttentionCard`; the number on the « Plugins » entry |
| components | `client/src/components/SidePanel.jsx`, `client/src/App.jsx`, `client/src/pages/settings/SettingsHomePage.jsx` | T | A `footer` of its own for the panel; the number on the « Plugins » entry |
| components | `client/src/components/attentionSubjects.js` | T | Registers the card |
| components | `client/src/components/PluginList.jsx` | T | Tiles with version and button |
| components | `client/src/components/PluginDetail.jsx` | T | « Mettre à jour » and « Nouveautés » in place of the chip |
| hooks | `client/src/hooks/usePluginUpdate.jsx` | C | Update, restart wait and draft question, taken out of the page so the panel shares it |
| hooks | `client/src/hooks/useUpdates.js`, `client/src/hooks/useUpdatedToast.js` | C | The payload of §4.3; the toast after the restart, checked against the version the server runs |
| pages | `client/src/pages/PluginsPage.jsx` | T | Tiles at every width, one plugin per page |

### 4.3 API contract

Both routes are for the administrator, like every `/api/system/*` route.

| Method | Endpoint | Response |
|---|---|---|
| GET | `/api/system/updates` | The payload below |
| POST | `/api/system/updates/dismiss` | Body `{ versions: { <plugin id>: <version> } }` → the same payload |

```
{
  count: 3,                       // rule 1; 0 while a GuestFlow update runs
  title: '3 mises à jour',        // words of the pill and of its label
  pluginCount: 2,                 // rule 6
  canUpdateAll: true,             // two plugins or more
  items: [                        // rule 2 order
    { kind: 'core',      id: 'guestflow',     name: 'GuestFlow',          from: '4.42.0', to: '4.43.0', notes: [], url: null, hint: null },
    { kind: 'plugin',    id: 'airbnb-intake', name: 'Saisie Airbnb',      from: '1.8.0',  to: '1.8.1',  notes: [{ version, lines }], url: null, hint: null },
    { kind: 'connector', id: 'wordpress',     name: 'Connecteur du site', from: '1.44.0', to: '1.45.0', notes: [{ version, lines }], url: 'https://…/wp-admin/plugins.php', hint: null },
  ],
}
```

`notes` has the shape of a plugin's `update.changelog`; GuestFlow's stay in its own dialog, so its list is empty. `url` is null and `hint`
says rule 14's words when no site address is known. The home subject `plugin-updates` carries `versions` (`{ <plugin id>: <version> }`), the body of « Plus tard ».
The published connector version is `readState().latestPlugin`, which answers the newest of its sources
(`specs/site/wordpress-connector-repository.md` rule 3).

A plugin view (`GET /api/plugins`) carries `update.installable`: the update is neither refused nor out of plan (rule 1).

« Plus tard » answers `400` on anything but a non-empty object of known plugin ids to versions, `403` on a managed space. A plugin is
« postponed » when the version it offers is the one kept for it.

Existing `POST /api/plugins/:id/update` and « update all » are unchanged.

Client notes (2026-12-30): the notes of an update unfold in place everywhere, as in the mock-up, so the former update dialog
is gone. An unsaved draft is detected as the browser detects it (the page's `beforeunload` warning). `update.installable`
of `GET /api/plugins` decides whether « Mettre à jour » is drawn; « Tout mettre à jour » shows when the status carries a
banner (one update or more).

## 5. Data model

No schema change: two fields of the update state file.

## 6. UI / UX

Interactive mock-up: `docs/specs/2026-12-29-plugin-updates-signalled.html`. `DESIGN.md` applies: fir for the action, soft info chip
for the new version (Sowel uses red, kept here for errors), at most one filled button per area: in a tile « Mettre à jour » is
outlined, in the panel only the last action is filled.

- **Phone:** the panel is full screen; the tiles follow rule 12; the pill keeps icon and number.
- **Motion:** the panel slides as `SidePanel` does; none with `prefers-reduced-motion`.

## 7. Test plan

- Server: count and lines (core only, plugins only, connector, refused, out of plan, managed space), postponed versions and their
  return, connector version recorded once and compared.
- Client: pill (0, 1, n, non-administrator), panel (one action at a time, refusal on its line, update all), card, tiles
  (version always shown, state and update together), draft kept before a restart.
- E2E: `e2e/prod/plugin-packages.spec.js` updates a plugin from the panel, then from its tile.
- Manual: 390, 900 and 1280 px, long plugin names, 0 and 23 updates.

## 8. Out of scope

- Automatic updates; push or e-mail notices; updating WordPress from GuestFlow.
- Turning a plugin off from its tile, as Sowel does: it stays on the plugin's page, where its consequences are said.

## 9. Open questions

None. Resolved on 2026-12-29 by the owner, all as recommended: tiles at every width (rule 9); « Mettre à jour » acts at once
(rule 10); one pill for everything (rule 1); the site connector is in the panel (rules 13–14).
