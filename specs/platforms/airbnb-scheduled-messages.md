# Airbnb — reach the guests through Airbnb's own scheduled messages

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/airbnb-scheduled-messages` → `master` |
| **Plugin id** | `airbnb-intake` and `guest-app` (extended) |
| **Created** | 2026-12-22 |
| **Author** | Adrien |
| **Related PR** | — |
| **Decision page** | [docs/specs/2026-12-22-airbnb-scheduled-messages.html](../../docs/specs/2026-12-22-airbnb-scheduled-messages.html) |

---

## 1. Context

GuestFlow's guest e-mails — the confirmation, J-7, J-2 and J+1 of the stay sequence, whose confirmation, J-7 and J-2 carry the
link of the stay app (Amended 2026-12-23 by specs/emails/stay-app-from-booking.md) (`{{stayAppUrl}}`, `specs/guest-app/guest-app.md` rule 9bis) — never reach an Airbnb guest:
Airbnb gives the host no e-mail address (`specs/platforms/airbnb-contact-userscript.md` §1, measured 2026-12-22).
The operator talks to those guests in Airbnb's messaging, by hand.

The operator wants those messages to leave on their own, like the other communications, with no computer on.

**What exists, measured or sourced on 2026-12-22:**

- **Airbnb's API** (the only programmatic way to post in a conversation) is reserved to approved software partners;
  a host cannot get it and Airbnb takes no new partner (`airbnb.com/terms/api`, partner pages of Smoobu and
  Hospitable). Going through a channel manager again is what the Lodgify decommission left behind
  (`specs/platforms/lodgify-decommission.md`).
- **Driving the host site with a robot** (a headless browser on the server) would post for real, but Airbnb's terms
  forbid automated interaction with the platform: the account is at stake. Rejected.
- **Airbnb's scheduled quick replies** — measured in the operator's account (Messages → Paramètres de messagerie →
  « Gérer mes réponses rapides », `airbnb.fr/hosting/messages/settings/quick-replies`): a template has a text, a
  listing selection and a schedule. Schedules offered: « 5 minutes après la réservation d'un voyageur », « 1 jour
  avant l'arrivée à 10:00 », « 1 jour avant le départ à 18:00 », or « Heure personnalisée » on the event « Réservation
  confirmée », « Arrivée » or « Départ » with an offset; sent in the listing's time zone, by Airbnb, from Airbnb's
  servers. The text takes **shortcodes** picked from « Ajoutez des informations » (not typed): among them « Prénom du
  voyageur », « Nom du voyageur », « Date d'arrivée », « Heure d'arrivée », « Date de départ », « Heure de départ »,
  « Nombre de voyageurs », **« Code de confirmation »**, « Adresse », « Nom du réseau wifi », « Mot de passe du
  wifi », « Itinéraire », « Procédure d'arrivée ». Airbnb's help: a message whose shortcode is empty is not sent.
  Today the account has Airbnb's default templates on its two listings, none scheduled.

A scheduled message is **the same text for every stay of a listing**: what differs per stay can only come through a
shortcode. The stay app link is per stay (a random `stayToken`), so it cannot be written in Airbnb — but the
confirmation code can, and GuestFlow knows which stay owns it (the booking number the mail intake writes,
`airbnb-mail-intake` rule 12).

## 2. Goal

Airbnb guests get the confirmation, J-7, J-2 and J+1 messages and their own stay-app link automatically, in the
Airbnb conversation, with nothing to do per booking. GuestFlow writes the texts once, from the operator's own
templates; the operator pastes them in Airbnb once.

## 3. Functional rules

### 3.1 The link that carries the confirmation code

The guest host belongs to the guest app (`server/src/plugins/guest-app/appHosting.js`: every path opens it), so the
link and its pages are the guest app's, and the guest app knows nothing of Airbnb: it asks the plugin that declared
the **stay code resolver** (an SDK provider, §4.1) which reservation a code names. Without that provider (Airbnb
plugin inactive or removed), `/a/<code>` answers « Ce code n'est pas reconnu. » and nothing else changes.

1. **`https://<guest host>/a/<code>`** — `<code>` is the Airbnb confirmation code, `[A-Z0-9]{10}`, put there by the
   « Code de confirmation » shortcode. GuestFlow finds the non-cancelled Airbnb reservation whose booking number is
   that code; the guest app's page `/a/<code>` swaps the code for that stay's own link token (`POST /public/v1/guest/stay-code`, the
   link created if needed — the exact link `{{stayAppUrl}}` gives the confirmation and J-7 e-mails) and opens `/s/<stayToken>`, so everything after is the guest app as it is: pre-arrival from the booking,
   stay inside the window, visitor mode after the stay (Amended 2026-12-23 by specs/emails/stay-app-from-booking.md), sessions, regeneration. [D1]
2. **Guarding the code.** A malformed code, or no resolver declared, reads the guest app's « Ce code n'est pas
   reconnu. » page. A well-formed code that opens no stay — unknown, cancelled, non-Airbnb, or a stay whose lodging is
   not in the guest app — reads the one rule 3 answer, so a live code is never told apart from an unknown one (no
   oracle, guest-app rule 1). 10 attempts / 15 min per IP, counted before
   the lookup; a code is taken as written (`[A-Z0-9]{10}`, no case folding); constant-time comparison is not needed (an index lookup on a unique number) but the timing of a miss
   and a hit is kept alike by always running the lookup. The code is never logged in clear (its SHA-256 prefix only).
3. **A code GuestFlow has not read yet.** « 5 minutes après la réservation » comes before the mail pass
   (every 3 h, `airbnb-mail-intake` rule 2). A well-formed unknown code therefore runs one mail pass first
   (the existing single-flight pass, at most once per 5 minutes whatever the codes), then looks again. Still
   unknown → the answer `STAY_PENDING` and the page « Votre séjour se prépare. Le lien s'ouvrira dans quelques minutes. » with « Réessayer ». [D5]
   A malformed code, or no resolver, is « Ce code n'est pas reconnu. » (rule 2).
4. Regenerating the stay link on the fiche (guest-app rule 1) changes nothing for `/a/<code>`: it always redirects to
   the current link.

### 3.2 The texts GuestFlow writes for Airbnb

5. The plugin's settings get a section **« Messages Airbnb »**: for each property with an Airbnb listing, one card per
   message — Confirmation, J-7, J-2, J+1 [D2] — each with: the Airbnb schedule to choose (text, e.g. « Heure
   personnalisée · Arrivée · 7 jours avant · 10:00 »), the text ready to paste, « Copier ».
6. **The text is the operator's GuestFlow template**, rendered by the core's e-mail renderer for that property in
   an « Airbnb » context:
   - property-level variables are filled as for a real stay of that property (`propertyWithArticle`, `propertyHook`,
     `bagList`, `companyPhone`, `senderName`, arrival/departure hours of the property…);
   - guest- and stay-level variables become **markers** in square brackets named after Airbnb's shortcode:
     `{{clientFirstName}}` → `[Prénom du voyageur]`, `{{arrivalDateLabel}}` → `[Date d'arrivée]`,
     `{{departureDateLabel}}` → `[Date de départ]`, `{{checkInLabel}}` → `[Heure d'arrivée]`,
     `{{checkOutLabel}}` → `[Heure de départ]`, `{{guestCount}}` → `[Nombre de voyageurs]`,
     `{{reservationNumber}}` → `[Code de confirmation]`;
   - `{{stayAppUrl}}` → `https://<guest host>/a/[Code de confirmation]`, and `hasStayApp` is true when the property
     is enabled in the guest app; `isDirectStay` is false (an Airbnb stay is no direct sale: the amount line goes, and the card does not list it as left out) (Amended 2026-12-23 by specs/emails/stay-app-from-booking.md);
   - the subject line becomes the first line of the text (left off when it is built on a name with no shortcode, like J-2's weekday).
7. **Stay-specific parts are left out** [D3]: a variable or condition with no Airbnb shortcode (amounts, deposit,
   caution, booked options, complement, beds, kids, baby, pool overlap, last minute…) renders empty / false. The
   card lists what was left out (« Retiré : paragraphe enfants, montant de la caution… ») so the operator knows the
   app or the conversation has to carry it. A bullet whose value was left out (« - Montant du séjour : ») is dropped. The names that keep
   their value are those of `PROPERTY_LEVEL` in `server/src/domains/emails/utils/platformMessageRender.js`, with their own condition
   (`KEPT_FLAGS`: `hasTravelLight`, `hasLocalProducts`…); J-2's in-app arrival paragraph is built by the core from the code link. A
   `{{#if …}}` that nothing answers is listed too.
8. **Sentences meant for an e-mail** are flagged, not rewritten: a line containing « mail » / « e-mail » is
   underlined with « À adapter : on répond dans la conversation Airbnb ».
9. The card says how to paste: insert each `[…]` marker through « Ajoutez des informations » in Airbnb (a typed
   marker is plain text for Airbnb), keep the link on one line.
10. **Staleness** [D4]: « Copier » sends the hash of the text the card shows; the server stores it only when it is still the text as
    rendered now, else refuses (« Le texte a changé depuis l'ouverture de la page : recharger puis recopier. », shown as an error). When the rendered text later differs (template
    or property edited), the card shows « Modifié depuis votre dernière copie : à recopier dans Airbnb ».
11. Nothing is sent by GuestFlow; nothing changes for the e-mails of other platforms or direct stays.

    > **Sans test** — an absence: no sending path is added, which the diff shows and no test can name.

12. **No block element inside a status card's value (2026-12-25, loop dec3).** The pasted text and its lines are `span`s displayed as blocks: the card wraps a value in a paragraph and React logs `<div> cannot be a descendant of <p>` otherwise.
    Test: `client/src/plugins/airbnb-intake/__tests__/ScheduledMessagesSection.nesting.test.jsx`.

13. **A message gone stale is one line on the home** (owner, 2026-12-26, platforms-5). While at least one message already copied is out
    of date (rule 10, state `stale`), « À traiter » carries « Messages Airbnb à recopier » with the count as its badge only, never repeated in the title (severity « à faire », subject
    `airbnb-messages`), its detail naming the property and the messages (« Gîte : J-7, J-2 »), and a button « Ouvrir les messages
    Airbnb » to the plugin page. A message never copied is not counted. Recopying clears the line.
    Tests: `server/src/plugins/airbnb-intake/tests/scheduled-messages-home-line.unit.test.js`, `client/src/plugins/airbnb-intake/__tests__/MessagesAlert.test.jsx`.

**Edge cases:**
- A property with two Airbnb listings → one set of cards; Airbnb's « Sélection d'annonces » takes both.
- A property not enabled in the guest app → `hasStayApp` false: the confirmation/J-7/J-2 texts have no link, the card says so.
- Guest host (public URL of the app) not set → the cards show « Adresse de l'appli non renseignée » instead of texts.
- An Airbnb stay without a booking number after the pass (mail never arrived) → rule 3 page; the fiche's banner of
  `airbnb-mail-intake` already flags the missing mail.

---

## 4. Architecture

### 4.1 Server — core and SDK

- `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js`, `server/src/plugins/sdk/coreServices.js`
  — two providers declared like `slotAvailability` (one per instance, a second declaration throws, handed out only
  while the declaring plugin is live):
  - `ctx.stayCodeResolver({ resolve(code), refresh() })`, handed out as `ctx.core.stayCodeResolver()`:
    `resolve(code)` → the reservation id of the non-cancelled stay that code names, else null; `refresh()` → a promise
    of one mail pass (the declaring plugin applies its own once-per-5-minutes bound). Declared by `airbnb-intake`.
  - `ctx.stayCodeLink({ urlFor(propertyId, code), hostSet?() })`, handed out as `ctx.core.stayCodeLink()`: the guest's link for
    `code` (`https://<guest host>/a/<code>`), or `''` when the guest host is not set or the property is not in the
    guest app; the optional `hostSet()` tells those two apart (the cards say « Adresse de l'appli non renseignée »). Declared by `guest-app`;
    `airbnb-intake` calls it with the marker `[Code de confirmation]`.
- `server/src/plugins/sdk/mailIntake.js` — `mount` takes `extraTables`, the tables the plugin owns beside its intakes (the erasure drops them).
- `server/src/domains/emails/utils/platformMessageRender.js` *(new)* — renders a template for a property in a
  « platform listing » context: property variables filled, a given map of variables → markers, every other
  stay variable empty / false; returns `{ text, leftOut[] }`. Pure, unit-tested.
- `server/src/domains/emails/utils/platformListingMail.js` *(new)* — builds the property's context with the e-mail context builder on a stay with no guest and no price,
  and exposes the render to plugins as `ctx.core.emails.renderForListing({ stableKey, propertyId, markers, extraTokens, extraFlags })` (SDK minor).

### 4.2 Server — plugin `server/src/plugins/airbnb-intake/`

- `server/src/plugins/airbnb-intake/stayCodeResolver.js` *(new)* — the provider of §4.1: lookup by booking number among non-cancelled Airbnb
  reservations (`[A-Z0-9]{10}` only, else null), and `refresh()` = the existing single-flight mail pass, at most once
  per 5 minutes (rule 3).
- `server/src/plugins/airbnb-intake/scheduledMessages.js` *(new)* — the cards' content per property and message: schedule label, rendered text,
  left-out list, flagged lines, staleness (rules 5–10), the `airbnb_message_copies` table and its migration.
- `server/src/plugins/airbnb-intake/index.js` — declares the resolver and mounts `GET /api/airbnb-intake/scheduled-messages`,
  `POST /api/airbnb-intake/scheduled-messages/:propertyId/:message/copied` (the server hashes the text as it is; the client sends nothing).

### 4.2bis Server — plugin `server/src/plugins/guest-app/`

- `server/src/plugins/guest-app/controllers/stayCodeController.js` *(new)* + the route `POST /public/v1/guest/stay-code` in `server/src/plugins/guest-app/routes/public.js` (rules 1–4):
  rate limit `stayCode` of `server/src/plugins/guest-app/rateLimiters.js` (10 / 15 min per IP, counted before the lookup),
  `ctx.core.stayCodeResolver()` → `resolve`, on a well-formed miss `refresh()` then `resolve` again, found → the stay's current link token
  (`tokenOf` of `server/src/plugins/guest-app/controllers/stayLinksController.js`), else the answers of rules 2–3 (`server/src/plugins/guest-app/refusals.js`); the code logged as its SHA-256 prefix only.
- `server/src/plugins/guest-app/index.js` — declares `ctx.stayCodeLink` (§4.1) from `guestHost()` and the property's guest-app state.

### 4.3 Client

- `client/src/plugins/airbnb-intake/ScheduledMessagesSection.jsx` *(new)* — the « Messages Airbnb » section:
  property tabs, four cards, markers highlighted, « Copier », stale chip. Reuses `StatusCard` (now exported by `client/src/plugins/sdk/index.js`) and the copy
  button pattern of the stay-link card. `client/src/services/pluginsApi.js` carries its two calls.
- `client/src/plugins/airbnb-intake/SettingsSection.jsx` — hosts it.
- `server/src/plugins/guest-app/apps/guest/src/App.jsx` — the route `/a/:code` (bare, like `/s/`); `server/src/plugins/guest-app/apps/guest/src/pages/EntryPage.jsx` swaps the code for the
  stay's link; `server/src/plugins/guest-app/apps/guest/src/pages/GateScreens.jsx` holds the « Votre séjour se prépare » page of rule 3 with « Réessayer » (beside the « code non reconnu » screen).

### 4.4 API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/public/v1/guest/stay-code` (`guest-app`) | public, rate-limited | `{ code }` → `{ stayToken }`, or 404 `CODE_NOT_FOUND` / `STAY_PENDING` (the guest page `/a/:code` calls it) |
| `GET` | `/api/airbnb-intake/scheduled-messages` | admin | the cards (rules 5–10) |
| `POST` | `/api/airbnb-intake/scheduled-messages/:propertyId/:message/copied` | admin | store the copied text's hash |

Version fragments: `airbnb-intake` minor, `guest-app` minor, `sdk` minor.

## 5. Data model

Plugin table `airbnb_message_copies`: `propertyId INTEGER`, `message TEXT` (`confirmation|j7|j2|j1`),
`textHash TEXT`, `copiedAt TEXT`, primary key (`propertyId`, `message`). No core schema change.

## 6. UI / UX

See the decision page. Copy: section « Messages Airbnb »; card title « J-7 · Heure personnalisée · Arrivée · 7 jours
avant · 10:00 »; « Copier » / « Copié ✓ »; chips « À recopier dans Airbnb », « Jamais copié »; « Retiré : … »;
« À adapter : on répond dans la conversation Airbnb ». Guest page: « Votre séjour se prépare. Le lien s'ouvrira
dans quelques minutes. » [Réessayer].

**Mobile.** The section stacks the cards; « Copier » full-width on `xs`. The guest page is the guest app's.

## 7. Test plan

- `server/src/tests/platform-message-render.unit.test.js` (8) — markers, left-out list, property variables, subject as
  first line (and left off when it has a hole), `hasStayApp` both ways, the real context of a seeded property.
- `server/src/plugins/airbnb-intake/tests/stay-code-resolver.unit.test.js` (5) — found, cancelled, non-Airbnb,
  malformed; `refresh()` runs the pass at most once per 5 minutes.
- `server/src/plugins/guest-app/tests/stay-code-route.unit.test.js` (10) — found → the stay's link token (regenerated link followed); unknown / malformed → same
  answer; miss → one `refresh()` then found; still unknown → `STAY_PENDING` (both languages); no resolver → « non reconnu »; rate limit.
  `server/src/plugins/guest-app/tests/stay-code-link.unit.test.js` (2) — the declared link, host unset, property out of the app.
- `server/src/tests/stay-code-providers-sdk.unit.test.js` (2) — both providers: one per instance, missing member throws,
  not handed out while the plugin is off.
- `server/src/plugins/airbnb-intake/tests/scheduled-messages.unit.test.js` (9) — four cards, schedule labels, flagged
  e-mail lines, staleness after a template edit, no guest host, no link.
- Client: `client/src/plugins/airbnb-intake/__tests__/ScheduledMessagesSection.test.jsx` (9) (copy stores the hash, stale chip, no guest host, tabs);
  guest app `server/src/plugins/guest-app/apps/guest/src/__tests__/EntryPage.stay-code.test.jsx` (4).
- Manual: paste the J-7 into Airbnb on one listing, schedule it, check on a real booking that the message leaves
  and that its link opens the stay app on a phone.

## 8. Out of scope

- GuestFlow posting in Airbnb conversations (API closed, robot forbidden — §1).
- Writing the templates into Airbnb automatically: the operator pastes them once.
- Payment requests and invoices for Airbnb stays (Airbnb collects the money).
- The guest's e-mail (not given by Airbnb).

## 9. Open questions

None open.

**Resolved (2026-12-23, decision page):**
- Reading of the implementation: `/a/:code` is a page of the guest app that calls `POST /public/v1/guest/stay-code` and opens the returned `/s/<token>` (the device keeps the link as for any stay link), instead of a server redirect.
- D1 — the confirmation code alone opens the stay (no last name).
- D2 — four messages: confirmation, J-7, J-2, J+1.
- D3 — stay-specific paragraphs left out; the card lists them.
- D4 — « À recopier dans Airbnb » on a card whose text changed since the copy.
- D5 — a code not read yet runs the mail pass at once (at most once per 5 minutes).
- Split (2026-12-23): the guest app owns `/a/<code>` and its pages; `airbnb-intake` resolves the code and runs the
  pass through the SDK provider `stayCodeResolver`; `guest-app` gives the link through `stayCodeLink`.
