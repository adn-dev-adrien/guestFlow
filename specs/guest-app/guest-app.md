# Guest app « Mon séjour » — booklet, gate, Soliomap and in-stay shop

| Field | Value |
|---|---|
| **Status** | Implemented — rules 1-64 (2026-11-09) and rules 65-113 (pricing-components PR C and its stabilisation loop, 2026-11-20), rule 115 (cleaning once per stay, 2026-12-05; `midStayOrderCommit` was removed by C30, 2026-11-13); ships in **4.2.0** — approved 2026-11-04 |
| **Split with** | `guestflow-plugin-guest-app`: rules 1-9, 9bis, 10, 11, 11bis, 11ter, 11quater, 12-15, 15bis, 16-27, 27bis, 28-37, 37bis, 37ter, 37quater, 38, 38bis, 39-41, 41bis, 41ter, 42-44, 44bis, 45-112, 114-121, 130-132 |
| **Branch** | `claude/granja-estival-app-spec-77uvgj` (spec) — implementation base `master` (`inte/plugins` retired 2026-11-13) |
| **Created** | 2026-11-04 |
| **Author** | Adrien |
| **Related PR** | (slice A: link once opened) |
| **Mock-ups** | `guest-app-maquettes.html` — folded into this spec and deleted 2026-11-26 (git history) |
| **Review boards** | `guest-app-planches.html` (folded into this spec and deleted 2026-11-26, git history) — v5 (2026-11-06): stock per article, delivered or picked up, studio read from GuestFlow, tablet / desktop — validated 2026-11-08, slices F-G unblocked |
| **Plan** | _(the implementation plan was deleted 2026-11-26: it was a finished slice-by-slice checklist; its lasting facts — SDK hooks, core modules, file map — are in §4)_ |
| **Builds on** | `public-api.md`, `wordpress-plugin.md` (catalogue projections), `gate-access-sowel-connector.md` (gate keys, incl. the `stay` block of rule 4b), `mid-stay-extras-on-locked-fiche.md` + `mid-stay-extras-to-end-of-stay-complement.md` (the end-of-stay bill), `online-payments-qonto.md` + `payment-link-lifecycle.md` (card payment), `resource-hourly-scheduling.md` (nordic bath slots), `pwa-push-notifications.md` (staff push) |

> **Reviewed 2026-11-26 (spec reorganization).** Rule 11bis lists the `home` (Domotique) module that `server/src/plugins/guest-app/modules.js:19` defines; header: plan row and the retired `inte/plugins` reference updated.

> Code references below were written against `inte/plugins` (retired 2026-11-13; everything is on `master` now),
> the branch whose public API the WordPress site used then. In code and data the second lodging is **L'Estiva** (property #2) — La Granja
> is property #1.

---

## 1. Context

Guests of La Granja and L'Estiva today receive a **paper welcome booklet**, gate instructions by email
(J-7 / J-2, `{{gateAccessCode}}` / `{{gateAccessUrl}}`), and discover the estate's surroundings through
**Soliomap** — a separate web app at `map.domainesolio.com` presenting things to do around the domain.

Three gaps:

1. **Nothing centralises the guest's tools.** The gate link sits in an email, Soliomap is a URL nobody
   remembers, the booklet is paper (not translated, not updatable, lost under a magazine).
2. **A guest cannot buy anything during the stay without finding the operator.** Extra nordic-bath time,
   drinks, local products, breakfast… all exist in the GuestFlow catalogue (options + resources, per-property
   prices) and the fiche already accepts mid-stay additions (`midStayExtrasWindow.js`), but only the operator
   can enter them, and they are collected at the departure SAS only.
3. **No public API reads an existing stay.** `/public/v1/**` (plugin `website-booking`) is server-to-server,
   behind a shared key held by the WordPress proxy (`requirePublicApiKey.js`); the only guest capability
   token is a devis' `publicToken`. A phone in a guest's hand cannot carry that shared key.

And on the payment side: `payment_links.type` already allows `complement` (`schema.sql:271`), but
`ensurePaymentLink` refuses it (`paymentRequestService.js:55,121`) and `applyPaidEffect` has no complement
branch (`paymentPollRunner.js:46-145`) — **paying a supplement online is not wired today**.

Competitor products (Duve, Enso Connect « Boarding Pass », Touch Stay, Guesty Guest App, Hostfully,
GetWelcom, WelloGuest) converge on the same shape: a **no-download web app** opened by link or QR, a
**personalised home** (name, dates, countdown), the **digital guidebook**, **smart-lock / gate access**
and **upsells with photos**, the upsell unlocking only for the identified stay.

## 2. Goal

A guest of La Granja or L'Estiva scans the QR code in the lodging and gets, on phone, tablet or computer, a
beautiful installable app that opens the gate, gives the welcome booklet, opens Soliomap, and lets them order
and pay — by card right away or on their end-of-stay bill — extra nordic-bath time, drinks and any other
supplement GuestFlow sells, at GuestFlow's prices. The operator edits the booklet in a dedicated web app and
is pushed every order.

## 3. Functional rules

### 3.B Home
### 3.F In-stay shop
### 3.J App shell, install, look & feel
113. **Readings of 2026-11-16 on a paid card order given back on a live stay and on an early check-in mark** _(stabilisation loop t5, A5-1 and
    S5-6; readings of rules 87, 110 a)_. (a) **A paid card order given back on a live stay is owed back, on any channel.** Its money was taken by
    the establishment (the Qonto link), never by the platform: its line offered on a Booking or Airbnb stay asks the trop-perçu confirmation (409
    `OVERPAID`) and then holds the `lineLowered` refund, as on a direct stay (`pricing-components.md` rule 104 c, loop t5 reading). Its note is
    never cancelled (409 `NOTE_PAID_ONLINE`): the money is given back through the register. Tests: `sale-paid-line-lowered-credited`,
    `sale-paid-card-note-kept`. _Reading of 2026-11-16 (loop t6, A6-2):_ nor adjusted — « Modifier la note » refuses a new amount or « Caisse
    interne » on a note paid online (`method 'card'`: an app or shop card order, a payment link) with the same 409 `NOTE_PAID_ONLINE`; only its
    date moves. Before, lowering a 12 € card note to 6 € put 6 € back in the departure remainder (the guest asked again for money paid online),
    and « Caisse interne » took the card money off the books. The fiche's GET serves the lock (`midStayNoteLocks`: `{ [noteId]: reason }`), and
    the note's row draws neither « Modifier la note » nor « Reporter au départ » but the reason. Tests: `sale-paid-card-note-not-adjusted`,
    Vitest `MidStayNoteRow.paid-online`. (b) **A check-in box ticked before the arrival day closes no order.** The step's `editable` reads the core's judge
    (`extraSale.arrivalOpenAt`) and nothing else; the judge counts the box or the committed SAS from the arrival day only (`pricing-components.md`
    rule 105 c). Test: `sale-arrival-open-early-tick`; `guest-app-arrival-orders` ticks the box on the arrival day.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/templateTokens.js` | T | Generic: a plugin's e-mail variable or condition may name its e-mails (`in`), honoured by the editor's chips like the catalogue's (`specs/plugins/plugins-phase-1-sdk.md` rule 13) |
| `server/src/domains/payments/utils/paymentPollRunner.js` · `server/src/domains/reservations/utils/reservationLedger.js` | — | T | A basket link goes to its owner before the cancelled / missing-stay exits; `refundCents` flags part of a payment « à rembourser » (rules 35, 36) |
| `server/src/domains/catalogue/models/resourceOtherUsesModel.js` | — | T | The fiche save's conflict check reads the live plugins' holds (`coreServices.resourceHolds`) for another stay (rule 35), and the hourly-resources plugin's own unreleased, unexpired `resource_booking_holds` (a site visitor or a « Mon bain » recipient paying; loop round 2 RR2-4) |
| `server/src/domains/settings/utils/requireAuth.js` · `server/src/plugins/sdk/index.js` | — | T | `requireAuth.revalidate` (generic, the session's user re-read) and the `requireAuth` / `securityConfig` core modules (rules 4, 47) |
| `server/src/plugins/online-payment/reconciliation/` | `server/src/plugins/online-payment/reconciliation/expectedReceipts.js` | T | A paid basket link is one expected receipt for its whole amount (online-payment 1.7.3) |
| `server/src/plugins/sdk/createContext.js` · `server/src/plugins/sdk/registry.js` · `server/src/plugins/loader.js` | — | T | `ctx.webApp({ key, path?, host?, handler })` and `mountWebApps` (`specs/plugins/plugins-phase-1-sdk.md` rule 48): a web app on the plugin's own host or path, the core's trees kept |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/utils/publicCatalogProjection.js` | C | `toPublicOption` / `toPublicResource` moved out of `server/src/plugins/website-booking/publicProjections.js` (which imports them back) so the guest app does not depend on the website plugin |
| `server/src/plugins/sdk/createContext.js` · `server/src/plugins/sdk/coreServices.js` | — | T | Three generic SDK hooks: `ctx.resourceScheduler(provider)` (one provider app-wide, like `paymentProvider`), `ctx.resourceHolds(fn)` (a hold may carry the planning's `label`) and `ctx.paymentBasket({ source, paid, labels })` (rules 35-36; `labels` = the owner's refund words); the core exposes `coreServices.resourceScheduler()` and `coreServices.payments` — plugins never `require` each other |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/index.js` | T | Declares the scheduler: `slotsForStay` (occupancy + `buildDays` + `priceSessions`, rule 28), `validateSessions`; reads every holds source as pending occupancy in **every** consumer (planning page, SAS picker, outside bookings) |
| `server/src/plugins/gate-access/` | `server/src/plugins/gate-access/index.js` | T | `server/src/domains/reservations/utils/stayWindow.js` moves to core `server/src/domains/reservations/utils/stayWindow.js`; no new hook: the guest app reads the stay's key link from the e-mail context this plugin already declares (`gateAccessUrl`, rules 12-13) |
| `server/src/domains/payments/utils/paymentRequestService.js` | — | T | `complement` link type with explicit basket and 30-min lifetime (rule 35) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/basketPayments.js` | C | `ctx.core.payments`: mint, read on demand and withdraw a basket's link (rules 33, 35) |
| `server/src/domains/payments/models/paymentLinksModel.js` · `server/src/domains/finance/utils/ledgerLinks.js` · `server/src/domains/reservations/utils/reservationLedger.js` | — | T | `basketJson` read and written; a basket link is no bucket's link (stale, settled, the complement row); the ledger row of a basket to refund, in the owner's words (« Commande client à rembourser », else the core's neutral « Paiement en ligne à rembourser », rule 36) |
| `server/src/domains/payments/utils/paymentPollRunner.js` | — | T | `applyPaidEffect` `complement` branch → the basket owner's `paid` (`ctx.paymentBasket`) |
| `server/src/domains/reservations/utils/` | `server/src/plugins/sdk/midStayOrderCommit.js` | C → removed (C30) | **Removed 2026-11-13**: `extraSale` + `utils/stayOrderLines.js` carry it; `coreModule('midStayOrderCommit')` stays a thin SDK alias (`server/src/plugins/sdk/midStayOrderCommit.js`). Was: commits a plugin's order lines (options + resource sessions) as mid-stay extras, records a card payment as a settled note `{ source, ref }`, the history entry in the caller's words — one transaction (rules 30, 34, 35). The guest app names its orders « Commande client #N » |
| `server/src/domains/pricing/utils/` | `server/src/domains/reservations/utils/extraSale.js` | T | `sell(…, { atArrival: true })` re-sells an unpaid order line into the arrival complement whatever the clock — the arrival SAS's change of an order before the arrival is validated (rule 110 a) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/stayWindow.js` | C | The stay window, moved from ~~`server/src/plugins/gate-access/window.js`~~ (rule 2) |
| `server/src/plugins/sdk/index.js` | — | T | Add `stayWindow`, `encryption` (SDK 2.26.0), `midStayOrderCommit`, `pricing` free-units helper, `midStayExtrasWindow` to `CORE_MODULES` (one reviewed line each) |
| `server/src/index.js` | — | T | `pluginLoader.mountWebApps(app)` before the favicon and the client: the plugin serves its guest app on the guest host and its studio at `/studio`, only while it is live |
| `server/src/database.js` | — | T | `payment_links.basketJson` (nullable), through : the only core column, the link's own basket (rule 35); everything else is in plugin migrations |

### 4.2 Client side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/pages/` | `HomePage`, `BookletPages` (index + search + page, two panes from 900 px), `ShopPage`, `BathPlanPage` (`/bain/programmer/:id`, also `/boutique/bain[/:id]`), `CartPage`, `OrdersPages` (`OrdersPage`, `OrderPage` — confirmation, detail, the Qonto return `/commande/:id`), `SoliomapPage` (`/activites`), `LookupPage` (`/retrouver`), `EntryPage` (`/s/:token`, `/l/:code`), `GateScreens` (unknown code, app unavailable) | C | Route-level views |
| `client/src/components/` | `AppShell` (tab bar / rail, cart bar, offline pill), `AppBar`, `HeroHeader` (+ the language / day-night pill), `StayCard`, `QuickTile`, `MomentCard`, `PhotoCard`, `Photo`, `BlockRenderer` + `blocks/*` (one renderer per block type, props only), `ProductCard`, `ProductSheet`, `BreakfastSheet`, `QuantityStepper`, `SlotGrid`, `DeliveryTimeChips`, `ServiceHoursBanner`, `CartBar`, `CartBody` (phone page and tablet panel), `PaymentChoice`, `OrderCard`, `OrderTimeline`, `StatusChip`, `Banner`, `EmptyState`, `ErrorAlert`, `Skeleton`, `BottomSheet` (sheet on a phone, centred dialog from 900 px, pull-to-dismiss), `Toast`, `InstallPrompt`, `OfflineBanner`, `Icon` | C | Rendering only — anatomy in §6.4 |
| `client/src/hooks/` | `useSession`, `useCart`, `useLineQuote`, `useOrderStatus`, `useLoad`, `useLayout`, `useOnline`, `useActions` | C | UI state: the session and its re-exchange (rules 4, 9), the cart and its quotes (rule 32), the price of one prospective line (§6.5 rule 4), the order poll, the layout of rule 51, the network, what a tile / button opens |

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/pages/` | `ModulesPage`, `LodgingInfoPage`, `BookletPage` (pages list + page editor), `ShopItemsPage` (per lodging); `ServicePage`, `SettingsPage`, `MediaLibraryPage` (shared) | C | Studio screens (rules 47-50) |
| `client/src/components/` | `StudioShell`, `StudioPage`, `LodgingSwitcher` (« Hors application » greyed, still selectable), `PagesList`, `PageEditor`, `BlockEditor` + `blockEditors/*` (one per type), `BilingualField`, `MediaDialog`, `MediaPicker`, `PhonePreview`, `RangesEditor`, `SortableList`, `Section`, `ModuleIcon` | C | Editing UI; every screen saves through `PageActionBar` |

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/plugins/sas/` | `client/src/plugins/sas/ReservationSasDialog.jsx` | T | A `sas.portal` contribution with `leadsStep` takes the « Portail » step (and its title) while its plugin's SAS data says `available`; the other contributions are handed to it as `gateStep` (without the keypad code, shown once). Otherwise today's step |
| `client/src/pages/options/` | `client/src/pages/options/OptionEditorPanel.jsx`, `client/src/pages/options/ResourceEditorPanel.jsx`, `client/src/pages/options/usePluginFields.js` | T | New contribution point `options.fields`, rendered like `resources.fields`; a `*.fields` contribution with `section: { title }` saves its own rows after the core row, counted by « Enregistrer » and the unsaved guard (an editor with only plugin changes no longer rewrites the core row) — empty when no live plugin contributes |
| `client/src/constants/`, `client/src/App.jsx`, `client/src/services/pluginsApi.js`, `client/src/services/settingsApi.js`, `client/src/utils/navigation.js` | `client/src/constants/navMenu.js`, `client/src/App.jsx`, `client/src/services/pluginsApi.js`, `client/src/services/settingsApi.js`, `client/src/utils/navigation.js` | T | Generic points: `nav.items` (a plugin page at the top level of the side menu), `api.pluginRequest(path, options)`, `/login?next=` (same-origin paths only: no `//`, scheme, backslash or control character, never `/login`) |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

### Server unit tests (one file per subject)
- [x] `client/src/plugins/sas/__tests__/ReservationSasDialog.stay-app.test.jsx` (7) — rules 1, 9bis a: « Mon séjour »
  replaces the step, « QR du portail seul », regenerate after confirmation, plugin off / lodging off → gate step,
  link unreadable → warning + gate step

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.

## 10. Implementation progress

| Slice | State |
|---|---|
| A — Plugin, lodgings, sessions | Done on `feature/guest-app-plugin` (2026-11-05); A6 (Q10, one link per stay, step 13bis) done 2026-11-06: stay links, poster visitor-only, name confirmation removed, SAS « Mon séjour », `{{stayAppUrl}}`; the fiche's « Lien Mon séjour » has its server routes, its card comes with the UI lots |
| B — Sellable catalogue (server) | Done (2026-11-05): items routes, shop payload, catalogue projections moved to the core (`publicCatalogProjection`, SDK 2.26.0); full server suite 10 561 / 10 561 |
| C — Planning and service hours (server) | Done (2026-11-05): `ctx.resourceScheduler` / `ctx.resourceHolds` (SDK 2.26.0), hourly-resources 1.5.0, slots, delivery times, service hours; full server suite 10 591 / 10 591 before the last change, targeted suites green after it |
| E — Booklet and studio API (server) | Done (2026-11-05): booklet per lodging with shared pages and versions, studio API, media, QR poster, the Soliomap suggestion (`safeFeedFetch`, `instancePaths` core modules, SDK 2.26.0); guest-app suites 186 / 186, full suite 10 631 / 10 632 (the one failure is a core baseline that fails between 0 h and 1 h Paris time on the previous commit too) |
| D — Orders and payment (server) | Done (2026-11-06): quote and orders priced by the fiche's engine, note / 0 € / card, the core commit `midStayOrderCommit` (generic since 2026-11-09), `complement` basket links (`ctx.paymentBasket`, `ctx.core.payments`, `payment_links.basketJson`, SDK 2.26.0), abandon, expiry, late payment and `paid_conflict`, push, the orders list and planning cards (server); +56 server tests. The page and the card wait for the UI lots |
| F-G — Guest app, studio, GuestFlow screens | Done (2026-11-09). The studio (`feature/guest-app-studio`): every screen of rules 47-50, the phone preview, 27 tests, plus `GET /api/guest-app/items?propertyId=`. The GuestFlow screens (`feature/guest-app-admin`): « Application clients » in the option / resource editors with the stock, « Stock : épuisé », « Commandes clients » (admin), the planning card, « Lien Mon séjour », « Ouvrir le Studio »; generic client points (SDK rule 49). Both apps moved into the plugin's folder and shipped in its package (SDK rule 48). Earlier: unblocked: every review-board verdict given (2026-11-08). Server side done 2026-11-09 (`feature/guest-app-server`): stock (rules 37bis-37quater), delivered or picked up (41bis-41ter), the studio's lodgings and settings read live with « Synchroniser » (48, `displayName` removed), the gate tile and `/gate` (12-14), `isNight`, the manifest (52), and the serving of both builds through `ctx.webApp` (plan step 50); guest-app suites 274 / 274. The screens come next. Guest app (slice F) built 2026-11-09 on `feature/guest-app-pwa`: every screen of §6.6 on the boards v5, offline booklet, install, FR / EN, night; 41 client tests; first load 151 kB gzip; walked at 390 / 900 / 1280 px, day and night, EN, against the plugin's routers; axe 0 serious on every screen in both registers. The studio (slice G) is next |
| H — Hardening and rollout | Audit round 36 (2026-11-10, `fix/audit-r36-guestapp`, guest-app 1.0.1): rules 54-59, readings of rules 6, 18, 19, 41, 45; D28 applied. Round 36b: rules 23, 54, 59 amended (exact core number shape, per-person resources refused, photos erased after the commit), the free-unit exemption pinned. Rollout not started |
| I — Booklet content | Ready (2026-11-09): the two PDF booklets (La Granja 20 pages, L'Estiva 14) rewritten as one bilingual booklet of 17 pages (15 shared, lodging-only pages and blocks restricted), validated by Adrien on the booklet review board (folded into this spec and deleted 2026-11-26) (every recommended decision, A2 « accueil en personne »; loop lengths, the Google review and Instagram links left for later). Source `specs/guest-app-livret/livret.mjs`; `node specs/guest-app-livret/import.mjs --base <GuestFlow> --email <admin> [--dry-run]` writes it through the studio API once guest-app is installed (refuses a booklet the operator already edited; deletes the starter pages; publishes both lodgings). The same script first adds the « Mon séjour » paragraph to the J-2 e-mail, in French and English, under `{{#if hasStayApp}}` before « Un imprévu… » (Adrien, 2026-11-09: J-2 only, not J-7); it skips a template that already has `{{stayAppUrl}}` and stops when it finds no anchor. Tried on a local GuestFlow: 16 + 15 pages published, nothing untranslated, rendered in the guest app; the J-2 preview carries each stay's own link. Run in production by the operator, never by Claude |

The whole spec ships in ONE pull request (the user's decision of 2026-11-05): the spec-coverage gate refuses
code citing a spec that is still Approved, and only a spec moved to Implemented with every rule cited passes it.

> _Amended 2026-12-04 (arrival SAS rework):_ Amended by `specs/sas/arrival-sas-rework.md`: « Mes commandes » becomes « Ma note » (`GET /public/v1/guest/note`, « Régler ma note » by card, `POST /public/v1/guest/note/pay`); `/me` carries `notices[]` and `stay.shareUrl`; the header has a share icon; the breakfast sheet asks in two steps with a hard ceiling per group and the composition rides the order line (`composition`); the SAS orders step is always open, one condensed line per order, and the operator cancels any order (`POST /api/guest-app/orders/:id/cancel`, `cancelReason = 'operator'`, no refund for a card order); the « Lien Mon séjour » card leaves the fiche for a page-bar icon (slot `reservation.barActions`).
