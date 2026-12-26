# Gift voucher campaigns — composed vouchers, merchant cards, typed vouchers

| | |
|---|---|
| **Status** | Implemented |
| **Owner** | Adrien |
| **Created** | 2026-11-18 |
| **Revised** | 2026-11-18 (second review: composition from the catalogue, degressive hourly pricing, one-shot vouchers, visual library, terms per activity, outside-booking fiche, cancellation, booking horizons) |
| **Builds on** | `specs/gift-vouchers/gift-vouchers.md` (plugin `gift-vouchers`, PR #1055), `specs/pricing/pricing-components.md`, `specs/sas/outside-booking-sas.md`, `specs/resources/resource-hourly-scheduling.md`, `specs/reservations/terms-acceptance-record.md`, `specs/payments/mixed-method-payments.md` §3.15 |
| **Summary for validation** | _(the interactive mock-up, French, was folded into this spec and removed on 2026-11-26)_ |

> **Reviewed 2026-11-26 (spec reorganization).** The five HTML mock-ups of this folder are folded here: rule 65 gains the option-fiche behaviour (owner choice 1); the mock-up references of rules 62-65 are replaced by the choices themselves. Rules 43-45 stay withdrawn; wherever another rule still says « degressivity » or « rank », read the following-hours price of `specs/resources/hourly-extra-hour-rates.md`.

## 1. Context

`specs/gift-vouchers/gift-vouchers.md` sells one kind of voucher: a free amount, spent on a lodging booking. The
owner now wants to sell the **nordic bath** as a gift too, in two ways:

- **on the website**, next to the free-amount voucher, with nothing left for the operator to do;
- **through printed cards left with local shops.** The A6 card is printed in advance and carries no
  code. Its QR code leads to the purchase page. The giver pays online, receives the code by e-mail,
  and may write it in a white box on the card.

A bath voucher is not an amount. It is a **content** composed from what GuestFlow sells: a bath in
the day or in the evening for a duration, possibly with drinks. The person who receives it must book
a slot without effort, and must not be able to spend it on a lodging stay — nor a lodging voucher on
a bath.

Every visible element comes from GuestFlow's configuration — the catalogue, the resource's hours
and tariff, the validity, the card visuals — and every price comes from the pricing engine. The
operator sets campaigns up from a page in GuestFlow, or from a recipe an AI assistant can write, and
can compose a single voucher on the fly for a phone customer.

What exists and is reused:

- **The gift-voucher plugin, as a whole:** the code (HMAC, check character), the movements ledger
  and the hold/settle/release redemption through `ctx.prepaid`; the 1-hour sale link through
  `core.payments.saleLink`, the order tunnel with proof of work and per-visitor limits; the PDF, the
  receipt mail, the admin page; the voucher sales contributed to the accounting journal through
  `ctx.standaloneSales` (`books.js`).
- **The pricing engine** (`utils/pricing/`, PR C): the `externalSale` pipeline, the article
  families, the outside-customer VAT per class (`vat_external_rates`), `utils/standaloneSale.js`.
- **The hourly resource** (`hourly-resources`): its opening hours, its evening switch
  (`hourlyEveningStart`), its slot step, its minimum use, its external rates
  (`hourlyExternalDayRate`/`hourlyExternalEveningRate`) and its availability (`checkBookable`).
  It has **no degressivity today** (rules 43–45 add it to the engine).
- **The outside visit** (`resource_bookings` with no reservation), its `standalone_sales` document
  and its `standalone_sale_history`, and its mini SAS.
- **The core terms** (`terms_draft`, `terms_versions`, `terms_acceptances`, Réglages → CGV), a
  single document today.

## 2. Goal

1. **Voucher campaigns, composed from the catalogue.** A campaign is an offer the operator
   configures once: a kind (`lodging` amount or composed `resource`), its contents picked among the
   resources and options of the database with their tariff modes, the add-ons a giver may choose, the
   validity, the card visuals and the public links.
2. **One-shot vouchers.** A single voucher composed on the fly follows the same path as a campaign
   voucher for pricing, payment and booking.
3. **Typed vouchers.** A voucher can only pay for what its contents allow. The server checks it on
   every use.
4. **Prices from the engine only.** Every price, including extra time crossing into the evening and
   the new degressive hourly rates, is computed by the pricing engine. No client computes.
5. **The giver's tunnel**, fully on the website; nothing exists until the bank confirms the payment.
6. **The receipt mail** with the code, an invoice-style recap and the A6 PDF with no amount.
7. **The recipient's page « Mon bain »**, the bath terms accepted, the slot held 15 minutes while a
   remainder is paid.
8. **Preparation**: the voucher's contents on the planning card, in the arrival SAS, and in a fiche
   of the outside booking with its history.
9. **Back-office**: a « Nouveau bon » page as rich as the site, taking the same server path; a
   visual library; PDF downloads; resend; cancellation.
10. **Terms per activity**, stored and published like the lodging terms, accepted and traced on the
    site, on « Mon bain » and in the guest app.

## 3. Functional rules

Rules are identities: a rule is never renumbered, new rules are appended
(`spec-rule-numbers-are-identities`). Rules revised by the second review say so.

### 3.A Campaigns

1. Campaigns live in the `gift-vouchers` plugin. Off or absent, nothing of them is visible: no menu,
   no public route, no field in the booking engine, no WordPress block content (rule 40).
2. A campaign has:
   > *Amended 2026-11-27 (week-weekend spec rules 10, 13, 21): a resource campaign also has **periods** (`week`, `weekend`, one or both — the giver picks inside it), its validity is one of 3, 6, 12, 18 or 24 months, and it carries the corner where its merchant card prints « à partir de ».*
   - a **name** for the operator;
   - a **public title** printed on the voucher's back and shown on the site;
   - a **kind**;
   - a **state** (`draft`, `on sale`, `closed`);
   - a **validity in months**, counted from the payment and frozen on each voucher at its issue;
   - the **card visuals**, picked in the visual library (rules 7, 47);
   - a **permanent slug** (rule 9).

   A closed campaign sells nothing more. Its vouchers stay valid until their own end date.
3. **Kind `lodging`.**
   - The free amount of `specs/gift-vouchers/gift-vouchers.md`: its bounds, its price ideas and its VAT setting
     move from the plugin's settings into the campaign.
   - A new plugin starts with the one `lodging` campaign `sejour`, a draft at the defaults, made by the plugin's first
     migration. *(The conversion of the former plugin settings into that campaign has run in production and was deleted, 2026-12-18; specs/tech/prune-run-migrations.md.)*
4. **Kind `resource` — a composition from the catalogue** (revised 2026-11-18).
   - « Ajouter un élément » lists **every resource and every option of the database**, served by the
     server with, for each, its **tariff modes** read from its pricing configuration.
   - An hourly resource offers its outside-customer modes: « Extérieur · journée » and
     « Extérieur · soirée », each with its rate and its degressivity as the engine reads them, and
     the band's hours read from the resource. Choosing one fixes the **band**; the operator then
     sets the **included minutes**, at least `minimumUsageMinutes`, a multiple of `slotDuration`,
     inside the band.
   - An option offers its price type (per unit, per person, progressive per participant) and the
     operator sets its quantity or its number of persons.
   - A composition holds **exactly one hourly resource** (the session to book) and any number of
     options. Several sessions on one voucher are out of scope.
   - An element that cannot be sold to an outside customer is listed greyed, with the reason the
     server gives: not marked « vendable hors séjour », inactive, a price type that needs a stay
     (per night, percent of the stay), no external rate for the band.
   - The composition also fixes the **add-ons offered** to the giver and to the recipient (options
     picked the same way) and the **extra time offered** (yes/no, a maximum, in steps of
     `slotDuration`).
   - The add-ons list shows a **checkbox before each option** and **stays open after a pick**, so
     several options are ticked in one pass (revised 2026-11-25).
5. **Prices are read, never stored by the campaign** (revised 2026-11-18).
   - Every price shown — the campaign editor's preview, the giver's total, the recipient's remainder,
     the back-office total — is computed by the **pricing engine** at the time of the request, for
     the outside customer: the resource's external rate of each slice, its degressivity (rule 43),
     the options' catalogue prices, and the **outside-customer VAT rate of each line's class**
     (`vat_external_rates`: 20 % for the bath).
   - No client — GuestFlow's, the guest app or the WordPress block — computes a price, a total, a
     VAT amount, an hour or a band. They render what the server returns.
6. A campaign that cannot be priced is not offered. The public offer omits it, and the campaign page
   shows the engine's reason.
7. **Card visuals.**
   - **Voucher front** (mandatory to go on sale): the front of the two-sided PDF sent by mail.
   - **Merchant card front** (optional): when set, the campaign offers the merchant card's printable
     PDF (rules 33, 49).
   - Both are picked in the visual library (rule 47). Both backs are drawn by GuestFlow from the
     campaign and the settings. The operator never re-types a value GuestFlow already holds:
     company name, town, website, validity, contents, links.
8. A campaign can be **duplicated**, which is how a « soirée » campaign is made from a « journée » one.
9. **Permanent links.**
   - Each campaign has a slug, unique and editable only while no card has been printed. Downloading
     the merchant card PDF locks it.
   - The website serves two permanent paths: **`/<base>/offrir/<slug>`** leads to the campaign's
     purchase page; **`/<base>/utiliser`** leads to the redemption page of the voucher's kind,
     chosen from the code.
     > **Amended 2026-11-25 by `specs/site/site-outside-resource-booking.md` rule 18**: `/<base>/utiliser` now leads to the page
     > holding « Réserver une séance » (or its alias « Utiliser un bon cadeau »), the fragment `#bon=<code>` filling its code field;
     > the kind is told by the page itself (a stay voucher links to the lodging booking page).
   - `<base>` is set once in the WordPress connector (default `bon-cadeau`).
   - Both are redirections the WordPress connector resolves by asking GuestFlow for the current
     target page, so a page moved on the site never breaks a printed card.
   - With the plugin off, they lead to the site's home page.
   - **As built (step 7, WordPress connector 1.20.0)**: `GET /public/v1/gift-vouchers/links/:slug` → `{ target }`, the
     plugin's `pageUrl` opened on `#campagne=<slug>`; 404 `CAMPAIGN_UNKNOWN` for a slug that is unknown, a one-shot, a
     draft or closed (the connector then leads to the purchase page itself). The connector's `GF_Redirects` registers
     the two rewrite rules (`gift_voucher_link_base`, default `bon-cadeau`, flushed on activation and whenever the
     setting changes), answers a 302 to the target (cached 60 s; stale copy on a GuestFlow failure) and falls back to
     the home page when the plugin is off (`PLUGIN_INACTIVE`) or GuestFlow cannot be reached. `/utiliser` leads to the
     page picked in Réglages → GuestFlow (« Page « Utiliser un bon cadeau » », automatic: the page holding the block)
     and sends no fragment, so a QR code's `#bon=` survives the redirect in the browser.
   - **Terms link, as built**: `/cgv/?activity=resource` reads the current terms of that activity (`/public/v1/terms`
     already takes `?activity=`); the purchase block links it for a `resource` campaign. A version pin (`&v=`) is not
     offered for a new activity: `GET /offer` and `POST /use` carry the terms version **id**, not its per-activity
     number. `POST /use` now also answers `termsVersionId` (the id the confirmation must carry).
   - **Both blocks without the plugin (rule 40)**: when GuestFlow answers `PLUGIN_INACTIVE` to the first call, the block
     renders nothing (its container is hidden); the settings page says « Bons cadeaux inactifs dans GuestFlow ».
10. **Recipe.**
    - A campaign can be exported and imported as a JSON recipe (`docs/gift-voucher-campaign-recipe.md`
      documents the format), in the manner of the tariff recipes. The recipe names elements and
      tariff modes by their names in GuestFlow, never by a price.
    - An import is validated by the same rules as the form. Each refusal names the field. Nothing is
      written unless every field passes.
    - The images travel in the same archive (`.zip`: `campaign.json` + images) and join the visual
      library, or are picked afterwards.
    - A skill `.claude/skills/gift-voucher-campaign` lets an assistant draft a recipe, and its
      visuals, from a request.
    - **Size cap** (2026-12-17): the archive is at most **10 MB** (`MAX_RECIPE_BYTES`, `recipe.js`; the largest recipe in production is 2.6 MB), and only `campaign.json` and the entries named `images/…` are
      extracted, their declared sizes totalling at most 10 MB (fflate allocates each declared size up front, so a small archive could reserve gigabytes). Past either: « Archive trop lourde : 10 Mo au plus. »,
      also the answer of the upload's own limit. Test: `gift-voucher-recipe.size-cap.unit.test.js` (3).

### 3.B Typed vouchers

11. Every voucher stores its `campaignId` and a **frozen copy of its contents**: kind, resource,
    band, minutes, options with quantities, add-ons bought. It also stores the amount paid and its
    VAT lines, and the visual versions it was issued with (rule 48). *(Amended 2026-11-29 by
    [per-person-equipment.md](../resources/per-person-equipment.md) rules 12-14: for a resource with an equipment per person the
    contents also freeze `people` and the equipment owed (`equipment: { articleRef, label, units }`); « Votre bon comprend » says « pour N personnes » through the shared
    contents lines, and never names the equipment.)* *(Amended again 2026-11-29 by [per-person-equipment.md](../resources/per-person-equipment.md) §3.H, rules 27-32: the equipment is not folded into the session any more — the priced lines, the frozen lines of the purchase mail and the voucher fiche carry it as its own « Personne supplémentaire × N » line, the frozen label of a new voucher included; the card back still never names it.)*
    - The existing vouchers belong to the migrated `lodging` campaign.
12. **A voucher pays only for its kind.**
    - A `lodging` voucher is refused on a bath, and a `resource` voucher is refused on a lodging
      quote and on any other resource than its own.
    - The refusal carries a sentence: « Ce bon est valable pour un séjour dans nos logements, pas
      pour le bain nordique. » or « Ce bon est valable pour un bain nordique, pas pour un séjour. »
      (the resource's name is read).
    - The check lives in the plugin's `apply`, which receives the consumer's kind (`lodging` from
      the booking engine, `resource:<id>` from the bath page).
13. **A `resource` voucher guarantees its contents once paid.**
    - It covers its band, its minutes and its options whatever the prices become.
    - It is used **once**. The first booking settles it whole, and the voucher reads « Utilisé ».
14. **Changing band** (revised 2026-11-18).
    - A **day** voucher may book a slot that runs into the evening. The engine prices the covered
      slices that fall after `hourlyEveningStart` at the evening rate, with their degressivity rank,
      and the remainder is the difference with the day price the voucher covers.
    - An **evening** voucher is offered evening slots only: a session starting at or after
      `hourlyEveningStart`. The evening-to-day direction does not exist and is not modelled.
    > *Amended 2026-11-27 by `specs/gift-vouchers/gift-voucher-week-weekend-and-print.md` rules 15-17: **every slot is offered, in every direction** — an evening voucher on a day slot, a week voucher on a weekend slot. A slot that costs more than the voucher's value owes the difference, named by what costs more (« Supplément soirée », « Supplément week-end », « Supplément soirée week-end », « Supplément créneau »); one that costs less gives one drink, whatever the gap; an evening-weekend voucher on a free day-week slot gives 2 h and a drink. The sentence above about evening vouchers offered evening slots only is withdrawn.*
15. **Unused value is traced.** When part of a voucher is not used — an option the operator marks
    « non pris » in the arrival SAS — nothing is kept as a balance. The settle movement records the
    unused part and its value at the day's prices. The admin detail shows « Écart non utilisé : … »
    so the owner can offer a small gift in return.
    - **As built (step 5)**: the plugin's `ctx.prepaid` declares an optional `unused({ ref, label, valueCents })`, called
      by the core's `prepaidSources.unusedFor` when the operator marks a line « non pris » on the outside visit; the
      plugin writes `gift_voucher_unused` (the ledger's `kind` constraint cannot take a new kind on an existing
      database), the admin detail reads `unusedCents` / `unused`. Nothing is kept as a balance.

*Amended 2026-11-27 by `specs/gift-vouchers/gift-voucher-week-weekend-and-print.md` rules 15-16: a slot that costs less than the voucher's value leaves its difference traced under the label « Écart de créneau » (the unused value of that booking, recorded in the same transaction as the booking and shown on the voucher's detail as « Écart non utilisé »); the voucher is settled whole and the difference is never kept as a balance.*

### 3.C The giver's tunnel

16. The purchase page shows the campaigns on sale, grouped by kind: `resource` (the nordic bath) first, then
    `lodging` (the stay) — owner decision of 2026-12-04, connector 1.32.0; the stay came first before.
    - Arriving by a campaign's permanent link (rule 9) opens that campaign directly.
    - A `lodging` campaign opens the existing free-amount page, unchanged: amount, ideas, « Prix
      indicatifs, susceptibles d'évoluer. »
17. A `resource` campaign shows:
    - its public title;
    - the included time and band, with the hours read from the resource;
    - the included options;
    - the extra time, when offered, in steps of `slotDuration`;
    - each add-on with a quantity.

    Every change asks the server for the price (`POST /public/v1/gift-vouchers/offer/price`), which
    answers the lines, the total incl. VAT and the VAT per rate. Extra time is priced by the engine
    in continuation of the included minutes (its degressivity ranks follow on). The page shows the
    server's answer only.
    - **A session line names its band, never hours** (fixed 2026-11-24): the voucher has no date, so
      the server's line reads « Jour · 1 h × 50,00 € », not the placeholder « Jour · 11:00–12:00 »
      it was priced on.
    - **The wording follows the kind** (fixed 2026-11-24): a `resource` campaign's intro and preview
      read « Valable N mois à compter du paiement, pour une séance à réserver en ligne. » — never the
      lodging wording « Un montant au choix… en une ou plusieurs fois », which a voucher settled
      whole in one session would contradict.
18. The giver fills « Prénom » and « Nom » of the recipient (both required, amended 2026-11-26 by `specs/site/site-outside-resource-booking.md` rule 32), « De la part de », a message, and an e-mail. They accept the terms of
    the voucher's activity (rule 37) and pay. There is no field for the merchant card number.
19. **Nothing exists before the payment** (unchanged rule of `specs/gift-vouchers/gift-vouchers.md`).
    - The order is priced again by the engine at the moment of the payment link. The link lives one
      hour.
    - No voucher, no code and no booking exist before the bank confirms the payment.
    - A confirmation that arrives after the link was withdrawn still issues the voucher, at the
      price the order fixed.

### 3.D The receipt mail and the PDF

20. When the payment is confirmed, the giver receives one mail. *(Amended 2026-11-28, loop R2, RR2-9: the English version says its dates in words — « Valid until 15 February 2027. », « Date: 28 November 2026 » — through `voucherRules.formatEnDate`, never raw ISO. Test: `gift-voucher-mail-english-dates.unit.test.js`.)* This is the automatic exception of
    `specs/emails/no-automatic-email-without-approval.md`, extended. The mail contains:
    - The greeting, the public title of the campaign, « Pour … de la part de … ».
    - **The code**, in large type.
    - Under the code (wording revised 2026-11-18): « Le PDF joint s'imprime tel quel. Si vous avez
      la carte du commerçant, vous pouvez aussi recopier le code dans l'encart blanc. »
    - **What the voucher contains**: the same lines as the PDF's back.
    - **An invoice-style recap of the payment**: date, voucher number, each line with quantity and
      price incl. VAT, the total incl. VAT, and « dont TVA » per rate. The amounts appear here and
      only here.
    - The validity date.
    - **The PDF attached.**
21. **The PDF is two-sided A6**, 105 × 148 mm with 3 mm bleed, and shows **no amount** for a
    `resource` voucher.
    - **Front**: the voucher front picked for the campaign, as uploaded, with nothing added. It covers the
      trim (105 × 148 mm) at its own proportions, exactly as the website shows it — never enlarged to
      cover the bleed, which cut about 4 mm off its top and bottom until 2026-11-27. The 3 mm of bleed
      mirror the visual's edges, so a cut slightly off the trim still shows the picture going on.
    - **Back**, drawn by GuestFlow in the look of the cards (logo from the company settings):
      - « Pour l'utiliser »;
      - the QR code, beside « Scannez pour réserver votre cadeau ou suivez ce lien : » and the short
        link;
      - « Votre bon comprend : » with the frozen contents, written generically;
      - for a lodging voucher only, « Un séjour dans nos logements, d'une valeur de 150,00 € » (Q2);
      - « Pour … de la part de … » and the message;
      - the code;
      - « Valable jusqu'au … »;
      - the legal mention and the website (rule 50).

    The page shown after the payment draws the same voucher (fixed 2026-11-24): for a `resource`
    voucher, its title and the frozen contents read by the server (`kind`, `title`,
    `contentLines` of the order status), never its amount, and « Valable jusqu'au …, pour une
    séance à réserver en ligne. ».
22. The QR code of the PDF points to the redemption page with the code in the URL fragment
    (`#bon=<code>`, never sent to a server). The printed link is `/<base>/utiliser` (rule 9).

### 3.E The recipient's page « Mon bain »

23. A new WordPress block « Utiliser un bon cadeau » (shortcode `[guestflow_gift_voucher_use]`)
    serves the redemption.
    > **Amended 2026-11-25 by `specs/site/site-outside-resource-booking.md` rules 1, 2 and 18**: the redemption is a code field of the
    > « Réserver une séance » tunnel (`guestflow/session-booking`); « Utiliser un bon cadeau » remains as an alias drawing that
    > tunnel. The server calls below are unchanged, and gain `people`, `firstName`, `lastName` on `use/confirm` and `dueCents`,
    > `evening` per slot on `use/slots`.
    - Opened from the QR code, it reads the code from the fragment and asks the server at once.
    - Opened from the typed link, it shows one field « Code du bon » with the existing pre-check
      (`assets/voucher-code.js`), then the same request.
    - A `lodging` code sends the visitor to the booking engine with `#bon=<code>`. A `resource` code
      stays on this page.
24. The server answers with the voucher's frozen contents, the giver and recipient names, the
    validity date, and the add-ons and extra time the recipient may buy (rule 27). The page lists
    the contents first, under « Votre bon comprend », before any choice.
25. *(Amended 2026-12-08: the slot step is the grid **plus** the starts chained to another use — its reset end, or one reset before it — `specs/resources/session-start-after-reset.md`.)* The slots come from the server (`POST /public/v1/gift-vouchers/use/slots`, the code in the body
    so it never sits in a log).
    - They are built from the resource's opening days, opening hours, slot step, capacity, turnover,
      existing bookings and holds, and bounded by the resource's booking horizon (rule 51).
    > *Amended 2026-11-27 (week-weekend spec rules 15-17, §4.4 of this spec): the tags are `in`, `supplement`, `drink`, `twoHoursDrink` and `twoHours`; a slot answer also carries `supplementLabel`, `dueCents`, `evening` and, for a doubled slot, its doubled `end`; `/use/confirm` takes the `end` the recap showed and refuses with `RECAP_CHANGED` when it no longer holds.*
    - Each slot is tagged by the server: « Inclus » when it fits the voucher's band, or
      « + x € soirée » with the engine's supplement.
26. Choosing a slot asks the server for the recap: the included lines, the supplement, the added
    time and the added options, and the total still to pay.
27. **The recipient can add bath time** in steps of `slotDuration`, while the session ends by
    `closeTime` and the resource stays free, and any add-on of the campaign not already in the
    voucher. The engine prices each added slice at the rate of its band and with its degressivity
    rank, continuing the voucher's minutes (rule 44).
28. The recipient gives an e-mail and a phone number, and accepts the activity's terms (rule 37).
29. **Nothing is booked before the payment, except a 15-minute slot hold** (owner decision of
    2026-11-18, the one exception to « nothing is held before payment »).
    - When nothing is due, the confirmation creates the outside booking at once (`resource_bookings`,
      external rates, standalone sale with the voucher's lines) and settles the voucher.
    - When a remainder is due: the slot is held for **15 minutes**; the voucher is held for the same
      quote; a sale link valid for those 15 minutes is minted for the remainder.
    - On the bank's confirmation, the server books the slot and settles the voucher in one
      transaction. When the 15 minutes lapse unpaid, the hold and the link are withdrawn, and the
      slot and the voucher are free again.
    - A payment confirmed after the hold lapsed, when the slot is no longer free, opens a refund
      line and the voucher stays intact. When the slot is still free, the booking is made.
    - *Since 2026-11-28 (loop round 2 RR2-4):* the held slot also blocks a **fiche save** — a fiche session placed on it is refused
      (`resources/hourly-resource-quantity-and-sas-scheduling.md` rule 40), so the visitor who paid is not refunded for a slot the operator took meanwhile.
    - The hold blocks the slot in every availability read: planning, guest app, « Mon bain ».
    - *Amended 2026-11-28 (loop M2):* a payment the plugin cannot honour while the use is still held (the amount differs from the remainder, the slot or the composition changed, the voucher was
      cancelled) flags the money « à rembourser » **and** gives the slot and the voucher back in the same transaction (`useService.unhonoured` → `hook.release` + `redemption.releaseUse`), as a
      lapse does; the guest's money is refunded on its payment, and the recipient can choose another time with the same voucher. A use already lapsed holds nothing, so nothing more is released.
      Test: `gift-voucher-use-refused-releases.unit.test.js`.
30. The voucher's lines become lines of the booking's standalone sale, paid by the voucher's
    prepaid tender (`specs/payments/mixed-method-payments.md` §3.15). The remainder becomes a card line, so
    accounting sees the voucher money once, never twice.
31. A confirmation mail goes to the recipient's e-mail: date, hours, address, what is included, what
    was paid. It is an automatic mail, in the same exception as rule 20, because it answers the
    recipient's own action. *Amended 2026-11-30 (`specs/emails/outside-stay-email-log.md`):* its words are the stored template `voucher_use_confirmation`, it leaves in the language of the page the bath was booked on (`gift_voucher_uses.language`), it is recorded in « Historique des emails » (with « Renvoyer ») and a failure is told to the operator.
32. Refusals, each with its sentence: unknown code; code with a typing error; voucher expired (with
    its date); voucher already used (with its date); voucher of the other kind (rule 12); voucher
    cancelled; slot no longer free; session past `closeTime`; date beyond the horizon (rule 51);
    five wrong attempts (the existing limit).
    - **As built (step 5)**: `POST /use`, `/use/slots`, `/use/quote`, `/use/confirm` of the plugin's `useService`
      (`controllers/publicUseController.js` only parses, guards and answers). The code is always in the body; the first
      read and the confirmation ask for the signed proof of work, every call that reads a code is behind the same
      per-visitor limits as `/check` (a typing error is never counted). `quote` takes `start` as
      `YYYY-MM-DDTHH:MM`. A voucher already used says its date (« Ce bon a déjà été utilisé le … ») and an expired one
      its date; a cancelled one says so. A recipient coming back finds a voucher held by one of its own pending uses; a
      second confirmation replaces the pending one.
    - **The 15-minute hold, as built**: the slot hold is `resource_booking_holds` (hourly-resources); the voucher hold
      is a `hold` movement keyed `hold:use:<use>` for the whole balance (a voucher is used once and settled whole,
      rule 13), released under the usual `release` key or turned into `redeem:use:<use>`. The use itself is
      `gift_voucher_uses` (`held`, `booked`, `lapsed`, `refund_owed`); the `uses-lapse` job (every minute) lapses a use
      past its 15 minutes. The remainder's link is a `giftVoucherUse` basket (`ctx.paymentBasket`), 15 minutes.
    - **Late payment, as built**: a payment confirmed after the lapse is booked again when the slot is still free (the
      voucher is held again first); when the slot was taken, the voucher used elsewhere or the amount differs, the
      callback answers `refundOwed` and the core flags the payment link « à rembourser » — the core's own refund line
      for a basket payment it cannot honour, already listed by its journal. `gift_voucher_refunds` stays the line of a
      cancelled voucher (rule 54); a use never opens one. The voucher stays intact.

### 3.F The merchant card

33. When a campaign has a merchant card front, its page offers the printable PDF (rule 49).
    > *Amended 2026-11-27 by `specs/gift-vouchers/gift-voucher-week-weekend-and-print.md` rules 19, 21: the back is redrawn on white with one rectangle for the code (no guide cells), and the front carries « à partir de » and the campaign's lowest price in the corner it chose (or none); « Imprimer… » lays 1 to 8 cards per A4 sheet (rules 22-27).*
    - The PDF is A6 two-sided, with 3 mm bleed and crop marks.
    - **Front**: the picked front.
    - **Back**, drawn by GuestFlow:
      - « Pour offrir ce bon »;
      - the QR code to `/<base>/offrir/<slug>`, with the printed short link;
      - four steps: 1 « Scannez pour choisir la formule », 2 « Paiement sécurisé en ligne »,
        3 « Recopiez ci-dessous le code reçu par mail », 4 « Faites plaisir, offrez la carte »;
      - **a white box « Code du bon »** (enlarged 2026-11-18): the full width of the text block and
        at least 22 mm high, with four guide cells for the four groups of the code, so 19
        handwritten characters fit at a comfortable size;
      - a framed inset for the recipient: « Vous avez reçu cette carte ? Rendez-vous sur
        <`/<base>/utiliser`> et saisissez le code ci-dessus pour réserver. » (no QR code);
      - « Valable <validity> mois à partir du paiement. », read from the campaign;
      - the legal mention and the website (rule 50).
34. The card carries no number and no amount.

### 3.G Preparation and arrival

35. **The bath's planning card** of an outside booking paid by a voucher shows, under the client's
    name, the badge « Bon cadeau » and **every option to prepare**: the voucher's, the add-ons
    bought by the giver, and those added by the recipient. The list is built by the server. The
    planning card is the preparation ticket.
36. **The mini SAS « Arrivée »** of that booking shows, above « Proposés à l'arrivée », a section
    « Compris dans le bon cadeau » with the same lines marked « Réglé par bon ». The recap counts
    them as already paid. Each line can be marked « non pris » (rule 15).

### 3.H Terms per activity

37. **The core terms become one document per activity** (revised 2026-11-18).
    - The existing document is the `lodging` activity. A plugin declares another activity:
      hourly-resources declares `resource` (« Bain nordique et activités »).
    - Every activity is **stored and managed exactly like the lodging terms**: the same draft, the
      same versioned, insert-only publication with its variables, French and English, the same
      settings page (Réglages → Conditions générales, one tab per activity), the same public route
      (`/public/v1/terms?activity=`).
    - Every acceptance lands in the **same record** `terms_acceptances`, with its activity and its
      subject: a reservation, a voucher order, or an outside booking. It keeps the version, the time,
      the IP, the user agent and the channel, and it appears in the subject's history.
    - The acceptance is required, with the existing refusals `TERMS_NOT_ACCEPTED` /
      `TERMS_OUTDATED`:
      - on the site, at a voucher purchase (the voucher's activity) and on « Mon bain »;
      - **in the guest app**, when the cart holds a resource of an activity whose current version
        the reservation has not accepted yet: a checkbox and the link to the text, before the order;
      - for a payment link sent by the operator (rule 41), the mail carries the link to the text and
        the payment page states that paying accepts it; the acceptance is recorded at the payment
        with the channel « lien de paiement ».
    - *(The move of the voucher orders' own `termsVersionId` / `termsAcceptedAt` columns into
      `terms_acceptances` has run in production and was deleted, 2026-12-18; specs/tech/prune-run-migrations.md.)*
38. **The first `resource` text** is drafted with this spec, in French and English (owner's review of
    2026-11-18):
    - object; booking and payment; course of the session and late arrival (30 minutes tolerated);
      postponement (free once up to 48 h before) and no-show; weather and safety (suspension on
      storm, strong wind or an orange weather warning, with a postponement offered);
    - **health**: hot water, contraindications and the client's declaration; **the bath is heated
      with wood: the stove is burning hot and can cause burns on contact**;
    - **participants**: the bath welcomes **8 people** at most; it is **not recommended for
      children under 12**; **minors are under the entire responsibility of their parents**;
    - hygiene and behaviour; belongings and damage;
    - gift vouchers: validity, used once, contents guaranteed, no cash; withdrawal (rule 39);
    - claims and applicable law.

    Removed on the owner's review: the clause on alcoholic drinks and the consumer mediator clause.
39. **Withdrawal right.**
    - A voucher bought online with no date is withdrawable for 14 days while unused (art. L221-18;
      the exception of L221-28 12° covers only a dated leisure service). The terms say so.
    - The admin cancellation (rule 54) follows from it.
    - Once a slot is booked, the exception of L221-28 12° applies.

### 3.I WordPress, with or without the plugin

40. The WordPress connector keeps working with the plugin off or absent.
    - The voucher blocks render **nothing**, not an error, when GuestFlow answers
      `PLUGIN_INACTIVE`.
    - The booking engine hides its « Bon cadeau » field, as today, when the quote lists no prepaid
      kind.
    - The permanent paths redirect to the home page.
    - The connector's settings page reads the plugin's state and says « Bons cadeaux inactifs dans
      GuestFlow », without blocking the other blocks.
    - Only the plugin's activation enables the voucher routes of the public API.

### 3.J Back-office vouchers

41. **« Nouveau bon » is a page as rich as the site** (revised 2026-11-18).
    - It offers the same choices as the giver's tunnel, in the same order and a close layout: a
      campaign on sale or « Sur mesure » (rule 46); the band and included time read from the
      campaign; the extra time; the add-ons with quantities; « Prénom » and « Nom » of the recipient (both required, `specs/site/site-outside-resource-booking.md` rule 32), « De la part de », the
      message, the e-mail; the server's recap with the VAT per rate.
    - **It takes the same server path as the site** (rule 52): the same offer payload, the same
      pricing call, the same order and issuance code. Nothing is computed or re-described on the
      page.
    - It then offers three outcomes:
      - **« Payé »** with the means of payment from the core list. The voucher is issued at once.
      - **« Offert »**: issued at no charge. No sale and no VAT are recorded. The ledger reads
        « Offert par l'établissement » with the operator's name. Its use is booked as a discount
        of the booking, never as money received (Q4).
      - **« Envoyer un lien de paiement »**: an order is created as a site order would be, and a
        mail with the 1-hour link is sent **on the operator's click**. Once paid, the order follows
        the standard path: voucher issued, receipt mail, PDF. Unpaid, it is discarded as a site
        order.
    - The giver's e-mail is optional for « Payé » and « Offert », mandatory for the link.
42. The admin list gains the columns « Campagne », « Contenu » and « Utilisé le » (with the
    booking), a filter by campaign and kind; the detail shows the frozen contents, the unused part
    (rule 15), the booking and its fiche (rule 53). The rest is unchanged.

### 3.K Degressive hourly pricing in the engine (added 2026-11-18)

> **Superseded** 2026-11-24 by `specs/resources/hourly-extra-hour-rates.md`: the percent-per-rank table below is withdrawn
> in favour of a price for the following hours, per audience and band. The rule numbers stay (they are identities).

43. **A resource may carry a degressivity table by hour rank**: `[{ fromHour, percent }]`, for
    example `[{ fromHour: 2, percent: 10 }, { fromHour: 3, percent: 20 }]` — the 2nd hour at −10 %,
    the 3rd and the following at −20 %. Empty means linear, as today.
    - It is edited on the resource's form, beside its rates, and read by the engine's hourly family.
    - It applies **everywhere the resource is priced** (owner decision of 2026-11-18): outside
      customers, vouchers, the guest app, the reservation fiche and the SAS. It is a rule of the
      resource, not of the vouchers.
    - Percents are integers from 0 to 100, `fromHour` strictly increasing from 2. A wrong table is
      refused with the sentence of the faulty row.
    - It belongs to the hourly resources shown on the planning card (the banded, slot-walked
      pricing). A flat hourly resource without a planning card has no table, and the form does not
      offer one.
    - A price shown for one isolated slot (a slot grid's unit price) is the first hour's; the
      session's total, priced by the engine, carries the ranks.

    > **Superseded** 2026-11-24 by specs/resources/hourly-extra-hour-rates.md (rules 1, 5, 7).
    >
    > **Sans test** — the percent table is withdrawn; its replacement is covered by `specs/resources/hourly-extra-hour-rates.md` rules 1, 5 and 7.
44. **Each slice takes the rate of its own band, then the discount of its rank.**
    - The engine walks the session in steps of `slotDuration` (`priceMinutes`), as today. The rank
      of a slice is the hour of the session it falls in, counted from the session's start (or from
      the voucher's first minute when time is added to a voucher).
    - A slice starting before `hourlyEveningStart` takes the day rate, after it the evening rate —
      of the customer context (guest or outside) — then the percent of its rank.
    - Example, outside rates 50/70 €/h, evening at 20:00, table above: 18:00–21:00 is 50 + 45
      + 56 = 151 €.
    - Free minutes (« 1 h offerte ») take the first ranks. Their value keeps today's rule (day rate).
    - Rounding: each slice to the cent, the line as the sum; the per-band breakdown of
      `roundedBands` keeps adding up to the gross.

    > **Superseded** 2026-11-24 by specs/resources/hourly-extra-hour-rates.md (rules 2, 3): the rank now picks a rate, not a percent.
    >
    > **Sans test** — replaced by `specs/resources/hourly-extra-hour-rates.md` rules 2 and 3.
45. The evening supplement of a day voucher (rule 14) is the engine's price of the covered evening
    slices minus their day price, both at their rank. No reverse case.

    > **Superseded** 2026-11-24 by specs/resources/hourly-extra-hour-rates.md (rule 4): the supplement is still the engine's evening price minus
    > its day price, the ranks now pick the rate of each slice.

### 3.L One-shot vouchers (added 2026-11-18)

46. **« Sur mesure »** composes a single voucher on the fly, for a phone customer for example.
    - The composition editor of rule 4 opens inline in « Nouveau bon »: elements, tariff modes,
      minutes, options, add-ons offered to the recipient, validity, visuals.
    - It is stored as a campaign flagged `oneShot`, never on sale, never in the public offer, not
      listed among the campaigns, and bound to its only voucher. So it follows exactly the same path
      for pricing, payment (the three outcomes of rule 41), mail, PDF, redemption and accounting.
    - The voucher detail shows « Bon sur mesure ».

### 3.M Visual library (added 2026-11-18)

47. **A page « Visuels »** of the plugin lists the uploaded visuals: thumbnail, name, use (voucher
    front, merchant card front, or both), the campaigns that use it, the vouchers still valid that
    carry it.
    - **Add**: JPEG or PNG, A6 portrait ratio within 2 %, at least 1240 × 1748 px (300 dpi); a
      smaller or misshapen image is refused with its measured size. Stored as received, never
      recompressed for print. At most **4.5 MB** (`MAX_UPLOAD_BYTES`, `visualImages.js`, 2026-12-17): two
      visuals and the JSON always fit the 10 MB recipe of rule 10, so every campaign exports into a recipe
      the import takes back. Past it: « Image trop volumineuse (4,5 Mo au plus). »
    - **Edit**: rename; replace the image, which creates a new version.
    - **Delete**: refused while an on-sale campaign uses it (the sentence names the campaign);
      otherwise it leaves the library.
    - The campaign editor and « Sur mesure » pick from this list and can add a new visual without
      leaving the page.
48. **Issued vouchers keep their visuals.**
    - A voucher records the visual versions it was issued with. Replacing or deleting a visual never
      changes a voucher already issued.
    - A version is kept on disk while at least one voucher carrying it is still valid and not used,
      so its PDF can be downloaded and its mail resent. Once none is left, the file is purged.
    - For a voucher used, expired or cancelled, « Télécharger » and « Renvoyer le mail » are not
      offered.

### 3.N PDF downloads, resend, print quality (added 2026-11-18)

49. **Downloads.**
    - The campaign page offers « Carte commerçant (PDF imprimeur) »: A6 two-sided, 3 mm bleed, crop
      marks, the front embedded at its uploaded resolution (no resampling) and placed as in rule 21
      (on the trim at its proportions, bleed mirrored), text and QR as vectors,
      fonts embedded. Downloading it locks the slug (rule 9).
    - The voucher fiche offers « Télécharger le bon » (the same PDF as the mail) and « Renvoyer le
      mail » (to the giver's e-mail or another typed one), for a voucher valid and not used
      (rule 48). Each resend is written to the voucher's history.
50. **Every printed back** — voucher and merchant card — carries:
    - the legal mention **« Ne pas jeter sur la voie publique. »**, set vertically along the right
      edge, inside the safe area;
    - **the website** of the company settings (`siteOrigin`), at the bottom, beside the company name
      and town.

    The fronts stay the uploaded visuals, untouched.

### 3.O Booking horizons (added 2026-11-18)

51. **How far ahead the public may book is a setting**, never a constant (owner decision of
    2026-11-18).
    - **Lodging**: Réglages → Établissement (section « Réservation en ligne » — there is no separate
      « Réservations » page), « Horizon de réservation en ligne », default **12 months**, whole
      months from 1 to 36. It replaces the hard-coded 730 days of `website-booking`, and bounds the booking
      engine, its availability calendar, the next-availability search and the redemption of a lodging
      voucher.
    - **Resources**: on each resource's form, beside its opening hours, « Réservable jusqu'à »,
      default **3 months**. It bounds « Mon bain », the outside bookings on the site and the guest
      app (which also stays within the stay).
    - The back-office is never bounded.
    - The pickers stay quick over a long horizon: a row of month chips to jump to a month, a month
      grid with the days beyond the horizon disabled, and « Prochaine disponibilité ». The server
      refuses a date past the horizon with « Réservable jusqu'au … ».
    - **As built (step 3)**: the limit is « today + N months » on the server's clock (Europe/Paris)
      in `utils/bookingHorizon.js` (core module `bookingHorizon`, SDK 2.33.0). The public availability
      answer carries `horizonUntil`; its window and the next-availability search stop there; a stay
      or a window past it is refused with the sentence (French or English, per the visitor's
      language) on the `beyondHorizon` reason. A resource's horizon (1 to 24 months) bounds the
      scheduler's slots (`closed` past it) and is read through `horizonUntil(resource, now)` of the
      hourly-resources plugin; the guest app's slots answer carries it. `MonthJumpCalendar` is the
      generic picker; the WordPress calendar draws its own month chips from `horizonUntil`.

### 3.P Outside-booking fiche (added 2026-11-18)

52. **One path for the site and the back-office.** The plugin's `offerService` builds the offer
    payload (campaigns, their contents, labels, hours, add-ons), prices through the engine, creates
    orders and issues vouchers. The public controllers and the admin controllers are thin wrappers
    that call it: the public side adds the site key, the proof of work and the per-visitor limits;
    the admin side adds the session and the « Payé » / « Offert » outcomes. Neither re-implements a
    rule.
53. **A fiche for each outside booking** (hourly-resources, generic: it names no voucher).
    - Page « Fiche passage », reachable from the planning card, the visit's SAS and the voucher
      detail. `PageActionBar` with the title, back, and the SAS action.
    - It shows the client (name, e-mail, phone, linked client if any), the session(s), the sale's
      lines with what paid each (« Réglé par bon cadeau », card, cash…), the payments and the refund
      lines, the terms accepted (activity, version, date), the arrival or the no-show.
    - **History**: every event of the booking is written to `standalone_sale_history` and shown
      newest first: created (by whom, from which channel), slot held, paid, prepaid tender applied,
      terms accepted, moved, arrival, option marked « non pris », no-show, cancelled, refund line
      opened or settled.
    - Mobile: one column, history below.
    - **As built (step 5)**: `GET /api/resource-bookings/:id/fiche` (administrator) → `{ fiche: { booking, client,
      sessions, lines (with `paidBy`), totals, payments, refunds, terms, arrival, history } }`. Events written to
      `standalone_sale_history`: created, slot held, prepaid tender applied, paid (core), terms accepted
      (`ctx.terms.accept` `onAccepted`), moved, arrival, « non pris », no-show, cancelled and refunds (core). Only a
      booking made through the generic offer `bookOutside` writes « created » and « slot held ».
    - **As built (step 6b)**: client page `OutsideBookingPage` at `/passages/:bookingId` (admin, no nav item); the planning card shows `badges` and `options` and « Ouvrir la fiche »; the arrival dialog shows `prepaidSections` above « Proposés à l'arrivée » with a « Non pris » button (confirmation first, `POST …/visit/lines/:lineId/not-taken`) and « Ouvrir la fiche » from the planning page.

### 3.Q Cancelling a voucher (added 2026-11-18)

54. **« Annuler le bon »** on a voucher that is active and not used.
    - **Within 14 days of the payment** (rule 39): a confirmation dialog names the voucher and the
      amount to refund.
    - **After 14 days**: a forcing dialog states that the withdrawal period is over and asks the
      operator to confirm a goodwill cancellation; the reason is mandatory.
    - In both cases the voucher becomes « Annulé », every hold is released, and **a refund line**
      is opened for the paid amount (for a lodging voucher partly spent, its remaining balance): it
      reaches the accounting export as a refund dated the cancellation day through the plugin's
      journal contribution, and stays « à rembourser » until the operator marks it settled once the
      transfer is made. The refund itself is manual; GuestFlow makes no transfer.
    - An « Offert » voucher opens no refund line.
    - Every step is written to the voucher's history with the operator's name.
55. **A bath voucher can be bought entirely on the website**, from a campaign link or from the
    voucher page, with no action of the operator: priced, paid, issued, mailed.

### 3.R How the printed cards, the mail and the cancellation were built (added 2026-11-18)

56. **The mail is built from the voucher, so its template settings go.** The plugin no longer
    declares `mailSubjectFr/En`, `mailBodyFr/En` (the amount in an operator template contradicts
    rule 20) nor `bookingUrl` (the QR code points to `<siteOrigin>/<base>/utiliser`). `linkBase`
    (default `bon-cadeau`, one lowercase segment) is a plugin setting. The website printed on the
    cards is `publicSiteOrigin`; with none set, the PDF and the mail are refused (`NO_SITE_ORIGIN`).
57. **The recap of the mail reads frozen lines.** An order and its voucher keep, in `contents.lines`,
    the priced lines (label, quantity, unit and total incl. VAT, VAT rate) the engine answered when
    the order was priced; the recap and « dont TVA » read them and the voucher's `vatLines`, never
    the engine again.
58. **Cancellation details.** A voucher with any redemption, or expired, cannot be cancelled
    (`VOUCHER_ALREADY_REDEEMED`, `VOUCHER_EXPIRED`). The refund line is the balance left once the
    holds are released. The 14 days run from the Paris day of the payment, inclusive. Marking a
    refund settled is written to the history as « Remboursement effectué » with the operator's name;
    the journal receives a plugin's refund as `role: 'refund'` with one VAT rate per sale line.
59. **A campaign goes on sale with a voucher front** (rule 7): without one it is refused
    « Face du bon : un visuel est nécessaire pour mettre la campagne en vente. » A draft and a
    one-shot need none; a one-shot without a front draws a plain front with the company name. The
    migrated lodging campaign keeps its state until it is next edited.
60. **Terms and the public offer.** Each campaign of `GET /offer` carries the `termsVersionId` of its
    activity; a composed campaign whose activity has no published version is left out of the public
    offer and refused at the order (`TERMS_UNPUBLISHED`). The operator's payment link records the
    acceptance at the payment (`payment-link`); the mail of the link says « Le paiement vaut acceptation
    de nos conditions générales de vente : » and links the current version of the activity's text
    (`<siteOrigin>/cgv/?v=` for the lodging, `?activity=<key>&v=` for another activity).
    `/offer` (per campaign and for the lodging) and `/use` also answer `termsVersion`, the version
    number the CGV page pins: the site's links read `?activity=<key>&v=<termsVersion>`, never the
    internal id, which no longer matches the number once each activity numbers its own versions.

61. **The back-office price follows the money-dialog contract** (`specs/plugins/plugins-phase-1-sdk.md` rules 54, 58; added
    2026-11-22, CI of PR #1055).
    - « Nouveau bon » asks the price of what changes it only: a campaign with its extra time and add-ons, or a free
      amount; a « Sur mesure » is priced on its composition alone (`/campaigns/preview-price`), so its validity, its
      visual and the recipient's add-ons never ask the server again. Their refusals come at « Créer le bon ».
    - « Créer le bon » is enabled only on a fresh price for the offer on screen.
    - A failed price says why; « Réessayer » only when retrying can help (no answer, 5xx, 408, 429); a refusal shows its
      reason alone (`PreviewFailure`). The page and the campaign editor's preview keep the focus in place when a control
      goes (`FocusKeeper`).
    - « Nouveau bon » is a member of the generated money-dialog harness (`moneyDialogs.invariants.voucher`); the campaign
      editor previews a price but sells and collects nothing, and is listed as such.

### 3.S The voucher front on the website (added 2026-11-24)

62. **The site shows the front the campaign sells, read from GuestFlow** (owner request of 2026-11-24).
    - Each campaign of `GET /offer` carries `visual: { versionId, width, height }` — the current version
      of its voucher front (rule 7) — or `null` when it has none. Nothing about the picture is written
      in WordPress: changing the campaign's front in GuestFlow changes the site at the next offer read,
      for every campaign present and future.
    - `GET /public/v1/gift-vouchers/campaigns/:slug/visual?v=<versionId>` answers that front as a web
      JPEG (720 px wide, EXIF orientation applied), cached for a year as immutable: a new version is a
      new address. Only the front of a campaign on sale, never a one-shot's nor a merchant card's;
      anything else is 404 `VISUAL_NOT_FOUND`. The print file is never served.
    - The WordPress plugin proxies it at `/wp-json/guestflow/v1/gift-vouchers/campaigns/<slug>/visual`,
      keeping the cache headers, so the browser never talks to GuestFlow.
    - > **Amended 2026-11-25 by `specs/site/site-outside-resource-booking.md` rule 20**: the card stands straight (no `rotate(-1deg)`);
      > its entrance keeps the fade and the rise, and none under `prefers-reduced-motion`.
    - The block draws **the whole front** (owner choice of 2026-11-24, after the mock-up offered the upper
      part only): a small whole card on each campaign of the chooser (decorative: the title stands beside
      it), and the full A6 card at the head of the form (above the title on a phone, a column beside the form once the block is 600 px
      wide). The alternative text is the campaign's title. A picture that fails to load is removed, never
      drawn broken; a campaign without a visual is drawn as before. Where the card shows is the owner's choice of
      2026-11-24: the whole card, with a thumbnail on every offer of the chooser as well as the card in the form.
    - > **Amended 2026-11-26 by rule 66**: the card at the head of the form is the whole card, front and
      > back, which turns; its column is 400 px on a wide block and sticky under the theme's header.
    - The recap of a session campaign names the band and its duration, never a clock time: the session's
      hour is chosen later by the recipient (rule 17, fixed 2026-11-24).

### 3.T The offer switcher (added 2026-11-25)

63. **An open campaign is headed by an offer switcher, not by a « Choisir une autre offre » link** (owner
    decision of 2026-11-25, variant « C » of three mock-ups, the others being « A » a styled back link and « B » a breadcrumb).
    - Shown only when more than one campaign is on sale (the condition of the former back link): a `nav`
      named « Votre cadeau » (EN « Your gift ») holding one button per campaign, in the chooser's order
      (resource first, then lodging — rule 16), each with the campaign's thumbnail (lazy, rule 62), its title and
      its price (`money(totalCents)` for a resource campaign) or « Montant au choix » for lodging.
    - The open campaign's card carries `aria-current="true"` (accent border, inset ring, dot, warmer
      background) and does nothing on click; any other card opens its campaign in place through
      `open(slug, true)`, the one entry point of rule 16. The chooser stays the landing view; the back link
      and its string `gvOtherOffer` are gone. Browser history and `#campagne=` behave as before.
    - On a block narrower than 520 px the row scrolls horizontally with scroll-snap, each card 72 % wide so
      the next one peeks, and the open card is brought into view by setting the row's `scrollLeft` (the
      page never scrolls). Targets are 44 px at least; focus ring, press feedback and
      `prefers-reduced-motion` follow the block's other cards. Colours come from the plugin's theme
      variables, not from the host's palette.
    - On a wider block the cards wrap onto further lines instead of scrolling: a hidden scrollbar would
      leave a mouse without a wheel no way to reach the cards past the edge.
    - Opening a campaign from the switcher moves the focus to the new current card (without scrolling the
      page), since rebuilding the form destroys the button that had it.

### 3.U The extras, folded and priced (added 2026-11-25)

64. **What can be added to a voucher sits in one fold, closed by default, and each choice shows its
    price read from GuestFlow** (owner request of 2026-11-25; the owner's four choices are the four bullets below).
    - **One fold holds the extra time and the add-ons together** (owner choice 1). It is closed on every
      first draw and only the visitor opens it; it is not drawn when a campaign offers neither.
    - **Closed, its head says what is inside** (owner choice 2): « N disponibles · dès X € », where N
      counts the add-ons plus the extra time and X is the lowest price among their first steps; once
      something is chosen, the names chosen (with « ×n » past one, and « +1 h » for the extra time),
      ellipsed when too long, then « + Y € », Y never ellipsed, and a badge with the number of lines
      chosen. Y is `extrasCents`, a figure the price request now answers (the extra time and add-on
      lines of rule 17's recap, summed by the server); while that answer is pending, the head shows
      « … » in its place. The page adds no money.
    - **Each line shows its price** (owner choice 3): unchosen, the price of one step — « 12 € l'unité »,
      « 6 € par personne », « 25 € par tranche de 30 min »; chosen, the line's price for that quantity —
      « 2 × 12 € = 24 € » when the price is linear, « 3 : 30 € » otherwise (progressive per
      participant), « +1 h = 50 € » for the extra time. Every amount is read in the server's `prices`
      for that quantity (the unit is `prices[0]`), never multiplied in the page. At the maximum the « + » is disabled and the line
      says « N au maximum par bon ».
    - **The server gives every figure.** Each add-on of the offer (and of « Utiliser un bon ») carries
      `unitLabel` (« l'unité », « par personne », per its price family), `linear` and
      `prices: [{ qty, cents }]` for 1 … `maxQty`; `extraTime` carries `prices: [{ minutes, cents }]`
      for each step up to `maxMinutes`, each priced by the engine for the outside customer exactly as the
      price request would price it (rule 5; the extra time continues the session's ranks, rule 44). A
      figure the engine cannot give drops that step (and the steps after it) from the choice.
    - **Same fold on the three screens** (owner choice 4): the site's purchase block, the site's
      « Utiliser un bon cadeau » block, and GuestFlow's « Nouveau bon » (built on the shared
      `CollapsibleSection`). On « Utiliser un bon » the figures are those of the offer until a slot is
      chosen; the extra time keeps rule 27's reach (steps of the resource's slot duration while the
      session ends by closing time and the resource stays free, a one-shot voucher included — not
      bounded by the campaign's maximum), so its `extraTime` carries `stepMinutes` and `prices` for
      every step up to closing time from the band's start, with no `maxMinutes`; a step the
      dateless pricing cannot price (past the band's end) is listed with `cents: null`, the fold
      shows « prix selon le créneau » for it and the stepper reaches the last listed step. Once a slot is chosen, `use/quote` also
      answers `extraTimePrices: [{ minutes, cents }]`, the steps priced at that start through the path
      of the recap's extra line (an evening start differs from the offer's day rate), and the
      fold's extra-time row reads them, so it never disagrees with the recap; the head's amount is
      the quote's `extrasCents`. The price due stays the one `use/quote` answers.
    - An add-on the engine cannot sell outside a stay (`NEEDS_STAY`, rule 65) is
      left out of the offer and of « Utiliser un bon »: the price request would refuse it. Since rule 65
      the catalogue no longer lets one be picked, so this only covers a campaign saved before.
    - Motion: the fold opens on a height transition of about 240 ms `cubic-bezier(0.2,0,0,1)`,
      interruptible; under `prefers-reduced-motion` it opens without movement. The head is a button
      with `aria-expanded`, ≥ 44 px high; the closed body is `inert`.

65. **The catalogue says what the engine sells** (owner decision of 2026-11-25; the owner's
    three choices are the three bullets below; completes rules 4 and 64,
    `specs/pricing/pricing-components.md` rule 124).
    - **One answer, the engine's.** An option of the catalogue (`catalogueView.js`) is `sellable` only
      when `articles.outsideSale(article)` (pricing-components rule 124) says so: a per-person, per-night,
      per-person-per-night, percentage or progressive-per-participant option with no planning card reads the
      stay and is greyed in the picker with the reason « Le prix « par personne » a besoin d’un séjour : il
      ne se vend pas seul. » (the price type's label in lower case). With a planning card the option is
      counted in units and stays sellable. Before this rule the catalogue also called « par personne » and
      « progressif par participant » sellable, while the engine refused them (`NEEDS_STAY`): the operator
      could pick an option that rule 64 then left out of the offer without a word.
    - **An option saved before is not hidden by the screen** (owner choice 1). On the option's fiche, « Vendable hors
      séjour » on a type the engine refuses is inert but focusable when unticked (the reason reads as its helper); when already
      ticked it stays active so it can be unticked, with the reason in the error colour followed by « Décocher pour
      enregistrer. », and the save is refused while it is ticked (`ExternalSaleFields`, `sellability`). The fiche never
      unticks it by itself.
    - **The same sentence everywhere** (owner choice 2): the picker, the campaign save refusal, the option
      fiche and the counter all show the reason that `outsideSale` returns. No hint about the planning card is
      added: switching the card on changes how the option is billed in a stay too.
    - **A campaign that already carries one is reported, never repaired** (owner choice 3). The campaign
      read (`GET /campaigns/:id`, and each item of the list) carries `withdrawn: [{ articleRef, label,
      reason }]`, the options among `addOns` and `composition.options` that the catalogue no longer sells,
      in the order of the campaign. The editor shows a warning `Alert` when it opens: « Retirée de l’offre : «
      label » — reason ; … La retirer de la campagne pour pouvoir l’enregistrer. » (« Retirées … Les retirer … » past one), and the chip of each one is
      drawn in the warning colour with the reason as its tooltip. The server neither removes it nor changes the
      campaign; the save stays refused (rule 4) until the operator removes it. The public offer keeps leaving
      it out (rule 64).
    - In production on 2026-11-25 (read-only check) no option of these types was marked « vendable hors
      séjour » and no campaign carried one: nothing changes for the campaigns on sale nor for past sales.

### 3.V The whole card on the website, front and back (added 2026-11-26)

66. **The site shows the card the buyer will receive: its front and its back, as the PDF draws them**
    > *Amended 2026-11-27 by `specs/gift-vouchers/gift-voucher-week-weekend-and-print.md` rules 18, 20: the back (PDF, mail, website) follows the new design on white — logo, « BON CADEAU », the campaign's title with its period, the QR code, three numbered steps (a stay voucher has its own), one rectangle for the code, then contents, message and « Valable jusqu'au <date> » (the validity is never the line that gives way); the website's `back` carries `titles`, `linesByPeriod`, `steps` and the validity in long French form.*
    (owner request of 2026-11-26; mock-up and the owner's six choices: `docs/specs/2026-11-26-gift-voucher-site-card-back.html`;
    amends rule 62).
    - **Before:** the front stood beside the form, and an « Aperçu du bon » — a grey ticket with no logo, no
      QR code and no A6 layout — sat *under* the « Payer » button. It did not look like the voucher received.
      The ticket is removed, from the purchase form and from the page shown after payment.
    - **One card that turns** (choice 1). The block draws one A6 card (105 × 148) with a « Recto / Verso »
      segmented control and an « Agrandir » button under it. The front is the campaign's front (rule 62);
      the back is drawn in HTML, millimetre for millimetre, as `voucherPdf.js` draws the voucher's back
      (rule 21): logo, « BON CADEAU », the rule, « Pour l’utiliser », QR code + « Scannez pour réserver
      votre cadeau ou suivez ce lien : » + the printed link, « Votre bon comprend : » and its lines (at most
      7, each at most 2 lines), « Pour X de la part de Y » (2 lines; X is the recipient's first name only, as the PDF prints it — the last name is never drawn), the message in italics (4 lines),
      « Votre code », the code, « Valable jusqu’au … », the footer (name · town, website) and the vertical
      legal mention. Same fonts as the PDF (Source Serif 4 Semibold, Source Sans 3 Regular / Semibold /
      Italic), shipped by the WordPress plugin as Latin subsets. A text too long is cut with an ellipsis, as
      in the PDF. The back is French on the English site too, as the PDF is.
    - **Nothing about the back is written in WordPress or computed in the browser.** The offer carries it
      (§4.4): the texts, the dimensions, the logo, the printed link, the footer, the lines « Votre bon
      comprend » of each campaign (`contentLines`, the PDF's own function; for a lodging campaign a template
      « Un séjour dans nos logements, d’une valeur de {amount} » that the page fills with the amount typed),
      and « Valable jusqu’au <date> » for a purchase today (`rules.expiryFor`, the issuance's own function).
      The dimensions (safe area 5 mm, legal strip 5 mm, QR 23 mm, logo 12 mm, every size in points) are one
      exported constant `BACK_LAYOUT` read by `voucherPdf.js` and sent as is: the page turns them into CSS
      custom properties, so the two drawings cannot drift apart without a test failing. The browser writes
      only what the buyer types: recipient, sender, message, amount.
    - **The preview's QR code is not the voucher's.** Before payment the code does not exist: the QR code
      encodes the site's home page (the company website), and a small « Aperçu » pill sits in the corner of
      the back. The code reads « XXXX-XXXX-XXXX-XXXX » in grey with « délivré après le paiement » under it
      (choice 5).
    - **The card turns by itself** (choice 2) to its back when the buyer types in « Prénom » or « Nom » of
      the recipient, « De la part de » or « Un mot », or changes the extra time or an add-on; it comes back to its front when another
      campaign is chosen. The control stays usable at any time. On a narrow block (< 600 px, a phone) the
      card is above the form, out of sight while typing: it does not turn by itself there; a « Voir le verso
      du bon » link under « Un mot » turns it and scrolls back to it.
    - **On a narrow block the card is as wide as the form** (decided 2026-11-26, mock-up
      `docs/specs/2026-11-26-gift-voucher-mobile-card-width.html`). Below 600 px of block, the card column
      takes the full width of the form's column. It is capped at 420 px, so the whole card stays on screen
      on a portrait tablet; a phone held sideways still scrolls past it. On a 390 px phone with the site's margins, the card is 286 px
      wide, up from 180 px. It does not go past the page's margins. The card's root class is `gf-vcard`, not
      `gf-card`: the site's old booking module (`gf-booking.php`, not versioned) styles every `.gf-card` with
      a white frame, padding and shadow. That frame shrank the card on a phone and left a 96 px gap under it
      on every screen size.
    - **Wide block, sticky card** (choices 3, 4). The block needs about 1 100 px of room on the « Offrir un
      bon cadeau » page. The block's own « Large » setting (`align: wide`) is not enough on that page: it
      sits in a theme group, and the group's `gf-section-narrow` class caps it at 820 px. So both pages,
      FR 682 and EN 688, put the block in a plain `gf-section` group, 1 140 px wide, about 1 096 px of
      content; the change was made on 2026-11-26 and checked on the live site. From 900 px of block the card column is 400 px, so
      the back's body text reads at about 11 px; between 600 and 900 px it is 34 % of the block as before.
      From 600 px the card column is sticky, under the theme's fixed header
      (`top: var(--gf-sticky-top, 96px)`; supersedes rule 62's « not sticky »). The site sets
      `--gf-sticky-top` to its header's height plus 16 px. Solio's header is 65 px up to 1 080 px and
      110 px above that, when the menu wraps. Without the variable, the card's top edge slides 14 px
      under that header. « Agrandir » opens the card
      in a dialog (≈ 460 px wide, Escape and « Fermer » close it, focus returns to the button), where a click
      turns it.
    - **After payment, the same card with the real code and the real QR code** (choice 6). The order status
      (`GET /orders/:id`) carries the voucher's back the same way, with the code and a QR code that encodes
      the redemption link of rule 22 (`redeemUrl`, code in the fragment) — exactly what the PDF prints; no
      « Aperçu » pill. The card shows its back first. « Télécharger le PDF » stays; « Imprimer » prints the two
      faces side by side at their real size (105 × 148 mm each): a sheet is laid on `<body>` for the print only, with the page set to 210 × 148 mm and the rest of the page left
      out (one page, no blank one). The card's front there is the voucher's **frozen** front — what the PDF prints — served by `GET /orders/:id/front?token=` (the 720 px web
      picture of rule 62, private, never kept); a voucher with none, or whose file is gone, answers 404 and the card draws the plain front with the company name, as the PDF does.
    - **Implementation notes (2026-11-26):** the page after payment reads the shared part of the back (layout, words, logo,
      company) from `/offer` and the voucher's own part from the order status; with no back to draw it still shows the
      code in a plain box. **The page composes no line of the back**: each campaign's `back` carries the line of every extra
      time (`extraTime: { <minutes>: 'Temps supplémentaire : 1 h' }`) and of every quantity of every option
      (`addOns: { <articleRef>: { <qty>: '2 × Boisson' } }`), written by `contentsText`, and the page picks among them; for a lodging
      voucher it puts the amount typed into `lineTemplate` with a copy of `formatEuros` (plain spaces, two decimals: « 1 000,00 € »),
      held to the server's by a test. « Valable jusqu'au » is the PDF's own string (`texts.validUntil` filled with `rules.formatFrDate`).
      The wide / narrow switch (auto-turn) measures the block's content box, as the stylesheet's container query does. In the zoom,
      Tab and Shift+Tab cycle between the card and « Fermer ». A test holds the layout and the stylesheet together: every custom
      property the page derives from `layout` is read by `style.css` and every one `style.css` reads is produced. The company read
      (logo included) is kept 60 s server-side. Gift-vouchers plugin 1.8.0, WordPress plugin 1.25.0.
    - **Motion:** the turn is a 3D rotation of 0.6 s (`cubic-bezier(.2, .8, .2, 1)`), interruptible (a CSS
      transition); under `prefers-reduced-motion` it is a cross-fade with no rotation.
    - **A logo** is served at `/public/v1/gift-vouchers/logo?v=<hash>` (PNG, the PDF's own `logoOf`, cached
      a year as immutable) and proxied by WordPress; with no logo the back writes the company name in its
      place, as the PDF does.

67. **The closing step of the back is the plugin's `backClosingLine` setting** (loop dec3, genericity-1, 2026-12-25).
    The third step of the back of a voucher and of a merchant card (rule 66; « Savourez votre parenthèse en Ardèche » until then) no longer names a department
    for every establishment: it is the declared setting `backClosingLine` (Réglages › Bons cadeaux › « Dernière étape », 80 characters at most), neutral by default
    (« Savourez votre parenthèse »; empty = the default). The PDF (`backTexts(closingLine)` of `server/src/plugins/gift-vouchers/voucherPdf.js`), the print sheets
    and the offer's `back.design.texts` / `steps` (`server/src/plugins/gift-vouchers/cardBack.js`) all read it, so the paper and the site cannot differ; the WordPress
    connector's fallback (a GuestFlow older than the connector) takes the neutral sentence. A boot step (`gift_voucher_back_closing_line_v1`) stores the former
    sentence « … en Ardèche » for an instance that already has an order or a campaign beyond the untouched seeded draft, so the documents of the instance in production do not move.
    Test: `server/src/plugins/gift-vouchers/tests/gift-voucher-back-closing-line.unit.test.js`.
68. **The back-office list and the plugin's words are generic** _(added 2026-12-25, loop dec3 hourly-gift-2, -4, -5)_. Rule 42's « Campagne » column is
    dropped from the list (the content already names the offer; the campaign filter stays) and the phone card no longer prefixes it. The table
    starts at `lg`; below it the cards carry the list (no sideways scroll from 900 px), « De la part de » and « Pour » are one « De → pour »
    column and « Émis le » shows from `xl`. The plugins name no bath outside the terms seed's safety clauses (§5, §6, §8, §9), which await an owner decision: a resource's own name where one is in hand, « Séance(s) » otherwise
    (« Séance à rembourser », « Les conditions de réservation ne sont pas encore publiées… », terms activity « Séances et activités »,
    finance nature « Séance »). The terms seed (rule 37) is built from the establishment's name in the settings, for a new install only: a stored
    draft or published version is never rewritten. « E-mail » is the word of the mail notices (« E-mail non envoyé », « E-mail envoyé »); the
    voucher funnel's third step reads « 3 · Règlement » and the price of an offer never breaks the « € » onto its own line. Tests:
    `GiftVouchersPage.list.test.jsx`, `terms-seed-establishment-name.unit.test.js`.
69. **The sale line of « Fermetures & absences » is the plugin's** _(added 2026-12-26, loop dec3 r2)_. « Vente des bons cadeaux » (what a closure or an
    absence lets go on) is declared by the plugin through `ctx.absenceWording` (`server/src/plugins/gift-vouchers/absenceWording.js`); the core no longer
    names the vouchers (closures-absences-split rule 19). Test: `server/src/tests/closures-wording.unit.test.js`.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | New / Touched | Responsibility |
|---|---|---|---|
| core | ~~`server/src/utils/pricing/articles/families/hourly*.js`~~, `server/src/plugins/hourly-resources/hourlyPricing.js` (`priceMinutes`, `bandsOf`) | T | Degressivity by hour rank, per band rate, rank offset for time added to a voucher (rules 43–45) |
| core | `server/src/domains/pricing/utils/pricing/pipelines.js`, `server/src/domains/payments/utils/standaloneSale.js` | T | `externalSale` prices an hourly line given `{ band, minutes, rankOffset }` (quote only, no date) or a dated session, through the hourly family with the outside context — the single price source of rules 5, 17, 26, 27 |
| core | `server/src/domains/settings/models/termsModel.js`, `server/src/domains/settings/controllers/termsController.js`, `server/src/domains/settings/routes/terms.js`, `server/src/database.js` | T | Terms per activity (draft, versions, publication), acceptance with activity, subject and channel (rule 37); migration of existing rows to `lodging` |
| core | `server/src/plugins/sdk/` + `server/src/plugins/sdk/coreModuleHistory.json` | T | `ctx.termsActivity({ key, label })`, `ctx.mail.send` attachments, `ctx.terms.requireAccepted(...)`; SDK minor |
| core | `server/src/domains/settings/utils/emailService.js`, `server/src/plugins/sdk/createContext.js` | T | `ctx.mail.send` gains `attachments: [{ filename, content, contentType }]` |
| core | `server/src/domains/settings/models/settingsModel.js`, `server/src/plugins/website-booking/publicInputValidation.js`, `server/src/plugins/website-booking/nextAvailability.js` | T | Lodging booking horizon setting replaces the 730/365-day constants (rule 51) |
| plugin | `server/src/plugins/hourly-resources/migrations.js`, resource form fields | T | `hourlyDegressiveTiers`, `bookingHorizonMonths` on resources |
| plugin | `server/src/plugins/hourly-resources/index.js` | T | Declares the `resource` terms activity and a generic `resourceBookingOffer` hook: free slots in a window, hold 15 min, book an outside session with given lines and tender. No « voucher » word |
| plugin | `server/src/plugins/hourly-resources/visitModel.js`, `server/src/plugins/hourly-resources/visitController.js`, `server/src/plugins/hourly-resources/routes.js` | T | Fiche passage payload and history writes (rule 53), « non pris » marking (rule 36) |
| plugin | `server/src/plugins/hourly-resources/planningCardsModel.js`, `server/src/plugins/hourly-resources/bookingsModel.js` | T | Options of the booking's sale and a badge from the tender source on the planning card (rule 35) |
| plugin | `server/src/plugins/guest-app/controllers/ordersController.js`, `server/src/plugins/guest-app/routes/public.js` | T | Requires the activity's terms when the cart holds such a resource; records the acceptance on the reservation (rule 37) |
| plugin | `server/src/plugins/gift-vouchers/migrations.js` | T | `gift_voucher_campaigns`, `gift_voucher_visuals` + versions, `campaignId`, `contents`, `visualVersions` on vouchers and orders; settings → first `lodging` campaign; order terms → `terms_acceptances` |
| plugin | `server/src/plugins/gift-vouchers/offerService.js` | C | The one path of rule 52: offer payload, pricing through the engine, order creation, issuance |
| plugin | `server/src/plugins/gift-vouchers/extrasPricing.js` (new), `server/src/plugins/gift-vouchers/offerService.js`, `server/src/plugins/gift-vouchers/useService.js`, `server/src/plugins/gift-vouchers/controllers/publicOrdersController.js` | C/T | The price of each add-on quantity and extra-time step, asked of the engine for the outside customer (one quote per step, stopping at the first the engine refuses); `unitLabel`, `linear`, `prices` on `/offer` and `/use`; `extrasCents` on the price answer and on the use recap (rule 64) |
| plugin | `server/src/plugins/gift-vouchers/catalogueView.js` | C/T | Every resource and option with its tariff modes and sellability reason, from the engine's articles (rule 4); an option's sellability is `articles.outsideSale` (rule 65), the price-type labels come from the core `server/src/domains/pricing/utils/pricing/articles/priceTypeLabels.js` |
| plugin | `server/src/plugins/gift-vouchers/controllers/campaignsController.js` | T | `withdrawn: [{ articleRef, label, reason }]` on every campaign read (rule 65) |
| plugin | `server/src/plugins/gift-vouchers/manifest.json` | T | version 1.5.1 and its French changelog lines |
| plugin | `server/src/plugins/gift-vouchers/campaignRules.js` | C | Composition validation (one hourly resource, band, minutes, step, sellability); shared by the form, « Sur mesure » and the recipe import |
| plugin | `server/src/plugins/gift-vouchers/models/campaignsModel.js`, `server/src/plugins/gift-vouchers/models/visualsModel.js` | C | Campaign CRUD, slug lock, duplicate, one-shot; visual library with versions and purge (rules 47–48) |
| plugin | `server/src/plugins/gift-vouchers/recipe.js` | C | Export / import of a campaign (`.zip`), all-or-nothing |
| plugin | `server/src/plugins/gift-vouchers/voucherPdf.js` | T | A6 two-sided voucher, merchant card PDF with bleed and crop marks, enlarged code box, vertical legal mention, website (rules 21, 33, 49, 50) |
| plugin | `server/src/plugins/gift-vouchers/redemption.js` | T | Kind and resource check (rule 12); settle whole; unused part (rule 15) |
| plugin | `server/src/plugins/gift-vouchers/controllers/publicUseController.js` | C | « Mon bain »: contents, slots, recap, hold, confirmation |
| plugin | `server/src/plugins/gift-vouchers/controllers/campaignsController.js`, `server/src/plugins/gift-vouchers/controllers/visualsController.js` | C | Admin campaigns, visuals, printer PDF |
| plugin | `server/src/plugins/gift-vouchers/controllers/adminController.js`, `server/src/plugins/gift-vouchers/controllers/publicOrdersController.js` | T | Thin wrappers over `offerService`; « Offert », « Envoyer un lien », cancellation with refund line (rule 54) |
| plugin | `server/src/plugins/gift-vouchers/siteVisual.js` (new), `server/src/plugins/gift-vouchers/controllers/publicOrdersController.js`, `server/src/plugins/gift-vouchers/routes/public.js` | C/T | The campaign's front for the website: `visual` on each `/offer` campaign, the web JPEG at `/campaigns/:slug/visual` (rule 62) |
| plugin | `server/src/plugins/gift-vouchers/cardBack.js` (new), `server/src/plugins/gift-vouchers/voucherPdf.js` (`BACK_LAYOUT`, `BACK_TEXTS` exported), `server/src/plugins/gift-vouchers/controllers/publicOrdersController.js`, `server/src/plugins/gift-vouchers/routes/public.js` | C/T | The voucher's back for the website: `back` on `/offer` and on the order status, the preview QR (site home) or the real one, the logo at `/logo` (rule 66) |
| plugin | `server/src/plugins/gift-vouchers/books.js` | T | Refund lines of cancelled vouchers in the journal contribution |
| plugin | `server/src/plugins/gift-vouchers/receipt.js`, `server/src/plugins/gift-vouchers/mailTemplate.js` | T | Code + invoice recap + PDF attachment (rule 20); recipient confirmation (rule 31) |

### 4.2 Client side (`client/src/`)

| Layer | File | New / Touched | Responsibility |
|---|---|---|---|
| plugin | `client/src/plugins/gift-vouchers/CampaignsPage.jsx` | C | Campaign list (cards on xs), state, « Nouvelle campagne », « Importer une recette » |
| plugin | `client/src/plugins/gift-vouchers/CampaignEditor.jsx` | C | `PageActionBar` + sections Général, Contenu (composition), Options proposées, Visuels, Liens, Téléchargements; server-rendered preview |
| plugin | `client/src/plugins/gift-vouchers/CampaignEditor.jsx`, `client/src/plugins/gift-vouchers/AddOnsPicker.jsx`, `client/src/plugins/gift-vouchers/CompositionEditor.jsx`, `client/src/plugins/gift-vouchers/giftVoucherTexts.js` | T | rule 65: the warning `Alert` for `withdrawn`, the chip of a not-sellable option in the warning colour with the reason as tooltip |
| plugin | `client/src/plugins/gift-vouchers/CompositionEditor.jsx` | C | Element picker over the server's catalogue view, tariff modes, minutes, quantities; used by the campaign editor and « Sur mesure » |
| plugin | `client/src/plugins/gift-vouchers/NewVoucherPage.jsx` | C | Replaces the dialog: the site's steps (rule 41), « Sur mesure », the three outcomes |
| plugin | `client/src/plugins/gift-vouchers/VisualsPage.jsx` | C | Visual library (rule 47) |
| plugin | `client/src/plugins/gift-vouchers/GiftVouchersPage.jsx`, voucher detail | T | Columns, filters, downloads, resend, cancel with forcing dialog (rules 42, 49, 54) |
| plugin | `client/src/plugins/hourly-resources/OutsideBookingPage.jsx` | C | Fiche passage with history (rule 53) |
| plugin | `client/src/plugins/hourly-resources/PlanningResourceCard.jsx`, `client/src/plugins/hourly-resources/ResourceArrivalDialog.jsx` | T | Server's option list, « Compris dans le bon cadeau », « non pris » |
| plugin | hourly resource form | T | Degressivity table, booking horizon |
| plugin | `server/src/plugins/guest-app/apps/guest/src/` (cart / order page) | T | Terms checkbox for an activity not yet accepted |
| plugin | `client/src/plugins/gift-vouchers/CampaignsPage.jsx`, `client/src/plugins/gift-vouchers/GiftVoucherTabs.jsx` | C | Tabs « Bons / Campagnes / Visuels » in the page bar; routes `/bons-cadeaux/{nouveau,campagnes,campagnes/:id,visuels}` |
| plugin | `client/src/plugins/gift-vouchers/ExtrasFold.jsx` (new), `client/src/plugins/gift-vouchers/NewVoucherPage.jsx`, `client/src/plugins/gift-vouchers/giftVoucherFormat.js` (`formatMinutes`), `client/src/plugins/gift-vouchers/giftVoucherTexts.js` | C/T | « Ajouter au bon » on « Nouveau bon » (rule 64): extra time and add-ons in one closed fold, each line with the server's price for its quantity, the head with `extrasCents`; no maths in the page |
| component | `client/src/components/CollapsibleSection.jsx` | T (generic) | New `subtitle` prop (secondary line under the title); chevron on the expand/collapse curve, reduced motion respected |
| plugin | `client/src/plugins/gift-vouchers/AddOnsPicker.jsx`, `client/src/plugins/gift-vouchers/ExtraTimeField.jsx`, `client/src/plugins/gift-vouchers/IdeasEditor.jsx`, `client/src/plugins/gift-vouchers/VisualPicker.jsx`, `client/src/plugins/gift-vouchers/VisualFormDialog.jsx`, `client/src/plugins/gift-vouchers/PriceRecap.jsx`, `client/src/plugins/gift-vouchers/FormSection.jsx`, `client/src/plugins/gift-vouchers/useCatalogue.js` | C | Pieces shared by the editor, « Sur mesure » and the settings: add-ons, extra time, lodging ideas (moved from the settings), a front picked in the library with inline upload, the server's priced lines with « dont TVA » per rate |
| plugin | `client/src/plugins/gift-vouchers/GiftVoucherSettings.jsx` | T | Only the declared keys: `pageUrl`, `linkBase` (rule 56); validity, amounts, VAT, ideas live in the lodging campaign |
| component | `client/src/components/ImageDropField.jsx` | C (generic) | Upload field with preview, refusal from the server (exported by the SDK) |
| component | `client/src/components/MonthJumpCalendar.jsx` | C (generic) | Month chips + month grid with disabled days, for long horizons |
| page | `client/src/pages/settings/TermsSettingsPage.jsx` | T | One tab per activity |
| page | settings « Établissement » (`SettingsBookingSection`) | T | Lodging booking horizon |

### 4.3 WordPress (`integrations/wordpress/guestflow-booking/`)

| File | New / Touched | Responsibility |
|---|---|---|
| `integrations/wordpress/guestflow-booking/blocks/gift-voucher/view.js` | T | Campaign choice; resource campaigns render the server's lines; lodging keeps today's tunnel |
| `integrations/wordpress/guestflow-booking/blocks/gift-voucher/view.js`, `integrations/wordpress/guestflow-booking/assets/style.css` | T | The campaign's front on each offer and at the head of the form (rule 62) |
| `integrations/wordpress/guestflow-booking/blocks/gift-voucher/view.js`, `integrations/wordpress/guestflow-booking/assets/style.css`, `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php` | T | The offer switcher replaces the back link; string `gvYourGift` replaces `gvOtherOffer` (rule 63) |
| `integrations/wordpress/guestflow-booking/includes/class-gf-api-client.php` | T | `get_raw` also relays a JPEG, with its cache header (rule 62) |
| `integrations/wordpress/guestflow-booking/assets/voucher-parts.js` (`voucherExtrasFold`, `voucherMoney` keeps cents when not whole), `integrations/wordpress/guestflow-booking/blocks/gift-voucher/view.js`, ~~`integrations/wordpress/guestflow-booking/blocks/gift-voucher-use/view.js`~~, `integrations/wordpress/guestflow-booking/assets/style.css`, `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php`, `languages/*en_GB.{po,mo}`, plugin 1.21.0 | T | « Ajouter au bon » fold shared by both blocks (rule 64): prices read from the server's `prices`, `extrasCents` in the head |
| `integrations/wordpress/guestflow-booking/blocks/gift-voucher-use/` | C | « Utiliser un bon cadeau »: code, contents, month chips + slots, recap, terms, pay or confirm |
| `integrations/wordpress/guestflow-booking/blocks/booking/view.js` | T | Month chips; forward limit from the horizon the server returns |
| `integrations/wordpress/guestflow-booking/includes/class-gf-redirects.php` | C | Permanent paths (rule 9) |
| `integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php` | T | New routes; `PLUGIN_INACTIVE` → empty render (rule 40) |
| `integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php` | T | `/gift-vouchers/campaigns/<slug>/visual`: the front's bytes and cache header as they come (rule 62) |
| `integrations/wordpress/guestflow-booking/assets/voucher-card.js` (new), `integrations/wordpress/guestflow-booking/assets/fonts/` (new, Latin subsets + OFL), `integrations/wordpress/guestflow-booking/blocks/gift-voucher/view.js`, `integrations/wordpress/guestflow-booking/assets/style.css`, `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php`, `integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php`, `languages/*en_GB.{po,mo}`, plugin 1.25.0 | C/T | The card that turns, front and back, before and after payment; the grey ticket removed; `/gift-vouchers/logo` and `/gift-vouchers/orders/:id/front` proxied (rule 66) |

### 4.4 API contract

Public (existing key guard, proof of work on writes):

| Method | Path | Body / query | Answer |
|---|---|---|---|
| GET | `/public/v1/gift-vouchers/offer` | — | `{ campaigns: [{ slug, kind, title, contents, contentsByPeriod, periods:[{ period, priceCents, label, hint }] (cheapest first), addOns:[{ articleRef, label, maxQty, unitLabel, linear, prices:[{ qty, cents }] }], extraTime:{ maxMinutes, stepMinutes, prices:[{ minutes, cents }], pricesByPeriod }, band:{ from, to } }] }` (prices: rule 64; `contents`, `extraTime.prices` and `totalCents` are those of the first, cheapest period; `hint` says what the period means) |
| — | (rule 66, added to the two answers above and below) | — | `/offer` gains `back: { layout, texts, design: { layout, voucherLayout, texts }, logoUrl, companyName, identity, website, link, previewQrSvg }` (`layout` and `texts` are the drawing 4.7.0 sent, kept key for key for a connector before 1.27.0; the redrawn back is `design`, week-weekend spec K10) and, on each campaign, `back: { lines \| lineTemplate, linesByPeriod, titles, title, steps, validUntil }` (`linesByPeriod` and `titles` per offered period for a campaign that sells two, `title` and `steps` of a lodging campaign, which a GuestFlow before 1.27.0 does not send: the connector then draws its own stay steps); `GET /orders/:id` gains `voucher.back: { lines, validUntil, link, qrSvg, front }` with the real redemption QR (`front`: the voucher has a frozen front, to read at `/orders/:id/front`); each campaign's `back` also carries `extraTime` and `addOns` (the line of each step); `layout` also carries the PDF's `lineHeight` (pdfkit's line pitch, ems). No `back` anywhere when the company has no website |
| GET | `/public/v1/gift-vouchers/orders/:id/front?token=` | — | The voucher's frozen front as the 720 px web JPEG (`private, no-store`), 404 when none (rule 66) |
| GET | `/public/v1/gift-vouchers/logo?v=<hash>` | — | The company logo as PNG (immutable), 404 when none (rule 66) |
| POST | `/public/v1/gift-vouchers/offer/price` | `{ slug, period?, extraMinutes, addOns:[{ articleRef, qty }] }` (`period`: the cheapest offered one when a public caller sends none, K1 of the week-weekend spec) | `{ lines, totalCents, extrasCents, vat:[{ rate, cents }] }` (`extrasCents`: rule 64) or `PRICE_UNAVAILABLE` whose `refusals[]` carry `SESSION_BAND_NOT_SOLD` (`{ code, message, period? }`) when a band or a period of the outside grid has no first-hour price |
| POST | `/public/v1/gift-vouchers/orders` | as today + `slug`, `extraMinutes`, `addOns`, `termsVersionId`; `recipientFirstName`, `recipientLastName` replace `recipientName` (required; refusals `RECIPIENT_FIRST_NAME_REQUIRED`, `RECIPIENT_LAST_NAME_REQUIRED` with their `field`) | as today |
| POST | `/public/v1/gift-vouchers/use` | `{ code }` | `{ kind, contents, names, expiresOn, addOns, extraTime, horizonUntil }` or a refusal — `addOns`/`extraTime` priced as in `/offer` (rule 64) |
| POST | `/public/v1/gift-vouchers/use/slots` | `{ code, from, to, extraMinutes? }` | `{ days:[{ date, slots:[{ start, end, tag, supplementCents, supplementLabel, dueCents, evening }] }] }` — `tag`: `in` \| `supplement` \| `drink` \| `twoHoursDrink` \| `twoHours`; `end` is the doubled end of a `twoHours*` slot (week-weekend spec rule 17) |
| POST | `/public/v1/gift-vouchers/use/quote` | `{ code, start: 'YYYY-MM-DDTHH:MM', extraMinutes, addOns }` | `{ date, start, end, included, supplement, gifts, extras, extrasCents, extraTimePrices:[{ minutes, cents }], dueCents, totalCents, vat }` (`extrasCents`, `extraTimePrices`: rule 64; `end` is the doubled end when the offered hour applies; `supplement` and `gifts` the week-weekend spec's rules 15-17; refusals include `EXTRA_TIME_UNAVAILABLE`, `SLOT_TAKEN`, `BAND_NOT_SOLD`, and `PRICE_UNAVAILABLE` with a `SESSION_BAND_NOT_SOLD` refusal when the slot falls in a band or a period with no outside price) |
| POST | `/public/v1/gift-vouchers/use/confirm` | quote + `{ end?, email, phone, termsVersionId }` | `{ booked }` or `{ payUrl, heldUntil }` |
| GET | `/public/v1/gift-vouchers/links/:slug` | — | `{ target }` |
| GET | `/public/v1/gift-vouchers/campaigns/:slug/visual` | `?v=<versionId>` | The campaign's voucher front, web JPEG, immutable (rule 62); each `/offer` campaign carries `visual: { versionId, width, height } \| null` |
| GET | `/public/v1/terms` | `?activity=resource` | current version of the activity |

Admin (session):

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/gift-vouchers/catalogue` | Elements with tariff modes (rule 4) |
| GET/POST/PUT | `/api/gift-vouchers/campaigns[/:id]`, `/:id/duplicate`, `/:id/merchant-card.pdf` | Campaigns, printer PDF |
| POST | `/api/gift-vouchers/campaigns/preview-price` | The engine's price of a composition being edited |
| GET/POST/PUT/DELETE | `/api/gift-vouchers/visuals[/:id]` | Visual library |
| GET | `/api/gift-vouchers/offer` · POST `/offer/price` | The same `offerService` payloads as the public routes |
| POST | `/api/gift-vouchers` | `{ slug | composition, extraMinutes, addOns, names, outcome: paid|offered|link }` |
| POST | `/api/gift-vouchers/:id/cancel` | `{ force?, reason? }` → refund line (rule 54) |
| POST | `/api/gift-vouchers/:id/refunds/:rid/settle` | The operator made the transfer: the refund line is settled (rule 54) |
| GET · POST | `/api/gift-vouchers/:id/pdf` · `/:id/resend` | The voucher PDF; the mail again, `{ email? }`, for a usable voucher (rules 48–49) |
| GET | `/api/gift-vouchers/campaigns/:id/recipe.zip` · POST `/campaigns/import` | Recipe export and import, all-or-nothing (rule 10) |
| — | *Payload additions read by the screens* | Campaign: `summary` (contents in one line), `links: { offer, use }`; catalogue modes: `degressiveText`; admin `GET /offer`: `paymentMethods`; voucher list: `contentsText`, `usedOn`, `bookingId`, filters `campaignId` / `kind`, `campaigns: [{ id, name, kind }]`; voucher detail: `contentLines`, `refundCents` |
| GET | `/api/resource-bookings/:id/fiche` | Fiche passage with history (rule 53) |
| POST | `/api/resource-bookings/:id/visit/lines/:lineId/not-taken` | An element paid in advance that the client did not take (rules 15, 36) |

## 5. Data model

- `gift_voucher_campaigns`: `id`, `name`, `title`, `kind` (`lodging`|`resource`), `state`, `oneShot`,
  `slug` (unique, null for one-shot), `slugLockedAt`, `validityMonths`, `composition` (JSON: the
  hourly element `{ resourceId, band, minutes }`, `options:[{ articleRef, qty }]`), `addOns` (JSON
  `[articleRef]`), `extraTimeMaxMinutes`, `minAmountCents`, `maxAmountCents`, `ideas`,
  `vatRatePercent` (lodging only), `voucherVisualId`, `merchantVisualId`, timestamps.
- `gift_voucher_visuals` (`id`, `name`, `use`, `deletedAt`) and `gift_voucher_visual_versions`
  (`id`, `visualId`, `path`, `width`, `height`, `createdAt`, `purgedAt`).
- `gift_vouchers` and `gift_voucher_orders`: `campaignId`, `contents` (JSON, frozen), `vatLines`
  (JSON), `visualVersions` (JSON), `cancelledAt`, `cancelReason`, `cancelForced`.
- `gift_voucher_refunds`: `voucherId`, `amountCents`, `openedAt`, `settledAt`, `settledBy`.
- `gift_voucher_movements`: the `settle` movement gains `unused` (JSON, rule 15).
- `resources`: `hourlyDegressiveTiers` (JSON, default `[]`), `bookingHorizonMonths` (default 3).
- App settings: `bookingHorizonMonths` (lodging, default 12).
- Core `terms_draft`, `terms_versions`: `activity` (default `lodging`), one draft per activity.
  `terms_acceptances`: `activity`, `subjectType`, `subjectRef`, `channel`; `reservationId`
  becomes nullable.

**Migration:**
- The current settings become one `lodging` campaign; the existing vouchers and orders point to it,
  with contents `{ kind:'lodging' }`; existing images become library visuals.
- The existing terms rows get `activity = 'lodging'`; the voucher orders' terms move to
  `terms_acceptances`.
- The site's booking horizon goes from 730 days to 12 months (visible change, written in the
  changelog).

No row is deleted. The data change is recorded under « Migration ».

## 6. UI / UX

See the summary page. Mobile is the main case for the giver, who arrives from a shop's QR code, and
for the recipient: one column, a fixed bottom bar with the server's total, steppers at 44 px, month
chips that scroll horizontally. The back-office pages use `PageActionBar`; the campaign editor is
two-column on md+ (form | server-rendered preview), the preview opens full screen on xs. The
forcing dialog of rule 54 uses `ConfirmDialog` with a mandatory reason.

## 7. Test plan

One file per subject:

- `gift-voucher-recipe.size-cap.unit.test.js` (rule 10, 3 tests): declared total over 10 MB, archive over 10 MB, decoy entries never extracted.
- `gift-voucher-visual-fits-recipe.unit.test.js` (rule 47, 1 test): two visuals at the upload limit plus the JSON stay under the recipe limit.
- `gift-voucher-add-ons-priced.unit.test.js` (rule 64, 9 tests): every add-on quantity and extra-time step priced exactly as the price request prices that choice; unit label and linearity by price family; steps the engine cannot price drop themselves and the following ones; an add-on the engine cannot sell outside a stay is not offered; `extrasCents` on the price answer and on the use recap; « Utiliser un bon » reads the offer's figures, keeps the extra time without a maximum up to closing time, `null`-priced past the band (one-shot and no-extra campaigns included), and answers `extraTimePrices` equal to the recap's extra line at the chosen start, an evening one included. Client: `wordpress-gift-voucher-use-extras-fold.test.js` (3 tests: the fold on « Utiliser un bon » with a step priced `null`, the extra-time row following `extraTimePrices`, no fall-back to the offer's prices while a quote is pending), `wordpress-gift-voucher-extras-fold.test.js` (8 tests: closed and inert by default, opens, prices looked up, « … » while pending, maximum, no fold when nothing is priced) and `NewVoucherPage.extras-fold.test.jsx` (5 tests, incl. extras forgotten on a campaign change and a refusal shown on the closed fold's head).

- `gift-voucher-site-visual.unit.test.js` (rule 62, 5 tests): the offer names each front's version and web size; the web JPEG and its year-long cache at the version on sale; a new front is a new address and an old one is never kept; draft, unknown, frontless → 404 and `null`; the WordPress proxy route and the block read the front from the offer.

- `hourly-degressive-pricing.unit.test.js`: table validation; ranks and bands (18:00–21:00 =
  151 €); free minutes take the first ranks; rank offset for added time; guest and outside contexts;
  rounding adds up; empty table = today's prices.
- `gift-voucher-campaign-rules`: composition (one hourly resource, band, minutes, step), elements not
  sellable outside refused with the reason, campaign not priceable not offered.
- `gift-voucher-campaign-pricing`: engine only; extra time continues the ranks; day voucher into the
  evening; evening voucher offers evening slots only; VAT per class at the outside rate.
- `gift-voucher-offer-service`: public and admin wrappers return the same payload and price for the
  same request; one-shot follows the same path.
- `gift-voucher-campaign-orders`: nothing exists before payment; repricing at the link; late
  confirmation issues; « Offert » records no sale; admin link order follows the standard path and
  records the terms with the channel « lien de paiement ».
- `gift-voucher-campaign-redemption`: kind and resource refused; used once; unused part; a voucher
  covering everything books at once; a remainder books only on payment; the 15-minute hold blocks the
  slot and lapses; a late payment on a slot taken opens a refund line; one transaction; horizon.
- `gift-voucher-visuals`: size/ratio refusal; replace creates a version; delete refused while on sale;
  issued vouchers keep their version; purge once no valid unused voucher carries it; download and
  resend refused for used/expired.
- `gift-voucher-mail-pdf`: mail wording, code, recap, attachment; no amount on a bath PDF; back reads
  the campaign and settings; enlarged code box; vertical legal mention and website on both backs.
- `gift-voucher-cancel`: within 14 days; forced after with reason; refund line in the journal; balance
  of a partly spent lodging voucher; « Offert » opens none; history.
- `terms-per-activity`: draft/publish per activity; acceptance on order, outside booking, reservation
  (guest app); refusals; migration of existing rows.
- `guest-app-resource-terms`: cart with the bath requires the activity's terms once per version.
- `booking-horizons`: lodging setting replaces 730 days; resource horizon on slots; back-office
  unbounded.
- `outside-booking-fiche`: payload and history events.
- `resource-booking-holds` (hourly-resources): the offer is reached through the core; free slots, bands, the hold in
  every read, expiry and its job, one hold per reference, the booking that consumes a hold.
- `resource-planning-card-options`: options and badges of the card, the reception's whitelist.
- `resource-visit-prepaid-lines`: the SAS section, « non pris » and its generic callback, no refund of a prepaid line.
- `resource-booking-offer-sdk` (core, generic): the offer's declaration, `unused` and the wording of a prepaid source,
  `takePrepaid` and `paidByOf`.
- `wordpress-gift-voucher-offer-switcher` (static checks on the plugin sources): switcher only for several campaigns,
  every card through `open(`, `aria-current`, back link and `gvOtherOffer` gone, `gvYourGift` in PHP / `.po` / `.mo`,
  reduced-motion rule, focus handed to the new current card, cards wrapping on a wide block (rule 63).
- `catalogue-outside-sellable` (gift-vouchers, rule 65): per-person / progressive options greyed with the engine's reason, sellable with a planning card; `withdrawn` on the campaign read and list, nothing removed, the save refused until the option is taken off. Updated: `gift-voucher-catalogue-view` (per-person and progressive no longer sellable), `gift-voucher-add-ons-priced` (the campaign carrying a per-person add-on is now inserted past the rules, as a campaign saved before).
- `gift-voucher-site-card-back` (gift-vouchers, rule 66): `/offer` carries `back` with the PDF's own `BACK_LAYOUT` and texts, the campaign's lines equal `contentLines` of a voucher issued from it, the lodging template, `validUntil` from `rules.expiryFor` on today's Paris date, the preview QR encoding the website home; the order status carries the real redemption QR (code in the fragment); `/logo` answers the PNG, 404 without a logo; the line of each extra time and option quantity equals the voucher's own; `/orders/:id/front` serves the frozen front by token (404 for a wrong token or none).
- `wordpress-gift-voucher-card-back` (client Vitest, rule 66): no grey ticket; the card turns on typing in Pour / De la part de / Un mot on a wide block, not on a narrow one (« Voir le verso du bon » instead); the back shows the typed texts, the server's lines, the grey code and the « Aperçu » pill; after payment the real code, the frozen front and no pill; « Agrandir » opens a dialog closed by Escape, Tab cycling between the card and « Fermer »; « Imprimer » lays and removes a sheet of both faces on `<body>`; the switch is measured on the content box (near 600 px); the amount format equals `formatEuros`; layout and stylesheet properties match both ways.
- `gift-voucher-campaign-wordpress`: blocks render nothing with the plugin off; redirects; field
  hidden in the booking engine.

Client (Vitest, one file per subject): `CampaignEditor.withdrawn` (rule 65), `CompositionEditor`, `NewVoucherPage`, `VisualsPage`,
`GiftVouchersPage.cancel`, `OutsideBookingPage`, `MonthJumpCalendar`.

E2E on the sandbox: buy a bath voucher on the site; redeem it with and without a remainder; the
planning card and the fiche; the merchant card QR to the purchase page; a bath ordered in the guest
app with the terms.

Manual checks: the printed A6 PDF at 100 % scale on the printer's proof; QR codes read from paper;
390 / 900 / 1280 px.

## 8. Out of scope

- Merchant accounts, commissions, per-merchant statistics.
- Pre-activated codes printed on the cards.
- Selling a bath without a voucher on « Mon bain »: the page makes it possible later.
- Several sessions, or several hourly resources, on one voucher; a voucher with options only.
- Redeeming a bath voucher inside the guest app during a stay.
- An automatic refund transfer: refunds are made by hand (rule 54).

## 9. Open questions

- **Q1 — resolved 2026-11-18:** the slot is held 15 minutes while the remainder is paid (rule 29).
- **Q2 — resolved 2026-11-18:** a lodging voucher's back shows its amount, a bath voucher never does.
- **Q3 — resolved 2026-11-18:** bath terms values: 8 people; not recommended under 12; minors
  under their parents' entire responsibility; the stove clause; no alcohol clause; no mediator
  clause; the other values as recommended (48 h postponement, 30 minutes of lateness, orange
  weather warning) (rule 38).
- **Q4 — VAT (for the accountant).** A bath voucher is single-purpose: VAT due at the sale, at the
  outside rates. A lodging amount voucher is multi-purpose: EU rules put its VAT at the redemption;
  today it is booked at the sale at 10 %. An « Offert » voucher records no sale.
- **Q5 — resolved 2026-11-18:** developed in PR #1055 (`feature/gift-vouchers`).
- **Q6 — resolved 2026-11-18:** degressivity is a percent per hour rank on the resource, applied
  everywhere the resource is priced (rules 43–45).
- **Q7 — resolved 2026-11-18:** a cancellation always opens a refund line, forced or not (rule 54).
- **Q8 — resolved 2026-11-18:** booking horizons are settings — lodging in Réglages → Réservations
  (12 months), resources on each resource (3 months) (rule 51).
