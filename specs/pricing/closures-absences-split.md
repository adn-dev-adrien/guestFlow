# Closures, absences and school holidays: one page, three clearly separated sections

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/closures-absences-split` |
| **Created** | 2026-12-25 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

`hourly-absences` put the operator's absences in the closures list and dialog, told apart by a « Journées entières /
À l'heure » toggle. The toggle names a duration, while the real difference is the effect: a closure stops the nights
from being booked, an absence leaves the lodgings open and only stops what needs someone on site. A two-week holiday
of the operator is an absence entered « à l'heure », which reads wrong. Nothing on screen says what either one blocks.

Hotel PMSs keep the same split: « out of order » (the room leaves the inventory) and « out of service » (it stays
sellable, the service is reduced) — Mews, Cloudbeds, Oracle Opera. Vacation-rental PMSs (Guesty, Smoobu, Hostaway)
only have named date blocks and nothing for an absence.

## 2. Goal

The page shows three sections in a side sub-menu — Fermetures, Absences, Vacances scolaires — each opening on what it
stops and what keeps going, then its own list and its own dialog. The school holidays take the same presentation.
No business rule changes.

## 3. Functional rules

### Page and navigation

1. The settings entry « Fermetures & absences » (whatever plugins are live) opens a page with a side sub-menu: one row per
   section, with its icon, name, one-line description and the count of current and upcoming entries.
2. Order: Fermetures, Absences, then the plugin sections (`closures.tabs`, the school holidays). Without the plugin, two
   sections remain.
3. From `md`, the sub-menu is a column on the left of the content, sticky under the page bar. Below `md`, the page
   opens on the list of sections; a section opens full width, with a back arrow to the list.
4. Each section has its own URL (`/parametres/vacances-fermetures/fermetures`, `/absences`, `/vacances-scolaires`);
   the legacy routes `/establishment-closures` and `/school-holidays` open their section.

### Each section

5. A section opens on its name, one sentence of purpose and a block « Ce qui s'arrête » / « Ce qui continue »
   (school holidays: one block « Ce que ça change »). The words are those of the mock-up. The two blocks sit side by side
   only when the content column leaves each one 240 px, otherwise they stack (at 900 px the side menu and the sub-menu
   leave about 300 px; fixed 2026-12-25 after v4.37.0).
6. Its list shows the current and upcoming entries first, each with a state « En cours » / « À venir » given by the
   server, then the past ones folded under « Passées (n) », most recent first.
7. The page bar carries the section's own add action: « Ajouter une fermeture », « Ajouter une absence »,
   « Ajouter une période ». The school holidays keep « Mettre à jour maintenant » beside their sync line.
8. Fermeture row: label, period (« du lun. 1 févr. au dim. 28 févr. 2027 inclus »), scope (« Tous les logements » or the
   lodging), number of nights. Absence row: label, period with hours, duration. School holiday row: label, the dates
   of zones A, B, C side by side, origin (« Source officielle », « Modifiée à la main », « Ajoutée à la main »).
9. An empty section shows `EmptyState` with its add action.

### Dialogs

10. One dialog per section, without the kind toggle. A saved entry never changes kind.
11. Fermeture: lodging, label, first closed day, reopening. Absence: label, departure date and hour, return date and
    hour. School holiday: label, first and last day off per zone (both included, `school-holidays` rule 2), the source notice and
    « Reprendre les dates officielles » for a period edited by hand.
12. Once its dates are valid, the dialog shows its effect: nights closed and where (fermeture); bath window, shop
    reopening, nights still bookable (absence). The effect lines come from the server (§4.3).
13. A refusal shows on the field at fault, at once: end before start, a zone with one date only, an overlap; the
    closure's existing refusals (reservation, payment request) keep their `ConflictList`. Save stays disabled while a
    refusal stands; the absence's « Déjà réservé » list warns and never blocks (`hourly-absences` rule 16).
14. (2026-12-25, loop) The closure and absence dialogs take their days from the house `DateField` (native input, `min` on the
    reopening / return), like the school-holidays dialog: one date input in the page. The closure's reopening is pre-filled
    to start + 1 whenever it is empty or no longer after the start; `establishment-closures` rule 21 (a calendar pick opening the
    reopening calendar) no longer applies, there being no second calendar to open.
15. (2026-12-25, loop) Rule 13 made true: a reservation or an open payment request on a closure's dates disables Save and hides the
    « Effet » block (the closure is refused, nothing is « bloqué dès l'enregistrement »); the absence's `GET /api/absences/conflicts`
    also answers `refusal` (the message a save of that range would give: period already over, overlap; `''` when none), printed under
    « Retour » and disabling Save with no effect line. The server stays the authority on save. Tests:
    `client/src/pages/__tests__/EstablishmentClosuresPage.blocked-save.test.jsx`, `client/src/pages/__tests__/OperatorAbsencesPage.refusal.test.jsx`,
    `server/src/tests/absence-conflicts-refusal.unit.test.js`.
16. (2026-12-25, loop) Rule 6 wording: the list's heading is « En cours et à venir », and the state (« En cours » / « À venir ») is
    the first badge of the row's badge line at every width (`client/src/components/__tests__/SectionEntries.state.test.jsx`).
17. (2026-12-25, loop) Rule 8 wording: the absence's duration badge says « durée 11 h » (« durée 6,4 jours »), so it never reads as the
    start hour of the period beside it; a school-holiday period says the year when it is not the present one (« 19 déc. 2026 → 3 janv. »)
    and a one-day period once (« 7 mai »).

18. **The session line of the absence dialog is generic** _(added 2026-12-25, loop dec3 hourly-gift-4)_. Rule 12's line is one per resource sold by the
    hour (`priceType = 'per_hour'`), under the resource's own name and with its own heat-up: « Sauna : aucune séance qui commence entre … et … ».
    A resource sold per stay gives none; an instance with no hourly resource gives none. Test: `absence-bath-effect.unit.test.js`.
19. **The core names no plugin's words** _(added 2026-12-26, loop dec3 r2, planning-11; owner decision)_. The lines « Ce qui s'arrête / continue » of the
    two sections, the absence dialog's group titles and the « Absences » empty-state purpose come from the server (`GET /api/absences/wording`; `titles`
    on `/api/absences/conflicts`). The core words only the nights (« Réservation des nuits : site, plateformes et iCal », « Nuits retirées du taux
    d'occupation », « Refusée s'il existe déjà une réservation sur ces dates », « Réservation des nuits, partout », « Ce qui est déjà réservé est
    honoré »); each live plugin adds its own through `ctx.absenceWording({ order, closures, absences, groups })` (hourly-resources 10: séances;
    guest-app 20: boutique, « Commandes à livrer »; gift-vouchers 30: « Vente des bons cadeaux »), placed between the core's lines by `order`.
    « Absences » is in the sub-menu only when a live plugin answers `ctx.absenceImpact`; without one it is not listed and its URL returns to the page
    root. With every plugin on the screen reads as before, word for word and in the same order. Tests: `closures-wording.unit.test.js`,
    `SeasonsClosuresPage.wording.test.jsx`.

## 4. Architecture

Rules, tables and endpoints of `establishment-closures`, `hourly-absences` and the school-holidays plugin are kept.
The server adds the state and the dialog's effect lines so the client computes nothing (CLAUDE.md §6.0).

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| controllers | `server/src/domains/calendar/controllers/establishmentClosuresController.js` | T | Rule 6: `status` (`current`/`upcoming`/`past`), `periodLabel`, `nights` on each row; rule 12: effect lines on `/conflicts`. |
| controllers | `server/src/domains/calendar/controllers/operatorAbsencesController.js` | T | Rule 6: `status`, `durationLabel`; rule 12: bath window and shop reopening on `/conflicts`. |
| ports | `server/src/domains/calendar/ports/absenceImpact.js` | T | Rule 12: merges the providers' `effects` lines with the sessions and orders; rule 19: `wording()`. |
| utils | `server/src/domains/calendar/utils/closuresWording.js` | C | Rule 19: the core's nights lines, composed with the plugins' own. |
| plugins | `server/src/plugins/hourly-resources/absenceWording.js`, `server/src/plugins/guest-app/absenceWording.js`, `server/src/plugins/gift-vouchers/absenceWording.js` | C | Rule 19: each plugin's own lines, purposes and group titles. |
| hourly-resources | `server/src/plugins/hourly-resources/absenceImpactModel.js` | T | Rule 12: the bath line (window from the absence start to its end plus the longest heat-up). |
| guest-app | `server/src/plugins/guest-app/absenceImpact.js` | T | Rule 12: the shop line (orders taken, delivered from the reopening of `hourly-absences` rule 12). |
| plugin | `server/src/plugins/school-holidays/controller.js`, `server/src/plugins/school-holidays/periodView.js` | T, C | Rules 6, 8: `status`, `origin` and the zones' dates in words (`zoneLabels`) on each period. |
| utils | `server/src/domains/calendar/utils/closureView.js`, `server/src/domains/calendar/utils/operatorAbsenceRules.js` | C, T | Rules 6, 8, 12: the state, the period, the nights, the duration and the closure effect lines. |
| sdk | `server/src/plugins/sdk/coreServices.js` | T | Rule 12: merges the providers' `effects` (SDK minor). |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| components | `client/src/components/SectionNav.jsx` | C | Generic side sub-menu (rows icon + name + description + count; list on xs). |
| components | `client/src/components/SectionEffects.jsx` | C | The section's head and the « Ce qui s'arrête / Ce qui continue » block. |
| components | `client/src/components/SectionEntries.jsx`, `client/src/components/SectionGlyph.jsx`, `client/src/components/EffectLines.jsx` | C | The list (current and upcoming, past folded, empty state), the icon tile, the dialog's « Effet » lines. |
| constants | `client/src/constants/closuresSections.js` | C | The icons and fixed words of the two core sections (the lines come from the server, rule 19). |
| pages | `client/src/pages/SeasonsClosuresPage.jsx` | T | Rules 1-4: sections, URLs, sub-menu in place of `PageTabs`. |
| pages | `client/src/pages/EstablishmentClosuresPage.jsx` | T | Closures only: list (rules 6, 8), dialog (rules 10-13). |
| pages | `client/src/pages/OperatorAbsencesPage.jsx` | C | Absences, moved out of the closures page, with `AbsenceFields`. |
| components | `client/src/components/AbsenceFields.jsx` | T | Labels « Départ » / « Retour », effect lines. |
| plugin | `client/src/plugins/school-holidays/SchoolHolidaysPage.jsx`, `client/src/plugins/school-holidays/SchoolHolidayFormFields.jsx`, `client/src/plugins/school-holidays/SchoolHolidaysSyncLine.jsx`, `client/src/plugins/school-holidays/countCurrent.js` | T, C | Same presentation (rules 5-9, 11, 13); the year timeline and the sync banner are gone. |
| constants | `client/src/constants/settingsMenu.js`, `client/src/constants/settingsKeywords.js` | T | Entry name, search words (« Absence », « Congés », « Vacances »). |
| app | `client/src/App.jsx` | T | Section routes, legacy redirects. |

**Component reuse declaration:** consumes `PageActionBar`, `FormDialog`, `ConflictList`, `EmptyState`, `StatusBadge`,
`LoadingState`, `ErrorAlert`, `DateField`, `TimeField`; creates `SectionNav` and `SectionEffects`.
`docs/architecture/model.mjs` gains the new files; the plugin and the SDK (if touched) take a `versions.d/` fragment.

### 4.3 API contract

| Method | Endpoint | Change |
|---|---|---|
| GET | `/api/establishment-closures` | Each row adds `status`, `periodLabel`, `nights`. |
| GET | `/api/establishment-closures/conflicts` | Adds `effects: [string]`. |
| GET | `/api/absences` | Each row adds `status`, `durationLabel`. |
| GET | `/api/absences/conflicts` | Adds `effects: [string]`, `titles: { sessions?, orders? }` (rule 19). |
| GET | `/api/absences/wording` | Rule 19: `{ closures: { stops, goes }, absences: null \| { stops, goes, emptyMessage } }`. |
| GET | school holidays list | Each period adds `status`, `origin`, `zoneLabels`. |

The `closures.tabs` slot now describes a section: `key`, `label`, `description`, `Icon`, `tone`, `addLabel`, `order`, `Component` (props `addRef`, `onChanged`), `fetchCount()`.

## 5. Data model

No change.

## 6. UI / UX

Mock-up and summary: `docs/specs/2026-12-25-closures-absences-split.html`.

- **Desktop (`md+`):** sub-menu column 260 px, content up to 900 px; the selected row is a white tile.
- **Mobile (`xs`):** list of the three sections; a section full width, add action at the bottom (thumb rule), dialogs
  full screen, absence date and hour side by side, school zones stacked.

## 7. Test plan

### Server unit tests
- [x] `server/src/tests/closures-absences-status.unit.test.js` (6): rule 6 (state at the edges, Paris day), rules 8 and 12 lines.
- [x] `server/src/plugins/school-holidays/tests/period-status-origin.unit.test.js` (3): rule 6, origin, rule 8 zone labels.
- [x] `server/src/plugins/hourly-resources/tests/absence-bath-effect.unit.test.js` (1) and `server/src/plugins/guest-app/tests/absence-shop-effect.unit.test.js` (2): rule 12 lines of the providers.

### Client tests
- [x] `client/src/pages/__tests__/SeasonsClosuresPage.section-nav.test.jsx` (6): rules 1-4, 7.
- [x] `client/src/pages/__tests__/OperatorAbsencesPage.dialog.test.jsx` (9): rules 5-6, 8-13 (moved from the hourly-absence test).
- [x] `client/src/pages/__tests__/EstablishmentClosuresPage.list-effects.test.jsx` (3): rules 5-6, 8, 10, 12.

### Manual UI verification
- [ ] Each section at 600, 900, 1200 px; legacy URLs; a closure refused by a reservation.

## 8. Out of scope

- Any change to what a closure, an absence or a school holiday blocks.
- Absence per lodging, recurring absences, absences on the planning.

Deviation, rule 13: an overlap between two absences or two closures is refused by the server on Save and shown in the dialog
(an alert for an absence, the closure's `ConflictList` and error for a closure), not as the entry is typed; the other refusals
(end before start, a zone with one date, a missing label) are shown under their field at once.

## 9. Open questions

_None._

### Resolved

- 2026-12-25 — Adrien chose, from the mock-up: section name « Absences »; sub-menu inside the page, left column with
  description and count; settings entry « Fermetures & absences »; order Fermetures, Absences, Vacances scolaires; past
  entries folded under « Passées »; the « Ce qui s'arrête / Ce qui continue » block always shown.
