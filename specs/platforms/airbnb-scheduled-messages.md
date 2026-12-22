# Airbnb — reach the guests through Airbnb's own scheduled messages

| Field | Value |
|---|---|
| **Status** | Draft |
| **Branch** | `feature/airbnb-scheduled-messages` → `master` |
| **Plugin id** | `airbnb-intake` (extended) |
| **Created** | 2026-12-22 |
| **Author** | Adrien |
| **Related PR** | — |
| **Decision page** | [docs/specs/2026-12-22-airbnb-scheduled-messages.html](../../docs/specs/2026-12-22-airbnb-scheduled-messages.html) |

---

## 1. Context

GuestFlow's guest e-mails — the confirmation, J-7, J-2 and J+1 of the stay sequence, whose J-7 and J-2 carry the
link of the stay app (`{{stayAppUrl}}`, `specs/guest-app/guest-app.md` rule 9bis) — never reach an Airbnb guest:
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

1. **`https://<guest host>/a/<code>`** — `<code>` is the Airbnb confirmation code, `[A-Z0-9]{10}`, put there by the
   « Code de confirmation » shortcode. GuestFlow finds the non-cancelled Airbnb reservation whose booking number is
   that code and answers a redirect to that stay's own link (`/s/<stayToken>`, created if needed — the exact link
   `{{stayAppUrl}}` gives the J-7 e-mail), so everything after is the guest app as it is: pre-arrival from J-7,
   stay inside the window, visitor mode before J-7 and after the stay, sessions, regeneration. [D1]
2. **Guarding the code.** One answer for an unknown, malformed, cancelled or non-Airbnb code: the guest app's
   « Ce code n'est pas reconnu. » page (no oracle, guest-app rule 1). 10 attempts / 15 min per IP, counted before
   the lookup; constant-time comparison is not needed (an index lookup on a unique number) but the timing of a miss
   and a hit is kept alike by always running the lookup. The code is never logged in clear (its SHA-256 prefix only).
3. **A code GuestFlow has not read yet.** « 5 minutes après la réservation » comes before the mail pass
   (every 3 h, `airbnb-mail-intake` rule 2). A well-formed unknown code therefore runs one mail pass first
   (the existing single-flight pass, at most once per 5 minutes whatever the codes), then looks again. Still
   unknown → the page « Votre séjour se prépare. Le lien s'ouvrira dans quelques minutes. » with « Réessayer ». [D5]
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
     is enabled in the guest app;
   - the subject line becomes the first line of the text.
7. **Stay-specific parts are left out** [D3]: a variable or condition with no Airbnb shortcode (amounts, deposit,
   caution, booked options, complement, beds, kids, baby, pool overlap, last minute…) renders empty / false. The
   card lists what was left out (« Retiré : paragraphe enfants, montant de la caution… ») so the operator knows the
   app or the conversation has to carry it.
8. **Sentences meant for an e-mail** are flagged, not rewritten: a line containing « mail » / « e-mail » is
   underlined with « À adapter : on répond dans la conversation Airbnb ».
9. The card says how to paste: insert each `[…]` marker through « Ajoutez des informations » in Airbnb (a typed
   marker is plain text for Airbnb), keep the link on one line.
10. **Staleness** [D4]: « Copier » stores the hash of the copied text. When the rendered text later differs (template
    or property edited), the card shows « Modifié depuis votre dernière copie : à recopier dans Airbnb ».
11. Nothing is sent by GuestFlow; nothing changes for the e-mails of other platforms or direct stays.

**Edge cases:**
- A property with two Airbnb listings → one set of cards; Airbnb's « Sélection d'annonces » takes both.
- A property not enabled in the guest app → `hasStayApp` false: the J-7/J-2 texts have no link, the card says so.
- Guest host (public URL of the app) not set → the cards show « Adresse de l'appli non renseignée » instead of texts.
- An Airbnb stay without a booking number after the pass (mail never arrived) → rule 3 page; the fiche's banner of
  `airbnb-mail-intake` already flags the missing mail.

---

## 4. Architecture

### 4.1 Server — core and SDK

- `server/src/domains/emails/utils/platformMessageRender.js` *(new)* — renders a template for a property in a
  « platform listing » context: property variables filled, a given map of variables → markers, every other
  stay variable empty / false; returns `{ text, leftOut[] }`. Pure, unit-tested.
- `server/src/domains/emails/` controller/model wiring — exposes it to plugins as
  `ctx.core.emails.renderForListing({ stableKey, propertyId, markers, extraTokens })` through the SDK (SDK minor).
- The plugin e-mail context (`server/src/plugins/sdk/eventBus.js` `emailContext`) — read by the plugin to get a
  stay's `stayAppUrl` (rule 1); exposed to plugins as `ctx.core.emails.stayContext(reservationId)` if not already.

### 4.2 Server — plugin `server/src/plugins/airbnb-intake/`

- `stayLinkRoute.js` *(new)* — public route `GET /a/:code` on the guest host (rules 1–4): rate limit, lookup by
  booking number among Airbnb reservations, on-demand mail pass, redirect.
- `scheduledMessages.js` *(new)* — the cards' content per property and message: schedule label, rendered text,
  left-out list, flagged lines, staleness (rules 5–10).
- `index.js` — mounts the route and `GET /api/airbnb-intake/scheduled-messages`,
  `POST /api/airbnb-intake/scheduled-messages/:propertyId/:message/copied`.
- `intakesModel.js` (or a sibling plugin table) — `airbnb_message_copies (propertyId, message, textHash, copiedAt)`.

### 4.3 Client

- `client/src/plugins/airbnb-intake/ScheduledMessagesSection.jsx` *(new)* — the « Messages Airbnb » section:
  property switcher, four cards, markers highlighted, « Copier », stale chip. Reuses `StatusCard` and the copy
  button pattern of the stay-link card.
- `client/src/plugins/airbnb-intake/SettingsSection.jsx` — hosts it.
- `apps/guest/` — the « Votre séjour se prépare » page of rule 3 (reuses the « code non reconnu » screen layout).

### 4.4 API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/a/:code` | public, rate-limited | redirect to the stay link, or the guest pages of rules 2–3 |
| `GET` | `/api/airbnb-intake/scheduled-messages` | admin | the cards (rules 5–10) |
| `POST` | `/api/airbnb-intake/scheduled-messages/:propertyId/:message/copied` | admin | store the copied text's hash |

Version fragments: `airbnb-intake` minor, `guest-app` patch if its page changes, `sdk` minor.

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

- `server/src/tests/platform-message-render.unit.test.js` — markers, left-out list, property variables, subject as
  first line, `hasStayApp` both ways.
- `server/src/plugins/airbnb-intake/tests/stay-link-route.unit.test.js` — found → redirect to the current link;
  unknown / cancelled / malformed → same page; rate limit; on-demand pass once per 5 min; regenerated link.
- `server/src/plugins/airbnb-intake/tests/scheduled-messages.unit.test.js` — four cards, schedule labels, flagged
  e-mail lines, staleness after a template edit.
- Client: `ScheduledMessagesSection` (copy stores the hash, stale chip, no guest host).
- Manual: paste the J-7 into Airbnb on one listing, schedule it, check on a real booking that the message leaves
  and that its link opens the stay app on a phone.

## 8. Out of scope

- GuestFlow posting in Airbnb conversations (API closed, robot forbidden — §1).
- Writing the templates into Airbnb automatically: the operator pastes them once.
- Payment requests and invoices for Airbnb stays (Airbnb collects the money).
- The guest's e-mail (not given by Airbnb).

## 9. Open questions

Decision page [D1]–[D5]:
- D1 — the link: the confirmation code alone opens the stay, or the guest also types their last name once.
- D2 — which messages: confirmation, J-7, J-2, J+1, or only the two that carry the app link.
- D3 — stay-specific paragraphs: left out, or kept in a general wording.
- D4 — staleness warning when a template changes after the copy.
- D5 — a code not read yet: an immediate mail pass, or « réessayez plus tard » only.
