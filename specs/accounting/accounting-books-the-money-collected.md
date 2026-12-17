# Accounting books the money actually collected, ventilated where it was collected

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `fix/accounting-books-the-money-collected` |
| **Created** | 2026-08-24 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (rule-by-rule money audit).** Rule 7 amended (added guests' supplement books as accommodation on the complement). Rules 1-6, 8-17 match `utils/accounting/` and carry citing tests.

---

## 1. Context

Coherence audit of the whole dev copy of prod (7 months, 40 entries), run 2026-08-24 while checking
réservation #22275 (Jade Marchand, Abracadaroom). The structure is sound — every entry balances, no
negative line, no collected money missing from the export — but **the amounts on three quarters of the
entries are not the money that moved**.

Two independent defects, both in `accountingModel.buildEntry`.

### Defect 1 — a gross-up ratio fires on reservations it was never meant for

`specs/accounting/accounting-encaissement-effective-percent.md` introduced
`grossRatio = (finalPrice + touristTax) / (acompte + solde + complément)` to repair two **historical**
schedule shapes (the « solde = net » era and the `clientGrossAmount` era). Its own comment states the
ratio « is 1 for every reservation written by the current engine ». That is false in two situations:

- **A stay with a mid-stay / end-of-stay complement.** The bain nordique sold during Marchand's stay
  (30 €) is revenue inside `finalPrice`, but its amount is carved *out* of the three échéances. The
  denominator is therefore 30 € short and every entry of that reservation is inflated by 3,5 %.
- **A stay whose stored schedule drifted from the total** (a fiche edited after collection). Sigma
  #22226 has a schedule 28 € above its total, Bravo #22224 21 € above: their entries are
  *deflated* by 9 % and 12 %.

Measured consequence on Marchand, once the money is marked collected (simulated on a throwaway copy):

| | Reality | Books today |
|---|---|---|
| Virement Abracadaroom | 573,77 € | client debit **599,24 €** |
| Total collected | 735,77 € | client debits **761,24 €** |
| CA of the stay | 878,87 € | **908,29 €** |

The client's auxiliary account — the line the accountant reconciles against the bank — is off by
25,47 €. The entry still balances, which is why nothing ever flagged it.

Second-order effect: because the ratio pulls `finalPrice` into the numerator, **money settled in
« caisse interne » leaks back into the books**. Papa #22269's 6,50 € cash complement is excluded from
the export (correct) but re-injected into the solde entry by the ratio (wrong).

### Defect 2 — the revenue is ventilated per reservation, not per encaissement

In the stored-money path each entry credits *the whole reservation's* buckets scaled by
`fraction = revenue / finalPrice`. So the solde entry credits a share of option and resource revenue it
did not collect, and the complement entry credits a share of accommodation. On Marchand's solde — which
collects pure accommodation — the books credit 90,12 € of « prestations » and 23,51 € of « activités »
that belong to the arrival complement and to the checkout.

This is the defect Adrien described: the accounting must carry **one line totalling the options and
resources the client actually took, excluding anything settled in caisse interne** — not a proportional
smear of every line across every entry.

> **Path note.** 0 of the 46 reservations in the base carry per-line contribution snapshots, so the
> stored-money path below is the one that produces *every* entry the accountant reads. The
> contribution path is left untouched by this spec.

## 2. Goal

Every exported entry books exactly the money that encaissement collected, credited to the postes that
encaissement actually covers — so the client's auxiliary account always equals the bank movement, and
options and resources appear once, at their real amount, only when they were really collected.

## 3. Functional rules

### The money (defect 1)

1. **The stored échéances are the money.** In the entered-commission model the export computes
   `scheduledTotal = acompte + solde + complément + complément de fin de séjour` and
   `expected = finalPrice + taxe de séjour`, then:
   - `scheduledTotal ≈ expected` (± 0,02 €) → **ratio 1**, stored amounts booked verbatim. This now
     covers every current-engine reservation, *including* those with a mid-stay or end-of-stay
     complement — the case that was silently inflating entries.
   - else `scheduledTotal + commission totale ≈ expected` (± 0,02 €) → the **legacy « solde = net »
     shape**: ratio = `expected / scheduledTotal`, exactly as today. This is the only case that grosses
     amounts up, and it is what keeps réservation #7 (Gamma) booking 994 € of CA against a 903 €
     bank movement.

     > **Since 2026-08-25** the fiche of such a row disagreed with this branch: it deducted the
     > commission from a solde that was already net, and read « encaissé 812 € » where the journal and
     > the bank said 903 €. `specs/accounting/legacy-net-solde-schedule-repair.md` puts the commission back into
     > the échéance at boot, so #7 now takes the **ratio-1** branch above and produces the very same
     > entry. This branch stays — it is what makes that repair provably free of effect on the books —
     > but no reservation in production needs it any more.
   - else → **schedule drift**: ratio 1. The books follow the money; a fiche/total inconsistency is
     never resolved by inventing revenue.
2. **The complément de fin de séjour joins the denominator.** It is scheduled money like the other
   three, so a stay that sells a bain nordique mid-stay keeps a ratio of exactly 1.
3. **Caisse interne stays out, definitively.** With rule 1 no ratio can re-inject an off-books amount
   into another entry. Cash-settled complements remain un-exported, as before.
4. **The legacy `clientGrossAmount` path is untouched** (reservations with no entered commission).
   > **Reading of 2026-11-05 (audit R22-1, reservations slice).** A save has to keep the column for that to hold: no client
   > sends the retired field, and saving a platform stay wrote NULL (273 € of turnover gone from April and May 2026 on a
   > copy of the real data, with no refusal). `updateReservation` keeps what a non-direct stay stored unless the body
   > carries a number; absent, null and empty are « not carried ». What a direct stay stored is its own total, not a
   > gross: moved to a platform it is not kept. Test: `plugins/accounting-export/tests/platform-client-gross-kept`.

### The ventilation (defect 2)

5. **Each line is booked where it is collected.** Every billed (non-offered) option / custom option /
   resource belongs to exactly one destination:
   - `inComplement = 0` → **pre-arrival** (acompte + solde),
   - `inComplement = 1` → **arrival complement**, minus any share sold mid-stay,
   - the mid-stay share → **complément de fin de séjour**.
6. **Acompte and solde** credit `[hébergement, options pré-arrivée, ressources pré-arrivée]`, pro-rated
   by that encaissement's share of the pre-arrival revenue. Hébergement = `finalPrice − toutes les
   options − toutes les ressources`. On Marchand every extra is in the complement, so the solde credits
   pure accommodation — 655,29 € HT + 65,53 € de TVA, and nothing else.
7. **The arrival complement** credits `[options complément, ressources complément]` plus the tourist tax
   on 46710000. No accommodation — except the added guests' supplement (`extraGuestComplementSurcharge`), which is stay
   revenue from its first entry (`specs/platforms/platform-extra-guest-complement.md` rule 10, reading of 2026-11-05;
   `utils/accounting/accountingOutput.js` stored-money path). When the operator adjusted the complement, the fiche's stored
   ventilation keeps winning (`specs/sas/adjustable-complement-amounts.md` §3.6) — unchanged.
8. **The complément de fin de séjour is ventilated by line**, from its stored detail: a line keyed
   `res:*` credits the resources account (70601000), everything else — SAS lines (ménage, linge
   manquant) included — credits the options account (70600010). Today the whole amount lands on the
   options account, so Marchand's bain nordique was booked as a prestation.
9. **Options and resources keep their own accounts** (decision 2026-08-24): 70600010 « prestations
   complémentaires » and 70601000 « activités diverses » stay separate, with corrected amounts. The
   « one line » Adrien asked for is one line **per nature**, carrying the real total.
10. **A complement with no identified line** (money collected at arrival beyond the tax, with nothing
    to attach it to) credits the options account rather than letting the residue land on the tourist-tax
    pass-through.

**Edge cases:**
- Pre-arrival revenue = 0 (everything in the complement) but an acompte was collected → the whole
  encaissement credits accommodation (defensive; cannot happen with a consistent fiche).
- Offered lines (0 €) never enter any bucket, so they cannot dilute a ventilation.
- A refund keeps its own path (`buildRefundEntry`, per-line, already correct).
- A stay cancelled after collection keeps its entries in their original month, unchanged.

### Paid, then reduced (2026-10-18)

> **Why this was added.** The review of 2026-10-18 (F2) found a stay paid, then saved with fewer
> guests and less breakfast, booking `46710000 C-88,80`. The contribs captured when the solde was
> ticked described the bigger stay; used as they were, they overflowed the entry, and the export put
> the gap on its last credit, the tourist tax. An online payment goes through the same recorder as the
> manual tick (`specs/plugins/plugins-phase-3a-online-payment.md` rule 1), so it reached the bug too. Before
> that recorder, an online payment captured nothing and was booked pro-rata, which gave the right
> journal.

11. **Captured contribs that no longer fit the entry are not used.** When the contribs of an entry plus
    its tourist tax exceed the entry's amount by more than the 2-cent rounding residue, the entry is
    booked like one that never captured anything: pro-rata of the lines as they stand now (rules 5-7).
    No credit line is ever negative, and the 46710000 line is the stay's own tax. Contribs that still
    fit keep driving the entry as before. The money received beyond the new total is a trop-perçu, which
    the fiche reports (`specs/payments/reservation-refunds.md` rule 34).

### A gross-up entry that captured contribs (2026-10-19)

> **Why this was added.** The review of 2026-10-19 ticked the solde of réservation #13 (Gîtes de
> France, `clientGrossAmount` era: 706 € solde net, 907,20 € paid by the guest, no entered commission)
> on a copy of the Solio base. The tick captured contribs from the stored solde — 706 € of
> accommodation — and the contrib path used them as they were, while the entry's CA is grossed up to
> 907,20 € (rule 4, `specs/accounting/accounting-encaissement-effective-percent.md` rule 1). The 201,20 € of
> commission the contribs leave out fell on the last credit, the VAT line:
> `CDAUSQU D706 | 622600 D201,20 | 70600000 C641,82 | 44571100 C265,38` — 41 % of VAT. Rule 10 of the
> effective-percent spec assumed every contrib row was a current-model row (ratio 1); a legacy row
> ticked today is not. The same row without contribs books `70600000 C824,73 | 44571100 C82,47`, which
> is what its five paid siblings (#1-#4, #8) already book.

12. **Contribs are used only on an entry that is not grossed up.** When the gross-up ratio of an entry
    is not 1 (the `clientGrossAmount` era, or a « solde = net » schedule the boot repair left alone),
    its contribs describe the stored net amount, not the CA the entry books. The entry is then booked
    like one that never captured anything: the stored-money path, which pro-rates the gross-up over the
    postes it collects (rules 5-7), so the VAT line is the sales rate applied to the revenue. Entries
    with a ratio of 1 — every reservation written by the current engine — keep their contribs as before.
    On the Solio base this changes réservation #13 only, and only once its solde is ticked: no month
    already collected changes (the 36 months 2025-2027 export byte-identical before and after).
    (Numbered 12 to keep the identity it has on `inte/plugins`, where rule 11 — contribs that overflow
    a reduced entry — also lives; master has no rule 11.)
    **Reading of 2026-11-11 (shadow trial of 4.0.0):** whichever path books an entry of a platform stay — adjusted
    complement, paid split, contribs, or this stored-money fallback — it carries `clientGrossAmount = round2(effectiveGross)`,
    the gross the guest paid (« Brut » of Comptabilité › Plateformes). The fallback returned the stored column, NULL on a fiche
    that never held one, and the cell went blank (#13 of Oct-2026 = 907,20; #22298 of Sep-2026 = 259,13 under 3.21.0). An own-channel
    stay (`direct`, or a platform counted as a direct sale — read through `isDirectChannel`, never by name) that never
    held a stored gross keeps none to show (`platformsPreview` renders « — »), and the on-site entries (end-of-stay, mid-stay note, refund, compensation) carry no
    gross by design: nothing the platform collected. accounting-export 1.2.3. Test:
    `accounting-platform-gross-fallback.unit.test.js`.
    **Reading of 2026-11-11, second shadow trial (Adrien's decision):** « Brut » shows the PLATFORM's gross — what the platform
    billed the guest — as recorded on the fiche: `platformGrossAmount`, else the older `clientGrossAmount`. The recorded figure
    is shown first, for any channel, an own channel (`direct`, or a platform counted as a direct sale) included. It is blank
    only when nothing is recorded AND the channel is in direct mode (read through `isDirectChannel`, never the name). A
    channel that is not in direct mode with nothing recorded falls back to the stay price WITHOUT the complements paid on
    site (`finalPrice − complementAmount`, the tourist tax a complement carries, `touristTaxInComplement = 1`, not being part
    of that price: 22211 = 171,14). Every path of `buildEntry` returns it through `platformBrut(row)`: the books keep reading
    `effectiveGross`, so no debit or credit moves (on a scrubbed 3.21.0 copy, 2025-01 to 2027-12, the sales CSV keeps every
    debit and credit; only two columns change: « Prix payé client » now follows the recorded platform gross, and « Commission » reads empty instead of 0 where no commission was recorded). « Commission » of the CSV and of the journal
    card is the entry's own commission line and nothing else: the former fallback `gross − price` is removed, it invented a
    commission from the platform gross (the complement entry of stay 9: 0 became 16,19). **Resolved 2026-11-11 (Adrien): deferred to the pricing refonte (4.2.0).** 4.0.0 keeps choosing whether to show the platform
    columns (« Plateforme », « Prix payé client », « Commission ») of the CSV and the journal card by the internal `direct`
    channel key (`entry.platform !== 'direct'`). On the production data this is correct: Lodgify counts as a direct sale and still
    shows its real commission. Reading the platform mode (`isDirectChannel`) instead would hide those columns on Lodgify (its
    rows carry a real commission, and the byte-for-byte golden `vat-regime-golden` shows them). The refonte's accounting output
    (the `csvJournal` adapter, specs/pricing/pricing-components.md) replaces this rule: the columns are shown as soon as an entry
    carries a commission or a recorded platform gross, whatever the channel. The other change of the sales
    CSV in 4.0.0 is « Commission » reading empty instead of 0 where no commission was recorded (the golden's `lodgify` row
    follows). Where 3.21.0 showed a stored figure it comes back (5 = 748, 6 = 793,65, 22209 = 315,
    11 = 1 983,92, 22275 = 720,82, which the previous reading showed as 865,82 with its on-site complements); where 3.21.0
    showed the computed price, the recorded gross replaces it (#13 943,20 instead of 907,20).
    accounting-export 1.2.4. Test: `accounting-platform-gross-fallback.unit.test.js`.

### Money already collected never moves (2026-10-27)

> **Why this was added.** The spec review of 2026-10-27 paid a 515 € stay (acompte 150, solde 365 with
> 15 € of tourist tax), then added a guest: the tax rose to 22,50 € and the engine billed the 7,50 €
> difference as an arrival complement. The October solde entry already exported was rewritten
> (`70600000 C318,18 → C311,37`, `46710000 C15 → C22,50`) and the 7,50 € complement, ticked paid,
> appeared in no month at all (Finance « Encaissé » 522,50 against a journal of 515). Separately, an
> installment of a past month moved on every later save of the fiche: its tourist-tax share and its
> revenue pro rata were recomputed from the stay as it stood. `accountant-accounting-export.md` rule 33
> says a month already exported keeps its cents.

13. **The tourist tax of a paid solde is the tax it collected.** Once the solde is paid, its entry books
    the tourist tax frozen at that moment (`touristTaxSoldeContribTtc`, plus the share an older acompte
    captured and reclassed); a tax that rises afterwards never rewrites it. The rise is collected by the
    arrival complement, and its entry books it on 46710000 (an entry carrying only tax, listed among the
    month's « écritures de taxe seule »). A solde paid before contribs existed keeps the live total.
14. **An installment books the split frozen when it was collected.** Recording an installment as paid
    stores its accounting split on the installment (`reservation_installments.paidSplit`: tourist-tax
    share, accommodation, options, resources, in cents, adding up to its amount —
    `utils/installmentPaidSplit.js`, `specs/payments/direct-installments.md` rule 47). The export books that split
    verbatim; a later save of the fiche moves no installment entry. An installment collected before the
    column existed (none in production) keeps the live split.

### Contribs that under-describe the entry (2026-10-28)

> **Why this was added.** The money audit of 2026-10-28 replayed the journal over the Solio base. Rule 11
> only refused contribs that EXCEED the entry; contribs that fall SHORT of it passed, and the gap was
> absorbed on the last credit, the VAT line. Réservation #13 (October 2026: solde saved at 907,20 € after
> a 706 € contrib was captured, no gross-up any more) booked `44571100 C265,38` on `70600000 C641,82`
> (+182,91 € of VAT); #22298 (September 2026: a custom option added after the capture, so with no
> contrib) booked C37,13 on C177,00 (+17,66 €). Rule 12's test modelled #13 with a ratio ≠ 1 and missed
> the shape the row has today.

15. **Contribs drive an entry only when they add up to it, in both directions.** Σ contribs (accommodation
    + options + resources) + the entry's tourist tax must equal the entry's encaissement within the
    2-cent rounding residue; whichever side the gap is on, the entry is booked on the stored-money path
    (rules 5-7). The rounding residue that remains on the last credit is therefore never more than a few
    cents, so the VAT line is always the sales rate applied to the revenue. *Effect on the Solio base:*
    #13 (October 2026) now books `70600000 C824,73 | 44571100 C82,47` and #22298 (September 2026)
    `C194,66 | C19,47`; the totals per entry do not move, only the revenue / VAT split. The app keeps no
    record of which months were exported, and rule 33 of `accountant-accounting-export.md` freezes the
    *cents* of a split, not a ventilation fix: a month the accountant already imported needs a
    correcting entry on their side (VAT −182,91 € / +182,91 € revenue for October, −17,66 € for September).

### What a booked entry keeps (2026-11-05)

16. **A collected arrival complement keeps the entry it was booked on (audit R22-6a).** Its entry was derived live, so any
    later save rewrote it: tax rising after the flip took the revenue (24,80 €: tax 4,80 → 7,20, revenue 18,18 → 16 HT), a
    party change overflowed the contribs and sent it from 70600000 to 70600010. The split is computed once, at the flip,
    with these same rules as they read then, and stored in `reservations.complementPaidSplit` (JSON, cents: tax,
    accommodation, options, resources, plus `lines` when each line's share is known): `utils/complementPaidSplit.js`, called
    on every path that collects it (fiche mark, arrival single payment, arrival and departure SAS, a withdrawn link). The
    export reads it first, on a ratio-1 non-adjusted entry, as long as it adds up to the entry; a trigger clears it with an
    un-tick. Money with no line to attach it to is what the accommodation gained when it did (a solde paid before its
    acompte), else a prestation (rule 10). Growth after the flip is claimed at the end of stay (mid-stay-extras rule 20). NULL on a complement collected
    before the column or adjusted by the operator: those read as they did. Test:
    `plugins/accounting-export/tests/booked-complement-entry-frozen`; every other flip path (arrival settle, arrival SAS,
    departure SAS, the model's save): `complement-split-stamped-on-every-flip`.
    *Amended 2026-12-10 (loop 2 r3, reservations-calendar-sas-d1):* the frozen split names only the lines the complement **collects**. A line moved
    or sold to the departure is stored `inComplement = 1` too (a line forced to the arrival then moved with `collectAt: 'departure'`; any sale during
    the stay on a platform stay), but it is the end-of-stay entry's: `storedSplit` weighs each forced line by its total less its mid-stay share
    (`collectedNetByLine`, consuming `perLine.midStayByKey` per key in the order `splitByDestination` does), and skips a line left with 0;
    `planRestSplit.shareOut` weighs the same way. So no `bucket:complement` allocation lands on a departure line and its coverage reads « none »
    until the end of stay is collected. Test: `complement-split-departure-line.unit.test.js`.
17. **Removing a paid line does not rewrite a booked entry (D11, Adrien; audit R22-6b).** The contribs a removed line held
    stay on the stay, per bucket, in `reservations.removedLineContribs` (JSON: key, label, bucket, acompte and solde contrib);
    a priced save records what the lines lost, net of what another line of the same bucket gained (a rename is no removal),
    and an un-tick drops its bucket. Every reader reads them as a line billed 0 €: `buildPerLineData` (so the export's
    entries and `soldeCaptureMatches`), `capturedScheduleContribs`, `capturedScheduleContribsByPoste`,
    `depositContribBuckets`, `soldeContribBuckets`, `collectedByLine`. A paid line of 142 € removed: the solde keeps
    70600010 129,09 € and 70600000 545,45 €, byte-identical, where it moved to 0 and 674,55 €. Test:
    `plugins/accounting-export/tests/removed-line-contribs`.
18. **The commission of a split solde counts pro rata everywhere** _(loop 2 round 3, accounting-export-d3, owner decision D-L2-11, 2026-12-10)_. On a
    counts-as-direct channel with an entered commission, a solde paid partly in the caisse interne books only its share on the books, commission
    included (`scaleEntry`); « Encaissé » (`comptaCollected`) subtracts the same share of the solde's commission, so the client account debit
    equals Encaissé: solde 654,80 €, commission 97,50 €, 30,01 € in the caisse interne → 531,76 € on both. Only the OFF-books share carries its
    commission away: the caisse-interne lines, the reste à percevoir and the part of the geste commercial waived on the caisse lines. A geste
    commercial keeps its commission (the journal's `bookedFigures` leaves it in the share): geste 30,01 € alone → 527,29 €; caisse 30,01 € + card +
    geste 30,01 € → 501,96 € on both _(second pass, 2026-12-10)_. _Third pass (2026-12-10)_: the same share applies on every reader of the stay's money — `totalSejour` (Synthèse, so `comptaCollected + remainingToPay === totalSejour` holds on every split shape) and the finance dashboard « Encaissé » rows (a split row nets the acompte commission and the solde's share + penalty of the first settlement carrying that bucket; the unsplit solde row uses the same helper `soldeCommissionOnBooks`), and `commissionOf` (Canaux revenue + commission = gross, the commission tile, the average platform rate), so a split solde's gross never exceeds the solde. Test: `server/src/tests/split-solde-commission-dashboard.unit.test.js`. Test: `plugins/accounting-export/tests/split-solde-commission-pro-rata.unit.test.js`.
19. **A tourist tax that fell after it was collected is booked on the stay's next entry** _(round 3 of the December 2026 loop, tourist-tax-d1,
    2026-12-10)_. Rule 13 books the rise of a tax after the solde was paid on the arrival complement; the fall was never booked when the same
    save added money due (a surcharge nets it INSIDE the complement: no trop-perçu, no dialog), so 46710000 kept the old tax while the declaration
    said the new one. The tax of the complement entry is now SIGNED (`computeTaxTtcForKind(…, allowFall)` and the split stamped at the flip,
    `complementPaidSplit`): a fall books a DEBIT of 46710000, the revenue lines taking the opposite (the money collected is unchanged, the tax is
    smaller, the rest is revenue). A complement already collected keeps its entry (rule 16); so does an end-of-stay complement already collected (verifier pass 4, 2026-12-10: it is never
    netted live, `taxFallAtEndOfStay` is gone): a fall after it is a dated entry of its own, below. Σ 46710000 of the stay
    equals `touristTaxTotal`; a month already exported is never rewritten, the delta goes on the NEXT entry. A fall that surfaces as a trop-perçu keeps
    its path (refund line « Taxe de séjour » debiting 46710000), and the fall the next entry books is NET of it (verifier pass 1: a fall already refunded
    is never booked twice: `refundsModel.touristTaxGivenBack`, `taxRefundedTtc` on the row, `complementPaidSplit.taxRefundedCents`; test
    `tourist-tax-fall-refund-first`). **Decided by the owner, 2026-12-10 (D-L2-12): a fall with NO later entry** (a stay whose solde is paid and no complement or
    end-of-stay sum follows) is settled by a **zero-money entry dated the day of the change**: debit 46710000, credit the stay's revenue (the accounts,
    VAT rates and split of the entry that collected the tax, solde else complement), no client line, no money. It is a new journal kind, `taxFall`
    (direction `taxFall`), written in the journal, the CSV and the sales JSON like the others, from `tourist_tax_fall_entries` (stored, dated, never
    rewritten, so a month already exported never moves and the entry never lands in one). Written by `touristTaxFallBooking.settleTaxFall`
    by EVERY gesture that can change what carries the fall: a stay save (whatever moved), a payment mark or unmark of any kind (`paymentAllocationsSync.syncStay`,
    the net under every payment path: arrival complement, solde, installment, caisse interne, end of stay, mid-stay note, split payment), a refund created
    or deleted; only when no entry still to come carries the fall (the arrival complement not collected yet: marking it collected in the caisse interne, or
    removing the line that sized it, hands the fall back to a dated entry the same day); idempotent (the settled falls are counted); a tax that rises back, or a refund that gave the
    over-collection back, writes the mirror entry (negative amount) up to what was settled. A cancelled stay's closing refund closes it too. One shared
    definition for the journal and the declaration (`utils/touristTaxFall`, verifier pass 3): a refund line « Taxe de séjour » first gives back the
    OVER-COLLECTION (what the stay's entries hold above the tax it owes; `reservation_refund_lines.taxAbsorbedCents`, written with the line the day it is made) and only
    the rest frees nights; the tax declared is the stay's tax over the nights not freed, and the signed fall an entry books is `declared − collected +
    refunded on the books + settled falls`, never positive (`refundsModel.touristTaxReading`, `taxReading` on the row, `taxFallOf`). A stay on an
    installment plan is settled like the others: what it collected is the tax each PAID installment froze (`reservation_installments.paidSplit.taxCents`; a
    paid installment with no frozen split reads as unknown and nothing is settled for it). Tests: `plugins/accounting-export/tests/tourist-tax-fall-triggers`
    (pass 4: the carrying line removed, the carrying complement collected in the caisse interne / unmarked, a paid installment plan, an end-of-stay complement
    already collected never netted and its month byte-identical). Earlier: `plugins/accounting-export/tests/tourist-tax-fall-after-collection`
    (direct percentage 30,00 → 20,04, per person 7,20 → 4,80, owner mode 32,52 → 21,64, forced to the complement 30 → 20,04, reversing platform with the
    withheld box 34,16 → 22,76). Pass 3: `plugins/accounting-export/tests/tourist-tax-fall-settled` (R1 refund 2,40 absorbed → 4,80, R2 refund 3,60 frees
    one night → 2,40, reversing platform 7,20 → 4,80, percentage child 30 → 20,04, the mirror entry, an exported month byte-identical, the CSV and the JSON,
    a cancelled stay closed at 0), `tourist-tax-fall-synthesis`.
20. **A paid solde that follows the platform's statement keeps the tax it collected** _(tourist-tax-d2 and accounting-export-d1, 2026-12-10)_.
    Reservation-refunds rules 38 and 40 let a paid solde follow the platform amount; they mean its figures (brut, options, commission), never its tax
    part. With the withheld box empty and the solde paid, the box reads as what the solde collected (`paidSoldeTaxTtc`: the acompte's and the solde's
    captured contribs), so the gap rule puts the difference in the accommodation and a party change after the payout moves the TAX (rule 19 books the
    delta), never the paid solde nor its exported entry. On a platform sale with no brut, what the live party owes beyond what the solde collected is
    the added guests' tax, asked in the arrival complement (platform-added-guests-tourist-tax rule 31), and the solde keeps its tax part. Test:
    `plugins/accounting-export/tests/paid-solde-tax-follows-complement`.
21. **A tourist tax that rose with no money to carry it is settled the day of the change, like a fall** _(loop 2 round 4, tourist-tax-e1, owner decision, 2026-12-10)_.
    Rule 13 books a rise through the complement that collects it; when the price fell by more (a child who does not come on a percentage lodging, a paid line cancelled with a
    party change, the reversing platform stay whose paid solde keeps what the platform paid, rule 20) no complement exists, and 46710000 kept the old tax while the declaration
    said the new one (20,04 → 30; 22,50 → 30; 4,80 → 7,20; 30,54 → 32,52; 31,20 → 32,52), the rise sitting in the accommodation as revenue with its VAT.
    `touristTaxFallBooking.settleTaxFall` now settles BOTH signs: when the books hold LESS than the stay declares and no entry to come carries the difference, it writes the exact
    mirror of the fall entry of rule 19 — a dated zero-money `taxFall` entry with a negative amount, credit 46710000 / debit the revenue split of the entry that collected the tax,
    dated the day of the change, never in an exported month, idempotent (the settled entries are counted), once per delta. It waits (writes nothing) while a solde (or an
    installment of the plan) is still to pay, because that payment will collect the new tax; while the arrival complement still to collect carries it; and while the end-of-stay
    complement still to collect claims it (rule 22). A rise is the TAX of the stay growing beyond what the books hold: a refund that freed a night lowers what is declared, never
    what the stay owes, so it never reads as a rise; and it is settled only against a solde whose captured contribs describe it (rule 11). `taxFallOf` keeps its job for the
    complement entry (≤ 0) and a complement no longer carries a rise a zero-money entry settled (`riseNetOfSettled`, `complementPaidSplit`). The fiche save settles after the
    end-of-stay complement is synced (`reservationsController`), every payment gesture settles through `syncStay`. Test: `plugins/accounting-export/tests/tourist-tax-rise-without-money`; the third pass (accounting-export-e2) pins the shapes the audit found with the paid solde and the complement together (a party lowered then restored before the payout, a child who does not come on a direct percentage stay, a complement capped at its own amount): `plugins/accounting-export/tests/tourist-tax-rise-settled`.
22. **The end-of-stay line « Ajouté après l'encaissement du complément d'arrivée » is split by bucket** _(loop 2 round 4, tourist-tax-e2, 2026-12-10)_. A guest added, or a tax
    that rose, after the arrival complement was collected is claimed at check-out on that line (platform-added-guests-tourist-tax rule 7; the arrival complement stays closed,
    mid-stay-extras rule 20). The end-of-stay entry books its TAX part on 46710000 (`utils/touristTaxEndOfStay.endOfStayTaxCents`: the rise of the tax beyond what the solde
    froze and the complement collected, less what a zero-money entry settled, bounded by the line) and the supplement of the guests added on the accommodation (70600000), no
    longer the whole on the prestations (70600010 at 10 %): 42,40 € of a third adult = 2,40 of tax + 40 of supplement; an owner-mode rise of 12,20 is all tax. The settlement of
    rule 21 counts the tax part as carried while the end-of-stay complement is to collect and as held once it is, so nothing is booked twice and Σ 46710000 = the tax declared.
    Test: `plugins/accounting-export/tests/tourist-tax-rise-after-collected-complement`.
23. **Of the tax a paid solde captured, the books hold only the share that reached them** _(loop 2 round 4, tourist-tax-e3, regression of rule 19, 2026-12-10)_. A solde paid in the
    caisse interne holds no tax on 46710000, a split payment holds the book share of its tenders (`bookedShareOf`, mixed-method-payments rule 26). ONE helper,
    `utils/touristTaxBooksHeld` (captured tax × `soldeBooksShare`; 0 when `balancePaidCash`), is read by the complement entry (`legacyBucketSplit.computeTaxTtcForKind`,
    `complementPaidSplit`) and by the settlement: the declared tax is scaled to the share the books hold (`touristTaxFall.booksOfDeclared`), so the fall booked is the fall × the
    share (pro rata, as the commission of rule 18) and Σ 46710000 of the stay never goes negative: pp 3 → 2 adults on a solde of which 300 € went to the caisse books 4,80 × share,
    and a solde wholly in the caisse books nothing (it debited 2,40 / 9,96 of tax the books never held). Idempotent at every boot (`paymentSettlementsModel.syncAll` re-runs the
    settlement of every split stay): what is already settled is counted, a stay settled before this rule is corrected by the mirror entry of the day. Test:
    `plugins/accounting-export/tests/tourist-tax-fall-caisse-interne`.
24. **Preview == save after a party change on a reversing platform stay** _(loop 2 round 4, tourist-tax-e4, amends rule 20, 2026-12-10)_. The fiche reopened quotes its stay with the
    tax frozen; the paid solde held as the platform's box (rule 20) is read that way there too, so the live quote of the saved stay shows the « Versement » and the total the save
    stored and the payout paid (CanalRev brut 650 paid 657,20, 3 → 2 adults: 652,40 / 657,20; percentage: the stored solde 680,48 kept), never the figures of before the rule.
    Test: `plugins/accounting-export/tests/tourist-tax-paid-solde-reopened-fiche`.
25. **ONE reading of « the tax the paid solde entry books »: the contribs it captured** _(loop 2 round 4 third pass, accounting-export-e1, 2026-12-10; amends rules 11, 13 and 20)_.
    The paid solde's tax is read from its stored contribs (`touristTaxAcompteContribTtc` + `touristTaxSoldeContribTtc`) by BOTH the journal's balance entry
    (`computeTaxTtcForKind('balance')`, `complementPaidSplit.soldeFrozenTax`) and the settlement of a tax fall (`touristTaxFallBooking.collectedReading`). The check
    that the contribs still describe the solde is ONE-SIDED: contribs that fall SHORT of the entry (the statement typed after the payout, platform-statement-after-payout rule 9;
    a pre-arrival line re-priced) still say what was collected, only contribs ABOVE it (a solde reduced after payment, rule 11) read the live tax. The rule-9 re-split therefore
    re-cuts brut, commission and revenue only: the June entry keeps its tax whatever the party does afterwards, and the dated fall is the only carrier of the fall (Σ 46710000 = the
    declaration, never booked twice). The dated fall weighs the revenue split the solde was PAID with (`computeBucketTtcsFromContribs`), not the live entry, so a later re-price never
    re-cuts it. The first save after the install on a stay that was already right writes nothing: rule 29 records the tax its entry booked as the tax it froze, so June does not move.
    Tests: `plugins/accounting-export/tests/tourist-tax-fall-statement-after-payout`, `platform-added-guests-tourist-tax-books` (rule 17).
26. **The commission of the solde follows the solde's OWN split** _(loop 2 round 4 third pass, accounting-export-e3, 2026-12-10; amends rule 18)_. A complement paid partly in the caisse
    interne (120 € = 60 € caisse + card) with a solde wholly by card no longer lowers the solde's commission in « Encaissé » (−7,55 / −7,60 / −10,76), the Synthèse, the dashboard rows and
    Canaux. The settlements' sync writes the share of the SOLDE the books carry (`reservations.splitSoldeBooksShare`, as the journal's `bookedShareOf(…, 'balance')` reads it, 1 for a stay
    with no split), `soldeCommissionOnBooks` reads it; a stay not synced yet keeps the stay-wide formula until the boot's `syncAll`. « Encaissé » = the journal's client debit on every
    platform mode. Test: `plugins/accounting-export/tests/split-complement-commission`.
27. **A refund that frees no whole night is a reduction of revenue** _(loop 2 round 4 third pass, accounting-export-e4, owner decision D-L2-13, Adrien, 2026-12-10; completes rules 19 and 21)_.
    The part of a « Taxe de séjour » refund that frees no whole night (1,20 € for one adult one night of two; the cents above the nights it freed) is booked as a reduction of the revenue, by a
    dated zero-money entry (credit 46710000, debit the revenue of the sale that collected it: the mirror of rule 19), so that Σ 46710000 always equals the tax declared to the commune. Never
    pro rata of nights. The cents of over-collection a refund line absorbed (under 1 €: a settled fall, 0,06 €) retain no night: a refund of one night's tax frees it. The sub-night mirror
    is not read as a settled rise (`riseSettledCents`). Idempotent; a caisse-interne refund touches no book; a stay partly collected in the caisse interne keeps the scaled settlement of rule 23 (no whole-night reading to mirror); a stay cancelled afterwards undoes the reduction (its own avoirs reverse the sale). Test: `plugins/accounting-export/tests/tourist-tax-refund-partial-night`.
28. **What a stay settles of its tax in one day is one entry** _(loop 2 round 4 third pass, accounting-export-e5, 2026-12-10)_. `settleTaxFall` adds a day's amount to the stay's entry already dated
    today (deleted at 0): 3 → 2 → 3 → 2 adults the same day is one entry of 2,40, not three. A day is never in an exported month. Test: `plugins/accounting-export/tests/tourist-tax-fall-same-day`.
29. **A solde that grew after its payment keeps the tax its entry booked: a one-time recapture** _(loop 2 round 4 fourth pass, accounting-export-e1, 2026-12-10; completes rule 25)_.
    Before rule 25 a paid solde whose contribs fell short of it (statement typed after the payout, a line re-priced) booked the LIVE tax and followed every party change. Reading its
    contribs now would move such an exported month (June 46710000 4,80 → 7,20) and book the fall a second time. The migration `solde_tax_recapture_v1`
    (`migrations/soldeTaxRecaptureMigration.js`, once, idempotent) therefore records, on each paid solde that grew (contribs short of it by more than the 2-cent residue), no installment plan,
    no tax riding the complement and no settled fall, the tax its entry booked (`touristTaxTotal − touristTaxAddedGuestsAmount − acompte contrib`) as `touristTaxSoldeContribTtc`. The
    entry is byte-identical and the catch-up writes nothing. A solde whose contribs matched (the direct or no-brut shapes holding more than they declare) is not touched: its catch-up is the
    correct fall. Test: `tests/solde-tax-recapture-migration`.
30. **A prepaid share reduces revenue only, never the tourist tax** _(audit 2026-12-17)_.
    A settlement paid partly by a prepaid line (a gift voucher) has its entries scaled to the collected share (rule 65 of `mixed-method-payments`, the voucher's own sale already booked its whole amount
    as 706 + VAT). The tourist tax is owed to the commune whatever paid it, so `scaleEntry` no longer scales it by that share: the collected part carries the tax first, up to what it collected
    (`taxTtc = min(tax, collected)`), and the revenue lines take the rest. 200 € balance with 10 € of tax, paid 100 € voucher + 100 € card: 4671 credited 10 € (not 5 €), revenue 90 € TTC, debit 100 €.
    When the collected part is smaller than the tax, it books the collected amount as tax and no revenue; the remainder of the tax is not booked (nothing was collected for it). A settlement without
    prepaid line keeps the pro-rata. A part settled in several goes (a first settlement leaving a reste due, then its collection) never books more than its whole tax: each settlement
    carries at most what the earlier settlements of the same part left, in creation order, earlier months included. The CSV journal and the sales JSON read the same entries.
    Tests: `tests/accounting-prepaid-tourist-tax`, `tests/accounting-tourist-tax-split-settlements`.

---

## 4. Architecture

> **Fat backend.** Everything here is server-side accounting logic. No client change: the export
> screens and the CSV columns are identical, only the amounts they carry become right.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/finance/models/` | `server/src/plugins/accounting-export/accountingModel.js` | T | `buildEntry`: the ratio rule (rules 1-2) and the per-encaissement ventilation (rules 5-7, 10). `buildEndOfStayEntry`: ventilate by stored detail key (rule 8). |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/storedMoneySplit.js` | C | `buildPerLineData`: classify every billed line into pre-arrival / complement / mid-stay, options and resources kept apart; `splitByDestination`, `storedMoneyCollected`, `storedMoneyBucketTtcs`. Moved out of the plugin's `server/src/plugins/accounting-export/accountingModel.js` on 2026-11-02 (specs/payments/payment-schedule-and-cancellation.md rule 55): the cancellation reads the same split; the plugin reads it through `coreModule('storedMoneySplit')` (specs/plugins/plugins-phase-1-sdk.md rule 36). |
| `server/src/domains/reservations/utils/` | `server/src/domains/pricing/utils/midStayExtras.js` | — | (none) — `extraLineKey` / `resolveMidStaySplit` / `storedMidStayLines` are reused as they are. |
| `server/src/domains/finance/utils/` | `server/src/plugins/accounting-export/accountingExport.js` | — | (none) — the row layout, the accounts and the residue absorption are unchanged. |
| `server/src/domains/finance/` | `server/src/domains/finance/routes/accounting.js` | — | (none) — same chart of accounts (rule 9). |
| `server/src/database.js` | — | — | (none) — no schema change, no migration. |
| `server/src/tests/` | `server/src/plugins/accounting-export/tests/accounting-books-the-money-collected.unit.test.js` | C | The five measured reservations as regressions: Marchand (ratio 1 + pure-accommodation solde + resource on 70601000), Papa (cash complement stays out), Sigma (drift → the bank amount), Gamma (legacy gross-up preserved), and a mid-stay-free control. |
| `server/src/tests/` | `server/src/plugins/accounting-export/tests/accounting-gross-up-ignores-contribs.unit.test.js` | C | Rule 12: #13's shape with and without contribs books the same entry at 10 % VAT; a ratio-1 entry keeps its contribs; end to end through the payment controller. |
| `server/src/plugins/accounting-export/` | `server/src/plugins/accounting-export/accountingModel.js` | T | Rule 13: `computeTaxTtcForKind` books the solde's frozen tax and the later rise on the complement. Rule 14: `buildInstallmentEntry` books the stored `paidSplit`. |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/installmentPaidSplit.js` (C), `server/src/domains/payments/utils/installmentPayment.js` | C/T | Rule 14: the split computed and stored when an installment is collected. |
| `server/src/tests/` | `server/src/plugins/accounting-export/tests/accounting-collected-money-frozen.unit.test.js` | C | Rules 13-14. |
| `server/src/tests/` | ~~`accounting-encaissement-effective-percent.unit.test.js`~~ | T | The existing effective-percent expectations that encode the old ratio, realigned on rule 1. |

### 4.2 Client side (`client/src/`)

No change. The « Comptabilité » pages render whatever the export returns; their payload shape is
untouched.

### 4.3 API contract

Unchanged — same endpoints, same CSV columns, same journal-row layout. Only the amounts change.

---

## 5. Data model

No schema change, no migration, no backfill for rules 1-13: the fix is entirely in how stored data is
read. Rule 14 adds `reservation_installments.paidSplit` (see `specs/payments/direct-installments.md` §5).
Rules 16-17 add `reservations.complementPaidSplit TEXT NULL` and `reservations.removedLineContribs TEXT NULL`, plus the
trigger `reservations_clear_complement_paid_split` (`schema.sql`, `database.js` right after the baseline pass). Additive, no
backfill: NULL reads as before them. A rollback below them ignores both columns and reads the entries live again
(specs/hosting/self-update-and-releases.md rule 39, reading of 2026-11-05).

**Data impact:** none on the records. The **exports** of past months do change for the affected
reservations — which is the point: they were wrong. Adrien's accountant reprocesses the already-filed
months by hand (decision 2026-08-24, carried over from
`specs/tourist-tax/platform-brut-excludes-offered-tourist-tax.md` rule 10).

## 6. UI / UX

No UI change. The Comptabilité screens and the CSV keep their exact layout; the figures they show
become the money that actually moved. No new string, no responsive impact, no action-bar change.

## 7. Test plan

### Server unit tests
- [x] `accounting-books-the-money-collected.unit.test.js` (9, new) — Marchand: ratio 1, client debit
      573,77 €, solde crediting accommodation only, bain nordique on 70601000, complement carrying the
      fiche's ventilation; Papa: the 6,50 € cash complement never reaches the books; Sigma: the
      drifted schedule books the 126,38 € actually banked; Gamma: the legacy gross-up still books
      994 € against a 903 € debit; a control direct stay pro-rating acompte/solde as before; and the
      destination split itself (offered lines ignored, mid-stay share leaving the complement).
- [x] `accounting-model-tourist-tax.unit.test.js` (2 realigned) — a complement collecting extras with no
      identified line now credits them as a **prestation at their own amount**, where it used to credit
      the same money as a pro-rata slice of the *accommodation* (rule 10). Same total, right poste.
- [x] Full server suite green: **3617 pass** (3608 before, +9).
- [x] `accounting-gross-up-ignores-contribs.unit.test.js` (4, new, rule 12) — #13's shape books
      `70600000 C824,73 | 44571100 C82,47` with its contribs, exactly as without them; a ratio-1 entry
      still books its contribs; the solde ticked through the payment controller lands at 10 % VAT.
- [x] `plugins/accounting-export/tests/accounting-contribs-must-describe-entry.unit.test.js` (4, new,
      rule 15) — #13 with its current shape (solde 907,20, contrib 706), #22298's custom option without
      a contrib, contribs that add up still driving the entry, a one-cent gap tolerated.

- [x] `plugins/accounting-export/tests/accounting-collected-money-frozen.unit.test.js` (5, new, rules
      13-14) — the October solde unchanged by a tax rise, the 7,50 € complement on 46710000 in its month
      (the stay books 522,50 € in all), a solde without contribs still on the live tax, an installment
      unchanged by a later save, the stored split.

- [x] Round 22 (2026-11-05), all under `plugins/accounting-export/tests/`: `booked-complement-entry-frozen` (12, rule 16),
      `acompte-after-collected-complement` (6, reservation-payment-ledger rule 46 reading),
      `removed-line-contribs` (11, rule 17), `added-guests-supplement-account` (9), `platform-client-gross-kept` (3, rule 4
      reading); `tests/complement-split-removed-contribs-schema` (3, the columns, the trigger, the upgrade),
      `tests/complement-split-stamped-on-every-flip` (5, rule 16).

- [x] Audit 2026-12-17: `tests/accounting-prepaid-tourist-tax` (1, rule 30), `tests/accounting-tourist-tax-split-settlements` (1, rule 30).

### Coherence audit (the tool that found this)
- [x] Re-run over the whole base (7 months, 40 entries): 0 unbalanced entry, 0 negative line, 0 entry
      without credit, 0 collected-but-unexported — and **0 reservation whose client debit differs from
      the money actually collected** (7 before the fix, all real). The 5 rows still flagged as
      « commission ≠ fiche » are the legacy `clientGrossAmount` shape, where the commission is derived
      rather than entered: expected, not a defect.
- [x] Marchand replayed end to end on a throwaway copy: client debits 735,77 € = the money that moves
      (573,77 transfer + 132 arrival + 30 checkout), against 761,24 € before.

### Manual UI verification
- [ ] Comptabilité → the month of a mid-stay reservation: the journal shows the accommodation, the
      extras at their real amount, and the resource on its own account. _(not run — no reservation of
      the base has such a month collected yet; covered by the replay above, which drives the real model
      and the real export.)_

## 8. Out of scope

- The per-line **contribution** path (`hasContribs`): no reservation used it in August; left as is,
  except that it no longer applies to a grossed-up entry (rule 12, 2026-10-19).
- Repairing the two drifted fiches (Sigma #22226, Bravo #22224). The books will now
  follow the money; *why* their schedule exceeds their total is a separate fiche-level investigation.
- Merging the options and resources accounts (explicitly declined 2026-08-24, rule 9).
- Any change to the refund, compensation or mid-stay-note entry shapes.

## 9. Open questions

1. ✅ **One line for options + resources, or one per nature?** (2026-08-24) → **one per nature**:
   70600010 for options and custom options, 70601000 for resources, each carrying its real total.
2. ✅ **Why do #22226 and #22224 carry a schedule above their stay total?** (resolved 2026-10-28) → a
   collected arrival complement is frozen at what was collected (the books follow the money), and a later
   edit moved a line out of it (the bed linen, 21 € and 28 €) or lowered its tax (#22209, +0,60 €). The
   excess is a trop-perçu on a direct channel (platform stays: nothing changes, Adrien 2026-10-29), reported by the engine like the one on the acompte and the solde
   (`reservation-save-keeps-pricing.md` rule 4); the alternative — lowering the collected complement —
   would move an exported entry and write down money the guest paid. #22275 (+3,95 €) is an operator
   adjustment of the complement and stays his decision.
