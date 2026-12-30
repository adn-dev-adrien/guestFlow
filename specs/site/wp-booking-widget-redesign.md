# WordPress booking widget — unified redesign (calendar-driven dates, steppers, resources)

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/wp-booking-widget-redesign` |
| **Created** | 2026-07-20 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

The lodging pages of the showcase WordPress site currently stack **two overlapping booking widgets**:

1. The **`guestflow/booking` block** (repo plugin `integrations/wordpress/guestflow-booking`): live quote + Qonto online payment, but native `type=date` inputs, bare `type=number` fields for guests and option quantities, no resources, and an inconsistent option presentation (plain rows vs. framed cards with a yellow « À planifier avec l'hôte » note on every `showsPlanningCard` option).
2. The **`gf-booking.php` mu-plugin** (Pi volume only, un-versioned): a range-select availability calendar + booking popup with steppers and resources — but no online payment, and its own duplicate REST proxy.

User feedback: options presentation is not uniform, too small, not visible enough; quantity inputs are ugly and not user-friendly; resources (notably the **bain nordique**) are missing from the widget; the scheduling note should move from breakfast/trapper-meal options to the bain nordique; dates must be selectable **only** on the calendar (read-only date fields) and must never allow an unavailable range.

## 2. Goal

One single, professional booking widget on each lodging page: pick the dates on an availability calendar, configure the party and the options/supplements with elegant stepper controls, see the live quote, and pay online — with the bain nordique bookable and clearly marked as « à planifier avec l'hôte ».

## 3. Functional rules

### Dates
1. The widget embeds its own 2-month availability calendar (prev/next navigation). Arrival is picked first, then departure. *Amended 2026-09-23 (rule 24): a complete range is no longer thrown away by the next click — the arrival anchors the selection until it is clicked again or the dates are cleared.*
2. Past dates and taken nights are disabled. A departure pick that would span a blocked night is refused client-side (`rangeHasBlocked`) — *amended 2026-09-23 (rule 25): refused, not hidden; the date stays clickable and lands a new arrival* — and the server quote remains authoritative: `available === false` or `minNightsBreached` keeps the submit button disabled. **No unavailable range can ever be submitted.** *Amended 2026-10-19 (`specs/site/booking-drawer-friction.md` rule 10): against a GuestFlow that serves `arrivals`, a date that can neither start a stay nor end the current one is closed like a taken night.*
3. The « Arrivée » and « Départ » fields are **read-only displays**, filled exclusively from the calendar. No manual typing. The date is written **in figures** (`28/09/2026`) — amended 2026-09-23: the two fields sit side by side in a 560 px drawer, where « 28 septembre 2026 » was clipped mid-word.
4. Min-nights violations show the server's `minNights` message under the calendar. **That message must survive the calendar re-render** (rule 19). *Amended 2026-09-23 (rule 26): the refused period stays on screen instead of being cleared.* *Amended 2026-10-19 (`specs/site/booking-drawer-friction.md` rules 11-12): the minimum is shown before it is breached — departures under it are hatched « min. N » and refuse the tap, and the hint names the earliest departure.*
5. Arrival/departure **time** selects (defaults from the property's `defaultCheckIn`/`defaultCheckOut`) are kept, as in the current popup.

### Guests
6. Adultes (min 1) / Ados (12–18) / Enfants (2–12) / Bébés (0–2) are configured with **stepper controls** (− value +), age range as a small subtitle. No free-text number inputs. *Amended 2026-10-19 (`specs/site/booking-drawer-friction.md` rule 7): the travellers block comes first, above the calendar.* *Amended 2026-12-28 (same spec, rule 23): it comes after the calendar, unfolded.*

### Options & supplements — one uniform list
7. Options and resources render in **one visually uniform list**, every row with the same layout: **title left (with age/unit subtitle), price + unit label in italic to its right, stepper far right**. No mixed plain/framed rows.
8. Option unit labels (`priceUnitLabel`, `quantityLabel`) keep coming from the backend as-is (existing contract, `specs/site/public-planning-options.md`).
9. **The « À planifier avec l'hôte. » note is no longer shown on options** (petit déjeuner, repas des trappeurs…), even when `showsPlanningCard` is true. Their « Nombre de séances » quantity label stays. *(Amended 2026-09-23: the note was shortened from « À planifier avec l'hôte — nous vous contacterons pour convenir de l'horaire. » — two lines of reassurance where the row needed a label.)*
10. **Resources are fetched and displayed** (public API `GET /properties/:id/resources`, live since PR #161). The **bain nordique** (priceType `per_hour`) shows the scheduling note under its row. The note flag is **computed server-side** (`showsSchedulingNote`), not hardcoded in the plugin.
    **Pricing rule (bug discovered & fixed at implementation)**: the engine only priced hourly-scheduled resources (`showsPlanningCard` + `per_hour`) from planned **sessions**, silently dropping a bare quantity — so the site could never bill the bain nordique. Under `planningCardAsQuantity` (public flow) with no sessions, the engine now bills the quantity as hours at the day rate (unscheduled, « à planifier avec l'hôte »), mirroring the existing planning-card **options** rule. Sessions keep precedence when present; the admin/fiche flow is unchanged.
11. Resource unit/quantity labels are computed server-side like options' (`per_hour` → « par heure » / « Nombre d'heures », `per_stay` → « pour le séjour », etc.).
12. The **cot resource is not listed** with the supplements: as in the current popup, a « Lit(s) bébé souhaité(s) ? (gratuit, selon disponibilité) » stepper appears only when Bébés ≥ 1 (max = number of babies) and is sent as the devis `babyBeds` field — not as a resource line. *Amended 2026-09-25: the widget recognises it by the API's `isBabyBed` flag (`specs/site/translation-catalogue.md` rule 22), not by matching « Lit bébé » on the payload. It matched the name until the translation catalogue started serving « Baby bed » to an English page, and the cot then appeared among the extras for every English visitor, babies or none. The name test survives only as the fallback for a GuestFlow older than the flag — the plugin updates itself from its own manifest, so it can run ahead of the server.*
    > *Amended 2026-12-07 (specs/options/baby-bed-count-independent.md): the stepper appears as soon as Bébés + Enfants ≥ 1; its bound is the last quote's `babyBeds.available`, else the cot's `stock`, else (a GuestFlow older than both) the babies; it goes back to 0 when the party empties. Connector 1.34.0.*
13. Selected resources are included in `/quote` and `/booking-requests` payloads (`resources: [{resourceId, quantity}]`) and their totals rendered in the summary (`resources[]`, `resourcesTotal`), including the « Offert » case.
14. Options with a `description` keep the ⓘ toggle behavior.

### Refusals must say why (amended 2026-09-23)
19. A refusal written under the calendar **outlives the re-render that follows it**. `renderCal()` resolves availability asynchronously and then writes its own « Sélectionnez votre date de départ » nudge; a caller that set an error first had it wiped one microtask later. The hint is therefore passed INTO `renderCal(hint)` and applied after the months are drawn. Applies to both refusals that clear a selection: `minNightsBreached` and a range containing a blocked night.
> **Sans test** — ordonnancement interne à `view.js`, que ce dépôt n'exécute pas ; vérifié §7 point 6 (le message survit à la re-construction du calendrier).
20. An error hint scrolls itself into view (`block: 'nearest'`). The calendar is two months tall on a phone: a date picked low in the grid can leave the message off-screen, which is the same as not writing it.
> **Sans test** — `scrollIntoView` dans un conteneur défilant, sans harnais ici ; vérifié à l'œil sur l'écran 1, le message reste sous le calendrier.

### What a stay gets for free (added 2026-09-23)
21. An hourly resource whose property offers part of it (`property_resource_prices.freeMinutes` — the nordic bath's hour) **says so on its own row**, above the scheduling note: « 1 h offerte par séjour ». The engine already billed that hour at 0 €; nothing in the funnel said it, so the visitor read « 30,00 € · par heure » and believed every hour was charged.
> **Sans test** — le rendu vit dans `view.js` ; la phrase qu'il affiche est produite et testée côté serveur (`server/src/tests/public-resource-free-allowance.unit.test.js`). Rendu vérifié §7 point 8.
22. The summary names the free share of a partly-offered line (« Bain nordique ×2 · 1 h offerte ») and writes **« Offert »**, not « 0,00 € », for a line that costs nothing.
> **Sans test** — même partage que la règle 21 : `offeredNote` est testé côté serveur, le rendu du récapitulatif est vérifié §7 point 8.
23. Both sentences are **written by the server** (`freeLabel` on the catalogue projection, `offeredNote` on the quote line) — raising the allowance in GuestFlow changes the website copy with no plugin release. The site never derives an allowance from `quantity − billedQuantity` itself.

### Changing your dates without starting over (added 2026-09-23)
24. Once an arrival is set, **every later date is a departure** — whether a departure was already chosen or not. The stay is lengthened or shortened in one click and the arrival never moves on its own. Clicking the **arrival itself** clears both dates and asks for an arrival again; a date **before** the arrival sets a new arrival. Before this, any click on a complete range restarted from the arrival, so extending a stay by one night meant rebuilding the whole selection with nothing on screen saying so.
> **Sans test** — logique de `onPick` dans `view.js`, qu'aucune suite de ce dépôt n'exécute ; vérifiée §7 points 9 et 12 (banc d'essai puis site réel).
25. Only past dates and **nights that are actually taken** are disabled. A date sitting before the arrival, and a date whose range would cross a taken night, stay clickable: the first sets a new arrival, the second sets one too and says why (`rangeBlocked`). Closing them made the calendar look dead from the first taken night onwards, with no visible way back.
> **Sans test** — rendu des cases dans `view.js` ; vérifié §7 point 9 (10 oct. et 22 oct. cliquables, une nuit prise ne l'est pas).
26. A min-nights refusal **keeps the chosen period on screen**: the hint carries the server's `minNights` message followed by « Cliquez une date plus tard pour allonger le séjour. », the summary repeats the server's message, and the submit stays disabled. Clearing the departure moved the page under the visitor 400 ms after their click — and the next click then had to rebuild what they had just chosen.
> **Sans test** — enchaînement devis → rendu dans `view.js` ; vérifié §7 points 9 et 12 (1 nuit sur un minimum de 2, période conservée, bouton refusé).
27. A **« ✕ Effacer » button sits beside the read-only date fields**, disabled while there is nothing to clear. It is the second way out of a selection — the first being a click on the arrival — and the one a visitor can see without guessing.
> **Sans test** — bouton rendu par `view.js` ; vérifié §7 points 9, 11 et 12 (désactivé à vide, vide les deux champs, lisible à 420 px).
28. The hint under the calendar **always says what the next click does**: « Sélectionnez votre date d'arrivée », « Sélectionnez votre date de départ », or « Cliquez une autre date pour changer le départ, ou l'arrivée pour recommencer. » once the range is complete.
> **Sans test** — chaîne d'affichage de `view.js` ; vérifiée §7 points 9 et 12.

### Design
15. Typography and controls sized for confident reading (~1rem titles, ≥44 px touch targets), consistent with the site's brand green; stepper buttons visibly tappable (the mu-plugin's `.gf-step` look is the starting point, polished).
16. Fully responsive: steppers and price stay on one row on mobile; calendar months stack; no horizontal scroll.

### Consolidation
17. The `guestflow/booking` block becomes the **only** widget: once deployed, the `.gf-book` mu-plugin div is removed from pages 68/69 (Pi content edit) so a single calendar + form remains. The standalone `guestflow/calendar` block and the mu-plugin file itself are untouched (inert without its target div).
18. The Qonto payment flow (full & deposit modes, return-page polling) is unchanged.

**Edge cases:**
- All nights blocked in the visible window → calendar still navigable, no selectable arrival; since
  2026-10-19 « Prochaine disponibilité » offers the first free night (rule 30).
- Quantity of a progressive-price option stays capped at the party size (existing rule).
- Babies decreased below requested baby beds → baby-beds quantity clamps down (existing popup rule).
  *Amended 2026-12-07 (specs/options/baby-bed-count-independent.md): babies no longer bound the count; it is cleared only when no baby and no child remain.*
- API unreachable → existing `unavailable` error state.

### UI/UX review 2026-10-18 (added 2026-10-19, plugin v1.16.0)

> Decisions 2 and 4 of the review (`docs/rapports/2026-10-18-ui-ux-review.html`, mocks 1 and 3);
> decision 3 (refusal field by field) and decision 16 (one accent) are rules 28–29 of
> [wordpress-plugin.md](wordpress-plugin.md).

29. **The chosen stay always reads as selected** (decision 2). Every `:hover` style of the engine
    sits under `@media (hover: hover) and (pointer: fine)`, and the day hover excludes the chosen
    edges: a touch screen keeps `:hover` on the cell last tapped, and the departure just chosen was
    painted with the pale hover tint under white text (≈ 1.3 : 1) instead of the accent. Days and
    buttons answer on press (`:active` scale .94–.98, 100–120 ms), with no browser tap highlight and
    `touch-action: manipulation`; the arrival and departure are filled with the accent, the nights
    between at 15 %. A re-render of the grid gives the focus back to the day that held it.
    *Review of PR #722 (2026-10-19):* the un-versioned `gf-booking.php` still on the Solio Pi prints
    `.gf-cal-day:hover:not(:disabled)` (specificity 0,3,0), which beat the plugin's
    `button.gf-cal-day.gf-edge` (0,2,1) under iOS's sticky hover — the exact defect of decision 2.
    The plugin doubles the class (`button.gf-cal-day.gf-edge.gf-edge`, same for `.gf-range`,
    0,3,1) so the stay wins whatever that file prints; no deployment needed. A test computes the
    specificities from the stylesheet.
30. **« Prochaine disponibilité »** (decision 2). When the two months on screen hold no bookable
    arrival from today on, the calendar shows GuestFlow's `nextAvailableDate` (public-api.md,
    availability — the first bookable arrival on or after the window, up to a year ahead, computed by
    the server with the engine's minimum/maximum stay and arrival/departure days: a free night the
    quote would refuse is not one). The date comes from the availability answers already received
    (the one that loaded the window says it); only a window with no free cell and no answer about it
    asks once more. A box above the months says « Prochaine disponibilité : mercredi
    31 mars 2027 » with « Voir », which moves the calendar to that month; the « Sélectionnez votre
    date d'arrivée » prompt is cleared meanwhile (nothing can be picked). A GuestFlow without the
    field answers without it: no box, the calendar behaves as before. After « Voir » the focus lands
    on the announced day (the button it was on is rebuilt away). The month strip slides 18 px
    the way the arrow points (220 ms, `cubic-bezier(.2,.8,.2,1)`), a cross-fade under
    `prefers-reduced-motion`. « ‹ » is disabled on the current month. The summary's placeholder
    follows the next click like the calendar hint (`defaultHint()`), instead of always asking for
    the arrival.
31. **Distinct day states** (decision 2), in the booking widget and the calendar block: a free day
    on the accent tint; a **taken** night struck through on a light hatch (it is information); a
    **past** day a muted figure with no background and no strike (it is noise, and is no longer read
    « indisponible »); the stay in the accent. A legend under the hint names « Libre », « Pris »,
    « Votre séjour ».
32. **Total and button within thumb's reach** (decision 4, « sur téléphone »). On a phone — a coarse
    pointer or a viewport of 600 px at most — and below 900 px of block width (a container query on
    the block wrapper `.gf-booking-block`), a translucent bar
    (`backdrop-filter`, solid under `prefers-reduced-transparency`, padded with
    `env(safe-area-inset-bottom)`) is pinned to the bottom of the block with `position: sticky` —
    scoped to the block, never `fixed`, so it cannot fight a theme's own sticky header or button. It
    shows the server's total (`totalStayPrice`, cross-faded on change, tabular figures) with
    « 3 nuits · taxe de séjour incluse », or the next step while there is no quote; and one button
    that follows the step: « Choisir les dates » scrolls to the calendar, « Continuer » scrolls to
    the contact form, then — once the form is in view — the submit's own label and state (« Envoyer
    la demande », « Payer en ligne »…), which submits. The in-flow button is hidden while the bar
    shows. The bar is the block's last child and shows only as a direct child of `.gf-booking`: the
    Solio drawer, which re-homes the children in its own screens with its own bar
    ([site-booking-drawer.md](site-booking-drawer.md) rules 4–7), never shows a second one; its
    button is a `.gf-cta`, never a `.gf-btn`, which the drawer reads as « the engine's submit ». The
    arrival and departure times move to a row of their own (« Heure de départ » used to wrap alone).
    A narrow block on a desktop (fine pointer, wide viewport) keeps its button in the flow and no bar.
    *Review of PR #722 (2026-10-19):* a theme ancestor with `overflow: hidden` (often
    `overflow-x: hidden` on a page wrapper) defeats `position: sticky`. The script detects such an
    ancestor that does not itself scroll (the body counts only when the root clips too) and then
    pins the bar to the viewport (`.is-floating`, `position: fixed`, safe-area padding) while the
    block is on screen and the bar's own place, held by an empty `.gf-bar-anchor` of the same height,
    is still below; when that place is fully in view the bar returns to it. Two IntersectionObservers
    drive it; re-checked on resize.
33. **On a wide block the summary is a card that follows the scroll** (decision 4, desktop). From
    900 px of block width the block becomes a two-column grid; the summary takes the right column
    (340 px), `position: sticky`, spanning every row of the left one (`--gf-rows`, set by the
    script), with « Votre séjour », the dates, the lines, the total and its own button; under a theme's
    sticky header the card's offset is `--gf-sticky-top` (default 1 rem, set by the site); the bar and
    the in-flow button are hidden. The children stay flat (no wrapper), so the drawer's reading of
    them is unchanged; outside a `.gf-booking` the card's heading and button are hidden.

34. **The month strip scrolls itself** (loop dec3 site-1). `renderChips` centres the active chip with `calChips.scrollLeft`, never `scrollIntoView`: that call also scrolls the closed drawer's `overflow:hidden` body and left it blank. Test: `wordpress-loop-site-fixes.unit.test.js`.

35. **Opened on a closed season, the calendar starts at the reopening** (2026-12-28, L'Estiva closed for the winter). When the
    calendar first renders with no stay picked (no dates from the link nor from the kept form) and its two months hold no
    bookable arrival, it opens straight on the month of the server's `nextAvailableDate` (rule 30), capped at the horizon,
    instead of showing the rule-30 box: the arrival prompt stays, the focus does not move. Only that first render: the
    arrows and month chips then go back freely, and a closed window reached that way shows the rule-30 box. Same for
    every property. Test: `client/src/__tests__/wordpress-connector/wordpress-booking-view.calendar-states.test.js`.

---

## 4. Architecture

> Fat backend, thin frontend: unit labels and the scheduling-note flag are computed in the server projection; the widget renders server strings verbatim. The calendar/steppers are pure UI state; availability and pricing decisions stay server-side (`/quote`).

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/pricing/utils/` | `server/src/plugins/website-booking/publicProjections.js` | T | `toPublicResource`: add `priceUnitLabel`, `quantityLabel`, `showsSchedulingNote` (true for `per_hour` resources). **2026-09-23**: `freeLabel` on the catalogue, `billedQuantity` + `offeredNote` on the quote line, worded by `hoursLabel` / `resourceFreeLabel` / `resourceOfferedNote` / `offeredAgreement` (rules 21-23) |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing.js` | T | Hourly-scheduled resources: under `planningCardAsQuantity` with no sessions, bill the bare quantity as hours (rule 10) |
| `server/src/tests/` | `server/src/plugins/website-booking/tests/public-projections.unit.test.js` | T | Resource projection fields (labels + scheduling-note flag, 3 new cases) |
| `server/src/tests/` | `server/src/tests/planning-card-public-pricing.unit.test.js` | T | Hourly-resource public pricing (4 new cases: quantity billed, qty 0, sessions precedence, admin unchanged) |
| `server/src/tests/` | `server/src/plugins/website-booking/tests/public-resource-free-allowance.unit.test.js` | C | **2026-09-23** — the wording of the free allowance and its agreement (9 cases) |
| routes/controllers | — | — | (none — `/resources`, `/quote`, `/booking-requests` already support resources) |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/nextAvailability.js`, `server/src/plugins/website-booking/controllers/publicCatalogController.js`, `server/src/plugins/website-booking/publicProjections.js` | C/T | **2026-10-19** — `nextAvailableDate` on the availability payload (rule 30) |
| `server/src/plugins/website-booking/tests/` | `server/src/plugins/website-booking/tests/public-next-availability.unit.test.js` | C | **2026-10-19** — 10 cases (in window, from today, closed season, none within a year, past window, projection; review: isolated night under a 2-night minimum, the covering season's minimum, Saturday arrivals, a departure-day rule met by a longer stay) |

### 4.2 WordPress plugin (`integrations/wordpress/guestflow-booking/`)

| File | T/C | Responsibility |
|---|---|---|
| `integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php` | T | New cached route `GET /properties/:id/resources` |
| `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php` | T | New i18n strings (calendar hints, steppers, supplements, baby beds). **2026-09-23**: `toBeScheduled` shortened (rule 9) |
| `integrations/wordpress/guestflow-booking/blocks/booking/view.js` | T | Embedded availability calendar (range select, ported from the mu-plugin), read-only date displays, time selects, steppers, unified option+resource rows, resources in quote/booking payloads, `babyBeds`. **2026-09-23**: `frDate` in figures (rule 3), `renderCal(hint)` (rules 19-20), free-allowance rendering (rules 21-22). **2026-10-19**: day states + focus kept (rules 29, 31), `nextFreeFrom` / `renderNextFree` / `jumpTo` (rule 30), times row, `setSubmit` + bar (rule 32), summary card (rule 33) |
| `integrations/wordpress/guestflow-booking/assets/style.css` | T | Redesigned widget styles (calendar, steppers, rows, summary). **2026-09-23**: `.gf-line-free` (green, so an offer never reads as the amber warning of `.gf-line-note`). **2026-10-19**: hover gated, press feedback, `.gf-past` / `.gf-taken` / legend / `.gf-cal-next`, month slide, `.gf-bar`, wide grid + sticky summary card (rules 29–33) |
| `integrations/wordpress/guestflow-booking/blocks/calendar/view.js` | T | **2026-10-19**: `.gf-past` for past days (rule 31) |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/index.js`, `server/src/plugins/sdk/coreModules.json`, `server/src/plugins/sdk/version.js` | T | **2026-10-19** (review of PR #722): core module `changeover` and `pricing.calculateBaseStayPrice` exposed, SDK 1.3.0 (rule 30) |
| `integrations/wordpress/guestflow-booking/readme.txt` / `integrations/wordpress/guestflow-booking/guestflow-booking.php` | T | Version bump |

### 4.3 WordPress content (Pi, after plugin deploy)

- Pages 68 & 69: remove the `<div class="gf-book" data-property="…">` block (single-widget consolidation).

### 4.4 Client (`client/src/`)

None — GuestFlow app untouched.

## 5. Data model

No schema change.

## 6. UI / UX

- Widget order: calendar → read-only date recap → time selects (own row since 2026-10-19) → Voyageurs (steppers) → Options & suppléments (uniform rows, bain nordique with scheduling note) → summary (with Suppléments line) → contact → pay button → sticky bar.
- Mobile (≤600 px): months stack vertically; each row keeps title on the left and stepper on the right, subtitle wrapping under the title. Since 2026-10-19, below 900 px of block width: the bottom bar with the total and the step button (rule 32), the in-flow button hidden; touch has no hover state, only press feedback (rule 29).
- Wide block (≥ 900 px of block width): two columns, the summary as a sticky card with its own button (rule 33).
- Closed window: « Prochaine disponibilité » box above the months with « Voir » (rule 30). Legend under the hint (rule 31).
- Desktop reference: current mu-plugin popup + Valsoyo booking pages for the level of polish.

## 7. Test plan

- **Server unit tests** (suite: 2096 pass): resource projection labels + `showsSchedulingNote` (3 cases) and hourly-resource public pricing (4 cases — quantity billed at day rate, qty 0 dropped, sessions precedence, admin flow unchanged).
- **Manual (WP on the Pi, plugin copied via docker cp)**:
  1. Dates only selectable on the calendar; date fields not editable; blocked range refused; min-nights message.
  2. Bain nordique visible with note + hourly label; petit déjeuner & repas des trappeurs without note; quote updates with resources; « Offert » rendering.
  3. Baby-beds stepper appears only with Bébés ≥ 1, capped, sent as `babyBeds`.
     *Amended 2026-12-07 (specs/options/baby-bed-count-independent.md): appears with Bébés + Enfants ≥ 1, capped by the free cots.*
  4. Qonto payment button states (full & deposit) unchanged.
  5. Mobile + tablet + desktop rendering.
- **2026-09-23 — changing one's dates (rules 24-28)**, verified twice: in a local harness that loads the plugin's real `view.js`, `runtime.js` and `style.css` against a stubbed API (2-night minimum, nights 17-19 October taken), then against `domainesolio.com/la-granja/` with the engine, the drawer and the new i18n strings substituted locally.
  9. Harness: arrival → departure → a later date lengthens the stay, an earlier one shortens it, a date before the arrival becomes the new arrival, a click on the arrival clears both, the ✕ clears both, a taken night refuses, a range crossing one lands an arrival with its message. No console error.
  10. Harness: a 2-night pick on a 3-night minimum keeps `12/10/2026 → 14/10/2026` on screen with « Séjour trop court (minimum 3 nuits). Cliquez une date plus tard pour allonger le séjour. », the summary showing the same refusal and « Réserver » disabled; clicking the 16th prices 4 nights and enables it.
  11. Harness at 390 px and on the site at 420 px: no horizontal scroll, ✕ button 44 px tall, date fields whole.
  12. Live site (La Granja, 2-night minimum): 1 night refused with both dates still filled and the drawer's « Suivant » grey carrying the engine's sentence; extending to 4 nights enables it; ✕ empties the two fields and greys « Suivant » again.
  13. Live site: the selected period is **visible** — arrival and departure in ocre, nights in between tinted — and the refusal is red (see `specs/site/site-booking-drawer.md` rules 14-15).
- **2026-09-23 amendments — verified on the live site** (Playwright against `domainesolio.com/la-granja/`, the drawer/engine/API payloads substituted locally):
  6. A 1-night pick on a 2-night minimum leaves « Séjour trop court (minimum 2 nuits). » under the calendar **and** under the drawer's next button, instead of « Sélectionnez votre date de départ ».
  7. Date fields read `28/09/2026` / `03/10/2026`, whole, at 420 px.
  8. The nordic bath row carries « 1 h offerte par séjour »; the summary reads « Bain nordique ×2 · 1 h offerte — 30,00 € », and a fully offered line reads « Offert ».

- **2026-12-28 — rule 35**: `wordpress-booking-view.calendar-states.test.js` (opening on two closed months lands on the reopening month with no box; the rule-30 box and « Voir » tested after going back with « ‹ »; refused free cells also jump).
- **2026-10-19 — UI/UX review (rules 29–33)**:
  - `client/src/__tests__/wordpress-connector/wordpress-booking-view.calendar-states.test.js` (4: past vs taken + legend + « ‹ » disabled; edges pressed and focus kept; « Prochaine disponibilité » from the server date, « Voir » jumps there; older server → no box), `wordpress-booking-view.sticky-bar.test.js` (5: bar before dates, quoted bar total + « Continuer » + not a `.gf-btn`, bar last child + `--gf-rows`, summary card heading/dates/button refusing like the main one, times row), `server/src/tests/wordpress-connector/wordpress-plugin-engine-colours.unit.test.js` (rule 29: hover gated, edge above hover), `public-next-availability.unit.test.js` (rule 30).
  - Review of PR #722: `calendar-states` +2 (refused free cells still get the box, a bookable arrival in the window gets none) and the first box test now checks the answer is reused and the focus lands on the announced day; `sticky-bar` +2 (floats under an `overflow-x: hidden` wrapper and returns to its place, never floats without one) and every child marked `.gf-engine`; `wordpress-plugin-engine-colours` (legacy-hover specificity, phone-only bar); `public-next-availability` +4.
  - Browser (Playwright, local harness with the real assets, GuestFlow on a neutralised Solio copy) at 390 / 900 / 1280: Aventura lodge in October shows « Prochaine disponibilité : mercredi 31 mars 2027 », « Voir » lands on March–April 2027; a tapped departure (touch emulation) and a clicked one under the mouse both read accent on white; the bar reads « 463,12 € · 4 nuits · taxe de séjour incluse · Continuer », then « Envoyer la demande » at the form; 1280 wide shows the sticky card; no horizontal scroll at 390 or 900. A simulated Solio drawer shows no engine bar.

## 8. Out of scope

- Any GuestFlow app UI change.
- Retiring the `gf-booking.php` mu-plugin file or its REST namespace (left inert).
- The standalone `guestflow/calendar` block and the availability search banner.
- OTA listings copy.

## 9. Open questions

1. ~~Bain nordique quantity unit~~ — **Resolved 2026-07-20**: `per_hour` → « Nombre d'heures », 30 € / heure (live data).
2. ~~Single-widget consolidation~~ — **Resolved 2026-07-20**: validated; the inline block becomes the only widget, the popup flow is removed from the pages.
