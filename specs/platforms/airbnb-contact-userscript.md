# Airbnb — complete the guest's phone and language from the host's reservation page

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/airbnb-contact-userscript` → `master` |
| **Plugin id** | `airbnb-intake` (extended) — the carrier moves into the SDK, shared with `booking-intake` |
| **Created** | 2026-12-22 |
| **Author** | Adrien |
| **Related PR** | — |
| **Decision page** | [docs/specs/2026-12-22-airbnb-contact-userscript.html](../../docs/specs/2026-12-22-airbnb-contact-userscript.html) |

---

## 1. Context

An Airbnb stay reaches GuestFlow through two sources, and neither carries the guest's contact:

- the **iCal feed** — `DESCRIPTION: Reservation URL: …/details/<code>\nPhone Number (Last 4 Digits): ####`,
  measured on the production feed on 2026-12-22: four digits, nothing else;
- the **booking e-mail** (`specs/platforms/airbnb-mail-intake.md`) — name, party, code, dates, money and the
  guest's message; no phone, e-mail, language or address (§1 and §8 of that spec).

On 2026-12-22 every fiche the mail intake filled in production had no e-mail, no phone, no city, and the
default e-mail language `fr` — except 22326, whose phone was typed by hand.

**What Airbnb's host pages show — measured on 2026-12-22**, logged in as the operator, on two confirmed
reservations (HMN2HQHJAQ / fiche 22326 and a second one); names, dates and party below replaced by fictitious ones:

- `airbnb.fr/hosting/reservations/details/<code>` redirects to `airbnb.fr/hosting/stay/<code>` (sometimes with
  `?tab=upcoming`). It is a single-page app: the left column lists the upcoming stays, the right one the stay
  opened. Its text (`document.body.innerText`), condensed:

  ```
  Groupe de 6 réservé par Lucas
  12–15 mars · 3 nuits
  …
  Qui participe ?
  Lucas Delmas
  Claire
  Lieu de résidence : Rennes, France
  +5
  4 adultes, 2 enfants
  …
  Code de confirmation
  HMN2HQHJAQ
  ```

  The « Qui participe ? » dialog says who is who: `Lucas Delmas` · `Responsable de la réservation`, then
  `Claire` · `Voyageur · Lieu de résidence : Rennes, France`. The residence is the one each member wrote on
  their profile; here only a co-traveller had written one.
- **The phone** is in the « Gérer la réservation » dialog only — it appears once that button is clicked:

  ```
  Gérer la réservation
  Afficher sur le calendrier
  Numéro de téléphone : Lucas
  ‪+33 6 12 34 56 78‬
  Modifier la réservation
  …
  ```

  The number is wrapped in the bidi marks U+202A … U+202C. Same layout on both reservations.
- **No e-mail anywhere**: not on the stay page, not in either dialog, not on the guest's profile
  (`/users/show/<id>`: « Identité vérifiée », trips, reviews, years on Airbnb — no language, no residence when
  the guest wrote none), not in the message thread (`/hosting/messages/<id>`). Airbnb relays every exchange
  through its own messaging; no address — real or relay — is handed to the host. Booking's page carries a
  relay e-mail, Airbnb's does not.

Booking already solves the same problem with a userscript in the operator's browser
(`specs/platforms/booking-extranet-intake.md` §3.1): the script posts the page text, GuestFlow parses it.

## 2. Goal

When the operator opens an Airbnb reservation in their browser, GuestFlow completes the guest's phone, e-mail
language and city on the fiche, without typing. The e-mail stays out of reach: Airbnb never gives it (§1).

## 3. Functional rules

### 3.1 The carrier — the Booking userscript, made generic

1. **Everything ships in the plugin `airbnb-intake`**; inactive plugin → every route answers 404, the script
   gets `401`/`404` and toasts it.
2. The secret, the userscript download, the public route and its guards (constant-time secret, `401` without
   detail, 30 requests/min counted before the secret, body ≤ 128 kB, raw text never stored nor logged) are
   **Booking's rules 2, 4, 7, 25 and 26**, moved into one SDK base used by both plugins (§4.1). Each plugin
   keeps its own secret (`airbnb-intake` setting `key`), its own script and its own public path
   `/public/airbnb-intake/page`, header `X-Airbnb-Intake-Key`. **Booking's generated script is byte-identical
   before and after the move**: no Booking operator reinstalls anything.
3. The Airbnb script (`airbnb-intake.user.js`, `@version 1`) matches the whole host area
   `https://www.airbnb.fr/hosting/*`: a userscript manager injects only on a full load, and Airbnb moves from
   « Aujourd'hui », the reservations list or a message thread to a stay without reloading (review 2026-12-22). It
   acts only on a stay address (rule 4). The page is a single-page app: the script watches the URL (`popstate` and the address polled every 500 ms, the sandbox of a userscript
   manager not always seeing the page's own `history` calls), not only the load.
4. For a URL carrying a confirmation code (`/hosting/stay/<CODE>` or `/details/<CODE>`, `[A-Z0-9]{10}`), once
   the text shows « Code de confirmation » followed by that code (≤ 10 s), the script:
   - clicks the button whose text is exactly « Gérer la réservation », waits for « Numéro de téléphone »
     in the dialog (≤ 3 s), reads the dialog's `innerText`, then closes it (Escape);
   - reads `document.body.innerText`;
   - sends `{ v: 1, code, text, manageText }` (`manageText` empty when the dialog did not open or held no
     number);
   - gives up silently when the address no longer carries that code before the click or before the send (the
     operator moved to another stay; that stay's own run reads it);
   - remembers, in `sessionStorage`, a code answered `applied` or `same`: returning to that stay in the same
     tab session opens no dialog and sends nothing. A refusal is not remembered, so a reload retries.
     Normalises the bidi marks of rule 7 before looking for the code.
5. The script parses nothing (Booking rule 5): a wording change at Airbnb is fixed by a GuestFlow release.
6. It shows the answer as a toast, bottom-right, 8 s, errors kept until clicked (Booking rule 6) — copy in §6.

### 3.2 Parsing (server, pure, unit-tested)

7. Spaces U+00A0, U+202F, U+200B and the bidi marks U+202A–U+202E, U+2066–U+2069 are normalised before
   reading.
8. Read, by label then next non-empty line:
   - **code** — after « Code de confirmation »;
   - **booker** — the first name line after « Qui participe ? »; its first word is the booker's first name;
   - **residence** — a line « Lieu de résidence : <ville>, <pays> » and whose it is: the booker's when it
     directly follows the booker's line, a co-traveller's when it follows another name;
   - **phone** — in `manageText`, the line after « Numéro de téléphone : <Prénom> »: `+` then 8 to 15 digits
     once spaces are removed (`+33612345678`).
9. **Consistency gate** — refused, nothing written, the error names the check:
   - the code on the page = the code of the URL (« Code de la page ≠ code de l'adresse »);
   - the first name of « Numéro de téléphone : <Prénom> » = the booker's first name (« Téléphone d'un autre
     voyageur ? »);
   - a phone line exists but does not read as a number → « Numéro illisible ».
   No phone dialog (`manageText` empty) is not an error: the language and city may still apply (rule 15).
10. **E-mail language from the residence country** (Booking rule 11, same output `fr` / `en`):
    France, Belgique, Suisse, Luxembourg, Monaco → `fr`; any other country → `en`.
    The booker's residence first; when the booker wrote none, a co-traveller's (a group shares its language).
    No residence at all → the language is not touched.
11. **City** = the part before the last comma of the booker's residence (« Rennes »). A co-traveller's
    residence never gives the city.

### 3.3 Matching and writing

12. The fiche is the Airbnb reservation whose booking number = the code (the number the mail intake wrote,
    `airbnb-mail-intake` rule 12). None → « Aucune fiche avec le code HMN2HQHJAQ — mail Airbnb pas encore
    lu ? », nothing written.
13. Only the **client** is written, through `ctx.core.clients.update` — never the reservation, so a started
    stay is accepted (a phone is most useful during the stay).
14. **Never a shared client** (Booking rule 27): the fiche's client used by another reservation (the iCal
    placeholder is shared by every stay of its feed), or none → « Client partagé : téléphone à saisir à la main », nothing written.
15. **Phone empty on the client** → phone, plus language (rule 10) and city (rule 11) where each is found and
    the client's city is empty. Answer `applied`. Without a phone on the page (dialog not opened), the language
    and city alone are written and the answer says « téléphone non trouvé sur la page »; nothing to write → refused
    with that message. A client that already has a phone is never written by such a page.
16. **Phone already the same** → `same`, nothing written (« GuestFlow : déjà à jour »). A language the client
    already has is never written again.
17. **Phone different** → nothing written; « Téléphone différent sur la fiche : rien n'a été écrit ».
18. Every page answered (`applied`, `same` or a refusal of rules 9–17) is logged in `airbnb_intakes` on the row
    of that code (§5): when the contact was read and what came of it. A malformed request (400) or a core
    refusal of the client (500) leaves no row. The phone itself lives on the client only.
19. Nothing sends a message to the guest.

### 3.4 What the fiche says

20. The mail banner's applied line (`airbnb-mail-intake` rule 14) stops saying « Téléphone et e-mail à
    reprendre sur Airbnb. » It says « Téléphone : ouvrir la réservation sur Airbnb. » while the client has no
    phone, and nothing once it has one. Its « Voir sur Airbnb » link already opens the page the script runs
    on.
21. The plugin's settings card gets the same script block as Booking's: « Créer le secret », then
    « Installer le script » / « Régénérer le secret » (shared component, §4.3).

**Edge cases:**
- The operator opens the stay page of a cancelled reservation → no « Gérer la réservation » phone, the
  language/city rule still applies if the fiche exists; a cancelled fiche is still written (client only).
- Airbnb shows the page in English (`airbnb.com`, account language) → labels not found → « Page non
  reconnue : la réservation doit s'afficher en français ». Out of scope to parse English (§8).
- The phone dialog never opens (Airbnb A/B test, slow network) → `manageText` empty → only language/city;
  toast « Téléphone non trouvé sur la page ».
- Two tabs on the same code → the second answer is `same`.

---

## 4. Architecture

### 4.1 Server — SDK (generic, `server/src/plugins/sdk/`)

- `server/src/plugins/sdk/pageIntake.js` *(new)* — the carrier base moved out of `booking-intake`: `secretHandlers`
  (create/regenerate), `publicRouter({ secret, header, accept, handlePage })` (rate limit, constant-time
  compare, size limit, no body logging; `accept(body)` returns the page or `null` → 400), `secretRouter` (script
  download, `/secret`, `/secret/regenerate`) and `secretRoutes(pluginId)`; one export used by both plugins.
- `server/src/plugins/sdk/index.js` — exposes it as `sdk.pageIntake` (SDK minor).

### 4.2 Server — plugins

- `server/src/plugins/booking-intake/routes.js`, `server/src/plugins/booking-intake/index.js` — use
  `sdk.pageIntake`; behaviour and generated script unchanged.
- `server/src/plugins/airbnb-intake/userscript.js` *(new)* — builds the Airbnb script (rules 3–6).
- `server/src/plugins/airbnb-intake/pageParser.js` *(new)* — pure parser and consistency gate (rules 7–11).
- `server/src/plugins/airbnb-intake/contactService.js` *(new)* — matching and the client write (rules 12–19).
- `server/src/plugins/airbnb-intake/index.js` — setting `key`, secret routes, userscript download, public
  mount `/public/airbnb-intake`.
- `server/src/plugins/airbnb-intake/intakesModel.js` — the two columns of §5 and their migration.

### 4.3 Client

- `client/src/plugins/sdk/UserscriptSettings.jsx` *(new)* — the secret / install / regenerate block taken out
  of `client/src/plugins/booking-intake/SettingsSection.jsx`, exported by the SDK; props
  `{ intro, scriptUrl, initialKeySet, api: { createSecret, regenerateSecret }, confirm }` — everything the plugin
  owns is handed in, so the block imports no SDK module.
- `client/src/plugins/booking-intake/SettingsSection.jsx` — uses it, same screen.
- `client/src/plugins/airbnb-intake/SettingsSection.jsx` — adds it under the mailbox settings.
- `client/src/plugins/airbnb-intake/IntakeBanner.jsx` — applied line of rule 20 (the API returns
  `clientHasPhone`).
- `client/src/services/pluginsApi.js` — `createAirbnbIntakeSecret`, `regenerateAirbnbIntakeSecret`.

### 4.4 API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/api/airbnb-intake/secret` | admin | create the secret (once) |
| `POST` | `/api/airbnb-intake/secret/regenerate` | admin | rotate it |
| `GET` | `/api/airbnb-intake/userscript.user.js` | admin | the script, secret embedded |
| `POST` | `/public/airbnb-intake/page` | `X-Airbnb-Intake-Key` | `{ v, code, text, manageText }` → `{ status: applied \| same \| refused, message, reservationId? }` |
| `GET` | `/api/airbnb-intake/reservation/:reservationId` | session | existing; adds `clientHasPhone` |

Version fragments (`versions.d/`): `airbnb-intake` minor, `booking-intake` patch, `sdk` minor.

## 5. Data model

`airbnb_intakes` (plugin table) gains, by plugin migration, nullable:

- `contactReadAt TEXT` — last time the page was read for this code;
- `contactOutcome TEXT` — `applied`, `same` or the refusal's typed code.

No core schema change; the phone, language and city go to the existing `clients` columns.

## 6. UI / UX

See the decision page for the interactive flow. Toasts (short, impersonal):

- « GuestFlow : téléphone ajouté à la fiche 22326 ✓ » (+ « langue : anglais », « ville : Rennes » when written)
- « GuestFlow : déjà à jour »
- « Téléphone différent sur la fiche : rien n'a été écrit »
- « Aucune fiche avec le code HMN2HQHJAQ — mail Airbnb pas encore lu ? »
- « Client partagé : téléphone à saisir à la main »
- « Téléphone non trouvé sur la page »
- « Page non reconnue : la réservation doit s'afficher en français »
- « GuestFlow : script obsolète, le réinstaller depuis GuestFlow »

Fiche banner: rule 20. Settings card: rule 21, identical to Booking's.

**Mobile.** The script is a desktop-browser tool (Airbnb's host site on a laptop). The banner line and the
settings block follow the existing mobile layout (buttons full-width on `xs`).

## 7. Test plan

Server (`node --test`, one file per subject):
- `server/src/plugins/airbnb-intake/tests/page-parser.unit.test.js` — fictitious fixture of both measured
  pages: code, booker, residence ownership, phone with bidi marks, every refusal of rule 9, language table of
  rule 10, English page.
- `server/src/plugins/airbnb-intake/tests/contact-service.unit.test.js` — rules 12–17: no fiche, shared
  client, empty / same / different phone, started stay accepted, city kept when already set, a language the client
  already has not written again.
- `server/src/plugins/airbnb-intake/tests/public-route.unit.test.js` — 401, 404 inactive, rate limit, body
  never logged.
- `server/src/plugins/booking-intake/tests/userscript-unchanged.unit.test.js` — the generated Booking script
  equals the one before the move (snapshot).
- `server/src/plugins/airbnb-intake/tests/userscript.unit.test.js` — `@match`, endpoint, header, secret
  embedded and escaped; a run that gives up on another stay, an answered stay not read again, bidi marks.
- `server/src/plugins/airbnb-intake/tests/client-has-phone.unit.test.js` — the banner's JSON carries
  `clientHasPhone` both ways (rule 20).

Client (Vitest): `client/src/plugins/sdk/__tests__/UserscriptSettings.test.jsx` (3) — states;
`client/src/plugins/airbnb-intake/__tests__/IntakeBanner.contact-line.test.jsx` (2) — line with / without phone.

Counts: server 10 + 15 + 7 + 5 + 2 + 1 new tests; client 5. Booking's `public-route` test now reads the SDK file for the
constant-time check, and its two settings tests mock the shared block.

Manual (operator, real Airbnb page): install the script, open 22326 from « Aujourd'hui » (no reload) → phone
already the same → « GuestFlow : déjà à jour »; open a fiche without phone → phone, language, city written; check the fiche on a phone (`xs`).

## 8. Out of scope

- **The guest's e-mail**: Airbnb gives none to the host (§1, measured). GuestFlow's automatic e-mails still
  do not reach Airbnb guests.
- Parsing the page in English or on another Airbnb domain.
- Reading the message thread or the guest's profile.
- The reservation itself (party, money): the mail intake owns it.
- Back-filling the past Airbnb fiches: the operator opens them if wanted.

## 9. Open questions

None.

**Resolved (2026-12-22, operator, decision page):**
- ~~D1 trigger~~ → automatic at page open (rule 4), as Booking.
- ~~D2 language~~ → the booker's residence, else a co-traveller's (rule 10).
- ~~D3 city~~ → the booker's, only when the client has none (rule 11).
- ~~D4 different phone~~ → nothing written, the toast says so (rule 17).
- ~~D5 without e-mail~~ → nothing in this spec; reaching Airbnb guests is studied apart.
