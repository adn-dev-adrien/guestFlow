# Client purchases and client merge

| Field | Value |
|---|---|
| **Status** | Implemented |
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
   are sub-lines of their parent, not separate lines. A bath added on the stay's own page (a `reservation_resources` line with hourly sessions, read by the reservations domain)
   is a sub-line « Bain » of its stay, « dans le prix du séjour », with the resource's name and the sessions' dates and times. A line that names a parent absent from the list (a devis, a
   superseded stay) is dropped, never promoted to a counted line; the bath provider reads only the sessions of stays (`reservation`/`cancelled`, no devis). The list has two levels: a line
   bought inside a session of a stay hangs from the stay.
4. **Each line is a link** to its own fiche, opened with `?from=` back to the client sheet: `/reservations/:id`,
   `/passages/:id`, `/commandes-app?order=:id`, `/bons-cadeaux?bon=:firstVoucherId`. A sale with no fiche of its own
   opens its booking's fiche. A plugin that is disabled contributes no line.
5. **Line content:** type label, title (property / resource / « Commande n° 12 » / « Bon pour Paul Martin »),
   dates (stay range and nights, session date and time, purchase date), amount (`formatCurrency`), and a status
   badge only when not plain: « À venir », « Annulé », « Absent » (no-show), « Devis converti » is not shown.
6. **Header:** « N achats · X € » where X is the sum of the amounts of every non-cancelled purchase, upcoming
   included, and N the number of non-cancelled top-level lines. Each euro is counted once: a sub-line whose amount is already in its parent's
   price is shown with its amount and « dans le prix du séjour » but not added again. Established from the code: a guest-app order on a stay adds its lines to the stay, whose `finalPrice`
   moves with it; a bath session of a stay is priced with the stay; an order on an outside session is written to the session's sale, which replaces the bath line's amount (the sale is folded in, rule 2).
   A gift voucher the client bought and spent on a session of his own list (`gift_voucher_uses.bookingId` is one of the list's `resource-booking:<id>` keys) is a sub-line of that session
   labelled « Bon cadeau utilisé », `countedInTotal: false`: the session keeps its full price, the voucher's euros are not counted a second time. A voucher unused, or spent by someone else, stays a counted line.
   So every order and every stay's session is `countedInTotal: false`; a no-show still counts (only « Annulé » is outside). The server computes N, X and the order.
7. **Cancelled purchases** stay in the list, struck through, with « Annulé », outside the total.
8. **Empty:** `EmptyState` « Aucun achat. ».

### Merge

9. **« Fusionner »** (outlined button beside « Supprimer » in the sheet's footer) opens a dialog to pick the other
   client (`ClientPickerField`, the current client excluded). The record **open is kept**; the picked one is merged
   into it and removed.
10. **Preview before confirming**, computed by the server: what moves (count per purchase type, emails sent,
    history lines), the fields taken from the other record, and the warnings. Confirm button « Fusionner ». The preview also lists `blocked`: the tables no core mover and no live plugin
    can move (the computation of rule 16's last refusal, made by running the moves in a transaction rolled back); the dialog shows them as a warning and the confirm button stays disabled.
    « Fusionner » reloads the sheet from the server, so while the sheet has unsaved edits it is `aria-disabled` (focusable, inert) with the tooltip « Enregistrez d'abord la fiche ».
11. **Fields:** the kept record keeps every value it has; a field empty on it takes the other record's value
    (email, phone, the address as a block — number, street, postal code, city together, so two addresses never mix — notes appended with a separator). The client record has no country column, and
    its language always holds a value, so neither is filled. `marketingUnsubscribedAt`
    and `postStayEmailsDisabled`: the more restrictive of the two wins (an opt-out is never lost).
12. **What moves to the kept record:** every row pointing to the merged client — `reservations.clientId`,
    `resource_bookings.clientId`, `standalone_sales.clientId`, `guest_email_sends.clientId`,
    `client_history` rows (moved before the delete, whose trigger would
    erase them). Plugins move their own rows through the SDK provider `clientMerge` (rule 17): the website plugin does not move `public_request_stays.createdClientId` to the kept record
    (the 30-day purge deletes the client a request created, which must never be the kept one) but sets it to NULL for the merged id.
13. **Issued documents are not rewritten:** invoices, Qonto invoices, devis PDF, archived emails and the
    name/phone snapshots on bookings (`clientName`, `clientPhone`) keep what was issued. `qontoClientId` of the kept
    record is kept; if it has none it takes the other's.
14. **One transaction:** every move, the field fill, the history line and the delete commit together or not at all.
15. **History:** the kept record gets one `client_history` line « Fusion de la fiche #<id> <Prénom Nom> » with the
    fields taken and the merged record's email (read back by rule 2). Unsubscribe token (`emailPreferencesToken`): the kept record without one takes the merged one; when both have one the
    merged token is written in the line too, and the token lookup of the emails domain also resolves it to the kept record (through `clientHistoryModel.findKeptByMergedToken`), so the link of an
    e-mail already sent keeps working. That token is a capability: `GET /clients/:id/history` never returns it.
16. **Refusals** (409, message on the dialog): merging a record with itself; merging the shared « Passage » client
    (`isPassage`) either way; a record changed since the preview (the `updatedAt` of both records, « La fiche a changé, relancez
    l'aperçu »); a table naming the merged client that no one moved (the merge then aborts and says which). No undo: the confirm dialog says the other record disappears.
17. **SDK providers (SDK minor version):** `clientPurchases(({ clientId, email, emails, keys }) → [entry], { afterOthers })` — the plugin's
    purchase lines, synchronous, reading its own tables. `keys` are the keys of the lines already collected (the stays from the core, then the lines of the providers declared without
    `afterOthers`); a provider that hangs lines under another plugin's lines (the shop's orders, the vouchers spent on a session) declares `{ afterOthers: true }` and reads `keys` instead of the
    other plugin's tables. An entry may carry `includedLabel` (the words shown for a sub-line included in its parent); `clientMerge(({ fromId, toId }) → { moved: { label: count } })`
    — moves its rows inside the core's transaction, synchronous. Both optional.
18. **Feedback (loop r1, 2026-12-25):** once the merge is done the page's success toast says « Fiches fusionnées. ».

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

- `server/src/domains/clients/ports/clientPurchasesPort.js` — **new**. Named functions (`stays`, `countStays`, `moveStays`, `sales`, `countSales`, `moveSales`,
  `countEmails`, `moveEmails`) for the tables owned above the clients, wired by `server/src/db/bootstrap.js` (the clients domain is below reservations, payments and emails). The plugins' lines
  and moves come through the existing `server/src/domains/settings/ports/pluginHost.js` (`clientPurchases`, `clientMerge`).
- `server/src/domains/clients/utils/clientPurchasesShape.js` — **new**, pure. Puts the stays, sales and plugin lines in one list: sale folded into its bath, sub-lines nested, sorted, labels, N and X (rules 1-8).
- `server/src/domains/clients/models/clientPurchasesModel.js` — **new**. Reads the port and the plugin host, calls the shape; `mergedEmailsOf` reads the merge lines of the history (rule 2).
- `server/src/domains/clients/models/clientMergeModel.js` — **new**. Preview and merge in one transaction: port moves, plugin moves, a guard that aborts when a table naming the merged client was left
  unmoved, history move, field fill, history line, delete (rules 10-16).
- `server/src/domains/clients/models/clientHistoryModel.js` — the merge lines, the move and the count of history rows, the kept client of a merged unsubscribe token.
- `server/src/domains/emails/models/emailPreferencesModel.js` — the token lookup also resolves a merged record's token to the kept client.
- `server/src/domains/clients/controllers/clientsController.js` — `purchases`, `mergePreview`, `merge` handlers.
- `server/src/domains/clients/routes/clients.js` — the three routes (below).
- `server/src/domains/reservations/models/reservationClientPurchasesModel.js` — **new**. Stay rows, the baths added on the stays' pages (`stayBaths`) and the move of `reservations.clientId`; published to the port.
- `server/src/domains/payments/models/clientPurchaseSalesModel.js` — **new**. Sale rows and the move of `standalone_sales.clientId`.
- `server/src/domains/emails/models/clientGuestEmailSendsModel.js` — **new**. Count and move of `guest_email_sends.clientId`.
- `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js` — the `clientPurchases` and `clientMerge` providers (rule 17).
- `server/src/plugins/hostSupport/pluginClientLinks.js` — **new**. Aggregates the live plugins' providers (a throwing purchases provider costs its lines; a throwing merge provider aborts the merge).
- `server/src/plugins/hourly-resources/clientLinks.js` — **new**. Bath lines (a session of a stay is a sub-line included in the stay's price) and the move of `resource_bookings.clientId`.
- `server/src/plugins/guest-app/clientPurchases.js` — **new**. Shop order lines, sub-lines of their reservation or booking, amount included in the parent's.
- `server/src/plugins/gift-vouchers/clientPurchases.js` — **new**. Voucher order lines matched by email (no move: no client column).
- `server/src/plugins/website-booking/index.js` — clears `public_request_stays.createdClientId` of the merged id (a table the plugin owns, rule 12).
- `server/src/db/bootstrap.js` — wires the port and the plugin host's two functions.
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
| GET | `/clients/:id/purchases` | — | `{ count, totalCents, summaryLabel, incomplete, entries: [{ key, kind, kindLabel, title, date, dateLabel, amountCents, countedInTotal, status, statusLabel, note, includedLabel, href, children: [...] }] }` |
| GET | `/clients/:id/merge-preview?from=:otherId` | — | `{ from: { id, name }, moves: [{ label, count }], fieldsTaken: [{ label, value }], fieldsDropped: [{ label, value }], blocked: ["table.column"], version }` (`version` = the `updatedAt` of both records) or 409 |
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
- `server/src/tests/clientPurchasesLinks.unit.test.js` (7) — voucher spent on the client's session, orphan sub-lines dropped, two-level chains, devis sessions ignored, baths of the stay's page, the shop provider without the bath table, `afterOthers` keys.
- `server/src/tests/clientMergeFollowUps.unit.test.js` (4) — website requests cleared, unsubscribe token kept or resolved, blocked tables in the preview.
- `server/src/tests/clientPurchases.unit.test.js` (10) — each purchase type, devis excluded, sub-lines nested, cancelled
  outside total, euro counted once, email match case-insensitive, disabled plugin, throwing plugin.
- `server/src/tests/clientMerge.unit.test.js` (9) — every reference moved, history kept, fields filled, opt-out kept,
  Qonto id rule, refusals (self, Passage, stale version), rollback when a plugin throws, the unmoved-table guard, the routes.

### Client unit tests (Vitest)
- `client/src/components/__tests__/ClientPurchasesSection.render.test.jsx` (7) — folded by default, lines, sub-lines, links with `?from=`, cancelled, voucher by e-mail, empty state, incomplete and failed read.
- `client/src/components/__tests__/ClientMergeDialog.flow.test.jsx` (5) — pick, preview, refusal on the dialog, success, stale record.
- `client/src/pages/__tests__/ClientsPage.merge-dirty.test.jsx` (2) — « Fusionner » inert with its tooltip while the sheet is edited; `ClientMergeDialog.flow.test.jsx` gains the blocked-merge warning (6); `GiftVouchersPage.from-link.test.jsx` (3) and `GuestOrdersPage.from-link.test.jsx` (2) — the `?from=` back button.
- The five `ClientsPage.*.test.jsx` suites that read the sheet's reservations now mock `getClientPurchases` (the stay-list race tests became purchases-list race tests).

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
