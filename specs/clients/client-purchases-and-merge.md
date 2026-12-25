# Client purchases and client merge

| Field | Value |
|---|---|
| **Status** | Approved |
| **Branch** | `feature/client-purchases-and-merge` |
| **Created** | 2026-12-25 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

The client sheet (`client/src/pages/ClientsPage.jsx`, dialog « Modifier le client ») lists only the client's
rows of `reservations`, fetched through `GET /clients/:id/delete-impact`. Everything else a client buys is
invisible there:

- nordic bath sessions outside a stay (`resource_bookings`, plugin `hourly-resources`, opened at `/passages/:id`);
- sales outside a stay (`standalone_sales`, payments domain) — today all are the money side of a resource booking
  (`originRef = 'resource-booking:<id>'`);
- guest-app shop orders (`guest_orders`, plugin `guest-app`, tied to a reservation or a resource booking, opened at
  `/commandes-app?order=<id>`);
- gift vouchers bought (`gift_voucher_orders`, plugin `gift-vouchers`): they carry the buyer's `email` but no
  `clientId`; their vouchers open at `/bons-cadeaux?bon=<voucherId>`.

Example: Charlotte took several nordic baths; her sheet shows « Aucune réservation ». She also exists twice
(« Kieiffer » with three stays, « Kieffer » with the bath and its sale) because the duplicate check
(`specs/clients/clients.md` rule 12) matches only email or phone, and the two records differ on both. Nothing
lets the operator join them.

## 2. Goal

The client sheet shows everything the client bought, newest first, each line opening its own fiche, with the
total spent; and the operator can merge a duplicate client record into the one open.

## 3. Functional rules

### Purchases

1. **One list « Achats »** replaces the section « Réservations » of the client sheet, placed just above the history
   and **collapsed by default** (`CollapsibleSection`, its subtitle « N achats · X € » visible while folded; decided
   2026-12-25): every purchase of the client, newest first (by its date: stay start, session date, sale date, order date, voucher purchase date).
2. **What is a purchase**, each with a type label:
   - « Séjour » — a reservation of the client that is not a devis still open (a converted devis appears as its
     reservation only);
   - « Bain » (the resource's name) — a resource booking of the client with no `reservationId`;
   - « Vente » — a standalone sale of the client whose `originRef` does not point to a booking already listed;
   - « Boutique » — a guest-app order of one of the client's reservations or resource bookings;
   - « Bon cadeau » — a paid gift voucher order whose `email` equals, case-insensitive and trimmed, the client's
     email or the email of a record merged into it (kept in the merge's history line, rule 15), so a merge never
     loses a voucher. The line says « rapproché par e-mail » and names the recipient.
3. **Purchases inside a stay or a session** (a bath booked during the stay, a shop order of that stay or session)
   are sub-lines of their parent, not separate lines.
4. **Each line is a link** to its own fiche, opened with `?from=` back to the client sheet: `/reservations/:id`,
   `/passages/:id`, `/commandes-app?order=:id`, `/bons-cadeaux?bon=:firstVoucherId`. A sale with no fiche of its own
   opens its booking's fiche. A plugin that is disabled contributes no line.
5. **Line content:** type label, title (property / resource / « Commande n° 12 » / « Bon pour Paul Martin »),
   dates (stay range and nights, session date and time, purchase date), amount (`formatCurrency`), and a status
   badge only when not plain: « À venir », « Annulé », « Absent » (no-show), « Devis converti » is not shown.
6. **Header:** « N achats · X € » where X is the sum of the amounts of every non-cancelled purchase, upcoming
   included. Each euro is counted once: a sub-line whose amount is already in its parent's price (an order paid
   with the stay) is shown with its amount but not added again. The server computes N, X and the order.
7. **Cancelled purchases** stay in the list, struck through, with « Annulé », outside the total.
8. **Empty:** `EmptyState` « Aucun achat. ».

### Merge

9. **« Fusionner »** (outlined button beside « Supprimer » in the sheet's footer) opens a dialog to pick the other
   client (`ClientPickerField`, the current client excluded). The record **open is kept**; the picked one is merged
   into it and removed.
10. **Preview before confirming**, computed by the server: what moves (count per purchase type, emails sent,
    history lines), the fields taken from the other record, and the warnings. Confirm button « Fusionner ».
11. **Fields:** the kept record keeps every value it has; a field empty on it takes the other record's value
    (email, phone, address, city, country, language, notes appended with a separator). `marketingUnsubscribedAt`
    and `postStayEmailsDisabled`: the more restrictive of the two wins (an opt-out is never lost).
12. **What moves to the kept record:** every row pointing to the merged client — `reservations.clientId`,
    `resource_bookings.clientId`, `standalone_sales.clientId`, `guest_email_sends.clientId`,
    `public_request_stays.createdClientId`, and `client_history` rows (moved before the delete, whose trigger would
    erase them). Plugins move their own rows through the SDK provider `clientMerge` (rule 17).
13. **Issued documents are not rewritten:** invoices, Qonto invoices, devis PDF, archived emails and the
    name/phone snapshots on bookings (`clientName`, `clientPhone`) keep what was issued. `qontoClientId` of the kept
    record is kept; if it has none it takes the other's.
14. **One transaction:** every move, the field fill, the history line and the delete commit together or not at all.
15. **History:** the kept record gets one `client_history` line « Fusion de la fiche #<id> <Prénom Nom> » with the
    fields taken and the merged record's email (read back by rule 2).
16. **Refusals** (409, message on the dialog): merging a record with itself; merging the shared « Passage » client
    (`isPassage`) either way; a record changed since the preview (version check, « La fiche a changé, relancez
    l'aperçu »). No undo: the confirm dialog says the other record disappears.
17. **SDK providers (SDK minor version):** `clientPurchases(({ clientId, email }) → [entry])` — the plugin's
    purchase lines, synchronous, reading its own tables; `clientMerge(({ fromId, toId }) → { moved: { label: count } })`
    — moves its rows inside the core's transaction, synchronous. Both optional.

**Edge cases:**
- Client with no email → no « Bon cadeau » line can match; nothing else changes.
- Two clients with the same email → a voucher order appears on both (known limit of the email match, said by
  « rapproché par e-mail »).
- A merged pair where both have an email → the kept email stays; the other is not kept (shown in the preview).
- Purchase list of 200 lines → full list, no pagination (one client never reaches a size that needs it).
- Plugin throws in `clientPurchases` → its lines are missing and the header says « Achats incomplets » on hover;
  the rest renders. A plugin throwing in `clientMerge` aborts the merge (rule 14).

---

## 4. Architecture

### 4.1 Server

- `server/src/domains/clients/ports/clientPurchasesPort.js` — **new**. Named functions `purchasesOf(clientId, email)`
  and `moveClientRows(fromId, toId)`, wired by the composition roots (the clients domain is below reservations,
  payments and plugins).
- `server/src/domains/clients/models/clientPurchasesModel.js` — **new**. Assembles the entries from the port, nests
  sub-lines, sorts, computes N and X (rules 1-8).
- `server/src/domains/clients/models/clientMergeModel.js` — **new**. Preview and merge in one transaction: field
  fill, port moves, history move, history line, delete (rules 10-16).
- `server/src/domains/clients/controllers/clientsController.js` — `purchases`, `mergePreview`, `merge` handlers.
- `server/src/domains/clients/routes/clients.js` — the three routes (below).
- `server/src/domains/reservations/models/reservationClientPurchasesModel.js` — **new**. Stay lines and the move of
  `reservations.clientId` / `public_request_stays.createdClientId`; published to the port.
- `server/src/domains/payments/models/standaloneSalesModel.js` — sale lines and the move of `standalone_sales.clientId`.
- `server/src/domains/emails/models/` (owner of `guest_email_sends`) — the move of `guest_email_sends.clientId`.
- `server/src/plugins/sdk/createContext.js` — `clientPurchases` and `clientMerge` providers (rule 17).
- `server/src/plugins/host.js` — aggregates the plugins' providers for the port.
- `server/src/plugins/hourly-resources/` — bath lines, and the move of `resource_bookings.clientId`.
- `server/src/plugins/guest-app/` — shop order lines (as sub-lines of their reservation or booking).
- `server/src/plugins/gift-vouchers/` — voucher order lines matched by email (no move: no client column).
- `server/src/index.js` — wires the port.
- `docs/architecture/model.mjs` — the new files.

### 4.2 Client

- `client/src/pages/ClientsPage.jsx` — section « Achats » instead of « Réservations »; « Fusionner » button.
- `client/src/components/ClientPurchasesSection.jsx` — **new**. Renders the server's list inside a
  `CollapsibleSection` (collapsed by default, count and total as subtitle), lines, sub-lines, badges, links; no computation.
- `client/src/components/ClientMergeDialog.jsx` — **new**. `FormDialog` + `ClientPickerField` + server preview +
  refusal shown in the dialog.
- `client/src/services/clientsApi.js` — `getClientPurchases`, `previewClientMerge`, `mergeClient`.
- Reused: `CollapsibleSection`, `FormDialog`, `ClientPickerField`, `StatusBadge`, `EmptyState`, `LoadingState`, `PlatformChip`.

### 4.3 API

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/clients/:id/purchases` | — | `{ count, totalCents, incomplete, entries: [{ key, kind, kindLabel, title, dateLabel, amountCents, countedInTotal, status, statusLabel, href, children: [...] }] }` |
| GET | `/clients/:id/merge-preview?from=:otherId` | — | `{ from: { id, name }, moves: [{ label, count }], fieldsTaken: [{ label, value }], fieldsDropped: [{ label, value }], version }` or 409 |
| POST | `/clients/:id/merge` | `{ fromId, version }` | the kept `client`, or 409 (rule 16) |

## 5. Data model

No schema change. The merge deletes the merged `clients` row after moving every reference.

## 6. UI / UX

Interactive summary: `docs/specs/2026-12-25-client-purchases-and-merge.html`.

- `CollapsibleSection` « Achats », collapsed by default, just above « Historique »; subtitle « 5 achats · 2 312,50 € »
  (tabular), visible folded or not.
- Line: type label (`StatusBadge` neutral), title 600, date line muted, amount right-aligned tabular, chevron; whole
  line clickable, 44 px min. Sub-lines indented under their parent, body2.
- **Mobile (xs):** the amount goes under the title, the line stays one tap target; the merge dialog is full-screen,
  « Fusionner » last and full width (thumb rule).

## 7. Test plan

### Server unit tests
- `server/src/tests/clientPurchases.unit.test.js` — each purchase type, devis excluded, sub-lines nested, cancelled
  outside total, euro counted once, email match case-insensitive, disabled plugin, throwing plugin.
- `server/src/tests/clientMerge.unit.test.js` — every reference moved, history kept, fields filled, opt-out kept,
  Qonto id rule, refusals (self, Passage, stale version), rollback when a plugin throws.

### Client unit tests (Vitest)
- `ClientPurchasesSection.render.test.jsx` — lines, sub-lines, links with `?from=`, empty state.
- `ClientMergeDialog.flow.test.jsx` — pick, preview, refusal on the dialog, success.

### Manual UI verification
- Charlotte (two records): sheet of #162 lists three stays; merge #169 into it; the bath and its sale appear;
  #169 is gone. Check at ≤600, ~900, ≥1200.

## 8. Out of scope

- Automatic detection of duplicates beyond email/phone (fuzzy names).
- Undoing a merge.
- Rewriting issued invoices or Qonto clients.
- Purchase statistics (frequency, favourite product).

## 9. Open questions

None.

### Resolved (2026-12-25)

- Field filled on both records → the kept record keeps its value, its empty fields are filled (rule 11).
- Cancelled purchases → shown struck through with « Annulé », outside the total (rule 7).
- Bath or shop order taken during a stay → indented sub-line of the stay (rule 3).
- Record kept by a merge → the one open (rule 9).
- Total → every non-cancelled purchase, upcoming included (rule 6).
- Placement → just above the history, collapsed by default (rule 1).
