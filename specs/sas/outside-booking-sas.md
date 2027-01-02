# Mini SAS of an outside client — session, extras, what is left to pay

| Field | Value |
|---|---|
| **Status** | Implemented — every rule is delivered on `feature/pricing-components-c` (the server C33-C37, the screens C38); approved 2026-11-12 (owner, Q1-Q9, §9). The manual checks of §7 that need a connected Qonto or a reception account wait for the shadow trial |
| **Split with** | `guestflow-plugin-hourly-resources`: rules 1-10, 13, 20-24, 26, 27, 31-34, 39, 43, 45-48, 51, 54 |
| **Branch** | delivered on `feature/pricing-components-c` (pricing-components **PR C**, its external-sale part, Q9 B) |
| **Created** | 2026-11-12 |
| **Author** | Adrien |
| **Related PR** | pricing-components PR C (#1054) — target `master` (`inte/plugins` retired 2026-11-13) |
| **Target release** | 4.2.0, with PR C |
| **Plugins** | `hourly-resources` (owner of the screen, of the session line and of the `resource` suggestion contexts), `online-payment` (Qonto invoice and payment link), `accounting-export` (journal) |
| **Depends on** | [`pricing-components.md`](../pricing/pricing-components.md) **PR B**, then **PR C**, which carries this spec (the external sale: `externalSale` pipeline, `standalone_sales`, the « Passage » client, rules 53, 74); PR B carries (lines, `payment_allocations`, SETTLEMENT on lines, REFUNDS owed, FULFILMENT port and bath adapter, `saleDetail`, `AccountingOutput`) |
| **Builds on** | [`resource-booking-pricing-and-invoicing.md`](https://github.com/adn-dev-adrien/guestflow-plugin-hourly-resources/blob/main/specs/resources/resource-booking-pricing-and-invoicing.md) (rules 28-33: today's one-screen arrival of a resource-only guest), [`mixed-method-payments.md`](../payments/mixed-method-payments.md) (`TenderLines`, `validateSettlement`), [`sas-offer-complement-lines.md`](https://github.com/adn-dev-adrien/guestflow-plugin-sas/blob/main/specs/sas/sas-offer-complement-lines.md) (« Offrir » gesture), [`reception-sas-today-only.md`](reception-sas-today-only.md) (day window), [`reopen-completed-sas.md`](https://github.com/adn-dev-adrien/guestflow-plugin-sas/blob/main/specs/sas/reopen-completed-sas.md), [`payment-link-lifecycle.md`](../payments/payment-link-lifecycle.md) (validity, withdrawal, rules 6, 8, 14, 42), [`no-automatic-email-without-approval.md`](../emails/no-automatic-email-without-approval.md) |
| **Summary for the owner** | [`docs/rapports/2026-11-12-outside-booking-sas.html`](../../docs/rapports/2026-11-12-outside-booking-sas.html) — French, interactive mock (M5); the counter dialog and the catalogue fields: [`docs/rapports/2026-11-13-m4-vente-hors-sejour.html`](../../docs/rapports/2026-11-13-m4-vente-hors-sejour.html) (M4) |

> **Reviewed 2026-11-26 (spec reorganization).** Code paths corrected to the current tree (SAS and accounting export now live under `server/src/plugins/`, `client/src/plugins/sas/`; `.js` components are `.jsx`) and relative links re-based for the folder move.

> Code references point at `docs/outside-booking-sas` = `feature/pricing-components-a` @ `bc5b8f48`. Function names
> are the anchors; line numbers drift. Rule numbers are identities: a later rule is appended, never inserted.

---

## 1. Context

### 1.1 The owner's request (2026-11-12, after testing a 4.0.0 shadow by hand)

> « Pour une réservation de bain nordique d'un client extérieur (sans séjour), un mini sas pour cette
> prestation. À l'accueil il peut y avoir des options à proposer (ex. boissons), et il peut y avoir un montant
> restant à payer. »

Reading kept for this spec: « options à proposer » = articles **suggested for sale** at the counter (drinks,
snacks); the free « Offrir » gesture of the stay SAS applies to them as well (rule 13). « Montant restant à
payer » = what the visit still owes once the session, the extras, the offered lines and the money already taken
are counted.

### 1.2 What exists today (measured on the code)

| Topic | Today | File / function |
|---|---|---|
| Outside booking | a `resource_bookings` row with `reservationId IS NULL` (refused otherwise, rule 46 of the invoicing spec), owned by the `hourly-resources` plugin | `plugins/hourly-resources/migrations.js` `createTables`, `bookingsModel.createBooking` |
| A « mini SAS » | **already exists** as `ResourceArrivalDialog`: one screen with the session and its price lines, the 15-min offered time, the payment (`BookingPaymentFields` → `TenderLines`) or « Pas maintenant », the Qonto invoice | `client/src/plugins/hourly-resources/ResourceArrivalDialog.jsx`; `POST /api/resource-bookings/:id/arrival` → `controller.arrival` → `bookingsModel.recordArrival` |
| Extras (drinks) | **none**: the screen sells only the session. A drink to a walk-in has no path at all in 4.0.0 | — |
| Remaining amount | **none**: the payment is whole (`TenderLines whole`, invoicing rule 44 — « no reste, no geste »); `recordPayment` validates tenders against `totalPrice` with `shortfall: null`, so a partial payment is refused | `bookingsModel.recordPayment` |
| Money storage | on the booking row: `paymentTenders` JSON, `paidAt`, `paid`, `paidVatRate` (rate frozen at payment, rule 35) | `bookingsModel.recordPayment`, `frozenVatOf` |
| Price | `breakdownOf` → `bookingPricing.priceBookingLines` (bands, property free minutes, `offeredMinutes`, VAT via the VAT component) | `bookingsModel.breakdownOf` |
| VAT of an outside client | the `resources` class's « Taux client extérieur » (the plugin setting `standaloneVatRate` is gone, amended 2026-12-19), 20 % by default | `plugins/hourly-resources/settings.js` |
| Journal and card batch | the plugin lists one sale per paid booking through `ctx.standaloneSales` (single `vatRate`) | `bookingsModel.standaloneSales`, `utils/standaloneSales.js` |
| Day window | strict Paris day (`todayInParis`), 409 `ARRIVAL_NOT_TODAY`; the stay SAS uses `D 00:00 → D+1 04:00` (`utils/sasEditWindow.js`) | `bookingsModel.recordArrival` |
| Reception role | the arrival endpoint is **not** in the plugin's `ctx.reception` list: a reception-only user cannot run it | `plugins/hourly-resources/index.js` (`ctx.reception([...])`) |

### 1.3 Where the refonte stands

`pricing-components.md` already decided everything this feature must sit on, but delivers it in PR B and PR C:
the external sale (rule 53: `externalSale` pipeline, `customerContext = 'external'`, families `fixed` / `per_unit` /
`hourly` only, `sellableExternally`), sale documents with frozen lines and `payment_allocations` (rule 74, with the
anonymous sale on the shared « Passage » client), one « Offert » (rule 14), SETTLEMENT on lines (rule 21), REFUNDS
(rule 72), the VAT component fed by tagged amounts (rules 61-62), `AccountingOutput` (rule 63) and the FULFILMENT
port with the bath adapter (rule 49). The « Vente hors séjour (boissons) » use case of its summary prices a drink at
20 % for an outside client.

What the refonte leaves open, and this spec answers: **how a session booked outside a stay and the drinks sold
around it make one visit** with one remaining amount, one payment and one invoice.

### 1.4 No other spec covers it

`grep -ril "hors séjour\|outside a stay\|resource-only\|sans séjour\|standalone\|mini sas" specs/` (2026-11-12):
`resource-booking-pricing-and-invoicing.md` (the session alone, no extras, whole payment),
`pricing-components.md` (the external sale as a counter dialog on Encaissements, not tied to a booking),
`plugins-phase-3c-hourly-resources.md`, `resource-hourly-scheduling.md`, `resource-ignition-task.md` (planning
and heat-up), `payment-link-lifecycle.md`, `cancellation-compensation.md`, `clients-upcoming-past-directory.md`,
`plugin-operator-provisioning.md`, `plugins-phase-3a-online-payment.md` (mentions only). None defines extras or a
remaining amount for an outside booking.

## 2. Goal

At the counter, on the day of the session, the operator opens the visit of an outside client, sees the session and
its price, adds the drinks the client takes, offers a line when he wants to, takes one or several payments, and
always sees what is left to pay — the same figures in the journal, the card batch and the Qonto invoice, computed
once on the server by the refonte's components.

## 3. Functional rules

### 3.D The lines
11. **The articles on offer.** The extras picker lists only articles with `sellableExternally = true` (refonte
    rule 53) of a family that needs no stay (`fixed`, `per_unit`); `hourly` is not listed (another session is
    booked from the planning, where conflicts are judged). The articles suggested for the resource's context
    come first as one-tap suggestions through the generic « Proposés à l'arrivée » step (rules 35-38, decided Q5);
    the others are reached by search, grouped by catalogue category. An article of another family answers `NEEDS_STAY` and is never listed.
    > _Amended 2026-11-15 (end review R3-7):_ the « Autre article » search answers grouped by the server (`GET …/visit/articles` →
    > `groups: [{ category, articles }]`, `suggestedArticles.catalogueGroups`); `SuggestedArticlesStep` renders the groups and groups nothing.
    > Tests `suggested-articles-catalogue-groups`, `SuggestedArticlesStep.generic`.
12. **Adding an extra.** A request `{ articleRef, quantity }` is quoted by the `externalSale` pipeline (no nights,
    no tax, no schedule, no clock). Quantity bounds come from the instance's `limits` (default 1 to 99): out of
    bounds → refusal « Quantité : 1 à {max}. ». Before the first commit, the draft groups one article on one line;
    after a line is committed, more of the same article is a **new line** (refonte rule 13), shown grouped
    (« Bière locale — 3 : 1 × 6,50 € + 2 × 6,50 € »). An unpaid, uncommitted draft line can be removed freely.
14. **A committed line is frozen** (refonte rule 74): label, quantity, unit price, total, VAT class and rate are
    stored at the moment of sale; a later catalogue or setting change never moves it. An unpaid committed line may
    be removed or offered (journaled); a paid one follows rule 25.

### 3.E The remaining amount and the payment
15. **What is left to pay is SETTLEMENT's answer.** `remainingCents = Σ line totals (offered lines at 0) − Σ
    payment allocations − Σ refund allocations` of the document, computed once by SETTLEMENT on the stored lines
    and returned with every quote and read (`totals: { totalCents, paidCents, remainingCents, refundOwedCents }`).
    The mini SAS shows « Total », « Déjà payé » (when > 0) and « Reste à payer », and nothing else adds up.
16. **Taking a payment.** `TenderLines` on `remainingCents` (core component, through the client SDK), same methods
    as the fiches (`card`, `cash`, `cheque`, `transfer`, `holidayVoucher`, `other`), « Plusieurs moyens », the
    « Caisse interne » switch on cash, on by default (mixed-method-payments D2). The server validates with
    `paymentTenders.validateSettlement({ tenders, dueCents: remainingCents, shortfall })`.
17. **Partial payment is allowed; the gap is always a « reste à percevoir ».** A payment below the remaining
    amount needs the shortfall choice `due` (« Reste à percevoir »); `waived` is refused in the mini SAS
    (« Geste commercial : offrir une ligne. ») because offering is a line property (rule 13). _(Amends invoicing
    rule 44's « no reste ».)_
18. **Over the remaining amount is refused**, the lines kept: « Les moyens font {received} pour {due} dus. »
    (`validateSettlement` rule 6, unchanged). Nothing to collect (`remainingCents = 0`): the payment block reads
    « Rien à encaisser. » and is not offered. A non-numeric or negative amount is refused by `TenderLines` before
    the request (UX hint) and by the server (« Chaque moyen doit avoir un montant. »).
19. **Allocation is SETTLEMENT's, never the screen's.** A payment is allocated to the document's unpaid lines in
    sale order (session line first), each line covered whole before the next, the last one partly
    (`payment_allocations`, refonte rule 74). Several payments on one visit are several allocation sets.
### 3.G Refunds, cancellation, no-show
25. **Lowering a paid line goes through REFUNDS only.** Offering, removing or reducing a line below what its
    allocations cover is refused by default (409 `LINE_PAID` « Ligne payée : remboursement à confirmer. »); with
    the admin's confirmation, REFUNDS writes the refund owed on that line (a negative allocation naming the
    payment it gives back, refonte rules 23, 72, 74) and the screen shows « {amount} à rembourser » from
    `refundOwedCents`. The refund itself is executed through the refonte's refund path (means, date), never typed
    as a negative payment here.
### 3.H VAT, accounting, invoice, card batch
28. **VAT of an outside client.** Every line of the document is a `TaggedAmount` with `customerContext =
    'external'` and its article's `vatClass`; the VAT component resolves `vat.rate.<vatClass>.external` (the
    session: `resources.external` = today's `standaloneVatRate`, read through the settings provider (the adapter over the plugin's setting) — delivered by PR C, it did not move in PR B; drinks:
    `drinks.external`, 20 % in the refonte's use case). VAT is rounded once per (class, rate) group of the document
    and allocated to its lines (refonte rule 62). Franchise mode: no VAT, « TVA non applicable ».
29. **The rate is frozen on the line at sale** (refonte rule 74), not at payment. A visit opened before a VAT change
    and paid after keeps the rate it was sold at. _(Supersedes invoicing rule 35's freeze-at-payment for the
    bookings whose money lives on a document, rule 34.)_
30. **Accounting through `AccountingOutput` only.** The document, its lines with their VAT output, its payments and
    allocations and its refunds are read models of `AccountingOutput` (refonte rule 63), kind `standalone`. Booking
    rule of today kept: revenue is journaled on each payment day for the allocated, on-the-books part (caisse
    interne excluded, invoicing rule 21), split by `revenue:<vatClass>` and `vat:<rate>`; the account plan maps
    `revenue:resources` to 70601000 as today and `revenue:drinks` to the account set in rule 43 (decided, Q8 A). Offered lines
    are not journaled. No exporter recomputes anything.
### 3.J Decisions of 2026-11-12 (appended; rule numbers are identities)
35. **« Proposés à l'arrivée » is a generic SAS step** (decided 2026-11-12, Q5 A, amended by the owner). It is one
    step — « Proposés à l'arrivée » — that shows the articles suggested for a **sale context**, lets the operator add
    them with a quantity, offer them (rule 13) and see the server's refusals. It knows nothing of baths, drinks,
    resources or stays: it renders a `suggestions` payload and posts add / offer / remove requests to the sale it is
    mounted on. The mini SAS mounts it for an outside visit; the stay arrival SAS can mount the same component later
    (rule 38). Its first screen is the suggestion chips; « Autre article » opens the search of rule 11.
    > **Delivered by PR C** (C38; its server C36, C37): `components/SuggestedArticlesStep.jsx`, prop-driven, no resource, stay or plugin wording; the mini SAS mounts it; the « Vente hors séjour » dialog mounts the same component; tests `SuggestedArticlesStep.generic`, `ResourceArrivalDialog.extras`.
36. **A suggested-articles provider keyed by sale context** (server). A **sale context** is `{ kind, id }`. Kinds
    known at this change: `resource` (declared by `hourly-resources`, `id` = the resource id) and `property` (declared
    by the core, `id` = the property id, used by the stay SAS follow-up). The core module `suggestedArticles`
    answers `resolve({ context, customerContext })` → `[{ articleRef, label, unitCents, max }]`, ordered by the
    operator's position and **filtered by sellability for the caller** (`external`: `sellableExternally` and a
    family that needs no stay, rule 11; `hosted`: the article's `validate` against the stay). An article that left the
    catalogue or is no longer sellable for the caller is dropped silently at read time and never from the stored list.
    The resolver is a pure read; it prices nothing (rule 4 stands: the label and unit come from `describe`).
37. **The settings home is generic.** The lists live in a core table `suggested_articles` keyed `(contextKind,
    contextId)`, edited in **Réglages → Options & ressources → « Proposés à l'arrivée »**, one list per context, grouped by kind.
    A plugin supplies the **contexts** of its kind (`ctx.suggestionContexts({ kind, label, list() → [{ id, label }] })`,
    SDK minor bump); `hourly-resources` supplies its resources, so the per-resource list the owner chose is the
    `resource` rows of this generic table, not a setting of the plugin. With the plugin off, its kind and its
    contexts disappear from the page and from `resolve`; the stored rows stay (reappear on re-enable). A list holds at
    most 12 articles, ordered by drag or by the up / down buttons; admin only; writing a reference the catalogue does
    not know answers 400 `ARTICLE_UNKNOWN`.
    > **Amended 2026-11-26** by `specs/site/site-outside-resource-booking.md` §3.H (rules 34-36): the tab is renamed « Options
    > proposées »; a `resource` list is also the « Ajouter à la séance » offer of the site's session page; each context says where it
    > shows (`shownOn`); the picker is a checklist that stays open, greys what the outside customer cannot buy, and the save of such a
    > list refuses an article the engine sells only with a stay (`ARTICLE_NEEDS_STAY`).
38. **Follow-up, out of this spec's scope: the stay arrival SAS gets the same step.** Nothing in the design may
    prevent it: the step is context-driven (rule 35), the resolver already serves `hosted` callers and the `property`
    kind (rule 36), and the settings page lists every kind a provider declares (rule 37). The follow-up spec will only
    mount `SuggestedArticlesStep` in `ReservationSasDialog` and feed it from the SAS sale pipeline; it adds no server
    contract. The test of rule 36 already covers the `hosted` filter so the follow-up cannot break it silently.
40. **The link bills the reste, once.** It is minted through the core payment-link path (`ensurePaymentLink`'s
    family: `paymentProviders.declared().createLink`, `paymentLinksModel`, `type = 'complement'`-style explicit
    basket with `basket.source = 'standalone-sale'`, `basket.ref = <saleRef>`), with the document's VAT basket from the
    VAT component. **Its amount is `remainingCents` computed by SETTLEMENT at that moment** (rule 15); the client
    never sends an amount. At most one open link per document: asking again reuses an open link of the same amount,
    and an open link whose amount no longer matches (a line added, offered or removed, a payment taken) is withdrawn
    and replaced (payment-link-lifecycle rule 8 reading). Validity 36 hours (lifecycle rule 6), not the 30 minutes of
    a guest order; the lifecycle pass lapses it. It is withdrawn when the document is cancelled (rules 26-27) and by
    hand with « Retirer le lien » (lifecycle rule 42). Zero or negative reste: 409 `NOTHING_DUE` « Rien à encaisser. ».
    > _Amended 2026-11-15 (end review R2-4, R3-2):_ the withdrawal happens **at the change itself**, not at the next « Envoyer un lien »: every write
    > of the document — a payment taken at the counter or by the visit's mini SAS, a line offered, removed or added, the visit's commit — compares
    > the open link with the new `remainingCents` inside its own transaction and withdraws it (`cancelReason = amount-changed`, a cancelled document
    > `operator`); the provider deactivates it after the commit (`remoteCancelPendingAt`, the poll). A reste paid in full therefore leaves no link
    > to pay twice, and the dialog offers « Envoyer un lien » again only when something is due. Test `standalone-sale-stale-link-withdrawn`.
41. **A link paid after the sas is closed settles the sale.** The link poller's paid effect
    (`applyPaidEffect`, basket branch `standalone-sale`) writes one `standalone_sale_payments` row (method `link`,
    `source = payment-link:<id>`) and its `payment_allocations` through SETTLEMENT, in the same transaction that books
    the link paid: the reste falls to the amount still owed, the planning card turns « Payé », the invoice becomes
    offered (rule 31), and the journal books the payment on its payment day (rule 30). A payment that exceeds what is
    still owed (lines removed or offered meanwhile, document cancelled) is **booked in full and the surplus becomes a
    refund owed** through REFUNDS (rule 25), with an admin alert (lifecycle rule 14 spirit: money received is never
    dropped). A link paid at the deadline follows lifecycle rules 14-15 unchanged.
    > _Amended 2026-11-15 (end review R2-4):_ the surplus is a **durable row**, not only the figure the document computes: one
    > `standalone_sale_obligations` row per paying link (`origin = linkSurplus`, its amount and reason, `open` until the refund is made), listed
    > on the document (`refundObligations`) and on the visit for the administrator only (the reception sees no refund, rule 7). Test
    > `standalone-sale-stale-link-withdrawn`.
    > _Amended 2026-11-15 (end-review verification V-4):_ the row is **shown and closed** like a stay's « À rembourser » row
    > (pricing-components rule 75). Each open row is served with its words (`label` « 13,00 € à rembourser », `detail` = its reason) and
    > `totals.refundUnheldCents` is the part of `refundOwedCents` no row holds (a paid line offered since), so a screen shows the rows and
    > that remainder, never the same euros twice. The mini SAS shows each row as a warning with « Marquer remboursé »; the counter card
    > « Ventes hors séjour · aujourd'hui » lists, above the day, « À rembourser »: the counter's documents of any day with an open row
    > (`GET /api/standalone-sales` → `owed`), each with the same action. The action asks a confirmation, then
    > `PATCH /api/standalone-sales/:id/obligations/:oid { status: 'settled' | 'cancelled' }` (admin only: the reception's allowlist does not
    > reach `/api/standalone-sales`) closes an open row once (400 `OBLIGATION_INVALID_STATUS`, 404 `SALE_NOT_FOUND` / `OBLIGATION_NOT_FOUND`,
    > 409 `OBLIGATION_ALREADY_CLOSED`), writes « 13,00 € remboursés » (or « 13,00 € : rien à rembourser », « 13,00 € gardés en pourboire » for a
    > link surplus since rule 49) in the document's history and answers
    > `{ document, sale, paymentLink }`; a closed row is money resolved outside the document, so `refundOwedCents` stops counting it. The
    > reception's visit payload carries neither the rows nor `refundUnheldCents`. Tests `standalone-sale-obligation-close`,
    > `visit-refund-cancel-noshow`, client `StandaloneSalesTodayCard.obligations`, `ResourceArrivalDialog.obligations`.
42. **No e-mail leaves by itself.** « Envoyer un lien » mints and **shows** the link in the dialog with « Copier le
    lien » and « Envoyer par e-mail ». Nothing is mailed by minting. The e-mail leaves only on the operator's explicit
    click on « Envoyer par e-mail » (same posture as a click on the fiche's « Demander le paiement »): template
    `visit_payment_request` (`defaultEmailTemplatesRegistry.js`, seeded FR and EN, `sendMode: 'manual'`, tone of
    `guest-email-tone`: warm, short, never selling; tokens `{{clientFirstName}}` when known, the amount, the link, its
    valid-until label, `{{senderName}}`). It is **not** in `AUTO_SEND_EXCEPTIONS` (lifecycle rule 44): `autoSendPolicy`
    answers `false` for it, a test asserts it, and the cron and the queue never list it. The send is logged in `email_log` like every other
    e-mail: **amended 2026-11-12 (lead's call, PR C)** — `email_log.reservationId` becomes nullable and the table gains `saleRef`, in the same
    migration as `payment_links` (`pricing_sales_v1`, pricing-components rule 86). *Amended 2026-11-30 (`specs/emails/outside-stay-email-log.md`):* the row carries `kind`, `label`, `mailKey`, the client and the fiche, is listed in « Historique des emails » (a link to the fiche, « Renvoyer » through the core), kept 30 days after it was sent, and a failed send adds « échec de l'envoi » to the document's history. The document's history also shows « Lien envoyé à {e-mail} »
    (« Lien copié » is not traced).
    > _Amended 2026-11-15 (end review R1-4):_ the rolling purge of `email_log` (email-history-rolling-window rule 3) keeps a sale's row like a
    > stay's: until the retention window (3 days) after the later of its sale day and its send — the row of a failed send is no longer purged as
    > an orphan the day it was written. Test `email-log-purge-sale-rows`.
44. **A paid line lowered on a document is a register row** _(stabilisation loop t1, B-1 / AV-1, 2026-11-15; reading of rule 25)_. Offering or removing a
    paid line with the confirmation, or cancelling a paid document, opens in the same transaction one `standalone_sale_obligations` row of origin
    `lineLowered` (no link) for what the document now owes back and no row holds yet (« Bière locale offerte après paiement », « Vente annulée après
    paiement »). The row is listed and closed like a `linkSurplus` row (rule 41 as amended V-4: the mini SAS, the counter's « À rembourser »,
    « Marquer remboursé »), so `refundUnheldCents` falls to 0 once it is open and `refundOwedCents` once it is closed. The visit's invoice waits for it:
    409 `REFUND_OWED` « Remboursement à faire : facture après le remboursement. ». The LINE_PAID refusal names the amount (« Ligne payée : remboursement
    à confirmer. 13,00 € à rembourser. », `refundCents`, mock M5). ~~_Not delivered:_ the negative journal entry of the money given back (an avoir in
    `salesOfDocument`) — the journal still books the line's revenue on its day; the owner decides it with the refund path of rule 25.~~ (delivered
    2026-11-16 by rule 49; reference corrected 2026-11-16, loop t2 B2-6)
    Migration: the table's CHECK is widened (rebuilt once, rows and ids kept). Tests `standalone-sale-paid-line-refund`,
    `pricing-sales-document-obligations-widened`, `visit-round1-reception-and-refunds`.
    > _Reading of 2026-11-16 (loop t3 B3-3):_ the amount the LINE_PAID refusal names is what the confirmed lowering would open (rule 55 d), not what
    > the line holds; a lowering that opens nothing asks nothing.
49. **The money given back on a document is its avoir** _(stabilisation loop t1, B-1 accounting part, 2026-11-16; delivers what rule 44 left « Not
    delivered », reading of rules 25 and 30)_. « Marquer remboursé » on a `lineLowered` row (`PATCH …/obligations/:oid { status: 'settled' }`) writes, in the
    same transaction, the money given back as **refund allocations** (refonte rule 74: `payment_allocations` `kind = 'refund'`, negative, `refundId` = the
    row, `paymentRef` `standalone-refund:<row>`, `…:internal` for the caisse interne, dated the day of the click). They are filed on the lines that hold
    more than they now ask (the offered, removed or cancelled lines), in sale order, each line's booked part before its caisse-interne part; what no line
    holds goes on no line. SETTLEMENT reads them as refunded (`paidCents` falls, the reste stays 0), so the closed row is no longer counted a second time
    as « resolved outside the document ». The journal books, on the refund day, one **avoir** of the document (`standaloneSales.list` row `role:
    'refund'`, key `standalone:<id>:<day>:refund`; entry kind `standaloneRefund`): the sale's lines mirrored (customer credit, `revenue:<class>` and
    `vat:<rate>` debit), its VAT cut on the group's cumulative booked TTC like a payment's, so a line refunded in full nets to zero revenue and zero VAT;
    the caisse interne stays off the books. The sales JSON renders it as a « Remboursement » card; the synthesis nets it in the VAT return. A
    `lineLowered` row closed « rien à rembourser » writes nothing: the line keeps the money it was paid, booked on its day. A `linkSurplus` row closed
    `settled` writes nothing either: that money never reached the books (rule 41). No month already booked moves: the avoir sits on its own day. Test
    `standalone-sale-refund-journal`.
    > _Reading of 2026-11-16 (loop t2 B2-1, B2-4):_ « the line keeps the money it was paid » holds row by row. A `lineLowered` row names the line it was
    > opened for (`standalone_sale_obligations.lineRef`; NULL for a whole document cancelled), and « Marquer remboursé » takes the money from THAT line
    > first, then from the other lines holding more than they ask in sale order, then on no line. Before, two rows settled out of order took the plank's
    > refund from the beers (sale `catering 14 € + drinks 13 €`, avoir `drinks 13 € + catering 1 €`: the books kept the plank at 10 % while the money kept
    > was the beers' at 20 %). Which line a cent leaves is REFUNDS' `refundRowsOfDocument` (refonte rule 72), no longer computed in `standaloneSale`.
    > Migration: one nullable column, NULL on the existing rows (they read as before: sale order). Tests `standalone-sale-lowered-line-in-step`,
    > `pricing-refunds-document-rows`.
    > _Reading of 2026-11-16 (loop t3 B3-2):_ a `linkSurplus` row closed `settled` now writes its refund on no line (rule 55 c): still off the journal,
    > but the money leaves the document, so it cannot pay a line sold later.
    > _Reading of 2026-11-16 (loop t4 B4-1, B4-3, owner):_ a `lineLowered` row closed « rien à rembourser » no longer writes nothing: it writes kept
    > allocations and is a tip (rule 56 a); a row takes its own line first, then the excess no other open row names (rule 56 b).
    > _Reading of 2026-11-16 (loop t5 D5-4):_ `refundRowsOfDocument` returns at most one row per (line, caisse): when a row takes a line's unnamed
    > excess and then what another row names on the same line, the two parts are one row, so the allocations written from them never collide on the
    > allocation key (before: the close was refused 500 every time). Test `pricing-refunds-document-rows`.
50. **A link surplus kept is a tip** _(owner decision 2026-11-16, stabilisation loop t1 B-6; completes rules 30, 41)_. A `linkSurplus` row closed
    « rien à rembourser » (`status: 'cancelled'`) is money the business keeps. The history says « 13,00 € gardés en pourboire », and the journal books it
    like a stay's tip: one entry on the day the row was closed (`standaloneSales.list` row `role: 'tip'`, key `standalone:<id>:<day>:tip:<row>`; entry kind
    `standaloneTip`), customer debit and `revenue:tip` credit on the plan's tip account (accounting-export `tipAccount`, named « Pourboire »), no VAT. The
    link's payment day is not moved: the surplus was on no line, so it never was on that day's books. Test `standalone-sale-kept-surplus-tip`.
    > _Reading of 2026-11-16 (loop t4 B4-1, owner):_ the tip is read from the kept allocations (their booked part, on their day), and a `lineLowered` row
    > closed « rien » is a tip too (rule 56 a).
    > _Reading 2026-11-16 (loop t4):_ the day of the tip is the Paris day of the application's clock when the row is closed: `settledAt` is written
    > from it (in SQLite's UTC text form), never from SQLite's own clock, so the tip and its kept allocation share one day at any hour. Test
    > `standalone-sale-kept-surplus-paris-day`.
    > _Reading 2026-11-16 (loop t5 D5-5):_ the tip and avoir days are the `at` of the allocations the close writes; `settledAt` is the row's displayed
    > stamp, which no reader decides money by.
52. **Money a lowered line holds pays the lines still due** _(stabilisation loop t2, B2-3, 2026-11-16; completes rules 18-19, 28-30)_. After every change of a
    stored document (a line offered, removed or made payable again, a line sold on it, a payment, the document cancelled), in the same transaction, the
    money a line holds beyond what it now asks is filed on the lines that still ask, in sale order, each part kept on or off the books as it was taken
    (SETTLEMENT's `refileDocumentExcess`): one signed transfer of `payment` allocations (`paymentRef` `standalone-transfer:<sale>:<n>`, `…:internal` for
    the caisse interne), negative on the line it leaves, positive on the line it pays, **dated the day of the change**. The journal books it on that day:
    the line it leaves in the day's avoir, the line it pays in the day's sale, no money received (`totalCents 0`); the day the money came in keeps what it
    booked. Only what no line asks is owed back (rule 53). Before, the allocations were written once at payment: a partly paid document whose paid beers
    were offered read the 13 € as paying the plank while the journal kept them on the beers (drinks 13 € at 20 % for a document that sold one plank).
    Tests `standalone-sale-lowered-line-in-step`, `pricing-refunds-document-rows`.
53. **The open rows follow what the document owes** _(stabilisation loop t2, B2-2, 2026-11-16; completes rules 41, 44 and refonte rule 75)_. After every change
    of a stored document, after rule 52, the open `lineLowered` rows are kept in step (REFUNDS' `documentRowsInStep`): a row holds at most what its line
    still holds beyond what it asks, and the rows together at most what the document owes back less its open link surpluses, the newest cut first; a row
    cut to nothing is closed `cancelled` by `system` — no longer owed, so neither money given back nor money kept (it is not counted as resolved, a later
    lowering owes the money again). A confirmed lowering opens what no row holds yet, at most its line's excess. Before, a beer offered then made payable
    again left its 13 € row open (the counter listed it, the invoice waited `REFUND_OWED`, and « Marquer remboursé » wrote 13 € on no line).
    Test `standalone-sale-lowered-line-in-step`.
    > _Reading of 2026-11-16 (loop t3 B3-1):_ the open `linkSurplus` rows are kept in step too, each bounded by the unallocated money (rule 55 b).
55. **One money model for a document: every cent on a line or on no line** _(stabilisation loop t3, B3-1, B3-2, B3-3, 2026-11-16; completes rules 41,
    44, 49, 50, 52, 53 and refonte rules 72, 74, 75)_. Every cent a document received sits either on one of its lines or **on no line** — its
    *unallocated money*: a link paid above the reste (rule 41), net of what was given back or kept from it (`payment_allocations` with `lineRef` NULL).
    (a) **The unallocated money pays first.** After every change of a stored document (rule 52), the unallocated money is the FIRST giver of
    SETTLEMENT's `refileDocumentExcess`: it is filed on the lines still due (a transfer `lineRef` NULL → the line, dated the day of the change, booked
    that day in the sale like rule 52's legs; the leg leaving no line puts nothing in the avoir), before a lowered line's money moves. Only what is left
    on no line is a link surplus. (b) **The `linkSurplus` row follows it.** Its row opens in the payment's transaction (`receive`) and is kept in step
    with the other rows (REFUNDS' `documentRowsInStep`, rule 53 widened to every open row): a `linkSurplus` row holds at most the unallocated money
    left, every row together at most what the document owes back, the newest cut first; a row cut to nothing is closed `cancelled` by `system` and is
    **no tip** (rule 50 reads only rows the operator closed). Before, a beer made payable again after a late 14 € link stayed due under a « 13,00 €
    à rembourser » row (13 € consumed, never asked, never booked; invoice refused `REFUND_OWED`). (c) **Closing a link surplus takes its money off the
    document.** « Marquer remboursé » writes it as a refund on no line (`kind = 'refund'`, `refundId` = the row, `paymentRef` `standalone-refund:<row>`;
    REFUNDS' `refundRowsOfDocument` with `unallocated`), off the journal since the surplus never was revenue — this replaces rule 49's « a
    `linkSurplus` row closed `settled` writes nothing ». « Rien à rembourser » writes a **kept** allocation: one negative `payment` allocation on no line
    (`paymentRef` `standalone-kept:<row>`, `refundId` = the row), so SETTLEMENT's `paidCents` falls by the tip; the journal still books the tip from the
    closed row (rule 50). Either way the closed row is counted once (`closedObligationCents` skips a row any allocation names), and a line sold later is
    asked in full: before, the 13 € given back or tipped kept paying it (« Payé » with nothing received, the beer never booked). (d) **The LINE_PAID
    refusal names what the confirmation opens** (rule 44's mock M5, reading of 2026-11-16). `refundCents` is the row the confirmed lowering would open:
    the plan of rule 52-53 run on the document as the change would leave it. A paid line whose money pays the lines still due opens nothing, so the
    lowering is applied with no question (the money « passe sur le reste »); a line holding 13 € on a document whose plank asks 7 € names 6 €. Before,
    the dialog asked to give back 13 € the confirmed change then filed on the plank, with no row to record it. In every case the journal nets, per
    class and rate, exactly the paid lines the Qonto invoice states (rule 31). Tests `standalone-sale-unallocated-money`,
    `standalone-sale-line-paid-refund-amount`.
    > _Reading of 2026-11-16 (loop t4 B4-1, B4-2):_ `closedObligationCents` is gone (rule 56 b): every closed row leaves the document through its
    > allocations, so none is counted apart. The closing claim holds since rule 56 (a) and (e).
56. **A row closed « rien à rembourser » is a tip; the books, the invoice and the rows follow the money** _(stabilisation loop t4, B4-1 to B4-6,
    2026-11-16; owner decision 2026-11-16 for (a); completes rules 31, 44, 49, 50, 53, 55 and refonte rules 62, 72, 74, 75)_.
    (a) **Kept money is a tip, whatever the row.** A `lineLowered` row (a paid line offered or removed, a paid document cancelled) closed « rien à
    rembourser » is money the business keeps, exactly like a kept link surplus (rule 50): it writes **kept** allocations — negative `payment`
    allocations, `paymentRef` `standalone-kept:<row>` (`…:internal` for the caisse interne, off the books), `refundId` = the row — on the lines a refund
    would take (REFUNDS' `refundRowsOfDocument`, (b)), dated the close day. The journal books, that day, the line's part in the document's avoir (its
    revenue and VAT leave, as for a refund) and the booked part as the tip of rule 50 (`role: 'tip'`, key `standalone:<id>:<day>:tip:<row>`); the
    history says « 13,00 € gardés en pourboire ». Rule 49's « a `lineLowered` row closed « rien à rembourser » writes nothing: the line keeps the money
    it was paid, booked on its day » is replaced: before, the invoice stated the plank (14 €) while the journal kept the offered beers' 13 € as drinks
    revenue at 20 % (VAT on money no invoice states). A cancelled document whose row is closed « rien » tips the lines' money the same way.
    (b) **What a document owes follows its lines.** No closed row is subtracted on its own any more (`closedObligationCents` removed): the money a row
    gave back or kept left the document by its allocations, so a line made payable again after a « rien » is asked again (the 13 € tipped pay no line),
    removing a paid line owes what its money no longer pays, and a late link above the reste is a surplus of exactly what no line asks. Before, a « rien »
    row counted forever: removing a 14 € plank asked 1 €, a cancel row held 14 € of 27 €, a late link hid 13 € on no line. **Which money a row takes**:
    its own line first, then the excess no other open row names, in sale order, and only then what another row holds (`refundRowsOfDocument`'s
    `reserved`, the other open `lineLowered` rows): the whole-document row of a cancelled document no longer takes the offered beers' money their own row
    was opened for (before: avoir beers 13 € + plank 1 €, the books keeping catering at 10 % while the money kept was the beers' at 20 %).
    (c) **`INTERNAL_CASH` is judged on the money held.** The document's `totals.internalHeldCents` is the caisse-interne money its lines (or no line)
    still hold, net of what was given back, kept or moved (`books = 0` allocations); the invoice is refused `INTERNAL_CASH` while it is above 0 (the draft
    of rule 54 adds the internal tenders typed), no longer whenever a payment once had an internal tender: beers paid in the caisse interne then offered
    and given back leave a card-paid plank that is invoiced. The reception's payload does not carry it (rule 7).
    (d) **The preview is the commit's plan.** A quote of a stored document runs the plan of rules 52-55 on the draft (nothing written): the unallocated
    money and a lowered line's money pay the new lines (« Payée » in the preview, the reste the commit will ask), and the open rows are served at the
    amounts the plan leaves them, a row planned to nothing left out. The mini SAS renders the quote's rows while a draft is typed and disables « Marquer
    remboursé » until it is saved (the stored row is not the one shown). Before, the preview showed the new beer « À payer » under « Reste 0 » beside
    the stored « 13,00 € à rembourser ».
    (e) **The invoice states the journal's VAT.** Qonto computes VAT item by item; each item of a document's invoice names its (class, rate) group
    (`vatGroup`, a session paid on the booking a group of its own), and the issuer sends a group's items so that their HT sum is the group's TTC less the
    VAT cut ONCE on it (the VAT component's `groupVatCents`, which the journal uses too): each item within three cents of HT, else further (one VAT cent
    moves only every 1 / rate cents of HT at a low rate), the least TTC moved first, else an « Arrondi de TVA » line; a discount folds into its own
    group only. Before, two beers at 6,50 € (20 %) were invoiced 2,16 € of VAT while the journal declared 2,17 €. Items with no group (a stay, a booking
    paid on its own columns) are sent exactly as before. (At 2,1 % a group may need lines moved by up to fifty cents; no article of the external
    catalogue uses that rate.)
    A fuzz of 300 random document lives (sales, card / caisse-interne / partial payments, offers, removals, late links, cancellation, rows refunded or
    kept) checks after every step that no cent is created or lost (booked money received − given back = journal revenue + tips + booked money on no
    line), that the journal nets per (class, rate) the paid lines an allowed invoice states, and that every owed cent sits in a row. Tests
    `standalone-sale-kept-lowered-line`, `standalone-sale-cancel-refund-order`, `standalone-sale-quote-plan`, `standalone-sale-money-conservation`,
    `visit-invoice-internal-held`, `invoice-issuer-vat-per-group`; Vitest `ResourceArrivalDialog.planned-rows`.
    _Reading 2026-11-16 (loop t5, UI5-2, UI5-3):_ « Réessayer » on a failed draft also re-sends the payment's answer, so the second message never
    follows the first; the failed-draft alert spans the whole grid (UI5-1). While a draft is typed and a row is open, « Marquer remboursé » is
    disabled with « Enregistrer d’abord les articles ajoutés. » shown under the rows.
    _Reading 2026-11-16 (loop t6, UI6-4):_ the caption under the rows is « Enregistrer d’abord les modifications. »: the draft is dirty for an added
    article, offered minutes or an offered session alike, and before the arrival is validated the primary button reads « Valider l’arrivée ». The
    payment-link caption keeps « … les articles ajoutés. » only when an article was added.
57. **A month already exported never moves; every invoice states the VAT its own journal declares** _(stabilisation loop t5, B5-1 to B5-3,
    2026-11-16; completes rules 30, 56 e; pricing-components rule 62)_.
    (a) **The document journal cuts the VAT in the order the money was written.** A payment may be dated (« Date du paiement », no minimum). The journal
    cut each group's VAT on its cumulative TTC in the order of the payment DAYS, so a payment recorded on 10 November and dated 20 September re-cut the
    entry of 5 October, already exported (3 beers at 6,50 € paid in thirds: October moved from 1,09 € to 1,08 € of VAT). The cut now follows the order
    of writing (the `payment_allocations` row ids: payments, refunds, kept rows and transfers alike): each movement takes the cut its group had left
    when it was recorded, so a back-dated payment books its own day (1,08 € on 20 September) and no entry written before it moves; the document's whole
    VAT is still one cut on its whole TTC. Chosen over refusing a date before the last paid day: a stay accepts a back-dated payment and never re-cuts
    a day already declared (pricing-components rule 99), so the document follows the same rule. With no back-dated payment the entries are the ones
    the days' order gave.
    (b) **A booking's invoice states the booking journal's VAT.** The journal books a booking sold outside a stay (and a session paid on the booking
    before its document) as ONE line whose HT is the net of its TTC (`netOfTtc`, net first). Its invoice's items and discount now name the group
    `booking:session|<rate>` (resource-booking rule 14), and the issuer sends a `booking:` group — this one, or a document's session paid on the booking
    (rule 56 e) — with that cut instead of `groupVatCents`. Before, Qonto's per-line VAT of a booking drifted a cent from the books (20 € − 15 €
    « 1 h offerte » at 10 %: 0,46 € invoiced, 0,45 € declared; 156 of 606 realistic breakdowns), and a document's session took the sale cut where the
    two cuts part (10,05 € at 20 %: 1,68 € against the booking's 1,67 €). Amends rule 56 e's « items with no group are sent exactly as before » for
    bookings; a stay's invoice still names no group. Nothing stored moves: an invoice already issued stays as Qonto numbered it.
    (c) **The folded fallback reaches what the ungrouped solver reached.** When Qonto refuses a negative line (Q3) the discount folds into its group,
    and no line may be negative. A group whose cut no single line carries then needs the lines moved further AND an « Arrondi de TVA » line (14,00 € −
    11,69 € at 20 %: 1,89 € HT + 0,03 €), or a rounding line large enough to carry a cent of VAT itself (5,50 € − 1,95 € at 5,5 %: no line under
    0,10 € HT carries VAT there); the issuer tries the rounding line with the lines within three cents, then moved further, then a wider rounding line.
    Before, 333 of ≈ 6 000 discounted baskets were `ISSUER_AMOUNT_UNREACHABLE` on the fold although the ungrouped solver invoiced them; now none, the VAT
    per rate still the journal's.
    Tests `standalone-journal-backdated-payment` (with the reviewer's multi-day fuzz, bounded: back-dated payments and links up to 40 days, no past
    day but the back-dated one rewritten), `invoice-issuer-folded-rounding` (4 000-basket fuzz against the ungrouped solver),
    `booking-invoice-vat-booking-journal` (the 606-breakdown sweep widened, wire and fold).

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/standaloneSale.js` (from refonte PR C, the same PR) | T | `quote` / `sell` accept a `fulfilment` line request (the session) and an `originRef` (`resource-booking:<id>`); `offerLine`, `removeLine`, `pay` actions on an existing document, each a re-quote inside the transaction |
| `server/src/domains/payments/models/` | `server/src/domains/payments/models/standaloneSalesModel.js` (from PR C) | T | reads/writes the columns of §5; `byOrigin(originRef)`; document `version` for the concurrent-commit check |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/suggestedArticles.js` | C | the `suggestedArticles` core module: provider registry keyed by sale context, `resolve({ context, customerContext })` with the sellability filter (rules 35-36); `catalogue({ customerContext, q })` (C38) lists every article the caller may sell, by category, for « Autre article » and the settings picker; `settingsView` names each listed article |
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/suggestedArticlesModel.js` | C | reads/writes `suggested_articles` (rule 37) |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/suggestedArticlesController.js` | C | settings read/write (admin) and the resolved read; validates references |
| `server/src/domains/emails/routes/` | `server/src/domains/emails/routes/suggestedArticles.js` | C | thin: §4.3 |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/standaloneSaleLinks.js` | C | mints / reuses / withdraws the reste link through the payment-provider path (rule 40); the paid effect of the `standalone-sale` basket (rule 41); sends the manual e-mail on click (rule 42) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js` | T | seeds `visit_payment_request`, `sendMode: 'manual'` (rule 42) |
| plugin `accounting-export` | `settings` + exporters | T | `drinksRevenueAccount` and the `DRINKS_ACCOUNT_REQUIRED` guard (rule 43) |
| `server/src/domains/payments/models/` | `server/src/domains/payments/models/standalonePaymentsModel.js` | C | writes `standalone_sale_payments` and their allocations (`payment_allocations`) inside the sale transaction; `recordRefund` writes a `lineLowered` row's refund allocations (rule 48); `recordTransfer` writes the transfer of rule 52; `documentsPaidBetween` lists the documents with a payment, a refund, a transfer or a kept surplus in the window, each allocation with its row id (loop t5, rule 57 a) |
| `server/src/domains/payments/controllers/` | `server/src/domains/payments/controllers/standaloneSalesController.js` (from PR C) | T | the counter dialog's routes (§4.3): `GET /` (« Ventes du jour »), the quote's and the sale's `paymentLink` block, the three link routes of a counter sale (C38); exposes the actions above to the SDK |
| `server/src/domains/catalogue/utils/` | `server/src/domains/reservations/utils/saleDetail.js` (from PR B) | T | `saleDetail({ documentRef })` for a standalone document: lines, statuses, `totals { totalCents, paidCents, remainingCents, refundOwedCents }` from SETTLEMENT and REFUNDS |
| `server/src/domains/pricing/utils/pricing/` | `server/src/domains/pricing/utils/pricing/settlement.js`, `server/src/domains/pricing/utils/pricing/refunds/owed.js` | T | SETTLEMENT and REFUNDS take a standalone document as input (no stay-level parts) — no new formula, rule 4; loop t2: `refileDocumentExcess` (SETTLEMENT, rule 52), `documentRowsInStep` and `refundRowsOfDocument` (REFUNDS, rules 53, 49) |
| `server/src/domains/finance/utils/accounting/` | read model of standalone documents | T | lines + VAT output + allocations as `standalone` entries (rule 30); `standaloneDocuments.salesOfDocument` adds the refund day's avoir (rule 48) and the kept surplus's tip (rule 49), and books a transfer of rule 52 on its day (the avoir of the line it leaves, the sale of the line it pays); `journalLines` mirrors the avoir and books the tip; `exporters/salesJson` renders them as a « Remboursement » and a tip card; loop t5: the VAT of a group is cut in the order the money was written (rule 57 a) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/standaloneSale.js`, `server/src/domains/payments/utils/standaloneSaleLinks.js` | T | `writeObligationRefund` (rule 48), called by `closeObligation` on a `lineLowered` row `settled`; a `linkSurplus` row `cancelled` is written « gardés en pourboire » (rule 49) |
| `server/src/domains/payments/models/` | `server/src/domains/payments/models/standaloneSalesModel.js` | T | loop t4: `closedObligationCents` and `keptSurpluses` removed — a closed row leaves the document through its allocations (rule 56 b); `recordKept` (`standalonePaymentsModel`) writes the kept rows of any row, the journal reads the tips from them (rule 56 a) |
| plugin `accounting-export` | `server/src/plugins/accounting-export/accountingModel.js` | T | a kept surplus's tip on the plan's tip account, named « Pourboire » (rule 49) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/standaloneSales.js` | T | the core lists its own documents beside the plugins' providers (rule 32) |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/coreModules.json`, `server/src/plugins/sdk/index.js` | T | expose `standaloneSale`, `saleDetail`, `suggestedArticles`, `sasEditWindow` (already) to plugins; add `ctx.suggestionContexts` (rule 37); SDK minor bump |
| `server/src/database.js` | `server/src/database.js` | T | idempotent columns and tables of §5, including `suggested_articles` and the `payment_links` standalone target |
| plugin `online-payment` | `server/src/plugins/online-payment/invoiceIssuer.js` | T | loop t4 (rule 56 e): items naming a `vatGroup` are solved per group to the group's single VAT cut (`groupVatCents` of the VAT component); loop t5: a `booking:` group takes the booking journal's cut (net of the TTC), the folded fallback widens its rounding line (rule 57 b, c) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| component | `client/src/components/SuggestedArticlesStep.jsx` | C | **generic** « Proposés à l'arrivée » step: chips from a `suggestions` payload, « Autre article » search, quantity stepper, « Offrir », « Retirer », server refusal; prop-driven (`suggestions`, `lines`, `refusal`, `onAdd`, `onChange`), no resource, stay or plugin knowledge (rule 35) |
| component | `client/src/components/SalePaymentLink.jsx` | C | **generic** « Envoyer un lien » block: states `unavailable` / `needsEmail` / `ready` / `minted`, copy, e-mail click, withdraw; reads the `paymentLink` payload (rules 39-42); reusable by the Encaissements counter dialog |
| page section | `client/src/pages/settings/SettingsSuggestedArticlesSection.jsx` | C | Réglages → Options & ressources → « Proposés à l'arrivée » (a core tab of `OptionsResourcesPage`): one list per context, reordered with ↑ / ↓ buttons, grouped by kind (rule 37) |
| component | `client/src/components/SaleDetailList.jsx` (from refonte PR B) | — | **not used (C38 decision)**: it renders a stay's `saleDetail`; a document's lines are drawn by `SuggestedArticlesStep` (extras) and the dialog's own session block, with the « Offrir » toggle, the struck catalogue value and the status words of the payload |
| component | `client/src/components/StandaloneSaleDialog.jsx` | C | « Vente hors séjour » (owner M4, Q-C9): articles, quote, customer (rule 8a), payment or link, saved screen; core, no plugin |
| component | `client/src/components/StandaloneSalesTodayCard.jsx` | C | « Ventes hors séjour · aujourd'hui » on the Suivi financier, the button that opens the dialog |
| component | `client/src/components/ExternalSaleFields.jsx` + `client/src/hooks/useExternalVatRates.js` + `client/src/pages/options/externalSaleForm.js` | C | the three catalogue fields (« Vendable hors séjour », VAT class, external rate), drawn by the option and the resource editors (Q-C11) |
| component | `client/src/components/TenderLines.jsx` | — | consumed as is, `dueCents = remainingCents`, shortfall `due` only (prop `shortfallKinds={['due']}` added, generic) |
| component | `client/src/components/StatusBadge.jsx`, `ConfirmDialog`, `LoadingState`, `ErrorAlert` | — | consumed |
| `client/src/services/paymentsApi.js`, `client/src/services/reservationsApi.js`, `client/src/services/settingsApi.js` / plugin sdk | `getResourceVisit`, `searchResourceVisitArticles`, `quoteResourceVisit`, `commitResourceVisit`, `patchResourceVisitLine`, `markResourceNoShow`, `mintVisitPaymentLink`, `withdrawVisitPaymentLink`, `emailVisitPaymentLink`, `getSuggestedArticlesSettings`, `getSuggestedArticlesCatalogue`, `saveSuggestedArticles`, `getStandaloneSales`, `quoteStandaloneSale`, `sellStandaloneSale`, the three standalone link calls, `getStandaloneVatRates` | T | plumbing; the commit carries the payment, so no separate `payResourceVisit` call is made by the screen |

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `TenderLines`, `StatusBadge`, `ConfirmDialog`, `FormDialog`, `LoadingState`, `ErrorAlert`, `PageActionBar`, `UnsavedChangesDialog`, `EmptyState` | `OfferableLine` of the `sas` plugin is **not** imported (a plugin never requires another plugin); « Offrir » is a prop of `SuggestedArticlesStep` and of the dialog's session block. `SaleDetailList` (a stay's lines) is not used: see the §4.2 table. |
| **Created (new generic)** | `SuggestedArticlesStep` (the owner asked for a generic step, Q5), `SalePaymentLink`, `ExternalSaleFields`; `TenderLines` gains a generic `shortfallKinds` prop; `BookingPaymentFields` gains `whole` / `shortfallKinds` | named by what they do, not by who uses them; a second use is real (the counter dialog mounts the step and the link block beside the mini SAS; the option and the resource editors share the catalogue fields; the stay SAS, rule 38) |
| **Specific (kept feature-local)** | `useVisitQuote`, `StandaloneSaleDialog`, `StandaloneSalesTodayCard` | `useVisitQuote` debounces one plugin's quote endpoint; the counter dialog and its card belong to the one « Vente hors séjour » feature; `ResourceArrivalDialog` composes the generic components above. |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/:id/visit` | — | `{ booking, document: { ref, id, status, version, client: { id, label, kind } }, lines: [{ id, ref, kind: 'session'\|'extra', label, detail, components: [{ key, label, detail, amountCents }], quantity, unitCents, totalCents, catalogueCents, offered, status: 'paid'\|'due'\|'offered'\|'cancelled', statusLabel, settledCents, vatRate, legacy, draft }], groups, totals: { totalCents, paidCents, remainingCents, refundOwedCents }, vatByRate: [{ rate, vatCents }], suggestions: [{ articleRef, label, unitCents, max }], paymentLink: { available, reason, email, open: { id, url, amountCents, expiresAt } \| null }, window: { open, reason: null\|'future'\|'past'\|'noShow' }, invoice: { number, cancelled } \| null, history: [{ at, text, actor }], session: { offeredMinutes, editable } }` | before the first write `document.ref` / `id` are null and the session is a `draft` line; `legacy` marks a session paid on the booking (rule 34); for the reception `refundOwedCents` and `history` are left out and `booking` keeps the door fields only (no phone, no notes) |
| POST | `/:id/visit/quote` | `{ offeredMinutes?, sessionOffered?, extras: [{ articleRef, quantity, offered? }], customer?: { email?, name?, registerAsClient? } }` | same shape as GET, `quoted: true`, `refusals: [{ field, code, error }]` | no write; a stored line changes through PATCH, never through the quote (rule 23) |
| POST | `/:id/visit` | quote body + `version?`, `acceptedTotalCents?`, `payment: { tenders, shortfall: { kind: 'due' } \| null, paidAt? } \| null`, `invoice?: boolean`, `billing?` | `{ visit, invoice: { ok, number? , code?, error? } \| null }` | 409 `PRICE_CHANGED`, `ARRIVAL_NOT_TODAY`, `BOOKING_HAS_STAY`, `BOOKING_NO_SHOW`, `BOOKING_INVOICED` « Facturée : nouvelle vente séparée. », `SESSION_SOLD`, `NOTHING_DUE`; 400 tender refusals (`TENDERS_INVALID`, `WAIVED_REFUSED`), article refusals (`refusals`); `invoice` not boolean → 400 (invoicing rule 45) |
| POST | `/:id/visit/payment` | `{ tenders, shortfall, paidAt?, version? }` | `{ visit }` | collects a reste; the document is born here when the visit has none; 409 `NOTHING_DUE` for a session paid on the booking and no extra |
| PATCH | `/:id/visit/lines/:lineId` | `{ offered?: bool, remove?: true, confirmRefund?: true, version? }` | `{ visit }` | 409 `LINE_PAID` without `confirmRefund`, `SESSION_LINE` (the session is not retired alone); 403 `ADMIN_ONLY` for the reception on a paid line or with `confirmRefund` |
| POST | `/:id/no-show` | — | `{ booking }` | rule 27, admin (403 `ADMIN_ONLY`); 409 `BOOKING_ARRIVED` once arrived, `NO_SHOW_TOO_EARLY` « Client absent : à partir du jour de la séance. » before its day |
| POST | `/:id/visit/payment-link` | `{ email? }` | `{ visit, link: { id, url, amountCents, expiresAt, status, reused } }` | rules 39-40; 409 `NOTHING_DUE`, `NO_EMAIL`, `PROVIDER_NOT_READY` refused before anything is written; 400 `EMAIL_INVALID`; the amount is never in the request |
| DELETE | `/:id/visit/payment-link/:linkId` | — | `{ visit }` | « Retirer le lien »; 409 `LINK_ALREADY_PAID` (lifecycle rule 42) |
| POST | `/:id/visit/payment-link/:linkId/email` | — | `{ sent, recipientEmail }` | rule 42, explicit click only; 409 `NO_EMAIL`, `TEMPLATE_DISABLED`, `LINK_NOT_OPEN` |
| POST | `/:id/invoice` | `{ billing? }` | unchanged | basis = document lines (rule 31); 409 `REMAINING_DUE` « Reste à payer : facture après le solde. » |

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| POST | `/api/standalone-sales/quote` | `{ lines: [{ articleRef, quantity, offered? }], customer?: { name?, email?, registerAsClient? }, saleId? }` | `{ document, customer: { clientId, label, kind: 'passage'\|'match'\|'new'\|'registered' }, refusals: [{ articleRef, code, message }], quoted: true }` | no write; `refusals`: `ARTICLE_UNKNOWN`, `NOT_SELLABLE`, `NEEDS_STAY`, `QUANTITY_OUT_OF_BOUNDS` « Quantité : 1 à 99. », `VAT_RATE_UNKNOWN` |
| POST | `/api/standalone-sales` | the quote body + `acceptedTotalCents?`, `version?` (with `saleId`, to append), `payment?: { tenders, shortfall: { kind: 'due' } \| null, paidAt? }` | `{ document }` | 400 with the first refusal's `code` and `refusals`; 409 `PRICE_CHANGED` « Prix modifié — relire le panier »; 400 `NAME_REQUIRED`, `EMAIL_INVALID`, `TENDERS_INVALID`, `WAIVED_REFUSED`; `standaloneSale.sold` after the commit |

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/api/suggested-articles?kind=&id=&customerContext=` | — | `{ suggestions: [{ articleRef, label, unitCents, max }] }` | rule 36; the same call the stay SAS follow-up will make |
| GET | `/api/settings/suggested-articles` | — | `{ kinds: [{ kind, label, contexts: [{ id, label, articleRefs: [] }] }] }` | admin; rule 37 |
| PUT | `/api/settings/suggested-articles/:kind/:id` | `{ articleRefs: [] }` | `{ context }` | admin; ≤ 12, 400 `ARTICLE_UNKNOWN` (body `{ error: 'L’article n’existe plus dans le catalogue. Retirer pour enregistrer.', code: 'ARTICLE_UNKNOWN', articleRef }`), 404 for a context no provider lists |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

See the other half.

## 8. Out of scope

See the other half.

## 9. Open questions — resolved

See the other half.

## 10. Implementation progress

- 2026-11-12 — Draft written on `docs/outside-booking-sas` (from `feature/pricing-components-a`). Nothing
  implemented.
- 2026-11-12 — Owner decided Q1-Q9 (§9); status Approved. Q5 became a generic step (rules 35-38), Q6 an « Envoyer un
  lien » action (rules 39-42), Q8 a guard (rule 43). Rules 35-43 appended; rules 5, 7, 8, 11, 20, 27, 30 reworded in
  place, numbers kept.
- 2026-11-13 — Server pass 5 on `feature/pricing-components-c`: C33 (the sale core and the `/api/standalone-sales` routes, §4.3), C34 (rules 30, 32, 43: the documents in the journal and the card batch, the plugin's `bookingsModel.standaloneSales` skips a booking with a `saleRef`, the `drinksRevenueAccount` setting and the 409 `DRINKS_ACCOUNT_REQUIRED` guard of the CSV, the sales JSON and the synthesis; the class → account map is `accommodation`/`options`/`customOptions`/`catering` → 70600010, `resources`/`activities` → 70601000, `drinks` → the setting). Rules 1-9, 20, 27, 31, 34 (the visit's screen and money) wait for C37.
- 2026-11-13 — C35 (rules 39-42): `utils/standaloneSaleLinks.js` (SDK `standaloneSaleLinks`: `linkOf` → the `paymentLink` payload `{ available, reason: 'PROVIDER_NOT_READY' | 'NO_EMAIL' | 'NOTHING_DUE' | null, email, open: { id, url, amountCents, expiresAt } | null }`, `mint(saleId, { email })` → `{ link: { id, url, amountCents, expiresAt, status, reused }, document }` or 409 `NOTHING_DUE` / `NO_EMAIL` / `PROVIDER_NOT_READY` / `LINK_ALREADY_PAID`, `withdraw(saleId, linkId)`, `emailLink(saleId, linkId)` → `{ sent, recipientEmail }` or 409 `NO_EMAIL` / `TEMPLATE_DISABLED` / `LINK_NOT_OPEN`), the paid effect in `applyPaidEffect` (`standalone-sale-settled`, `standalone-sale-refund-owed` + admin e-mail and push), `standaloneSale.receive` for money that arrives outside the tenders, the document `history` (« Vente enregistrée », « Bière locale ×2 ajoutée », « 12,00 € encaissés : CB », « Lien envoyé à … »). A refund owed on a document is computed (`refundOwedCents` = received − what the lines ask − given back), not a row of `refund_obligations` (whose `reservationId` is NOT NULL).
- 2026-11-13 — C36 (rules 35-38, server): `utils/suggestedArticles.js` (SDK `suggestedArticles`: `kinds`, `resolve({ context, customerContext, stay })`, `save`, `settingsView`), `models/suggestedArticlesModel.js`, `controllers/suggestedArticlesController.js`, `routes/suggestedArticles.js` (`GET /api/suggested-articles`, `GET` and `PUT /api/settings/suggested-articles[/:kind/:id]`, §4.3), `ctx.suggestionContexts({ kind, label, list })` (SDK 2.32.0), `hourly-resources` declaring the kind `resource` (its `per_hour` resources placed on a planning); the core declares `property`. Saving answers 404 `CONTEXT_UNKNOWN`, 400 `ARTICLE_UNKNOWN` / `ARTICLE_DUPLICATE` / `TOO_MANY` (« 12 articles au plus. »). The catalogue forms carry `sellableExternally`, `vatClass` and `externalVatRate` (the rate of the whole class, `GET /api/standalone-sales/vat-rates` lists them): the server answers 422 `NEEDS_STAY` for an article of a family that reads the stay and 422 `EXTERNAL_RATE_REQUIRED` for a class with no external rate (franchise excepted).
- 2026-11-13 — C37 (rules 1-5, 7, 20, 27, 31, 34 delivered; 6, 9, 35 wait for the screens of C38): `plugins/hourly-resources/visitModel.js`, `visitController.js`, the visit routes of §4.3 (`hourly-resources` 1.7.0), the reception entries of rule 7, `bookingsModel` (`enrich` with `visit` / `cardState`, the document's money in `recordArrival`, `recordPayment`, `clearPayment`, `update`, `remove`), `invoicing.issueDocument`, `planningCardsModel.bookingCardState`; core: the `fulfilments` and `paidElsewhere` lines of `standaloneSale` (`externalSale` pipeline: `loadCatalogue` provides `fulfilments`, `externalVat` taxes them, `externalTotals` appends them), `standaloneSale.paymentsOf`, `standaloneSaleLinks.draftLinkOf`, the `components` of a session line in the document form of `saleDetail`. The three readings of 2026-11-13 (rules 13, 31, 34) are the lead's calls, listed for the owner. Server tests: 10 plugin files of §7 (46 tests) and `plugin-boundary-outside-visit` (3).
- 2026-11-13 — C38 (rules 6, 9, 35 delivered; the spec is Implemented): the screens. `ResourceArrivalDialog` on the visit routes (the old `POST /:id/arrival`, `controller.arrival` and `bookingsModel.recordArrival` are removed, nothing else calling them; their three suites move onto the visit's commit), `useVisitQuote`, `SuggestedArticlesStep`, `SalePaymentLink`, `TenderLines` `shortfallKinds`, `SettingsSuggestedArticlesSection`, `PlanningResourceCard` (`cardState`), `ResourceBookingDialog` (« Client absent »), `StandaloneSaleDialog` and its « Ventes du jour » card on the Suivi financier, the catalogue block `ExternalSaleFields`. Server additions the screens needed: the catalogue search, `GET /api/standalone-sales`, the link routes of a counter sale, `access` and `invoiceReady` on the visit payload, four fields on the reception's planning events (§4.3, `reception-role-checkin-only.md`). Counts: 59 Vitest tests in 13 new files (the eight suites of §7, the counter, its card, the catalogue block, « Client absent », the break-ui pass) beside the three arrival suites ported onto the visit routes; 17 server tests in 6 files (the old route's three suites removed). E2E: `planning/outside-visit.spec.js` (2 tests), `finance/standalone-sale.spec.js` and `settings/suggested-articles.spec.js` (1 test each) at 1280 and 390 px, 8 runs green inside the whole suite; the Options & ressources tab count of `mobile/page-tabs.spec.js` goes from 3 to 4. Not exercised: the Qonto link (the E2E database never connects a provider: the block is asserted absent) and the manual checks of §7 that need a Qonto sandbox or a reception account, left for the shadow trial.
- 2026-11-16 — stabilisation loop t2 (books): rules 52-54 and the reading of rule 49 delivered (B2-1 to B2-4, B2-7), rule 44's reference corrected (B2-6). Server: `standaloneSale.reconcile` (transfer then rows in step after every change), `refileDocumentExcess`, `documentRowsInStep`, `refundRowsOfDocument`, `standalone_sale_obligations.lineRef`, the transfer in the journal, `invoicing.draftInvoiceability`; client: the two dialogs read `invoiceable` for the payment typed. Tests: 16 server (3 files), 4 client (2 files).
- 2026-11-16 — stabilisation loop t4 (books): rule 56 delivered (B4-1 to B4-6, owner decision for B4-1). Server: `standaloneSale.writeKept` (any row
  closed « rien »), `rowsLeaving` (reserved rows), `owedOf` without `closedObligationCents`, `internalHeldOf`, `quote` on `planOf`; REFUNDS'
  `refundRowsOfDocument` `reserved`; `standalonePaymentsModel.recordKept` rows and `keptOf`; the journal's kept legs; the VAT component's `groupVatCents`;
  the Qonto issuer's per-group solve; `invoicing` `INTERNAL_CASH` on the money held. Client: the arrival dialog renders the quote's rows while dirty.
- 2026-11-16 — stabilisation loop t5 (books): rule 57 delivered (B5-1 to B5-3). Server: `standaloneDocuments.salesOfDocument` cuts in the order of writing
  (`documentsPaidBetween` hands the allocation ids), the Qonto issuer's `booking:` cut and widened folded rounding, `invoicing.requestOf` names the
  booking group. Tests: 10 server (3 files).
- **Delivery (Q9 B).** There is no separate « PR D ». The work lands in refonte PR C, in its external-sale part,
  after PR B. Order: PR B → PR C (external sale + this spec). Consequences to handle in that PR, not before:
  1. _(done 2026-11-12, commit C0)_ `pricing-components.md` PR C row and §8/ordering text gain « mini SAS of an outside visit
     (`outside-booking-sas.md`), generic `SuggestedArticlesStep`, standalone payment link » and the size estimate is
     revised; rule 53 and the API row `POST /api/standalone-sales` (`paymentLink?`) point at rules 39-41 here.
  2. The `payment_links` standalone target (§5) is one migration shared with the counter dialog's link.
  3. Cutting the external sale out of PR C (the refonte's escape hatch) would cut this spec with it; say so in the
     PR description.
- Specs to amend in the implementing PR: `resource-booking-pricing-and-invoicing.md` rules 21, 28, 35, 44 and §8
  (reste and money on a document for new bookings), `pricing-components.md` §8 and the PR C row (the session line of
  an outside visit is a document line; `resource_bookings` stays the slot), `reception-role-checkin-only.md`
  (reception on the mini SAS), `payment-link-lifecycle.md` (a link may bill a standalone document), `email-automation.md`
  or the registry's list of templates (`visit_payment_request`, manual).
