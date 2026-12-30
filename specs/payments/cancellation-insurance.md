# Cancellation insurance — a guest-side option priced as a % of the stay

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/cancellation-insurance` _(Claude-managed)_ |
| **Created** | 2026-08-19 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (rule-by-rule money audit).** Rules 4 and 15 annotated with the Neat-derived price override (neat-cancellation-insurance-subscription rule 13); rules 14-16 and 18-19 annotated: offered only while a live insurance plugin prices it (decision P13, plugins-phase-3b-neat).

---

## 1. Context

Two features shipped on 2026-08-19 defined what a cancellation now **costs the guest**:

- [payment-schedule-and-cancellation.md](payment-schedule-and-cancellation.md) — a direct booking
  owes its acompte at the booking date and its solde at J-30; when the solde is not paid the
  operator cancels the stay and **keeps the acompte as an indemnity**
  ([database.js:1142-1148](../../server/src/database.js#L1142-L1148), CJUE *Société thermale
  d'Eugénie-les-Bains*, C-277/05).
- [cancellation-compensation.md](cancellation-compensation.md) — the mirror case on the platform
  side: what a platform pays back when the guest cancels.

Both describe money the guest **loses**. Nothing today lets the guest **cover** that loss: there is
no cancellation-insurance product anywhere in the catalogue, on the devis, or in the booking funnel
of the WordPress site.

What already exists and is reused rather than rebuilt:

- **The options catalogue.** `options` rows carry a `priceType` ∈ `per_stay` / `per_person` /
  `per_night` / `per_person_per_night` / `per_participant_progressive` / `free`, a base `price`, a
  per-property applicability pivot (`property_options`), a per-property **price override**
  (`property_option_prices`, [per-property-option-prices.md](../options/per-property-option-prices.md)), a
  per-property « offert » default, a free-text `category`
  ([option-categories.md](../options/option-categories.md)) and a `seedKey` identity for seeded articles.
- **One pricing engine.** [`calculateReservationQuote`](../../server/src/domains/pricing/utils/pricing.js) prices every
  option line, freezes sold lines against a locked snapshot
  ([devis-extras-parity-and-price-lock.md](../devis/devis-extras-parity-and-price-lock.md)) and is the single
  source of truth for the admin fiche, the devis PDF, the public `/quote` and the booking request.
- **A public catalogue + quote API.** `GET /public/v1/properties/:id/options` returns a grouped,
  render-ready payload and `POST /public/v1/quote` returns a full projection
  ([public-api.md](../site/public-api.md)); the WordPress widget
  ([wp-booking-widget-redesign.md](../site/wp-booking-widget-redesign.md)) renders whatever it receives —
  option labels and unit texts are **computed server-side** in
  [`publicProjections.js`](../../server/src/plugins/website-booking/publicProjections.js).
- **Boot-time seeds.** [`breakfastSeed.js`](../../server/src/domains/catalogue/models/breakfastSeed.js) is the reference
  pattern for an idempotent, non-destructive catalogue seed with a title-alias promotion path.

What is missing is (a) a **price type expressed as a percentage of the stay** — the market standard
for a cancellation guarantee — and (b) a **presentation that forces an explicit choice** in the
booking funnel: an insurance nobody noticed is an insurance nobody bought.

**Arbitrages taken with Adrien on 2026-08-19** (questionnaire):

| Subject | Decision |
|---|---|
| Pricing model | **Both** — a new generic `percent_of_stay` price type is added *alongside* the existing types. Adrien picks fixed €, per person or % later, in the Options screen, without a release. |
| Percentage base | **Accommodation only** — the nights actually charged (+ the extra-guest surcharge, which is part of the same nights bill). Options, resources and taxe de séjour are excluded. |
| Website presentation | **Dedicated block with an explicit Oui / Non choice** before validating — nothing pre-ticked, and the visitor cannot submit without answering. |

**Amendment 2026-08-20 (Adrien, questionnaire)** — after using the feature:

| Subject | Decision |
|---|---|
| Default tariff | **Per night.** The insurance is sold as a euro amount **per night of the stay**, set in Réglages → Options like any other option. `percent_of_stay` stays available (for the insurance as for any option) but is no longer the seeded default. |
| Quantity | **Always the whole stay.** Whatever the price type, the insurance is a yes/no product: no « Qté » field on the fiche, and a quantity sent by a client is clamped to 1 × the type multiplier. |
| Display order | The insurance is read **just after « Départ tardif »**, not under « A » in the alphabet — on the reservation fiche as in Réglages → Options. |

## 2. Goal

Sell a « Assurance annulation » to the guest: Adrien sets its tariff once (a euro amount **per
night**, or a fixed amount, or a percentage of the stay, per property if he wants), and every direct booking — on the WordPress site
as on the admin fiche — offers it, prices it automatically and bills it like any other extra. On the
site the visitor must say **oui** or **non** before paying: the choice can no longer be missed.

## 3. Functional rules

### 3.1 The `percent_of_stay` price type (generic)

1. **New price type `percent_of_stay`**, available to **any** option (not only the insurance),
   labelled « % du montant du séjour » in the Options screen. It joins the existing list; no existing
   type changes behaviour.
2. For a `percent_of_stay` option, `options.price` holds the **percentage** (e.g. `4` = 4 %), not an
   amount. Accepted range **0 – 100**, at most 2 decimals; the server rejects anything else
   (`422 VALIDATION_FAILED`).
3. **The base (assiette) is the accommodation only:**

   ```
   base = (customPrice set ? customPrice : nightsTotal × (1 − discountPercent / 100))
        + extraGuestSurcharge
   ```

   i.e. the nights actually charged after a manual price override or a discount, plus the
   extra-guest surcharge (which is a supplement *on the nights*, not an option). **Excluded:**
   every option and resource line (including the insurance itself), the taxe de séjour, and the
   caution.
4. **Amount** = `roundMoney(percent × base / 100)`, computed by the engine, exposed as the line's
   `unitPrice` with `quantity = 1` and `billedUnits = 1`. This path wins over the planning-card one:
   an option that is *also* flagged « carte planning » is still priced from the stay, never from its
   occurrences — otherwise its percentage would be read as a euro unit price.
   *(Amended — Neat rule 13: with the Neat integration live, the engine receives a pre-resolved unit-price
   override for the insurance line, `stayWideAmount`; the quantity clamp and the price lock are unchanged.)*
5. **Quantity is always 1.** A `percent_of_stay` option is a yes/no product: the engine clamps any
   quantity ≥ 1 to 1 and treats 0 as « not taken » (no line). The admin stepper and the site are
   capped at 1 accordingly.

5bis. **The cancellation insurance is a yes/no product whatever its price type** (2026-08-20). The
   same clamp applies to the flagged option even when it is `per_night`, `per_person` or `per_stay`:
   the engine forces quantity `1` and lets the type multiplier do the rest — a `per_night` insurance
   bills `price × nights of the stay`. Half a stay cannot be insured, so the fiche shows **no « Qté »
   field** for it and a quantity posted by any client is ignored rather than rejected. The
   planning-card path is bypassed for the insurance too: it is priced from the stay, never per
   scheduled slot.
6. **Never circular.** The base is read from the engine's own accommodation price, computed
   **before** the platform back-solve of [platform-payment-entry.md](../platforms/platform-payment-entry.md)
   (`platformGrossAmount` pins the accommodation *from* the extras, which would be circular). A
   percent option on a platform reservation therefore prices off the engine's tariff, not off the
   pinned brut.
7. **Per-property price.** `property_option_prices` already overrides `options.price` per property —
   for a `percent_of_stay` option it overrides the **percentage**, for a `per_night` one the **euro
   amount per night**. Nothing to add, the semantics follow the type.
8. **Price lock unchanged.** Once the line is sold (devis accepted / reservation), the existing
   locked-snapshot merge freezes the amount: a later tariff change, or a change of the stay price,
   never re-prices an insurance already agreed and paid. _(Amended 2026-12-26, loop dec3 insurance-2: **while no money is
   engaged** — no acompte, solde, complement or installment paid, a stored reservation — and a ready processor prices the line, it follows the
   stay: the insurer bills the real amount, so a stay edited between the sale and the first payment reprices the line (the engine input drops the
   insurance lock in `quotePostProcessors.rerun`). The first payment freezes it, **unless the processor declares `followsPaidStay`** (Meetch, meetch rule 33): its line then follows until the arrival day, its difference going to what the guest still owes; a cold cache keeps the stored line; a devis keeps its lock.)_
   _"No money engaged" is « any payment received » in two places that must agree: `isUnpaidReservation` (core, `catalogueStayReadsModel.js`, what the engine reads) and Neat's `MONEY_ENGAGED` (its scan, in its own SQL over the read views): core cannot import a plugin and a plugin may not import a core model, so each keeps its own copy, and a change to one is made in the other. Meetch no longer keeps a copy to qualify a stay: it reads the money in hand (meetch rule 38)._
9. **« Offert » unchanged.** A `percent_of_stay` line can be offered like any other: the line total
   is 0 and the real amount is kept for a lossless un-offering.
10. **VAT unchanged**: the single global rate ([single-vat-rate.md](../accounting/single-vat-rate.md)) applies, as
    for every other option. See §9 for the open fiscal question.

### 3.2 The cancellation-insurance option

11. **One flagged option.** A new boolean column `options.isCancellationInsurance` marks *the*
    cancellation insurance. It is what the public API and the website key on — never a title match.
12. **Exclusive.** At most one option carries the flag: setting it on an option clears it on every
    other, in the same transaction. If a hand-edited database holds several, the lowest `id` wins and
    a single warning is logged at boot.
13. **Seeded at boot**, idempotently and non-destructively, mirroring `breakfastSeed.js`:

    | Field | Value |
    |---|---|
    | `title` | `Assurance annulation` |
    | `titleEn` | `Cancellation insurance` |
    | `description` | « Garantie annulation : en cas d'annulation de votre séjour pour un motif couvert, les sommes déjà versées vous sont remboursées. » |
    | `seedKey` | `cancellation_insurance` |
    | `isCancellationInsurance` | `1` |
    | `priceType` | `per_night` — the insurance is sold by the night (2026-08-20) |
    | `price` | `0` → **not configured**, proposed nowhere until Adrien sets it |
    | `category` | `''` (ungrouped — it gets its own block on the site) |
    | `displayToClient` | `1` |

    A pre-existing hand-made option whose title matches a known alias (« assurance annulation »,
    « assurance annulation de séjour », « garantie annulation ») is **promoted** (flag + `seedKey`
    set) instead of duplicated.
13bis. **Retyped once, while it is worth nothing** (2026-08-20). A database seeded before the
    per-night default holds an insurance at `percent_of_stay`; the boot seed switches it to
    `per_night` **only** when it is still unpriced — base `price ≤ 0` **and** no positive
    `property_option_prices` row. A percentage Adrien actually set is his: `4 %` must never silently
    become `4 € la nuit`. The switch is logged once and is idempotent (a `per_night` row is never
    retyped back).
14. **Not deletable** from the Options screen (same rule as the typed seeds), but fully editable:
    title, description, price type, price, per-property prices, applicability, EN title. Réglages →
    Options is the single place where its tariff is set: type (« Par jour » by default), amount,
    and per-property amounts.
15. **Unconfigured = invisible to the guest.** While the effective price/percentage for a property is
    `≤ 0`, the insurance is **not** returned by the public API and its block is **not** rendered on
    the site, so no choice is required. It stays visible in the admin catalogue so Adrien can price
    it.
    *(Amended — [neat-cancellation-insurance-subscription.md](../plugins/neat-cancellation-insurance-subscription.md)
    rule 13: when the Neat-derived price is live (`dynamicPrice`), a static tariff of 0 no longer hides the
    block, the price being Neat's premium plus margin; the label then reads « Tarif calculé pour vos dates
    de séjour ». `toPublicCancellationInsurance`.)*
16. **Admin side it is an option like any other**: it can be added to a reservation or a devis from
    the fiche, it prints on the devis PDF, it feeds the accounting exactly like the other extras. Its
    amount follows §3.1.
    *(Amended — decision P13, [plugins-phase-3b-neat.md](../plugins/plugins-phase-3b-neat.md) rules 5, 6, 21-23,
    `utils/insuranceOffer.js`: rules 14-16 and 18-19 hold only **while a live plugin prices the insurance**
    (`quotePostProcessors.insuranceOffered()`, today Neat). Without one the option row stays seeded but is hidden
    from `GET /api/options` (its `GET`/`PUT` answer 404, setting the flag answers 400), from the property's options,
    from the public catalogue and the quote (`cancellationInsurance: null`); no new devis, reservation or line can
    add it (422 `INSURANCE_NOT_OFFERED`); a line a stay already carries is kept as stored, read-only, under
    `frozenOptions`.)*
17. **Never sold once the stay has started.** There is nothing left to cancel, so the insurance is
    excluded from **both** in-stay selling surfaces (the SAS write path too since 2026-11-03,
    [sas-breakfast-and-catering-upsell.md](../sas/sas-breakfast-and-catering-upsell.md) rule 15):
    - the SAS upsell catalogue
      ([sas-breakfast-and-catering-upsell.md](../sas/sas-breakfast-and-catering-upsell.md)) — enforced by an
      **explicit guard** in `sasOptionSale.sellable` rather than left to the « Restauration »
      category filter, so miscategorising the insurance cannot put it on the check-in screen;
    - the mid-stay note dialog ([complement-buckets-by-moment.md](../sas/complement-buckets-by-moment.md)) —
      filtered out of its « Ajouter une prestation » catalogue on the same flag.

17bis. **Read just after « Départ tardif »** (2026-08-20). In the catalogue lists — the
    « Options » block of the reservation fiche and the Réglages → Options table — the insurance
    leaves the alphabetical order and is pinned **immediately after the late-checkout auto-option**:
    it closes the conditions of the stay (arrival, departure, then « et si vous deviez annuler ? »)
    instead of opening the list under « A ». Server-side rule, shared by both surfaces
    (`pinCancellationInsurance`), so nothing is re-sorted in React. Details:
    - the pin only applies **inside one category block** — « juste après Départ tardif » means
      nothing across a section boundary. An insurance the operator categorises stays alphabetical in
      its category, unless the late-checkout option shares that category;
    - with several « Départ tardif » rows (one per property scope) it lands after the **last** one;
    - no late-checkout option in the block → the insurance keeps its alphabetical place;
    - on the public site nothing changes: the insurance is already pulled out of the lists and
      rendered in its own block (rule 18).

### 3.3 Public API

18. `GET /public/v1/properties/:id/options` **removes the insurance from `ungrouped` / `groups`** and
    returns it under a new top-level key, so no consumer can render it twice:

    ```jsonc
    {
      "ungrouped": [ … ], "groups": [ … ],
      "cancellationInsurance": {            // null when unconfigured / not applicable
        "optionId": 42,
        "title": "Assurance annulation",
        "titleEn": "Cancellation insurance",
        "description": "Garantie annulation : …",
        "priceType": "percent_of_stay",
        "percent": 4,                        // null for a fixed-price insurance
        "price": 4,
        "priceLabel": "4 % du montant du séjour",  // server-computed, rendered as-is
        "documentsUrl": null                  // the insurer's information notice, when the pricing plugin's offer carries one
      }
    }
    ```
19. `POST /public/v1/quote` gains a `cancellationInsurance` block, **always priced** — whether or not
    the visitor selected it — so the site can display the real amount beside the Oui / Non choice:

    ```jsonc
    "cancellationInsurance": {
      "optionId": 42, "title": "Assurance annulation", "description": "…",
      "priceLabel": "4 % du montant du séjour",
      "amount": 38.4,        // what it costs for THIS stay
      "selected": false      // is it in the quoted options?
    }
    ```
    `null` when unconfigured. With a processor's `offer()` (`specs/plugins/meetch-cancellation-insurance.md` rule 12), the blocks of rules 18 and 19 state `priceType: "percent_of_stay"`, the offer's total `percent`, the percentage `priceLabel` (« 6,5 % du montant du séjour ») instead of « Tarif calculé pour vos dates de séjour », and `documentsUrl`; the site links it as « Notice d'information ». The amount comes from the same engine helper as the billed line — the
    preview and the invoice can never diverge.
20. `POST /public/v1/booking-requests` is **unchanged**: the insurance travels as a normal
    `options: [{ optionId, quantity: 1 }]` entry and is priced by the engine server-side. No new
    field, no client-side amount ever trusted.

### 3.4 WordPress booking funnel

21. **A dedicated block** « Assurance annulation », rendered between « Options & suppléments » and the
    price summary — never inside the supplements list.
22. It shows the title, the description, the **amount for this stay** (from `/quote`), and two
    mutually exclusive buttons **« Oui, j'assure mon séjour » / « Non merci »**. **Nothing is
    preselected.**
23. **The choice is mandatory.** Submitting without an answer is **refused on click**, with the
    inline notice « Merci d'indiquer si vous souhaitez l'assurance annulation. » and a scroll back to
    the block — exactly how the widget already handles its required contact fields. Deliberately
    **not** a disabled button: a greyed-out button never gets to say why it is inert, and the
    disabled state stays reserved for what the visitor cannot fix by answering (unavailable dates,
    min-nights breach).
24. « Oui » adds `{ optionId, quantity: 1 }` to the `/quote` and `/booking-requests` payloads; the
    summary then shows the insurance line like any other extra. « Non » removes it. Switching back
    and forth re-quotes (existing 400 ms debounce).
25. **Before the dates are picked** there is no amount to show: the block displays the `priceLabel`
    (« 4 % du montant du séjour ») instead of a €amount, and the choice is already answerable.
26. **No block, no obligation**: when the API returns `cancellationInsurance: null` the section is not
    rendered and the submit button is gated by the existing rules only.
27. All new strings are added to the plugin's i18n table (`class-gf-blocks.php`), FR by default and
    translatable like every other widget string.

29. **Direct stays only while a processor is live** *(2026-12-26, loop dec3 insurance-4)*: a plugin subscribes policies of direct stays only, so a platform
    stay cannot gain the line (`insuranceOffer.gateSelection`, 422 « Assurance réservée aux séjours en direct. »); a line it already carries is left alone.
30. **The insured amount is what the guest really pays for the accommodation** *(2026-12-26, loop dec3 insurance-1, decided by the owner)*: after the
    legacy « Tout » share and the stay discount's accommodation share (promo code, « Remise »), the insurance line itself excluded. The engine exposes it
    (`cancellationInsuredAmount`) next to the line's net total (`cancellationInsuredLineTotal`: its sold price less its part of the stay discount, the
    line keeping its sold price). It is what a processor declares to the insurer and bills its premium on, so the guest line, the premium and the
    margin share ONE base and the margin never goes negative because of a discount. _(Amended 2026-12-26, second pass: while a ready processor prices
    the insurance the line is **outside the stay discount's covered lines** — `loadStay.cancellationInsuranceExempt`, tagged `processorPriced` on the line —
    so the processor is asked on `cancellationInsuredAmount` (`quotePostProcessors.buildQuoteSnapshot`) and the guest line is exactly its price,
    to the cent: 1 000 € under a 50 % code → base 500 → 32,50 at 5 % + 1,5 pt. Without a ready processor the line stays a covered line (devis-discount-line
    rule 2). On a composed stay the net line total sums the line of every property.)_
    _(2026-12-29, meetch rule 31: a processor declaring `insuresBooking` insures the whole booking instead, `cancellationInsuredBookingAmount`: accommodation, options and resources net of every discount, without the insurance line, tourist tax nor deposit; its caption reads « du séjour ». Neat keeps the accommodation.)_

31. **No insurance line from the arrival day** *(2026-12-26, loop dec3 insurance-3)*: a policy is bought before the arrival, so a public quote or booking request
    whose arrival is today or earlier drops the line sent by a stale page (`dropInsuranceFromArrivalDay`), whatever the catalogue's question said.

36. **A processor-priced line is one line for the guest and two parts for the VAT and the books** *(2026-12-26, loop dec3 insurance-8, decided by the owner:
    « prime hors TVA, marge à part », margin rate « réglage, 20 % par défaut »)*. The guest's line, its price and its place on every screen do not move; the
    stay's VAT and the journal cut it in two, **server-side**, from a split stored with the line:
    - **The split.** The processor adds two optional keys to its answer (`quotePostProcessors` contract): `cancellationInsurancePremium` (the insurer's part of
      the whole-stay price, 0 ≤ premium ≤ price) and `cancellationInsuranceMarginVatRate` (the VAT rate of the rest). Meetch sends the premium of its own
      `pricing/compute`; Neat the premium of its `/price` — and each the rate of its plugin setting **« TVA de la marge »** (20 % by default, editable: 20, 10,
      5,5, 0; any rate 0 to 99,99 is accepted by the server). The engine stores on the line `insurancePremiumCents` and `insuranceMarginVatRate`
      (`reservation_options`), shared over the property lines of a composed stay by `allocateCents` in proportion of their insured bases, exactly like the price (round 2:
      the premium is allocated over the same lines, so the premiums add up to the processor's premium and the margins to price − premium, to the cent); the line is **frozen with them** (a stored line keeps its
      split whatever the processor or the setting say later; a line stored before this rule has none and is never re-split). Pure helper:
      `server/src/domains/pricing/utils/insuranceSplit.js`.
    - **The premium** is collected for the insurer, an operation exempt of VAT (art. 261 C 2° CGI; BOFiP BOI-TVA-CHAMP-60-40 §20, an optional, separately priced
      insurance re-invoiced at cost): 0 % VAT, **no revenue**, booked on a third-party account of the plan through the role `insurancePremiumAccount`
      (Plan comptable › Taxes, default `46720000`, never a number in the code — the same mechanism as the tourist tax).
    - **The margin** is revenue (`70600010` with the other options) at the VAT rate of the setting, VAT-inclusive: HT = margin / (1 + rate). A franchise regime
      (« Sans TVA ») carries no VAT on either part.
    - **Where it shows.** The quote's VAT (`optionsNetPrice` / `optionsVatAmount` stay the options family *including* both parts; `quote.insuranceVat` gives
      them apart) and its recap by rate (`vatRecap.vatByRateOf`: the devis PDF, the fiche, the site's recap) print the premium at 0 % and the margin at its
      rate; the sale detail cuts the line's VAT in two parts (`totals.vatByRate`); the receipt cut of the books (`receiptLineCut`) weighs the two parts of the
      line like two VAT classes and books the premium in its own bucket `insurancePremium` — so the journal CSV, the sales connector and the FEC route, the
      synthesis and the closing-refund legs follow: the premium is booked under its **own pass-through role `insurancePremium`** (never `revenue:`, like the tourist
      tax), so the VAT return (no 0 % row, no base), the VAT check, the revenue-by-account table and the sales connector's `revenue` role leave it out; the Qonto invoice lines of
      `stay-invoices` cut the options of a payment into « Options », « Assurance annulation · prime » (0 %) and « Assurance annulation · frais de gestion »
      (rate of the margin) — the options of a payment weighed by the stay's insurance share, as the books do: **for a stay carrying a split insurance line, both readers weigh the options NET of the stay discount's share on the options** (`weighOptions`, `server/src/domains/pricing/utils/insuranceSplit.js`, over `netCentsOfShare`, `server/src/domains/pricing/utils/stayDiscountStored.js`; the share comes off the lines it was granted on, in proportion and to the cent by `allocateCents`, never off a split line — a split line is outside the stay discount; **an absent stored share is 0**, a discount on the resources only never touches the options, and a stay WITHOUT a split line is cut exactly as before the split), and **both allocate a payment over the same vector `[other options, premium, margin]`** (the journal then spreads the other options part over their VAT classes), so the premium, the margin and the invoice share stay at their own amounts, and equal to the cent, whatever the discount and the number of classes. The line frozen by day for the receipts
      (`receipt_line_splits`) carries the split.
    - **A receipt takes its share of the insurance only when its moment collects the line** *(loop dec3 round 2)*. The plan's receipts (acompte, solde, installments) weigh the lines the plan collects; the arrival complement, the end-of-stay complement and the mid-stay notes weigh every line but a split line the plan collects — so an option sold later and paid in a note or at arrival never takes premium, and the premiums of the plan's receipts add up to the line's premium to the cent. Journal (`receiptLineCut.classesOf`, given the entry's kind) and invoices (`stayPaymentsRead.insuranceOf`, given the payment's ledger key) apply the same filter; the moment of each line (`collectAt`) is frozen in `receipt_line_splits` on a stay that holds a split line only (any other stay freezes the same bytes as before; a frozen line without a moment is the plan's). A split line moved to the arrival is taken by the complement instead. On a composed stay the premium is spread over the PRICE shares of the property lines (largest remainder), never over the bases again, so a line never carries more premium than its price and the premiums add up to the processor's premium to the cent.
    - **Unchanged.** A static (non-processor) insurance option, a stay without a split, the price the guest pays, the premium the runner bills the insurer, the
      subscription. **Nothing already exported or invoiced is rewritten**: no stay holds a split before this rule (no migration of data: the two columns are
      NULL on every existing line), and an exported month is never re-cut.
    - **Known limit (stored summary).** `buildStoredSummary` (the fiche showing the stored summary after a quote drift) prints its VAT by rate with the single rate of the stay (`vatByRateOfSingleRate`) and ignores the stored split: the premium row at 0 % does not show there. Honouring it needs the stored split carried through that summary's recap, a change of its own; the books and the invoices are unaffected.
    - **Avoir.** See rule 37.

37. **The avoir of a split insurance line follows the same two parts** *(2026-12-26, loop dec3 r2, approved by the owner the same day; replaces the
    « Known limit » on refunds of rule 36)*.
    - **What the operator does is unchanged.** In the refund dialog the insurance line is ticked like any billed line, with an amount up to what was paid for
      it; whether the premium is given back at all stays the operator's call, refund by refund (§9). No new field, no VAT class on screen.
    - **The books.** When a refund line names a split insurance line (its `lineRef`), the journal entry of that avoir cuts the refunded amount over
      `[premium, margin]` in the proportion of the line's stored parts (`partsOf`, largest remainder, to the cent): the premium part is debited on the
      third-party account (role `insurancePremium`, no VAT, never revenue), the margin part on the options revenue account at the line's stored
      `insuranceMarginVatRate` (0 % under a VAT franchise). A partial refund keeps the line's stored proportion (largest remainder, to the cent) and never takes more premium
      than the third-party account still holds; the refund that completes the line (what earlier avoirs gave back plus its amount reaches the line's total) gives back its share of
      what is LEFT on the account (the premium legs the receipts booked, less the premium of earlier avoirs; on a composed stay, in proportion to each line's open premium), so a
      full refund brings the third-party account and the margin back to exactly what the receipts booked whatever each receipt rounded. The split is read from the option line's stored columns, or from its last frozen copy
      (`receipt_line_splits`) when the line no longer exists.
    - **Closing refund.** The avoir that closes the books of a stay carries the premium on the third-party account too (a leg of role `insurancePremium` is
      debited as such, never absorbed by the last VAT or tourist-tax line).
    - **Derived, not stored.** The cut is computed when the journal is read, from data frozen at sale time; `reservation_refund_lines` gains no bucket and no
      column, so the register, the caps, the fiche's ledger and a VAT-regime switch are untouched. No avoir of a split line exists before this rule (the two
      columns are NULL on every line): no exported month can move.
    - **Limit kept, written here.** A refund that names no line — a free « options » line, a requalification (`retained`) or an amount keyed on the whole
      options bucket — is still cut at the options rate on an insured stay: it does not say it returns the insurance. To return the insurance, the operator
      ticks its line.
    - Tests: the insurance line refunded in full and in part (VAT regime and franchise), the option line removed after the receipt, a refund of another option
      of the same stay (unchanged), the closing refund of an insured stay (every account back to 0), a stay without a split (byte-identical avoir).

38. **A cancelled stay keeps its insurance line: premium and margin stay acquired** *(2026-12-26, loop dec3 r3, decided by the owner the same day; the insurer's notice read on another Meetch partner's contract says the premium paid for the subscription is not refundable, like the tourist tax: to re-check on our own notice when received)*.
    - **What the fiche proposes.** On a cancelled stay, a processor-priced insurance line (the rule 36 split: `insurancePremiumCents` on the option line, never a plugin id or a product name) is flagged `acquired` by the one root that builds the refundable lines (`refundable()`, `server/src/domains/pricing/utils/pricing/refunds/refundable.js`). Each line keeps the ceiling of what it collected itself, the insurance line included: the flag changes no amount when the receipts name each line's share (the ordinary case). Only when a line's own collection is unknown is the collected money shared in an order, and there the insurance line gives way to every other line except one paid at arrival and still unpaid (100 € of 175 € collected, shares unknown: the accommodation takes it all, the insurance offers 0). Composed stay: every insured line is acquired, the earlier line losing its room first. The dialog prints « conservée par l'établissement » under the line.
    - **By hand stays possible.** The line remains listed and tickable, with its ceiling unchanged; rule 37's premium / margin cut applies unchanged to such an avoir. Nothing is pre-ticked.
    - **The books.** With the line kept no avoir is written for it: the premium stays on the third-party account (owed to the insurer), the margin stays revenue, every other account returns to 0 after a full refund of the rest; the closing avoir (mixed-method-payments rule 56) only fires when the refund gives back the last of the book money, so it never swallows the kept insurance.
    - **Other readers unchanged.** The cancellation for non-payment keeps the whole acompte as an indemnity (the insurance share included, the premium leg staying on the third-party account) and the cancellation mail quotes that kept amount: both already leave the insurance acquired.
    - A live (not cancelled) stay and a line without a split are unchanged. Tests: `server/src/tests/cancelled-stay-insurance-acquired.unit.test.js`, `server/src/tests/cancelled-stay-insurance-journal.unit.test.js`, `client/src/components/reservation/__tests__/RefundDialog.insurance-acquired.test.jsx`.

- Insurance line already sold, then the stay price changes → the sold amount stays frozen from the first payment (rule 8); before it, a processor-priced line follows the stay.
- Insurance added to a **platform** reservation from the admin fiche → allowed while no plugin subscribes policies (it is an option, priced off the engine
  accommodation, rule 6); refused (422 `INSURANCE_DIRECT_ONLY`) while a processor is live (rule 29). It is never *proposed* publicly for a platform stay.
- Option flagged as insurance but restricted to some properties → on a non-applicable property the
  public API returns `cancellationInsurance: null` (no block, no obligation).
- A stale WordPress proxy cache still serving the pre-change options payload (no
  `cancellationInsurance` key) → the widget renders exactly as today; no crash, no block.

28. **Fixed at the 2026-10-27 spec review.** `DELETE /api/options/:id` on the insurance answers
    **409 `AUTO_OPTION_NON_DELETABLE`** like the typed seeds (rule 14) — it archived it; and a percentage
    with more than 2 decimals (4.333) is refused **422 `VALIDATION_FAILED`** (rule 2) — it was accepted.

---

## 4. Architecture

> **Fat backend, thin frontend — holds.** The percentage, its base, the amount, the unit label and
> the « is it configured? » decision are all computed on the server. The WordPress widget renders the
> `cancellationInsurance` object it receives and posts back an option id — it never multiplies, never
> reads a percentage, never decides visibility.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/database.js` | `server/src/database.js` | T | Adds `isCancellationInsurance` to the idempotent `migrateOptionsColumns()` list; calls the new seed at boot beside `ensureDefaultBreakfastOption`. |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/models/cancellationInsuranceSeed.js` | C | Idempotent, non-destructive boot seed (`per_night`, price 0) + title-alias promotion + exclusivity repair (rule 12) + the guarded retype of an unpriced `percent_of_stay` row (rule 13bis). Returns an `{ action, linked, deduped, retyped }` tag. |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing.js` | T | `percent_of_stay` branch in the option-line loop (quantity clamp, amount from the shared helper); the same clamp + planning-card bypass for the flagged insurance whatever its price type (rule 5bis); exports `computePercentOfStayAmount(percent, base)` and `computeStayInsuranceBase(...)` as pure functions; returns `cancellationInsuranceBase` in the quote result. |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/optionsModel.js` | T | Reads/writes `isCancellationInsurance` (guarded-write pattern, like `category` / `alwaysVisible`); enforces exclusivity in a transaction; `getCancellationInsurance(propertyId)` → the flagged option with its **effective** per-property price, or `null`; `list()` applies the display-order pin (rule 17bis) so Réglages → Options reads like the fiche. |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/utils/optionGrouping.js` | T | New pure `pinCancellationInsurance(options)` — moves the flagged option right after the last `late_check_out` option of the **same** category block (rule 17bis). Applied to the `ungrouped` list and to each group, so the fiche payload arrives already ordered. |
| `server/src/domains/catalogue/controllers/` | `server/src/domains/catalogue/controllers/optionsController.js` | T | Validates `percent_of_stay` (0 ≤ price ≤ 100) and passes `isCancellationInsurance` through create/update. |
| `server/src/domains/catalogue/routes/` | `server/src/domains/catalogue/routes/options.js` | — | Stays thin — nothing to add. |
| `server/src/domains/catalogue/utils/` | `server/src/plugins/website-booking/publicProjections.js` | T | `optionPriceLabels` gains `percent_of_stay` → « du montant du séjour »; `toPublicOption` emits `isCancellationInsurance`; new `toPublicCancellationInsurance(option, { amount, selected })`; `toPublicQuote` emits the `cancellationInsurance` block. |
| `server/src/domains/payments/controllers/public/` | `server/src/plugins/website-booking/controllers/publicCatalogController.js` | T | Pulls the flagged option out of `ungrouped` / `groups` and returns it under `cancellationInsurance` (null when unconfigured or not applicable). |
| `server/src/domains/payments/controllers/public/` | `server/src/plugins/website-booking/controllers/publicQuoteController.js` | T | Computes the **preview** amount from the engine's `cancellationInsuranceBase` + the option's effective percentage (shared helper) and feeds the projection. |
| `server/src/domains/payments/controllers/public/` | `server/src/plugins/website-booking/controllers/publicBookingRequestController.js` | T (verify) | No change expected: the insurance is a normal applicable option. Covered by a test. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/sasOptionSale.js` | T | One guard in `sellable`: a flagged insurance is never offered at check-in (rule 17). `server/src/plugins/sas/controller.js` itself is untouched. |

**Notes:** the amount formula lives in **one** pure function used by both the billed line and the
public preview — that is what makes rule 19's "can never diverge" true. No new dependency.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/OptionsPage.jsx` | T | Adds « % du montant du séjour » to the price-type list; shows the insurance marker (read-only chip) and disables deletion; passes `isCancellationInsurance` through the payload. |
| `client/src/pages/` | `client/src/pages/OptionsPage.jsx` | T | Its **local** `PriceInputRow` gains a `percent` mode (« Pourcentage (%) », `max=100`) used by the single and the per-property fields, and its **local** `renderPriceCell` prints `4 %` instead of a euro amount. The generic `PricedItemsPage` needs **no** change: since [per-property-option-prices.md](../options/per-property-option-prices.md) the whole price block is owned by `OptionPriceSection` inside `OptionsPage`, so nothing generic was in the way. |
| `client/src/components/reservation/` | `client/src/components/reservation/extrasLabels.js` | T | `percent_of_stay` → « du séjour » in the extras unit labels. |
| `client/src/components/reservation/` | `client/src/components/reservation/OptionRow.jsx` | T | Hides the quantity field for a `percent_of_stay` option (the engine forces 1), and prints its catalogue rate as `4 % du séjour • du montant hébergement` instead of a euro amount. |
| `client/src/components/reservation/` | `client/src/components/reservation/MidStayNoteDialog.jsx` | T | Drops the insurance from the « Ajouter une prestation » catalogue (rule 17). |
| `services/` `client/src/services/paymentsApi.js` | — | — | Generic passthrough — nothing to change. |

**Component reuse declaration (mandatory):**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `PricedItemsPage`, `PropertiesMultiSelect`, `OptionPropertyDefaultsMirror`, `FormDialog` | All pre-existing. |
| **Created (new generic)** | — | None. The percentage input is a prop on `OptionsPage`'s own `PriceInputRow`; nothing here is reusable outside the options catalogue. |
| **Specific (kept feature-local)** | — | None. |

### 4.3 WordPress plugin (`integrations/wordpress/guestflow-booking/`)

| File | T/C | Responsibility |
|---|---|---|
| `integrations/wordpress/guestflow-booking/blocks/booking/view.js` | T | Reads `cancellationInsurance` from the options payload and from each `/quote`; renders the dedicated block with the Oui / Non choice; gates the submit button; injects the option in the payloads. |
| `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php` | T | New i18n strings (title, yes/no labels, mandatory-choice notice, price-label fallback). |
| `integrations/wordpress/guestflow-booking/assets/style.css` | T | `.gf-insurance` block + choice buttons (≥44 px targets, full-width stacked on mobile). |
| `integrations/wordpress/guestflow-booking/guestflow-booking.php` | T | Version bump `1.4.0` → `1.5.0` (header + `GF_BOOKING_VERSION`, which busts the asset cache). |
| `integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php` | — | Untouched: the proxy relays the whole response body. |

### 4.4 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| GET | `/public/v1/properties/:id/options` | — | `{ ungrouped, groups, cancellationInsurance }` | Additive key; the insurance is removed from the two lists. |
| POST | `/public/v1/quote` | unchanged | `{ …, cancellationInsurance }` | Additive; amount always priced, `selected` reflects the payload. |
| POST | `/public/v1/booking-requests` | unchanged | unchanged | The insurance rides in `options[]`. |
| POST/PUT | `/api/options` | `+ isCancellationInsurance`, `priceType: 'percent_of_stay'` | option | `422` when the percentage is outside 0–100. |

Auth: the public endpoints keep their API-key + rate-limit middleware; the admin endpoints keep the
session auth. No idempotency concern (no new write endpoint).

---

## 5. Data model

```sql
-- server/src/database.js — migrateOptionsColumns(), idempotent ALTER
ALTER TABLE options ADD COLUMN isCancellationInsurance INTEGER NOT NULL DEFAULT 0;
```

- **No new table.** The tariff lives in the existing `options.price` — a euro amount per night for
  the default `per_night` type, a percentage for `percent_of_stay`; the per-property tariff lives in
  the existing `property_option_prices.price`.
- **Default for existing rows:** `0` — no option is the insurance until the seed inserts (or
  promotes) one.
- **Backfill:** the boot seed inserts the « Assurance annulation » row at `priceType = 'per_night'`,
  `price = 0` (unconfigured), or promotes an existing look-alike option instead of duplicating it.
- **Retype (2026-08-20):** a row already seeded as `percent_of_stay` and **still unpriced** (base
  `price ≤ 0` and no positive per-property override) is switched to `per_night` at boot. A priced
  percentage is never touched — see rule 13bis.

**Data impact:** none on existing records. No column is dropped, no value rewritten; a promoted
look-alike keeps its price, its applicability and its history — it only gains the flag and the
`seedKey`. Reservations and devis already sold are untouched (no `percent_of_stay` line exists yet).

**Migration note for `CHANGELOG.md`:** new `options.isCancellationInsurance` column + one seeded
catalogue row, priced at 0 (invisible to guests until configured). 2026-08-20: the seeded row
defaults to « Par jour » and an unpriced `percent_of_stay` insurance is retyped to it at boot.

## 6. UI / UX

### 6.1 Options screen (admin)

- The price-type select gains « % du montant du séjour ». Choosing it swaps the `€` end-adornment of
  the price field for `%` and shows the helper « Pourcentage du montant hébergement du séjour (hors
  options, ressources et taxe de séjour) — 0 à 100 ». The per-property price lines swap the same way.
- The « Assurance annulation » row shows the usual seeded-option treatment: the delete action is
  disabled, and the form shows a read-only caption « Option d'assurance annulation — proposée dans le
  tunnel de réservation du site. » Its tariff is set here and nowhere else: type « Par jour » by
  default + a euro amount per night (per property if wanted).
- The row is listed **just after « Départ tardif »** rather than alphabetically (rule 17bis).
- **Responsive:** unchanged — the Options page already stacks its form fields on `xs`; the `%`
  adornment costs no width.

### 6.2 Reservation fiche / devis (admin)

- The insurance appears in the extras list like any other option, **placed just after « Départ
  tardif »** (rule 17bis) rather than under « A ».
- A per-night insurance reads « 3,00 € par jour • ×7 j. » and carries **no « Qté » field** — it
  covers the stay, and the server bills `3 € × 7` (rule 5bis). A `percent_of_stay` one keeps its
  « 4 % du séjour • du montant hébergement » line, also without a quantity.
- **Priced by a plugin** (2026-12-18): while a ready processor prices the insurance, the tile's caption is the
  server's `priceCaption` — « 6,5 % de l'hébergement » when the processor states an offer, « Tarif calculé pour le
  séjour » otherwise — instead of the static tariff (« 0,00 € par jour • ×4 j. » beside a 26,00 € line contradicted
  it). `quotePostProcessors.insuranceCaption`, set by `optionsModel.listForProperty`, rendered as-is by `OptionRow`.
- The « Compl. » toggle, the « offert » path and the Total chip are unchanged.
- No layout change; nothing to restyle.

### 6.3 WordPress booking funnel

```
┌──────────────────────────────────────────────────────┐
│  Options & suppléments                    (existing) │
├──────────────────────────────────────────────────────┤
│  Assurance annulation                                │
│  Garantie annulation : en cas d'annulation de votre  │
│  séjour pour un motif couvert, les sommes déjà       │
│  versées vous sont remboursées.                      │
│                                          38,40 €     │
│   ┌───────────────────────┐ ┌──────────────────────┐ │
│   │ Oui, j'assure mon séjour │ │     Non merci     │ │
│   └───────────────────────┘ └──────────────────────┘ │
├──────────────────────────────────────────────────────┤
│  7 nuit(s)                                  960,00 € │
│  Assurance annulation ×1                     38,40 € │   ← only when « Oui »
│  Total                                      998,40 € │
└──────────────────────────────────────────────────────┘
```

French copy:

| Key | String |
|---|---|
| `insuranceTitle` | Assurance annulation |
| `insuranceYes` | Oui, j'assure mon séjour |
| `insuranceNo` | Non merci |
| `insuranceRequired` | Merci d'indiquer si vous souhaitez l'assurance annulation. |

- **States:** no dates picked → the `priceLabel` replaces the amount; unanswered → clicking the
  submit button scrolls back here and shows the notice; answered « Non » → no line in the summary;
  loading → the existing global summary spinner covers it.
- **Responsive (mandatory):** on `xs` the two choice buttons go full-width and stack vertically; on
  `sm+` they sit side by side. Touch targets ≥44 px. The block reuses the existing `.gf-section`
  rhythm so it reads as part of the same form. No horizontal scroll at any width.

### 6.4 Sticky action bar

No page-level action changes. `OptionsPage` keeps its existing `PageActionBar`; the WordPress widget
is not a GuestFlow page and has no action bar.

## 7. Test plan

### Server unit tests (36 + 14 new, + 9 files of loop dec3 insurance, suite at 3447 ✅)

- [x] Loop dec3 round 2 (2026-12-26): `tests/insurance-receipt-moment.unit.test.js` (6, rule 36: the note and the complement take no premium, the plan's receipts carry the whole 50 € / 15 €, a frozen line without a moment is the plan's, a line collected at arrival goes to the complement, the frozen bytes of a stay without a split, invoice = journal), `tests/insurance-avoir-split.unit.test.js` (15, rule 37: the helper, the proportion, franchise, no named line / retained / no split unchanged, completion on what is left, the cap, a composed stay, the closing avoir back to 0, the journal from the stored stay to every account, the frozen copy, a stay without a split byte-identical), `plugins/domain-privatization/tests/composed-stay-insurance-premium-cent.unit.test.js` (2, rule 36: three lodgings, premiums add up to the cent)

- [x] Loop dec3 dcompta (2026-12-26): `tests/receipt-cut.stay-discount-insurance.unit.test.js` (6, rule 36: stay discount on the options leaves the premium and the margin at their amounts — fully paid, 70 € of 140 €, an absent share is 0, a resources-only discount, the freeze keeps a share of 0, a stay without insurance pinned to the parent's figures), `tests/stay-payments-read.stay-discount-insurance.unit.test.js` (2, rule 36: the invoice share equals the journal's to the cent, fully paid and in two payments),
      `tests/insurance-journal-invoice-same-vector.unit.test.js` (2, rule 36: same allocation vector, the 1,01 € case and a sweep of 600 fixed cases)

- [x] Loop dec3 insurance (2026-12-26): `tests/insurance-net-base-processor-price.unit.test.js` (4, rule 30: 50 % and 20 % code, 216 € code with an option, no processor = covered line),
      `tests/insurance-follows-stay-until-paid.unit.test.js` (2, rule 8), `tests/insurance-direct-only.unit.test.js` (rule 29), `plugins/website-booking/tests/public-insurance-arrival-day.unit.test.js` (3, rule 31)
- [x] `tests/cancellation-insurance-guards.unit.test.js` (2, spec review 2026-10-27) — rule 28: DELETE refused 409 and nothing archived; 4.333 % refused 422, 2 decimals accepted
- [x] `tests/cancellation-insurance-pricing.unit.test.js` (12) — rules 2-9: percentage → amount, the
      base excludes options/resources/taxe de séjour, includes the extra-guest surcharge, follows
      `customPrice` and `discountPercent`, ignores the platform back-solve, quantity clamped to 1,
      per-property percentage wins, a sold line stays frozen, « offert » yields 0 with the real
      amount preserved, a free stay yields 0 rather than a crash, a planning-card flag cannot hijack the pricing.
- [x] `tests/cancellation-insurance-pricing.unit.test.js` (+6, 2026-08-20) — rule 5bis: a per-night
      insurance bills `price × nights`, ignores a posted quantity, follows the length of the stay and
      the per-property amount, is never priced per planning slot, and never enters its own assiette.
- [x] `tests/cancellation-insurance-seed.unit.test.js` (8) — rules 12-14: seeds once, second boot is
      a no-op that preserves the operator's tariff and wording, links a property created later,
      adopts a look-alike title instead of duplicating, never steals a row owned by another seed,
      collapses a multi-flag database onto the lowest id, treats an archived row as present.
- [x] `tests/cancellation-insurance-seed.unit.test.js` (+4, 2026-08-20) — rules 13/13bis: the seed
      inserts a `per_night` row; an unpriced percentage is retyped; a priced percentage and a
      per-property percentage both block the retype; a per-night row is never retyped back.
- [x] `tests/public-cancellation-insurance.unit.test.js` (9) — rules 15, 18-20: absent from
      `ungrouped`/`groups`, null while unpriced / hidden / offered by default, euro label for a flat
      premium, priced preview in `/quote` whether or not selected, `selected` reflects the payload,
      **preview amount === billed amount** (real engine + real model over an in-memory DB).
- [x] `tests/public-cancellation-insurance.unit.test.js` (+3, 2026-08-20) — the per-night label
      « 3 € par nuit », a preview equal to the billed nights, and a quantity posted by a visitor that
      cannot inflate the premium.
- [x] `tests/option-grouping.unit.test.js` (+6, 2026-08-20) — rule 17bis: pinned after « Départ
      tardif », after the LAST one when several exist, alphabetical again when there is none, never
      across a category boundary, pinned inside a shared category, and a no-op on a catalogue without
      an insurance.
- [x] `tests/cancellation-insurance-option-crud.unit.test.js` (6) — flag exclusivity, `undefined`
      preserves it, `getCancellationInsurance` resolves the effective per-property percentage and
      returns null when unpriced/inapplicable, and the controller rejects a percentage outside 0-100.
- [x] `tests/sas-option-sales.unit.test.js` (+1) — rule 17: the insurance never enters the SAS
      upsell catalogue, even when miscategorised as « Restauration ».
- [x] Contract-shape fixtures updated for the two additive payload keys
      (`public-options-grouped`, `public-projections`, `public-quote-controller`,
      `public-quote-progressive-participants`).

### Client tests (4 + 3 new, suite at 1069 ✅)

- [x] `client/src/pages/options/__tests__/OptionEditorPanel.property-table.test.jsx` — the percentage field, its 0-100
      cap, the assiette helper and the per-property percentage rows; other price types keep the
      uncapped euro field.
- [x] `client/src/components/reservation/__tests__/ExtrasSection.cancellation-insurance.test.jsx`
      (2026-08-20) — rule 5bis: an enabled per-night insurance shows « 3,00 € par jour • ×4 j. » and
      no « Qté » field, an ordinary per-night option keeps its own, and the insurance keeps its
      « Compl. » toggle and its Total chip.
- [x] `cd client && npx vitest run` — 1069 tests green (2026-08-20).
- [x] `npm run test:e2e` — 65 passed / 1 skipped (no funnel change inside the React app; guards
      against a regression on the Options page). Re-run green on 2026-08-20 after the per-night
      amendment.

### Manual UI verification (2026-08-19, `npm run dev`)

- [x] Options page: the seeded « Assurance annulation » lists as « 4 % » / « % du montant du
      séjour », its delete action is disabled, and the form shows « Pourcentage (%) » (max 100), the
      assiette helper and the read-only insurance caption.
- [x] Reservation fiche: the card reads « 4 % du séjour • du montant hébergement » (not a euro
      amount) with no quantity field; enabling it on a 6-night stay at 844,74 € bills **33,79 €**.
- [x] Public API by `curl`: unpriced → `cancellationInsurance: null` and absent from the lists;
      at 4 % → own key, preview `36,51 €` on a 912,80 € stay, identical to the billed line once
      taken, `totalStayPrice` 958,91 €.
- [x] **WordPress widget** — the Pi's WordPress container was not used; the block was exercised in a
      real browser through a throwaway local harness serving the plugin's own `runtime.js`,
      `view.js` and `style.css` against the live public API. Verified: the block renders after the
      supplements with `4 % du montant du séjour` before any date, then the real amount
      (`36,51 €`); « Oui » adds the line and the total goes 922,40 € → 958,91 €; « Non » removes it;
      submitting unanswered is refused with the notice and then chains onto the normal required-field
      validation; unpriced → no block at all. Mobile 390 px: answers stacked, 44 px targets, no
      horizontal scroll. **Not verified:** the plugin running inside real WordPress (block editor
      registration, `wp_localize_script` i18n wiring, REST proxy nonce) — unchanged code paths, but
      untested here.

### Manual UI verification (2026-08-20, `npm run dev`, amendment)

- [x] **Boot:** the dev database, seeded at `percent_of_stay` / 0, came back up as `per_night` / 0
      with the `[seed:cancellation-insurance] unpriced insurance switched…` line; re-running the seed
      on a copy is a no-op (rule 13bis).
- [x] **Réglages → Options:** the « Assurance annulation » row is listed **after both « Départ
      tardif » rows** (one per property scope), reads « 0,00 € — Par jour », and pricing it at 3 €
      from its dialog (type « Par jour » + « Prix (EUR) ») lists it as « 3,00 € — Par jour ». The
      insurance caption and the disabled delete action are unchanged.
- [x] **Reservation fiche** (Aventura lodge, 7 nights): the options block reads « Arrivée anticipée,
      Départ tardif, **Assurance annulation**, Linge de lit, Linge de toilette, Ménage… »; the
      insurance card shows « 3,00 € par jour • ×7 j. », **no « Qté » field**, its « Compl. » toggle
      and « Total : 21,00 € »; the récapitulatif bills the same 21,00 €.
- [x] **Mobile 390 px:** the insurance card stacks like the others, no horizontal scroll.
- [x] The dev tariff was set back to 0 afterwards — the insurance stays unconfigured until Adrien
      prices it for real.

## 8. Out of scope

- **Any real insurer.** This is a cancellation guarantee sold by the establishment in its own name.
  No third-party contract, no policy number, no claim workflow, no notice d'information PDF.
- **The claim itself.** When an insured guest cancels, the refund is entered by hand through the
  existing avoir / refund flow ([reservation-refunds.md](reservation-refunds.md)). Nothing is
  automatic, and the payment-schedule cancellation flow
  ([payment-schedule-and-cancellation.md](payment-schedule-and-cancellation.md)) is untouched.
- **A dedicated accounting account.** *(Amended 2026-12-26 by rule 36: the premium of a processor-priced line is booked on a third-party account of the
  plan and is VAT-exempt; a static insurance option stays booked with the other extras at the single VAT rate, see §9.)*
- **Conditions / covered-reasons page** on the WordPress site: Adrien writes the content; only the
  option's description is rendered by the widget.
- **Platform channels.** Airbnb / Booking / Lodgify bookings are never offered the insurance
  publicly.
- **A separate funnel step.** The widget stays a single page (rejected in the questionnaire).

## 9. Open questions

- **Q — VAT and accounting nature of the premium.** Today it is billed like every other extra, at the
  single 10 % rate ([single-vat-rate.md](../accounting/single-vat-rate.md)). A genuine insurance premium is outside
  the scope of VAT; a *cancellation guarantee sold by the establishment* is generally an ancillary
  service to the accommodation and follows its rate — which is what this spec implements. To confirm
  with the comptable; if he asks for a separate treatment, it is a follow-up spec (a dedicated
  account + a VAT-exempt bucket), not a change to this one.
  - A: …
- **Q — Should the premium be excluded from a refund when the guest cancels** (i.e. non-refundable by
  construction)? Today the operator decides, refund by refund. Left manual on purpose.
  - A (resolved 2026-12-26): yes, from the proposal — rule 38. Source: the insurer's notice read on another Meetch partner's contract (« la prime versée en contrepartie de la souscription du présent contrat » is not refundable); to re-check on our own notice when received. The operator can still refund the line by hand.
- **Q — A minimum premium** (e.g. « 4 % avec un minimum de 15 € ») — worth adding to
  `percent_of_stay`, or unnecessary?
  - A: …
