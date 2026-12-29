# Billing address asked on the site's session booking form

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/session-booking-billing-address` |
| **Created** | 2026-12-18 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for decision** | [`docs/specs/2026-12-18-session-booking-billing-address.html`](../../docs/specs/2026-12-18-session-booking-billing-address.html) (interactive, desktop and 390 px) |

---

## 1. Context

A nordic bath session booked and paid on the website gets a Qonto invoice made out to the booking's client record
(`bookingsModel` invoice basis, `outside-booking-client-record` rule 20). The site's session form
(`integrations/wordpress/guestflow-booking/blocks/session-booking/view.js`) asks first name, last name, e-mail and
phone, never an address. A new client record therefore has none, and the invoice goes to Qonto with the placeholder
« . » for street, postcode and city (`sale-invoice-billing-address` rule 7, whose §8 left the bath form out). The
invoice is valid but useless to a customer who wants to claim it.

The gift voucher form has asked a « Facturation » group since 2026-12-17 (`sale-invoice-billing-address` rules 1-4),
validated by `server/src/plugins/gift-vouchers/billing.js`. The country sent to Qonto for a session is always `FR`.

## 2. Goal

A customer who pays a session on the site types the address their invoice carries, with the same fields, checks and
look as the voucher form. Name and first name are not asked again: the contact fields already give them.

## 3. Functional rules

### 3.A The form

1. In the « Vos coordonnées » section, after e-mail and phone, the form gets the group **« Facturation »** with four
   fields: « Adresse », « Code postal », « Ville », « Pays ». « Pays » is the voucher form's select (France by
   default, Belgique, Suisse, Luxembourg, Allemagne, Pays-Bas, Royaume-Uni, Espagne, Italie). Same layout as the
   voucher's (rule 4 there): stacked on mobile, postcode ⅓ + city ⅔ from 480 px, fields at least 48 px tall.
2. **Required when there is something to pay.** The group shows, and its fields are required, whenever the session
   costs something (`dueCents > 0`). A gift voucher that covers the whole session leaves nothing to invoice: the group
   is hidden and nothing is sent. It reappears as soon as a paid add-on or extra time makes the total due positive.
3. **Validation, the server deciding**: the voucher's checks (France → postcode 5 digits; other country → 1 to 20
   characters; every text ≤ 200 characters), refused as `BILLING_INVALID` with the field
   (`billing.street` | `billing.postcode` | `billing.city` | `billing.country`). The form shows the message under the
   field and focuses it, and hints the same before sending. A connector older than this one sends no `billing`: the
   booking is accepted and the placeholder covers the invoice, as for the voucher.
4. English page: « Billing », « Address », « Postcode », « City », « Country » (the voucher's `gv*` texts are reused).
4a. **Cities suggested from the postcode** _(Adrien 2026-12-18)_, on this form **and on the gift voucher form** (one
   shared « Facturation » group). With « France » and 5 digits typed, the page asks the State's public API
   (`https://geo.api.gouv.fr/communes?codePostal=<cp>&fields=nom`, no key, from the browser). One commune → « Ville »
   is filled if empty or if it still holds a previous suggestion; several → they are offered as the field's
   suggestions (`<datalist>`), the guest picks or types. Nothing found, an error or a timeout (3 s) → nothing
   happens, the field stays free. A city typed by hand is never overwritten. Another country → no lookup. Only the
   postcode leaves the page; the server still judges the city as free text (rule 3).

### 3.B From the form to the invoice

5. Both site paths take `billing`: a session paid by card (`POST /sessions/confirm`) and a session booked with a
   gift voucher plus a paid part (`POST /gift-vouchers/use/confirm`).
6. **The client record carries the address** _(arbitrage A, Adrien 2026-12-18: replace)_. When the booking finds or makes
   its client (`outside-booking-client-record` rules 11-12), the typed street, postcode and city replace the record's
   (`street`, `postalCode`, `city`; `streetNumber` emptied and the one-line `address` set to the street, the client
   form's convention, so the invoice reads one street). The change is traced in the client history like the rename,
   the new street included; the same address typed again writes nothing.
7. **The country** _(arbitrage B, Adrien 2026-12-18: asked)_ is stored on the booking (`resource_bookings.billingCountry`,
   existing column) and the invoice sends it as Qonto's `country_code` instead of the fixed `FR`. A booking without
   one stays `FR`. The country is part of the identity a Qonto client is reused for (`resource-booking-pricing-and-invoicing`
   rule 50): a Belgian booking never reuses the French client of the same address; a French identity keeps its digest.
7a. **The WordPress proxy relays `billing`** (`class-gf-rest-proxy.php` `voucher_fields`, type `billing`: strings of
   the five known keys only) on the session confirm, the voucher use confirm **and the gift voucher order**. Found in
   review (2026-12-18): the proxy dropped it, so since `sale-invoice-billing-address` the vouchers bought on the site
   reached GuestFlow without their address too.
8. The rest is unchanged: the invoice is issued at payment and joins the confirmation within 30 s
   (`sale-invoice-billing-address` rules 11-13); a missing field still goes as « . ».

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| shared | `server/src/shared/billingAddress.js` | C | `readBilling(raw, { name })` moved from the gift-vouchers plugin; `name: false` skips the name (session form). |
| plugin SDK | `server/src/plugins/sdk/index.js` · `server/src/plugins/sdk/coreModules.json` · `server/src/plugins/sdk/coreModuleHistory.json` | T | Core module `billingAddress` (SDK minor, `versions.d/` fragment; recorded under `next`). |
| plugin `gift-vouchers` | ~~`server/src/plugins/gift-vouchers/billing.js`~~ | T | Deleted; `server/src/plugins/gift-vouchers/offerService.js` reads the core module. |
| plugin `gift-vouchers` | `server/src/plugins/gift-vouchers/controllers/publicUseController.js` | T | `confirm` passes `billing` on (the `POST /gift-vouchers/use/confirm` controller; `server/src/plugins/gift-vouchers/controllers/publicOrdersController.js` is the purchase one and is unchanged). |
| plugin `gift-vouchers` | `server/src/plugins/gift-vouchers/useService.js` | T | `confirm` judges `billing` when the part to pay is positive (`BILLING_INVALID`), keeps it on the use until the bank confirms, hands it to `bookOutside` (rules 2, 3, 5). |
| plugin `gift-vouchers` | `server/src/plugins/gift-vouchers/models/usesModel.js` · `server/src/plugins/gift-vouchers/migrations.js` | T | `gift_voucher_uses.billing TEXT NULL` (JSON), migration `gift_voucher_uses_billing_v13`: the use is booked later, on the bank's word, so the address must wait on its row. |
| plugin `gift-vouchers` / `hourly-resources` | `server/src/plugins/gift-vouchers/publicTextsEn.js` · `server/src/plugins/hourly-resources/publicTextsEn.js` | T | `messageOf` accepts a bilingual `{ fr, en }` message (the shared module's refusal). |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/publicSessionController.js` | T | `confirm` passes `billing` on. |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/publicSessionService.js` | T | `confirm` reads `billing` when `dueCents > 0` (rules 2-3), stores it on the order, hands it to `bookOutside`. |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/sessionOrdersModel.js` | T | Stores the order's `billing` (JSON). |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/outsideOffer.js` | T | `bookOutside` hands the address to `findOrCreate` and the country to the booking (rules 6-7). |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/bookingsModel.js` | T | Invoice basis: `countryCode` from `billingCountry`, else `FR`. |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/invoicing.js` | T | `requestOf` / `documentRequestOf` use the basis' country instead of the fixed `FR`. |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/migrations.js` | T | Order table column `billing TEXT NULL` (JSON), migration `resource_session_orders_billing_v27`. |
| plugin SDK | `server/src/plugins/sdk/coreServices.js` | T | `clients.findOrCreate(payload, { address })`: a new record carries the address, a reused one has it replaced. |
| domains/clients models | `server/src/domains/clients/models/clientsModel.js` | T | `fillEmpty` accepts `address: { street, postcode, city }` and replaces the record's (rule 6). |

### 4.2 Client side and the WordPress connector

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| WordPress connector | `integrations/wordpress/guestflow-booking/assets/billing-parts.js` | C | The « Facturation » group (fields, hints, `BILLING_INVALID` display, `billing` body) and the city lookup of rule 4a, shared by both blocks. |
| WordPress connector | `integrations/wordpress/guestflow-booking/blocks/gift-voucher/view.js` | T | Builds its group from `integrations/wordpress/guestflow-booking/assets/billing-parts.js` (keeps its name field); gains the city lookup. |
| WordPress connector | `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php` | T | Registers `integrations/wordpress/guestflow-booking/assets/billing-parts.js` as a dependency of both blocks. |
| WordPress connector | `integrations/wordpress/guestflow-booking/blocks/session-booking/view.js` | T | « Facturation » group, shown when due > 0, hints, `BILLING_INVALID` under its field, `billing` in both bodies. |
| WordPress connector | `integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php` | T | Relays `billing` to the three routes (rule 7a). |
| WordPress connector | `integrations/wordpress/guestflow-booking/assets/style.css` | T | Reuses the voucher's `.gf-gv-billing` / postcode-city row. |

No GuestFlow screen changes: the address shows in the client card as any address.

### 4.3 API contract

| Method | Path | Change |
|---|---|---|
| POST | `/sessions/confirm` (public) | Body gets `billing: { street, postcode, city, country }`; `422 { error: { code: 'BILLING_INVALID', details: [{ field: 'billing.postcode' }] } }`. |
| POST | `/gift-vouchers/use/confirm` (public) | Same, when the part to pay is positive. |

## 5. Data model

- Session order table: `billing TEXT NULL` (JSON). Existing orders `NULL`.
- `gift_voucher_uses.billing TEXT NULL` (JSON), same shape; a use is booked on the bank's word, after the confirmation.
- `clients.street` / `postalCode` / `city` written from the site (rule 6). No new client column.
- `resource_bookings.billingCountry` written again (existing, nullable).

## 6. UI / UX

Mock-up: `docs/specs/2026-12-18-session-booking-billing-address.html` — the contact section with the group, the
refusals, the group hidden when a voucher covers everything, desktop and 390 px.

## 7. Test plan

### Server unit tests (`server/src/tests/session-booking-billing-address.unit.test.js`, and `server/src/plugins/gift-vouchers/tests/voucher-use-billing-address.unit.test.js` for the voucher-use path)

- `readBilling` with `name: false`: France postcode refused at 4 digits, Belgique « 1000 » accepted, 201 characters refused.
- `/sessions/confirm` with due > 0 and no `billing` field at all → accepted (old connector); with an incomplete one → `BILLING_INVALID` + field.
- A voucher covering everything: `billing` not required.
- New client → address stored; known client with another address → replaced, the new street in the history; the same address again → no history line.
- The country changes the Qonto client identity; FR keeps the old digest.
- Invoice request: `countryCode` = `BE` for a Belgian booking, `FR` without one.
- The voucher form's existing tests still pass on the moved module.

### Manual UI verification

- Connector tests (`client/src/__tests__/wordpress-connector/wordpress-session-booking.billing-address.test.js`): group shown / hidden, hints, refusal, voucher covering everything, city lookup on both forms, a suggested city withdrawn when the country or the postcode changes; `client/src/__tests__/wordpress-connector/wordpress-proxy.billing.test.js`: the proxy relays `billing` (rule 7a).
- Site form at 390 px and 1280 px, FR and EN: group visible, postcode refused with France, accepted with Belgique.
- Voucher code covering everything: group hidden; add a paid add-on: group shown.
- Postcode 74300 (several communes): suggestions offered; 75001: « Paris » filled; a city typed first is kept; Belgique: no lookup; API unreachable (offline): free typing, no error. Same on the gift voucher form.
- A test booking (dev, faked issuer): the client card shows the address, the invoice request carries it.

## 8. Out of scope

- The desk booking form and « Mon bain » / guest app bookings (guests of a stay already have a client record).
- Asking the billing name separately from the contact name.
- A country column on the client record.

## 9. Open questions

None.

Resolved (Adrien, 2026-12-18):
- Cities suggested from a French postcode, on the session and the gift voucher forms (rule 4a).
- A. A known client with another address: the typed address replaces it, traced in the client history.
- B. « Pays » is asked, as on the gift voucher form.
