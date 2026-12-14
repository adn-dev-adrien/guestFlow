# Gift vouchers — delete a cancelled voucher, hide the finished ones

| | |
|---|---|
| **Status** | Implemented |
| **Owner** | Adrien |
| **Created** | 2026-12-01 |
| **Branch** | `feature/gift-voucher-delete-and-hide-finished` |
| **Builds on** | `specs/gift-vouchers/gift-vouchers.md` (rules 10, 24, 25, 27, 31, 44), `specs/gift-vouchers/gift-voucher-campaigns.md` (rules 39, 54) |
| **Summary for validation** | `docs/specs/2026-12-01-gift-voucher-delete-and-hide-finished.html` (interactive, French) |

---

## 1. Context

The « Bons cadeaux » page lists every voucher ever issued. Once the sale is open, the list fills with
vouchers that can no longer be used — exhausted, expired, cancelled — and the ones that still matter (valid,
started) are lost among them. A cancelled voucher, typically one issued by mistake or withdrawn by its
buyer, also stays there for good: the operator has no way to take it off the screen (Adrien, 2026-12-01).

A cancelled voucher is not nothing for the books: its sale is in the journal of the day it was sold
(rule 44) and its cancellation opened an avoir and, when it was paid, a refund line (campaigns rule 54).
Those may already be in an export sent to the accountant.

## 2. Goal

- A cancelled voucher can be **deleted from the page**: it disappears from the list, the filters and the
  search, for good — while its sale, its avoir and its ledger stay in the books untouched.
- The **finished** vouchers (exhausted, expired, cancelled) are **hidden by default**; one switch shows them
  again.

## 3. Functional rules

### 3.A Deleting a cancelled voucher

1. « Supprimer le bon » is offered on a voucher in the `cancelled` state only, in its detail, in place of
   « Annuler le bon » (which a cancelled voucher no longer offers).
2. It is refused while one of the voucher's refund lines is still « à rembourser » (`settledAt` null):
   the button is disabled with « Marquer d’abord le remboursement effectué. », and the server
   refuses with `REFUND_STILL_OWED` (409). A voucher given away (`offered`) has no refund line and is
   deletable as soon as it is cancelled.
3. A confirmation precedes it (destructive and irreversible from the screen): title « Supprimer le bon
   BC-… ? », message « Le bon disparaît de la liste. Sa vente, son avoir et son historique restent en
   comptabilité. », buttons « Garder » / « Supprimer ».
4. Deleting **removes nothing from the database**: the voucher gets `deletedAt` and `deletedBy` (the
   author, as for any action); its order, movements, refund lines, uses and checks are kept. Rule 31 holds:
   no movement is updated or deleted.
5. A deleted voucher is gone from every operator screen: the list (whatever the filters and the
   « terminés » switch), the search, the counts, the detail (`VOUCHER_NOT_FOUND`, 404) and every action on it.
   There is no screen to bring it back.
6. A deleted voucher stays in the books exactly as before: the sale (`ctx.standaloneSales`), the avoir of
   its refund, the accounting export of any period, the finance dashboard. Deleting changes no amount of any
   period, past or present.
7. Its number is never given again (numbers are drawn from a sequence that already skips nothing) and its
   code stays unknown on the site and the booking engine, as for any cancelled voucher.
8. After the deletion the detail closes, the list reloads and « Bon supprimé. » is shown.

### 3.B Hiding the finished vouchers

9. A voucher is **finished** when its state is `exhausted`, `expired` or `cancelled` (rule 10). An expired
   voucher shown again can still be extended (rule 25).
10. With the state filter on « Tous », the list shows the unfinished vouchers only (`active`, `started`), and
    a switch « Afficher les terminés (n) » beside the filters shows them again; `n` is the number of
    finished vouchers matching the other filters (search, campaign, kind), computed by the server.
11. The switch is off each time the page opens (not remembered).
12. Choosing a finished state in the state filter (« Épuisés », « Expirés », « Annulés ») shows those
    vouchers whatever the switch; the switch is not shown when a state is chosen.
13. A link to a voucher (`/bons-cadeaux?bon=<id>`) opens its detail even when it is finished and hidden.
14. « Solde en cours » is unchanged by the switch: it is still the outstanding balance of every
    non-cancelled, non-deleted voucher.
15. When every voucher is finished and the switch is off, with no search nor filter, the empty state reads
    « Aucun bon en cours. » with the switch still there; with a search or a filter it keeps « Aucun bon ne
    correspond à la recherche. » (the switch's count tells that finished ones match); « Aucun bon cadeau »
    stays for a page with no voucher at all.
16. A link to a deleted voucher (`/bons-cadeaux?bon=<id>`) answers `VOUCHER_NOT_FOUND`: the detail does not
    open and no « Réessayer » is offered (review, 2026-12-01).
17. **The reason « Annuler le bon » is off comes from the server** (loop, 2026-12-09): the detail sends
    `cancelHint` beside `deleteHint` — `null` while the voucher can be cancelled or is already cancelled, « Ce bon est
    expiré : il ne peut plus être annulé. » for an expired voucher never used, « Ce bon a déjà servi : il ne peut plus
    être annulé. » once a redemption exists — and the client prints it under the disabled button. An expired voucher
    shown again by rule 9 therefore no longer reads « déjà servi ».

**Edge cases:**
- Cancelled voucher paid by link, refund not yet made → « Supprimer » disabled with its sentence; « Marquer
  effectué » → the button becomes available without reload.
- Two tabs: the voucher is deleted in one, « Supprimer » clicked in the other → `VOUCHER_NOT_FOUND`, the
  panel closes and the list reloads.
- Deleting a voucher whose sale is in an export already sent → the export of that period, rebuilt, is
  byte-identical.
- Search by the number of a deleted voucher → nothing found.
- A voucher becomes exhausted while the page is open → it leaves the list at the next reload (the server
  judges the state), and the count of the switch grows by one.
- 0 finished voucher → the switch reads « Afficher les terminés (0) » and is disabled — unless it is on (the last
  finished voucher was just deleted): it then stays enabled so that it can be turned off.

## 4. Architecture

### 4.1 Server side (`server/src/plugins/gift-vouchers/`)

| Layer | File | New / Touched | Responsibility |
|---|---|---|---|
| migrations | `server/src/plugins/gift-vouchers/migrations.js` | T | `gift_vouchers_deleted_v1`: `ALTER TABLE gift_vouchers ADD COLUMN deletedAt TEXT` and `deletedBy TEXT`, both null for every existing row |
| rules | `server/src/plugins/gift-vouchers/voucherRules.js` | T | `FINISHED_STATES` and `isFinished(state)` (rule 9); `deleteRefusal({ state, refunds })` → null or the refusal code (rules 1–2) |
| models | `server/src/plugins/gift-vouchers/models/vouchersModel.js` | T | `setDeleted(id, at, by)` (only a cancelled, not yet deleted row); `listAll` skips deleted rows. `find` still returns them — the books, the documents, the redemption and the public check all read through it — and the operator's own `find` (admin controller) answers `VOUCHER_NOT_FOUND` for a deleted row. `issuedBetween` and the refunds' `openedBetween` keep reading them |
| controllers | `server/src/plugins/gift-vouchers/controllers/adminController.js` | T | `remove` (rules 1–5, 8); its `find` refuses a deleted voucher (rule 5); `list` reads `finished` (rules 10, 12) and returns `finishedCount`; `detail` returns `canDelete` and `deleteHint` |
| routes | `server/src/plugins/gift-vouchers/routes/admin.js` | T | `DELETE /api/gift-vouchers/:id` |

**Notes:** the deleted rows are filtered in the operator's reads only. `server/src/plugins/gift-vouchers/books.js`, `server/src/plugins/gift-vouchers/documents.js` and the
public check already work on a cancelled voucher and must not change; a test proves the books of a period
identical before and after a deletion.

### 4.2 Client side (`client/src/plugins/gift-vouchers/`)

| Layer | File | New / Touched | Responsibility |
|---|---|---|---|
| page | `client/src/plugins/gift-vouchers/GiftVouchersPage.jsx` | T | The « Afficher les terminés (n) » switch beside the filters (hidden when a state is chosen), the `finished` query flag, the empty state of rule 15; closes the panel after a deletion |
| component | `client/src/plugins/gift-vouchers/GiftVoucherDetail.jsx` | T | « Supprimer le bon » in place of « Annuler le bon » on a cancelled voucher, disabled with the server's hint; `ConfirmDialog` of rule 3 |
| service | `client/src/plugins/gift-vouchers/giftVouchersApi.js` | T | `remove(id)`; `list({ …, finished })` |
| texts | `client/src/plugins/gift-vouchers/giftVoucherTexts.js` | T | The new French strings |

**Component reuse declaration (mandatory):** consumes `ConfirmDialog`, `EmptyState`, `StatusBadge` from the
SDK and MUI's `Switch` + `FormControlLabel`; creates no new component (the switch is one line, used once).

### 4.3 API contract

| Method | Path | Body / query | Response | Notes |
|---|---|---|---|---|
| GET | `/api/gift-vouchers?q=&state=&campaignId=&kind=&finished=` | `finished` ∈ `0` (default), `1` | `{ items, outstandingCents, finishedCount, paymentMethods, campaigns }` | `finished` is ignored when `state` is set; `finishedCount` = finished vouchers matching `q`, `campaignId`, `kind`; deleted vouchers never listed nor counted |
| GET | `/api/gift-vouchers/:id` | — | voucher + `canDelete`, `deleteHint` | 404 `VOUCHER_NOT_FOUND` once deleted |
| DELETE | `/api/gift-vouchers/:id` | — | `{ ok: true }` | 409 `VOUCHER_NOT_CANCELLED` (« Seul un bon annulé peut être supprimé. »), 409 `REFUND_STILL_OWED`, 404 `VOUCHER_NOT_FOUND` |

## 5. Data model

`gift_vouchers` gains `deletedAt TEXT NULL` (ISO instant) and `deletedBy TEXT NULL` (the author, as in
`gift_voucher_movements.actor`), by the idempotent plugin migration `gift_vouchers_deleted_v1`.

**Data impact:** none on existing records (both columns null = not deleted). Nothing is ever removed: a
deletion is reversible by hand in the database if one day needed, and the books never move.
`changelog.d/migration--gift-voucher-deleted.md`.

## 6. UI / UX

Validated on `docs/specs/2026-12-01-gift-voucher-delete-and-hide-finished.html`.

- **Filter row:** search · État · Campagne · Type · switch « Afficher les terminés (n) » · « Solde en
  cours ». From `sm` the row wraps when it runs out of width (the search keeps at least 220 px); on `xs` it stacks (as today)
  and the switch takes its own line, 44 px tall.
- **Detail of a cancelled voucher:** the actions grid keeps its six places; « Annuler le bon » becomes
  « Supprimer le bon » (outlined, error colour), with its hint under it when disabled.
- **After deletion:** the panel (desktop) or the dialog (phone/tablet) closes; snackbar « Bon supprimé. ».
- **Texts:** short and impersonal, no word on the internal mechanics beyond « restent en comptabilité »,
  which is what the operator needs to know before clicking.

## 7. Test plan

### Server unit tests (9 + 2)

- `server/src/plugins/gift-vouchers/tests/gift-voucher-delete-and-hide-finished.unit.test.js`:
  - rules 1–2: deleting an active / started / exhausted / expired voucher → `VOUCHER_NOT_CANCELLED`; a
    cancelled one with an open refund → `REFUND_STILL_OWED`; after settling → deleted; an offered cancelled
    voucher → deleted at once;
  - rule 4: order, movements, refunds still there, `deletedAt`/`deletedBy` set;
  - rule 5: list (every filter, `finished=1`, search by number) and detail no longer see it; a second
    deletion → 404;
  - rule 6: standalone sales and refund avoirs of the period identical before and after;
  - rules 9–12, 14: default list = active + started; `finished=1` adds the three others; `state=expired`
    ignores `finished`; `finishedCount` follows the search / campaign / kind; `outstandingCents` unchanged;
  - migration idempotent, existing rows not deleted.
- `server/src/plugins/gift-vouchers/tests/gift-voucher-cancel-hint.unit.test.js` — rule 17: `cancelHint` is null, the expired sentence or the « déjà servi » sentence (2 tests).

### Client tests (7 + 8)

- `client/src/plugins/gift-vouchers/__tests__/GiftVoucherDetail.cancel-hint.test.jsx` — rule 17: the hint under « Annuler le bon » is the server's `cancelHint`.
- `client/src/plugins/gift-vouchers/__tests__/GiftVouchersPage.finished-switch.test.jsx` — the switch, its
  count, hidden when a state is chosen, the empty state of rule 15 (with and without a search), the link to a deleted voucher (rule 16).
- `client/src/plugins/gift-vouchers/__tests__/GiftVoucherDetail.delete.test.jsx` — the button replaces
  « Annuler », disabled with the hint while a refund is owed, the confirmation, the panel closing.

### E2E

- `e2e/specs/plugins/gift-voucher-delete-and-hide.spec.js` (3 tests, `plugin-toggles` project: it switches the plugin on) — at 1280,
  900 and 390 px: a cancelled voucher hidden behind « Afficher les terminés (1) », « Supprimer le bon » refused until « Marquer
  remboursé », the confirmation, « Bon supprimé. », the voucher gone (404).

### Manual UI verification

- [x] Browser run (2026-12-01, Playwright screenshots at 390, 900 and 1280 px through the E2E above). Found and fixed: with the
  switch added, the filter row squeezed the search field to nothing when the side panel was open — the row now wraps
  (`flexWrap`, search at least 220 px, switch label on one line).

## 8. Out of scope

- Deleting a voucher that is not cancelled (cancel first).
- A screen listing or restoring deleted vouchers.
- Removing anything from the database or from the books.
- Hiding finished vouchers anywhere else than the « Bons cadeaux » list (the reservation's voucher card is
  unchanged).

## 9. Open questions

- ~~Q1 — switch placement and memory.~~ Resolved 2026-12-01 (Adrien, validation page): the switch sits in the filter row (rule 10) and is off each time the page opens (rule 11).
