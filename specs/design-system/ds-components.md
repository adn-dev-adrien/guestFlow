# DS Phase 2 — Component library & feedback system

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/ds-components` |
| **Created** | 2026-07-14 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Umbrella** | [design-system.md](design-system.md) — phase 2 of 6 |

---

> **Superseded on 2026-08-22:** the `/design` showcase page this phase shipped has been removed
> (route, Réglages entry, `pages/DesignPage.jsx`) — the design system is an internal contract, not an
> operator-facing screen. Everything else below still stands; see
> [design-system.md](design-system.md) §3.8. `specs/design-system/design-system-reference.md` is the living reference.

---

## 1. Context

Phase 1 shipped the « Maison » theme (PR #329). Phase 2 builds the **component layer** the sweeps
(phases 3-6) will consume: the three missing mandated generics (`LoadingState`, `EmptyState`,
`ErrorAlert`), a single toast-based feedback system, mobile-compliant dialog primitives, the
scaffold-to-PageActionBar swap, app-level error/404 handling, badge consolidation, and the
DESIGN-SYSTEM reference doc + `/design` catalogue.

Audit facts this phase fixes (verified 2026-07-03, refs in [design-system.md §1](design-system.md)):
4 divergent loading patterns + 9 pages with no indicator; 7+ ad-hoc empty states; 13 inline error
Alerts and **5 pages swallowing fetch errors silently**; **6 post-action feedback patterns and zero
Snackbar**; `FormDialog`/`ConfirmDialog`/`DialogProvider` render `<Dialog>` without
`fullScreen` on mobile (~13 pages non-compliant by inheritance); no ErrorBoundary and no `path="*"`
route (crash / unknown URL = blank screen); `EmailHistoryPage` shadows the shared `StatusBadge` with
a local one; « Payé » has 4+ chip treatments and platform badges 2 renderings.

## 2. Goal

After this phase: any page can render loading/empty/error states and fire success/error toasts with
one import; every shared dialog is fullScreen on mobile; 4 pages (Clients, Historique emails,
Options, Ressources) get the sticky `PageActionBar` in one move; a crash or unknown URL shows a
recoverable screen; statuses and platforms have exactly one chip rendering each; and
`specs/design-system/design-system-reference.md` + `/design` document it all. Sweeps 3-6 then only *apply* these pieces.

## 3. Functional rules

### 3.1 New generic components (`client/src/components/`, JSDoc header mandatory)

1. **`LoadingState`** — centered `CircularProgress` (default) or `variant="skeleton"` (n rows);
   props: `label?` (French), `py?`. Replaces the 4 divergent loading patterns.
2. **`EmptyState`** — icon + message + optional CTA (`actionLabel` + `onAction`); used by lists,
   the 404 page, and `DataPageScaffold`'s empty row.
3. **`ErrorAlert`** — standardized `Alert severity="error"` + optional « Réessayer » button
   (`onRetry`); message defaults to « Impossible de charger les données. ». Kills silent-error
   pages during sweeps.
4. **`PlatformChip`** — one rendering for platform badges (filled chip, `getPlatformColor()`, its text
   in `getPlatformTextColor()`: white, or ink on a light colour like « Gîtes de France », as on the calendar's bars, 2027-01-02); replaces the filled-Chip and hand-rolled-Box variants.
5. **`UnsavedChangesDialog`** — merges the two divergent dialogs (`PropertyDetail` vs
   `ReservationPage`): title « Modifications non enregistrées », verb « Enregistrer », stay-button
   first. Both pages migrate to it **in this phase** (they are the only two implementations).
6. **`ResponsiveTable`** — `TableCard` + `renderMobileCard(row)` prop: real `<Table>` on `md+`,
   stacked cards on `xs` (modeled on `UserManagementPage`). Adopted by sweeps; **quick win here**:
   `PlatformAccountsPage`'s raw `<Table>` (no scroll container at all) is wrapped.

### 3.1b Field titles and notes (added 2026-11-30, `field-labels-and-notes.md`)

- The notch of an outlined field snaps: the theme sets `transition: none` on the notch legend (Safari
  does not repaint the border after MUI's `max-width` transition); the title keeps its sliding animation.
- **`DateField`** and **`TimeField`** (`type="time"`, or `dateTime` for `datetime-local`) own the raised
  title of native date/time inputs. No other component sets `type="date|time|datetime-local"`, and no field
  sets `shrink: false` / `notched={false}`; a local `shrink: true` is only for a `placeholder`, commented.
- A note about **one field** is its `helperText`; a note about **a group of fields or a switch** is a
  **`FieldNote`** (caption, 4 px above, 14 px inset under fields, `flush` under a switch or checkbox, `id` passthrough). Never a negative top margin; the
  non-note exceptions are a named allow-list in `client/src/__tests__/field-labels-and-notes.guard.test.js`.

### 3.2 Feedback — one toast system (`useToast`)

7. `DialogProvider` gains a **Snackbar-based toast API**: `const { showSuccess, showError } =
   useToast()` (same provider, new hook export). Auto-hide 4 s (success) / 6 s (error), bottom-center,
   one at a time, `Alert` body with the semantic `soft` background tokens from phase 1.
8. **The 6 existing feedback patterns migrate now** (single behavioral system, cross-block):
   inline Alerts named `snackbar` (`LinenStockPage`, `UserManagementPage`), `globalMessage`
   (`SettingsPage`, `PlatformAccountsPage`), `notice` (`PaymentsSettingsPage`), the success `alert()`
   modal (`ReservationPage:2394`), `window.alert` (`PlanningPage:304,329`), and `PropertyDetail`'s
   silent save → all become `showSuccess`/`showError`. Blocking modals stay only where the user must
   confirm (unchanged `confirm()` usages).

### 3.3 Mobile-compliant dialog primitives

9. `FormDialog`, `ConfirmDialog` and `DialogProvider`'s alert dialog get
   `fullScreen={useMediaQuery(theme.breakpoints.down('sm'))}` — ~13 consumer pages become compliant
   by inheritance. (Page-local raw `<Dialog>`s migrate during sweeps.)

### 3.4 Scaffold & app shell

10. **`DataPageScaffold` renders `PageActionBar`** instead of `PageHeader` (create action as a
    labeled `node` button in `actionsBefore`, the pattern DevisPage already uses); its empty row
    uses `EmptyState`. Migrates `ClientsPage`, `EmailHistoryPage`, `OptionsPage`, `ResourcesPage`
    in one change.
11. **`ErrorBoundary`** (new, wraps the routed shell): render crash → `EmptyState`-based screen with
    « Recharger la page » CTA; logs the error to console.
12. **`path="*"` NotFound route**: `EmptyState` « Page introuvable » + « Retour au tableau de
    bord » CTA.

### 3.5 Badge consolidation

13. Delete `EmailHistoryPage`'s local `StatusBadge`; it consumes the shared one.
14. Shared `StatusBadge` restyles to the DS chip pattern: **soft background + dark text** from the
    phase-1 `palette.<sem>.soft` tokens (never filled semantic Chips). « Payé »-style chips across
    pages adopt it during sweeps; this phase makes it the canonical rendering + documents it.

### 3.6 Reference deliverables

15. **`specs/design-system/design-system-reference.md`** (named `-reference`: macOS case-insensitive
    filesystems forbid `DESIGN-SYSTEM.md` next to `design-system.md`) — tokens tables (from
    phase 1), typography roles, spacing scale,
    the canonical top-right actions (§3.4 umbrella), table conventions (§3.5 umbrella), component
    catalogue with do/don't per component. CLAUDE.md §7 gets a pointer.
16. **`/design` v2** — fixes the phase-1 review finding: the `pageTitle`/`sectionHeader` type
    specimens currently render as a real second `<h1>`/spurious `<h2>` in the document outline
    (variantMapping); specimens get a local non-heading `variantMapping` override. Then new
    « Composants » sections rendering the real components in their states:
    LoadingState (2 variants), EmptyState, ErrorAlert (+retry), toasts (live trigger buttons),
    StatusBadge/PlatformChip specimens, ConfirmDialog/FormDialog/UnsavedChangesDialog openers,
    ResponsiveTable demo.

### 3.7 Hygiene

17. JSDoc headers added to `ConfirmDialog`, `FormDialog`, `TableCard`, `DataPageScaffold`.
18. `Tooltip` + `aria-label` on the icon-only table buttons flagged by the audit
    (`ClientsPage:502`, `EmailHistoryPage:145`).

### 3.8 Display review #8 (added 2026-10-18)

The full-screen review of every route at 390 / 900 / 1280 px (review #8, findings m-6, m-7, m-8, n-2,
n-3, n-4, m-5 and the systemic touch targets) left these rules. They hold for every page.

19. **`PageActionBar` never crushes its title.** The title keeps a readable width — at least
    `min(100 %, 9rem)` on xs when shown, `min(100 %, 14rem)` from sm — and ends in an ellipsis only
    past it, its full text in the native tooltip. The subtitle has a slot of its own and wraps under
    the title when both do not fit. The actions never shrink below their own width: when they do not
    fit beside the title they take a row of their own, right-aligned, instead of stacking in a
    column. `center` (or `tabs` from sm) takes a second row of the bar when the **bar** is narrower
    than 720 px — measured on the bar (container query), not the viewport, since the sidebar takes a
    different share at each breakpoint.
    > **Amended 2026-10-28 (dashboard-planning-scroll.md rule 6):** the 900 px E2E pin no longer uses the
    > dashboard's date input (gone): it measures the `/calendar` bar's centre node instead.
    > **Amended 2026-10-18 (review of PR #700):** with a `center`, the actions take an equal share
    > (so the centre is truly centred) only while the centre sits beside the title — on xs, where it
    > is hidden, and on a bar under 720 px, where it has its own row, the actions keep their own
    > width and the title the rest (« Planning ressources » read « Planning ressou… » at 390 px with
    > 120 px free).
20. **Every `PageActionBar` button is 44 × 44** — Save, Cancel, Retour, the overflow « … » and the
    icon actions — whatever its border (Save used to be 40 px, Cancel 42 px).
21. **Touch targets.** On a finger-driven screen (`@media (pointer: coarse)`, phones and tablets
    whatever their width), the theme lifts every `IconButton`, `Checkbox` and `Radio` to 44 × 44
    and every `Button` and `ToggleButton` to 44 px high, whatever `size` the page asked for. The
    icon buttons inside a text field (`InputAdornment`, Autocomplete) are left as the field sizes
    them — the theme neither lifts nor shrinks them, so `QuantityField`'s own 44 × 44 steppers
    stay. The controls the theme cannot reach carry it themselves: `CollapsibleSection`'s « Voir
    les N options » toggle (44 px high) and `PlatformColorPicker`'s swatch (a 44 × 44 hit area
    around the visible square). A mouse keeps the dense sizes.
    > **Amended 2026-10-18 (review of PR #700):** a page's own dense size never undoes it — a
    > component that sets a `minHeight` under 44 px on a button or toggle restores 44 px under
    > `@media (pointer: coarse)` in the same `sx`: the period and measure toggles of « Suivi
    > financier » (`PeriodSelector`, `BookingPaceCard`, `FinanceDetailPanel`, 39 px before), the CGV
    > « Détails » button, « Quitter » of the support session bar, the email-sequence « Actualiser »
    > and the public-site origin save. A source scan keeps it so.
22. **Every dialog is full screen under `sm`** — `EmailManualSendDialog` (fiche › « Envoyer un
    email ») and the hourly-resources `ResourceBookingDialog` were the two left floating.
23. **The accounting journal reads on a phone.** Under `sm`, each journal line of « Détail des
    écritures du mois » is a stacked row — type chip, account, labels on the left; « Débit » or
    « Crédit » and the full amount on the right — closed by the Σ line. From `sm` up the five-column
    table stays. The summary chips above it (« N écritures », « Tout équilibré », « Total débits »)
    wrap to a second line instead of running out of the card. Nothing is clipped.
24. **« Planning ressources » below `lg`.** The bar there also carries the resource picker and the
    week navigation, so « Nouvelle réservation » becomes its « + » icon action (tooltip « Nouvelle
    réservation »); from `lg` it keeps its label.
25. **Plain, impersonal French on screen.** No « tu », no « nous », no English label, no internal
    mechanics, accents where they belong:
    - Clients: « Nettoyer les clients » (was « Cleanup clients »);
    - Planning cards: « Accueil » / « Revoir l'accueil » and « Départ » / « Revoir le départ » (were
      « Check-in (SAS arrivée) », « Check-out (SAS départ) », « Revoir / modifier le check-in/out »);
    - Système › Traductions: « Traductions : télécharger le fichier, remplir les colonnes, le
      renvoyer. Une colonne de plus = une langue de plus. »;
    - Système, an install without the release layout: « Mise à jour automatique indisponible sur
      cette installation. » (was the « lien symbolique « current » » sentence);
    - « Paiements » column: an unpaid part reads « Solde dû », « Complément dû » (was « NON »);
      a baby bed « Lit bébé ×1 »;
    - Suivi financier › indemnities page titled « Indemnités » (the menu keeps « Indemnités
      d'annulation »), explained « … ou l'acompte conservé faute de règlement » (no « nous »).

**Edge cases:**
- `useToast` outside the provider → same explicit throw as `useAppDialogs`.
- ErrorBoundary must NOT swallow route changes: reset on `location.pathname` change.
- `DataPageScaffold` pages keep their exact create-button labels (French) — only the container
  changes.
- NotFound route must stay AFTER all real routes; accountant role sees it too (no role gate on 404).

26. **A wide table follows its container, not only the viewport** (2026-10-27 audit).
    `ResponsiveTable` takes `cardsBelowWidth`: the cards replace the table whenever the CONTAINER is
    narrower than that many pixels (measured with a `ResizeObserver`; an unknown 0 width keeps the
    table). The Dashboard day lists use it — next to the 240 px drawer the arrivals table hid Note /
    Paiements / Caution in a scroller at 900 and 1280.
27. **Soft chips keep their own shape.** `softChipSx(status)` (exported by `StatusBadge`) gives a
    Chip the soft background + dark text of the status tokens while it keeps its own height and
    radius — the ARRIVÉE / DÉPART pills and the « Linge de lit non pris », « Caution à percevoir »,
    « Complément » chips of the planning cards were filled semantic Chips, forbidden by
    design-system §3.1.
28. **A short text button is 44 px wide on touch too** (2026-10-27 audit, extends rule 21). The theme's
    coarse-pointer rule gives `MuiButton` a 44 px `min-width` as well as its `min-height` (« Détail »
    measured 33 × 44). Measured at 390 px with touch emulation, the other controls the audit listed
    (top-bar and date-nav icon buttons, checkboxes, SAS « Fiche », guest-name links) already reach
    44 px through rule 21 and the link hit area; the fiche's client chip gets a 44 px minimum height.
29. **Switches, clickable chips, every inline link and the sidebar rows reach 44 px on touch** (audit R2,
    2026-10-29, extends rules 21 and 28). Measured at 390 px (and 900 px for the sidebar) with touch
    emulation: the theme gives `MuiSwitch` a 44 px tall input on touch (the input takes the tap; the
    track and thumb keep their look, so « Forcer en complément », the options and the e-mail toggles
    pass), a clickable `MuiChip` (the hourly slots, the « compl. » toggle) and **every** `MuiLink`
    (not only `MuiLink-button`: « Plan comptable », the client names of /comptabilite) the invisible
    `touchHitArea`, and `MuiListItemButton` a 44 px `min-height`. The /finance month columns carry a
    transparent 56 × 44 hit rect in their tick (`PaceMonthChart`), so the keyboard handle is also a
    finger-sized target; a tap anywhere in the column already selected it.
    (2026-12-07: the pace chart is gone — its month rows, `PaceMonthRows`, are whole-row buttons of at least 44 px, `specs/pricing/booking-pace-readability.md` rule 7.)
30. **A switch's input sticks out in height only** (audit R22-C7, 2026-11-04, refines rule 29). MUI's input is 300 %
    wide: with `overflow: visible` on touch it scrolled a dialog's content sideways (« Restauration » of the arrival
    SAS, 412 for 390 px) and took taps 38 px left of the switch, over the row's text. The root is
    `overflow-x: clip; overflow-y: visible`, so the 44 px of height stay and the sides are the root's.

---

## 4. Architecture

> **Fat backend, thin frontend — unaffected.** Pure client-side presentation/UX; no endpoint, no
> payload change. Toasts/states render what the server already returns.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| — | — | — | **No server change.** |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| components | `client/src/components/LoadingState.jsx`, `client/src/components/EmptyState.jsx`, `client/src/components/ErrorAlert.jsx`, `client/src/components/PlatformChip.jsx`, `client/src/components/UnsavedChangesDialog.jsx`, `client/src/components/ResponsiveTable.jsx`, `client/src/components/ErrorBoundary.jsx` | C | §3.1 + §3.4 generics (JSDoc each). |
| components | `client/src/components/DialogProvider.jsx` | T | `useToast` (Snackbar) + fullScreen alert dialog. |
| components | `client/src/components/FormDialog.jsx`, `client/src/components/ConfirmDialog.jsx` | T | fullScreen on xs. `FormDialog` prop `sheet` (2026-11-18, loop t22 UI22-2, specs/plugins/plugins-phase-1-sdk.md rule 54): from `sm` up the dialog hangs from the top at the screen's full height, for a form an answer grows — nothing drawn nor the actions move. `ConfirmDialog` prop `onExited` (2026-11-18, loop t22): called once the dialog has left; given, the focus is not put back where it was, the caller places it (specs/sas/arrival-departure-sas.md §3.0 reading). |
| components | `client/src/components/DataPageScaffold.jsx` | T | PageActionBar + EmptyState. |
| components | `client/src/components/StatusBadge.jsx` | T | Soft-bg DS restyle + JSDoc. |
| components | `client/src/components/TableCard.jsx` | T | JSDoc (ResponsiveTable composes it). |
| pages | `LinenStockPage`, `UserManagementPage`, `SettingsPage`, `PlatformAccountsPage`, `PaymentsSettingsPage`, `ReservationPage`, `PlanningPage`, `PropertyDetail` | T | Feedback migration → `useToast` (§3.2); `PropertyDetail` + `ReservationPage` → `UnsavedChangesDialog`; `PlatformAccountsPage` table wrap. |
| pages | `client/src/pages/EmailHistoryPage.jsx` | T | Local StatusBadge deleted → shared. |
| pages | ~~`client/src/pages/DesignPage.jsx`~~ | T | v2 « Composants » catalogue. |
| `client/src/App.jsx` | shell | T | ErrorBoundary wrap + `path="*"` NotFound. |
| docs | `specs/design-system/design-system-reference.md` | C | Reference doc (§3.6). |

**Component reuse declaration:** creates the 7 generics above (all designed for app-wide reuse — the
whole point of the phase); consumes phase-1 tokens; no page-specific component created.

**2026-10-18 — review #8 (§3.8).** `client/src/components/PageActionBar.jsx` (T, rules 19-20),
`client/src/theme.js` + `client/src/components/CollapsibleSection.jsx` + `client/src/components/PlatformColorPicker.jsx` (T, rule 21),
`client/src/components/EmailManualSendDialog.jsx` +
~~`client/src/plugins/hourly-resources/ResourceBookingDialog.jsx`~~ (T, rule 22),
`client/src/plugins/accounting-export/AccountingPage.jsx` (T, rule 23: `JournalLinesCompact`, page-specific),
`client/src/plugins/hourly-resources/ResourcePlanningPage.jsx` (T, rule 24), and the texts of rule 25 in
`ClientsPage`, `ReservationCard`, `DepartureMiniRow`, `TranslationCatalogueCard`,
`CollectionStatusCell`, `Dashboard`, `CompensationsPage`, `CancellationCompensationsSection` (client)
and `server/src/db/deploymentPaths.js` (server). No new generic component: the fixes live in the shared ones.

### 4.3 API contract

Unchanged.

- **2026-10-27 audit (rules 26-28):** `client/src/components/ResponsiveTable.jsx` (`cardsBelowWidth`),
  `client/src/components/StatusBadge.jsx` (`softChipSx`), `client/src/theme.js` (Button touch width), and their consumers
  `client/src/pages/Dashboard.jsx`, `client/src/components/ReservationCard.jsx`, `client/src/components/DepartureMiniRow.jsx`,
  `client/src/pages/ReservationPage.jsx` (client chip).

---

## 5. Data model

No schema change, no migration.

## 6. UI / UX

- Toasts: bottom-center Snackbar, Alert with soft semantic background, auto-hide 4 s/6 s, xs-safe
  (full-width margin 16px).
- Dialogs fullScreen under `sm`; unchanged above.
- 404 / crash screens: centered `EmptyState` on the paper background, French copy, one CTA.
- `/design` v2 sections are interactive (open the dialogs, fire the toasts) — the catalogue is the
  visual regression net.
- **Responsive:** every new generic verified at xs/md/lg; ResponsiveTable demo on `/design` shows
  both renderings; mobile check mandatory on the migrated feedback pages.

## 7. Test plan

### Client unit tests (vitest) — full suite 637/637 green (+24 new)
- [x] `ds-generics.test.js` (18): LoadingState variants, EmptyState CTA, ErrorAlert retry,
  StatusBadge soft backgrounds ×5, PlatformChip color resolution + empty, UnsavedChangesDialog
  canonical copy + stay-first order + 3 handlers, ResponsiveTable table/cards/empty,
  RouteErrorBoundary crash fallback.
- [x] `ds-feedback.test.js` (6): useToast success/error render + throw outside provider;
  FormDialog/ConfirmDialog fullScreen at xs (matchMedia mock); DataPageScaffold PageActionBar +
  labeled CTA + EmptyState row.
- [x] Migrated pages: 4 page suites re-wrapped (Router/DialogProvider) — 37 tests green unchanged
  in intent (incl. PlatformAccounts « +N » toast assertion, now hitting the Snackbar portal).

### Review #8 (2026-10-18) — rules 19-25
- [x] `PageActionBar.narrow.test.jsx` (rules 19-20), `touchTargets.theme.test.jsx` (rule 21),
  `EmailManualSendDialog.mobile.test.jsx` + `ResourceBookingDialog.mobile.test.jsx` (rule 22),
  `AccountingPage.mobile-journal.test.jsx` (rule 23), `ResourcePlanningPage.compact-bar.test.jsx`
  (rule 24), `plainWording.review-8.test.jsx` + `ClientsPage.states` + `Dashboard` +
  `self-update-plain-reason.unit.test.js` (rule 25).
- [x] Rule 30: `utils/__tests__/touchHitArea.switch-overflow.test.js` (the E2E `mobile/switch-no-sideways-scroll.spec.js` was removed 2026-12-27, test-suite-diet rule 5).
- [x] E2E `mobile/narrow-bar-and-touch-targets.spec.js` (removed 2026-12-27, test-suite-diet rule 5: pure geometry): at 390 px touch, the Système bar keeps its
  title whole with Save beside Cancel, both 44 × 44, and the dashboard and planning have no tap
  target under 44 px; at 900 px the dashboard's date navigation takes the bar's second row.
- [x] Review of PR #700 — `PageActionBar.title-room.test.jsx` (3, rule 19 amendment) and
  `touchTargets.local-sizes.test.jsx` (2, rule 21 amendment: the period toggles' coarse rule, a
  source scan for dense sizes without one); the E2E spec adds `/finance` (toggle buttons now
  measured) and « Planning ressources » whole at 390 px with its actions no wider than their
  buttons.
- [x] The 46-route sweep re-run at 390 / 900 / 1280 (before/after screenshots in the PR).

### E2E (Playwright) — 29 passed / 1 skipped
- [x] +1 smoke `auth/not-found.spec.js`: unknown URL shows « Page introuvable » + CTA back to the
  dashboard.

### Manual UI verification (2026-07-15, Playwright-driven browser)
- [x] `/design` v2 desktop: single `<h1>` in the outline (specimen fix verified), full catalogue.
- [x] Toast fired for real: soft error background `#F7E8E5`, bottom-center (y 836/900).
- [x] 404 page at xs: EmptyState + « Retour au tableau de bord ».
- [x] ConfirmDialog at xs: `paperFullScreen` AND truly covers the viewport (390/390) — required a
  theme patch: the phase-1 mobile Dialog margin shrank fullScreen papers by 16 px; now scoped with
  `'&.MuiDialog-paperFullScreen'` (theme.js).

- **2026-10-27 audit (rules 26-28):** `ResponsiveTable.container-width.test.jsx` (3),
  `ReservationCard.soft-chips.test.jsx` (2), `touchTargets.button-width.test.jsx` (1).

## 8. Out of scope

- Wiring `LoadingState`/`EmptyState`/`ErrorAlert` into the 28 pages (sweeps 3-6 do it per block —
  except where a component this phase touches already renders one, e.g. DataPageScaffold).
- Table-alignment enforcement & cards-on-xs migrations beyond the PlatformAccounts quick win.
- The pre-existing `/settings` `alignItems` console error (phase-3 sweep).
- Dark mode, WordPress blocks, PDFs/emails (umbrella §8).

## 9. Open questions & implementation deviations

- **Resolved (implementation):** toast = bottom-center, 4 s/6 s, soft semantic background.
- **Load-vs-action rule made explicit:** a LOAD failure renders a persistent `ErrorAlert` (with
  retry) — a 6-second toast is no substitute for « impossible de charger la page ». Applied to
  LinenStock / Settings / PlatformAccounts load errors; action feedback toasts.
- **PlatformChip adoptions deferred to the sweeps:** adopting it in `FinancePage` here would
  conflict with the in-flight #330 (same lines). The component + `/design` + reference doc land
  now; call sites migrate per block.
- **PaymentsSettings `error` Alert kept inline** (mixes load + action errors) — split in the
  phase-3 Réglages sweep.
- **Reference doc named `specs/design-system/design-system-reference.md`** — macOS's case-insensitive filesystem
  forbids `DESIGN-SYSTEM.md` next to `design-system.md`.
