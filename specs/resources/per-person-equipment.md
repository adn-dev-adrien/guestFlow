# Per-person equipment of an hourly resource (the bath's bathrobes)

| Field | Value |
|---|---|
| **Status** | Implemented — amendment « Personne supplémentaire » (§3.H, 2026-11-29) delivered with SDK 2.46.0; rules 1-34 |
| **Branch** | `feature/bathrobe-per-person` |
| **Created** | 2026-11-29 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for review** | [`docs/specs/2026-11-29-per-person-equipment.html`](../../docs/specs/2026-11-29-per-person-equipment.html) · amendment §3.H: [`docs/specs/2026-11-29-extra-person-line.html`](../../docs/specs/2026-11-29-extra-person-line.html) |

---

## 1. Context

The operator adds a **bathrobe** to the catalogue, dedicated to the nordic bath (an hourly resource of
the `hourly-resources` plugin).

- **Hosted guests** (logés) buy bathrobes when a bath session is entered, and settle them exactly like
  any option: collected now or left for the end of the stay.
- **Outside customers** (site page « Bain nordique », gift vouchers of the bath, bookings entered by the
  team) pay prices that already include **2 bathrobes**. From the 3rd person on, each person adds one
  bathrobe to the price.

Today, nothing makes this possible:

- The party size of a session is **informative only**. `resource_bookings.people`,
  `resource_session_orders.people` and `gift_voucher_uses.people` are stored but never passed to a
  pricing call (`publicSessionService.compose`, `useService.compose`), and `PATCH /:id/people` "moves no
  price" ([site-outside-resource-booking.md](../site/site-outside-resource-booking.md) rule 4).
- The engine refuses every **per-person** article outside a stay (`NEEDS_STAY`,
  [pricing-components.md](../pricing/pricing-components.md) rule 124): `ctx.persons` is pinned to 1 by
  `NO_STAY` in `steps/externalExtras.js`. A per-person bathrobe cannot be sold to an outside customer
  as things stand.
- A gift voucher holds **no party size** ([site-outside-resource-booking.md](../site/site-outside-resource-booking.md)
  rule 31). Its purchase, its PDF, its email and its use page know nothing of the number of people.
- A hosted session (`reservation_resources.sessions`, JSON `[{date,start,end}]`) carries no
  equipment, and the session editor of the fiche (`ResourceSessionsPicker`) offers none.

No bath voucher has been sold yet (confirmed by Adrien on 2026-11-29), so no voucher in circulation has to be migrated.

## 2. Goal

A resource sold by the hour can declare an **equipment per person** (the bathrobe). The pricing engine
bills it on every session: the count the operator types for a hosted session, and every person beyond
those included in the price for an outside customer. Gift vouchers are sold for a number of people,
that number is printed wherever the voucher lists what it includes, and it is pre-set when the voucher
is used.

## 3. Functional rules

### 3.A The equipment, on the resource

1. A resource priced by the hour (`priceType = 'per_hour'`) gains two settings, in its fiche, section
   « Prix »:
   - **« Équipement par personne »**: an article of the catalogue (option or resource), or none. *(Amended 2026-11-29: the editor offers options; a resource-kind article is billed to outside customers only, the stay's managed line being an option line.)* Only an
     article whose price does **not** read the stay can be chosen (a fixed price per unit: `per_stay`
     family `fixed`, or a priced card `perUnit`). The engine bills it per unit, never through `per_person`.
   - **« Inclus pour les extérieurs »**: a whole number from 0 to `sessionMaxPeople`, default 0.
   Nothing in the code names a bathrobe: the plugin speaks of « équipement par personne », and the
   operator chooses the article and its name (« Peignoir »).
2. Without an equipment article, every rule below is inert and every price stays as today.
3. The equipment's **unit price is the article's price** in the catalogue, the same for hosted guests
   and outside customers. Its VAT is the article's VAT. Nothing is typed twice.
   > **Amended 2026-12-03 ([bathrobe-stay-option](../linen/bathrobe-stay-option.md) rule 2):** two prices of one article. A hosted guest pays the **property's price** of the article (the stay's own row of the article, and the price the session editor reads: `GET /api/resources/:id/equipment-price?count=N&propertyId=…`); an outside customer pays the article's **base price**, unchanged. Without a price of the property, both pay the base price.
4. The chosen article stays an ordinary catalogue article: it can still be sold on its own wherever it
   was sellable before (the fiche, the guest-app shop). Such a standalone sale coexists with the stay's managed
   equipment (rule 20): the sessions never rewrite it.

### 3.B Who pays how many

5. **Outside customer**: billed units = `max(0, people − included)`, where `people` is the party size of
   the session (1..`sessionMaxPeople`). Typing the people is **mandatory** wherever an outside session
   is priced: site booking, voucher purchase (site and « Nouveau bon »), voucher use, team booking from
   the planning, visit fiche (« Fiche passage »).
6. **Hosted guest**: billed units = the **count typed on the session** (« Peignoirs »), 0 by default
   (D3 decision, 2026-11-29). The count goes from 0 to `sessionMaxPeople`. The included units do not
   apply: a hosted guest pays every bathrobe.
7. The count is computed by the **engine**, never by a client. A client sends `people` (outside) or
   `equipment` (hosted). The server returns the priced lines, the total and the units billed.

### 3.C Outside customers: the price moves with the people

8. Every outside quote takes `people`: `POST /sessions/quote`, `POST /gift-vouchers/offer/price`,
   `POST /gift-vouchers/use/quote`, and the team booking preview. Changing the people **re-quotes**
   (the connector's stepper today only repaints the summary, `view.js` around line 329).
9. **The included units are never named on the site** (Adrien, 2026-11-29). The equipment is **merged
   into the session price** wherever an outside customer reads a price: site booking recap, site voucher
   purchase, card back, voucher email, use page and use email (D2 decision, « fondu dans la séance »).
   The customer reads « Séance · 4 personnes · 86 € », never « Peignoir × 2 » and never « 2 inclus ».
   The engine still produces a distinct line. *(Amended 2026-11-29: for an outside session it is a line of the visit's sale document, `hourly-slot:<id>:equipment`, not part of `resource_bookings.totalPrice`, which stays the session's figure.)* **The team sees it and the invoice prints it**: « Peignoir ×
   2 » on the visit fiche, the voucher fiche, « Nouveau bon » and the customer's invoice, with the
   article's own VAT (Q1, 2026-11-29).
   > **Replaced 2026-11-29 by §3.H (Adrien, after the 4.10.0 install):** the equipment is no longer merged. An outside customer reads it as its own line « Personne supplémentaire × N », like an option line, on every client-side view and on the invoice (rules 27-34).
10. The site's « à partir de » prices (offer selector, bath banner on the home page, merchant card
    front) stay the price **for the included people**. They are the lowest price, and that remains true.
11. Default people in the site forms (booking and voucher purchase): 2 (Q5, 2026-11-29).

### 3.D Gift vouchers: the number of people

12. A bath voucher is **sold for a number of people** (1..`sessionMaxPeople`, default per rule 11),
    chosen at purchase on the site and in « Nouveau bon ». The price is the engine's, rule 5.
13. The number is **frozen in the voucher's contents** (`contents.people`), next to the session, at
    purchase like every other part of the contents (`offerService.contentsFor`).
14. It is printed **wherever the voucher's contents are listed**: card back (« pour 4 personnes »), the
    voucher email (`includes`), the voucher fiche and list in GuestFlow, the site's paid recap, the use
    page and the use email. The shared renderer `contentsText.contentLines` carries it, so every view
    gets it from one place.
15. **On the use page, entering the code pre-sets the people** to the voucher's number (the connector's
    `prefill` today deliberately sets no people, `view.js` around line 559).
16. **The people of a voucher's session are locked** to the voucher's number (Q2, 2026-11-29): the use
    page shows the count read-only (« Fixé par le bon : 4 personnes »), and `use/quote` / `use/confirm`
    refuse any other value (`PEOPLE_LOCKED`). More people need another purchase. Nothing is ever
    refunded in money ([gift-vouchers.md](../gift-vouchers/gift-vouchers.md)).
17. A voucher without `contents.people` (a voucher of another kind, or one issued before this spec)
    reads as `included`: it gives the included equipment and nothing more.
    > **Amended 2026-11-29 (implementation):** such a voucher does not lock the people. The recipient types them; a party beyond `included` owes the equipment of the extra people, shown in the recap as « Supplément personnes » (never named) *(replaced by rule 31: « Personne supplémentaire × N »)*, and the voucher covers `min(units frozen, units owed)` of the equipment.

### 3.E Hosted guests: the count on the session

18. Each hosted session carries `equipment` (count), stored in `reservation_resources.sessions`
    (`[{date,start,end,equipment}]`). Missing = 0, and a new session starts at 0 (Q6, 2026-11-29).
19. The session editor of the fiche (`ResourceSessionsPicker`) shows a « Peignoirs » count (the
    article's name) beside each session, with **its price** (« 2 × 8 € = 16 € »), read from the server's
    preview, never computed in React. The SAS « Planifier » step shows the same field. *(Delivered 2026-11-29: the step keeps the count of each block; the units it raises are sold at arrival, rule 20.)*
20. **The money follows the option rules.** The equipment of a stay's sessions is two kinds of option rows of
    the article (`option:<id>`): the **managed row** (no `sasArrivalOrigin`), whose quantity follows the
    sessions **by delta** (next managed − previous managed, never a rewrite), and the **units sold at the
    arrival SAS**, an ordinary SAS-origin option row. Managed = Σ of the sessions' counts − the **session** units sold at
    the SAS (never below 0; the stay bathrobes the SAS upsell sells of the same article are not session units — `reservation_options.sasSessionUnits`, see
    [bathrobe-stay-option.md](../linen/bathrobe-stay-option.md) §10). The server moves the managed row when the sessions are saved: a standalone sale of
    the article (rule 4) keeps its units, and a resource taken out of the fiche takes its own units with it (the
    row goes at 0). It is routed, paid and frozen like any option:
    - before arrival: in the stay's totals, collected in the balance or the arrival complement, with the
      SAS recap's choice « Payé maintenant » / « En fin de séjour »;
    - after arrival: in the end-of-stay complement
      ([mid-stay-extras-to-end-of-stay-complement.md](../sas/mid-stay-extras-to-end-of-stay-complement.md)),
      with the frozen-at-arrival rule ([mid-stay-extras-on-locked-fiche.md](../sas/mid-stay-extras-on-locked-fiche.md)
      rule 6: a count sold at arrival can be raised, not lowered);
    - an offered stay line stays offered.
   (D3 decision, 2026-11-29: "afficher le prix et demander un règlement exactement comme lorsqu'ils
   achètent une option".)
   > **Amended 2026-11-29 (review):** the managed row is moved **by delta**: for each equipment article of the stay's resources (the body's, plus the stored ones: a resource absent from the save counts 0), `previous = Σ stored counts − SAS units`, `next = Σ saved counts − SAS units` (floor 0), and the first non-SAS row of the article takes `+ (next − previous)` (removed at 0). A total already sold at arrival can be raised, never lowered: lowering a session's count below it is refused with « Déjà vendu à l’arrivée : au moins N … sur les séances. » (mid-stay rule 6), at the fiche as at the SAS step. The line is written for an `option:<id>` article only (the resource save refuses a `resource:` article, and an article whose price reads the stay or an included count above the maximum, whatever `showsPlanningCard`). Every writer of a stay's sessions goes through the same save: the fiche (`sessionEquipment.managedLines` on create and update), the guest app's order and `removeLine` (`extraSale` → the same save), and the arrival SAS (below).
   > **Units raised at the arrival SAS are SOLD at arrival.** The « Planifier » step's commit hook declares `soldOptions(reservation, payload)` (optional member of the `sasCommit` contract, SDK 2.44.0): per equipment article, the units added at the SAS = `max(0, Σ picker counts − managed units)`. The SAS controller merges them into the draft's `soldOptions` (the dialog's own are never dropped; with none, the SAS's stored sales are re-sent so nothing is removed), so the arrival recap shows « Peignoir × n » with its price and the « Payé maintenant » / « En fin de séjour » choice, the arrival complement carries it with the article's VAT, and `resolveSasOptionSales` accepts the article of a stay's resource although the fiche holds its managed row. The SAS row is a row of its own (`sasArrivalOrigin = 1`): a fiche save keeps the marker on that row only. The managed row then moves by the difference of the sessions' counts before and after the commit (`after`: `extraSale.restateStay(id, { equipmentBefore })`), and a refusal of that restate is answered, not swallowed. The planning only toggles « préparé » flags and keeps the counts.
21. When the guest books the bath **from the guest app** (`bathPlan.js`), the same count is offered with
    its price read from the server (Q3, 2026-11-29). It is written on the session like rule 18 and billed
    by rule 20: a stay already started puts it in the end-of-stay complement.

### 3.F Planning card and team screens

22. The **planning card** of a session (`PlanningResourceCard`, the main planning) and the tooltip of the
    bath planning (`ResourcePlanningPage`) show the equipment to prepare: « 3 peignoirs ». For an outside
    session it is the **total to hand out** (`people`, since the included units are handed out too),
    for a hosted session the typed count. Shown only when the resource has an equipment article and the
    count is above 0. (Adrien, 2026-11-29: "bien ajouter le nombre de peignoirs dans la fiche planning".)
23. The team booking dialog of the planning (`ResourceBookingDialog`, outside bookings) gains a
    « Personnes » field (mandatory, 1..`sessionMaxPeople`, default 2). Its price preview re-quotes.
24. On the visit fiche (« Fiche passage ») and in the visit's arrival dialog, changing the people moves
    the price (Q4, 2026-11-29): `PATCH /:id/people` re-prices the booking through the engine. Extra people
    add their equipment to the amount due, collected in the arrival recap like any article. Once the
    booking is paid, the people cannot go **below** the number paid for (refused on the field: « Déjà
    réglé pour 4 personnes. ») — the same freeze as a line sold at arrival; a refund stays a manual
    operation. A voucher session follows rule 16 (locked).

### 3.H Outside customers: the extra people are a line of their own (amendment 2026-11-29)

Adrien, 2026-11-29, after reading the site with the 4.10.0 installed: « sépare la personne supplémentaire du
montant afin d'avoir une ligne distincte comme pour les options », everywhere client-side, the invoice included.
This section replaces the merge of rule 9 and the « Supplément personnes » wording of the rule 17 amendment.
Rules 1-8, 10-26 are unchanged: the engine, the counts and the hosted guests' « Peignoir » do not move.

27. **One line, one name.** The equipment an outside customer pays is a line of its own, labelled
    **« Personne supplémentaire »**, with the billed units as its quantity (`max(0, people − included)`, rule 5),
    the article's price as its unit price, the article's VAT, and its total. The line carries **no detail
    line** under its label: the quantity is in the label, the amount on the right *(Arbitrage C)*. The site writes it
    the way it writes every add-on line, quantity first (« 2 × Personne supplémentaire »); a payment-link item,
    quantity 1 by the provider's rule, reads « Personne supplémentaire × 2 ». It is never labelled with the
    article's name (« Peignoir ») and the included units are still never named (« 2 incluses » never appears).
    With 0 billed units there is no line.
28. **Where the customer reads it.** The site session recap and its return (paid) page, the session
    confirmation mail, the site voucher purchase recap, the voucher purchase mail, the voucher use page and the
    use mail. In each, the line sits after the session line and before the add-ons, rendered exactly like an
    add-on line (the connector draws it from the add-on list of the answer: no connector release).
29. **The payment link lists the same lines.** The Qonto link of a site session, of a voucher purchase and of a
    voucher use carries one item per line of the recap (session, « Personne supplémentaire », each add-on)
    instead of one item for the whole basket. The total is unchanged. *(Arbitrage A of the summary.)*
30. **The session's price is the session's.** The slot buttons of the site session page and the « Période »
    radios of the voucher purchase show the session line's price, without the extra people — the price the
    recap's session line then shows. The session line's detail (« Jour · 1 h × 50,00 € ») now matches its
    amount. Rule 10 (« à partir de ») is unchanged. *(Arbitrage B.)*
31. **Voucher use.** On the use page and the use mail, the extra people the voucher already paid for read as
    « Personne supplémentaire × N — compris dans le bon », and the extra people still owed (a voucher without
    `contents.people`, rule 17) read as their own « Personne supplémentaire × N » line in the amount to pay,
    apart from the slot supplement. *(Arbitrage D.)*
32. **The team's documents say the same.** The equipment line of an outside visit's sale document is labelled
    « Personne supplémentaire »: the visit fiche, the customer's invoice and its PDF print it so. The voucher
    fiche (« Équipement ») and « Nouveau bon »'s recap say « Personne supplémentaire × N » too. The hosted
    guests' count keeps the article's name (« Peignoirs », rules 18-21), and so does the planning card, which
    tells the team how many bathrobes to prepare (rule 22). *(Arbitrage E.)*
33. **Nothing stored is rewritten.** A sale line or a frozen voucher line written before this amendment keeps
    its label (on 2026-11-29 production holds none: the article was linked the same day and no outside session
    or bath voucher with extra people had been paid).
34. **The card back and the voucher PDF do not change**: they carry the contents (« pour 4 personnes »), never a
    price (rule 14).

### 3.I The site says what the session price covers (amendment 2026-12-25)

Adrien, 2026-12-25: the site's bath FAQ said the price was « pour le bain entier, pas par personne », which is
wrong — the session price covers the included people, each one beyond pays the equipment. The site must say so,
with figures read from GuestFlow, never written into the site. This lifts « the included units are never named »
(rules 9, 27) for the site's descriptive texts only; quote, recap and payment lines keep rules 27-31.

35. **The offer names the party the price covers.** `GET /public/v1/sessions/resources` adds, for a resource with
    an equipment article and `included` ≥ 1, `includedPeople` (= `included`) and `extraPersonCents` (the engine's
    price of one unit for an outside customer, the article's VAT included). A resource with no equipment, or
    `included` = 0, sends neither. The article's name never appears. The site's FAQ, Saint-Valentin answer and
    `llms.txt` read them (« prix pour 2 personnes, 15 € par personne en plus ») and drop the sentence when absent.

### 3.G Not in this spec's engine path

25. Stock: the number of bathrobes owned is not checked. Two sessions can each ask for 8.
    > **Sans test** — a non-rule: nothing is checked, so there is nothing to assert.
26. One equipment article per resource. Several (bathrobe + towel) is out of scope.
    > **Sans test** — a scope limit: the resource holds one article column, there is nothing to assert beyond the schema.

**Edge cases:**
- `included` > `sessionMaxPeople` → refused at save (« Inclus pour les extérieurs » cannot exceed the maximum of people).
- The equipment article is archived → the resource shows a refusal on the field, quotes keep working with the stored price until the operator picks another article or none.
- `people` missing on an outside quote → 400 `PEOPLE_REQUIRED` once the resource has an equipment article; without one, the old call stays valid (old connectors keep working, rule of [wordpress-plugin.md](../site/wordpress-plugin.md) on mixed versions).
  > **Amended 2026-11-29 (implementation, kept by the coordinator):** the two edge cases cannot both hold on the public endpoints, so the old connector wins: on `sessions/quote`, `offer/price` and `use/quote` a missing `people` prices the party the price already includes (no equipment). `PEOPLE_REQUIRED` (400) applies to the team's own surfaces only: a team booking from the planning, and the visit's people.
- An old connector (≤ 1.27.x) sends no `people` on quote → the server prices for `included` people and confirms with the people sent at confirm; confirm re-prices with the real people and refuses if the amount differs (`PRICE_CHANGED`, existing behaviour).

36. **The guest app offers the equipment only where the lodging sells the article** _(2026-12-25, loop December 3, guest-shop-1; reads rule 21)_. The shop's bath item carries `equipment` only when
    the stay's lodging sells the equipment article (`catalogue.options` of the lodging, the quote prices nothing else); without it there is no stepper, and an order or a quote
    that carries `equipment > 0` on a session is refused 400 `INVALID_INPUT` (`invalidEquipment`), never silently left unbilled. The unit price is read from the engine for the stay's property
    (rule 2 of `specs/linen/bathrobe-stay-option.md`). A quote's session with a count names the article in the guest's language (`equipmentLabel`). Test: `guest-shop-equipment-offered.unit.test.js` (2).
    The picker's equipment rows are a two-column row (label, stepper) with the page's bottom padding equal to the sticky bar's, at 390 px.

37. **The bath names the party price under « Personnes »** _(2026-12-26, loop December 3, owner decision ux-3; reads rule 35)_. The site's session block builds the hint from the served
    `includedPeople` and `extraPersonCents`: « 2 personnes comprises, 15 € par personne en plus » (« 1 personne comprise » for one); both figures are the server's, the block only formats
    them. A resource without them (or a voucher-only activity) keeps « Pour préparer la séance · 8 au plus ». Test: `wordpress-booking-view.travellers-fold.test.jsx`.

---

## 4. Architecture

> **Fat backend, thin frontend.** The count of billed units, the price, the merge of the line into the
> session for outside views: all server-side. Clients send `people` / `equipment` and render what
> comes back.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| core schema | `server/src/database.js` | T | `resources.equipmentArticleRef TEXT`, `resources.equipmentIncludedExternal INTEGER NOT NULL DEFAULT 0` next to `sessionMaxPeople` (the resource columns live in the core) |
| plugin migration | `server/src/plugins/hourly-resources/migrations.js` | T | `resource_bookings.peopleLocked` (rule 16); the two resource columns join the plugin's erasure list |
| model | `server/src/domains/catalogue/models/resourcesModel.js` | T | Reads/writes the two columns (same optional group as `sessionMaxPeople`) |
| plugin | `server/src/plugins/hourly-resources/equipment.js` | C | `billedUnits` (rules 5-6, the single place), `createEquipment`: `of(resource)`, `line(resource, units, ref)` (the engine's priced fulfilled line, `confirmed: true` so the article's own « sellable outside a stay » switch is not needed, rule 4), `validate` (rule 1 and edge cases, wired as a resource validator) |
| plugin | `server/src/plugins/hourly-resources/outsideOffer.js` | T | `limits()` answers `equipment: { articleRef, label, included }`; `equipmentFor({ resourceId, people?, count?, customer?, fulfilmentRef? })` (optional member of the offer, SDK 2.44.0); `bookOutside` takes the `equipment` fulfilment role and `peopleLocked` |
| plugin | `server/src/plugins/hourly-resources/publicSessionService.js`, `server/src/plugins/hourly-resources/publicSessionController.js` | T | `quote`/`confirm`/`paid` take `people` (rule 8), the equipment is a line of the engine's quote folded into `parts` (rule 9); no `people` = the party the price includes |
| plugin | `server/src/plugins/hourly-resources/visitModel.js` | T | The visit's equipment line (`hourly-slot:<id>:equipment`): added at the first write for the declared people, `syncEquipment`/`applyPeople` follow the people (paid units kept, `PEOPLE_PAID`; voucher people `PEOPLE_LOCKED`) — rule 24 |
| plugin | `server/src/plugins/hourly-resources/bookingsModel.js`, `server/src/plugins/hourly-resources/controller.js` | T | Team booking declares `people` (`PEOPLE_REQUIRED`), `preview` returns `equipment`, `PATCH /:id/people` re-prices, bookings carry `equipment: { label, count }` (rule 22), `GET /api/resources/:id/equipment-price?count=N` (rule 19) |
| plugin | `server/src/plugins/hourly-resources/planningCardsModel.js` | T | Stay session cards carry `equipment` (rule 22) |
| plugin | `server/src/plugins/hourly-resources/sasStep.js` | T | A SAS commit keeps the count typed on a session when the picker moves nothing |
| core | `server/src/domains/reservations/utils/sessionEquipment.js` | C | Rule 20: `managedLines` rewrites `body.options` from the sessions' counts before the fiche's quote (create and update), `storedTotal` |
| core | `server/src/domains/reservations/controllers/reservationsController.js` | T | Calls `sessionEquipment.managedLines` on create and update (`400 EQUIPMENT_INVALID`) |
| plugin | `server/src/plugins/gift-vouchers/offerService.js` | T | `people` in price/order requests, `contents.people` + `contents.equipment`, the equipment line of the price (`kind: 'equipment'`), `foldEquipment` for every outside view, `people: { max }` on the offer view |
| plugin | `server/src/plugins/gift-vouchers/useService.js` | T | `open` returns `people`/`peopleLocked`; `quote`/`confirm` lock the people (`PEOPLE_LOCKED`), the voucher covers its equipment, the overage is a « Supplément personnes » of the recap |
| plugin | `server/src/plugins/gift-vouchers/contentsText.js` | T | « pour N personnes » in `contentLines` (rule 14); `voucherPdf`, `mailTemplate`, `cardBack`, `useMail` read it, no own wording |
| plugin | `server/src/plugins/gift-vouchers/controllers/*` | T | Pass `people` (public price/orders, admin price, use quote) |
| core | `server/src/domains/reservations/utils/extraSale.js`, `server/src/domains/reservations/utils/sasCommitHooks.js`, `server/src/plugins/sas/controller.js` | T | `extraSale.restateStay` (the fiche's own save, only when the equipment line is stale); the SAS commit's optional `after(reservation)` hook, run once the arrival commit is written |
| core | `server/src/domains/reservations/utils/stayOrderLines.js` | T | An order's sessions keep their `equipment` |
| plugin | `server/src/plugins/guest-app/controllers/ordersController.js`, `server/src/plugins/guest-app/controllers/arrivalOrdersController.js`, `server/src/plugins/guest-app/controllers/shopController.js`, `server/src/plugins/guest-app/refusals.js` | T | Order lines whitelist `{ date, start, end, equipment }` (`invalidEquipment`); the shop item carries `equipment: { label, max, unitLabel }` |
| plugin | `server/src/plugins/hourly-resources/sasStep.js` | T | Blocks carry the count; `validate` holds the arrival floor, `soldOptions` sells the raised units, `after` moves the managed row by the difference |
| SDK | `server/src/plugins/sdk/version.js`, `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/coreModules.json`, `server/src/plugins/sdk/coreModuleHistory.json` | T | 2.44.0: optional `equipmentFor` on the resource booking offer, `extraSale.restateStay` |
| manifests | `hourly-resources` 1.14.0, `gift-vouchers` 1.11.0, `guest-app` 1.9.0, `sas` 1.12.0 | T | Version + French changelog (registry rule 28) |
| tests | `server/src/plugins/hourly-resources/tests/per-person-equipment.unit.test.js`, `…/per-person-equipment.stay.unit.test.js`, `server/src/plugins/sas/tests/per-person-equipment.sas.unit.test.js`, `server/src/plugins/gift-vouchers/tests/per-person-equipment.unit.test.js`, `server/src/plugins/guest-app/tests/per-person-equipment.unit.test.js` | C | Rules 1, 2, 3, 5-9, 12-17, 20, 22-24 and the edge cases |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| page | `client/src/pages/options/ResourceEquipmentFields.jsx`, `client/src/pages/options/ResourceEditorPanel.jsx`, `client/src/pages/options/resourceForm.js` | C/T | « Équipement par personne » (article picker) + « Inclus pour les extérieurs » (`BoundedNumberField`) in « Prix » (rule 1) |
| plugin | `client/src/plugins/hourly-resources/ResourceSessionsPicker.jsx` | T | The count (`QuantityField`, the article's name) per session with the server's price text (rule 19) |
| component | `client/src/components/reservation/OptionRow.jsx` | T | The managed equipment line read-only, « Réglé par les séances » (rule 20) |
| plugin | `client/src/plugins/hourly-resources/PeopleField.jsx` (+ `client/src/plugins/hourly-resources/OutsideBookingPage.jsx`, `client/src/plugins/hourly-resources/ResourceArrivalDialog.jsx`) | C/T | The people of a visit, refusals under the field (rule 24) |
| plugin | ~~`client/src/plugins/hourly-resources/ResourceBookingDialog.jsx`~~, ~~`client/src/plugins/hourly-resources/ResourceBookingSummary.jsx`~~, `client/src/plugins/hourly-resources/resourceBookingDraft.js` | T | « Personnes » field, re-quote, the preview's equipment line (rule 23) |
| plugin | `client/src/plugins/hourly-resources/PlanningResourceCard.jsx`, `client/src/plugins/hourly-resources/ResourcePlanningPage.jsx`, `client/src/plugins/hourly-resources/equipmentWords.js` | T/C | « 3 peignoirs » (the label's neutral plural) (rule 22) |
| plugin | `client/src/plugins/gift-vouchers/NewVoucherPage.jsx, `GiftVoucherDetail.jsx`, `giftVoucherTexts.js` | T | « Personnes » stepper, the distinct equipment line in the fiche |

**Component reuse:** consumed — `QuantityField`, `BoundedNumberField`. Created — `PeopleField` (the people of a visit, used by the fiche and the arrival dialog), `ResourceEquipmentFields`.

### 4.3 WordPress connector (`integrations/wordpress/guestflow-booking`)

| File | Change |
|---|---|
| `integrations/wordpress/guestflow-booking/blocks/session-booking/view.js` | People stepper re-quotes (rule 8), default 2; `prefill` sets the voucher's people and locks the stepper (rules 15-16) |
| `integrations/wordpress/guestflow-booking/blocks/gift-voucher/view.js` | « Personnes » stepper in the purchase form (only when the offer carries `people`), sent in `composeRequest`; card back reads the server's « pour N personnes » (`back.people`, written by `cardBack.campaign`, never composed by the page) |
| `integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php` | `people` whitelisted on `offer/price`, voucher order, `use/quote`, `sessions/quote` |
| `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php`, `integrations/wordpress/guestflow-booking/languages/` | i18n strings (FR/EN) |
| version × 3 + readme changelog | 1.28.0 |

### 4.4 API contract

| Method | Endpoint | Change |
|---|---|---|
| GET | `/public/v1/sessions/resources` | + `includedPeople`, `extraPersonCents` (rule 35) |
| POST | `/public/v1/sessions/quote` | + `people` (int); the session line already carries the equipment |
| POST | `/public/v1/gift-vouchers/offer/price`, `…/orders` | + `people` |
| POST | `/public/v1/gift-vouchers/use` | response + `people`, `peopleLocked` |
| POST | `/public/v1/gift-vouchers/use/quote`, `…/use/confirm` | + `people` (`PEOPLE_LOCKED` when another than the voucher's) |
| GET/PUT | `/api/resources/:id` | + `equipmentArticleRef`, `equipmentIncludedExternal` |
| GET | `/api/resources/:id/equipment-price?count=N` | the server's price text of a count |
| PUT | `/api/reservations/:id` | sessions carry `equipment`; the stay's option line is written by the server |
| POST | `/api/resource-bookings`, `/preview` | `people` (`PEOPLE_REQUIRED`), preview + `equipment` |
| PATCH | `/api/resource-bookings/:id/people` | re-prices the visit (`PEOPLE_PAID`, `PEOPLE_LOCKED`, `PEOPLE_REQUIRED`) |

All additions are backward compatible for the public API (no `X` change): an old connector without
`people` keeps working (edge cases).

### 4.5 Decisions taken while implementing (2026-11-29)

- **People missing on a public quote.** The edge case « `PEOPLE_REQUIRED` once the resource has an equipment article » and « an old connector sends no `people` » cannot both hold on `sessions/quote`, `offer/price`, `use/quote`. The old connector wins: no `people` prices the party the price includes (no equipment). `PEOPLE_REQUIRED` applies to the team's own surfaces (team booking, visit people).
- **The equipment of an outside session is a line of its sale document** (`fulfilmentRef = hourly-slot:<id>:equipment`), not of the booking's stored total: `resource_bookings.totalPrice` stays the session's figure; the equipment is due through the visit like any line and invoiced at the article's own VAT.
- **Equipment article of a stay is an option.** The stay's managed line (rule 20) is written for an `option:<id>` article; a `resource:<id>` equipment is billed for outside customers only (the editor offers options).
- **A voucher's equipment is frozen as `contents.equipment`** (units owed for its people); the use covers `min(frozen units, units owed)` and the rest is the recipient's, shown as « Supplément personnes ».
- **Rule 21 delivered (2026-11-29):** the guest app's order lines whitelist `{ date, start, end, equipment }` (refusal `invalidEquipment`), the shop item of a bath carries `equipment: { label, max, unitLabel }` (the unit price read from the engine), the picker shows a stepper per picked session, and the line is billed by the same save as the fiche (`extraSale.sell`), routed by the engine to the end-of-stay complement once the stay has started.
- **SAS « Planifier » delivered (2026-11-29):** the step's blocks carry `equipment`; the SAS commit hook has optional `soldOptions(reservation, payload)` and `after(reservation)` members (SDK 2.44.0): the hourly plugin sells the raised units at arrival (rule 20) and uses `after` to call `extraSale.restateStay(id, { equipmentBefore })`. `sessionEquipment` joins the core modules a plugin may read.
- **« Sur mesure » vouchers** of « Nouveau bon » show « Personnes » when the composition's resource has an equipment article.

---

### 4.6 Amendment §3.H — code map (2026-11-29)

No schema change, no new endpoint, no connector release (the connector already draws add-on lines).

| Side | File | Change |
|---|---|---|
| plugin | `server/src/plugins/hourly-resources/publicSessionService.js` | `mergedParts` goes; `compose` puts the equipment row first in `view.extras` (label « Personne supplémentaire », quantity, unit, total, detail); `slots` already prices the session alone (rule 30); `confirm` passes the recap's lines to the payment link (rule 29) |
| plugin | ~~`server/src/plugins/hourly-resources/sessionMail.js`~~ | the mail lists the line through `extras` |
| plugin | `server/src/plugins/hourly-resources/equipment.js` | `line()` takes a label: « Personne supplémentaire » for an outside customer, the article's name for the hosted count |
| plugin | `server/src/plugins/hourly-resources/visitModel.js`, `server/src/plugins/hourly-resources/invoicing.js` | the visit's equipment line and the invoice item carry that label (rule 32) |
| plugin | `server/src/plugins/gift-vouchers/offerService.js` | `foldEquipment` goes: the outside views get the equipment as its own line labelled « Personne supplémentaire »; `startPayment` sends one item per line |
| plugin | `server/src/plugins/gift-vouchers/useService.js`, ~~`server/src/plugins/gift-vouchers/useMail.js`~~ | « Supplément personnes » splits: covered extra people (« compris dans le bon ») and owed extra people as their own lines (rule 31) |
| plugin | `server/src/plugins/gift-vouchers/mailTemplate.js` | the purchase mail lists the line (frozen contents lines) |
| plugin | `server/src/plugins/gift-vouchers` `partiesOf` | the frozen equipment label of a new voucher is « Personne supplémentaire » |
| core | `server/src/domains/payments/utils/basketPayments.js` | `saleLink` accepts a list of items (title, quantity, unit cents, VAT) besides the single total |
| client | `client/src/plugins/gift-vouchers/GiftVoucherDetail.jsx`, `client/src/plugins/gift-vouchers/NewVoucherPage.jsx`, ~~`client/src/plugins/hourly-resources/ResourceBookingSummary.jsx`~~ | render the server's label; nothing computed |

Delivered (2026-11-29): the table above, plus `core payments.saleLink` `items` (SDK 2.46.0 — `{ title, quantity, totalCents, vatRatePercent, description? }`, refused with `SALE_ITEMS_INVALID` when they do not sum to `amountCents`; a plugin falls back to the single item when its lines do not sum), `outsideOffer.equipmentFor` answering the label of the customer (`EXTRA_PERSON_LABEL` for an outside party, the article's name for `customer: 'hosted'`), `publicTextsEn` saying « Extra person » for an `equipment` line, `hourly-resources` 1.15.0 and `gift-vouchers` 1.12.0. The use page's covered extra people are an `included` entry (« compris dans le bon »), the owed ones the first `extras` entry; `supplement` is the slot's alone. No client file changed: the screens render the server's label.

Tests: the fold tests of `server/src/plugins/hourly-resources/tests/per-person-equipment.unit.test.js`, `server/src/plugins/gift-vouchers/tests/per-person-equipment.unit.test.js` (hourly-resources l.75, l.141; gift-vouchers l.55, l.86, l.123) are rewritten to assert the distinct line; a new `server/src/plugins/hourly-resources/tests/extra-person-line.unit.test.js`, `server/src/plugins/gift-vouchers/tests/extra-person-line.unit.test.js` per plugin covers rules 27-33; the client tests reading « Peignoir » on an outside line follow the label.

---

## 5. Data model

- `resources.equipmentArticleRef TEXT NULL`, `resources.equipmentIncludedExternal INTEGER NOT NULL DEFAULT 0`.
- `reservation_resources.sessions` JSON items gain `equipment` (missing = 0). No migration.
- `gift_vouchers.contents` / `gift_voucher_orders.contents` gain `people` (missing = rule 17). No migration.
- The managed stay line: a tag on `reservation_options` (`managedBy TEXT NULL`) if no existing pattern fits.

**Data impact:** none on existing rows; every default reproduces today's prices (rule 2).

## 6. UI / UX

See the interactive summary (`docs/specs/2026-11-29-per-person-equipment.html`): resource settings,
hosted session editor with price and payment, site booking, voucher purchase, card back, use page,
planning card.

- Mobile: the counts are `QuantityField` steppers (44 px), stacked under the session on xs.
- Site: the people stepper already exists on the booking page; it is added to the voucher purchase form
  above the extras fold.

## 7. Test plan

### Server unit tests
`plugins/hourly-resources/tests/per-person-equipment.unit.test.js` (19), `…/per-person-equipment.stay.unit.test.js` (6), `plugins/sas/tests/per-person-equipment.sas.unit.test.js` (3), `plugins/gift-vouchers/tests/per-person-equipment.unit.test.js` (9) and `plugins/guest-app/tests/per-person-equipment.unit.test.js` (2):
- [x] Rule 5: outside, 1..8 people, included 2 → 0,0,1..6 units.
- [x] Rule 6: hosted count billed in full.
- [x] Rule 2: no article → prices identical to before.
- [x] Rule 9 (replaced by §3.H): public payloads never say « inclus »; the visit shows the distinct line.
- [x] Rule 35: the offer sends `includedPeople` and `extraPersonCents`, never the article's name; none for a resource without equipment.
- [x] Rules 27-34 (§3.H): `plugins/hourly-resources/tests/extra-person-line.unit.test.js` (6) and `plugins/gift-vouchers/tests/extra-person-line.unit.test.js` (8) — label, no detail, order, zero units → no line, one payment-link item per line summing to the total, slot / « Période » price = session alone, use page covered vs owed, sale line label, English sentence, hosted keeps the article's name, stored lines never rewritten; `src/tests/basket-payment-items.unit.test.js` (3) — `saleLink` items.
- [x] Rules 12-17: voucher price by people, frozen `contents.people`, `contentLines`, use refused with another people count (`PEOPLE_LOCKED`), missing people.
- [x] Rule 21: guest-app order lines carry the count; the stay's line = Σ, re-synced by every writer (`per-person-equipment.stay.unit.test.js`, guest-app `per-person-equipment.unit.test.js`).
- [x] Rule 24: visit people up → equipment due; down below the paid people → refused.
- [x] Rule 20: the managed row moves by delta (a standalone sale of the article kept across a fiche save and a session change, the bath line removed → its units go); a count raised at the SAS is a SAS sale in the arrival recap and complement, no double billing after a fiche save; lowered below the arrival floor → refused.
- [x] Rule 24: a visit whose sale document exists is never billed the equipment retroactively.
- [x] Rules 22-24: planning card, team booking and `setPeople` re-price.
- [x] Edge cases: archived article, included > max, old connector without people.

### Client tests
28 tests in 10 `__tests__/<Component>.per-person-equipment*.test.jsx` files (`PeopleField`, `ResourceSessionsPicker`, `PlanningResourceCard`, `ResourceBookingDialog`, `OptionRow`, `ResourceEquipmentFields`, `NewVoucherPage` ×2, `GiftVoucherDetail`, `SasResourceSchedulingPage`).

### Manual UI verification
- [ ] Resource fiche: pick « Peignoir », included 2.
- [ ] Fiche of a stay: add a session with 2 bathrobes, see the price, the line read-only.
- [ ] Planning card shows « 2 peignoirs ».
- [ ] Site: 4 people → a line « Personne supplémentaire × 2 » after the session, no robe named; voucher for 4 → PDF back « pour 4 personnes »; use the code → people = 4.
- [ ] Mobile (≤ 600 px) on the fiche session editor and the site forms.

## 8. Out of scope

- Bathrobe stock (rule 25), several equipment articles (rule 26).
- A different equipment price for hosted guests and outside customers.
- Per-person pricing of the session itself (the price per hour does not change with the people).

## 9. Open questions

Decisions taken on 2026-11-29 (AskUserQuestion):
- **D1** — outside: one equipment per person beyond the included ones, automatic.
- **D2** — site: merged into the session price, never named.
- **D3** — hosted: a count on the session, price shown, settled exactly like an option (now or end of stay).
- **D4** — no bath voucher sold yet: nothing to migrate.
- **D2 replaced (2026-11-29, AskUserQuestion)** — the extra people are a distinct line « Personne supplémentaire », everywhere client-side and on the invoice (§3.H).

Resolved on 2026-11-29 (HTML summary of the amendment):
- **A** — the payment link lists one item per recap line (rule 29).
- **B** — slot buttons and « Période » radios show the session alone (rule 30).
- **C** — no detail line under « Personne supplémentaire × N » (rule 27).
- **D** — a voucher's covered extra people read « Personne supplémentaire × N — compris dans le bon » (rule 31).
- **E** — the planning card keeps « peignoirs » for the team (rule 32).

Resolved on 2026-11-29 (HTML summary):
- **Q1** — the equipment line is shown in GuestFlow and on the invoice (rule 9).
- **Q2** — a voucher's people are locked to the voucher's number (rule 16).
- **Q3** — the guest app offers the count with its price (rule 21).
- **Q4** — changing the people of a visit moves its price (rule 24; not below the people already paid for).
- **Q5** — 2 people by default on the site (rule 11).
- **Q6** — a hosted session's count starts at 0 (rule 18).
