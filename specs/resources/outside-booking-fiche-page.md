# Outside booking fiche — a full page, opened where you are; its arrival reached like a stay's

| Field | Value |
|---|---|
| **Status** | Approved |
| **Branch** | `feature/outside-booking-fiche-page` |
| **Created** | 2026-12-01 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Maquette** | `docs/rapports/2026-12-01-outside-booking-fiche.html` |

---

## 1. Context

A booking of an hourly resource made **outside a stay** (the bain nordique for an outside guest) has two screens today:

- **The editor** — `ResourceBookingDialog`, a dialog that only exists inside Calendrier › Ressources
  (`ResourcePlanningPage`). To open it from the Planning, the card navigates to
  `/resource-planning?booking=<id>&resource=<id>&date=<d>` (amendment 2026-11-13 of
  `plugins/plugins-phase-3c-hourly-resources.md`): the page moves to the booking's resource and week, then opens the dialog.
  Closing it leaves the operator on Calendrier › Ressources, not on the Planning they came from.
- **The « Passage » page** — `OutsideBookingPage` at `/passages/:bookingId`
  (`gift-vouchers/gift-voucher-campaigns.md` rule 53): read-only (client, session, sales, payments, terms, arrival,
  history), reached from the Calendrier, the gift vouchers, the arrival SAS and a small « Ouvrir la fiche » link on the
  planning card.

The « Arrivée » button of the planning card has the same detour: `/resource-planning?arrival=<id>`.

A stay's reservation, by contrast, has one fiche (`/reservations/:id`), a page of its own, opened from anywhere with
`?from=`, and both « Enregistrer » and « Annuler » return where it was opened.

## 2. Goal

An outside booking has one fiche, a full page like a stay's reservation: it opens directly from wherever the operator
clicked it, and closing it (back, Annuler, Enregistrer, Supprimer) returns them there. Its arrival (mini SAS) is reached exactly
like a stay's SAS: the same icon on the planning card, the same day lock for reception, and a row in « Arrivées du jour ».

## 3. Functional rules

**One fiche**

1. An outside booking has a single fiche, at `/passages/:bookingId`. It shows and edits everything: the editor's
   content (date, mini day planner, start/end, people, offered time, client, logement, notes, payment, invoice) and the
   « Passage » consultation blocks (sales, payments, terms accepted, arrival and absence, history). The dialog
   `ResourceBookingDialog` is removed.
2. A new outside booking is created on the same page, at `/passages/nouveau?resource=<id>&date=<YYYY-MM-DD>&time=<HH:MM>`.
   Without a booking yet, the consultation blocks are absent. _(Q1, decided 2026-12-01.)_
3. **The fiche takes the form of a stay's reservation fiche** (`pages/ReservationPage.jsx`), element for element, and
   drops what has no meaning for a session (decided 2026-12-01). See §6 for the map. The bar's subtitle carries the
   booking's card state (`StatusBadge`: « À encaisser », « Reste … », « Payé », « Arrivé », « Absent ») from the
   server's `cardState`. Title: `Modifier la séance` / `Nouvelle séance` on the left, the client's name and
   `<resource> · <dd/MM> · <start>–<end>` in the bar's `center` from lg, the same line as `identity` below lg — as
   `Modifier la réservation` with the client in the centre. _(Q5, decided 2026-12-01: Q4's « Bain nordique · Jean
   Dupont » lives in the centre, not in the title.)_

**Opening — directly, with its origin**

4. Every entry point navigates straight to the fiche with `?from=<the path it was opened from>`:
   - Planning: a click (or Enter/Space) on the whole outside-booking card → `from=/planning` with the day shown;
   - Calendrier: the bath items already carry `/passages/:id` from the server (`calendar-bath-sessions.md` rule 2);
     the page adds `from` as it does for reservations;
   - Calendrier › Ressources: a click on an outside booking block → `from=/resource-planning?resource=<id>&week=<monday>`;
     a click on an empty slot or « Nouvelle réservation » → `/passages/nouveau?…&from=…`;
   - gift vouchers (list and detail) and the arrival SAS « Ouvrir la fiche » keep their links; with no `from`, the
     page falls back to the browser's previous in-app entry, then to `/planning` (`navigateBack`).
5. The one-shot hand-off `?booking=&resource=&date=` of Calendrier › Ressources is removed; so is the « Ouvrir la
   fiche » link of the planning card (the whole card opens it).
6. Calendrier › Ressources keeps the resource and the week on screen in its URL (`?resource=<id>&week=<monday>`,
   replaced on each change, not pushed), so returning from a fiche lands on the same resource and week.

**Closing — back where it was opened**

7. The bar's back arrow and « Annuler » return to `from` (`navigateBackWithFrom`), whatever the fiche's state.
8. « Enregistrer » saves, then returns to `from`. _(Q2, decided 2026-12-01.)_ It stays on the fiche only when the save
   leaves something to read or do: the stored price differs from the preview (the existing « Enregistré à … —
   l'aperçu affichait … » warning), an invoice outcome to act on (`QONTO_NEEDS_ADDRESS`, refusal), a refused payment.
   A created booking that stays is replaced in the URL by its id (`/passages/<id>`, `replace`).
9. « Supprimer » (after its existing confirm) deletes and returns to `from`.
10. Unsaved changes are guarded exactly as on the reservation fiche: back arrow, « Annuler », the browser's back and a
    reload ask through `UnsavedChangesDialog` (`utils/backGuard.js`), « Rester » / « Quitter sans enregistrer ».

**Arrival — the mini SAS is reached exactly like a stay's SAS** _(decided 2026-12-01)_

11. The outside-booking planning card carries the stay card's SAS launcher (`components/ReservationCard.jsx`): a large
    icon (`ChecklistIcon` 40 px, « Accueil ») on every outside booking, whatever its day, which opens the visit's mini
    SAS (`ResourceArrivalDialog`) **on top of the planning**; closing leaves the operator on the planning, a completed
    arrival reloads the day. Once the visit is arrived the icon becomes `CheckCircleIcon` (success) « Revoir l'accueil »
    and still opens it. The small « Arrivée » button and the `/resource-planning?arrival=` route are removed. On the
    fiche, the bar's « Accueil » / « Revoir l'accueil » opens the same SAS on top of the fiche.
15. **Day window, as for a stay** (amends `sas/outside-booking-sas.md` rules 5, 6 and 51). The administrator opens and
    commits the mini SAS on any day. Reception is bound to the session's day window (`D 00:00 → D+1 04:00`, the stay
    SAS's `sasEditWindow`) and cannot reopen a done visit: the server resolves `arrivalSasLock`
    (`null | 'done' | 'past' | 'future'`) through `sasEditWindow.sasLockReason`, ships it in the reception payload only
    (an admin payload carries none, as `utils/receptionView.js` does for stays), and refuses a reception commit outside
    it (`403`, same codes as the stay SAS). `409 ARRIVAL_NOT_TODAY` no longer applies to the administrator.
16. **Done state.** Every booking payload carries `arrivalSasDone` (the visit is arrived), which draws the green check.
    `actions.arrive` is replaced by this pair (`arrivalSasDone` + `arrivalSasLock`); `actions.noShow` is unchanged.
17. **Locked icon.** When `arrivalSasLock` is set the icon is greyed, stays focusable, and its tooltip gives the reason
    from `constants/receptionSasLock.js`, with words for a session: « Accueil déjà fait — modification réservée à
    l'administrateur », « Séance passée — seules les séances du jour sont modifiables », « Séance à venir — modifiable
    le jour de la séance ».
18. **Reception.** The outside-booking card stays unopenable for reception (no fiche, rule 14); its icon is its only
    action. The mini SAS no longer depends on an admin-only route.

**Arrival — « Arrivées du jour » on the Accueil** _(decided 2026-12-01)_

19. The day's outside visits (no stay, not absent, `date` = today, Europe/Paris) appear in « Arrivées du jour »
    (`pages/Dashboard.jsx`) among the stays' arrivals, ordered by time by the server. A visit row reads: time = session
    start, Logement = the resource's name, Client, the party (« 2 pers. · Hors séjour ») in the beds column, the
    payment state (admin only, as for stays), « — » in « Prêt » and the « Arrivé » badge once arrived (no checkbox: a
    visit is marked arrived only by its mini SAS).
20. Clicking a visit row: reception → the mini SAS, on top of the Accueil (same lock as rule 17); administrator → the
    visit's fiche with `from=/`, as a stay row opens the stay's fiche. _(Q3, decided 2026-12-01.)_
21. The Accueil knows nothing of the plugin: the visits reach it through a server plugin contribution to the
    planning-today payload (`api.getPlanningToday`, `arrivals[]` items with `kind: 'visit'`), and the row renderer comes
    from a client plugin slot (`dashboard.arrivals`). With the plugin off, nothing changes.

**Unchanged**

12. Every rule of the editor is kept as it is today, only moved: the price is the server's preview, the minimum
    duration and the overlap refusals, payment « À l'arrivée » / « Maintenant » with tender lines, the invoice block, a
    paid or frozen booking cannot be deleted, « Client absent » and « Retirer le paiement » keep their confirms. The
    server stays the only authority (no new client computation).
13. A session of a stay (`kind: 'session'`) still opens its reservation fiche, with `from`.
14. Reception keeps no access to `/passages` (calendar items without `path`, planning card not openable).

**Edge cases**
- Unknown or deleted booking id → the page's `ErrorAlert` « Réservation introuvable. » with the back arrow; no blank page.
- `/passages/nouveau` without a valid `resource` → `ErrorAlert` with the back arrow.
- `from` that is not an in-app path → ignored (`getFromParam`), fallback rule 4.
- A booking opened from a week of Calendrier › Ressources then moved to another week → the return lands on the week
  of origin (the one in `from`), which is where the operator was.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin controller | `plugins/hourly-resources/controller.js` | T (if needed) | `GET /resource-bookings/:id` answers the same shape as a row of the week list (`actions`, `cardState`, payment, invoice, frozen): the page has no week to read it from |
| plugin controller / model | `plugins/hourly-resources/controller.js`, `visitModel.js` | T | `arrivalSasDone` + reception-only `arrivalSasLock` on every booking payload (replaces `actions.arrive`); the commit window binds reception only |
| core util | `utils/sasEditWindow.js` | — | Reused: `sasLockReason` |
| core controller | planning-today controller (`api.getPlanningToday`) | T | Asks plugin contributions for the day's arrivals, merges and orders them by time |
| plugin server module | `plugins/hourly-resources/…` (contribution) | C | The day's outside visits as `arrivals[]` items, `kind: 'visit'`, reception projection without finance |
| tests | `tests/outside-booking-fiche-page.unit.test.js` | C | Single-booking read = list row; lock per role and day (`done`/`past`/`future`, admin never locked); reception commit refused outside the window, admin allowed; visits in the day's arrivals, ordered, absent on another day and when the plugin is off |

No new route, no schema change, no migration.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin page | `plugins/hourly-resources/OutsideBookingPage.jsx` | T | The fiche: loads the booking, its resource and its consultation payload; `PageActionBar` (back, title, state badge, Arrivée, Client absent, Save, Cancel, Delete); dirty guard; `from` |
| plugin component | `plugins/hourly-resources/ResourceBookingForm.jsx` | C | The editor's body extracted from the dialog (draft, server preview, money gate, payment, invoice), with `dirty`/`save`/`reset` exposed to the page. Feature-specific, not generic |
| plugin component | `plugins/hourly-resources/ResourceBookingDialog.jsx` | removed | Replaced by the page |
| plugin page | `plugins/hourly-resources/ResourcePlanningPage.jsx` | T | Blocks and empty slots navigate to the fiche with `from`; resource and week in the URL; the `?booking=` hand-off and the dialog removed |
| plugin component | `plugins/hourly-resources/PlanningResourceCard.jsx` | T | The whole card opens the fiche with `from` (admin); « Ouvrir la fiche » link and « Arrivée » button removed; the stay card's SAS icon (Accueil / Revoir l'accueil / locked with reason) opens `ResourceArrivalDialog` in place and reloads the day |
| plugin component | `plugins/hourly-resources/DashboardVisitRow.jsx` | C | Row and phone card of a visit in « Arrivées du jour »; click per role (rule 20) |
| pages | `pages/Dashboard.jsx` | T | Renders `kind: 'visit'` items through the `dashboard.arrivals` slot |
| constants | `constants/receptionSasLock.js` | T | Tooltip words for a session (rule 17) |
| plugin SDK | `plugins/sdk` + core slot registry | T | Slot `dashboard.arrivals` |
| plugin module | `plugins/hourly-resources/index.js` | T | Route `/passages/nouveau` (declared before `/passages/:bookingId`) |
| pages | `pages/CalendarPage.jsx` | — | Already passes `from` on item click |
| utils | `utils/navigation.js`, `utils/backGuard.js` | — | Reused as is |

**Component reuse:** `PageActionBar`, `StatusBadge`, `UnsavedChangesDialog`, `ConfirmDialog`, `ErrorAlert`,
`LoadingState`, `MiniDayPlanner`, `ClientPickerField`, `DateField`, `QuantityField`, `BookingPaymentFields`,
`BookingInvoiceBlock`, `ResourceBookingSummary`, `PeopleField`, `ResourceArrivalDialog`. No new generic component.

### 4.3 API contract

Unchanged, except `GET /api/resource-bookings/:id` if rule-of-shape work is needed (additive fields only).

**Plugin:** `hourly-resources` is touched → version bump, French plugin changelog, SDK requirement and the two plugin
tests, before the PR.

---

## 5. Data model

No change.

## 6. UI / UX

The maquette is the reference. The fiche reuses the reservation fiche's frame: page width 1300, `px 2 · py 3`, grid
`minmax(0, 1fr) 320px` from lg (one column below), section cards `formSectionCardSx` (outlined, radius 2) with a
`sectionHeader` title, 20 px between cards.

| Reservation fiche (`ReservationPage`) | Session fiche | Notes |
|---|---|---|
| Page bar: back · « Modifier la réservation » + status chips · client + N° centred (lg) / identity line (below lg) · actions · Save · Cancel · Supprimer | back · « Modifier la séance » + card-state badge · client + `Bain nordique · 01/12 · 10:00–12:00` centred / identity line · Accueil (info), Client absent (warning) · Save · Cancel · Supprimer (error) | Q5. Below sm the extra actions go to the overflow menu |
| Banners above the cards (duplicate, locked fiche, unlocked…) | Saved-price warning, invoice outcome, absent visit (« Client absent : la visite est close. ») | Same place, same `Alert`s |
| **Séjour**: Logement + N° · mini planning strip · arrival / departure dates · arrival / departure times · red refusals below | **Séance**: Ressource (full width, no number — a session has none, as a devis) · the resource's day strip (`MiniDayPlanner`, horizontal) · Date + Logement (optionnel) · Heure de début / Heure de fin (`Select`, the resource's step) · refusals below (overlap, minimum duration, opening hours) | |
| **Client**: name chip (opens the client dialog) · language and origin badges · « Changer le client » / « Nouveau client » · CGV line | Same; « Hors séjour » badge; phone beside the badges; the CGV line replaces the former « Conditions générales acceptées » block. A visitor without client record shows its typed name in the chip; « Changer le client » opens the same search | `ClientPickerField` / `FormDialog` of the client shared |
| **Voyageurs** | **Voyageurs**: the party (`PeopleField` / `QuantityField`) and the equipment-per-person note | |
| Plateforme | — removed | No platform |
| Options (ExtrasSection) | — removed | A visit's extras are sold in the mini SAS |
| Ventes (`ExtraSalesPanel`) | **Ventes**: the visit's lines, each with its status and « Réglé par … » (the former Passage « Ventes ») | Existing booking only |
| **Finance** › Paiements | **Finance** › Paiements: payments taken (date, tenders, amount), « À l'arrivée » / « Maintenant » with `BookingPaymentFields`, « À rembourser »; › Facture: `BookingInvoiceBlock` | |
| Plugin cards | — none | |
| **Notes** | **Notes** | |
| Right: **Résumé tarifaire** (sticky from lg; below lg in the flow after the cards + `StickyTotalBar` at the bottom) | **Résumé tarifaire**: `<resource> · date · times`; session line, « Temps offert » stepper (`OfferedTimeField`), equipment line, « Total de la séance », « Déjà payé », « Reste à payer », « Payé » badge — the server's preview / stored figures (`ResourceBookingSummary`) | Same `StickyTotalBar` below lg |
| Below the left column: **Historique des modifications** (folded, « Voir historique ») | Same component and fold; the visit's journal | |
| — | « Arrivée et absence » block removed: the state is the bar's badge | |

Mobile (`xs`): one column in this order — Séance, Client, Voyageurs, Ventes, Finance, Notes, Résumé tarifaire,
Historique — with the identity line under the bar and the total bar at the bottom, as on the reservation fiche.

## 7. Test plan

- **Client (Vitest)**, one file per subject:
  - `OutsideBookingPage.navigation.test.jsx` — back/Annuler/Enregistrer/Supprimer return to `from`; fallback without
    `from`; save that must stay (price warning) stays; created booking replaces the URL.
  - `OutsideBookingPage.unsaved.test.jsx` — dirty guard on back and Annuler.
  - `PlanningResourceCard.open-fiche.test.jsx` — whole card opens `/passages/:id?from=…` (admin), not for reception.
  - `PlanningResourceCard.arrival-sas.test.jsx` — icon Accueil / Revoir l'accueil / locked with each reason; opens the SAS in place.
  - `Dashboard.visit-arrivals.test.jsx` — visit rows rendered from `kind: 'visit'`; click per role.
  - `ResourcePlanningPage.url-state.test.jsx` — resource/week read from and written to the URL; block and empty slot
    navigate to the fiche.
  - Former `ResourceBookingDialog.*` suites move to `ResourceBookingForm.*` unchanged in substance.
- **Server:** only if `getOne` changes (rule-of-shape test).
- **E2E:** the existing outside-booking scenarios open the fiche instead of the dialog; one new scenario: Planning →
  card → edit → Enregistrer → back on the Planning, same day.
- **Manual:** reception account: icon locked on another day and after the arrival, mini SAS from the planning and the
  Accueil on the day; Planning, Calendrier and Calendrier › Ressources round trips at 390, 900 and 1280 px; a dirty fiche left
  by the browser's back button.

## 8. Out of scope

- The sessions of a stay (they live on the reservation fiche).
- The content of the mini SAS of the arrival.
- Reception access to outside bookings.

## 9. Open questions

- **Q1** — resolved 2026-12-01: creation opens the full-page fiche (`/passages/nouveau`).
- **Q2** — resolved 2026-12-01: « Enregistrer » returns to the origin (rule 8's exceptions).
- ~~Former Q3 (the card's « Arrivée »)~~ — resolved 2026-12-01: the stay card's SAS icon, SAS on top of the planning (rule 11).
- **Q3** — resolved 2026-12-01: the administrator's click on a visit row opens the visit's fiche, as a stay row.
- **Q4** — resolved 2026-12-01: `Bain nordique · Jean Dupont`, not « Passage ». Its place in the bar is Q5.
- **Q5** — resolved 2026-12-01: « Modifier la séance » / « Nouvelle séance » as the title, client and session centred, as the reservation fiche.

## 10. Implementation progress

Not started.

## 11. Amends

- `gift-vouchers/gift-voucher-campaigns.md` rule 53 — the « Passage » page becomes the editable fiche.
- `plugins/plugins-phase-3c-hourly-resources.md` amendment 2026-11-13 — the `?booking=` hand-off is replaced by rule 4.
- `resources/resource-booking-pricing-and-invoicing.md` — every mention of the booking dialog now reads « the fiche »;
  rule 28's arrival entry points follow rule 11.
- `sas/outside-booking-sas.md` rules 5, 6, 51 — window per role, entry points and `actions.arrive` replaced by rules 11, 15-17.
- `sas/reception-sas-today-only.md` — its lock now also covers the outside visit's mini SAS.
