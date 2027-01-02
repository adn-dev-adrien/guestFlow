# Public API for the WordPress showcase site

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-website-booking`: rules 1-14, 16-25 |
| **Branch** | `feature/public-api` _(user-managed)_ |
| **Created** | 2026-06-08 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (spec reorganization).** §4.1 gains a current-file-map note: the public tree, projections and validation live in `plugins/website-booking/` (verified in `server/src/plugins/website-booking/`); no rule changed.

---

## 1. Context

A public WordPress showcase site is being built. A visitor must be able to:

1. browse a per-property availability calendar,
2. pick dates and get a **quote** (with options),
3. send a **booking request** (NOT a firm reservation).

WordPress will **not** call GuestFlow from the visitor's browser. A trusted
**server-to-server proxy** (WordPress backend → GuestFlow) makes the calls. The
caller is a confidential backend, not the public, so it can hold a secret API key.

Today the entire GuestFlow API lives under `/api/*` and is **fail-closed behind a
session guard** ([index.js:117-130](../../server/src/index.js#L117-L130)): every route except
`/api/auth/*`, `/api/version`, and the public iCal export requires a logged-in admin
session cookie. The SPA is the only consumer. There is **no API versioning** and **no
machine-to-machine credential**.

We therefore need a **separate PUBLIC API surface**, distinct from the INTERNAL admin
API, with its own authentication (a dedicated API key), its own rate limiting, its own
uniform error format, and a read-only posture except for the booking-request endpoint.

The pricing engine ([utils/pricing.js](../../server/src/domains/pricing/utils/pricing.js),
`calculateReservationQuote`) is the source of truth for money and **must be reused, never
reimplemented**. Availability already consolidates platform blocks because iCal imports
land in the `reservations` table as rows with `sourceType='ical'`; the existing
occupied-dates computation already folds them in together with establishment closures.

## 2. Goal

Expose a small, versioned, key-authenticated **public API** (`/public/v1/*`) that lets the
trusted WordPress proxy list properties, read consolidated availability and proposable
options per property, compute a quote through the existing pricing engine, and submit a
booking request that lands as a **pending** record in the admin app — without ever exposing
the internal admin API, guest PII of other bookings, or any write capability beyond the
single booking-request endpoint.

## 3. Functional rules

### Core functional rules
15. **The availability re-check sees a neighbour's edges** (fixed at the 2026-10-27 audit). A late
    check-out blocks the night of its departure day and an early check-in the night before its
    arrival; `utils/blockedDates.computeBlockedDates` reads the reservations one day wider on each
    side and returns only the nights of the asked window, so the exact-window re-checks of `/quote`,
    `/booking-requests`, `/pay` and the Google feed see them.
## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/calendar/routes/` | ~~`server/src/routes/public/index.js`~~ | C | Mounts the `/public/v1` sub-router; applies public API-key auth + `publicApiLimiter` to the whole tree. |
| `server/src/domains/calendar/routes/` | ~~`server/src/routes/public/properties.js`~~ | C | `GET /properties`, `GET /properties/:id`, `GET /properties/:id/options`, `GET /properties/:id/availability`. Thin: validate → controller → project. |
| `server/src/domains/calendar/routes/` | ~~`server/src/routes/public/bookingRequests.js`~~ | C | `POST /booking-requests`. Thin: honeypot + `bookingRequestLimiter` → controller. |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/propertiesModel.js`, `server/src/domains/catalogue/models/optionsModel.js`, `server/src/domains/reservations/models/reservationsModel.js` (occupied-dates), `server/src/domains/devis/models/devisModel.js`, `server/src/domains/clients/models/clientsModel.js`, `server/src/domains/calendar/models/establishmentClosuresModel.js` | T/REUSE | Called as-is by the public controllers. `devisModel`/`reservationsModel` gain awareness of the new `requestOrigin` column. |
| `server/src/middleware/` | `server/src/domains/catalogue/utils/requirePublicApiKey.js` | C | Constant-time compare of `Authorization: Bearer`/`X-API-Key` against `PUBLIC_API_KEY`; 401 on miss. |
| `server/src/middleware/` | `server/src/domains/catalogue/utils/rateLimiters.js` | T | Add `publicApiLimiter` + `bookingRequestLimiter`. |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing.js` | REUSE | **Untouched.** Called by `publicQuoteController` and indirectly by the devis create path. |
| `server/src/domains/payments/controllers/public/` | `server/src/domains/catalogue/utils/publicHttp.js` (`answerBodyRefusal`), `server/src/domains/payments/controllers/public/publicPaymentController.js`; `server/src/domains/settings/utils/bodyParserRefusal.js`, `server/src/domains/catalogue/utils/publicLabels.js`, `server/src/index.js` | T (2026-11-03) | Rule 22: the parser's refusal in the public envelope, language and return path read as strings only. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/blockedDates.js`, `server/src/domains/catalogue/utils/publicLabels.js` | T (2026-10-27) | Reservations read one day wider so a neighbour's late check-out / early check-in counts (rule 15); `maxNights` + `changeover` refusals in FR/EN. |
| `server/src/domains/catalogue/controllers/` | `server/src/domains/catalogue/controllers/optionsController.js`, `server/src/domains/payments/controllers/public/publicPaymentController.js` | T (2026-10-27) | Negative option price refused (rule 14); `pay` re-checks the stay rules (rule 12). |
| `server/src/scheduledTasks.js` | `server/src/scheduledTasks.js` | T (only if hold enabled) | Releases expired holds (see §8). |
| `server/src/database.js` | `server/src/database.js` | T | Idempotent migration: add `reservations.requestOrigin TEXT` (NULL); if hold enabled, add hold columns/table. |
| `server/src/index.js` | `server/src/index.js` | T | Mount `app.use('/public/v1', require('./routes/public'))` **before** the `/api` guard block; add `trust proxy` already present. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|

### 4.3 API contract

| Method | Endpoint | Scope | Auth | Body | Response | Notes |
|---|---|---|---|---|---|---|
| GET | `/public/v1/properties` | public | key | — | `{ data: [PublicProperty] }` | List of bookable properties. |
| GET | `/public/v1/properties/:id` | public | key | — | `{ data: PublicPropertyDetail }` | 404 if unknown. |
| GET | `/public/v1/properties/:id/options` | public | key | — | `{ data: [PublicOption] }` | Options applicable to the property = linked + global ("Tous les logements"). **Ordered cheapest-first** (by `price` ascending). |
| GET | `/public/v1/properties/:id/resources` | public | key | — | `{ data: [PublicResource] }` | Resources applicable to the property (`resource_properties` pivot, empty = global), with the **effective per-property price** (`property_resource_prices`). `PublicResource = { id, name, description, priceType, price, priceUnitLabel, quantityLabel, showsSchedulingNote, freeLabel }` — stock/slots/opening hours stripped. `freeLabel` (2026-09-23) is the ready-to-render sentence for what a stay gets without paying, from `property_resource_prices.freeMinutes` (« 1 h offerte par séjour »), `null` when nothing is offered — never the raw minute count. **Ordered cheapest-first** (by `price` ascending). |
| GET | `/public/v1/properties/:id/availability?from=&to=` | public | key | — | `{ data: PublicAvailability }` | Consolidated blocked dates; defaults today…+12mo; max 365d. |
| POST | `/public/v1/quote` | public | key | `QuoteRequest` | `{ data: PublicQuote }` | Computes via engine; no persistence. `QuoteRequest`/booking accept `resources: [{resourceId, quantity}]` (sanitised like options); `PublicQuote` adds `resources[]` + `resourcesTotal`. Each resource line carries `{ resourceId, name, quantity, billedQuantity, offeredNote, unitPrice, total, offered }` — `billedQuantity` is what is charged once the free allowance is taken off and `offeredNote` the sentence naming the free share of a partly-offered line (« 1 h offerte »), `null` when the line is billed in full or offered in full (2026-09-23). |
| POST | `/public/v1/booking-requests` | public | key | `BookingRequest` | `201 { data: BookingRequestReceipt }` | Pending devis; rate-limited + anti-spam. |

#### Endpoint detail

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
