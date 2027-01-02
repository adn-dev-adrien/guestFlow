# English version of the public website

| Field | Value |
|---|---|
| **Status** | Implemented _(2026-10-28; Approved 2026-09-24)_ |
| **Split with** | `guestflow-wordpress`: rules 1-12, 22-60 |
| **Branch** | `feature/site-english-version` |
| **Created** | 2026-09-23 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (spec reorganization).** §4.1 current-file-map note added: the public-API controllers, routes and projections live in `plugins/website-booking/`; no rule changed.

---

## 1. Context

The Lodgify site that `domainesolio.com` replaced was bilingual. The WordPress rebuild only ever
produced French: measured on 2026-09-23, the database holds 11 published pages and 4 drafts, **all
in `fr`**, **zero** English content in any status, and **zero** translation group in Polylang's
`post_translations` taxonomy. The eight old `/en/…` Lodgify URLs are caught in one hop by
`gf-seo-redirects.php` and sent to their French equivalent, so no link is broken — but the English
audience simply has nowhere to land.

Polylang is nevertheless configured and declares the language `en` (`en_GB`).

> **Corrected 2026-09-24.** This paragraph first claimed a live defect: that `gf-seo-head.php`
> advertised an English version that does not exist. **Measured on the live site, it does not.**
> `curl https://domainesolio.com/la-granja/` emits `hreflang="fr-FR"` and `x-default` and nothing
> else, because the alternates loop only ever emits a language Polylang really holds a translation
> for. Rule 29 asks for exactly the behaviour already in place, so `gf-seo-head.php` needs **no
> change** — what remains true is that `/en/` answers `200` with an empty "Blog" archive, which is
> a soft 404 for anyone who reaches it by hand, and which the English home replaces (rule 30).

**GuestFlow itself is already bilingual — on every axis except the one the website uses.** Three
complete, tested chains exist:

| Chain | Mechanism | Driven by |
|---|---|---|
| Devis PDF | `utils/devisPdfLabels.js` (FR/EN dictionaries, loud failure on a missing key), localised dates | `reservations.pdfLanguage` (`specs/devis/devis-english-language.md`) |
| Guest emails | `email_templates.subjectEn`/`bodyEn` + a fully localised server context (`emailContextBuilder.js`, `stayContentContext.js`, `dateFr.js`) | `clients.emailLanguage` (`specs/emails/email-language-fr-en.md`, `specs/emails/email-client-language-and-fiche-polish.md`) |
| Terms (CGV) | `terms_versions.markdownEn`/`htmlEn`, `GET /public/v1/terms` returns both languages at once, flag switcher in the shortcode | always both |

What is missing is the façade. The public API has **no notion of language at all** — no `lang`
parameter, no `Accept-Language`, no middleware, no validator (verified by exhaustive grep over
`server/src`). Three consequences:

1. **`options.titleEn` is exposed and read by nobody.** `publicProjections.js:90` emits it on
   `GET /public/v1/properties/:id/options`; there are **zero** occurrences of `titleEn` anywhere in
   `integrations/wordpress/`. The field travels from the database to the browser and dies there.
2. **`resources.nameEn` is not even exposed.** The column exists and is seeded, but
   `toPublicResource()` (`publicProjections.js:179-195`) never copies it. `toPublicQuote()` has the
   same gap for both options and resources, so a computed quote is 100% French whatever is stored.
3. **A booking request carries no language.** `publicBookingRequestController.js` never mentions
   `lang`, so the client it creates inherits `emailLanguage = 'fr'` (`clientsModel.js:61`). Even
   with a perfect English site, an English guest would receive a French confirmation and a French
   devis PDF — from an engine that knows how to produce both.

The WordPress plugin is in the same state: the machinery is built and empty. `assets/runtime.js:12-18`
defines a working `GF.t()` helper, `class-gf-blocks.php` makes **80 `__()` calls**, the plugin header
declares `Text Domain: guestflow-booking` and `Domain Path: /languages`, and
`guestflow-booking.php:41` calls `load_plugin_textdomain()` — but **no `.po`, `.mo` or `.pot` file
exists anywhere in the repository**. Every `__()` returns its French source unchanged. Number and
date formatting are hard-pinned to French (`runtime.js:22`, `blocks/calendar/view.js:43`).

Finally, part of the site's visible text does not live in the repository at all: **12 of the 26
deployed mu-plugins are only on the server** (`gf-booking.php` — the 27 KB reservation drawer —
`gf-search.php`, `gf-contact.php`, `gf-gallery.php`, `gf-lodging-cards.php`, `gf-amenities.php`,
`gf-sticky-header.php`, `gf-anim.php`, `gf-brand.php`, `gf-caps.php`, `gf-relative-uploads.php`,
`zz-adn-security.php`). They cannot be changed under review while they are outside Git.

**This spec reverses an explicit earlier decision.** `specs/site/wordpress-plugin.md:289` lists
"Multilingual content beyond French i18n scaffolding (WPML/Polylang integration not in scope)" as a
non-goal. That line is superseded here and must be amended when this ships.

## 2. Goal

An English-speaking visitor can read the whole site, book a stay, and receive their confirmation,
their reminders and their quote PDF in English — without a single French string appearing between
the first page and the last email.

## 3. Functional rules

### Carrying the language to the guest record
13. The language the request arrived in is recorded on the devis and travels to the reservation, so
    the operator can see it even when it disagrees with the client's stored preference (§6).
    `requestOrigin` travels with it: measured 2026-09-24, `carryOverColumns`
    (`models/devisModel.js:822-836`) did **not** copy `requestOrigin` on `convertToReservation`, so
    a reservation born of a public request lost all trace of coming from the site — 54 reservations
    out of 54 read as internal in the development database, while 7 of the 9 devis came from the
    website. The origin badge is labelled **« Site internet »**, not « WordPress » _(Adrien,
    2026-09-24)_: the operator cares which channel brought the booking, not which software serves
    the pages. « Plugin WordPress » stays where it names the plugin's own version.

### Carrying the language beyond the site — **specified, not built**
14. The guest's language is part of the stay, not of the website. Any GuestFlow surface a guest
    reaches during their stay must be able to read it, and the gate is the first one coming:
    `guest-gate-access` (PR #547, closed unmerged; the shipped gate is `specs/guest-app/gate-access-sowel-connector.md`) ships a guest-facing page (`/gate/v1/session`) plus a Sowel-facing
    poller tree (`/public/v1/gate/*`, that spec's §4.3). Today both are French-only, and the guest
    page is the **first guest-facing UI this app has ever had** — it must not become the one place
    where an English guest hits French.
    > **Sans test** — contrat écrit d'avance pour l'app portail ; aucune ligne de code ne l'implémente ici (§8)
15. **Contract, when the gate app is written:** `GET`/`POST /gate/v1/session` gains `stay.lang`
    (`'fr' | 'en'`), resolved exactly like an e-mail — `clients.emailLanguage` first, the
    reservation's language as a fallback, `fr` last (`controllers/emailsController.js:72`) — so one
    rule governs the whole guest-facing surface and the page can render itself accordingly. The
    Sowel long-poll payload (`GET /public/v1/gate/requests`) gains the same `lang` on its `request`
    object, so a notification the Sowel recipe raises can be worded in the guest's language.
    > **Sans test** — contrat écrit d'avance pour l'app portail ; aucune ligne de code ne l'implémente ici (§8)
16. `lang` is **additive and optional** there too: a consumer that ignores it behaves exactly as
    today. The gate's own security model is untouched — language is a display attribute, never a
    capability, and it must never widen what a token can do.
    > **Sans test** — contrat écrit d'avance pour l'app portail ; aucune ligne de code ne l'implémente ici (§8)
17. Whoever implements this amends `guest-gate-access` (PR #547, closed unmerged; the shipped gate is `specs/guest-app/gate-access-sowel-connector.md`) §4.3 in the same commit. That spec
    owns the gate contract; this one only records what the contract must eventually say.
    > **Sans test** — consigne de tenue de spec, pas un comportement du logiciel

### What the operator sees in GuestFlow
18. The reservation fiche states, beside the guest's name, **the language that guest is written to
    in**, and says where it comes from. It is the client's `emailLanguage`, because that is what
    every sending path resolves first (`controllers/emailsController.js:72`) — not the reservation's
    own column, which only applies when no client is attached.
19. The fiche also states **where the booking came from** when it came from the website, with the
    same wording as the devis list: « Site internet ». Both markers are read-only on the fiche —
    they are facts about the guest and about the past, not settings to change here.
20. The manual send dialog **names the language the message will leave in** before it is sent, and
    lets the operator write this one in the other language. That override applies to **this send
    only** and never rewrites the guest's record: a French e-mail sent once to an English guest is a
    courtesy, not a change of preference. The server already accepted `lang` on preview and send and
    already returned the language it resolved — the dialog neither sent nor read it.
21. A form that does not carry `emailLanguage` must not decide it. `clientsModel.update` keeps the
    stored value when the payload does not mention the field, and the reservation page's client
    dialog carries the field it displays. Before this, editing a guest's phone number from the
    reservation page reset them to French.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/devis/routes/` | ~~`server/src/routes/public/properties.js`~~ | T | Passes `lang` from the query through to the controller |
| `server/src/domains/devis/routes/` | `server/src/plugins/website-booking/routes/quote.js` | T | Accepts `lang` in query or body |
| `server/src/domains/devis/routes/` | ~~`server/src/routes/public/bookingRequests.js`~~ | T | Accepts `lang`, forwards it for persistence |
| `server/src/domains/devis/routes/` | `server/src/plugins/website-booking/routes/terms.js` | T | Accepts `lang` for its error messages only (payload already bilingual) |
| `server/src/domains/payments/controllers/` | `server/src/plugins/website-booking/controllers/publicCatalogController.js` | T | Resolves `lang`, passes it to the projections and to `fail()` |
| `server/src/domains/payments/controllers/` | `server/src/plugins/website-booking/controllers/publicQuoteController.js` | T | Same, incl. the messages propagated from the pricing engine |
| `server/src/domains/payments/controllers/` | `server/src/plugins/website-booking/controllers/publicBookingRequestController.js` | T | Same + writes `emailLanguage` / `pdfLanguage` (rules 11-12) |
| `server/src/domains/payments/controllers/` | `server/src/domains/payments/controllers/public/publicPaymentController.js` | T | Translated error messages |
| `server/src/domains/payments/controllers/` | `server/src/plugins/website-booking/controllers/publicTermsController.js` | T | Translated error messages |
| `server/src/domains/payments/controllers/` | `server/src/domains/catalogue/utils/publicHttp.js` | T | `fail()` takes a language and looks the message up by code |
| `server/src/domains/clients/models/` | `server/src/domains/clients/models/clientsModel.js` | T | Accepts an initial `emailLanguage` on creation; never overwrites an existing one |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | Accepts `pdfLanguage` when the reservation is created from a request |
| `server/src/domains/devis/models/` | `server/src/domains/devis/models/devisModel.js`, `server/src/domains/devis/models/devisConversionModel.js` | T | `carryOverColumns` also carries `requestOrigin` and the request's language to the reservation (rule 13) |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailsController.js` | — | **(unchanged)** — it already accepts a `lang` override; only the dialog was not sending it |
| `server/src/domains/devis/utils/` | `server/src/domains/catalogue/utils/publicLabels.js` | **C** | The single FR/EN dictionary for public labels **and** error messages; loud failure on a missing key |
| `server/src/domains/devis/utils/` | `server/src/plugins/website-booking/publicProjections.js` | T | Every projection takes `lang`: resolves `title`/`name`, calls `publicLabels`, empties `nameArticle` in English, drops the French `description` |
| `server/src/domains/reservations/utils/` | `server/src/domains/catalogue/utils/mealPortions.js` | T | `priceUnitLabel`, `quantityLabel` and `hint` move into the dictionary |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing.js` | T | `touristTaxLabel` is composed in the requested language |
| `server/src/domains/devis/utils/` | `server/src/plugins/website-booking/publicInputValidation.js` | T | Normalises `lang`, never rejects it |
| `server/src/middleware/` | — | — | (none — `lang` is an ordinary input, not a request-wide context) |
| `server/src/database.js` | — | — | **(none — no migration: every column this needs already exists)** |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Shows the request's language on the fiche; the FR/EN quote-language toggle stops being devis-only; `EMPTY_CLIENT` gains `emailLanguage` (bug below) |
| `client/src/components/` | `client/src/components/EmailManualSendDialog.jsx` | T | States the language the message will be sent in, and lets the operator change it **for that send** — the server already accepts `lang` (`server/src/domains/emails/controllers/emailsController.js:143`,`:159`) and the dialog simply never sent it |
| `client/src/components/` | `client/src/components/LanguageBadge.jsx` | **C** | Generic `FR`/`EN` marker, built on the existing `StatusBadge` grammar; used by the fiche and reusable by any list later |

### 4.3 WordPress plugin (`integrations/wordpress/guestflow-booking/`)

| File | T/C | Responsibility |
|---|---|---|
| `languages/guestflow-booking-en_GB.po` | **C** | The English translation, reviewable in the diff |
| `languages/guestflow-booking-en_GB.mo` | **C** | Its compiled form, loaded by `load_plugin_textdomain()` |

### 4.4 Solio site (`integrations/wordpress/solio-site/mu-plugins/` — in the deployment's private repository since 2026-10-19 ([phase P](../plugins/plugins-phase-p-productisation.md) rule 30))

| File | T/C | Responsibility |
|---|---|---|

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

**Server unit tests** (`server/src/tests/`, one file per subject per §9 of CLAUDE.md):

| File | Covers |
|---|---|
| `public-labels.unit.test.js` | FR/EN key-set parity, loud failure on an unknown key or language, every `priceType` and every error code has both languages |
| `public-projections-language.unit.test.js` | `title`/`name` resolution incl. the empty-`titleEn` fallback, `nameArticle` emptied in English, `description` dropped, quote lines resolved |
| `public-api-language-param.unit.test.js` | `lang` accepted in query and body, unknown/garbage values fall back to `fr` without a 400, payload identity when `lang` is absent |
| `booking-request-language.unit.test.js` | An English request sets `emailLanguage`/`pdfLanguage`; an existing client's language is left untouched (rule 12) |
| `tourist-tax-label-language.unit.test.js` | The composed tourist-tax label in both languages |

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.

## 10. Implementation progress

_(filled during implementation)_

- [x] Prerequisite: 10 mu-plugins imported into the repository (2026-09-24)
- [x] `utils/publicLabels.js` + tests (2026-09-24)
- [x] Projections take `lang`; catalogue, terms and payment controllers resolve it (2026-09-24)
- [x] Every public error message is bilingual, including the `MIN_NIGHTS` sentence, the portion
      refusal and the engine's propagated refusal — whose French wording now travels in `details`
      as the diagnostic it is (2026-09-24)
- [x] Booking request carries the language through to client and reservation, `requestOrigin`
      survives the conversion, and the origin badge reads « Site internet » (2026-09-24)
- [x] Plugin: language resolution, `lang` upstream, `.po`/`.mo` (124 strings), locale-aware dates,
      language-keyed cache, terms opening on the page's language, v1.12.0 (2026-09-24)
- [x] Site: `gf-i18n` (language, dictionary, path map), header and footer per language, the
      switcher, the first-visit browser redirect, the `globe` icon (2026-09-24)
- [x] Site: the booking drawer's strings, its month and day names, and the language carried on
      every one of its REST calls — including the booking request, so a stay asked for in English
      produces an English confirmation (2026-09-24)
- [x] `gf-seo-head`: verified 2026-09-24 — already correct, no change needed (rule 29)
- [ ] 10 pages translated and published one by one (no review — rule 28)
- [ ] Back-office: request language on the fiche, quote-language toggle outside devis mode, language
      in the send dialog, `EMPTY_CLIENT` / `clientsModel` overwrite guard
- [ ] `specs/site/public-api.md` + `specs/site/wordpress-plugin.md:289` amended
- [ ] _(not in this branch — rules 14-17)_ `guest-gate-access` (PR #547, closed unmerged; the shipped gate is `specs/guest-app/gate-access-sowel-connector.md`) §4.3 amended when the gate
      app is built

- **2026-10-28 — Status Implemented for the code.** The public API, the plugin (1.12.0) and the back office
  carry the language end to end. The unticked lines above are content published straight in WordPress
  (outside this repository: pages go online one by one) and follow-ups of the gate application, not code of
  this repository.

