# Reconciliation — link a credit to any fiche, and expect the Mollie reserve it leaves

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/reconciliation-any-fiche` |
| **Created** | 2026-11-30 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Extends** | [`qonto-bank-reconciliation`](qonto-bank-reconciliation.md), [`reconciliation-assisted-matching`](reconciliation-assisted-matching.md) rule 14, [`mollie-rolling-reserve-and-incoming-payments`](../payments/mollie-rolling-reserve-and-incoming-payments.md) |
| **Summary for review** | [`docs/specs/2026-11-30-reconciliation-link-any-fiche.html`](../../docs/specs/2026-11-30-reconciliation-link-any-fiche.html) |

---

## 1. Context

« Rattacher à des fiches » (assisted-matching rule 14) only lists the **open expected receipts** the
reconciliation computes. A credit that belongs to money the reconciliation never expected cannot be linked
at all: the search answers « Aucune échéance ». Production on 2026-11-30 holds five such credits.

The case that triggered this spec: a Mollie credit of **11,20 €** settled on 10/11 (settlement
`19274230.2611.01`). Mollie's detail names one payment, description `F-2026-013`, gross 14,00 €, reserve
2,80 € — the end-of-stay complement of Manoé Gruat (#22293, Granja, GreenGo), paid by card on a Qonto invoice
issued outside GuestFlow. Three independent reasons keep it out of reach:

1. **Out of the period.** Receipts come from stays whose `endDate ≥ reconciliationStartDate`
   ([expectedReceipts.js:248](../../server/src/plugins/online-payment/reconciliation/expectedReceipts.js#L248)).
   The stay ended on 26/10, the reconciliation starts on 02/11, the complement was paid on 06/11. A finished
   stay can still have money coming in: a remainder, a complement, a platform payout, a Mollie reserve.
2. **Not an expected row.** For a platform stay, only the platform payout (`balance`) is a receipt
   ([expectedReceipts.js:115](../../server/src/plugins/online-payment/reconciliation/expectedReceipts.js#L115)):
   a complement the guest paid to the host never is.
3. **Unknown payment.** A Qonto invoice made outside GuestFlow has a number GuestFlow does not know, so
   the Mollie payment pairs with nothing (`unknownPayments` in the last Mollie read).

And once such a credit is linked by hand, the **reserve** Mollie kept (20 % here) is expected nowhere:
when Mollie releases it months later, that credit is again unmatched.

The other unmatched credits in production (09/11 30,00 € Mollie « Paiements en personne », 26/10 730,66 €
Stripe GreenGo, 12/10 704,22 € Airbnb, 12/10 75,86 € Mollie) are kept as they are: they are the manual
check of this feature after its release. (The 11,20 € was linked by a direct database write on 2026-11-30,
line id 9, before this spec; see §8 rollout.)

## 2. Goal

From an unmatched credit, the operator finds **any fiche** by name, booking number or property, picks the
row of that fiche the money belongs to — even a finished stay, a row already marked perçue, a platform
stay's complement — and links it. When the credit is a Mollie payment, the reserve Mollie kept becomes
expected on that fiche and is linked by itself when Mollie pays it.

## 3. Functional rules

### 3.1 Finding a fiche

1. **Other fiches.** In « Rattacher à des fiches » (credit mode), once the search holds a text token of at
   least 2 characters (a name, a booking number, a property), a third group « Autres fiches » lists the
   fiches that match it, **whatever their dates** and whether or not they are in the reconciliation period.
   Amount and date tokens of the same search then filter that group's rows (assisted-matching rule 4
   grammar). Without a text token the group is absent: an amount alone over every fiche is no search.
   A whole number of 6 digits or more is a booking number — text — in the first two groups as well as here
   (`202611001` filters nobody's receipts out by amount). The text is matched in SQL (bound `LIKE`, accents and
   case folded, every token must match) over the client's first and last name, the booking number and the property.
2. **What a fiche shows.** Each fiche of the group is one heading (client, booking number, property,
   dates, platform chip, a badge « Hors période » when it ended before the reconciliation start date)
   and, under it, its **incoming money rows**: deposit, balance or platform
   payout, installments, split payments (`settlement-*`), arrival complement, end-of-stay complement,
   mid-stay notes, guest-app orders, caution received. Outgoing rows (caution returned, refunds) never.
   A row with no amount (`na`, 0 €) never.
3. **Each row says where it stands**: its amount, its state on the fiche (« Due » / « Perçue le 06/11 »)
   and what is already linked to it from the bank (« 11,20 € déjà rattachés »). Its tickable amount is
   what remains linkable under rule 6; a row the server always refuses — a receipt of the period that already
   covers it (a paid link settled at its net, say) — shows « Déjà entièrement rattachée » and no checkbox.
4. **No duplicates.** A row that « Échéances probables » or « Toutes les échéances ouvertes » **show for the
   search on screen** is not repeated under « Autres fiches »; a receipt the search filtered out of those
   groups leaves its row reachable here. At most 20 fiches a page, most recent stay first, « Afficher plus »
   beyond with no ceiling: the total is counted in SQL and a page builds the rows of its own fiches only
   (a fiche left with no row by the amount/date filters is skipped, not a page slot; the response carries
   `nextOffset`, the cursor over the fiches the text matches, `null` on the last page).
5. **Cancelled stays are excluded** from the search (`cancelledAt` set), as they are from the reconciliation today (Q3, 2026-11-30).
15. **A fiche whose row matches the credit to the cent is proposed without a search** (2026-11-30). With no text
    token in the search, « Autres fiches » is not absent any more: it lists the fiches that have a row whose
    linkable amount (rule 6) **equals the credit's remaining amount exactly**, and only those rows. A fiche is
    looked at when its stay is not cancelled and not a devis, ended at most 90 days before the credit's date
    and starts at most 365 days after it (a deposit is paid long before the stay, a payout soon after it). At
    most 5 fiches, the stay closest to the credit's date first; no « Afficher plus ». Rule 4 still applies (a row
    the first two groups already show is not repeated). The group is then titled « Fiches au montant exact »
    and is shown **right under « Échéances probables »**, before « Toutes les échéances ouvertes », which stays
    folded when this group is not empty. As soon as a text token is typed, the group goes back to rule 1
    (« Autres fiches », the text decides). Case that motivated it: the three production credits of 2026-11-30
    (730,66 € GreenGo → Gruat's payout, 704,22 € Airbnb → Fraisse's payout, 75,86 € card → Maisonnette's arrival
    complement) each matched one row to the cent, yet the operator only saw « Aucune échéance proche du montant »
    and fourteen unrelated receipts.
16. **The search is announced.** Under the groups, when no text token is typed, one muted line says
    « Pas trouvé ? Tapez le nom du client : les fiches de toutes dates apparaissent. »

### 3.2 Linking

6. **Cap per row.** The bank lines linked to one fiche row, plus the Mollie reserve expected on it (rule
   10), never exceed the row's amount. The immediate share of an attached Mollie payment counts whole
   (gross − reserve), whatever fees Mollie kept from the credit: 10,70 € credited + 2,80 € reserve on a
   14,00 € row leave nothing linkable. Pairs of one batch count against each other. 11,20 € then the 2,80 € reserve fit in the 14,00 € complement; a
   third credit does not. Refusal 422 `ROW_AMOUNT_EXCEEDED`, on the pair's amount field: « Dépasse la
   ligne : 14,00 € dont 11,20 € déjà rattachés. » A platform payout row whose payout is not recorded is
   capped like today (assisted-matching rule 36: gross + 1 %).
7. **Same gesture as today.** Rows of other fiches are ticked like open receipts, mix with them in one
   « Rattacher » (several fiches, several rows, sum ≤ the credit's remaining), go through the same server
   preview, the same FIFO and « Modifier la répartition », and are written in one transaction.
8. **The fiche follows only when it was due.** A link to a row still due writes the fiche exactly as a link
   to an open receipt does today (`ficheWriter`: perçue, dated by the credit). A link to a row already
   perçue writes nothing on the fiche: it adds the bank proof only. The fiche's accounting entries never
   move. A Mollie credit that records its payment (rule 10) completes a due row at once **when the payment's
   gross covers what the row still expects** — Mollie owes the reserve, so the test is in gross terms:
   `payment's gross + bank lines already on the row ≥ row expected` (a 14 € payment on a 14 € row: 11,20 € now,
   2,80 € held, the row is perçue; the fee Mollie kept from the credit is no room left on the row, so a fee never
   turns a covering payment into a partial one, 2026-12-09) — dated by the credit, in the same transaction; « Défaire » takes it back
   with the credit's other writes. A **smaller** payment leaves the row due (2026-12-09, loop 2 b1: a 14 € payment
   on a 1 000 € row used to mark it perçue and the missing 986 € vanished from the reconciliation): the row
   keeps its remainder (`expected − payment's gross`) as an expected receipt, « Reçu en partie », and the preview
   says « 11,20 € sur 997,20 € », never « couvert ». Same on every path (credit side, « Autres fiches », fiche side
   first in first out, a pair posted at the row) and every bucket (deposit, balance, complement, end of stay,
   installment). **A bank credit and a Mollie credit paying one row in the same batch are judged together, in
   whatever order the pairs come** (2026-12-09, loop 2 b1): the preview counts the same bank lines of the row as
   the write does, so both receipts read « couvert » exactly when the row is written perçue, and neither does when it stays due, including when the row is itself an open receipt of the period: the bank lines posted at it count in the remainder the Mollie receipt shows (97,20 € on a 1 000 € row short by a 900 € credit), 2026-12-09 pass 4. **The same judgement holds across batches** (2026-12-09, loop 2 round 2): a Mollie payment linked first and the bank remainder linked in a later batch (or the reverse) complete the row exactly as one batch would, and « Défaire » of **any** credit that took part in completing the row takes the mark back (rule 18).
9. **A linked row joins the reconciliation.** A fiche row that carries at least one bank line is a receipt
   of the reconciliation from then on, even when its stay is out of the period or the row is not one the
   reconciliation expects (rule 2 of §1). It shows on the page (« Rapprochés », or « En attente » while a
   reserve is held) and in the fiche's reconciliation block, with its « Défaire ». The **other** rows of an
   out-of-period fiche stay out: no gap is ever raised for them. A row the fiche already shows **perçue**
   expects what was linked to it, no more: a link short of its amount (7,00 € on a perçue 14,00 €, the
   « Aucune retenue attendue » and « Détail Mollie inconnu » paths included) is `reconciled`, never an
   `amount_gap`, and its remainder is no open receipt a credit could be proposed to or confirmed on. A row
   still due keeps what it expects (state « Reçu en partie »).

### 3.3 The Mollie reserve

10. **A Mollie credit records its payment — whatever it is linked to.** When the credit is a Mollie
    settlement whose detail (`mollie_settlement_payments`, kind `immediate`) holds one payment, not already
    known to GuestFlow (not a link's split, not an attached one), whose immediate share equals the linked
    amount exactly, the link stores that payment's split on the row (source `manual`, key = the Mollie
    payment id: gross, immediate, reserve, hold days of the settings, paid date). The row is then two
    tranches, `<row>#immediat` (this link) and `<row>#retenue` (the reserve), exactly like a paid link (Mollie
    spec rules 7–8). This holds for a row of « Autres fiches » **and** for an open receipt of the period,
    linked from the credit side or from the fiche side. A row carries at most one such payment, in a batch
    as across calls: a further Mollie credit on it is linked to the row itself, without a reserve
    (« Aucune retenue attendue : ce paiement Mollie est déjà connu sur cette ligne. »). A payment already
    attached to a row is never attached again (`MOLLIE_PAYMENT_ATTACHED`, 409, nothing written). The
    fiche's own payment ledger and Mollie schedule show the row's « Versement immédiat » and
    « Retenue Mollie … » lines like a paid link's.
11. **The preview says it.** The footer of the dialog adds « Retenue Mollie 2,80 € attendue sur cette
    ligne vers le 08/02/2027 ». When no payment of the credit matches the amount (a credit bundling
    several payments, split by hand to an amount that is none of them), it says « Aucune retenue
    attendue : ce montant ne correspond à aucun paiement Mollie du versement. » When Mollie's detail of
    the settlement was never read: « Détail Mollie inconnu : aucune retenue attendue. »
12. **The release links itself.** The reserve is an expected receipt like any other: when Mollie releases
    it, the settlement detail names the payment, the existing pairing proposes it « sûr » (Mollie spec
    rule 10) and the automatic confirmation links it when it is on. A reserve whose window has passed is
    « en retard » (Mollie spec rule 13), out-of-period fiche included.
13. **Undo.** « Défaire » on the immediate link removes the split with it. When the reserve is already
    linked, it is refused (409 `RESERVE_LINKED`): « Défaire d'abord la retenue du JJ/MM. »
17. **A Mollie tranche takes a Mollie credit only** (2026-11-30). A receipt that is a tranche of a Mollie
    payment (`<row>#immediat` or `<row>#retenue`, of a paid link or of a split stored by rule 10) is money
    Mollie pays out: only a credit the reconciliation reads as a Mollie settlement (`isMollieCredit`) may be
    linked to it. For any other credit (a platform payout, a transfer, a card-terminal payout) such a receipt
    is never offered — not in « Échéances probables », not in « Toutes les échéances ouvertes », not as a row
    of « Autres fiches » — and a pair aimed at it is refused by the preview and by `POST /links/batch` (and the
    legacy `POST /links`): 422 `MOLLIE_TRANCHE_NEEDS_MOLLIE_CREDIT`, on the pair, « Cette ligne attend un
    versement Mollie : ce virement n'en est pas un. » Nothing is written. The automatic pairing reads Mollie credits
    by the same test: a `card_acquirer_payout` — the payout of Qonto's own card terminal, reference
    « Paiements-En-Personne-JJ-MM-AAAA » — is **not** a Mollie credit (it was classified as one before; Mollie pays by
    « Transférer », Mollie spec rule 9). It is the day's on-site card batch (qonto-bank-reconciliation rule 31) and,
    when nothing covers it, stays « Non rattaché » with « Paiements par carte sur place qu'aucune fiche ne réclame :
    paiement non saisi ou montant différent. » — **nothing**, here, does not include the day's outside-stay card sales: when
    they account for the credit's remaining amount it is « À confirmer », then « Rapproché » (qonto-bank-reconciliation rule 52). Case that motivated it:
    on 2026-11-30, 2,80 € of Gruat's 730,66 € GreenGo payout were linked to the 2,80 € reserve expected on her
    end-of-stay complement, leaving the payout short of its row (line removed by hand the same day).

### 3.4 From the fiche

14. **An out-of-period fiche can link too.** « Rattacher des virements » on a fiche no longer answers 422
    `RESERVATION_OUT_OF_SCOPE`: the dialog lists the credits as for any fiche, and the fiche's rows are
    those of rule 2 (with rule 3's wording), not only its open receipts. Every row is offered — a row whose
    remainder a receipt lists too included (its key is that receipt's key) — so the preview never blocks on
    « Choisir la ligne de la fiche » for want of a row.

18. **One judgement of a row, for every write** (2026-12-09, loop 2 round 2: reconciliation-c1, c2). A fiche row that carries a Mollie
    payment attached by hand (rule 10) is complete when `its bank lines + the payment's gross ≥ the row's expected amount` — the
    `rowCompletion` of the controller counts the row's base lines, its `#immediat` lines, Mollie's fee and the reserve against the
    expected amount, across batches. Every path uses it: the plan branch of a batch, a bank pair on the row, the fiche side's first in first
    out, « Confirmer » and « Tout confirmer ». The fiche write names **every** credit whose line took part, so « Défaire » of any of them
    (Mollie or bank, whichever came first) puts the row back to due with its remainder expected, and the preview — which counts every pair
    left on the row's own receipt of the period, Mollie ones included, and counts a released reserve whole — reads « couvert » exactly
    when the write marks the row perçue. A bounded generative suite (`…sequences.unit.test.js`, seeded sequences of links, « Défaire » and
    redo over every bucket) holds these invariants after every step and prints the failing seed.

**Edge cases**
- A search token that is a booking number (`202609004`) finds that fiche alone.
- Same fiche found both as open receipts and under « Autres fiches » → its open receipts stay in their
  group; only its other rows appear under « Autres fiches » (rule 4).
- A Mollie credit linked to several rows of several fiches → each pair is checked against rule 10 on its
  own amount; a reserve is stored for every pair that equals one payment, each payment at most once.
- A devis (`kind = 'devis'`) or a cancelled stay is not a fiche of the search.
- A row whose amount later drops below what is linked (an option removed) → nothing is unlinked
  automatically; a perçue row expects what is linked (rule 9), so it raises no gap.

---

## 4. Architecture

### 4.1 Server side (`server/src/plugins/online-payment/reconciliation/`)

| File | Change | Responsibility |
|---|---|---|
| `server/src/plugins/online-payment/reconciliation/fichesSearch.js` | **new** | Pure: text tokens → matching fiches (client name, booking number, property) from injected readers; one row's words and amounts (`rowView`: state, linked cents, linkable cents — rules 3, 6); the page of fiches (20, a SQL cursor `nextOffset`, rows built for the page only); `exactAmountFiches()` — rule 15, the rows that equal the credit to the cent over a lazy list of fiches, at most 5, stops reading at the fifth; `searchFiches()` takes an `accepts(row)` filter (rule 17) and answers `exactAmount: false`. A whole number of 6 digits or more is a booking number, not an amount (`isBookingNumber`, shared with `server/src/plugins/online-payment/reconciliation/ficheCredits.js`). |
| `server/src/plugins/online-payment/reconciliation/expectedReceipts.js` | edit | `incomingRows()` — a fiche's incoming money rows from its ledger (rule 2, caution read once received); `linkedRowReceipts()` — rows that carry a line or a `manual` split but are not receipts of the period (rule 9; `viaRow` marks the remainder receipt of such a row, which expects what is linked when the row is already perçue); `manual` splits yield `#immediat` / `#retenue` tranches (rule 10); `RESERVATION_ANY_SQL` (no date window). |
| `server/src/plugins/online-payment/reconciliation/ficheCredits.js` | edit | Exports `dateMatches` / `amountMatches` for the row filters; the search grammar is unchanged. |
| `server/src/plugins/online-payment/reconciliation/molliePaymentSplits.js` | edit | `SOURCE_TYPES.manual`; `storeManual` throws `MANUAL_SPLIT_NOT_STORED` when the payment is already attached; `splitFromSettlement({ settlementPayments, amountCents, … })` picks the one payment whose immediate amount equals the linked amount (rule 10); `storeManual`, `manualAll`, `removeManual`. |
| `server/src/plugins/online-payment/reconciliation/allocation.js` | edit | Row cap (`rowCap`, rule 6) and `ROW_AMOUNT_EXCEEDED` on the pair; `MOLLIE_TRANCHE_NEEDS_MOLLIE_CREDIT` when a credit with `mollieCredit: false` aims at a receipt carrying `mollie` (rule 17); `allocateFifo` takes `accepts(credit, receipt)` so the first-in, first-out never routes a non-Mollie credit onto a tranche. |
| `server/src/plugins/online-payment/reconciliation/controller.js` | edit | `toOpenReceipt()` extracted from `compute()`; `ficheRowsOf` / `usageOf` / `rowReceipt` / `resolveOtherRows` (rows of any fiche, rewrite onto `<row>#immediat`, reserve lines — rules 6, 10, 11); `candidates()` adds `otherFiches`; `previewAllocation()` / `linkBatch()` accept a row of any fiche (`otherRows`), store the `manual` split in the same transaction and write the row perçue when it was due (rule 8; the row of a Mollie link is marked by the plan, since the pair rests on a tranche); a Mollie credit linked to an open receipt of the period is resolved the same way (rule 10); `undo()` removes the split or refuses (rule 13); `ficheCredits()` drops `RESERVATION_OUT_OF_SCOPE` and returns the fiche's `rows` when it is out of the period (rule 14); `compute()` merges `linkedRowReceipts()`; `mollieItemsOfReservation()` merges the attached splits so the fiche's ledger shows them; `otherFiches()` counts and pages the text matches in SQL (`gf_fold` + bound `LIKE`); without a text token it reads `fichesAround()` — the fiches of the date window of rule 15, prefiltered and ordered by closeness of the stay to the credit date in SQL (at most `SCAN_CAP` brief rows; the ledger of a fiche is built only when `exactAmountFiches` reaches it, and reading stops at the fifth match); `creditIndex()` carries `mollieCredit` (`isMollieCredit`), and `candidates()` drops the tranche receipts and the tranched rows for a non-Mollie credit (rule 17). The legacy `POST /links` (`confirm`) is unchanged. |
| `server/src/plugins/online-payment/reconciliation/routes.js` | edit | `othersOffset` on `GET /candidates`. |
| `server/src/plugins/online-payment/reconciliation/ficheWriter.js` | unchanged | Already writes a due row and skips a tranche. |

### 4.2 Client side (`client/src/plugins/online-payment/`)

| File | Change | Responsibility |
|---|---|---|
| `client/src/plugins/online-payment/LinkTransactionDialog.jsx` | edit | Third group « Autres fiches » (credit mode): one heading per fiche, its rows as `FicheRow`s with the server's state words, « Afficher plus » (`othersOffset`); from a fiche outside the period, « Ligne de la fiche » offers its rows (ticked rows go to the preview as `receiptKeys`); the reserve line of the footer; without a text token, « Fiches au montant exact » (`otherFiches.exactAmount`, rule 15) between « Échéances probables » and the folded « Toutes les échéances ouvertes », and the hint line of rule 16. No computation: amounts, states and caps are the server's. |
| `client/src/plugins/online-payment/OtherFicheGroup.jsx` | **new**, page-specific | The fiche heading (name, number, property, dates, `PlatformChip`, `StatusBadge` « Hors période ») around the rows the dialog draws. Specific to this dialog. |
| `client/src/plugins/online-payment/ReservationReconciliationCard.jsx` | unchanged | Already shown whenever the fiche's block has lines: rule 9 makes a linked out-of-period fiche carry one. |
| `client/src/services/paymentsApi.js` | edit | `getReconciliationCandidates` takes `othersOffset`. |

Existing components reused: `FormDialog`, `StatusBadge`, `PlatformChip`, `AmountPairFields`, `PreviewFailure`, `LoadingState`.

### 4.3 API contract

- `GET /api/payments/reconciliation/candidates?transactionId=&q=&offset=&othersOffset=` → adds
  `otherFiches: { total, offset, nextOffset, items: [{ reservation: { id, clientName, reservationNumber, propertyName, platform, platformDisplay, startDate, endDate, datesLabel, outOfPeriod }, rows: [{ key, ledgerKey, label, amountCents, paid, stateLabel, detailLabel, linkedCents, linkableCents, paidDate, dueDate }] }] }`
  (`key` = `<reservationId>|<ledgerKey>`). `null` without a text token.
- `GET /reservations/:id/credits` → adds `rows` (same row shape) for a fiche outside the period, `null` otherwise; a row is ticked as a `receiptKeys` entry of the preview beside the ticked credits.
- `POST /allocation-preview` and `POST /links/batch` accept pairs on any fiche row
  (`reservationId`, `ledgerKey` = the row key, or `<row>#immediat` for a Mollie credit — the server
  chooses). The preview adds `reserves: [{ reservationId, ledgerKey, reserveCents, expectedDate, message }]`.
  New refusals: 422 `ROW_AMOUNT_EXCEEDED`, 404 `UNKNOWN_ROW`, 409 `MOLLIE_PAYMENT_ATTACHED`.
  `total` is the number of fiches the text matches (read in SQL); `offset` / `nextOffset` index them (`othersOffset` of the request = the previous `nextOffset`).
- `DELETE /links/:transactionId` → 409 `RESERVE_LINKED` (rule 13).
- `GET /candidates` without a text token → `otherFiches: { total, offset: 0, nextOffset: null, exactAmount: true, items }` (rule 15; `null` when no fiche matches), with a text token → as above, `exactAmount: false`.
- `POST /allocation-preview`, `POST /links/batch`, `POST /links` → 422 `MOLLIE_TRANCHE_NEEDS_MOLLIE_CREDIT` (rule 17).
- `GET /reservations/:id/credits` → no more 422 `RESERVATION_OUT_OF_SCOPE` (404 `UNKNOWN_RESERVATION` for a devis, a cancelled or an unknown fiche).

## 5. Data model

No new table. `mollie_payment_splits` gains rows with `sourceType = 'manual'`, `sourceKey` = Mollie
payment id. Its `ledgerKey` is the fiche row. No migration of existing data.

## 6. UI / UX

Interactive mock: [`docs/specs/2026-11-30-reconciliation-link-any-fiche.html`](../../docs/specs/2026-11-30-reconciliation-link-any-fiche.html).

- « Autres fiches » sits after « Toutes les échéances ouvertes », unfolded when the two first groups
  are empty. Fiche heading on two lines (name · number / property · dates), badges on the right.
- Each row: label, amount, state words (« Perçue le 06/11 · 11,20 € déjà rattachés »), checkbox; a row
  with nothing linkable is shown disabled with « Déjà entièrement rattachée ».
- Footer: the server's summary plus the reserve line (rule 11), muted.
- Without a search (rule 15): « Échéances probables », then « Fiches au montant exact » (same fiche headings
  and rows as « Autres fiches », « Hors période » badge included), then « Toutes les échéances ouvertes »
  folded. « Aucune échéance proche du montant du virement. » shows only when both are empty; the
  « Échéances probables » heading is left out when it has nothing to show and the exact group does. The hint of
  rule 16 closes the list.
- **Mobile**: the dialog is full screen (FormDialog); headings wrap, the badges go under the name;
  touch targets 44 px; the sticky footer stays above the safe area.

## 7. Test plan

### Server unit tests — `server/src/plugins/online-payment/tests/reconciliation-link-any-fiche.unit.test.js` (39 tests; the rules 15–17 have their own file below)
- Search: name, booking number, property; amount/date tokens filter rows; no text → no group; devis
  and cancelled stays excluded; out-of-period flagged; 20 per page.
- Rows: incoming only; caution returned and refunds excluded; paid row's state words; linked/linkable cents.
- P1 fixes (review 2026-11-30): a Mollie credit on a due row marks it perçue and « Défaire » reverts it; rule 10 on open receipts of the period (credit side, fiche side); booking-number search; rows the filters leave to « Autres fiches »; a perçue row linked short is reconciled and never proposed; a covered receipt is not tickable; pagination past 200 fiches; the fiche's payment schedule shows an attached payment; fees leave no room; two Mollie credits on one row; an attached payment is never attached twice; a finished fiche's remainder is offered as a row.
- Cap: 11,20 then 2,80 on a 14,00 row passes; a further 0,01 is `ROW_AMOUNT_EXCEEDED`; the reserve counts.
- Mollie split: exact immediate share → `manual` split + `#immediat` line + `#retenue` receipt; no
  matching payment → no split + message; unknown detail → message; two payments in one credit → two splits.
- Release: the reserve of a `manual` split is proposed « sûr » by the settlement detail and auto-confirmed.
- Fiche write: due row → perçue; perçu row → nothing written; tranche → nothing written.
- Scope: an out-of-period fiche contributes only its linked rows, no gap.
- Undo: removes the split; refused with `RESERVE_LINKED` when the reserve is linked.
- `ficheCredits` of an out-of-period fiche answers 200.

### Server unit tests — `…/tests/reconciliation-link-any-fiche.short-mollie-payment.unit.test.js` (70 tests, rule 8, loop 2 b1)
- A Mollie payment smaller than the row leaves it due with its remainder expected, on every path, bucket and fee; a covering payment still completes it.

### Server unit tests — `…/tests/reconciliation-link-any-fiche.mixed-bank-mollie.unit.test.js` (28 tests, rule 8, loop 2 b1 and c2)
- A bank credit and a Mollie credit on one row in one batch, in either order, in or out of the period, fiche-side FIFO included: preview == write; two Mollie credits with the unmatched one posted first.

### Server unit tests — `…/tests/reconciliation-link-any-fiche.cross-batch.unit.test.js` (144 tests, rules 8 and 18)
- Mollie partial then bank remainder in a second batch (and 1 cent short), every bucket × in/out × fee × path; « Défaire » of either credit after a combined completion, in both orders.

### Server unit tests — `…/tests/reconciliation-link-any-fiche.sequences.unit.test.js` (320 seeded sequences, rule 18)
- Random sequences of links (1–3 credits, bank or Mollie, fee 0/35, covering or short, three paths), « Défaire » of any credit and redo; after every step: preview == write, Σ linked == stored lines, « Défaire » of the last batch restores the previous state, no row perçue with money missing, no gap for a fully explained credit. `SEQ_SEED=<n>` replays one seed, `SEQ_RUNS=<n>` runs more.

### Server unit tests — `server/src/plugins/online-payment/tests/reconciliation-exact-amount-and-mollie-tranche.unit.test.js` (14 tests)
- Rule 15: exact row proposed without text (perçue payout row, arrival complement), that row only; window edges (90 days before in, 91 out; 365 days after in, 366 out); at most 5, closest stay first; cancelled and devis excluded; null when no row matches; rule 4 dedupe; a text token restores rule 1 (`exactAmount: false`).
- Rule 17: a non-Mollie credit never sees a tranche (likely, others, « Autres fiches »); a Mollie credit still takes the reserve; preview, `linkBatch` and legacy `confirm` refuse with `MOLLIE_TRANCHE_NEEDS_MOLLIE_CREDIT` and write nothing; the preview's first-in, first-out never routes onto a tranche; a `card_acquirer_payout` (Qonto card terminal) is no Mollie credit and stays « Non rattaché » as an on-site card batch.
- Rules 6, 15: a perçue row already linked in part is proposed for its remainder and the preview takes it as `linkBatch` does (review 2026-11-30).

### Client — `client/src/plugins/online-payment/__tests__/LinkTransactionDialog.exact-amount.test.jsx` (5 tests)
- Rules 15–16: the group title and rows without typing; order under « Échéances probables » and before the folded « Toutes les échéances ouvertes »; « Aucune échéance proche… » only when both are empty; ticking → `receiptKeys` of the preview and « Rattacher »; the hint line, gone once a text search answers.

### Client — `client/src/plugins/online-payment/__tests__/LinkTransactionDialog.other-fiches.test.jsx` (8 tests)
- « Afficher plus » follows the server's `nextOffset`, not the count of fiches shown.
- The group appears with a text search, not with an amount alone; rows tick and reach the preview;
  the reserve line and `ROW_AMOUNT_EXCEEDED` show where the server puts them.

### E2E — `e2e/specs/plugins/reconciliation-link-any-fiche.spec.js`
- Unmatched Mollie credit → search the client → « Autres fiches » → tick the perçue complement →
  Rattacher → the credit leaves « Non rattachés », the fiche's block shows the immediate line and, apart, the expected « retenue Mollie » line. The settlement is seeded with `seedMollieSettlement` (`e2e/fixtures/dbSeed.js`).

- Exact amount (rules 15–16): an unmatched credit equal to an out-of-period fiche's perçue complement → the fiche appears without typing, under « Fiches au montant exact » → tick → Rattacher → the credit leaves « Non rattachés ».

### Manual verification (after the release is installed)
- The four unmatched production credits of 2026-11-30, one by one, on a phone and on a laptop.
- Manoé Gruat: see §8.

## 8. Out of scope

- Pairing a Qonto invoice made outside GuestFlow automatically (rule 3 of §1): the number is unknown to
  GuestFlow; the manual link is the answer.
- Expecting a platform stay's complement automatically (rule 2 of §1): a separate spec if the case recurs.
- Moving the reconciliation start date, or listing the out-of-period fiches' gaps.

**Rollout.** Line id 9 (11,20 € → #22293 `endOfStayComplement#immediat`), written by hand on 2026-11-30,
is removed right before the release is installed, so that Manoé Gruat's credit is linked again through
the screen and its 2,80 € reserve becomes expected (decision Q7 of the summary).

## 9. Open questions

Resolved 2026-11-30 (summary's « Arbitrages » tab):
- **Q1** Rows already perçues → linkable: any incoming row, perçue or due (rules 2, 8).
- **Q2** « Autres fiches » appears as soon as a name, number or property is typed (rule 1).
- **Q3** Cancelled stays → **excluded** from the search (rule 5).
- **Q4** The Mollie reserve release links itself (« sûr », automatic confirmation when it is on) (rule 12).
- **Q5** A link to a row still due marks it perçue, as today (rule 8).
- **Q6** « Rattacher des virements » works on any fiche, out of period included (rule 14).
- **Q7** Line id 9 is removed right before the release is installed and redone through the screen (§8 rollout).
- **Q8** (2026-11-30): rule 10 applies to open receipts of the period too — every Mollie credit linked
  to a row whose amount is the immediate share of a payment of its settlement not yet known records that payment and
  expects the reserve (rules 8, 10).
