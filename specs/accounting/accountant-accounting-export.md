# Accountant access + monthly accounting export

| Field | Value |
|---|---|
| **Status** | Implemented (PR 1 ✅, PR 2 ✅, PR 3 ✅ — example CSV expected from accountant; format tweaks tracked as a follow-up) |
| **Split with** | `guestflow-plugin-accounting-export`: rules 6, 9-13, 13b, 14, 15, 15b, 16, 21, 23-27, 29-44 |
| **Branch** | `feature/vat-two-rate-global` (PR 1), `feature/payment-dates-platform-gross` (PR 2), `feature/accountant-accounting-export` (PR 3) _(user-managed)_ |
| **Created** | 2026-05-29 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (rule-by-rule money audit).** Rules 7, 8, 12 (pro-rata clause), 13 (`Pièce`), 29 and 30 rewritten to the current engine: operator-entered commission, per-destination pro-rata (`accounting-books-the-money-collected.md`), pure-tax entries kept. Rules 1-4 were already retired.

---

## 1. Context

Adrien's accountant needs a recurring, month-by-month accounting feed of GuestFlow's sales, plus a
self-service login. Today:

- There is **no second user account** and **no role system in use**: the `users` table has a `role`
  column but `requireAuth` only checks "is authenticated" (no role gating), and there is **no UI/endpoint
  to create a user** (only the seeded admin + login/change-password/me/logout).
- There is **no accounting export** (the only `attachment` responses are the devis PDF and the public
  `.ics`). The accountant currently gets nothing machine-readable.
- VAT is modelled **per property, with three rates** (`properties.vatPercentageAccommodation /
  Options / Resources`, all default 20). The pricing engine (`utils/pricing.js`) extracts VAT from TTC
  prices per bucket. This is more granular than the business actually needs and is awkward to map onto
  the accountant's two VAT accounts.
- Reservations store payment **due dates + a paid boolean** (`depositDueDate/depositPaid`,
  `balanceDueDate/balancePaid`) but **no real payment date**, and **no platform gross/commission data**
  (`finalPrice` is the net the owner receives; there is no record of what the guest paid on the platform).

The accountant's requirements (verbatim from their email, condensed):

- **Sales invoices** as a CSV/Excel with at least: day, month, year; the **revenue account**
  (`70600000` LOCATION GITE / `70600010` PRESTATIONS COMPLÉMENTAIRES GITE / `70601000` ACTIVITÉS
  DIVERSES); the **VAT account** (`44571200` for 20%, `44571100` for 10%); the **client auxiliary
  account** (`C` + start of client name) for the TTC; a **libellé** (client name); the **debit** (client
  account) and the **credit** (account 7 + VAT).
- For **platform** bookings: the **gross revenue** (before commission), the **commission amount**, the
  **client name**, and the **platform**.
- New reservation-form fields that only apply to platform bookings must **not** be shown/asked for direct
  bookings.

## 2. Goal

Give the accountant their own login (password they can change) that opens a **read-only "Comptabilité"
page**, where they download **one monthly CSV containing all sales** (direct + platform) as balanced
double-entry journal lines, plus the platform gross/commission detail — all driven by **real payment
dates**. Along the way, simplify VAT to the **two rates the business actually uses** (accommodation +
standard).

## 3. Functional rules

### 3.1 VAT model (foundational refactor)
1. VAT is configured by **two global rates** in app settings, common to every property:
   **`vatRateAccommodation`** (default **10%**) and **`vatRateStandard`** (default **20%**).

2. **Accommodation** (the nightly stay, incl. extra-guest surcharge) uses `vatRateAccommodation`.
   **Everything else billable** — options, custom options, resources — uses `vatRateStandard`.

3. The pricing engine, the reservation/devis quote, the **devis PDF** and the reservation **TVA summary**
   must read these two global rates. The three per-property VAT columns are **dropped** (migrated
   first, see §5).

4. **No price total may change** for an existing reservation purely because of this refactor *unless* its
   stored property rates already differed from 10/20 — and any such change must be surfaced, never silent.
   Tourist tax stays out of VAT entirely (unchanged).

### 3.2 Payment dates (real encaissement date)
5. Marking the **deposit** or **balance** as paid records a real **payment date** (`depositPaidDate` /
   `balancePaidDate`), defaulting to **today**, editable. Un-marking clears it.
### 3.3 Platform gross/commission
7. *(Retired 2026-11-26 — the « prix payé par le client » input was removed on 2026-06-21: the platform commission is now typed by the operator; see
   `specs/platforms/platform-commission-line.md` revision 2026-06-21 and `platform-per-echeance-commission.md`.)* `reservations.platformGrossAmount` /
   `clientGrossAmount` remain only as the platform's recorded gross (the journal's « Prix payé client » column).

8. *(Rewritten.)* `finalPrice` is the **total séjour** the guest is billed (the engine no longer stores the net in the
   solde: `platform-per-echeance-commission.md` rule 2). The commission is **operator-entered** per échéance
   (`acompteCommissionAmount`, `platformCommissionAmount`), never derived as gross − net, and the old « gross < net → 400 » validation
   no longer exists (`accounting-platform-commission-and-no-deposit.md` rule 11).

### 3.5 Accountant access (role + page)
17. A new **`accountant`** role exists. An accountant logs in like anyone, can **change their own
    password**, and is redirected to a **read-only `/comptabilite`** page — their main page.
18. The accountant **cannot reach or mutate** anything else: every non-accounting `/api` route is
    **admin-only**; the accountant may only `GET` the accounting endpoints + the self endpoints
    (`me`, `logout`, `change-password`). Enforced **server-side** (fail-closed), not just hidden in the UI.
19. The **admin** can **create / reset** the accountant account (email + temporary password with forced
    first-login change) from **Paramètres → Accès comptable** (chosen in §9).
20. **Password change is on its own page** — `/settings/password` — and is **accessible to every
    authenticated user** (admin and accountant). It is the only page besides `/comptabilite` that the
    accountant can reach (both server-side via the role guard and client-side via the redirect rule).
22. **Sidebar — accountant view:** minimal — Comptabilité, Mot de passe, Se déconnecter (no Suivi
    financier wrapper, no Paramètres sub-menu, nothing else).
28. **Complément à percevoir (3rd encaissement slot)** — when both the deposit and the balance are
    marked paid and the total stay TTC has *since* grown (typical case: options/extras added after the
    payments were recorded), the pricing engine surfaces the leftover as a **third encaissement** named
    *Complément à percevoir*. It is **auto-derived** as `max(0, totalStayPrice − depositAmount − balanceAmount)`
    while unpaid, and **frozen** in the DB once `complementPaid = 1` (same model as deposit/balance —
    once the money has actually been received, the engine never erodes it). Typically paid at end of
    stay for on-site extras. The accounting export treats it as a 3rd encaissement type alongside
    deposit and balance — same balanced double-entry shape, pro-rated by
    `complementAmount / totalStayPrice`, dated at `complementPaidDate`. Deposit + Balance + Complement
    always sum back to `totalStayPrice` (modulo rounding).
    **UI placement** — only when `complementAmount > 0`:
    - **In the FinanceSection** (under Solde): mirrors the Acompte / Solde visual exactly (title +
      amount caption + "Marquer complément payé" button with the standard outlined-inherit /
      contained-success states + "Payé le" date input on flip-to-paid). Wrapped in a **red 1 px
      border** while unpaid to signal "à percevoir"; the border vanishes once paid, so the block
      drops back to the standard look of a paid Acompte/Solde — no orange-tinted background, no
      extra explanation paragraph.
    - **In the right-side `PricingSummary` panel**: a dedicated line between **Solde** and
      **Caution**, label in red while unpaid, with a "Complément payé" chip below it once paid
      (same visual as Solde payé).
## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/database.js` | `server/src/database.js` | T | Migrations: add `app_settings.vatRateAccommodation/vatRateStandard`; backfill from old per-property rates; add `reservations.depositPaidDate/balancePaidDate/clientGrossAmount`; backfill paid-dates from due-dates; ensure a `users.role` value set; (retire the 3 per-property VAT columns — keep but stop reading, or drop after backfill — §9). |
| `server/src/domains/pricing/utils/pricing.js` | `server/src/domains/pricing/utils/pricing.js` | T | Read the **two global VAT rates** instead of three per-property ones; accommodation→accommodation rate, options/custom/resources→standard rate. Behaviour-preserving except the intended 3→2 change. |
| `server/src/shared/csv.js` | — | C | Pure CSV serializer (`;`, BOM, comma decimals, escaping). Reusable. |
| `server/src/domains/settings/models/settingsModel.js` | `server/src/domains/settings/models/settingsModel.js` | T | Add the two VAT columns to `COLUMNS`/`DEFAULTS`. |
| `server/src/domains/reservations/models/reservationsModel.js` | `server/src/domains/reservations/models/reservationsModel.js` | T | Persist/read `depositPaidDate`, `balancePaidDate`, `clientGrossAmount`; compute `commissionAmount` (gross−net) in the shaped payload; set paid-date when `markPayment` flips a paid flag. |
| `server/src/domains/settings/models/usersModel.js` | `server/src/domains/settings/models/usersModel.js` | T | `createUser({email,password,role})`, `listUsers()`, `resetUserPassword()`; role-aware. |
| `server/src/domains/settings/controllers/settingsController.js` | `server/src/domains/settings/controllers/settingsController.js` | T | Accept/return the two VAT rates; validate 0–100. |
| `server/src/domains/settings/controllers/usersController.js` | — | C | Admin-only create/reset/list accountant; validation. |
| `server/src/domains/finance/routes/accounting.js` | — | C | `GET /api/accounting/sales.csv`, `GET /api/accounting/platforms` (preview/JSON). Thin. |
| `server/src/domains/settings/routes/users.js` | — | C | Admin-only user management. Thin. |
| ~~`server/src/middleware/requireRole.js`~~ | — | C | `requireRole('admin')`; plus an accountant allow-list guard. |
| `server/src/domains/settings/utils/requireAuth.js` | `server/src/domains/settings/utils/requireAuth.js` | T | Keep auth gate; expose `req.user.role` for the role guards mounted per-router in `server/src/index.js`. |
| `server/src/index.js` | `server/src/index.js` | T | Mount accounting/self routes for any authenticated user; wrap all other business routers in `requireRole('admin')` (fail-closed for `accountant`). |
| _(none)_ | — | — | A `create-accountant` CLI was not built: the Settings section was chosen (§9). |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| ~~`client/src/pages/ChangePasswordPage.js`~~ | — | C | Dedicated change-password page at `/settings/password`. Common to every authenticated role (admin + accountant). Wraps `ChangePasswordForm` in a `PageActionBar` card. |
| ~~`client/src/pages/SettingsPage.jsx`~~ | ~~`client/src/pages/SettingsPage.jsx`~~ | T | New "TVA" fields (2 global rates); admin **"Accès comptable"** section to create/reset the accountant. The legacy in-page Sécurité card was **removed** — change-password now lives only on `/settings/password`. |
| ~~`client/src/components/SettingsAccountantAccessSection.js`~~ | — | C | Admin-only Settings card: detects the existing accountant, lets you create one (first run) or reset its password. Includes a "Générer un mot de passe" helper. |
| `client/src/components/reservation/FinanceSection.jsx` | `client/src/components/reservation/FinanceSection.jsx` | T | Add **payment-date** inputs next to each "payé" toggle; add the **"Prix payé par le client"** field shown **only for platform** reservations, with read-only computed commission. |
| `client/src/components/PricingSummary.jsx` (+ TVA display) | `client/src/components/PricingSummary.jsx` | T | **Audit & fix** the TVA lines to reflect the 2-rate model (user explicitly asked to check this). |
| `client/src/App.jsx` / routing + `client/src/hooks/useAuth.jsx` | `client/src/App.jsx`, `client/src/hooks/useAuth.jsx` | T | Role-aware routing: accountant sees a minimal sidebar (Comptabilité, Mot de passe, Se déconnecter) and is redirected to `/comptabilite` from any path outside `[/comptabilite, /settings/password]`. Admin sidebar nests the Comptabilité link under **Suivi financier** and adds **Mot de passe** under **Paramètres**. |
| `client/src/services/financeApi.js`, `client/src/services/reservationsApi.js`, `client/src/services/settingsApi.js` | `client/src/services/financeApi.js`, `client/src/services/reservationsApi.js`, `client/src/services/settingsApi.js` | T | `downloadAccountingSalesCsv(month,year)`, `getAccountingSales(...)` (structured JSON for the visual preview), `getAccountingPlatforms(...)`, settings VAT fields, `listUsers` / `createUser` / `resetUserPassword`, payment-date in `markPayment`. |

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `PageActionBar`, `FormDialog`, `HelpedTextField`, `EmptyState`, `LoadingState`, `ErrorAlert`, `TableCard`/`DataPageScaffold`, `PasswordField` | The Comptabilité page and Settings additions render with existing generics. |
| **Created (new generic)** | `MonthYearPicker` | Shared month + year selector card. Created during the Suivi taxe de séjour visual-alignment pass (2026-05-30) — now used by both `/comptabilite` and `/finance/tourist-tax` for visual coherence. Both selectors share the same `180 px` width on `sm+`; the row is `alignItems: flex-start` so any `helperText` hangs below "Mois" without pushing "Année" down. Exposes `toYearMonth`/`fromYearMonth` helpers so callers hitting endpoints expecting `YYYY-MM` (tourist tax) can convert without owning the format logic. Supports `maxMonth` to disable forward months (tourist tax = past months only). |
| **Specific (kept feature-local)** | `PlatformCommissionPreview` (table inside AccountingPage) | Tied to the accounting payload; a `TableCard` composition. |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/api/accounting/sales.csv?month=MM&year=YYYY` | — | `text/csv` attachment | Auth: admin **or** accountant. Balanced journal lines for the month. |
| GET | `/api/accounting/sales?month=MM&year=YYYY` | — | `{ entries:[…], totals:{ entriesCount, totalDebits, totalCredits, allBalanced } }` | Auth: admin **or** accountant. Structured JSON mirror of the CSV (one entry per encaissement, lines classified `client`/`revenue`/`vat`, each carrying its `accountLabel`). Drives the visual journal preview. |
| GET | `/api/accounting/platforms?month=MM&year=YYYY` | — | `{ rows:[{client,platform,gross,commission,net,date}], totals }` | Preview/JSON for the page table. |
| GET/PUT | `/api/settings` | `{ vatRateAccommodation, vatRateStandard, … }` | settings | Admin-only; validate 0–100. |
| GET/POST/PUT | `/api/users` | `{ email, role, password? }` | safe user(s) | **Admin-only**; create/reset accountant. |
| PATCH | `/api/reservations/:id/payment` | `{ depositPaid?, depositPaidDate?, balancePaid?, balancePaidDate? }` | shaped reservation | Records real payment date. |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

See the other half.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.

## 10. Implementation progress

- **PR 1 — VAT 2-rate global refactor ✅ (`feature/vat-two-rate-global`).** Two global rates in
  `app_settings` (`vatRateAccommodation` 10, `vatRateStandard` 20), read by the pricing engine
  (`utils/pricing.js` `getGlobalVatRates`) for the quote, by `financeModel`, and by the devis PDF
  (`utils/devisPdf.js`). Accommodation → its own rate; options/custom options/resources → standard.
  New **Paramètres → Taux de TVA** section (`SettingsVatSection`); the per-property VAT fields are
  removed from the property form, and the per-property `vatPercentage*` columns are **dropped** from
  the schema (`ALTER TABLE … DROP COLUMN`) after a defensive backfill. Reservation TVA summary verified
  (reads the quote, reflects the 2 rates). Tests: `pricing-vat-two-rates` (5).
- **PR 2 — Payment dates + platform gross/commission ✅ (`feature/payment-dates-platform-gross`).**
  New `reservations.depositPaidDate`, `balancePaidDate` (real encaissement dates, defaulted to today
  on flip-to-paid, editable, cleared on un-pay), and `clientGrossAmount` (TTC amount the guest paid the
  platform; only meaningful for non-direct bookings). `commissionAmount` derived in the shaped payload
  as `gross − finalPrice` (clamped at 0). Write boundary rejects `gross < net` with
  `400 GROSS_BELOW_NET`. FinanceSection shows a "Payé le" date input next to each paid toggle, and a
  platform-only "Prix payé par le client" + computed "Commission plateforme" caption (hidden on direct).
  Tests: `client-gross-amount` (7), `reservations-commission` (7). Verified live in the browser
  (visibility toggling on platform change, commission auto-computed, paid-date defaults to today).
- **PR 3 — Accountant role + read-only Comptabilité page + monthly CSV export ✅
  (`feature/accountant-accounting-export`).** New `accountant` role; fail-closed
  `middleware/enforceRoleAccess.js` confines it to `GET /api/accounting/*` + self routes
  (everything else → `403 FORBIDDEN_ROLE`). Admin can create/reset the accountant from
  **Paramètres → Accès comptable** (new `SettingsAccountantAccessSection`). New `/comptabilite`
  page (nested in the admin sidebar under "Suivi financier") with month/year picker, "Télécharger
  le CSV" action, and the platform-commissions preview table. Sales CSV is balanced double-entry
  (`C<NAME>` debit + 70xxx + 44571x00 credits, pro-rated per encaissement). Turnover basis = **net**
  (see §9). One CSV regardless of source; platform info on the debit row only. New files:
  `constants/accounting.js`, `middleware/enforceRoleAccess.js`, `models/accountingModel.js`,
  `controllers/{accountingController, usersController}.js`, `routes/{accounting, users}.js`,
  `utils/{csv, accountingExport}.js`, `pages/AccountingPage.js`,
  `components/SettingsAccountantAccessSection.js`.

  **Follow-ups merged into the same PR after Adrien's review:**
  - **Dedicated change-password page** at `/settings/password` (`ChangePasswordPage`), common to
    every authenticated role. The legacy Sécurité card was removed from both `SettingsPage` and
    `AccountingPage` to deduplicate. Admin sees a new "Mot de passe" sub-item at the bottom of the
    Paramètres group; accountant gets a minimal sidebar (Comptabilité, Mot de passe, Se déconnecter)
    and is client-side-redirected to `/comptabilite` from any path outside
    `[/comptabilite, /settings/password]`.
  - **Visual journal preview** above the platforms table on `/comptabilite`: one card per
    encaissement mirroring exactly what is in the CSV — header bar (date / kind / client / platform
    chip / encaissement TTC / balanced badge), optional platform sub-bar (gross + commission),
    inline journal table coloured per line type. Card border turns red on imbalance. Backed by a
    new `GET /api/accounting/sales` JSON endpoint (`buildStructuredEntries(entries)`), a strict
    mirror of `buildRows(entries)` so the CSV and the UI cannot drift.
  - **Account labels** under each account number: `Location gîte`, `Prestation complémentaire`,
    `Activité diverse`, `TVA 10 %`, `TVA 20 %`, `Compte client`. Centralised in
    `constants/accounting.js` (`ACCOUNT_LABELS`, `accountLabel`); the CSV itself is unchanged.
  - **Client name → reservation link (admin only)**: in each journal card, the client name is a
    `<Link to="/reservations/{id}">` for admins, plain text for accountants (who can't reach
    reservations anyway).
  - **URL-backed picker state** (`useSearchParams`): the page reads `?month=&year=` and stays
    synced; picker changes `replace:true` the entry so the back-button from a reservation file
    returns to the exact same month + year (verified round-trip: select Mai → click client →
    browser back → still on Mai).
  - **Per-card pro-rata context**: each card header shows `XX % du séjour (YYY,YY €)` directly
    under the encaissement amount so the relationship to the full stay total is immediate
    (e.g. `30 % du séjour (360,00 €)`, `71 % du séjour (360,00 €)`). The earlier "Comment lire ces
    écritures" info Alert was dropped on Adrien's request — the per-card caption + the account labels
    (rule 24) carry enough context on their own.
  - **Complément à percevoir** (rule 28): brought to the surface a long-standing silent gap on
    fully-paid reservations whose total had grown after the fact (Adrien spotted it on res #12087:
    finalPrice 600 + tax 4,80 vs deposit 109,44 + balance 255,36 → 240 € unbilled). The engine now
    derives the leftover, the FinanceSection shows a 3rd block when > 0, and the accounting export
    treats it as a 3rd encaissement type (kind = 'complement'). Pro-rata base shifted from
    `finalPrice` to `totalStayPrice` (= finalPrice + tourist tax) so D + B + C = 100 % to the cent.
    New tests: `pricing-complement` (7). Full suite green (440).

  Tests: `csv` (6), `accounting-export` (19), `enforce-role-access` (8), `users-model-admin` (7).
  Full server suite green (433).
