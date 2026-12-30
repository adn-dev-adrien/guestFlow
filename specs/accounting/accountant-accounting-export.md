# Accountant access + monthly accounting export

| Field | Value |
|---|---|
| **Status** | Implemented (PR 1 ✅, PR 2 ✅, PR 3 ✅ — example CSV expected from accountant; format tweaks tracked as a follow-up) |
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

> **Sans test** — modèle à deux taux, remplacé le 2026-06-03 par
> [single-vat-rate.md](single-vat-rate.md) : le comptable a tranché que toute l'offre relève du taux
> réduit unique, et `vatRateStandard` a quitté le schéma. Cette règle ne décrit plus le système — la
> prouver demanderait de ressusciter la colonne. Le comportement d'aujourd'hui est couvert par
> `single-vat-rate.md`. *(Relevé le 2026-09-01 en mesurant la couverture.)*

2. **Accommodation** (the nightly stay, incl. extra-guest surcharge) uses `vatRateAccommodation`.
   **Everything else billable** — options, custom options, resources — uses `vatRateStandard`.

> **Sans test** — modèle à deux taux, remplacé le 2026-06-03 par
> [single-vat-rate.md](single-vat-rate.md) : le comptable a tranché que toute l'offre relève du taux
> réduit unique, et `vatRateStandard` a quitté le schéma. Cette règle ne décrit plus le système — la
> prouver demanderait de ressusciter la colonne. Le comportement d'aujourd'hui est couvert par
> `single-vat-rate.md`. *(Relevé le 2026-09-01 en mesurant la couverture.)*

3. The pricing engine, the reservation/devis quote, the **devis PDF** and the reservation **TVA summary**
   must read these two global rates. The three per-property VAT columns are **dropped** (migrated
   first, see §5).

> **Sans test** — modèle à deux taux, remplacé le 2026-06-03 par
> [single-vat-rate.md](single-vat-rate.md) : le comptable a tranché que toute l'offre relève du taux
> réduit unique, et `vatRateStandard` a quitté le schéma. Cette règle ne décrit plus le système — la
> prouver demanderait de ressusciter la colonne. Le comportement d'aujourd'hui est couvert par
> `single-vat-rate.md`. *(Relevé le 2026-09-01 en mesurant la couverture.)*

4. **No price total may change** for an existing reservation purely because of this refactor *unless* its
   stored property rates already differed from 10/20 — and any such change must be surfaced, never silent.
   Tourist tax stays out of VAT entirely (unchanged).

> **Sans test** — modèle à deux taux, remplacé le 2026-06-03 par
> [single-vat-rate.md](single-vat-rate.md) : le comptable a tranché que toute l'offre relève du taux
> réduit unique, et `vatRateStandard` a quitté le schéma. Cette règle ne décrit plus le système — la
> prouver demanderait de ressusciter la colonne. Le comportement d'aujourd'hui est couvert par
> `single-vat-rate.md`. *(Relevé le 2026-09-01 en mesurant la couverture.)*


### 3.2 Payment dates (real encaissement date)

5. Marking the **deposit** or **balance** as paid records a real **payment date** (`depositPaidDate` /
   `balancePaidDate`), defaulting to **today**, editable. Un-marking clears it.
6. The accounting export is driven by these payment dates — **one journal entry set per encaissement**,
   dated at the encaissement's payment date.

### 3.3 Platform gross/commission

7. *(Retired 2026-11-26 — the « prix payé par le client » input was removed on 2026-06-21: the platform commission is now typed by the operator; see
   `specs/platforms/platform-commission-line.md` revision 2026-06-21 and `platform-per-echeance-commission.md`.)* `reservations.platformGrossAmount` /
   `clientGrossAmount` remain only as the platform's recorded gross (the journal's « Prix payé client » column).

> **Sans test** — retired rule

8. *(Rewritten.)* `finalPrice` is the **total séjour** the guest is billed (the engine no longer stores the net in the
   solde: `platform-per-echeance-commission.md` rule 2). The commission is **operator-entered** per échéance
   (`acompteCommissionAmount`, `platformCommissionAmount`), never derived as gross − net, and the old « gross < net → 400 » validation
   no longer exists (`accounting-platform-commission-and-no-deposit.md` rule 11).

> **Sans test** — retired rule

9. Platform gross/commission/platform-label/client-name appear in the export (see §3.4 rule 14).

### 3.4 Monthly accounting CSV

10. The accountant selects a **month + year**; the server returns **one CSV** with **all sales** of that
    month (direct **and** platform), as **balanced double-entry journal lines**.
11. A "sale" is recognised **per encaissement** (rule 6): the month's CSV lists every deposit/balance whose
    **payment date** falls in that month. A reservation paid across two months appears in both.
12. Each encaissement produces a balanced set of lines:
    - **1 debit line** on the **client account** `C<NAME>` for the encaissement **TTC** amount.
    - **N credit lines** on the **revenue accounts** for the encaissement's **HT**, split by bucket:
      accommodation → `70600000`; options + custom options → `70600010`; resources → `70601000`.
    - **M credit lines** on the **VAT accounts** for the encaissement's VAT, by rate:
      10% → `44571100`; 20% → `44571200`.
    - Bucket/VAT amounts are pro-rated **within the destination the encaissement collects** (`accounting-books-the-money-collected.md`
      rules 5-7), not by `payment / total TTC` of the whole stay; rounding residue is absorbed so **Σ credits == debit** to the cent.
13. **Columns** (pinned 2026-06-01 from Adrien's accountant `Exemple export ventes SOLIO.csv`):
    9 mandatory columns matching the example byte-for-byte, then 3 GuestFlow-specific
    info columns the accountant can ignore.

    ```
    Jour ; Mois  ; Année ; Journal ; Pièce ; Libellé de l'écriture ; Compte ; Débit ; Crédit
      └─ trailing space in header is intentional (byte-for-byte)
    + Plateforme ; Prix payé client ; Commission   (GuestFlow extension, debit row only)
    ```

    - `Journal` is constant `VT` (Ventes).
    - `Pièce` is **empty** for now — left blank until Adrien settles a numbering scheme with the
      accountant (see §9 / §10), except for a sale made outside any stay, which carries its invoice number
      (`resource-booking-pricing-and-invoicing.md` rule 22), and for a stay payment that has its Qonto invoice
      (`stay-invoices.md` rule 16, 2026-12-18). The column stays in the header so the structure is stable.
    - `Libellé de l'écriture` = "FIRSTNAME LASTNAME" uppercased (matches the example style:
      `CLAIRE NOTIN`, `RELAIS PETITE ENFANCE TOURNON`). Falls back to `RÉSERVATION #ID` if names are empty.
    - `Débit` / `Crédit`: counter-side cells render as literal `0` (not empty) — accountant's
      software ingests these as numeric. Whole numbers render bare (`144`, `0`); fractions render
      with French-style comma decimal at 2 places (`519,17`). Per the accountant's example.

13b. **`Pièce` numbering — open.** The accountant hasn't communicated a scheme; the SOLIO example
    uses `F-YYYY-NNN` (sequential per year). When Adrien decides (auto-generated at export time
    deterministic-by-paidDate, or persisted on each encaissement at first export), update
    `entryToRows` in `accountingExport.js` to fill the column.
    For the Qonto tool's FEC only, a piece reference per entry is settled by `accounting-sales-connector.md` §3.D
    (2026-12-15); this CSV's `Pièce` column is unchanged and this rule stays open for it.

14. **Client account** = `C` + first 6 chars of last name, uppercased, accent-stripped,
    non-alphanumerics removed, **no padding** (matches SOLIO `CNOTIN` 6 chars, `CCAGGUI` 7 chars
    variable width). Empty / unknown names → literal placeholder `CXXXXX`.

15. **Excluded from the export:** the **caution/garantie** (never revenue). Devis (`kind='devis'`)
    are never exported.

15b. **Tourist tax — included as a pass-through line** (policy change 2026-06-01 from the SOLIO
    example). The tax is part of the encaissement TTC (the customer paid it) so it MUST appear on
    the customer debit; the credit goes on the **`46710000`** "compte d'attente" pass-through
    account (the owner owes the tax to the commune, it's not turnover). The previous policy
    "tax stripped from journal, reported via Suivi taxe de séjour only" is RETIRED — the SOLIO
    example shows the tax credited on `46710000`, and the accountant needs both sides of every
    encaissement balanced. The Suivi taxe de séjour page stays — it's the operational view.

16. **CSV encoding**: **ISO-8859-1 (latin1)** without BOM. French accounting software
    (Sage/EBP/Cegid, and Excel French defaults) reads latin1 natively and chokes on UTF-8 BOMs.
    `serializeCsv(..., { bom: false })` produces the string; the controller re-encodes it with
    `Buffer.from(csv, 'latin1')` and serves with `Content-Type: text/csv; charset=ISO-8859-1`.
    Characters outside the latin1 range (rare for French customer names) get truncated to their
    low byte — acceptable for this use case.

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
21. **Sidebar — admin view:** the Comptabilité link lives under **Suivi financier** (next to Vue
    générale and Taxe de séjour). "Mot de passe" is the last sub-item under **Paramètres**.
22. **Sidebar — accountant view:** minimal — Comptabilité, Mot de passe, Se déconnecter (no Suivi
    financier wrapper, no Paramètres sub-menu, nothing else).
23. **Visual journal preview on `/comptabilite`** — above the platforms-commissions table, render
    **one card per encaissement** mirroring exactly what will end up in the CSV: header bar with the
    date / kind chip (Acompte / Solde) / client / platform chip (non-direct only) / encaissement TTC /
    balanced badge; optional platform sub-bar showing gross + commission; inline journal table
    coloured by line type (client = amber, revenue = green, VAT = blue) with monospace account
    numbers and a Σ row. The card border turns red when not balanced. Strict mirror: the JSON behind
    the preview comes from `entryToStructured(entry)`, which calls the same `entryToRows` walk as the
    CSV — any future export change appears in both at once.
24. **Account labels in the preview** — each account number is paired with its human label
    (`70600000 / Location gîte`, `70600010 / Prestation complémentaire`, `70601000 / Activité
    diverse`, `44571100 / TVA 10 %`, `44571200 / TVA 20 %`, `C… / Compte client`) shown as a small
    caption under the number. The CSV itself is unchanged — labels are a UI-only enrichment.
25. **Client name → reservation file link (admin only)** — in each journal card, clicking the client
    name navigates to `/reservations/{reservationId}`. The link is **only rendered for the admin
    role**; the accountant sees the name as plain text (they cannot reach reservations anyway —
    `/api/reservations/*` returns `403 FORBIDDEN_ROLE` for them).
26. **Month / year persisted in the URL** — `/comptabilite?month=MM&year=YYYY`. Picker changes
    `replace:true` the current history entry (no spurious back-stack noise); navigating to a
    reservation file pushes a normal entry, so the browser back-button restores the previously
    selected month + year. URLs are bookmarkable and shareable; bounds are validated client-side
    (month 1–12, year 2000–9999, otherwise fall back to the previous-month default).
27. **Per-card pro-rata context** — under the encaissement amount in each card header, a small
    caption `XX % du séjour (YYY,YY €)` makes the pro-rata and the total stay TTC visible at a glance
    (e.g. `30 % du séjour (360,00 €)` for an acompte on a 360 € stay). Together with the per-line
    account labels (rule 24) this is enough on-screen context — no separate explanatory panel.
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
29. *(Rewritten 2026-11-26.)* **Pro-rata base.** The original rule (every encaissement pro-rated against
    `totalStayPrice`, tourist tax included) is superseded: the tourist tax is carved out of each entry as its own
    46710000 credit (`tourist-tax-on-solde.md`), and the rest is pro-rated within the destination the entry collects
    (`accounting-books-the-money-collected.md` rules 5-7). The entries still sum back to the money that moved.

> **Sans test** — retired rule

30. *(Rewritten 2026-11-26.)* **Owner-collect non-direct stays.** The carve-out of 2026-05-30 (complement stripped of its
    tourist tax, a pure-tax complement **dropped**) is superseded by rule 15b: the tax is booked on 46710000 and a
    pure-tax complement is **kept** as one debit / one credit entry (`accounting-model-tourist-tax.unit.test.js`).
    The tax rides on the complement for those stays (`taxRoutedToComplement`), and deposit + balance carry none.

> **Sans test** — retired rule (the surviving behaviour is pinned by `accounting-model-tourist-tax.unit.test.js`)

**Edge cases:**
- Encaissement marked paid but no real date yet (legacy rows) → backfilled to the **due date** on
  migration; surfaced as the encaissement date until edited.
- Gross < net on a platform reservation → **400** validation error (commission can't be negative).
- A reservation with `finalPrice = 0` or fully offered → produces no revenue lines (skipped), but a paid
  caution still never appears.
- Month with no encaissements → CSV with header only (or an explicit "no rows" — §9).
- Property whose stored VAT rates were not 10/20 → the migration logs/surfaces the affected reservations
  (rule 4); never silently re-prices.

### Review fixes (2026-10-18, mega review #5)

31. **Latin-1, transliterated.** The CSV stays ISO-8859-1 without BOM (rule 16, the accountant's
    example file), so every cell is transliterated before encoding: typographic quotes and apostrophes
    (« ’ », « “ ») → ASCII, dashes → « - », « … » → « ... », ligatures spelled out (« Œ » → « OE »),
    letters outside Latin-1 stripped of their accent (« ř » → « r », « Ł » → « L »), anything else
    « ? ». Latin-1 letters (é, ç, Ë) are kept. *Why:* « Zoë D’Œuvre » came out « ZO\xCB D\x19RUVRE » —
    « ’ », typed by every iPhone, became the control byte 0x19.
32. **A prorated bucket splits its TTC share at its rate**: TTC × fraction, then HT = TTC ÷ (1 + rate)
    and VAT = TTC − HT. A whole bucket (fraction 1) keeps its own HT and VAT. *Why:* prorating HT and
    VAT separately gave 117,28 / 11,72 for 129,00 € at 10 %, a cent off the accountant's own
    117,27 / 11,73.

### Final review fixes (2026-10-18)

33. **A month already exported keeps its cents.** Rule 32's split applies to payments dated from
    **1 October 2026** (`SPLIT_TTC_FROM`); an earlier payment keeps HT and VAT prorated separately, as
    it was exported. *Why:* the final review of 2026-10-18 (N4) re-exported February–October 2026 and
    found three entries one cent off what the accountant may already have imported — April
    (Kappa 624,54 / 62,46), July (Sigma 40,34 / 11,23), September (Lima 117,28 / 11,72).
    Re-exporting a closed month must give the same file. *(2026-10-19: the fixed 1 October cutoff is
    replaced by rule 35 — production exports October before this version is installed.)*
34. **A trop-perçu refunded is counted once** (2026-10-18, final review N1; the rule lives in
    `reservation-refunds.md` rule 36). The solde entry of a paid then reduced stay books the amount
    received; the refund entry gives back the trop-perçu. Client account net = received − refunded,
    46710000 never negative for the stay.
35. **The split starts the month after the version is installed (2026-10-19).** Rule 33's cutoff is
    no longer a fixed date: on its first start, accounting-export 1.0.5 stores `ttcSplitFrom` = the
    first day of the next month in `plugin_settings` (migration `ttc_split_from_v1`, written once,
    never moved by a later start). Payments dated before it keep HT and VAT prorated separately, as
    every release before exported them; from it, rule 32 applies. Not an operator setting: the
    Plan comptable page does not show it and an erasure leaves the fallback, **1 November 2026**.
    *Why:* the second pass of the final review (minor 3) noted that production, which never had the
    split, may export October before installing this version: a fixed 1 October cutoff would then
    move October's cents on a re-export.
    *Reading of 2026-11-09 (verification R35b, finding 2):* the same cutoff guards the closing refund of a
    stay paid with one method (mixed-method-payments rule 58): accounting-export 1.2.2 stores
    `stayClosingFrom` = the first day of the next month (migration `stay_closing_from_v1`, written once;
    erased → 1 December 2026); a refund dated before it keeps its lines.

---

### Platform penalties (Implemented 2026-10-28)

36. **A platform penalty is its own entry** (`reconciliation-assisted-matching.md` rule 28): dated on the
    penalty's date, debit the « Pénalités plateformes » account (setting `platformPenaltyAccount`, default
    `658000` until the accountant confirms it), credit the client's auxiliary account, no VAT, no 70xxx line.
    The balance entry keeps its commission, or carries the lowered one when the declaration moved the penalty
    out of the payout's commission. *Why:* a penalty kept on a payout was booked as commission, with
    deductible VAT, whenever the operator typed the bank amount as the payout.

### VAT regime per reservation (Implemented 2026-10-28)

37. **Each entry is booked under its reservation's VAT regime (2026-10-28, Implemented — [vat-optional-mode.md](vat-optional-mode.md) rule 12g).**
    The sales rate of every entry (stay buckets, end-of-stay, mid-stay, arrival adjustments, refunds)
    is the rate of the reservation's VAT period, not the global setting. A « Sans TVA » reservation
    produces no 4457x line, its revenue lines carry the whole TTC share, its platform commission is
    booked TTC with no 44566 line whatever `hasVatOnCommission`, and a cancellation compensation is
    booked at 0 %. A month may mix both kinds of entries; each stays balanced.

### Accounting synthesis (2026-11-05)

38. **The CSV download stamps the last export, and its rows carry their role beside them** ([accounting-synthesis.md](accounting-synthesis.md)
    rules 3 and 16). A built CSV records `{ at, month }` (server local time) in the plugin's settings store, read by
    the synthesis's checks strip; a refused download records nothing. Each row the engine writes carries its role
    and VAT rate as a non-enumerable property (`entryVentilation`), so the synthesis reads the very rows of the
    CSV: the file's bytes are unchanged (pinned by a golden file).

### Commission settings are dated (loop 2 round 3, 2026-12-10)

39. **A month already exported never changes because of a later commission setting** (owner decision D-L2-10). A platform's commission VAT
    regime and account, the commission VAT rate and the default commission account apply from the month they were chosen, by dated periods
    ([platform-host-statement-and-commission-vat.md](../platforms/platform-host-statement-and-commission-vat.md) rule 30); the commission of a
    split solde counts pro rata of the share on the books ([accounting-books-the-money-collected.md](accounting-books-the-money-collected.md) rule 18).

### A tourist tax that fell is settled by an entry of its own (loop 2 round 3 pass 3, 2026-12-10)

40. **« Taxe de séjour ajustée »: a zero-money entry for a tax that fell after it was collected** (owner decision D-L2-12). When a stay's tourist tax falls
    after it was collected (a party corrected after payment) and no entry still to come carries the difference, the day of the change writes an entry where
    no money moves: debit 46710000 (the tax collected), credit the revenue accounts of the sale that collected it, with their VAT (the same split), dated that
    day and never rewritten. It appears in the journal, the CSV (same columns, journal code and libellé as the stay's other entries, no client line and no
    platform columns) and the sales JSON (direction `taxFall`), balanced; the synthesis counts it as an entry, never as a payment. A tax that rises back writes
    the mirror entry (sides swapped). The tax account of a stay therefore always equals the tax declared on the « Suivi taxe de séjour » page
    ([accounting-books-the-money-collected.md](accounting-books-the-money-collected.md) rule 19). A month already exported never changes: the entry is
    dated the day of the change. It is written whatever the gesture (a save, a payment mark or unmark, a refund), for a stay on an installment plan as for
    the others, and for a tax that fell after an end-of-stay complement was collected: that complement's own entry is never rewritten.

41. **The plan names the drinks account « Boissons »** _(loop 2 round 4 third pass, accounting-export-e6, 2026-12-10)_. The « Plan comptable » card shows the account of the drinks sold outside a
    stay under the « Ventes » group, labelled « Boissons » (`PLAN_LABELS.drinksRevenueAccount`), with no « Par défaut : » line while its default is empty. Test:
    `client/src/plugins/accounting-export/__tests__/PlatformAccountsPage.drinks-label`.
    > 2026-12-15: amended by specs/accounting/finance-channels-and-stays.md rules 18-19 — the « Plan comptable » card is the fourth tab of Comptabilité (`/comptabilite?tab=plan`); the menu entry is removed and `/comptabilite/plateformes` opens the tab.

42. **The Comptabilité page's journal cards and refusals** _(loop dec3, accounting-export-5 to -7, genericity-8, 2026-12-25)_. A card names its kind
    (« Échéance n », « Vente hors séjour », « Pénalité plateforme », …), shows « Pièce <number> » (the CSV's `Pièce`) beside its date, and says
    « N % du séjour » only for a stay entry; a sale outside a stay shows its own label. The Écritures tab shows the server's refusal message
    (a missing account) with a « Plan comptable » button, never a « Réessayer » that cannot succeed. The operator's drinks account reads
    « Boissons » on the card and in the synthesis. The « tax only » notice compares the tourist-tax account through the plan's role. Tests:
    `client/src/plugins/accounting-export/__tests__/AccountingPage.journal-kinds`, `AccountingPage.load-refusal`,
    `server/src/plugins/accounting-export/tests/drinks-account-label.unit.test.js`, `sales-json-tax-only-renamed-account.unit.test.js`.

43. **The premium of a processor-priced insurance line is booked for the insurer** _(loop dec3, insurance-8, 2026-12-26; specs/payments/cancellation-insurance.md rule 36)_. The plan gains the role `insurancePremiumAccount` (« Prime d’assurance annulation (pour l’assureur) », Plan comptable › Taxes, default `46720000`): a third-party account, never revenue, 0 % VAT. A receipt on a stay the sale-line readers serve cuts the insurance line in its two parts (`receiptLineCut`): the premium is the bucket `insurancePremium` (one `revenue:insurancePremium` journal line at 0 %, which the VAT return shows as a 0 % row on that account), the margin stays in `options` at the VAT rate stored with the line. On a stay carrying a split line the options are weighed net of the stay discount's share on the other options (never off the insurance line; an absent stored share is 0), and the receipt is allocated over `[other options, premium, margin]` first — the vector the invoices use — then the other options over their classes; a stay without a split line cuts as before (`tests/receipt-cut.stay-discount-insurance.unit.test.js`, `tests/insurance-journal-invoice-same-vector.unit.test.js`). A stay without a split books as before; an exported month is never re-cut (no stay holds a split before this rule). A receipt takes its share of the premium only when its moment collects the insurance line (the plan's receipts; never a complement or a mid-stay note, unless the line is collected at arrival). The avoir of a split line is cut over the premium (debit of the third-party account, no VAT) and the margin, and the closing avoir debits the premium on that account (`cancellation-insurance` rule 37; `server/src/tests/insurance-avoir-split.unit.test.js`, `server/src/tests/insurance-receipt-moment.unit.test.js`). Tests: `server/src/tests/insurance-premium-books.unit.test.js`.

44. **The commission of an insurance policy is an entry of its own** _(2026-12-29; specs/plugins/meetch-cancellation-insurance.md rule 39)_. The insurance plugin hands dated, signed movements through `ctx.journalEntries` (kind `insuranceCommission`); the export books them in the sales journal: debit `insurancePremiumAccount`, credit the plan role `insuranceCommissionAccount` (« Commissions d’assurance », Plan comptable › Commissions et produits divers, default `70820000`), no VAT; a negative movement swaps the sides. Label « COMMISSION ASSURANCE <client> », or the policy's reference once the stay is gone.

## 4. Architecture

> **Moved to plugin `accounting-export` (phase 2, `specs/plugins/plugins-phase-2-hosts.md`) — current file map
> (audit 2026-10-27).** The tables below are the map at implementation time. The code lives in
> `server/src/plugins/accounting-export/`: `server/src/plugins/accounting-export/controller.js` (CSV export, commissions) · `server/src/plugins/accounting-export/accountingModel.js`
> (read-only DB layer) · `server/src/plugins/accounting-export/accountingExport.js` (pure engine) · `server/src/plugins/accounting-export/accountPlan.js` (buckets → accounts) ·
> `server/src/domains/finance/utils/accounting/latin1.js` (rule 31) · `server/src/plugins/accounting-export/platformAccountsController.js` / `server/src/plugins/accounting-export/platformAccountsModel.js`
> (`/api/accounting/platform-accounts`) · `server/src/plugins/accounting-export/settings.js` (account and VAT settings in `plugin_settings`) ·
> `server/src/plugins/accounting-export/index.js`. Client `client/src/plugins/accounting-export/`: `client/src/plugins/accounting-export/AccountingPage.jsx`,
> `client/src/plugins/accounting-export/PlatformAccountsPage.jsx`, `client/src/plugins/accounting-export/PlatformAccountsLink.jsx`, `client/src/plugins/accounting-export/index.js`.

> **Fat backend, thin frontend.** All journal-line generation, pro-rata splitting, rounding, VAT
> extraction, account mapping and CSV serialization live on the server. The Comptabilité page only picks a
> month and downloads the file. The reservation form only renders the new fields and submits them.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/database.js` | `server/src/database.js` | T | Migrations: add `app_settings.vatRateAccommodation/vatRateStandard`; backfill from old per-property rates; add `reservations.depositPaidDate/balancePaidDate/clientGrossAmount`; backfill paid-dates from due-dates; ensure a `users.role` value set; (retire the 3 per-property VAT columns — keep but stop reading, or drop after backfill — §9). |
| `server/src/domains/pricing/utils/pricing.js` | `server/src/domains/pricing/utils/pricing.js` | T | Read the **two global VAT rates** instead of three per-property ones; accommodation→accommodation rate, options/custom/resources→standard rate. Behaviour-preserving except the intended 3→2 change. |
| `server/src/plugins/accounting-export/accountingExport.js` | — | C | **Pure** engine: given a month's encaissements (already shaped by the model) → balanced journal lines (`buildRows` for the CSV, `buildStructuredEntries` for the JSON preview — same data, same line order, same rounding). Adds `accountLabel` per line for the visual preview. Unit-tested. |
| `server/src/shared/csv.js` | — | C | Pure CSV serializer (`;`, BOM, comma decimals, escaping). Reusable. |
| `server/src/plugins/accounting-export/accountingModel.js` | — | C | Reads encaissements for a month: joins reservations (`kind='reservation'`) + clients + per-bucket HT/VAT from the quote, filtered by `depositPaidDate`/`balancePaidDate` in [month]. Returns rows for the export engine. No HTTP. |
| `server/src/domains/settings/models/settingsModel.js` | `server/src/domains/settings/models/settingsModel.js` | T | Add the two VAT columns to `COLUMNS`/`DEFAULTS`. |
| `server/src/domains/reservations/models/reservationsModel.js` | `server/src/domains/reservations/models/reservationsModel.js` | T | Persist/read `depositPaidDate`, `balancePaidDate`, `clientGrossAmount`; compute `commissionAmount` (gross−net) in the shaped payload; set paid-date when `markPayment` flips a paid flag. |
| `server/src/domains/settings/models/usersModel.js` | `server/src/domains/settings/models/usersModel.js` | T | `createUser({email,password,role})`, `listUsers()`, `resetUserPassword()`; role-aware. |
| `server/src/plugins/accounting-export/controller.js` | — | C | Thin: validate `?month=&year=`, call model+engine+csv, set `Content-Disposition` CSV. |
| `server/src/domains/settings/controllers/settingsController.js` | `server/src/domains/settings/controllers/settingsController.js` | T | Accept/return the two VAT rates; validate 0–100. |
| `server/src/domains/settings/controllers/usersController.js` | — | C | Admin-only create/reset/list accountant; validation. |
| `server/src/domains/finance/routes/accounting.js` | — | C | `GET /api/accounting/sales.csv`, `GET /api/accounting/platforms` (preview/JSON). Thin. |
| `server/src/domains/settings/routes/users.js` | — | C | Admin-only user management. Thin. |
| ~~`server/src/middleware/requireRole.js`~~ | — | C | `requireRole('admin')`; plus an accountant allow-list guard. |
| `server/src/domains/settings/utils/requireAuth.js` | `server/src/domains/settings/utils/requireAuth.js` | T | Keep auth gate; expose `req.user.role` for the role guards mounted per-router in `server/src/index.js`. |
| `server/src/index.js` | `server/src/index.js` | T | Mount accounting/self routes for any authenticated user; wrap all other business routers in `requireRole('admin')` (fail-closed for `accountant`). |
| `server/src/plugins/accounting-export/accountPlan.js` | — | C | Account numbers (`70600000`…, `44571100/200`), bucket→account map, client-account format params. Single source of truth. |
| _(none)_ | — | — | A `create-accountant` CLI was not built: the Settings section was chosen (§9). |
| `server/src/tests/` | `server/src/plugins/accounting-export/tests/accounting-export.unit.test.js`, `server/src/tests/csv.unit.test.js`, `server/src/tests/pricing-vat-single-rate.unit.test.js`, ~~`accounting-model.unit.test.js`~~, ~~`require-role.unit.test.js`~~, `server/src/tests/users-model.unit.test.js` (extend) | C/T | Cover §7. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/plugins/accounting-export/AccountingPage.jsx` | — | C | Read-only Comptabilité page: month/year picker + "Télécharger le CSV" + **visual journal cards** (one per encaissement, mirror of the CSV) + platform-commission preview table. Uses `PageActionBar`. |
| ~~`client/src/pages/ChangePasswordPage.js`~~ | — | C | Dedicated change-password page at `/settings/password`. Common to every authenticated role (admin + accountant). Wraps `ChangePasswordForm` in a `PageActionBar` card. |
| ~~`client/src/pages/SettingsPage.jsx`~~ | ~~`client/src/pages/SettingsPage.jsx`~~ | T | New "TVA" fields (2 global rates); admin **"Accès comptable"** section to create/reset the accountant. The legacy in-page Sécurité card was **removed** — change-password now lives only on `/settings/password`. |
| ~~`client/src/components/SettingsAccountantAccessSection.js`~~ | — | C | Admin-only Settings card: detects the existing accountant, lets you create one (first run) or reset its password. Includes a "Générer un mot de passe" helper. |
| `client/src/components/reservation/FinanceSection.jsx` | `client/src/components/reservation/FinanceSection.jsx` | T | Add **payment-date** inputs next to each "payé" toggle; add the **"Prix payé par le client"** field shown **only for platform** reservations, with read-only computed commission. |
| `client/src/components/PricingSummary.jsx` (+ TVA display) | `client/src/components/PricingSummary.jsx` | T | **Audit & fix** the TVA lines to reflect the 2-rate model (user explicitly asked to check this). |
| `client/src/App.jsx` / routing + `client/src/hooks/useAuth.jsx` | `client/src/App.jsx`, `client/src/hooks/useAuth.jsx` | T | Role-aware routing: accountant sees a minimal sidebar (Comptabilité, Mot de passe, Se déconnecter) and is redirected to `/comptabilite` from any path outside `[/comptabilite, /settings/password]`. Admin sidebar nests the Comptabilité link under **Suivi financier** and adds **Mot de passe** under **Paramètres**. |
| `client/src/services/financeApi.js`, `client/src/services/reservationsApi.js`, `client/src/services/settingsApi.js` | `client/src/services/financeApi.js`, `client/src/services/reservationsApi.js`, `client/src/services/settingsApi.js` | T | `downloadAccountingSalesCsv(month,year)`, `getAccountingSales(...)` (structured JSON for the visual preview), `getAccountingPlatforms(...)`, settings VAT fields, `listUsers` / `createUser` / `resetUserPassword`, payment-date in `markPayment`. |

**Component reuse declaration:**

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

All accounting/users endpoints are auth-gated; non-accounting business routes reject `accountant` with
**403 FORBIDDEN_ROLE** (fail-closed, server-side).

---

## 5. Data model

**`app_settings`** (singleton): add `vatRateAccommodation REAL DEFAULT 10`, `vatRateStandard REAL DEFAULT 20`.
- Backfill: from the most common / a chosen property's old `vatPercentageAccommodation` (→ accommodation)
  and `vatPercentageOptions` (→ standard); default 10/20 if absent.

**`reservations`**: add `depositPaidDate TEXT`, `balancePaidDate TEXT`, `clientGrossAmount REAL` (platform
gross; NULL/0 for direct), and **`complementAmount REAL NOT NULL DEFAULT 0`**, **`complementPaid INTEGER NOT NULL DEFAULT 0`**,
**`complementPaidDate TEXT`** (the 3rd encaissement slot — see rule 28).
`commissionAmount` is **derived** (gross − `finalPrice`), not stored.
- Backfill: `depositPaidDate = depositDueDate WHERE depositPaid=1`; same for balance.
  `clientGrossAmount` left NULL (legacy platform reservations have no gross until edited).
  `complementAmount` backfilled on existing fully-paid reservations as `max(0, finalPrice + touristTaxTotal − depositAmount − balanceAmount)`
  so the silent gap (e.g. reservation #12087 in production) is immediately visible after the migration.

**`properties`**: the three `vatPercentage*` columns are **dropped** (`ALTER TABLE … DROP COLUMN`)
*after* the backfill copies their values into the two new globals. Migration is defensive: skips the
backfill if the old columns are already absent; skips the drop on subsequent runs.

**`users`**: no schema change (uses existing `role`); seed/create an `accountant` row.

**Data impact:** VAT refactor can change derived HT/VAT splits if a property's stored rates ≠ 10/20 — rule 4
requires surfacing, never silent re-pricing. Stored `finalPrice` (TTC) is untouched. Migrations idempotent.

## 6. UI / UX

- **Comptabilité page (`/comptabilite`)** — `PageActionBar title="Comptabilité"`, no Save/Cancel. A
  month/year picker + a primary "Télécharger le CSV" action (in the bar, icon `DescriptionIcon`).
  Below: the **"Détail des écritures du mois"** section — one card per encaissement showing exactly
  the lines that will be in the CSV, coloured by account type (client/amber, revenue/green,
  VAT/blue), each account paired with its human label (`Location gîte`, `TVA 10 %`, etc.). For
  **admin only**, the client name in each card is a link to `/reservations/{reservationId}`. Header
  chips: count, total débits, "Tout équilibré". Below that, the platform-commissions table. Empty
  month → friendly empty-state captions. Loading → spinner.
  **Responsive:** picker + button stack on `xs`; cards reflow on `xs` (header chips wrap).
- **`/settings/password` (`ChangePasswordPage`)** — `PageActionBar title="Changer le mot de passe"`,
  subtitle chip with the current user's email. A single card with `ChangePasswordForm` + success
  alert. Reachable by every authenticated user (admin and accountant); for accountants this is the
  only Paramètres-side page they can open.
- **Reservation FinanceSection** — under each "payé" toggle, a date input ("Payé le", default today,
  editable) enabled only when paid. A **"Prix payé par le client"** number field appears **only** when the
  reservation is platform-sourced, with a read-only "Commission plateforme : X €" caption beneath. Hidden
  entirely for direct bookings. **Responsive:** fields full-width and stacked on `xs`.
- **Settings** — a "TVA" block with two percentage fields (Hébergement / Standard, helper text giving the
  defaults 10 / 20). An admin-only "Accès comptable" block to create/reset the accountant login.
- **TVA summary in the reservation page** — audited to display the two-rate breakdown correctly.
- Copy in French throughout (e.g. "Payé le", "Prix payé par le client", "Commission plateforme",
  "Télécharger le CSV", "Mois", "Année").

## 7. Test plan

### Server unit tests
- [x] `pricing-complement.unit.test.js` (7) — complement = 0 by default and when only deposit paid;
      complement = `max(0, totalStayPrice − deposit − balance)` when both are paid; complement
      is frozen once `complementPaid = true`; never negative on a total-price drop; deposit +
      balance + complement always sums back to the total stay price.
- [x] `accounting-export.unit.test.js` (19) — per-encaissement balanced lines (Σ credits == debit),
      pro-rata split, rounding residue, account mapping per bucket, VAT-account by rate,
      client-account formatting (incl. accents/hyphens/padding), platform info on debit row only,
      multi-entry order; **structured-entries mirror buildRows entry-for-entry**; classify by account
      prefix; **accountLabel mapping** (Location gîte / Prestation complémentaire / Activité diverse
      / TVA 10 % / TVA 20 % / Compte client).
- [x] `csv.unit.test.js` (6) — `;` separator, BOM, comma decimals, quoting/escaping, empty input.
- [x] `pricing-vat-two-rates.unit.test.js` (5) — accommodation uses the accommodation rate,
      options/custom/resources use the standard rate; TTC totals unchanged.
- [x] `enforce-role-access.unit.test.js` (8) — admin unrestricted, accountant allowed on
      `GET /accounting/*` and self routes, blocked on POST/PUT/PATCH/DELETE there and on every
      non-accounting/non-self path, unknown role + no user 403 (fail-closed).
- [x] `users-model-admin.unit.test.js` (7) — `createUser` hashes the password, normalises the email
      (trim + lowercase), enforces `mustChangePassword=1` and `isActive=1`, UNIQUE on duplicate;
      `list()` returns safe shape (no hash leaked); `resetUserPassword` re-hashes and re-forces.
- [x] `client-gross-amount.unit.test.js` (7) — gross >= net, negative/NaN rejection.
- [x] `reservations-commission.unit.test.js` (7) — commission = gross − net, clamped at 0,
      platform-only.
- [x] `plugins/accounting-export/tests/accounting-exported-months-frozen.unit.test.js` (3) — rules 33,
      35: September and October 2026 keep 117,28 / 11,72; from the stored cutoff (fallback 1 November
      2026) 117,27 / 11,73; the migration stores the first day of next month once.
- [x] `tests/trop-percu-refund-books.unit.test.js` (1) — rule 34: 465,60 € paid, reduced, 110,40 €
      refunded → client account 355,20 €, 46710000 7,20 €, « Encaissé » and « Total perçu » 355,20 €.

### Manual UI verification
- [ ] Happy path: create accountant → log in → forced password change → see only `/comptabilite` → download
      a month CSV → open in Excel, lines balanced.
- [ ] Reservation: platform booking shows gross field + computed commission; direct booking hides it.
- [ ] Mark deposit paid → date defaults to today, editable; appears in that month's CSV.
- [ ] TVA summary on the reservation page reflects 10/20.
- [ ] Regression: existing reservation totals unchanged (rates already 10/20); pricing engine, devis PDF.
- [ ] Mobile checks on Comptabilité + FinanceSection.

## 8. Out of scope

- A full general-ledger / bank-reconciliation module. We export sales journal lines only.
- Purchases/expenses accounting (beyond the platform commission shown for context).
- Multiple accountants / granular permissions beyond the single read-only `accountant` role.
- PDF invoices per reservation (devis PDF already exists; not a fiscal sales invoice).
- Editing accounting entries in-app.

## 9. Open questions

(Resolved before Status → Approved.)
- Q: **Accountant's example CSV** — exact columns/order, separator, encoding, and **client-account format**
  (`C` + how many chars of which name, casing).  → A: **resolved 2026-06-01** after Adrien received the
  `Exemple export ventes SOLIO.csv` file. Columns: 9 SOLIO columns
  (`Jour;Mois ;Année;Journal;Pièce;Libellé de l'écriture;Compte;Débit;Crédit`) + 3 GuestFlow extension
  columns (`Plateforme;Prix payé client;Commission`). Encoding: **ISO-8859-1 (latin1)** without BOM.
  `Journal` = `VT` constant. `Pièce` empty for now (numbering scheme TBD with the accountant, see §13b).
  Client account = `C` + first 6 chars of last name (uppercased, accent-stripped, no padding —
  matches SOLIO's variable-width codes `CNOTIN` / `CCAGGUI`). Empty money cells render as literal `0`;
  whole numbers render bare. Tourist tax now flows on `46710000` pass-through (see §15b — policy change).
- Q: **Platform turnover basis** — for a platform sale, are the revenue accounts (70xxx) + VAT recognised on
  the **gross** (guest-paid) with commission booked as a **charge** line, or on the **net** the owner
  receives, with gross/commission shown only as info columns?  → A: **net** by default (Adrien, 2026-05-30) —
  simple, every sale has the same shape. To switch to gross + commission-as-charge, change
  `RECOGNISE_REVENUE_ON` in `constants/accounting.js` and add an extra credit line in `accountingExport.js`.
- Q: **Create-accountant mechanism** — admin "Accès comptable" section in Settings (nicer for a solo owner)
  vs a `npm run create-accountant` CLI?  → A: **Settings section** (shipped).
- Q: **Retire per-property VAT columns** — keep them dormant (read nothing) or drop after backfill?
  → A: **drop** (Adrien, 2026-05-29). Migration backfills first, then `DROP COLUMN`. Done.
- Q: **Empty month** — header-only CSV vs a friendly "aucune écriture" response? → A: _proposed: header-only._

---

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
