# GuestFlow Design System — « Maison » reference

> This file is the design system: the contract every page in GuestFlow follows, read when writing or
> editing client code — there is no in-app showcase (the `/design` page was removed on 2026-08-22, see
> [design-system.md](design-system.md) §3.8). The umbrella program spec is
> [design-system.md](design-system.md). (Named `-reference` because macOS's case-insensitive filesystem
> forbids `DESIGN-SYSTEM.md` next to `design-system.md`.) Last updated 2026-08-22.
> Its agent-facing digest is the root [`DESIGN.md`](../../DESIGN.md) (tokens, rules, interaction and pre-PR checklist,
> 2026-11-23): a change to `theme.js` or to this contract updates it in the same PR.

> **Reviewed 2026-11-26 (spec reorganization).** `PageHeader` no longer exists (title row of `pageTitle`); catalogue gains the newer panel and field components that the root `DESIGN.md` already names.

---

## 1. Tokens (single source: `client/src/theme.js`)

| Token | Value | Use |
|---|---|---|
| `primary.main` | `#2F5D46` | Vert sapin — actions, sélection, focus, aujourd'hui. |
| `secondary.main` | `#C99038` | Miel — accent ponctuel. |
| `background.default` | `#F8F5EF` | Fond papier de l'app. |
| `background.paper` | `#FFFFFF` | Cartes. |
| `text.primary` / `text.secondary` | `#27251F` / `#6E6A5E` | Encre chaude / atténuée. |
| `success/warning/error/info` `.main` + **`.soft`** | see `theme.js` | `.soft` = fond des puces de statut. |
| `divider` | `rgba(60,54,36,0.1)` | Filets chauds. |
| `shape.borderRadius` | `14` | Global. |
| Card/Paper shadow | `0 3px 16px rgba(60,54,36,0.09)` | Ombre chaude. |

- **Spacing scale**: `0.5, 1, 1.5, 2, 3` — nothing else in `Stack` spacing / `gap` / paddings.
- **Content max-widths**: `900` (forms) or `1240` (wide pages). Two values, no others.
- **Colors**: never inline hex/rgba in pages — palette tokens or `alpha(theme.palette…)`. Domain hex
  lives in `constants/` (platforms, school zones) only.

## 2. Typography roles (custom variants)

| Variant | Face | Role |
|---|---|---|
| `pageTitle` | Source Serif 4, 600 | THE page title — rendered by `PageActionBar` only (`PageHeader` was deleted at the end of the sweeps). |
| `sectionHeader` | Source Serif 4, 600 | Section headings inside a page. |
| `kpiValue` | Inter 700, `tabular-nums` | KPI figures. **Amounts/dates never render in serif.** |
| `kpiLabel` | Inter 600 0.72rem | KPI captions (pair with `color: 'text.secondary'`). |

Raw `h4`/`h6` page titles and `subtitle*`+`fontWeight` section headers are legacy — migrate on touch.
Specimens/demos must pass `component="p"` so they don't inject headings into the document outline.

## 3. Money & dates (`utils/formatters.js` — the only formatters)

| Function | Output | Use |
|---|---|---|
| `formatCurrency(n)` | `1 234,50 €` | **Rows, footers, totals, actionable chips — any exact amount.** |
| `formatCurrencyRounded(n)` | `1 235 €` | KPI tiles & chart labels ONLY (overview style). |
| `displayDate(iso)` | `10/07/2026` | Plain date columns/fields (empty → `—`). |
| `displayDateShort(iso)` | `10 juil. 2026` | Compact humanized (alerts, dialogs). |
| `displayDateLong(iso)` | `10 juillet 2026` | Prose-like contexts. |
| `displayDateTime(iso)` | `10/07/2026 14:35` | Timestamps. |

No local `toFixed(2)+'€'`, no local `toLocaleDateString` for these roles. Deliberate contextual
formats (weekday-long planning labels) may stay local.

## 4. Page actions — the top-right bar (umbrella §3.4)

All page-level actions live **exclusively** in `PageActionBar`:
`[Back] [Title] … [actionsBefore] [Save filled primary] [Cancel bordered] [actionsAfter destructive]`.
One icon per role app-wide: Save `SaveIcon` · Cancel `CloseIcon` · Delete `DeleteIcon` (error) ·
Edit `EditIcon` · Download `DownloadIcon` · Sync `SyncIcon` (info, the word « Actualiser ») · PDF `DescriptionIcon` (info);
filled variants only. Icon-only buttons carry a French `Tooltip`
**and** `aria-label` (`IconAction`); ≥44 px targets. The bar row is at least 64 px tall from `sm`, with or without an action.
Every segmented choice (`ToggleButtonGroup`) fills its selected segment in fir, from the theme's `MuiToggleButton`. The create action is the bar's `create={{ label, onClick, icon?, labelFrom? }}` prop (loop dec3, ui-uniformity-2):
a labelled contained button from `sm` (« Nouveau client »), a bare « + » icon button on a phone that keeps the label as its name
and tooltip; a list draws the first contained and the others outlined. No page hand-rolls it (`DataPageScaffold` feeds it from `actionLabel`).
A settings page (any page the Paramètres hub opens) carries the back arrow to `/settings`; widths are 900 or 1240 (ui-uniformity-4, -12).
Saving (ui-uniformity-5): the bar's Save is always drawn and greyed until the form is dirty, « X » reverts the draft; a card saves
itself only when it talks to an outside service (Mollie, Google) and then the bar has no Save. Applied as pages are touched; the
logement sheet is the first (Save and Cancel drawn disabled while clean).

## 4 bis. Tabs (`specs/design-system/ds-tabs.md`)

`PageTabs` is the **only** way to draw tabs; the look lives in the theme's `MuiTabs`/`MuiTab`
overrides, so even a stray `<Tabs>` lands on the house style.

- **Page tabs** (`variant="bar"`, the default) go to `PageActionBar`'s `tabs` slot — centred in the
  bar on `sm+`, second row of the **same** sticky block on `xs`. Never a detached strip, never above
  the bar. On a phone the page title is the top bar's (`specs/planning/shell-and-home-day-first.md` rule 15,
  2026-10-19): the bar publishes it and never draws it on `xs`; `titleOnXs` no longer exists.
- **Card tabs** (`variant="card"`) sit at the top of a Card/Dialog: bottom divider, `mb: 2`.
- Sentence case (no uppercase), inactive `text.secondary` / active `primary.main` 600, 44 px
  targets, 2 px indicator. Overflow **scrolls** (`scrollable` + `allowScrollButtonsMobile`).
- A tab may carry a `badge` node after its label (e.g. the property « modifié » dot).

## 5. Tables (umbrella §3.5)

- Text left; **amounts/counts right with `tabular-nums`**; header aligns like its column body.
- Currency via `formatCurrency`; status column via `StatusBadge`; platform via `PlatformChip`.
- Empty cell → `—`; empty list → `EmptyState`.
- Always scroll-contained (`TableCard`); operator-critical lists get cards on xs via
  `ResponsiveTable` (`renderMobileCard`).

## 6. Component catalogue (`client/src/components/`)

| Component | Use | Never |
|---|---|---|
| `PageActionBar` | Every page's title + actions (+ its `tabs` slot). | Hand-rolled sticky headers. |
| `IconAction` | Every icon-only button outside the page bar: `label` = aria-label + tooltip. | A bare `<IconButton>` with no tooltip. |
| `PageTabs` | Every tab strip — page (`bar`) or card (`card`). | A hand-written `<Tabs>`/`<Tab>` pair or tab `sx` in a page. |
| `DataPageScaffold` | List/CRUD pages (bar + filters + table + empty). | Rebuilding the trio by hand. |
| `LoadingState` | Loading placeholder (`spinner`/`skeleton`). | Inline `CircularProgress` / « Chargement… » text. |
| `EmptyState` | Empty lists, 404, crash fallback. | Ad-hoc « Aucun… » Typographies. |
| `ErrorAlert` | Load/action failure, optional `onRetry`. | Silently swallowing a fetch error. |
| `useToast()` | Post-action feedback (`showSuccess`/`showError`). | Inline success Alerts, `window.alert`, success modals. |
| `useAppDialogs()` | `confirm` / `alert` (**options object**) / `openForm`. | Raw `<Dialog>` for these roles. |
| `FormDialog` / `ConfirmDialog` | Form/confirm dialogs — fullScreen on xs built-in. | Forgetting they exist. |
| `UnsavedChangesDialog` | The one dirty-form prompt (stay first, « Enregistrer »). | Page-local variants. |
| `StatusBadge` | Status chips — soft bg + `<sem>.text` (≥ 4.5:1, `specs/planning/shell-and-home-day-first.md` rule 14). | Filled semantic Chips; local StatusBadge clones. |
| `AttentionCard` / `AttentionInbox` | Every subject that asks for the operator on the home: one card recipe, the « À traiter (n) » box, server-made words (`specs/planning/shell-and-home-day-first.md` §3.C–D). Plugins get `AttentionCard` from the SDK. | Outlined `Alert`s with 2 px borders, `info.lighter` cards, client-built titles. |
| `PlatformChip` | Platform badges (color via `getPlatformColor`). | Hand-rolled boxes/chips. |
| `ResponsiveTable` | Table md+ / cards xs. | Scroll-only tables for operator-critical lists. |
| `TableCard` | Scroll-contained table wrapper. | Raw unwrapped `<Table>`. |
| `ErrorBoundary` (`RouteErrorBoundary`) | Wraps the routed shell. | — (already mounted). |
| `ScrollToTop` | Mounted once — pages open at the top. | — (already mounted). |
| `MaskedTextField` / `HelpedTextField` / `SummaryItem` / `StatusCard` | Settings-style forms & health cards. | One-off equivalents. |
| `Panel` / `SidePanel` / `SelectableTile` / `PageTabs` | Report and detail layout (see report-grammar.md, ds-tabs.md). | Local card/tab variants. |
| `DateField` / `QuantityField` / `BoundedNumberField` / `ArithmeticTextField` / `SearchField` / `ClientPickerField` | The field components of the app (DESIGN.md « Fields »). | Raw `TextField` with local parsing. |

**Load vs action rule:** a *load* failure renders a persistent `ErrorAlert` (with retry); an *action*
outcome toasts. A toast is never a substitute for « impossible de charger la page ».

## 7. Dialogs & feedback

- Shared dialogs are fullScreen under `sm` (built into the primitives).
- Create form container (ui-uniformity-13, written 2026-12-26; the laundry extra-trip dialog takes the standard title and the dialogs with two buttons stack them under `sm`): a short form → centred `FormDialog`; a long, sectioned form → `SidePanel` (Options, Ressources); a multi-step flow → its own page (Logements, Passages, Bons cadeaux).
- Toasts: bottom-center, one at a time, success 4 s / error 6 s, soft semantic background.
- `alert()` takes an **options object** (`{ title, message }`) — never a bare string.

## 8. Per-page done-criteria (sweeps)

See [design-system.md §3.9](design-system.md) — the checklist every swept page must satisfy.

## 9. Shared rule — the primary action on a phone

Recorded 2026-10-19 (integrated review of inte/plugins, L4), from the SAS decision of the UI/UX review
of 2026-10-18 (decision 5). Under `sm`, a step-by-step flow or a dialog whose actions stack puts them
**at the bottom of the screen, under the thumb**, in this order from top to bottom: the secondary
actions first (« Plus tard », « Précédent », « Reporter »), **neutral** (`color="inherit"`, text or
outlined), then the **primary action last, filled** (`variant="contained"`) and full width — never the
primary on top of a column. A bar that stays at the bottom pads itself with
`env(safe-area-inset-bottom)`. From `sm` the actions sit on one row, right-aligned, the primary one
last. Applied by `plugins/sas/ReservationSasDialog.jsx` (specs/design-system/ui-review-2026-10-19-operations.md) and
`components/StepperPage.jsx`, the onboarding assistant (specs/plugins/plugins-phase-p-productisation.md
rule 44).
