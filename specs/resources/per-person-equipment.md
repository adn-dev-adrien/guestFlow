# Per-person equipment of an hourly resource (the bath's bathrobes)

| Field | Value |
|---|---|
| **Status** | Approved |
| **Branch** | `feature/bathrobe-per-person` |
| **Created** | 2026-11-29 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for review** | [`docs/specs/2026-11-29-per-person-equipment.html`](../../docs/specs/2026-11-29-per-person-equipment.html) |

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
   - **« Équipement par personne »**: an article of the catalogue (option or resource), or none. Only an
     article whose price does **not** read the stay can be chosen (a fixed price per unit: `per_stay`
     family `fixed`, or a priced card `perUnit`). The engine bills it per unit, never through `per_person`.
   - **« Inclus pour les extérieurs »**: a whole number from 0 to `sessionMaxPeople`, default 0.
   Nothing in the code names a bathrobe: the plugin speaks of « équipement par personne », and the
   operator chooses the article and its name (« Peignoir »).
2. Without an equipment article, every rule below is inert and every price stays as today.
3. The equipment's **unit price is the article's price** in the catalogue, the same for hosted guests
   and outside customers. Its VAT is the article's VAT. Nothing is typed twice.
4. The chosen article stays an ordinary catalogue article: it can still be sold on its own wherever it
   was sellable before.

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
   The engine still produces a distinct line. **The team sees it and the invoice prints it**: « Peignoir ×
   2 » on the visit fiche, the voucher fiche, « Nouveau bon » and the customer's invoice, with the
   article's own VAT (Q1, 2026-11-29).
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

### 3.E Hosted guests: the count on the session

18. Each hosted session carries `equipment` (count), stored in `reservation_resources.sessions`
    (`[{date,start,end,equipment}]`). Missing = 0, and a new session starts at 0 (Q6, 2026-11-29).
19. The session editor of the fiche (`ResourceSessionsPicker`) shows a « Peignoirs » count (the
    article's name) beside each session, with **its price** (« 2 × 8 € = 16 € »), read from the server's
    preview, never computed in React. The SAS « Planifier » step shows the same field.
20. **The money follows the option rules.** The equipment of a stay's sessions is one option line of the
    stay (`opt:<id>` or `res:<id>` of the article), quantity = Σ of the sessions' counts, written by the
    server when the sessions are saved. The operator does not edit that line by hand: it is managed by
    its sessions. It is therefore routed, paid and frozen like any option:
    - before arrival: in the stay's totals, collected in the balance or the arrival complement, with the
      SAS recap's choice « Payé maintenant » / « En fin de séjour »;
    - after arrival: in the end-of-stay complement
      ([mid-stay-extras-to-end-of-stay-complement.md](../sas/mid-stay-extras-to-end-of-stay-complement.md)),
      with the frozen-at-arrival rule ([mid-stay-extras-on-locked-fiche.md](../sas/mid-stay-extras-on-locked-fiche.md)
      rule 6: a count sold at arrival can be raised, not lowered);
    - an offered stay line stays offered.
   (D3 decision, 2026-11-29: "afficher le prix et demander un règlement exactement comme lorsqu'ils
   achètent une option".)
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

### 3.G Not in this spec's engine path

25. Stock: the number of bathrobes owned is not checked. Two sessions can each ask for 8.
26. One equipment article per resource. Several (bathrobe + towel) is out of scope.

**Edge cases:**
- `included` > `sessionMaxPeople` → refused at save (« Inclus pour les extérieurs » cannot exceed the maximum of people).
- The equipment article is archived → the resource shows a refusal on the field, quotes keep working with the stored price until the operator picks another article or none.
- `people` missing on an outside quote → 400 `PEOPLE_REQUIRED` once the resource has an equipment article; without one, the old call stays valid (old connectors keep working, rule of [wordpress-plugin.md](../site/wordpress-plugin.md) on mixed versions).
- An old connector (≤ 1.27.x) sends no `people` on quote → the server prices for `included` people and confirms with the people sent at confirm; confirm re-prices with the real people and refuses if the amount differs (`PRICE_CHANGED`, existing behaviour).

---

## 4. Architecture

> **Fat backend, thin frontend.** The count of billed units, the price, the merge of the line into the
> session for outside views: all server-side. Clients send `people` / `equipment` and render what
> comes back.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin migration | `plugins/hourly-resources/migrations.js` | T | `resources.equipmentArticleRef TEXT`, `resources.equipmentIncludedExternal INTEGER NOT NULL DEFAULT 0` (core table, added by the plugin migration like `sessionMaxPeople`'s neighbours — or `database.js` if the resource columns live there) |
| models | `models/resourcesModel.js` | T | Read/write the two columns |
| controllers | `controllers/resourcesController.js` | T | Validate rule 1 (article exists, price does not read the stay, `included` ≤ max) |
| plugin | `plugins/hourly-resources/equipment.js` | C | Pure: `billedUnits({ customer, people, count, included })`, `equipmentLine(article, units)`; the single place of rules 5-6 |
| plugin | `plugins/hourly-resources/sessionQuote.js` | T | `quoteSession` adds the equipment line (priced by the engine on the article, `perUnit`/`fixed` × units) to the session's lines; returns `equipment: { units, cents, label }` |
| plugin | `plugins/hourly-resources/outsideOffer.js` | T | `quote` / `bookOutside` take `people`; `limits()` returns `equipment: { label, included }` |
| plugin | `plugins/hourly-resources/publicSessionService.js` | T | `compose`/`quote` take `people` (rule 8), merged outside view (rule 9), `resources()` exposes nothing about `included` |
| plugin | `plugins/hourly-resources/bookingPricing.js` | T | Team bookings priced with `people` (rule 23) |
| plugin | `plugins/hourly-resources/bookingsModel.js` + `controller.js` | T | `setPeople` re-prices (rule 24) |
| plugin | `plugins/hourly-resources/` stay hook (sessions save) | T | Write the managed stay line Σ equipment (rule 20) when a reservation's sessions are saved |
| core | `utils/sasOptionSale.js` / reservation save path | T | Accept a server-managed option line (no hand edit) — reuse the « managed line » pattern if one exists, else a `managedBy: 'resource:<id>'` tag on `reservation_options` |
| plugin | `plugins/hourly-resources/` planning payload | T | `equipment` count on each card (rule 22) |
| plugin | `plugins/gift-vouchers/offerService.js` | T | `people` in price/order requests, `contents.people`, `engineRequestOf` passes it |
| plugin | `plugins/gift-vouchers/useService.js` | T | `open` returns `people`; `compose`/`quote` take `people`; supplement for extra people (rule 16) |
| plugin | `plugins/gift-vouchers/contentsText.js` | T | « pour N personnes » in `contentLines` (rule 14) |
| plugin | `plugins/gift-vouchers/voucherPdf.js`, `mailTemplate.js`, `cardBack.js`, `useMail.js` | T | Read `contentLines` (no own wording) |
| plugin | `plugins/gift-vouchers/routes/public.js` + controllers | T | Pass `people` |
| plugin | `plugins/guest-app/bathPlan.js` | T | Equipment count on a guest-app bath booking |
| SDK | `plugins/sdk/version.js`, `coreModules.json` | T | Minor bump if a core entry point is added |
| manifests | `hourly-resources`, `gift-vouchers` (+ `guest-app` if Q3) | T | Version + French changelog (registry rule 28) |
| tests | `tests/per-person-equipment.unit.test.js` | C | Rules 5-7, 9, 12-17, 20, edge cases |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin | `plugins/hourly-resources/HourlyResourceFields.jsx` (or `ResourceEditorPanel`) | T | « Équipement par personne » (article picker) + « Inclus pour les extérieurs » |
| plugin | `plugins/hourly-resources/ResourceSessionsPicker.jsx` | T | « Peignoirs » count per session + server price |
| plugin | `plugins/hourly-resources/SasSchedulingStep.jsx` | T | Same field in the SAS |
| plugin | `plugins/hourly-resources/ResourceBookingDialog.jsx` | T | « Personnes » field, re-quote |
| plugin | `plugins/hourly-resources/PlanningResourceCard.jsx`, `ResourcePlanningPage.jsx` | T | « 3 peignoirs » |
| plugin | `plugins/hourly-resources/OutsideBookingPage.jsx`, `ResourceArrivalDialog.jsx` | T | People moves the price (Q4) |
| plugin | `plugins/gift-vouchers/NewVoucherPage.jsx`, `GiftVoucherDetail.jsx` | T | People field / display |
| page | `pages/ReservationPage.jsx` | T | The managed equipment line shown read-only with « Réglé par les séances » |

**Component reuse:** consumed — `QuantityField` (counts), `BoundedNumberField`, existing article picker of
the suggested-articles settings, `StatusBadge`. Created — none. Specific — none.

### 4.3 WordPress connector (`integrations/wordpress/guestflow-booking`)

| File | Change |
|---|---|
| `blocks/session-booking/view.js` | People stepper re-quotes (rule 8); `prefill` sets the voucher's people (rule 15) |
| `blocks/gift-voucher/view.js` | « Personnes » stepper in the purchase form, sent in `composeRequest`; card back reads « pour N personnes » |
| `includes/class-gf-rest-proxy.php` | `people` whitelisted on `offer/price`, `voucher order`, `use/quote`, `sessions/quote` |
| `includes/class-gf-blocks.php` | i18n strings (FR/EN) |
| version × 3 + readme changelog | 1.28.0 |

### 4.4 API contract

| Method | Endpoint | Change |
|---|---|---|
| POST | `/public/v1/sessions/quote` | + `people` (int); response unchanged in shape, the session line already merged |
| POST | `/public/v1/gift-vouchers/offer/price`, `…/orders` | + `people` |
| POST | `/public/v1/gift-vouchers/use` | response + `voucher.people` |
| POST | `/public/v1/gift-vouchers/use/quote` | + `people` |
| GET/PUT | `/api/resources/:id` | + `equipmentArticleRef`, `equipmentIncludedExternal` |
| PUT | `/api/reservations/:id` | sessions carry `equipment` |
| POST/PUT | `/api/plugins/hourly-resources/bookings` | `people` priced |

All additions are backward compatible for the public API (no `X` change): an old connector without
`people` keeps working (edge cases).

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

### Server unit tests (`tests/per-person-equipment.unit.test.js`)
- [ ] Rule 5: outside, 1..8 people, included 2 → 0,0,1..6 units.
- [ ] Rule 6: hosted count billed in full.
- [ ] Rule 2: no article → prices identical to master.
- [ ] Rule 9: public payloads carry no equipment line and no « inclus ».
- [ ] Rules 12-17: voucher price by people, frozen `contents.people`, `contentLines`, use refused with another people count (`PEOPLE_LOCKED`), missing people.
- [ ] Rule 21: guest-app bath booking with a count, routed to the end-of-stay complement.
- [ ] Rule 24: visit people up → equipment due; down below the paid people → refused.
- [ ] Rule 20: stay line = Σ sessions; before / after arrival routing; frozen at arrival.
- [ ] Rule 23-24: team booking and `setPeople` re-price.
- [ ] Edge cases: archived article, included > max, old connector without people.

### Manual UI verification
- [ ] Resource fiche: pick « Peignoir », included 2.
- [ ] Fiche of a stay: add a session with 2 bathrobes, see the price, SAS recap « Payé maintenant / En fin de séjour ».
- [ ] Planning card shows « 2 peignoirs ».
- [ ] Site: 4 people → price up, no robe named; voucher for 4 → PDF back « pour 4 personnes »; use the code → people = 4.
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

Resolved on 2026-11-29 (HTML summary):
- **Q1** — the equipment line is shown in GuestFlow and on the invoice (rule 9).
- **Q2** — a voucher's people are locked to the voucher's number (rule 16).
- **Q3** — the guest app offers the count with its price (rule 21).
- **Q4** — changing the people of a visit moves its price (rule 24; not below the people already paid for).
- **Q5** — 2 people by default on the site (rule 11).
- **Q6** — a hosted session's count starts at 0 (rule 18).
