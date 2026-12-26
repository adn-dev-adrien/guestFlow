# Clients — MVC refactor + single-phone simplification

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/clients` _(Claude-managed)_ |
| **Created** | 2026-05-28 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Bloc** | Bloc 1 — Clients & Resources (spec 1 of 2: Clients). See `docs/rapports/ROADMAP.md`. |

---

## 1. Context

`routes/clients.js` (275 LOC) holds all client logic inline: list/search, get, create, update, delete
(with force cascade), `delete-impact`, `cleanup-orphans`, normalization (`sentenceCase`) and phone
handling. There is no `clientsController` / `clientsModel` (recognized MVC debt). Validation already lives
in `utils/clientValidation.js`.

**Phones today** are stored two ways: a JSON column `clients.phoneNumbers TEXT '[]'` (a list, surfaced in
the UI as add/remove multiple numbers) **and** a scalar `clients.phone` (the "main" number, kept in sync
with the first list entry and used in search). In practice a client has a single number: of the current
10 clients, **0 have more than one**. A phone number carries no metadata of its own, so the multi-number
machinery (JSON + a would-be pivot table) is over-engineering. **Decision: collapse to a single `phone`
per client** (the existing `clients.phone` column); drop the `phoneNumbers` JSON column and the
multi-phone UI.

**Deletion** already cascades correctly via SQLite foreign keys (`foreign_keys = ON`):
`reservations.clientId` and `devis.clientId` are `ON DELETE CASCADE`; reservation/devis child tables
cascade from their parents. Deleting a client removes its reservations + devis + their children with no
orphans, so the code's explicit `DELETE FROM reservations WHERE clientId` is redundant. **Gaps:** the
`delete-impact` endpoint and the force-delete `409` only consider **reservations** — a client with **only
devis** is deleted silently and devis are never shown in the impact screen.

**Thin-frontend violations in `ClientsPage.js` (508 LOC):** it sorts the impacted reservations by
date-proximity ([L44-55](../client/src/pages/ClientsPage.js#L44-L55)) and computes nights
([L287](../client/src/pages/ClientsPage.js#L287)) client-side — display shaping that belongs server-side.

**Multi-phone consumers to simplify:** `ClientFormFields.js` (add/remove phones), `ClientsPage.js`,
`ReservationPage.js` (the inline "create client" dialog), and the devis PDF (`devis.js:984` parses
`client.phoneNumbers`).

## 2. Goal

Make the client domain a clean thin-route → controller → model stack, store a **single phone** per client,
and have the deletion impact (reservations **and** devis, ready-to-render) computed by the server — the
page only renders. The only user-visible change is the client form having one phone field instead of a
list.

## 3. Functional rules

1. **MVC.** `routes/clients.js` becomes thin (parse → controller → respond). Orchestration in
   `clientsController`, all DB access + shaping in `clientsModel`. Validation reuses `clientValidation`;
   normalization (`sentenceCase`, computed `address`) moves into the model/controller.
2. **Single phone.** A client has one `phone` (string, the existing column). The `phoneNumbers` JSON
   column is removed. The API exposes `phone` only — **no `phoneNumbers`** anymore.
3. **Create/Update** validate (reject bad email/phone with `400`), normalize text, write the row. `phone`
   is trimmed; blank is allowed (optional field).
4. **Search** matches name/email/address **and** `phone` (already a column — `phone LIKE`), ordered by
   `lastName, firstName`. (No join needed.)
5. **Delete impact (server-shaped).** `GET /clients/:id/delete-impact` returns the client plus **both**
   `reservations` and `devis` it will cascade-delete, each **already sorted** (most relevant first), each
   reservation carrying a computed `nights` and each devis its number/dates/total — so the page renders
   as-is. Counts included.
6. **Delete + force.** `DELETE /clients/:id` returns `409 CLIENT_IN_USE` (with the impact payload) when
   the client has **reservations or devis**. `?force=true` deletes the client — the FK cascade removes its
   reservations, devis and all their children (no manual child deletes; the redundant explicit reservation
   delete is dropped). Force deletes everything (reservations + devis).
7. **Cleanup orphans** unchanged in behavior: delete clients with **no** reservations **and no** devis;
   report `deletedCount` + `keptWithDevisCount`. Logic moves into the model.
8. **Selective cleanup popup (added 2026-06-06).** Clicking **Cleanup clients** (labelled « Nettoyer
   les clients » since 2026-10-18, specs/design-system/ds-components.md rule 25) no longer deletes
   immediately. The page fetches the orphan list (clients with no reservation **and** no devis), opens a
   popup listing one row per client (last name + first name + email + phone) with a **checkbox checked by
   default** on each row, plus a "Tout cocher / décocher" master toggle. Two actions:
   - **Annuler** — close the popup, no DB change.
   - **Supprimer** — call the delete-by-ids endpoint with the currently-checked ids. Disabled when zero
     rows are checked.

   After a successful delete the popup closes, the client list reloads, and a toast/alert reports
   `deletedCount` + (if any) `skippedCount` (orphans that gained a reservation between preview and
   delete — the server re-validates each id and silently skips non-orphans to avoid a race).

   The pre-existing bulk `POST /clients/cleanup-orphans` stays for headless / programmatic callers but
   is no longer called by the UI.
9. **`ClientsPage` + `ClientFormFields` render only / single field.** `ClientFormFields` shows one phone
   `TextField` (remove add/remove list). `ClientsPage` drops the client-side reservation sort + nights
   math and consumes the server-shaped `delete-impact` (reservations + devis); the delete dialog also
   lists the impacted **devis**.
10. **Deleting from the client sheet (2026-09-25).** The edit sheet carries a **Supprimer** button
   (start-aligned in the actions row, error-coloured outlined). It closes the sheet and opens the very
   same confirmation dialog the list's trash icon opens — there is one deletion path, and it always
   shows the impact (reservations + devis) before anything is written. A **new** client (no id) gets no
   such button.
11. **The confirmation dialog closes when asked (2026-09-25).** `?deleteClientId=` is a deep-link
   *entry* into the dialog, never a re-entry: once the page has acted on an id, it does not act on it
   again until the param clears. Annuler closes the dialog and clears the param; Confirmer deletes,
   closes, reloads the list — and neither path asks the server about the client again. (Bug: the
   effect watching the param re-opened the dialog it had just closed, because React Router flushes its
   URL update a render after the component's own state. On Annuler the dialog would not close; on
   Confirmer it came back on a client the server no longer had — « Client non trouvé », reading as if
   the deletion had already happened. Same race, same cure as `clientId` on the edit side.)

12. **No duplicate client (2026-10-18).** A client whose email (case-insensitive) or phone (its last 9
    digits, so `06 12 34 56 78` and `+33 6 12 34 56 78` match) already belongs to a client is a
    duplicate. `POST /clients` refuses it with 409 `CLIENT_EXISTS`, carrying the existing client
    (`{ id, firstName, lastName, email, phone }`) and « Client existant : Camille Revue (email). »,
    unless the body asks `allowDuplicate` — the Clients page offers « Créer quand même ».
    `GET /clients/duplicate?email=&phone=` answers `{ client, message }` or `{ client: null }`: the fiche's
    « Créer un nouveau client » asks it first and offers « Utiliser ce client » or « Modifier la saisie ».
    *Why: the review of 2026-10-18 (F6) created a second client with an email that already existed.*
    *Reading of 2026-11-05 (audit R23 public finding 4):* an address holding a non-ASCII character is stored in lower case by
    every writer (`storedEmail`: the model and an operator-typed recipient). The lookups compare a JS lower case with SQLite's
    `lower()`, which folds ASCII only, so `ÉMILIE@…` matched nothing and made a client per request. An ASCII address keeps
    its case. No backfill: the production copy holds no such address. Test: `tests/client-email-stored-lowercase.unit.test.js`.
13. **A client typed on a new fiche is written with the stay (2026-10-18).** On a reservation or a devis
    not saved yet, « Créer un nouveau client » writes nothing: the fiche shows the typed client and sends
    it as `newClient` (no `clientId`) with the first save. `POST /reservations` and `POST /devis` then
    write the client and the stay in one transaction (`utils/draftClient.js`): a refused save (dates
    taken, duplicate client…) leaves no client behind. On a fiche already saved, the dialog still creates
    the client at once. *Why: the review of 2026-10-18 (F6) left three copies of the same client after
    three abandoned fiches.*
14. **« Créer quand même » on the fiche too (2026-10-18).** The fiche's « Client existant » dialog offers a
    third answer beside « Utiliser ce client » and « Modifier la saisie »: « Créer quand même », which
    creates the typed client as a second one by sending `allowDuplicate: true` — on `POST /clients` for a
    fiche already saved, inside `newClient` for one not saved yet (rule 13, `utils/draftClient.js` honours
    it). The shared `ConfirmDialog` gains an optional `secondaryLabel`, resolved by `confirm()` as the
    string `'secondary'`. *Why: the second review of 2026-10-18 found no way to create, from the fiche, a
    partner sharing the family phone (compared on its last 9 digits): only the Clients page could.*
15. **The client sheet is the only way to delete (2026-10-28).** The Clients list rows carry no
    trash icon any more ([clients-upcoming-past-directory.md](clients-upcoming-past-directory.md) rule
    18): rule 10's « Supprimer » in the sheet is the single entry, and it opens the same impact dialog.
    `?deleteClientId=` stays a valid deep link (rule 11). *Why: two stacked icons doubled the height of
    every row for an action taken a few times a year; the sheet already holds it, with the impact.*
    _Q-B resolved 2026-10-28: (a)._

16. **Protected history is shown and refused up front (2026-10-29, audit R2).** The client's stay list
    (`GET /api/clients/:id/delete-impact`, also the sheet's stay list) now includes cancelled and set-aside
    stays, each with its `kind`; the sheet shows a short « Annulée » / « Écartée » badge on them. The
    payload carries `blocker` (null or one short refusal: « Ce client a une réservation annulée. », « Ce
    client a une réservation écartée. », « Ce client a accepté des CGV. », or the money refusal), computed by
    the server. When it is set the delete dialog turns neutral: title « Suppression impossible », only the
    refusal (no « supprimera aussi… » warning, no lists) and a « Fermer » button, no confirm button, so the
    operator never reaches a forced delete that would be refused; `DELETE /api/clients/:id` answers the same
    `409 CLIENT_KEEPS_HISTORY` / `CLIENT_CARRIES_MONEY` on the first, non-forced call
    (`specs/payments/payment-schedule-and-cancellation.md` rule 53).

17. **An answer about a client the operator has left never lands on screen (2026-11-02, audit R18-C1).**
    The delete confirmation and the sheet's stay list each show only the answer of their latest request
    (`useLatestRequest`): opening another client, closing the confirmation or confirming a deletion
    supersedes the pending `delete-impact` request, and its late answer or error is dropped. The
    confirmation stays loading, « Confirmer la suppression » disabled, until the client it names has
    answered. A deletion that ends after the operator moved to another client's confirmation neither
    closes nor marks that confirmation; the list still reloads. *Why: client A's late impact replaced
    the confirmation of client B (A's name, stays, devis and blocker) while « Confirmer la suppression »
    deleted B; on the sheet, B listed A's stays and a click opened A's fiche.*

18. **A superseded deletion still reports its failure; a closed cleanup popup stays closed (2026-11-02,
    review of PR #932).** When a forced deletion fails after the operator closed its confirmation or
    moved to another client's, the failure is shown as an error toast (the server's message, or « Une
    erreur est survenue pendant la suppression. »), never inside the confirmation on screen; while its
    own confirmation is still open the failure stays in that dialog, with no toast. « Nettoyer les
    clients » guards its orphan preview the same way (`useLatestRequest`): closing the popup while the
    list loads supersedes the request, so its late answer does not reopen the popup and its late error
    shows no toast. *Why: after rule 17 a deletion that failed once the operator had moved on was
    reported nowhere, and A was still listed with nothing saying the deletion had failed; a late
    preview reopened a popup the operator had just closed.*
19. **A client named by an outside session is not deletable (2026-12-10, loop 2 r4).** `deletionBlocker` refuses, with « Ce client a une séance hors séjour : changez d’abord son client. », a client that a session outside a stay (plugin `hourly-resources`, `resource_bookings.clientId`, no stay) names, paid or not: the delete would blank the session's client, which every later write of the session refuses (outside-booking-client-record rule 21). The impact dialog shows it as any blocker.
20. **A refused address reads « Adresse e-mail invalide. » (2026-12-26, loop dec3 ui-uniformity-11).** `validateClientPayload` spells « e-mail » with a hyphen like every other screen of the application; the `400` carries that sentence.
21. **On a phone the client sheet pins only « Annuler » and « Enregistrer » (2026-12-26, loop dec3 reservations-9, owner decision).** Under `sm`, « Supprimer » and « Fusionner » (rules 10 and the merge, same guards) end the sheet's content after « Historique » instead of stacking four buttons at the foot of the screen; from `sm` up the four stay in the pinned row, unchanged. Test `ClientsPage.sheet-phone-actions.test.jsx`.

**Edge cases:**
- Client with only devis (no reservations) → `409` now also triggers (was silently deleted); impact shows
  the devis. Force deletes them.
- Client with no phone → `phone: ''`.
- **Prod multi-number clients:** the migration reads `phoneNumbers` and keeps the **first** non-blank
  number in `phone`; the remaining numbers are **discarded** (per decision). Locally 0/10 clients are
  affected, but the rule runs in every environment (prod may have multi-number clients).

---

## 4. Architecture

> **Fat backend, thin frontend.** All shaping (impact sorting, nights, normalization) is server-side. The
> page renders ready-to-use payloads. Single-phone removes list machinery on both sides.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/clients/routes/` | `server/src/domains/clients/routes/clients.js` | T | Thin: parse → call `clientsController` → respond. No SQL/logic left. |
| `server/src/domains/clients/controllers/` | `server/src/domains/clients/controllers/clientsController.js` | C | Orchestrates list/get/create/update/delete/force/delete-impact/cleanup; validation + normalization wiring; HTTP statuses (`400`, `404`, `409 CLIENT_IN_USE`). **2026-06-06:** also exposes `cleanupOrphansPreview` (list-only) + `cleanupOrphansDelete` (by-ids, with per-id re-validation). |
| `server/src/domains/clients/models/` | `server/src/domains/clients/models/clientsModel.js` | C | All DB access: client CRUD (single `phone`), search, impact aggregation (reservations + devis, sorted, with `nights`), orphan cleanup. **2026-06-06:** adds `listOrphans()` (server-sorted by lastName/firstName) + `cleanupOrphansByIds(ids)` (deletes only ids that are still orphan; returns `{ deletedCount, skippedCount }`). Returns API-shaped objects. |
| `server/src/domains/clients/utils/` | `server/src/domains/clients/utils/clientValidation.js` | T | Simplify to a single `phone` (keep `isValidEmail`/`isValidPhone`; `validateClientPayload` validates one phone). |
| `server/src/domains/emails/utils/` | `server/src/shared/textFormatters.js` | — | Reused (`sentenceCase`). |
| `server/src/database.js` | `server/src/database.js` | T | Drops `phoneNumbers` from the `clients` `CREATE TABLE`; calls `migrateClientPhonesToSingle(db)` on boot. |
| `server/src/domains/devis/routes/` | `server/src/domains/devis/routes/devis.js` | T | PDF: use `client.phone` instead of parsing the removed `phoneNumbers`. |

**Notes:** routes thin; model functions unit-testable. No new dependency.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/` | `client/src/components/ClientFormFields.jsx` | T | One phone `TextField` (remove the add/remove multi-phone list + per-row errors). |
| `client/src/pages/` | `client/src/pages/ClientsPage.jsx` | T | Single-phone form state/validation/display; remove the client-side reservation sort + nights math; both the in-form reservations list **and** the delete dialog consume the server-shaped `delete-impact` (reservations sorted + `nights`, plus devis). **2026-06-06:** wires the existing **Cleanup clients** button to fetch the preview and open `<ClientCleanupDialog>` instead of bulk-deleting. **2026-09-25:** the edit sheet passes a « Supprimer » button through `FormDialog`'s `secondaryAction`; a `lastHandledDeleteClientIdRef` guards the `?deleteClientId=` effect the way `lastHandledClientIdRef` guards `?clientId=`; the list drops the Notes column. **2026-11-02:** `useLatestRequest` guards the sheet's stay list, the delete confirmation (rule 17) and the cleanup preview (rule 18); a superseded deletion failure goes to `showError`. |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Inline "create client" dialog: single `phone` (drop `phoneNumbers` from `EMPTY_CLIENT` + payload). |
| `client/src/components/` | `client/src/components/ClientCleanupDialog.jsx` | C | **NEW (2026-06-06):** focused dialog showing the orphan list with per-row checkboxes (default checked) + master toggle + Annuler / Supprimer. Calls the delete-by-ids API on confirm, surfaces deleted/skipped counts. |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `PageActionBar`, `FormDialog`, `ConfirmDialog`, `ClientFormFields`, the existing list scaffold ClientsPage uses | Reused. `ClientFormFields` is simplified, not replaced. `ClientCleanupDialog` wraps `FormDialog`. |
| **Created (new generic)** | `ClientCleanupDialog` _(2026-06-06)_ | Tied to the orphan-list semantics (a checklist popup over a domain-specific endpoint). Kept page-specific for now; if a second "select-then-delete" flow appears, factor a generic `ChecklistDeleteDialog`. |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/clients?q=` | — | `[client]` (`phone` string) | Search incl. phone. |
| GET | `/clients/:id` | — | `client` | `404` if missing. |
| GET | `/clients/:id/delete-impact` | — | `{ client, reservationsCount, reservations[], devisCount, devis[] }` | Sorted; reservations carry `nights`. |
| GET | `/clients/duplicate?email=&phone=` | — | `{ client, message }` or `{ client: null }` | _(NEW 2026-10-18, rule 12)_ The existing client a record would duplicate. |
| POST | `/clients` | client body (`phone`, optional `allowDuplicate`) | created `client` | `400` on invalid email/phone; `409 CLIENT_EXISTS` (+`client`) on a duplicate (rule 12). |
| PUT | `/clients/:id` | client body (`phone`) | updated `client` | `400` / `404`. |
| DELETE | `/clients/:id?force=` | — | `{ ok }` or `409 CLIENT_IN_USE` (+impact) | Force cascades reservations + devis. |
| POST | `/clients/cleanup-orphans` | — | `{ ok, deletedCount, keptWithDevisCount }` | Bulk delete-all (kept for back-compat / headless callers — UI no longer uses it). |
| GET | `/clients/cleanup-orphans/preview` | — | `{ orphans: [{ id, firstName, lastName, email, phone }] }` | _(NEW 2026-06-06)_ Server-sorted by `lastName, firstName`. Same orphan filter as the bulk endpoint. |
| POST | `/clients/cleanup-orphans/delete` | `{ ids: number[] }` | `{ ok, deletedCount, skippedCount }` | _(NEW 2026-06-06)_ Re-validates each id is still orphan; non-orphans counted in `skippedCount`. `400` on missing/empty/non-numeric `ids`. |

**Breaking change (internal):** responses drop `phoneNumbers`; requests accept `phone` (a sent
`phoneNumbers` is ignored). All in-repo consumers are updated in this same PR (no shim).

Auth: all under the global `requireAuth` guard (unchanged).

---

## 5. Data model

No new table. The `phone` column already exists and is populated for every client.

**Migration (idempotent, in `database.js`), guarded by `phoneNumbers` column existence:**
1. **Migrate phones from JSON → column.** For every client, parse the `phoneNumbers` JSON; if it has at
   least one non-blank entry, set `phone` to that **first** entry (the remaining numbers are kept only in
   the JSON, i.e. discarded at step 2). This is the explicit prod case: a client with several contact
   numbers keeps the 1st in `phone`, the rest are dropped. Clients with empty `phoneNumbers` keep their
   existing `phone`.
2. `ALTER TABLE clients DROP COLUMN phoneNumbers` — discards any leftover numbers along with the column.

The migration block is wrapped so step 1+2 only run while the `phoneNumbers` column still exists; on
later boots the column is gone and the block is a no-op (idempotent).

**Data impact:** locally none (0/10 clients have >1 number; all have `phone` set). In prod, multi-number
clients lose all but the first number — intended. Documented as a `Migration` note in `CHANGELOG.md`. The
drop is irreversible.

## 6. UI / UX

- **Client form (`ClientFormFields`):** a single **Téléphone** field replaces the multi-number list
  (no "+ ajouter un numéro" / remove buttons). Same email/address/notes fields. French copy unchanged.
  _(2026-08-12, `specs/clients/client-contact-smart-input.md`: the `readOnly` **Adresse complète** field is
  replaced by an editable **Adresse (saisie libre)** block placed under Nom / Prénom — the server splits
  it into the four address columns — and Email / Téléphone accept a dragged `mailto:` / `tel:` link,
  cleaned server-side.)_
- **Clients list:** shows the single phone (already the case for the main number).
- **Delete confirmation dialog:** now lists impacted **reservations** _and_ **devis** (counts + rows),
  server-sorted, reservations showing `nights`; force-delete copy reflects that both are removed.
  _(2026-09-25: **Annuler** closes it and **Confirmer la suppression** deletes then closes — neither
  leaves a dialog behind, and re-clicking the trash on the same client re-opens it normally.)_
- **Client sheet — « Supprimer » (2026-09-25):** an outlined error-coloured button with a trash icon,
  start-aligned in the sheet's actions row (opposite Annuler / Enregistrer). Visible only when editing
  an existing client. Clicking it closes the sheet and opens the confirmation dialog on that client.
  On `xs` the sheet is `fullScreen` and the actions row wraps, keeping the ≥44px tap target.
- **Clients list — no Notes column (2026-09-25):** the note is not shown in the list, on desktop (the
  column is gone: `Nom · Prénom · Séjour · Email · Téléphone · CP · Ville · actions`) nor on the mobile
  card (the chip is gone). It stays readable and editable in the client sheet, which is the only place
  it is ever long enough to be useful.
- **Cleanup orphans (2026-06-06):** clicking **Cleanup clients** opens `<ClientCleanupDialog>`:
  - Title: "Nettoyer la base clients".
  - Subtitle (caption): "Seuls les clients sans réservation ni
    devis apparaissent ici."
  - Empty state: "Aucun client à supprimer — tous les clients ont au moins une réservation ou un devis."
  - List: one row per orphan, layout `[checkbox] Nom Prénom · email · phone`. Master "Tout cocher /
    décocher" above the list reflects the current selection (indeterminate when mixed).
  - Footer: **Annuler** (text button) + **Supprimer (N)** (filled error-coloured button; disabled when
    `N === 0`, busy spinner while deleting).
  - After success: dialog closes, list reloads, an info dialog reports
    `"X client(s) supprimé(s)"` and — only if `skippedCount > 0` — appends `" · Y client(s) ignoré(s)
    car ils ont gagné une réservation entre-temps."`.
  - **Mobile (`xs`):** `FormDialog` `fullScreen`; rows stack with the checkbox left + label wrapping;
    the master toggle stays at the top.
- **Responsive:** unchanged; one fewer dynamic list to stack on `xs`.

## 7. Test plan

### Server unit tests
- [x] `tests/clients-model.unit.test.js` — create/update with single `phone` + normalization; search by
      phone/name/email; delete-impact shaping (reservations sorted + `nights`, devis included);
      cleanup-orphans keeps devis-only clients.
- [x] `tests/clients-controller.unit.test.js` — `400` invalid email; `404`; `409 CLIENT_IN_USE`
      when reservations **or** devis exist; `force` deletes; success shapes (no `phoneNumbers`).
- [x] `tests/client-phone-migration.unit.test.js` — `phoneNumbers: ["A","B"]` → `phone = "A"`, extras
      discarded, column dropped; empty `phoneNumbers` keeps existing `phone`; idempotent on re-run.
- [ ] **NEW (2026-06-06)** `tests/clients-cleanup-orphans.unit.test.js` — model + controller:
      - `listOrphans()` returns only clients with **no reservation and no devis**, sorted
        `lastName, firstName`, with the right columns.
      - `cleanupOrphansByIds([])` → `{ deletedCount: 0, skippedCount: 0 }`, no DB write.
      - `cleanupOrphansByIds([orphanA, withReservation])` → orphanA deleted,
        withReservation skipped; counts match.
      - `cleanupOrphansByIds([orphanA, withDevis])` → orphanA deleted, withDevis skipped (devis-linked
        clients are protected).
      - `cleanupOrphansByIds([42_unknown])` → `skippedCount: 1`, no error.
      - Controller `GET /cleanup-orphans/preview` returns the orphan array (no count noise).
      - Controller `POST /cleanup-orphans/delete` with `ids: []` → `400 INVALID_IDS`.
      - Controller `POST /cleanup-orphans/delete` with `ids: ['x']` → `400 INVALID_IDS`.
      - Controller happy path returns `{ ok, deletedCount, skippedCount }`.
- [x] Full server suite green (**274** + delta from the new cases).

### Client unit tests (Vitest)
- [ ] **NEW (2026-06-06)** `client/src/components/__tests__/ClientCleanupDialog.test.jsx`:
      - Empty list → renders the empty-state message + a disabled **Supprimer** button.
      - 3 orphans → 3 checkboxes all checked, master toggle checked, **Supprimer (3)**.
      - Uncheck one row → master toggle goes indeterminate, **Supprimer (2)**.
      - Click master "Tout décocher" → all rows uncheck, **Supprimer** disabled.
      - Click **Annuler** → calls `onClose`, never calls the delete API.
      - Click **Supprimer** with 2 selected → calls `onConfirm(selectedIds)` with the two ids only.

- [x] **NEW (2026-09-25)** `client/src/pages/__tests__/ClientsPage.delete.test.jsx` (6 tests):
      - The table headers are `Nom · Prénom · Séjour · Email · Téléphone · CP · Ville · Actions` and the
        client's note is nowhere in the row.
      - The edit sheet carries **Supprimer**; clicking it closes the sheet, opens the confirmation and
        writes nothing.
      - A **new** client's sheet has no **Supprimer** button.
      - **Annuler** closes the confirmation AND clears `?deleteClientId` — it must not re-open.
      - Re-clicking the trash on the same client re-opens the confirmation.
      - **Confirmer la suppression** calls `deleteClient(id, { force: true })` exactly once, closes, and
        never re-fetches the impact of the client it just deleted.
      _(All five regression cases fail against the pre-fix page.)_

- [x] **NEW (2026-11-02, rule 17)** `client/src/pages/__tests__/ClientsPage.stale-impact.test.jsx` (5 tests):
      - A late impact answer for A never lands in B's confirmation; the confirm deletes B (`42`) once.
      - When A answers first, B's confirmation stays loading with the confirm disabled, then shows B.
      - A late impact failure for A shows no error in B's confirmation.
      - A deletion of A ending after B's confirmation opened neither closes it nor shows A's failure
        (reading of 2026-11-02, audit R19-S1: true for a failure and for a success — see the case below).
      - B's sheet never lists A's late stays, and stays loading until B answers.
      _(All five fail against the pre-fix page.)_
- [x] **NEW (2026-11-02, rules 17, audit R19-S1)** same file, 2 more tests (11 in all) — each kills a guard
      mutant the nine above let through:
      - B's sheet keeps B's stays only when A's stay list answers **after** B's (kills dropping the
        `current()` guard on the sheet's `then`).
      - A deletion of A that **succeeds** after B's confirmation opened leaves it open, naming B, its
        confirm enabled, and no toast (kills dropping the `current()` guard before `closeDeleteImpact`).
- [x] **NEW (2026-11-02, rule 18)** same file, 4 more tests (9 at the time; 11 since R19-S1):
      - A deletion of A failing after B's confirmation opened is reported once as a toast, not in B's dialog.
      - A deletion failing while its own confirmation is open shows in the dialog, with no toast.
      - A late orphan preview does not reopen the cleanup popup the operator closed.
      - A late orphan preview failure after the popup was closed shows no toast.
      _(The first, third and fourth fail against the rule-17 page.)_

### Manual UI verification (in browser)
- [x] "Nouveau client" form shows a single **Téléphone** field (no add/remove); `0` console errors.
- [x] Delete-impact dialog for a client with reservations **and** devis lists **both** sections
      ("Réservations qui seront supprimées (3)" + "Devis qui seront supprimés (1)").
- [x] Clean `CI=true` client build.
- [ ] Force-delete end-to-end + devis PDF phone + mobile (`xs`) — not exercised to avoid mutating data;
      left for the user's pass.
- [x] **2026-09-25, dev browser, throwaway client:** list without the Notes column (desktop + `xs`
      card); « Supprimer » in the sheet → confirmation; **Annuler** closes it; trash re-opens it;
      **Confirmer** deletes, closes, and the list falls back to « Aucun client trouvé ». No console
      error on any step.

## 8. Out of scope

- **Resources / ResourceBookings** refactor → Bloc 1 spec 2 (`specs/resources/resources.md`).
- Any change to reservation/devis behavior beyond the cascade already in place.
- `propertyIds` JSON normalization (a Resources concern).

## 9. Open questions

- Q: Drop the `phoneNumbers` column now? — A (proposed): **yes**, after migrating the first number into
  `phone` (prod multi-number clients keep the 1st, lose the rest — per decision). Confirm at spec
  validation. **Resolved 2026-05-28: dropped.**

### Resolved (2026-06-06)
- Q: Cleanup popup scope — devis-linked clients listed or hidden?
  **A: hidden.** Same filter as the bulk endpoint (no reservation **and** no devis). Devis-linked clients
  stay protected, the popup stays small and predictable.
- Q: Delete strategy — N×`DELETE /clients/:id` or a new batch endpoint?
  **A: new batch endpoint `POST /clients/cleanup-orphans/delete`** with `ids: number[]`. One round-trip,
  transactional, server re-validates each id (race-safe).
- Q: Preview surface — new GET endpoint or repurpose the existing POST?
  **A: new `GET /clients/cleanup-orphans/preview`.** The bulk POST keeps its semantics (kept for
  back-compat / headless callers).
