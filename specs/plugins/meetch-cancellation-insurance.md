# Meetch cancellation insurance — priced at Meetch's premium, subscribed once the payment is reconciled

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/meetch-cancellation-insurance` _(Claude-managed)_ |
| **Created** | 2026-12-18 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

The core already sells a cancellation insurance as a flagged option
([cancellation-insurance.md](../payments/cancellation-insurance.md)): a dedicated « Oui / Non » block in the
website funnel, an option tile on the reservation fiche, and the visitor's answer travelling to the fiche as an
ordinary option line (rule 20 there). The insurance is offered only while a live plugin prices it through the
quote post-processor ([plugins-phase-3b-neat.md](plugins-phase-3b-neat.md) rules 1–6, decision P13).

The only such plugin, `neat`, was uninstalled from production on 2026-12-04: Neat stopped answering. The
operator chose **Meetch, « Premium » formula** as the insurer. Meetch publishes a REST API
(<https://docs.meetch.io>, OpenAPI at `https://docs.meetch.io/openapi.yaml`, read on 2026-12-18), which is the
**only** source this spec relies on. No Meetch account exists yet: no API key, no product identifier, no rate,
no production host. Everything below is therefore built against the documentation and a local stand-in of the
API; the plugin stays inert until credentials are entered (rule 3).

What the documentation states and this spec uses:

- Base URL per universe; the travel pre-production host is `https://api.preprod.travel.meetch.io/v1`. **No
  production host is documented.**
- `Authorization: Bearer <api-key>`.
- `GET /products` lists the account's products; `GET /products/{id}/pricing/compute?amount=` returns
  `{ price, taxes }` for an insured amount (caching advised).
- `POST /subscriptions` creates a policy (required: `buyer_email`, `buyer_firstname`, `buyer_lastname`,
  `items`, `order_amount`, `order_date`, `order_reference`); a duplicate `order_reference` is refused.
  `PUT /subscriptions/{reference}` changes items or buyer contact; `DELETE /subscriptions/{reference}` cancels
  « only in case of error ».
- After the subscription Meetch e-mails the buyer the certificate and the claim form; claims are filed by the
  guest with Meetch.
- The sales flow must ask a compulsory YES/NO question just before payment (already rule 23 of the core spec)
  and link to the terms Meetch provides with the account.

## 2. Goal

A guest can take the Meetch Premium cancellation insurance on the website or have it added on the reservation
fiche; the guest pays exactly Meetch's premium, the operator sees the commission it earns him, and the policy
is subscribed at Meetch without any manual step once the guest's payment is received and reconciled with the bank (§3.6).

## 3. Functional rules

### 3.1 Connection and settings (Paramètres › Intégrations › Meetch)

1. **A new plugin `meetch`**, independent of `neat`. It declares the quote post-processor, so its being live is
   what offers the insurance (core rule 16 amendment). It stores everything in its own plugin settings and
   tables.

   > **Sans test** — structural: the plugin's registration is exercised by the route census and the plugin removal matrix.
2. **Settings**, all written through the plugin's own card (the generic plugin-settings endpoint refuses them):

   | Key | Meaning | Validation |
   |---|---|---|
   | `environment` | `preprod` (default) or `production` | enum |
   | `apiKey` | Meetch API key, encrypted at rest, never returned (the card shows « enregistrée ») | non-empty string ≤ 256 |
   | `productionApiBase` | production base URL, as given by Meetch | `https://…`, no trailing slash stored; required to select `production` |
   | `productId` / `productLabel` | the product sold, picked from `GET /products` | must be in the list just fetched |
   | `meetchRatePercent` / `meetchRateCheckedAt` | Meetch's rate, **measured** (rule 5), not typed | read-only |
   | `commissionPercent` | Meetch's commission, % of the premium excluding tax; booked by rule 39 | number, 0 to 100, at most 2 decimals; a French comma is normalised to a dot by the server; optional |
   | `meetchRateTaxes` | taxes of the premium measured with the rate (rule 5) | read-only |
   | `documentsUrl` | link to the information notice / IPID given by Meetch | `https://…`; required for the insurance to be offered on the website |

   The pre-production base is the documented constant; an environment variable `MEETCH_API_BASE` overrides both
   bases (local stand-in, tests).
3. **Inert until configured.** Pricing is active only with `apiKey`, `productId` and a measured rate. Until then: `isReady()` is false, no call leaves the server, nothing is subscribed, and the
   plugin card says « identifiants manquants » (setup status). The insurance option then behaves as it does
   today with an unready processor (static tariff of Réglages › Options, hidden while that tariff is 0).
   Pricing and the offer need the notice link; **subscribing policies already sold needs only the
   connection** (key, product, a resolvable base): a missing link never stops the pass.
4. **« Tester la connexion »** calls `GET /products` with the typed (or stored) key and environment and lists
   the products (title, insurer, policy number). 401/403 → « Clé refusée par Meetch. » (answered `422`, never `401`: the app logs the operator out on a `401` of its own API); timeout or network →
   « Meetch ne répond pas. » (`502`). Deleted products (`deleted: true`) are not listed. A typed address passes the
   same `https://` validation as on save (`422`), and **the stored key serves only the address it was saved for**:
   a typed address (or environment) that resolves elsewhere needs a typed key (`422` « Clé API requise pour cette
   adresse. »). Sending a typed key, environment or address to this route is a credential action, refused to a
   support session like `PUT /meetch/settings`.
5. **The rate is measured, never typed.** When a product is selected (and on every « Tester la connexion »
   while one is selected), the server calls `pricing/compute` for a reference amount of 1 000 € and stores
   `meetchRatePercent = price / 10` (2 decimals) with the date and the `taxes` of the same answer (`meetchRateTaxes`). It is the figure the card displays; the amount
   actually billed always comes from `pricing/compute` on the real insured amount (rule 8), so a banded grid is
   priced right even though one rate is displayed.
6. **The card shows what the guest pays and what comes back**, computed by the server and returned by
   `GET /api/meetch/settings`: `meetchRatePercent` and a worked example for 1 000 € (`billed`, `commission`, rule 32;
   `commission` is null while no `commissionPercent` or no measured taxes).
7. **Switching environment** keeps both environments' subscriptions apart (rule 13): a pre-production policy
   never counts as cover in production. A save that changes the environment, the key or the production address
   clears the product and its measured rate (`productId`, `productLabel`, `meetchRatePercent`,
   `meetchRateCheckedAt`): the plugin is not ready until a product is picked again.

### 3.2 Guest price

8. **Insured amount**: the whole booking, rule 31. It is what is sent to Meetch as `order_amount`.
9. **Guest price** = Meetch's `pricing/compute` `price` for the insured amount (rule 32), to the cent. An insured
   amount of 0 gives 0 without any call.
10. **Resolution** follows the Neat ladder unchanged: previews (`priceLive`) read `meetch_price_cache`
    (fresh for 24 h, keyed by environment, product and insured amount in cents) → live call (5 s budget) →
    stale cache → the measured rate (rule 5; the contract's rate is flat). Saves (`priceSync`) read the cache, then the measured rate, without any
    call: the guest's line never stays behind the premium the pass declares. An outage
    (timeout, network, 429, 5xx) opens a 60 s breaker; a 4xx on one amount does not.
11. **The sold line follows the stay until the arrival day, payment or not** (rule 33), while the cache prices it; core rule 8's freeze at the
    first payment remains Neat's.
12. **Before the dates are picked**, the public block reads « 5,5 % du montant du séjour » (Meetch's
    percentage) instead of « Tarif calculé pour vos dates de séjour », and carries a link « Notice
    d'information » to `documentsUrl`. Both come from an optional `offer()` on the processor (§4.1). With no
    `documentsUrl` the plugin is not ready for the website: `offer()` returns `null` and `isReady()` false.

### 3.3 Subscription

13. **One job per (reservation, environment)** in `meetch_subscriptions`, statuses `pending`, `active`,
    `failed`, `cancelled`. A pass runs every 5 minutes and right after `reservation.created`,
    `reservation.updated` and `reservation.paid`; one pass at a time.
14. **A stay qualifies** when all hold: it is a **direct-channel** reservation (`platformNameFormat.isDirectChannel`:
    a platform stay is never subscribed), not a devis, not cancelled, it carries the insurance line (an
    **« offert » line at 0 € is still subscribed**, the operator pays the premium; a line priced 0 € WITHOUT « offert »,
    left by a pricing fallback — Meetch down, cold cache — is not a sale and is not subscribed), its arrival is in the future, and its **money is in hand** (rule 38).
15. **The subscription sent** (`POST /subscriptions`):

    | Meetch field | Value |
    |---|---|
    | `product_id` | `productId` |
    | `order_reference` | the reservation number |
    | `order_date` | when the insurance line was sold (reservation creation), ISO 8601 with offset |
    | `currency` | `EUR` |
    | `preferred_locale` | `fr_FR`, or `en_US` for an English-speaking client |
    | `order_amount` | insured amount (rule 31) at subscription time |
    | `insurance_amount` | Meetch's premium for that amount (`pricing/compute`, live — never the cache) |
    | `buyer_firstname`, `buyer_lastname`, `buyer_email` | the client's (required) |
    | `buyer_phone`, `buyer_address`, `buyer_zipcode`, `buyer_city` | the client's when known (the client has no country: `buyer_country` is not sent) |
    | `items[0]` | `number` = reservation number, `label` and `event_name` = property name, `price` = insured amount, `insurance_amount` = premium, `event_date_start` / `event_date_end` = arrival / departure, `event_country` = `FR`, `holder_name` = client name, `holder_email` = the client's, `additional_data.insured_count` = travellers (rule 35), `quantity` = 1 |

    `insurance_amount` is Meetch's premium, which is also what the buyer pays (rule 32); Meetch validates it against
    its grid (error 10200).
16. **Outcome.** 200 → `active`, with Meetch's `reference`, the premium and the billed amount stored. A missing
    client e-mail or name → `failed` with kind `data` (« E-mail du client manquant. ») without any call. A
    duplicate `order_reference` → the job looks the subscription up (`GET /subscriptions?order_reference=`) and
    adopts it (looked up with `status=active,waiting_payment`): a retry never creates a second policy; a lookup that
    fails or finds nothing leaves the create call's own error (message and kind). Timeout, network, 429, 5xx → `failed` kind `transient`,
    retried with the Neat back-off (5 min, 30 min, 2 h, then every 6 h); other 4xx → kind `refused`, no
    automatic retry (« Réessayer maintenant » runs it again), Meetch's message kept. **On the fiche a failure reads in
    French**: « Refus de Meetch : <Meetch's message> » for a refusal, « Meetch ne répond pas. Nouvelle tentative
    automatique. » for a transient one, the data message as it is (`failureMessage`). A `data` failure is retried on
    the same ladder (no call is made; the operator may have fixed the client). A failed job whose stay no longer qualifies is abandoned.
17. **Failure is told once**: a push on the plugin's channel « Souscriptions Meetch » at the first failure of a
    job, not at each retry.
18. **Dates changed on an active subscription** → `PUT /subscriptions/{reference}` with the full item and its
    new `event_date_start` / `event_date_end`. Failure → the fiche shows « Dates non transmises à Meetch » with
    « Réessayer maintenant ».
19. **Insured amount changed on an active subscription** → sent, rule 33.
20. **Stay cancelled** → the policy stays active and the amount left to refund can be declared (rule 34).
    **Insurance line removed while `active`** → the fiche warns « Ligne retirée, police Meetch toujours active ».
21. **« Annuler chez Meetch »** is a confirmed manual act (`DELETE /subscriptions/{reference}`), for a booking
    error or a full refund by the operator; → `cancelled`. Disabled on a locked fiche, like « Réessayer
    maintenant »: server side, a stay whose arrival is today or past answers `409`.

### 3.4 Reservation fiche and website

22. **The fiche's insurance tile** is the core's; under it the plugin draws its status: a badge (« Meetch :
    souscrite » / « en attente » / « en échec » / « annulée »), the line « Prime Meetch 55,00 € · 5,5 % du
    séjour », Meetch's reference when active, and the actions of rules 16, 18, 21.
    The block exists for **direct-channel stays only** (rule 14). A direct stay that carries the line but has no
    job yet (connection configured, stay not started) shows `pending` with « Souscription après paiement et
    rapprochement. », or « Paiement reçu, souscription après rapprochement. » (rule 38); a line priced 0 € without « offert » shows « Assurance à 0 € : non souscrite » (warning `zero_amount`,
    status `not_subscribed`).
23. **Taken on the website = selected on the fiche.** Already guaranteed by core rule 20 (the answer « Oui »
    is an option line of the booking request); this spec adds the test that proves it with the Meetch processor
    live, and nothing else.
24. **Website funnel**: unchanged except rule 12 (percentage label, notice link, opened in a new tab,
    `rel="noopener"`), in French and English.

26. **Insured amount after discounts** *(2026-12-26, loop dec3 insurance-1)*: what is insured is what the guest really pays after every discount and promo
    code, the insurance line excluded. Since §3.6 the base is the whole booking (`quote.cancellationInsuredBookingAmount`, rule 31) for Meetch; Neat keeps
    the accommodation (`quote.cancellationInsuredAmount`). `billedAmount` is the guest's net line.
27. **Paid but started** *(2026-12-26, insurance-3)*: a direct stay whose insurance line was paid (money engaged) but that has no job once its arrival day is
    reached — the pass never subscribes a started stay (rule 14), a `failed` job is dropped — shows status `not_subscribed` with the warning
    `paid_not_subscribed`, « Assurance payée, non souscrite. », so the operator refunds the line. Only a line sold while Meetch was live counts (its `soldAt`, else the stay's creation, no earlier than the first trace of Meetch in the plugin's own tables: first job or earliest cached premium): a stay insured under Neat or before Meetch was connected raises no alarm. Limit: no connection date is stored and a refreshed premium moves its cache date forward, so a stay sold between the real connection and that first trace is not flagged.
28. **No insurance offered from the arrival day** *(2026-12-26, insurance-3)*: the public quote answers `cancellationInsurance: null` when the stay starts today
    or earlier, since no policy can be bought for it; a quote or a booking request of that day drops the line itself (core rule 31).
29. **A refund of the insurance line leaves the policy active** *(2026-12-26, insurance-6, accepted)*: refunding the line has no link with « Annuler chez
    Meetch » (rule 21, a manual act); the operator cancels the policy himself when the refund is meant to end the cover.
    > **Sans test** — accepted behaviour: the absence of a link between a refund and the policy is not a rule a test can assert.
30. **The line's split** *(2026-12-26, insurance-8; specs/payments/cancellation-insurance.md rule 36)*: the processor's answer carries the premium
    (`cancellationInsurancePremium`) equal to the price and a margin VAT rate of 0: the whole line is Meetch's premium, exempt, nothing is taxed
    as a margin (rule 32). The « TVA de la marge » setting is removed.

### 3.6 Amendment — alignment with the distribution contract (Approved 2026-12-29)

> **Status of this section: Approved** (operator's choices of 2026-12-29 on the mock-up). Where it replaces a rule above, it wins. Source: the
> distribution contract received on 2026-12-29 (product « Meetch 5,5 », insurer CMAM), its financial appendix, and
> <https://docs.meetch.io/openapi.yaml> re-read the same day. The general terms / notice were **not** attached.

31. **Insured amount = the whole booking** (replaces rule 8 and the base of rule 26). The contract sets the premium at 5.5 % of the
    « montant TTC du dossier de réservation »: accommodation, options and resources, net of every discount, the insurance line excluded. The
    tourist tax (operator's choice A) and the refundable deposit are left out. The guest line, `items[0].price` and the premium share this one base.
    The `percent_of_stay` base of a static, processor-less option does not move.
32. **Commission, not a mark-up** (replaces rules 2, 6 and 9 for the margin). The contract pays the distributor 30 % of the premium
    excluding tax. The guest pays exactly Meetch's premium: `marginPoints` and `marginVatRate` leave the settings and the card. A new setting
    `commissionPercent` (0 to 100, 2 decimals, optional) only feeds the read-out: `commission = (price - taxes) x commissionPercent / 100`, both
    figures from `pricing/compute`. For 1 000 EUR: 55.00 paid by the guest, about 15.14 of commission at 30 % and a 9 % insurance tax.
    With no margin, `insurance_amount` is what the buyer paid, as the API defines it (closes Q2). A split already stored on a line is never re-cut.
33. **A changed amount is sent** (replaces rule 19, closes Q3). The contract requires modifications to be declared and the API documents
    `PUT /subscriptions/{reference}` for it. While the stay has not started, an active policy whose insured amount differs from the one sent gets a
    `PUT` with the full item (new `price`, new `insurance_amount` from a live `pricing/compute`), on the same pass and back-off as the dates.
    **The guest's line follows** (operator's choice B; amends core rule 8 for a processor that asks for it, Neat keeps its freeze): until the arrival day it is
    repriced with its split even after a payment, the difference going to what the guest still owes; when it falls below what was paid, the
    fiche shows the amount to refund and the operator refunds it through the ordinary refund dialog. Nothing is refunded automatically.
    Only a line sold at the premium (split without margin) follows once paid; one sold with a margin, or before the split, keeps what was agreed.
    A policy adopted after a lost answer (rule 16) is sent the full item at the next pass.
34. **A cancelled stay is declared** (replaces « nothing is sent » in rule 20). The policy stays active. The amount left to refund = what the guest
    paid for the insured base less what was refunded to him, sent with `cancellation_date` to `PUT /subscriptions/{reference}/refundable-amount`,
    and proposed again when a later refund changes it (Meetch keeps the latest). **Never automatic** (operator's choice C): the fiche of the cancelled stay shows
    the amount and « Transmettre à Meetch », sent after a click; the server recomputes the amount, it never trusts the client's.
35. **Declared persons.** The contract asks for the insured's name and address and the number and names of the insured. The item carries the booker as
    `holder_name` / `holder_email` and the number of travellers in `additional_data.insured_count`; `quantity` stays 1 (it would multiply the price).
    A missing postal address does not block the policy: the fiche warns « Adresse du client manquante ». Other travellers' names are not collected
    unless Meetch asks for them.
36. **Notice handed over the day of the subscription.** The plugin declares an e-mail token « Notice assurance annulation » (`ctx.emailContext`),
    filled with `documentsUrl` only for a direct stay carrying the insurance line, so the confirmation gives the notice to a guest who booked by phone too.
37. **No « Premium » wording.** The product without supporting documents is reserved to Gites de France (operator, 2026-12-29). The card and the
    manifest name the selected product as Meetch returns it; no text promises a refund without justification.

38. **Subscribed only once the money is in hand** *(operator, 2026-12-29; replaces « engaged » of rule 14 and « first payment » wherever the
    subscription timing is meant)*. Purpose: the operator never owes Meetch a premium for a guest who has not paid.
    - A stay qualifies when its receipts really in hand, less the refunds, add up to at least the guest's insurance line (an « offert » line, 0 €,
      still needs a receipt). In hand: a card, payment link, cheque or transfer once **reconciled** with its bank credit (ledger state `done`;
      `awaited` and `gap` do not count; the reading is the online-payment plugin's `ledgerBankStates`, the one the fiche's ledger shows); cash,
      caisse interne, chèques-vacances, « autre » and prepaid instruments as soon as received, since they never reach the bank and the ledger
      treats them as collected (`server/src/domains/payments/utils/moneyInHand.js`, core module `moneyInHand`).
    - **The insurance line itself is paid.** While the plan still has a payment to come, the money in hand is enough. Once the plan is fully paid, the
      line must be covered by what its receipts captured on it, or nothing may be left unpaid at arrival and every receipt must be in hand: a line
      added to a stay already paid waits for its own payment. A line given back to the guest is never subscribed.
    - A bank gap that is only a date to correct (credit matched to the cent, in another month) counts as reconciled; an amount gap does not.
    - Without the bank reading (online payment not installed or not connected, or a receipt dated before the reconciliation start date), a bank
      method never qualifies.
    - The 5-minute pass picks a stay up once reconciled. A reconciliation undone before the subscription drops the pending job; undone after, the
      policy stays active and nothing is sent.
    - An increased premium is `PUT` only when the money in hand covers it and the guest's line carries it (5 cents of rounding apart; an offered line
      is the operator's gift), else the fiche says « l'assurance facturée au client ne couvre pas la nouvelle prime »; meanwhile the dates still go, with the amount Meetch holds, and the
      fiche says why.
    - Fiche: paid but not reconciled « Paiement reçu, souscription après rapprochement. »; unpaid « Souscription après paiement et
      rapprochement. ».
    - Arrival within 2 days with the insurance paid but not reconciled: one push « Souscriptions Meetch », once per stay
      (`meetch_reminders`). The `paid_not_subscribed` warning from the arrival day stays.
    - « Réessayer maintenant » never bypasses this.
39. **The commission is booked** *(operator, 2026-12-29; replaces « read-out only » of rule 32)*. A production policy earns
    `(premium - its taxes) x commissionPercent / 100`, to the cent, both figures from the live `pricing/compute` it was declared with.
    - **Entry.** Its own balanced entry in the sales journal: debit the account of the premiums owed to the insurer (plan role `insurancePremiumAccount`,
      `46720000`), credit the new plan role `insuranceCommissionAccount` (« Commissions d'assurance », default `70820000`, editable), no VAT (insurance
      intermediation, art. 261 C 2° CGI). It books the same whether Meetch deducts the commission from its invoice or pays it apart: in the
      first case the invoice is settled for less, in the second the transfer received closes the account.
    - **Date.** The day the policy is subscribed. A premium that changes, or a policy cancelled at Meetch, writes one more entry for the difference (sides
      swapped when it goes down), dated the day it is seen: nothing already exported moves. A cancelled *stay* changes nothing, its policy stays active.
    - **Rate.** The rate of a policy is the one in force at its first entry; a new rate applies to later policies. Without a rate, or when Meetch
      states no tax, nothing is booked until both are known: each pass asks the missing tax again until the stay ends, keeps it when the premium is
      still the one declared, and logs it otherwise. A rate of 0 books nothing and fixes no rate.
    - Pre-production books nothing. An « offert » line earns the commission too. Deleting the stay keeps its entries.
    - It is revenue in the synthesis (0 % row), never a collection, and carries the reference `COMA<id>-<YYMM>` in the sales connector.
    - Deactivating or uninstalling the plugin takes its entries out of the export; the uninstall dialog says so. After an
      uninstall that erases the data, a policy still to come is found again at Meetch and booked again at that day's date.
    - A policy cancelled at Meetch after its stay was deleted here is not reversed: cancel the policy first.
    - Out of scope: Meetch's invoice and its payment, booked by the accountant. The Suivi financier shows the commissions (`specs/accounting/finance-insurance-commission.md`).

**Architecture of the amendment** (one new route: `POST /api/meetch/reservations/:id/refundable-amount`, no body, answers `{ meetch: block }`; 409 when the stay is not cancelled or the policy not active, 502 when Meetch refuses)

| File | T/C | Responsibility |
|---|---|---|
| `server/src/domains/pricing/utils/pricing/compose.js` | T | Exposes the insured booking amount (rule 31) |
| `server/src/domains/catalogue/utils/quotePostProcessors.js` | T | Hands that amount to the processor; caption « du séjour » |
| `server/src/plugins/meetch/pricing.js`, `server/src/plugins/meetch/settingsStore.js`, `server/src/plugins/meetch/controller.js` | T | Margin removed, commission read-out |
| `server/src/plugins/meetch/subscriptionPayload.js`, `server/src/plugins/meetch/subscriptionRunner.js` | T | Rules 31, 33, 34, 35 |
| `server/src/plugins/meetch/client.js`, `server/src/plugins/meetch/subscriptionsModel.js`, `server/src/plugins/meetch/migrations.js` | T | `sendRefundableAmount`; last refundable amount sent, stored on the job |
| `server/src/plugins/meetch/index.js`, `server/src/plugins/meetch/manifest.json`, `server/src/plugins/meetch/routes.js` | T | E-mail token; description without « Premium »; new route |
| `server/src/plugins/meetch/emailContext.js`, `server/src/plugins/meetch/refundable.js`, `server/src/plugins/meetch/funding.js` | C | Rules 36, 34 and 38 |
| `server/src/plugins/meetch/commissions.js` | C | Rule 39: the commission movements and their journal entries |
| `server/src/plugins/accounting-export/controller.js`, `server/src/plugins/accounting-export/accountPlan.js`, `server/src/plugins/accounting-export/salesOfMonth.js` | T | Rule 39: the entry in the journal's stream, the plan role |
| `server/src/domains/finance/utils/accounting/journalLines.js`, `server/src/domains/finance/utils/accounting/exporters/csvJournal.js`, `server/src/domains/finance/utils/accounting/exporters/salesJson.js` | T | Rule 39: its two lines, label and card |
| `server/src/plugins/online-payment/reconciliation/salesExport.js` | T | Rule 39: its reference in the sales connector |
| `client/src/plugins/accounting-export/AccountingPage.jsx`, `client/src/plugins/accounting-export/accountGroups.js` | T | Rule 39: the card's name and caption, the account field |
| `server/src/domains/payments/utils/moneyInHand.js` | C | Rule 38: the money of a stay really held, core module `moneyInHand` |
| `server/src/domains/payments/utils/pluginLedgerTranches.js` | T | The bank reading, shared with the ledger |
| `server/src/domains/pricing/utils/pricing/articles/index.js`, `server/src/domains/pricing/utils/pricing/steps/extras.js` | T | Rule 33: a followed line is priced anew |
| `server/src/domains/reservations/models/catalogueStayReadsModel.js`, `server/src/domains/catalogue/ports/reservations.js`, `server/src/db/bootstrap.js` | T | A stored reservation, as opposed to a devis |
| `server/src/plugins/sdk/index.js` | T | Core modules `moneyInHand`, `refundRegister` |
| `client/src/pages/reservation/buildFicheSections.jsx`, `client/src/services/pluginsApi.js` | T | Actions of a closed fiche; the new call |
| `client/src/plugins/meetch/SettingsMeetchSection.jsx`, `client/src/plugins/meetch/MeetchInsuranceStatus.jsx` | T | §6 of the mock-up |

To check while implementing: `neat` reads the same snapshot and must keep its accommodation base.

**Data impact:** the plugin was neither installed nor configured in production on 2026-12-29: no subscription, no stored split.

**UI:** `docs/specs/2026-12-29-meetch-contract-alignment.html`; on `xs` the fields and actions stack full width, as today.

**E-mail variables:** `cancellationInsuranceNoticeUrl` (« Notice assurance annulation »), flag `hasCancellationInsuranceNotice`.

**Tests:** `meetch-money-in-hand`, `meetch-line-paid`, `meetch-following-line`, `meetch-amount-update`, `meetch-refundable-amount`, `meetch-declared-persons-notice`, `meetch-commission` (`.unit.test.js`) under `server/src/plugins/meetch/tests/`; the two client suites updated for the margin's removal; Neat's price unchanged.

**Resolved (2026-12-29, operator):** A — tourist tax out of the insured amount. B — the guest's line follows the stay after a payment. C — the amount
left to refund is sent after confirmation on the fiche.

**Waiting for Meetch:** general terms and notice, exact scope of the « dossier TTC », commission deducted from the invoice or paid apart, names of every
traveller or not, key, product and production address. **Out of scope until then:** the wording of the site's terms of sale.

### 3.5 Removal

25. **Uninstalling warns before erasing**: active subscriptions stay in force at Meetch; the connection, the
    pending or failed jobs and the price cache are erased.

    > **Sans test** — the warning and the purge are exercised by the plugin removal matrix (`removalSeed.js`).

**Edge cases:**

- Key valid but no product on the account → the card says « Aucun produit sur ce compte Meetch. » and pricing
  stays inactive.
- Margin 0 → allowed: the guest pays Meetch's premium; total = Meetch's rate.
- `pricing/compute` answers a non-number or a negative → treated as a refusal (no cache write, the measured rate prices the line).
- Product removed at Meetch (60101) → pricing falls back; the card shows the error at the next test.
- Reservation engaged before the plugin was configured → picked up by the next pass if its arrival is still
  ahead.
- Environment switched with jobs pending → the pending jobs of the other environment are left as they are and
  never run.
- `neat` and `meetch` both live → the core uses the first LIVE processor in registration order (`neat`); Meetch
  keeps its card, routes and job, and the card warns « Un autre plugin d'assurance est actif. »
  (`otherInsurancePlugin` = another plugin with a processor is live right now). A `neat` registered but not
  installed never blocks Meetch: every bundled plugin registers, so the SDK no longer refuses a second declaration.

---

## 4. Architecture

Fat backend: every amount, percentage and label is computed by the plugin's server side.

`docs/architecture/model.mjs` is updated: the new files join a `meetch` plugin component.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin | `server/src/plugins/meetch/manifest.json` | C | Identity, surfaces, changelog |
| plugin | `server/src/plugins/meetch/index.js` | C | `register`: migrations, settings, setup status, post-processor, push channel, mount, fiche block, job, events, data purge |
| plugin | `server/src/plugins/meetch/settingsStore.js` | C | Declared keys, `config()`, `upsert()` |
| plugin | `server/src/plugins/meetch/migrations.js` | C | `meetch_subscriptions`, `meetch_price_cache` |
| plugin | `server/src/plugins/meetch/client.js` | C | HTTP client: bearer auth, base per environment, 5 s timeout, `listProducts`, `computePricing`, `createSubscription`, `findByOrderReference`, `updateSubscription`, `cancelSubscription`; errors carry `status` and Meetch's code |
| plugin | `server/src/plugins/meetch/pricing.js` | C | `commissionExample`, cache ladder, breaker, the processor (`isReady`, `priceSync`, `priceLive`, `offer`) |
| plugin | `server/src/plugins/meetch/subscriptionPayload.js` | C | Pure: reservation + client → Meetch subscription body; data refusals |
| plugin | `server/src/plugins/meetch/subscriptionRunner.js` | C | Scan, qualify, subscribe, adopt, back-off, date update |
| plugin | `server/src/plugins/meetch/subscriptionsModel.js` | C | SQL of the two tables; reads of core data through the published read views |
| plugin | `server/src/plugins/meetch/controller.js` | C | Settings, test connection, product selection, fiche block, retry, cancel |
| plugin | `server/src/plugins/meetch/routes.js` | C | Thin router under `/api/meetch` |
| `utils/` | `server/src/domains/catalogue/utils/quotePostProcessors.js` | T | Optional `offer()` of the processor → `insuranceOffer()` (`{ percent, documentsUrl }` or null), guarded like the other calls |
| plugin | `server/src/plugins/website-booking/publicProjections.js` | T | `toPublicCancellationInsurance`: percentage label and `documentsUrl` from the offer |
| plugin | `server/src/plugins/website-booking/controllers/publicCatalogController.js` | T | Passes the offer to the projection |
| plugin | `server/src/plugins/website-booking/controllers/publicQuoteController.js` | T | Same |
| `utils/` | `server/src/domains/settings/utils/pluginCatalogue.js` | T | Declares `meetch` in the catalogue, its Intégrations tab and display name |
| `utils/` | `server/src/domains/settings/utils/supportSessionPolicy.js` | T | `PUT /meetch/settings` carrying the key, the environment or the production base is a credential write (support session refused), and so does `POST /meetch/test-connection` carrying one of them |
| plugin | `server/src/plugins/index.js` | T | Loads the module |
| plugin | `server/src/plugins/sdk/coreModules.json`, `server/src/plugins/sdk/coreModuleHistory.json` | T | `quotePostProcessors.insuranceOffer` joins the core-module contract (read by website-booking), recorded under `next` |

The « Notice d'information » label is not a server label: it lives in the WordPress i18n table (§4.3), like the other
static strings of the insurance block, so `server/src/domains/catalogue/utils/publicLabels.js` is untouched.

No new dependency (Node's `fetch`). No change to `server/src/schema.sql`.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin | `client/src/plugins/meetch/index.js` | C | Contributes `settings.integrations` (tab « Meetch ») and `reservation.optionLine` |
| plugin | `client/src/plugins/meetch/SettingsMeetchSection.jsx` | C | The settings card of §6.1 |
| plugin | `client/src/plugins/meetch/MeetchInsuranceStatus.jsx` | C | The status under the fiche's insurance line (§6.2) |
| plugin | `client/src/plugins/index.js` | T | Registers the module |
| constants | `client/src/constants/plugins.js` | T | The plugin id |
| service | `client/src/services/pluginsApi.js` | T | `getMeetchSettings`, `updateMeetchSettings`, `testMeetchConnection`, `selectMeetchProduct`, `retryMeetchSubscription`, `cancelMeetchSubscription` (the plugin SDK `api` object merges this service) |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `StatusBadge`, `useAppDialogs`, `useToast`, `formatCurrency`, `api` (plugin SDK), the settings field components `SettingsNeatSection` uses | Same building blocks as the Neat card. |
| **Created (new generic)** | — | |
| **Specific (kept feature-local)** | `SettingsMeetchSection`, `MeetchInsuranceStatus` | Plugin surfaces; nothing another page would reuse. |

### 4.3 WordPress plugin (`integrations/wordpress/guestflow-booking/`)

| File | T/C | Responsibility |
|---|---|---|
| `integrations/wordpress/guestflow-booking/blocks/booking/view.js` | T | Renders the « Notice d'information » link when `cancellationInsurance.documentsUrl` is present |
| `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php` | T | The link label in the i18n table |
| `integrations/wordpress/guestflow-booking/languages/guestflow-booking-en_GB.po` | T | English label, `.mo` rebuilt |
| `integrations/wordpress/guestflow-booking/assets/style.css` | T | One rule for the link |

### 4.4 API contract

Admin, session auth, admin role (deny-by-default guard).

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| GET | `/api/meetch/settings` | — | `{ environment, hasApiKey, productionApiBase, productId, productLabel, meetchRatePercent, meetchRateCheckedAt, commissionPercent, example: { accommodation, billed, commission }, documentsUrl, ready, otherInsurancePlugin, counters }` | never the key |
| PUT | `/api/meetch/settings` | `{ environment?, apiKey?, productionApiBase?, commissionPercent?, documentsUrl? }` | same as GET | 422 `VALIDATION_FAILED` with `field` |
| POST | `/api/meetch/test-connection` | `{ apiKey?, environment?, productionApiBase? }` | `{ ok, products: [{ id, title, insurer, policyNumber }], message? }` | typed values win over stored ones; refreshes the rate when a product is selected; `422` key refused, `502` no answer |
| PUT | `/api/meetch/product` | `{ productId }` | same as GET settings | measures the rate (rule 5); 422 when unknown |
| POST | `/api/meetch/reservations/:id/retry` | — | `{ meetch: block }` | 409 on a locked fiche |
| POST | `/api/meetch/reservations/:id/cancel` | — | `{ meetch: block }` | 409 on a locked fiche or when not `active` |
| POST | `/api/meetch/reservations/:id/refundable-amount` | — | `{ meetch: block }` | rule 34; 409 when not cancelled or not `active`, 502 when Meetch refuses; allowed on a locked fiche |

Public API: `cancellationInsurance` (options and quote) gains `documentsUrl` (string or null) and, with an
offer, `priceType: "percent_of_stay"`, `percent` and the percentage `priceLabel`.

Fiche block `pluginBlocks.meetch`: `{ status, reference, premiumAmount, billedAmount,
totalPercent, insuredAmount, currentInsuredAmount, lastError, caption, warning, addressWarning, refundableAmount?, refundableSentAmount? }` (`status` ∈ `pending`, `active`, `failed`,
`cancelled`, `not_subscribed`; `warning` ∈ `line_removed_active`, `amount_changed`, `amount_not_sent`, `amount_waiting_payment`, `amount_line_behind`, `dates_not_sent`, `zero_amount`, `paid_not_subscribed`, null;
`caption` is the server's text of a pending stay without a job), or null for a platform stay, or when the stay carries no
insurance line and no job (or the connection is not configured).

---

## 5. Data model

Plugin tables, created by the plugin's migration at install (`CREATE TABLE IF NOT EXISTS`), dropped by its
purge. No core table changes; nothing to backfill.

```sql
CREATE TABLE meetch_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  environment TEXT NOT NULL CHECK (environment IN ('preprod', 'production')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'failed', 'cancelled')),
  meetchReference TEXT,
  insuredAmount REAL, premiumAmount REAL, billedAmount REAL,
  sentStartDate TEXT, sentEndDate TEXT,
  attempts INTEGER NOT NULL DEFAULT 0, nextAttemptAt TEXT,
  lastError TEXT, errorKind TEXT, lastNotifiedAt TEXT,
  sentRefundableAmount REAL, sentRefundableAt TEXT, -- added by contract_alignment_v1
  createdAt TEXT NOT NULL DEFAULT (datetime('now')), updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (reservationId, environment)
);
CREATE TABLE meetch_price_cache (
  environment TEXT NOT NULL, productId TEXT NOT NULL, amountCents INTEGER NOT NULL,
  premium REAL NOT NULL, fetchedAt TEXT NOT NULL,
  PRIMARY KEY (environment, productId, amountCents)
);
CREATE TABLE meetch_reminders ( -- contract_alignment_v1, rule 38
  reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  environment TEXT NOT NULL, notifiedAt TEXT NOT NULL,
  PRIMARY KEY (reservationId, environment)
);
```

Rule 39 (`commissions_v1`): `meetch_subscriptions.premiumTaxes REAL`, and `meetch_commissions` (`reservationId`, `meetchReference`, `date`,
`amountCents` signed, `ratePercent`), without a foreign key so that a deleted stay never takes an entry out of the books.

The API key is a `secret` plugin setting (AES-256-GCM through the settings layer, like Neat's client secret).

**Data impact:** none on existing records.

## 6. UI / UX

Interactive mock-ups: `docs/specs/2026-12-18-meetch-cancellation-insurance.html`, then `docs/specs/2026-12-29-meetch-contract-alignment.html` (§3.6), which wins.

### 6.1 Paramètres › Intégrations › Meetch

One card, top to bottom:

1. **Connexion** — « Environnement » (Pré-production / Production), « Clé API » (password field; « enregistrée »
   once stored), « Adresse de l'API de production » (shown for Production only), button « Tester la connexion ».
2. **Formule** — the products returned by the test, as a radio list (title · insurer · policy number). Hidden
   until a connection succeeded.
3. **Prix et commission** — « Commission Meetch (% de la prime HT) », and the read-out: « **5,5 % du séjour** payés par
   le client », then « Pour 1 000 € assurés : 55,00 € payés par le client, environ 15,14 € de commission. ». Without a
   measured rate: « Taux Meetch inconnu : choisir la formule après un test de connexion. »
4. **Documents** — « Lien de la notice d'information ».

Errors sit under their field; a refused product choice (no key, key refused, Meetch down, unknown product) keeps
the operator's radio and shows the server's message in an alert under « Formule ». Saving goes through the page's `PageActionBar` Save, as for the other
integration tabs. **Mobile (`xs`)**: fields stack full width, the read-out wraps on two lines, buttons full
width; no horizontal scroll.

### 6.2 Reservation fiche

Under the insurance tile (rule 22): badge, one caption line, optional warning line in `warning.main`, then the
actions as outlined buttons, 44 px high, stacked on `xs`. « Annuler chez Meetch » asks: « Annuler la police
Meetch de <client> ? Le client ne sera plus couvert. »

### 6.3 Website

The existing block; under the description a link « Notice d'information »; before the dates « 5,5 % du montant
du séjour ». Mobile unchanged (the link wraps under the description).

### 6.4 Sticky action bar

No new page: the Meetch tab lives in the Intégrations page and uses its existing bar (Save / Cancel).

## 7. Test plan

### Server unit tests (new files under `server/src/plugins/meetch/tests/`) — 60 tests + 2 files of loop dec3 insurance

- `meetch-guest-pricing.unit.test.js` — rule 9 (amount 0), rule 32 (commission example), rule 10 (fresh cache, live, stale cache, breaker only on outage).
- `meetch-client.unit.test.js` (7) — bearer header, base per environment and `MEETCH_API_BASE`, timeout, error
  mapping.
- `meetch-subscription-payload.unit.test.js` (6) — rule 15 field by field, locale, data refusals.
- `meetch-subscription-runner.unit.test.js` (11) — rules 13–14, 16 (adoption on duplicate, back-off, abandon),
  17, 18, 19, 20.
- `meetch-controller.unit.test.js` (10) — rules 2, 4, 21, the 409 on a locked fiche, the key never returned.
- `meetch-controller-guards.unit.test.js` (5) — the connection test (https address, stored key only to its own
  address, support session), a new connection forgets the product, the comma commission.
- `meetch-subscription-runner-guards.unit.test.js` (5) — rule 3 (connection only), rule 14 (0 € line), rule 16
  (failed lookup keeps the error), rule 22 (pending and « non souscrite » blocks).
- `meetch-registry-coexistence.unit.test.js` (2) — real loader: Meetch prices next to a registered but not installed
  Neat; both live, the first wins.
- `meetch-offer-public.unit.test.js` (3) — rule 12 on the public projection and the real public quote; rule 23 at
  quote level: the amount previewed beside « Oui / Non » is the line the fiche carries (the booking request sends
  the same option line through the same engine, core rule 20).
- `tests/removalSeed.js` + the plugin removal matrix (`npm run removal:all`) — rule 25.
- Core: `server/src/tests/quote-post-processor-offer.unit.test.js` (4) — `insuranceOffer()`: passed on, absent, unready, malformed, throwing.
- `meetch-subscription-discounted-stay.unit.test.js` (3) — rule 26: declared amount, premium and guest line on the net base (50 % code), a fixed code with an option, a stay without discount unchanged.
- `meetch-insurance-paid-not-subscribed.unit.test.js` — rule 27: the `paid_not_subscribed` warning and the public offer null from the arrival day.
- `meetch-failure-message.unit.test.js` — rule 16: the French failure message of the fiche (refusal, outage, data).

### Client tests (vitest) — 23 tests

- `SettingsMeetchSection.test.jsx` (9) — read-out and example from the server payload, live preview while typing,
  field errors, production base shown only for Production.
- `MeetchInsuranceStatus.test.jsx` (10) — each status and warning, actions disabled on a locked fiche.
- `MeetchInsuranceStatus.pending.test.jsx` (2) — the pending block with its caption, the 0 € line not subscribed.
- `SettingsMeetchSection.product-failure.test.jsx` (2) — a refused product keeps the radio and shows the message;
  a connection saved with the choice still applies it.

### Manual UI verification (`npm run dev`, against a local stand-in of the Meetch API)

- Configure the card, pick the product, set the commission: the rate and the example follow.
- Website funnel: label before dates, amount after dates, notice link, « Oui » → fiche created with the line
  selected.
- Mark the stay paid, then reconcile it: badge goes « en attente » → « souscrite ». Cancel the stay: « Transmettre à Meetch ».
- **Mobile (390 px)**: the card, the fiche status and the funnel block.

**Not testable yet:** a real exchange with Meetch's pre-production (no credentials). To run before any
production use.

## 8. Out of scope

- Claims and Meetch webhooks (`claim.*`): handled between the guest, Meetch and the Meetch dashboard.
- The certificate link on the fiche (Meetch e-mails it to the guest).
- The « Multirisque » formula as a second choice for the guest: one product is sold.
- Removing the `neat` plugin from the repository.
- Accounting of the premium owed to Meetch *(amended 2026-12-26 by specs/payments/cancellation-insurance.md rule 36: the premium of the line is cut out of the
  revenue, exempt, and booked on a third-party account of the plan; the commission by rule 39; the supplier invoice itself stays out of scope)*.

## 9. Open questions

**Resolved (2026-12-18, operator's choices on the mock-up):** the site shows the total percentage before the
dates (rule 12); the insured amount is the accommodation only (rule 8); the subscription is automatic at the
first payment received (rule 14, replaced by rule 38); the margin in points (removed by §3.6). Q2 and Q3 are closed by rules 32 and 33.

- **Q1 — Production host.** Not documented; the operator types what Meetch gives him (rule 2).
- **Q4 — Multi-organisation keys**: the header name is inconsistent in the documentation (`Organization-Id` /
  `Organization`); not sent. Only matters if Meetch issues a key attached to several organisations.
- **Q5 — Eligibility** (maximum delay between booking and subscription — error 10900 —, maximum amount,
  countries): not documented; a refusal surfaces as a `refused` job with Meetch's message.
