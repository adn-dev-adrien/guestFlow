# Gift voucher campaigns — composed vouchers, merchant cards, typed vouchers

| | |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-gift-vouchers`: rules 1-36, 38-50, 52-69 |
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

### 4.2 Client side (`client/src/`)

| Layer | File | New / Touched | Responsibility |
|---|---|---|---|
| plugin | `client/src/plugins/hourly-resources/OutsideBookingPage.jsx` | C | Fiche passage with history (rule 53) |
| plugin | `client/src/plugins/hourly-resources/PlanningResourceCard.jsx`, `client/src/plugins/hourly-resources/ResourceArrivalDialog.jsx` | T | Server's option list, « Compris dans le bon cadeau », « non pris » |
| plugin | `server/src/plugins/guest-app/apps/guest/src/` (cart / order page) | T | Terms checkbox for an activity not yet accepted |
| component | `client/src/components/CollapsibleSection.jsx` | T (generic) | New `subtitle` prop (secondary line under the title); chevron on the expand/collapse curve, reduced motion respected |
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

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

See the other half.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.
