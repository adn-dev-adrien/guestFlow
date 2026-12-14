# Outside booking — always a client record, with an e-mail

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/outside-booking-client-record` |
| **Created** | 2026-12-10 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Plugins** | `hourly-resources` (owner), core `clients` (read/create through the SDK) |
| **Builds on** | [`outside-booking-fiche-page.md`](outside-booking-fiche-page.md) (the fiche, its client card), [`resource-booking-client-picker.md`](resource-booking-client-picker.md) (the search), [`../clients.md`](../clients/clients.md) (clients rule 13: nothing written before the booking) |
| **Summary for decision** | [`docs/specs/2026-12-10-outside-booking-client-record.html`](../../docs/specs/2026-12-10-outside-booking-client-record.html) (interactive, desktop and 390 px) |

---

## 1. Context

Request of 2026-12-10: « Pour les réservations extérieures de bain nordique nous n'avons pas les mêmes
informations pour le client. Notamment il manque l'adresse mail alors qu'il faut qu'elle soit
obligatoire. Et j'aimerais avoir la même fiche client que pour un logement même si certains champs ne
sont pas remplis. »

Today an outside booking (no stay, `reservationId IS NULL`) may carry **no client record**: a
« visitor » made of two loose columns, `resource_bookings.clientName` and `clientPhone`.

- **Fiche** — « Modifier le client » on a visitor opens a two-field dialog (*Nom du client*,
  *Téléphone*) instead of the client dialog every stay uses
  ([`ResourceBookingForm.jsx`](../../client/src/plugins/hourly-resources/ResourceBookingForm.jsx),
  `visitorDialog`).
- **Site, « Mon bain », vouchers** — `bookOutside`
  ([`outsideOffer.js`](../../server/src/plugins/hourly-resources/outsideOffer.js)) writes only the
  name and the phone on the booking. The e-mail the guest typed goes to the sale (`customerEmail`), the
  sale falls on the « Passage » client unless that e-mail matches exactly one client, and the fiche
  never shows it.
- **Downstream** — every reader of an outside booking carries a second branch for the visitor: the
  arrival SAS asks for an e-mail and a « register as client » box (`visitModel.customerOf`), the
  invoice asks for a typed billing address (`BillingAddressFields`), the payment link asks for an
  address, labels fall back to `clientName`.

A stay's client is always a record (`ClientDialog`: first name, last name, e-mail, phone, address,
language), with an e-mail that is optional because platforms do not always give one. An outside
session has no platform in between: GuestFlow is the only one who can write to the guest (payment
link, invoice, « Mon bain »), so the address is needed.

## 2. Goal

An outside session is booked for a client record, exactly as a stay is — same card, same dialog,
same badges — and that client has an e-mail. The visitor disappears from every channel and from the
data already stored.

## 3. Functional rules

### 3.1 One client record per outside booking

1. **Every outside booking points to a client** (`clientId` not null when `reservationId` is null).
   Creating or updating an outside booking without one is refused: `400 CLIENT_REQUIRED`
   « Choisissez ou créez le client de la séance. ». A session inside a stay is not concerned (its
   client is the stay's).
2. **The visitor is gone.** `clientName` / `clientPhone` are no longer written by any path; the
   payloads that carried them (`PUT/POST /api/resource-bookings`) stop accepting them. The columns stay
   in the table (no destructive migration) and are no longer read once rule 14 has run. The booking readers (`bookingsModel.enrichBooking`) drop them from every payload, and the planning card shows no visitor phone.
3. **The client of an outside booking has an e-mail.** A save that leaves the booking's client
   without a valid e-mail is refused: `400 CLIENT_EMAIL_REQUIRED` « Ajoutez l'e-mail du client : il est
   obligatoire pour une séance hors séjour. » with `field: 'client.email'`. It applies to a session dated today or later; a session dated before
   today (Europe/Paris) may still be saved without one, so an old visit can be corrected without
   finding the address _(Arbitrage A, decided 2026-12-10)_. The rule is the server's; the fiche only says it earlier (rule 7). **Where it applies** _(decided 2026-12-10: arrival and planning moves are not refused)_: on a creation, on a change of client, and on the session fiche's own save (`PUT` carrying the `clientId`, `update(…, { ficheSave: true })`); the arrival SAS (offered time), a planning move and any other update of a session whose client has no e-mail pass.
4. **A stay's client is unchanged.** The e-mail stays optional on a reservation, a devis and the
   Clients page; only the outside session demands it.

### 3.2 The fiche — the client card of a stay

5. **Same card, same actions.** The « Client » card of an outside session is the stay's
   `ClientSectionCard` with the stay's handlers: name chip that opens the client dialog, « Changer le
   client » (the ordered picker of `resource-booking-client-picker.md`), « Nouveau client ». The
   two-field visitor dialog is removed.
6. **Same badges.** `LanguageBadge` (the language every e-mail leaves in), `OriginBadge` (« Site
   internet », « Mon bain », « Bon cadeau », none when typed on the fiche), plus « Hors séjour ».
   The phone shown beside the badges today is removed: the card is the stay's, the phone stays in the
   client dialog _(Arbitrage B, decided 2026-12-10)_. The terms footer is unchanged.
7. **The client dialog asks for the e-mail.** Opened from an outside session, `ClientDialog` (shared
   with the stay) takes `emailRequired`: the field reads « Email * », its helper « Obligatoire pour une
   séance hors séjour », and « Enregistrer » stays disabled while it is empty or invalid. Opened from a
   stay or the Clients page, nothing changes.
8. **A client picked without an e-mail.** Picking a record that has no e-mail (a past platform guest)
   is allowed — he is the right person — but the card shows a warning badge « E-mail manquant » and the
   client dialog opens at once on the e-mail field (`autoFocusEmail`). The page's Save stays enabled;
   if pressed, the server's refusal of rule 3 is shown on the card, as every save refusal of the fiche.
9. **A client made on the fiche waits for the save** (clients rule 13, unchanged): « Nouveau
   client » on a new session keeps the draft, written with the booking; on an existing session it is
   created at once.
10. **The page title and the planning** read the client's « Prénom Nom ». No fallback to a typed
    name is left.

### 3.3 Site, « Mon bain », vouchers

11. **The booking's client is found or made from what the guest typed.** `bookOutside` resolves the
    customer through the core `clients.findOrCreate` (SDK) inside its transaction: an existing client
    with the same e-mail (case-insensitive) is reused; otherwise a client is created with the first
    name / last name typed (a single `name` is split on the first space, as the fiche does), the e-mail,
    the phone, and the channel's language as `emailLanguage`. An e-mail missing or invalid is refused
    (`400 EMAIL_REQUIRED` / `EMAIL_INVALID`) before anything is written.
11a. **One e-mail check for every front door.** `bookOutside`, the site's session service and the voucher use judge the address with the check `clients.findOrCreate` uses (`utils/emailAddress`, exposed to plugins as the core module `emailAddress`): `a,b@x.fr` is `EMAIL_INVALID` up front, never a paid order without a session. An `INVALID_CLIENT` thrown by `findOrCreate` inside the transaction is answered as the same `EMAIL_INVALID`, the transaction rolled back.
11b. **A voucher use carries who typed it.** The use stores the first and last name as typed apart (`gift_voucher_uses.firstName` / `lastName`) and its language; `bookOutside` receives them like the site flow does. A use with no name at all is booked under the fallback « Bénéficiaire du bon cadeau » (`customer.nameIsFallback`): it names a new record, and **never renames** a client already known.
12. **A reused client takes the name typed and is completed.** Empty fields of the existing record
    (the phone) are filled from the booking; the language is set only when the record is created (a record
    always has one, `fr` by default, so a reused record's language is never replaced); no other field is
    overwritten, except the name: when both a first and a last name are typed and they differ from the
    record's (compared case- and accent-insensitively), the record takes the ones typed — a single typed word
    (the first name only, rule 23) never renames _(Arbitrage C, decided 2026-12-10)_. The former name is never lost:
    it is an `online` entry of the client's history (rule 17), « Prénom / Nom : <ancien> → <nouveau> ».
13. **The sale belongs to that client.** The sale `bookOutside` opens is made with `clientId`, so it
    no longer falls on « Passage » and its invoice carries the client's address.

### 3.4 The data already stored

14. **A one-time migration gives every outside visitor a client.** Idempotent, in the plugin's
    `migrations.js`, inside one transaction. For each booking with `reservationId IS NULL AND clientId
    IS NULL`:
    - the client of its sale (`saleRef = 'standalone:<id>'`), when it is a real client (not « Passage »), is linked first — a sale on a client already says who the guest is, even when two clients share an e-mail;
    - otherwise e-mail = the `customerEmail` of that sale when there is one;
    - an existing, non-« Passage » client with that e-mail (exactly one) → linked;
    - otherwise a client is created: name split as rule 11 (an empty name gives the last name
      « Client séance n° <id> »), `clientPhone`, the e-mail when known;
    - the booking's sale, when it is still on « Passage » and **not invoiced**, moves to that client;
      an issued invoice is never touched (accounting);
    - a history line on the sale: « Fiche client créée à partir de la séance (ancien client sans
      fiche) ».
    Two visitor bookings with the same e-mail end on the same client. Two with the same name and no
    e-mail end on two clients (no guess on a name: homonyms).
14b. **A visitor without e-mail is matched by phone.** When the sale gives no e-mail, an existing
    non-« Passage » client whose phone (digits, `+33` read as `0`) and last name both equal the
    visitor's — exactly one — is linked instead of creating a second record. A name alone never links.
15. _(Production one-off, not a feature: not built here — done by hand after installation.)_ **One known duplicate is merged after installation** _(Adrien, 2026-12-10)_. Charlotte K. holds a
    devis in progress and a bath session: if, once rule 14 has run, she has two client records, they are
    merged into the **devis's record**. Every booking, reservation, sale and document of the other
    record moves to it; a field filled on both keeps the devis record's value; a field empty on the devis
    record takes the other's; the other record is then deleted. A one-off operation on production,
    checked before and after, not a feature (§8: no generic merge).
    > **Sans test** — a one-off operation on production, done by hand and checked before and after (§8: no generic merge).

15a. **What the migration cannot know stays visible.** A migrated client without an e-mail shows
    « E-mail manquant » on its next fiche (rule 8); rule 3 applies to its next save (Arbitrage A).
    > **Sans test** — covered by rule 8's card test (« E-mail manquant ») and rule 3's server refusal, both cited above.



### 3.5 The client record's history

17. **Every change to a client record is traced** _(Arbitrage D, decided 2026-12-10)_. A new core table
    `client_history` keeps one entry per write: creation, an edit through the client dialog (Clients
    page, reservation, devis, session), a completion or a rename by an online booking (rules 11-12), the
    migration (rule 14), a merge (rule 15). An entry holds `eventType` (`create`, `update`, `online`,
    `migration`, `merge`), its origin as a ready-to-print `source` (« À la main · <utilisateur> »,
    « Réservation en ligne · <ressource> · <canal> », « Migration des séances sans fiche », « Fusion avec
    la fiche n° <id> »), the time, and its rows `{ field, label, kind, fromText, toText }` built by the
    server (`utils/clientAudit.js`), in the shape the reservation's history already uses. A write that
    changes nothing writes no entry. Every writer goes through `clientsModel` (insert / update / fillEmpty
    / merge), which writes the entry in the same transaction: no change without its line.
17a. **Every writer of `clients` is covered, with its real origin.** Through `clientsModel` (or, for the two passes that cannot load it, `utils/clientHistory.record`, the one writer of `client_history`): the clients page and the dialogs (« À la main · <utilisateur> »), a client made with a stay or a devis (`draftClient`, same origin), « enregistrer comme client » (« Enregistré depuis une vente »), the address typed when an e-mail is sent (`setEmailIfEmpty`, « Adresse saisie à l'envoi d'un e-mail »), the website's request (« Demande de réservation sur le site »), the iCal import and its startup placeholder pass (« Calendrier iCal »), a platform intake through the SDK (`findOrCreate` / `updateClient` take `source`; default « Saisie depuis une plateforme », the intake's own label when it has one), the online booking and the migration (rules 12, 14). Origins that are not a type of their own are `{ type: 'label', label }`. **Not traced, on purpose:** the shared « Passage » client (system record, no personal data), the rows written inside a transaction that is always rolled back (`guest-app/demoPricing.js`, `emailDraftPreview.js`: demo data, never stored), and `clientPhoneMigration` (a one-off format pass on phones run at boot since 2026).
17b. **A purge takes the history with the client.** `requestPurge` (website requests nobody acted on, 30 days) deletes the history rows of the client it deletes: they name him. A client that stays keeps his. (Other client deletions keep the history: the trace of a merge must survive.)
17c. **Every deletion takes the history with the client** _(2026-12-10)_. The history names the person
    (name, e-mail, phone in its rows), so it never outlives the record: a trigger on `clients` deletes the
    client's `client_history` rows whatever path deletes him (Clients page, purge, iCal placeholders,
    property removal). A merge copies the history of the record it removes onto the one it keeps first.
18. **Viewable from everywhere, at the bottom of « Modifier le client »** _(Arbitrage E, decided
    2026-12-10)_. The client dialog, in edit mode only, ends with the history card, folded; « Voir
    l'historique » fetches `GET /api/clients/:id/history` and shows the entries newest first. The same
    dialog is opened from the Clients page, a reservation, a devis and a session, so the history is
    reachable from all of them. The creation dialog has none.
19. **One history component for every record** _(Adrien, 2026-12-10: « reprendre la partie historique
    de la fiche résa logement afin d'en faire un composant générique et commun »)_. The reservation
    fiche's `HistoryPanel` becomes the generic `components/HistoryPanel.jsx`, used unchanged in look by
    the reservation fiche, the session fiche and the client dialog. What differed becomes props or server
    data: `title` (default « Historique des modifications »), `emptyText`, per entry an optional
    server-built `title` (falls back to today's event-type table) and `source` line, and a `variant`
    `card` (fiche) / `inline` (inside a dialog: no outer card). Pure renderer, no client computation.

### 3.6 Readers without a visitor branch

20. **One path downstream.** With rules 1 and 14, the visitor branches are removed, not kept as
    fallbacks: the arrival SAS's typed e-mail / « enregistrer comme client »
    (`visitModel.customerOf` → the booking's client only), the typed billing address of the invoice
    (`BillingAddressFields`, `issueResourceBookingInvoice({ billing })` → the client's address, as a
    stay), the e-mail field of the payment link (→ the client's e-mail), and the `clientName` fallbacks
    of the labels (`calendarItemsModel`, `planningCardsModel`, `newBookings`, `sessionAccess`,
    `invoiceMail`, `ficheModel`, `bookingsModel`).
21. **A client named by an outside session cannot be deleted** _(2026-12-10, loop 2 r4, hourly-resources-e1)_. `resource_bookings.clientId` is `ON DELETE SET NULL` and rule 1 refuses every later write of a session without a client, so the guarded delete of the Clients page (`clientsModel.deletionBlocker`, through `utils/deletionGuard.outsideSessionClientBlocker`) refuses a client any session outside a stay names, paid or not, on any date: « Ce client a une séance hors séjour : changez d’abord son client. ». The booking keeps its `clientId`. The other client cleanups already keep such clients (`noResourceBookingSql`).
22. **One e-mail check for the session** _(2026-12-10, loop 2 r4, hourly-resources-e2)_. « A valid e-mail » in rule 3 and in the migration of rule 14 is the core check of rule 11a (`emailAddress.isValidEmailAddress`, SDK 2.72.0): `a@b.c` is accepted everywhere, `a<b@x.fr` or an address with a comma refused everywhere; the plugin holds no pattern of its own.
23. **A single word is the first name** _(2026-12-10, loop 2 r4, hourly-resources-e5)_. `namesOf` (migration of rule 14, `bookOutside`) reads a one-word name as the first name, last name empty (rule 11's « single word is the last name » is amended): « Léa » → Léa / ''. The phone match of rule 14b compares the word with the candidate's last or first name. A client with no first name is greeted by its last name (`sessionAccess.sessionOf().firstName`, read by « Mon bain », the gate-key alert and the link mail), never by a stored placeholder: « Client séance n° <id> » or the gift voucher use's « Bénéficiaire du bon cadeau » (`clientNames.isPlaceholderName`, one list; _2026-12-10, round 4 pass 4, hourly-resources-e5 regression_). Rows already migrated are not rewritten.

24. **A bath invoice's e-mail greets nobody for a placeholder client** _(2026-12-10, loop 2 r4, misc-e0; reads rule 23)_. `invoiceMail.find` greeted by the first word of the client's full name when he had no first name, so « Bénéficiaire du bon cadeau » and « Client séance n° 12 » opened « Bonjour Bénéficiaire » / « Bonjour Client ». A name `clientNames.isPlaceholderName` recognises greets nobody, as in « Mon bain », the key alert and the link e-mail (`sessionAccess`). Test: `plugins/hourly-resources/tests/invoice-mail-placeholder-greeting.unit.test.js`.

25. **The purge of site requests never names `client_history`** _(2026-12-10, loop 2 r4, plugins-misc-e3; reads rule 17)_. The history of a purged client goes with him through the core trigger `client_history_goes_with_client`; `website-booking/requestPurge.js` no longer deletes from the table itself, which an older core (the plugin's SDK floor still admits it) does not have: the explicit `DELETE` aborted the daily job with « no such table: client_history », one request purged and the next ones a day later each time. `namedElsewhere` keeps leaving `client_history` out. Plugin 1.13.2, no floor change. Test: `plugins/website-booking/tests/request-purge-without-client-history.unit.test.js`.


## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin model | `server/src/plugins/hourly-resources/bookingsModel.js` | T | Rules 1-3: create/update require `clientId` + its e-mail for an outside booking; stop writing `clientName`/`clientPhone`; drop the fallbacks (rule 20) |
| plugin model | `server/src/plugins/hourly-resources/outsideOffer.js` | T | Rules 11-13: `findOrCreate` the client, book with `clientId`, sell with `clientId` |
| plugin model | `server/src/plugins/hourly-resources/visitModel.js` | T | Rule 20: `customerOf` = the booking's client; payment-link e-mail from the client |
| plugin model | `server/src/plugins/hourly-resources/invoicing.js` | T | Rule 20: billing from the client record only |
| plugin readers | `server/src/plugins/hourly-resources/ficheModel.js`, `server/src/plugins/hourly-resources/calendarItemsModel.js`, `server/src/plugins/hourly-resources/planningCardsModel.js`, `server/src/plugins/hourly-resources/newBookings.js`, `server/src/plugins/hourly-resources/sessionAccess.js`, `server/src/plugins/hourly-resources/invoiceMail.js`, `server/src/plugins/hourly-resources/dayEvents.js` | T | Rule 20: name, phone and e-mail from the client |
| plugin migration | `server/src/plugins/hourly-resources/migrations.js` | T | Rule 14: the one-time visitor → client migration |
| SDK | `server/src/plugins/sdk/coreServices.js` | T | Rule 12: `clients.findOrCreate(payload, { reuseByEmail, fillEmpty: true, rename, source })` completes empty fields of a reused record, replaces its name when `rename` and another is typed (SDK 2.72.0) |
| `server/src/domains/clients/models/` | `server/src/domains/clients/models/clientsModel.js` | T | `fillEmpty(id, fields)` — writes only the columns that are empty |
| `server/src/domains/clients/utils/` | `server/src/domains/clients/utils/clientValidation.js` | — | Unchanged (e-mail format) |
| `server/src/domains/clients/utils/` | `server/src/domains/clients/utils/clientAudit.js` | C | Rule 17: the rows `{ field, label, kind, fromText, toText }` between two states of a client, and the `source` labels |
| `server/src/database.js` | `server/src/database.js` | T | Rule 17: `client_history` table (idempotent `CREATE TABLE IF NOT EXISTS`) |
| `server/src/domains/clients/models/` | `server/src/domains/clients/models/clientsModel.js` (bis) | T | Rule 17: insert / update / fillEmpty / merge write their history entry in the same transaction; `historyOf(id)` |
| `server/src/domains/clients/routes/` + `server/src/domains/clients/controllers/` | `server/src/domains/clients/routes/clients.js`, `server/src/domains/clients/controllers/clientsController.js` | T | Rule 18: `GET /api/clients/:id/history`; the dialog's PUT passes the acting user for `source` |

The SDK minor bumps to 2.72.0 (`fillEmpty`, `rename`, `source` options); `hourly-resources` 1.35.0 declares the new floor. `website-booking` 1.13.1: its request purge no longer counts `client_history` as a document naming the client. `server/src/plugins/hourly-resources/clientNames.js` splits a typed `name` (a single word is the first name, rule 23).

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin | `client/src/plugins/hourly-resources/ResourceBookingForm.jsx` | T | `ClientCard`: visitor dialog removed; stay badges (language, origin); « E-mail manquant »; dialog with `emailRequired` |
| plugin | `client/src/plugins/hourly-resources/useResourceBookingForm.js` | T | Draft without `clientName`/`clientPhone`; refusal `CLIENT_EMAIL_REQUIRED` placed on the card |
| plugin | `client/src/plugins/hourly-resources/OutsideBookingPage.jsx` | T | Save payload with `clientId` only; title from the client |
| plugin | `client/src/plugins/hourly-resources/ResourceArrivalDialog.jsx` | T | No typed e-mail / register box (rule 20) |
| plugin | ~~`client/src/plugins/hourly-resources/BillingAddressFields.jsx`~~, `client/src/plugins/hourly-resources/BookingInvoiceBlock.jsx` | T / removed | Typed billing address removed; the invoice block reads the client's address |
| `client/src/components/fiche/` | `client/src/components/fiche/ClientDialog.jsx` | T | New prop `emailRequired` (label « Email * », helper, submit disabled); in edit mode, the history card at the bottom (rule 18) |
| `client/src/components/` | `client/src/components/HistoryPanel.jsx` (moved from `client/src/components/fiche/`) | T | Rule 19: generic — `title`, `emptyText`, `variant`, entry `title` / `source`; reservation and session fiches keep their look |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Import path of `HistoryPanel` only |
| `client/src/components/` | `client/src/components/ClientFormFields.jsx` | T | `emailRequired` → required label + helper |
| `client/src/services/reservationsApi.js` | `client/src/services/reservationsApi.js` | T | `issueResourceBookingInvoice` without `billing` |

**Components.** Consumed (existing generic): `ClientSectionCard`, `ClientDialog`, `ClientFormFields`,
`ClientPickerField`, `LanguageBadge`, `OriginBadge` (both now exported by the client SDK), `StatusBadge`. Created: `ClientHistorySection` (fetches and folds the history, used by `ClientDialog` and by the Clients page's own dialog, which does not use `ClientDialog`); `HistoryPanel` is promoted to a generic component (rule 19), still lazy-loaded through `ficheBundle`. `SalePaymentLink` gains `emailTypable` (false on a session: the e-mail is the client's). Removed: the visitor
`FormDialog` of `ClientCard`, `BillingAddressFields` if no other consumer remains.

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| POST | `/api/resource-bookings` | `{ …, clientId }` (outside) | `201` / `400 CLIENT_REQUIRED` / `400 CLIENT_EMAIL_REQUIRED` | `clientName`, `clientPhone` no longer accepted |
| PUT | `/api/resource-bookings/:id` | same | same | |
| GET | `/api/clients/:id/history` | — | `{ entries: [{ id, eventType, title, source, createdAt, changes }] }` newest first | rule 18 |
| POST | `/api/resource-bookings/:id/invoice` | `{}` | unchanged | `billing` removed |
| public | `bookOutside` (site, « Mon bain », vouchers) | `customer: { firstName?, lastName?, name?, email, phone?, language? }` | `400 EMAIL_REQUIRED` when missing | e-mail was already sent by every channel; now required |

## 5. Data model

New table `client_history (id, clientId, eventType, source, actor, changesJson, createdAt)`, index on `clientId`; trigger `client_history_goes_with_client` deletes a client's rows with him (rule 17c). Data change: rule 14 (new `clients` rows, `resource_bookings.clientId` filled,
`standalone_sales.clientId` moved for uninvoiced sales on « Passage »). `CHANGELOG` gets a `Migration`
fragment.

## 6. UI / UX

See the interactive summary. Desktop: the card is the stay's, word for word. Mobile (`xs`): same
card; the client dialog is full screen (existing `FormDialog` behaviour); the required e-mail and its
helper sit in the normal field order, no new row.

## 7. Test plan

- **Server** (`server/src/plugins/hourly-resources/tests/outside-booking-client-record.unit.test.js`):
  rules 1-3 refusals (no client, client without e-mail, invalid e-mail), stay session unaffected (4);
  `bookOutside` creates / reuses by e-mail case-insensitively / fills only empty fields / sells to the
  client (11-13); migration: sale e-mail reused, created client, name split and empty name, uninvoiced
  sale moved, invoiced sale untouched, idempotent second run, two bookings same e-mail → one client
  (14); rename + its history line in one transaction, same name ignoring case and accents → no line
  (12); past session saved without e-mail, today refused (3); phone + last name match, name alone never links (14b).
- **SDK** (`server/src/tests/clients-find-or-create-fill-empty.unit.test.js`): `fillEmpty`.
- **Client history** (`server/src/tests/client-history.unit.test.js`): each writer leaves one entry with its source; no-op write → no entry; rows built by `clientAudit`; endpoint newest first.
- **Vitest**: `HistoryPanel.generic.test.jsx` (title, empty text, entry title/source, inline variant), `ClientDialog.history.test.jsx` (edit mode only, folded, fetch on open); existing `HistoryPanel.test.jsx` and the reservation suites unchanged.
- **Client (Vitest)**: `OutsideBookingPage.client-record.test.jsx` (no visitor dialog, badges, « E-mail
  manquant », dialog opened on the e-mail, refusal shown on the card); `ClientDialog.email-required.test.jsx`.
- **E2E**: `e2e/specs/planning/outside-booking-fiche.spec.js` — new session: « Nouveau client »
  refuses without e-mail, accepts with it, saves.
- **Manual**: fiche at 390 / 900 / 1280 px; one site booking on the dev site; a migrated legacy
  booking.

## 8. Out of scope

- The e-mail of a stay's client (stays optional).
- Merging duplicate clients created before this change.
- Dropping the `clientName` / `clientPhone` columns (a later release, once no reader is left).

## 9. Open questions

Resolved 2026-12-10:

- **A** — A past session whose client has no e-mail may still be saved; today and later require it (rule 3).
- **B** — The phone beside the card's badges is removed, as on a stay (rule 6).
- **C** — The site reuses a client by e-mail with another name: the name typed replaces the record's; the
  former name stays in the client record's history (rules 12, 17).
- **D** — The client history traces every change, with its origin (rule 17).
- **E** — It is read at the bottom of « Modifier le client », from everywhere (rule 18).

## 10. Implementation progress

Implemented 2026-12-10 on `feature/outside-booking-client-record`.

- [x] Rules 1-4: `bookingsModel` (`clientRefusal`, judged after the slot and price checks), `clientName` / `clientPhone` / `billing` no longer written.
- [x] Rules 5-10 (rule 8: the dialog also opens at once on a pick; the card keys its fetched record by client id so a previous client's badges never linger): `ClientCard`, `ClientDialog` (`emailRequired`, `autoFocusEmail`), refusal shown on the card; fiche payload carries the client's `language` and `originLabel`.
- [x] Rules 11-13: `bookOutside` through `clients.findOrCreate`; 11a-11b: shared e-mail check (core module `emailAddress`), voucher use names and language.
- [x] Rules 14, 14b, 15a: migration `resource_bookings_client_record_v22` (`visitorsToClients`).
- [ ] Rule 15: production one-off, deliberately not built (a merge writer is not needed; `merge` is accepted as an event type).
- [x] Rules 17-19 (17a-17b: every writer traced, purge): `client_history`, `clientAudit`, `GET /api/clients/:id/history`, generic `HistoryPanel`, `ClientHistorySection`.
- [x] Rule 20: visit model, payment link, invoice, readers.

Deviations: (a) the Clients page has its own dialog (not `ClientDialog`), so it gets the history through `ClientHistorySection`; (b) the origin badge reads « Site internet », « Mon bain » or « Appli du séjour » from the session's order / accepted terms channel — a voucher session is « Mon bain », « Bon cadeau » is not told apart (the fiche names no instrument); (c) the migration also copies the typed billing address of a visitor into the created client's address (it would be lost otherwise); (d) `rename` replaces the name only when both a first and a last name are typed; (e) the SDK is 2.72.0 (2.71.0 was taken on master).

Tests: server `outside-booking-client-record` (22), `client-history` (9), `clients-find-or-create-fill-empty` (5); Vitest `HistoryPanel.generic` (6), `ClientDialog.history` (4), `ClientDialog.email-required` (3), `OutsideBookingPage.client-record` (8); E2E `outside-booking-fiche` (+1). Suites that built visitors (`booking-billing-address` removed) now give their bookings a client.
