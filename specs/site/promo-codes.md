# Promo codes on the website

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/promo-codes` _(Claude-managed)_ |
| **Created** | 2026-12-12 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for review** | [`docs/specs/2026-12-12-promo-codes.html`](../../docs/specs/2026-12-12-promo-codes.html) (interactive) |

---

## 1. Context

GuestFlow has no promo code. The only ways to lower a price are the operator's own discounts on a fiche
(the stay discount line, [devis-discount-line.md](../devis/devis-discount-line.md); line discounts and « Offert »,
[pricing-components.md](../pricing/pricing-components.md) rules 14, 39) and « Offert » on a voucher. A time-boxed
commercial offer (« -15 % ce week-end avec NOEL25 ») cannot be run on the site.

The site sells three things, each through its own plugin and its own price path:

- **a stay** — `website-booking`: `/public/v1/quote` and `/booking-requests` price through the core
  `utils/directQuote.js` `buildEngineQuote`, then `devisModel.create` stores the devis; payment links read the stored devis;
- **a gift voucher** — `gift-vouchers`: `offerService.priceRequest` / `createOrder` / `repriceOrder`, the voucher is
  issued once paid, its VAT is due at the sale (single-purpose voucher, [gift-vouchers.md](../gift-vouchers/gift-vouchers.md) rules 43-44);
- **a nordic-bath session outside a stay** — `hourly-resources`: `publicSessionService.compose` / `confirm` / `paid`,
  booked as a standalone sale, invoiced through Qonto.

No SDK seam lets one plugin change another plugin's price; the nearest analogue is the `prepaid` seam (SDK 2.33.0):
an opaque field of the public request judged by whichever plugin declares its source.

## 2. Goal

The operator creates in GuestFlow a promo code — a percentage or an amount, valid from a date and time to a date and
time, for stays, gift vouchers and/or bath sessions (all of them or a chosen few) — and a visitor types it on the site
to pay less. Adding a property, a resource or, later, a new thing sold on the site needs no change to the promo codes.

## 3. Functional rules

### A promo code

1. **A code** is `{ code, mode: 'percent' | 'amount', value, startsAt, endsAt, maxUses?, targets, note? }`.
   - `code`: 3–20 characters, letters A–Z, digits and `-`, stored upper-case, **unique** among all codes (deleted ones
     included while they have uses); typed case-insensitively on the site, spaces around ignored. « Générer » proposes
     8 characters without look-alikes (0/O, 1/I), drawn with the system's cryptographic generator (never `Math.random`).
   - `percent`: `0 < value ≤ 90`, at most two decimals. `amount`: `0 < value ≤ 10 000 €`, to the cent.
   - `startsAt < endsAt`, both a **Paris wall-clock** date and time (`YYYY-MM-DD HH:MM`), compared with
     `utils/localDate.js` `localNow()` (server-timezone spec). Start may be in the past (immediate), end may not be.
   - `maxUses`: empty = unlimited, else an integer ≥ 1.
   - `note`: free internal text (« Newsletter de Noël »), never shown on the site.
2. **Targets.** A code names one or more **target kinds** among those the live plugins declare (rule 19): today
   `lodging` (stays, items = properties), `voucher` (gift vouchers, items = **content** campaigns only, rule 13) and
   `session` (bath sessions outside a stay, items = hourly resources). For each kind chosen: **all** items — including
   those created later — or a **selection** of items. At least one kind is required.
3. **State**, computed by the server from the clock: « À venir » (before `startsAt`), « Actif », « Terminé »
   (after `endsAt` or `maxUses` reached — then « Épuisé »), « Désactivé » (operator switch, reversible).
4. **Editing.** While a code has **never been used** (no use held, confirmed or released), everything is editable. Once used, only `endsAt`, `maxUses` (not below the
   uses already counted), `note` and the switch stay editable — even once every use was given back, so a late payment still
   finds its code: the code, mode, value and targets that sold are frozen (the dialog freezes them on `deletable = false`, the server's `everUsed`, so a code whose only use was given back opens frozen too — loop dec3 money-8)
   (the server refuses with a French message naming the field). A code is **deleted** only while it has no use;
   otherwise « Désactiver ».

### Using a code (site)

5. **One code per transaction.** A stay request, a voucher order or a session order carries at most one code; typing a
   second replaces the first. A code never combines with another code.
6. **Validity is judged at the moment of the request**: the quote / price call (shown to the visitor) and again when
   the devis, voucher order or session order is **created** (authoritative). A transaction created inside the window
   keeps its discount afterwards — through the payment link, its expiry and renewal, the devis acceptance and
   conversion — even if the code has ended or been disabled since.
7. **Refusals** (bilingual, inline under the field, the rest of the form untouched): unknown code ; not yet valid
   (« Ce code sera valable à partir du 20/12 à 9 h ») ; ended ; « plus disponible » (exhausted or disabled) ; not for
   this product (« Ce code ne s'applique pas à ce logement / à ce bon / à cette séance »). A refused code never blocks
   the purchase: the visitor removes it or carries on without it.
8. **Amount.** `percent`: `round(base × value / 100)` to the cent, half up. `amount`: the value, **capped at the
   base** (decision A1, 2026-12-12): a code worth more than the purchase makes it **free** and the code is **spent** —
   the remainder is lost, never kept as a credit. The tourist tax is never in the base, so a free stay still asks it. The discount is shown as its own negative line
   « Code NOEL25 (−15 %) » / « Code NOEL25 » just above the total, on the site recap, the devis PDF and the invoice.
9. **Counting uses** (`maxUses`). A use is **held** when the devis / order is created (in its transaction, so two
   visitors cannot both take the last use), and **released** when that devis is refused or deleted (an unpaid devis keeps it, even past its validity: the payment is asked again from the fiche; the operator may release it by hand), or
   the order is abandoned or expires unpaid. A held use becomes **confirmed** when the stay is converted, the voucher
   issued or the session paid. The counter shows confirmed + held (decision A2, 2026-12-12). Before counting, each held use
   is checked with its seller (`stillHeld`, rule 19): a devis deleted, a voucher order
   gone (unpaid orders are purged after 7 days), a session order lapsed or owed back gives its use back — this also covers what
   happened while the plugin was off. A use given back and then converted, issued or paid late is counted again, confirmed,
   with its original discount.
   _Implementation notes (2026-12-12)._ « Abandoned » is the order's own life: a voucher order unpaid after 7 days (the purge of stale orders) or a session order whose 15 minutes ended (`lapse`); the voucher's
   payment link may be renewed within those 7 days (rule 6), so its use is held for them. A payment that comes after the use was given back counts it again, as confirmed, from the discount the order stored — the
   code is never judged a second time (`confirm(ref, subject, counted)`).
10. **Field on the site.** A « Code promo » link opening a field, on the booking drawer's recap, the gift voucher form
    and the session form, shown only while at least one code is « Actif » for that target kind (decision A3, 2026-12-12).
    The public catalogue exposes `promoCodeTargets: ['lodging', …]`, never the codes themselves — in the answers the field sits beside: the stay's quote, the voucher offer, the session quote.
11. **Abuse.** The plugin counts refused codes per visitor (by IP, in memory — a restart only gives a visitor their tries
    back): after 10 refused codes in 10 minutes the visitor gets « Trop d'essais, réessayez dans quelques minutes » for that
    field only. The request itself stays under the public per-visitor limits (`public-request-abuse-and-grouping`).
    A purchase with nothing to discount (a zero base) is refused like a code that does not cover it.

### Per target

12. **Stay (`lodging`).** The code fills the stay's **existing stay discount line** (`stayDiscountMode/Value/Label`,
    [devis-discount-line.md](../devis/devis-discount-line.md)) with the label « Code NOEL25 »: same base (accommodation,
    extra-guest surcharge, options and resources sold with the stay), same VAT split, same tourist-tax effect, same PDF
    line, same accounting, same deposit and balance — nothing new downstream. The operator may still edit or remove that
    line on the fiche afterwards (the use stays counted and traced with its original amount). An amount code that takes the
    whole base is stored as 100 %, so the stay stays free when the operator edits it later. Item check: the stay's
    property (a composed stay: every property of it must be allowed).
13. **Gift voucher (`voucher`).** Only **content** vouchers (campaign kind `resource`, e.g. a bath) take a code; **amount**
    vouchers (`lodging` kind) never do (decision 2026-12-12: a 100 € voucher paid 80 € would book 100 € never received).
    The voucher keeps its **full content and face value**; only the price paid falls. The order stores
    `discountCents` + `promoCode`; the paid amount = face value − discount. Books, VAT at the sale and the Qonto invoice
    use the **paid** amount (the discount shared over the order's VAT lines, largest remainder); the redemption ledger
    and the « Mon bain » use page keep the face value and contents. **Paid 0 €** (rule 8): no payment link; the voucher
    is issued at once when the order is created, books and VAT at 0, no Qonto invoice (an invoice is refused at 0), the
    use confirmed. An order whose contents became cheaper than its discount before payment is issued at once in the same way
    rather than given a 0 € link; cancelling a voucher paid 0 € owes no refund.
14. **Bath session (`session`).** The discount is applied in `compose()` on the session's lines (base: every line the
    visitor pays, equipment included), stored on the order (`promoCode`, `discountCents`) and **re-applied from the
    order** in `paid()` without re-judging the window (rule 6). The standalone sale carries it as line discounts
    (`standalone_sale_lines.discountCents`, today always 0), the Qonto invoice as its `discount`, the journal on the net.
    A session paid with a gift voucher takes no code. **Due 0 €** (rule 8): no payment link; `confirm()` books the
    session at once (no tender), the sale at 0 with its line discounts, no Qonto invoice, the use confirmed.

### Back office

15. **Page « Codes promo »** (main nav entry « Codes promo » while the plugin is live, decision A4, 2026-12-12): one card per code — code, value, window, targets in
    words (« Séjours : Gîte · Bains »), state chip, « 12 / 50 utilisations », total discount granted; finished codes
    behind « Afficher les terminés (n) » like the vouchers page. Create / edit in a `FormDialog` (full-screen on
    mobile), field refusals from the server on type.
16. **Uses of a code**: opening a code lists its uses (date, what was bought with its number — « Réservation 22412 »,
    « Bon B-3F8K… », « Séance du 21/12 » — client, discount, held / confirmed / released), each linking to the fiche.
17. **On the fiche / order**: the stay discount line already shows « Code NOEL25 »; the voucher and the session fiche
    show « Code promo NOEL25 : −12,00 € » in their price block.

### Plugin and extensibility

18. **Plugin `promo-codes`** (off by default). Off → no field on the site, no page, no code judged; transactions already
    made keep their discounts (they are stored on the devis / order / sale, not read from the plugin). Removal follows
    [plugin-removal-resilience.md](../plugins/plugin-removal-resilience.md): its tables go, the stored discounts stay.
19. **Generic seam (SDK 2.78.0).** Each **seller** plugin declares what can be discounted, the promo plugin decides —
    neither names the other:
    - `ctx.promoTarget({ kind, label, items(), stillHeld?(ref) })` — declared by `website-booking` (`lodging`, properties),
      `gift-vouchers` (`voucher`, content campaigns), `hourly-resources` (`session`, hourly resources). `items()` reads
      the live catalogue, so a new property or resource appears in the code form by itself.
    - `ctx.promoCodes({ judge, hold, confirm, release, activeKinds })` — declared once, by `promo-codes` (`activeKinds()` feeds the catalogue's `promoCodeTargets`).
    - Core module `coreModule('promoCodes')` (`utils/promoCodes.js`), what sellers call:
      `judge({ kind, itemIds, code, baseCents })` → `{ ok, code, mode, value, discountCents, label }` | `{ ok:false, status, code, message }`;
      `hold({ … , ref })` inside the seller's transaction; `confirm(ref, subject?, counted?)`; `release(ref, reason)`; `targets()` for the
      catalogue; `declaredTargets()` for the code form; `unavailable(lang)`, `projectionOf(answer)`, `refusalOf(answer)` for the seller's answer. `judge` also takes `applicable: false` — the seller knows its
      product takes no code (an amount voucher): the code is refused as « ne s'applique pas à ce bon ». With no provider live, `judge` answers `{ none: true }` and the seller prices as today (a typed code is then said
      « plus disponible »).
    A future seller (another activity, a shop) declares one `promoTarget` and calls the core module: no change to the
    promo plugin.

20. **A buyer's own use is not counted against them (2026-12-25, loop dec3).** `judge` and `hold` accept `ref`; `evaluate` leaves the live use of that `ref` out of the count, so the holder of a code's last use keeps it. The website request judges with `lodging:<id>` when the open quote of the same address and stay answers to the `publicToken` the request carries, and `/quote` does the same when its body carries the token of the open quote of this same stay (same property and dates, not converted, nothing paid; the drawer keeps sending its pending token, which spares nothing once the stay changes); anyone without the token is judged as a newcomer and still refused. Voucher and session orders create a new order on each submit and do not pass a `ref`.

**Edge cases:**
- Code typed in lower case with spaces → accepted (normalised).
- Window ends between the quote and the request → the request is refused on the code only (rule 7), price shown again without it.
- `maxUses` reached by another visitor between quote and request → same.
- Fixed amount larger than the purchase → capped at the base, purchase free, remainder lost (rule 8); the line shows the capped amount.
- Stay request refused by the operator → use released; same code still usable by others.
- Operator removes the « Code » line on the fiche → price without discount; the use stays confirmed/held with its original amount (statistics show what was granted at the time).
- Composed stay with one property outside the selection → refused « ne s'applique pas à ce logement ».
- Platform stay → never (the site only makes direct devis; the stay discount is refused on platform sales anyway).
- English site → refusals and line label in English (« Code NOEL25 (−15%) »).
- Property or resource deleted → removed from every selection; a code left with an empty selection for a kind loses that kind.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/version.js` | T | `ctx.promoTarget`, `ctx.promoCodes` (validation, one provider), SDK 2.78.0 |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/index.js` | T | Allows `coreModule('promoCodes')` |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/promoCodes.js` | C | Core registry: targets of live sellers, delegates judge/hold/confirm/release to the live provider, `{ none: true }` when absent |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/directQuote.js` | T | `buildEngineQuote` takes an optional `stayDiscount` (from a judged code) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/standaloneSale.js` | T | `sell({ discount })` writes a line discount (shared, largest remainder) instead of the hard 0, as a deduction of the line's components too; net totals and VAT on the net |
| `server/src/plugins/promo-codes/` | `server/src/plugins/promo-codes/index.js`, `server/src/plugins/promo-codes/manifest.json` | C | Registers migrations, routes, provider, nav; changelog FR |
| `server/src/plugins/promo-codes/` | `server/src/plugins/promo-codes/migrations.js` | C | Tables `promo_codes`, `promo_code_targets (codeId, kind, itemId NULL=all)`, `promo_code_uses (codeId, kind, ref, discountCents, state held/confirmed/released, at)` |
| `server/src/plugins/promo-codes/` | `server/src/plugins/promo-codes/model.js` | C | CRUD, uses counters, frozen-field checks |
| `server/src/plugins/promo-codes/` | `server/src/plugins/promo-codes/rules.js` | C | Pure: normalise, validate a code, state from clock, amount (percent half up, amount capped at the base), refusal texts FR/EN |
| `server/src/plugins/promo-codes/` | `server/src/plugins/promo-codes/provider.js` | C | judge / hold (transactional cap check) / confirm / release |
| `server/src/plugins/promo-codes/` | `server/src/plugins/promo-codes/controller.js`, `server/src/plugins/promo-codes/routes.js` | C | Admin API `/api/plugins/promo-codes` (list, create, update, delete, disable, uses, generate) |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/controllers/publicQuoteController.js`, `server/src/plugins/website-booking/controllers/publicBookingRequestController.js`, `server/src/plugins/website-booking/publicInputValidation.js`, `server/src/plugins/website-booking/publicProjections.js`, `server/src/plugins/website-booking/index.js` | T | Accepts `promoCode`, judges, fills the stay discount, holds in the devis transaction; refusal; quote line; `promoTarget('lodging')`; catalogue `promoCodeTargets` |
| `server/src/domains/devis/models/` | `server/src/domains/devis/models/devisModel.js` (or the devis lifecycle hooks used by `prepaid`) | T | Confirm on conversion, release on refusal/deletion/lapse — same call sites as `prepaid` settle/release |
| `server/src/plugins/gift-vouchers/` | `server/src/plugins/gift-vouchers/offerService.js`, `server/src/plugins/gift-vouchers/issuance.js`, `server/src/plugins/gift-vouchers/books.js`, `server/src/plugins/gift-vouchers/invoicing.js`, `server/src/plugins/gift-vouchers/migrations.js`, `server/src/plugins/gift-vouchers/index.js` | T | `promoCode` on price/order (content campaigns only), order + voucher `discountCents`/`promoCode`, paid amount in books/invoice, face value in ledger; confirm at issue, release on abandon; `promoTarget('voucher')` |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/publicSessionService.js`, `server/src/plugins/hourly-resources/promoDiscount.js`, `server/src/plugins/hourly-resources/outsideOffer.js`, `server/src/plugins/hourly-resources/ficheModel.js`, `server/src/plugins/hourly-resources/invoicing.js`, `server/src/plugins/hourly-resources/migrations.js` (order columns), `server/src/plugins/hourly-resources/index.js` | T/C | Discount applied on the composition (`promoDiscount.withDiscount`), stored on the order, re-applied in `paid`, `bookOutside({ discount })`, the fiche's code line, invoice discount accumulated per VAT group; `promoTarget('session')` |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/plugins/promo-codes/` | `client/src/plugins/promo-codes/index.js` | C | Plugin module: route `/codes-promo`, nav item « Codes promo » |
| `client/src/plugins/promo-codes/` | `client/src/plugins/promo-codes/PromoCodesPage.jsx` | C | `PageActionBar` + `DataPageScaffold`, cards, « Afficher les terminés » |
| `client/src/plugins/promo-codes/` | `client/src/plugins/promo-codes/PromoCodeDialog.jsx` | C | `FormDialog`: code + Générer, % / €, value, start/end date+time, max uses, targets (kind → tous / sélection), note; server refusals |
| `client/src/plugins/promo-codes/` | `client/src/plugins/promo-codes/PromoCodeUsesDialog.jsx` | C | Uses list with links |
| `client/src/plugins/gift-vouchers/`, `client/src/plugins/hourly-resources/` | voucher detail, `client/src/plugins/hourly-resources/OutsideBookingPage.jsx` | T | « Code promo NOEL25 : −x € » row in the price block |
| `client/src/plugins/` | `client/src/plugins/index.js` | T | Registers the client module |
| `client/src/plugins/sdk/` | `client/src/plugins/sdk/index.js` | T | Exports `DataPageScaffold` lazily (`inte-performance` rule 4: the SDK is in the initial bundle, a static re-export cost 1.7 kB gzip on every first load) |

**Component reuse declaration:** consumes `PageActionBar`, `DataPageScaffold`, `FormDialog`, `ConfirmDialog`,
`StatusBadge`, the existing date and time fields; creates none shared (the target picker stays local until a second user).

### 4.3 API

- Admin: `GET/POST /api/plugins/promo-codes`, `PUT/DELETE /api/plugins/promo-codes/:id`,
  `GET /api/plugins/promo-codes/:id/uses`, `GET /api/plugins/promo-codes/generate`, `GET /api/plugins/promo-codes/targets`.
- Public (`/public/v1`, all optional field `promoCode`): `POST /quote`, `POST /booking-requests`, voucher price / order,
  session quote / confirm. Answers add `promo: { code, label, discountCents }` or `promoRefusal: { code, message }`; a voucher price also answers `discountCents` and `dueCents` (the face value stays `totalCents`); a voucher or a
  session made free answers `free: true` (a session also `booked: true`, its day and hours) instead of a payment address; a code refused with the request is a 422 `PROMO_*` with `details[0].field = 'promoCode'`.
- WordPress connector `guestflow-booking` **1.35.0**: field in `blocks/booking`, `blocks/gift-voucher`,
  `blocks/session-booking`; `promoCode` added to the proxy whitelists (`voucher_fields`, session routes); FR changelog;
  version bumped in the three places.

## 5. Data model

New plugin tables only (rule 19) plus:
- `gift_voucher_orders`, `gift_vouchers`: `promoCode TEXT NULL`, `discountCents INTEGER NOT NULL DEFAULT 0`
  (existing rows 0; `amountCents` stays the face value).
- `resource_session_orders`: `promoCode TEXT NULL`, `discountCents INTEGER NOT NULL DEFAULT 0`.
- Reservations: nothing new — the stay discount columns carry it; the use row links the devis id.
No existing data changes. CHANGELOG `migration` fragment for the new columns.

## 6. UI / UX

See the interactive summary. Back office: list of cards (mobile: one column; actions as text buttons on the card, wrapping), dialog
full-screen on `xs`, date and time side by side on `sm+`, stacked on `xs`. Site: a discreet « Code promo » link →
field + « Appliquer » (44 px), success shows the negative line and « Retirer » ; refusal inline in `error` colour.

## 7. Test plan

- _Delivered 2026-12-12 — server: 8 files, 70 tests (`rules`, `provider`, `reconcile`, `controller`, `lodging`, `voucher`, `session` in `plugins/promo-codes/tests/`, `promo-codes-sdk-seam` in `tests/`); client Vitest: 4 files, 16 tests (page, dialog, voucher detail, connector); the API-level E2E is the removal matrix (the plugin's `removalSeed`) — no browser spec of its own._
- Server unit (`promo-codes.*.unit.test.js`, one file per subject): rules (normalise, validation, state from clock,
  amounts and 1 € floor, frozen fields), provider (cap held in transaction, release, confirm), lodging (quote = devis =
  deposit = PDF line, refusals, composed stay), voucher (face value kept, books/invoice on paid, amount campaigns
  refused), session (compose/paid parity after window end, invoice discount), seam (`{ none: true }` when off),
  removal seed.
- Client Vitest: dialog refusals and target picker, page states.
- E2E: create a code, use it on the three public endpoints (API-level), plugin removal matrix.
- Manual: the three site forms on mobile and desktop; English site.

## 8. Out of scope

- Codes typed by the operator on a fiche, the shop of the guest app, the SAS (open decision A4 for later).
- Restricting a code to stay dates, a minimum purchase, one use per e-mail, automatic newsletters.
- Amount gift vouchers (rule 13).
- Platform channels (Airbnb, Booking…).

## 9. Open questions

None.

### Resolved

- A1 (2026-12-12): a fixed amount above the purchase makes it free and the code is spent (no credit kept); the tourist tax stays due.
- A2 (2026-12-12): a use is held at the request / order and released when abandoned or refused.
- A3 (2026-12-12): the site field shows only while a code is active for that product.
- A4 (2026-12-12): main nav entry « Codes promo ».
- Earlier the same day: content vouchers keep their full content (amount vouchers excluded); one code per transaction, optional cap; the code fills the existing stay discount line; targets by kind then all / selection.
