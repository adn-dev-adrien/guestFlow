# Public API for the WordPress showcase site

| Field | Value |
|---|---|
| **Status** | Implemented |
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

### Inventory & classification of existing endpoints

Before specifying, here is the inventory of the existing INTERNAL endpoints/engines relevant
to the public surface, each classified as **[REUSE]** (call as-is internally),
**[PUBLIC VARIANT]** (expose a new read-only public projection backed by the same data/logic),
or **[CREATE]** (genuinely new logic).

| # | Existing internal asset | File | Classification | Public counterpart |
|---|---|---|---|---|
| 1 | `calculateReservationQuote(db, …)` pricing engine | [pricing.js:829](../../server/src/domains/pricing/utils/pricing.js#L829) | **[REUSE] as-is** | Backs `POST /public/v1/quote`. Never reimplemented. |
| 2 | `POST /api/reservations/calculate-price` | [reservationsController.js:195](../../server/src/domains/reservations/controllers/reservationsController.js#L195) | **[PUBLIC VARIANT] read-only** | `POST /public/v1/quote` — same engine, public input projection in, public quote projection out. |
| 3 | `GET /api/properties` (list) | [propertiesController.js:17](../../server/src/domains/catalogue/controllers/propertiesController.js#L17) | **[PUBLIC VARIANT] read-only** | `GET /public/v1/properties` — public field projection only. |
| 4 | `GET /api/properties/:id` (detail + pricingRules/icalSources/documents) | [propertiesController.js:21](../../server/src/domains/catalogue/controllers/propertiesController.js#L21) | **[PUBLIC VARIANT] read-only** | `GET /public/v1/properties/:id` — public projection; **strips** iCal URLs/tokens, internal tax config, sync state. |
| 5 | `GET /api/options` + per-property applicability (`propertyIds`) | [optionsController.js:5](../../server/src/domains/catalogue/controllers/optionsController.js#L5) | **[PUBLIC VARIANT] read-only** | `GET /public/v1/properties/:id/options` — only options applicable to that property, public projection. |
| 6 | `GET /api/reservations/occupied-dates/:propertyId` (reservations incl. `sourceType='ical'` platform blocks + closures) | [reservationsController.js:169](../../server/src/domains/reservations/controllers/reservationsController.js#L169), [occupancy.js](../../server/src/domains/reservations/utils/occupancy.js) | **[PUBLIC VARIANT] read-only** | `GET /public/v1/properties/:id/availability` — consolidated blocked dates, **no source attribution / no PII**. |
| 7 | `GET /api/establishment-closures` | [establishmentClosuresController.js](../../server/src/domains/calendar/controllers/establishmentClosuresController.js) | **[REUSE] internally** | Not exposed directly; folded into availability (#6). |
| 8 | iCal sync (imports become `reservations` rows) | [routes/ical.js](../../server/src/domains/calendar/routes/ical.js), [icalParser.js](../../server/src/shared/icalParser.js) | **[REUSE] internally** | Not exposed; platform blocks already visible via availability (#6). |
| 9 | `POST /api/devis` (devis create, lifecycle draft→sent→accepted→converted) | [devisController.js:51](../../server/src/domains/devis/controllers/devisController.js#L51) | **[REUSE] internally** | Backs `POST /public/v1/booking-requests`: a booking request is persisted as a **draft devis** flagged `requestOrigin='public'`. |
| 10 | `POST /api/reservations` (firm reservation create) | [reservationsController.js:257](../../server/src/domains/reservations/controllers/reservationsController.js#L257) | **NOT exposed** | A public booking request must never create a confirmed reservation. Admin converts later via existing devis→reservation flow. |
| 11 | Client create/lookup | [clientsController.js](../../server/src/domains/clients/controllers/clientsController.js) | **[REUSE] internally** | Booking request resolves/creates a client from the guest's contact details. |
| 12 | Session auth guard + role guard | [index.js:117-130](../../server/src/index.js#L117-L130) | **[REUSE] untouched** | Public API mounts on a separate tree, never behind this guard. |
| 13 | `apiLimiter` / `loginLimiter` | [rateLimiters.js](../../server/src/domains/catalogue/utils/rateLimiters.js) | **[PUBLIC VARIANT]** | New `publicApiLimiter` + `bookingRequestLimiter` added to the same module. |

### Core functional rules

1. **Separate surface.** All public endpoints live under `/public/v1/*`. This tree is mounted
   **before** and **outside** the `/api` session guard. The internal `/api/*` API is **not
   modified** — the SPA keeps working unchanged.
2. **Key auth on every public endpoint**, including reads. The proxy sends
   `Authorization: Bearer <PUBLIC_API_KEY>` (or `X-API-Key: <PUBLIC_API_KEY>`). A missing/invalid
   key → `401 UNAUTHENTICATED`. The key is a single shared secret for the WordPress proxy,
   **distinct** from any admin user credential, stored in `server/.env.local`
   (`PUBLIC_API_KEY=…`). No key, no access — fail closed.
3. **Read-only except booking requests.** Only `POST /public/v1/booking-requests` writes. All
   other public endpoints are `GET` (plus `POST /public/v1/quote`, which **computes** but does
   **not persist**). This is **strict**: a public GET must trigger **zero** DB writes — including
   incidental side effects. The property-detail read therefore uses
   `propertiesModel.getByIdPublicReadOnly` (a pure SELECT), **never** `getByIdWithDetails`, which
   seeds default timed options as a side effect. Locked by `tests/public-catalog-readonly.unit.test.js`.
4. **No sensitive data in URLs.** The API key travels in a header, never in the query string or
   path. Guest PII (name/email/phone/message) travels only in a `POST` body, never in a URL.
5. **Public projections only.** Public responses expose a deliberately reduced field set. They
   **never** include: iCal source URLs/tokens, sync status, accounting buckets
   (`acompteContribTtc`/`soldeContribTtc`), payment state, internal notes, client PII of other
   bookings, platform names attached to availability blocks, or VAT-internal net breakdowns
   unless explicitly listed.
6. **Quote = engine, with zero price control exposed.** `POST /public/v1/quote` calls
   `calculateReservationQuote(db, …)` with a sanitized parameter set and returns a **public
   projection** of its output. The public API may pass **only the engine's pricing inputs** (dates,
   guest counts, and `optionId`+`quantity`); it can never **set, adjust, discount, or offer** a
   price, nor choose a platform. Concretely, `validateStayInput` rebuilds the
   value from a strict whitelist, so the following from the body are **always dropped before the
   engine and before persistence**: `customPrice`, `discountPercent`, `platform` (forced to
   `direct`), `clientGrossAmount`, `depositAmount`, `cautionAmount`, `finalPrice`, `priceOverride`,
   `adjustedPrice`, `offeredOptionIds`, any per-option or per-resource
   `offered`/`free`/`unitPrice`/`price`, and `selectedResources`. Each option is reduced to
   `{ optionId, quantity }` and each resource to `{ resourceId, quantity }`: **resources are public**
   (the property's applicable resources, `GET /properties/:id/resources`, priced server-side at the
   per-property price — corrected at the 2026-10-27 spec review, this rule used to say they were not a
   public concept). Locked by
   `tests/public-input-validation.unit.test.js` (price-immutability case).
7. **Booking request is pending, never confirmed.** A successful `POST
   /public/v1/booking-requests` creates a **draft devis** (`kind='devis'`, `devisStatus='draft'` —
   the natural "awaiting admin review" state of the existing devis lifecycle; the new
   `requestOrigin='public'` marker is set by a post-create UPDATE) with server-computed pricing,
   attached to a resolved-or-created client, plus the guest's free-text message. The
   visitor-facing receipt reports `status: "pending"`. It does **not** block the calendar (see
   Rule 11) and is **not** a reservation.
8. **Strict input validation at the public boundary.** Every field is validated for type, range,
   and format before any engine/DB call. `propertyId` must exist; `startDate < endDate`; dates
   are ISO `YYYY-MM-DD`; the stay starts today or later (the accommodations' day, Europe/Paris),
   lasts at most **365 nights** (`MAX_STAY_NIGHTS`) and ends at most **730 days** from today
   (`MAX_BOOKING_HORIZON_DAYS`) — on `/quote` and `/booking-requests` alike, before the engine walks
   the stay night by night (2026-10-23: an `endDate` of `9999-12-31` blocked the server for
   seconds); guest counts are non-negative integers within the property capacity;
   `babyBeds` is a non-negative integer (couchage), capped server-side at the number of babies and
   persisted on the devis `babyBeds` field (NOT as a "Lit bébé" resource line — see
   specs/site/site-booking-notifications.md §3 rule 16); option ids must be applicable to the property;
   email is RFC-valid; phone is non-empty. On failure → `422 VALIDATION_FAILED` with a `details`
   array.
   *Amended 2026-12-07 (specs/options/baby-bed-count-independent.md): the count is no longer capped at the number of babies: it is clamped to the cots free for the stay (`/quote` answers `babyBeds: { available }`, the cot resource carries `stock`) and to 0 on a party with no baby and no child.*
9. **Rate limiting + anti-spam on writes.** `/public/v1/*` reads use a dedicated
   `publicApiLimiter` (default 600/15 min/IP). `POST /public/v1/booking-requests` adds a stricter
   `bookingRequestLimiter` (default 5/hour per **visitor** IP) plus a honeypot field (`_hp` must be
   empty). Over limit → `429 TOO_MANY_REQUESTS`. **Corrected 2026-10-27**: this rule used to also say
   « 20/hour/API-key ». The code never had such a limit, and it must not: the whole site shares one
   key, so it would lock every guest out together
   ([public-request-abuse-and-grouping.md](public-request-abuse-and-grouping.md) rule 8 — no limit is
   ever shared by all visitors). No third-party CAPTCHA: since 2026-10-27 the request also carries an
   internal proof of work, a per-e-mail cap on new quotes and one quote per stay (same spec).
   *Reading of 2026-11-05 (Adrien's decision D18, audit R23 public finding 1):* a booking request answered `422` gives
   its hit back to `bookingRequestLimiter` (`skipFailedRequests`, `requestWasSuccessful: status !== 422`): it stored nothing
   and a guest correcting the form is not locked out for an hour. Any other answer spends the hit, `403`, `409` and `201`
   alike. `publicApiLimiter` still counts the refused form and the proof of work is still spent. Covered by
   `plugins/website-booking/tests/public-refused-form-budget.unit.test.js`.
10. **Uniform error envelope.** Every public error is `{ "error": { "code", "message", "details"? } }`
    (see §4.3). `message` is generic/non-fingerprinting; `code` is a stable machine string.
11. **No temporary hold (this version).** A booking request does **not** block the calendar; dates
    stay available until the admin accepts/converts the pending devis. The hold design is kept in §8
    as a reference for a possible later addition (decision Q9).
12. **Every stay rule the back-office enforces, the public path enforces, with no override**
    (fixed at the 2026-10-27 audit; [tariff-recipes/spec.md](../pricing/tariff-recipes.md) §3.4 rules
    20bis-23). `POST /booking-requests` refuses, in this order, `409 MIN_NIGHTS`, `409 MAX_NIGHTS`
    and `409 CHANGEOVER`; the `message` names the limit (« Séjour trop long : maximum 7 nuits. »,
    « Arrivée le samedi et départ le samedi uniquement sur cette période. » — only the breached sides,
    in the caller's language). `POST /quote` exposes `maxNights`, `maxNightsBreached`,
    `changeoverBreached` beside `minNights`/`minNightsBreached`, and `stayRefusal`: that same sentence,
    or `null` when the stay passes every rule — the site prints it as it is. The `arrivals` of
    `GET /availability` only offer an arrival whose stay some departure can satisfy (changeover days,
    maximum stay — the same predicate as `nextAvailableDate`), with the first such departure as
    `earliestDeparture`. `POST /booking-requests/:id/pay` re-checks the three rules on the SAVED devis before any
    link is made (the tariff may have tightened since the request); an exception the operator grants
    is sent as a payment link from the fiche, never through this route. A night no season prices is
    not for sale: when the engine reports `unpricedNights`, `/quote` answers `available: false` and
    `/booking-requests` `409 DATES_UNAVAILABLE` (the flag comes from the pricing engine; until the
    engine carries it, the calendar alone keeps such nights out of reach — booking-drawer-friction
    rule 10).
13. **An anonymous request never changes a stored client** (fixed at the 2026-10-27 audit). When the
    e-mail matches an existing client, the devis is filed under that client and none of its fields
    moves — not the name, not the phone, not `emailLanguage` (this supersedes
    [site-english-version.md](site-english-version.md) rule 12: anyone knowing a guest's address
    could rewrite it). When what the visitor typed differs from the record (name or phone, compared
    case- and format-insensitively, or an explicitly stated language), the devis notes end with
    « Client existant reconnu par l'e-mail — identité saisie : <prénom nom>, <téléphone>, langue <xx>.
    La fiche client n'a pas été modifiée. », after the visitor's own message. The devis still records
    the page's language in `pdfLanguage`.
14. **The quote and the booking request accept exactly the public catalogue** (fixed at the
    2026-10-27 audit). An option id is accepted only if `GET /properties/:id/options` lists it:
    applicable to the property, not an offered default, client-visible (`displayToClient`), and not
    sold at a negative price — anything else is `422 VALIDATION_FAILED` (`optionUnavailable`). The
    admin API refuses a negative option price outright (`POST`/`PUT /api/options`, `400`
    « Le prix d’une option ne peut pas être négatif. »): a reduction is a price adjustment or a
    refund ([reservation-refunds.md](../payments/reservation-refunds.md)), never an option.
15. **The availability re-check sees a neighbour's edges** (fixed at the 2026-10-27 audit). A late
    check-out blocks the night of its departure day and an early check-in the night before its
    arrival; `utils/blockedDates.computeBlockedDates` reads the reservations one day wider on each
    side and returns only the nights of the asked window, so the exact-window re-checks of `/quote`,
    `/booking-requests`, `/pay` and the Google feed see them.
16. **One line per option or resource** (fixed at the 2026-10-27 audit). The same `optionId` or
    `resourceId` twice in one stay is `422 VALIDATION_FAILED` (`details` names the repeated line);
    the quantity says how many. It used to reach the booking lines' unique index and answer a 500.
17. **A line's quantity is bounded by the stay** (fixed at the 2026-10-27 spec review). An option or
    resource `quantity` above `persons × (nights + 1) × 24` — one unit per guest per hour of the stay,
    departure day included (`publicInputValidation.maxLineQuantity`) — is `422 VALIDATION_FAILED` on
    `options[i].quantity` / `resources[i].quantity`, on `/quote` and `/booking-requests`. Above any real
    need (hours, portions, sessions) and still bounded: `1e9` used to be priced, saved and printed
    clipped on the PDF. Per-person card options keep their tighter portion cap
    ([site-meal-portions.md](site-meal-portions.md)).
18. **The cot is never a resource line** (same review). The « Lit bébé » resource (`isBabyBed`) is
    driven by `babyBeds`, capped at the number of babies (rule 8); sent in `resources[]` it is refused
    > *Amended 2026-12-07 (specs/options/baby-bed-count-independent.md): clamped to the free cots, not to the babies (rule 8).*
    like a resource the property does not offer (`422 VALIDATION_FAILED`, « Ressource non disponible
    pour ce logement. »), on both routes. It used to bypass the cap.
19. **The quote checks the capacity** (same review). `POST /quote` refuses a party over the property's
    public capacity exactly as the booking request does (`publicGuestCap`, babies over `maxBabies`):
    `409 OVER_CAPACITY`. It used to answer `available: true` for a party the request would refuse.
20. **Contact fields are capped** (audit 2026-10-28). `guest.firstName` and `guest.lastName` take at most 100
    characters, `guest.phone` 40, `guest.email` 254; past it the request is refused `422` with a field error
    `reason: 'tooLong'` (« Texte trop long. » / « Text too long. »). A name of 40 000 characters used to be
    stored and flow into every e-mail, PDF and CSV. The WordPress block sets the matching `maxlength`.
    Covered by `plugins/website-booking/tests/public-guest-field-errors.unit.test.js`.
    *Reading of 2026-11-04 (audit R22, public finding 3):* control characters count as nothing (a space, as a line
    break already did) and a name holds at least one letter or digit, else `reason: 'required'`: `"\u0000"`, an escape
    sequence, a braille blank or a lone joiner created a client that reads blank in the lists. Covered by
    `plugins/website-booking/tests/public-input-shape.unit.test.js`.
    *Reading of 2026-11-05 (audit R23 public finding 3):* a letter that shows nothing (`Default_Ignorable_Code_Point`: the
    Hangul fillers U+115F, U+1160, U+3164, U+FFA0) is not that letter: a name made of them alone is `reason: 'required'`.
    Rule 23's alphabet does not change, so one beside a real letter still passes. Same suite.
21. **The phone is a phone number** (audit 2026-10-28, F5). `guest.phone` must be 8-15 digits with an optional
    `+` and spaces, dots, dashes or brackets as separators (the client dialog's rule), otherwise `422` with
    `reason: 'phoneInvalid'` (« Numéro de téléphone invalide. » / « Invalid phone number. »); a phone with a line
    break used to be stored and printed on its own line of the owner's e-mail. `guest.email` is one address (no
    comma, semicolon, angle bracket). Covered by `plugins/website-booking/tests/public-request-line-injection.unit.test.js`.
    *Reading of 2026-11-05 (audit R23 public finding 5):* every format character (`\p{Cf}`, joiners and U+FEFF included)
    leaves `guest.email` before it is judged, and nothing is refused for it: an address pasted with a zero-width space lands
    on the real address and its client, where it used to make a second client that read the same in the list and missed
    the rules 7 and 12 of [public-request-abuse-and-grouping.md](public-request-abuse-and-grouping.md). Covered by
    `plugins/website-booking/tests/public-email-one-address.unit.test.js`.
22. **A value of the wrong JSON type is a refusal, never a crash nor a coercion** (audit R21, 2026-11-03; closes R14 L-1).
    Nothing the site really sends moves: strings and numbers read as before, nothing else is narrowed.
    - A count, an id or a line quantity (`propertyId`, `adults`, `children`, `teens`, `babies`, `babyBeds`,
      `options[].optionId`, `options[].quantity`, `resources[].resourceId`, `resources[].quantity`) is a number or a
      string; `checkInTime` / `checkOutTime` are strings. Anything else → `422 VALIDATION_FAILED` on that field.
    - A `guest` that is not an object is an empty guest, and a `guest` field that is not a string reads as empty: `422`
      with `reason: 'required'`. `true`, `1.5`, `[1]` or `{}` used to create a client named « True », « 1.5 », « 1 » or
      « [object Object] ».
    - A `message` that is neither a string nor absent → `422` on `message`.
    - `termsVersion` is an integer or a string of digits; anything else is `TERMS_OUTDATED`, as an unknown version is.
      `true` and `[1]` used to read as version 1 and write an acceptance.
    - A `_hp` that is a non-empty string or any other truthy value is the honeypot's silent `201`, with nothing written.
    - A language that is not a string reads as French, not stated (`langOf` never throws); a `returnPath` that is not a
      string gives no redirect; a request without a parsed body (non-JSON content type) is refused like an empty one.
    - A body the JSON parser refuses answers the public envelope under `/public/`: `{ error: { code, message } }`, the
      codes of specs/tech/express-5-upgrade.md rule 7, the message in the caller's language (`?lang=`). The parser runs for
      the whole application, ahead of any route: this refusal still comes before the key check, and says nothing about
      the key. `{"toString":1}` used to throw from `Number()`, `String()` or `RegExp.test()`: a `500` and a stack in the
      log per call, reachable by any visitor through the WordPress proxy.
    Covered by `plugins/website-booking/tests/public-input-shape.unit.test.js` and `tests/public-input-shape-core.unit.test.js`.
    - *Reading of 2026-11-04 (audit R22):* the same on the tree's edges, with nothing newly refused beyond a 500: a body that
      does not inflate and a badly encoded id answer the nested envelope (specs/tech/express-5-upgrade.md rule 9), a wrong type
      nothing refused first answers `400 INVALID_FIELD_TYPE` (specs/hosting/hosting-h2-account-security.md rule 68), and
      `/public/booking-intake/page` with a `hotelId` or `resId` that is not a string or a number answers its `400 « Requête
      incomplète »` (`plugins/booking-intake/tests/public-route.unit.test.js`).
23. **What a name holds on the public form** (Adrien's decision D13, 2026-11-05). `guest.firstName` and `guest.lastName`
    accept letters of any script with their marks (`\p{L}`, `\p{M}`), the joiners rule 20 keeps, space, hyphen, both
    apostrophes (`'`, `’`) and dot, and nothing else: no digit. Anything else is `422 VALIDATION_FAILED` on that field,
    `reason: 'nameInvalid'`, « Caractères non acceptés. » / « Characters not accepted. ». `O'Brien`, `N’Diaye`,
    `de la Fontaine`, `Jean-Pierre`, `St. Tropez`, `محمد`, `李小龙` pass; `Jean123`, `<script>`, `Jean@Dupont`, `Jean_Pierre`
    are refused. It is judged after rule 20's cleaning: a name with no letter nor digit stays `reason: 'required'`, a digit
    alone (`3`), accepted by rule 20's reading, is now `nameInvalid`. Rule 20's length cap applies to a name that passes.
    - **Reach.** `validateGuest` alone judges, and only the public booking request calls it: a platform intake, an iCal
      placeholder client, the back office and a stored client are not judged, and a request matching a stored client by
      e-mail neither refuses nor rewrites it (rule 13). The site does not pre-fill a stored name, and a name a visitor types
      is judged without reading the database, whoever it belongs to: an exemption would tell a visitor whether an e-mail
      holds that name.
    - **City and address.** D13 also says a city follows the names' characters and an address adds digits, comma and slash.
      The form sends neither (`firstName`, `lastName`, `email`, `phone`, `message`), and an unknown `guest` field is ignored
      and never stored, so no code judges them today. A form that gains one takes this rule on arrival.
    - **Contract.** This narrows `/public/v1/booking-requests` on these two fields only. The envelope, `field`, `issue`,
      `reason` and `message` are the documented refusal (§4.3); `nameInvalid` is one more value of `reason`, and the site
      prints `message` without reading it ([wordpress-plugin.md](wordpress-plugin.md) rule 35). No X version is implied: a
      caller refused here reads the same documented refusal shape as for any other field.
    - **What the list implies.** A space or a hyphen is read by its Unicode class, whatever the keyboard typed: a no-break
      space, the ideographic space of a Japanese IME, an en dash and the Hebrew maqaf look like what the visitor means, and
      a refusal would show nothing visibly wrong. The katakana middle dot `・`, the Hebrew geresh `׳` and the Catalan `·` are
      not in the list, so they are refused; a modifier-letter apostrophe `ʼ` is a letter and passes.
    Covered by `plugins/website-booking/tests/public-name-charset.unit.test.js`.
24. **The visitor's own times are judged against the neighbours** (audit R24 public finding 1, 2026-11-05). Rule 15
    sees a neighbour's edges, not the visitor's: an arrival inside the cleaning gap after a departure that day, an
    arrival early enough to take the night before, a departure that leaves no cleaning time before an arrival that day,
    or late enough to take the night after, used to be sold and paid, then converted with a conflict the operator had to
    settle with the guest. Once the nights are free, `/booking-requests` and `/quote` run the back office's check
    (`utils/blockedDates.stayTimesRefused` → `reservationsModel.validateAvailability` with the visitor's times and the
    nights they take; a time not sent is the property's default, the one the devis stores) and refuse with
    `409 STAY_TIMES_UNAVAILABLE`, « Horaires indisponibles à ces dates : modifier l’heure d’arrivée ou de départ. » /
    « These times are not available on these dates: change the check-in or check-out time. ». Nothing is stored; the
    nights stay on sale and the visitor corrects the time in its field, which re-quotes. `/quote` answers the same code
    (as it answers `OVER_CAPACITY`), so the drawer prints the sentence through `GF.errorMessage` before the form, on every
    plugin version: no WordPress release. Nights taken stay `DATES_UNAVAILABLE` (`available: false` on the quote). An early
    or late time with no neighbour and no closure is sold. A devis the operator makes is not on this path. The code is one
    more value of the documented refusal, additive: not an X. `/pay` judges the same ([public-online-payment.md](public-online-payment.md)
    rule 17). Covered by `plugins/website-booking/tests/public-stay-times-neighbours.unit.test.js`.
    *Reading of 2026-11-05 (audit R24 verification L1, L2, L3):* the times are judged after the nights and the capacity
    but before the engine's stay rules (`/quote`, `/booking-requests`) and before `stayRuleRefusal` (`/pay`): a stay
    both too short and on a refused time answers the times first, then the minimum once the time is fixed; accepted,
    a rare chain at no cost. A Roostview quote is not judged on the times ([roostview-api-key.md](../plugins/roostview-api-key.md)
    rule 7). The nights an early arrival or a late departure takes are pinned without any cleaning-gap clash (an
    arrival at 09:00 the day after a neighbour left at 18:00, a departure at 18:00 the day before a 09:00 arrival).
25. **A pasted phone reads as it shows** (audit R24 public finding 2, 2026-11-05). Before rule 21 judges `guest.phone`,
    every format character (`\p{Cf}`: bidi marks of a contact card, a zero-width space) leaves it and every space
    separator (`\p{Zs}`: no-break, narrow no-break, ideographic) reads as a space; the cleaned number is stored. A number
    copied from a page used to read « Numéro de téléphone invalide. » under digits that looked right. A line break, a
    letter or a slash is still `phoneInvalid`; format characters alone are `required`. Covered by
    `plugins/website-booking/tests/public-phone-pasted.unit.test.js`.

**Edge cases:**

- Property id unknown → `404 PROPERTY_NOT_FOUND` (same generic shape for list/detail/options/availability/quote/request).
- Availability range too large (`to - from > 365 days`) or inverted → `422 VALIDATION_FAILED`.
- Availability range omitted → default window = today … today + 12 months.
- Quote with dates fully/partially overlapping blocked dates → quote still computes (price is date-driven), but response includes `"available": false` so the proxy can refuse the request UI-side. The booking-request endpoint **re-checks** availability server-side and rejects with `409 DATES_UNAVAILABLE` if blocked at submit time.
- Quote breaching minimum nights → engine returns `minNightsBreached: true`; public quote surfaces `available`/`minNights` info and the booking-request endpoint rejects with `409 MIN_NIGHTS` unless within rules. Maximum stay and changeover days likewise (`409 MAX_NIGHTS` / `409 CHANGEOVER`, rule 12).
- Booking request for a guest whose email already exists → reuse the existing client row (match on normalized email); never duplicate, never overwrite any stored field (rule 13: the typed identity goes to the devis notes).
- Honeypot filled (`_hp` non-empty) → respond `201` shaped like a success receipt **without** persisting anything (don't help spammers distinguish a block from a pass).
- Option id sent that is not applicable to the property → `422 VALIDATION_FAILED` (`details` names the offending option), never silently dropped.
- Unknown/extra body fields → ignored (forward-compatible), except forbidden pricing-override fields which, if present, are ignored (not an error) and logged.

---

## 4. Architecture

> **Fat backend, thin frontend.** WordPress is the "frontend" here and gets **ready-to-render
> payloads**: prices, availability, option catalogs, and quote breakdowns are all computed
> server-side. WordPress renders; it never computes a price, derives availability, or re-shapes a
> quote. There is **no GuestFlow React client change** in this spec.

### 4.1 Server side (`server/src/`)

> **Current file map (2026-11-26).** The `/public/v1` tree is mounted by the `website-booking` plugin: the files named `server/src/plugins/website-booking/routes/*`, `server/src/plugins/website-booking/controllers/public{Catalog,Quote,BookingRequest,Terms}Controller.js`, `server/src/plugins/website-booking/publicProjections.js`, `server/src/plugins/website-booking/publicInputValidation.js` and `server/src/domains/catalogue/utils/requirePublicApiKey.js` below live in `server/src/plugins/website-booking/{routes,controllers}/` and `server/src/plugins/website-booking/*.js`. `server/src/domains/catalogue/utils/publicHttp.js`, `server/src/domains/payments/controllers/public/publicPaymentController.js` and the limiters (`server/src/domains/catalogue/utils/rateLimiters.js`) stay in the core.

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/calendar/routes/` | ~~`server/src/routes/public/index.js`~~ | C | Mounts the `/public/v1` sub-router; applies public API-key auth + `publicApiLimiter` to the whole tree. |
| `server/src/domains/calendar/routes/` | ~~`server/src/routes/public/properties.js`~~ | C | `GET /properties`, `GET /properties/:id`, `GET /properties/:id/options`, `GET /properties/:id/availability`. Thin: validate → controller → project. |
| `server/src/domains/calendar/routes/` | `server/src/plugins/website-booking/routes/quote.js` | C | `POST /quote`. Thin: validate → controller. |
| `server/src/domains/calendar/routes/` | ~~`server/src/routes/public/bookingRequests.js`~~ | C | `POST /booking-requests`. Thin: honeypot + `bookingRequestLimiter` → controller. |
| `server/src/domains/catalogue/controllers/` | `server/src/plugins/website-booking/controllers/publicCatalogController.js` | C | Orchestrates property list/detail/options/availability via existing models; applies public projections. |
| `server/src/domains/catalogue/controllers/` | `server/src/plugins/website-booking/controllers/publicQuoteController.js` | C | Sanitizes input, calls `calculateReservationQuote`, returns public quote projection. **Reuses the engine, no price logic here.** |
| `server/src/domains/catalogue/controllers/` | `server/src/plugins/website-booking/controllers/publicBookingRequestController.js` | C | Validates + honeypot, resolves/creates client by email, re-checks availability, creates a pending devis via the devis model. |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/propertiesModel.js`, `server/src/domains/catalogue/models/optionsModel.js`, `server/src/domains/reservations/models/reservationsModel.js` (occupied-dates), `server/src/domains/devis/models/devisModel.js`, `server/src/domains/clients/models/clientsModel.js`, `server/src/domains/calendar/models/establishmentClosuresModel.js` | T/REUSE | Called as-is by the public controllers. `devisModel`/`reservationsModel` gain awareness of the new `requestOrigin` column. |
| `server/src/middleware/` | `server/src/domains/catalogue/utils/requirePublicApiKey.js` | C | Constant-time compare of `Authorization: Bearer`/`X-API-Key` against `PUBLIC_API_KEY`; 401 on miss. |
| `server/src/middleware/` | `server/src/domains/catalogue/utils/rateLimiters.js` | T | Add `publicApiLimiter` + `bookingRequestLimiter`. |
| `server/src/domains/pricing/utils/` | `server/src/plugins/website-booking/publicProjections.js` | C | Pure functions: `toPublicProperty`, `toPublicPropertyDetail`, `toPublicOption`, `toPublicAvailability`, `toPublicQuote`. Unit-testable. |
| `server/src/domains/pricing/utils/` | `server/src/plugins/website-booking/publicInputValidation.js` | C | Pure validators for public query/body params (dates, counts, ids, email, phone). Unit-testable. |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing.js` | REUSE | **Untouched.** Called by `publicQuoteController` and indirectly by the devis create path. |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/nextAvailability.js` | C (2026-10-19) | Pure `findNextAvailableDate` + `stayRulesPredicate` (the engine's min/max stay and changeover days, through SDK 1.3.0 core modules `pricing` and `changeover`) — the availability payload's `nextAvailableDate` (§4.3). Test: `server/src/plugins/website-booking/tests/public-next-availability.unit.test.js`. |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/publicInputValidation.js`, `server/src/domains/catalogue/utils/publicLabels.js` | T (2026-11-05) | Rule 23: the characters of a public name, `reason: 'nameInvalid'` and its sentence. |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/publicInputValidation.js`, `server/src/plugins/website-booking/controllers/publicBookingRequestController.js` | T (2026-11-03) | Rule 22: non-scalar counts and times refused, guest and message fields read as strings only, `_hp` and `termsVersion` judged by type. |
| `server/src/domains/payments/controllers/public/` | `server/src/domains/catalogue/utils/publicHttp.js` (`answerBodyRefusal`), `server/src/domains/payments/controllers/public/publicPaymentController.js`; `server/src/domains/settings/utils/bodyParserRefusal.js`, `server/src/domains/catalogue/utils/publicLabels.js`, `server/src/index.js` | T (2026-11-03) | Rule 22: the parser's refusal in the public envelope, language and return path read as strings only. |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/publicInputValidation.js` + `server/src/domains/catalogue/utils/publicLabels.js` | T (2026-10-19) | Guest errors carry `reason`; `withFieldMessages` adds `labels(lang).fieldErrors` as `message` (§4.3 booking-requests). Test: `server/src/plugins/website-booking/tests/public-guest-field-errors.unit.test.js`. |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/publicSelectableOptions.js` | C (2026-10-27) | The options a visitor may pick (applicable, not an offered default, client-visible, price ≥ 0): the catalogue lists them, the quote and the booking request accept only them (rule 14). |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/publicProjections.js`, `server/src/plugins/website-booking/publicArrivalWindows.js`, controllers | T (2026-10-27) | `stayRuleBreach` + the quote's `maxNights`/`maxNightsBreached`/`changeoverBreached`/`stayRefusal`, `hasUnpricedNights`; arrival windows run `stayRulesPredicate`; the booking request refuses `MAX_NIGHTS`/`CHANGEOVER`, never edits an existing client and notes the typed identity (rules 12-13); duplicate lines refused by `validateStayInput` (rule 16). |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/blockedDates.js`, `server/src/domains/catalogue/utils/publicLabels.js` | T (2026-10-27) | Reservations read one day wider so a neighbour's late check-out / early check-in counts (rule 15); `maxNights` + `changeover` refusals in FR/EN. |
| `server/src/domains/catalogue/controllers/` | `server/src/domains/catalogue/controllers/optionsController.js`, `server/src/domains/payments/controllers/public/publicPaymentController.js` | T (2026-10-27) | Negative option price refused (rule 14); `pay` re-checks the stay rules (rule 12). |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/publicInputValidation.js`, `server/src/plugins/website-booking/controllers/publicQuoteController.js` | T (2026-10-27 spec review) | `maxLineQuantity` bounds a line by the stay (rule 17); `checkResourceApplicability` leaves the cot out (rule 18); the quote checks the capacity on the property row the engine read (rule 19). |
| `server/src/scheduledTasks.js` | `server/src/scheduledTasks.js` | T (only if hold enabled) | Releases expired holds (see §8). |
| `server/src/database.js` | `server/src/database.js` | T | Idempotent migration: add `reservations.requestOrigin TEXT` (NULL); if hold enabled, add hold columns/table. |
| `server/src/index.js` | `server/src/index.js` | T | Mount `app.use('/public/v1', require('./routes/public'))` **before** the `/api` guard block; add `trust proxy` already present. |

**Notes:**
- The public tree is mounted on a **separate path** (`/public/v1`), so the existing `/api`
  session guard ([index.js:117-130](../../server/src/index.js#L117-L130)) is **not touched** and cannot
  accidentally expose or block public routes. This is the safety crux of the no-break guarantee.
- Public controllers **only read through existing models** and **only write through the existing
  devis create path**, so business rules (capacity, min-nights, pricing, tax) stay in one place.
- New dependency: none.

### 4.2 Client side (`client/src/`)

**No GuestFlow React client changes in this spec.** The consumer is the external WordPress site,
out of this repo. The admin SPA is unaffected.

The only admin-side follow-up (separate spec, out of scope here) is surfacing
`requestOrigin='public'` pending devis in the existing Devis list so the admin can review/accept
them. The data already flows through the existing Devis UI; a visual badge is a later nicety.

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| (all) | — | — | None. |

**Component reuse declaration:** N/A (no React change).

### 4.3 API contract

**Base path:** `/public/v1`  ·  **Auth (all routes):** `Authorization: Bearer <PUBLIC_API_KEY>`
(or `X-API-Key`).  ·  **Content type:** `application/json`.

**Uniform error envelope** (all non-2xx):
```json
{ "error": { "code": "VALIDATION_FAILED", "message": "One or more fields are invalid.",
             "details": [ { "field": "endDate", "issue": "must be after startDate" } ] } }
```
`details` is present only when useful (validation). `message` is generic and safe to display.

| Method | Endpoint | Scope | Auth | Body | Response | Notes |
|---|---|---|---|---|---|---|
| GET | `/public/v1/properties` | public | key | — | `{ data: [PublicProperty] }` | List of bookable properties. |
| GET | `/public/v1/properties/:id` | public | key | — | `{ data: PublicPropertyDetail }` | 404 if unknown. |
| GET | `/public/v1/properties/:id/options` | public | key | — | `{ data: [PublicOption] }` | Options applicable to the property = linked + global ("Tous les logements"). **Ordered cheapest-first** (by `price` ascending). |
| GET | `/public/v1/properties/:id/resources` | public | key | — | `{ data: [PublicResource] }` | Resources applicable to the property (`resource_properties` pivot, empty = global), with the **effective per-property price** (`property_resource_prices`). `PublicResource = { id, name, description, priceType, price, priceUnitLabel, quantityLabel, showsSchedulingNote, freeLabel }` — stock/slots/opening hours stripped. `freeLabel` (2026-09-23) is the ready-to-render sentence for what a stay gets without paying, from `property_resource_prices.freeMinutes` (« 1 h offerte par séjour »), `null` when nothing is offered — never the raw minute count. **Ordered cheapest-first** (by `price` ascending). |
| GET | `/public/v1/properties/:id/availability?from=&to=` | public | key | — | `{ data: PublicAvailability }` | Consolidated blocked dates; defaults today…+12mo; max 365d. |
| POST | `/public/v1/quote` | public | key | `QuoteRequest` | `{ data: PublicQuote }` | Computes via engine; no persistence. `QuoteRequest`/booking accept `resources: [{resourceId, quantity}]` (sanitised like options); `PublicQuote` adds `resources[]` + `resourcesTotal`. Each resource line carries `{ resourceId, name, quantity, billedQuantity, offeredNote, unitPrice, total, offered }` — `billedQuantity` is what is charged once the free allowance is taken off and `offeredNote` the sentence naming the free share of a partly-offered line (« 1 h offerte »), `null` when the line is billed in full or offered in full (2026-09-23). |
| POST | `/public/v1/booking-requests` | public | key | `BookingRequest` | `201 { data: BookingRequestReceipt }` | Pending devis; rate-limited + anti-spam. |

HTTP codes used: `200`, `201`, `401 UNAUTHENTICATED`, `404 PROPERTY_NOT_FOUND`,
`409 DATES_UNAVAILABLE` / `409 STAY_TIMES_UNAVAILABLE` (rule 24) / `409 MIN_NIGHTS` / `409 MAX_NIGHTS` / `409 CHANGEOVER` / `409 OVER_CAPACITY`, `422 VALIDATION_FAILED`,
`429 TOO_MANY_REQUESTS`, `500 INTERNAL_ERROR` (generic message).

---

#### Endpoint detail

##### GET `/public/v1/properties`

- **Params:** none.
- **Response 200:**
```json
{
  "data": [
    {
      "id": 1,
      "name": "Le Nid",
      "nameArticle": "le",
      "maxGuests": 4, "maxBabies": 1, "maxAdults": 4,
      "singleBeds": 1, "doubleBeds": 2,
      "basePriceIncludedGuests": 2,
      "defaultCheckIn": "15:00", "defaultCheckOut": "10:00"
    }
  ]
}
```
  - **No image/document URLs** are exposed: the WordPress site hosts its own visuals (Q7). The API
    returns only descriptive/structural fields.
  - **Capacity** (specs/reservations/property-capacity-single-total.md, 2026-08-14): `maxGuests` is the ONE total
    for everyone over 2 (adults + teens + children); `maxBabies` is a separate allowance that does
    NOT count towards it. `maxAdults` is a **deprecated alias of `maxGuests`**, kept for consumers
    not yet redeployed (the `gf-seo-*` mu-plugins); `maxChildren` is **gone** — it has no correct
    value under the one-total model. Never sum these fields to get a capacity.
  - **Never 0 on the public API** (specs/site/site-extra-guest-line.md rule 6, 2026-10-22): a property whose
    `maxGuests` is not configured advertises — and `POST /booking-requests` enforces — its
    `basePriceIncludedGuests`, then 2. The back-office keeps « 0 = guard off »; the site must never
    accept an uncapped party.
- **Errors:** `401`.

##### GET `/public/v1/properties/:id`

- **Params:** path `id` (integer).
- **Response 200:** `PublicPropertyDetail` = `PublicProperty` + a **display-only** price hint:
```json
{
  "data": {
    "id": 1, "name": "Le Nid", "nameArticle": "le",
    "maxGuests": 4, "maxBabies": 1, "maxAdults": 4,
    "singleBeds": 1, "doubleBeds": 2,
    "basePriceIncludedGuests": 2, "extraGuestPrice": 25,
    "defaultCheckIn": "15:00", "defaultCheckOut": "10:00",
    "fromPricePerNight": 120
  }
}
```
  - `fromPricePerNight` is the lowest active pricing-rule nightly base (a "from €X / night" teaser),
    computed server-side (Q6). **Excluded:** image/document URLs (Q7 — hosted on WordPress), raw
    `pricingRules`, `icalSources`, tax config, deposit percentages, sync state.
- **Errors:** `404 PROPERTY_NOT_FOUND`, `401`.

##### GET `/public/v1/properties/:id/options`

- **Params:** path `id`.
- **Applicability:** returns options **linked to the property** in `property_options` **plus global
  options** (those linked to no property at all = "Tous les logements"). This matches the pricing
  engine's rule (`getApplicableOptions` in [utils/pricing.js](../../server/src/domains/pricing/utils/pricing.js)); the model
  must not use a plain `INNER JOIN property_options`, which would drop every global option. Covered by
  `server/src/tests/options-model-list-for-property.unit.test.js`. (Options carry a single base price — GuestFlow
  has no per-property option price; only `offered`-by-default varies per property, applied by the
  engine in the quote.)
- **Response 200:**
```json
{
  "data": [
    {
      "id": 7, "title": "Petit-déjeuner", "titleEn": "Breakfast",
      "description": "Servi de 8h à 10h.",
      "priceType": "per_person_per_night", "price": 12,
      "progressiveTiers": null
    },
    {
      "id": 9, "title": "Arrivée anticipée", "titleEn": "Early check-in",
      "description": "Selon disponibilité.",
      "priceType": "per_hour", "price": 15,
      "autoOptionType": "early_check_in"
    }
  ]
}
```
  - **Excluded:** linen/towel inventory fields, `countsAsBedLinen`, internal auto-pricing config.
- **Current shape (supersedes the example above).** Two later specs reshaped this payload; the
  contract in force is:
  - `{ ungrouped: [...], groups: [{ category, options: [...] }] }` — options are grouped
    server-side ([option-categories.md](../options/option-categories.md) §4.4), cheapest-first inside each
    bucket, and applicability is « explicitly linked properties only »
    ([option-property-scope.md](../options/option-property-scope.md) §3.3 — the legacy « linked to nothing =
    global » rule is gone). Each option's `price` is the **effective per-property** price
    ([per-property-option-prices.md](../options/per-property-option-prices.md)).
  - `cancellationInsurance` — the flagged cancellation-insurance option, **removed from
    `ungrouped`/`groups`** so a consumer cannot render it twice
    ([cancellation-insurance.md](../payments/cancellation-insurance.md) §3.3 rule 18). `null` when none is
    configured, when it does not apply to the property, when it is hidden from clients or offered by
    default, or while its price/percentage is still 0:
    ```json
    "cancellationInsurance": {
      "optionId": 42, "title": "Assurance annulation", "titleEn": "Cancellation insurance",
      "description": "Garantie annulation : …",
      "priceType": "percent_of_stay", "percent": 4, "price": 4,
      "priceLabel": "4 % du montant du séjour",
      "amount": null, "selected": false
    }
    ```
    `amount` is `null` here (no stay to price yet) — the consumer renders `priceLabel` until it has
    a quote.
- **Errors:** `404 PROPERTY_NOT_FOUND`, `401`.

##### GET `/public/v1/properties/:id/availability`

- **Params:** path `id`; query `from` (ISO date, optional), `to` (ISO date, optional).
- **Response 200:**
```json
{
  "data": {
    "propertyId": 1,
    "from": "2026-06-08",
    "to": "2027-06-08",
    "blockedDates": ["2026-07-10", "2026-07-11", "2026-07-12"],
    "blockedRanges": [ { "start": "2026-07-10", "end": "2026-07-12" } ],
    "nextAvailableDate": "2026-06-08"
  }
}
```
  - `blockedDates` = consolidated occupied nights from reservations (incl. `sourceType='ical'`
    platform blocks) **and** establishment closures — **no source, no platform name, no guest
    info**. `blockedRanges` is the same data collapsed into ranges for convenient rendering.
  - `nextAvailableDate` *(added 2026-10-19, additive — UI/UX review 2026-10-18, decision 2)*: the
    first **bookable arrival** on or after `max(from, today)`, looked up to 365 days past that start
    even beyond `to`; `null` when there is none. Bookable = a free night from which some stay of free
    nights (up to 62) passes the property's stay rules as the pricing engine reads them: per-night
    minimum and maximum stay (`calculateBaseStayPrice`) and arrival/departure weekdays
    (`server/src/domains/pricing/utils/changeover.js`). An isolated free night under a 2-night minimum, or a Tuesday when
    arrivals are on Saturdays, is not one. The site uses it to offer « Prochaine
    disponibilité » when the two months it shows are all closed
    ([wp-booking-widget-redesign.md](wp-booking-widget-redesign.md) rule 30). Computed by
    `server/src/plugins/website-booking/nextAvailability.js`; the extra lookup runs only when the requested
    window holds no free night.
- **Errors:** `404 PROPERTY_NOT_FOUND`, `422 VALIDATION_FAILED` (bad/oversized range), `401`.

##### POST `/public/v1/quote`

- **Body (`QuoteRequest`):**
```json
{
  "propertyId": 1,
  "startDate": "2026-07-20", "endDate": "2026-07-27",
  "checkInTime": "15:00", "checkOutTime": "10:00",
  "adults": 2, "children": 1, "teens": 0, "babies": 0,
  "options": [ { "optionId": 7, "quantity": 2 } ]
}
```
  - **Allowed fields only.** Forbidden/ignored on the public path: `customPrice`,
    `discountPercent`, `depositPaid`/`balancePaid`/`complementPaid`, `*Amount` overrides,
    `locked*` snapshots, `clientGrossAmount`, `offeredOptionIds`, `forceMinNights`,
    `forceCapacity`. `platform` is **not** a public input — it is hard-set to `"direct"`
    server-side (Q8); any `platform` sent in the body is ignored.
- **Response 200 (`PublicQuote`** — projection of the engine output):**
```json
{
  "data": {
    "propertyId": 1,
    "startDate": "2026-07-20", "endDate": "2026-07-27", "nights": 7,
    "persons": 3,
    "available": true,
    "minNights": 3, "minNightsBreached": false,
    "maxNights": 14, "maxNightsBreached": false, "changeoverBreached": false, "stayRefusal": null,
    "currency": "EUR",
    "nightlyBreakdown": [ { "date": "2026-07-20", "price": 120 } ],
    "accommodationTotal": 840,
    "extraGuestSurcharge": 25,
    "extraGuests": { "count": 1, "total": 25, "originalTotal": 25, "offered": false },
    "options": [
      { "optionId": 7, "title": "Petit-déjeuner", "quantity": 2, "unitPrice": 12, "total": 168 }
    ],
    "optionsTotal": 168,
    "touristTax": { "total": 33, "label": "Taxe de séjour : 1,10 € × 3 pers. × 7 nuits",
                    "collectedOnArrival": false },
    "subtotal": 1033,
    "finalPrice": 1033,
    "totalStayPrice": 1066,
    "deposit": { "amount": 309.90, "dueDate": "2026-06-20" },
    "balance": { "amount": 723.10, "dueDate": "2026-07-13" },
    "complementOnArrival": 0,
    "cancellationInsurance": {
      "optionId": 42, "title": "Assurance annulation", "description": "Garantie annulation : …",
      "priceType": "percent_of_stay", "percent": 4, "price": 4,
      "priceLabel": "4 % du montant du séjour",
      "amount": 33.6, "selected": false
    }
  }
}
```
  - `cancellationInsurance` ([cancellation-insurance.md](../payments/cancellation-insurance.md) §3.3 rule 19) is
    **always priced for the requested stay**, selected or not, so the consumer can show a real amount
    beside its mandatory Oui/Non choice; `selected` says whether it is in the quoted `options`. The
    amount is produced by the same engine helper as the billed line, so preview and invoice cannot
    diverge. `null` when no insurance is configured for the property. Taking it is a plain
    `options: [{ optionId, quantity: 1 }]` entry — no dedicated field on the request side.
  - `extraGuests` (specs/site/site-extra-guest-line.md rule 1): the supplement as one ready-to-print row —
    `count` guests beyond the included ones, `total` billed, `originalTotal` before an « offered »
    flag. `null` when there is no supplement. Same helper as the devis PDF row
    (`resolveExtraGuestPdfRow`); `extraGuestSurcharge` stays for older consumers.
  - Mapped from `calculateReservationQuote` fields (`nights`, `nightlyBreakdown`,
    `totalPrice`/`baseAccommodationPrice`, `extraGuestSurcharge`, `optionLines`, `optionsTotal`,
    `touristTaxTotal`/`touristTaxLabel`/`touristTaxCollectedOnArrival`, `finalPrice` (tax-EXCLUSIVE),
    `totalStayPrice` (the headline grand total = `finalPrice` + tourist tax — what a consumer shows as
    "Total du séjour"), `depositAmount`/`depositDueDate`, `balanceAmount`/`balanceDueDate`, `complementAmount`,
    `minNightsBreached`/`requiredMinNights`). `available` is added by cross-checking the
    requested range against availability (#6).
  - **Excluded:** VAT net breakdowns, accounting contribution buckets, `engineFinalPrice`/override
    flags. Resource lines ARE included (`resources[]`, `resourcesTotal`, see the endpoint table): the
    resources are public since the site sells supplements (corrected at the 2026-10-27 spec review).
- **Errors:** `404 PROPERTY_NOT_FOUND`, `422 VALIDATION_FAILED`, `409 OVER_CAPACITY` (rule 19), `409 STAY_TIMES_UNAVAILABLE` (rule 24), `401`, `429`.

##### POST `/public/v1/booking-requests`

- **Body (`BookingRequest`):** the same quote params **plus** guest contact + message:
```json
{
  "propertyId": 1,
  "startDate": "2026-07-20", "endDate": "2026-07-27",
  "checkInTime": "15:00", "checkOutTime": "10:00",
  "adults": 2, "children": 1, "teens": 0, "babies": 0,
  "options": [ { "optionId": 7, "quantity": 2 } ],
  "resources": [ { "resourceId": 3, "quantity": 1 } ],
  "babyBeds": 0,
  "guest": {
    "firstName": "Marie", "lastName": "Durand",
    "email": "marie.durand@example.com", "phone": "+33 6 12 34 56 78"
  },
  "message": "Bonjour, possible une arrivée vers 16h ?",
  "termsVersion": 1,
  "attribution": {
    "referrer": "l.instagram.com",
    "utmSource": "instagram", "utmMedium": "story", "utmCampaign": "lancement-2026",
    "landingPath": "/la-granja/", "firstSeenAt": "2026-09-28T10:12:00.000Z"
  },
  "_hp": ""
}
```
  - `resources` / `babyBeds`: supplements and cots (specs/site/site-booking-notifications.md rule 16).
    Cancellation insurance, when taken, is one more `options` line (specs/payments/cancellation-insurance.md).
  - `termsVersion`: the CGV version the guest ticked (specs/reservations/terms-acceptance-record.md).
  - `attribution` (optional, plugin ≥ 1.14.0): where the visit came from, recorded by the plugin on
    the landing page (specs/site/site-traffic-analytics.md rules 13-17). Known keys only, 200 characters
    each. **Never a reason to refuse**: a malformed record is dropped and the request proceeds with
    an unknown origin. The server classifies it into `attributionChannel` / `attributionLabel`.
- **Behavior:** validate → honeypot → re-check availability + capacity + min-nights →
  resolve-or-create client by normalized email → compute pricing via the engine → create a
  **draft devis** (`kind='devis'`, `devisStatus='draft'`, then a post-create UPDATE sets
  `requestOrigin='public'`, plus the classified attribution when one was sent; `notes` = guest
  message). The platform is forced to `"direct"`.
- **Response 201 (`BookingRequestReceipt`):**
```json
{
  "data": {
    "requestId": 142,
    "status": "pending",
    "reference": "2026-06-00042",
    "propertyId": 1,
    "startDate": "2026-07-20", "endDate": "2026-07-27",
    "finalPrice": 1033, "currency": "EUR"
  }
}
```
  - `reference` is the existing `devisNumber` (YYYY-MM-NNNNN). `requestId` is the devis row id.
    No `hold` field in this version (Q9).
  - **Excluded:** the full pricing breakdown and any client/admin internals. The proxy gets a
    confirmation receipt, not a quote dump (it can re-quote if it needs the breakdown).
- **Errors:** `409 DATES_UNAVAILABLE` / `409 STAY_TIMES_UNAVAILABLE` (rule 24) / `409 MIN_NIGHTS` / `409 MAX_NIGHTS` / `409 CHANGEOVER` / `409 OVER_CAPACITY`,
  `422 VALIDATION_FAILED`, `404 PROPERTY_NOT_FOUND`, `429 TOO_MANY_REQUESTS`, `401`.
  - Refused contact fields *(2026-10-19, additive — UI/UX review 2026-10-18, decision 3)*: each
    `details[]` entry for `guest.firstName` / `guest.lastName` / `guest.email` / `guest.phone` keeps
    its `field` and `issue`, and gains `reason` (`required` | `nameInvalid` (rule 23) | `emailInvalid` | `phoneInvalid` (rule 21) | `tooLong` (rule 20)) and `message`, the
    sentence the site prints under that field, in the request's language (FR « Champ requis. »,
    « Adresse e-mail incomplète. »; EN « Required. », « Incomplete email address. »). The top-level
    `message` reads « Coordonnées incomplètes ou invalides. » (EN « Contact details incomplete or
    invalid. »), no longer « Coordonnées du client invalides. »
    ([wordpress-plugin.md](wordpress-plugin.md) rule 28).
    ```json
    { "error": { "code": "VALIDATION_FAILED", "message": "Coordonnées incomplètes ou invalides.",
      "details": [ { "field": "guest.email", "issue": "must be a valid email", "reason": "emailInvalid",
                     "message": "Adresse e-mail incomplète." } ] } }
    ```
  - `OVER_CAPACITY` fires when `adults + children + teens > maxGuests` **or** `babies > maxBabies`
    (server/src/domains/reservations/utils/capacity.js — the same rule as the back-office, minus the force override).
    The age MIX never matters on its own: before 2026-08-14 a property with `maxChildren: 0` refused
    « 1 adulte + 1 enfant » outright.

---

## 5. Data model

**New column (required):**
- `reservations.requestOrigin TEXT` — `NULL` for everything created today; `'public'` for rows
  created by `POST /public/v1/booking-requests`. Lets the admin filter/badge public-origin pending
  devis. Idempotent migration in [database.js](../../server/src/database.js):
  `ALTER TABLE reservations ADD COLUMN requestOrigin TEXT` (guarded by the existing
  "column exists?" helper). Default for existing rows: `NULL`. **No data loss/corruption risk** —
  additive nullable column.

**Optional columns/table (only if the hold option is implemented):**
- Either `reservations.holdExpiresAt TEXT` on the pending devis, **or** a dedicated
  `availability_holds` table (`id, propertyId, startDate, endDate, devisId, expiresAt, createdAt`).
  A dedicated table is cleaner (holds are transient and not all requests create one). Released by a
  scheduled task (§8). Default = feature off → no column/table created.

**No other schema change.** Properties, options, pricing rules, clients, devis lifecycle, and iCal
import storage are all reused as-is.

**Data impact:** additive only. Existing records keep `requestOrigin = NULL` and behave exactly as
before. Document under `CHANGELOG.md` → `### Migration`.

## 6. UI / UX

**No GuestFlow UI in this spec** (the consumer is the external WordPress site). The public API
returns ready-to-render JSON; WordPress owns all rendering and is responsible for its own
responsive behavior.

Admin-side, public-origin booking requests appear in the **existing** Devis list as pending devis
(no new screen here). A `requestOrigin` badge in the Devis UI is a **separate, out-of-scope**
follow-up.

`PageActionBar` / responsive rules: **N/A** (no GuestFlow page added or changed).

## 7. Test plan

### Server unit tests
- [x] `tests/public-input-validation.unit.test.js` — date order/format, oversized availability range,
      email/phone, unknown option id, and a full **price-immutability** sweep: every override field
      (`customPrice`/`discountPercent`/`platform`/`clientGrossAmount`/`depositAmount`/`offeredOptionIds`/
      per-option `offered`/`free`/`unitPrice`/`price`/`selectedResources`/…) is dropped before the
      engine; options collapse to `{optionId, quantity}`. **(12 tests)**
- [x] `plugins/website-booking/tests/public-input-shape.unit.test.js` and `tests/public-input-shape-core.unit.test.js` — rule 22. **(13 + 10 tests)**
- [x] `plugins/website-booking/tests/public-name-charset.unit.test.js` — rule 23 and [wordpress-plugin.md](wordpress-plugin.md) rule 35: accepted and refused names, the refusal's sentence, nothing written, no city nor address read, stored client, intake, back office and the validator's only caller. **(14 tests)**
- [x] `plugins/website-booking/tests/public-refused-form-budget.unit.test.js` — rule 9's reading of 2026-11-05 (D18): refused forms give their hit back, every other answer spends it, the broad limit and the proof stand. **(6 tests)**
- [x] `plugins/website-booking/tests/public-email-one-address.unit.test.js` — rule 21's reading of 2026-11-05 and the rules 7 and 12 of the abuse spec on a non-ASCII or hidden-character address. **(4 tests)**
- [x] `plugins/website-booking/tests/public-free-text-cleaning.unit.test.js` — the cleaner of the message and the attribution ([public-request-abuse-and-grouping.md](public-request-abuse-and-grouping.md) rule 22, [site-traffic-analytics.md](site-traffic-analytics.md) rule 15, readings of 2026-11-05). **(8 tests)**
- [x] `plugins/website-booking/tests/public-refusal-language.unit.test.js` — [site-english-version.md](site-english-version.md) rule 8's reading of 2026-11-05: limiters, the tree's 404, the key refusals. **(7 tests)**
- [x] `plugins/website-booking/tests/public-stay-times-neighbours.unit.test.js` — rule 24: the four clashes on the request and the quote, the sentence in both languages, the default times, an early time with no neighbour, nights taken still `DATES_UNAVAILABLE`; the night taken by a 09:00 arrival or an 18:00 departure with no cleaning-gap clash, a Roostview quote not judged on the times (reading of 2026-11-05). **(16 tests)**
- [x] `plugins/website-booking/tests/public-phone-pasted.unit.test.js` — rule 25: pasted separators and invisible marks accepted and stored clean, a line break, a slash or a letter still refused. **(9 tests)**
- [x] `tests/public-catalog-readonly.unit.test.js` — `GET /public/v1/properties/:id` reads through the
      side-effect-free `getByIdPublicReadOnly` and **never** the seeding `getByIdWithDetails`, proving a
      public GET performs zero writes; 404 path also writes nothing. **(2 tests)**
- [x] `tests/public-projections.unit.test.js` — `toPublicProperty`/`Detail`/`Option`/`Availability`/
      `Quote` strip every excluded field (no photo/doc URLs, no accounting buckets, no VAT internals)
      and map engine fields correctly, incl. `totalStayPrice` (tax-INCLUSIVE headline total, distinct
      from the tax-exclusive `finalPrice`); range collapsing. **(7 tests)**
- [x] `tests/public-catalog-sort-by-price.unit.test.js` — `listOptions`/`listResources` return the
      catalog **cheapest-first** (controller-imposed order; models return unsorted rows). **(2 tests)**
- [x] `tests/require-public-api-key.unit.test.js` — missing/wrong key → 401; correct key via
      `X-API-Key` and `Bearer` → pass; fail-closed when unconfigured. **(5 tests)**
- [x] `tests/public-booking-request-controller.unit.test.js` — the only public write, security
      orchestration (2026-06-09): honeypot → 201 fake-success but **persists nothing**; a valid request
      creates a **draft devis** (`platform='direct'`, marked `requestOrigin='public'`) and **never a
      reservation**; **price-override / non-whitelisted body fields never reach the persisted record**;
      blocked dates / min-nights / over-capacity → 409; unknown property → 404; bad guest → 422;
      existing client reused (not duplicated). Real validation; DB/engine/models mocked. **(9 tests)**
- [x] `tests/public-quote-controller.unit.test.js` — `platform` hard-set to `direct` + every
      price-override field dropped before the engine + options re-sanitised to `{optionId, quantity}`;
      non-applicable option → 422; selected resources passed as `{resourceId, quantity}` only +
      non-applicable resource → 422; public projection + `available` flag. **(5 tests)**
- [x] `tests/public-quote-progressive-participants.unit.test.js` — end-to-end guard for
      `per_participant_progressive` options (2026-06-10): drives the REAL quote controller through the
      REAL pricing engine over an in-memory DB; the client `quantity` is the **participant count** and
      drives the degressive total surfaced in `options[].total` (tiers 55/45/35 → 1=55, 2=100, 3=135,
      4=170; base-price fallback for participant 1 → 30/60/65); a different count re-prices the option
      (no client-side maths — the WordPress widget relies entirely on `/quote`). **(3 tests)**
- [x] `tests/public-api-http-integration.test.js` — drives the REAL `/public/v1` router over a real
      TCP socket (controllers stubbed, middleware real), 2026-06-09: every route (reads + writes) is
      **fail-closed without the key → 401** + uniform envelope; wrong key → 401, Bearer & X-API-Key both
      authenticate; `publicApiLimiter` returns **429** past its per-IP window; `bookingRequestLimiter`
      is stricter (3rd booking → 429) and does **not** throttle plain reads. Per-test `X-Forwarded-For`
      isolates the rate-limit buckets. **(5 tests)**

- [x] 2026-10-27 audit (rules 12-16), one file per subject:
      `plugins/website-booking/tests/public-stay-rules.unit.test.js` (6: `MAX_NIGHTS`, `CHANGEOVER`
      FR/EN, a valid week, the quote's fields and sentence, Saturday-only arrivals with Saturday
      departures, `/pay` refusing a devis the tightened tariff no longer allows),
      `public-request-existing-client.unit.test.js` (2), `public-option-acceptance.unit.test.js` (5:
      catalogue, internal / offered default / negative refused on both routes, the visible option
      priced), `public-duplicate-lines.unit.test.js` (3), `src/tests/blocked-dates-neighbour-edges.unit.test.js`
      (3), `src/tests/options-negative-price.unit.test.js` (2). Real modules over a temporary database.
      The suites of this folder whose mocks still let the SDK open the real `database.js` now require
      `tests/isolatedDb.js` first, so none of them touches the checkout's `guestflow.db`.
- [x] 2026-10-27 spec review (rules 17-19): `plugins/website-booking/tests/public-stay-guards-review.unit.test.js`
      (4: the bound, `1e9` refused on both routes with nothing created, the cot refused as a resource,
      the quote over capacity → 409). Failed on the code before the fix. The progressive-participants
      fixture gained a capacity (4 participants on a property that had none).

### Manual / integration verification (all ✅ 2026-06-08, curl against `localhost:4000`)
- [x] Happy path (server-to-server `curl`): list → detail → options → availability → quote →
      booking request, all with the API key header. The draft devis (`requestOrigin='public'`,
      `devisStatus='draft'`) + its client were created in the DB; honeypot request persisted nothing.
- [x] Auth: every endpoint returns 401 without the key and with a wrong key.
- [x] Read-only: the only public write is the booking request (a draft devis); no public path
      creates/updates a reservation or edits an existing devis. **Strictly enforced** — even a GET's
      incidental seeding was removed (the property-detail read no longer triggers
      `ensureDefaultTimedOptionsForProperty`); covered by `public-catalog-readonly.unit.test.js`.
- [x] Rate limiting: exceed `bookingRequestLimiter` → 429; reads stay under `publicApiLimiter`.
      Now exercised automatically over HTTP by `tests/public-api-http-integration.test.js` (both
      limiters emit 429 at their thresholds), in addition to the unit-covered config.
- [x] Regression: internal `/api/*` still returns 401 UNAUTHENTICATED (the `/api` guard is untouched);
      full server test suite green except pre-existing flaky tests (unrelated, vary per run).
- [x] Projection leak check: public responses carry only whitelisted fields (no photo/doc URLs, no
      accounting buckets, no VAT internals, no platform attribution on availability).

## 8. Out of scope

- Any GuestFlow React/SPA UI change (badge for public requests deferred to a follow-up spec).
- The WordPress plugin that consumes this API (PHP proxy, Gutenberg blocks, settings page, caching) —
  specified separately in [wordpress-plugin.md](wordpress-plugin.md). This spec stops at the HTTP
  contract.
- Versioning the **internal** `/api/*` API: it stays unversioned. Public API is born at
  `/public/v1`; a future `/public/v2` is additive and won't touch v1 or the SPA.
- Online payment / firm reservation via the public API (a request is always pending; the admin
  converts it through the existing devis→reservation flow).
- ~~Exposing resources/extras catalog publicly~~ — **in scope since**: the property's resources are
  read, quoted and requested publicly (rule 6, endpoint table; corrected at the 2026-10-27 spec review).
- Webhooks/notifications back to WordPress on request status change (could be a later spec).
- **Encryption of the public API key at rest** beyond `.env.local` handling (the key is an env
  secret, not DB data).

**Hold option (described, default OFF):** a booking request may place a temporary hold so the proxy
can show "dates held while we confirm".
- *Design:* on create, insert an `availability_holds` row (or set `holdExpiresAt`) for the requested
  range with `expiresAt = now + HOLD_TTL` (e.g. 30 min). Availability (#6) then treats active,
  non-expired holds as blocked. A `scheduledTasks.js` job (every ~5 min) deletes expired holds.
- *Implications:* (a) holds can be abused to soft-deny a calendar → must be rate-limited and
  capped per property/IP; (b) two near-simultaneous requests for the same dates race → the second
  must re-check and get `409 DATES_UNAVAILABLE`; (c) cleanup must be reliable or stale holds
  block real bookings; (d) the admin must see/clear holds. Given this complexity, **default OFF**;
  ship the request flow first, add holds only if double-requests prove to be a real problem.

## 9. Open questions

### Resolved (2026-06-08)

- **Q1 — Availability attribution → OPAQUE.** `availability` exposes only blocked dates/ranges, no
  reason, no platform, no guest. Privacy-first.
- **Q2 — Booking-request persistence → PENDING DEVIS.** Requests are stored in the `reservations`
  table as `kind='devis'`, `devisStatus='draft'`, `requestOrigin='public'`, reusing the full
  devis lifecycle. No separate `booking_requests` table.
- **Q3 — Client creation → YES, MATCH BY EMAIL.** Create a `clients` row when the normalized email
  is unknown; otherwise reuse the existing client without overwriting their stored name/phone. **No**
  explicit consent flag is required/stored in this version.
- **Q4 — Anti-spam → HONEYPOT + RATE LIMIT ONLY.** No CAPTCHA; the WordPress proxy owns bot
  filtering. GuestFlow enforces the `_hp` honeypot + `bookingRequestLimiter`.
- *(2026-10-25: a second, read-only key for Roostview — see [roostview-api-key.md](../plugins/roostview-api-key.md). The site key below is unchanged.)*
- **Q5 — Key management → SINGLE STATIC KEY.** One `PUBLIC_API_KEY` in `server/.env.local`. Rotation
  = change the value + restart (brief coordinated update with the proxy). Multi-key revocation is
  deferred (additive later).
- **Q6 — `fromPricePerNight` teaser → YES.** Expose the lowest active nightly base on the property
  detail.
- **Q7 — Photos/documents → NONE FOR NOW.** The public API exposes **no** image/document URLs;
  WordPress hosts its own visuals. Zero `/uploads` leak risk. (Can be added later once the upload
  folder is confirmed free of private files.)
- **Q9 — Temporary hold → OMITTED.** No hold columns/table/scheduled job in this version. The §8
  design stands as the reference if double-requests later prove to be a real problem.
- **Q8 — Platforms → ALWAYS `direct`.** Anything coming from WordPress is `platform='direct'`. The
  public input does **not** accept a platform parameter; the value is hard-set server-side. No OTA
  whitelist needed.

### Still open

(none)
