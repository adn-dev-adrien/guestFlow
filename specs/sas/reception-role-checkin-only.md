# Reception role (check-in / check-out only, no financials)

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/reception-role-checkin-only` _(user-managed)_ |
| **Created** | 2026-07-22 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (spec reorganization).** Code paths corrected to the current tree (SAS and accounting export now live under `server/src/plugins/`, `client/src/plugins/sas/`; `.js` components are `.jsx`) and relative links re-based for the folder move.

---

## 1. Context

GuestFlow has a fully-built multi-role system (specs/hosting/admin-account-management.md): roles live in the
`user_roles` join table, the server source of truth is `server/src/domains/settings/constants/roles.js`
(`admin`, `accountant`), mirrored client-side in `client/src/constants/roles.js`. Enforcement is
centralized:

- **Server:** a global `requireAuth` → `enforceRoleAccess` chain guards every `/api/*` route
  ([server/src/middleware/enforceRoleAccess.js](../../server/src/middleware/enforceRoleAccess.js)).
  Today it is hard-coded: `admin` = unrestricted, `accountant` = read-only accounting + self
  endpoints, **any other role → fail-closed 403**.
- **Client:** `ROUTE_ROLES` + `canSeeRoute` filter the sidebar
  ([client/src/constants/roles.js](../../client/src/constants/roles.js#L36)); an
  `AccountantConfinement` redirect in [client/src/App.jsx](../../client/src/App.jsx#L694) confines
  non-admins client-side. Routes themselves are **not** individually guarded — hiding a sidebar
  entry is cosmetic; the real enforcement is the server 403 + the confinement redirect.

Adrien wants a collaborator who can **welcome guests on-site** (run the arrival / departure
check-in) **without ever seeing any financial data** (revenue, deposit, balance, total price,
accounting). Both operational surfaces this person needs — the **home page** (today
[client/src/pages/Dashboard.jsx](../../client/src/pages/Dashboard.jsx), route `/`) and the **Planning**
([client/src/pages/PlanningPage.jsx](../../client/src/pages/PlanningPage.jsx), route `/planning`, host of
the SAS wizard) — currently **leak financial data**:

- The Dashboard arrivals/departures tables show a **Paiements** column (remaining due, deposit,
  balance) and a caution column ([Dashboard.js:54-56](../../client/src/pages/Dashboard.jsx#L54)).
- Both pages fetch reservations via `GET /reservations` + `GET /reservations/:id`, whose payloads
  carry the **full finance** (`totalPrice`, `depositAmount/Paid`, `balanceAmount/Paid`,
  `remainingDue`, platform commission, tourist tax, contributions…).

So a genuine restriction needs a new role **plus** a server-side finance-stripped reservation view
(fat backend), not just UI hiding.

## 2. Goal

Adrien can create an **« Accueil »** account (new role `reception`) that logs in to a
**finance-free home page listing only the day's arrivals and departures** and to the **Planning**,
where the person runs the full **arrival / departure SAS** (collecting caution + complement at the
door). That account can **never** reach clients, reservations sheets, finance, accounting, devis,
emails, settings, or any monetary figure beyond *the caution and complement to collect at check-in
/ check-out* — enforced on the server, not just hidden in the UI.

## 3. Functional rules

### 3.1 The role

1. A third role **`reception`** (French label **« Accueil »**) joins `admin` and `accountant` in
   `server/src/domains/settings/constants/roles.js` (source of truth) and its client mirror. It is assignable from
   the existing admin **Gestion des comptes** UI (`AccountFormDialog` role multi-select) exactly
   like the other roles — no new account-management UI. A user MAY hold `reception` alone or
   combined with others; **when combined with `admin`, admin wins** (unrestricted), consistent with
   the existing `userHasRole` precedence.
2. A **reception-only** user (holds `reception`, not `admin`) is confined — server and client — to
   exactly this surface:
   - **`/`** — the finance-free home (arrivals / departures of the day).
     Since 2026-12-28 it also carries the « Prise VE » line of the guest app (who the garage socket bills, its kWh and amount —
     `specs/guest-app/guest-app-ev-charging.md` rule 4), the one amount a reception account reads there.
   - **`/planning`** — the full Planning + the arrival / departure SAS (incl. the
     `?sas=…&reservationId=…` deep-links).
   - **`/account`** — self-service only (« Mes informations » + « Mon mot de passe »); the admin
     « Gestion des comptes » section stays hidden (it is already `admin`-gated).
   Every other route → **client redirect to `/`** and, for any disallowed API call, **server 403
   `FORBIDDEN_ROLE`**.

### 3.2 What « no financial information » means here (scope of the money guard)

3. **Shown to reception** (operational money to collect at the door — the whole point of the SAS):
   - **Caution à percevoir / à rendre** (`cautionAmount` + received/returned markers).
   - **Complément à percevoir** (arrival `complementAmount` + `complementPaid`, and the departure
     `endOfStayComplementAmount`), with the SAS line-by-line detail and the settlement buttons
     (CB/Chèque, liquide, en fin de séjour) — these already exist on the SAS recap.
4. **Never shown / never sent to reception** (stripped server-side, rule 8):
   - `totalPrice` / `customPrice` / accommodation price / nightly breakdown, `discountPercent`.
   - `depositAmount` / `depositAmountOverride` / `depositPaid` / `balanceAmount` / `balancePaid` /
     `remainingDue` / `paymentComplete`.
   - Tourist tax figures, platform **commission**, revenue, contributions (`contribs`), and any
     accounting field.
   - Client **contact PII** (email, phone, address) — the reception sees the guest **display name
     only** (needed to greet them), never the client fiche.

### 3.3 Home page for reception (`/`)

5. When the logged-in user is **reception-only**, route `/` renders a **reduced Dashboard**:
   - **Only** two sections: **Départs — {date}** then **Arrivées — {date}** (departures first —
     revised 2026-08-17, issue #427: the day runs in that order, departures in the morning, arrivals
     in the afternoon), plus the existing date navigator (previous / today / next day).
   - Each row shows: guest **display name**, **logement**, **plateforme** badge, **heure**
     d'arrivée/départ, **nombre de personnes**, **options/ressources** réservées, the **caution**
     and **complément à percevoir** indicators (rule 3), and the operational **statut** toggles
     (« Prêt » / « Arrivé » for arrivals, « Parti » for departures — `checkInReady`, `checkInDone`,
     `checkOutDone`).
   - **Removed for reception:** the **Paiements** column and any deposit/balance/remaining-due
     figure (rule 4); the **KPI tiles**; the admin **alert banners** (linen shortage, iCal
     drift / cancellation / new-imports, pending emails, pending public devis — all admin
     workflows); the month **occupancy calendar**. The page is *just* the two lists.
   - **Row action:** tapping an arrival (resp. departure) row navigates to
     `/planning?sas=arrival&reservationId=:id` (resp. `sas=departure`) — i.e. it **opens the SAS
     on the Planning** via the existing deep-link, instead of opening the (forbidden) reservation
     sheet.
6. The admin / accountant home page is **unchanged** (full Dashboard). Only the reception-only
   branch is reduced.

### 3.4 Planning for reception (`/planning`)

7. Reception gets the **full Planning** (arrivals `ReservationCard`, departures `DepartureMiniRow`,
   plus the housekeeping cards: laundry / breakfast / linen inventory / option & resource cards —
   all operational, no money). The **only** page render changes for reception:
   - The **client-name link** on cards (→ `/clients?clientId=…`) and the SAS **« Ouvrir la fiche »**
     link (→ the reservation sheet) are **disabled** (reception has no client/reservation access) —
     the name renders as **plain text**.
   - `ReservationCard` already renders only **« Caution à percevoir »** + **« Complément à
     percevoir »** and no other money ([ReservationCard.js:347,364](../../client/src/components/ReservationCard.jsx#L347)),
     so no financial figure needs hiding on the cards themselves.
8. Reception runs the **arrival and departure SAS end-to-end** (all steps, incl. caution, complement
   line items, settlement buttons) and commits, exactly like an admin. The SAS payload
   (`GET /reservations/:id/sas`) is already finance-free (caution / options / cleaning price /
   complement / repair prices) — it is served to reception unchanged.
   **Narrowed 2026-08-04, then folded into [reception-sas-today-only.md](reception-sas-today-only.md)**
   (corrected at the 2026-10-27 spec review — the `reception-sas-lock-after-commit.md` spec this
   rule used to cite never existed under that name): only a SAS that has **never been committed**.
   Once `arrivalSasDoneAt` (resp. `departureSasDoneAt`) is set, the planning ✓ is disabled for
   reception and the commit endpoint answers **403 `{ error: 'SAS_LOCKED', reason: 'done' }`** —
   the re-edit of [reopen-completed-sas.md](reopen-completed-sas.md) stays admin-only.
9. Completing a SAS still validates the status flags per specs/sas/arrival-departure-sas.md §3.6
   (arrival → `checkInReady=1` + `checkInDone=1`; departure → `checkOutDone=1`). Reception commits
   set them identically.

### 3.5 Status toggles (check-in / check-out)

10. Reception may flip the **operational status flags** (`checkInReady`, `checkInDone`,
    `checkOutDone`) from the home page and the Planning — these hit
    `PATCH /reservations/:id/payment` (the existing `markPayment`). For a **reception-only**
    requester, the server accepts **only** those three fields and **ignores every financial field**
    in the same payload (`depositPaid`, `balancePaid`, `complementPaid`, `caution*`, amounts…) —
    fail-closed, asserted by a unit test. (No new endpoint; a field allowlist in the controller.)

### 3.6 Server enforcement (authoritative)

11. `enforceRoleAccess` gains a **`reception` branch** with an explicit method+path allowlist. A
    reception-only user may reach **only**:
    - the shared **self endpoints** (`/auth/me`, `/auth/logout`, `/auth/change-password`,
      `/users/me`, `/users/me/email-status`, `/version`) — already the `SELF_ENDPOINTS` set;
    - **reservations, finance-stripped:** `GET /reservations`, `GET /reservations/:id`,
      `GET /reservations/:id/sas`, `GET /reservations/:id/weather-alerts`,
      `POST /reservations/:id/sas/arrival`, `POST /reservations/:id/sas/departure`,
      `PATCH /reservations/:id/payment` (field-guarded, rule 10);
    - **property list, pricing-stripped:** `GET /properties`;
    - **housekeeping (Planning) reads + their done/skip writes:** `GET /planning/*` and
      `POST /planning/option-cards/done`, `POST /planning/resource-cards/done`;
      `GET`/`POST`/`DELETE /laundry/*` (skips + manual additions);
      `GET /resource-bookings` (planning events).
    Anything else (clients, devis, finance, accounting, settings, emails, `POST`/`PUT`/`DELETE`
    reservations, `GET /reservations/:id/history`, `GET /reservations/search`, …) → **403
    `FORBIDDEN_ROLE`**. Fail-closed. A unit test **pins the exact reachable set** (drift guard, like
    the accountant scope test).
12. **Finance stripping (fat backend).** For a **reception-only** requester, `GET /reservations`,
    `GET /reservations/:id` **and the `reservation` object embedded in `GET /reservations/:id/sas`**
    return a **reception view** (whitelist of operational fields, rules 3–4) produced by a pure
    `utils/receptionView.js` serializer; `GET /properties` returns a **reception property view**
    (id, name, photo, non-financial config only). Admin / accountant payloads are **untouched**.
    The stripping is keyed on `userHasRole(req.user, RECEPTION) && !userHasRole(req.user, ADMIN)`.

    *(Fixed 2026-09-07: the SAS read shipped without the serializer — it embedded the raw
    reservation (full finance + client PII) for a reception account while the UI simply didn't
    render those fields. The SAS-specific keys of that payload were already guarded
    (`stayPayment`/`arrivalPayment` per specs/sas/collect-stay-payment-at-check-in.md rules 7 + 24) or
    are door money by nature (`arrivalComplement`, upsell/linen/repair prices).)*
   > **Sans test** — proved in `guestflow-e2e`.

12bis. **What the reception view keeps for the SAS to work** (all door money or operational, never
    stay revenue): the settlement markers a committed SAS reopens on (`complementPaidCash`,
    `endOfStayComplementPaid*`, `endOfStayComplementDetail`), the `departureHandoverNote` and
    `extinguisherSealOkAtDeparture` states, and — on option/resource lines — the
    `inComplement`/`offered`/`sasArrivalOrigin` flags. A **complement line** (`inComplement = 1`)
    keeps its `unitPrice`/`totalPrice` (that amount IS the door money of rule 3); a **séjour line**
    keeps title × quantity only. Contribution splits (`acompteContribTtc`/`soldeContribTtc`) and
    `originalTotalPrice` are stripped on every line.

12ter. **Resource planning events are projected too** (fixed 2026-10-09, 2026-10-08 audit AUTH-4).
    `GET /resource-bookings/planning-events` used to return `rb.*` + joins — carrying `clientPhone`,
    `notes`, `totalPrice`, `resourcePrice` and `paid` — with no reception projection, the one
    reception-reachable endpoint that still leaked finance + PII. For a reception-only requester the
    controller now runs each event through `toReceptionPlanningEventList` (whitelist
    `PLANNING_EVENT_KEEP` in `utils/receptionView.js`: id, kind, reservationId, resourceId,
    resourceName, propertyId, propertyName, date, startTime, endTime, turnoverMinutes, displayName,
    and — since the outside visit's mini SAS (`outside-booking-sas.md` rules 6, 7, 22, C38) — `external`, `arrived`, `noShowAt` and `cardState`:
    the card offers « Arrivée » and says « Reste 13,00 € » to the reception, door money only, never a price, a payment or a refund).
    The operator label `displayName` survives (a name reception already sees on reservations); money
    and contact PII are dropped. A unit test pins the key set.
    > **2026-10-18 (merge into `inte/plugins`):** the endpoint is served by the `hourly-resources`
    > plugin (`server/src/plugins/hourly-resources/controller.js`), the laundry summary by the `linen`
    > plugin (`server/src/plugins/linen/planningController.js`); both reach `receptionView` and
    > `planningDateRange` through `sdk.coreModule`. Same behaviour, same test.

    **Bounded date range (2026-10-08 audit DATA-1).** The reception-reachable planning queries
    `GET /planning/laundry` and `GET /resource-bookings/planning-events` reject a span wider than
    `MAX_PLANNING_RANGE_DAYS` (`utils/planningDateRange.js`, 750 days) with `400 DATE_RANGE_TOO_WIDE`,
    and a malformed/inverted range with `400 INVALID_DATE_RANGE`, **before** touching the DB. The
    laundry ledger runs ~10 queries per date of the window, so an unbounded `from`/`to` was a
    single-threaded CPU/SQL denial of service. The ceiling is deliberately generous so it never
    rejects a real planning or laundry horizon.

13. **Option and resource lines keep `billedUnits`** (fixed at the 2026-10-27 spec review). The
    reception view whitelisted `quantity` but not `billedUnits`, the count the planning card renders
    as « title ×N »: a reception card read « ×1 » where the admin card read « ×3 ». `billedUnits` is
    a count, not money, so it joins the line whitelist of rule 12bis; prices stay stripped.
    Pinned by `tests/reception-view-billed-units.unit.test.js`.
14. **No request reception is refused by design** (fixed at the 2026-10-27 spec review). The app
    shell fetched `GET /api/settings` for the favicon on every page, for every role; the endpoint is
    admin-only, so a reception account logged a 403 on each page, the arrival SAS included.
    `useDynamicFavicon` now runs only for an admin (`enabled`); other roles keep the default favicon
    (production serves the logo on `/favicon.ico` anyway). Pinned by
    `hooks/__tests__/useDynamicFavicon.role.test.jsx`.

15. **The role redirect happens while the shell renders, not after (audit R4, 2026-10-29).** A URL
    outside the role's surface (rule 2, the plugin-inactive rule 19 of phase 0: the accountant lands on Comptabilité while the export is live, otherwise on Mon compte) is answered by a
    `<Navigate>` in place of the routes, so the forbidden page is never mounted: none of its calls
    leave, no 403 burst, and no error toast greets the operator on the landing page. The accountant's
    shell reads the platform colours (`plugins-phase-2-hosts.md` rule 34) and skips the property list,
    which only admin and reception may read.
    Test: `App.role-confinement.test.jsx`.

16. **The SAS refund refusal names no refund to reception (audit R25-A2, 2026-11-06).** A reception-only
    commit that would take a mark back past a book refund (reservation-refunds rule 52) answers the same
    409 `REFUND_BLOCKS_UNTICK`, with « Un remboursement bloque ce passage : à voir avec
    l’administrateur. » and no `refundIds`: refund amounts and dates are not door money (rule 12bis).
    Admin keeps the refusal naming each refund. Arrival and departure SAS alike.
    Test: `sas-prepaid-complement.unit.test.js`.
    *Reading of 2026-11-06 (audit R25 verification L1), accepted:* the departure branch is defensive. Its refusal
    needs an end-of-stay complement the departure SAS settled itself, so `departureSasDoneAt` is set and reception's
    SAS lock already answers `done` before the refund guard is reached; only the arrival branch is pinned by the test.

17. **The reception runs the mini SAS of an outside visit, inside its day** (added 2026-11-13, pricing-components PR C, C37;
    `outside-booking-sas.md` rule 7). The plugin `hourly-resources` adds to the reception allowlist `GET /resource-bookings/:id/visit`,
    `POST …/visit`, `…/visit/quote`, `…/visit/payment`, `PATCH …/visit/lines/:lineId` and the payment-link routes of the visit. Inside the
    window `D 00:00 → D+1 04:00` the reception opens, commits and reopens; after it the visit is read-only (409 `ARRIVAL_NOT_TODAY`). A
    paid line, a refund confirmation and « Client absent » answer 403 `ADMIN_ONLY` « Remboursement : réservé à l’administrateur. ». The
    payload keeps the door money (lines, total, paid, reste) and drops `refundOwedCents`, the document's history and the booking's phone
    and notes (rule 12bis). `POST /resource-bookings/:id/no-show`, the booking itself and its payment routes stay admin.
    Test: `visit-window-and-roles.unit.test.js` (plugin `hourly-resources`).

18. **A paid line at the SAS shows no amount to reception and cannot be forced** (added 2026-11-16, loop t7 A7-1; reading of
    pricing-components rules 105 and 107, `sas-offer-complement-lines.md` §4.3). The refusal a SAS commit meets on a paid line it offers or
    removes (409 `OVERPAID`, 409 `LINE_PAID`) is answered to a reception-only requester with the same `code` and « Ligne déjà payée : à voir avec
    l’administrateur. », no `overpaymentTtc`, no `refundCents`: what a line would owe back is not door money (rules 12bis, 16).
    `toReceptionSasCommit` drops `forceOverpayment` and the arrival and departure commits ignore it for a reception-only requester, so the
    refusal cannot be confirmed: nothing is written, no `lineLowered` obligation is opened. The dialog shows the refusal as is and offers no
    « Offrir · X à rembourser » confirmation when the 409 carries no amount. The admin flow is unchanged.
    Test: `reception-sas-paid-line-refusal.unit.test.js`, `ReservationSasDialog.reception-paid-line.test.jsx`.
    > **Reading of 2026-11-16 (stabilisation loop t8, A8-1 / A8-2 / A8-3) — both directions, both commits.** (a) The reverse gesture is
    > held too: an offered paid line whose freed money is owed back right now (an open `lineLowered` obligation, the admin confirmed the
    > trop-perçu) is shown to reception locked offered (`offerLocked`, no toggle) in the arrival and departure previews, and a reception
    > commit that bills it again (« Offert » unticked) answers 409 `LINE_OWED` with the same « Ligne déjà payée : à voir avec
    > l’administrateur. », no amount, nothing written: putting it back to billed would close the administrator's refund decision
    > (`paidLineJudgment.owedBackByKey`, `finish({ holdOwed })`). Keeping it offered goes through; the admin keeps the toggle and the way
    > back of pricing-components rule 109. (b) The reception refusal keeps `overpaymentKeys` — recap keys, no money — and the dialog puts
    > exactly those lines back to billed, as « Garder » does for the admin, so the next « Valider » goes through without guessing which line
    > blocked it. (c) The departure commit is pinned by the suite as the arrival is (offering a paid recalled line: 409 without amount,
    > forced still refused, the unpaid line offered freely).
    > **Reading of 2026-11-16 (stabilisation loop t9, A9-3 / A9-4) — the scope of (a), and its way out.** (a) holds every offered paid line,
    > not only the one whose money was confirmed: while ANY `lineLowered` obligation of the stay is open, every offered paid line is locked
    > for reception (`owedBackByKey` returns every key with note money beyond what its line charges), because billing any of them again takes
    > from the money owed back (the admin's twin un-offer of a line credited to the solde moves the obligation 30 → 10 €). The lock reads the
    > stored line, not the dialog's draft: a reception draft read before the admin offered the line still sees it offered and locked. A
    > reception commit refused 409 `LINE_OWED` names the locked lines' recap keys (`owedKeys`, no amount); the dialog puts exactly those back
    > to offered, so the next « Valider » goes through — the dialog is never stuck on a refusal it cannot read.
    > Tests: `reception-sas-owed-keys` (1), Vitest `ReservationSasDialog.reception-owed-keys` (1).

**Edge cases:**
- **reception + admin** on the same account → admin wins: full payloads, full nav, no stripping,
  no confinement (rule 1).
- **reception + accountant** (no admin) → union of the two allowlists is **not** granted; the
  server evaluates each branch, so the user can reach reception's operational surface **and** the
  accountant's read-only accounting. UI: the sidebar shows the union (Tableau de bord + Planning +
  Comptabilité + Gestion utilisateur). (Documented, low-priority combo; the money guard on
  reservations still strips because the user is not admin — but accounting stays visible via the
  accountant branch. Acceptable: the two roles were explicitly assigned.)
- Reception types `/finance` (or any forbidden path) in the URL bar → client confinement redirects
  to `/`; had they crafted an API call, the server 403s.
- Reception opens a SAS, taps a step that fires `GET /reservations/:id/weather-alerts` → allowed;
  the call degrades to an empty list on any failure (existing behaviour).
- Housekeeping summary endpoints 403 would break nothing (the Planning wraps them in `.catch`
  fallbacks) — but they are allowlisted so the cards populate normally.
- A reception-only user reaches `/account` → sees « Mes informations » + « Mon mot de passe »
  only; `listUsers` is not called (already `admin`-gated in `UserManagementPage`).

---

## 4. Architecture

> **Fat backend, thin frontend.** The role taxonomy, the API allowlist, the finance stripping, and
> the status-field guard all live server-side. The client only (a) hides nav it can't reach,
> (b) redirects a confined user, and (c) renders the finance-free home layout. No money logic on
> the client.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/settings/constants/` | `server/src/domains/settings/constants/roles.js` | T | Add `RECEPTION = 'reception'` to the `ROLES` frozen list + `userHasRole` unchanged. Source of truth (client mirrors it; the cross-side snapshot test now covers 3 roles). |
| `server/src/middleware/` | `server/src/middleware/enforceRoleAccess.js` | T | New `reception` branch: an explicit `{method, matcher}` allowlist (rule 11). Reuses `SELF_ENDPOINTS`. Exports the reception matchers on `__test` for the drift-pinning test. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/receptionView.js` | C | Pure serializers: `toReceptionReservationView(res)` (whitelist operational fields, drop all finance + client PII per rules 3–4) and `toReceptionPropertyView(prop)` (id, name, photo, non-financial fields). Unit-tested. |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | `list` + `getById`: when requester is reception-only, map the payload through `toReceptionReservationView`. `updatePayment`: when reception-only, restrict the writable set to `{checkInReady, checkInDone, checkOutDone}` (ignore/skip every financial field). |
| `server/src/domains/reservations/controllers/` | `server/src/plugins/sas/controller.js` | T | `getSas`: when requester is reception-only, embed the reservation through `toReceptionReservationView` (rule 12, fixed 2026-09-07); `stayPayment`/`arrivalPayment` already carry their own reception guards. |
| `server/src/domains/catalogue/controllers/` | `server/src/domains/catalogue/controllers/propertiesController.js` | T | `list`: when reception-only, map through `toReceptionPropertyView`. |
| `server/src/domains/reservations/models/` | — | — | No schema/model change — `user_roles` already stores arbitrary role strings; the reception view reads existing columns. |
| `server/src/database.js` | — | — | **No migration.** `reception` is just a new value in the existing `user_roles.role` column. |
| `server/src/tests/` | `server/src/tests/reception-role-access.unit.test.js` | C | Pins the reception reachable set (every allowed method+path passes; a representative sample of forbidden ones 403); reception+admin → unrestricted; reception+accountant → union of branches. |
| `server/src/tests/` | `server/src/tests/reception-view.unit.test.js` | C | `toReceptionReservationView` keeps caution/complement + operational fields and **drops** deposit/balance/total/remainingDue/commission/tourist-tax/contribs/client-PII; `toReceptionPropertyView` drops pricing. |
| `server/src/tests/` | ~~`server/src/tests/reservations-controller.unit.test.js`~~ (or the payment test file) | T | `updatePayment` as reception writes only the 3 status flags; a payload also carrying `depositPaid`/`balancePaid` leaves those untouched (field guard). `list`/`getById` strip for reception-only, full for admin. |
| `server/src/tests/` | ~~`server/src/tests/roles.unit.test.js`~~ (cross-side snapshot) | T | Extended to assert the 3-role taxonomy stays in sync between server + client. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/receptionView.js` | T | _(2026-10-27, rule 13)_ option and resource lines keep `billedUnits` (a count). |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/receptionView.js` | T | _(2026-11-16, rule 18)_ `toReceptionSasCommit` drops `forceOverpayment` from a reception SAS commit. |
| `server/src/plugins/` | `server/src/plugins/sas/controller.js` | T | _(2026-11-16, rule 18)_ `paidLineAnswer`: a paid-line refusal answered to reception as « Ligne déjà payée : à voir avec l’administrateur. » + `code` + `overpaymentKeys` (no amount); `receptionPlanOptions` locks owed-back paid lines in the previews; both commits pass `holdOwedLines` and ignore `forceOverpayment` for reception; `LINE_OWED` names `owedKeys` (recap keys, no amount) through `runNamingPaidOffers` → `owedOfferKeysOf`, and the plan reads a locked line as stored. |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | _(2026-11-16, rule 18)_ `planArrivalSas` / `planDepartureSas` option `lockOwedPaidLines` (`offerLocked` on an offered paid line whose money is owed back); `commitArrivalSas` / `commitDepartureSas` option `holdOwedLines`; `LINE_OWED` names `owedKeys` (recap keys, no amount) through `runNamingPaidOffers` → `owedOfferKeysOf` in the plugin, and the plan reads a locked line as stored. |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paidLineJudgment.js` | T | _(2026-11-16, rule 18)_ `owedBackByKey` (every offered paid line while a `lineLowered` obligation is open — loop t9 A9-3) and `finish({ holdOwed })` → 409 `LINE_OWED` on a write that bills one again. |

**Notes:**
- No new dependency.
- The allowlist matchers use anchored regexes (`^/reservations/\d+/sas$`, …) so `:id` params match
  but sibling paths (`/history`, `/search`) don't.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/constants/` | `client/src/constants/roles.js` | T | Add `RECEPTION` + `ROLE_LABELS[RECEPTION] = 'Accueil'`; extend `ROUTE_ROLES`: `'/'` → `[ADMIN, RECEPTION]`, `'/planning'` → `[ADMIN, RECEPTION]`, `'/account'` → `[ADMIN, ACCOUNTANT, RECEPTION]`. `canSeeRoute` unchanged. |
| `client/src/App.jsx` | `client/src/App.jsx` | T | Generalize `AccountantConfinement` → **`RoleConfinement`**: a non-admin user whose current path isn't in their allowed set is redirected to their **home** (`accountant → /comptabilite`, `reception → /`). Accountant behaviour preserved verbatim. Reception's allowed paths = `/`, `/planning`, `/account`. |
| `client/src/pages/` | `client/src/pages/Dashboard.jsx` | T | Reception-only branch (`const isReceptionOnly = userHasRole(user, RECEPTION) && !userHasRole(user, ADMIN)`): render only the Arrivées / Départs lists + date nav; drop the Paiements column, KPI tiles, alert banners, month calendar; row click → `/planning?sas=…&reservationId=…`. Uses `useAuth()`. |
| `client/src/components/` | `client/src/components/ReservationCard.jsx` | T | Accept `canOpenClientFiche` / `canOpenReservation` (default `true`); when false, render the client name as plain text and hide the fiche link. Caution/complement unchanged. |
| `client/src/components/` | `client/src/components/DepartureMiniRow.jsx` | T | Same `canOpen*` gating for the departure row. |
| `client/src/hooks/` | `client/src/hooks/useDynamicFavicon.js` + `client/src/App.jsx` | T | _(2026-10-27, rule 14)_ `enabled` flag; the app shell passes « is admin », so no other role requests `GET /api/settings`. |
| `client/src/components/sas/` | `client/src/plugins/sas/ReservationSasDialog.jsx` | T | Accept `canOpenReservation` / `canOpenClientFiche` (default `true`); hide « Ouvrir la fiche » + the client-name link when false. |
| `client/src/pages/` | `client/src/pages/PlanningPage.jsx` | T | Compute `receptionMode = userHasRole(user, RECEPTION) && !userHasRole(user, ADMIN)`; pass `canOpenClientFiche={!receptionMode}` / `canOpenReservation={!receptionMode}` to the cards + SAS dialog. Data-loading path unchanged (server strips the payloads). |
| `client/src/services/catalogueApi.js`, `client/src/services/reservationsApi.js` | — | — | No new methods — reception reuses `getReservations` / `getReservation` / `getProperties` (server-stripped) + the existing SAS + planning methods. |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `PageActionBar`, `ResponsiveTable`, `LoadingState`, `ErrorAlert` | Reused as-is in the reduced Dashboard. |
| **Created (new generic)** | — | None. |
| **Specific (kept feature-local)** | `Dashboard` reception branch, `ReservationSasDialog` prop gating | The reduced home is a conditional branch of the existing Dashboard (same date-nav + list scaffolding), not a new page — avoids duplicating the arrivals/departures rendering. |

### 4.3 API contract

No new endpoints. Behavioural changes, gated on **reception-only** requester:

| Method | Endpoint | Change for reception-only | Notes |
|---|---|---|---|
| GET | `/api/reservations` | Response items → `toReceptionReservationView` (finance + client-PII stripped). | Admin/accountant unchanged. |
| GET | `/api/reservations/:id` | Response → `toReceptionReservationView`. | |
| GET | `/api/reservations/:id/sas` | Unchanged (already finance-free). | Allowlisted. |
| POST | `/api/reservations/:id/sas/arrival`\|`/departure` | Rule 18: a paid-line refusal (409 `OVERPAID` / `LINE_PAID` / `LINE_OWED`) is `{ error, code, overpaymentKeys? }`, no amount; `forceOverpayment` ignored. | Allowlisted (SAS commit). The previews (`…/preview`) serve `offerLocked` on an owed-back paid line. |
| PATCH | `/api/reservations/:id/payment` | Writable set restricted to `{checkInReady, checkInDone, checkOutDone}`; financial fields ignored. | Field guard, rule 10. |
| GET | `/api/properties` | Response → `toReceptionPropertyView` (pricing stripped). | |
| GET | `/api/planning/*`, `/api/laundry/*`, `/api/resource-bookings` | Allowed (housekeeping, no money). | |
| POST | `/api/planning/option-cards/done`, `/resource-cards/done`; laundry skip/additions | Allowed. | |
| * | everything else under `/api/*` | **403 `FORBIDDEN_ROLE`**. | clients, devis, finance, accounting, settings, emails, reservation create/update/delete, history, search. |

Error shape unchanged: `{ error: 'FORBIDDEN_ROLE' }`.

---

## 5. Data model

**No schema change.** `reception` is a new value stored in the existing
`user_roles(userId, role)` table; assigned/removed through the existing admin account UI. No column
added, no migration, no backfill.

**Data impact:** none. Existing users keep their roles. The role only *widens* what
`enforceRoleAccess` permits for accounts that are explicitly granted `reception`.

## 6. UI / UX

### 6.1 Reception home (`/`, reception-only)

- **PageActionBar:** `title="Tableau de bord"`, no `backTo`, no Save/Cancel, no actions (read-only
  overview). Keep the date navigator (prev / today / next) as the existing inline control.
- **Layout:** two stacked sections — **Départs — {date}** then **Arrivées — {date}** (departures
  first, revised 2026-08-17 / issue #427; the same order applies to the admin dashboard, which is the
  same component) — each a `ResponsiveTable`. Columns (md+): Client (name, plain text) · Logement · Plateforme (badge) ·
  Heure · Personnes · Options/Ressources · Caution/Complément à percevoir · Statut (toggle
  chips/checkboxes). **No Paiements column.** On `xs`: `ResponsiveTable` collapses to stacked cards
  (existing behaviour). Empty state per list: *« Aucune arrivée / Aucun départ ce jour. »*
- **Interaction:** row tap → navigates to `/planning?sas=arrival|departure&reservationId=:id`
  (opens the SAS on the Planning). Status toggles flip in place (optimistic), same handlers as
  today but calling the field-guarded endpoint.
- **Copy:** French, reuse existing labels (« Prêt », « Arrivé », « Parti », « Caution à percevoir »,
  « Complément à percevoir »).
- **Responsive:** identical breakpoints to today's Dashboard tables (table → cards on `xs`),
  minus the dropped sections; touch targets ≥ 44 px for the status toggles and rows.

### 6.2 Reception Planning (`/planning`)

- Visually identical to the admin Planning **except**: client names are plain text (no link), and
  the SAS header shows no « Ouvrir la fiche ». Everything else (arrival/departure cards, SAS launch
  buttons, housekeeping cards, caution/complement) renders as usual. `fullScreen` SAS on `xs`
  unchanged.

### 6.3 Sidebar (reception-only)

- Shows: **Tableau de bord**, **Planning**, and (under the **Paramètres** parent, which survives
  because `/account` is visible) **Gestion utilisateur**. The Paramètres parent becomes a
  non-navigating toggle (existing behaviour when the parent's own path is unreachable). No Finance,
  Devis, Emails, Calendrier, or other Paramètres children.

### 6.4 Account creation (admin, unchanged UI)

- The `AccountFormDialog` role multi-select now lists three options: **Admin**, **Comptable**,
  **Accueil**. Assigning **Accueil** alone produces a reception-only account.

## 7. Test plan

### Server unit tests
- [x] `tests/reception-role-access.unit.test.js` — every allowlisted method+path passes; a sample
      of forbidden paths (`GET /clients`, `GET /finance/…`, `GET /reservations/1/history`,
      `POST /reservations`, `PUT /settings`, `GET /accounting/…`) → 403; reception+admin →
      unrestricted; reception+accountant → both branches reachable; unknown role → 403 (fail-closed
      unchanged).
- [x] `tests/reception-view.unit.test.js` — `toReceptionReservationView` keeps
      `{clientDisplayName, propertyName/Id, dates, times, guest counts, options, resources,
      bedLinenAlert, cautionAmount, cautionReceived/Returned, complementAmount, complementPaid,
      endOfStayComplementAmount, checkInReady/Done, checkOutDone, arrival/departureSasDoneAt,
      platform}` plus (2026-09-07, rule 12bis) the SAS reopen markers `{complementPaidCash,
      endOfStayComplementPaidCash/Date/Detail, departureHandoverNote,
      extinguisherSealOkAtDeparture}` and **drops** `{totalPrice, customPrice, depositAmount/Paid,
      balanceAmount/Paid, remainingDue, paymentComplete, discountPercent, touristTax, commission,
      contribs, client email/phone/address}`; a complement option line keeps its
      `unitPrice`/`totalPrice` while a séjour line stays price-free (both stripped of contribution
      splits); `toReceptionPropertyView` drops pricing fields.
- [x] `tests/reception-view-billed-units.unit.test.js` (rule 13, 2026-10-27) — option and resource
      lines keep `billedUnits`, still without a price.
- [x] `tests/reception-view.unit.test.js` — the `PATCH /reservations/:id/payment` field guard is a
      pure helper `toReceptionPaymentPatch(body)` (used by `updatePayment`): it keeps only
      `{checkInReady, checkInDone, checkOutDone}` and drops `depositPaid`/`balancePaid`/
      `complementPaid`/`caution*`/amounts. (Chosen over a full DB controller test — the controller
      imports the singleton `db`/`model`, so the guard was extracted to a unit-testable pure fn; the
      `list`/`getById` stripping is the same `toReceptionReservationView` covered above, wired behind
      `isReceptionOnly(req)`.)
- [x] `client/src/constants/__tests__/roles.test.js` (extended) — the client roles taxonomy is the
      cross-side drift guard (server `constants/roles.js` mirrored here): `ROLES` = 3 entries,
      `ROLE_LABELS[reception] === 'Accueil'`, and `canSeeRoute` pins the reception scope to
      `/`, `/planning`, `/account` only.
- [x] `server/src/plugins/hourly-resources/tests/visit-window-and-roles.unit.test.js` (rule 17,
      2026-11-13) — the outside visit's mini SAS: the window D 00:00 → D+1 04:00, reception opens and
      commits inside it then reads only, door money only, a paid line / refund / « Client absent »
      403 `ADMIN_ONLY`, the plugin's reception routes, the payload's allowed actions (7).
- [x] `tests/reception-sas-paid-line-refusal.unit.test.js` (rule 18, 2026-11-16) — a reception
      account's SAS commit offering a paid line answers `{ error, code }` without the amount and
      writes nothing even forced (`toReceptionSasCommit` drops `forceOverpayment`); the admin's
      commit names the amount and, forced, opens the obligation; _(2026-11-16, loop t8)_ the refusal keeps
      `overpaymentKeys` and nothing else (A8-2); the departure commit offering the paid recalled line is refused the same
      way, forced too, and the unpaid line is offered freely (A8-3); an offered paid line owed back is `offerLocked` for
      reception (not for the admin) in the arrival and departure previews, a reception commit un-offering it answers 409
      `LINE_OWED` without amount and writes nothing, keeping it offered goes through, the admin's un-offer closes the
      obligation (A8-1) (6).
- [x] `tests/reception-sas-owed-keys.unit.test.js` (rule 18, 2026-11-16, loop t9 A9-3 / A9-4) — a reception
      commit refused `LINE_OWED` names the locked lines' recap keys (`owedKeys`, no amount) (1).

### Client unit tests (vitest)
- [x] `plugins/sas/__tests__/ReservationSasDialog.reception-paid-line.test.jsx` (rule 18,
      2026-11-16) — the refusal reads « Ligne déjà payée : à voir avec l’administrateur. », inline
      and as a toast, with no confirmation; _(2026-11-16, loop t8 A8-2)_ a refusal naming one of two offered lines
      (`overpaymentKeys`) puts only that one back to billed, and the next « Valider » sends the other still offered (2).
- [x] `plugins/sas/__tests__/ReservationSasDialog.reception-owed-keys.test.jsx` (rule 18, 2026-11-16, loop t9 A9-4) — a
      `LINE_OWED` refusal puts exactly the `owedKeys` lines back to offered (1).
- [x] `constants/__tests__/roles.test.js` (extended) — `canSeeRoute` admits reception on
      `/`, `/planning`, `/account` **only**; reception denied `/finance`, `/clients`,
      `/comptabilite`, `/settings`, `/devis`, `/emails`, `/calendar`; admin+reception → admin scope.
- [x] `pages/__tests__/Dashboard.test.js` (extended) — reception-only renders the arrivals list,
      keeps the Caution column, drops the Paiements column / KPI tiles / month calendar; a row click
      routes to `/planning?sas=arrival&reservationId=…`; admin renders the full Dashboard.
- [x] `components/sas/__tests__/ReservationSasDialog.test.js` (extended) — with
      `canOpenReservation={false}` the header « Fiche » link is absent; default keeps it.
- [x] `components/__tests__/ReservationCard.test.js` / `DepartureMiniRow.test.js` — the cards are
      unchanged; PlanningPage passes `undefined` open-handlers for reception, and the existing
      "open handlers omitted → read-only, plain-text client name" cases already pin that behaviour.

### E2E (Playwright)
- [x] `reception/role-confinement.spec.js` — **delivered 2026-08-05** (with
      [reception-sas-today-only.md](reception-sas-today-only.md), which added the reception E2E
      infrastructure: a seeded « Accueil » account in `server/scripts/seed-e2e.js` + a second
      storageState `e2e/.auth/reception.json` written by `global-setup.js` and exposed through
      `e2e/fixtures/authState.js`). Runs as the reception account and asserts:
      `/finance`, `/clients`, `/reservations/upcoming`, `/settings` all redirect to `/`; the reduced
      home offers « Planning » and never names a forbidden surface; `GET /reservations/:id` carries
      the door money but none of `{totalPrice, customPrice, deposit*, balance*, remainingDue,
      paymentComplete, touristTax, commissionAmount, contribs}` nor the client's
      `{email, phone, address}`; `GET /properties` drops the pricing config; and crafted calls
      (`GET /clients`, `POST /reservations`, `GET /finance/overview`) fail closed with 403.
      **Extended 2026-09-07:** `GET /reservations/:id/sas` embeds the same reception view (door
      money + operational fields kept; `{totalPrice, customPrice, finalPrice, deposit*, balance*,
      remainingDue, paymentComplete, commissionAmount, email, phone}` absent) and `stayPayment`
      stays `{ applicable: false }`.
      *(Shipped as its own spec file rather than as an extension of `auth/sidebar-navigation.spec.js`
      — that suite runs under the admin storageState, and mixing sessions in one file is not
      possible with Playwright's per-file `test.use`.)*

### Manual UI verification
- [ ] Create an **Accueil** account (admin → Gestion des comptes → rôle Accueil), receive the temp
      password email, log in, forced password change, re-login.
- [ ] Reception home `/` shows only arrivals/departures, **no** payment/deposit/balance figures.
- [ ] Row tap on an arrival opens the arrival SAS on the Planning; run it end-to-end; caution +
      complement collected; status flags validated; **no** finance shown anywhere.
- [ ] Reception Planning: client names are plain text; « Ouvrir la fiche » absent in the SAS.
- [ ] Reception typing `/finance`, `/clients`, `/settings`, `/comptabilite` in the URL → bounced to
      `/`; DevTools network shows the reservation payloads carry **no** deposit/balance/total.
- [ ] Regression: an **admin** still sees the full Dashboard + full reservation payloads; an
      **accountant** still confined to `/comptabilite`.
- [ ] Mobile (`xs`): reception home lists collapse to cards; SAS `fullScreen`.

## 8. Out of scope

- **Per-permission granularity** (custom permission matrix). Still coarse roles.
- **A reception-specific reservation sheet** (read-only fiche without money). Reception opens the
  SAS, not a reservation page. Could be added later if the person needs a read-only detail view.
- **Client phone for on-site calls.** Deliberately excluded (no client PII). If the reception needs
  to phone an arriving guest, expose *only* the phone on the reception reservation view later — flag
  it if requested.
- **Reception access to Calendrier / Ressources / housekeeping settings.** The person gets the
  operational Planning, not the month Calendar or any Réglages page (decision: home + Planning only).
- **Audit log** of who checked whom in (beyond the SAS's existing reservation writes).
- **i18n** — French only.

## 9. Open questions

(To resolve before Status → Approved.)

- Q1: On the reception home, should a row tap open the SAS (as specified, rule 5) **or** stay
  purely informational (no navigation, SAS launched only from the Planning)?
  — proposed **A:** open the SAS via the deep-link (fewer taps to check a guest in).
- Q2: Keep the SAS **« Ouvrir la fiche »** link hidden for reception (rule 7), confirmed — the
  reservation sheet is finance-heavy and forbidden. Any need for a stripped read-only fiche? →
  default **no** (out of scope §8).
- Q3: reception+accountant combo (edge case) — leave as the natural union of both branches, or
  forbid assigning them together? → default **allow** (both were explicitly granted).
