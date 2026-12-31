# Design system — one tab pattern for the whole app

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/ds-tabs` |
| **Created** | 2026-09-23 |
| **Author** | Adrien |
| **Related PR** | https://github.com/adn-dev-adrien/guestFlow/pull/577 |

> **Reviewed 2026-11-26 (spec reorganization).** §4 file map: `PricedItemsPage` and `BillableAmountsPage` no longer exist (the billable amounts are the SAS plugin tab `client/src/plugins/sas/BillableAmountsTab.jsx`, rendered inside the settings page that uses `PageTabs`); the 12 rules and `components/PageTabs.jsx` stand.

---

## 1. Context

Tabs are drawn by hand in seven places, and no two look alike. The audit of 2026-09-23 (maquette:
`docs/specs/2026-09-23-tabs-design-unification.html`) found four distinct renderings:

| Screen | Where the tabs sit | Deviation |
|---|---|---|
| `PropertyDetail` (6 tabs) | A detached strip **under** the bar, on the paper background | Left-aligned, full-width divider, `mb: 2`, **not sticky** — the tabs scroll away |
| `OptionsResourcesPage`, `SeasonsClosuresPage`, `ClientsPage` | **Inside** the white sticky bar, centred (`center` slot) | `minHeight: 40` |
| `EmailHistoryPage` | Inside the filter card, `variant="fullWidth"`, `maxWidth: 420` | `minHeight: 44`, stretched tabs |
| `FinancePage` (×2), `TermsSettingsPage`, `ArchivedHtmlDialog` | Inside a card / a dialog | Three different spacings, with or without a bottom border |

On top of the inconsistency, the wrapper pattern has a **defect on `xs`**: `OptionsResourcesPage` and
`SeasonsClosuresPage` render their tab strip **above** the child's `PageActionBar`, and since the bar
hides its title on `xs`, the page shows a strip of tabs followed by a white bar containing nothing but
« Nouvelle option » — **no page title at all**.

`specs/design-system/design-system.md` never covered tabs: the « Maison » direction defines typography, radius, cards,
badges and the sticky bar, but no tab role. Every page therefore invented its own.

## 2. Goal

Tabs look and behave the same everywhere in GuestFlow — same place, same typography, same touch target,
on desktop as on mobile — and a page can no longer invent its own.

## 3. Functional rules

1. **One component.** A generic `PageTabs` (`client/src/components/PageTabs.jsx`) is the only way to draw
   tabs. No page keeps a hand-written `<Tabs>`/`<Tab>` pair or tab-specific `sx`.
2. **Page-level tabs live in the sticky bar** (direction B, arbitrated 2026-09-23): on `sm+` they render
   **centred** in `PageActionBar` via a new `tabs` prop; on `xs` they render as a **second row of the same
   sticky block**, directly under the title row — never above the bar, never on the paper background.
3. **The title is always visible when tabs are present.** Passing `tabs` to `PageActionBar` implies
   `titleOnXs`: the mobile bar can never be an anonymous row of actions again.
   > 2026-10-19: the intent holds, the means changed — on `xs` every page title now lives in the top
   > bar (`specs/planning/shell-and-home-day-first.md` rule 15) and `titleOnXs` is gone.
4. **Card-level tabs** (a switch that belongs to one card or dialog, not to the page) use the same
   component with `variant="card"`: same typography, left-aligned, a bottom divider and a standard
   `mb: 2` rhythm. No forced width, no `fullWidth` stretching.
5. **Typography.** Labels in sentence case — no more CSS uppercase, consistent with the theme's buttons.
   Inactive: `text.secondary`, weight 500. Active: `primary.main`, weight 600. Font size `0.9rem`.
6. **Touch target 44 px.** `minHeight: 44` on the strip and on each tab, both variants (CLAUDE.md §7
   responsive rules); the indicator is a 2 px bar with a 2 px top radius in `primary.main`.
7. **Overflow scrolls, it never wraps or truncates.** Every strip is `variant="scrollable"` +
   `allowScrollButtonsMobile`; the page body never gains a horizontal scrollbar because of tabs.
8. **A tab may carry a badge** — a small node rendered after the label (the property « modifié » /
   « erreur » dot). The tab stays reachable by its label; when the badge carries its own
   `aria-label`, it joins the accessible name (« Général modifié »), which is the behaviour the
   property page already had and is worth keeping for a screen reader.
9. **The defaults live in the theme.** `MuiTabs` / `MuiTab` overrides in `client/src/theme.js` carry the
   look (rule 5, 6), so a stray `<Tabs>` written later still lands on the house style; `PageTabs` carries
   the structure and the behaviour (rules 4, 7, 8).
10. **Nothing about tab content changes** — same labels, same order, same `?tab=` URLs, same routes.
11. **The tabs give way, never the actions** (added 2026-10-22 for the seven tabs of the former Intégrations page, gone since plugins-list-detail.md on 2026-12-19; the rule stays for any bar with `tabs`). On `sm+` a bar with `tabs` does not wrap its row: the title side and the
    actions keep their width (the title side at least `min(100%, 17rem)`, room for a one-line
    « Dernière mise à jour » under the title), and the tab strip shrinks to the room left and scrolls
    inside it, with its arrows. While they fit, the side columns keep their equal share, so the tabs
    stay truly centred. Under 720 px of bar the tabs still take a second row (ds-components rule 19).
    Checked at 900 / 1200 / 1400 / 1600 px on Intégrations, Clients, Textes des emails, Plugins,
    Options & ressources, Vacances & fermetures: Save / Cancel always on the title's row.
12. **A tab switch never blanks the bar** (added 2026-10-28). A wrapper that mounts only the active tab
    (Options & ressources, Vacances & fermetures) shows, while a lazy plugin tab's chunk loads, the
    bar itself (`PageBarFallback`: the tab's label as title, the same tabs, and inert Save / Cancel in
    the same slots when the loaded tab has them — Options & ressources' « Facturables au SAS » —
    otherwise an empty action-sized slot that holds the row's height, so a page without Save never
    flashes one — Vacances scolaires) — not an empty or skeleton-only Suspense fallback. Before, switching to
    « Facturables au SAS » made the title and the tabs disappear for ~400 ms (measured at 390 px, CPU
    x5), and a fallback without Save / Cancel made the tab strip jump 44 px when the real bar mounted.

**Edge cases:**
- 6 long labels + a long page title on a laptop (~1040 px of content) → the tabs scroll **inside** the
  bar, with `allowScrollButtonsMobile` arrows; the title ellipsizes rather than pushing them out.
- A wrapper page whose child is a standalone route (`/options`, `/school-holidays`) → no tabs passed, the
  bar renders exactly as today.
- `center` and `tabs` on the same bar → `tabs` wins the centre column; no page does this today, and the
  JSDoc states they are mutually exclusive.

---

## 4. Architecture

Pure client-side change: presentation only. No server layer is touched, no payload, no business rule.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| all | — | — | (none — no server change) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/` | `client/src/components/PageTabs.jsx` | C | The one tab component: items, value, onChange, `variant` (`bar` \| `card`), badge slot, scrollable overflow. |
| `client/src/components/` | `client/src/components/PageActionBar.jsx` | T | New `tabs` prop: centre column on `sm+`, second row inside the same sticky block on `xs`; implies `titleOnXs`. |
| `client/src/components/` | `client/src/components/DataPageScaffold.jsx` | T | `barCenter` → `barTabs` passthrough to `PageActionBar.tabs`. |
| `client/src/components/` | ~~`client/src/components/PricedItemsPage.jsx`~~ | T | Same rename, passthrough to `DataPageScaffold`. |
| `client/src/components/` | `client/src/components/ArchivedHtmlDialog.jsx` | T | Dialog tabs → `PageTabs variant="card"`. |
| `client/src/components/` | `client/src/components/EmailSequenceSimulation.jsx` | — | Untouched: it already receives the tabs as an opaque `tabs` node. |
| `client/src/pages/` | `client/src/pages/PropertyDetail.jsx` | T | Detached strip removed; tabs move into its `PageActionBar` (`tabs` prop), badge = the dirty/error dot. |
| `client/src/pages/` | `client/src/pages/OptionsResourcesPage.jsx`, `client/src/pages/SeasonsClosuresPage.jsx` | T | Build a `PageTabs`, hand it to the active child as `barTabs`; the `xs` strip they rendered themselves disappears (the bar owns it). |
| `client/src/pages/` | `client/src/pages/OptionsPage.jsx`, `client/src/pages/ResourcesPage.jsx`, `client/src/plugins/sas/BillableAmountsTab.jsx`, `client/src/plugins/school-holidays/SchoolHolidaysPage.jsx`, `client/src/pages/EstablishmentClosuresPage.jsx` | T | `barCenter` prop → `barTabs`. |
| `client/src/pages/` | `client/src/pages/ClientsPage.jsx` | T | Bucket tabs → `PageTabs`, passed as `barTabs`; its own `xs` strip removed. |
| `client/src/pages/` | `client/src/pages/EmailHistoryPage.jsx` | T | Card tabs → `PageTabs variant="card"`; the 420 px cap disappears. |
| `client/src/pages/` | `client/src/pages/FinancePage.jsx` | T | Both in-card strips (chart switch, list switch) → `PageTabs variant="card"`. |
| `client/src/pages/settings/` | `client/src/pages/settings/TermsSettingsPage.jsx` | T | FR/EN draft tabs → `PageTabs variant="card"`. |
| `client/src/theme.js` | `client/src/theme.js` | T | `MuiTabs` / `MuiTab` overrides: sentence case, 44 px, weights, indicator. |

**Test harness (root):** `e2e/clientUrl.js` (C) holds the client dev origin — 3000 by default,
`E2E_CLIENT_PORT` when that port is taken locally — and ~~`playwright.config.js`~~, `e2e/global-setup.js`,
`e2e/fixtures/apiSeed.js` and the four specs that opened their own request context (T) all read it
instead of hardcoding `localhost:3000`. The client dev server now starts with `--strictPort`, so a
busy port fails the run instead of silently testing a neighbouring app — which is exactly what
happened while verifying this spec.

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `PageActionBar`, `DataPageScaffold`, `PricedItemsPage` | Pre-existing; extended, not forked. |
| **Created (new generic)** | `PageTabs` | Generic by construction: it is consumed by 7 unrelated screens (a property form, three settings catalogs, a client list, an email history, a finance dashboard, a CGV editor, a dialog). JSDoc lists props + the two variants. |
| **Specific (kept feature-local)** | — | None. The property « modifié » dot stays in `PropertyDetail` and is injected through the generic `badge` slot. |

### 4.3 API contract

No endpoint touched.

---

## 5. Data model

No schema change, no migration, no data impact.

## 6. UI / UX

**Page-level tabs (`variant="bar"`)** — `PropertyDetail`, `OptionsResourcesPage`, `SeasonsClosuresPage`,
`ClientsPage`:

- `sm+` — one sticky white block: `[Retour] [Titre] … [Onglets centrés] … [actions / CTA]`. The strip has
  no border of its own; the bar's bottom border closes the block.
- `xs` — the same block on two rows: row 1 `[Titre] … [CTA]` (the title is now always shown), row 2 the
  tabs, full width, horizontally scrollable, separated from row 1 by a hairline `divider`.
- The property tabs stop scrolling out of view: they stay stuck under the app header like every other page.

**Card-level tabs (`variant="card"`)** — `EmailHistoryPage`, `FinancePage` (×2), `TermsSettingsPage`,
`ArchivedHtmlDialog`: left-aligned at the top of the card/dialog content, bottom divider, `mb: 2` before
the content. Same typography and 44 px target; scrollable on `xs` like the rest.

**Copy:** unchanged everywhere. Only the CSS casing changes (`GÉNÉRAL` → `Général`).

**Sticky action bar:** every page in scope keeps its existing `PageActionBar` contract (title, actions,
CTA); the only addition is the `tabs` prop described above.

## 7. Test plan

### Server unit tests
None — no server-side logic (CLAUDE.md §9 "tests not required for pure styling changes").

### Client unit tests (Vitest) — 13 new tests, suite green at 1317
- [x] `pages/__tests__/OptionsResourcesPage.suspense-bar.test.jsx` (1), `pages/__tests__/SeasonsClosuresPage.suspense-bar.test.jsx` (1) — rule 12.
- [x] `components/__tests__/PageTabs.render.test.jsx` — renders one `role="tab"` per item, marks the active
      one `aria-selected`, fires `onChange` with the clicked value, renders the badge node, keeps the
      label, and scrolls its overflow instead of wrapping (rules 7, 8).
- [x] `components/__tests__/PageActionBar.tabs.test.jsx` — with `tabs`, the node is rendered and the title
      is present even when `titleOnXs` was not passed (rules 2, 3).
- [x] `components/__tests__/PageTabs.styling.test.jsx` — a RAW `<Tabs>` under the theme already carries
      sentence case, 44 px and 0.9rem (rule 9 proving rules 5-6), the active tab is heavier, and the
      `card` variant carries its divider + gap while the `bar` variant adds none (rule 4).
- [x] `components/__tests__/PageTabs.single-source.test.jsx` — no file under `client/src` outside
      `PageTabs.jsx` draws its own `<Tabs>`/`<Tab>` (rule 1). This guard IS the rule: it fails the day a
      page reaches for MUI's tabs again.

### E2E (Playwright) — 2 new tests, suite green at 84 passed / 1 skipped
- [x] `e2e/specs/mobile/page-tabs.spec.js` (removed 2026-12-27, test-suite-diet rule 5) — at 390 px on `/parametres/options-ressources`: the page title
      is visible, the tabs come **after** the title in the DOM, switching tab keeps both visible, `?tab=`
      still drives the selection (rule 10), and the document has no horizontal overflow (guards §1).
- [x] Full suite re-run: no selector moved (CSS casing does not change an accessible name).

### Manual UI verification (done 2026-09-23, screenshots at 1400 px and 390 px)
- [x] `/properties/:id` at 1400 px: tabs centred in the bar, scrollable, dirty dot still shown, tabs stay
      stuck when the form scrolls.
- [x] `/properties/:id` at 390 px: title on row 1, tabs on row 2, no horizontal page scroll.
- [x] `/parametres/options-ressources` and `/parametres/vacances-fermetures` at 390 px: title visible
      (the fixed defect), tabs under it, `?tab=` still drives the selection.
- [x] `/clients`, `/emails/historique`, `/finance`, `/parametres/conditions-generales`: same typography and rhythm, no
      regression on the filters/tables that follow the tabs.

## 8. Out of scope

- Tab **content**, order, labels, routes and `?tab=` params — untouched.
- `PageActionBar`'s `center` slot for non-tab nodes (date navigation, property picker): unchanged.
- The sidebar, the app header, and any other navigation surface.
- A tab-level "unsaved changes" guard or any behaviour beyond selection.

## 9. Open questions

- Q: Tabs in the bar (B) or on a second line everywhere (A)?
  - A (2026-09-23, Adrien): **B — in the bar, centred**, with the `xs` fallback on a second row of the
    same block. The 6-tab property page fills the bar on a laptop; accepted, it scrolls inside the bar.
- Q: Underline or segmented pills?
  - A (2026-09-23, Adrien): **refined underline** — sentence case, fir-green active, 2 px indicator.
- Q: Scope limited to page tabs, or all seven sites?
  - A (2026-09-23, Adrien): **all seven**, through one component.
