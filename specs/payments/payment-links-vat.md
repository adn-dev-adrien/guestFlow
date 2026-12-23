# VAT on Qonto payment links (items basket)

| Field | Value |
|---|---|
| **Status** | Implemented _(2026-07-03)_ — builder + qontoClient basket + money guard + all 3 link-creation flows wired; unit-tested (1973 green) + live-sandbox-validated (exact to the cent). Hosted-page card E2E deferred to the next prod sandbox run. |
| **Branch** | `feature/payment-links-vat` |
| **Created** | 2026-07-03 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Related** | [online-payments-qonto.md](online-payments-qonto.md) (link creation), [public-online-payment.md](../site/public-online-payment.md) (UC2 amounts), [single-vat-rate.md](../accounting/single-vat-rate.md) (the one global `vatRate`), [public-online-deposit.md](../site/public-online-deposit.md) (deposit/balance links get the same treatment) |

> **Reviewed 2026-11-26 (rule-by-rule money audit).** Rules 5-6 reworded to the code: an API rejection of the basket is an error, not a fallback; a mismatch does not deactivate the stray Qonto link.

---

## 1. Context

Every Qonto payment link is created with a single basket item at **`vat_rate: "0"`**
([qontoClient.js:119-133](../../server/src/domains/payments/utils/qonto/qontoClient.js#L119)). The hosted payment page therefore
displays « TVA (%) 0 % — Montant de la TVA 0,00 EUR — Total HT = Total TTC » (seen on the 2026-07-02
prod E2E screenshots), which is wrong: GuestFlow has a configured global VAT rate
(`app_settings.vatRate`, default 10 %, Paramètres → « Taux de TVA »), the pricing engine already
decomposes every TTC total into HT + VAT (`accommodationVatAmount`, `optionsVatAmount`,
`resourcesVatAmount`, `totalVatAmount` — [pricing.js:1561-1578](../../server/src/domains/pricing/utils/pricing.js#L1561)),
and the devis PDF prints the same decomposition. The **tourist tax is VAT-exempt** (outside every VAT
bucket, engine + PDF).

All prices in GuestFlow are **TTC**; VAT is always *extracted* (`HT = TTC / (1 + rate/100)`), never
added on top. The Qonto `POST /v2/payment_links` payload supports an **`items[]` array where each item
carries its own `title`, `quantity`, `unit_price {value, currency}` and `vat_rate` (string)** — the
current code simply always builds one item with rate "0". Three flows share the single
`createPaymentLink` call site (admin deposit-request email, admin link-without-email, public UC2), so
one change covers everything.

## 2. Goal

The Qonto/Mollie payment page displays the real VAT of the stay (10 % on accommodation/options/
resources, tourist tax exempt) — while the **charged total remains exactly** the GuestFlow amount, to
the cent. If Qonto's API cannot represent that exactly, fall back to the current single 0 %-VAT line
(total-only display) — decision Adrien 2026-07-03.

## 3. Functional rules

1. **The charged total is inviolable.** Whatever the items breakdown, the amount the guest pays MUST
   equal `amountCents` exactly. Any representation that shifts the total by even one cent is rejected
   in favor of the fallback (rule 6).
2. **Items per link type** (amounts TTC, VAT extracted at the global `vatRate` read from
   `settingsModel` at link-creation time):
   - `full` (public UC2, amended by rule 10 on 2026-10-27: the stay part is now the acompte + solde
     minus the tax): item « Séjour et prestations » = `finalPrice` at `vatRate` + item
     « Taxe de séjour » = `touristTaxTotal` at `"0"` (only when the tax is part of the charge;
     omitted when `collectedOnArrival` or zero).
   - `deposit`: single item « Acompte séjour » at `vatRate` (deposit base is accommodation-only —
     VAT-liable, no tax component per [tourist-tax-on-solde.md](../tourist-tax/tourist-tax-on-solde.md)).
   - `balance`: item « Solde séjour » = balance minus tourist tax at `vatRate` + item
     « Taxe de séjour » at `"0"` (the tax rides on the solde).
   - `complement`: single item at `vatRate` (existing complement flows).
3. **Qonto semantics (VERIFIED in sandbox 2026-07-03 — see §9):** `unit_price.value` is **HT**; Qonto
   computes each item's total as **`round_half_up(unit_price × (1 + vat_rate/100), 2)`** and the link
   `amount` is the **sum of the per-item totals**. So the builder sends HT per taxable item and
   guarantees the exact charged total this way:
   - For each **taxable** component (TTC amount, rate `r`): `HT = floor(TTC / (1 + r/100), 2)` (floor,
     not nearest → the per-item total after Qonto's rounding is always ≤ TTC, so the residual is
     always **non-negative**, ≤ ~0.01 per item).
   - `predictedTotal = Σ round_half_up(HT_i × (1 + r_i/100), 2) + Σ (0%-line values)`.
   - `residual = targetTotalCents − predictedTotal` (≥ 0). Append it as a « Ajustement » 0 %-VAT
     item (only when residual > 0). Result: `amount == targetTotal` **to the cent**, all line values
     non-negative. *(Amended 2026-10-18 by rule 9: the residual no longer rides on the tourist-tax
     item.)*
4. **`vat_rate` is a STRING** (Qonto rejects numbers — existing guard comment in `qontoClient`);
   values are the global rate rendered as e.g. `"10"` / `"10.0"` (format confirmed in sandbox) and
   `"0"` for exempt items.
5. **Post-create verification (money guard):** the create response DOES expose `amount.value`
   (confirmed §9). After `createPaymentLink`, assert `amount.value` (in cents) == `amountCents`; on
   mismatch, **throw** (the pay flow fails safe — the guest never receives a wrong-amount link) and
   log the built items + the Qonto amount for diagnosis. Because the builder computes the residual
   with Qonto's exact rule, a mismatch means Qonto changed behavior — surface it loudly rather than
   silently overcharge. (Failing the request is the safe action: the mismatched link's id is never returned to the caller, so no URL is stored or sent. Qonto's deactivate endpoint exists since payment-link-lifecycle.md §1.2, but this path does not call it, so the stray link stays active at Qonto.)
6. **Fallback (user decision):** when the exact representation is impossible (rounding not compensable:
   the basket does not sum to the charge, or a stored tax exceeds the solde), keep the single-item
   `vat_rate:"0"` payload — total-only,
   no VAT detail — rather than risk a wrong charge or a wrong VAT display.
7. Applies to **all** link-creation flows (UC1 deposit email, admin payment-links, public UC2
   full/deposit/balance) — the items builder is shared, callers only pass the amounts they already
   resolve.

**Edge cases:**
- `vatRate = 0` in settings → all items at `"0"` (equivalent to today, still split stay/tax lines).
- `touristTaxTotal = 0` or collected on arrival → no tax item.
- Rounding: HT extraction per item rounded to 2 decimals; the adjustment item (rule 3) absorbs ±0,01-0,02 €.
- Legacy open links (created before this change) keep their 0 % display — no retro-edit (Qonto links are immutable).

**Review fixes (2026-10-18, mega review #5)**

8. **A link created for a reservation gets its basket from the stored columns** (2026-10-18, mega
   review #5). A devis is replayed by the engine (rule 2); a reservation is not — its stored figures
   are authoritative — so `storedLinkComponents` builds the same items per type: acompte and full
   payment = one taxable line at the global VAT rate; solde = « solde − taxe de séjour » taxable plus a
   0 % « Taxe de séjour » line, unless the tax is collected on arrival (the Suivi taxe de séjour's own
   predicate). A stored tax above the solde cannot be split → the single 0 % line (rule 6). *Why:*
   links created from the « Échéances » card on a reservation declared 0 % VAT.

**Final review fixes (2026-10-18)**

9. **The « Taxe de séjour » item is the tax, to the cent** (2026-10-18, final review N3). The
   rounding residual of rule 3 always goes on its own « Ajustement » 0 % item, even when a tax item
   exists; the tax item carries the stored tax in integer cents (nights × persons × rate as the
   property declares it). *Why:* a Gîte link showed « Taxe de séjour 21,61 € » for a stay taxed
   21,60 € (6 × 3 × 1,20), and a devis link 7,21 € for 7,20 €: the guest checks that figure against
   the stay. The residual cannot ride on the taxable stay item instead — Qonto derives that item's
   TTC from its HT, so the floored-HT TTC is exactly the unreachable figure.

10. **A full payment is split like the solde** (2026-10-27 audit, decided by the operator). The admin and
    public `full` links charge the acompte plus the solde ([deposit-blocks-the-dates.md](deposit-blocks-the-dates.md)
    rule 18), so their basket is the stay part at the global rate plus the « Taxe de séjour » 0 % line
    when the tax rides on the solde — for a devis (engine replay), a reservation (stored columns, rule 8)
    and the public payment alike. A tax paid on arrival (collected there or forced to the Complément)
    leaves no tax line.
11. **The basket rate is the reservation's period rate (2026-10-28, Implemented — [vat-optional-mode.md](../accounting/vat-optional-mode.md)).**
    « The global `vatRate` » of rules 2 and 8 reads as the rate of the row's VAT period (a devis not
    converted: the period in force). Under « Sans TVA » every item goes at `"0"` with the same items and
    the same charged total. A link already open keeps the basket it was created with.

---

12. **Qonto's own total corrects a rounding gap once (2026-12-23, production incident).** Rule 3's model holds for
   one VAT rate; a basket mixing rates is not rounded per line by Qonto: `58.33 @20` (69,996) + `15.45 @10`
   (16,995) gave a link of **86,99 €** where rule 3 predicts 87,00 €, so the money guard refused every
   gift voucher « bain soirée + planche » on the site. When Qonto's `amount` differs from the charged
   total by at most one cent per taxed item, `qontoClient.createPaymentLink` deactivates that link (never
   handed out) and creates it again with the gap carried by the 0 % « Ajustement » item: a shortfall raises
   it (appended if absent), an overcharge lowers it (removed at 0); several « Ajustement » items become one. Whole cents at 0 % move Qonto's total
   by exactly that amount whatever its rounding, so the second answer is exact; it is still checked. A
   larger gap, an overcharge with no « Ajustement » to lower (never a negative item), or a second wrong
   answer is refused (rule 5), and every refused link is deactivated so no link with a wrong amount stays
   payable (a failed deactivation is logged, the refusal stands).

## 4. Architecture

> **Fat backend, thin frontend.** No client change at all — the items are built server-side; the
> hosted page is Qonto's.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/qonto/qontoClient.js` | T | `createPaymentLink` accepts an `items[]` param (title/amountCents/vatRate each); keeps the single-item signature as sugar; stringifies `vat_rate`. |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentLinkItems.js` | C | Pure builder: `(type, { amountCents, taxCents, vatRate })` → items array per rule 2 + HT/adjustment math per rule 3. Unit-tested exhaustively (rounding table). |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentRequestService.js` | T | `ensurePaymentLink` resolves the tax component alongside the amount (new optional `resolveTaxCents` dep) and passes the built items to `createLink`. |
| `server/src/domains/payments/controllers/` | `server/src/domains/payments/controllers/paymentsController.js` | T | Wire vatRate (settingsModel) + tax component into the createLink dep (admin flows). Rule 10: `full` split like `balance`. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/storedLinkComponents.js`, `server/src/domains/devis/utils/devisQuote.js` | T | Rule 10: the reservation and public `full` baskets = (acompte + solde − tax) taxable + tax at 0 %. |
| `server/src/domains/payments/controllers/public/` | `server/src/domains/payments/controllers/public/publicPaymentController.js` | T | Ditto for the public flow (full: finalPrice vs touristTaxTotal split — data already at hand in `fullPaymentCents`'s row). |
| `server/src/domains/settings/models/` | `server/src/domains/settings/models/settingsModel.js` | — | (none — `vatRate` already exposed) |

### 4.2 Client side (`client/src/`)

None. (Plugin: none either — the payment page is Qonto-hosted.)

**Component reuse declaration (mandatory):** no client change — n/a.

### 4.3 API contract

No GuestFlow API change. Qonto payload change only:

```json
{ "payment_link": { "reusable": false, "potential_payment_methods": ["credit_card","apple_pay"],
  "items": [
    { "title": "Séjour et prestations", "quantity": 1, "unit_price": { "value": "…", "currency": "EUR" }, "vat_rate": "10" },
    { "title": "Taxe de séjour",        "quantity": 1, "unit_price": { "value": "…", "currency": "EUR" }, "vat_rate": "0" }
  ], "redirect_url": "…" } }
```

---

## 5. Data model

None. (`payment_links.amountCents` stays the single source of the charged total.)

**Data impact:** none.

## 6. UI / UX

- **Qonto hosted page** (not ours): shows one line per item with its VAT %, correct « Montant de la
  TVA » and « Total TTC » = charged amount. Example (E2E stay of 2026-07-02): « Séjour et prestations
  10 % — 256,25 € ; Taxe de séjour 0 % — 9,80 € ; TVA 23,30 € ; Total TTC 266,05 € ».
- No GuestFlow screen affected. No PageActionBar impact.

## 7. Test plan

### Server unit tests
- [x] `qonto-link-rounding-shortfall.unit.test.js` (rule 12) — a mixed-rate shortfall is deactivated and remade with an « Ajustement »; an existing one is raised, not duplicated; exact first answer = one call; an overcharge lowers an existing « Ajustement » and is refused without one; several « Ajustement » items merge into one; a gap above a cent per taxed item or a second wrong answer is refused, every refused link deactivated (8 tests).
- [x] `payment-link-items.unit.test.js` — items per type (rule 2), integer half-up rounding matching the live probe, floor-HT + residual folding, deposit-only Ajustement, vatRate 0, tax 0/on-arrival, **two exhaustive 1-cent sweeps** proving `Σ Qonto line totals == charged amount` for every total 1–2000 € (9 tests).
- [x] `payment-link-tax-line-exact.unit.test.js` — rule 9: the Gîte solde 465,60 € with 21,60 € of tax, a devis solde with 7,20 €, and a 1–2000 € sweep keep the « Taxe de séjour » item exact while the total stays exact (3 tests).
- [x] `qonto-client.unit.test.js` — multi-item VAT basket payload pinned (HT unit prices, string `vat_rate`) + money guard throws on amount mismatch / passes on match (+3 tests).
- [x] `full-payment-link-pre-arrival.unit.test.js` and `devis-quote.unit.test.js` — rule 10: the admin, reservation and public `full` baskets carry the tax on its 0 % line and sum to acompte + solde.
- [x] Full suite green (1973 tests). Existing `payment-request-service` / `public-payment-controller` tests still pass (items are opt-in; no-items → legacy single line).

### Manual UI verification (sandbox — done 2026-07-03)
- [x] Q1 semantics: `100.00 @ "10"` → link `amount 110.00` ⇒ **HT, Qonto adds VAT**; half-up per line confirmed.
- [x] Live builder validation against Qonto sandbox: the real E2E basket (256.25 @10 + 9.80 @0) → `amount 266.05` **exact**, VAT shown 23,30 €; the residual case (256.24 stay) → `266.04` exact (tax line carried +1 cent then; an « Ajustement » line since rule 9); deposit-only → exact. All three: `Qonto amount == expected` to the cent.
- [ ] Full card-payment E2E on the hosted page (deferred to the next prod sandbox E2E run; the amount/VAT are API-verified above — the hosted page bounced to the dev-portal sign-in, a sandbox-only artifact).

## 8. Out of scope

- Multi-rate VAT (the app is single-rate by design — [single-vat-rate.md](../accounting/single-vat-rate.md)).
- Retro-editing existing open links.
- VAT on the WordPress-side display (site shows TTC totals only, unchanged).

## 9. Open questions

- Q1 (**RESOLVED 2026-07-03, live sandbox probe**): `unit_price.value` is **HT** — Qonto adds VAT on
  top. Probe: one item `unit_price 100.00 @ vat_rate "10"` → link `amount.value = "110.00"`. Rounding
  is **half-up** per item: `232.95 @10 → 256.25` (256.245 rounds up), `100.05 @10 → 110.06`
  (110.055 rounds up), `232.96 @10 → 256.26`. Basket = **sum of per-item rounded totals**:
  `232.95@10 (→256.25) + 9.80@0 = 266.05` exact. Drives rule 3's floor-HT + residual algorithm.
  *Amended 2026-12-23 (rule 12): a basket mixing two VAT rates breaks the per-item model in production;
  Qonto's exact formula is not known and is no longer needed.*
- Q2 (**RESOLVED 2026-07-03**): `vat_rate` accepted as a decimal **string**; Qonto echoes it as
  `"10.00"`. We send `String(rate)` (e.g. `"10"`); `"0"` for exempt lines. Numbers are rejected
  (existing guard comment stands).
- Q3 (**RESOLVED 2026-10-27, audit**): the admin `full` link charged `finalPrice` (tax excluded) while
  the public one charged `finalPrice + tax`, and both ignored the arrival complement. Decided by the
  operator: every `full` link charges what its payment records — acompte + solde, tax included,
  complement excluded — with the solde's basket (rule 10).
