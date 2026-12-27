# Pricing components — unit pricing and collection components

| Field | Value |
|---|---|
| **Status** | In progress — PRs A, B and C delivered in 4.2.0 (shipped on `master`, #1054; the « PR-later » residues below stay open) (C: the schema, true lines, the guest app on the components, the external sale and the outside-visit mini SAS; closed by the stabilisation loop, rounds 1-26, and the money-dialog invariant harness, plugins-phase-1-sdk rule 58, 2026-11-20); residues still marked « Pending » after 4.2.0: the parts of rules 25, 32, 89 and 90 marked « Pending » (e.g. the departure recap as a `saleDetail` view); approved 2026-11-11 (owner), rules 1-74, §4.0, Q1-Q15 resolved |
| **Branch** | `feature/pricing-components-*` — PR C targets `master` (`inte/plugins` retired 2026-11-13) |
| **Created** | 2026-11-11 |
| **Revised** | 2026-11-11 — owner decisions: discounts on nights and extras, "started" = arrival date and check-in time passed, tourist tax as its own component, finer cut, 3 PRs; the stay clock as its own component consulted by all (rules 44-46); one pricer per article kind, fulfilment and data-access ports, settings provider, VAT per line by customer context, chainable pipeline steps, external sale (rules 47-60, §4.0); Articles head → generic families → instances, VAT as a standalone component fed by tagged amounts, `AccountingOutput` with format adapters, the no-duplication rule (rules 61-67); price non-regression gate and delivery pipeline with the stabilisation loop (rules 68-69); platform payment and platform intakes from the code check (rules 70-71) |
| **Author** | Adrien |
| **Related PR** | [#1054](https://github.com/adn-dev-adrien/guestFlow/pull/1054) |
| **Summary for the owner** | `pricing-components-resume.html` (folded into this spec, deleted 2026-11-26) — French, interactive |
| **Supersedes (on completion)** | the pricing/collection half of `guest-app.md` §4.4 (rules 85, 93-101, and the code-only 104-106), `utils/midStayOrderCommit.js`; `arrival-moment-is-the-check-in.md` for the routing of new sales (rule 20) |
| **Builds on** | `pricing-engine-thin-client.md`, `reservation-price-arithmetic.md`, `force-extras-complement-on-platform.md`, `mid-stay-extras-to-end-of-stay-complement.md`, `platform-payment-entry.md`, `direct-installments.md`, `mixed-method-payments.md`, `single-vat-rate.md`, `vat-optional-mode.md` (golden fixture and prod-copy proof), `tourist-tax-included-services-deduction.md` |

> **Amended 2026-12-25 ([reservation-fiche-declutter.md](../reservations/reservation-fiche-declutter.md), rule 20).** « Ventes du séjour » on the fiche is folded on one line: the number of lines, what remains to pay (the server's `saleDetail.totals.dueCents`) and « Ajouter un produit »; « Détail » unfolds the lines. A refusal or an error is always in view, and a sale just added unfolds the lines.

> **Reviewed 2026-11-26 (spec reorganization).** Status moved from In progress to Implemented: PRs A, B, C are on `master` (#1054, 4.2.0; `server/src/domains/pricing/utils/pricing/`, `models/ports/` exist); the open « Pending » notes of rules 25, 32, 89, 90 are optional follow-ups, not blockers.

> Code references point at `feature/guest-app-from-j7` @ `38c2732a` (= `inte/plugins` `e27229aa` plus the
> unfinished J-7 branch). Line numbers drift; function names are the anchors. Rule numbers are identities:
> rules amended by the 2026-11-11 revision keep their number and say so; new rules are appended (37+).

---

## 1. Context

### 1.1 The owner's request (2026-11-11)

> « nous avons un problème avec l'architecture de cette application séjour dans le core. Car la partie calcul
> de prix pour la boutique de séjour doit être dans un composant à part de celui des nuits et de la taxe de
> séjour. La résa doit accéder à ce composant pour le calcul des ventes annexes à la nuit. Enfin nous
> devrions avoir un dernier module qui est capable de prendre plusieurs prix fournis par les composants
> article annexe et calcul de nuit et qui les additionne et prend en charge les éventuelles réductions. Un
> dernier composant s'occupe du paiement fractionné ou solde ou avec acompte. […] Une fois que tu auras ces
> composants tu pourras envoyer tes données soit depuis la boutique pour faire un calcul de montant à payer
> soit en direct via un lien Qonto soit l'ajouter en fin de séjour, mais dans les 2 cas tu ajoutes une ligne
> dans résa qui est soit payée soit à payer (en fin ou début de séjour suivant si le séjour a débuté ou non).
> Dans tous les cas je veux le détail dans la fiche de résa comme dans les sas check-in et check-out. Pour la
> partie dans la fiche de résa, si l'utilisateur ajoute manuellement des produits, on passe par les mêmes
> composants et même principe. »

Second message, same day:

> « pour que le découpage soit pertinent, si tu vois d'autres choses qu'on peut isoler fais-le. Le but est
> d'avoir des composants unitaires et maîtrisables. Tu peux aussi sortir le calcul de la taxe de séjour à
> part. Avec le moins de PRs possible. »

Plus five decisions: discounts apply to nights **and** extras; a stay is started once the arrival **date and
check-in time** have passed; an unpaid line's moment may be changed (journaled); shop card payment on a
platform stay before arrival is allowed through a separate Qonto link; every other question follows the
recommendation (§9).

### 1.2 What the code does today: one engine does every job

`server/src/domains/pricing/utils/pricing.js` → `calculateReservationQuote` (l. 1400-3370, ~1 970 lines, ~120 inputs, 137
output keys) is the only price engine. In one synchronous pass it:

| Order | Lines | Job | Target component (§3.A) |
|---|---|---|---|
| 1 | 1585-1612 | reads the property, the VAT regime (`vatRegimeModel.forRow`), the `pricing_rules` from the DB; `calculateBaseStayPrice` (l. 1230) | NIGHTS (+ DB reads → LOADER) |
| 2 | 1663-1733 | channel (`saleChannel`), persons, free-unit grants, catalogue maps, locked nights merge | NIGHTS / ALLOWANCES / EXTRAS |
| 3 | 1736-1784 | extra guests (`computeExtraGuestSurcharge` l. 782, `splitExtraGuestCount` l. 762) | EXTRA GUESTS |
| 4 | 1788-1799 | discount %, `customPrice`, cancellation-insurance base | DISCOUNTS / EXTRAS |
| 5 | 1816-1836 | **routing:** `forceExtrasToComplement = channel.platformSale`, `resolveInComplement` | **SETTLEMENT, inside the price lines** |
| 6-8 | 1838-2299 | option, custom, baby-bed, auto (early/late) and resource lines; plugin contributor `priceLineContributors.priceLine` (l. 2195) | EXTRAS (+ ALLOWANCES, providers) |
| 9 | 2300-2322 | options/resources totals; **mid-stay split** `resolveMidStaySplit` (l. 2308) | TOTALS + SETTLEMENT |
| 10 | 2324-2426 | platform gross pin: **accommodation back-solved as brut − extra guests − every `inComplement = 0` extra − withheld/reversed tax** | PLATFORM PRICE, reading a SETTLEMENT flag |
| 11 | 2427-2539 | `computeTouristTaxBreakdown` (l. 497), added-guests tax, freeze, reversal | TOURIST TAX |
| 12-13 | 2540-2606 | `finalPrice`, `discountAmount`, VAT split per family, `totalStayPrice` | DISCOUNTS / VAT / TOTALS |
| 14 | 2615-3139 | deposit %, overrides, platform single payment, paid receipts (`readSplitReceived`, **DB**), installment plan (`readInstallmentSummary`, **DB**), due dates (`paymentSchedule`), arrival complement (gap, prepaid card notes, override, excess to mid-stay), end-of-stay complement, `splitComplementBuckets`, net total | SCHEDULE + SETTLEMENT |
| 15 | 3140-3368 | changeover check, `quote` object, headline, non-enumerable `preArrivalSettled` | NIGHTS / COMPOSE |

Around it, collection logic re-derives prices and pricing logic decides collection:

- **Collection re-derives prices:** `arrivalPaymentDetail.billableLines`, `complementPaidSplit.contribSplit`,
  `installmentPaidSplit` pro rata, `accountingModel.computeBucketTtcsFromContribs`/`grossRatio`,
  `paymentsController.resolveAmountCents` (re-runs the engine for a devis), `resolveInstallmentComponents`,
  `ledgerAmountEdit.solveBalance`/`floorPrice` (back-solves `customPrice` cent by cent so a typed solde holds).
- **Extras priced outside the engine:** `sasOptionSale.priceOptionSale` (SAS breakfast/catering),
  `reservationsModel.getBathLinenOfferForReservation`, `resolveSasArrivalItems` (linen pieces),
  `resolveSasDepartureItems` (missing items, cleaning, extinguisher), guest-app `sellable.optionFreeUnits`.
- **The hourly grid has four implementations:** `hourly-resources/pricing.js` contributor (`priceSessions`,
  free minutes at the day rate), `bookingPricing.priceBookingLines` (free time at the banded rate — the
  opposite of rule 37 of the hourly spec), `scheduler.slotsForStay`, and the evening supplement twice
  (`schedulingModel.supplementOf` with a credit worked back from stored line totals,
  `scheduler.orderSupplement` with its own `lineGain` credit).
- **Three "offered" mechanisms:** `applyOfferedToLine` (engine), SAS `offeredExtras`/`cleaningOffered`/
  `bathLinenOffered`, booking `offeredMinutes`.
- **VAT is split in four places:** the engine per family (l. 2577-2597), the export per bucket
  (`accountingModel.bucketFromTtc`), the Qonto items (`paymentLinkItems.buildVatItems`), the hourly bookings
  (`bookingPricing.vatOf`).
- **The platform gross/net arithmetic lives in three places:** the engine's pin, `grossFromNet` (catalogue
  display in `propertiesModel`), `platformPriceCheck.nightsMatchToday`.
- **SAS commits price and settle in one transaction:** `commitArrivalSas` (reservationsModel l. 3313) takes
  sale intents and payment tri-states together; `planArrivalSas` puts the tourist tax and the extra-guest
  surcharge into the complement as lines.
- **Deferral is decided in three places:** `checkoutComplement.isComplementDeferred`, `complementBuckets`,
  the `complementDeferredToCheckout` column.
- **"Has the stay started" has two answers:** the calendar (`startDate <= today`, legacy) and
  `arrivalMoment.hasGuestArrived` (check-in box or arrival SAS), used by `reservationsModel` and
  `midStayOrderCommit`.

### 1.3 Why prices are unstable (the defect classes)

The guest-app « Mon séjour dès le J-7 » branch had to sell an extra into an existing stay. There is no
"price these extras" entry point, so `midStayOrderCommit.js` rebuilds the fiche's whole PUT body
(`storedBody` → `toUpdateBody`) and replays `reservationsController.performUpdate` — the full stay save —
twice as a dry run, then once for real. Every workaround on the branch is the cost of that replay:

| # | Workaround | Coupling it works around |
|---|---|---|
| W1 | `force*` flags (min/max nights, changeover, capacity) | replaying the save re-judges the stay under today's rules |
| W2 | `freshPricing` / `refreshTouristTax` on both measure saves | the stored stay price and tax are not reproducible by today's engine (905 € replayed vs 901,82 € stored; tax 0 vs 19,20 €) |
| W3 | `orderGrowth` / `pinOrderGrowth` / `keepStay` / skipped installment sync | the save has no "add a delta to the totals" mode; the write pins stored columns + growth while the lines are fully re-priced |
| W4 | judge (`orderCollection`) vs measure (`measureBeforeArrival`) and the **probe order** (a fake 1 € line through two dry-run saves on every shop read) | the collection bucket is an emergent output of the whole engine, not a declared rule |
| W5 | `OFF_ARRIVAL_COMPLEMENT`, `STAY_PRICE_MOVED`, Σ byKey = complement growth ± 0,01 | routing can only be observed after the fact, not requested |
| W6 | `inComplement` forcing / rewriting, `heldInStayPrice` | one flag means both "which bucket collects it" and "is it inside the platform price" |
| W7 | `exactMergedTotals` (order-only engine switch, stripped from HTTP bodies) | a line stores a unit price, not its total: merging 1 × 6,50 € with 2 × 7 € re-bills 3 × 6,83 = 20,49 instead of 20,50 |
| W8 | two measure algorithms (arrival pinned, departure via `remainderByKey`) | no single place computes "what does this sale add to what bucket" |
| W9 | `settlePaid` before the write; `orderGrowth.complementAmount − settled`; netting of card notes duplicated in `pricing.js`, `complementPaidSplit.prepaidNetter` and the arrival detail | "paid" lives in a JSON note (`midStaySettledNotes`), not on the line |
| W10 | `pending` orders, `deferredCents`, `PRICE_ROSE` | free units / minutes are a stay-global allowance recomputed by the engine; a later order steals an earlier one's free hour |
| W11 | evening supplement split into an `orderChargeKey` custom line, matched by description | the free hour's supplement cannot survive a line replay |
| W12 | `personsShortfall` re-implements `resolveServedPersons` | the engine silently caps served persons |

The five reviews of the branch (`review-guest-app-j7{,b,c,d,e}.md`) found these defect classes. **The new
architecture must make each of them impossible by construction, not by a guard:**

| Class | Examples from the reviews | Made impossible by rule |
|---|---|---|
| D1. Selling an extra moves the nights, the tax or the platform payout | review a HIGH 2 (`STAY_PRICE_MOVED` on 3/5 Booking stays), d MEDIUM 1, e M2 | 8, 9 |
| D2. Where an extra is collected is guessed, then refused | a HIGH 1 (no OTA stay can order), c MEDIUM 1 (complement override), e H1 (routing keyed on "arrival marked" not "stay started"), e M3 | 18-20 |
| D3. "Inside the platform price" confused with "collected at arrival" | d MEDIUM 1, e M2, e M3, e M4 (offered line) | 15, 17 |
| D4. Cent drift on merged lines, then re-drift on the next save | c LOW 3, e L2 | 12, 13, 40 |
| D5. A free allowance migrates between orders | e H2 (removing the free bath order re-prices another paid order) | 26, 41 |
| D6. Paid money netted in one view and not in another | e M5 (arrival detail, collected split and SAS recap not net of card orders) | 21, 31 |
| D7. A paid line lowered, offered or removed with no refund owed | e M6, e M7 | 23 |
| D8. The same article priced differently by two paths | e M1 (evening supplement dropped at the SAS), hourly grid ×4 | 24, 25 |
| D9. Read paths run full dry-run saves | e L20 (`GET /shop` 2 → 44 ms) | 10 |
| D10. Repairs after the fact | `createdComplementRepair`, `frozenComplementRepair`, `legacyNetSoldeRepair`, `offeredResourceTotalRepair`, `forceExtrasComplementOnPlatformMigration` | 33-36 (byte proof before every behaviour change) |

## 2. Goal

Price the nights, the extra guests, the tourist tax and the extras, apply discounts, split the VAT and decide
how every amount is paid in **small pure components, each with a declared contract and its own test file**,
so that the fiche, the devis, the platform intakes, the SAS and the guest-app shop sell an extra the same
way: one reservation line, priced once, marked paid or to pay at arrival / at departure, shown with the same
detail in the fiche and in both SAS — without ever re-pricing the nights.

## 3. Functional rules

### 3.A The components

1. **Small pure components.** _(amended 2026-11-11: the four owner components are cut into units.)_ Each
   component is a pure synchronous function of its input: **no DB read, no clock read, no settings read
   inside**; `now` is an input. A loader (`models/pricingInputModel.js`) reads the DB once and builds the
   inputs. The owner's four components map to these units:

   | Owner component | Unit | File (`server/src/domains/pricing/utils/pricing/`) | One-line contract |
   |---|---|---|---|
   | 1 Séjour | **NIGHTS** | `nights.js` | PR A moves the engine's own names: `calculateBaseStayPrice(rules, startDate, endDate)` → the nightly breakdown, `calculateStayPrice`, `mergeNightlyBreakdownWithLocked`, `matchNightRule`, `effectiveMinNightsOf`, the date helpers (`parseIsoDateParts`, `addDaysToIsoDate`, `diffIsoDatesInDays`) and the progressive-tier helpers |
   | 1 Séjour | **EXTRA GUESTS** | `extraGuests.js` | `computeExtraGuestSurcharge`, `splitExtraGuestCount` (platform brut vs complement), `extraGuestNightSeason` |
   | 1 Séjour | **TOURIST TAX** | `touristTax.js` | `computeTouristTaxBreakdown`, `resolveTaxBase`, `sumIncludedServicesDeduction` (the base and the included-services deduction), `resolveAddedGuestsTouristTax`, `platformCollectsTouristTax`, `touristTaxRemittedByOwner`; it imports no extras (the French formatters it prints with are `money`'s) |
   | 2 Articles | **ARTICLES** (head) | `articles/index.js` | the only interface: `quote({requests[], stayContext?, customerContext, allowance, families}) → {lines[], taggedAmounts[], allowanceUsed, refusals[]}` (`families` = the families live at this instant, an input resolved by the loader), `commit(quoted, tx)`, `release(line, reason)`, `describe(line)` — dispatch, aggregation, refusals, allowance coordination, fulfilment calls; no formula (rule 47) |
   | 2 Articles | **ARTICLE FAMILIES** (sub-components) | `articles/families/{fixed,perUnit,perNight,perPerson,perPersonPerNight,percentOfStay,perParticipantProgressive}.js`; plugin `hourly` | one generic formula per pricing family: `{ id, configSchema, validate(config, request, ctx) → refusals[], price(config, request, ctx) → {quantity, unitPrice, components[], allowanceUsed, amounts:[TaggedAmount]}, describe(config, line) }` — never called from outside the head |
   | 2 Articles | **ARTICLE INSTANCE** (factory) | `articles/makeArticle.js` | `makeArticle(catalogueRow) → Object.freeze({ ref, family, config:{price, label, vatClass, limits, allowance, fulfilment} })` — config only, no code; one instance per catalogue article |
   | 2 Articles | **ALLOWANCES** | `allowances.js` | `consumeAllowance({granted, isDirect, billedUnits, unitPrice}) → {used, amount, chargedUnits, realTotal}`, `releaseAllowance`, `applyFreeUnitsToLine`, `applyPerHourFreeMinutes`, `createFreeUnitsLedger` |
   | 2 Articles | **TIMED OPTIONS** | `timedOptions.js` | the engine-derived early check-in and late check-out options, priced from the actual hour against a reference night of the tariff: `computeAutoTimedOptionContext`, `getLateCheckoutNextNightReferencePrice`, `timeToDecimalHour` (reads NIGHTS only; the head carries its line as a `priced` entry) |
   | 4 Encaissement | **STORED LINES** | `storedLines.js` | the readers of what a reservation stores about its extra lines: `extraLineKey`, `parseNotes`, `parseDetail`, `settledByKey` (imports nothing; SETTLEMENT and REFUNDS read the stored format through it, rule 72) |
   | 2 Articles | **HOURLY TARIFF** (plugin) | `plugins/hourly-resources/hourlyPricing.js` | `priceSessions({grid, sessions[], freeMinutes}) → {base, evening, free, total}` — the only hourly grid |
   | 3 Totaux | **PLATFORM PRICE** | `platformPrice.js` | `resolvePlatformPrice({gross, extraGuestsInBrut, platformLines, withheldTax}) → {accommodation, commission: null, payout: null}`, `grossFromNet` (the engine never computes a commission from a rate, rule 70) |
   | 4 Encaissement | **PLATFORM PAYMENT** | `platformPayment.js` | `commissionOf`, `clampCommissions`, `netReceived`, `acompteNet`, `grossOf`, `payoutWithPenalty`, `withheldOnCancellation`, in euros in PR A — what a platform pays out (rule 70) |
   | 3 Totaux | **DISCOUNTS** | `discounts.js` | `allocateDiscount({discount:{percent?, amount?, customPrice?, target}, accommodation, lines[]}) → {accommodationAdjusted, lineShares{}, total}` |
   | beside the clock | **VAT** (standalone, consulted by all) | `vat/index.js` | `vatOf(taggedAmounts[], {regime, settings}) → {amounts[] with rate, vatCents, netCents; groups[] by (vatClass, rate, customerContext); byRate[]; totals}` — the only place a rate, a VAT or a net amount is computed (rules 51, 61-62) |
   | 3 Totaux | **TOTALS** | `totals.js` | `aggregateTotals(ctx) → {finalPrice, discountAmount, totalStayPrice, vatByRate[], breakdown[]}` — pure aggregation of what the other steps and VAT returned; no formula (rule 51) |
   | — | **ACCOUNTING OUTPUT** | `accounting/accountingOutput.js` + exporters | `journalEntries({from, to}, readModels) → JournalEntry[]` (neutral); exporters `csvJournal`, `salesJson`, `synthesis`, (FEC later) are adapters `export(entries, accountPlan) → file` (rules 63-64) |
   | 4 Encaissement (consulted by all) | **STAY CLOCK** | `stayClock.js` | `phaseOf({arrivalDate, departureDate, checkInTime, checkOutTime}, now) → {phase: 'before'\|'during'\|'after', started, defaultCollectAt: 'arrival'\|'departure', arrivalDayReached, departureDayReached}` — rules 20, 44-46; resolver `phaseForReservation(id, now)` in `models/stayClockModel.js` |
   | 4 Encaissement | **SCHEDULE** | `schedule.js` | `planSchedule({totals, policy, planLines, overrides, receipts, ledger}) → {resolvedDepositAmount, resolvedBalanceAmount, depositDueDate, balanceDueDate, resolvedComplementAmount, endOfStayComplementTotal, …}` (PR A: the engine's own names; `ledger` is `{splitReceived, installmentPlan}`, the two money-received readings as values the caller read from the `PaymentLedger` port; PR B: `installments[]`, `today`) |
   | 4 Encaissement | **SETTLEMENT** | `settlement.js` | `readInComplement({finalOptionLines, resourceLines, extraGuestComplementSurcharge, midStayForced})` and `planSettlement({lines, stayLevel, receipts}) → {complementDetailLines, complementSplit}` in PR A, with `resolveMidStaySplit`, `splitComplementBuckets` and `isComplementDeferred` moved in; PR B: `{lines[], stayLevel, overrides, receipts, refunds, started} → {arrival, departure, paid, refundsOwed, lineStatus{}}` |
   | — | **PIPELINE** | `pipeline.js`, `pipelines.js` | `buildPipeline(steps, {initial}) → run(ctx)`; each step `{ id, requires[], provides[], apply(ctx) → ctx }`; use cases `stayQuote`, `ficheSale`, `sasSale`, `shopSale`, `externalSale` (rules 52-54) |
   | — | **COMPOSE** | `compose.js` | the `stayQuote` pipeline + `shape()` to the 137-key quote (rule 4), including the quote of a halted run (a stay with no night, `halt: true`) |
   | — | **PORTS** | `models/ports/*.js`, plugin adapters | `StayRepository`, `CatalogueProvider`, `PaymentLedger`, `SlotAvailabilityProvider`, `SettingsProvider`, `PaymentGateway`, `EventPublisher` (rule 48) |
   | — | **FULFILMENT** | `articleFulfilment.js` (registry) + plugin adapters | `{ reserve(draft) → hold, confirm(hold, line, tx), release(hold, reason) }` (rule 49) |
   | — | money helpers | `money.js` | `roundMoney`, `sumMoney`, `toCents`, `fromCents`, `allocateCents` (largest remainder, signed weights) and the French formatters `frenchNumber`, `frenchEuros`, `frenchPercent` — not a component (rule 38) |

2. **One direction of dependency.** EXTRAS may read NIGHTS' `context` (nights, persons, nightly prices — for
   per-night / per-person types, percent-of-stay insurance and the late-checkout reference night). TOTALS
   reads the pricing units. SCHEDULE and SETTLEMENT read TOTALS and the stored collection state. No unit
   reads a unit downstream of it. **NIGHTS, EXTRA GUESTS and TOURIST TAX know nothing of extras; no pricing
   unit knows anything of payments.** A static test enforces the import graph.
   _(Delivered by PR A: `pricing-import-graph` ranks every file under `utils/pricing/`, sub-folders included (`articles/` 3.5,
   `vat/` 1, `refunds/` 8: a sub-file takes its folder's rank, imports inside the folder are free, a family never reaches the
   head or the registry), forbids EXTRAS to read TOURIST TAX or EXTRA GUESTS (the early check-in and late check-out options
   are the `timedOptions` unit, rank 3, which reads NIGHTS only), judges a module outside `utils/pricing/` on what it reaches
   (a model, the database, a plugin registry) and on the unit it forwards to, and bans `Date.now()`, `new Date()`,
   `todayIso()` and `process.env` in a unit; its allow-list is empty. Proved on synthetic trees by
   `pricing-import-graph-mutants`.)_
3. **The tourist tax is its own component.** _(amended 2026-11-11.)_ TOURIST TAX owns
   `computeTouristTaxBreakdown`, the added-guests tax, the freeze, the reversal and the platform tax policy
   (`isPlatformCollectingTouristTax`, `isTouristTaxRemittedByOwner`). Its `base` input is the adjusted
   accommodation (percentage mode), so TOTALS calls it once, after PLATFORM PRICE and DISCOUNTS. The
   included-services deduction reads the services the **tariff declares** as included in the rate, never the
   sold extra lines. The tourist-tax report calls this unit
   instead of replaying the engine.
   _(Delivered by PR A: the unit holds the base (`resolveTaxBase`) and the included-services deduction
   (`sumIncludedServicesDeduction`), imports no extras, and runs in the pipeline after `platformGross` and before
   `platformPrice` and `discounts` (rule 52), because the engine computes it from the tariff's gross.)_
   > **Delivered by PR B** (commit `refactor(tourist-tax)`, 0 diff): the person × night arithmetic is the unit's own
   > (`personNights`, `unitFromTotal`) and the report, the freeze, the finance view and the devis PDF call it; the report of the tax a platform remits itself reads its two figures
   > (`touristTaxOriginalTotal`, `platformTouristTaxWithheld`) from the TOURIST TAX slice of the pipeline
   > (`pipelines.touristTaxFigure`: the steps up to `touristTax`) instead of replaying the whole quote
   > (`pricing-tourist-tax-figures` compares the slice with the full quote on every gate stay); `vatDivisor` is retired, the
   > nightly price goes through `vat.netFirst` and `vat.ttcFromNet`.
   > **Delivered by PR B** (pass 3, with rule 70): the `collector`'s `'direct'` test asks the channel (`isNamedChannel`) instead of
   > comparing the platform to the word by hand; the legacy defaults on an unmatched platform (collects = true, remits = false) are
   > kept, so no figure moves (D1 lists none: Q-B18).
4. **The engine becomes a composition.** `calculateReservationQuote(input)` survives as a thin wrapper over
   COMPOSE. Its output stays byte-identical (rules 33-36) for as long as callers read it. _(Delivered by PR A:
   `calculateReservationQuote` is `pricingInputModel.load` then `compose` (`utils/pricing/compose.js`: `stayQuote` plus
   `shape()`, the quote literal moved verbatim). A stay with no night included gets a 44-key quote (the halting step returns `halt: true` and COMPOSE shapes that quote too).
   `shape()` still derives a few presentation fields the engine derived
   inline: the rounded accommodation, the in-brut guest count, the original tourist tax, the `tariffSnapshot`, the tax base of
   a platform pin, the headline and summary cascade. Proof: `pricing-compose` compares the whole quote, key for key, of every
   price-gate stay with a fingerprint captured on the baseline code.)_
5. **Plugin extras go through one extension point.** _(amended 2026-11-11: the extension point is the
   article-family registry of rule 47.)_ `ctx.articleFamily(id, family)` (SDK wrapper of
   `articleFamilies.register`, rule 47) replaces `ctx.priceLineContributor` (kept as an alias, wrapped into a family,
   until PR C). A family receives `(config, request, ctx)` and returns a priced line with components (`base`, `evening`,
   `free`, `offered`) and tagged amounts. Hourly resources add the `hourly` family; shop articles are
   instances of core families. Solio-specific
   behaviour stays in plugins; the core holds the units, the line store and the extension point.
   _(Delivered by PR A: the head calls the `hourly` family inside the safety of `pluginFamily.js`, a family answering null
   contributes nothing, and `ctx.priceLineContributor` stays wired as an alias for `offered` until PR C; `ctx.articleFamily`
   forces the SDK 2.27.0 floor, `plugins-phase-1-sdk.md` rule 50.)_
6. **Arithmetic is unchanged in PR A.** PR A moves code without changing a single rounding: every unit keeps
   the euro arithmetic (`roundMoney`) it has today, **but the VAT component**, which computes in integer cents on
   `roundMoney`-ed TTC inputs: exact by construction (the cents of a two-decimal amount are an integer, so the cut
   is the engine's own; proof: the money fuzz and `pricing-compose`). Integer cents inside the other units is a
   later, separately proved change (Q9).

### 3.B NIGHTS, EXTRA GUESTS, TOURIST TAX

7. **Responsibility.** NIGHTS: nightly breakdown (seasons, rules, weekly model, degressivity, min/max nights
   per range, unpriced nights, changeover), locked sold nights (`mergeNightlyBreakdownWithLocked`), stay
   validation. EXTRA GUESTS: tiers, per-night season, split between platform brut and complement. TOURIST
   TAX: rule 3.
8. **The nights are priced by a stay edit only.** These three units run when the operator (or an intake)
   creates a stay or changes what defines it: dates, party, property, tariff, platform price, the « Recalculer
   la taxe de séjour » action. Selling, offering, removing, discounting a line or paying an extra never calls
   them: the sale path reads the **stored stay price** (`storedStayPrice(reservation)`: nights,
   accommodation, extra guests, tax as stored).
   > **Delivered by PR C** (C40, NIGHTS; owner 2026-11-15, everything of the refonte in 4.2.0): every `extraSale` write — sell, quote, offer,
   > discount, move, remove — runs `performUpdate(…, { sale: <seller> })` (rule 54, since C42: `'fiche'`, `'sas'` or `'shop'`), whose quote is the `staySale` use case: `stayQuote` with the step
   > `storedNights` in the place of NIGHTS. The stored nights (`reservation_nights`, the price lock) are the nightly breakdown; no tariff is read.
   > A stay whose stored nights do not price each of its nights (prod copy 2026-11-11: one past stay of 62) is priced by NIGHTS as before. The
   > flag is an option of the server call, never a body field. Proof `pricing-sale-stored-stay`; the replay and the price gate move nothing.
   > **Delivered by PR C** (C43, EXTRA GUESTS and TOURIST TAX; owner 2026-11-15: in 4.2.0 with new columns and a backfill): `staySale` runs
   > `storedExtraGuests` and `storedTouristTax` in the place of EXTRA GUESTS and TOURIST TAX. Every save that prices a stay stores what the two
   > units provided — `reservations.storedExtraGuests` (the supplement, its in-brut share inside a platform price and its arrival part) and
   > `reservations.storedTouristTax` (the tax and its whole detail: base, rate, unit amount, routing, the added guests' part) —, each with the
   > `basis` it was computed on (`utils/pricing/storedSaleFigures.js`: the stay's own inputs — party, dates, channel, platform price and paid
   > guests, the frozen tax, what the tax base reads of the lines —, never the settings, the tariff, nor what the save writes back from the
   > record). A sale reads a record whose basis is its own; a stay with no record, a record computed on other inputs (a row rewritten by a path
   > that did not price it, the previous release's save, a sale that changes a platform line or a line included in the rate) or a tax record
   > stating another tax than the row is priced by the unit, as before. The quote carries its records under a symbol (no key of the quote moves).
   > _Amended 2026-11-15 (rule 93):_ what the units give on such a stay is the base of the sale's difference, never written — the stay keeps its
   > stored tax and price and moves by its line only.
   > Backfill (`migrations/pricingStoredFiguresMigration.js`, once after boot): each live stay's records are what a sale on it computes today (the
   > very dry run `extraSale` prices a sale on), nothing else of the row is written. _Measured on a fresh copy of the prod database of
   > 2026-11-11:_ 55 of 62 stays recorded; the 7 others (3, 4, 8, 14, 22208, 22275, 22280) refuse a sale today (`ARRIVAL_EXTRAS_FROZEN`,
   > `MID_STAY_EXTRAS_CLOSED`) and keep no record. A sale reads the extra-guest record on 55 and the tax record on 50: on 22270, 22279, 22282,
   > 22301 and 22304 the row stores no tax (0 €) where the engine of today computes one (the platform's tax mode moved since they were
   > priced), so their record states another tax than the row and their next sale is priced by TOURIST TAX as today — reading their stored 0 €
   > would move that sale's figure, the stay edit stays the way to settle it. After a stay edit of each stay, the next sale reads the records on
   > 55 / 54. Forced again, the backfill writes the same 55 records. The replay, the price gate, the golden and the books move nothing.
   > Proof `pricing-sale-stored-figures`, `pricing-stored-figures-migration`, `pricing-sale-stored-stay`. `storedStayPrice` (rule 48) stays the refund input's reader.
9. **Stay validation is not a sale check.** Min/max nights, changeover and capacity are judged by NIGHTS on a
   stay edit. A sale on an existing stay never re-judges them (W1 disappears, it does not get a flag).
   > **Delivered by PR C** (C40): a sale (`performUpdate(…, { sale: <seller> })`, every `extraSale` write) answers no `MIN_NIGHTS`, `MAX_NIGHTS` nor
   > changeover refusal — `storedNights` reports no breach and the controller does not judge them on a sale; capacity, availability and the cots
   > are judged only when the save moves the party or the dates, which a sale never does. The stay edit keeps every refusal. Proof
   > `pricing-sale-stored-stay` (a stay under a raised minimum and a new changeover day takes a sale; its edit is still refused).

### 3.C EXTRAS and ALLOWANCES

10. **One engine for every seller.** `priceExtras` prices options, linen, cleaning, breakfast (mornings ×
    persons), catering, baby bed, early/late check-in, cancellation insurance (percent of stay), custom
    lines, hourly resources and shop articles. The fiche, the devis, the SAS (arrival and departure), the iCal /
    platform intakes and the guest-app shop call the same function; no seller has its own arithmetic. A read
    (shop catalogue, slot picker price) is one `priceExtras` call, never a save (D9).
    > **Delivered by PR B** (pass 5, class E5; `extra-sale-sas`): the SAS prices through the head's read — `articles.read` (one candidate line for a stay, no free unit spent) prices the sold
    > breakfast / catering (`priceOptionSale`) and the catalogue upsells (`priceCatalogueUpsell`: ménage, linge de toilette, the bath-linen offer), to the cent the old multiplier gave
    > (a 480-case grid); `welcomePack` reads `unitsPerQuantity`. The iCal import prices its default options through the engine, whose extras are the head's (`ical-default-options-head`), and the website's fixed insurance through the head's read.
    > **Delivered by PR C** (pass 4, C26-C29): the guest-app shop prices through the same head — it sells and quotes with `extraSale.quote` / `extraSale.sell`, never its own arithmetic (`guest-order-*`, `guest-app-shop-quote`). PR A proves the fiche's engine prices every option and resource line through the Articles head (`articles-head-contract`).
11. **Catalogue resolution is an input.** The property-merged catalogue (`getApplicableOptions/Resources`,
    `property_option_prices`, `property_resource_prices`, « Facturables » linen prices) is loaded by the
    loader and passed in. The per-property override lookup exists once.
    _(Delivered by PR A: `models/pricingInputModel.js` reads the merged catalogue through the CatalogueProvider and hands it to
    COMPOSE; the per-property override lookup exists once, in the CatalogueProvider — `data-access-ports`,
    `pricing-input-loader`.)_
12. **A line stores its total.** A priced line carries `quantity`, `unitPrice` (for display) and `total`; the
    stored `total` is authoritative. A sold line is never re-billed as quantity × rounded unit price (D4).
    > **Delivered by PR B** (pass 4): a line keeps its catalogue amount (`totalPrice`, the engine's `grossTotalPrice`) whatever discount it
    > carries; the discount is a fact beside it (rules 39, 40).
13. **A sale after the stay is sold appends a line; it never merges.** Once a line is locked
    (`reservation-option-immutability.md`), selling more of the same article from the shop, the SAS or the
    fiche creates a **new line** with its own price, source, collection moment and status. The fiche and the
    SAS group lines of the same article for display (« Bière locale — 3 : 1 × 6,50 € + 2 × 7,00 € »).
    `exactMergedTotals` disappears. _(Rule 125, 2026-11-28, widens the reading of a sold line of an article the lodging no longer offers: every save of the stored stay keeps it, not only a sale.)_
    > **Delivered by PR C** (slice d, rule 85): `extraSale.sell` (fiche « Ajouter un produit », SAS, shop) and `midStayOrderCommit` append a NEW line — its own
    > price (frozen once written, rule 74), source, moment and status; `merged: true` stays only for a breakfast (its mornings are the stay's slots). The
    > display grouping (title, offered line struck in its group, SAS per block) is the server's `saleDetail.groups`. **Delivered by PR C** (pass 4, C26-C29): the guest-app shop appends a new line through `extraSale.sell` like every other sale (guest-app rule 85).
14. **Offered is a line property.** « Offert » sets the line's amount to 0 with its catalogue value kept for
    display (`applyOfferedToLine`). The three SAS offered mechanisms and `offeredMinutes` become this one.
    > **Delivered by PR B** (pass 4): the line API offers a line through the fiche's own save (`PATCH …/extras/:ref { offered }`).
    > **Delivered by PR C** (C21, identity): the SAS no longer deletes and writes its custom lines again — a re-run changes the row it wrote in place and appends the new ones (`addedOnReopen`,
    > reopen-completed-sas rule 4 amended; proof `sas-reopen-appends`), so every SAS line has a `lineId` the line API can offer.
    > **Delivered by PR C** (C41, owner 2026-11-15: everything of the refonte in 4.2.0): the three SAS « offert » payload fields (`cleaningOffered`,
    > `bathLinenOffered`, `offeredExtras`) are ONE input, `offered`: the refs of the lines « Offrir » covers (`{ kind, id, lineId? }`, the same ref
    > the line API names) and the two upsells (`{ kind: 'upsell', key: 'cleaning' | 'bathLinen' }`), each the same stored property (`offered`,
    > catalogue value kept). The SAS stays a batch (one list for the run, the authoritative set of its lines; rule 90's one writer), the fiche
    > sends one line at a time (`PATCH …/extras/:ref { offered }`). The two upsell flags left the arrival ticks (reservation-payment-ledger rule 72).
    > No figure moves. Proof `sas-offered-one-input` (server), `arrivalDraft` (client).
    > _Pass 3f (superseded):_ they were to merge when the SAS writes through the line API; rule 90 kept one SAS writer, so the input merges without it.

### 3.D TOTALS, PLATFORM PRICE, DISCOUNTS, VAT

15. **Responsibility of TOTALS.** _(amended 2026-11-11: the order is the pipeline's, rule 52; VAT leaves
    TOTALS, rule 51.)_ PLATFORM PRICE, DISCOUNTS, TOURIST TAX and VAT are pipeline steps that run before it;
    TOTALS only aggregates their outputs into `finalPrice`, `discountAmount`, `totalStayPrice`, the VAT per rate
    and the breakdown the fiche, the devis PDF and the SAS render. TOTALS holds no formula of its own.
    _(Delivered by PR A: `aggregateTotals` returns `finalPrice`, `discountAmount`, `totalStayPrice`, `vatByRate` (the VAT
    component's rows as they came) and `breakdown`; no reader reads the last two yet.)_
    > **Delivered by PR B** (pass 4): `saleDetail` reads the VAT component's per-rate rows.
    > **Delivered by PR C** (C24, decision D12, class C-E8; mock `docs/rapports/2026-11-12-m1-tva-par-taux.html`): the fiche and the devis PDF print the VAT per rate.
    > `utils/vatRecap.js` adds the three family figures the VAT component already cut (rounded once per group, rule 62) into `vatByRate: [{ rate, label, base, vat, ttc }]`,
    > ascending by rate, so the rows add up to `totalVatAmount` to the cent; a « Sans TVA » stay gets `[]`. It rides on the live `POST /api/reservations/calculate-price` answer
    > and on the stored summary (one row from its two totals), never inside `calculateReservationQuote`, whose key set is fingerprinted (rule 4). The fiche's finance card prints
    > « Total HT », then one « TVA x % sur <base> » line per rate and **no** « Total TVA » line. The devis PDF prints a « Récapitulatif TVA » table (rate, net base, VAT, gross, then a
    > total row) under the totals, the same template for one rate or several, plus « La taxe de séjour n'est pas soumise à la TVA. » when the quote carries tourist tax; the « Sans TVA » devis keeps its
    > legal mention and prints no table. The table can push the payment terms of a one-page devis onto a second page. Golden `pdf/201` and `pdf/202` of `vat-regime-golden` move (C-E8); a PDF whose quote does not reconcile with its printed rows falls back to one row cut from those rows. Tests: `devis-pdf-vat-by-rate.unit.test.js`, `PricingSummary.vat-by-rate.test.jsx`.
    > **Amended (CP2, slice d, rule 65):** « Sous-total HT » IS the base total of that table — the VAT is cut once per rate group, never again row by row (a sum of rows rounded one by one can be a cent away from the recap). When the quote does not reconcile, the one-row fallback is cut from the rows and the sub-total is that row's base. Test: `devis-pdf-subtotal-ht-agrees.unit.test.js`.
16. **Discounts apply to nights and extras.** _(amended 2026-11-11, owner overrides the earlier default.)_
    A discount is `{ percent | amount | customPrice, target }` with `target ∈ nights | extras | all`:
    - `nights` — today's behaviour, bit for bit: `accommodationAdjusted = roundMoney(accommodationBase × (1 −
      percent/100))`, or `customPrice`. Every stored discount reads as `target = 'nights'`.
    - `extras` / `all` — the discount covers the **unpaid, not offered** extra lines of the target that were
      sold with the stay (`source ∈ fiche | devis | intake`), plus the accommodation for `all`. Shop and SAS
      sales keep their catalogue price unless the operator discounts that line (rule 39).
    - Allocation is rule 40. A paid line is never discounted after the fact (it would owe a refund: the
      operator uses rule 23 instead).
    - On a platform stay the gross pin supersedes the stay discount (today's rule): DISCOUNTS applies only to
      lines outside the platform price.
    > **Delivered by PR B** (pass 4, C15): the targets `extras` and `all` and the allocation of rule 40 (`pricing-discount-allocation`,
    > `pricing-line-discount`). The engine reads `discountTarget` (stored on the stay, journaled « Réduction sur », default `nights`),
    > `discountFixedAmount` (euros, an engine input, read from `reservations.discountAmountCents`: pass 4b persists a fixed stay amount
    > beside the target, nullable, written by a save, journaled « Réduction (montant) », read back by the stored-stay replay; on `nights` it
    > replaces the percent, on `extras` / `all` EXTRAS shares it out, capped at the target) and `lineFacts` (per stored line: `discountCents`, `source`, `soldAt`, `lineId`,
    > `settledCents` = Σ of its allocations). With `extras` / `all` the typed percent is shared out by EXTRAS over the covered lines
    > (`coveredLines`: not offered, not paid, source fiche / devis / intake) and, for `all`, the accommodation; a platform stay
    > never discounts its accommodation (its gross pin wins) but a discount aimed at `extras` / `all` covers its lines outside the platform price (`inComplement`), the target read as `extras` (2026-12-17; test `pricing-platform-extras-discount.unit.test.js`, 3). A line that gains a discount carries `grossTotalPrice` (the catalogue amount,
    > what is stored: a discount never lowers a stored total), `discountCents` (its own, rule 39) and `stayDiscountShareCents`;
    > its `totalPrice` is what is due. A quote with no such discount carries no new key on its lines. `discountAmount` counts the
    > extras' discount. The cancellation-insurance base still follows the `nights` discount only.
    > **Tourist-tax base (amended 2026-12-10, owner decision D-L2-6, finance-devis-d3):** ONE rule for every discount — each lowers the percentage-mode
    > tourist-tax base pro rata of its accommodation share: the manual price, the legacy « Réduction (%) » whatever its target (`nights`, or `extras` / `all`
    > by the accommodation share of the allocation: that share is already taken on the nights alone, so it comes off the base WHOLE — never prorated by the extra-guest surcharge, which is never discounted and never in the base; 2026-12-10, round 3 pass 4) and the legacy « Remise € » on the nights
    > (`discountFixedAmount`), like the new stay discount (devis-discount-line rule 2). `steps/touristTax.js` `taxBaseBeforeDeduction` reads them. A per-person
    > tax has no base; a paid stay keeps its frozen tax (freeze rules unchanged). Test `legacy-fixed-discount-tax-base.unit.test.js`.
    > A composed stay follows the same rule (2026-12-10, round 4, privatization-e2): the legacy « Remise € » on the nights or at Tout joins the nights share the composer spreads, so its tax is the sum of its single fiches' (composed-stay-solo-parity rule 13). Test `composed-stay-legacy-amount-tax-base.unit.test.js`.
    > **Delivered by `devis-discount-line`** (the operator's stay discount as a line of its own): `{ percent | amount }` on the base `all` (accommodation after « Prix
    > ajusté » and the legacy percentage, the extra-guest supplement, the paid not offered lines sold with the stay; never the tourist tax, never a shop or SAS sale),
    > typed on the fiche beside the legacy « Réduction (%) » and judged by `discounts.validateStayDiscount` (percent `0 < v ≤ 100`, amount `0 < v ≤ base`, two decimals,
    > refused never clamped). The STAY DISCOUNT step shares it in cents (`allocateDiscount`, rule 40) and VAT is cut on each family's net share; `finalPrice` is net, the
    > quote carries `stayDiscount` / `stayDiscountError` only when the stay has one. See `specs/devis/devis-discount-line.md`.
17. **"Inside the platform price" is a declared line fact, not a routing guess.** A line is either part of
    the platform gross (`collectAt = 'platform'`, set by the intake or the operator at booking time) or not.
    PLATFORM PRICE back-solves the accommodation as `brut − extra guests in brut − Σ platform lines −
    withheld/reversed tax` — exactly today's formula, with "`inComplement = 0`" replaced by "`collectAt =
    'platform'`". **A sale made after the booking is never a platform line**, so it can never shrink the
    accommodation (D1, D3). `grossFromNet` (catalogue) and `platformPriceCheck` call the same unit.
    > **Delivered by PR B** (pass 5; `ical-default-options-head`, `platform-intake-port`): the intakes declare the moment of each line they write (`collectAt = 'platform'` or `'arrival'`, rule 71), and
    > `platformPriceCheck` reads PLATFORM PRICE's `platformLinesTotal` (the declaration, else the flag the intakes derive it from), rounded like the pin's. PR A ships PLATFORM PRICE with today's
    > flag (`pricing-platform-price`): the engine's gross pin and `grossFromNet` are one unit.
    > **Delivered by PR C** (C20): the `platformGross` step reads PLATFORM PRICE's `isPlatformLine` (the declaration, else the `inComplement` flag) for the lines the back-solve excludes; the gate moves nothing. Test: `pricing-platform-price-declared`.

### 3.E STAY CLOCK, SCHEDULE, SETTLEMENT

18. **Each extra line carries its collection moment**, decided when the line is written and stored on it:
    `plan` (deposit / balance / installment plan), `platform` (paid to the platform), `arrival` (to pay at
    check-in), `departure` (to pay at check-out). Nothing downstream infers it again.
    > **Delivered by PR B** (pass 4): `extraSale.sell` stamps `source`, `soldAt`, `collectAt`, `collectAtDefault` on the lines it creates
    > (`models/extraSalesModel.stampNewLines`) and `saleDetail` reads them; the lines of a fiche save keep the values the backfill gave.
    > **Delivered by PR B** (pass 5): the arrival SAS writes them — the lines it rewrites carry `source = 'sas'`, `collectAt` / `collectAtDefault = 'arrival'` and `soldAt` (`stampSasLines`). The platform intakes write them too: `source = 'intake'` and `platform` / `arrival` (rule 17).
19. **The default moment of a new line** (`defaultCollectAt`) _(amended 2026-11-11 for rule 20)_:

    | Stay state | Paid now (card / Qonto link, terminal or cash at the SAS) | Not paid |
    |---|---|---|
    | not started (rule 20) | line `paid`, moment `arrival` for the record | `arrival` — « À payer à l'arrivée » |
    | started | line `paid`, moment `departure` for the record | `departure` — « À payer au départ » |
    | departure complement already collected | line `paid` | refused « Séjour soldé : vente séparée » |
    | at booking, from the fiche or an intake (stay not yet sold) | — | `plan` (direct) or `platform` (platform stay, when included in the brut) |
    > **Delivered by PR B** (pass 4): the first two rows for a sale through `extraSale` (`payment: 'later'`; a payment taken at once is the
    > SAS's, pass 5): a stay not started takes the line in its arrival complement, a started one routes it to the departure.
    > **The routing is the stay clock's hour, not the day** (pass 4b; `pricing-collect-at-clock-hour`): on the arrival day, a sale before the
    > check-in hour is collected at arrival (the new line is routed to the arrival complement, the engine reads no baseline, the save pins none),
    > from the check-in hour on it is collected at departure. The fiche lock window of rule 45 row C stays the day's, and **PR C reads it through the stay clock's `dayReached`** (`pastReservationLocked`, the started refusal of a raise): the same day comparison, no hour.

20. **"Started" = the arrival date and check-in time have passed, Europe/Paris.** _(amended 2026-11-11,
    owner: « date et heure passées »; amended again the same day: the clock is its own component, rules
    44-46.)_ `started = now ≥ arrivalDate T checkInTime` in `Europe/Paris` (the reservation's `checkInTime`;
    when missing, the property's `defaultCheckIn`; when both are missing, `15:00`). It is answered by STAY
    CLOCK only, through `phaseForReservation` (rule 44), for the guest app, the e-mails, the SAS and the fiche.
    - **The arrival mark and the arrival SAS do not change the moment of a new sale.** They change only the
      display: once either is done, the arrival section of the fiche reads « Arrivée faite » and the SAS
      arrival is shown as committed. _(Amended 2026-11-16, rule 102: an arrival validated on its day starts the stay — for the lock and the sale
      alike, as the lock always read it.)_ `arrivalMoment.hasGuestArrived` no longer routes a sale and has no reader left: **PR C deletes the module** (the display reads `checkInDone` / `arrivalSasDoneAt`).
    - **Sale after check-in time while the arrival SAS is still open** (guest late, SAS not yet done): the
      line is `departure` « À payer au départ ». The open SAS arrival shows it in its own section « Ventes du
      séjour — au départ », not in the total to collect. The operator may collect it there (paid now, rule
      29) or move it to `arrival` (rule 37), which puts it into the arrival total. The default never changes
      silently.
    - Early check-in sold as an option does not move `checkInTime`; the operator edits `checkInTime` when the
      arrival time really changes.
    > **Delivered by PR B** (pass 4, C13; class E1): the arrival baseline of the extras (`arrivalExtrasBaselineIsDue`, hence the
    > engine's `arrivalExtrasBaseline` and the fiche's mid-stay note routing) follows `phaseForReservation(...).started`, no longer the
    > check-in mark or the arrival SAS. The default moment written on a new line is rule 19 (delivered, pass 4).
21. **Paid is stored on the line.** A line's `settledCents` is the Σ of its allocations (rule 74), computed, never a
    stored column (Q16 call Q-B6b); `settlementRef` names the payment link, settlement or tender. Every bucket amount — arrival complement, departure complement, solde — is **Σ of the
    due amounts of its lines** (+ the stay-level parts of rule 22). Netting paid money happens in SETTLEMENT
    only; the fiche detail, the collected split, the SAS recaps and the accounting basis all read it (D6).
    > **Delivered by PR B** (pass 4): `settledCents` is read, never stored (`stayRepository.lineFacts`: Σ of the line's allocations) and
    > `saleDetail` says « Payée le jj/mm ». **Delivered by PR B** (pass 4b; class E8; `pricing-settlement-prepaid-card`): a card-paid line is a line a
    > settled note names. SETTLEMENT nets it whether or not the stay has an arrival baseline: with none (the arrival day before the check-in hour,
    > rule 19) the baseline is each line's total less what the notes collected on it, so the line leaves the arrival complement and the pre-arrival
    > split as a sale of the stay does. The arrival detail (`arrivalPaymentDetail`, from the complement's itemisation), the collected split
    > (`complementPaidSplit.contribSplit`, from the mid-stay split) and the SAS recaps read that one split: no netting copy of their own. A stay
    > that has a baseline reads as before; the gate and the production copy hold no such note (0 figure moved).
22. **Stay-level amounts keep their rules, in SCHEDULE.** Deposit % on the accommodation, solde, installment
    plans (`installmentPlan`, `installmentSync`), due dates (`paymentSchedule`), platform single payment, tax
    routing (`touristTaxInComplement`), extra-guest complement, overrides (`depositAmountOverride`,
    `complementAmountOverride`, end-of-stay override as an « Ajustement » line), arrival reduction / tip,
    mixed methods (`payment_settlements`, `payment_tenders`). They move unchanged. _(Delivered by PR A pass 5:
    `utils/pricing/schedule.js` `planSchedule` holds the acompte, solde, plan, due dates and the arrival / end-of-stay
    complement amounts, `utils/pricing/settlement.js` the `inComplement` reading, the mid-stay split with its collected
    notes and `splitComplementBuckets`; the platform commission clamp stays a step of the engine after SCHEDULE.)_
23. **Lowering a paid line produces money owed back.** Offering, removing, discounting or reducing a line
    below its `settledCents` is refused by default; with the operator's confirmation it opens a `refund_obligations`
    row (origin `lineLowered`, rule 75) of the line's excess, which is its trop-perçu share (rule 76) (D7, owner O-10, Q16).
    > **Delivered by PR B** (pass 3): the fiche save lowering a paid line is refused (409 `OVERPAID`) until `forceOverpayment`; the
    > confirmed excess opens the obligation (`owedOnLineLowered`), a later save that shrinks the excess shrinks it, and a refund
    > opened on the trop-perçu settles it (`refund-obligations`). The trop-perçu row is the one face of that money in the ledger.
    > **Delivered by PR B** (pass 4): offering or discounting a paid line through the line API (`PATCH …/extras/:ref`) goes through the
    > fiche's own save: 409 `OVERPAID` until `forceOverpayment`, then the `lineLowered` obligation. The SAS cannot reach a paid line (a paid
    > complement freezes its lines, rule 32). Removing a line stays the fiche's.
    > **Amended 2026-12-10 (loop 2 r4, reservations-calendar-sas-e1):** a line paid by a settlement in several methods or by instalments is a paid line too (rule 37): the confirmation and the
    > obligation apply to it as to a line paid by a bucket mark. Test: `line-paid-by-unfiled-money.unit.test.js`.
    > **Owner reading 2026-11-16 (loop round 1, S-8):** the refusal is for a PAID line only. On a stay already over-collected, offering,
    > discounting or removing an UNPAID line (`settledCents` 0) is no longer refused (no 409 `OVERPAID`, no `forceOverpayment` needed): the
    > trop-perçu grows by exactly that line and is refunded through the usual trop-perçu path; no `lineLowered` obligation is opened (the line
    > carried no money). A paid line keeps the rules above. Test: `pricing-unpaid-line-on-overpaid-stay`.
    > **Reading 2026-11-16 (loop t4, S4-3):** a paid line lowered on a stay that still asks money is not refused: the money it gives back comes off
    > what the stay asks (rule 104); only what no open bucket takes is the trop-perçu refused until confirmed.
24. **One article, one price path.** The evening supplement of an hourly session is a component of the
    session's priced line (rule 5), priced by HOURLY TARIFF whatever the seller. The SAS no longer adds an
    `evening:<id>` complement line computed elsewhere; the `eveningCredit` worked back from stored totals
    disappears (D8).
    > **Delivered by PR B** (pass 5, class E4; `hourly-booking-free-hour`): the hourly grid exists once, in `hourlyPricing.js`: the booking's free hour and offered minutes are `bookingDeductions`, the
    > scheduler's slot price is `slotPrice` (the `hourly` guard's allow-list is empty), and the lodging's own price row is read through the SDK `catalogue` module. The free hour is worth the **day rate**
    > on a booking, as on a stay's quantity path (diff 4): only a booking whose free hour reaches the evening differs, and only a **new** one (rule 83).
    > _Open until pass 3h (delivered, see below):_ the evening supplement as a component of the session's line. It needs the line's total to follow the sessions placed after the sale, against the price lock (rule 13): today
    > the `evening:<id>` complement line, billed once and netted by `eveningCredit`, carries the same amount (diff 3), so nothing the guest pays moves.
    > _Pass 3f, why it is still open:_ a stored line has a `components` column but no writer persists it, and a line has ONE routing (`inComplement`): the evening part of a session sold into the plan has to be collected at the arrival,
    > which a single-routing line cannot say. The component needs per-component routing in the stored line (or a component row) before the SAS can stop writing `evening:<id>`.
    > _Pass 3g:_ the model, its routing and the legacy guard are rule 90.3; it waits for rule 90.1 (the complement read from the engine).
    > **Delivered by PR C** (pass 3h, rule 90.3): the SAS's evening is a component of the session line while that line is the open arrival
    > complement's; see rule 90. `eveningCredit` stays, net of the component (it reads what the SALE billed above the day rate).
25. **The SAS sells through EXTRAS.** Breakfast, catering, bath linen, linen pieces, cleaning, missing items,
    extinguisher and plugin items (`sasCommit.complementItems`) are requests to `priceExtras`, written as
    lines with `source = 'sas'` and the moment of rule 19. `planArrivalSas` / `planDepartureSas` become
    SETTLEMENT views over those lines.
    > **Delivered by PR B** (pass 5, class E5): the SAS's prices are the head's (rule 10), what it writes is a sale of source `sas` collected at arrival (rule 18) and its departure sales read
    > `saleDetail` (rule 32). `sasOptionSale` stays an SDK module under that name (D24, SDK 2.30.0: its names are unchanged, `extraSale` is the service behind it).
    > **Delivered by PR C** (C21): the replace-and-delta write is retired for the lines — a re-run changes and appends (reopen-completed-sas rule 4 amended); the lines a reopen appended are flagged
    > (`saleDetail.lines[].addedOnReopen`, served by the SAS payload's `staySales`) and journaled.
    > **Pending** — PR-later: `planArrivalSas` / `planDepartureSas` as SETTLEMENT views over the lines and `sasStep.complementItems` as requests to `extraSale`: the plan still computes the complement by its own
    > replace-and-delta arithmetic (`arrivalComplementAfter`), the departure SAS still writes the end-of-stay detail, not lines.
    > _Pass 3f, why it is still open:_ writing the SAS through `extraSale` is three write paths, not one. (1) The arrival SAS re-runs a SELECTION (`replace`): lines the selection no longer holds are removed, which `extraSale` has no verb for, and
    > the custom lines (linen pieces, plugin supplements) are not articles, so `extraSale` has no request kind for them. (2) The frozen branch (#1032: `collectedHoldByKey`, `frozenRouting`, `END_OF_STAY_ALREADY_COLLECTED`) routes
    > a collected complement's raise to the end-of-stay detail by key. (3) The departure SAS's charges (ménage, missing linen, extinguisher) live in `endOfStayComplementDetail`, read by about twenty units (settlement, refunds, the
    > accounting export, the reception view, the allocations sync): a line-based write needs those readers moved in the same change, and the accounting export proven byte-identical. Order of work: (a) a `custom` request kind and a
    > `remove` verb on `extraSale`; (b) the departure charges as custom lines routed by the extras baseline, the detail derived from them; (c) the arrival plan as a rolled-back run of the commit read through `saleDetail`.
    > **Delivered by PR C** (pass 3g, step a): `extraSale` sells a line that is no article (`{ articleRef: 'custom', label, amount, quantity? }`, routed like any new line, its count kept)
    > and removes an unpaid line (`removeLine`, `DELETE …/extras/:ref`): through the fiche's own save, so the price lock, the arrival floors (409 `ARRIVAL_EXTRAS_FROZEN`) and the free units given back
    > (rule 26) are the engine's; a paid line is refused 409 `LINE_PAID` (it is offered, rule 23); journaled `lineRemoved`. Proof `extra-sale-custom-and-remove`.
    > _Pass 3g, why (b) and (c) stay open:_ see the note under rule 89.
    > **Delivered by PR C** (pass 3j, steps b and c as built; rule 90): the arrival SAS writes through its one writer `writeArrivalComplement`
    > (its plan is that commit rolled back), not through `extraSale` requests — the reasons are rule 90's note; the departure SAS's charges are
    > custom lines of source `sas` at moment `departure`, written with the end-of-stay detail and kept out of the stay's sale (rule 90.2).
    > `planDepartureSas` still reads the detail it writes beside those lines; the recap as a `saleDetail` view stays Pending (rule 32's note).
    > _2026-11-15 (pass C43):_ `planDepartureSas` as a view over the lines is stopped by a figure move measured on the prod copy — rule 32's note (22281, 22280).
    > _Reading of 2026-11-18 (loop t18 O18-1)_: a `custom` request is judged by the engine's own priced-line predicate (`isPricedCustomLine`: a label
    > and at least one cent once rounded, rule 79 reading loop t17). Before, `customRequest` took any `amount > 0`: 0.004 € answered 200 « totalCents 0 »,
    > wrote no line (the engine drops it) and still wrote a « Vente : Ligne complétée » entry in the stay's history (`reservation_history`, not the accounting journal). Such an amount is now refused 400 `INVALID_REQUEST`
    > (« Libellé ou montant invalide. ») by `quote` and `sell` alike, as a blank label or a 0 € amount already were; 0.005 € and above sell a 1-cent line.
    > Raw API only: the only caller that sends `articleRef: 'custom'` is the guest-app evening supplement, rounded to the cent by `roundMoney`; the SAS
    > writers and the intake never go through `customRequest`. Test `extra-sale-sub-cent-custom-line`.
26. **Free allowances are consumed by a line and stay with it** (ALLOWANCES unit, rule 41). The free bath
    hour, free units (« 2 offerts ») and included hours are a ledger per stay; a line records the allowance
    it consumed (`allowanceUsed`). Removing a line gives its allowance back for **future** sales; it never
    re-prices another standing line (D5). A pending card order reserves **nothing**
    (reading of 2026-11-13, owner: an unpaid card order does not exist, guest-app rule 108; it first read « reserves its allowance at quote time »);
    `deferredCents`/`PRICE_ROSE` disappear.
    > **Delivered by PR B** (pass 5; `pricing-allowance-ledger`): a catalogue option line stores `allowanceUsed` (`{ freeUnits, amount }`, NULL when it used none). A removed line gives its units back to
    > the pool for the next sale, and no standing line is re-priced (the lock, D5).
    > **Delivered by PR C** (pass 4, C27-C28): a line sold through `extraSale` stores what it consumed, **0 included** (`allowanceUsed = {freeUnits: 0, amount: 0}`),
    > so removing an earlier line — which gives its units back for FUTURE sales — never lets a standing line take them at the next save (D5,
    > `guest-order-allowance-stays`). A card order awaiting its payment reserves nothing and no quote prices after it (the `pending` parameter was removed on
    > 2026-11-13, guest-app rule 108); `deferredCents` and `PRICE_ROSE` are gone, a paid order that can no longer be honoured opens
    > an `orderConflict` obligation (rule 75, `guest-order-conflict-obligation`).

### 3.F Selling an extra — one service for every seller

27. **`extraSale.sell(reservationId, requests, { source, payment, actor, now })`** — the only write path for
    an extra on an existing stay. In one transaction: load → `priceExtras` (stored stay context) →
    `composeTotals` (stored stay price + all lines) → `planSettlement` → write the new lines with their moment
    and status → update the stored bucket columns (`complementAmount`, `endOfStayComplementAmount`,
    `finalPrice`, VAT columns) → history entry. **It never writes the nights, the tax, the platform payout,
    the deposit or the installment rows** (the solde moves only for `plan` lines added by the operator before
    the stay is sold).
    > **Delivered by PR B** (pass 4): `utils/extraSale.js` (`quote`, `sell`, `changeLine`, `saleDetailOf`) over `models/extraSalesModel.js`, with
    > `controllers/extraSalesController.js`. It prices and writes through the fiche's own save (`performUpdate`), so the engine, the
    > allowances, the price lock and the arrival floors are the fiche's. A server caller that changes a stored line fact the payload cannot
    > carry sends `restatePricing` (the stay is re-priced under its price lock) and `lineDiscounts`.
28. **Sources.** `fiche` (manual addition by the operator), `shop` (guest app), `sas` (check-in / check-out
    upsells and departure charges), `intake` (platform / iCal), `devis`. The fiche's ordinary save keeps its
    current path for stay edits and for lines of a stay not yet sold; on a sold stay, an added product goes
    through `extraSale.sell` (owner: « on passe par les mêmes composants et même principe »).
    > **Delivered by PR B** (pass 4 and 5): the five sources are recognised; `fiche` is written by `extraSale.sell`, `sas` by the arrival SAS's commit. `intake` by `reservations.fromPlatform` / `update` (rule 71).
29. **Paying now.** _(amended 2026-11-11 for platform stays.)_ `payment: 'card'` returns a priced basket and
    mints a Qonto link; the line is written `due` with a hold, and the paid effect (`applyPaidEffect` →
    basket) sets `settledCents`. On a platform stay, before or after arrival, this link is **separate from the
    platform payment** and the line is outside the platform price (rule 17). `payment: 'cash' |
    'card-terminal'` at the SAS writes `paid` directly with a tender. `payment: 'later'` writes the moment of
    rule 19.
    > **Delivered by PR B** (pass 4 and pass 5): `payment` is `later`, `cash`, `card-terminal` or `card` (any other value is 400
    > `PAYMENT_MODE_UNSUPPORTED`). A sale collected at once is written, then settled as one mid-stay note naming its lines (`method`, `source`),
    > in the sale's transaction: the line reads « Payée », the allocations follow (rule 74; `cash` is off the books, the others on them), the
    > departure complement owes nothing for it (`extra-sale-payment-now`). A stay not started refuses it, 409 `PAYMENT_BEFORE_ARRIVAL` (before
    > the check-in the money is the SAS's arrival complement, taken in one piece); a stay whose departure complement is collected refuses it,
    > 409 `STAY_SETTLED` « Séjour soldé : vente séparée ». The Qonto card link stays the online-payment plugin's (rule 29).
    > **Amended 2026-11-12 for PR C (owner Q-C3), the shop card path:** unlike the fiche and the SAS, a guest-app card order does **not** write a
    > `due` line while the payment is pending. The order waits in `guest_orders` (`awaiting_payment`), reserving nothing and invisible to the staff (guest-app rule 108);
    > the paid effect writes the lines already settled, in one transaction (guest-app rule 35 as amended, rule 85).
30. **Quote = commit.** `extraSale.quote(...)` runs the same pipeline without writing and returns what `sell`
    would write. A shop, SAS or fiche preview is a quote; a commit re-quotes inside the transaction and
    refuses if the price differs from the accepted one (one comparison, one refusal « Prix modifié — relire le
    panier »).
    > **Delivered by PR B** (pass 4): `quote` plays the save in a rolled-back transaction, `sell` re-quotes inside its own and answers 409
    > `PRICE_CHANGED`.
    > _Amended 2026-11-15 (rule 93):_ the quote, its dry runs and the write all pin on the same base, so what the quote says the stay moves by is
    > exactly what the write adds to the stored row.
    > _Amended 2026-11-16 (loop t4, S4-4):_ a quote paid now announces the departure net of the note the sale writes in the same transaction
    > (`buckets.departure` 0 where it said the line's price). Test `sale-quote-paid-now-buckets`.
    > _Reading of 2026-11-20 (loop t26 verifier, plugins-phase-1-sdk rule 58):_ « Ajouter un produit » (`AddProductDialog`) asks its quote
    > through `useLatestPreview` (latest request only; a failure shows its reason, with « Réessayer » when the server did not answer — a 4xx
    > alone), and « Ajouter » is enabled only on the answer for the product and quantity on screen (`useMoneyCommit`). Test
    > `moneyDialogs.invariants.product`.

### 3.G The detail, everywhere the same

31. **One read model: `saleDetail(reservationId, now)`.** Built from TOTALS + SETTLEMENT on the stored lines:
    per line `label`, grouped `quantity × unit`, `total`, discount share, `source` (« Fiche », « Boutique »,
    « SAS »), `status` (« Payée par carte le 12/11 », « À payer à l'arrivée », « À payer au départ »,
    « Comprise dans le prix plateforme », « Dans l'acompte et le solde », « Offerte »), and per bucket the due
    total. The fiche, the SAS arrival recap, the SAS departure recap, the guest-app order view and the
    e-mails render this payload; none of them sums anything (CLAUDE.md §6.0).
    > **Delivered by PR B** (pass 4): `utils/saleDetail.js` (`lines`, `buckets`, `totals`, VAT per line); served by `GET …/sale-detail`.
    > **Delivered by PR B** (pass 5): the SAS read serves `staySales`, the departure section of rule 32 (`extraSale.departureSalesOf`; reception sees none).
    > **Delivered by PR C** (C23, fiche): `GET /api/reservations/:id` embeds `saleDetail` (admin view; the reception view, finance-stripped, has none), the payload `GET …/sale-detail` serves (proof `sale-detail-embedded`).
    > **Delivered by PR C** (pass 3i, rule 91): the e-mails. Their one money list, the arrival complement, reads the sale detail (`reservationEmailGraph.loadArrivalComplementDetail` →
    > `extraSale.arrivalComplementDetailOf`); their other extras tokens (`optionsList`, `resourcesList`, the nordic-bath sentences) name articles and carry no amount. The context's inline
    > list stays the reading of a database the sale detail does not run on (a preview on a minimal schema), as rule 91 says.
    > **Delivered by PR C** (C43, rules 31 and 67). _Owner, 2026-11-15:_ « Brancher quand même », then « il faut éviter de toucher les anciens séjours ou les séjours déjà réservés. Mais si c'est pour une correction d'erreur je suis d'accord pour le faire ». Reading: the sale-line readers serve the stays booked once 4.2.0 is installed (`reservations.readsSaleLines`, `utils/saleLinesReaders.js`: 0 on every stay the migration finds, 1 on a stay, an iCal import or a devis the application creates, carried between a devis and its reservation); a stay booked before keeps today's figures for its whole life — its next links, its receipts, its declared months. A rounding or presentation difference on such a stay is not an error and is not corrected.
    > The finance pages read a served stay's sale lines for its HT (`utils/financeSaleLines.js`, one reader per page read): the HT of a TTC portion (the stay, what was
    > collected, what is pending, the exercise's months) is the share of the lines net of their `vatOf` VAT (`vat.htOfLines`), the tourist tax weighing in the TTC only and
    > the « Complément d'arrivée » left out — never gross sales. **The earnings stay `totalSejour` for every stay (stopped, 2026-11-15, C43):** read off the lines less the
    > ledger's deductions, they are WRONG on a stay reduced after it was paid — the lines bill the reduced sale and the trop-perçu refund takes it off again (the proof
    > `trop-percu-refund-books`, reservation-refunds rule 36: 465,60 € paid, reduced, 110,40 € refunded would read 244,80 € instead of 355,20 €); and on the prod copy the sale
    > detail of two legacy stays misplaces a line's moment (22281 +50,00 €, 22336 +60,40 € counted twice). The buckets the money came in by, net of the ledger, stay the
    > earnings. Measured on a fresh copy of the prod database of 2026-11-11: no stay is served (all booked before), the replay moves nothing; simulated with every stay
    > served, the HT of 16 stays moves by one cent (one cut per group instead of the stay-price ratio). Proof `finance-ht-sale-lines`, `sale-lines-readers-cut`.
    > _Pass 3h, measured on a copy of the prod database (2026-11-11), 59 stays from 2026-01-01:_ the amount an e-mail or a payment link asks
    > equals `saleDetail`'s arrival bucket on 59 of 59, and the LINES it lists equal the payload's arrival lines on 50. On 9 they differ
    > (12, 22209, 22224, 22226, 22275, 22278, 22291, 22324, 22336): a complement adjusted with no line behind it (« Complément d'arrivée »), the
    > tourist tax or the added guests a platform stay keeps in its complement, a mid-stay part cut to its amount, and (22291) a 0 € bath line
    > the payload lists and the e-mail does not. Switching would change what these guests read: the e-mails and the links keep the stored
    > detail until the owner approves the before / after lists (owner page « Lignes listées dans l'e-mail »). The finance pages stay on their
    > SQL aggregates on purpose, not as debt: they sum stored columns over a period (a month, a channel), which the books must reproduce
    > byte for byte (`accounting-output-replay`); `saleDetail` is one stay's payload, so a period page would replay every stay of the period
    > to sum figures the same rows already hold.
    > _Pass 3f, why it is still open:_ `saleDetail.buckets` and the lines' moments do not equal the arrival complement the e-mails and links name. On a started stay a line moved to the arrival lands in the plan bucket
    > (`buckets.arrival` stays 0, the line says `dueAtArrival`), while `buildArrivalComplementDetail` reads the stored complement.
    > _Pass 3g:_ that bucket defect is fixed (rule 37: the moved line is routed into the arrival complement; proof `sale-detail-arrival-bucket`).
    > **Delivered by PR C** (pass 3g): `saleDetail` reads a stored stay as sold (rules 12, 74): a stored line bills its stored amount (`lineFacts[].storedCents`, before its own
    > discounts) where today's engine prices it otherwise, and the accommodation is the stored `finalPrice` less the lines. Before, the payload was the re-quote's:
    > on the prod copy of 2026-11-11, 20 of 62 stays summed to another price than their stored one (the re-quote drifted) and two hourly lines read another amount than billed. Now every
    > stay sums to its stored price and tax, line by line, and `buckets.arrival` equals the stored complement on all 62. Proof `sale-detail-stored-figures`.
    > _Pass 3g, measured — why the e-mails and payment links still read the stored complement:_ the figure is the same everywhere (62/62), but the itemised lines are
    > not: 8 stays list another set of lines (an operator-adjusted complement with no line behind it, a platform stay's tourist tax and its rounding remainder held
    > in the complement while the quote files the tax in the plan, a mid-stay part split by amount). Switching the e-mail and link baskets to `saleDetail` lines
    > would change what those guests are shown, so it waits for `saleDetail` to carry the complement's remainder and the tax routing as the complement stores them.
    > The finance pages stay on their monthly SQL aggregate: a per-stay payload there is a performance change with no figure to gain. Reading the payload instead would change what a guest is told to pay. The reader move needs `saleDetail` to
    > carry the complement the stay really collects (one definition of « à l’arrivée ») first. The finance reader is a per-month SQL aggregate (`optionsTotal`, `resourcesTotal`): a per-stay payload there is a performance change, not a reader swap.
    > _Amended 2026-11-15 (end review R3-6, R2-5):_ each line also carries `discountTotalCents` (its own discount plus its share of the stay's,
    > summed by the server: the « Remise » chip renders it) and `soldAt`. Test `SaleDetailList.discount`.
32. **The SAS arrival shows** the arrival lines due, the stay amounts due at the door, the lines already paid
    (« Déjà payé », not offerable), and — when the SAS runs after check-in time — the departure lines sold
    since (rule 20). **The SAS departure shows** the departure lines, the arrival lines left unpaid (recalled,
    `recalledArrivalAfter`), and the paid lines for the record.
    > **Delivered by PR B** (pass 5): « Ventes du séjour — au départ » is `staySales` of the SAS payload (title, lines with status, total and what is still due), from `saleDetail`.
    > **Delivered by PR C** (C25, mock M3 approved 2026-11-12, `docs/rapports/2026-11-13-m3-sas-sur-lignes.html`): on the arrival recap, each departure line still to collect has « Percevoir maintenant » and, from two lines on,
    > « Tout percevoir maintenant » heads the section: the dialog moves the lines to the arrival with the line API (`PATCH …/extras/:ref { collectAt: 'arrival' }`, the server refuses a moment that is no longer possible and the
    > dialog shows its message), then reads the SAS payload and the recap again without leaving the page. The paid lines fold under « Déjà payé · n ligne(s) » and offer nothing. A line a reopened SAS appended
    > carries « Ajoutée à la réouverture » (`staySales.lines[].addedOnReopen`). `StaySalesSection` takes an optional `onCollectNow(refs)`; without it the section stays a read-only list.
    > **Delivered by PR C** (C25, departure side): the departure SAS payload serves `staySales` as the « Déjà payé » section (`extraSale.paidSalesOf`: the lines already collected, whatever their moment; reception gets none) and the arrival
    > one keeps its departure section; both carry `refundOwedCents` (the open `lineLowered` obligations). A paid line offers « Offrir » (`StaySalesSection` `onOffer(ref, force)`): the dialog sends `PATCH …/extras/:ref { offered: true }`;
    > a 409 `OVERPAID` opens « Ligne déjà payée : l’offrir rend X au client » with the server's `overpaymentTtc`, « Offrir · X à rembourser » asks again with `forceOverpayment`, and the section then announces « À rembourser (depuis la fiche) : X ».
    > A stay not over-paid takes the offer at once (the money stays credited to the stay, rule 23). Proof `sas-paid-sales-section`, `StaySalesSection.offer-paid`, `ReservationSasDialog.departure-paid-sales`.
    > **Pending** — PR-later: the departure recap's due lines (« À percevoir au départ », the recalled arrival lines) are still the plan's own lines from the stored end-of-stay detail, not `saleDetail` lines: that needs `planDepartureSas` as a view over the lines (rule 25, Pending). _Pass 3j:_ the charges are lines now (rule 90.2), the recap still reads the detail written beside them.
    > _2026-11-15 (pass C40-C41, owner: everything in 4.2.0), why it is still open:_ a view over the lines means the departure plan run as its write
    > rolled back (`writeEndOfStayDetail` with the lines created) and its recap read from the rows; the rows do not carry what the recap prints
    > for every line (the unit price of a non-extinguisher charge, the « carried » rank of a line a mid-stay sale brought, the « Ajustement »),
    > and the recalled arrival lines need the offered ones `arrivalComplementDetailOf` leaves out. The rows would need those columns first, and
    > the SAS departure plans of the replay are the proof; not started in that pass.
    > _2026-11-15 (pass C43, owner: these rules in 4.2.0 with new columns and a backfill), measured on a fresh copy of the prod database of 2026-11-11 —
    > why it is stopped, not delivered:_ a view over the lines moves the recap of stays the copy holds. The « reporté » lines of the recap are the
    > mid-stay entries of the stored detail, and on a stay sold before the true lines (rule 85) such an entry is a PART of a line, not a line: on
    > 22281 the detail holds 50 € collected at the departure for an article whose one line (50 €) is routed to the plan, so the lines list nothing
    > at the departure and the recap read from them would lose that 50 € (its end-of-stay total with it); on 22280 the two carried entries come in
    > the detail's order and the lines in another, so the recap's order would move. Splitting those lines rewrites stored lines (rule 36). The
    > columns the charges lack (their unit price, the rank, the « Ajustement ») would not change that: the charges are one of three sources of
    > the recap, the carried entries are the one the lines cannot give. Not started; the recap keeps reading the detail written beside the lines.

### 3.H Non-regression guarantee

33. **Byte-identical before any behaviour change.** PR A, and the first commit of PR B (columns + backfill),
    must produce, on the golden fixture (the 188-key byte capture `tests/fixtures/vat-regime/golden.json`, since replaced by `server/src/tests/vat-regime-invariant.unit.test.js`: quotes, fiche
    payloads, devis PDF, 34 payment-link baskets, 48 CSV months, finance, tourist tax, cancellations) **and**
    on a replay of every stay and devis of a fresh prod snapshot copy, output equal byte for byte to the code
    before them. The golden test must run with the accounting-export plugin installed (it is skipped
    otherwise).
34. **The prod replay covers every money reader.** `scripts/vat-regime-golden-prod.mjs` is extended
    (`scripts/pricing-replay.mjs`) to hash, per reservation: the live quote (`quoteStoredReservation`), the
    stored columns after a no-op save (dry run), the SAS arrival and departure plans (no draft), the payment
    link baskets of every open bucket and installment, the cancellation preview, the arrival-payment detail,
    the collected splits, the tourist-tax unit's figure; per month: the accounting CSV, the tourist-tax report,
    finance views. Names never printed; the copy is purged of secrets (`copy-prod-db-to-dev`).
    _(Delivered by PR A: `scripts/pricing-replay.mjs` hashes 1222 artefacts of the snapshot copy; the baseline is captured by
    the code of the `price-gate-baseline` tag, `88e0aad7`, and the branch compares at 0 difference.)_
35. **Zero diff is the bar.** A refactor commit with one differing hash does not ship. A behaviour commit
    (rest of PR B, PR C) ships with its **expected diff list** (each differing key, the reason, the rule)
    approved by the owner; any unlisted diff blocks. The replay runs on every commit of PR A, not only on the
    PR head.
36. **Stored data is never rewritten to make a replay pass.** Backfills (§5) add columns derived from what is
    stored; they never change an amount column. Tests: `pricing-lines-migration` (a second run changes nothing, amounts hashed
    before and after), `pricing-legacy-collect-at`, `pricing-legacy-allocations`, and the prod replay by value.

### 3.I Rules added 2026-11-11

37. **The operator may change the moment of an unpaid line** (Q4, owner). On the fiche or in the SAS, an
    unpaid line moves among the moments valid for the stay state (`arrival` ↔ `departure` while the arrival
    complement is open; `departure` only once it is collected; `plan` only before the stay is sold). The
    operator's choice overrides the default STAY CLOCK gave; the line keeps both (`collectAt` and
    `collectAtDefault`) and each change is journaled in `reservation_history` with both values (« Bain
    nordique : à payer au départ (horloge : séjour commencé) → à payer à l'arrivée (opérateur) »). A paid
    line's moment is frozen (409 `LINE_PAID`). _(amended 2026-11-11: both values recorded, rule 46.)_
    > **Amended 2026-12-10 (loop 2 r4, reservations-calendar-sas-e1, owner decision): « paid » is what the fiche's coverage reads, whichever way the money was filed.**
    > `stayRepository.lineFacts[…].settledCents` is the larger of the rows filed on the line and what the coverage attributes to it (`storedSummary.storedLineSettled`: the money of a
    > payment in several methods, `settlement:n`, and of an instalment, `installment:n`, filed on no line pays the lines of its moment, as the summary shows). Every reader of that fact
    > agrees: `momentRefusal` (`LINE_PAID`), `removeLineAt`, `lowerLine` with its `OVERPAID` confirmation and `lineLowered` obligation (rule 23), `saleDetail` (status « Payée », no moment,
    > not movable). Bucket money filed on no line (an over-collected stay) stays excess and pays no line (rule 23, owner reading S-8). As a belt, the money already collected names the line:
    > `momentRefusal` refuses (`LINE_PAID`) to move a line whose own moment is already collected (arrival line, arrival complement collected; departure line, end of stay collected), and
    > `saleDetail` (`collectedMoments`) reads it paid. Test: `line-paid-by-unfiled-money.unit.test.js`; the generative harness now tries `toDeparture` in every state.
    > **Delivered by PR B** (pass 4): `PATCH …/extras/:ref { collectAt }` moves an unpaid line between `arrival` and `departure` by the stay's
    > extras baseline, both values journaled (« à payer au départ (opérateur) » ← « à payer à l’arrivée (horloge) »); `plan` and `platform`
    > are not offered, and a moment already collected is refused (409 `MOMENT_NOT_AVAILABLE`).
    > **Delivered by PR C** (C21 follow-up): moving one line moves that line only — proof `extra-sale-move-isolation` (two and three lines, a baseline already stored,
    > a line sold before the stay started). A move the fiche's save refuses as a lowered arrival line is answered as a move (409 `MOMENT_NOT_AVAILABLE`,
    > « Cette ligne ne peut pas changer de moment : elle a été vendue à l’arrivée. »), never with the wording of a removal.
    > **Delivered by PR C** (pass 3g, C23): a line moved to the arrival is routed into the arrival complement (`inComplement = 1`), on a started stay as on one not
    > started: before, a started stay's moved line said « À payer à l’arrivée » while its money went to the solde (`saleDetail.buckets.arrival` stayed 0), so the
    > arrival SAS never collected it. Moved back to the departure, the baseline carves it out again. Proof `sale-detail-arrival-bucket`.
    > _Reading of 2026-11-16 (stabilisation loop t1, UI-11 / S-3, client):_ the « Moment » button shows on a line the server marks `movable`, and its
    > menu lists only that line's `moments` (`saleDetail.lines[].moments`); the client keeps the labels only (`MOMENT_LABELS`). Before the arrival a line
    > is `moments: ['arrival']`, not movable: no button (the server refuses the move, 409 `MOMENT_NOT_AVAILABLE`). Tests `SaleDetailList.moment`, E2E
    > `reservations/extra-sale.spec.js` (no « Moment » on a stay not started).
38. **Money helpers are shared, not a component.** `money.js` holds `roundMoney`, `toCents`, `fromCents` and
    `allocateCents`. It carries no business rule, so it is not a component; it is a unit because about twenty
    files redefine `round2` / `cents`, and two definitions that differ are a silent drift. PR A moves the
    engine's own `roundMoney` there unchanged; other copies are replaced in PR C only where the replay proves
    them identical.
    _(Delivered by PR A: `money.js` also holds the French formatters (`frenchNumber`, `frenchEuros`, `frenchPercent`), so
    no family and no refund unit reaches TOURIST TAX or the ledger for them; `allocateCents` takes signed weights
    (one largest-remainder allocator for VAT, discounts and the groups); `roundMoney` is `Math.round` on the float
    product, half toward +∞ (`roundMoney(-0.125)` is `-0.12`), as the engine always was. The private copies wait in the
    `money` allow-list of rule 66, PR C.)_
    _(Delivered by PR C, rule 89 / Q-C5: the copies are replaced by named variants that keep each copy's behaviour exactly, so no
    figure moves. `roundMoneyOrZero` / `toCentsOrZero` read `Number(v) || 0` (`'12,5'` is 0), `roundMoneyStrict` / `toCentsStrict` /
    `fromCentsStrict` read `Number(v)` (`undefined` stays NaN), and the class-C copies keep their own arithmetic: `roundMoneyEpsilon`,
    `roundMoneyFixed`, `roundHalfAway`, `fromCentsRounded`, `parseIntegerCents`, `parseFrenchCents` / `parseFrenchEuros` and
    `eurosWithSpaces`. `pricing-money-variants.unit.test.js` proves each against its original on 600 000 values and the awkward
    inputs. A variant is never swapped for `roundMoney` where the two differ, and a display helper (« 1 234,56 € ») is renamed, never
    swapped for `frenchEuros`, because its bytes differ. Every private copy of the server and of the plugins (a plugin reaches the variants through
    `coreModule('money')`, SDK 2.31.0) is replaced; the `money` allow-list is empty since C30 deleted `midStayOrderCommit`, 2026-11-13.)_
    > _Reading of 2026-11-17 (loop t10 A10-4, spec synced in loop t11 A11-1):_ master's #1067 brought two more private cents copies
    > after this note was written — the Mollie client's `centsOf` and its settlement costs rounding (`mollieClient.js`). Both now read
    > cents through `coreModule('money').toCentsStrict` (the same `Math.round(Number(v) * 100)`: no figure moves), which is why
    > online-payment ranged `^2.31.0` (`^2.32.0` since loop t24 D24-1: its link and split dialogs use the SDK 2.32 `FocusKeeper`).
    > The `money` guard was deliberately not widened to the plugins' sources: this copy is held by its
    > own test, `mollie-cents-shared-helper` (2, under `plugins/online-payment/tests/`).
    > _Reading of 2026-11-17 (loop t12 P12-1):_ `mollieStatementPdf.formatEuros` (« 1 234,56 € », « - » for a negative, NaN as 0) is a
    > display helper kept on purpose: it differs from `eurosWithSpaces`, and `mollie-settlement-receipts` rule 7 wants a re-view to be
    > the very file Qonto already holds, so swapping it would change the bytes of a statement already sent.
39. **A line discount.** The operator may discount one unpaid line (percent or amount), from the fiche or the
    SAS. It is stored on the line (`discountCents`) and journaled. It is the only discount a shop or SAS sale
    receives. `discountCents` holds the line's OWN discount only: the stay discount's share (rule 40) is derived on every quote
    (`stayDiscountShareCents`), never stored, so a later change of the stay discount cannot leave a stale share on a line.
    > **Delivered by PR B** (pass 4, C15): the engine applies a stored line discount (capped at the line, never below 0).
    > **Delivered by PR B** (pass 4, C17): the operator's way to set it, `PATCH /api/reservations/:id/extras/:ref { discount }`.
40. **Discount allocation and rounding.** DISCOUNTS works in cents. For a percent `p` on a target set: the
    discount `D = round(Σ target × p / 100)` (half up, to the cent). For a fixed amount, `D = min(amount, Σ
    target)`. `D` is split over the target items in proportion to their amount; each share is floored to the
    cent and the cents left over go one by one to the items with the largest remainders (ties: accommodation
    first, then lines by `soldAt`, then id). So Σ shares = `D` exactly and no line goes below 0. VAT is split
    after the shares (each line's net amount). Target `nights` keeps rule 16's euro formula so stored stays do
    not move. _(Delivered by PR A: `money.allocateCents` is the one largest-remainder allocator, used by VAT and the
    group rates, with signed weights.)_
    > **Delivered by PR B** (pass 4, C15): `discounts.allocateDiscount` / `discountLines`; the VAT of a discounted line is split from
    > its net amount (C16).
41. **ALLOWANCES is its own unit.** Grants come from the catalogue (free minutes per stay, free units per
    lodging); consumption comes from the stored lines' `allowanceUsed`. `consumeAllowance` serves a request in
    sale order and returns what it used; `releaseAllowance` returns a removed line's share to the pool. Shop,
    SAS and fiche read the same ledger, so « 1 h offerte encore disponible » is the same everywhere.
    > **Delivered by PR C** (pass 3g, class C-E4): « SAS and fiche read the same ledger » for the options. The arrival SAS prices a sale through the head with the stay's grant
    > left for the article (`articles.read({ freeUnits })`: the tariff snapshot's grant, else the lodging's catalogue, own-channel stays only — `sasFreeUnitsGrant`), and its line
    > stores what it consumed (`allowanceUsed`). The engine reads a line's stored `allowanceUsed` before the snapshot's per-article `freeUnitsByOption` (`soldFreeUnitsOf`), so a
    > line written outside the engine is never discounted a second time; a line stored without it keeps the snapshot's reading (every line of a 4.1 database: 0 diff).
    > Before, the SAS billed the free units and the next fiche save that re-priced the stay (a later sale) took them off the SAS line silently. Proof `sas-allowance-spent`
    > (the free units spent, two saves after, a later fiche sale finds the grant spent, a reopened SAS, a platform stay, the stored-stay quote — `stayRepository.lockedOptionLines`
    > reads `allowanceUsed` too, so installments, contributions and the tax replay the same line).
    > **Delivered by PR C** (pass 4, C26-C29): the shop sells through `extraSale`, whose ALLOWANCES read is this ledger; the plugin only judges what it alone knows (what the lodging's shop sells, the stay's 0 € allowance).
42. **What is not a unit.** _(cut examined 2026-11-11.)_
    - **Catalogue resolution** — a DB read, so it lives in the loader; its rule (property override wins) is a
      tested function of the loader.
    - **Headline / summary cascade** (`quoteHeadline`) — display shaping of TOTALS' output; it stays a helper
      of COMPOSE.
    - **Changeover check** — part of NIGHTS' validation; alone it has no input NIGHTS does not already hold.
    - **Due dates** (`paymentSchedule`) — already a pure util; SCHEDULE calls it. Separating it further adds a
      contract and no testability.
    - **Mixed-method tenders** (`paymentTenders`, `paymentSettlementService`) — already isolated with their own
      tests; SETTLEMENT reads their aggregates as input.
    - **Accounting export** — a reader of stored money, out of scope (§8).
    _(Delivered by PR A: the catalogue resolution is the loader's — `pricing-input-loader` proves the lodging's own price wins;
    `quoteHeadline` and `summaryCascade` are called by `compose.shape`; the changeover check is a call of the `nights` step.)_
43. **Each unit has its own test file**, `server/src/tests/pricing-<unit>.unit.test.js`, which imports that
    unit alone, with fixtures built from plain objects (no DB). COMPOSE has a test that the composition equals
    the pre-refactor engine on the golden fixture. _(Delivered by PR A: `pricing-import-graph` checks it for every unit
    file, sub-folders included, steps excepted: `pricing-<unit>`, `articles-family-<family>`, `pricing-refunds-<unit>`, or a
    listed covering test for the internal files (`lineSnapshot`, `registry` → `articles-head-contract`; `units`,
    `familyKit`, `makeArticle` → `article-family-contract`; `vat/*` → `vat-component`). TIMED OPTIONS has its own
    test, `pricing-timed-options`, and so has STORED LINES, `pricing-stored-lines`.)_

### 3.J The stay clock — one component every other one consults (owner, 2026-11-11)

44. **STAY CLOCK is a pure unit plus one resolver.**
    - `stayClock.phaseOf({ arrivalDate, departureDate, checkInTime, checkOutTime }, now)` (pure, no DB, no
      `Date.now()`; `now` is injected; Europe/Paris wall clock) returns:
      - `phase`: `before` until `arrivalDate T checkInTime`, `during` until `departureDate T checkOutTime`,
        `after` from then on;
      - `started` = `phase !== 'before'`; `defaultCollectAt` = `started ? 'departure' : 'arrival'`;
      - `arrivalDayReached` / `departureDayReached`: the calendar answers (Paris date ≥ the day), for the
        questions that are about the day and not the hour (fiche lock, deadline display, client "en séjour"
        bucket). They are part of the same output so that no other module compares dates.
    - Missing `checkInTime` → the property's `defaultCheckIn`, then `15:00`; missing `checkOutTime` → the
      property's `defaultCheckOut`, then `10:00`. The resolver fills them; the pure unit receives complete
      values and refuses a malformed one (`HH:MM`). The resolver normalises `9:00` and `09:00:00` to `09:00`; a stored
      time it cannot read counts as blank (property default, then `15:00` / `10:00`) and never throws.
    - The phase is judged on **instants**: the check-in or check-out is the first instant whose Paris wall clock shows
      that time, so on the day the clocks go forward a time that never shows (`02:30`) is reached at `03:00`, and on the
      day they go back it is reached at its first occurrence and the repeated hour does not undo it. The phase never steps
      backwards.
    - `models/stayClockModel.js` → `phaseForReservation(id, now)` loads the dates and times (reservation, then
      property) and calls `phaseOf`. **This is the only place anyone asks « has this stay started? »**. The
      loader of COMPOSE, `extraSale.quote/sell`, SETTLEMENT, `saleDetail`, the SAS, the fiche, the guest app
      and the e-mail context receive the phase from it. They only hand over the stay id.
    > **Delivered by PR B** (pass 4, C13): the engine's baseline (`resolveArrivalExtrasBaseline`, read by the quote context) and the
    > mid-stay note flag (`arrivalBaselineNotDue`) consult the resolver. The calendar answers that are about a day, not an hour, are
    > pure functions of the unit: `dayReached(day, todayIso)`, `dayPassed(day, todayIso)` (the day strictly before today: the refusal
    > to book in the past) and `sasWindowState(dateIso, now)` (`future` / `open` / `past` / `unusable`: the reception SAS window D 00:00
    > → D+1 04:00). `readableTime` (`H:MM`, `HH:MM:SS` → `HH:MM`) is shared with `timeToDecimalHour` of the timed options (Q-B19: 0
    > production rows hold a seconds time, so no stored price moves).
45. **No other module compares dates to decide a collection moment or a stay phase.** A static test (grep in
    the server suite) fails on `startDate <= today`-style comparisons, `hasGuestArrived` or
    `isArrivalNotMarked` outside `stayClock*`. Today's call sites and the PR that moves each:

    | Call site (today) | What it decides | Moved in |
    |---|---|---|
    | `models/reservationsModel.js` `arrivalExtrasBaselineIsDue` (~l. 618, `hasGuestArrived`) | when the arrival baseline is laid, so a sale goes to arrival or end of stay | B |
    | `models/reservationsModel.js` `isArrivalNotMarked` (l. 2846), `controllers/reservationsController.js` l. 751 (`planMidStayNote … arrivalNotMarked`) | mid-stay note routing on the fiche | B |
    | `controllers/reservationsController.js` `enterMidStayExtrasWindow` (l. 2039) + `utils/midStayExtrasWindow.js` l. 28 (`startDate <= today`) | the mid-stay extras window of a save | B |
    | `controllers/reservationsController.js` l. 2173 (`pastReservationLocked`) and l. 2368 (`started` for a raise on a collected stay) | fiche lock; refusal of a raise | C — **delivered by PR C** (`dayReached`) (`arrivalDayReached`, same semantics) |
    | `utils/endOfStayCheckout.js` `isCheckoutDone` (l. 25) | end-of-stay collection allowed | B (`phase === 'after'` or `departureDayReached`, same semantics) |
    | `plugins/sas/controller.js` l. 55 (`sasLockReason({ dateIso: startDate })`) | whether the arrival SAS may open | B |
    | `utils/paymentDeadlines.js` l. 208 (`arrived = startDate <= today`) | deadline display | C — **delivered by PR C** (`dayReached`, same semantics as `arrivalDayReached`) |
    | `utils/platformPriceCheck.js` l. 54 | skips past stays in the price check | C — **delivered by PR C** (`dayReached`, same semantics as `arrivalDayReached`) |
    | `models/clientsModel.js` l. 127, 179 (`inStay`) | client list bucket | C — **delivered by PR C** (`dayReached`, same semantics as `arrivalDayReached`) |
    | `models/reservationsModel.js` create path (`startDate < today && !options.allowPastDates`) — _row added 2026-11-12 (Q-B10)_ | the refusal « Impossible de réserver dans le passé » | B (`arrivalDayReached`, same semantics) |
    | `controllers/reservationsController.js` ledger edit (`startedStay = … storedRow.startDate <= getTodayIsoDate()`) — _row added 2026-11-12 (Q-B10)_ | whether the amount editor of the deposit / balance rows treats the stay as started | B (`arrivalDayReached`, same semantics) |
    | `utils/midStayOrderCommit.js` l. 310-337 (`stayStarted`, `isArrivalNotMarked`, `hasGuestArrived`) | shop routing | C (file deleted) |
    | `plugins/guest-app` shop state / `orderCollection` callers (`index.js` l. 151-172, `shopController.read`) | shop open, J-7 flags | C |
    | `utils/arrivalMoment.js` `hasGuestArrived` | the module itself | C — **delivered by PR C**: deleted (no reader left; « arrivée faite » display reads `checkInDone` / `arrivalSasDoneAt` directly) |
    | engine input `todayIso` / `midStayWindow` (`pricing.js` ~l. 1565, set by the controller) | phase fed to the engine | B (`midStayWindow` follows `hasGuestArrived`, the clock follows the check-in time: the first listed diff of PR B; moved from A) |
    | `plugins/website-booking/publicInputValidation.js`, `utils/platformIntakePort.js` (the started-stay refusal of the intakes), `utils/sasEditWindow.js`, `utils/receptionView.js` — _rows added 2026-11-11 by the review of PR A (`stay-clock-single-source`, `NOT_IN_THE_TABLE`)_ | a date window of the public form (a start date in the past); the intake port's refusal; the SAS lock reason and the reception view that read it | C (the form and the port, `arrivalDayReached`), B (the SAS lock reason and the reception view) |
    | `plugins/booking-intake/intakeService.js` l. 159, `plugins/airbnb-intake/intakeService.js` l. 119, `plugins/gites-de-france-intake/intakeService.js` l. 136 (`startDate <= today()`) — _row added 2026-11-11 by the code check of rule 71_ | an intake refuses a started stay (« Séjour commencé : fiche à saisir à la main ») | C — **delivered by PR C** (`dayReached` through `coreModule('stayClock')`, same semantics; rule 71) |

    _(Delivered by PR C (C11): every row tagged C is moved but the guest app's (`stockModel`, `sellable`, the shop state), which wait for the J-7 rebuild; the stay clock exports `dayReached` / `dayPassed` (the day comparisons, SDK `stayClock` names since 2.31.0) and `arrivalMoment.js` is deleted. Test: `stay-clock-c-rows`. Reading of 2026-11-15 (sync with master #1046, `lock-at-arrival-time-and-arrival-complement-lines.md` rule 1): the fiche lock, the mid-stay window and the ledger edit's `startedStay` no longer compare days — they ask the stay clock's `hasStayStarted(row, today, nowTime)` (the check-in time on the arrival day, earlier once the arrival is marked); the `dates` allow-list stays empty.)_
    _(Delivered by PR B pass 4: every row tagged B is moved — the `dates` allow-list holds only PR C entries. `isArrivalNotMarked` is
    `arrivalBaselineNotDue` (the response key `arrivalNotMarked` of the preview is unchanged); `sasLockReason({ stay, side, doneAt, now })`
    takes the stay and the side instead of a date; `isCheckoutDone` and `midStayExtrasWindow` compare through `dayReached`.)_

    Slot and service-hour logic (`guest-app/serviceHours.js` `outsideStay`, `shopController` `remainingMornings`)
    asks a different question (is a delivery time inside the stay's opening hours) and keeps its own code; it
    reads `phase` only to know whether the stay is open at all (C).
    > **Delivered by PR C** (C39): the guest app's two last day comparisons (`stockModel.targetFor`, `sellable.remainingMornings`) read the stay clock's `dayReached` / `dayPassed`; the `dates` allow-list of `no-duplicate-formulas` is empty (`no-duplicate-formulas-pr-c-empty`).
46. **The clock decides the default, the operator may override, the journal keeps both.** A line written with
    the clock's `defaultCollectAt` stores it in `collectAtDefault`; an operator change (rule 37) sets
    `collectAt` and journals `default → chosen`. A later change of the clock (time passes) never rewrites a
    stored moment: the moment is decided once, when the line is written.
    > **Delivered by PR B** (pass 4): `collectAtDefault` is written once by `extraSale.sell`; a move sets `collectAt` only.

### 3.K Architecture amendments (owner, 2026-11-11)

47. **Articles = one head, generic families, configured instances.** _(rewritten 2026-11-11, second
    round: one sub-component per pricing family, not per article; strategy + registry + factory.)_
    - **Head** (`articles/index.js`) — the only interface of « Articles » with the rest of GuestFlow: `quote`,
      `commit`, `release`, `describe`, refusals. It resolves the instance of each request, looks up its family
      in the registry, calls `validate` then `price`, coordinates the stay allowance (rule 41: how much is
      left, which line consumed it), applies « Offert » (rule 14) and locked snapshots (rule 13), calls the
      fulfilment port (rule 49) and aggregates the lines and their tagged amounts. It holds **no formula**.
      Nobody — fiche, SAS, guest app, pipeline step, plugin — calls a family or an instance directly.
    - **Families** (`articles/families/*.js`, registered with `articleFamilies.register(id, family)`) — one
      generic formula per pricing family: `fixed` (any simple-price article), `per_unit`, `per_night`,
      `per_person`, `per_person_per_night`, `percent_of_stay`, `per_participant_progressive`; plugins add a
      family (hourly-resources: `hourly`, the nordic bath grid with free minutes and evening band), never an
      article. Contract: `{ id, configSchema, validate(config, request, ctx) → refusals[], price(config, request,
      ctx) → { quantity, unitPrice, components[], allowanceUsed, amounts: [TaggedAmount] }, describe(config,
      line) → { label, detail } }`. A family emits tagged amounts (rule 61), never VAT. Each family owns its multiplier
      and its typed counts (`units.js` keeps only `resolveServedPersons` and `resolveCoveredPersons`).
    - **Instances** (`articles/makeArticle.js`, factory) — `makeArticle(catalogueRow)` returns a frozen
      `{ ref, family, config }` where `config` = price, label, `vatClass`, limits (min/max, mornings,
      persons), allowance (free units / minutes), fulfilment id, `sellableExternally`; `config.resource` carries the
      catalogue row that the `hourly` family hands to its grid. The catalogue
      provider builds one instance per catalogue article (property overrides applied); an instance has no code.
      Adding a new article is a catalogue row; adding a new way of pricing is a family.
    - **Delivered by PR B** (pass 4, L6): `makeArticle` reads the family only within the kind's own price types (an option's: `per_stay`, `free`, `per_person`, `per_night`, `per_person_per_night`, `percent_of_stay`, `per_participant_progressive`; a resource's: `per_stay`, `free`, `per_person`, `per_night`, `per_person_per_night`, `per_hour`), else `fixed`: a wrong-kind legacy type no longer prices by the other kind's family (the catalogue forms refuse them; production has none). The `per_hour` request without the plugin is refused as `FAMILY_UNAVAILABLE` by the head (OD1), already.
    - Today's `priceType` values map to families: each to its namesake, `per_stay` and `free` to `fixed`, an unknown type to `fixed` (today's engine default); `per_unit` is the family of the planning-card options (placed moments or portions), which is what the engine's card path computes _(precised 2026-11-11, PR A)_. A family id is registered once (`DUPLICATE_FAMILY`
      at boot); an instance whose family has no live registration is not sellable (`FAMILY_UNAVAILABLE`). _(Corrected
      2026-11-11, PR A review: the sentence « exactly as a `per_hour` line today when hourly-resources is off » was wrong —
      today such a line is **priced**, quantity × price after the free minutes. PR A keeps it so: the head prices a
      `per_hour` article without the plugin by the core hours path; whether it becomes `FAMILY_UNAVAILABLE` is owner
      decision OD1, **decided 2026-11-12 (a)**: stored lines keep their core-hours price, new requests are refused;
      no diff.)_
    - **Head entries.** Besides the families, the head carries the documented `priced: { totalPrice }` entries — an amount
      with no per-type formula, « offert » only: the operator's custom lines, the baby-bed line and the timed options
      (`timedOptions.js`) — and the `per_hour` hours path above. The live families are an input of `quote({ families })`,
      resolved once by the loader (`liveFamilies()`); `hourly` is asked through the head, inside the guards of
      `pluginFamily.js` (a plugin that throws, or answers null, contributes nothing to the line).
    - `describe` gives the fiche, the SAS and the guest app every price label (« 2 × 6,50 € · 2 offerts »,
      « 1 h × 30 € · + 20 € soirée »); no screen composes one.
    > **Delivered by PR B** (pass 4, `articles-make-article-kind-types`): the family was read from the stored `priceType` whatever the kind, so a **resource** stored as
    > `percent_of_stay` or `per_participant_progressive` (or an option stored as `per_hour`) is priced by that family, where the
    > tag billed quantity × price (billed units 2 → 1, or 0.25 → 1/0). Not reachable: `resourcesController.PRICE_TYPES` and
    > `optionValidation.PRICE_TYPES` refuse those types and production holds none. `makeArticle` now reads the family only
    > within the kind's own price types (any other value reads as `fixed`).
48. **Data-access ports (ports & adapters / repository).** No component queries the DB, the clock or a
    plugin: the composer hands them what a port returned. Ports are plain objects of functions:

    | Port | Functions | Adapter (core unless noted) | Consumed by |
    |---|---|---|---|
    | `StayRepository` | `stay(id)`, `storedStayPrice(id)`, `lines(id)`, `phaseInputs(id)` | `models/ports/stayRepository.js` (reservations, lines, properties) | loader, STAY CLOCK resolver, `extraSale`, `saleDetail`, SETTLEMENT inputs |
    | `CatalogueProvider` | `articles(propertyId, {customerContext})`, `article(ref)` | `models/ports/catalogueProvider.js` (options, resources, property overrides, « Facturables », shop articles) | Articles head (builds instances with `makeArticle`), shop catalogue |
    | `PaymentLedger` | `receipts(id)`, `installments(id)`, `splitReceived(id)`, `refunds(id)` | `models/ports/paymentLedger.js` | SCHEDULE, SETTLEMENT |
    | `SettingsProvider` | `for(componentId, scope)` | `models/ports/settingsProvider.js` (today's columns, rule 50) | every parameterised component |
    | `SlotAvailabilityProvider` | `slots(resourceId, range)`, `validate(sessions)` | plugin `hourly-resources/slotAvailability.js` | `hourly` family (`validate`), bath FULFILMENT adapter, guest-app slot picker |
    | `PaymentGateway` | `link(basket)`, `withdraw(link)`, `refund(link, cents)` | `utils/basketPayments.js` + `paymentProvider` registry (online-payment plugin) | `extraSale` (card), external sale |
    | `EventPublisher` | `emit(name, payload)` | `plugins/sdk/eventBus.js` `emit`, through `settings/ports/pluginHost.js` (no port of its own) | `extraSale`, external sale (rule 55) |

    Pure units take values, never ports; ports are called by the composer (pipeline `load*` steps) and the
    sale services only. _(Delivered by PR A: `StayRepository`, `CatalogueProvider`, `PaymentLedger` (installments, split
    received, refunds) and `SettingsProvider` over today's reads — the loader, the stay-clock resolver, the catalogue and
    the platform grid read through them; `planSchedule` takes the ledger values `{ splitReceived, installmentPlan }` and its
    step reads the port, so SCHEDULE is a pure unit. The settings provider and the catalogue prepare each SQL statement once
    per database handle, lazily (a quote went from 2.9 to 1.7 ms on the production copy; a statement the schema cannot prepare
    is not kept). Proof: `data-access-ports`, `settings-provider`, `settings-provider-statements`,
    `pricing-settings-wiring`.)_
    > **Delivered by PR B** (pass 5): `SlotAvailabilityProvider` (declared by hourly-resources through `ctx.slotAvailability`, handed out as `ctx.core.slotAvailability()`) and `EventPublisher`
    > (`settings/ports/pluginHost.js` `emit`, rule 55). **Pending** — PR-later: `StayRepository.stay` / `storedStayPrice` (the sale path of rules 8-9: PR B sells through the fiche's own save, which re-reads the stay), and `PaymentGateway` (the card link is the
    > online-payment plugin's and stays so until the shop's card order, PR C).
    > **Delivered by PR C** (2026-11-15, owner: everything in 4.2.0): `PaymentLedger.receipts(id)` is the one read of what a stay received — `{ splitReceived, settlements, allocations }`: the split
    > each bucket received, read on the handle the port is bound to (`readSplitReceived`: no model, no default database, so the engine runs on any handle), and the settlements and the
    > allocations (rebuilt when stale) read once, only when a reader asks for them. The SCHEDULE step reads the split there (`paymentLedger.receipts(id).splitReceived`, under the conditions it always
    > read it) and hands SETTLEMENT the values it plans from; REFUNDS' input (`refundInputModel`) reads the end-of-stay share received there too; the port's `splitReceived(id)` is that same read.
    > The mid-stay notes SETTLEMENT reads are the stay's stored column (what each note sold and settled), not a read of the payment tables. 0 figure: the gate, the golden test and the books
    > are unchanged. Proof `pricing-receipts-single-read`, `pricing-schedule` (the step asks `receipts`, never `splitReceived`).
    > _Reading of 2026-11-16 (loop t5 D5-6):_ « the read is never late » holds for `StayRepository.lineFacts` too: it rebuilds a stay a write behind
    > the hooks left marked (`payment_allocations_dirty`, e.g. a platform statement corrected) before it sums each line's allocations, the same flush as
    > `PaymentLedger.allocations`. Test `stay-line-facts-never-late`.
    > _Reading of 2026-11-18 (loop t19, CI):_ « prepared once per handle » holds for the whole application database, not only the two ports. The
    > ports and models added by PR B and PR C prepare where they run: one fiche save prepared `SELECT * FROM reservations WHERE id = ?` about
    > 40 times (a test file of 22 saves: 39 494 prepares, against 8 603 on master), which made the same unchanged server tests 1.65× slower and the
    > PR's two CI shards hit their 15-minute cap. `utils/statementCache.js`, installed last by `database.js` (over the stay-write trail's
    > wrapper), hands back the statement already compiled for the same SQL text; it empties when `PRAGMA schema_version` moves (a dropped table
    > still throws at `prepare`), keeps no text that fails to compile, and holds at most 2 000 texts (least recently used dropped). No module of
    > `src/` sets a statement mode (`pluck`, `raw`, `expand`, `bind`) or iterates, which a shared statement would leak between callers. No
    > figure moves: the same statements run on the same rows. Test `statement-cache`.
    > _Reading of 2026-11-18 (loop t20 O20-1):_ the « no statement mode » guard reads `server/src` and `scripts/`, comments and string
    > texts set aside: `pluck`, `expand`, `safeIntegers` and `iterate` on any receiver; `raw` and `bind` on a statement — chained on
    > `prepare(…)` whatever its argument, across lines, or on a name assigned from `prepare(…)` — with any argument (`.raw(1)`,
    > `.raw(flag)`). Its self-test proves each form is caught and that `settings.raw(key)` or `fn.bind(this)` are not. The feed of
    > google-vacation-rentals kept its own per-run statement cache over the same handle; it is removed, the core's cache serves it
    > (same statements, same rows, the plugin's suites unchanged).
    > _Reading of 2026-11-18 (loop t21, data note):_ the guard's roots are every directory that opens the application database:
    > `server/src`, `server/scripts` (the admin, seed and scheduled-pass scripts) and `scripts/`, each asserted read. A second test
    > walks the repository (dot-directories, `node_modules` and `client/` aside), resolves every relative `require` to
    > `server/src/database` and fails on a file outside those roots; `control-plane/` and `deploy/hosting/` open the console's own
    > database, not this one.
49. **Articles with a downstream booking (fulfilment port).** An article may name a fulfilment adapter
    (`fulfilment: 'hourly-slot'`). `ArticleFulfilment` is a plain object `{ id, reserve(draft, ctx) → hold
    {id, expiresAt}, confirm(hold, line, tx), release(hold, reason) }`, registered through
    `ctx.articleFulfilment(id, adapter)`.
    - `extraSale.quote` calls `reserve` (a hold on the slot: stock, heat-up, overlaps are the adapter's
      business, via `SlotAvailabilityProvider`); `extraSale.sell` calls `confirm` **inside the sale
      transaction**, so a line is never written without its booking nor a booking without its line; cancelling
      the line, the order or the stay, a lapsed card hold and a refund call `release`.
    - The bath adapter (`hourly-resources/bathFulfilment.js`) wraps today's `resourceHolds` /
      `resourceScheduler` registry slots; the guest app declares no hold for a card order awaiting payment (guest-app rule 108).
    - A fulfilment refusal at `confirm` aborts the sale (`SLOT_TAKEN`), it never leaves a paid line without a
      slot. Side effects that may fail without harm (e-mail, calendar, push) are not fulfilment: they are
      observers (rule 55).
    > **Delivered by PR B** (pass 5; `article-fulfilment-contract`, `bath-fulfilment-contract`): `utils/pricing/articleFulfilment.js` is the registry (an id belongs to one plugin, a plugin that is off is not
    > asked, a throwing adapter refuses with `FULFILMENT_FAILED`); a resource sold by the hour on a planning names `hourly-slot` (`config.fulfilment`); hourly-resources declares it
    > (`bathFulfilment.js`, over the scheduler's occupancy, which already counts the stays' sessions, the outside bookings and the `resourceHolds` of other plugins, the heat-up and the turnover).
    > `extraSale.quote` lists a slot that is not free in its `refusals`, `extraSale.sell` confirms the booking inside its transaction before the line is written and answers 409 `SLOT_TAKEN`
    > (diff 10). **Settled 2026-11-13** — the guest app's pending card hold does not exist: an unpaid card order holds no slot (guest-app rule 108).
50. **One settings interface (settings provider).** Every parameterised component exports `settingsSchema` =
    `[{ key, type, default, scope: 'global'|'property'|'article', validate }]` (the shape plugins already use
    for `SETTINGS`), and receives its values only through `SettingsProvider.for(componentId, scope)`, resolved
    article → property → global → default. Validation is the component's own `validate`. A key's `scope` is the
    **narrowest layer allowed to set it**: the provider skips only the layers narrower than that scope (a property-scope
    key is answered by the property layer, else the global one; an article layer says nothing for it). A layer with no row
    or column for a key says nothing (`undefined`) and the next one answers; a row whose column is NULL says `null`, and
    **NULL is a value** that wins. The default applies only when every layer said `undefined`, and it is what the engine
    does with an absent column (SCHEDULE: `depositPercent` 0, `depositEnabled` 1).

    | Component | Keys (scope) | PR A adapter reads today's |
    |---|---|---|
    | NIGHTS | `tariff` (property: rules, seasons, weekly model, degressivity, min/max nights, changeover) | `pricing_rules`, `tariffSnapshot`, property columns |
    | EXTRA GUESTS | `includedGuests`, `extraGuestPrice`, `extraGuestPriceUnit` (property) | `basePriceIncludedGuests`, `extraGuestPrice(Unit)`; the tier tables stay on `pricing_rules.extraGuestTiers` and the sold tariff snapshot, read by the surcharge step (_2026-12-18: the property-level `tiers` key read a column `properties` never had and no consumer read it; removed_) |
    | TOURIST TAX | `mode`, `perPersonNight`, `percentage`, `departmentPercentage`, `fixedAmount`, `cap`, `exemptions`, `collector` (property; `collector` per platform) | `touristTax*` property columns, platform tax rows; `cap` / `exemptions` default to the values hard-coded today |
    | PLATFORM PRICE | `commissionRate` (global, per platform; the schema has no `mode` key) | `platforms.commissionPercent`, read by the display grid (`grossFromNet`) only — the engine never computes a commission from a rate (rule 70) |
    | VAT | the eight rate keys `rate.<vatClass>.<customerContext>` (article; default `null` = the regime's rate; the regime itself stays outside the provider, per sale period) | `vat_periods` through `vatRegimeModel`; every `rate.*.hosted` null = the regime rate; `rate.resources.external` reads hourly-resources `standaloneVatRate` through the provider (adapter, no stored copy) — _corrected 2026-11-12: this did **not** move in PR B (`settingsProvider.js` still said « arrives with PR B »); delivered by PR C_ |
    | STAY CLOCK | `defaultCheckIn`, `defaultCheckOut` (property) | `properties.defaultCheckIn/Out` |
    | SCHEDULE | `depositPercent`, `depositEnabled`, `depositDueDays`, `balanceDaysBefore`, `cancelAfterBalanceDueDays` (property) | the same property columns |
    | ARTICLE FAMILIES / instances | `price`, `freeUnits`, `freeMinutes` (article), `maxGuests` (property); per family schema, values per article instance (e.g. `hourly`: grid, `freeMinutes`, evening band) | `property_option_prices`, `property_resource_prices` (a NULL column is no override), `options.price`, `resources.price`, `properties.maxGuests`, plugin settings |

    No component reads a property row. In PR A the adapters read exactly today's columns, so every quote is
    byte-identical; a settings UI is out of scope (§8).
    _(Delivered by PR A: the loader resolves `settings.<nights | extraGuests | touristTax | stayClock | schedule | vat |
    articles>` through the provider, the steps read `ctx.settings`, and `stayClockModel`, the catalogue provider and the
    platform grid read through it; the static guard `pricing-settings-wiring` (empty allow-list) fails on a property-row
    read inside a unit. Proof: `settings-provider`.)_
51. **VAT per line, by customer context; TOTALS only aggregates.** _(amended 2026-11-11, second round: VAT
    is the standalone component of rules 61-62; « family » below reads « vatClass ».)_ The VAT step gives every line (the
    accommodation and extra guests being lines of family `accommodation`) a rate from
    `resolveRate(family, customerContext)`, with `customerContext ∈ hosted | external`: `hosted` = the buyer
    has a stay on the domain (every reservation line, shop and SAS sale); `external` = a walk-in buying alone
    (rule 53).
    - Rounding keeps today's figures: VAT is computed once per (family, rate) group on the group's TTC total,
      exactly as the engine does per family today, then allocated to the group's lines with the largest-
      remainder rule of rule 40. With one rate per stay (today), totals are byte-identical.
    - The breakdown shows one row per rate (« TVA 10 % : 38,00 € »); with a single rate it is today's single
      row, so the devis PDF does not change.
    - Franchise mode (`vat-optional-mode.md`) is a regime whose rates are 0; nothing else changes.
    - Settings keys: `vat.rate.<family>.hosted`, `vat.rate.<family>.external`, overridable per article.
    > **Delivered by PR B** (pass 4, C16; `vat-line-allocation`): an article's own `vatClass` and the allocation of a group's VAT over its lines for the display (`saleDetail`); PR A tagged
    > three family totals: accommodation, options, resources.
52. **Freely chainable steps (pipeline).** A use case is a list of steps over one quote context. A step is a
    plain object `{ id, requires: [keys], provides: [keys], apply(ctx) → ctx }`; `apply` returns a new context
    (never mutates). `buildPipeline(steps, { initial })` checks, **when the pipeline is built (module load,
    covered by a test)**, that every `requires` key is in `initial` or provided by an earlier step and that no
    key is provided twice; otherwise it throws `PIPELINE_MISSING_INPUT <step>.<key>`. A step that is not in a
    use case is never called.

    | Use case | Steps |
    |---|---|
    | `stayQuote` (fiche, devis, intakes) | loadStay → clock → nights → extraGuests → discountLevers → extras → midStay → platformGross → touristTax → platformPrice → discounts → vat → totals → inComplement → schedule → platformPayment → settlement → netTotals (the order of `pipelines.js`) |
    | `ficheSale`, `sasSale`, `shopSale` | loadStoredStay (provides the stored nights, extra guests, tax, platform figures) → clock → extras → lineDiscounts → vat(hosted) → totals → settlement |
    | `externalSale` | loadCatalogue → extras → lineDiscounts → vat(external) → totals → payment |

    `compose.js` is `stayQuote` plus `shape()`; PR A proves it at 0 diff. The loader provides `families` (rule 47); the
    `extras` step requires it; the `nights` step may halt the run with `halt: true` (a stay with no night) and COMPOSE shapes
    the halted quote. The typed context is a JSDoc
    `@typedef QuoteContext` listing every key (`stay`, `phase`, `nights`, `extraGuests`, `lines`, `platform`,
    `discount`, `touristTax`, `vat`, `totals`, `schedule`, `settlement`, `customerContext`, `settings`).
    _(Delivered by PR A: `utils/pricing/pipeline.js` and `pipelines.js` build `stayQuote` from `utils/pricing/steps/`, one
    step per unit; the context is flat and its typedef lists the keys of every step. The steps follow the engine's own
    dependencies: `discountLevers` (the percent_of_stay base) precedes `extras`, `midStay` and `platformGross` precede
    `touristTax`, `platformPrice` follows it, `discounts` precedes `vat`, `inComplement` precedes `schedule` and
    `platformPayment` follows it (rule 70). The `clock` step carries the booking day, the stored acompte deadline and the
    arrival baseline the caller injects; the resolver's phase is not fed in PR A. Proof: `pricing-pipeline`,
    `pricing-pipelines`, `pipeline-composition`.)_
53. **The external sale.** A sale with no reservation (drinks to a walk-in, a bath hour sold at the door):
    `externalSale` pipeline, `customerContext = 'external'`, no nights, no tax, no schedule, no clock. It is
    paid on the spot (tender) or by a Qonto link. It is recorded in a core `standalone_sales` record (§5, Q13)
    with its lines, priced by the same families and fulfilled by the same adapters; the accounting journal reads
    it through the existing `standaloneSales` hook (`utils/standaloneSales.js`), as external hourly bookings
    already are. An optional client name and e-mail; no client fiche is created. Only families that need no stay context are sellable externally (`fixed`, `per_unit`, `hourly`); a
    `per_night` / `per_person*` / `percent_of_stay` article answers `validate` → `NEEDS_STAY`, and the catalogue
    offered to an external sale lists only the articles marked « vendable hors séjour » (`article` setting
    `sellableExternally`, default false). _Where it lives (2026-11-12): an INTEGER column `sellableExternally` DEFAULT 0 on `options` and `resources`, read by
    the catalogue provider into `config.sellableExternally` of `makeArticle`._ The payment link of an outside visit: rules 86 and
    `outside-booking-sas.md` rules 39-41.
    > **Delivered by PR C** (C33, `standalone-sale`, `standalone-sale-visit-vat`, `standalone-sale-passage-client`): the `externalSale` pipeline (`loadCatalogue` → `externalExtras` → `externalVat` →
    > `externalTotals` → `externalPayment`), `utils/standaloneSale.js` (`quote`, `sell`, `offerLine`, `removeLine`, `pay`, `cancel`, each a re-quote inside its transaction, the document `version`
    > compared), `models/standaloneSalesModel.js`, `models/standalonePaymentsModel.js`, `controllers/standaloneSalesController.js` and `POST /api/standalone-sales/quote` · `POST /api/standalone-sales`
    > (admin; the counter dialog's server). The head prices `customerContext = 'external'` (its tagged amounts carry it) and a family that reads the stay (`per_night`, `per_person*`, `percent_of_stay`,
    > progressive) answers `NEEDS_STAY`; the counter takes `fixed` and `per_unit` only (`hourly` is a session booked from the planning, `NEEDS_FULFILMENT`). An article carries a `vatClass`
    > (`options`, `resources`, `drinks`, `catering`; NULL = its kind's) and the operator's external rate of a class lives in `vat_external_rates` (`vat.rate.<class>.external`; resources keep the hourly plugin's
    > rate until a class rate is set); a class with no external rate answers `VAT_RATE_UNKNOWN`, never a guess. **No line discount** (rule 39) in this sale: « Offrir » is the one gesture (rule 14).
54. **A pipeline per caller, chosen by the caller.** The fiche save of a stay edit uses `stayQuote`; « Ajouter
    un produit » uses `ficheSale`; the SAS `sasSale`; the guest app `shopSale`; the « Vente hors séjour »
    dialog `externalSale`. No caller assembles steps itself.
    > **Delivered by PR C** (C33): `externalSale`, named and chosen by the « Vente hors séjour » endpoint (`pipelines.js`).
    > **Delivered by PR C** (2026-11-15, owner: everything in 4.2.0): `ficheSale`, `sasSale` and `shopSale` are named in `pipelines.js`, each the `staySale` steps (rules 8, 9: `storedNights` in
    > place of NIGHTS — one sale on a stored stay, whoever sells), and `salePipelineOf(seller)` is the only way to reach one. `extraSale` names its seller's pipeline on every save it plays
    > (`performUpdate(…, { sale: 'fiche' | 'sas' | 'shop' })` → the engine input's `storedStaySale` → COMPOSE): `quote` / `sell` by their `source` (an `intake` or `devis` source sells as the fiche
    > does), the line gestures `changeLine` / `removeLine` through `ficheSale` (the SAS dialog calls the same line API). COMPOSE refuses a sale naming no pipeline (`SALE_PIPELINE_UNKNOWN`)
    > instead of pricing it as a stay edit. `stayQuote` stays the pipeline of the fiche's own save and of the intakes; the arrival SAS's commit is the fiche's save (rule 90.1). 0 figure (the three
    > pipelines are one list of steps). Proof `pricing-sale-pipelines`, `pipeline-composition`, `pricing-pipelines`.
55. **Domain events for side effects (observer).** After the sale transaction commits, `extraSale` publishes
    `extraSale.sold`, `extraSale.lineMoved`, `extraSale.lineCancelled`, `extraSale.refundOwed`,
    `standaloneSale.sold` through `EventPublisher` (the existing eventBus, added to `EVENTS`). Observers: the
    guest e-mail (order confirmation), Google Calendar (bath session), staff push, history mirrors. The money,
    the journal line and the fulfilment `confirm` stay inside the transaction; an observer's failure is logged
    and never undoes a sale.
    > **Delivered by PR B** (pass 5; `extra-sale-events`): `extraSale.sold`, `extraSale.lineMoved`, `extraSale.lineCancelled` (published by the fiche's save for the lines it removed) and
    > `extraSale.refundOwed` are in `EVENTS` and published after the commit through `EventPublisher`; Google Calendar (1.3.0) pushes the stay on the first three. **Delivered by PR C** (C33): `standaloneSale.sold` (`{ saleId, ref, clientId, totalCents, lines }`, SDK 2.32.0). **Delivered by PR C** (pass 4, C26-C29): the guest-app observers of `extraSale.sold` — the staff push and the order's e-mail state (`guest-app-order-observers`).
56. **No class hierarchy, no DI framework.** Components, families, instances, adapters, steps and ports are CommonJS
    modules exporting plain functions and objects. Wiring is explicit in `pipelines.js` and in plugin
    `register` functions.
57. **Each new interface has a contract test.** `article-family-contract` runs every registered family (core
    families and `hourly`) through the same cases (validate refuses out-of-bounds, quote is deterministic,
    describe matches quote); `article-fulfilment-contract` runs reserve/confirm/release against the bath
    adapter (overlap refused, heat-up honoured, release frees the slot, confirm inside a rolled-back
    transaction leaves nothing); `pipeline-composition` builds every use case and proves a missing input fails
    at build time.
    _(Delivered by PR A: `article-family-contract` runs the seven core families and `hourly` — the family the head calls
    through `pluginFamily.js`, with the contributor alias kept for `offered` — through the same cases, and
    `pipeline-composition` the use cases.)_
    > **Delivered by PR B** (pass 5): `article-fulfilment-contract` (the registry and `extraSale`) and, in the plugin, `bath-fulfilment-contract` (overlap refused, heat-up honoured, release, a confirm inside a
    > rolled-back transaction leaves nothing).
58. **Q11 resolved:** a new discount typed on the fiche targets « Nuits » by default.
    > **Delivered by PR B** (pass 4, C15): a payload without `discountTarget` reads `nights`; one without it on an update keeps the stored one.
59. **Q12 resolved:** a stay discount never covers sales added later; a later sale gets its own line discount
    (rule 39).
    > **Delivered by PR B** (pass 4, C15): `coveredLines` takes only `source` fiche / devis / intake; a shop or SAS line, a paid line and an
    > offered line keep their price.
60. **Where each interface lands.** Registry, core kinds, ports, settings provider (reading today's columns),
    VAT per (family, rate) group with line allocation, pipeline and `stayQuote`: PR A (0 diff). Fulfilment
    port and bath adapter, domain events, the `ficheSale` / `sasSale` pipelines, external-context VAT keys:
    PR B. `shopSale`, the external sale (`externalSale`, `standalone_sales`, dialog), guest-app observers: PR C.
    _(amended 2026-11-11, second round:)_ the Articles head, family registry, instance factory and the VAT
    component with its five former copies switched to it: PR A. `AccountingOutput` and its exporters: PR B,
    commit 2. Static duplication guards: introduced in A with allow-lists, strict at the end of C.
    _(Delivered by PR A: the registry, the core kinds, the ports, the settings provider over today's columns (the engine
    receives its values through it, rule 50), the VAT component with its readers switched (`vat-component`), the pipeline
    and `stayQuote`.)_
    > **Delivered by PR B** (pass 4, C16): the VAT with line allocation (rule 51); PR A computed it once per (vatClass, rate) group.


### 3.L Second amendment round (owner, 2026-11-11) — VAT component, accounting output, no duplication

61. **VAT is a standalone component, fed by tagged amounts.** Like the stay clock, it sits beside the
    pipeline and every component that produces money consults it; **no other component, family or exporter
    computes a rate, a VAT or a net amount**.
    - Every producer emits `TaggedAmount = { amountCents (TTC), vatClass, customerContext, source: { kind:
      'accommodation'|'extraGuests'|'line'|'touristTax'|'adjustment'|'standalone', ref }, docKey }`. NIGHTS,
      EXTRA GUESTS, the article families, DISCOUNTS (negative amounts on the discounted classes), TOURIST TAX
      (`vatClass: 'outOfScope'`) and the external sale all emit them.
    - `vat.vatOf(taggedAmounts, { regime, settings })` is the only place that resolves `rate =
      resolveRate(vatClass, customerContext)` (settings keys `vat.rate.<vatClass>.<customerContext>` through
      `SettingsProvider.for('vat', scope)`, regime and franchise from `vat_periods`) and returns per amount
      `{ rate, vatCents, netCents }`, per group and per rate.
    - VAT classes: `accommodation` (nights and extra guests), `options`, `resources` (today's three
      families, the default class of every existing article, so PR A is 0 diff), then any class the owner adds
      (`drinks`, `wellness`…) by setting an article's `vatClass`.
    - TOTALS aggregates `vat.vatOf` output; the payment-link items, the refund lines, the accounting output and
      the finance pages read the same output instead of re-splitting a TTC amount.
    > **Delivered by PR B** (pass 4, C16): DISCOUNTS and the line allocation emit tagged amounts through `vatOf`. **Delivered by PR C** (C33): the external sale's lines are tagged `external` and cut by the VAT component. **Delivered by PR C** (C43, on the stays booked once 4.2.0 is installed): the receipts (rule 63), the avoirs (`receiptLineCut.cutRefund`: one `vatOf` cut per (bucket, rate) group), the commission's VAT (`splitTtc`) and the finance pages' HT (rule 31) read the VAT component's output; the payment-link items cut each line at its own rate (rule 91).
    > _Owner, 2026-11-15:_ « Brancher quand même », then « il faut éviter de toucher les anciens séjours ou les séjours déjà réservés. Mais si c'est pour une correction d'erreur je suis d'accord pour le faire ». Reading: the sale-line readers serve the stays booked once 4.2.0 is installed (`reservations.readsSaleLines`, `utils/saleLinesReaders.js`: 0 on every stay the migration finds, 1 on a stay, an iCal import or a devis the application creates, carried between a devis and its reservation); a stay booked before keeps today's figures for its whole life — its next links, its receipts, its declared months. A rounding or presentation difference on such a stay is not an error and is not corrected.
    > A stay booked before keeps the cuts its months were exported with (the 16 one-cent cuts measured by pass C42 are rounding, not errors). Measured on a fresh copy of the
    > prod database of 2026-11-11: the replay (every CSV month, sales JSON, synthesis, refund) moves nothing. Simulated with every stay served: the CSV rows of the months
    > 2026-03 to 2026-07 keep their amounts but one (2026-04: 624,54 / 62,46 → 624,55 / 62,45, the VAT-first cut), the entries lose their `fraction` (folded into cents).
62. **VAT is computed per (vatClass, rate, customerContext) group per document, never per article.**
    _(decision 2026-11-11.)_ For one document (a stay quote, a sale, an export bucket), the amounts of a group
    are summed, the VAT is rounded **once** on the group (`round(ttc × rate / (100 + rate))`, half up, in
    cents), then allocated to the group's amounts by largest remainder (rule 40) for per-line display and
    refunds.
    - Why: it is today's arithmetic (one rounding per family on the family total), so PR A, the payment links
      and the exports stay byte-identical; the VAT per rate shown on an invoice or a Qonto basket is then exactly
      the sum of its lines, with no cent drift; per-article rounding would make the document's VAT per rate
      differ from the sum of rounded lines by up to one cent per line, and would change the CSV of months
      already declared.
    - Tie rule: `roundMoney` is `Math.round` on the float product, so half goes toward +∞; on a negative amount (a
      discount's group) the VAT may differ by one cent from the mirror of the same sale at an exact tie. PR B's discount
      lines list it.
    - Consequence: there is **no switch** to per-article rounding and therefore no expected diff for it in PR B.
      A document whose articles get new classes splits into more groups naturally; with today's settings
      (three classes, one rate) nothing moves.
    > _Reading of 2026-11-16 (stabilisation loop t4 B4-4):_ a sale document's Qonto invoice follows this rule too. Qonto computes VAT per item, so
    > each item names its (class, rate) group and the issuer sends a group's items with the VAT cut once on the group's TTC (`vat.groupVatCents`, the
    > cut the journal of a standalone document uses): the invoice and the journal state the same VAT per group (outside-booking-sas rule 56 e).
    > _Reading of 2026-11-16 (stabilisation loop t5 B5-1, B5-2):_ a document's journal cuts a group's cumulative TTC in the order the money was
    > WRITTEN, not in the order of the payment days, so a payment dated before an earlier payment day never re-cuts an entry already exported (the
    > stay's rule 99); a booking's own journal cut (net of the TTC) is the one its invoice states (outside-booking-sas rule 57).
63. **`AccountingOutput` — one generic journal, format adapters.** `accountingOutput.journalEntries({ from,
    to }, readModels)` reads **only** the read models — sale lines with their VAT output (rule 61), stay-level
    amounts (`storedStayPrice`), settlements, receipts, tenders, refunds and refund lines, compensations,
    penalties, standalone sales (core `standalone_sales` and the hourly `resource_bookings` through the
    `standaloneSales` hook) — and produces neutral `JournalEntry = { date, kind: 'sale'|'receipt'|'refund'|
    'compensation'|'penalty'|'tip'|'discount'|'standalone'|'requalification', ref, lines: [{ role:
    'revenue:<vatClass>'|'vat:<rate>'|'touristTax'|'customer'|'platform'|'commission'|'bank'|'cash'…,
    amountCents, vatRate?, vatCents? }] }`.
    - Exporters are adapters `{ id, export(entries, { accountPlan, period }) → { filename, contentType,
      body } }`: `csvJournal` (today's `/api/accounting/sales.csv`, latin-1), `salesJson` (`/api/accounting/sales`),
      `synthesis` (VAT return and checks, `/api/accounting/synthesis`), later `fec`. The account plan
      (`accountPlan.js`, platform accounts) maps a role to an account number and is shared by the exporters.
    - **No exporter recomputes a price or a VAT**; an exporter only formats, sums cents and maps roles.
    - Legacy rows without per-line contributions are read through **one** legacy read-model adapter
      (`legacyBucketSplit`), which keeps today's `computeBucketTtcsFromContribs` / `grossRatio` derivation in a
      single place and emits the same tagged amounts, so old months export byte-identically.
    > **Delivered by PR B** (commit `refactor(accounting)`, 0 output diff): `utils/accounting/accountingOutput.js` builds the
    > entries and `journalEntries` assembles the month's stream from the read models (`accountingModel.js` keeps the SQL and
    > the settings); the refund entries are `utils/pricing/refunds/journal.js`; `legacyBucketSplit.js` holds the legacy
    > derivation (the stored contributions, the tourist-tax routing, the gross-up of a platform stay, the booked split of a
    > bucket); `exporters/csvJournal.js`, `salesJson.js` and `synthesis.js` format, sum cents and map roles through the
    > plugin's account plan, and the CSV file is built by `csvJournal.export` (latin-1, same name and bytes). The plugin
    > keeps its routes, account plan, settings, platform accounts and `controller.js`, and reaches the core through six SDK
    > modules (`accountingOutput`, `legacyBucketSplit`, `refundJournal`, `csvJournal`, `salesJson`, `synthesisExporter`).
    > `accounting-output-replay` pins the CSV bytes, the sales JSON and the synthesis of every month of the golden database;
    > `accounting-legacy-bucket-split` and `pricing-refunds-journal` cover the units without the plugin.
    > **Delivered by PR C** (C34, `standalone-visit-journal`): the standalone documents of the core are an `AccountingOutput` read model (kind `standalone`): `utils/accounting/standaloneDocuments.js` turns a document's
    > payments and allocations into one sale per payment day (the part allocated to its lines on the books, caisse interne and offered lines out, the VAT of a (class, rate) group cut cumulatively so the pieces add up to the whole), `utils/standaloneSales.js`
    > lists them beside the plugins' (so the card batch counts them too), and `journalLines` writes `revenue:<vatClass>` / `vat:<rate>` lines (`revenue:drinks` on the accountant's `drinksRevenueAccount`, none invented).
    > **Delivered by PR C** (C15, `accounting-neutral-journal-lines`): `utils/accounting/journalLines.js` decides every amount of an entry once and
    > returns its neutral role lines `{ role, side, amountCents, vatRate?, vatCents?, account? }` (roles `customer`, `revenue:<class>`, `vat:<rate>`,
    > `touristTax`, `commission`, `commissionVat`, `penalty`; `account` only when the entry itself pins one). The CSV journal maps those lines to its
    > accounts and columns and no longer computes a split or a residue; `addSaleLegs` (and so `closeStayBooks`) reads the roles, not the CSV ventilation.
    > Every month of the golden database stays byte-identical (`accounting-output-replay`). _(Merge of #1067, 2026-11-17:_ master's Mollie journal
    > (specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 28-31) is a `direction: 'mollie'` entry of the same stream: `journalLines` books it as
    > `mollieDebit` / `customer` or `mollieClearing` on the accounts and journal code the accounting-export plugin's Mollie settings put on the entry
    > (`mollieAccounts`), the CSV writes it outside the sales plan's renaming, the sales JSON names its direction `mollie`; the rows and the sales JSON's
    > `mollie` aid are master's, the replay's 48 `sales/*` hashes were re-captured for that key only.) **Delivered by PR C** (C43): on a stay booked once 4.2.0 is installed,
    > `utils/accounting/receiptLineCut.js` cuts every receipt of `saleEntries` (deposit, balance, complement, installment, end-of-stay complement, note, a settlement's share):
    > its revenue (TTC less its tourist tax, in cents) is allocated to the families its stored split names (contribs, paid split, stored money — the per-receipt line
    > allocation the ledger already freezes), inside a family to the VAT classes of the stay's sale lines (`saleLinesOf`, the sale detail through the SDK's `extraSale`),
    > and `vatOf` cuts the receipt once per (class, rate) group; `fraction` is folded (1), so no residue reaches the last credit. The refund mirror (`bookedSplitsOf`) reads
    > the same cut. Not a per-receipt reading of `payment_allocations`: on the prod copy 65 of their 104 rows are stay-level (no line), so a line split read from them would
    > be partial. _Owner, 2026-11-15:_ « Brancher quand même », then « il faut éviter de toucher les anciens séjours ou les séjours déjà réservés. Mais si c'est pour une correction d'erreur je suis d'accord pour le faire ». Reading: the sale-line readers serve the stays booked once 4.2.0 is installed (`reservations.readsSaleLines`, `utils/saleLinesReaders.js`: 0 on every stay the migration finds, 1 on a stay, an iCal import or a devis the application creates, carried between a devis and its reservation); a stay booked before keeps today's figures for its whole life — its next links, its receipts, its declared months. A rounding or presentation difference on such a stay is not an error and is not corrected.
    > Proof `accounting-receipt-line-cut`; `accounting-output-replay` and the golden `csv/*` unchanged (their stays are booked before).
    > _Amended 2026-11-15 (end review R2-5):_ a receipt is cut over the lines **sold by its payment day** (`soldAt` of the line, local day,
    > against the receipt's `paidDate`; a line with no `soldAt` — sold before PR B — always counts): a line sold after a receipt never re-cuts it, so a
    > declared month never moves. Proof `accounting-receipt-cut-sold-by-payment-day`; the sale detail lines carry `soldAt`.
    > _Amended 2026-11-16 (stabilisation loop t1, B-4):_ and over those lines **as they were when the money was taken** — rule 99. A paid line
    > removed or offered after the receipt no longer re-cuts it.

64. **Today's accounting reads, and where each moves.**

    | Reader today | What it reads / recomputes | Moves to | PR | Proof |
    |---|---|---|---|---|
    | `plugins/accounting-export/accountingModel.js` (`buildEntry`, `buildInstallmentEntry`, `buildEndOfStayEntry`, `buildMidStayNoteEntry`, `buildRefundEntry`, `buildPenaltyEntry`, `buildCompensationEntry`, `buildArrivalAdjustmentEntries`, `buildSettlementDiscountEntry`) | stored row money; **recomputes** VAT (`bucketFromTtc` l. 1567), bucket TTCs (`computeBucketTtcsFromContribs` l. 1462, `computeTaxTtcForKind` l. 1422, `grossRatio` l. 1053-1116) | `AccountingOutput.journalEntries` over the read models; VAT via the VAT component; legacy derivation in `legacyBucketSplit` | B (commit 2) | CSV of every month 2025-2028 and the golden `csv/*` keys byte-identical |
    | `plugins/accounting-export/accountingExport.js` (`entryToRows`, `rowsAtDefaults`, `bookedBucketSplit`, `entryVentilation`, own `round2`) | entries → CSV rows, ventilation residue on the last line | `csvJournal` exporter (formatting only) | B (commit 2) | same CSV hashes |
    | `plugins/accounting-export/synthesis.js` (own `cents`/`euros`/`roundHalfAway`) | VAT return, checks, collections from entries | `synthesis` exporter over the same entries; helpers from `money.js` | B (commit 2) | golden `finance/*` and synthesis hashes |
    | `utils/standaloneSales.js` hook ← `hourly-resources/bookingsModel.standaloneSales` | hourly bookings' journal rows (own `vatOf`) | read model for `AccountingOutput`; VAT via the VAT component | A (VAT), B (read model) | hourly booking rows byte-identical |
    | `models/financeModel.js` (`htAmount` l. 188; engine replays l. 291, 1185, 1286) | finance pages; **recomputes** HT | `htAmount` → VAT component (A); replays become the `stayQuote` pipeline (A, automatically) | A | golden `finance/*` |
    | `models/touristTaxReportModel.js` (engine replay l. 71) | tourist-tax report | TOURIST TAX component directly | B | golden `tourist-tax/*` |
    | `models/financeModel.js` l. 1266 (`accommodationAmount`: the tourist-tax extraction `totalPrice / (1 + vatPercentageAccommodation / 100)`) | the accommodation net of VAT, for the tourist-tax finance view | VAT component, with the tourist-tax report | B | golden `tourist-tax/*`, `finance/*` |
    | `utils/paymentLinkItems.js` `buildVatItems` | **recomputes** HT per Qonto item | VAT component output | A | golden `link/*` (34 baskets) |
    | `plugins/online-payment/reconciliation/expectedReceipts.js` | the core ledger (`buildLedger`), own `cents`/`round2` | unchanged reader; helpers from `money.js` | C | reconciliation tests |
    | `utils/cancellationRequalification.js`, refund lines (`reservation_refund_lines.vatRate`) | credit note lines, VAT rate stored at creation and re-rated with the stay's period (rule 77) | entries from the read models; the stored rate is the input of the re-rating, as today | B (commit 2) | golden `cancel/*` |
    _(Delivered by PR A: the rows marked A — the hourly bookings' VAT through the VAT component, `financeModel.htAmount`
    through it, the engine replays being the `stayQuote` pipeline through COMPOSE, and `paymentLinkItems.buildVatItems`
    calling the VAT component's integer-cent helpers. The copies that still wait are listed, with their PR, in the `vat`
    allow-list of rule 66.)_
    > **Delivered by PR B** (commit `refactor(accounting)`): the rows of `accountingModel.js`, `accountingExport.js`,
    > `synthesis.js`, the hourly sales read (`standaloneSalesByMonth`, a read model of the journal) and the refund entries.
    > **Delivered by PR B** (commit `refactor(tourist-tax)`): the tourist-tax report and `financeModel.js` l. 1266 (accommodation
    > net of VAT, through `vat.netFirst`), `devisPdf` ×2. **Delivered by PR C** (C13): `invoiceIssuer` reads the VAT component's `netFirstCents` / `ttcFromNetCents` (the issuer's float arithmetic moved into `vat/` unchanged, Q-C8: no issued document moves; the integer-exact `lineTotalCents` agrees on 10 % and 20 % and is the listed class C-E9 at other rates, not taken), and the `vat` allow-list is empty (`expectedReceipts` was PLATFORM PAYMENT's, C12). Test: `invoice-issuer-vat-one-cut`.
65. **No duplication: every formula exists once.** (owner: « toujours des petits composants simples et
    testables, sans dupliquer aucune logique ni ligne de code ».) A formula, a rate resolution, a rounding
    helper, a date comparison or a price grid has exactly one home; every other place calls it. The refonte
    removes:

    | Duplicate today | Copies | Single home | PR |
    |---|---|---|---|
    | VAT split TTC → HT/VAT | engine per family, `accountingModel.bucketFromTtc`, `financeModel.htAmount`, `paymentLinkItems.buildVatItems`, `hourly bookingPricing.vatOf` | VAT component | A |
    | VAT net copies found by the PR A review (listed in the `vat` guard, rule 66) | `accountingExport` ×2 and `accountingModel` ×5 (net first or HT forms), `devisPdf` ×2, `financeModel` l. 1266, `touristTax.vatDivisor`; and, by the lead's decision (no Qonto change in A), `invoiceIssuer.ttcOf` ×2 | VAT component | B (all but `invoiceIssuer`: C, with its integer-exact `lineTotalCents`) |
    | Money helpers (`round2`, `roundMoney`, `cents`, `euros`, `roundHalfAway`) | ~20 files | `money.js` | A (engine), C (others, where the replay proves them identical) |
    | Hourly grid and evening supplement | `priceSessions`, `bookingPricing.priceBookingLines`, `scheduler.slotsForStay`, `schedulingModel.supplementOf`, `scheduler.orderSupplement` | `hourly` family | B |
    | "Has the stay started" / date comparisons | 16 call sites (rule 45, three of them in the intakes) | STAY CLOCK | B, C |
    | Accounting / collection recomputations | `computeBucketTtcsFromContribs`, `computeTaxTtcForKind`, `grossRatio`, `complementPaidSplit.contribSplit`, `installmentPaidSplit` pro rata, `arrivalPaymentDetail.billableLines`, `paymentsController.resolveAmountCents` (devis replay), `resolveInstallmentComponents` (tax share) | read models + VAT + SETTLEMENT; legacy derivation once in `legacyBucketSplit` | B |
    | "Offered" | engine `applyOfferedToLine`, SAS `offeredExtras`/`cleaningOffered`/`bathLinenOffered`, booking `offeredMinutes` | Articles head | B |
    | Extras arithmetic outside the engine | `sasOptionSale`, `getBathLinenOfferForReservation`, `resolveSasArrivalItems`, `sellable.optionFreeUnits` | families via the head | B, C |
    | Persons ceiling | `resolveServedPersons`, `midStayOrderCommit.personsShortfall` | `per_person*` families' `validate` | C |
    | Property price-override lookup | `reservationsModel` ×2, `bookingsModel` | `CatalogueProvider` | A (`reservationsModel` ×2); B (`bookingsModel`: plugin booking pricing is reworked with the HOURLY TARIFF, rule 24, and needs a new SDK core service) |
    | Platform gross/net | engine pin, `grossFromNet`, `platformPriceCheck` | PLATFORM PRICE | A |
    | Platform commission and payout | `utils/platformCommission.computePlatformCommission`, inline copy in `controllers/platformPenaltiesController.js` (`gross − payout − tax − acompteCommission`), `acompteNetOf` there and `platformAcompteNet` in `reconciliation/expectedReceipts.js`, `grossOf` there and in `reconciliation/ficheWriter.js`, engine `clampCommission` / `platformNetReceivedAmount`, `reservationSettlement.platformCommission` | PLATFORM PAYMENT (rule 70) | A (engine, `computePlatformCommission`), B (penalties, cancellation, settlement), C (reconciliation helpers) |
    | Largest-remainder allocation | `cancelReservation` (l. 155-162), DISCOUNTS (rule 40), VAT (rule 62) | `money.allocateCents` (signed weights) | A |
    | Deferral of a complement | `isComplementDeferred`, `complementBuckets`, column read | SETTLEMENT | B |
    > **Delivered by PR B** (commit `refactor(accounting)`): the seven accounting-export net-first copies (five in the entry
    > builders, two in the CSV writer) call the VAT component (`netFirst`, `splitTtc`) and leave the `vat` allow-list; the
    > exporters of `utils/accounting/exporters/` are inside the scope of the `exporters` guard. Commit `refactor(tourist-tax)`
    > removes `devisPdf` ×2, `financeModel` l. 1266 and `touristTax.vatDivisor` the same way: the `vat` allow-list holds the two
    > `invoiceIssuer` lines (PR C) and nothing else, and the `families` guard takes `utils/pricing/touristTax.js` as a second
    > home (the tax's person × night arithmetic). PR A removed the VAT copies listed above and the platform gross pin copy.
    > **Delivered by PR B** (pass 4b; class E4b; `hourly-booking-vat-one-cut`): the hourly bookings cut their VAT with `vat.splitTtc` (the VAT is the
    > rounded share, the net what is left); the two cuts are identical at 2.1, 5.5, 8.5 and 10 %, and at 20 % the net moves by a cent on the tie
    > amounts (scope `resourceBookings`, a listed diff). **Kept apart, by the byte-identity of the books:** the accounting output, `legacyBucketSplit`,
    > the refund journal, `touristTax` and the devis PDF keep `vat.netFirst`. Their platform-commission entries are VAT 20 %, and merging the
    > cuts would move the commission VAT of the CSV months by a cent (golden `csv/2027-09`): a figure outside every listed class, so it waits for
    > the owner's call (open question). The TOTALS `vatByRate` / `breakdown` readers: `saleDetail` reads the VAT component's per-rate rows (rule 31).
    > _2026-11-15 (C43), owner reading under rule 61:_ the commission of a stay booked once 4.2.0 is installed is cut « VAT first » (`receiptLineCut`); the golden month
    > `csv/2027-09` is a stay booked before, and its cent is rounding, not an error: it keeps « net first » and does not move. The open question is closed that way.
    > **Delivered by PR C** (mock M1, approved 2026-11-12; class C-E8 approved 2026-11-13): the fiche prints one line per rate with its base and the devis PDF a « Récapitulatif TVA » table (`docs/rapports/2026-11-12-m1-tva-par-taux.html`).
66. **Guards against re-introduction** (`server/src/tests/no-duplicate-formulas.unit.test.js`, static, part of
    the server suite):
    - VAT: no `/(100 + `, `* rate /`, `/ (1 + … / 100)`, `1 + rate / 100`, `rate / (rate + 100)`, `/ 1.055`-style divisor or
      `x − x / (1 + t)` expression, no `/ (( 100 + rate) / 100)` nesting, no `* 10 / 11` or `* 20 / 120` cut and no `/ 1.10`
      or `/ 1.20` divisor (a trailing zero is the same rate) outside `utils/pricing/vat/`;
    - money: no function definition of `round2`, `roundMoney`, `roundCents`, `toCents`, `fromCents`, `cents`, `euros`,
      `roundHalfAway`, and no inline `Math.round(… * 100) / 100` (or `1e2`), no number rounded back with `Number(…toFixed(2))`, `parseFloat(…toFixed(2))` or
      `+….toFixed(2)`, outside `money.js` (a `toFixed(2)` string shown to a reader is display formatting and is not a hit);
    - dates: the rule-45 single-source test (no phase or collection decision by date comparison outside
      `stayClock*`);
    - hourly: `priceRange(` / band arithmetic only inside the `hourly` family;
    - families: `getTypeMultiplier` and per-type arithmetic (`persons × nights`, and `adults`/`guests` × `nights` under any
      prefix or suffix) only inside `articles/families/`;
    - exporters: no import of `vat/`, `articles/`, the pipeline or the `utils/pricing` barrel from an exporter (they read
      entries only);
    - platform payment: the payout, acompte-net, gross-fallback, rent-less-net-rent, payout-with-penalty and commission-total
      forms of rule 70 outside `platformPayment.js`;
    - settings: no unit reads a property row (`pricing-settings-wiring`, rule 50): neither `property.x` nor a destructuring of
      the row (`const { x } = property`, `= ctx.property`); only `compose.js` carries the row, for the quote's `property` key.
    Each guard has an allow-list file that must stay empty at the end of PR C; entries are allowed while a copy
    waits for its PR. A generic copy-paste detector (e.g. `jscpd`) is not added: it would be a new dependency
    and the targeted guards cover the formulas that matter (Q14).
    _(Delivered by PR A: the vat, platform-payment, refunds, money, dates, hourly, families and exporters guards, declared in
    `tests/helpers/formulaGuards.js` (patterns as shapes, each with a probe line) and judged in `no-duplicate-formulas`
    against `fixtures/no-duplicate-formulas/*.json`. The comparison is a multiset: a second identical line in a listed file
    fails, and a listed copy that is gone fails. Each entry names the file, the exact line, its count, the PR that removes
    it and why it waits; the lists are regenerated from the tree by `tests/helpers/regenerateFormulaAllowLists.js`.
    Today: vat 13 lines (B 11, C 2), platform-payment 13 (B 7, C 6), refunds 43 lines in 40 entries (B 17, C 26), money 172 (C), dates 31 (B 15,
    C 16; `stay-clock-single-source` holds the list to rule 45's table), hourly 3 (B) and families 23 lines in 21 entries (B) wait for the Articles
    head to serve every seller, exporters 0. Each guard is proved on synthetic sources with planted copies
    (`formula-guards-mutants`), and the import graph, the head-only rule and the property-read guard likewise.)_
67. **Read models are the only inputs of outputs.** `saleDetail`, `AccountingOutput`, the finance pages, the
    tourist-tax report and the payment-link baskets read stored lines, stored VAT output and settlements; a
    replay of the pricing pipeline is allowed only where today's code replays the engine (finance projections
    of unsold periods), and it calls the same `stayQuote` pipeline, never a copy.
    > **Delivered by PR B** (passes 3-5): `saleDetail`, the refund postes (`postesLeft`) and the allocations read stored lines and settlements, the SAS departure section reads `saleDetail`.
    > **Delivered by PR C** (C43, on the stays booked once 4.2.0 is installed): the finance pages (rule 31: the HT; the earnings stay the buckets net of the ledger) and the payment-link baskets (rule 91) read the sale detail; a stay booked before reads its stored columns, by the owner's reading of 2026-11-15 under rule 31.


### 3.M Price non-regression gate and delivery pipeline (owner, 2026-11-11)

68. **Price non-regression gate — mandatory in PR A, PR B and PR C.** A golden-master test proves that no
    price moved on the current reservations.
    - **Fixture.** Every reservation and devis of an anonymised copy of production (the 2026-11-11 snapshot
      holds 71: 62 reservations, 9 devis), **frozen before PR A**. Per stay it holds the inputs (the rows the
      engine reads) and the figures the current code computes: nights, every extra line, discounts, tourist
      tax, VAT per rate, total, deposit / solde / installment schedule, paid, balance, and the cancellation
      indemnity where relevant.
    - **Anonymisation.** Only an allow-list of columns is copied: ids, dates, times, counts, amounts, flags,
      property, platform, prices, tariff rules, catalogue rows, installments, payments, refunds, VAT periods,
      non-secret settings. Nothing from `clients`, `reservation_history`, `email_*`, `guest_email_sends`, no
      free-text note, no name, e-mail, phone or address; secrets are never read. A test fails if any string in
      the fixture contains `@`, a phone-like sequence, or a column outside the allow-list.
    - **Where.** `server/src/tests/fixtures/price-gate/inputs.json` (the anonymised table rows) and
      `expected.json` (the figures), committed. The copy itself (`shadows/prod-2026-11-11/gf-snap.db`) never
      enters the repository.
    - **Units, each with its own test:** `scripts/price-gate/anonymise.js` (copy-by-allow-list, pure over
      rows), `scripts/price-gate/figuresOf.js` (the figure set of one stay from a quote and the stored row,
      pure), `scripts/price-gate/buildFixture.mjs` (CLI: opens a copy, runs both, writes the two files),
      `server/src/tests/helpers/priceGateCompare.js` (cent-exact comparison, returns every difference, applies
      the allowlist), and the gate itself `server/src/tests/price-gate.unit.test.js` (loads `inputs.json` into
      an in-memory database migrated by `database.js`, freezes the clock at the capture date, recomputes every
      stay through the new components, compares to `expected.json`).
    - **Delivered by PR A:** the figures are written exactly as the code returned them (no cent rounding; `Object.is`
      comparison, so `-0` and `NaN` are judged), at **four instants per stay** derived from its own row — the capture day,
      the minute before and the minute of its arrival at 15:00 Paris, the noon after its departure — so a date-dependent
      figure is judged. The fixture holds the 71 production stays, 29 synthetic stays (a refund case or a money path the
      snapshot has no example of), the resource bookings and the property grids; it was recaptured once on the tag with
      the strengthened gate (`price-gate-baseline`, `88e0aad7`).
    - **Any difference fails.** No tolerance, no wildcard, no rounding slack.
    - **The loader never branches on the kind of set.** A production capture and the synthetic stays go through the same
      `loadInputs`, which runs the migrations a real boot runs; a figure they move is recorded in the allowlist, never
      hidden by patching the loaded rows. Pinned by `server/src/tests/price-gate-loader.unit.test.js` (each set loaded in
      a fresh database, as it is and dressed as a capture: same tables), added 2026-11-27 after the D20 figures of
      synthetic booking #4 were hidden that way.
    - **The only exception: a versioned allowlist** `server/src/tests/fixtures/price-gate/allowlist.json`.
      Each entry: `{ reservationId, field, old, corrected, reason, rule, defect, approvedBy, approvedAt }`, for a
      stay known to be wrong today (e.g. review e M5: arrival detail not net of a card order). An entry matches
      one field of one stay with exactly the old and corrected values; anything else still fails. The owner
      reviews the allowlist diff before each PR merges; a PR that adds entries lists them in its body.
    - **Regeneration.** The fixture is captured once, on the last `inte/plugins` commit before PR A (tagged
      `price-gate-baseline`), with `node scripts/price-gate/buildFixture.mjs <copy.db> --out
      server/src/tests/fixtures/price-gate/`. It is never regenerated by code from PR A, B or C (that would bless
      their changes). Refreshing it on a newer prod copy means running the builder on a worktree of
      `price-gate-baseline`, and is done only at the owner's request.
    - Relation to rule 34: the prod replay stays the wide local proof (every export, every month, on the
      latest copy); the price gate is the committed, CI-run proof that travels with every PR.
69. **Delivery pipeline.**
    - Opus writes the specs, Sonnet implements, Opus reviews.
    - _(Amended 2026-11-12, owner: no per-PR Opus review for B and C. The review below is held ONCE, after PR B, PR C and the outside-booking mini SAS are implemented.)_
    - **A review is integral, in one pass.** The reviewer covers its whole perimeter and the neighbouring
      features. It proves the numbered checklist of owner decisions (rules of this spec and the amended rules
      of the specs it touches) line by line, each marked PROVEN or NOT PROVEN with its evidence (test name,
      replay hash, command output, screenshot). It keeps searching after the first defect and returns the
      complete list at once.
    - Then **one grouped fix** covering the whole list, then **one targeted verification pass** on the fixed
      items and their neighbours. No open-ended fix/review loop.
    - Each PR's body carries the price-gate result (rule 68), the replay result (rule 34) and the allowlist
      entries it adds.
    - **Stabilisation after the three PRs land** _(owner, 2026-11-11)_, run like the `inte/plugins` audit
      loop:
      - **One round** = one integral Opus audit over every pricing domain: nights, extras (head, families,
        instances), discounts, tourist tax, VAT, totals and schedule, payments and settlement, cancellation,
        external sale, J-7 guest app, accounting output, platform payment (rule 70), automatic platform intakes
        (rule 71), and the price gate of rule 68. Then **one grouped
        Sonnet fix** for the whole findings list, then **one Opus verification** of the fixes and their
        neighbours.
      - **Repeat while any defect remains, whatever its severity; stop at the first round with zero
        findings.**
      - Each round publishes a findings table (id, domain, severity, rule, evidence, status) and separates
        **old defects** (present before the refonte) from **regressions caused by our own fixes**. The table
        also gives the round-over-round count, so convergence is visible.
      - **How the rounds shrink quickly.** Every reviewer receives the numbered checklist of owner decisions
        (the rules of this spec and the amended rules of the specs it touches) and the invariant register
        (rules 2, 8, 12, 17, 21, 33-36, 45, 61-62, 65-68: money conserved, nights never re-priced by a sale,
        one home per formula, VAT once per group, the price gate at 0 unlisted diff…; validated by the owner
        2026-11-11, and it **grows round by round** with each new owner decision and each fix, rules 70-71
        joining it now). It covers its whole
        domain and the neighbouring features, proves every checklist line PROVEN or NOT PROVEN with evidence,
        keeps searching after the first defect, and **is not allowed to stop early**: a round ends when the
        checklist is exhausted, not when a first defect is found.
    > **Sans test** — delivery process (who writes, who reviews): proven by the review checklists of the PR, not by code.

### 3.N Platform payment and platform intakes (code check, 2026-11-11)

70. **PLATFORM PAYMENT — one home for what a platform pays out.** _(Code check 2026-11-11.)_ The engine does
    **not** compute a commission from a rate: the commission is a stored figure, entered by the operator or
    an intake, then clamped per instalment. The formulas found in the code, and their home in the refonte:

    | Formula | Where today | Home |
    |---|---|---|
    | Commission from the statement: `max(0, gross − payout − withheld tourist tax − acompte commission)` | `utils/platformCommission.js` `computePlatformCommission` (SDK `reservations.platformCommission`, used by booking-intake, airbnb-intake, the reconciliation `ficheWriter`) **and** an inline copy in `controllers/platformPenaltiesController.js` (~l. 98) | PLATFORM PAYMENT `commissionOf` |
    | Commission on the rent only (Gîtes de France): `rent − net rent`; the gross rent from the net via the centrale's euro rounding | `plugins/gites-de-france-intake/intakeService.js` `paymentPatch`, `rentFromNet.rentCandidates` | PLATFORM PAYMENT `commissionOf` with basis `rentOnly` (Q15); `rentCandidates` stays in the plugin (it is the centrale's rule), calling `money` helpers |
    | Each commission clamped to its instalment; total commission; net received = pre-arrival amount − commissions | engine `clampCommission`, `totalPlatformCommission`, `platformNetReceivedAmount` (`pricing.js` l. 2854-2873) | PLATFORM PAYMENT `clampCommissions`, `netReceived` |
    | Acompte already paid out net of its commission | `reconciliation/expectedReceipts.platformAcompteNet`, `platformPenaltiesController.acompteNetOf` | PLATFORM PAYMENT `acompteNet` |
    | Gross fallback (`platformGrossAmount` or deposit + balance) | `platformPenaltiesController.grossOf`, `reconciliation/ficheWriter` (~l. 80) | PLATFORM PAYMENT `grossOf` |
    | Payout including a penalty | `ficheWriter` (~l. 79), `platformPenaltiesController` (~l. 96) | PLATFORM PAYMENT `payoutWithPenalty` |
    | Still to receive, net of unpaid commissions and penalty | `utils/reservationSettlement.js` `remainingToPay` / `platformCommission` / `platformPenalty` | SETTLEMENT, reading PLATFORM PAYMENT `netDue` |
    | Gross (back-solved accommodation) vs net (commission) mode; gross for display from a net and a rate | engine pin (l. 2323-2340), `grossFromNet` | PLATFORM PRICE (rule 17), unchanged |
    | Withheld vs remitted tourist tax | `pricing.isPlatformCollectingTouristTax`, `isTouristTaxRemittedByOwner`, SDK `platformWithholdsTouristTax` (their conjunction) | TOURIST TAX (rule 3) `collector` output: `platformWithholds` |
    | Extra guests inside the gross | `splitExtraGuestCount`, the pin's `extraGuestInBrutSurcharge` | EXTRA GUESTS `inBrut` → PLATFORM PRICE |
    | Withheld commissions on a cancellation | `utils/cancelReservation.withheldCommissionsOf` (l. 165), `cancellationRequalification.withCommissions` (l. 196) | PLATFORM PAYMENT `withheldOnCancellation`; the spread over buckets uses `money.allocateCents` |
    | A platform stay's own buckets cannot be paid by a direct link | `utils/platformStayRefusal.js` (used by `paymentRequestService`) | SETTLEMENT `linkAllowed(bucket, channel)`: stay buckets of a platform stay → `PLATFORM_RESERVATION`, unchanged; **extra-sale lines are not stay buckets** and get their own link (rule 29) |
    | The solde of a stay with a withheld tax stays payable (`platformTouristTaxAmount` carried into the engine input) | `utils/reservationEngineInput.js`, spec `platform-tourist-tax-out-of-the-commission.md` rule 25 | the loader's `StayRepository.stay` input, read by PLATFORM PRICE and SCHEDULE |

    - **Contract:** `utils/pricing/platformPayment.js` — in **euros** in PR A (the engine's arithmetic; cents come with Q9):
      `commissionOf({basis, gross, payout, withheldTax, acompteCommission, rent?, netRent?}) → euros|null`,
      `clampCommissions({channel, solde, acompte, installmentPlan, preArrivalAmount, balanceAmount, depositAmount}) →
      {solde, acompte, total}`, `netReceived({preArrivalAmount, totalPlatformCommission}) → euros|null`,
      `acompteNet(row) → euros`, `grossOf(row) → euros`, `payoutWithPenalty({payout, penalty}) → euros`,
      `withheldOnCancellation(row) → {acompte, solde}`; the helpers are NaN-safe, like the copies they replace. Pure; a step of the `stayQuote` pipeline after
      SCHEDULE. SETTLEMENT, the reconciliation, the penalties controller, the cancellation and the SDK
      `reservations.platformCommission` all call it.
    - **Price gate:** the figures of rule 68 gain, for each platform stay (Booking 13, Gîtes de France 16,
      Airbnb 8, Lodgify 10, Abracadaroom 4, Abritel 3, Greengo 2 in the snapshot): commission (acompte and
      solde), net received, payout, withheld tax, penalty and the cancellation withheld commissions.
    - **PRs:** A (the module, the engine's clamp and net received, `computePlatformCommission` re-exported
      from it, 0 diff); B (penalties controller, `remainingToPay`, cancellation, `platformStayRefusal` as
      `linkAllowed`); C (reconciliation helpers). Rule 66 gains a guard: no `gross - payout` /
      `depositAmount - acompteCommission` expression outside `platformPayment.js` (delivered, with the other forms of the
      table: rule 66).
    > **Delivered by PR B** (pass 3): the unit gains `statementRemainder`, `statementPayout`, `bankReceived`, `totalCommission`,
    > `netOfCommission`; the penalties controller, the stored summary, the payment mark's gross fallback and `remainingToPay` call
    > it, SETTLEMENT's `linkAllowed` judges `platformStayRefusal` (which only reads the rows), and the Airbnb intake's payment block
    > takes its commission from the core (SDK `reservations.platformCommission`; airbnb-intake 1.1.11). The tourist-tax `collector`
    > asks the channel (`saleChannel` / `isNamedChannel`) instead of comparing the platform to `'direct'` by hand; an unmatched
    > platform keeps the legacy default (collects, does not remit), so no figure moves (Q-B18; `platform-payment-wiring`,
    > `tourist-tax-collector-by-id`). PLATFORM PAYMENT now ranks between SCHEDULE and REFUNDS in the import graph.
    > **Delivered by PR C** (C12): the reconciliation reads `acompteNet` / `grossOf` / `payoutWithPenalty` (online-payment 1.9.1 through `coreModule('platformPayment')`), the ledger's commission detail `netOfCommission`, and the Gîtes de France intake the rent-only commission through `reservations.platformCommission({ basis: 'rentOnly', rent, netRent })` (gites-de-france-intake 1.4.13); the `platform-payment` allow-list is empty. `grossOf` rounds the sum of deposit and balance and ignores a non-numeric platform gross, where the old inline copy kept the float sum: the two agree to the cent on every stored figure. `pricingNoticesOf` keeps judging unclamped commissions (a cosmetic warning, accepted). Test: `platform-payment-reconciliation-wiring`.
71. **Automatic platform intakes keep working, behind one versioned port.** _(Code check 2026-11-11.)_
    - **What exists.**
      - **booking-intake** (SDK `^2.15.0`), **airbnb-intake** and **gites-de-france-intake** (`^2.21.0`) write
        only through the SDK. They use: `reservations.getByIdWithDetails`; `reservations.updateBody(id)` (the
        stored PUT body); `reservations.update(id, patch, { label, client, reuseByEmail })` (the fiche's own
        save, `applyReservationUpdate`, client created in the same transaction); `reservations.suggestBeds`;
        `reservations.platformCommission`; `reservations.platformWithholdsTouristTax`.
      - The fields they set: `platform`, `reservationNumber`, `adults/children/teens/babies`, beds,
        `checkInTime`, `platformGrossAmount`, `platformTouristTaxAmount`, `platformPayoutAmount`,
        `platformCommissionAmount`, `notes`, and line arrays `options` / `customOptions` /
        `offeredOptionIds`, where **`inComplement: 0` means "paid to the platform"** (GdF supplements,
        Airbnb cleaning fee).
      - Each refuses a started stay by its own `startDate <= today()` (rule 45 rows added).
      - **iCal intake** (core, `models/propertyIcalModel.js` `syncSource`) inserts placeholder stays by SQL
        and prices their default option lines through `calculateReservationQuote` (`priceOptionLinesById`).
      - **google-vacation-rentals** is a read-only price feed calling `calculateReservationQuote` through
        `coreModule('pricing')`.
      - **The platform-booking-intake skill** fills the fiche through the UI, so it uses the fiche save.
      - The SDK was at 2.26.0 at the code check; PR A takes it to 2.27.0 (`ctx.articleFamily`, `plugins-phase-1-sdk.md` rule 50).
    - **Compatibility guarantee.** Every SDK function above keeps its name, arguments, return shape and
      semantics. `calculateReservationQuote` keeps its 137-key output (rule 4). The fiche save keeps
      accepting today's patch: an adapter maps a line's `inComplement` on a platform stay at intake to
      `collectAt = 'platform'` (0) or `'arrival'` (1), the same derivation as `legacyCollectAt` (§5). No
      plugin is forced to change; no SDK major bump.
    - **The new port (additive, SDK 2.30.0).** `PlatformBookingIntake`: `reservations.fromPlatform(payload,
      { label, client, reuseByEmail })`, with `payload = { platform, reservationNumber, stay: { propertyId,
      startDate, endDate, checkInTime? }, party: { adults, children, teens, babies }, beds?, money: { gross,
      payout, withheldTax, commission?, basis? }, includedLines: [{ articleRef | description, quantity,
      amount }], complementLines?: [...], notes? }`. It runs the `stayQuote` pipeline. Included lines are
      `collectAt = 'platform'`; the commission comes from PLATFORM PAYMENT when it is absent. It refuses a
      started stay through STAY CLOCK `arrivalDayReached` (`PAST_RESERVATION`, the same message). The old
      `reservations.update` path for an intake patch is implemented on this port internally (adapter), so
      both entries run the same code. The three intake plugins may move to it in PR C, with no behaviour
      change. `coreModuleHistory.json` records 2.30.0 (2.27.0 is `ctx.articleFamily`, PR A).
      > **Delivered by PR B** (pass 5; `platform-intake-port`): `reservations.fromPlatform(reservationId, intake, { label, client, reuseByEmail })` takes the port's payload as
      > `toPlatformIntake` shapes it (platform, number, stay, party, beds, money, notes, `lines` with the `collectAt` of each, `includedLines`, `complementLines`, `rest`) for the stay the
      > iCal import already created (a new stay is never created by an intake): `reservations.update` is `toPlatformIntake` then `fromPlatform`, both run the one save. After it, the lines
      > the intake wrote that carry no moment are declared (`source = 'intake'`, `collectAt` / `collectAtDefault` = `platform` or `arrival` from the routing flag, `soldAt`), on a platform
      > channel only. website-booking 1.8.15 prices a fixed insurance through the head. **Delivered by PR C** (C11): the started-stay refusal reads STAY CLOCK `dayReached` (the port's `isIntakeOnStartedStay`, and the three intake services through `coreModule('stayClock')`, SDK 2.31.0; booking-intake 1.3.16, gites-de-france-intake 1.4.13). **Decided** (Q-C13, 2026-11-12): the intake plugins do not move to the port — they stay on `reservations.update`.
    - **Tests.**
      - Each intake plugin's existing suites stay green, unchanged, at every PR.
      - `platform-intake-port.unit.test.js` (contract and adapter).
      - **Intake replay**, `platform-intake-replay.unit.test.js`. What is replayed (2026-11-11, PR A review): the stored
        parsed intakes of the snapshot that were applied — 3 (two Booking intakes of one stay, one Airbnb), the others
        being refused or unapplied and so not replayed — anonymised by rule 68's `anonymise.js` into
        `fixtures/price-gate/intakes.json`; Gîtes de France has no stored intake, so its 2 parser fixtures; and 4 crafted
        intakes on 4 distinct stays. Each is replayed on its fixture platform stay: plan → patch → save. The stored row,
        lines and figures must equal the baseline capture — **0 diff**.
      - The price gate covers the resulting platform stays (rule 70).
    - **PRs:** A (adapter behind `reservations.update` and the intake replay at 0 diff); B (`fromPlatform` port,
      SDK 2.30.0, iCal default-option pricing through the Articles head); C (intake date checks through STAY
      CLOCK, optional plugin migration to `fromPlatform`).

### 3.O Refunds (owner, 2026-11-11)

72. **REFUNDS — the only component that computes a refund.** _(Owner, 2026-11-11: « c'est uniquement ce
    composant qui fera le calcul de remboursement ».)_ Refund arithmetic is spread today over about 38 files
    (`utils/refunds.js`, `overpayment.js`, `cancellationRequalification.js`, `cancelReservation`,
    `cancellationKeptForEmail`, `refundUntickGuard`, `paymentSettlementService.refundRefusal`, the finance SQL,
    the accounting export, the guest-app basket, the link poller); the map is in `docs/rapports/2026-11-11-refunds-map.md`.
    - **Home:** `utils/pricing/refunds/` in owner component 4 (Encaissement), beside SETTLEMENT and PLATFORM
      PAYMENT. Pure, `today` injected, money through `money.js`, VAT through the VAT component (refund lines are
      `TaggedAmount`s with `source.kind = 'refund'`), withheld commissions through PLATFORM PAYMENT. Loader
      `models/refundInputModel.js` builds one `RefundContext` per stay through the `PaymentLedger` port. No pricing
      unit imports REFUNDS (rule 2); SETTLEMENT re-exports its `refundsOwed`.
    - **Units, one test file each:** `register.js` (`classify`, `totals({scope})`, `order`), `collected.js`
      (`collectedByLine`), `refundable.js` (`budget`, `refundable`), `judge.js` (`judge`, `deletionRefusal`,
      `takeBackRefusal`), `overpayment.js` (`overpayment`, `introducedBy`), `owed.js` (`owedOnLinkPayment`,
      `owedOnBasket`, `owedOnLineLowered`), `cancellation.js` (`requalify`, `keptAfterLaterRefunds`); the journal
      entries of a refund are an `AccountingOutput` adapter (PR B, rule 63). `owedOnLineLowered` (rule 23) and the
      per-line trop-perçu of `overpayment` are one formula.
    - **PR A (0 diff):** every pure refund function moves verbatim; old paths re-export; each moved file keeps
      its own `round2` and its own tie rule (`capInOrder`, `spreadCents`, `absorb` are three different
      allocations, kept as named strategies) until the replay proves a merge (rule 38, PR C); the dead exports
      `splitHtVat`, `refundedTouristTax`, `refundsTotal` are removed; the price gate (rule 68) gains per stay the
      refundable lines, the collected TTC, the stored and live trop-perçu, the cancellation figures and the
      refund journal rows, plus synthetic stays from the refund test fixtures (the snapshot holds one refund).
    - **PR B** (decisions Q16, resolved 2026-11-12, §9; each change below is in the expected-diff list):
      - collected-by-line reads `payment_allocations` (rule 74), not a stored `settledCents`: a line's settled amount is
        the Σ of its allocations, computed in one place;
      - the trop-perçu is Σ allocations − line totals for **every** stay, legacy included (O-7 b), the legacy stays
        through backfilled allocations (stay-level through `legacyBucketSplit` where no per-line truth exists); only a
        free line of origin `overpayment` lowers it (O-6); rule 76;
      - refund obligations (O-2, O-5, O-10), rule 75;
      - `card` as a means with `providerRefundRef`, no Qonto refund API (O-3);
      - a refund line points at the precise sale line (`lineRef`, O-4), the legacy `lineKey` kept;
      - refund VAT is re-rated with the stay's period, as the code does today (O-8 a, rule 77): no change;
      - cancellation figures and nettings stored (O-9, rule 78);
      - one take-back guard, explicit finance scopes, the DB simplification of the map's §4.
    - Rule 66 gains a guard: no refund cap / trop-perçu / requalification arithmetic outside `refunds/`.
    - **Delivered by PR A (pass 5):** `register.js`, `collected.js`, `refundable.js`, `judge.js` (with the take-back
      refusal, the projected split injected by the caller), `overpayment.js` and `cancellation.js` hold every pure
      refund function of `refunds.js`, `overpayment.js`, `cancellationRequalification.js`, `cancelReservation` and
      `cancellationKeptForEmail`, verbatim, each keeping its own `round2` and its own tie rule (none is replaced by
      `money.allocateCents`); the old paths re-export; `splitHtVat`, `refundedTouristTax` and `refundsTotal` are removed;
      REFUNDS import `../storedLines` (the four stored-line parsers, moved there from SETTLEMENT), never `settlement` or
      the `midStayExtras` shim, print through `money.frenchEuros`, and require no ledger lazily; the
      import graph forbids a pricing unit to import `refunds/`; the refunds guard of rule 66 ships with its
      allow-list (`fixtures/no-duplicate-formulas/refunds.json`, 43 copies in 40 entries, each with the PR that removes it).
    > **Delivered by PR B** (pass 3): `models/refundInputModel.js` builds the context through the ports (`PaymentLedger.allocations` /
    > `receipts`, `StayRepository.stay` / `storedStayPrice`); `register.js` gains `classify`, `classifyLine`, `totals(refunds, {scope})`
    > (`given`, `journal`, `turnover`, `commune`: one declared filter each, `scopeSql` the same predicate for the finance SQL, which now
    > reads it), `order`; `judge.js` gains `judge` (`today` required) and `takeBackRefusal`, the one guard that merges the un-tick and
    > the correction of a split payment (judged on the amount collected before and after, in cents: a gesture that lowered nothing is
    > never refused); `overpayment.js` is the one formula of rule 76; `owed.js` holds `owedOnBasket`, `owedOnLinkPayment`,
    > `owedOnDuplicate`, `owedOnLineLowered` (rule 75); `card` is a means with `providerRefundRef` (O-3, no refund API is called); a
    > refund writes its `refund` / `refundDeleted` history entry; the deletion refusal reads `refund_nettings` (rule 78).
    > **Delivered by PR B** (pass 4): `collected.collectedByLine` takes `lineAllocations` (the payment rows that name a line, and the refs of
    > the two stay lines): when every payment row of the stay names a line, each line collected what its rows say (books or caisse interne side);
    > a stay with a stay-level payment row (a bucket with no per-line truth, a settlement) keeps the stored-money reading. 0 figure moved on the gate. The contract names
    > are `refundable.budget` / `refundable` (formerly `cancelledRefundBudget` / `buildRefundableLines`, still exported by the legacy
    > `utils/refunds` path under their old names), `judge.deletionRefusal` (formerly `refundDeletionRefusal`), and SETTLEMENT's face
    > `utils/reservationSettlement` re-exports `refundsOwed` (REFUNDS' `owed`).
    > **Delivered by PR B** (pass 4b): the poste split of the trop-perçu reads no audit log. `postesLeftOf` (pure, `refunds/overpayment.js`) and
    > `postesLeft` (`models/refundInputModel.js`) take each line against what the payments naming it collected (schedule scope; the complement
    > through its frozen split and its allocations), the contribs of removed paid lines and the tourist tax on its stay line. A stay whose
    > payments name no line has its excess on the accommodation (class O-7 where a legacy history used to explain it). `droppedSince`,
    > `droppedSinceCollection` and `touristTaxCollectedInComplement` are removed.
    > **Delivered by PR C** (C14): SCHEDULE's `overCollectedTtc` / `complementCollectedExcess` are computed by SETTLEMENT's `scheduleExcess` (`settlement.js`; the 137 keys are unchanged;
    > no pricing unit imports REFUNDS, SCHEDULE included — pass 3 removed the one edge pass 2 had allowed). The finance SQL (`financeModel`, `financeDashboardModel`) and `refundsModel` sum the register through
    > `register.refundsTotalSql` / `refundLinesTotalSql` / `indemnityOfRefundSql` / `stayRefundLinesSumSql`; `refundsController` asks `judge.overpaymentRefusal` and
    > `refundable.capCashToLines`; `cancelReservation` reads `cancellation.cancellationFigures`; the payment poll and the notifier build the double-payment
    > effect and the owed amounts through `owed.js` (`doublePaymentEffect`, `duplicatePayment`, `fullOverDeposit`, `duplicateOnSolde`, `flagRefundOwed`, `owedOnLinkPayment`).
    > The `refunds` allow-list is empty since C39 (`fixtures/no-duplicate-formulas/refunds.json` = `[]`); `midStayOrderCommit`'s three sites went with the file (C30, 2026-11-13); the document's owed and unheld amounts joined `owedOnDocument` (loop t1 B-7, B-8). Tests: `pricing-refunds-schedule-excess`, `refunds-poller-owed`.
    > _(The price gate's refund figures and the synthetic refund stays were delivered by PR A: `price-gate-synthetic`.)_

### 3.P Delivery cadence of PR A (owner, 2026-11-11)

73. **Replay cadence in PR A** (owner, 2026-11-11): each commit runs the price gate (rule 68), the golden test and the move proof (`scripts/price-gate/move-proof.mjs`); the full prod replay of rule 34 and the full suites run at three checkpoints (after money/platform payment/nights/extra guests/tourist tax; after articles/VAT/discounts/totals; after schedule/settlement/stayQuote/intake adapter/refunds). A failing checkpoint is bisected over its commits. This amends rule 35's "every commit" for the full replay only.
    - **The move proof.** `move-proof.mjs [base]` reads `git diff base..HEAD` (default `HEAD~1`): every line a server or client source file loses must reappear, byte for byte but for its indentation, among the added lines of the diff (same file or another); blank lines, imports and export lists are the only glue. It prints the unmatched lines and exits 1. A move that renames or rewrites a line therefore fails; tests, fixtures and docs are not read. In practice (PR A review) the proof is **read, not only run**: every unmatched line is classified as rewiring or glue, and the added lines are printed beside it, commit by commit; the full replays run at the checkpoints. Pure logic in `scripts/price-gate/moveProof.js`, covered by `price-gate-move-proof.unit.test.js`.
    - **One shared recompute.** `scripts/price-gate/recompute.js` loads the fixture into a freshly migrated database, recomputes every stay and replays the intakes; the capture (`buildFixture.mjs`) and the tests call the same functions, so both sides run the same steps. The capture day is stored in the fixture (`meta.capturedAt`), never written in a test file.

### 3.Q Sale documents and payment allocations (owner, 2026-11-11)

74. **Sale documents, frozen lines, payment allocations — the client links them all.** _(Owner, 2026-11-11: « ce
    remboursement doit se baser sur une liste d'articles associés avec des prix adossés à un client ; c'est
    exactement la même chose pour une réservation de logement ; tout est mémorisé au moment de l'achat et on peut
    rattacher un paiement à plusieurs articles » — pattern used where it is judicious.)_ _(Widened by rule 125, 2026-11-28: every quote of a stored stay keeps its sold lines, not only the sale pipelines.)_
    - **Sale document** = a reservation or a standalone sale (rule 53), each belonging to one client. The client
      is linked at document level, not per line (a platform stay's payer is the platform; client merges and
      anonymisation touch one column).
    - **Lines with prices frozen at purchase.** Every amount is a line of its document, stored with its total at
      the moment of sale: the accommodation is a line « Hébergement » (nights, extra guests; the tourist tax its
      own line) re-priced only by an operator stay edit (dates, party, property), which is journaled as an
      amendment; extras are the lines of rules 12-13. No reader re-prices a stored line.
    - **The article list is stored in the database, self-contained.** Each line row keeps the snapshot of what
      was sold: `articleRef`, `family`, `label`, `quantity`, `unitPrice`, `totalCents`, `discountCents`,
      `vatClass`, `vatRate`, `components` (e.g. base / evening / free), `allowanceUsed`, `soldAt`, `source`.
      A later catalogue or tariff change never alters a stored line; display, refunds, accounting and the SAS
      read the row, never the live catalogue.
    - **Payment allocations.** A table `payment_allocations (paymentRef, documentRef, lineRef, amountCents,
      kind: 'payment'|'refund', at)` links each payment to the lines it covers, many to many (a line paid in
      several instalments, a payment covering several lines). A line's `settledCents` (rule 21) is Σ of its
      allocations, **computed, never stored** (Q16 call Q-B6b: one source); a refund (rule 72) is a negative
      allocation (`kind = 'refund'`) on named lines and names the payment it gives back. The refund lines carry **no**
      `paymentRef` column: the allocation is the single place that names the payment. Trop-perçu = Σ allocations −
      line totals, computed once by REFUNDS. Each allocation carries a `books` flag (Q-B4): the interior cash
      (« caisse interne ») moves money that is not in the books, and the finance scopes of D8 / D10 read the flag.
      A legacy refund with no derivable payment is stored with `paymentRef` NULL (Q-B5). A requalification avoir and
      a geste / reste write no allocation: they move no money (Q-B6).
    - **Standalone sales** (amends rule 53, owner 2026-11-11): an anonymous sale goes to one shared client
      « Passage »; when a name or e-mail is typed, the sale attaches to the matching client fiche or creates one.
    - **PR:** none in A (0 diff). PR B: the accommodation and tax lines, `payment_allocations`, backfill from
      stored contribs / splits / receipts (amounts untouched, rule 36; legacy rows without per-line truth get one
      stay-level allocation through `legacyBucketSplit`), REFUNDS and SETTLEMENT reading allocations. PR C: the
      standalone sale on the « Passage » client.
    > **Delivered by PR B** (commit `feat(db)` stay-level allocations): the backfill of the buckets, notes and installments without
    > per-line truth (`pricing-allocations-backfill` checks Σ allocations = the paid bucket on every stay of the price-gate fixture).
    > **Delivered by PR B** (commit `feat(db)` live allocations): every path that moves money rebuilds the stay's rows in its own
    > transaction (`utils/paymentAllocationsSync.js`, the function the backfill runs, reconciled by key so a row keeps its id and
    > its `origin`), and the refund model writes the PR B columns of a refund with its negative rows. A trigger-fed table
    > (`payment_allocations_dirty`) marks any stay a statement changed behind the hooks and the reader flushes it first, so a missed
    > path is late, never wrong (`pricing-allocations-live`). A bucket lowered after it was paid keeps the contribs it captured as
    > its allocation: they are what the guest paid (rule 34).
    > **Delivered by PR B** (passes 1-5): the live writers, the trigger net, the refund rows, and the line-named rows of a sale paid at once (`extra-sale-payment-now`).
    > **Delivered by PR C** (C33): the standalone sale on the « Passage » client (`clients.isPassage`, seeded once; an exact e-mail match attaches, « Enregistrer comme client » creates),
    > its frozen lines (`standalone_sale_lines`) and its allocations (documentRef `standalone:<id>`, lineRef `line:standalone_sale_lines:<id>`, `books = 0` for the caisse interne);
    > SETTLEMENT's `settleDocument` / `allocateDocumentPayment` and REFUNDS' `owedOnDocument` take a document (`utils/pricing/settlement.js`, `refunds/owed.js`).

### 3.R Rules added 2026-11-12 (PR B, owner decisions Q16)

75. **Refund obligations — money that must leave, kept in one register** _(owner O-2, O-5, O-10, Q16)_. A table
    `refund_obligations (id, reservationId, origin, paymentLinkId, lineRef, amountCents, reason, createdAt,
    status, settledAt, settledBy, noteCents)` holds every refund owed and not yet paid out. `origin` is one of `basket`,
    `duplicatePayment`, `withdrawnLink`, `lineLowered`, `orderConflict`, `neverBooked`; `status` is `open`,
    `settled` or `cancelled`. The register holds money that **left** (or must leave) only: nothing in it is a
    sale (conflict C-1). The ledger's « À rembourser » rows are its open rows and offer a close action; the link
    poller (`settleBasket`, `recordRefundOwed`), the withdrawn-link settlement and the lowering of a paid line
    (rule 23) write it. Money received for a stay that was never booked (O-5) is an obligation opened then
    settled, with no journal entry; `settledBy` is `provider` when the payment provider refunded it, else
    `refund:<id>` (Q-B22). The legacy `basketJson.refundOwed` becomes an open row, a link with
    `cancelReason = 'refunded'` a settled row (`provider`). The `orderConflict` origin is written by the J-7
    code (PR C).
    The close action is `PATCH /api/reservations/:id/refund-obligations/:oid` `{ status: 'settled' | 'cancelled' }` (409 on a row
    already closed, 404 on another stay's); a basket row also clears its link's `refundOwed` flag, and the stay's history says so.
    A `lineLowered` row never closes there: 409 `OBLIGATION_REFUND_ONLY` (rule 120, loop t9 D9-2).
    The ledger gives the open rows a « Marquer remboursé » action (the server words the row, the client renders it); a
    `lineLowered` row has none of its own, the « Trop-perçu » row being its face.
    > **Delivered by PR B** (pass 3, UI): `FinanceSection` renders the server's `closeObligation` action (confirm, `PATCH`, re-read; Vitest `FinanceSection.obligation`), `RefundDialog` offers « Carte » with the provider reference (`RefundDialog.card-means`); checked in headless Chromium at 390 and 1280 px (no horizontal scroll, 44 px button, row gone after closing).
    > **Delivered by PR B** (pass 3): `refund_obligations` written by `settleBasket`, `recordRefundOwed`,
    > `settleWithdrawnPayment` (opened then settled, `neverBooked` for a devis), the confirmed lowering of a paid line; the close
    > action and its ledger rows (`refund-obligations`, `pricing-refunds-owed`).
    > _Reading of 2026-11-16 (loop t2 B2-5, owner O-6):_ a stay's `lineLowered` rows are settled by a refund opened on the trop-perçu only. A refund made on a
    > line — the lowered one (a discounted paid line) or the accommodation — does not lower the trop-perçu (O-6), so the row rightly stays open at the
    > trop-perçu: the register and the trop-perçu never disagree. Measured: a paid 40 € line offered, then 40 € refunded on the accommodation, trop-perçu 40 €
    > and row 40 € before and after; a paid line discounted 10 €, then 10 € refunded on that line, 10 € and 10 €. Test `refund-on-lowered-line-o6`.
    > On a sale document the rows follow what is owed after every change (outside-booking-sas rule 53).
    > _Reading of 2026-11-16 (loop t3 B3-1, B3-2):_ on a sale document, money on no line is one more bucket of rule 74: a link surplus row is bounded by it
    > and closed by a refund allocation (« remboursé ») or a kept allocation (« rien à rembourser », the tip), so every cent received is on a line, on no
    > line, given back or kept — never two of them (outside-booking-sas rule 55).
76. **One trop-perçu formula for every stay** _(owner O-6, O-7 b, Q16)_. The trop-perçu is the Σ of the stay's
    allocations (rule 74) minus its line totals, for every stay: legacy stays read allocations backfilled from the
    stored contribs, splits and settlements, stay-level through `legacyBucketSplit` where no per-line truth exists
    (owner choice, **not** the recommended adapter: every legacy figure that moves is listed in
    `allowlist.json` for the owner's review, rule 68). Only a free refund line of origin `overpayment` lowers it;
    a gesture line does not (O-6, conflict C-5; 0 production rows). A platform stay keeps the refunds rule 38 (no
    trop-perçu), its allocations following the D25 pool and the amount received (Q-B3). The stored and the live
    figure are one function of REFUNDS.
    The stay's total is its stored price (`finalPrice` + tourist tax, the sum of its lines); what the end-of-stay complement
    collected for the departure's own sales (SAS-owned detail lines) is no part of it, the paid complement the operator adjusted is left
    out of both sides, and the live figure of a posted fiche is the stored one plus the drift between the engine's price of the stored
    stay and of the posted fiche (never below a total of nothing). A bucket lowered after it was paid keeps the contribs it captured as
    its allocation, so the excess survives the save that lowered it.
    > **Delivered by PR B** (pass 3): `overpayment(ctx, { basis })`, loaded by `refundInputModel`, read by the 409 `OVERPAID`, the live
    > quote and the fiche (`refunds-trop-percu-every-stay`, `refund-input-model`, `pricing-refunds-overpayment`). Listed diffs: the
    > live figure of a stay whose engine price drifted since the sale no longer counts the drift (O-7), a free line without origin
    > `overpayment` no longer lowers it (O-6).
77. **A refund line is re-rated with the stay's period** _(owner O-8 a, final 2026-11-12, Q16)_. Refund lines
    store the `vatRate` of their creation, and a VAT regime switch or its undo re-rates them with the stay's
    period, exactly as the code does today (`vatRegimeSwitchModel`, `vat-optional-mode.md` rule 16, unchanged). The
    owner first chose a frozen rate, then reversed it on 2026-11-12 after seeing the residue it leaves on the
    4457 account: no code change, no figure moves. This amends `reservation-refunds.md` rule 14, the comment of
    `schema.sql` and the wording « frozen rate kept as stored data » of rule 64 (all « frozen » → « re-rated
    with the period »).
    > **Delivered by PR B** (pass 5): `vat-regime-switch` and `vat-regime-undo-scheduled` cite this rule (§3 rule 77) in their header; the three wordings are delivered, no code changes.
78. **Cancellation figures are stored** _(owner O-9, Q16)_. `reservations.cancellationKeptCents` and
    `cancellationIndemnityCents` hold the figures of the cancellation, read by the notice (`storedKeptOf`) instead
    of being derived from the history. A table `refund_nettings (avoirId, refundId)` records which refunds a
    requalification avoir netted, written once at the cancellation and read by the deletion refusal;
    `cancellation_compensations.refundId` names the refund a compensation paired with. Backfills read the
    stored history and amounts only (rule 36).
    > **Delivered by PR B** (pass 3): `cancelReservation` stores the two figures, writes the nettings and pairs the compensation in
    > its own transaction; `storedKeptOf` and the deletion refusal read them (`cancellation-stored-figures`).
79. **Line identity** _(owner O-4, Q16 call Q-B1, as built 2026-11-12)_. Every line row of the three line tables
    (`reservation_options`, `reservation_resources`, `reservation_custom_options`) has a stable `lineId`, numbered from a
    sequence that never gives a number twice (a deleted line's number is not reused), and a line is addressed as
    `lineRef = line:<table>:<lineId>`. A fiche save keeps it: it stays a DELETE + INSERT in the engine's order, but each
    line sold again is written with the `lineId` and every column the writer does not know (the sale columns of rule 74,
    the SAS marker), read from the row it replaces: by article for a catalogue line, by text for a custom line.
    **Why not a rebuilt table with an `id` primary key and an upsert** (the Q-B1 call): that `id` is the row's rowid, so
    rows would come back in creation order, and the ~115 readers that select lines without sorting (e-mails, the stored
    split, the SAS payloads) would stop returning them in the engine's order after an article is added. The intake replay
    showed it (a line moved from third to fourth); a separate `lineId` keeps the physical order, adds a column instead of
    rebuilding two tables, and leaves the primary key `(reservationId, optionId)` in place, so a rolled-back release runs
    unchanged (self-update rule 31) and its rows are numbered by the trigger. Rule 13 (a second line of the same article)
    will have to drop that key: a trade-off for the commit that writes it, reported then. A refund line's `lineRef` is
    backfilled where its legacy `lineKey` matches exactly one current line, NULL otherwise; `lineKey` stays.
    Tests: `booking-lines-identity` (the save keeps the number and every column, writes what the old one wrote, in the same
    order), `pricing-lines-migration` (the numbering, the sequence, the previous release's writers).
    > **Delivered by PR C** (pass 3g): a custom line the save posts back names the row it was read from (`customOptionId`) and takes THAT row's identity first,
    > its text only when it names none — before, removing the first of two lines of one text gave the second the removed one's `lineId` and sale columns.
    > Proof `extra-sale-custom-and-remove`.
    > _Reading of 2026-11-17 (loop t13 S13-1)_: « that row's identity first » holds **whatever the line's new text**. A renamed unpaid free
    > line written by a priced save (its amount changed, another line changed, `restatePricing`) matched its row only when the label was
    > unchanged: it lost its `lineId`, moment and sale date, and a discounted line its discount (the total grew by it with nothing asked).
    > `insertCustomOptions` now reserves every row a posted `customOptionId` names before any text match, and the engine reads a renamed
    > line's facts (discount, moment, sale date) under its new text (`storedCustomLines.renamedCustomLineFacts`, on the save and on its
    > preview). So a swap of two labels keeps each line on its row with its own discount, a line renamed onto the label of a line the same
    > save removes keeps its own row (only the removed line's money leaves), and a new line under the old label is a line of its own. The
    > `STALE_FICHE` check guarantees the posted ids are the ones the fiche read; a paid line still cannot be renamed (rule 123). Test
    > `custom-line-rename-identity`.
    > _Reading 2026-11-18 (loop t17 D17-1):_ the writer has no text comparison of its own. `matchStoredCustomLines` runs once over the posted
    > lines — the list every judge of the save reads (paid judgment, facts, numbering, routing, contribs) — and `insertCustomOptions` takes the
    > row it chose: the save hands it the priced lines each naming its posted line's row (`pricedCustomLinesNamingRows`, paired through the
    > engine's own rule `isPricedCustomLine`: a blank or 0 € line is dropped from the quote), and every other caller (`replaceCustomOptions`:
    > devis, conversion copy) goes through the same matcher. The SAS marker (rule 33) rides the row it was stored on (`sasOriginCustomLabels`
    > carries the row id), never a label. Before: the judges read a line by its key (case and spacing aside) and the writer by its exact text,
    > so a line posted without its id whose label changed only by case (« Bois » → « bois ») was the same line for the checks and a new row
    > for the writer — lineId 1 → 2, a 2 € discount lost while the stay's figures still counted it, 409 `LINE_PAID` once a note paid it, and on
    > an admin-unlocked fiche the SAS marker lost. Test `free-line-writer-identity` (2 labels × 2 moments × plain / discounted / paid by a note ×
    > every case and spacing variant the judges' key accepts, the SAS marker and the pairing).
    > _Reading 2026-11-18 (loop t17 verify, O-V17-1):_ a posted free line the engine does not price — a blank label or less than a cent — is
    > no line for ANY judge: `matchStoredCustomLines` gives it no row, even with its row id, so the row it carried is removed and its facts are
    > read by nobody. ONE predicate says what a priced free line is, `pricing/storedLines.isPricedCustomLine`, read by the engine, the
    > numbering, the matcher (hence the facts judge, the routing, the contribs, the paid judgment and the writer) and the devis write. Before
    > (raw API only, 0 such row in prod): a line posted at 0 € with its id plus a new line of the same label kept the removed row's 2 €
    > discount in the price (323) while the writer stored the new line without it. A line without id nor `newLine` of that text still finds
    > the row by its text (reservation-save-keeps-pricing rule 19). Test `free-line-writer-identity` (+5: 4 unpriced shapes and the control,
    > preview = save = the stored lines).
80. **Delivery cadence of PR B** _(rule 73 applied to PR B)_. Each commit runs the fast check: the price gate, the
    intake replay, the golden test, the pricing and articles units, the settings provider, the duplication guards
    and the files of the commit, plus `scripts/check-spec-coverage.mjs`; the move proof for the move commits. Three
    checkpoints run the full server suite and the full prod replay (after the schema and accounting-output
    commits, after the behaviour commits, at head); the end-to-end suite runs once at head. The spec status flips
    to PR B in the last commit only, when no `> **Pending** — PR B` line remains.
    _(Amended 2026-11-12, owner: **no per-PR Opus review for B and C.** ONE end review, with the checklist of rule 69, runs after PR B, PR C and the outside-booking
    mini SAS are all implemented; the findings are fixed in one grouped fix and verified once.)_
    **Sans test** — a delivery process, not a behaviour: the proof is the commit history and the PR body.
81. **Price-gate allowlist scopes and the replay `--expect` file** _(Q-B7)_. An `allowlist.json` entry carries a
    `scope` (`stays` by default, then `synthetic`, `resourceBookings`, `propertyGrids`), so a listed difference
    is matched in the artefact family it belongs to and an empty list keeps its meaning. `scripts/pricing-replay.mjs
    --expect <file>` takes a list of artefact keys, each with a reason, and treats exactly those as the expected
    differences of a run. The write-path replay of D9 (refund create, refusal, requalification, un-tick, deletion,
    D25 pool, end-of-stay refunds) is captured **only** on a worktree of the tag `price-gate-baseline`
    (`scripts/price-gate/buildWriteReplay.mjs`, `fixtures/price-gate/writes.json`), never on the branch under test.
    A migration that adds a column changes the hash of every payload that spreads a whole row without moving a figure:
    `pricing-replay.mjs --out-values` / `--compare-values` judge the captured values, ignoring the keys the new code adds.
    A figure that no longer exists is approved with `removed: true` and `corrected: null`: such an entry matches an
    absent value only, never a figure that became `null` (`price-gate-compare`).
    Tests: `price-gate-scopes` (scopes, `--expect`), `price-gate-writes` (the seven write-path cases, to the leaf; a key the
    baseline body did not carry, such as a column added to a row the response spreads, is additive and not judged).
82. **A line the arrival never priced is no sale of the stay** _(owner, 2026-11-12)_. An automatic option (early check-in, late check-out,
    cot) is derived by the engine from the stay's own times, then stored as a line when the stay is saved (rules 12, 74). On a stored
    stay whose lines do not hold it (prod stay 14: created with no times, so priced with none, then only saved once it was locked; the
    12 other early-arrival stays store theirs), and on a catalogue line stored with no price and not offered (the « fresh » line of
    synthetic stay 13):
    - **the arrival baseline carries the line** (`baselineWithDerivedLines`, read by the `midStay` step): once the stay has started
      (rule 20) the line is not a sale made during the stay, so it never reaches the end-of-stay complement. The stay total is what it
      always was; stay 14 and synthetic stay 13 are at 0 difference;
    - **a stay not started** carries the line in its pre-arrival total at its price, except when the operator offered it (the offered
      path, rule 14);
    - **the next save stores the line**: a due automatic option the stay does not store is a pricing change on a stay whose lines the
      save writes (`reservation-save-keeps-pricing` rule 1), so `replaceOptions` writes it with its price;
    - **a stored fixed price is the sold one** (rule 74): the fixed automatic option is read from its stored `unitPrice`, a catalogue
      edit never reprices it. A proportional one is a function of the time and of the locked nights, both stored.
    Test: `pricing-auto-option-stored`.
    _Reading of 2026-11-16 (loop t7, S7-3; owner 2026-11-15, existing stays keep their figures):_ « the next save stores the line » is read on
    a stay booked once 4.2.0 is installed (`readsSaleLines = 1`) only. A stay booked before keeps its lines and its price on a save that moved
    nothing: the missing automatic option re-priced that save, and the re-price dropped a sold line its lodging no longer offers (rule 13 keeps
    those on the sale pipelines only) — stay 14 at J-3: « Ménage » 80 € replaced by « Arrivée anticipée » 50,50 €, 807,20 → 777,70 €, where
    master kept both. Every other open stay of the copy already stores its automatic options: nothing moves. Test
    `save-pre-420-stay-lines-kept`.
83. **A resource booking sold before the one hourly grid keeps its price** _(owner, 2026-11-12; class E4, rules 24, 37 and 74)_. The free hour
    of a booking is worth the day rate (rule 24) for a booking **created or re-priced by the operator** after this rule; a booking stored
    before it (`resource_bookings.freeHourAtDayRate` NULL, migration `resource_bookings_v5`) keeps the stored price and the breakdown it was
    sold with, its free hour still valued on the band it falls in (prod booking 4, an outside rental 21:00-22:00 with the offered hour,
    stays at 0 €):
    - **new booking**: priced on the one grid, `freeHourAtDayRate = 1`;
    - **the operator moves the slot or the party** (date, start, end, lodging, stay link, offered minutes — the fields of rule 36 of the
      booking spec) of a stored booking: it is priced on the one grid and flagged `1` for good;
    - **any other read or save** (the preview of an unmoved draft, the invoice's frozen breakdown, a save of the notes) uses the stored
      valuation, so the preview, the invoice and the stored total agree;
    - no backfill: nothing already sold is re-priced, no money moves.
    Test: `hourly-booking-free-hour`.

### 3.S Rules added 2026-11-12 (PR C, owner decisions Q-C1 to Q-C14)

84. **Delivery cadence of PR C** _(rule 80 applied to PR C; owner 2026-11-12)_. One PR C (Q-C12), delivered in passes: docs and schema (0 figure
    diff), 0-diff moves and guard entries, the core sale path and line identity, the guest app, the outside visit. Each commit runs the fast
    check (price gate, intake replay, VAT golden, `pricing-*`, `articles-*`, `no-duplicate-formulas`, `check-spec-coverage`); checkpoints run the
    full suites and the prod replay by value. **No per-PR review for B and C: ONE end review loop** (4.0.0 style) once B, C and the outside-visit
    SAS are implemented. Rule 69's reference to a per-PR review reads accordingly.
    > **Sans test** — process rule (delivery cadence); verified by the commit history, not by code.
85. **The second sale of an article is a second line, for real** _(owner Q-C1 a; completes rule 13)_. `reservation_options` and
    `reservation_resources` drop the article primary key `(reservationId, optionId|resourceId)`: `lineId` (rule 79) is the key and
    `(reservationId, optionId)` / `(reservationId, resourceId)` are non-unique indexes. The tables are rebuilt with the rows copied in
    **rowid order** (about 115 readers rely on the physical order; PR B proved it on the intake replay and the full replay). A session added to an
    already **paid** line becomes a NEW line (rule 13, Q-C7); on an unpaid line the evening component grows. The readers keyed by
    `optionId` move to line keys. **Rollback:** the previous release upserts with `ON CONFLICT(reservationId, optionId)` and would throw on
    the rebuilt tables; this is blocked by the schema floor of `self-update-and-releases.md` (its last rule), not by a shim.
    > **Delivered by PR C** (C1, schema): the rebuild of `reservation_options` / `reservation_resources` without the article key (`migrations/pricingSalesMigration.js`, `pricing_sales_true_lines_v1`), the schema floor `4.2.0` raised in the same transaction; proof `pricing-sales-migration` (rows, rowids and order identical, twice = 0) and `pricing-sales-migration-rollback`. The writers that append a second line and the readers keyed by `optionId`: delivered by slice d (below).
    > _Amended 2026-11-15 (end review R1-1, R1-2):_ the floor guards future installs only. The rebuild waits for the update's verification (a
    > boot whose update helper has not written `done` leaves it to the running process — the boot's own `done` of self-update rule 30b does not
    > count, end-review V-3), so the helper's automatic rollback lands on a database
    > 4.1.0 runs; the departure charge lines of rule 90.2 are guarded by a trigger the previous release's fiche save cannot pass; any other run of
    > an older release on a database 4.2.0 has served is unsupported (`self-update-and-releases.md` rule 57 lists what it would misread).
    **Line key scheme** _(lead, 2026-11-13; pass 3c)_. A line is named by `line:<table>:<lineId>` (`lineRef`, rule 79). The keys of the data that
    exist are never rewritten (rule 36): the stored `opt:<id>` / `res:<id>` / `custom:<label>` stay as they are and are read through **one
    resolver**, `utils/pricing/lineKeys.js`:
    - `lineKeyOf(line)` — the key the engine gives a priced line. **The first line of an article (the lowest `lineId`) keeps the legacy key**
      (`opt:<id>` / `res:<id>`), so every stored baseline, note, detail and allocation reads unchanged (0 output diff); every **later** line of the
      same article carries `lineId` and `lineKey = line:<table>:<lineId>`, and `extraLineKey(line)` returns that `lineKey` when the line has one.
      So a map keyed by line key never merges two sales of one article.
    - `resolveLineKey(rows, key)` — a `line:` key resolves to itself when the stay holds that line; a legacy `opt:<id>` / `res:<id>` resolves to the
      article's **first** line (`line:<table>:<lowest lineId>`); a legacy key whose article has no line resolves to `null` (documented, never
      guessed); `custom:` keys are not touched.
    - `articleKeyOf(key, rows)` — the reverse, for the readers that aggregate per article on purpose.
    - A request line (fiche body, intake, SAS) that carries no `lineId` addresses the article's first line, exactly as before; a stored line is
      always loaded with its `lineId` so its own snapshot (`unitPrice`, `offered`, contributions, occurrences, sessions) prices it.
    **Readers that aggregate per article on purpose (AGG — correct with N rows, never moved):** stock units (`stockModel`, `stockPeak`), the
    occupancy of a resource (`resourcesModel`, hourly `occupancyModel` / `schedulingModel` / `bookingsModel`: the sessions of every line), the
    breakfast preparation and served persons (`breakfastModel`: the **union** of the lines' occurrences), the linen quantity per bed-linen option,
    the existence tests of Google Calendar and Neat, the presence tests of the insurance and the baby-bed supplement, and every Σ over the lines
    (totals, finance, devis). Everything else keyed by `optionId` / `resourceId` — a writer that updates ONE row, a `Map(article → row)` — is a
    **line** reader and addresses its row by `lineId`; for a stay holding two rows of one article each writer touches exactly the intended row and
    each reader returns every row (proof `true-lines-duplicate-rows`).
    **Writers and readers moved (pass 3c).** *Engine and stored keys:* the extras step reads the snapshot of the line it prices (`lineId`) and the
    article's first line for a request that names none; `midStay`, `stayRepository` (`optionRows`, locked lines, `lineFacts`), `storedLineContribs`,
    `forceItemContribsCapture` (capture, stored split), `paymentAllocationsSync`, `refundInputModel`, `removedLineContribs`, `extraSalesModel.findLine`
    and the SAS-origin keys of `reservationsModel` key a row with `keyLines`; the refund buckets read the table of a key with `isResourceKey`; the
    client `arrivalLineKey.js` mirrors the key. *Single-row writers* address their row by `lineId` (or by `utils/lineRowTarget.js` when only the
    article is known: the first line, the SAS-written one for the arrival SAS): the breakfast hour, « offert » on the complement, the SAS upsell and
    sale update, the planning card and hourly session ticks (optional `lineId` in the body), the iCal reprice, the SAS « Planifier » write (the
    resource's first line takes the replaced set, a later line is emptied), and the fiche save (`CarriedLines`: each saved line takes the identity of a
    different stored line, never two the same `lineId`). *Readers that union or add up the lines of one article:* the breakfast card, the stored dates and
    typed counts (a value any line stores is not re-judged), the stored SAS units and persons, the sessions and hours of a resource.
    **Appending (slice d).** *The fiche PUT contract:* every posted catalogue or resource line may name its `lineId` (the stored body of a server caller —
    `toUpdateBody` — always does, with the line's own `offered`). A line that names a stored `lineId` updates THAT row and never merges with another line of
    the article, whatever the quantities or the prices; a posted line that names none is the article's first line (the first stored line no other posted line
    names) and the lines that name themselves are then its later ones, whatever their numbers (`keyLines`: the fiche form posts the first line unnamed and the
    later ones by number); a line the caller appends carries `newLine: true` and is a new row, numbered before it is priced (`nextLineId`) so its key is the one it keeps, with
    no column of any stored line (source, moment, contributions). A client that posts fewer lines deletes only the lines it dropped (a survivor keeps its own
    row even when the first of two is dropped). The same article may now repeat in `options` / `resources` when each repetition names a different line.
    *Sales:* `extraSale.sell` and `midStayOrderCommit` (`mergeOrderLines`) append a `newLine` for every unit, per-person and resource line (a per-person line
    carries its persons, a resource line its sessions); `priceOrder` keeps answering `byKey` per ARTICLE (`opt:<id>`, `res:<id>`: the amounts of the lines the
    order appended, added up) for the plugins, while the settled note of a paid order names the new line. **Exception:** a breakfast keeps merging into the
    stay's breakfast line (a morning named again is the same morning with a new hour, not a second sale). *« Offert »* is the line's own (`lowerLine` sets
    `offered` on the named line, the engine reads a line's `offered` when it names itself). *Free units* (rule 41): the allowance of an article — the free
    units of the lodging and the free minutes of an hourly resource — is counted ONCE per article: its lines are priced in order and each takes what the
    previous ones left (`createFreeUnitsLedger`: `remainingFreeUnitsFor`, `consumedLeftFor`, `remainingFreeMinutesFor`); the grant itself stays the tariff
    snapshot's. *Sessions (Q-C7):* a posted resource line that names a PAID stored line and brings sessions the line does not hold keeps its sessions and its
    hours, and the new sessions leave as a line the save appends (`utils/paidLineSessions.js`); on an unpaid line the sessions, the hours and the evening
    component grow with it. The SAS « Planifier » only places hours already sold, so it adds no line. *SAS « Offrir »:* a ref is `{ kind, id }` for the
    article's first line and `{ kind, id, lineId }` for a later one; the recap keys its lines `option:<id>` / `option:<id>:<lineId>` (client drafts parse both);
    a paid line lowered still goes through the fiche's own save (rule 23, O-10), per line. *Displays:* `saleDetail.groups` (`{ id, label, count, title,
    totalCents, refs }`) names the articles sold on several lines — « Bière locale — 3 × 6,50 € (2 lignes) » at one price, « 3 : 1 × 6,50 € + 2 × 7,00 € »
    otherwise, « N séances » for an hourly resource; the SAS departure section carries `groups` per block (`due` / `paid`); the e-mail contexts name an
    article once in their lists and group its complement lines (« 1 × 6,50 € + 2 × 7 € = 20,50 € »). Existing data (one row per article) is unchanged.
    *Supporting reads (slice d):* a line appended by a sale is billed (`offered: false`) whatever the article's other lines are; `getByIdWithDetails` flags each
    stored line `laterLine` (the article's first line is `false`); the quote of « Ajouter un produit » says in `lines[].note` what the stay already holds
    (« Déjà vendu sur ce séjour : 1 × 6,50 € + 2 × 7,00 €. Ces lignes gardent leur prix. »); each line of a group carries its `groupLabel` (« 2 × 7,00 € »,
    « 1 séance »), the server's words.
    *Screens (mock `docs/rapports/2026-11-13-m6-deuxieme-ligne.html`, owner « Toutes les recommandations »):* « Ventes du séjour » (`SaleDetailList`) shows an
    article sold on several lines under the server's title and total, each line below it with its source, its status and its moment menu; an offered line stays
    in its group with its catalogue amount struck through beside 0 €; the SAS departure section (`StaySalesSection`) groups per block, « À percevoir » and
    « Déjà payé »; « Ajouter un produit » says « Nouvelle ligne » and prints the server's note. On a phone the rows stack and the titles wrap (checked at 390 and
    1280 px). The fiche **form** edits an article's first line only: the later lines (`laterLine`) ride in `form.laterOptions` / `form.laterResources` as wire
    lines that name their `lineId` and their own `offered`, are sent back with every quote and save, never enter the offered set or the frozen unit prices,
    and are not rebuilt from the quote (`applyQuoteToForm` skips a line that carries a `lineKey`); « Résumé tarifaire » keys a later row by its line and offers
    no « Offert » switch on it (that is done from « Ventes du séjour »). The hourly planning card ticks a session on its own line (`lineId` sent).
    > **Delivered by PR C** (slice d): the appending writers and the readers above; proof `true-lines-append-extra-sale`, `true-lines-fiche-put`,
    > `true-lines-sas-offer-one-line`, `true-lines-hourly-paid-session`, `true-lines-free-units-ledger`, `true-lines-email-grouping`, `true-lines-sale-detail-groups`.
    > _Reading of 2026-11-16 (loop t9, B9-5):_ the routing a save carries back inside the mid-stay window (mid-stay-extras-on-locked-fiche
    > rule 8) is stored per LINE too: `reservationsModel.getStoredRouting` serves `optionLines` / `resourceLines` (`lineId` → `inComplement`)
    > and `pinStoredRouting` pins each body line by its own `lineId`; the per-article maps are only the fallback of a body line with no
    > `lineId`. Before, two lines of one article shared the last row's flag: the beer paid in the solde (`inComplement` 0) next to the same beer
    > sold before the arrival (arrival complement, 1) moved to the complement on the next in-stay sale or no-change save, the sale detail read
    > it « À l'arrivée » and the end-of-stay complement asked its 30 € again (asked 50 instead of 20). Test `sale-routing-per-line`.
86. **An outside sale's payment link targets the sale** _(owner Q-C2 / lead's call)_. `payment_links` and `email_log` are rebuilt with
    `reservationId` nullable and a `saleRef` column (migration `pricing_sales_v1`, rows copied verbatim): the link e-mail of an outside visit is
    logged in `email_log` like every other e-mail. A link row with a NULL `reservationId` must be invisible to the previous release's poller and
    mailer; a test runs the 4.0.x code on the migrated database.
    > **Delivered by PR C** (C1, schema): `payment_links` and `email_log` rebuilt (`pricing_sales_links_v1`, `pricing_sales_email_log_v1`), proven by `pricing-sales-migration` and `pricing-sales-migration-rollback`. **Delivered by PR C** (C35, `standalone-sale-payment-link`, `visit-payment-request-template`): `utils/standaloneSaleLinks.js` mints, reuses and withdraws the link of a document through the payment provider, writes `saleRef` on `payment_links` (the model reads and writes the column; `reservationId` stays NULL), settles a paid link through `applyPaidEffect` and sends the manual e-mail logged in `email_log` with `saleRef`; `payment-link-lifecycle.md` rule 68.
87. **The guest-app card order** _(owner Q-C3)_: its line appears only once paid; see rule 29 as amended and guest-app rules 35, 85. J-7 rules 68 and 94
    (refusals) are dropped (owner Q-C4); rule 104 of the guest app routes by the date **and** the check-in time (rule 20).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32; `guest-app-unpaid-card-order`, `guest-app-orders-from-j7`): the card order's line appears only once paid, J-7 rules 68 and 94 are dropped, rule 104 routes by the date and the check-in time.
88. **« Vente hors séjour » is a core button** _(owner Q-C9, Q-C11)_: it sits in Suivi financier and is present without the accounting-export
    plugin. The option / resource catalogue form gets three minimal fields: VAT class, external rate, « Vendable hors séjour ».
    > **Delivered by PR C** (C36, `catalogue-sellable-externally`): the server side of the three catalogue fields — `sellableExternally`, `vatClass` and `externalVatRate` (the one rate of the class, `vat_external_rates`) are validated
    > and written by the option and the resource controllers (`utils/externalArticleFields.js`; 422 `NEEDS_STAY`, 422 `EXTERNAL_RATE_REQUIRED`), `GET /api/standalone-sales/vat-rates` lists the class rates. **Delivered by PR C** (C38, mock M4): the icon « Vente hors séjour » in the Suivi financier bar and the card « Ventes hors séjour · aujourd'hui » open `StandaloneSaleDialog`
    > (a core component, present without the accounting-export plugin), and the option and resource editors carry the three fields in a « Vente hors séjour » section (`ExternalSaleFields`, with `GET /api/standalone-sales/vat-rates` for the class rate); tests `StandaloneSaleDialog.counter`,
    > `StandaloneSalesTodayCard.list`, `ExternalSaleFields.fields`, E2E `finance/standalone-sale.spec.js`.
89. **Technical calls of PR C** _(lead, 2026-11-12)_. Q-C5: named exact money variants in `money.js` (0 diff), class-C sites keep their exact
    rounding, French parsers go to a `parseFrench*` helper. Q-C6: the `inComplement` readers are retired in the pricing units and new code;
    legacy readers stay with a documented reason (the SDK patch contract, rule 71). Q-C8: the Qonto invoice keeps `netFirst` (no issued document
    moves). Q-C10: the SDK aliases `midStayOrderCommit` and `priceLineContributor` stay thin (D24, no SDK major). Q-C13: the intake plugins stay on
    `reservations.update`. Q-C14: `orderRef` is NULL when a line merges several orders (ambiguous); never invented (rule 36).
    > **Pending** — PR-later: the proof of each call by the end review (Q-C5 money variants, Q-C6 `inComplement` readers, Q-C10 SDK aliases, Q-C13 intake plugins, Q-C14 `orderRef`); nothing of the calls is left to build.
90. **The SAS's last write paths and the evening component — the order of work** _(pass 3g, 2026-11-13; completes rules 14, 24, 25)_.
    1. **The arrival SAS on lines.** `planArrivalSas(id, input)` becomes the commit run inside a rolled-back transaction, read through
       `saleDetail` and the stored complement: one computation by construction, not by discipline. Prerequisites: the commit writes its lines
       through the line API — the custom items as `custom` requests (`sell` / `removeLine` / an in-place amount change instead of
       `rewriteSasCustomItems`), the sold options as option requests carrying their card fields (`occurrences`, served persons, nights: fields
       `extraSale` requests do not carry yet) — and the arrival complement is the engine's (`performUpdate`), not `arrivalComplementAfter`'s
       arithmetic (an operator override is re-applied as today). On a collected complement (#1032) a re-run changes the SAS's line in place
       and sells only what exceeds the collected hold as a new line (rule 13), so `collectedHoldByKey` / `frozenRouting` / 409
       `END_OF_STAY_ALREADY_COLLECTED` keep their meaning; proof against `sas-collected-end-of-stay-growth` and `sas-reopen-collected-sale`.
       Figures: class C-E5 (reopened stays whose stored complement differs from the engine's).
    2. **The departure charges as lines.** Ménage, missing linen and extinguisher become custom lines of source `sas` at moment `departure`;
       `endOfStayComplementDetail` is derived from them for new writes, and a stored detail (every stay before) is read through ONE adapter
       (`endOfStayChargesOf(row)`) by the about twenty readers, so an exported month never moves (`accounting-output-replay` byte-identical).
    3. **The evening component** (rule 24, Q-C7). The session line — the resource's first line, where « Planifier » writes the sessions —
       stores `components` `[{ kind: 'base', hours, unitPrice, cents }, { kind: 'evening', cents }, { kind: 'free', minutes, cents }]`, total
       = their sum. While the line is unpaid and its bucket open, the SAS sets the evening component to the evening of the placed sessions
       (it grows and shrinks; the lock keeps the total at the next saves, the billed hours do not move). Once the line is paid or its bucket
       collected, what the placed sessions add is a NEW line of the resource (rule 13) holding only an evening component, collected at the
       arrival. **Guard:** a stay holding a stored `evening:<resourceId>` line (`sasLineKey = 'hourly-resources:evening:<id>'`) keeps that line
       for that resource on every re-run, and its session line gets no evening component: the evening is billed once in a replay. (Prod copy
       2026-11-11: no such line; three stays with placed sessions, one of them sold from an evening session.)
    **Order:** 1 before 3 — today the commit adds a plugin's item to `complementAmount` by arithmetic, so an amount carried by a line of the
    complement instead of an item would leave the complement short; 2 is independent of both.
    > _Pass 3g, measured for 1:_ on the SAS suites (756 tests) the stored complement the commit writes by arithmetic and the engine's complement of the same stored stay
    > differ in one suite only (`sas-arrival-plan`: fixtures whose stored complement and catalogue the engine does not reproduce, e.g. a ménage upsell 80 € the engine
    > prices at 0). Moving the complement to the engine is therefore a figure move on stays whose stored complement is not the engine's: it needs that class measured on
    > the prod copy and approved before the commit's write changes.
    > _Pass 3h, measured for 1 on a copy of the prod database (2026-11-11):_ the stored arrival complement equals the engine's complement of the
    > same stored stay (`quoteStoredReservation`, no price pinned) on 62 stays of 62 (45 not collected, 5 of them above 0 €): no stored figure moves.
    > **Delivered by PR C** (pass 3h, 1): the commit's write on a complement not yet collected is one function (`writeArrivalComplement`: the
    > gestes on the pre-existing lines, the SAS-origin rows replaced, then the engine's complement — `quoteStoredReservation` on the rows written,
    > before the operator's adjustment, which is re-applied); `planArrivalSas` runs that function inside a transaction it rolls back and reads
    > the stored row it leaves. The stay's shape (minimum / maximum nights, changeover, capacity) is not judged: a stay sold under a minimum it
    > no longer meets still checks in. A collected complement keeps its #1032 path (`collectedHoldByKey`, `frozenRouting`, 409
    > `END_OF_STAY_ALREADY_COLLECTED`) unchanged. A model built on a database the engine does not run on (unit fixtures with partial schemas)
    > keeps `arrivalComplementAfter`'s arithmetic. Proof: `sas-arrival-engine-complement`; `sas-arrival-plan` fixtures now register the
    > articles with their lodging and give it the tariff the stored tax and added guests come from (the engine prices only what a lodging offers).
    > _Reading of 2026-11-16 (loop t9, S9-1):_ « the engine's complement » never takes money out of the stay: a stored complement the engine
    > routes to the acompte or the solde (same sum, split otherwise — a solde made unpaid again) keeps that gap in the written figure (rule 122 a).
    > **Delivered by PR C** (pass 3h, 3): the hourly-resources step names every sold resource's evening (0 € included) as
    > `component: { kind: 'evening', resourceId }`. On a complement not yet collected, a session line routed to it (`inComplement = 1`), not
    > offered and not settled apart takes it: `components` `[base, evening, free]`, `totalPrice` their sum, set (never added) on every run,
    > kept by the fiche's next save (the lock reads the row); the recap shows the line without its evening and the evening as the plugin's
    > line. Otherwise the evening beyond what the session line already carries rides a line of its own collected at the arrival — still
    > the SAS's `evening:<id>` custom line, because the engine drops a resource line with no hours (`articles/index.js`, `priceMerged`),
    > so a zero-hour resource line would lose its amount at the next save; on a collected complement it goes through #1032's routing. The
    > guard holds: a stored `evening:<id>` line is kept and the session line gets no component. `eveningCredit` reads the line net of its
    > component. Proof: `sas-evening-component`, `hourly-evening-billed-once` (items now carry the component, 0 € included).
    > _Pass 3h, why 2 is still open:_ the departure charges are an input of the engine today — `reservationQuoteContext` reads the stored
    > detail (`sasDetailAmount`, `endOfStaySasAmount`) into the end-of-stay complement, and `moveFinalPriceBy` moves `finalPrice` with them.
    > Written as custom lines, the fiche's next save would price them a second time (`storedBody` carries every custom line) unless, in the
    > same commit, that engine input reads the lines for a stay whose charges are lines and the stored detail for every other stay, and the
    > readers of the detail, about twenty (sasAudit, accountingModel, accountingOutput, arrivalPaymentDetail, storedMoneySplit, reservationQuoteContext,
    > paymentAllocationsSync, complementDataRepairs, midStayOrderCommit, checkoutComplement, refunds/collected, refundInputModel, the
    > controller's three, the model's nine) go through `endOfStayChargesOf(row)`. That is one change with the byte-identical replay as its
    > proof; it was not started in pass 3h.
    > **Delivered by PR C** (pass 3i, 3's line of its own): the engine keeps a resource line with no hours that holds an evening component
    > (`articles/index.js`, `eveningOnlyLine`: it bills that component; the locks of the save and of the stored quote carry `components`),
    > so no save loses its amount. On a complement not yet collected, the evening beyond the session line (a session line paid, offered, or
    > sold into the plan) is that line: a resource line of the resource with no hours, `components` `[{ kind: 'evening', cents }]`, routed
    > to the arrival complement (`inComplement = 1`, `collectAt = 'arrival'`, source `sas`), set (never added) by every run and deleted at
    > 0 €; the session line is the resource's first line WITH hours. A collected complement keeps #1032's routing of the SAS's `evening:<id>`
    > line (its hold is per SAS key), and the legacy guard is unchanged. Proof: `sas-evening-component`.
    > _Pass 3i, why 1's writers stay:_ an `extraSale` request writes a row the SAS cannot find again — no `sasArrivalOrigin`, no `sasLineKey`,
    > source `fiche`, and on a started stay (every arrival SAS) no arrival routing (`withArrivalRouting` applies before the start only) — so a
    > re-run would sell the same supplement a second time instead of replacing it; the sold options' card fields (`occurrences`, served
    > persons, nights) are not request fields either. No writer moves at 0 diff until the request carries the SAS's identity and routing.
    > _Pass 3i, why 2 is still open:_ measured on the prod copy of 2026-11-11, 10 stays store an end-of-stay detail, 1 of them with departure
    > charges; the change needs, in one unit, the 19 files that read the detail and the 20 core files that read `reservation_custom_options`
    > (each would see a departure line beside the detail that already carries it), with the accounting replay as proof. Not started in 3i.
    > **Delivered by PR C — design of 1's writers (lead, pass 3j, 2026-11-13):** the arrival SAS keeps ONE writer,
    > `writeArrivalComplement` (the plan is that commit rolled back), and does not write through `extraSale` requests. Reason, measured
    > in pass 3i: a request row carries no `sasArrivalOrigin` and no `sasLineKey`, is stamped source `fiche`, and on a started stay
    > (every arrival SAS) gets no arrival routing, so a re-run could not find its rows again and would sell a supplement twice; the sold
    > options' card fields (`occurrences`, served persons, nights) are not request fields. The SAS's rows are the line API's rows all the
    > same (`custom` lines, `removeLine`, `allowanceUsed` read back by the engine — rules 25, 41), and one computation serves the plan and
    > the commit by construction. This is the delivered form of rules 25 and 90.1; it is no longer Pending.
    > **Delivered by PR C** (pass 3j, 2): each charge the departure SAS bills — every entry of the end-of-stay detail the SAS owns
    > (`endOfStayChargesOf(row)`: neither a mid-stay line nor the « Ajustement »), ménage, missing linen and extinguisher tariffs among
    > them — is a row of `reservation_custom_options` keyed `sasLineKey = 'departure:<key>'` (`ext:<repairKey>` for a tariff, else
    > `label:<label>`, `#n` for a repeat), source `sas`, `collectAt = 'departure'`, `inComplement = 0`, its real amount, `offered` flag and
    > count. The detail's single write point (`writeEndOfStayDetail`) writes them with the detail, from the same entries
    > (`utils/departureChargeLines.syncDepartureChargeLines`): the departure SAS's commit creates them; every later rewrite of a stay holding
    > them (an offer, a mid-stay sync, a note) keeps them in step, in place by key (rule 14), and deletes a line whose entry is gone. A
    > stay stored before (detail, no line: every stay of the prod copy of 2026-11-11) gets no line from any rewrite and reads exactly as
    > before. The charges stay OUTSIDE the stay's sale, as the detail always billed them: `finalPrice` does not move (`billedLinesOf`
    > leaves them out, so `moveFinalPriceBy` neither), the engine's input reads the charges through the adapter on the stored detail
    > (`sasDetailAmountAuto` = `endOfStayChargesOf`), and every reader of `reservation_custom_options` leaves the departure lines out
    > (`notDepartureCharge(db)`: the engine's loader, the fiche's GET and save — which neither lists nor deletes them —, the money splits,
    > the contribs and their capture, the allocations, the refund input, the stored summary, the e-mails, `isCleaningSoldForReservation`,
    > the L-migrations); an `extraSale` request cannot address one. The detail's readers keep reading the detail: for a stay holding
    > departure lines it is written in the same write, from the same entries. Proof: `sas-departure-charge-lines` (lines and detail
    > alike, a re-run in place, the fiche save prices a lined stay like its detail-only twin), `sas-departure-charge-lines-books` (the
    > golden database's accounting output, every month, is byte-identical with or without the lines, and the charges do reach it),
    > `sas-departure-charge-lines-readers` (no statement reads `reservation_custom_options` without leaving them out, or a reason).
    > **Pending** — PR-later: the readers reading the charges from the lines instead of the detail (the sale detail listing them as
    > departure lines with their line keys); today the lines carry the charges' identity and the detail their amounts, written together.
    > _2026-11-15 (pass C42), why the sale detail does not list them yet:_ no stay of the prod copy holds a departure-charge line (each one stores the detail only, pass 3j), so a
    > switch has no stay to be proved on; and a listed charge would enter the fiche's lines and the SAS's « Déjà payé », whose « Offrir » goes through the line API, which cannot
    > address a departure charge (`notDepartureCharge`). The listing needs that gesture decided with it (the charge's offer is the departure SAS's today).
    > _2026-11-15 (pass C43, owner: in 4.2.0 with new columns and a backfill), why the readers still read the detail:_ (1) the twenty readers read the stored
    > detail as ONE list — the charges, the mid-stay entries and the « Ajustement » together — and the mid-stay entries of a stay sold before the true
    > lines are not lines (22281, rule 32's note): reading the charges from the lines and the rest from the detail is two reads of one list, not one.
    > (2) The lines a backfill would create for the stays that store a charge in their detail only (22226 on the copy, 30 €) are read by the previous
    > release as ordinary free lines: 4.0.x sums every row of `reservation_custom_options` into the fiche and its save, so after a helper rollback
    > (self-update rules 31, 57) its next save would bill the charge a second time in `finalPrice`. That is a figure move under rollback, so no
    > departure line is backfilled. The same holds for the departure lines a 4.2.0 departure SAS writes (pass 3j): a stay checked out on 4.2.0 then
    > saved under a rolled-back 4.0.x bills its charges twice — recorded here as a limit of self-update rule 57 (the floor stops the updater, not
    > the helper's rollback). Not started.

91. **The arrival lines of the sale detail, and the e-mails that list them** _(pass 3i, 2026-11-13; completes rules 31, 37; prerequisite of C23)_.
    `saleDetail` lists everything the arrival complement collects as an arrival line: the tax part it collects (forced there, collected by
    us on a platform stay, or the added guests' share — « Complément de taxe de séjour ») as a line of its own, the rest of the tax staying
    in the plan; the guests added after a platform's price was entered (« Voyageurs ajoutés », taken out of the accommodation, 0 € and
    « Offerte » when offered); and what the complement collects beyond its listed lines (an operator's adjustment, a figure kept from an
    earlier routing) as « Complément d'arrivée » — one cent is rounding, a lower complement lists nothing. Each line also says the units it
    bills (`billedUnits`: persons × nights for a per-person-per-night option). The stored figures come from the reading every e-mail already
    used (`buildArrivalComplementDetail`), so the two cannot disagree.
    The backfill of `collectAt` (rule 37) reads a COLLECTED end-of-stay complement as the engine does (`resolveMidStaySplit`, rule 18 of
    mid-stay-extras-to-end-of-stay-complement.md): a line is at the departure when that complement froze its key, whatever the baseline
    says. (Prod copy 2026-11-11: one line moves, a 2 € custom line of stay 12 the arrival complement collected, from departure to arrival.)
    The guest e-mails itemise the arrival complement from the sale detail (`extraSale.arrivalComplementDetailOf`, `saleDetail.arrivalComplementLines`):
    the arrival lines left to pay, offered and 0 € lines out (a resource whose sessions the free hour covers bills 0 €, stay 22291), and a line
    settled by something other than the complement out too (a card order paid before the arrival, end-review V-6: the J-2 e-mail said « 0 € »
    beside a paid « Cidre »; once the complement itself is paid its lines stay listed, they are what it collected), in the
    e-mail's order. Measured on the prod copy of 2026-11-11 before the switch: kind, label, units, unit price and amount identical on 62
    stays of 62. The stored breakdown stays the reading of a stay the engine cannot quote and of a database other than the application's.
    The payment-link baskets are NOT switched: a pre-arrival link bills the plan bucket as one line plus the tax, which the sale detail does
    not split into acompte and solde; see `ecarts-cp3i` (pass 3i).
    > **Delivered by PR C** (C43, the baskets). _Owner, 2026-11-15:_ « Brancher quand même », then « il faut éviter de toucher les anciens séjours ou les séjours déjà réservés. Mais si c'est pour une correction d'erreur je suis d'accord pour le faire ». Reading: the sale-line readers serve the stays booked once 4.2.0 is installed (`reservations.readsSaleLines`, `utils/saleLinesReaders.js`: 0 on every stay the migration finds, 1 on a stay, an iCal import or a devis the application creates, carried between a devis and its reservation); a stay booked before keeps today's figures for its whole life — its next links, its receipts, its declared months. A rounding or presentation difference on such a stay is not an error and is not corrected.
    > A link minted for a served stay (`paymentsController.onSaleLines` → `storedLinkComponents.saleLineComponents`) shares the taxable part of its bucket (acompte, solde,
    > full payment, an installment) over the lines the sale detail collects in the plan and still owes, by largest remainder, each at its own rate (`buildVatItems` takes a
    > component's `vatRatePercent`), titled « Solde séjour — Ménage »; the amount never moves and the tax stays its own line. One line to share over (the accommodation
    > alone) keeps today's basket. A link already minted is a stored record and is never altered; a devis keeps the engine's basket. Measured on a fresh copy of the prod
    > database of 2026-11-11: no stay is served, the 266 `link/*` artefacts do not move (22270, 22306, 22308 keep their next link). Simulated with every stay served:
    > 13 stays' baskets would name their lines (39 artefacts), 22270 and 22308 would not (one line to share). Proof `payment-link-basket-sale-lines`.
    > **Delivered by PR C** (pass 3i). Proof: `sale-detail-arrival-lines`, `pricing-legacy-collect-at`, `pricing-lines-migration`.

92. **A sale can say its units are already in place** _(pass 4, 2026-11-13; owner answers of the day; completes rules 26 and 41)_. A request of
    `extraSale.quote` / `sell` for an article may carry `noFreeUnits: true`: its line takes none of the article's free units, whatever the
    stay was granted, and stores that it consumed none (`allowanceUsed = {freeUnits: 0}`), so no later save grants it one. It is what a
    seller sends for an article whose offered units the stay already holds before the sale (the guest app's drinks: the offered bottles are
    in the fridge at the arrival, guest-app rule 107). A sale of an article **offered by the stay** (default offer, welcome pack) is a line
    of its own, billed at the catalogue (rule 13), never a refusal; the free units still granted and not consumed cover a first sale of an
    article that has no such flag (rule 26 unchanged).
    A request for a resource with sessions may carry `placeOnHeld: true`: the sessions join the stay's line of that resource that holds hours
    not yet placed (`quantity` − the hours of its sessions) and sell nothing; with no such line the request is an ordinary sale. A sale
    that waits for a card payment (guest-app rules 35, 108) reserves nothing: `quote` and `sell` price the stay as it is (the `pending` parameter was removed on 2026-11-13);
    `sell` takes `paid: { amountCents, … }` for a card sale paid before the arrival (rule 29 as amended): the lines are written already
    settled by one note, never above what was paid, 409 `PRICE_ROSE` when the price rose beyond the payment, and `orderRef`, `history`
    and `within` (called inside the transaction, after the write) for a seller that keeps its own row.
    > **Delivered by PR C** (pass 4, C27-C28). Proof: `extra-sale-order-seller` (this rule), `guest-order-offered-in-place` (guest-app rule 107),
    > `guest-order-card-hold`.
93. **A gesture on a line moves the stay by that line, and by nothing else** _(owner 2026-11-15, end review R2-1, R2-2, R2-3; completes rules 8,
    13, 30, 74)_. A sale, an offer, a discount, a move or a removal of a line (every `extraSale` write) adds, changes or removes **its line's**
    amount; the stay's other stored figures — the nights, the extra guests, the tourist tax and its rate, the platform price, the deadlines, the
    commissions, the deposit, the balance and the bucket a line does not go to — never move through it, including on a stay the engine of today
    no longer reproduces (its records do not match, a platform's tax mode moved since, a price agreed by hand). The engine still prices the gesture
    — the stored stay restated by today's engine is its base (`saleBase`, a `restatePricing` dry run) — and the write is `stored + (after − base)` on
    the money a line moves (`finalPrice`, `depositAmount`, `balanceAmount`, `complementAmount`, the end-of-stay complement its lines total) and the
    stored figure on every other one; the stay lines (« Hébergement », « Taxe de séjour »), the nights, the tax snapshot and the two sale records are
    not written; an engine-derived line the stay does not hold is not written either. The quote announces exactly what the write stores (rule 30).
    A line already sold is kept whatever the catalogue says today (rules 13, 74, owner OD1 « sold lines kept »): on a sale (widened by rule 125, 2026-11-28: on every quote of a stored stay) the engine reads the
    articles of the stay's stored lines even when the lodging no longer offers them, and an hourly line keeps the hours it billed (its stored total
    over its unit price) even when free minutes were granted since — a reading that only holds for a billed total: an offered line (stored at 0 €), or
    one the request offers or bills again, is judged by the engine, so an hour offered then billed again is billed again (end-review V-2: it stayed
    at 0 €; its stored `billedUnits` cannot say it, a free hour also stores 1 unit at 0 €); a NEW line of an article the lodging no longer offers is refused
    (400 `ARTICLE_NOT_OFFERED`). Before the arrival, a card order paid at once is netted out of the stored arrival complement in the sale's own
    transaction (the same pinned save, after the card note), so the SAS, the bucket states and a complement link never ask it again (guest-app rules
    35, 108). Since rule 125 (2026-11-28) the reading of a stay and its plain save keep those lines too (before, they were unchanged and dropped them). A stay whose arrival complement was typed by hand
    (`complementAmountOverride`) keeps that figure, so the money of a gesture in the arrival complement would land in no bucket: before the
    arrival a sale, and on an arrival line an offer, a discount, a move in or out of the arrival or a removal, is refused 409
    `COMPLEMENT_OVERRIDDEN` « Complément d’arrivée saisi à la main : le retirer d’abord. » (end-review V-7; one stay in the prod copy has
    such a figure, 22275, past and closed). Test `sale-complement-override-refused`.
    > **Delivered by PR C** (end review, 2026-11-15). _Measured on a fresh copy of the prod database of 2026-11-11:_ one 45 € option sold on each
    > of the 55 open stays (7 closed) moves `finalPrice` and one bucket by exactly 45 € and nothing else on 55 of 55 (before: 16 moved beyond
    > the line, 5 refused); the one other column a sale writes is `icalSyncLocked` on an iCal stay (a manual change locks its sync, as every save).
    > The replay and the price gate move nothing. Proof `pricing-sale-moves-only-its-line`, `guest-app-card-order-before-arrival-netted`,
    > `pricing-sale-stored-figures` (the fall-back stays now keep their stored tax and price).

94. **A custom line sold twice under one label is two lines** _(stabilisation loop t1, S-1, S-2, 2026-11-15; completes rules 13, 25, 29)_. A custom line has no
    article: the engine, the notes, the allocations and the line discounts name it by its normalised label (`custom:<label>`, `extraLineKey`). A sale
    (`extraSale.sell`, any source) that appends a custom line whose label the stay already holds writes it under a numbered label — « Bière locale (2) »,
    then « (3) » — so its discount, its payment and its removal stay its own (before: a 2 € discount on the unpaid second line took 4 €, the paid one read
    « À payer », the paid one was removable). A card sale of a custom line paid before the arrival (the guest app's evening supplement) settles it under
    that key (before: `no such column: resourceId`, the card money on no stay). The fiche's own form, which may type one label twice, keeps the aggregated
    reading it always had. Test `sale-custom-line-identity`. _(Amended 2026-11-16, rule 102 e: the arrival SAS and the fiche's save number a NEW line
    too; stored lines keep their labels.)_
    > _Reading 2026-11-17 (loop t14, S14-1, S14-2):_ « every path » includes the price preview and the creation. `calculatePrice` numbers the
    > posted free lines of a stay (stored or new) exactly as the save will (`numberedCustomLinesOf`, the save's `numberRepeatedCustomLabels`)
    > before it reads the line facts, so a new « Bois » beside a discounted « Bois » is previewed as « Bois (2) » at its own price (before: the
    > preview lent it the stored line's discount and moment — 2 € less than the save stored). The preview line carries the numbered `key` but
    > echoes the text the operator typed as its title (`withTypedCustomTitles`): the fiche writes each quote title back into its field on every
    > keystroke, and a « (2) » appearing under the cursor would be typed over; the fiche shows the numbered label once the save re-reads it. ~~A
    > devis being edited keeps its lines as posted.~~ _(withdrawn by the loop t15 reading below: a devis numbers them too)_ A
    > stay created with two free lines of one label stores « Ménage », « Ménage (2) » (before: one key for both, a 2 € line discount on one took
    > 4 €). Two rows of one label stored before this reading (none in production) keep their labels. Test `custom-label-numbering-preview`.
    > _Reading 2026-11-17 (loop t14, S14-3):_ the preview of a stored stay routes its lines as the save does, through the save's own functions:
    > it prices on the STORED payment flags (`storedPaymentFlagsOf`, reservation-payment-ledger rule 13 — before, a fiche posting a stale
    > « solde non payé » saw a new line in the paid solde that the save put in the arrival complement), and on a locked fiche whose window is
    > open it lays the window's pins (`midStayWindowRouting` + `pinStoredRouting`, the routing `enterMidStayExtrasWindow` applies: each line
    > keeps its stored routing, a new line takes the window's). An admin unlock skips the window on both. Test `preview-save-routing`.
    > _Reading 2026-11-17 (loop t15, S15-1, S15-3, S15-4):_ « on both » holds on the real fiche: once « Déverrouiller cette fiche » is clicked,
    > its live quote sends `unlockPast: true`, the flag the save sends (before: only the save sent it, and the preview of a moved line kept the
    > stored routing — solde 15 € below the save on one prod stay). A devis numbers its repeated free labels too, on every write
    > (`devisModel` create/update/recompute, the website request included), so the devis, its PDF and the stay it converts into carry « Ménage »
    > and « Ménage (2) » and a 2 € line discount on the converted stay takes 2 € (before: 4 €); the preview of a devis numbers like its write,
    > and the « a devis keeps its lines as posted » exception above is withdrawn. A line whose label is blank is never numbered: the engine
    > drops it as it always did (before: two blank lines from an API caller were stored as one priced « (2) » line). The numbering is one
    > function, `numberRepeatedCustomLines` (`utils/pricing/storedLines.js`), behind the save, the preview, the creation and the devis.
    > Tests `free-label-numbering-devis-and-blank`, `preview-save-routing` (amended), client `ReservationPage.unlocked-preview`.
    > _Reading 2026-11-17 (loop t16, UI16-2):_ the unlock is a change of view, not an edit. On a clean fiche the first quote that follows
    > « Déverrouiller cette fiche » moves the clean baseline with what it writes (the unlocked routing's solde), as after a mark: the summary
    > shows the unlocked figures, « Enregistrer » stays off and « Supprimer » / « Annuler le séjour » stay available. On a fiche already
    > modified the edits stay edits. Before, a stay whose unlocked routing differed (one prod stay, solde 15 € apart) became « modified » by
    > the unlock alone, so an admin had to save the re-routed money before deleting or cancelling it. Vitest `ReservationPage.fiche-busy-invariant` (§8).
    > _Reading 2026-11-17 (loop t16, S16-1, S16-2, S16-3):_ « the preview prices as the save » holds over every request the fiche sends and every
    > identity a free line carries. (S16-1) A unit override names an article (`<optionId>`) or one stored line (`line:<table>:<lineId>`), nothing
    > else: the engine drops any other key and reads a line key only when the line has one (`steps/extras.js`), and the fiche no longer keys a
    > free line's unit (`frozenUnitPrices` skips lines without an article id) — before, a free line's unit rode under « undefined » and priced
    > every option added or raised on a stay or devis holding a free line at that amount (preview 225 € for a 120 € option the save stored at
    > 120 €). (S16-2) The fiche builds ONE quote body (`client/src/utils/ficheQuoteBody.js`) for the live preview, the quote taken at
    > « Enregistrer » (whose `resourceLines` the PUT stores), « Actualiser les tarifs » and the ledger re-quote; the admin unlock rides all of
    > them (before: the save-time quote had no `unlockPast`, so an unlocked fiche saved the locked routing of a resource the preview had moved,
    > and it also lacked the babies and the platform fields). (S16-3) The numbering skips every line the engine drops — a blank label or no
    > amount — so a 0 € line never makes a lone « Ménage (2) » (`numberRepeatedCustomLines`). A line the fiche appends is sent as such
    > (`newLine`, like a sale's appended line; `customOptionsPayload` marks every typed line that names no stored row) and `matchStoredCustomLines`
    > never gives it a stored row, whatever its text; any other line is still found by its id, then by its text (reservation-save-keeps-pricing
    > rule 19). So a line removed and typed again under the same label in one save is a new row (fresh
    > `lineId`, no discount, no contribs, the window's routing) and the removed row's facts are not read under its key
    > (`withoutRemovedLineFacts`, save and preview); a PAID line cannot leave that way: the save answers 409 `LINE_PAID` (rule 23 — before, the
    > new line took the removed row's number, discount and money). The arrival SAS finds its own lines by the key every reader uses (case and
    > spacing aside), so a re-run that changes only an item's case keeps its row, as the fiche does. A devis keeps matching its lines by text
    > (its write posts no row ids and its lines carry no line facts). Tests `fiche-preview-save-matrix` (the reviewer's invariant harness: 2
    > platforms × 11 moments × 19 gestures, the client's own modules), `free-line-unit-override`, `free-line-label-identity`, guest-app
    > `guest-app-order-lines-preview-save-matrix`, client `ReservationPage.save-quote-body`, `ficheQuoteBody`.
    > _Reading 2026-11-17 (loop t16 verify, VS16-1):_ `newLine` means « typed since the fiche last read its lines », not « no row id »: a save
    > that keeps the fiche open (« Envoyer la demande de solde », a PDF, « Accepté », a note, a ledger mark) does not re-read the rows, so the
    > fiche remembers the `customKey`s each successful save sent (`savedCustomKeysRef`, cleared whenever the fiche reads its lines again) and
    > `customOptionsPayload` flags only the lines typed since; a stored line without its id is then found by its text (reservation-save-keeps-
    > pricing rule 19) and keeps its row (before: the next save sent it as new again → a fresh lineId, or 409 `LINE_PAID` once a note paid it
    > although nothing was removed). Every save of the fiche reaches the server through `saveReservationOnce` (bar « Enregistrer », the
    > save-first bar actions, `saveThenRun` of the notes and the ledger), whose two writes that keep the fiche open (stay update, devis
    > update) record the keys. Tests `free-line-resave-identity` (before the arrival, started locked fiche, admin-unlocked; plain and paid by a
    > note; three saves), client `ReservationPage.resave-typed-line`.
    > _Reading 2026-11-17 (loop t16 verify, VS16-2; rule 79 reading, S13-1 family):_ a save that keeps the fiche open rewrites the free
    > lines (new row ids) and re-reads the stay: the fiche takes the row ids that re-read answers, on the lines it sent, by their `customKey`
    > (`storedCustomIdsByKey`: one stored row per sent line in order, its text or that text numbered by the save; any doubt — a line sold
    > meanwhile, another count — takes nothing and rule 19 matches by text), whatever was typed since. A rename before the next save is then
    > found on its row exactly as after a reload: lineId, discount, moment and sale date kept (before: a line saved while the fiche stayed open
    > had no id, or a stale one, and its rename made a new row). A row id is identity, never an edit: the unsaved-changes snapshot leaves it
    > out, so taking the ids keeps the fiche clean. The devis save takes them from the devis it returns. Tests `free-line-resave-identity`
    > (+2: renamed after the save, before the arrival and admin-unlocked), client `ReservationPage.resave-typed-line` (+1),
    > `bookingFormHydration.stored-custom-ids`.
    > _Reading 2026-11-17 (loop t16 verify, VS16-3):_ with the row id, a line whose text is still the one it was sent with takes the label
    > the save stored (`adoptStoredCustomLines`) — « Bois (2) » for a repeated « Bois », exactly what a reload shows; the clean baseline takes
    > it too, so the fiche stays clean. Chosen over « never adopt a numbered row's id »: it keeps the rename identity of the numbered line
    > (rule 79) and the S14-1 echo stays what it is (the preview echoes the posted text, which is now the stored label); the fiche is not being
    > typed in at that moment (the save was a bar action) and a text changed since the send is kept, so no input is overwritten. Before: the
    > line kept « Bois » with the « Bois (2) » row's id and the next save read a rename onto the other line's label (409 `LINE_LABEL_TAKEN`).
    > Tests `free-line-resave-identity` (+7: two typed, stored + typed, typed + stored × with / without the preview echo, then the numbered
    > line renamed), client `ReservationPage.resave-typed-line` (+1), `bookingFormHydration.stored-custom-ids` (+1).
    > _Reading 2026-11-18 (loop t17, UI17-1, S17-1):_ (UI17-1) no quote body is kept to be sent again: every request of the fiche builds its
    > body when it is sent (`buildFicheQuoteBody`), the ledger re-quote included — before, the ledger editor re-sent the body the last live
    > quote cached, so after a save that kept the fiche open it posted the stored line as `newLine` with stale row ids (the server's answer
    > happened to be the same). The page keeps only the catalogue lines that quote was asked with (`lastQuoteAskedLinesRef`), the description
    > `applyQuoteToBaseline` pairs with that quote's answer. (S17-1) Every save that keeps the fiche open — a stay's and a devis's — runs ONE
    > post-save sequence (`settleSavedFiche`): the sent keys are marked stored, the clean baseline becomes what was saved, THEN the stored ids
    > and labels are adopted on the form and on that baseline (a devis's save answers its stored lines, a stay's re-read does) — before, the
    > devis branch reset the baseline after the adoption, so a repeated label left the fiche showing « Bois (2) » and still « modified ». A
    > creation navigates to the stored record, which loads its lines. Client tests `ReservationPage.ledger-requote-body`,
    > `ReservationPage.post-save-sequence` (stay and devis × one and a repeated label).
95. **Before the arrival, a line is moved to the arrival only** _(stabilisation loop t1, S-3, 2026-11-15; completes rules 20, 37)_. The extras baseline
    that carves a line out to the departure is a started stay's: one laid before the arrival carved every later pre-arrival sale out to the departure, then
    vanished at the boot repair and left the moved line in no stored bucket. Before the stay clock reaches the arrival, `changeLine { collectAt: 'departure' }`
    is refused 409 `MOMENT_NOT_AVAILABLE` « Avant l’arrivée, une vente se paie à l’arrivée. », a move to the arrival only re-routes the line (no baseline),
    and `saleDetail` serves each line's `moments` (`['arrival']` before the arrival, `['arrival', 'departure']` once started, `[]` for an offered, paid or
    platform line) and `movable`, which the screens render instead of rebuilding the rule (UI-11). Test `sale-move-before-arrival`.
    > _Amended 2026-11-16 (loop t4, S4-5):_ « before the arrival » is the stay clock's, also on a stay whose extras are carved out early (its arrival
    > complement collected): there a plan or arrival line is served no departure moment and its move there is refused; only a line the sale stamped
    > `departure` (`collectAtDefault`) goes to the arrival and back. Test `sale-plan-line-move-before-arrival`.
96. **A breakfast sold before the arrival is collected at the arrival, card money included** _(stabilisation loop t1, S-4, S-5, 2026-11-15; completes
    rules 19, 29, 85)_. The stay's first breakfast line is a new line like any sale's (numbered, routed to the arrival complement before the arrival —
    before, it fell in the plan or the complement depending on the plan's state). A later morning keeps merging into that line (rule 85), and a card
    payment of it before the arrival settles the line by what it grew (before: `settledCents 0`, the whole payment owed back and the morning asked again).
    The same pass pins the instalment plan of a direct stay on a sale (`preArrivalAmount` = stored plan + the gesture's difference, no row rewritten when
    the plan does not move, S-6) and has the quote refuse what the sale refuses before pricing (`PAYMENT_BEFORE_ARRIVAL`, `STAY_SETTLED`, S-7).
    Tests `sale-breakfast-card-before-arrival`, `sale-installments-pinned`, `sale-quote-payment-refusals`.
97. **The boot reads the old rows; the live writers stamp their own** _(stabilisation loop t1, D-1, D-2, D-5, D-6, 2026-11-15; completes rules 36, 75)_.
    (a) S9, the backfill of the refund register from the links, runs once (marker `pricing_obligations_s9_v1`) and skips a link that already holds an
    obligation of any origin, a link with no stay and a link whose stay is gone: before, every boot added a `basket` twin to the poll's `orderConflict`
    row (60 € « À rembourser » for a 30 € order, reopened after the refund) and a `withdrawnLink` twin to a devis's `neverBooked` row, and a refunded
    sale link stopped the server at boot. Settling a withdrawn payment refuses an outside sale's link (409 `SALE_LINK`, the sale settles it) and writes
    the reason and the register row in one transaction. (b) The fiche's own save (`PUT /api/reservations/:id`) stamps the lines it wrote with the L1
    derivation at the moment it writes them (`soldAt` = the save, moment, `articleRef`, family, label): before, the next boot stamped them with the
    booking's date, a line added after a payment re-cut that receipt, and a line's moment changed at the restart. The boot pass keeps reading the
    rows stored before 4.2.0 and a stay's first lines. Tests `pricing-obligations-backfill-once`, `fiche-lines-stamped-at-save`.
98. **A refund deleted gives back what it settled** _(stabilisation loop t1, B-5, 2026-11-15; completes rule 75)_. A refund on the trop-perçu settles
    the open `lineLowered` rows oldest first, the part it takes of a row as a settled row of its own (`settledBy = refund:<id>`); deleting the refund
    opens those rows again, so the SAS's « À rembourser (depuis la fiche) » owes what the trop-perçu owes. Test `refund-deleted-reopens-obligations`.
99. **A receipt is cut over the lines as they stood when it was paid** _(stabilisation loop t1, B-4, 2026-11-16; completes rule 63 as amended by R2-5)_.
    On a stay the sale-line readers serve (`readsSaleLines = 1`), `paymentAllocationsSync.syncStay` freezes,
    per payment day, the stay's sale lines sold by that day (`receipt_line_splits`: `ref`, `kind`, `vatClass`, `totalCents` — what the cut weighs). A day
    is frozen the first time a payment dated that day is seen; while the day is today the row follows the lines (a sale of the day after a payment of the
    day is cut like before); once the day is past it never changes; a day that no longer holds a payment (a receipt unticked) loses its row and is frozen
    afresh if a payment is dated on it again. The journal (`receiptCutOf`, and the refund mirror `bookedSplitsOf`) cuts every receipt of a frozen day over
    the frozen lines: a paid line removed or offered later no longer re-cuts a month already declared (before: a deposit of 80,16 € cut over two lines of
    40,08 € moved from 72,88 / 7,28 to 72,87 / 7,29 when one line was removed). A day with no row (a receipt taken before this rule) keeps the cut over the
    current lines sold by its day. A stay booked before 4.2.0 is never frozen and its figures never move (owner 2026-11-15). Migration: one new table,
    empty, ignored by the previous release. Test `accounting-receipt-split-frozen-at-payment`.
    > _Reading of 2026-11-16 (loop t2 B2-6):_ no payment path calls `syncStay` itself: a payment marks the stay dirty (`payment_allocations_dirty`) and
    > `syncStay` runs the first time the stay's allocations are read after it (`flushDirty`) — the journal, a fiche read, a lowering of a paid line, which
    > reads SETTLEMENT before it writes. So a day is frozen the first time the stay's allocations are read after a payment dated that day; no reachable
    > path re-cuts a frozen day before that read.
    > _Reading of 2026-11-28 (loop r1 C2, `platform-host-statement-and-commission-vat` rule 27):_ the one exception to « once the day is past it never changes » is
    > a platform statement typed after the payout that moves the option lines of a received solde: the solde's frozen split is re-captured, and the row
    > of its payment day is deleted and frozen afresh (`platformStatementModel`) so the journal cuts that receipt over the corrected lines. The refreshed row
    > holds the options line (its sale stamp is not after the day). Test `platform-statement-options-frozen-receipt`.
100. **A fiche save dates only the lines it wrote** _(stabilisation loop t2, D2-1, 2026-11-16; completes rule 97 b)_. The save takes the stay's line ids
    before it writes; an unstamped line it did not hold before is sold by the save (`soldAt` = the save), an unstamped line it already held — a stay's
    first lines, written by the creation, a devis conversion, an iCal or a plugin — gets the boot's reading (`soldAt` = the booking's `createdAt`, its
    moment, article, family and label). Before, a notes-only save dated every first line of the stay with the save: a receipt dated between the booking
    and that save (a transfer ticked with its own date) was frozen without them (rule 99) — 13,00 € of options cut over no options line, for good.
    Test `fiche-save-keeps-first-lines-booking-date`.
101. **« Ventes du séjour » on the fiche: sells while the server's window is open, never over typed edits** _(stabilisation loop t2, UI2-1 to UI2-4,
    2026-11-16; completes rules 27, 31, 37)_. The panel's actions (« Ajouter un produit », the « Moment » menu) are offered on a saved stay unless the
    fiche is closed (cancelled, superseded) or the stay has started and the server's mid-stay window is closed (`editLock.locked` and not
    `editLock.extrasEditable`: its departure collected) — a started stay sells, which is the main case of rule 27 (a basket sold during the stay, routed
    to the departure). A write of the panel re-reads the fiche so a later save keeps the line (rule 30); a fiche holding unsaved edits therefore holds
    the panel's writes, focusable and inert with « Enregistrer d'abord les modifications. » (the reason under the title, in the tooltip and the
    accessible name), as « Annuler le séjour » and « Supprimer » are; on a clean fiche the re-read keeps the page on screen (no loading screen, the
    scroll and the administrator's unlock kept). The panel renders the `saleDetail` the fiche read (`GET /api/reservations/:id`, refreshed by every
    finance re-read) and asks `GET …/sale-detail` only when the fiche carries none. _Reading 2026-11-16 (E2E `extra-sale`, parallel run after the
    loop t2 round-2 merge):_ the quiet re-read left the fiche editable while it was in flight, so a note typed in that window was saved on a form
    older than the server's — sent before the re-read landed, the save carried the note without the sold line and deleted it; typed before it
    landed and saved after, the re-read overwrote the note and the save carried the line without it. From the write to the moment the re-read's
    form is applied, the fiche is busy: its fields are read-only (the disabled fieldset of a closed fiche, `aria-busy`), « Enregistrer » is
    disabled and shows its spinner, and the clean baseline is taken from the form the re-read applied, never from the one it replaces. A save
    therefore never sends a form older than the last server version. Vitest `ReservationPage.extra-sales-panel`.
    _Reading 2026-11-16 (loop t3, UI3-1 to UI3-3):_ « read-only » covers every control, not only the native ones the disabled fieldset reaches: the
    MUI selects (« Logement », « Heure d'arrivée », « Heure de départ », « Plateforme », « Réduction sur ») read the fiche's read-only flag, and the
    busy fieldset is `inert` — before, « Plateforme » could change during the re-read and the change was dropped, or absorbed into the clean baseline
    (shown, never saved). The summary keeps the last quote on screen until the re-read's own quote lands (it never blanks on a sale). A re-read
    that fails keeps the page — the sale is stored — read-only under « Fiche non relue après la vente. » with « Réessayer », instead of replacing the
    fiche with the load error. Vitest `ReservationPage.quiet-reread`.
    _Reading 2026-11-16 (loop t4, UI4-2):_ « read-only until a retry succeeds » holds for the controls the disabled fieldset does not reach: after a
    failed re-read the fieldset stays `inert` (the error and its « Réessayer » sit above it), and the mini-planning strip is locked like a locked
    stay's (`formReadOnly`, a closed fiche included) — before, a click on one of its days moved the arrival and the departure of the « read-only »
    fiche, and « Réessayer » then dropped them silently. Vitest `ReservationPage.quiet-reread`.
    _Reading 2026-11-17 (loop t13, UI13-1):_ « A save never sends a form older than the last server version » holds for every save, not only
    « Enregistrer »: the bar's save-first actions outside the busy fieldset (« Nouvelle note », « Envoyer la demande de solde », the PDF and the
    payment requests) share the one save, which refuses while the re-read is in flight or has failed, as it does mid-switch (per-property-default-options
    rule 11). Before, « Envoyer la demande de solde » during a failed re-read saved the pre-sale form, deleting the sold line, and sent the link
    without it. Vitest `ReservationPage.quiet-reread`.
    _Reading 2026-11-17 (loop t14, UI14-1/UI14-2):_ a refused save is shown, never silent. One flag (`saveBlocked` = re-read in flight, re-read
    failed, logement being switched) refuses the save and disables every bar action that saves first: « Nouvelle note (encaissement en séjour) »,
    « Télécharger PDF », the devis « Statut » select (« Accepté » saves then converts), « Envoyer le devis par e-mail » (*amended 2026-12-18*, was « Envoyer la demande de paiement ») and « Envoyer la
    demande de solde ». Their tooltip, and on a phone the line beneath the item in « Plus d'actions », reads « Fiche à relire. »; they come back
    when the re-read lands or « Réessayer » succeeds. And the note dialog treats a refused save as a failure: « CB / Chèque », « Caisse interne », the split
    collection and « En fin de séjour » keep it open on what was ticked, nothing recorded, its opening kept so « Annuler » still puts the form back
    (mid-stay-notes rule 24). Before, during a failed re-read the bar's « Nouvelle note » opened, « CB / Chèque » closed the dialog as on a
    payment, and nothing was saved nor settled, with no message; the PDF and the payment requests did nothing. Vitest
    `ReservationPage.quiet-reread`.
    _Reading 2026-11-17 (loop t15, UI15-1):_ the re-read keeps the fiche's lock. It replaces the lock (and the frozen resources) only with the
    stay it read back; while it is in flight or after it failed, a started stay stays locked — banner, « Déverrouiller cette fiche », greyed
    sections and disabled « Annuler le séjour » / « Supprimer » included, with no transient unlocked state. And the bar actions that act on the
    stay as a whole are held by the same `saveBlocked` flag with « Fiche à relire. » (tooltip, and the line beneath the item in « Plus
    d'actions » on a phone): « Annuler le séjour », « Supprimer », « Transformer en devis » and, on a devis being switched, « Supprimer le
    devis ». Before, the re-read reset the lock before reading the stay, so a failed re-read showed a started stay as unlocked and its
    « Supprimer » deleted it. Vitest `ReservationPage.quiet-reread`.
    _Reading 2026-11-17 (loop t16, UI16-1):_ « the fiche is not the server's » is ONE state, `saveBlocked`, and every write path reads it.
    It is set while the re-read is in flight or has failed, while a « Ventes du séjour » moment write is on its way (the panel reports it
    through `onWriting`, and asks for the re-read before it clears, so no gap opens), while a save is in flight (whichever caller started
    it: bar, leave dialog, note, ledger mark, devis actions) and during a logement switch. Its readers: the form fieldset (disabled and
    inert), every bar and « Plus d'actions » entry that writes or leaves with the form (« Créer un devis » included), the pricing summary
    (desktop column and phone sheet: « Offrir », the « compl. » chips, the added-guests « Offrir », « Recalculer la taxe de séjour » and the
    notice's action are disabled, and « Fiche à relire. » reads under the title), the leave dialog (« Enregistrer et quitter » disabled with
    the reason in its body) and the save itself, which also refuses a second entry while one is in flight. The reason is « Fiche à relire. »
    in every state, a save in flight included (the fiche reads the server's answer once it lands; no new wording). Before, a click on
    « Offrir » during the re-read re-priced the old form and was dropped silently once the fiche was read back; a note typed while a moment
    write was on its way was wiped by the re-read; « Nouvelle note » or « Envoyer la demande de solde » during a save sent a second PUT that
    the server then refused STALE_FICHE; and mid-switch « Créer un devis » carried a half-switched form while « Enregistrer et quitter »
    closed the dialog, saved nothing and said nothing. Vitest `ReservationPage.fiche-busy-invariant` (enumerates the bar entries, the
    handlers outside the fieldset and the summary's controls from the source).
102. **One moment per gesture: the stay clock decides the lock, the sale, the baseline, the SAS and the change of an order** _(stabilisation loop t2,
    N-1 to N-6, 2026-11-16; amends rule 20's first bullet, completes rules 44, 45, 93, 94, guest-app rules 82, 110 a)_. Before, two clocks answered
    « has this stay started? »: the fiche lock (`hasStayStarted`: the check-in hour, or the arrival marked or the arrival SAS committed) and the sale
    (`phaseForReservation`: the hour only), and the save read the wall clock whatever `now` its caller injected. So a stay whose arrival was marked
    before its hour was locked for the fiche and « before » for the sale (a 45 € sale quoted 45 € and written 24 € to the departure, 21 € in no bucket;
    an unpaid line sold a minute ago could not be removed), and a test at a given hour proved nothing about the core.
    (a) **Started** = the check-in instant has passed, **or the arrival is validated on its day** (`checkInDone`, `arrivalSasDoneAt`: the guest is
    standing there). `stayClock.phaseOf` takes `arrivalValidated`, `phaseForReservation` reads the two marks, and the lock, the window of a locked
    fiche, the moment of a new sale (`collectionOf`, `quote`, `sell`), the extras baseline and the edit lock the fiche shows all read that one answer.
    An arrival marked early thus routes a new sale to the departure, as the lock always said (lock-at-arrival-time rule 1).
    (b) **The gesture's `now` is the core's.** `performUpdate(…, { now })` and every `extraSale` entry run inside `localDate.withNow(now, …)`; the lock,
    the window, the baseline and the sale detail read `gestureNow()`, never the wall clock.
    (c) **Card money paid before the arrival stays netted once the stay has started.** The note a card order writes before the arrival is marked
    `beforeArrival`; the arrival baseline laid at the start (`arrivalBaselineOf`) carries such a line at what the card left to collect, so the
    arrival complement does not take it back at the check-in hour, and the arrival SAS lists only what is left of it (before: 20 € paid by card,
    the SAS asked 20 € again from 16:00 on and its commit wrote it into the complement).
    (d) **The arrival complement stays open until the arrival is validated** (guest-app rule 110 a). Past the check-in hour, arrival not validated and
    complement not collected: the unpaid arrival lines are not frozen (removed or changed at the door), a re-sale `atArrival` is routed to the arrival
    complement and never read as a sale of the stay, and the baseline keys those gestures touch hold what the arrival lines now hold. Once the arrival
    is validated or its complement collected, rule 6 of mid-stay-extras-on-locked-fiche freezes them again.
    (e) **A custom line appended under a label the stay holds is numbered on every writer** — the sale (rule 94), the arrival SAS commit and the fiche's
    save — so its payment and its gestures stay its own; a stored line keeps its label, and the SAS finds its own numbered line again on a re-run.
    (f) **A seller reads a custom line back by a stable key, never by its label**: a custom request may carry `fulfilmentRef`, stored on the line; the
    guest app's evening supplement names its bath (`evening:resource:<id>`), which the arrival recompute sums (guest-app rule 82).
    (g) `saleDetail.buckets.arrival` / `.departure` are the stored complements (rule 93), never a re-quote at another moment.
    > _Measured on a fresh copy of the prod database of 2026-11-11 (2026-11-16):_ one 45 € option sold, offered, billed again, discounted and removed on
    > each of the 55 open stays at J-3, the arrival day 09:00 (marked and not), 17:00 (not marked) and 21:30, and on the day of the copy: 55 of 55
    > every time (before: 27 of 55 on the arrival morning); `saleDetail` buckets = stored complements on 55 of 55 at every moment. Tests
    > `sale-one-moment`, `guest-order-evening-stable-key`, `stay-clock-compose-feed` (amended).
    > _Reading 2026-11-17 (loop t15, S15-2):_ the price preview of a locked fiche prices on the save's engine baseline, not the plain one: the
    > window's baselines are one function (`midStayWindowBaselines`, shared by `enterMidStayExtrasWindow` and the preview's `previewRoutedLines`),
    > so a late guest's unpaid arrival line raised at the door is previewed in the arrival complement where the save keeps it (before: the
    > preview carved the raise out to the end of stay, complement 5 € below the save on 4 prod stays). Test `preview-late-guest-baseline`.

103. **One judge for where a sold line is collected: the engine's** _(stabilisation loop t3, T3-1 to T3-8, 2026-11-16; completes rules 20, 37, 39,
    93, 95, 102)_. Before, two answers remained: the sale's moment (`collectionOf`, the stamp, `moments`) read the stay clock, and the engine carved a
    line out to the departure whenever it held an extras baseline — stored, or due because the stay started **or its arrival complement was collected**
    (a complement paid before the arrival, defer-arrival-complement-to-checkout rule 21, closes that bucket: master's money fix). So a 65 € sale at J-3 on a
    stay whose complement was paid read « À payer à l’arrivée », was listed in the arrival e-mail and SAS, and was written to the departure; and after the
    arrival box was ticked then unticked before the hour, a sale read « arrival », went to the departure, and « move to the arrival » answered 200 and
    moved nothing.
    (a) **The judge.** `reservationsModel.extrasCarvedOut(id)` answers what `resolveArrivalExtrasBaseline` decides: a baseline stored, or one due (the
    stay clock started — rule 102 a — or the arrival complement collected). The moment of a new sale (`collectionOf`, the quote's and the sale's
    `collectAt`, the stamp), its routing, the card settlement, the moves (`changeLine { collectAt }`, the baseline they adjust) and the moments the sale
    detail offers (`['arrival']` before; `['arrival', 'departure']` once carved; `['departure']` when the arrival complement is collected) all read it.
    The stay clock alone still decides the lock and whether a payment can be taken now (`PAYMENT_BEFORE_ARRIVAL`).
    (b) **A false start is undone.** The check-in box unticked (payments PATCH `checkInDone: false`, `extraSale.unmarkArrival`) before the check-in hour,
    on a stay that collected nothing in between (no complement, no settled note of the stay): the lines the tick carved out to the departure go back to
    the arrival (`collectAt`, routing), the baseline is cleared, and the stored complements follow in the same pinned write (rule 93). Past the hour, or
    once something was collected, the start stands and the baseline stays — the judge then keeps reading it. The boot repair of
    arrival-moment-is-the-check-in rule 3 no longer clears a baseline that carved a line out to the departure (a line stamped `departure`),
    nor _(loop t4, D4-2, 2026-11-16)_ the baseline of a stay the stay clock has started (rule 102 lays it on a save past the check-in hour):
    only a stay not started at the boot's `now` is still pre-arrival.
    (c) **An offered line at the open arrival stays the door's** (rule 102 d): an unpaid arrival line offered there is billed again, discounted or removed
    (before: 400 `ARRIVAL_EXTRAS_FROZEN`); the keys of the open arrival complement are never read above the baseline during the gesture.
    (d) **A line's own discount is weighed net** by the baseline (`readExtraLines`, the move, the baseline of an arrival line discounted where the door can
    change it), as the engine weighs it: a line discounted before the arrival no longer freezes every later sale of the started stay (« reduced »), and
    a discounted line moves to the arrival and back with its net amount. _(Loop t4, D4-1, 2026-11-16.)_ The baseline follows the discount
    **both ways**: reduced or removed, the money goes back where the discount took it — a line wholly at the arrival (its baseline at least
    its worth before the change) takes it back at the arrival; a line that already had money at the departure keeps its baseline. Before,
    the baseline only went down: a discount removed at the open arrival left it at the old net, and the departure billed the given-back
    part a second time (45 € at the arrival + 16 € at the departure for a 45 € line and a 6 € beer).
    (e) **The arrival SAS recap lists what it collects**: no line stamped `departure` (a line moved there keeps its routing flag), a line at its amount
    net of its own discount, and a line the fiche stamped at the arrival. A custom line of the stored detail carries its `collectAt` and `discountCents`.
    (f) **The fiche's save stamps a line it writes where the engine put its money**: above the baseline of a started stay → `departure`; a line that left
    the settled plan untouched and grew the arrival complement (the excess of a paid plan) → `arrival`. Older rows keep the boot's reading.
    (g) `saleDetail.buckets.plan` is the stored deposit + balance (rule 93), like the two complements.
    (h) **`atArrival` is carried whole**: the quote takes it (it announces the arrival bucket the sale writes), and a quote or a sale `atArrival` is refused
    409 `ARRIVAL_CLOSED` « Arrivée déjà validée ou complément d’arrivée encaissé : la commande se règle au départ. » once the arrival is validated or its
    complement collected (before: the line was stamped `arrival` while its money went to the departure).
    (i) **A SAS custom line is found again by its own label first**: two linen items whose labels end in their own « (n) » (« Drap-housse (140) »,
    « Drap-housse (160) ») keep their rows, ids and amounts on a re-run in any order; only a row the SAS numbered itself is found by its base label.
    > _Measured on a fresh copy of the prod database of 2026-11-11 (2026-11-16):_ one 45 € option sold, offered, billed again, discounted 10 €, moved to
    > the other moment the detail offers and back, and removed, on each of the 55 open stays at J-3, the arrival day 09:00 (as stored, ticked, unticked),
    > 17:00 (as stored, ticked, unticked), 21:30, the day after, the departure day 09:00 and 11:00 and the day after the departure: 55 of 55 every time,
    > with the bucket written = the moment announced, the line in the arrival e-mail only at the arrival and in « Ventes du séjour — au départ » only at
    > the departure, a move answering 200 exactly when the detail offers it and the money following it (before: 37 of 55 at J-3 and unticked at 09:00, 54
    > of 55 at 09:00 and unticked at 17:00, and 17 discounted lines per started moment refused « reduced »). `atArrival` at 17:00: 43 open arrivals sold
    > into the arrival complement, 12 refused `ARRIVAL_CLOSED` (before: 2 of 55). The price replay moves nothing but the arrival SAS recap of five past
    > stays (12, 22269, 22275, 22280, 22293), which no longer lists lines collected at the departure: their totals are unchanged. Tests
    > `sale-moment-bucket-agree` (the probe, on fixtures), `sale-false-start-undone`, `sale-open-arrival-offered-line`, `sale-discounted-line-baseline`,
    > `sas-arrival-recap-lists-what-it-collects`, `fiche-line-stamped-where-money-goes`, `sale-detail-plan-bucket-stored`, `sale-at-arrival-contract`,
    > `sas-custom-label-own-number`.
    > _Loop t4 (2026-11-16):_ (b) **an overridden complement keeps the start** (S4-2): unticked before the hour, a stay whose arrival complement is the
    > operator's own amount (`complementAmountOverride`) keeps its baseline and its carved lines at the departure, as one that collected something
    > (before: the line went back to an arrival complement the override pinned, and its money landed in no bucket). Test `sale-untick-complement-override`.
    > (d) **the arrival takes given-back money only while it is open** (S4-6): `fitArrivalBaseline` raises a key on a discount reduced or removed only
    > while the arrival is not validated and its complement not collected; past that, the restate carved the given-back part out to the departure and the
    > baseline stays (before: raised there, the next save dropped the part from every bucket, Σ −10 €). The part an arrival or plan line holds at the
    > departure is the line's `departureCents` in `saleDetail`: « Ventes du séjour — au départ » lists it, the arrival lists the rest. Tests
    > `sale-departure-part-of-arrival-line`, `sale-undiscount-open-arrival-then-sale` (S4-1: discount 10 then 0 at the open arrival, ticked, a sale: the
    > departure takes only the sale).
    > _Loop t5 (2026-11-16):_ (d) **« open » is the one judge** (D5-1): `fitArrivalBaseline` raises a key only when `extraSale.arrivalOpenAt` says
    > the arrival is open at the gesture's `now` (the caller hands it to `storeDiscount`). A **kept false start** (ticked before the hour, a paid note
    > taken, unticked before the hour: the baseline stays and the stay's sales are already the departure's) is not open: its restate routes a given-back
    > discount to the departure, and the baseline stays where the discount put it (before: raised, the 10 € left every bucket once the arrival was
    > ticked). Test `sale-discount-given-back-baseline`. (b) **The boot repair keeps the three reasons of the untick** (D5-2): it never clears the
    > baseline of a stay whose arrival complement is overridden (S4-2), and a stay whose stored dates the clock cannot read keeps its baseline, logged,
    > instead of failing the boot (D5-3). Test `arrival-baseline-boot-repair-clock`.
104. **A paid line lowered: its money stays credited to the stay** _(stabilisation loop t4, S4-3, 2026-11-16; completes rules 23, 29; amends
    mid-stay-notes rule 13)_. A line paid now (cash, card terminal: one settled note naming it, rule 29) then offered or discounted left the note's
    money above what its key now carries, and the mid-stay split clamped it away: on stay 22336 (solde paid, 60,40 € arrival complement due) a 45 € line
    paid in cash the day after the arrival then offered left the arrival and departure SAS asking 60,40 € for a stay that owed 15,40 €.
    (a) **The surplus is named.** `splitMidStayExtras` exposes `unclaimed`: what the notes collected on a key beyond what the key now carries (the
    arrival-complement-excess key keeps its own reading). The carve-out itself is unchanged.
    (b) **The schedule credits it to what the stay still asks**, in this order: the arrival complement while it is not collected and not the
    operator's own amount, the end-of-stay remainder of the mid-stay lines, then the acompte and the solde not yet paid of a direct stay (a
    platform's plan is its payout); the part credited counts as settled during the stay (`midStaySettledTotal`). A bucket a sale-pinned write
    lowers stops at 0 (`pinSaleDelta`): a credit taken from a figure the stay does not store is not money any bucket gives back.
    (c) **What no open bucket takes is a trop-perçu**: on a direct stay the line API answers 409 `OVERPAID` and, confirmed, opens the `lineLowered`
    obligation (rule 23); on a platform stay, which holds no trop-perçu (reservation-refunds rule 38), the gesture is refused 409 `LINE_PAID`
    « Ligne déjà payée : rien à percevoir sur ce séjour ne peut reprendre ce montant. Ajuster d’abord l’encaissement en séjour. » and nothing moves.
    > _Measured on a fresh copy of the prod database of 2026-11-11 (2026-11-16):_ on the 55 open stays the day after the arrival, a 45 € option sold
    > in cash then offered (then, separately, discounted 10 €): what the stay still asks drops by the lowered amount or the confirmed obligation holds
    > it, and Σ (acompte, solde, complements, notes) − obligations = price + tax, 55 of 55; 22336 asks 15,40 € at both SAS. Offered: 5 credited, 10
    > confirmed as owed, 40 platform stays refused. The price replay moves nothing but the 15 approved differences. Test `sale-paid-line-lowered-credited`.
    > _Loop t5 (2026-11-16):_ (c) **amended — a note is the establishment's money, whatever the channel** (A5-1): the note a line was paid by was
    > collected by the establishment (cash, card terminal, an app or shop card link), never by the platform; what no open bucket takes is a
    > trop-perçu on a platform stay too: 409 `OVERPAID` (« Trop-perçu : X € déjà encaissés au-delà du nouveau total. »), then, confirmed, the
    > `lineLowered` obligation; the obligation register keeps it on later saves (`syncLoweredObligations` measures the note money no line claims and no
    > bucket absorbs, `paidLineJudgment.noteExcessCents`). The `LINE_PAID` refusal of a platform stay is gone. A card note (paid online) is never
    > cancelled (409 `NOTE_PAID_ONLINE` « Payée en ligne : offrir la ligne, puis rembourser. »): cancelling it asked the guest again and left the
    > money recorded nowhere. Reservation-refunds rule 38 stays about the platform's money. Tests `sale-paid-line-lowered-credited`,
    > `sale-paid-card-note-kept`.
    > _Reading of 2026-11-16 (loop t6, A6-2):_ nor adjusted — its amount and its means are refused with the same 409, only its date moves; the
    > fiche serves the lock and does not draw « Modifier la note » (guest-app rule 113 a). Test `sale-paid-card-note-not-adjusted`.
    > (b) **The way back is bounded like the way down** (S5-2): the engine names what its credit took off the complement, the solde and the acompte
    > (`noteCreditCuts`, only on a quote that holds one); when a gesture withdraws that credit from a bucket the stay stores below the engine's own
    > figure, the withdrawn part first closes the refund the clamp left owed, and only the rest is asked again. A confirmed save that shrinks the
    > excess shrinks the obligation too. Stay 14 (cash 45 → offered, confirmed → un-offered): nothing asked, the obligation closed. Test
    > `sale-paid-line-unoffer-drift`.
    > (e) **The credit is read under its own name** (S5-3): `saleDetail.credits[]` names, per bucket, the credit that explains why it asks less than the
    > lines it lists — « Déjà réglé (<the paid lines>) », negative —; the arrival e-mail (« Already paid (…) » in English), the arrival SAS recap
    > (a read-only line) and « Ventes du séjour — au départ » (under « Déjà payé ») list it, so each article keeps its price and the lines sum to the
    > bucket. The end-of-stay line a credit lowered keeps its name and says it: « Balade (déjà réglé : 30,00 € — Bière ronde) ». Test
    > `sale-paid-line-credit-shown`.
    > _Reading of 2026-11-16 (stabilisation loop t6, UI6-1 to UI6-3, delivered)_: the fiche's sale panel (`SaleDetailList`) draws each `credits[]`
    > entry after the lines, read-only — its label, one outlined chip « Déjà réglé », its negative amount, no moment button. « Ventes du séjour — au
    > départ » serves its credit row `offerable: false` with no `statusLabel` (the label already says « Déjà réglé »): no « Offrir » on it (before:
    > the button answered 404 « Ligne introuvable »). The arrival recap of a SAS **draft** lists the stored credit only for the part that explains
    > why the draft's complement is below its listed lines: a draft offering the line the credit sat on lists no negative line against a 0 € total.
    > Tests `sale-detail-due-is-the-buckets`, `sas-arrival-draft-credit`, `SaleDetailList.credit`, `StaySalesSection.credit`.

105. **One judgment of a paid line, whichever screen saves** _(stabilisation loop t5, S5-1, S5-4 to S5-6, 2026-11-16; completes rules 23, 37, 102,
    104)_. (a) Every save of a stay (`applyUpdate`: the fiche's « Enregistrer », the line actions, a sale, a restate) passes through
    `utils/paidLineJudgment`: taken before the write, answered after it inside the same transaction. A line a note paid that leaves the stay is
    refused 409 `LINE_PAID` « Ligne déjà payée : elle peut être offerte, pas retirée. » (before the trop-perçu question); note money a paid line
    offered, discounted or lowered frees and no bucket absorbs is the trop-perçu of rule 104 c. Before: the fiche save asked only the trop-perçu
    formula, which a platform stay never trips — a card order paid in the app then offered in the fiche left 45 € on no bucket (22328, 22298, 37
    of 38 platform stays at J-3), and a paid line removed from the fiche body was accepted. Test `sale-paid-line-fiche-save`.
    (b) **A paid line stays paid once offered** (S5-4, S5-5): « paid » is what the notes paid on the line (`findLine.paidCents`), not its
    allocations, which an offer nets to 0: an offered paid line is neither removed nor moved (409 `LINE_PAID`), as the detail shows it no moment.
    The allocations key every line of an article, offered ones included, so a note never names the article's next line (which read « Payée » with
    the offered line's money). Test `sale-paid-line-offered-kept`.
    (c) **The arrival judge reads the stay clock** (S5-6): `extraSale.arrivalOpenAt` and the `atArrival` sale count the check-in box or the
    committed SAS from the arrival day only (rule 102); a box ticked days ahead closes nothing. The guest app's editable order reads the same judge
    and nothing else. Test `sale-arrival-open-early-tick`.

106. **What the fiche shows as owed back, it pays back** _(stabilisation loop t6, UI6-5 / D6-2 / B6-1, B6-2, 2026-11-16; completes rules 23, 31,
    75, 104 c, 105)_. (a) The stored trop-perçu of a fiche (`storedOverpayment`: the ledger's « Trop-perçu » row, its « Rembourser » and refund
    prefill, and the cap of a refund opened on it) is the larger of the trop-perçu formula and the open `lineLowered` obligations — the same money
    when both exist, never added. On a platform stay the formula reads 0 while a note paid to the establishment (cash, card terminal, app card
    order) and then offered stays owed (rule 104 c): before, the obligation was opened and shown nowhere on the fiche (the ledger hides `lineLowered`
    rows because the trop-perçu row carries them), the refund dialog opened on 0 and a refund on the trop-perçu answered 409 « Le trop-perçu est
    déjà remboursé. ». Now the row reads « Trop-perçu · À rembourser » with « Rembourser », the dialog opens pre-filled, the refund is accepted and
    settles the obligation, and the row goes. The live preview of an edit keeps the formula alone: the save trims the obligation to what it leaves.
    _Reading of 2026-11-16 (loop t7, UI7-1):_ the live preview is floored like the stored figure — `liveOverpayment` returns the larger of the
    formula and the open `lineLowered` obligations. Before, typing anything on the fiche of a platform stay (the dirty fiche shows the live
    ledger) made the 30 € owed and its « Rembourser » disappear until the save, which kept the obligation. A draft that puts the paid line back to
    billed still shows the obligation until it is saved (the save trims it, as above). Display only: no stored amount moves. Test
    `sale-paid-line-live-ledger-obligation`.
    _Reading of 2026-11-16 (loop t7, N7-1):_ the floor is the part of the obligation the save keeps — `syncLoweredObligations` holds
    min(open obligation, excess), so the live preview is floored at min(open `lineLowered`, the note money no line claims,
    `paidLineJudgment.noteExcessCents`), never at the whole register. A confirmed trop-perçu that is no note money (a discount on a stay paid in
    full) is absorbed live by a draft that takes the discount back, as the save absorbs it (reservation-save-keeps-pricing rules 13, 14); the
    platform stay's note money still floors the dirty fiche. Tests `trop-percu-stored-measure` (rules 13, 14), `sale-paid-line-live-ledger-obligation`.
    (b) **Cash note money goes back the way it came**: when the excess is note money a cash note took (caisse interne, never booked), the refund's
    default means is « Caisse interne » (`overpaymentMethod: 'internal'`, on the stored row and on the 409 `OVERPAID` of the line actions and of the
    fiche save), so the default refund writes no avoir for money the journal never held; a card note's keeps no default. The operator can change
    it. Test `sale-paid-line-platform-refund-row`.
    _Reading of 2026-11-16 (loop t7, data observation):_ on a save not written yet the cash part is read on the quote and capped by what the
    quote charges anew — the growth of every line above its stored figure (a new line, a line un-offered or raised) takes the freed note money
    first (rule 104) — so a mixed save (cash freed on one line, an unpaid line added, a booked trop-perçu elsewhere) never defaults booked money
    to « Caisse interne ». Before, the quote branch was uncapped. A 409 default only: no stored amount moves. Test `cash-note-excess-quote-capped`.
    (c) **The sale panel's « Reste à payer » is what the stay still asks** (UI6-2, completes rule 31): `saleDetail.totals.dueCents` of a stored stay
    is its open buckets — acompte, solde, installments, arrival and departure complements not collected — gross (no commission or penalty netted
    out; a rule-104 credit is already off its bucket); a cancelled stay asks nothing through its sale. Before: Σ lines − Σ line-level settled, and
    the accommodation and platform lines carry no settled share, so every euro of the acompte and the solde read as still due (36 of 44 fiches of
    the 2026-11-11 copy overstated, a paid stay showing its whole price). A display figure: no stored amount moves. Test
    `sale-detail-due-is-the-buckets`.
    _Reading of 2026-11-16 (owner decision, loop t6 finishing pass):_ on a **platform** stay the panel's « Reste à payer » is the NET still to
    collect — the same figure as the payment register's « Reste à percevoir » (each unpaid échéance net of its commission and penalty). One
    source: `stayOpenCents(row)` is `reservationSettlement.remainingToPay` of the stored row, the function the register closes on (rule 5 of
    reservation-payment-ledger), with no second formula. A direct stay carries no commission: its figure is unchanged. On the 2026-11-11 copy the
    panel equals the register on all 62 stays; the 8 unpaid platform stays (22270, 22282, 22301, 22304, 22308, 22324, 22326, 22329) now read their
    net figure instead of the gross one. Display only: no stored amount moves. Test `sale-detail-due-is-the-buckets` (rule 106 c, 2026-11-16).
    (d) **A cancelled stay gives the order back on its own line, and that closes what was owed** (S6-1, S6-6; guest-app rule 110b, reservation-refunds
    rule 49): in the cancellation's refund register an arrival line a note paid (a card app order before the arrival) collected — it is not among
    the lines capped first when the money left is short (that rank stays for arrival lines nobody collected, and for a key several lines share);
    and a refund that gives money back on a line a note paid settles the open `lineLowered` obligation by that much (deleted, it reopens it).
    Before: on 13 of 38 cancelled platform stays of the copy the order sat inside « Hébergement » (wrong class and rate), and the obligation stayed
    open at 45 € after the refund on 23. The copy holds no cancelled stay: no existing register moves. Test `cancelled-stay-note-paid-line-refund`.
    _Reading of 2026-11-16 (loop t7, D7-2):_ the refund settles the obligation **of the line it gives money back on**, never the stay's whole
    register: per line key, at most the note money beyond what the line still charges (`paidLineJudgment.noteExcessByKey`) less what earlier
    refunds on that key settled; the settled rows carry the key (`refund_obligations.lineRef`). Before, a refund on a breakfast still charged
    in full settled the obligation held for the offered beer, and the beer's own refund then settled nothing. Test
    `cancelled-stay-note-paid-line-refund` (the two-line case; the reopening on deletion asserted unconditionally).
107. **A paid line's money is counted once, on every path** _(stabilisation loop t6, S6-2 to S6-4 and D6-1, 2026-11-16; completes rules 23, 85,
    104, 105; sas-offer-complement-lines §4.3)_.
    (a) **The way back reads the engine's figure before the credit** (S6-2): rule 104 b bounded the way back only on a bucket stored BELOW the
    engine, but a credit that took the whole engine bucket leaves engine = 0 = stored, and the bound vanished again — stay 14 (direct, engine
    complement 50,50 €, stored 0): a 65 € line paid in cash, offered (confirmed, 65 € owed), un-offered asked 50,50 € at the arrival for a line
    paid in cash. `pinSaleDelta` now bounds when the stay stores the bucket below the engine's figure before the credit (`base + cut`), and closes
    with the withdrawn credit only the refund the clamp left owed: the open `lineLowered` refund minus what the engine itself counts beyond the
    total (`noteCreditCuts.unabsorbed`, the credit no bucket nor line absorbed), so a bucket stored at the engine's figure gets its credit back.
    Tests `sale-paid-line-unoffer-drift` (one line larger than the complement; two lines 30 + 60, offer A, offer B, un-offer A, un-offer B).
    (b) **A refund already made is not owed twice** (D6-1): the obligation a confirmed lowering opens is the note money received beyond the total
    MINUS the `lineLowered` rows a refund on the trop-perçu already settled (`paidLineJudgment.noteExcessCents`). Before, a second paid line
    offered after a refund opened 90 € owed while the trop-perçu read 60 €. Test `sale-paid-line-refunded-then-lowered`.
    (c) **The arrival SAS addresses the exact line** (S6-3): the SAS payload serves `arrivalSeed.offeredKeys`, the offered complement lines by the
    recap's own keys (rule 85, a later line `option:<id>:<lineId>`); the dialog seeds from it instead of naming every line `option:<id>`, which
    the commit read as the article's first line (22328, 22331: the fiche's gift and the guest's paid card line swapped). The departure recall
    keys its lines the same way. Tests `sas-arrival-paid-line-judged`, client `ReservationSasDialog.arrival-seed`.
    (d) **The SAS commits are saves like the others** (S6-4): `commitArrivalSas` and `commitDepartureSas` take the paid-line judgment of rule 105
    inside their transaction: a paid line offered with nothing left to absorb its money answers 409 `OVERPAID` and writes nothing; the dialog
    asks « Ligne déjà payée — Offrir · X à rembourser / Garder » and, confirmed, commits again with `forceOverpayment` (the `lineLowered`
    obligation opens); a paid line its money still pays elsewhere (another line still due) is credited by rule 104 b without a question.
    Before, 40 of 54 stays offered the paid card line at the arrival SAS with no question and 17 left its 45 € credited nowhere. Tests
    `sas-arrival-paid-line-judged`, client `ReservationSasDialog.paid-line-offer`.
    _Reading of 2026-11-16 (loop t7, UI7-2 / UI7-3):_ the 409 `OVERPAID` of both SAS commits names the paid lines it offered, by the recap's
    keys (`overpaymentKeys`: a line the guest paid by a note and not offered before the commit). « Garder » takes exactly those lines back out
    of the offered set: the recap bills them again and « Valider et terminer » does not ask the same question twice (before, the recap still
    read « ✓ Offert » at 0 € after « Garder »). The confirm button is red, as in « Ventes du séjour ». The SAS controller answers the refusal as
    is and records no `sas_arrival` / `sas_departure` history for it. Tests `sas-departure-paid-line-judged` (the check-out half, both
    controllers), client `ReservationSasDialog.paid-line-offer` (arrival and departure, confirmed and kept).
108. **A paid line offered whose money was refunded is sold anew, never put back** _(stabilisation loop t7, D7-1, owner decision 2026-11-16;
    completes rules 23, 104, 105, 107)_. Once a refund on the trop-perçu gave back the money of a paid line offered (or lowered), un-offering
    or un-discounting it would make its note claim that money again: the guest would keep the line AND the money (Σ buckets + notes − owed −
    refunded − total read −30 € on a 30 € beer). Every save refuses it through the one paid-line judgment of rule 105 — the fiche's
    « Enregistrer », the line API (`extraSale.changeLine`), `commitArrivalSas` and `commitDepartureSas` — with 409 `LINE_REFUNDED`
    « Ligne remboursée : la revendre comme une nouvelle ligne. », and nothing is written. The test: the note money no line claims falls by the
    write AND below the `lineLowered` rows refunds settled. A refund deleted gives the money back to the stay and the line can be un-offered
    again; a save that claims nothing back is never refused. The client does not offer the gesture: `GET /api/reservations/:id` serves
    `refundedLoweredLines` (`[{ key, table, lineId }]`, `paidLineJudgment.refundedLoweredLines`) and the fiche's summary reads
    « ✓ Offert · remboursée » with no toggle; the SAS recap lines carry `offerLocked: true` (arrival existing lines, departure recalled lines)
    and the dialog draws them offered with no « ✓ Offert ». The 2026-11-11 copy holds no note: no stay moves. Tests
    `sale-paid-line-refunded-not-unoffered` (fiche direct and Booking, line API direct cash / card and Booking card, partial refund, refund
    deleted, not refunded, arrival and departure SAS, the payload), client `PricingSummary.refunded-line`, `ReservationSasDialog.refunded-line`.
    _Reading of 2026-11-16 (loop t8, UI8-3 / UI8-5):_ the fiche re-reads `refundedLoweredLines` with the rest of its finance — after a refund,
    after a refund deleted, after a save — not only on a full load: in the canonical flow (offer the paid line → « Enregistrer et rembourser »
    → refund) the line reads « ✓ Offert · remboursée » at once, and a deleted refund gives the toggle back at once. The fiche matches the list
    on the key the server serves on the line (rule 114), never on a key it rebuilds from a label. Client `ReservationPage.refunded-line-reread`,
    `ReservationPage.refunded-line-key`.
    _Reading of 2026-11-16 (loop t9, B9-4, OLD — also on master through the fiche):_ the same refusal holds for a line the paid ACOMPTE or
    SOLDE carried (its captured `acompteContribTtc` / `soldeContribTtc`), not only a note's. On a direct stay a refund on the trop-perçu gave
    the stay's own money back on, a write that charges such a line again (un-offer, discount taken back) beyond what the stay still holds over
    its total (the trop-perçu formula, read before the write) answers 409 `LINE_REFUNDED` on every path of rule 105, and
    `refundedLoweredLines` lists the line so the fiche and the SAS do not offer the gesture. Beer 30 € in the paid solde of 330 €, offered,
    its 30 € refunded, then un-offered: before, 200, total 330 €, nothing asked — the guest kept the beer AND the 30 €. A line whose freed
    money the stay still holds (a refund of other money) is put back as before; a refund deleted gives the toggle back. The copy holds no
    such stay. Test `solde-line-refunded-not-unoffered`.
109. **A paid line put back to billed at the arrival SAS comes back the fiche's way** _(stabilisation loop t7, S7-1, 2026-11-16; completes rules
    23, 104, 105, 107; sas-offer-complement-lines §4.3)_. The arrival SAS rewrites its lines and lets the engine restate the arrival complement
    only: « Offert » unticked on a line the guest paid by a note billed the line again (its note pays it again) but neither closed the
    `lineLowered` obligation the offer had opened nor gave back the credit the offer had taken off a solde not yet paid — the two halves of the
    fiche's way back (`syncLoweredObligations`, `pinSaleDelta`). On the 2026-11-11 copy (card order 45 € J-3, offered, the arrival SAS at 15:00
    committed without it), 34 stays kept 45 € owed for money that pays a billed line (the fiche offered to refund it) and 22303 / 22306 never
    asked the 45 € again (solde 490,01 instead of 535,01). Now the shared write of the plan and the commit (`writeArrivalComplement`, rule 90.1)
    takes `paidLineJudgment.wayBack` before it and settles it after: of the note money the lines claim again, bounded by what the stay lost
    (Σ received − owed − total, the total moved by the lines the run bills), the open obligation closes first, then the acompte and the solde
    not yet paid get back what the engine's credit took off them (`noteCreditCuts` before and after) — the reverse of rule 104's order. A
    complement the engine already restated, a commit that bills no paid line again, and a refunded line (rule 108, refused) move nothing. On the
    copy: 55/55 stays balanced, the 34 obligations closed, 22303 / 22306 / 22336 / 22282 / 22308 asked their 45 €. The departure SAS does not
    reach a note-paid line through its recall (probe: Σ unchanged on all 55). Test `sas-arrival-paid-line-unoffered`.
110. **Money already refunded is never credited again** _(stabilisation loop t7, B7-1, 2026-11-16; completes rules 104, 106 a, 107)_. Rule
    104's note credit — the note money no line claims, which the schedule takes off the open complement, the end-of-stay remainder, then the
    acompte and the solde not yet paid (`midStayExtras.unclaimed` → `noteCredit`) — is counted less what a refund on the trop-perçu already gave
    back of it: the `lineLowered` rows refunds settled, the same subtraction `paidLineJudgment.noteExcessCents` makes (D6-1). Before, a note line
    offered, its 30 € refunded, then a 20 € line sold unpaid read « Reste à payer 0 »: the refunded money still absorbed the new charge (received
    net 300 for a stay of 320). Now the 20 € are asked at the departure — direct and Booking, the note paid by card or in cash. The engine reads
    it as one input, `refundedNoteCredit` (euros, `reservationQuoteContext` → `loadStay`), applied in the midStay step (`lessRefundedCredit`,
    `unclaimed` gone at 0); a refund deleted reopens its rows and the money is credit again (_reading of 2026-11-16, loop t8 S8-3:_ what the stay still asks absorbs it first, only the rest is owed back — rule 119). The 2026-11-11 copy holds no settled
    `lineLowered` row: no stay moves (replay = the 15 approved differences). Tests `sale-note-credit-after-refund`,
    `stay-note-refund-money-conservation`.
111. **The trop-perçu of note money is refunded on the poste that sold it** _(stabilisation loop t7, B7-2, 2026-11-16; completes rule 74 and
    reservation-refunds rule 35)_. `postesLeft` (scope `schedule`) reads the notes from their register, by the line key each note line names (a
    note's allocation loses its line once that line is offered): a note line offered, discounted or lowered leaves its money on its line's poste
    — « Prestations complémentaires » for an option or a custom line, « Activités » for a resource. The refund dialog's prefill
    (`overpaymentLines`, the ledger's `refundPrefill`, the fiche-save 409) therefore reads « Prestations complémentaires » and the avoir reverses
    70600010, the account the note booked, never 70600000. A note line still charged at what its note paid leaves nothing. The arrival-complement
    excess key keeps its own reading (rule 104). Test `refund-note-overpayment-poste`.
    > **Reading of 2026-11-16 (stabilisation loop t8, D8-1).** A later cancellation keeps the poste: that refund names no line, and the cancelled
    > register deducts it from its own bucket first (reservation-refunds rule 49 reading of the same day), so « Hébergement » gives back all it
    > collected and the options never more than the notes sold.
    _Reading of 2026-11-16 (loop t8, B8-1):_ « discounted » included — `postesLeft` reads what a stored line charges as its amount less its
    own discount (`discountCents`, rule 39), as the engine does: a card note's beer 30 discounted 24 reads « Prestations complémentaires » 24
    and its avoir reverses 70600010, no longer « Hébergement » / 70600000. Test `refund-note-discount-poste`.
112. **A trop-perçu of cash and card notes is refunded in two parts** _(stabilisation loop t7, B7-3, 2026-11-16; completes rule 106 b)_. When cash
    notes took only part of the trop-perçu, the stored and live figures carry `overpaymentCash` `{ amountTtc, restTtc, lines }` (`cashPartOf`:
    the cash cents carved from the poste split, the prestations first) and the ledger's `refundPrefill.cashPart`. The refund dialog opens on that
    part « Caisse interne » with its lines, and says « X payés en espèces : rendus en caisse interne. Reste Y à rembourser ensuite. »; once it is
    given back, the ledger's « Trop-perçu » row holds the rest, which defaults to the means it came by — `cashNoteExcessCents` deducts the cash a
    caisse-interne refund on the trop-perçu settled (the `lineLowered` rows settled by a refund of method `internal`). The avoir thus covers only
    booked money (cash 30 + card 30 offered: one avoir of 30 on 70600010, not 60). The operator can still change the amount and the means. Tests
    `refund-mixed-cash-card-note`, client `RefundDialog.cash-part`.
    _Reading of 2026-11-16 (loop t8, UI8-4):_ the announcement holds only while the means is « Caisse interne »: another means takes it away
    (it would say the cash goes back to the till when it does not), coming back to « Caisse interne » shows it again. Client
    `RefundDialog.cash-part-means`.
    _Reading of 2026-11-16 (loop t9, UI9-2):_ the announcement describes the lines the dialog opened with, so it also holds only while they
    are untouched: another amount (60 typed on the 30 € cash line would leave « Reste 30,00 € » on screen while nothing is left), another poste,
    a line added or removed, or a refundable line ticked takes it away; putting the proposed amount back shows it again. The dialog compares
    the typed text with the one it opened on — no amount is computed. Client `RefundDialog.cash-part-amount`.
    _Reading of 2026-11-16 (loop t8, B8-2):_ the cash a caisse-interne refund settled is the NOTE part of the rows it settled (`noteCents`,
    rule 115): a caisse-interne refund of the stay's own trop-perçu took no note's cash.
113. **« Enregistrer et rembourser » opens the refund dialog on the ledger row's split** _(stabilisation loop t8, UI8-1 / UI8-2, 2026-11-16;
    completes rules 104, 111, 112, reservation-refunds rule 34)_. The 409 `OVERPAID` a save answers carries what the ledger's « Trop-perçu »
    row serves once the save is confirmed (`refundPrefill`): `overpaymentLines` by poste, `overpaymentMethod`, and `overpaymentCash` when cash
    notes took only part of it. On a platform stay the refusal comes from the paid-line judgment (rule 105: the trop-perçu formula does not see
    note money); its body is now built by `overpaymentResultOf` from the stay the write left (`judgedOverpaymentOf`), instead of an empty split
    that made the dialog fall back on « Hébergement » (Booking, a card note line offered in the fiche: avoir 27,27 on 70600000 while the note
    booked 70600010; cash + card: 54,55 on 70600000 and −60 € booked). The client hands `overpaymentCash` to the dialog as the ledger row does
    (`cashPart`), so the dialog opens « Caisse interne » on the cash part and announces the rest (before, 60 € « Virement »: an avoir of 54,55
    for 27,27 of booked money). A cash-only trop-perçu still defaults to the caisse interne (rule 106 b). Replayed as the dialog posts it: one
    avoir on 70600010, on the booked money only, direct and Booking, card and cash + card. The 2026-11-11 copy holds no note: no stay moves.
    Test `fiche-save-overpaid-refund-split`, client `ReservationPage.overpaid-cash-part`.
114. **A custom line carries the server's key** _(stabilisation loop t8, UI8-5, 2026-11-16; completes rules 85, 108)_. The custom lines of the
    fiche's live quote (`POST /reservations/calculate-price`, `withCustomLineKeys`) and of the stored summary (`storedSummary`) carry `key`, the
    server's own key of the line (`extraLineKey`: `custom:<normalised label>`), the same the notes, the allocations and `refundedLoweredLines`
    name it by. The fiche compares that key; it never copies the label normalisation (which had already drifted: description before title).
    Option and resource lines keep their `opt:` / `res:` / `lineKey` keys. The engine's quote itself (`steps/extras`) is not touched: it stays
    key for key what it was (rule 4, `pricing-compose`; first written on the engine, moved to the endpoint at the round-8 merge). No figure
    moves. Test `custom-line-server-key`, client `ReservationPage.refunded-line-key`.
115. **Note money refunded is told apart from the stay's own** _(stabilisation loop t8, B8-2, 2026-11-16; completes rules 106, 108, 110, 112
    and D6-1)_. A `lineLowered` row holds the larger of the stay's trop-perçu and the note money no line claims (`syncLoweredObligations`):
    it can be solde money (a line of the solde discounted before the arrival), not note money. A refund opened on the trop-perçu therefore
    stamps on the rows it settles how much of what it gave back was note money — `refund_obligations.noteCents`, the note money freed and
    not given back yet first (`paidLineJudgment.noteExcessCents(…, { notesOnly: true })` read before the settlement), the rest being the
    stay's own; a cancellation refund on a note line's key (D7-2) is note money whole; a refund deleted clears the stamp with the rows it
    reopens. « Note money already refunded » (`refundedLoweredCents`) is the Σ of that stamp, and its four readers read nothing else: the
    engine's note credit (rule 110, `refundedNoteCredit`), the rule-108 refusal (`begin`/`finish`, `refundedLoweredLines`), the cash part of
    rule 112 (`cashReturnedCents`) and `noteExcessCents` (D6-1), which now takes every cent given back off what the buckets hold beyond the
    total and only the note part off what the notes leave unclaimed (`min(unabsorbed − settled, unclaimed − noteCents)`, never below the old
    figure). Review scenario (direct): beer 30 in the solde (paid 330) discounted 24 at J-2 and the 24 refunded by transfer, a plank 20 paid
    by a note then offered, a jam 15 sold unpaid — before: « À percevoir au départ 15 » AND « Trop-perçu 5 » (336 ≠ 321), the plank's
    un-offer refused `LINE_REFUNDED` although nobody refunded it, and a cash note's freed 20 defaulted to a transfer; now: the jam absorbed,
    5 owed, the un-offer accepted, « Caisse interne ». Rows settled before the column existed keep their reading (the migration stamps them
    whole); the 2026-11-11 copy holds no settled `lineLowered` row: no stay moves. Test `refund-solde-money-not-note-credit`.
    > _Reading of 2026-11-16 (loop t9, D9-1, D9-4):_ `cashReturnedCents` (the cash part of rule 112) reads what a caisse-interne refund gave
    > back of the CLAIMED money, as `refundedClaimedCents` does: the note part on a direct stay, every settled cent on a platform stay (no
    > trop-perçu opens a lowered row there, so it is all note or arrival-complement money, rule 116). Booking: beer 30 in the complement
    > collected « caisse interne » offered and refunded through the till, then a card-note breakfast 60 offered → 60 € trop-perçu, no
    > « Caisse interne » part (before: 30 cash + 30 rest, the till's 30 € counted twice). The column and its backfill are one transaction:
    > a stop between the ALTER and the UPDATE can no longer leave the old settled rows at 0. Tests `platform-complement-cash-refunded-once`,
    > `obligation-note-cents-migration-atomic`.
    > _Reading of 2026-11-16 (loop t9, B9-1):_ on a platform stay the arrival complement collected « caisse interne » is cash the till holds,
    > so a caisse-interne refund on the trop-perçu gives that cash back first: its note part (`noteCents`) is only what it gives beyond the
    > complement's freed money. Booking, complement (beer 30) collected caisse interne and a card note (plank 20), both offered: the till's
    > 30 € are stamped 0 note money and the rest (20) is proposed by transfer, never « Caisse interne » (before: the 30 were stamped as the
    > card note's 20 and the rest was split 10 till + 10 transfer). Test `platform-complement-credit`.
116. **A platform stay's collected arrival complement is the establishment's money** _(stabilisation loop t8, B8-5 OLD, B8-6, 2026-11-16;
    completes rules 23, 104-108, 111 and reservation-refunds rules 34, 38)_. On a platform stay the guest pays the platform its share, but the
    arrival complement is collected by the establishment (a link, a transfer, the caisse interne), and no trop-perçu formula reads it
    (reservation-refunds rule 38 is about the platform's money). Collected before the arrival, then a line of it offered or discounted, the
    line fell to 0 or 6 and the establishment kept 30 € for nothing (also on master, through the fiche). Now, once collected and while its
    split is frozen (`complementPaidSplit.lines`; none on a complement collected before that column or adjusted by the operator), each line it
    named claims what it collected on it, exactly as a note does (`paidLineJudgment.platformComplementClaims`, read with the notes by the
    one paid-line judgment of rule 105): a line offered, discounted or lowered answers 409 OVERPAID, confirmed it opens the `lineLowered`
    obligation the ledger shows « Trop-perçu · À rembourser »; removed it answers 409 `LINE_PAID`; put back it closes the obligation; refunded
    then put back it answers `LINE_REFUNDED` (rule 108). On such a stay every settled `lineLowered` row is establishment money (no trop-perçu
    opens one there). The refund is split on the line's poste (`leftOfStayOf` adds the complement's `postesLeft` on a platform stay), so its
    avoir reverses 70600010, the account the complement booked; a complement collected « caisse interne » refunds through it
    (`cashNoteExcessCents`). A direct stay's collected complement stays the trop-perçu formula's (`complementCollectedExcess`), never read
    twice. And the in-stay « sold at arrival » floor (`arrivalExtrasViolations`) measures a line against the smaller of its baseline and what
    it held entering the save: a line lowered before the arrival (its excess owed back) is no reduction of a later save, which no longer
    refuses every sale of the stay (B8-6); a reduction the save itself makes is still refused. Test `platform-collected-complement-lowered`.
    > _Reading of 2026-11-16 (loop t9, B9-3):_ « exactly as a note does » includes rule 104's credit. The engine reads the collected
    > complement's claims (`complementClaims`, `settlement.withComplementClaims`): what it collected on a line beyond what the line charges now,
    > less what a refund on the trop-perçu gave back of it (`refundedComplementCredit`: the settled `lineLowered` cents less their note part),
    > bounded by what the collected complement holds beyond what is routed to it now (its split is a proportional cut, never a line's exact
    > price), is credited to what is still due — on a platform stay the end-of-stay remainder — like a note's money, under the line's name
    > (« déjà réglé : … — Bière »). Booking, beer 30 in the collected complement, a plank 20 sold unpaid before the arrival, then the beer
    > offered (line API or fiche): 409 OVERPAID 10, then nothing asked and 10 € owed (before: 20 asked AND 30 owed). And the way back: a
    > line rule 104's credit paid, offered or lowered, gives the credit back — the paid-line judgment holds the regained money owed again
    > (up to what the claims leave unclaimed), on a note's credit as on the complement's (before, on a platform stay the register stayed at
    > the smaller figure and 20 € left the identity). Tests `platform-complement-credit`, `stay-sequence-fuzz`.
117. **The arrival SAS's « Séjour à régler » is the plan's** _(stabilisation loop t8, S8-1, 2026-11-16; completes rules 90.1, 109;
    collect-stay-payment-at-check-in rules 13-14, sas-arrival-total-server-side rule 2)_. Rule 109's way back raises the acompte or the solde
    not yet paid INSIDE the commit, so the stay amount read from the stored row before the commit is not what the commit marks paid. The plan
    (`planArrivalSas`, its write played and rolled back) now returns `stayAfter` `{ depositAmount, balanceAmount }`, the figures the commit
    leaves; the SAS controller builds the recap's stay block from them (`plannedStay`): `recap.stayDue`, `recap.totalAtArrival`, the one-gesture
    decision, and a new `recap.stayPayment` (the full « Séjour à régler » block) that the dialog's stay page renders once a preview answered
    (the stay page now asks the preview too). The dialog sends `displayedStayDue` (the « Séjour » the recap showed); a commit that settles the
    stay on another figure is refused 409 `STAY_DUE_CHANGED` « Le séjour à régler est maintenant de X : relire le récapitulatif. », nothing
    written, and the dialog reads the recap again. Without `displayedStayDue` (an older client) the commit goes through on its own plan. On the
    2026-11-11 copy (card order 45 € J-3, offered, the SAS un-offers it at 15:00 and collects the stay): 22303 shown 535,01 and marked 535,01
    (before: shown 490,01, marked 535,01), 22306 1 834,20 / 1 834,20; with the stale figure both answer 409; the seed kept moves nothing.
    Tests `sas-arrival-paid-line-stay-step`, client `ReservationSasDialog.stay-due`.
    _Reading of 2026-11-16 (loop t9, UI9-1):_ the stay STEP follows the plan too, not only its amount. The dialog still decided from the stored
    row in two places: the page fell back on the stored block whenever the plan answered « nothing due » (stored solde 300, the recap offers
    the paid order: the page showed 300,00 € while the commit marked nothing), and the step existed only when the stored row asked something
    (an offered order un-offered at the recap raised the solde to 300 €, but no « Séjour » page, no « Séjour » line on the recap and no
    `displayedStayDue`: the 300 € were left unasked at the door). Once a preview answered, the step is shown iff the plan's `stayPayment` is
    applicable, and the page renders exactly that block (« — » until it answered); the served block only stands in for the step's presence
    before the first answer — the stay page asks the preview itself, so its amount is always the plan's, and an operator on the stay page when
    that answer drops it goes on to the page that followed it. Client `ReservationSasDialog.stay-step-plan`.
    _Reading of 2026-11-18 (loop t21, UI21-1):_ before the first answer the served block also gives the page its **shape** — the platform
    notice and whether the « Acompte » / « Solde » lines are drawn — with every amount still « — »; no served figure is shown. The plan's
    answer then fills it in place (or, when it disagrees, reshapes it). The plan's step decision is applied before paint, so the frame the
    recap lands in already shows the plan's steps and headings. Client `SaleDialogs.pending-blocks`.
    _Reading of 2026-11-18 (loop t22, UI22-3):_ a FAILED preview is said on the stay page as on the breakfast and catering pages: « Séjour
    à régler : — » with « Montant indisponible » and « Réessayer » (`RecapPreviewError`; a 409 gives « Revenir à l’étape »), instead of
    « — » for ever with no reason. The settlement buttons (« CB / Chèque », « Payé en liquide », « Pas maintenant ») are disabled whenever
    the amount is « — » — before the first answer and while the preview fails — so no settlement is chosen on an unknown amount; « Suivant »
    stays (the recap is guarded by `displayedStayDue`). When the failure takes the focus from a disabled button, « Réessayer » takes it. The
    same way out is given to every SAS page that shows the preview's money (enumerated from `previewShown`): the departure's extinguisher
    page « Sous-total : — » now says « Montant indisponible » with « Réessayer » too (specs/sas/sas-departure-recap-server-side.md rule 15).
    Measured in Chromium on stay 22303 (2026-11-11 copy, 1280 / 390 px): nominal answer +0 and +800 ms, « Règlement du séjour » 495 / 296
    and « Suivant » 648 / 776 in every frame; a forced 503 shows « — », « Montant indisponible », the three buttons disabled, focus on
    « Réessayer ». Client `ReservationSasDialog.failed-preview` (7: the pages from the code equal the table; each fails, says why, disables
    what acts on the amount, and « Réessayer » brings the figures back with the focus kept in the dialog).
    _Reading of 2026-11-18 (loop t23 S23-1):_ the same holds on the arrival recap when the stay is settled apart (« Régler séparément »):
    a failed preview there drew « Séjour : — » but left the stay's « CB / Chèque », « Payé en liquide » and « Pas maintenant » enabled; they
    are disabled with the complement's while the preview has failed. « Failed » is now the hook's `failed` (plugins-phase-1-sdk rule 54
    reading of the same day): it lasts until a new answer, through a pending « Réessayer » too, so the figures of the last answer never come
    back dimmed before the new one. Test `useLatestPreview.failed-recompute` (row `ReservationSasDialog`).
118. **The arrival SAS offering a paid line credits it like the line API** _(stabilisation loop t8, S8-2, 2026-11-16; completes rules 104,
    105, 107 d)_. Same gesture, same hour, same result: the SAS commit's shared write (`writeArrivalComplement`) takes `paidLineJudgment.wayBack`
    both ways — a write that FREES note money (the paid line offered) credits it, before the paid-line judgment, to what the stay still asks:
    the solde, then the acompte not yet paid lose what the engine's credit (`noteCreditCuts` before and after) now takes off them, and the
    end-of-stay remainder is rewritten from the engine's credited lines when that moves it by no more than the credit; bounded by the money
    freed and by what the stay gained beyond its buckets (the total moved by the lines the run bills). What no bucket absorbs is still the
    judgment's 409 `OVERPAID`, then owed back once confirmed. The plan plays the same write, so the recap shows the lowered solde (rule 117).
    On the copy at the arrival day: 22303, 22306 → 200, solde −45, owed 0 (before: 409, forced → 45 owed while the solde was asked in full);
    every stay the SAS reaches ends as the line API does at the same hour, Σ unchanged on all 55. Test `sas-arrival-paid-line-stay-step`.
119. **A refund deleted gives its money back as credit first** _(stabilisation loop t8, S8-3, 2026-11-16; completes rules 104, 106, 110)_.
    Deleting a refund on the trop-perçu reopens the `lineLowered` rows it settled; that money is rule 104's credit again (rule 110 no longer
    deducts it), so `refundsController.remove` runs `paidLineJudgment.reopenedCredit` around the reopen: what the stay still asks absorbs it in
    rule 104's order — the open arrival complement (not adjusted), the end-of-stay remainder (rewritten from the engine's credited lines,
    bounded), the solde, the acompte not yet paid, each by at most what the engine's credit now takes off it — and the reopened obligation
    shrinks by what they absorbed. Only the rest is owed back. « Refund deleted, then a 65 € line sold » and « line sold, then refund deleted »
    now end the same: the line asks 20 €, nothing owed (before, the second order owed 45 € AND asked 65 €). A cancelled stay's refund keeps
    the plain reopen. On the copy (r8b, 13 stays): both orders agree except stay 14, whose SALE does not credit an open obligation (a stay
    booked before 4.2.0 whose engine figure differs from the stored one, observation O8-1 — the sale path, not the deletion), and 22209's
    known 0,60 €. Test `refund-deleted-note-credit`; `sale-note-credit-after-refund` reads the new outcome.
    > _Reading of 2026-11-16 (loop t9, D9-3):_ the deletion of the refund row, the reopen of the rows it settled, the credit written to the
    > buckets and the `refundDeleted` history entry are ONE transaction: a failure on the way leaves the refund and its settled rows (with their
    > `noteCents`) as they were — never a row settled by a refund that no longer exists. Test `refund-deletion-one-transaction`. The same holds
    > at creation: the refund, its `refund` history entry and the `lineLowered` rows it settles (with their `noteCents`, trop-perçu and
    > cancelled-stay paths) are one transaction — a failure leaves no refund and the row open. Test `refund-creation-one-transaction`.
120. **A lowered paid line's obligation closes through a refund only** _(stabilisation loop t9, D9-2, 2026-11-16; completes rules 75, 108,
    110, 115)_. A `lineLowered` row is the trop-perçu (rule 75, the same money with one face: the ledger gives it no « Marquer remboursé »).
    `PATCH /refund-obligations/:oid` refuses it, settled or cancelled, with 409 `OBLIGATION_REFUND_ONLY` (« Se rembourse depuis le
    trop-perçu. »): it is settled by a refund opened on the trop-perçu, which stamps its note part (rule 115), and cancelled by the system as
    the excess shrinks (`trimLowered`). Stamping `noteCents = amountCents` on a hand close was set aside: a lowered row can hold the stay's own
    trop-perçu (rule 115), and the trop-perçu would still ask for the money said given back. Before, a hand-settled row read as nothing
    refunded: the beer (30 €, card note) offered, its row closed by hand, then put back to billed was accepted while the guest kept the 30 €,
    and the trop-perçu still showed 30 € to refund. Rows hand-settled by earlier builds keep the migration's whole stamp. The prod copy holds
    no `lineLowered` row: no stay moves. Other origins still close by hand. Test `lowered-obligation-refund-only`.
121. **A direct stay's own money beyond its total pays a new line first** _(stabilisation loop t9, B9-2, 2026-11-16; completes rules 23, 93,
    104, 106 c, 119 and reservation-refunds rule 34)_. When a line of the PAID acompte or solde is offered, discounted or lowered, the money
    the paid buckets hold beyond what they now cover (the engine's `overCollectedTtc`) is credit exactly as a note's freed money is (rule
    104): `planSchedule` adds it, less what the refunds on the trop-perçu already gave back of the stay's own money (`refundedStayCredit` =
    the overpayment refunds less their note part, rule 115), to the credit pool, which comes off the open arrival complement, the
    end-of-stay remainder, then the acompte and the solde not yet paid; what nothing absorbs stays the trop-perçu (the formula of rule 76,
    unchanged). So a line sold UNPAID through the sale API (whose pinned bucket, rule 93, holds the line in full) and the same line added
    in the fiche end the same: beer 30 € in the paid solde of 330 €, (a) discounted 6 then a jam 15 sold → 9 asked, nothing owed (before
    15 asked); (b) offered then the jam sold → nothing asked, 15 owed (before 15 asked AND 15 owed); (d) the same in the stay → nothing at
    departure; (c) a plank 20 and a jam 15 sold unpaid (35 asked), then the beer offered in the fiche → 5 asked, no trop-perçu to confirm —
    as with lines added in the fiche (before 35 asked for a 335 € stay with 330 paid). Once those 35 € were collected, the beer offered
    answers 409 on « Prestations complémentaires » and the stored row proposes the refund there too (avoir 70600010): what a direct stay is
    due on a poste is paid by the acompte, the solde AND the collected arrival complement (its frozen split, `complementCapturedOf`), so the
    solde line's money is no longer read on « Hébergement ». (e) A refund on that trop-perçu deleted (rule 119) after a line was sold gives
    the credit back to the line first (`reopenedCredit` now runs on a stay without notes, taken before the refund row goes): 10 owed,
    nothing asked (before 30 owed AND 20 asked). A platform stay holds no such credit (reservation-refunds rule 38). The credit needs the
    proof the paid buckets agreed with the lines (the solde's contribs captured and the pre-arrival money settled, as rule 20 asks before
    trusting the auto-gap): a stay stored at a price the engine no longer reproduces reads an engine drift, not money received. On the
    2026-11-11 copy the replay holds the 15 approved differences only: no stored figure moves. Two synthetic stays of the price gate (18, 19:
    mid-stay notes on lines the paid solde already carried) no longer ask 4,65 € at departure while 43,34 € are owed back — a real error
    corrected, approved by the owner on 2026-11-17 (price-gate allowlist, 40 fields, class `loop-t9`). Tests `solde-credit-pays-unpaid-line`, `stay-sequence-fuzz`
    (the reviewer's sequence fuzzer, bounded: direct seeds 1-3 and Booking seeds 1-2, 12 runs × 12 steps, the identity after every step).
122. **No money vanishes where the engine of today routes a stay otherwise** _(stabilisation loop t9, S9-1 / S9-2, 2026-11-16; completes rules
    22, 30, 90.1, 104, 118)_. A stay priced before 4.2.0 can store its buckets otherwise than the engine of today would split the same sum.
    a) **The arrival SAS keeps a stored complement the engine routes elsewhere.** The commit writes only the arrival complement (rule 90.1);
    when the stored complement holds money the engine now puts in the acompte or the solde — the engine's three buckets hold the SAME sum as
    the stored ones, split otherwise — that gap is kept in the complement (`complementRoutedElsewhereCents`, read before the write): the
    written figure is the engine's plus the gap, so the stay's total never moves. A stored complement the engine's buckets do not explain
    (another sum) still takes the engine's figure, an operator's adjustment still has the last word. On the 2026-11-11 copy, 22336 (solde
    1 732,20 paid, complement 60,40 holding the tourist tax): the solde un-marked from the fiche, then the arrival SAS validated with nothing
    changed → complement 60,40 kept, solde 1 732,20, asked 1 792,60, Σ 0 (before: complement 0, asked 1 732,20, Σ −60,40; master keeps it
    too). Test `sas-arrival-complement-routed-elsewhere`.
    b) **A note credit never lands on a complement the stay does not store.** On a sale (`performUpdate` with `sale`: the line API's offer,
    discount, sale), when the engine's open arrival complement, before its credit, is above the stored one, the part above
    (`complementCreditPhantomCents`: read on the sale's base, net of the credit the stored complement already absorbed — the open
    `lineLowered` obligation beyond what the engine leaves unabsorbed is credit the stored stay did not take) is passed to the engine
    (`complementCreditPhantom`) and rule 104's credit skips it: it goes on to the end-of-stay remainder, the solde, the acompte not yet paid,
    as the arrival SAS's offer does (rule 118). Before, the credit landed on that unstored part, `pinSaleDelta` clamped it at 0, and the money
    was owed back while the remainder still asked it. On the copy, stay 14 (engine 777,70 ≠ stored): card order 45 € J-3, arrival validated,
    a 65 € line sold at d+1, the paid line offered through the line API → 200, remainder 20, owed 0 (before: 409, forced → owed 45 AND 65
    asked) = the SAS's result; offered before the arrival (forced, 45 owed), the 65 € line sold at d+1 → remainder 20, owed 0 (before: owed
    45, asked 65). Every other stay is unchanged (engine and stored agree: no part above). Test `sale-paid-line-credit-unstored-complement`.
    c) **Instalments.** A direct stay paying by instalments has no acompte nor solde the credit takes (rule 104: the engine skips them with a
    plan), so rules 104, 118 and 119 leave its instalments, `installmentsTarget` and buckets as they are: the paid line offered through the
    line API or at the arrival SAS asks the same confirmation and owes the same money back; a refund on it deleted owes it again. Test
    `sale-paid-line-credit-installments`.
    d) **A SAS sale paid by money owed back shrinks what is owed** _(loop t9, A9-1)_. A SAS commit that does not free note money but spends
    it (a sale the rule-104 credit pays while a `lineLowered` obligation is open) trims the obligation by the note excess it consumed, as
    `syncLoweredObligations` does on the fiche's save (`paidLineJudgment.begin(…).finish({ trimSpent: true })`, both SAS commits; never
    below what a way back of the same write already closed). The plan reads the credit it takes on the row it leaves (`plan.credits`), so
    the recap's « Déjà réglé » line explains the complement it asks. Beer 30 € paid and offered (30 owed), the SAS sells a 12 € basket:
    complement 0, « Déjà réglé (Bière ronde) » −12, owed 30 → 18, the refund dialog proposes 18, admin and reception alike (before: owed 30
    and the basket paid by the same money). Test `sas-arrival-sale-trims-owed`.
    > _Reading of 2026-11-17 (loop t9 merge, b with rule 121):_ the stored complement holds the engine's credit except the part owed back
    > beyond what the engine leaves unabsorbed — the notes' rest AND the stay's own credit of rule 121 (`noteCreditCuts.stayUnabsorbed`, set
    > only beside a complement cut). Before, the stay's own credit left over was read as owed beyond it: a direct stay whose offered solde
    > line paid an unpaid jam (15 € owed back) read the whole 15 € complement as unstored, and the next line sold asked nothing (identity
    > broken by 14 €). Test `stay-sequence-fuzz` (direct seed 1).
123. **A paid free line keeps its label** _(stabilisation loop t11, S11-1, 2026-11-17; completes rules 23, 102, 105, 116)_. A free (custom)
    line is keyed by its label (`custom:<label>`), and so is the money that paid it: a note (a card order of the guest app, a sale paid at
    once) and, on a platform stay, the collected arrival complement's `complementPaidSplit.lines`. Renamed in the fiche, the line kept its
    `lineId` but the money no longer found it: no figure moved (the commit asked 0 more), yet the arrival recap listed the 20 € line as still
    to pay and its lines no longer added up to its total. A fiche save that renames such a line is refused **409 `LINE_PAID_RENAMED`**
    (« Ligne déjà payée : son libellé ne change pas. »), on the save that keeps the pricing and on the priced save alike
    (`paidLineJudgment.paidLineRenameRefusal`, before any write); a change of case or spacing keeps the key and passes, an unpaid free line
    is renamed as before. The fiche's lock names those lines whatever the window (`editLock.paidCustomOptionIds`, the stored custom line
    ids whose key the claims name): their description is greyed with the caption « Déjà payée : libellé figé ». Rewriting the notes' and
    the split's keys on rename was not chosen: it changes stored history and the export's labels. Tests `custom-line-rename-paid`,
    `ExtrasSection.paid-custom-label`.
    _Reading, loop t12 S12-1 (2026-11-17)_: the same fiche save is also refused **409 `LINE_LABEL_TAKEN`** (« Libellé déjà utilisé sur
    ce séjour. », before any write) when it renames a free line onto the label of **another** free line of the stay, paid or not, under the same
    case- and space-insensitive key (`paidLineJudgment.labelTakenRefusal`): both lines would share one key, so the unpaid one read as paid and
    could be neither renamed back nor removed. A NEW line under an existing label keeps « (2) » (rule 94).

124. **Which articles sell with no stay is the families' own answer** _(owner decision of 2026-11-25; completes rules 47, 53, 88;
    `specs/gift-vouchers/gift-voucher-campaigns.md` rule 65, where the mock-up was folded)_.
    - **Each family declares it.** A family carries `readsStay` (true for `perPerson`, `perNight`, `perPersonPerNight`,
      `percentOfStay`, `perParticipantProgressive`; false for `fixed`, `perUnit`), and `familyKit.refusalsOf` answers
      `NEEDS_STAY` from that same flag. `articles.outsideSale(article)` is the one function that says whether an article can be
      sold to a customer with no stay: `{ sellable, code, reason }`, `code` ∈ `null | 'NEEDS_STAY' | 'NEEDS_FULFILMENT' |
      'INSURANCE'`. A family that reads the stay answers `NEEDS_STAY` with « Le prix « <label> » a besoin d’un séjour : il ne se
      vend pas seul. »; the cancellation insurance answers `INSURANCE` (« L’assurance annulation ne se vend qu’avec un séjour. »);
      a family the core does not own (today the hourly-resources plugin's `hourly`) is not read for a flag: it is sellable for the
      catalogue fields but answers `NEEDS_FULFILMENT` at the counter (a session is booked from the planning). The French labels of the price types move from the gift-voucher plugin to the core
      (`utils/pricing/articles/priceTypeLabels.js`) so the sentence is the same in every caller; they are the words of the fiches'
      « Type de prix » menu (« Prix fixe », « Par jour », « Dégressif participants »…), so the reason names the type just picked.
    - **The four copies go.** `externalArticleFields` (the fiche's « Vendable hors séjour », rule 88), `standaloneSale.requestsOf`
      (the counter, the outside visit), `suggestedArticles` (« Autre article », outside-booking-sas rule 11) and the gift-voucher
      `catalogueView` read `outsideSale`; none keeps a list of families. Their answers do not change, except the gift-voucher catalogue
      (rule 65 there) and the cancellation insurance: the catalogue already refused it, and now the fiche, the counter and the suggestions
      do too (an insurance priced « Prix fixe » used to read as `fixed` there). In production on 2026-11-25 (read-only check) the one
      insurance option was priced per night and not marked « vendable hors séjour »: nothing it sold changes.
    - **The fiche explains before the save** (owner choice, 2026-11-25). `GET /api/standalone-sales/sellability?kind=option|resource&
      priceType=…&showsPlanningCard=0|1&isCancellationInsurance=0|1` answers `{ sellable, code, reason }` for the draft, built by
      `makeArticle` from those fields and judged by `outsideSale` (admin; 400 on an unknown kind). The option and resource editors ask it
      when the price type, the planning card or the insurance flag changes, and `ExternalSaleFields` takes the answer as a `sellability`
      prop. Not sellable and unchecked → the switch is disabled (focusable, `aria-disabled`) and its helper reads the reason; not sellable
      but already checked (a row saved before) → the switch stays active so it can be unchecked, the helper shows the reason in the error
      colour followed by « Décocher pour enregistrer. », and the save stays refused **422 `NEEDS_STAY`** with that same reason until
      it is unchecked (never unchecked by the server). While the answer is pending the switch keeps its last state for the same article; opening another article, or closing the panel,
      drops the previous answer.

125. **A save of a stored stay always keeps its sold lines** _(owner decision of 2026-11-28, loop r2 R2-7; widens the reading of rules 13, 74
    and 93 of 2026-11-15, which kept them only on the sale pipelines)_. Every quote of a stored stay (`quoteKind` reservation, a stay id) — statement
    edit (commission, brut, tax), OTA mail intake, discount, dates, party, any plain save of the fiche — reads the articles of the stay's stored lines
    even when the lodging no longer offers them (`pricingInputModel`: `soldArticles` joined to the catalogue for every stored stay, no longer only
    `storedStaySale`), so each sold line stays at its sale price and the arrival complement keeps asking its money. Only a NEW line of an article the
    lodging no longer offers stays refused (400 `ARTICLE_NOT_OFFERED`, rule 74). The hourly `soldFrozen` lock stays scoped to the sale pipelines.
    The sold articles are merged only while the stay stays in the lodging it was sold in: moving it to another lodging re-applies that lodging's catalogue, so a
    line the new lodging does not sell leaves with its contribs (`reservation-save-keeps-pricing.md` rule 20). Accepted, not refused: through the fiche or the API
    the quantity of a sold line of such an article may be raised (22282: 1 → 2 gives 160 €); only the sale pipelines refuse an extra unit as a new sale. Owner
    check pending on whether growth must be refused on the plain save too.
    Tests: `tariff-refresh-keeps-line-contribs.unit.test.js` (move), `price-gate.unit.test.js` (4 past stays re-captured 2026-11-28; stay 14's quote total 777.70 → 857.70, options 50.50 → 130.50,
    complement 0 → 50.50, over-collected 29.50 → 0: the production stay stores 807.20 with its 80 € line, so the recomputation now agrees with what was sold), and
    `platform-statement-keeps-sold-lines.unit.test.js`.
126. **A plan bucket short of its lines does not list an adjustment** _(loop r3 prod-data-r3-3, 2026-11-29; completes rule 91)_. The « Complément d’arrivée »
    adjustment line is `arrivalBucket − arrivalListed − max(0, planLines − planBucket)`: when the stored plan bucket (`planCents`, acompte + solde) is below
    the sum of the lines the detail puts in the plan (an earlier decimal-quantity correction: stay 22336 stores a plan of 1 732,20 and an arrival of
    60,40 on 1 792,60 of lines), the difference is plan lines collected at the arrival, not an extra line, so the detail never lists more than the stay
    costs. A stay with no plan bucket stored keeps rule 91 as it was. Test: `sale-detail-plan-covers-its-lines.unit.test.js`.
    *Reading of loop r4 R4-5 (2026-11-29):* the adjustment also leaves out a CLOSED plan's rest (`installmentPlan.restOfPlan`, direct-installments rule 58, sent as
    `stored.planRestCents`): the plan lines already carry that money, so listing it again as « Complément d’arrivée » overstated the stay (1 962,40 on 1 834,20 for
    stay 22306). `storedPlanBucketCents` is unchanged. Test: `sale-detail-closed-plan-rest.unit.test.js`.

127. **A line discount of another shape is refused, never read as zero** _(loop r4 R4-6, 2026-11-29; completes rule 39)_. In `PATCH /extras/:ref`,
    `discount: null` and `{ amount: 0 }` remove a line's discount; `{ amount }` / `{ percent }` set one. A `discount` that is not an object holding a
    finite `amount` or `percent` (`{ type, value }`, `{}`, a string) answers 400 `INVALID_DISCOUNT` and the stored discount is untouched
    (`lowerLine`). Test: `server/src/tests/extra-sale-discount-shape.unit.test.js`.

128. **The formula guards judge source code, never a build output** _(loop r4 suites-ci-11, 2026-11-29; completes rule 66)_. The guards' `sources()` walked
    every `.js` under `server/src`, including the minified guest-app bundles in `plugins/guest-app/apps/*/dist` that a checkout keeps after a release
    build; their sRGB `/1.055` matched the VAT guard and the server suite went red locally. `helpers/formulaSources.js` (shared by the suite and
    `regenerateFormulaAllowLists.js`) skips `dist` as it skips `tests` and `node_modules`. Test: `no-duplicate-formulas.unit.test.js`.
129. **A paid line keeps the share of the stay discount it carried** _(loop 2 finance-devis-b6, 2026-12-09; completes rules 16 and 40)_. With the
    « Remise % » aimed at `extras` or `all`, a line is paid while the discount covers it; rule 40's « a paid line is never discounted after the
    fact » meant a line paid at its full price. Every save now stores, on each line, the share it carried (`stayDiscountShareCents`, written by
    `bookingLinesModel` from the quote line, 0 for an offered line) and `lineFacts` reads it back. A line with `settledCents > 0` and a stored share
    stays IN the discount's base but OUT of its allocation and keeps exactly that share (clamped to its net), the other covered lines sharing
    the rest of the requested amount. Result: an untouched re-save after the acompte / solde returns the price it had (single and composed fiches;
    670 → 680 and 1250 → 1260 no longer happen). A line paid before the discount was typed has no share and stays undiscounted. Stays saved before
    this rule hold no share: their first save keeps today's behaviour (paid lines undiscounted), after which they carry theirs. Tests:
    `legacy-discount-paid-line-resave.unit.test.js`, `composed-stay-paid-line-discount-share.unit.test.js`.
    The frozen share survives a lowered or zero discount (the discount taken can exceed the one typed: the line keeps what it carried), and a change of the
    discount's target to `nights` drops it (nothing is left for a line to carry). The column is `stayDiscountShareCents INTEGER NOT NULL DEFAULT 0` on the
    three line tables, added idempotently with no backfill (loop 2 decisions-b1).
130. **The quote serves each resource line's `unitMultiplier`; the fiche never recounts people and nights** _(loop dec3 architecture-1, 2026-12-26)_. Every
    `resourceLines[]` entry of the quote carries `unitMultiplier`, the billed units of ONE quantity on that stay (`articles.getTypeMultiplier`: 1 for a flat
    price, persons for `per_person`, nights for `per_night`, persons × nights for `per_person_per_night`). The fiche's « Qté » field shows
    `quantity × unitMultiplier` and stores the typed figure ÷ it (4 decimals), as before: the stored quantity and the price do not move by a cent. The client
    helper `getQuantityMultiplier` and its persons × nights product are gone; while the quote is pending or has not priced the line yet, the field of a per-person / per-night / per-person-per-night resource is locked (a figure typed against a stale multiplier would store a wrong quantity); until the first quote lands, that locked field shows the stored base quantity. Tests:
    `resource-unit-multiplier.unit.test.js`, `ExtrasSection.unit-multiplier.test.jsx` (also the guard « no persons × nights in `client/src` »).

131. **A processor-priced insurance line is cut in two for the VAT** _(loop dec3, insurance-8, 2026-12-26; specs/payments/cancellation-insurance.md rule 36)_. The VAT step takes the premium (class `insurancePremium`, 0 %) and the margin (class `insuranceMargin@<rate>`, the rate stored with the line) out of the options group and cuts them apart with the same `vatOf`; `optionsNetPrice` / `optionsVatAmount` stay the whole options family, `quote.insuranceVat` gives the parts, `vatRecap.vatByRateOf` prints them at their rates, the sale detail cuts each such line in two VAT parts. The split is stored on `reservation_options` (`insurancePremiumCents`, `insuranceMarginVatRate`) and frozen with the line. Tests: `server/src/tests/insurance-vat-split.unit.test.js`.

## 4. Architecture

> **Fat backend, thin frontend.** Every amount, status, discount share and grouping in this spec is computed
> on the server. The client renders `saleDetail` and quotes.

### 4.0 Design patterns

| Pattern | Where | Why, in one line |
|---|---|---|
| **Strategy + registry** | `articleFamilies`, `articleFulfilment` (rules 47, 49) | one generic formula per pricing family, and plugins add a family without touching the core |
| **Factory** | `makeArticle(catalogueRow)` (rule 47) | an article is configuration, not code: a new article is a catalogue row, never a new module |
| **Façade (head component)** | `server/src/domains/pricing/utils/pricing/articles/index.js` (rule 47) | the rest of GuestFlow sees one Articles interface, so families can change without touching any caller |
| **Tagged amounts** | `TaggedAmount` → VAT component (rules 61-62) | producers say what an amount is; one component decides its VAT, so VAT exists once |
| **Adapters for outputs** | `AccountingOutput` exporters (rule 63) | one neutral journal, one adapter per file format, no exporter recomputes money |
| **Ports & adapters / repository** | `server/src/domains/reservations/ports/*`, plugin adapters (rule 48) | components stay pure and testable; the DB, Qonto and plugins sit behind a few plain functions |
| **Pipeline** (steps with `requires` / `provides`) | `server/src/domains/pricing/utils/pricing/pipeline.js`, `server/src/domains/pricing/utils/pricing/pipelines.js` (rules 52-54) | a use case runs only the steps it needs, and a missing input fails when the pipeline is built, not on a guest's request |
| **Observer / domain events** | `eventBus` events of rule 55 | e-mail, calendar and push react to a sale without the sale depending on them |
| **Settings provider** | `SettingsProvider.for(componentId, scope)` (rule 50) | one way to parameterise every component, with its own schema and validation, instead of reading property rows |

All of it is plain CommonJS functions and objects (rule 56).

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/domains/pricing/utils/pricing/` | `nights.js`, `extraGuests.js`, `touristTax.js` | C | owner component 1, split in three (rules 3, 7-9) — moved from `pricing.js` l. 186-1400, 1736-1784, 2427-2539, 1354-1393 |
| `server/src/domains/pricing/utils/pricing/` | `server/src/domains/pricing/utils/pricing/steps/extras.js`, `server/src/domains/pricing/utils/pricing/allowances.js` | C | owner component 2 (rules 10-14, 26, 41) — moved from l. 315-480, 625-1180, 1838-2299 |
| `server/src/domains/pricing/utils/pricing/` | `platformPrice.js`, `discounts.js`, `server/src/domains/pricing/utils/pricing/steps/vat.js`, `totals.js` | C | owner component 3 (rules 15-17, 39-40) — moved from l. 2300-2606 plus `grossFromNet` |
| `server/src/domains/pricing/utils/pricing/` | `server/src/domains/pricing/utils/pricing/stayClock.js` | C | STAY CLOCK `phaseOf` (rules 20, 44-46), consulted by every other component through the resolver |
| `server/src/domains/pricing/utils/pricing/` | `schedule.js`, `settlement.js` | C | owner component 4 (rules 18-23, 37) — moved from l. 2615-3139 plus `complementBuckets`, `checkoutComplement`, `arrivalSasPlan`, `departureSasPlan`, `midStayExtras` routing |
| `server/src/domains/pricing/utils/pricing/` | `server/src/domains/pricing/utils/pricing/compose.js`, `money.js` | C | rule 4 composition (= `stayQuote` + `shape`); rule 38 helpers |
| `server/src/domains/pricing/utils/pricing/articles/` | `index.js` (head), `registry.js`, `server/src/domains/pricing/utils/pricing/articles/makeArticle.js`, `families/{fixed,perUnit,perNight,perPerson,perPersonPerNight,percentOfStay,perParticipantProgressive}.js` | C | Articles head, family registry, instance factory, core families (rule 47) |
| `server/src/domains/pricing/utils/pricing/vat/` | `index.js` (`vatOf`, `resolveRate`), `server/src/domains/pricing/utils/pricing/vat/settingsSchema.js` | C | the VAT component (rules 61-62); replaces the five VAT copies |
| `server/src/domains/finance/utils/accounting/` | `accountingOutput.js`, `legacyBucketSplit.js`, `exporters/{csvJournal,salesJson,synthesis}.js` | C (PR B) | rule 63; `plugins/accounting-export` keeps its routes, account plan and settings and calls these |
| `server/src/domains/pricing/utils/pricing/` | `server/src/domains/pricing/utils/pricing/articleFulfilment.js` | C | fulfilment registry (rule 49) |
| `server/src/domains/pricing/utils/pricing/` | `server/src/domains/pricing/utils/pricing/pipeline.js`, `server/src/domains/pricing/utils/pricing/pipelines.js`, `steps/*.js` | C | `buildPipeline`, the five use cases, one step per component (rules 52-54) |
| `server/src/domains/reservations/ports/` | `server/src/domains/reservations/ports/stayRepository.js`, `server/src/domains/reservations/ports/catalogueProvider.js`, `server/src/domains/reservations/ports/paymentLedger.js`, `server/src/domains/reservations/ports/settingsProvider.js` | C | the core adapters of rule 48; `settingsProvider` maps today's columns (rule 50) |
| `utils/` | `server/src/domains/payments/utils/standaloneSale.js`; `server/src/domains/payments/models/standaloneSalesModel.js`; `server/src/domains/payments/controllers/standaloneSalesController.js` | C (PR C) | the external sale (rule 53) |
| `utils/` | `pricing.js` | T | becomes the wrapper + re-exports (callers unchanged until they migrate) |
| `models/` | `server/src/domains/reservations/models/pricingInputModel.js` | C | the loader: property, rules, VAT regime, catalogue, platform tax rows, installments, split receipts, stored lines; takes the phase from `stayClockModel` |
| `models/` | `server/src/domains/reservations/models/stayClockModel.js` | C | `phaseForReservation(id, now)` — the only resolver of the stay phase (rule 44) |
| `models/` | `server/src/domains/reservations/models/extraSalesModel.js` | C | writes appended lines with moment/status/source/discount, bucket columns, history |
| `utils/` | `extraSale.js` | C | `quote` / `sell` orchestration (rules 27-30); `unmarkArrival` undoes a false start (rule 103 b) |
| `models/` | `server/src/domains/reservations/models/reservationsModel.js` | C | `extrasCarvedOut(id)` — the one judge of where a sold line is collected (rule 103 a) |
| `utils/` | `server/src/domains/reservations/utils/saleDetail.js` | C | the read model of rule 31 |
| `server/src/domains/pricing/utils/pricing/` | `server/src/domains/pricing/utils/pricing/storedSaleFigures.js`, `server/src/domains/pricing/utils/pricing/steps/storedExtraGuests.js`, `server/src/domains/pricing/utils/pricing/steps/storedTouristTax.js` | C (PR C) | rule 8: the records a sale reads EXTRA GUESTS and TOURIST TAX from (their keys, their basis, the row check) and the two `staySale` steps that read them |
| `utils/` | `server/src/migrations/pricingStoredFiguresMigration.js` | C (PR C) | rule 8: the two record columns and their backfill (once after boot: `index.js`, the replay, the gate's recompute) |
| `utils/` | `server/src/domains/finance/utils/receiptLineSplits.js` | C (loop t1 B-4) | rule 99: freezes, per payment day of a stay the readers serve, the sale lines its receipts are cut over (`freezeStay`, called by `paymentAllocationsSync.syncStay`); the journal reads the rows through `accountingModel.frozenSplitsOf` → `receiptCutOf` |
| `utils/` | `server/src/domains/reservations/utils/departureChargeLines.js` | C (PR C) | rule 90.2: the departure charges as custom lines — their single writer (`syncDepartureChargeLines`, called by `writeEndOfStayDetail`) and the clause every reader of the custom lines appends (`notDepartureCharge`) |
| `controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | `calculatePrice`/`createStay`/`applyUpdate` call the loader + COMPOSE; a sold stay's product addition goes to `extraSale`; `beforeArrival`, `orderGrowth`, `exactMergedTotals` removed (PR C) |
| `controllers/` | `server/src/domains/reservations/controllers/extraSalesController.js` | C | the endpoints of §4.3 |
| `models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | `planArrivalSas`/`planDepartureSas`/`commit*Sas` delegate pricing to `extraSale` and buckets to SETTLEMENT; `settleOrderNoteBeforeArrival`, `keepStay` removed |
| `utils/` | `server/src/domains/reservations/utils/storedReservationQuote.js` | T | `pinOrderGrowth` removed; `storedStayPrice` added |
| `server/src/domains/pricing/utils/pricing/` | `server/src/domains/pricing/utils/pricing/storedLines.js` | T (loop t15 S15-3, S15-4; t16 S16-3; t17 O-V17-1: `isPricedCustomLine`, the one rule of a priced free line — engine, numbering, matcher, writer, devis) | `numberRepeatedCustomLines`: the one numbering of repeated free labels (rule 94 reading 2026-11-17, loop t15) — the fiche's save and preview, the creation and the devis writes; a line the engine drops (blank label, no amount) is left as it is and takes no label |
| `models/` | `server/src/domains/devis/models/devisModel.js`, `server/src/domains/devis/models/devisQuoteModel.js` | T (loop t15 S15-3) | `computeQuote` numbers a devis's repeated free labels with `numberRepeatedCustomLines`, so its conversion copies numbered lines |
| `controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T (loop t15 S15-2) | `midStayWindowBaselines`: the window's arrival floors and engine baseline, shared by the save (`enterMidStayExtrasWindow`) and the preview (`previewRoutedLines`) — rule 102 reading 2026-11-17 |
| `utils/` | `server/src/domains/reservations/utils/storedCustomLines.js` | T (loop t13 S13-1) | `renamedCustomLineFacts`: a renamed free line's engine facts (discount, moment, sale date) move to its new text, on the save and on its preview (rule 79 reading 2026-11-17); `customOptionTexts` returns the row's `lineId` |
| `utils/` | `server/src/domains/reservations/utils/storedCustomLines.js` | T (loop t16 S16-3) | `matchStoredCustomLines`: a line the caller appends (`newLine`) is never a stored row; `withoutRemovedLineFacts`: a new line never reads a removed row's facts under its key (save and preview) (rule 94 reading 2026-11-17, loop t16); `pricedCustomLinesNamingRows`: the save's writer takes the row the judges' matcher chose for each posted line (rule 79 reading 2026-11-18, loop t17 D17-1) |
| `server/src/domains/pricing/utils/pricing/steps/` | `server/src/domains/pricing/utils/pricing/steps/extras.js` | T (loop t16 S16-1) | a unit override is read under an article id or a line key only; a line without a line key reads its article's (rule 94 reading 2026-11-17, loop t16); priced free lines are `storedLines.isPricedCustomLine` (loop t17 D17-1, O-V17-1) |
| `models/` | `server/src/domains/reservations/models/bookingLinesModel.js` | T (loop t17 D17-1) | `insertCustomOptions` takes each line's row from `matchStoredCustomLines` (no text comparison of its own); the SAS marker rides its row id (`sasOriginCustomLabels` carries it); `deleteCustomOptions` returns every row (rule 79 reading 2026-11-18, loop t17) |
| `utils/` | `server/src/plugins/sdk/midStayOrderCommit.js` | **removed** (PR C, C30 done 2026-11-13) | replaced by `extraSale`; the line merge, persons ceiling and remainder delta moved to `utils/stayOrderLines.js`; `coreModule('midStayOrderCommit')` is a thin alias (`server/src/plugins/sdk/midStayOrderCommit.js`: `priceOrder` → `extraSale.quote`, `commitOrder` → `extraSale.sell`, `mergeOrderLines`; Q-C10) |
| `utils/` | `server/src/domains/reservations/utils/sasOptionSale.js`, `server/src/domains/reservations/utils/complementPaidSplit.js` (`prepaidNetter`), `server/src/domains/reservations/utils/arrivalPaymentDetail.js`, `server/src/domains/payments/utils/paymentLinkItems.js` | T → removed / thinned (PR B) | read `saleDetail`, SETTLEMENT and VAT instead of re-deriving |
| `utils/` | `server/src/domains/finance/utils/financeCalcs.js`, `touristTaxReportModel` | T (PR B) | call TOURIST TAX directly |
| `plugins/accounting-export/` | `server/src/plugins/accounting-export/accountingModel.js`, `server/src/plugins/accounting-export/accountingExport.js`, `synthesis.js`, `controller.js` | T (PR B) | entry builders replaced by `AccountingOutput`; the plugin keeps routes, account plan, platform accounts and settings (delivered: `server/src/plugins/accounting-export/accountingModel.js` is the read model, the other three bind the core exporters to the account plan) |
| `server/src/domains/pricing/utils/pricing/refunds/` | `server/src/domains/pricing/utils/pricing/refunds/journal.js` | C (PR B) | the avoir, requalification, indemnity-share and closing entries of a refund (rules 63-64) |
| `plugins/sdk/` | `server/src/plugins/sdk/createContext.js`, `registry.js`, `server/src/plugins/sdk/coreModules.json` | T | `ctx.articleFamily`, `ctx.articleFulfilment`, `ctx.slotAvailability`; SDK exposes `extraSale`, `saleDetail`, `stayClock` instead of `midStayOrderCommit` |
| `plugins/hourly-resources/` | `pricing.js`, `server/src/plugins/hourly-resources/hourlyPricing.js`, `scheduler.js`, `server/src/plugins/hourly-resources/schedulingModel.js`, `server/src/plugins/hourly-resources/sasStep.js`, `server/src/plugins/hourly-resources/bookingPricing.js` | T | one HOURLY TARIFF registered as the `hourly` family; `scheduler`/`schedulingModel` read it; `sasStep.complementItems` → requests; `bookingPricing` VAT → VAT unit |
| `plugins/hourly-resources/` | `server/src/plugins/hourly-resources/slotAvailability.js`, `server/src/plugins/hourly-resources/bathFulfilment.js` | C (PR B) | `SlotAvailabilityProvider` and the `hourly-slot` FULFILMENT adapter (rules 48-49) |
| `plugins/sdk/` | `server/src/plugins/sdk/eventBus.js` | T (PR B) | the events of rule 55 added to `EVENTS` |
| `plugins/guest-app/` | `server/src/plugins/guest-app/controllers/ordersController.js`, `server/src/plugins/guest-app/controllers/arrivalOrdersController.js`, `server/src/plugins/guest-app/controllers/shopController.js`, `server/src/plugins/guest-app/sellable.js`, `index.js` | T (PR C) | judge = `extraSale.quote`; commit = `extraSale.sell`; order lines keep `reservationLineId` |
| `plugins/sas/` | `controller.js`, `server/src/plugins/sas/arrivalRecap.js`, `server/src/plugins/sas/departureRecap.js` | T (PR B) | recap = `saleDetail` + SETTLEMENT |
| `database.js` | `database.js` | T | idempotent migration of §5 |
| `utils/` | `server/src/shared/statementCache.js` | C | one compiled statement per SQL text and handle, emptied on a schema change, bounded (rule 48, reading of 2026-11-18); `database.js` installs it last |
| `server/src/domains/pricing/utils/pricing/articles/` | `index.js` (`outsideSale`), `server/src/domains/pricing/utils/pricing/articles/familyKit.js` (`refusalsOf` reads `readsStay`), `families/*.js` (`readsStay`), `server/src/domains/pricing/utils/pricing/articles/priceTypeLabels.js` (new) | C/T | rule 124: the one answer to « can this article sell with no stay »; the French price-type labels moved here from the gift-voucher plugin |
| `utils/` | `server/src/domains/payments/utils/externalArticleFields.js`, `server/src/domains/payments/utils/standaloneSale.js` (`requestsOf`), `suggestedArticles.js` | T | rule 124: the three copies of the families list replaced by `outsideSale`; `requestsOf` loses its `families` option (no caller passed it) |
| `controllers/`, `routes/` | `server/src/domains/payments/controllers/standaloneSalesController.js` (`sellability`), `standaloneSales.js` | T | rule 124: `GET /api/standalone-sales/sellability`, beside `vat-rates` |
| `tests/` | `server/src/tests/outside-sale-single-rule.unit.test.js` | C | rule 124: every price type × planning card × insurance, the four callers agree, the endpoint |
| `scripts/` | `scripts/pricing-replay.mjs` | C | rule 34 |
| `scripts/price-gate/` | `scripts/price-gate/anonymise.js`, `scripts/price-gate/figuresOf.js`, `scripts/price-gate/recompute.js`, `scripts/price-gate/buildFixture.mjs`, `scripts/price-gate/moveProof.js`, `scripts/price-gate/move-proof.mjs` | C (PR A) | rule 68 fixture builder and shared recompute; rule 73 move proof |
| `tests/` | `server/src/tests/price-gate.unit.test.js`, `server/src/tests/helpers/priceGateCompare.js`, `fixtures/price-gate/{inputs,expected,allowlist}.json` | C (PR A) | rule 68 gate, cent-exact, owner-reviewed allowlist |
| `tests/` | `pricing-<unit>.unit.test.js` (one per unit and per family), `articles-head-contract`, `article-family-contract`, `vat-component`, `accounting-output-replay`, `no-duplicate-formulas`, `article-fulfilment-contract`, `pipeline-composition`, `settings-provider`, `stay-clock-model`, `stay-clock-single-source`, `extra-sale-<seller>.unit.test.js` ×3, `server/src/tests/standalone-sale.unit.test.js`, `server/src/tests/sale-detail.unit.test.js` | C | rules 43, 57 |

### 4.2 Client side

_Rewritten 2026-11-15 (stabilisation loop t1, UI-3) to the files PR B and PR C shipped. T = touched, C = created._

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `components/` | `client/src/components/SaleDetailList.jsx` | C | generic: renders `saleDetail` lines with source, status and discount chips (`StatusBadge`), grouped by article (`groups`); the « Moment » menu of a line the server serves `movable` (rule 95) — the fiche, both SAS, the devis view |
| `components/` | `client/src/components/AddProductDialog.jsx` | C | « Ajouter un produit » (`FormDialog`): product, quantity, the server's price and moment, sells at the accepted price (`payment: 'later'`) |
| `components/` | `client/src/components/ExtraSalesPanel.jsx` | C | « Ventes du séjour » of a saved stay: `SaleDetailList` + `AddProductDialog`, the moment menu; seeded with the fiche's `saleDetail` (`initialDetail`), `locked` (closed fiche or closed mid-stay window), `heldReason` (writes held on a dirty fiche), `onChanged` (the fiche's quiet re-read), an error with « Réessayer » when it reads alone (rule 101) |
| `components/` | `client/src/components/StaySalesSection.jsx` | C | the SAS sections « Ventes du séjour — au départ » and « Déjà payé » (rule 32), « Percevoir maintenant » / « Offrir »; SDK client export (2.30.0) |
| `components/` | `client/src/components/SuggestedArticlesStep.jsx` | C | « Proposés à l'arrivée »: suggestion chips, « Autre article » search, steppers; SDK client export (2.32.0) |
| `components/` | `client/src/components/SalePaymentLink.jsx` | C | the payment-link block of a sale outside a stay (mint, copy, e-mail on click, withdraw); SDK client export (2.32.0) |
| `components/` | `client/src/components/StandaloneSaleDialog.jsx` | C | « Vente hors séjour »: articles, quantity, client, payment (tenders or link); reuses `FormDialog`, `SaleDetailList`, `TenderLines` |
| `components/` | `client/src/components/StandaloneSalesTodayCard.jsx` | C | « Ventes hors séjour · aujourd'hui » of Suivi financier, its « À rembourser » block and « Vente hors séjour » (only when given `onNewSale`: on a phone the page carries the button) |
| `components/` | `client/src/components/ExternalSaleFields.jsx` | C | « Vendable hors séjour » and the class VAT rate on the article forms |
| `components/` | `client/src/components/TenderLines.jsx`, `client/src/components/PricingSummary.jsx`, `client/src/components/reservation/FinanceSection.jsx`, `client/src/components/reservation/RefundDialog.jsx` | T | the tender lines of a document; the « Réduction sur » selector (Nuits / Articles / Tout); the open refund obligations; « Carte » as a refund means |
| `hooks/` | `client/src/hooks/useExternalVatRates.js` | C | the class rates of `GET /api/standalone-sales/vat-rates` |
| `constants/` | `extraSale.js` | C | the selector and moment words |
| `utils/` | `client/src/utils/applyQuoteToForm.js`, `client/src/utils/arrivalLineKey.js`, `client/src/utils/bookingFormHydration.js` | T | the fiche form reads the line keys of rule 85 and the later lines (`hydrateLaterLines`) |
| `utils/` | `client/src/utils/ficheQuoteBody.js` | C (loop t16 S16-2) | the ONE quote request of the fiche (`ficheQuoteBody`) and its line payloads — live preview, save-time quote, « Actualiser les tarifs », ledger re-quote (rule 94 reading 2026-11-17, loop t16); a free line typed and not yet saved is sent `newLine` (S16-3, VS16-1: the page remembers the keys its saves stored); `bookingFormHydration.frozenUnitPrices` keys catalogue lines only (S16-1) |
| `pages/` | `client/src/pages/ReservationPage.jsx` | T (loop t17 UI17-1, S17-1) | the ledger re-quote builds its body when sent (no cached body; `lastQuoteAskedLinesRef` keeps only the catalogue lines a live quote was asked with); `settleSavedFiche`: the ONE post-save sequence of the stay and devis saves that keep the fiche open (baseline, then adoption) (rule 94 reading 2026-11-18, loop t17) |
| `pages/` | `client/src/pages/ReservationPage.jsx`, `client/src/pages/FinancePage.jsx`, `client/src/pages/PlanningPage.jsx`, `client/src/pages/OptionsResourcesPage.jsx`, `options/*`, `client/src/pages/settings/SettingsSuggestedArticlesSection.jsx` | T / C | the fiche panel; the « Vente hors séjour » bar icon of Suivi financier (rule 88: a `PageActionBar` action); the visit dialog on the planning; the article forms; the « Proposés à l'arrivée » settings tab |
| `plugins/sas/` | `client/src/plugins/sas/ReservationSasDialog.jsx`, `client/src/plugins/sas/arrivalDraft.js`, `client/src/plugins/sas/departureDraft.js` | T | recaps render `SaleDetailList` / `StaySalesSection` |
| `plugins/guest-app/` | `client/src/plugins/guest-app/SasArrivalOrdersStep.jsx`, `client/src/plugins/guest-app/guestAppApi.js`, `index.js` | C / T | the SAS step « Commandes Mon séjour » (rules 71, 87) |
| `plugins/hourly-resources/` | `client/src/plugins/hourly-resources/ResourceArrivalDialog.jsx`, `client/src/plugins/hourly-resources/useVisitQuote.js`, `ResourceBookingDialog.jsx`, `client/src/plugins/hourly-resources/BookingPaymentFields.jsx`, `client/src/plugins/hourly-resources/PlanningResourceCard.jsx`, `planningDays.js` | T / C | the visit's mini SAS (outside-booking-sas §6) |
| `plugins/sdk/` | `index.js` | T | the client exports `StaySalesSection`, `SuggestedArticlesStep`, `SalePaymentLink` |
| `apps/guest/` (guest-app plugin) | `server/src/plugins/guest-app/apps/guest/src/components/PaymentChoice.jsx`, `server/src/plugins/guest-app/apps/guest/src/components/SlotGrid.jsx`, `server/src/plugins/guest-app/apps/guest/src/components/DeliveryTimeChips.jsx`, `server/src/plugins/guest-app/apps/guest/src/components/CartBody.jsx`, `server/src/plugins/guest-app/apps/guest/src/components/OrderCard.jsx`, `server/src/plugins/guest-app/apps/guest/src/components/BreakfastSheet.jsx`, `server/src/plugins/guest-app/apps/guest/src/hooks/useCart.jsx`, `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx`, `server/src/plugins/guest-app/apps/guest/src/pages/BathPlanPage.jsx` | T | card first and preselected (guest-app rule 86), the slot grid's greyed days and opening bar, the delivery chips; labels from the server |

**Component reuse:** consumed `FormDialog`, `StatusBadge`, `PageActionBar`, `ConfirmDialog`; created
`SaleDetailList` (three screens and the guest app read the same payload); nothing specific.

**Delivered by PR B** (pass 4, skills `apple-design` and `impeccable` loaded): `client/src/components/SaleDetailList.jsx` (the payload as a list, a « moment » menu on an unpaid line, 44 px targets, stacked on `xs`), `client/src/components/AddProductDialog.jsx` (`FormDialog`: product, quantity, the server's price and moment, sells at the accepted price), `client/src/components/ExtraSalesPanel.jsx` (« Ventes du séjour » on a saved stay), and the « Réduction sur » selector (Nuits / Articles / Tout) of the finance card. The client computes nothing. Vitest: `SaleDetailList.moment`, `AddProductDialog.quote`; Playwright `e2e/specs/reservations/extra-sale.spec.js` at 390 and 1280 px.

| `hooks/` | `client/src/hooks/useOutsideSellability.js` (new), `api.js` (`getOutsideSellability`) | C | rule 124: asks the sellability of the draft when the price type, the planning card or the insurance flag changes |
| `components/` | `client/src/components/ExternalSaleFields.jsx` | T (generic) | rule 124: `sellability` prop, the switch inert-but-focusable or kept active with « Décocher pour enregistrer. » |
| `client/src/pages/options/` | `client/src/pages/options/OptionEditorPanel.jsx`, `client/src/pages/options/ResourceEditorPanel.jsx` | T | rule 124: fetch the answer and pass it down |
| `client/src/components/__tests__/` | `client/src/components/__tests__/ExternalSaleFields.sellability.test.jsx` | C | rule 124 |
| `client/src/hooks/__tests__/` | `client/src/hooks/__tests__/useOutsideSellability.answer.test.jsx` | C | rule 124 (asks again on a changed draft, drops another article's answer) |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| POST | `/api/reservations/:id/extras/quote` | `{ requests:[{ articleRef, quantity, persons?, mornings?, sessions?, offered? } \| { articleRef: 'custom', label, amount, quantity? }], payment: 'later'\|'card'\|'cash' }` | `{ lines:[…priced, collectAt, status], buckets:{ arrival, departure, plan }, totalCents, refusals:[] }` | no write |
| POST | `/api/reservations/:id/extras` | same + `acceptedTotalCents` | `{ saleDetail, paymentLink? }` | 409 `PRICE_CHANGED` if the re-quote differs |
| PATCH | `/api/reservations/:id/extras/:ref` | `{ collectAt?, offered?, discount?:{percent\|amount}, forceOverpayment? }` (`ref` = `option:<lineId>` / `resource:<lineId>` / `custom:<lineId>`) | `{ saleDetail }` | 409 `LINE_PAID`, 409 `OVERPAID` (rule 23), 409 `LINE_REFUNDED` (rule 108), 409 `MOMENT_NOT_AVAILABLE` for a move to the departure before the arrival (rule 95); journaled. Each `saleDetail.lines[]` carries `moments: ('arrival'\|'departure')[]` and `movable: boolean` (rule 95) |
| DELETE | `/api/reservations/:id/extras/:ref` | — (same `ref`) | `{ saleDetail }` | an unpaid line taken off the stay through the fiche's save; 409 `LINE_PAID`, 409 `ARRIVAL_EXTRAS_FROZEN`; journaled `lineRemoved` (pass 3g) |
| GET | `/api/reservations/:id/sale-detail` | — | `saleDetail` | also embedded in `GET /sas` and the fiche payload |
| PUT | `/api/reservations/:id` (existing) | `discountTarget` added (`nights` default); `discountAmountCents` (positive integer, else none; absent keeps the stored one) | unchanged | rule 16 |
| GET / PUT | `/api/reservations/:id` (existing) | — | GET adds `refundedLoweredLines: [{ key, table, lineId }]` | rule 108: PUT answers 409 `LINE_REFUNDED` on a line that list names; the SAS recap lines add `offerLocked`. Rule 113: PUT's 409 `OVERPAID` carries `overpaymentLines`, `overpaymentMethod` and `overpaymentCash` (the ledger row's `refundPrefill`), the paid-line judgment's too. Rule 114: the quote's and the stored summary's custom lines carry `key`. Rule 123: GET's `editLock` adds `paidCustomOptionIds: number[]`; PUT answers 409 `LINE_PAID_RENAMED` on a paid free line renamed |
| guest-app | `/public/v1/stay/…/orders` (existing) | unchanged shape | unchanged shape | implementation moves to `extraSale` (PR C) |
| GET | `/api/standalone-sales/sellability?kind=option\|resource&priceType=&showsPlanningCard=0\|1&isCancellationInsurance=0\|1` | — | `{ sellable, code, reason }` | rule 124; admin; 400 `INVALID_KIND` on an unknown kind |
| POST | `/api/standalone-sales/quote` | `{ requests[], payment }` | `{ lines[], vatByRate[], totalCents, refusals[] }` | `externalSale` pipeline, no write (PR C) |
| POST | `/api/standalone-sales` | same + `acceptedTotalCents`, `customer?:{name, email}` | `{ sale, paymentLink? }` | records `standalone_sales` (PR C) |

## 5. Data model

Columns added to `reservation_options`, `reservation_resources`, `reservation_custom_options` (idempotent
`ALTER TABLE … ADD COLUMN` in `database.js`):

| Column | Type | Default | Meaning |
|---|---|---|---|
| `source` | TEXT | `'fiche'` | `fiche` \| `shop` \| `sas` \| `intake` \| `devis` |
| `collectAt` | TEXT | NULL | `plan` \| `platform` \| `arrival` \| `departure`; NULL = legacy, derived by `legacyCollectAt` |
| `collectAtDefault` | TEXT | NULL | the moment STAY CLOCK gave when the line was written (rule 46); equals `collectAt` unless the operator changed it |
| `soldAt` | TEXT | NULL | when the line was sold (allocation and allowance order) |
| `settlementRef` | TEXT | NULL | `link:<id>` \| `settlement:<id>` \| `note:<key>`; what a line settled is Σ of its `payment_allocations` (rule 74), not a column |
| `discountCents` | INTEGER | 0 | the line's share of a stay discount (rule 40) or its own line discount (rule 39) |
| `stayDiscountShareCents` | INTEGER | 0 | the part of the stay discount (« Remise % » on `extras` / `all`) the line carried when last priced; a paid line keeps it (rule 129) |
| `allowanceUsed` | TEXT (JSON) | NULL | free units / minutes this line consumed |
| `orderRef` | TEXT | NULL | guest-app `order:<id>:<line>` (replaces `orderChargeKey` and description matching); not backfilled in PR B (J-7 code, PR C) |
| `articleRef`, `family`, `label` | TEXT | NULL | the snapshot of what was sold (rule 74): `option:<id>` / `resource:<id>` / `custom:<id>`, the family of the line's own stored price type (NULL for a custom line), the title at sale time |
| `vatRate`, `vatClass` | REAL, TEXT | NULL | the rate the VAT step gave and its class (rule 51); NULL = the stay's regime rate and the family's class |
| `fulfilmentRef` | TEXT | NULL | `hourly-slot:<hold id>` (rule 49) |
| `components` | TEXT (JSON) | NULL | the parts of the price (base / evening / free) |

_On `reservations` (C43, owner 2026-11-15):_ `readsSaleLines` INTEGER NOT NULL DEFAULT 0 — 1 on a stay booked once 4.2.0 is installed, the stays the sale-line readers of rules 31, 61, 63, 67 and 91 serve; 0 on every stay the migration finds.


**Line identity (rule 79).** The three line tables get `lineId INTEGER` (unique index; numbered from `line_id_sequence` by an
`AFTER INSERT` trigger, so a row inserted by the previous release is numbered too; the rows already there take their rowid).
Nothing is rebuilt: the primary key `(reservationId, optionId)` / `(reservationId, resourceId)` stays, so a rolled-back release
still runs its `INSERT … ON CONFLICT(reservationId, optionId)` (self-update rule 31). `lineRef = line:<table>:<lineId>`.
**Since PR C** (rule 85) the primary key is gone: `(reservationId, optionId|resourceId)` is a non-unique index and `lineId` is the key; the stored line keys `opt:<id>` / `res:<id>` are resolved to the article's first line by `utils/pricing/lineKeys.js` (key scheme of rule 85).

On `reservations` (PR C, rule 8): `storedExtraGuests`, `storedTouristTax` TEXT (JSON `{ v, basis, figures }`) NULL — what EXTRA GUESTS and
TOURIST TAX gave the stay's last pricing, read by a sale (NULL = not stored: the sale runs the units). Written by every save that prices the
stay; backfilled once after boot with what a sale on each live stay computes (`pricingStoredFiguresMigration.backfillSaleFiguresOnce`, marker
`pricing_stored_sale_figures_v1`); the previous release neither reads nor writes them.

On `reservations`: `discountTarget` TEXT DEFAULT `'nights'` (every existing row reads as today); `discountAmountCents` INTEGER NULL (the fixed
amount of the stay discount, rules 16 and 39; NULL = the discount is the percent; no backfill); `cancellationKeptCents` and
`cancellationIndemnityCents` INTEGER NULL (rule 78; NULL = not cancelled or no `cancel` history entry).

New tables of PR B (created by `utils/pricingLinesMigration.js`, called from `database.js`):
`reservation_stay_lines` (`id, reservationId, kind 'accommodation'|'touristTax', label « Hébergement » / « Taxe de séjour »,
totalCents, vatClass, vatRate NULL, components NULL, soldAt, amendedAt NULL`, unique per stay and kind);
`refund_obligations` (rule 75); `refund_nettings (avoirId, refundId)` (rule 78); `payment_allocations (id, paymentRef,
documentRef 'reservation:<id>', lineRef NULL = stay-level, amountCents signed, kind 'payment'|'refund', at, refundId NULL,
books, origin 'backfill'|'live')` with a unique index on `(paymentRef, documentRef, lineRef, kind, refundId)` (rule 74).
New columns on `reservation_refunds` (`kind`, `amountCents`, `origin`, `providerRefundRef`), `reservation_refund_lines`
(`amountCents`, `source`, `revenueBucket`, `lineRef`, `vatClass`; no `paymentRef`), `cancellation_compensations.refundId`,
and the catalogue `options.vatClass`, `resources.vatClass`.

New table (stabilisation loop t1, B-4, rule 99): `receipt_line_splits` (`reservationId` FK CASCADE, `paidDate`, `linesJson`, `frozenAt`, primary key
`(reservationId, paidDate)`), the lines a payment day of a stay booked once 4.2.0 is installed is cut over. Empty at migration; never written for a stay
booked before.

On the three line tables (PR B): `vatRate` REAL NULL (the rate the VAT step gave, rule 51; NULL on legacy lines = the stay's regime rate) and `fulfilmentRef` TEXT NULL (`hourly-slot:<hold id>`, rule 49).

On the catalogue tables (`options`, `resources`, guest-app articles) (PR B): `vatClass` TEXT NULL — NULL reads as today's family (`options` / `resources`), so every existing article keeps its group and rate (rules 61-62). No new table for the journal: `AccountingOutput` builds entries on read (rule 63).

New tables (PR C, rule 53, Q13): `standalone_sales` (`id`, `soldAt`, `customerName`, `customerEmail`, `totalCents`, `vatJson`, `status` paid|due|cancelled, `settlementRef`, `createdBy`) and `standalone_sale_lines` (`saleId`, `articleRef`, `kind`, `label`, `quantity`, `unitPrice`, `totalCents`, `vatRate`, `discountCents`, `fulfilmentRef`). Additive; no existing data touched.

`inComplement` stays (read by legacy code and the export) and is written in sync: `inComplement = collectAt
in ('arrival','departure')` until PR C retires its readers.

**Backfill (first commit of PR B), idempotent, amounts untouched:** each runs `WHERE <new> IS NULL` or `NOT EXISTS`, so a second boot changes
nothing, and reads stored data only.
- `legacyCollectAt` reproduces today's routing: `inComplement = 1` → `arrival`, or `departure` when the line is above
  `arrivalExtrasBaseline` (mid-stay rule); `inComplement = 0` → `platform` on a platform sale (the platform's own mode,
  never its name), `plan` otherwise. `collectAtDefault = collectAt`; `soldAt` = the stay's creation (a custom line's own).
- `reservation_stay_lines`: the accommodation line is the stored final price less the extras it also holds; the tax line is the stored
  tourist tax when above zero. Components stay NULL (no stored column splits the extra guests, Q-B16).
- Refund columns: `kind`, `origin`, `amountCents` from `method` and the stored amounts; `source` / `revenueBucket` per the refunds map §4
  S3; `lineRef` where `lineKey` names exactly one current line (`accommodation` and `touristTax` the stay lines); the compensation's
  `refundId` by stay, date and amount; the cancellation figures from the `cancel` history entry (`keptFromGuest`, else
  `retainedDeposit`); the nettings of each avoir by `cancellationNettedRefundIds`, once the models can load (`index.js`).
- `refund_obligations`: `basketJson.refundOwed` → open (`refundCents` or the link amount), `cancelReason = 'refunded'` → settled by `provider`.
- `payment_allocations`, **per-line truth only**: the deposit and balance contribs when they add up to the paid entry, the frozen
  complement split, the end-of-stay detail, the mid-stay notes, the installments' frozen splits (each when its lines add up), a live
  settlement from what it *received* (books and caisse interne apart, stay-level), and every refund (not the requalification avoir, not
  a commission) as a negative row naming no payment. A paid bucket (deposit, balance, arrival complement, end-of-stay complement),
  settled note or paid installment with no per-line truth gets its stay-level rows (`lineRef` NULL) once the application is up
  (`backfillStayLevelAllocations`, beside the nettings: it needs the platform's tourist-tax mode): the tourist tax goes to the
  stay's tax line where `computeTaxTtcForKind` of `legacyBucketSplit` books it, the rest to no line, so Σ allocations of a paid
  bucket is the bucket; a plan replaces the deposit and the balance, a live settlement is read alone. A payment already allocated
  is never written twice.
Proof: the price gate and the prod replay by value (added keys ignored, `--compare-values`).

**Data impact:** additive columns only; no amount column changes; `midStaySettledNotes`,
`complementPaidSplit`, `arrivalExtrasBaseline` stay readable for history and the export.

## 6. UI / UX

The owner validates on `pricing-components-resume.html` (folded into this spec, deleted 2026-11-26): the component
diagram (owner components and their units, the stay clock consulted by all) and a simulator whose clock control drives the STAY CLOCK component (its `phaseOf` output is shown) relative to the arrival date and
check-in time, a discount target, line moment changes and the tourist tax as its own block.

_Rewritten 2026-11-15 (stabilisation loop t1, UI-3) to what shipped._

- **Fiche:** « Ventes du séjour » (`ExtraSalesPanel`) lists the lines grouped by article with source, status and discount chips (`SaleDetailList`).
  « Ajouter un produit » on a sold stay opens a `FormDialog` (article, quantity) with the server quote live; the sale is written « À payer »
  (`payment: 'later'`). A line the server serves `movable` has a « Moment » menu listing its `moments` (« À l'arrivée », « Au départ » once the stay
  has started, rule 95). The discount field has a target selector « Nuits », « Articles », « Tout ». Mobile (`xs`): the dialog is full screen,
  lines stack label / quantity × unit / status, the moment button is full width. _Reading of 2026-11-16 (loop t2, rule 101):_ a started stay keeps
  the panel's actions while the server's mid-stay window is open; a write re-reads the fiche without its loading screen; a fiche with unsaved edits
  holds the panel's writes with « Enregistrer d'abord les modifications. »; a failed read of the panel shows « Ventes du séjour indisponibles. » with
  « Réessayer ». While the re-read is in flight the fiche is busy: every field read-only, the selects (« Logement », the hours, « Plateforme »,
  « Réduction sur ») included, « Enregistrer » disabled with its spinner, the summary still showing the last quote; a re-read that fails keeps the
  page, read-only, under « Fiche non relue après la vente. » with « Réessayer » (_reading of 2026-11-16, loop t3_).
- **SAS arrivée:** « À percevoir maintenant » (arrival lines + stay due), « Déjà payé » (offers nothing, rule 32) and, after check-in time,
  « Ventes du séjour — au départ » (`StaySalesSection`) with « Percevoir maintenant » on each line still to collect (C25, mock M3; « Passer à
  l'arrivée » was dropped by M3). **SAS départ:** « À percevoir au départ » and « Déjà payé », with « Offrir » on a paid line (the lowered money
  then owed back, rule 23). Same `SaleDetailList` / `StaySalesSection`, same wording.
- **Suivi financier:** the bar gains the « Vente hors séjour » icon (rule 88) and the card « Ventes hors
  séjour · aujourd'hui » with its « À rembourser » block. Mobile (`xs`, loop t1 UI-17 and t2 UI2-9): the bar drops the icon and the page shows one
  full-width « Vente hors séjour » button at its top from the first frame, whatever the dashboard's state; the day's card then shows no button of its
  own, so nothing moves when the dashboard arrives.
- **Guest app** (`apps/guest/`): « Payer par carte » first and preselected (guest-app rule 86), the slot grid greys the days outside the stay and
  shows the opening hours, the delivery chips; every label from the server.
- Copy (French, impersonal, short): « Payée par carte le {date} », « À payer à l'arrivée », « À payer au
  départ », « Comprise dans le prix plateforme », « Dans l'acompte et le solde », « Offerte », « Remise
  −{x} € », « Fiche », « Boutique », « SAS », « Séjour soldé : vente séparée », « Prix modifié — relire le
  panier », « Ventes du séjour — au départ ».
- _Out of scope of PR C (moved 2026-11-15):_ a « Payer maintenant (lien carte) » choice in the fiche's « Ajouter un produit » dialog, and « Offrir » /
  « Retirer » on a paid line of the fiche's panel (the server's `PATCH /extras/:ref { offered }` and its `OVERPAID` confirmation exist; the SAS
  sections carry the gesture).

## 7. Test plan

### Server unit tests (one file per unit, rule 43)
- [x] `pricing-nights`, `pricing-extra-guests`, `pricing-tourist-tax` — rules 3, 7-9; the static import-graph test of rule 2
- [x] `pricing-sale-stored-stay` — rules 8, 9: `staySale` is `stayQuote` with `storedNights`, `storedExtraGuests` and `storedTouristTax` for NIGHTS, EXTRA GUESTS and TOURIST TAX; the stored nights are the breakdown (the tariff never read), stored nights short of the stay priced by NIGHTS; a sale on a stay under a raised minimum or a new changeover day passes, the stay edit is still refused _(PR C, C40, C43)_
- [x] `pricing-sale-stored-figures` — rule 8: the two records hold every key the units provide; a sale (and its quote) after the tax and extra-guest settings changed keeps them, a stay without records moves; a stay edit re-prices and stores new records the next sale reads; a party rewritten without a pricing and a tax record stating another tax than the row are not read; the quote carries the records under a symbol only _(PR C, C43)_
- [x] `pricing-stored-figures-migration` — rule 8, §5: the two nullable columns added once; the backfill writes the records of each live stay and no money column, none for a devis or a stay whose sale is refused, runs once, forced again writes the same records; the previous release's save leaves records the next sale no longer reads (self-update rule 31) _(PR C, C43)_
- [x] `pricing-sale-pipelines` — rule 54: `ficheSale` / `sasSale` / `shopSale` are the `staySale` steps, `salePipelineOf` resolves the three and nothing else, COMPOSE gives the same quote through each and refuses an unknown one, `extraSale` names its source's pipeline on every save it plays (an intake source sells as the fiche, the line gestures run `ficheSale`), a stay edit runs `stayQuote` _(PR C, C42)_
- [x] `sale-lines-readers-cut` — rules 31, 61, 63, 67, 91 (owner 2026-11-15): the migration's 0 on every stay found and on a row written without the column, 1 on a stay the application books, a hand-built schema left as it is _(PR C, C43)_
- [x] `payment-link-basket-sale-lines` — rule 91: the bucket shared over the plan lines still owed for its exact amount, one line keeps the basket, each share at its line's rate, a stay booked before keeps its basket _(PR C, C43)_
- [x] `accounting-receipt-line-cut` — rules 61-63: a receipt books exactly its revenue (fraction folded, no residue), the sale lines' classes share a family, the commission cut VAT first, an avoir cut per group, a stay booked before keeps its entries _(PR C, C43)_
- [x] `finance-ht-sale-lines` — rules 31, 67: the HT share of the lines (tax in the TTC only, « Complément d'arrivée » out), no earnings read off the lines (rule 36's double refund), a stay booked before / a devis / a cancelled stay keep today's HT _(PR C, C43)_
- [x] `pricing-receipts-single-read` — rule 48: `PaymentLedger.receipts(id).splitReceived` equals the direct read (a pool included), none without a settlement, the allocations read only when asked, the fiche's save plans the same buckets _(PR C, C42)_
- [x] `mollie-cents-shared-helper` (2, under `plugins/online-payment/tests/`) — rule 38: the Mollie client's cents come from the shared money helper, same figures as its former private copy _(loop t10 A10-4)_
- [x] `pricing-allowances`, `pricing-timed-options` — rules 41, 43 (PR A: the read-only form of today's free units, the early check-in and late check-out options)
- [x] `pricing-extras`, hourly `hourly-tariff` — rules 10-14, 24, 26 (PR B: free hour stays with its line; evening supplement identical from shop, SAS, fiche) _(PR B: `hourly-booking-free-hour`, `pricing-allowance-ledger`; the evening component is PR C)_
- [x] `pricing-stored-lines` — rule 72: the four stored-line parsers SETTLEMENT and REFUNDS share
- [x] `pricing-platform-price` — rule 17 (`grossFromNet` parity; a post-booking sale on a platform stay leaving accommodation, tax and payout unchanged is PR B)
- [x] `pricing-discounts` — rule 16 (PR A: `nights` equals today's formula on every golden quote). Rules 39-40 (Σ shares = D; largest remainder and ties; no negative line; paid lines excluded) are PR B
- [ ] `pricing-vat` (folded into `vat-component`) — the VAT readers give the same split on the same input; per-line allocation sums to the group VAT; `hosted` vs `external` rate per family; one row per rate in the breakdown; a single-rate stay equals today's figures
- [x] `articles-family-<family>` ×7 (+ `hourly-family` in the plugin) — one file per family sub-component: formula, `validate`, `describe`, tagged amounts, no VAT (rule 47)
- [x] `articles-head-contract` — the head is the only export of `articles/`; dispatch, refusals, allowance coordination, offered, locked snapshots, fulfilment calls; a request for an unregistered family is refused; instances are frozen config (rule 47)
- [x] `vat-component` — rules 61-62: resolver by (vatClass, customerContext) and regime/franchise; one rounding per group; largest-remainder allocation sums to the group; per-rate output; byte-identical to the five former copies on the golden inputs
- [x] `accounting-output-replay` — rule 63: neutral entries from the read models; each exporter reproduces today's CSV, JSON and synthesis byte for byte on every golden month; no exporter imports `vat/` or `articles/`
- [x] `pricing-lines-migration`, `pricing-legacy-collect-at`, `pricing-legacy-allocations`, `booking-lines-identity` — rules 36, 74, 79: the line-identity rebuild and its rollback, the sale columns and tables, every backfill idempotent with no amount rewritten, the line save by id
- [x] `price-gate-scopes`, `price-gate-writes` — rule 81: the allowlist scopes, the replay `--expect` list, the refund write-path cases compared to the leaf with what the tag wrote
- [x] `no-duplicate-formulas`, `formula-guards-mutants`, `pricing-import-graph`, `pricing-import-graph-mutants` — rule 66 static guards with their allow-lists, including the platform-payment guard of rule 70; every guard and the import graph proved on planted copies
- [x] `no-duplicate-formulas-pr-c-empty` — rule 66: at the end of PR C every allow-list of the static guards is empty (no `kept (Q-C5)` entry either): the guest app's two last day comparisons read the stay clock _(PR C, C39)_
- [x] `composed-stay-paid-line-discount-share` (2, under `plugins/domain-privatization/tests/`) — rule 129: the stay-discount share of a paid line of a composed stay stays frozen across a re-save
- [x] `pricing-platform-payment` — rule 70: every formula of the table, both commission bases, clamps, net received, acompte net, penalty, cancellation withheld commissions
- [x] `platform-intake-port`, `platform-intake-replay` — rule 71 (PR A: SDK contract unchanged, adapter, replay of the stored intakes at 0 diff; PR B: `fromPlatform`, the moment of each intake line); booking-intake, airbnb-intake and gites-de-france-intake suites green unchanged
- [x] `article-family-contract` — every registered family, core and `hourly`, through the same cases (rule 57)
- [x] `article-fulfilment-contract` — run against the bath adapter: hold, overlap refused, heat-up honoured, confirm in the sale transaction, rollback leaves no booking, release frees the slot (rule 57) _(PR B: `article-fulfilment-contract`, plugin `bath-fulfilment-contract`)_
- [x] `pipeline-composition`, `pricing-pipelines` — every use case builds (`stayQuote`, `staySale`, `externalSale`); a missing `requires` throws at build; `externalSale` never calls nights, tax, clock or schedule; `stayQuote` output equals the pre-refactor engine (rule 52)
- [x] `settings-provider`, `pricing-settings-wiring` — resolution article → property → global → default with NULL as a value; each component's schema validates; the adapters return today's column values and no unit reads a property row (rule 50)
- [x] `standalone-sale` — rule 53: priced by the same families, external VAT, recorded, journal row through `standaloneSales` _(PR C, C33-C34, C38: with `standalone-sale-visit-vat`, `standalone-sale-settlement`, `standalone-sale-passage-client`, `standalone-sale-counter-routes`; the screens' Vitest suites `StandaloneSaleDialog.counter`, `StandaloneSalesTodayCard.list`, `ExternalSaleFields.fields`)_
- [x] `extra-sale-events` — rule 55: events published after commit only; an observer failure never undoes a sale
- [x] `pricing-totals`, `pricing-compose` — rule 4: composition deep-equal to the pre-refactor engine on the fixture; TOTALS computes nothing (only sums provided keys)
- [x] `pricing-stay-clock` — rules 20, 44: the exact check-in minute (14:59 → `before`, 15:00 → `during`), the exact check-out minute (`during` → `after`), J-1 23:59, the two DST days (last Sunday of March and of October, a check-in at 02:30 that does not exist / exists twice), missing `checkInTime` → property `defaultCheckIn` → `15:00`, malformed time refused, `now` injected (no `Date.now()` in the file), arrival mark set before check-in time does not start the stay
- [x] `stay-clock-model` — `phaseForReservation` reads the reservation then the property; the only resolver
- [x] `stay-clock-single-source` — static test of rule 45: no date comparison deciding a phase or a collection moment outside `stayClock*`
- [x] rule 46: a line keeps `collectAtDefault`; an operator change journals both values; time passing never rewrites a stored moment
- [x] `pricing-schedule`, `pricing-settlement` — rules 18-23, 37 (table of rule 19, netting once, moment change journaled, paid frozen)
- [x] `extra-sale-fiche`, `extra-sale-shop`, `extra-sale-sas` — rules 27-30 per seller; quote = commit; platform card link separate (rule 29) _(PR B: fiche, SAS, payment-now; the shop is PR C)_
- [x] `sale-detail` — rules 31-32: Σ lines = bucket; same payload for fiche and SAS; the after-check-in section _(PR B)_
- [x] `pricing-legacy-collect-at` — §5 backfill derivation
- [x] Golden fixture unchanged through PR A and B's first commit (no `GOLDEN_UPDATE`), with accounting-export installed
- [x] `pricing-line-keys`, `true-lines-duplicate-rows` — rule 85: the resolver (first line keeps the legacy key, later lines `line:<table>:<lineId>`), and a database holding two rows of one article on one stay: the engine prices each from its own snapshot, every writer touches exactly the intended row, every reader returns every row _(PR C, pass 3c)_
- [x] `sas-arrival-engine-complement` — rule 90.1: the plan is the commit rolled back (nothing written, same figure), the engine's complement over a stored figure no line explains, a re-run never bills twice, a stay below its minimum still checks in, the adjustment re-applied over the engine figure _(PR C, pass 3h)_
- [x] `sas-evening-component` — rule 90.3: the evening as the open session line's component (plan = commit, components sum to the total, set not added, shrinks to 0, kept by the next fiche save), a plan line's evening on a line of its own, the legacy `evening:` guard (billed once), a collected complement bills only what the line does not already carry; the evening beyond a session line that is not the arrival's as a resource line with no hours, kept by the fiche's next save, set by a re-run and gone at 0 € _(PR C, passes 3h, 3i)_
- [x] `sas-departure-charge-lines` — rule 90.2: one departure line per charge beside the same detail, `finalPrice` unmoved, a re-run in place (offered, count, deleted at 0), the ménage line never read as a ménage sold, the fiche neither lists nor deletes the lines and its save prices a lined stay like its detail-only twin, a stay stored before gets no line, a request cannot address one _(PR C, pass 3j)_
- [x] `sas-departure-charge-lines-books` — rule 90.2: the golden database's accounting output (every month's CSV bytes, sales JSON, platforms preview, synthesis) is byte-identical whether the departure charges are lines or only the detail, and the charges reach it _(PR C, pass 3j)_
- [x] `sas-departure-charge-lines-readers` — rule 90.2: no statement of the server reads `reservation_custom_options` without leaving the departure lines out, or a listed reason _(PR C, pass 3j)_
- [x] `sale-detail-arrival-lines` — rule 91: the tax part, the added guests and « Complément d'arrivée » as arrival lines, the e-mail lines (units × unit price, order, nothing offered nor at 0 €), the e-mail read from the sale detail equal to the stored breakdown _(PR C, pass 3i)_
- [ ] Regression tests named after each review defect (D1-D9) on the rebuilt guest app (PR C)
- [x] `sale-custom-line-identity` — rule 94 (loop t1 S-1, S-2): a custom line paid by card before the arrival settles; a second sale of one label is numbered, its discount and removal its own
- [x] `sale-move-before-arrival` — rule 95 (S-3): a move to the departure before the arrival is refused, no baseline, `moments` served
- [x] `sale-one-moment` — rule 102 (loop t2 N-1 to N-6): card money before the arrival not asked again at the hour (detail, SAS plan, commit); an order line changed
  at the door past the hour until the arrival is validated, re-sold into the arrival complement on the injected clock; an arrival marked early starts the stay
  for the lock and the sale; numbered custom labels on the SAS and the fiche; the seller's stable key of a custom line
- [x] `sale-breakfast-card-before-arrival` — rule 96 (S-4, S-5): the first breakfast at the arrival, a morning paid by card settled on its line
- [x] `sale-installments-pinned` — rule 96 (S-6): a sale to the arrival rewrites no instalment row of a plan the engine would restate
- [x] `sale-quote-payment-refusals` — rule 96 (S-7): the quote refuses a payment before the arrival like the sale
- [x] Named after the fact (stabilisation loop t1, P-4, 2026-11-15) — the suites PR B and PR C added without a line here: `no-duplicate-formulas-pr-b-empty` (rule 66, the allow-lists empty), `pricing-discount-amount-persisted` (rule 39), `pricing-line-lowered-obligation` (rule 23), `pricing-refund-nettings` (rule 78, S6), `pricing-refunds-basket-outcome`, `pricing-refunds-overpayment-postes`, `pricing-settlement-schedule-excess` (rules 72, 75, 76), `pricing-sale-offered-hour-billed-again` (rule 93, V-2), `pricing-sales-catalogue` (rule 53), `pricing-sales-migration-sequence` (rule 85, R1-5), `pricing-stay-lines-live` (rule 79), `refund-card-means`, `refund-history-entries` (rule 75), `standalone-sales-no-provider-column` (rule 86, R3-9), `stay-clock-compose-feed` (rule 45); client (Vitest) `SaleDetailList.groups`, `StandaloneSaleDialog.other-article`, `StaySalesSection.collect-now`, `StaySalesSection.render`, `SasArrivalOrdersStep.orders`, `ReservationSasDialog.arrival-orders`, `ReservationSasDialog.collect-now`, `arrivalLineKey.line-keys`, `bookingFormHydration.later-lines`
- [x] `pricing-obligations-backfill-once` — rule 97 (D-1, D-5, D-6): S9 once, no twin of a live row, a stay-less link skipped, a sale link not settled as a stay's
- [x] `fiche-lines-stamped-at-save` — rule 97 (D-2): a fiche-added line stamped by its save, nothing left for the boot
- [x] `refund-deleted-reopens-obligations` — rule 98 (B-5)
- [x] `accounting-receipt-split-frozen-at-payment` — rule 99 (B-4): a payment day frozen with the lines sold by it, today's row following the lines, a stay booked before never frozen, the receipt's cut kept when a paid line is removed
- [x] `fiche-save-keeps-first-lines-booking-date` — rule 100 (D2-1): a notes-only save leaves a stay's first lines on the booking date and a receipt of yesterday frozen with them; a line the save adds is sold today
- [x] `sale-moment-bucket-agree` — rule 103 (loop t3 T3-1): the 55-stay probe on fixtures — a plain stay and a stay whose arrival complement was collected before the arrival, at twelve moments (J-3 to the day after the departure, ticked, unticked, false start): sale, offer, re-bill, discount, move there and back, removal; the moment, the bucket, the e-mail, the departure section and the move agree
- [x] `sale-false-start-undone` — rule 103 b: unticked before the hour, the carved lines and their money back at the arrival; past the hour or once collected, the start stands
- [x] `sale-open-arrival-offered-line` — rule 103 c (T3-2): an offered arrival line billed again, discounted and removed at the open arrival; frozen once validated
- [x] `sale-discounted-line-baseline` — rule 103 d (T3-8): a discounted arrival line does not freeze the started stay; a discounted line moves with its net amount
- [x] `sale-discount-given-back-baseline` — rule 103 d (loop t4, D4-1): a discount removed or reduced before or at the open arrival gives the money back to the arrival, never billed again at the departure; a kept false start keeps the given-back money at the departure (loop t5, D5-1) (6)
- [x] `arrival-baseline-boot-repair-clock` — rule 103 b (loop t4, D4-2, D4-3): the boot repair clears only the baseline of a stay the clock has not started, never one that carved a line out, nor one whose complement is overridden; an unreadable stored date never fails the boot (loop t5, D5-2, D5-3) (8)
- [x] `sas-arrival-recap-lists-what-it-collects` — rule 103 e (T3-3): a moved line not listed, a discounted line at its net amount
- [x] `fiche-line-stamped-where-money-goes` — rule 103 f (T3-4): a fiche line beyond a settled plan reads « À payer à l’arrivée » and the SAS lists it; a fiche line of a started stay reads « À payer au départ »
- [x] `sale-detail-plan-bucket-stored` — rule 103 g (T3-5)
- [x] `sale-at-arrival-contract` — rule 103 h (T3-6): the quote announces the arrival bucket; `ARRIVAL_CLOSED` once validated or collected
- [x] `sas-custom-label-own-number` — rule 103 i (T3-7): linen items with their own « (n) » keep their rows across re-runs
- [x] `sale-paid-line-lowered-credited` — rule 104 (loop t4, S4-3): a cash line offered or discounted comes off the open arrival complement; nothing open → `OVERPAID` then the obligation, on a direct and (loop t5 A5-1) a platform stay; the split's `unclaimed` (5)
- [x] `sale-untick-complement-override` — rule 103 b (loop t4, S4-2): an overridden complement keeps the start when unticked before the hour
- [x] `sale-quote-paid-now-buckets` — rule 30 (loop t4, S4-4): a quote paid now announces the buckets the sale writes (2)
- [x] `sale-plan-line-move-before-arrival` — rule 95 (loop t4, S4-5): a plan line of a stay carved out early is not moved to the departure before the arrival; a line stamped there goes and comes back (2)
- [x] `sale-departure-part-of-arrival-line` — rule 103 d (loop t4, S4-6): a discount given back after the validated arrival is listed at the departure and stays there after the next sale (2)
- [x] `sale-undiscount-open-arrival-then-sale` — rule 103 d (loop t4, S4-1): discount 10 then 0 at the open arrival, ticked, a sale: the departure takes only the sale
- [x] `stay-line-facts-never-late` — rule 48 (loop t5, D5-6): the line facts of a stay left marked are rebuilt before they are read (1)
- [x] `statement-cache` — rule 48 (reading of 2026-11-18, loop t19): one compiled statement per text and handle, emptied on a schema change, never keeps a text that fails, bounded, the stay-write trail sees each UPDATE once, the application database is cached and no module of `server/src`, `server/scripts` or `scripts/` sets a statement mode, with the guard's self-test (loop t20 O20-1), and every file opening the application database lies in those roots (loop t21) (8)
- [x] `sale-paid-line-fiche-save` — rule 105 a (loop t5, S5-1, A5-1): a card-paid line offered in the fiche asks what its line action asks (OVERPAID then owed on a platform stay; OVERPAID then owed on a direct one; credited to an open complement); removed from the body → `LINE_PAID` (4)
- [x] `sale-paid-line-offered-kept` — rule 105 b (loop t5, S5-4, S5-5): an offered paid line is neither removed nor moved; the article re-sold is a line of its own, unpaid (2)
- [x] `sale-arrival-open-early-tick` — rule 105 c (loop t5, S5-6): a box or a SAS stamp set before the arrival day closes nothing; on the day, judge and sale refuse together (4)
- [x] `sale-paid-line-unoffer-drift` — rule 104 b (loop t5, S5-2), rule 107 a: offer confirmed then un-offer on a drifted complement asks nothing and closes the refund; `pinSaleDelta` bounds (5: +3 loop t6 S6-2)
- [x] `sale-paid-line-credit-shown` — rule 104 e (loop t5, S5-3): the credit line in the e-mail, the arrival SAS recap, the end-of-stay detail and « Ventes du séjour — au départ » (3)
- [x] `sale-paid-card-note-kept` — rule 104 c (loop t5, A5-1): a card note is never cancelled, a cash one still is (1)
- [x] `sale-paid-card-note-not-adjusted` — rule 104 c, guest-app 113 a (loop t6, A6-2): a card note's amount and means refused (409 `NOTE_PAID_ONLINE`), its date still moves, the fiche serves the lock; a cash note adjusted as before (4); Vitest `MidStayNoteRow.paid-online` (2)
- [x] `sale-paid-line-platform-refund-row` — rule 106 a, b (loop t6, UI6-5, D6-2, B6-1, B6-2): direct and Booking, cash and card note offered → the « Trop-perçu » row, the prefill, the default means, the refund accepted and the obligation settled, a second refused (3)
- [x] `sale-detail-due-is-the-buckets` — rules 106 c, 104 e (loop t6, UI6-1 to UI6-3; reading of 2026-11-16): « Reste à payer » = the open buckets (solde paid → the basket; credit → 35; paid in full and platform paid → 0; net of commission and penalty = the register's « Reste à percevoir », a Booking stay's panel = its ledger, cancelled 0); the departure credit row not offerable (6)
- [x] `sas-arrival-draft-credit` — rule 104 e (loop t6): a draft offering the line the credit sat on lists no credit, its lines sum to its complement (1)
- [x] `cancelled-stay-note-paid-line-refund` — rule 106 d (loop t6, S6-1, S6-6; loop t7 D7-2): the order on its own line of a cancelled platform stay; its refund settles the obligation, its deletion reopens it (asserted unconditionally); a refund on another order settles nothing, the order's own settles its 30 € stamped with its key; the rank of a note-paid arrival line (4)
- [x] `sale-paid-line-refunded-then-lowered` — rule 107 b (loop t6, D6-1): a second paid line offered after a refund owes only what is left beyond the total (1)
- [x] `sas-arrival-paid-line-judged` — rule 107 c, d (loop t6, S6-3, S6-4): the re-open seed names the exact line of two of one article; the arrival commit offering the paid line answers OVERPAID and writes nothing, confirmed owes it; a line still due absorbs it (4)
- [x] `sale-paid-line-live-ledger-obligation` — rule 106 a reading (loop t7, UI7-1): direct and Booking, the dirty fiche's live ledger keeps the owed « Trop-perçu » row (2)
- [x] `sas-departure-paid-line-judged` — rule 107 d reading (loop t7, UI7-2, UI7-3): the check-out offering the paid recalled line → OVERPAID naming it, nothing written, confirmed owes it; the arrival 409 names its line; both SAS controllers answer 409 and record no history (3)
- [x] `sale-paid-line-refunded-not-unoffered` — rule 108 (loop t7, D7-1): offered, refunded, un-offered → 409 `LINE_REFUNDED`, nothing written, on the fiche (direct, Booking), the line API (direct cash, card, Booking card), the arrival and departure SAS commits (plans serve `offerLocked`); partial refund; refund deleted; not refunded; the fiche payload (11)
- [x] `cash-note-excess-quote-capped` — rule 106 b reading (loop t7): the quote's cash part capped by what the quote charges anew (4)
- [x] `sas-arrival-paid-line-unoffered` — rule 109 (loop t7, S7-1): « Offert » unticked at the arrival SAS on a card-paid line: plan paid → the 30 € obligation closes, Σ unchanged, no « Trop-perçu »; solde unpaid → 30 € asked again; the seed kept → nothing moves; the recap played alone writes nothing (4)
- [x] `save-pre-420-stay-lines-kept` — rule 82 reading (loop t7, S7-3): a pre-4.2.0 stay's no-change save keeps its unlinked ménage and its price; a 4.2.0 stay still stores the early-arrival line (2)
- [x] `sale-note-credit-after-refund` — rule 110 (loop t7, B7-1): `lessRefundedCredit`; offered, refunded, then a 20 € line sold unpaid → asked in full at the departure, direct and Booking × card and cash; the refund deleted reopens the obligation and pays the new line first (rule 119), Σ still balanced (6)
- [x] `refund-note-overpayment-poste` — rule 111 (loop t7, B7-2): a card note line offered → `postesLeft` options 30, prefill « Prestations complémentaires », avoir on 70600010, direct and Booking; a line still charged leaves nothing (3 of 5; 2 more under reservation-refunds rule 49)
- [x] `refund-mixed-cash-card-note` — rule 112 (loop t7, B7-3): `cashPartOf`; cash 30 + card 30 offered → 30 « Caisse interne » proposed, then 30 by the booked means, one booked avoir of 30, direct and Booking (3)
- [x] `fiche-save-overpaid-refund-split` — rule 113 (loop t8, UI8-1, UI8-2): a note line offered in the fiche, direct and Booking → the 409 splits on « Prestations complémentaires », carries the ledger row's cash part, a cash-only one defaults to the caisse interne; the dialog replayed on it books one avoir on 70600010, −30 € booked, card and cash + card (10)
- [x] `custom-line-server-key` — rule 114 (loop t8, UI8-5): the live quote's (`calculate-price`) and the stored summary's custom line carry `key` = `extraLineKey`; the engine quote carries none (rule 4) (2)
- [x] `refund-solde-money-not-note-credit` — rule 115 (loop t8, B8-2): solde line discounted and refunded, then a note line offered: a 15 € line sold unpaid absorbed and 5 owed (card and cash), the control without refund, the un-offer accepted by the line API and the fiche, rule 108 still refusing the refunded plank, the cash note's « Caisse interne », a mixed refund stamping only its note part and its deletion clearing it — Σ balanced after each (7)
- [x] `refund-note-discount-poste` — rule 111 reading (loop t8, B8-1): a note line discounted 24 → « Prestations complémentaires » 24, prefill and avoir on 70600010, direct and Booking; a cash note through the caisse interne (3)
- [x] `platform-collected-complement-lowered` — rule 116 (loop t8, B8-5, B8-6): Booking complement collected before the arrival, a line offered / discounted → 409 OVERPAID, owed, refunded on 70600010; « caisse interne »; removal LINE_PAID; the way back and LINE_REFUNDED; direct stays not claimed; later sales after a pre-arrival discount; the floor's own reduction still refused — Σ balanced (8)
- [x] `sas-arrival-paid-line-stay-step` — rules 117, 118 (loop t8, S8-1, S8-2): « Offert » unticked → the recap's « Séjour » and `stayPayment` are the plan's (+30 €), marked paid = shown; a stale `displayedStayDue` → 409 `STAY_DUE_CHANGED`, nothing written; « Pas maintenant » asks it again; the SAS offering the paid line ends like the line API at the same hour, no 409, nothing owed (4)
- [x] `refund-deleted-note-credit` — rule 119 (loop t8, S8-3): both orders of « refund deleted » and « line sold » end the same during the stay (direct, Booking) and before the arrival; with nothing to pay the whole money is owed back (4)
- [x] `platform-complement-cash-refunded-once` — rules 112, 115 reading (loop t9, D9-1): Booking complement cash refunded through the till, then a card-note line offered → no « Caisse interne » part (1)
- [x] `lowered-obligation-refund-only` — rule 120 (loop t9, D9-2): a `lineLowered` row refused by the close action (settled and cancelled), the trop-perçu still 30; refunded through the trop-perçu → LINE_REFUNDED on the way back; another origin still closes (3)
- [x] `refund-deletion-one-transaction` — rule 119 reading (loop t9, D9-3): an error injected in the reopen keeps the refund, its settled row and its `noteCents`, no history; without it the row reopens (2)
- [x] `refund-creation-one-transaction` — rule 119 reading (loop t9, D9-3 follow-up): an error injected in the settlement leaves no refund, no history, the row open and the trop-perçu 30; without it the row is settled and stamped (2)
- [x] `obligation-note-cents-migration-atomic` — rule 115 reading (loop t9, D9-4): ALTER + backfill once, idempotent; a failing backfill leaves no column and the next run does both (2)
- [x] `sas-arrival-complement-routed-elsewhere` — rule 122 a (loop t9, S9-1): solde un-marked, the engine routes the 20 € complement to it → the SAS validated with nothing changed keeps the complement, Σ and what is asked unchanged, a re-run too; a stored complement nothing explains still takes the engine's (2)
- [x] `sale-paid-line-credit-unstored-complement` — rule 122 b (loop t9, S9-2): a pre-4.2.0 stay whose engine complement is above the stored one → the paid line offered through the line API credits the end-of-stay remainder, nothing owed; offered before the arrival then a line sold during the stay → the obligation pays the line (2)
- [x] `sale-paid-line-credit-installments` — rule 122 c (loop t9): a stay paying by instalments → the line API and the arrival SAS offer the paid line alike (409, forced → owed), plan and `installmentsTarget` untouched; a refund on it deleted owes it again (2)
- [x] `sas-arrival-sale-trims-owed` — rule 122 d (loop t9, A9-1): owed 30, the SAS sells 12 € → recap « Déjà réglé » −12, complement 0, owed 18, refund proposed 18, conserved, admin and reception; a commit selling nothing keeps 30 (3)
- [x] `sas-arrival-collected-complement-not-offerable` — sas-offer-complement-lines rule 12 reading (loop t9, A9-2): collected complement, card and « caisse interne », admin and reception → not offerable, nothing written, the answer not « offered » (3)
- [x] `reception-sas-owed-keys` — reception rule 18 reading (loop t9, A9-3, A9-4): a stale draft reads the owed line offered and locked; LINE_OWED names its key, no amount; put back, the commit goes through (1)
- [x] `stay-note-refund-money-conservation` — rules 104, 106-112 (loop t7): random sequences of notes by card / cash, unpaid sales, offers, refunds as proposed, refunds deleted; after every step Σ buckets + notes − owed − refunded = total, booked avoirs ≤ booked note money, no note money refunded on the accommodation (6 seeds × 12 steps)
- [x] `sale-routing-per-line` — rule 85 reading (loop t9, B9-5): a solde beer and the same beer sold before the arrival keep their own routing through an in-stay sale and a no-change fiche save; only the new line is asked at departure (2)
- [x] `solde-credit-pays-unpaid-line` — rule 121 (loop t9, B9-2): (a) discount, (b) offer, (d) in the stay, by the sale API and the fiche; (c) unpaid lines then the beer offered; (c) collected then offered → 409 and stored row on « options »; (e) refund deleted after a sale (9)
- [x] `solde-line-refunded-not-unoffered` — rule 108 reading (loop t9, B9-4): a refunded solde line refused on the line API, the fiche and a discount taken back; listed in `refundedLoweredLines`; not refunded / refund deleted / other money refunded → put back (5)
- [x] `platform-complement-credit` — rule 116 readings (loop t9, B9-3, B9-1): the complement's freed money pays an unpaid line first (line API, fiche); a credit-paid line offered gives the credit back; refunded complement money is no credit; caisse-interne refund of complement cash stamped no note money, the rest by transfer (5)
- [x] `stay-sequence-fuzz` — rules 104, 108, 116, 119, 121 (loop t9): the reviewer's stay sequence fuzzer, bounded (direct seeds 1-3, Booking 1-2, 12 runs × 12 steps): the money identity after every step, never asked AND owed (5)
- [x] `custom-line-rename-paid` — rule 123 (loop t11, S11-1): a card-paid free line renamed → 409 `LINE_PAID_RENAMED`, kept and priced save, direct and Booking, nothing moves; the unpaid line and a case-only change save, the lock names the paid line; a platform stay's collected complement line refused too (3); S12-1: a rename onto another free line's label, paid or not → 409 `LINE_LABEL_TAKEN`, a new line → « (2) » (+2)
- [x] `custom-line-rename-identity` — rule 79 reading (loop t13, S13-1): a renamed unpaid free line keeps its `lineId`, moment, sale date and discount on a priced save (amount changed, direct and Booking; another line re-priced; discounted, with and without `restatePricing`); a swap of two labels keeps each discount on its line; a rename onto the label of a line removed in the same save; a new line under the old label (6)
- [x] `custom-label-numbering-preview` — rule 94 reading (loop t14, S14-1, S14-2): a new line repeating a discounted label is priced under `custom:bois (2)` with its typed title and preview = save (direct and Booking); a rename plus a new line under the new label, preview = save; a fresh fiche previews two « Ménage » under two keys; a stay created with two « Ménage » stores « Ménage (2) » and a 2 € line discount takes exactly 2 € (4)
- [x] `preview-save-routing` — rule 94 reading (loop t14, S14-3): preview figures = saved figures for a new line on a paid solde posted with stale flags, a pre-arrival line moved plus a new line on a started (locked) stay, and a line moved on an admin-unlocked started stay — direct and Booking; loop t15 S15-1: the unlocked preview (the flag the fiche now sends) routes the moved line as the save stores it (3)
- [x] `preview-late-guest-baseline` — rule 102 reading (loop t15, S15-2): late guest (check-in hour passed, arrival not validated), an unpaid arrival line raised at the door: the save keeps the raise in the arrival complement and the preview's figures (complement and end-of-stay complement included) = the saved ones — direct and Booking (2)
- [x] `free-label-numbering-devis-and-blank` — rule 94 reading (loop t15, S15-3, S15-4): a devis with two « Ménage » stores « Ménage (2) », its converted stay takes a 2 € line discount as 2 € (kept by a no-change save); a saved devis's preview keys the repeat « (2) »; blank labels are left unnumbered by the shared helper and price nothing on the preview, the creation and the save (4)
- [x] `fiche-preview-save-matrix` — rule 94 reading (loop t16, the reviewer's `pa.js` invariant harness made permanent): the fiche rebuilt from the client's own modules (`bookingFormHydration`, `applyQuoteToForm`, `ficheQuoteBody`), direct and Booking × 11 stay moments (incl. late guest and three admin-unlocked ones) × 19 gestures (free line, option, resource, paid flags): an accepted save stores the live preview's figures and each line's amount and routing; a refusal is a known code (22)
- [x] `free-line-unit-override` — rule 94 reading (loop t16, S16-1): a stay holding a free line, an option added / a quantity raised with a stray « undefined » unit → priced at its own unit, preview = save; an article key is still read; the same on a devis (4)
- [x] `free-line-label-identity` — rule 94 reading (loop t16, S16-3, the reviewer's `pb.js` made permanent): creation, its preview, devis write and conversion × 10 label variants (0 € and blank lines included); stored stay × 3 moments × 9 fiche gestures, priced and not (one row per key, preview = stored keys, a renamed row keeps its facts, a line removed and re-typed is a new row without the discount); a paid line removed and re-typed → 409 `LINE_PAID`; a caller naming neither the row nor a new line is still matched by its text (rule 19); a SAS re-run with a case change keeps its rows (40)
- [x] `free-line-resave-identity` — rule 94 reading (loop t16 verify, VS16-1): a typed free line saved, the fiche kept open, saved twice more with the client's own payload (keys a save stored) → same row, never `LINE_PAID`; before the arrival, started locked fiche, admin-unlocked; plain and paid by a note (6); VS16-2: typed, saved, discounted, renamed → same row with its discount, moment and sale date (+2); VS16-3: a repeated label × 3 orders × preview echo or not → 200 and rows kept, the numbered line renamed keeps its row (+7)
- [x] `free-line-writer-identity` — rule 79 reading (loop t17, D17-1, the data reviewer's `p4` made permanent): « Bois » and « Bois sec » × before the arrival / started × plain, discounted, paid by a note × every case and spacing variant the judges' key accepts, posted without id → 200, same lineId and discount (54); `replaceCustomOptions` keeps a re-cased SAS line's row and marker, an appended line takes neither; two SAS lines of one label keep their own key, a renamed one keeps its marker (2); the pairing of priced and posted lines, and the engine drops exactly what `isPricedCustomLine` drops (2); O-V17-1: a 0 € or blank line with its id names no row — 4 shapes + control, preview = save = stored lines and discounts (5) (63)
- [x] `extra-sale-sub-cent-custom-line` — rule 25 reading (loop t18 O18-1, the apps reviewer's `ga18` probe made permanent): every amount of a table that straddles the half-cent (0.001 … 1.234 €, 0, negatives) × a label or a blank one × before / during the stay, through `quote` and `sell`: sold exactly when `isPricedCustomLine` prices the line (one row, one « Vente » entry), otherwise 400 `INVALID_REQUEST` with no row and no history (44); the table holds both sides of the boundary (1) (45)
- [x] `free-line-retyped-paid-books` — rule 94 reading (loop t16 S16-3 b) × accounting-books-the-money-collected rule 17 (loop t17, the books reviewer's `p17-retype` made permanent): a solde-paid free line kept or removed and retyped in one save × before the arrival / started × discount or not × `readsSaleLines` 0/1 → 200, each payment's allocated total unchanged, no allocation on a line that is gone, the solde's journal entry and the frozen receipt split identical (16); paid by a note, retyped → 409 `LINE_PAID`, nothing written (2) (18)
- [x] `guest-app-order-lines-preview-save-matrix` (guest-app plugin tests) — rule 94 reading S14-3 + guest-app rule 110 a (loop t16 apps « ga16 » made permanent): a stay holding app-ordered lines, 2 platforms × 4 moments × 6 mutations: preview = save; the 8 `ARRIVAL_EXTRAS_FROZEN` refusals write nothing and touch a line the fiche's `editLock` freezes (raw API only) (48)

### Client Vitest suites (named 2026-11-16, stabilisation loop t2 P2-2)
- [x] `ReservationPage.unlocked-preview` — rule 94 reading (loop t15, S15-1): a locked fiche's live quote sends no unlock; after « Déverrouiller cette fiche » every live quote sends `unlockPast: true` (1)
- [x] `ReservationPage.fiche-busy-invariant` — rule 101 reading (loop t16, UI16-1) and rule 94 reading (loop t16, UI16-2): table-driven, the bar entries and the handlers outside the fieldset enumerated from the page's source and the summary's `onClick` sites from PricingSummary's, each with a policy row; desktop bar and phone « Plus d'actions » held in four states (started / not started × re-read in flight / failed), the lock never flips, the summary's controls disabled during the re-read and the switch (and, rendered with every kind of line, none reaches the page while held), a field typed during a panel write is read-only, a save in flight sends no second PUT, mid-switch « Créer un devis » and « Enregistrer et quitter » are disabled with the reason, and the admin unlock alone leaves the fiche clean (22)
- [x] `ReservationPage.save-quote-body` — rule 94 reading (loop t16, S16-1, S16-2): an unlocked fiche's save-time quote carries `unlockPast` and equals the live preview's body; a locked fiche sends no unlock; no quote of a fiche holding a free line names a unit under « undefined » (3)
- [x] `ReservationPage.resave-typed-line` — rule 94 reading (loop t16 verify, VS16-1): a typed line saved through « Envoyer la demande de solde » (save-and-stay) is sent `newLine` once, then without the flag under the same key (preview too); a line typed after the save is new; admin-unlocked fiche the same; a fiche read again sends its row ids (4); VS16-2: the re-read's row ids land on the lines, the fiche stays clean, a rename is sent with its row id (+1); VS16-3: two typed « Bois » → « Bois (2) » shown, fiche clean, next save names each row with its own label (+1)
- [x] `ReservationPage.post-save-sequence` — rule 94 reading (loop t17, S17-1, the sale reviewer's `t17-devis-adopt` made permanent): stay (« Envoyer la demande de solde ») and devis (« Enregistrer le devis ») × one and a repeated typed label → the stored labels shown, the fiche clean (4)
- [x] `ReservationPage.ledger-requote-body` — rule 94 reading (loop t17, UI17-1, the ui-process reviewer's probe C made permanent): the ledger re-quote sends a typed line `newLine` before any save, and its stored row id without the flag after a save that keeps the fiche open (2)
- [x] `bookingFormHydration.stored-custom-ids` — rule 94 reading (loop t16 verify, VS16-2): sent lines ↔ stored rows in order, numbered repeat and case/spacing accepted; another count, label or a missing id → null (2); VS16-3: the stored label taken only when the text is the one sent (+1)
- [x] `ficheQuoteBody` — rule 94 reading (loop t16, S16-2, S16-3): the one body carries every preview field (unlock, babies, platform fields), overrides win, the line payloads (a typed free line sent `newLine`), devis / new devis markers (4)
- [x] `ExtrasSection.paid-custom-label` — rule 123 (loop t11, S11-1): the paid free line's description disabled with « Déjà payée : libellé figé », the unpaid one editable; none named → no caption (2)
- [x] `ReservationSasDialog.stay-due` — rule 117 (loop t8, S8-1): the stay page renders the preview's planned solde, the commit sends `displayedStayDue`; a 409 `STAY_DUE_CHANGED` is shown and the recap read again (2)
- [x] `ReservationSasDialog.stay-step-plan` — rule 117 reading (loop t9, UI9-1): stored 300, the plan settles it → no stay page, nothing sent; nothing stored, the plan raises 300 → the page comes in with 300 and the commit sends it (2)
- [x] `ReservationSasDialog.failed-preview` — rule 117 reading (loop t22, UI22-3): the SAS pages that show the preview's money, enumerated from `previewShown`, equal the table; each with a failing preview says why with « Réessayer », disables what acts on the amount, and « Réessayer » brings the figures back with the focus kept in the dialog (7)
- [x] `ReservationSasDialog.stay-step-credit` — rules 117, 118 (loop t9, O9-1): stored solde 30, the plan credits it to 0 → the stored 30 € is never shown, no stay page, nothing marked paid (1)
- [x] `ReservationSasDialog.reception-owed-keys` — reception rule 18 reading (loop t9, A9-4): LINE_OWED's `owedKeys` go back to offered, the next « Valider » sends them (1)
- [x] `ReservationPage.extra-sales-panel` — rule 101 (UI2-1 to UI2-4): a started stay with the window open sells and moves its lines, a collected departure does not, the fiche's `saleDetail` read once, a dirty fiche holds the writes and keeps the typed note, a write on a clean fiche re-reads without the loading screen, and while the re-read is in flight the fiche is busy (fields read-only, « Enregistrer » disabled)
- [x] `ReservationPage.quiet-reread` — rule 101 (loop t3 UI3-1 to UI3-3): the selects refuse to open during the re-read, before and after its form lands; the summary keeps the last quote and the quote is asked again; a failed re-read keeps the page read-only with « Réessayer », and the retry brings the form back; a save-first action saves nothing while the re-read is in flight or has failed (loop t13 UI13-1); the bar's save-first actions are disabled with « Fiche à relire. » (desktop and the phone's « Plus d'actions »), and a refused save keeps « Nouvelle note » open with nothing settled (loop t14 UI14-1/UI14-2); a started stay stays locked through an in-flight or failed re-read (the lock never flips), and « Annuler le séjour », « Supprimer », « Transformer en devis » are disabled with « Fiche à relire. » on desktop and in the phone's « Plus d'actions » (loop t15 UI15-1)
- [x] `ExtraSalesPanel.fiche-reload` — rules 27, 30: every accepted write asks the fiche to re-read, a refused one does not; a locked panel offers no action; a failed read shows « Réessayer »
- [x] `SaleDetailList.moment`, `SaleDetailList.groups`, `SaleDetailList.discount` — rules 13, 31, 95: the moment menu lists the line's `moments`, the groups, the discount chips
- [x] `StaySalesSection.accessibility` — rules 31, 32: the SAS sections' accessible names and targets
- [x] `PricingSummary.refunded-line`, `ReservationSasDialog.refunded-line` — rule 108 (loop t7, D7-1): a refunded offered line reads offered with no toggle, the other offered line keeps « ✓ Offert » (2 + 1)
- [x] `RefundDialog.cash-part` — rule 112 (loop t7, B7-3): the cash part opens « Caisse interne » with its lines and announces the rest; without it, the whole trop-perçu by transfer (2)
- [x] `RefundDialog.cash-part-means` — rule 112 reading (loop t8, UI8-4): another means takes the cash announcement away, « Caisse interne » shows it again (1)
- [x] `RefundDialog.cash-part-amount` — rule 112 reading (loop t9, UI9-2): another amount or a removed line takes the cash announcement away, the proposed amount shows it again (2)
- [x] `ReservationPage.overpaid-cash-part` — rule 113 (loop t8, UI8-1): the save's 409 `overpaymentCash` opens the dialog « Caisse interne » on 30 with the announcement, and posts it (1)
- [x] `ReservationPage.refunded-line-reread`, `ReservationPage.refunded-line-key` — rules 108, 114 (loop t8, UI8-3, UI8-5): the refund locks the line at once, its deletion gives the toggle back; the line is matched on the served key only (1 + 2)
- [x] `SaleDetailList.credit`, `StaySalesSection.credit` — rules 104 e, 106 c (loop t6, UI6-1 to UI6-3): the credit line read-only in the fiche's panel, « Reste à payer » the served figure; no « Offrir » on the departure credit
- [x] `ReservationSasDialog.arrival-seed` — rule 107 c (loop t6, S6-3): the dialog seeds the offered lines from `arrivalSeed.offeredKeys` (2)
- [x] `ReservationSasDialog.paid-line-offer` — rule 107 d (loop t6 S6-4, loop t7 UI7-2, UI7-3): arrival and departure, the 409 asks, confirmed commits again with `forceOverpayment`, « Garder » bills the named line again and commits nothing (4)
- [x] `SuggestedArticlesStep.stored-groups` — rule 13: the stored groups placed as the server serves them
- [x] `StandaloneSaleDialog.link-lost` — rule 53: a link the server no longer holds is said, never re-minted silently
- [x] `FinancePage.phone-sale-button` — rule 88 (UI-17, UI2-9): on a phone one « Vente hors séjour » button at the top, drawn while the dashboard loads and when it is refused
- [x] `StandaloneSalesTodayCard.no-button` — rule 88 (UI2-9): without `onNewSale` the day's card draws no button

### Proof
- [ ] Price gate (rule 68): `price-gate.unit.test.js` green on every commit of A, B and C, with the allowlist reviewed by the owner; `price-gate-anonymity`, `price-gate-anonymise`, `price-gate-figures`, `price-gate-compare`, `price-gate-move-proof` unit tests green
- [ ] Review per rule 69 (held once after B + C + the outside-booking mini SAS, owner 2026-11-12): one integral review with the PROVEN / NOT PROVEN checklist, one grouped fix, one verification pass
- [ ] Stabilisation per rule 69 after PR C: rounds of integral audit → grouped fix → verification until a round with zero findings; findings table per round separating old defects from regressions
- [x] rule 124: `outside-sale-single-rule.unit.test.js` (every price type × planning card × insurance, the counter / suggestions / fiche agree with `outsideSale`, the sellability endpoint and its 400) `ExternalSaleFields.sellability.test.jsx` and `useOutsideSellability.answer.test.jsx`
- [ ] the replay hashes every accounting export file (CSV per month, sales JSON, synthesis) besides the quotes (rule 64)
- [x] `scripts/price-gate/move-proof.mjs` at every commit of PR A (rule 73): every unmatched removed line read and classified as rewiring or glue
- [ ] `scripts/pricing-replay.mjs` before/after on a fresh prod copy at the three checkpoints of PR A (0 diff; rule 73 amends rule 35), at PR B's first commit (0 diff), at PR B and PR C heads (listed diffs only)

### Manual UI verification
- [ ] Simulator scenarios replayed on the dev server: direct stay before check-in time (shop card / note), platform stay after check-in (note → departure), SAS arrival opened after check-in time with a departure sale, fiche manual addition, moment change journaled, discount on « Tout », SAS offer of a paid line refused
- [ ] « Vente hors séjour »: drinks to a walk-in, external VAT rate on the receipt, journal row
- [ ] Mobile 390 px and desktop 1280 px: fiche dialog, both SAS recaps, guest cart, « Vente hors séjour » dialog

## 8. Out of scope

- Changing any price, rounding or collection rule of existing stays in PR A (rules 33-36).
- Integer cents inside the pricing units (Q9; separate spec once the split is in place). DISCOUNTS' new
  targets work in cents from the start (rule 40) because they have no stored past to keep.
- Moving the accounting export to read line settlements (it keeps reading today's records).
- External hourly bookings' own invoice model (`resource_bookings`); only their grid and VAT move to the
  shared units in PR B.
- Discount codes and promotions; new payment providers.
- A settings UI for the new component keys (rule 50): PR A only reads today's columns; editing goes through today's screens.
- Merging external hourly bookings (`resource_bookings`) into `standalone_sales`: they stay their own model, priced and fulfilled by the shared units.
- UI rework of the guest app beyond reading the new payloads.

## 9. Open questions

- **Q1. When is a stay "started"?** — **Resolved 2026-11-11 (owner):** once the arrival date and check-in
  time have passed, Europe/Paris (rule 20). The arrival mark and the arrival SAS change only the display; a
  sale after check-in time with the arrival SAS still open is « à payer au départ », shown in the open SAS,
  movable to the arrival by the operator.
- **Q2. More of an article already on the fiche: append or merge?** — **Resolved 2026-11-11 (owner: follows
  the recommendation):** append a new line; display groups them (rule 13).
- **Q3. Where the components live.** — **Resolved 2026-11-11 (owner, widened):** core
  `server/src/domains/pricing/utils/pricing/`, one file per unit (rule 1); loader in `models/`; plugin articles through
  `ctx.articleFamily` (rule 47; amended 2026-11-11).
- **Q4. May the operator change an unpaid line's moment?** — **Resolved 2026-11-11 (owner):** yes, journaled;
  a paid line is frozen (rule 37).
- **Q5. Shop card payment on a platform stay before arrival.** — **Resolved 2026-11-11 (owner):** allowed,
  through a separate Qonto link, outside the platform price (rule 29).
- **Q6. Discounts on extras.** — **Resolved 2026-11-11 (owner, overrides the earlier default):** discounts
  apply to nights and extras, by target, with the allocation of rule 40; existing discounts keep their effect
  (`target = 'nights'`).
- **Q7. The `feature/guest-app-from-j7` branch.** — **Resolved 2026-11-11 (owner: follows the
  recommendation):** freeze it, do not merge; rebuild its money path in PR C.
- **Q8. Replay tolerance.** — **Resolved 2026-11-11 (owner: follows the recommendation):** zero diff on PR A
  and PR B's first commit; every later diff listed and approved.
- **Q9. Integer cents.** — **Resolved 2026-11-11 (owner: follows the recommendation):** later, as its own
  proved change.
- **Q10. Product added on a stay not yet sold.** — **Resolved 2026-11-11 (owner: follows the
  recommendation):** the ordinary fiche save until the first lock, then `extraSale`.
- **Q11. Default target of a new discount typed on the fiche.** — **Resolved 2026-11-11 (owner):** « Nuits »
  (rule 58).
- **Q12. Does a stay discount on « Articles » / « Tout » also cover sales made later?** — **Resolved
  2026-11-11 (owner):** no (rule 59).
- **Q13. Where an external sale is recorded.** — **Resolved 2026-11-11 (owner):** as recommended: a core `standalone_sales` record (rule
  53), journalled through the existing `standaloneSales` hook, entered from a « Vente hors séjour » dialog on
  the Encaissements page, delivered in PR C. Alternatives: a hidden pseudo-reservation (rejected: it would
  pollute occupancy, statistics and the tourist-tax report), or a resource-booking-like plugin table (rejected:
  drinks are not a resource).

- **Q14. A generic copy-paste detector in CI?** — **Resolved 2026-11-11 (owner):** no `jscpd`; the targeted
  static guards of rule 66 are enough.
- **Q15. The Gîtes de France commission basis.** — **Resolved 2026-11-11 (owner):** as recommended, two
  named bases of PLATFORM PAYMENT selected per platform. The GdF intake writes `commission = rent − net rent`
  (the centrale's statement, commission on the rent only), while every other path uses `gross − payout −
  withheld tax − acompte commission`. Recommended: keep both as two named bases of PLATFORM PAYMENT
  (`statement` and `rentOnly`), selected per platform by a setting, so each formula exists once and GdF
  stays byte-identical; the intake replay of rule 71 proves it.

- **Q16. Refunds: data model and behaviour of PR B.** — **Resolved 2026-11-12 (owner).** The decisions O-1 to O-11
  and the conflicts C-1 to C-5 of `docs/rapports/2026-11-11-refunds-map.md` §4-§5, read against rule 74's allocations,
  were put to the owner in one HTML summary and answered:
  - **O-1 (a)** a REFUNDS component of its own (delivered by PR A).
  - **O-2 (a)** a `refund_obligations` table, status `open` / `settled` / `cancelled`, a close action; the register
    holds money that left only (C-1). Rule 75.
  - **O-3 (a)** a `card` means with `providerRefundRef`; no Qonto refund API.
  - **O-4 (a)** a refund line points at the precise sale line (`lineRef`), the legacy `lineKey` kept (C-2). Rule 79.
  - **O-5 (a)** money received for a stay never booked: an obligation opened then settled, no journal entry.
  - **O-6 (a)** only a free line of origin `overpayment` lowers the trop-perçu; the difference is listed (0 production rows).
  - **O-7 (b)** the **new formula everywhere**: trop-perçu = Σ allocations − line totals for all stays, legacy
    included, through backfilled allocations; not the recommended adapter, every legacy difference goes to the
    owner's review in `allowlist.json`. Rule 76.
  - **O-8 (a), final** refund lines are re-rated with the stay's period, as today (the owner first chose a frozen
    rate and reversed it on 2026-11-12 after seeing the 4457 residue). `reservation-refunds.md` rule 14, the
    `schema.sql` comment and rule 64 are reworded; `vat-optional-mode.md` rule 16 is unchanged. Rule 77.
  - **O-9 (a)** `cancellationKeptCents`, `cancellationIndemnityCents`, `refund_nettings` and the compensation's
    `refundId` are stored. Rule 78.
  - **O-10 (a)** lowering, offering or removing a paid line is refused by default; on confirmation an obligation
    (origin `lineLowered`) of the line's excess is opened. Rule 23.
  - **O-11 (a)** the three tie strategies stay named.
  - **OD1 (a)** `per_hour` with hourly-resources off: stored lines keep their core-hours price, new requests are
    refused; no diff (rule 47).
  - **S5 against rule 74:** no `paymentRef` column on refund lines; a refund is a negative allocation naming the
    payment it gives back.
  - **Technical calls (not product questions):** the lines get a stable `lineId` carried across the save instead of a rebuilt
    table with an upserting save (Q-B1 as built, rule 79: a rowid-alias `id` would change the order the readers get); no
    `settledCents` column, the amount is Σ allocations (Q-B6b); a `books` flag on
    allocations (Q-B4); `paymentRef` NULL for a legacy refund with no derivable payment (Q-B5); the platform keeps
    refunds rule 38 (Q-B3); `legacyBucketSplit` moves to the core (Q-B23); the J-7 items (`flagBasketRefund`,
    `exactMergedTotals`, `guest_orders`, `deferredCents`) are PR C (Q-B13).
- **Q17. PR C: line identity, links, guest app, outside visit.** — **Resolved 2026-11-12 (owner):** Q-C1 (a) true lines, with a schema floor in the updater (rule 85); Q-C3 the card order line appears only once paid (rule 87); Q-C4 J-7 rules 68 and 94 dropped; Q-C7 a session added to a paid line is a new line; Q-C9 the sale button is core; Q-C11 three catalogue fields (rule 88). Technical calls Q-C2, Q-C5, Q-C6, Q-C8, Q-C10, Q-C12-Q-C14: rules 86 and 89.

## 10. Migration plan — three PRs

Each PR targets `inte/plugins` (PR C: `master`, `inte/plugins` being retired on 2026-11-13), is provable on its own, and carries the replay result in its body. Inside a
PR, one commit per unit so the replay can be bisected.

| PR | Content | Proof | Size |
|---|---|---|---|
| **A — Units, byte-identical** | price-gate fixture captured on `price-gate-baseline` and the gate test (rule 68); `scripts/pricing-replay.mjs` and baseline; extract, one commit each: `money`, NIGHTS, EXTRA GUESTS, TOURIST TAX, EXTRAS host + ALLOWANCES (read-only form of today's free units), STAY CLOCK (`phaseOf` + `stayClockModel`; feeding the phase to COMPOSE in place of `todayIso`/`midStayWindow` is PR B, rule 45), PLATFORM PRICE, DISCOUNTS (target `nights` only active), VAT (per (family, rate) group, every line `hosted`; the line allocation is PR B, rule 51), TOTALS (aggregation only), SCHEDULE, SETTLEMENT (reading `inComplement`); the Articles head, family registry, instance factory and the 7 core families, with `hourly` wrapped from the contributor alias; the VAT component fed by tagged amounts, and the five VAT copies (engine, `accountingModel.bucketFromTtc`, `financeModel.htAmount`, `paymentLinkItems.buildVatItems`, `bookingPricing.vatOf`) switched to it; the ports with core adapters and `SettingsProvider` reading today's columns, each component's `settingsSchema`; `pipeline.js` and `stayQuote`; `calculateReservationQuote` = COMPOSE | also PLATFORM PAYMENT (engine clamp, net received, `computePlatformCommission` re-exported) and the intake adapter behind `reservations.update` (rules 70-71) | price gate green with an **empty** allowlist; intake replay 0 diff; intake plugin suites green; golden + replay **0 diff at every commit** (quotes, links, CSV months, finance); `article-family-contract`, `articles-head-contract`, `vat-component`, `pipeline-composition`, `settings-provider` green | XL — ~5 300 LOC moved or new, ~2 900 LOC of tests (~33 files); 7-9 coder passes; review by commit; A1/A2 split available |
| **B — Lines, sale service, detail, accounting output** | commit 1: line columns + `discountTarget` + backfill (0 diff). Commit 2: `AccountingOutput`, `legacyBucketSplit` and the `csvJournal` / `salesJson` / `synthesis` exporters replace the accounting-export entry builders; tourist-tax report on TOURIST TAX (0 diff on every export file). Then: the B call sites of rule 45 go through `phaseForReservation` (routing by date and check-in time), and the phase is fed to COMPOSE in place of `todayIso` / `midStayWindow` (listed diff 1); VAT line allocation (rule 51); `extraSale` quote/sell + API; fiche « Ajouter un produit », moment menu, discount targets and line discount; SAS upsells and departure charges through EXTRAS; one HOURLY TARIFF (evening supplement as component, `bookingPricing` on the same grid); `saleDetail` + `SaleDetailList` in fiche and both SAS; platform card link separate; `ficheSale` / `sasSale` pipelines; FULFILMENT port + bath adapter (`SlotAvailabilityProvider`, SAS bath sessions confirmed in the sale transaction); domain events of rule 55 with the calendar observer; `vatRate` / `fulfilmentRef` line columns; external-context VAT keys (`standaloneVatRate` moved); retire `sasOptionSale`, bath-linen offer, `prepaidNetter`, `arrivalPaymentDetail.billableLines`, VAT copies; PLATFORM PAYMENT in penalties, settlement, cancellation and `linkAllowed`; the `PlatformBookingIntake` port (`reservations.fromPlatform`, SDK 2.30.0); iCal default options through the Articles head | price gate green, allowlist entries = the listed diffs only, owner-reviewed; commits 1-2: 0 diff (quotes and every export file); head: **listed diffs only** (below) | XL — ~4 000 LOC + tests; 6-8 passes |
| **C — « Mon séjour dès le J-7 » rebuilt** | _(scope widened 2026-11-12: the mini SAS of an outside visit, `outside-booking-sas.md`; the generic `SuggestedArticlesStep`; the standalone payment link, rules 53 and 86; size XL, about 5 passes; rules 84-89)_ guest app on the `shopSale` pipeline: judge = `extraSale.quote`, commit = `extraSale.sell`, bath card holds = fulfilment holds, e-mail observer; the external sale (`externalSale` pipeline, `standalone_sales`, API, « Vente hors séjour » dialog, journal through `standaloneSales`, Q13); keep UI, slots, stock, e-mail, spec rules on UI/slots/stock/e-mail; move the C call sites of rule 45 to `phaseForReservation` (same semantics, 0 diff on them) and turn on the static single-source test; remove `arrivalMoment.js`; delete `midStayOrderCommit.js` and W1-W12 (`pinOrderGrowth`, `beforeArrival`, `orderGrowth`, `exactMergedTotals`, `keepStay`, `settleOrderNoteBeforeArrival`, `deferredCents`/`PRICE_ROSE`, `heldInStayPrice`, `orderChargeKey`); rewrite `guest-app.md` rules 85, 93-101 as references to this spec, and **add the missing rules 104-106** (cited by the WIP code and tests, absent from `guest-app.md`, which ends at 103) at the end of its §3; retire `inComplement` readers, `priceLineContributor` alias, the `money` copies the replay proves identical; empty the allow-lists of rule 66 so the static guards are strict; intake date checks through STAY CLOCK; reconciliation helpers on PLATFORM PAYMENT; optional intake migration to `fromPlatform` | price gate green (allowlist unchanged unless listed); review-defect tests D1-D9 green; `standalone-sale` green; replay of non-guest-app stays 0 diff vs PR B head | L — −2 000 / +1 300 LOC; 3-4 passes |

The fourth candidate PR (retiring duplicates) is folded into B (SAS and VAT duplicates) and C (guest-app,
flags, aliases). The accounting output is commit 2 of B (provable at 0 diff before B's behaviour commits). The 2026-11-11 architecture amendments, both rounds, keep the plan at **three PRs**: the interfaces land
with the first code that needs them (rule 60); none needs a PR of its own.

**Behaviour that differs after PR B (the expected diff list to approve):**
1. A sale not yet paid is routed by STAY CLOCK (rule 20: date and check-in time). Today `hasGuestArrived` routes it (check-in
   box or arrival SAS): a sale between check-in time and a late check-in moves from arrival to departure; a sale
   after an early check-in mark but before check-in time moves from departure to arrival.
2. A further sale of a locked article is a new line (rule 13), not a merged quantity: line counts change, totals
   do not. _(PR C: the primary key still holds one line per article, so PR B completes the line — `merged: true`.)_
3. The SAS evening supplement becomes a component of the session's line: the `evening:<id>` custom line
   disappears, the amount is the same. _(PR C: see rule 24; PR B changes nothing the guest pays.)_
4. Hourly external bookings value the free hour at the day rate, like stays (rule 37 of the hourly spec); today
   `bookingPricing` uses the banded rate. Only bookings with a free evening hour differ.
   _(Delivered by PR B, pass 5: class E4, scope `resourceBookings`. Owner, 2026-11-12: for **new** bookings only — a stored booking keeps its
   price and breakdown (rule 83); prod booking 4 stays at 0 €, so the gate shows no `resourceBookings` difference.)_
5. SAS breakfast / catering / linen priced by EXTRAS: any cent difference against `sasOptionSale` is listed per
   stay.
   _(Delivered by PR B, pass 5: class E5 — the grid of 480 price types × parties shows no cent difference, and the replay of the SAS artefacts none.)_
6. Discount targets « Articles » / « Tout » and line discounts are new: no stored stay changes, new ones carry
   `discountCents` on their lines.
7. Lowering a paid line asks for confirmation and writes a refund owed.
8. The arrival detail, the collected split and the SAS recap are net of card-paid lines (review e M5): stays with
   prepaid card notes show lower « à percevoir » figures where they were wrong.
9. Lines carry their own `vatRate`; with one rate per stay the figures are unchanged, the breakdown gains a « TVA 10 % » row label.
10. A SAS bath session is booked through the fulfilment adapter in the sale transaction: a conflicting slot now refuses the sale instead of being caught by `validate` before it.
   _(Delivered by PR B, pass 5: 409 `SLOT_TAKEN` from `extraSale.sell`.)_

**What the J-7 branch keeps:** the guest PWA (cart, `PaymentChoice`, `SlotGrid`, `DeliveryTimeChips`,
`SlotPickerPage`, i18n), `SasArrivalOrdersStep` (fed by `saleDetail`), slot logic (`serviceHours`,
`scheduler.slotsForStay`, `availability` `heatFrom`, holds as occupancy), stock, orders model (status,
`collectAt`), `emailContext`, refusals, and the spec rules on UI, slots, stock, e-mail. **What it drops:** the
list in PR C.

**Risks.**
- **PR A grows** with the registry, ports, settings provider and pipeline (~5 000 lines). Mitigation: the interfaces are introduced first with today's code behind them (adapters read today's columns, the contributor is wrapped as the `hourly` family), then the units move behind them; contract tests run on every commit. If review load is too high, PR A may be split A1 (harness, ports, settings, pipeline skeleton, money) / A2 (units) without changing B and C.
- **PR A is large** (~4 000 moved lines). Mitigation: one commit per unit, replay on every commit, units moved
  verbatim (no rename inside a move commit), review by commit.
- **PR B mixes the backfill and behaviour.** Mitigation: the backfill is commit 1, proved 0 diff alone; the
  expected diff list above is approved before the PR opens.
- **The clock as single source** touches 13 call sites over B and C; the C ones keep their exact semantics (`arrivalDayReached` is today's `startDate <= today`), so they move at 0 diff, and the static test of rule 45 stops a new date comparison from creeping back.
- **Rule 20 changes an earlier owner decision** (`arrival-moment-is-the-check-in.md`): that spec must be
  amended in PR B for the routing of new sales.
- **Discount allocation on old stays:** none, `target = 'nights'` everywhere; the risk is on new discounts only,
  covered by rule 40's tests.
- **The accounting output touches declared months.** Mitigation: commit 2 of PR B is a pure refactor proved byte-identical on every CSV month of the prod copy, and old rows go through one legacy adapter that keeps today's derivation.
- **External sale is a new feature** inside PR C (Q13): it can be cut out of C into a later PR without touching the guest-app rebuild.
- **Time to J-7 in production:** three PRs instead of one more patch round; in exchange no more workaround per
  review.
