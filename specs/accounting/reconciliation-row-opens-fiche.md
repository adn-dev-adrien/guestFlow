# Reconciliation — every row opens its fiche, and a sale paid by link is expected once

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `fix/reconciliation-sale-link-and-row-click` |
| **Created** | 2026-12-14 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Extends** | [`qonto-bank-reconciliation`](qonto-bank-reconciliation.md) rule 28 and §6, [`mollie-rolling-reserve-and-incoming-payments`](../payments/mollie-rolling-reserve-and-incoming-payments.md) rules 1, 32–33, [`qonto-online-payouts`](qonto-online-payouts.md) |
| **Summary for review** | [`docs/specs/2026-12-14-reconciliation-row-opens-fiche.html`](../../docs/specs/2026-12-14-reconciliation-row-opens-fiche.html) |

## 1. Context

**A false gap in production (2026-12-14).** A nordic bath session sold outside a stay (passage 7, 50 €) was paid
through a Qonto payment link (link 28) on 2026-11-30. Qonto credited the whole 50 € on 2026-12-01 and the
reconciliation confirmed it under the link's own receipt (`sale:outsideSession:<ref>:2026-11-30:link-28`, rule 32 of the
Mollie spec / qonto-online-payouts). The same payment was **also** expected a second time: the core sale document
(`standalone_sales` 1) recorded the payment as a `card` tender whose `source` is `payment-link:28`; `standaloneDocuments`
adds every card tender to the sale day's `cardCents`, and `mollieCardSources` turns any sale day with `cardCents > 0`
into a `tender` source — « a card payment taken on site, acquired by Mollie » — split 40 € immediate + 10 € reserve.
Those 40 € never arrive: the line became « En retard » on the home card « Écarts de règlement » and on the
Rapprochement page. A second session (link 30, paid 2026-12-07) carries the same double expectation and would have
turned late on 2026-12-15.

`mollieCardSources.js` states its own scope: « the card payments that go through Mollie **without** a GuestFlow payment
link ». A card tender recorded **by** a payment link breaks that scope.

**The list does not lead to the fiche.** On the Rapprochement page only a gap row has an « Ouvrir la fiche » button, a
sale outside a stay has none, and no row shows the reservation number the operator searches by.

## 2. Goal

- A payment made through a payment link is expected exactly once, by its link.
- Every row of the Rapprochement list opens what it is about with one click (or tap, or Enter), and shows its number.

## 3. Functional rules

### 3.1 A sale paid by link is expected once

1. **A card tender recorded by a payment link is not an on-site card payment.** A sale day's card amount that
   `mollieCardSources` turns into a `tender`/`invoice` source counts only the card tenders of payments whose `source`
   is **not** a payment link (`payment-link:<id>`). The link's own receipt (Mollie spec rule 32, or the whole Qonto
   receipt of qonto-online-payouts) is the only expectation of that money.
2. **Mixed day.** A sale day paid 50 € by link and 30 € by card on site (Tap to Pay) keeps a source of 30 € only.
3. **A day paid only by link leaves no source.** Its estimate split (`tender`/`invoice`, no Mollie payment attached)
   is dropped by the existing `dropVanished` pass at the next computation, unless a bank line already rests on one of its
   tranches (rule 1 of the Mollie spec, unchanged). On production this clears the two false expectations of links 28
   and 30 by itself — no data migration, no manual write. A kept estimate keeps its receipt too: the tranche a bank line
   rests on stays listed in « Rapprochés » and can be undone, never an orphan line counted but shown nowhere.
4. **Scope.** Only what the reconciliation expects changes. The accounting journal, the export and `cardCents` itself
   as other readers see it are unchanged (out of scope §8). The card-batch reading of the matcher (Tap to Pay batches)
   **does** change: it counted the link money of a sale day, the same double count — it now reads the same net amount.

### 3.2 Every row opens its fiche and shows its number

5. **The server names the target and the number of each row.** Every item of `GET /api/payments/reconciliation`
   carries, in its `reservation` brief:
   - `opens` — the client path the row opens, or `null` when it has none;
   - `number` — the text of the « N° » column, or `null` (drawn `—`).
   The client never builds a path nor a number from other fields (fat backend).
6. **A stay** → `opens: /reservations/<id>`; `number`: its `reservationNumber`, else `null`.
7. **A sale outside a stay that comes from a resource booking (a « passage »)** — a core sale whose `originRef` is
   `resource-booking:<id>`, or a paid link whose `saleRef` resolves to a booking (`outsideSession:<order ref>` →
   `resource_session_orders.bookingId`) → `opens: /passages/<bookingId>`; `number`: the session date as the passage
   fiche shows it in place of a reservation number (`dd/mm`, e.g. `23/12`).
8. **A gift voucher sale** (`giftVoucher:<id>`) → `opens: /bons-cadeaux?bon=<id>` (the page opens on that voucher);
   `number`: the sale date, `dd/mm`.
9. **Anything else** (a sale no rule above resolves) → `opens: null`, `number`: the sale date `dd/mm` when known,
   else `null`. The row is drawn but does not open.
10. **The whole row opens.** On md+ the table row, on xs the card, is a link to `opens` in every tab (À traiter,
    Rapprochés, Attendus) and for every state, not only gaps: pointer, hover tint, keyboard focus, Enter/Space. A click
    on a button inside the row (Confirmer, Écarter, Défaire, Répartir et confirmer, Déclarer une pénalité) does its
    action and never opens the fiche. A row with `opens: null` has no hover, no pointer, no focus stop.
11. **« Ouvrir la fiche » is removed** from the page's table and mobile cards (the row click replaces it). The home
    card « Écarts de règlement » keeps its click-to-open, now using `opens` too (a sale line opens its passage).
    The fiche's own reconciliation card is unchanged (it already is the fiche).
12. **« N° » is the first column** on md+; on xs the number leads the card's first line (`23/12 · Charlotte Kieffer ·
    Vente hors séjour`). Tabular numerals.

## 4. Architecture

### 4.1 Server side (`server/src/`)

- `server/src/plugins/online-payment/reconciliation/mollieCardSources.js` — **modified**: a sale's source amount is its card
  tenders minus those recorded by a payment link (rules 1–3). Reads a new per-day field of the sale (below).
- `server/src/domains/finance/utils/accounting/standaloneDocuments.js` — **modified**: each sale day also carries `linkCardCents` (the part of
  `cardCents` whose payment `source` starts with `payment-link:`). `cardCents` keeps its meaning for every other reader.
- `server/src/plugins/online-payment/reconciliation/expectedReceipts.js` — **modified**: `reservationBrief` and `saleBrief` add
  `opens` and `number` (rules 5–9), through a small resolver of a sale key / saleRef to its passage or voucher.
- `server/src/plugins/online-payment/reconciliation/rowTarget.js` — **new** (if the resolver needs DB reads): sale key → `{ opens,
  number }`; pure date formatting, one prepared statement for `resource_session_orders`.
- No route, controller signature or schema change.

### 4.2 Client side (`client/src/`)

- `client/src/plugins/online-payment/ReconciliationPage.jsx` — **modified**: « N° » column first; `TableRow` clickable when
  `reservation.opens` (navigate, keyboard, `role="link"`, `aria-label`); buttons stop propagation; « Ouvrir la fiche »
  removed.
- `client/src/plugins/online-payment/ReconciliationLine.jsx` — **modified**: when the page passes `onOpen`, the card is clickable on
  `reservation.opens`, the number leads the title; `onOpenFiche` / the button removed. The fiche's card passes no
  `onOpen` (unchanged behaviour there).
- `client/src/plugins/online-payment/ReconciliationAlert.jsx` — **modified**: navigates to `item.reservation.opens`; a line
  without it is not clickable.
- No new generic component: a clickable table row already follows the pattern of other lists (hover + `navigate`).

### 4.3 API contract

`GET /api/payments/reconciliation?view=&filter=` — each `items[].reservation` gains (backward-compatible additions):

```json
{ "opens": "/passages/7", "number": "23/12" }
```

`opens` / `number` may be `null`.

## 5. Data model

No change. Stored estimate splits of link-paid sale days disappear through the existing `dropVanished` pass.

## 6. UI / UX

Interactive summary: [`docs/specs/2026-12-14-reconciliation-row-opens-fiche.html`](../../docs/specs/2026-12-14-reconciliation-row-opens-fiche.html).

- Desktop (md+): `N° | Fiche | Échéance | Attendu | Sur le compte | État | actions`. Row hover tint as other GuestFlow
  lists; focus-visible ring.
- Mobile (xs): one card per row, the whole card tappable (≥ 44 px), action buttons full width inside it, a tap on a
  button never opens the fiche.
- Long names wrap; a missing number shows `—`.

## 7. Test plan

### Server unit tests

- `server/src/plugins/online-payment/tests/reconciliation-sale-link-once.unit.test.js` (5 tests, rule 3 also asserts the kept receipt in « Rapprochés »): a sale day paid by link only → no `tender`/`invoice` source and no `sale:<key>#immediat` receipt, the link's
  receipt alone; a mixed day (link 50 € + Tap to Pay 30 €) → a source of 30 €; a stored estimate split of a link-only
  day is dropped, one with a bank line is kept.
- `…/reconciliation-row-target.unit.test.js` (6 tests): stay → `/reservations/<id>` + reservationNumber (null when empty);
  core sale from `resource-booking:7` → `/passages/7` + `dd/mm` of the session date; link `outsideSession:<ref>` →
  its booking; gift voucher → `/bons-cadeaux?bon=<id>` + sale date; unresolved sale → `opens: null`.

### Client tests

- `client/src/plugins/online-payment/__tests__/ReconciliationPage.row-opens.test.jsx` (8 tests) and `ReconciliationAlert.opens.test.jsx` (1 test; the home card): a row click navigates to
  `opens`; Enter on a focused row navigates; a click on « Confirmer » does not navigate; a row with `opens: null` is
  not a link; « N° » column shows `number` or `—`; no « Ouvrir la fiche ».

### Manual UI verification

At ≤600, ~900 and ≥1200: click a stay row, a passage row, a gift voucher row; Confirmer on a proposal does not
navigate; keyboard Tab + Enter; home card line opens the passage.

## 8. Out of scope

- The journal, the accounting export and the receipts connector: they already book a link payment once.
- The Olivry gap (fiche 202610005, solde ticked received with no credit): a data question for the operator.
- Making the fiche's own reconciliation card clickable.

## 9. Open questions

_Resolved 2026-12-14 (summary page choices):_ every row with a fiche opens (not only gaps); « N° » is a first column;
a sale shows its date (as the passage fiche does in place of a reservation number); a gift voucher opens
« Bons cadeaux » on that voucher; « Ouvrir la fiche » is removed.

### Resolved while implementing (2026-12-14)

- **Where the net amount lives (rule 1, 4).** `mollieCardSources.saleSource` hands every reader the sale with its card amount already
  net of `linkCardCents` (`cardCents`, `cardPayments` of the on-site payments only). `expectedReceipts.saleReceipts` and the matcher's
  `cardBatchProposals` read that same sale, so a link-paid day is no longer subtracted from a Tap to Pay batch either (rule 4: the
  matcher *did* count it — same fix, test « rule 4 »). `standaloneDocuments` only adds `linkCardCents`; its `cardCents` is unchanged.
- **Invoice owner (rule 33 of the Mollie spec).** The day that carries an invoice number is the first day with on-site card money,
  so a link-only day never holds the number.
- **Row target keys.** `rowTarget.js` resolves `standalone:<id>:<day>` through `standalone_sales.originRef`, `outsideSession:<ref>:<day>`
  through `resource_session_orders`, `giftVoucher:<id>[:<day>]` and `resource-booking:<id>` directly; the passage `number` is the
  booking's date (the order's date when the booking row is unreadable). The sale date reaches it as `saleDate` on the sale brief.
- **Click guard.** A click inside the row on a `button`, `a`, `summary` or `input`, or anywhere in the row's actions zone
  (`data-row-actions`: the action cell of the table, the button stack of a card), never navigates (checked from the event target in
  `openRowProps`, rather than a `stopPropagation` on each button). The zone matters because a disabled MUI button (« Confirmer » while
  the confirmation is in flight) has `pointer-events: none` and lets the click through to the cell under it (review 2026-12-14).
- **Kept estimate stays listed (rule 3, review 2026-12-14).** `saleReceipts` keeps the tranches of a sale-day split a bank line rests on
  even when its on-site card amount is now 0, so the line is shown and undoable.
- **Table width.** The « N° » column raises the table's minimum width to 980 px (it scrolls inside its card below that) and the
  expected amount never wraps.
- **Plugin version.** `online-payment` 1.16.0 (improvement), changelog in French in the manifest.

## 10. Implementation progress

- [x] Server: sale paid by link expected once (rules 1–4) + tests
- [x] Server: `opens` / `number` (rules 5–9) + tests
- [x] Client: clickable rows, « N° », button removed, home card (rules 10–12) + tests
- [x] Manual verification at 390, 900 and 1280 px on the dev server with the production list (stay, passage, gift voucher rows; Enter; inner copy button; no page scroll on xs)
