# Outside booking — always a client record, with an e-mail

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-hourly-resources`: rules 1-11, 11a, 11b, 12-14, 14b, 15, 15a, 20-25 |
| **Branch** | `feature/outside-booking-client-record` |
| **Created** | 2026-12-10 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Plugins** | `hourly-resources` (owner), core `clients` (read/create through the SDK) |
| **Builds on** | [`outside-booking-fiche-page.md`](https://github.com/adn-dev-adrien/guestflow-plugin-hourly-resources/blob/main/specs/resources/outside-booking-fiche-page.md) (the fiche, its client card), [`resource-booking-client-picker.md`](resource-booking-client-picker.md) (the search), [`../clients.md`](../clients/clients.md) (clients rule 13: nothing written before the booking) |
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

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| SDK | `server/src/plugins/sdk/coreServices.js` | T | Rule 12: `clients.findOrCreate(payload, { reuseByEmail, fillEmpty: true, rename, source })` completes empty fields of a reused record, replaces its name when `rename` and another is typed (SDK 2.72.0) |
| `server/src/domains/clients/models/` | `server/src/domains/clients/models/clientsModel.js` | T | `fillEmpty(id, fields)` — writes only the columns that are empty |
| `server/src/domains/clients/utils/` | `server/src/domains/clients/utils/clientValidation.js` | — | Unchanged (e-mail format) |
| `server/src/domains/clients/utils/` | `server/src/domains/clients/utils/clientAudit.js` | C | Rule 17: the rows `{ field, label, kind, fromText, toText }` between two states of a client, and the `source` labels |
| `server/src/database.js` | `server/src/database.js` | T | Rule 17: `client_history` table (idempotent `CREATE TABLE IF NOT EXISTS`) |
| `server/src/domains/clients/models/` | `server/src/domains/clients/models/clientsModel.js` (bis) | T | Rule 17: insert / update / fillEmpty / merge write their history entry in the same transaction; `historyOf(id)` |
| `server/src/domains/clients/routes/` + `server/src/domains/clients/controllers/` | `server/src/domains/clients/routes/clients.js`, `server/src/domains/clients/controllers/clientsController.js` | T | Rule 18: `GET /api/clients/:id/history`; the dialog's PUT passes the acting user for `source` |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/fiche/` | `client/src/components/fiche/ClientDialog.jsx` | T | New prop `emailRequired` (label « Email * », helper, submit disabled); in edit mode, the history card at the bottom (rule 18) |
| `client/src/components/` | `client/src/components/HistoryPanel.jsx` (moved from `client/src/components/fiche/`) | T | Rule 19: generic — `title`, `emptyText`, `variant`, entry `title` / `source`; reservation and session fiches keep their look |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Import path of `HistoryPanel` only |
| `client/src/components/` | `client/src/components/ClientFormFields.jsx` | T | `emailRequired` → required label + helper |
| `client/src/services/reservationsApi.js` | `client/src/services/reservationsApi.js` | T | `issueResourceBookingInvoice` without `billing` |

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| POST | `/api/resource-bookings` | `{ …, clientId }` (outside) | `201` / `400 CLIENT_REQUIRED` / `400 CLIENT_EMAIL_REQUIRED` | `clientName`, `clientPhone` no longer accepted |
| PUT | `/api/resource-bookings/:id` | same | same | |
| GET | `/api/clients/:id/history` | — | `{ entries: [{ id, eventType, title, source, createdAt, changes }] }` newest first | rule 18 |
| POST | `/api/resource-bookings/:id/invoice` | `{}` | unchanged | `billing` removed |
| public | `bookOutside` (site, « Mon bain », vouchers) | `customer: { firstName?, lastName?, name?, email, phone?, language? }` | `400 EMAIL_REQUIRED` when missing | e-mail was already sent by every channel; now required |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

- **SDK** (`server/src/tests/clients-find-or-create-fill-empty.unit.test.js`): `fillEmpty`.
- **Client history** (`server/src/tests/client-history.unit.test.js`): each writer leaves one entry with its source; no-op write → no entry; rows built by `clientAudit`; endpoint newest first.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.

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
