# Offer a complement line from the SAS (geste commercial at check-in / check-out)

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/sas-offer-complement-lines` _(user-managed)_ |
| **Created** | 2026-08-17 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (spec reorganization).** Code paths corrected to the current tree (SAS and accounting export now live under `server/src/plugins/`, `client/src/plugins/sas/`; `.js` components are `.jsx`) and relative links re-based for the folder move.

---

## 1. Context

Both SAS recaps end on a « Règlement » block that says **how** the money was collected — CB / Chèque,
Payé en liquide, and (arrival only) En fin de séjour
([sas-recap-payment-buttons.md](sas-recap-payment-buttons.md)). What they cannot express is the fourth
real-world answer: **« je ne le fais pas payer »**.

The operator hits it at the door regularly — two missing pillowcases on a loyal guest, an end-of-stay
cleaning that was almost done, a late bath-linen upsell handed over as a gesture. Today the only ways
out are all wrong:

- charge it anyway (the guest is billed for something that was offered),
- click « Non merci » on the upsell step (the option is never activated, so the **laundry and the linen
  stock stop counting the towels** even though the guest took them),
- leave the recap unsettled (the amount stays « à percevoir » forever in the finance views).

The fiche already has the right vocabulary: every extra carries an **« Offrir / ✓ Offert »** toggle
([PricingSummary.jsx](../../client/src/components/PricingSummary.jsx)) which puts the line at **0 €** while
keeping its real price struck through — a lossless, reversible geste commercial handled by the pricing
engine (`applyOfferedToLine`, [pricing.js:798](../../server/src/domains/pricing/utils/pricing.js#L798)). The SAS never got
that toggle. Issue **#429**.

## 2. Goal

On **both** SAS recaps, the operator can offer **any billable line** of what is left to collect: the line
drops to 0 €, its real price stays visible (struck through), and the total to collect follows — so a
geste commercial is recorded as such instead of being billed, hidden, or left pending.

## 3. Functional rules

### 3.1 The toggle

1. **Every offerable line of the recap carries an « Offrir » / « ✓ Offert » toggle**, per line — same
   vocabulary and behaviour as the fiche (decision 2026-08-17: line-by-line, not one global button).
   Tapping it toggles the line between *billed* and *offered*.
2. **An offered line renders its real price struck through and counts 0 €** in the recap total.
3. **Offering is lossless and reversible**: the real price is preserved (`originalTotalPrice` for a
   catalogue line, the stored `amount` for a custom line, `originalAmount` for an end-of-stay line), so
   un-offering restores exactly the same amount — during the same SAS run *and* after a re-open. It is
   always a STORED total, never a product re-derived from a quantity and a unit price (rule 3.bis).
3.bis **An offered end-of-stay line stores its real total; it is never re-derived** (fix 2026-08-29).
   `qty × unitPrice` looked like the real price and is not, in two reachable cases:
   - a **« préservée »** line (rule 6.bis) carries only a label and a total — no unit price at all — so
     it was stored `1 × 0 €` and **its price was gone for good**: the re-opened recap showed 0 € and
     withdrawing the gesture billed 0 € instead of what the guest owed;
   - `buildMidStayLine` legitimately emits **2 × 16,67 € for a 33,33 € line**, so re-deriving billed
     33,34 € — one cent too much — every time a carried mid-stay line was offered then billed back.

   So `commitDepartureSas` stores the real total **verbatim** in `originalAmount` next to the zeroed
   `amount`, and leaves `qty` / `unitPrice` exactly as sent — they are the recap wording and the
   history, not the price. The client reads that one field (`realOfStoredLine`) for carried and
   preserved lines alike, so no price is rebuilt on the client (CLAUDE.md §6.0). Rows written before
   the field shipped fall back to `qty × unitPrice`; production carries none (checked 2026-08-29). The
   write is idempotent: a stored offered row is zeroed, so re-sending it verbatim keeps its
   `originalAmount` instead of reading the zero as « this gesture is worth 0 € ».

   The arrival side never had the defect: a SAS custom line stores its `amount` whatever its `offered`
   flag, and the read layer exposes it as `unitPrice`.
4. The gesture is **decided in memory and written at the single commit**, like every other SAS decision.
   Quitter → nothing written.

### 3.2 Which lines are offerable

5. **Arrival recap** — offerable:
   - the pre-existing in-complement extras (catalogue options, resources, custom lines);
   - the lines the arrival SAS itself adds: the **bed-linen elements**, the **ménage** upsell and the
     **linge de toilette** upsell.
6. **Departure recap** — offerable:
   - the end-of-stay lines the departure SAS bills: **ménage de fin de séjour**, **serviettes / draps
     manquants**, **frais extincteur**;
   - the lines carried from the arrival SAS (`source`-tagged, e.g. a deferred bath linen) and the
     mid-stay lines stored in the same detail;
   - the **recalled arrival lines** (`recall-unpaid-arrival-complement-at-checkout.md`) — the arrival
     complement is collected at the door, so it must be offerable there too.
6.bis **Side fix — the carried-over check-out lines are now displayed.** Lines from a prior departure
   commit whose label no longer maps to a priced item (renamed / deleted since) were re-sent on every
   re-commit but shown nowhere and counted in no total, so the recap under-stated what the server would
   store. They now appear in the recap list like any other line — and are therefore offerable too.
6.ter **The offered set only speaks for the lines the recap rendered** (fix 2026-08-29, réservation
   Tango). `offeredArrivalExtras` is *authoritative*: a recalled line absent from it is billed back.
   But the check-out recap only recalls the arrival complement when something is still owed on it
   (`amount > 0` and unpaid — `recall-unpaid-arrival-complement-at-checkout.md`), and **an arrival
   complement made entirely of gestes commerciaux is worth 0 €** — so the recap showed nothing, sent an
   empty set, and the server read it as « plus rien n'est offert » and billed every offered line back at
   check-out. Two guards, both required:
   - **Client** — the departure commit sends `offeredArrivalExtras` **only when the recall block was
     rendered**; otherwise the field is omitted (`undefined` = « leave every flag as it is »).
   - **Server** — `commitDepartureSas` re-reads the recall condition itself and ignores the field when
     the arrival complement is not recallable. The rule is business logic, so the backend owns it and
     no client version can re-open the hole.
   Un-offering at the door is untouched: as soon as something is owed, the recap renders every arrival
   line and its set is authoritative again.
   **Known limitation, accepted:** offering the *whole* arrival complement makes it worth 0 €, so the
   check-out recap stops recalling it and the gesture can no longer be undone from the SAS. It is
   undone on the fiche, whose « Offrir » toggle re-quotes the reservation server-side. Before this fix
   the undo happened by itself, wrongly, on every re-commit — that was the bug.
7. **Never offerable — no toggle rendered:**
   - the **taxe de séjour** (decision 2026-08-17): it is reversed to the commune, so it can never be a
     geste commercial. It stays due and visible on both recaps, except the tax of people added after payment, which leaves
     with them (`offer-whole-complement.md` rule 5).
   - the « Déjà dû » lump fallback — nothing addressable behind it. (The un-itemised « Complément d'arrivée »
     remainder and the gap lines are offerable by key since `offer-whole-complement.md`; the tax of people who stay is not.)
   - the read-only reminders (« Déjà réglé en séjour », unplanned resource hours): they are not
     collections.
8. **« Offrir » ≠ « Non merci ».** On the ménage / linge de toilette upsell steps, « Non merci » still
   means *the guest did not take it* (no option activated at all). Offering it on the recap means *the
   guest took it, the host does not bill it*: the catalogue option stays activated (`inComplement = 1`,
   `sasArrivalOrigin = 1`) so the **laundry and the linen stock keep counting it**, at 0 €.

### 3.3 Money

9. **An offered line leaves the money buckets** — it is neither « à percevoir » nor revenue:
   - an offered arrival extra sets `offered = 1` on its row (`totalPrice = 0` for a catalogue
     option/resource; a custom line keeps its `amount` and is worth 0 by the existing
     `CASE WHEN offered` read), and `complementAmount` is decreased by the line's real price;
   - an offered end-of-stay line is stored in `endOfStayComplementDetail` with `offered: 1`,
     `amount: 0` and **`originalAmount` = its real total** (rule 3.bis — that field, not
     `qty × unitPrice`, is what makes the gesture reversible), keeping `label`, `qty`, `unitPrice` and
     any `source` / `key` / `repairKey` tag; `endOfStayComplementAmount` is the sum of the
     **non-offered** lines only.
10. **No new bucket, no new column, no migration.** Offering reuses the `offered` flag that already
    exists on `reservation_options` / `reservation_resources` / `reservation_custom_options`, and a
    plain `offered` field inside the end-of-stay detail JSON. Every downstream view (finance, compta,
    dashboard, « reste à percevoir ») therefore sees a smaller amount with no extra plumbing — the
    invariant `comptaCollected + remainingToPay === totalSejour` keeps holding by construction.
11. **The settlement block follows the total.** With everything offered the total is 0 € → the
    « Règlement » buttons disappear (there is nothing to collect) and the commit settles nothing.
12. **A collected complement is frozen, as today.** The arrival complement already marked
    `complementPaid = 1` is not re-priced by the SAS commit, so its lines cannot be offered from the SAS
    (existing rule, unchanged); the fiche stays the way to fix an over-collected stay.
    _Reading of 2026-11-16 (stabilisation loop t9, A9-2):_ the recap says so. Its lines of a collected complement are served
    `offerable: false` and read as stored whatever the draft's offered set (the dialog draws no « Offrir »), and the commit writes no
    « Offrir » on them (the dead `applyOfferedComplementExtras` call is gone). Before, the dialog offered the toggle, the commit answered 200
    with a recap « offered, billed 0 » and wrote nothing. Test `sas-arrival-collected-complement-not-offerable`. On the 2026-11-11 prod
    copy the replay moves 12 arrival plans (`offerable` true → false, no amount), approved by the owner on 2026-11-17.

### 3.4 Re-open

13. **Re-opening a committed SAS restores the offered state** from the reservation
    ([reopen-completed-sas.md](reopen-completed-sas.md)): an offered arrival extra reopens as
    « ✓ Offert », an end-of-stay line stored `offered: 1` reopens offered with its real price, and
    un-toggling it on a re-commit bills it again.
14. **Offered lines stay visible on the recaps.** The arrival recap lists the in-complement extras
    *including* the offered ones (struck through, 0 €) — otherwise a gesture could never be undone.

### 3.5 History

15. **The commit records the gesture** in « Historique des modifications » (§3.7 of
    [arrival-departure-sas.md](arrival-departure-sas.md)): offered lines appear in the complement detail
    the audit already renders, tagged « offert », so the fiche shows *what* was offered and *when*.

**Edge cases:**
- Offering every line of a recap → total 0 €, no « Règlement » block, commit writes the offers and
  settles nothing.
- Tourist tax alone left after offering everything else → the recap still shows a positive total (the tax)
  and the settlement buttons stay.
- An offered upsell (`ménage` / `linge de toilette`) followed by « Non merci » on its step → the option is
  removed; the offer disappears with it (nothing to offer).
- Re-committing a departure SAS after offering a mid-stay line → the line keeps its `source`/`key` tag and
  stays offered; the money it used to carry is not silently re-routed.
- A reservation whose complement is already paid → recap unchanged (no toggles on a frozen complement).

---

## 4. Architecture

> **Fat backend, thin frontend.** The client sends *intent* — which lines the operator offered — and the
> server resolves the prices, applies the `offered` flags, and recomputes both complement amounts. No
> total is ever trusted from the client (unchanged contract).

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | `arrivalComplementDetailFromReservation(r, { includeOffered })` adds a `ref` (`{ kind, id }`) to every line and, on demand, includes the offered in-complement extras (`amount: 0`, `originalAmount`, `offered: 1`). `commitArrivalSas` accepts `offeredExtras` (refs) + per-item `offered` on `complementItems` + `cleaningOffered` / `bathLinenOffered`; applies the flags and adjusts `complementAmount` by the exact real price of each line that changed state. `commitDepartureSas` accepts `offered` on the detail lines + on `extinguisherCharges`, stores them at 0 € with their real total verbatim in `originalAmount` (§3.1 rule 3.bis), and sums only the billed ones; `offeredArrivalExtras` applies the same arrival-row logic at check-out — but only after re-reading the recall condition itself, so a set sent while the arrival complement is not recallable is ignored rather than billing every offered line back (§3.2 rule 6.ter). |
| `server/src/domains/reservations/controllers/` | `server/src/plugins/sas/controller.js` | T | Ships `arrivalComplement` with the offered lines included (SAS-only flavour); forwards the new commit fields (validated/normalised) to the model. |
| `server/src/domains/pricing/utils/` | `server/src/plugins/sas/sasAudit.js` | T | Renders « (offert) » on the complement lines of the history diff. |
| `server/src/domains/reservations/routes/` | `server/src/domains/reservations/routes/reservations.js` | — | (none — same endpoints, additive payload) |
| `server/src/database.js` | — | — | (none — no schema change) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/` | `client/src/plugins/sas/ReservationSasDialog.jsx` | T | One `offered` set in the wizard state (keys `option:<id>`, `resource:<id>`, `custom:<id>`, `bed:<itemId>`, `cleaning`, `bathLinen`, `dep:<itemId>`, `depCleaning`, `ext:<repairKey>`, `carried:<i>`, `preserved:<i>` / `preservedDep:<i>`, and `<kind>:<id>` for a recalled arrival line); every recap line is built with its key + real price and rendered through the new `OfferableLine`; totals count offered lines as 0; the commit maps the set onto the new payload fields; re-open seeds the set from the reservation. |
| `client/src/components/` | `client/src/plugins/sas/OfferableLine.jsx` | C | Presentational row: « libellé : qté × PU = total » + an « Offrir / ✓ Offert » toggle, real price struck through when offered. Feature-local (SAS recap semantics). |
| `services/` | `client/src/services/reservationsApi.js` | — | (none — same endpoints) |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | MUI `Button`, `Stack`, `Typography` | Reused as-is. |
| **Created (new generic)** | — | `OfferableLine` stays feature-local: it encodes the SAS recap line grammar (`lineText` + offer toggle). If a second surface ever needs it, promote it to `client/src/components/`. |

### 4.3 API contract

Same endpoints, additive fields (no breaking change):

`GET /api/reservations/:id/sas`
- `arrivalComplement.detail[]` lines gain `ref: { kind: 'option'|'resource'|'custom', id }`, and — for
  the SAS payload only — the **offered** in-complement extras are now listed with
  `offered: 1, amount: 0, originalAmount: <real price>`.

- `arrivalSeed: { offeredKeys: string[] }` (arrival only; stabilisation loop t6, S6-3, 2026-11-16) — the keys of the in-complement lines already
  offered, by the recap's own key rule (pricing-components rule 85: `option:<id>` / `resource:<id>` for an article's first line,
  `option:<id>:<lineId>` for a later one, `custom:<id>`, `extraGuests:0`; the arrival SAS's own rows excluded). The dialog seeds its `offered`
  set from it, so a later line of an article offered on the fiche reopens offered under its own key and the commit keeps exactly that line
  offered (before: the dialog seeded `option:<id>` for every line, which the server reads as the article's first line).

`POST /api/reservations/:id/sas/arrival`
- `complementItems[]` gains `offered?: boolean` (bed-linen elements).
- `forceOverpayment?: true` (also on `/sas/departure`; loop t6, S6-4, 2026-11-16) — the commit is judged like every save of the stay
  (pricing-components rules 105, 107): offering a line a note paid with nothing left to absorb its money answers 409 `OVERPAID`
  (`overpaymentTtc`) and writes nothing; the dialog asks « Offrir · X à rembourser » / « Garder » and, confirmed, commits again with this flag
  (the `lineLowered` obligation opens). A paid line that leaves the stay answers 409 `LINE_PAID`.
  _Reading of 2026-11-16 (loop t7, UI7-2):_ the 409 `OVERPAID` of both commits also carries `overpaymentKeys: string[]`, the recap keys of
  the lines it offered that a note paid and that were not offered before; « Garder » takes exactly those keys out of the dialog's offered set,
  so the recap bills them again.
  _Reading of 2026-11-16 (loop t7, S7-1):_ a line a note paid that the `offered` set no longer names (« Offert » unticked) is billed again and
  comes back the fiche's way (pricing-components rule 109): its open `lineLowered` obligation closes, then the acompte and the solde not yet
  paid get back the credit the offer took off them. The preview plays the same write (rule 90.1). No new field.
- `offered?: [{ kind: 'option'|'resource'|'custom'|'extraGuests', id: number, lineId? } | { kind: 'upsell', key: 'cleaning'|'bathLinen' }]`
  — ONE input since 2026-11-15 (pricing-components rule 14; it replaces `cleaningOffered`, `bathLinenOffered` and `offeredExtras`): an
  upsell ref activates the upsell billed 0 €; the line refs are the authoritative offered set for the pre-existing in-complement extras
  (absent list = leave every flag untouched).

`POST /api/reservations/:id/sas/departure`
- `endOfStayComplementDetail[]` gains `offered?: boolean`.
- `extinguisherCharges[]` gains `offered?: boolean`.
- `offeredArrivalExtras?: [{ kind, id, lineId? }]` — same contract as `offeredExtras`, applied to the recalled
  arrival complement. **Sent only when the recap recalled that complement** (§3.2 rule 6.ter); the
  server ignores it otherwise, so an omitted or stale field can never bill an offered line back.

---

## 5. Data model

**No migration.** The change reuses existing storage:

| Table / column | Use |
|---|---|
| `reservation_options.offered`, `reservation_resources.offered`, `reservation_custom_options.offered` | 1 = offered; the row's `totalPrice` is 0 (catalogue) / derived 0 (custom). |
| `reservations.complementAmount` | Decreased by the real price of each newly-offered arrival line, increased back when un-offered. |
| `reservations.endOfStayComplementDetail` (JSON) | A line may carry `offered: 1` with `amount: 0`, its `unitPrice` / `qty` intact **and `originalAmount` = the real total** — that last field is what makes the gesture reversible (§3.1 rule 3.bis); the quantity and unit price are wording, not price. |
| `reservations.endOfStayComplementAmount` | Sum of the **billed** lines only. |

## 6. UI / UX

- **Recap line**: the label + price stay on the left, an « Offrir » text button sits on the right. Offered
  → the button reads « ✓ Offert » (filled, `success`), and the amount is rendered `text-decoration:
  line-through` with a « 0 € » next to it.
- **Mobile (`xs`)**: label and toggle share the row (`flexWrap`), the toggle keeps a ≥ 44 px touch target;
  no horizontal scroll. Desktop: same row, toggle right-aligned.
- The « Règlement » block and the total are unchanged apart from following the new total.
- No new loading / empty / error state.

## 7. Test plan

### Server unit tests (`server/src/tests/`)
- [x] `sas-offer-complement-lines.unit.test.js` (new, 20 tests):
  - arrival commit with `offeredExtras` → row `offered = 1`, `totalPrice = 0`, `complementAmount` reduced
    by exactly the line's real price;
  - un-offering on a re-commit restores the amount (lossless round-trip);
  - `complementItems` with `offered: true` → custom line stored `offered = 1`, amount preserved, not
    counted in `complementAmount`;
  - `cleaningOffered` → the catalogue option is activated (`inComplement = 1`, `sasArrivalOrigin = 1`) at
    `totalPrice = 0`;
  - departure commit with an offered detail line → stored `offered: 1, amount: 0`,
    `endOfStayComplementAmount` counts only the billed lines;
  - offered extinguisher charge → priced then zeroed, real price kept in the line;
  - `offeredArrivalExtras` at check-out → arrival row offered + `complementAmount` reduced;
  - the tourist-tax line is never touched by an offer;
  - `buildArrivalComplementDetail(id, { includeOffered: true })` lists offered lines at 0 € with their
    `originalAmount`, and the detail still sums to `amount`;
  - **(2026-08-29)** a departure commit whose arrival complement is worth 0 € leaves every offered line
    offered — an empty `offeredArrivalExtras` bills nothing back;
  - **(2026-08-29)** a departure commit on a *recalled* complement still un-offers a line absent from
    the set (the guard costs nothing);
  - **(2026-08-29)** an offered detail line with no unit price stores its real total in
    `originalAmount`, and a re-commit that withdraws the gesture bills it at that price again;
  - **(2026-08-29)** an offered line worth 0 € keeps its quantity;
  - **(2026-08-29)** a carried mid-stay line whose `qty × unitPrice` disagrees with its total by a cent
    (2 × 16,67 € for 33,33 €) comes back at **33,33 €**, not 33,34 € (rule 3.bis);
  - **(2026-08-29)** re-sending a stored offered row verbatim keeps its `originalAmount` — the write is
    idempotent, so no refactor can silently zero a price.
- [x] Full server suite green.
- [x] `sas-arrival-paid-line-judged` (4) and `sas-departure-paid-line-judged` (3) — pricing-components rule 107 c, d (stabilisation loop
      t6 S6-3, S6-4; t7 UI7-2, UI7-3): the re-open seed names the exact line, both commits judge a paid line offered (409 `OVERPAID` naming
      it in `overpaymentKeys`, nothing written; confirmed with `forceOverpayment`), the controllers answer the 409 and record no history.
- [x] `sas-arrival-paid-line-unoffered` (4) — pricing-components rule 109 (stabilisation loop t7 S7-1): « Offert » unticked on a card-paid
      line at the arrival SAS closes its obligation (plan paid) or asks the solde again (solde unpaid), Σ unchanged; the kept seed and the
      preview move nothing.

### Client tests (vitest, `components/sas/__tests__/ReservationSasDialog.test.jsx`)
- [x] Arrival recap: « Offrir » on a bed-linen line → total drops, commit sends
      `complementItems[].offered = true`.
- [x] Arrival recap: offering a pre-existing extra → commit sends its `ref` in `offeredExtras`.
- [x] Departure recap: offering the « Ménage de fin de séjour » line → total drops, commit sends
      `offered: true` on that detail line.
- [x] Departure recap: offering a recalled arrival line → commit sends `offeredArrivalExtras`.
- [x] No toggle on the « Taxe de séjour » line (both recaps).
- [x] Everything offered → the « Règlement » block is gone.
- [x] Re-open: a stored offered line reopens « ✓ Offert ».
- [x] **(2026-08-29)** Departure recap on an arrival complement worth 0 € → the commit omits
      `offeredArrivalExtras` entirely.
- [x] **(2026-08-29)** Re-open: an offered *preserved* check-out line shows its real price, and
      withdrawing the gesture sends `qty`, `unitPrice` and the real `amount` back (rule 3.bis).
- [x] `ReservationSasDialog.arrival-seed` (2) — the arrival seed read from `arrivalSeed.offeredKeys` (loop t6 S6-3, 2026-11-16).
- [x] `ReservationSasDialog.paid-line-offer` (4) — the paid-line 409 at the arrival and at the departure: confirmed commits again with
      `forceOverpayment`; « Garder » bills the named line again and commits nothing (loop t6 S6-4, loop t7 UI7-2 / UI7-3, 2026-11-16).

### Manual UI verification
- [x] Arrival + departure SAS run in the browser at `xs` and desktop widths, screenshot in the PR.

### 7.bis Noted in review

- §4.2's list of offer keys had drifted: it predated `preserved:<i>` / `preservedDep:<i>` and named an
  `arr:` prefix the code never builds. Corrected in the same pass.
- An earlier draft of this fix kept the real price recoverable as `qty × unitPrice` and recorded, here,
  that re-deriving it was safe because « linen items, repair amounts and `buildMidStayLine` all produce
  ≤2-decimal unit prices with `amount = qty × unitPrice` ». **That was false** — `buildMidStayLine`
  emits `{ qty: 2, unitPrice: 16.67, amount: 33.33 }` — and the drift it dismissed was reachable with an
  ordinary two-decimal price. Rule 3.bis is the answer; the note stays as the reason the rule is worded
  « stored, never re-derived ».

## 8. Out of scope

- Offering the **taxe de séjour** (decided: never — it is owed to the commune).
- A global « tout offrir » button (line-by-line was chosen; offering N lines is N taps).
- Any change to the accounting routing, the caisse-interne treatment, or the settlement buttons
  themselves.
- Offering lines of a complement already marked paid (fiche territory).
- A « raison du geste » free-text field (not asked; the history already records what was offered).

## 9. Open questions

- **An offered line carried from mid-stay does not survive a fiche save or a note settle** (raised in
  review 2026-08-29, verified to behave identically on `master` — pre-existing, not a regression of
  rule 3.bis). `settleMidStayNote` / `cancelMidStayNote` / `adjustMidStayNote` rebuild every
  `midStayExtra` line through `buildMidStayLine` and filter on `amount > 0`, which drops an offered line
  along with its `offered` flag and its `originalAmount`; `syncMidStayComplement` re-derives them from
  the engine. So the gesture is lost on those paths, which rule 3 promises it is not. Needs its own fix.


Resolved during scoping (2026-08-17, issue #429):
- **Portée** → **line by line** on both recaps (rejected: one global « Offert » settlement button).
- **Modèle** → **lines at 0 €** with the real price kept (rejected: a new « offert » status column with
  the amount preserved — it would have needed every finance view to learn a new state).
- **Taxe de séjour** → **never offerable** (rejected: host absorbs it and marks it collected).
- **Check-in too?** → **yes, both SAS** (the same gesture exists at the door on arrival).
