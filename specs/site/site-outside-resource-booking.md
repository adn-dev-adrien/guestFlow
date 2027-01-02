# Book a session on the website — paid online or with a gift voucher

| Field | Value |
|---|---|
| **Status** | Implemented (§3.G and §3.H implemented 2026-11-26; §3.I implemented 2026-11-26) — §3.L implemented 2026-12-15 |
| **Split with** | `guestflow-plugin-hourly-resources`: rules 1-23, 25-33, 37-50 |
| **Branch** | `feature/outside-resource-booking-site` |
| **Created** | 2026-11-25 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Mock-up** | `site-outside-resource-booking.html` (folded into this spec, deleted 2026-11-26) · §3.G: [`docs/specs/2026-11-26-session-booking-voucher-prefill.html`](../../docs/specs/2026-11-26-session-booking-voucher-prefill.html) · §3.H: [`docs/specs/2026-11-26-session-online-add-ons.html`](../../docs/specs/2026-11-26-session-online-add-ons.html) · §3.L: [`docs/specs/2026-12-15-session-add-ons-by-category.html`](../../docs/specs/2026-12-15-session-add-ons-by-category.html) |

---

## 1. Context

Adrien's request of 2026-11-25, after the gift vouchers went on sale (`specs/gift-vouchers/gift-voucher-campaigns.md`):

1. The voucher card on the purchase page is tilted by 1° (`.gf-gv-front { transform: rotate(-1deg) }`). It must stand straight.
2. The redemption page « Utiliser un bon cadeau » exists (`/utiliser-un-bon-cadeau/`, block `guestflow/gift-voucher-use`), but nothing
   on the website leads to it: only the QR code and the printed link `/bon-cadeau/utiliser` do. Adrien could not find it.
3. Nobody can book the nordic bath from the website without a voucher. Adrien wants a page where an outside visitor picks a slot and
   pays, in the same tunnel as the voucher redemption, the voucher being one way to settle it (« sauf pour le bon cadeau où ils auront
   juste à entrer leur code »). That tunnel should feel like the lodging booking tunnel.
4. Nobody is told when a voucher is sold or when a session is booked from the website. The notification must be generic: no activity
   named in code, valid for any voucher kind and any resource booked outside a stay.
5. A session that spans the evening switch must bill each of its hours at its own band: a 2-hour session whose second hour is in the
   evening owes the evening rate for that hour, a voucher covering one day hour included.

What already exists (all on `master` at v4.4.0):

- `sdk.core.resourceBookingOffer()` (hourly-resources `outsideOffer.js`): `freeSlots`, `quote`, `hold`/`release`, `bookOutside`. It
  already declares a `site` channel nobody uses.
- `sessionQuote.quoteSession` / `hourlyPricing.priceSessions`: every slice is priced at the band it starts in, at the rank of its hour
  (first hour / following hours, `specs/resources/hourly-extra-hour-rates.md`). Point 5 is therefore already how the engine prices; this spec
  pins it with a rule and a test, and fixes the display that hid it (rule 9).
- `sdk.core.payments.saleLink` + `ctx.paymentBasket`: a payment link with no stay, and its paid callback.
- The gift-voucher redemption service (`gift-vouchers/useService.js`, rules 23-32 of the campaigns spec): code → slots → quote →
  confirm, with a 15-minute hold while a remainder is paid.
- Push channels declared by plugins (`ctx.pushChannel`) and the core's operator e-mail (`notificationService`, recipient
  `notificationRecipientEmail`).

## 2. Goal

One public page, « Réserver une séance », where anyone books a session of any resource sold outside a stay, and settles it by paying
online in full or with a gift voucher code — with the operator told, by push and e-mail, of every voucher sold and every session booked.

**Success criteria:**
- A visitor books a 2-hour bath on the website, pays with Qonto, and the session is on the planning with its sale paid.
- A recipient types their voucher code on the same page, the voucher settles what it covers, any remainder is paid.
- The operator's phone gets one push and the notification address one e-mail for each voucher paid by a customer and each session
  booked on the website.
- The voucher card stands straight, and the website links to the page from the purchase page, the header and the footer.

## 3. Functional rules

### 3.E Operator notifications
24. **SDK: a shared push channel.** `ctx.pushChannel({ key, label, shared: true })` may be declared by several plugins when every
    declaration carries the same key and label and `shared: true`; the toggle is listed once while any declaring plugin is live. A
    non-shared key stays unique (unchanged).

### 3.H The site's options, chosen in GuestFlow on one page (amendment 2026-11-26)

Owner request of 2026-11-26: choose in GuestFlow, on one page and never option by option, which options the « Bain nordique » page
sells, and show them on the site the way the gift vouchers show theirs. Measured before: the page already offered the resource's
« Proposés à l'arrivée » list (`suggested_articles`, `specs/sas/outside-booking-sas.md` rules 36-37), but no screen said so; the
settings picker added one article at a time and closed; an article the engine refuses outside a stay could be listed and then
vanished from the site without a word; the site called every price « l'unité » and its limit « N au maximum par bon ». Owner
choices (chat + mock-up): **one list, the existing one** — no second list, no migration — centralised and made easier to use;
its order (↑ ↓) is the site's order; the tab is renamed « Options proposées ».

34. **One list.** « Ajouter à la séance » offers the resource's suggested-articles list (kind `resource`, the resource's id), in the
    operator's order, as resolved for the outside customer — the list the arrival dialog shows. No other list is created and no data
    moves. The tab of Options et ressources « Proposés à l'arrivée » is renamed **« Options proposées »**; its intro reads « Articles
    proposés à l'arrivée et, pour une activité vendue en ligne, sur sa page du site, dans l'ordre choisi. ». The settings keyword
    search finds it under both names.
35. **Each list says where it shows.** A context of the settings page carries `shownOn` from the server, read from its kind's provider
    (`ctx.suggestionContexts({ …, shownOnSite(id) })`, optional, false by default): `hourly-resources` answers true for a resource
    the site offers (rule 1, `isOfferedOnline`). The card then shows a `StatusBadge` « Sur le site » (success) and the caption « À
    l'arrivée et dans « Ajouter à la séance » de la page du site. »; otherwise « À l'arrivée seulement » (neutral). The core `property`
    kind declares nothing and shows « À l'arrivée seulement ».
36. **The picker works like a campaign's.** « Ajouter des articles » (text button) opens a search field and the catalogue grouped by
    category, each article with a checkbox and its unit price (« 6 € l'unité »); the list **stays open after a pick** so several
    articles are ticked in one pass, a tick adds at the end, an untick removes; « Fermer » closes it. 12 at most stays the server's
    guard (`TOO_MANY`); the page says « 12 articles au plus. » and refuses the 13th tick. For a context whose customer is external
    (kind `resource`), an article `articles.outsideSale` refuses or that is not `sellableExternally` is **listed greyed, not
    tickable**, with the reason of `specs/gift-vouchers/gift-voucher-campaigns.md` rule 65 (« Le prix « par personne » a besoin d’un
    séjour : il ne se vend pas seul. ») or « Pas marqué « vendable hors séjour » dans le catalogue. » (the one constant `articles.NOT_SELLABLE_OUTSIDE`, also the gift-voucher catalogue's); the settings catalogue read answers every article with
    `sellable` and `reason` for that purpose (`GET /api/suggested-articles/catalogue?context=<kind>:<id>&all=1`). An article already
    in such a list and now refused is drawn in the warning colour with its reason followed by « Retirer pour enregistrer. », and the
    save of that list is refused (400 `ARTICLE_NEEDS_STAY`, the same sentence) — the screen never hides it. Rows keep ↑ / ↓ / ✕
    (44 px) and show their unit price under the name.
    _Reading of 2026-11-28 (loop r1 R9)_: the server sends the whole sentence of each row (`reason`) and the page prints it as it comes.
    « Retirer pour enregistrer. » ends it only where the save would refuse the row: an article the engine does not sell outside a stay, or
    one gone from the catalogue (« L’article n’existe plus dans le catalogue. », labelled « Article supprimé », never the raw `resource:3`).
    An archived or unpriceable article is only told « Prix introuvable : l’article n’est pas proposé. » — the readers drop it and the save
    accepts it. Tests: `suggested-articles-row-reasons.unit.test.js`, `SettingsSuggestedArticlesSection.row-reason.test.jsx`.
## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| utils | `server/src/domains/settings/utils/proofOfWorkGuard.js` / `server/src/domains/settings/models/proofOfWorkStore.js` | C | The one proof-of-work judgment and its memory (spent challenges, request log), shared by every public form; `sdk.proofGuard` (SDK 2.35.0) |
| plugin | `server/src/plugins/gift-vouchers/useService.js` | T | `people`, first/last name, `dueCents` and `evening` per slot (the session is announced by the plugin that books it); « Paiement à rembourser » on a remainder it cannot honour |
| plugin | `server/src/plugins/gift-vouchers/voucherNotices.js` / `server/src/plugins/gift-vouchers/orderPaid.js` | C / T | The texts of a voucher sold; the notification on a customer-paid voucher |
| plugin | `server/src/plugins/gift-vouchers/index.js` / `server/src/plugins/gift-vouchers/migrations.js` / `server/src/plugins/gift-vouchers/models/usesModel.js` | T | Declares `online-sales` shared and the notifier; `gift_voucher_uses.people`; migration `gift_voucher_recipient_names_v4` (rule 33) |
| plugin | `server/src/plugins/gift-vouchers/offerService.js` | T | `partiesOf`: both recipient names required, 40 characters, `RECIPIENT_*_REQUIRED` with their `field`; stores `recipientFirstName`, `recipientLastName` and `recipientName` = first name (rules 32-33) |
| plugin | `server/src/plugins/gift-vouchers/models/ordersModel.js` / `server/src/plugins/gift-vouchers/models/vouchersModel.js` | T | Write and read the two names |
| plugin | `server/src/plugins/gift-vouchers/useService.js` | T | `open` answers `recipientFirstName`, `recipientLastName` (and `recipientName`, the first name); `contents` and the quote's `included` list every option and add-on held, with its quantity (rule 30) |
| plugin | `server/src/plugins/gift-vouchers/controllers/adminController.js` / `server/src/plugins/gift-vouchers/controllers/publicOrdersController.js` | T | Refusals with their `field`; the list and detail carry both names and `recipientLabel` (« Prénom Nom »), the search reads both |
| sdk | `server/src/plugins/sdk/createContext.js` | T | `pushChannel({ shared })` (rule 24); SDK 2.35.0 (`server/src/plugins/sdk/version.js`, `server/src/plugins/sdk/coreModules.json`, `server/src/plugins/sdk/coreModuleHistory.json`: `notificationService.notifyOperator`) |
| utils | `server/src/domains/emails/utils/pushChannels.js` | T | Lists a shared channel once |
| utils | `server/src/domains/emails/utils/notificationService.js` | T | `notifyOperator({ channel, title, body, url, subject, lines })`: push + e-mail, one-line sanitising as today |
| `server/src/database.js` / `server/src/schema.sql` / `server/src/domains/catalogue/models/resourcesModel.js` / `server/src/domains/catalogue/controllers/resourcesController.js` | T | `resources.sessionMaxPeople` (rule 25), validated 1-100 on its own field |
| utils | `server/src/domains/payments/utils/addOnPricing.js` | C | §3.H rule 37: `createAddOnPricing({ engine, priceTypeOf })` → `addOn(articleRef, maxQty)` / `priced(list)` → `unitLabel`, `linear`, `prices`, moved from `server/src/plugins/gift-vouchers/extrasPricing.js` (which keeps `extraTime` and builds on it); `priceTypeOf` defaults to the catalogue's own row. Exposed to plugins as the core module `addOnPricing` (SDK 2.36.0) |
| sdk | `server/src/plugins/sdk/createContext.js` / `server/src/plugins/sdk/index.js` / `server/src/plugins/sdk/version.js` / `server/src/plugins/sdk/coreModules.json` / `server/src/plugins/sdk/coreModuleHistory.json` | T | §3.H rule 35: `suggestionContexts` accepts the optional `shownOnSite` (a function, or refused); the `addOnPricing` core module; SDK 2.36.0 (manifests of `hourly-resources` 1.12.0 and `gift-vouchers` 1.9.0 ask `^2.36.0`) |
| utils | `server/src/domains/emails/utils/suggestedArticles.js` | T | §3.H rules 35-36: `kinds()` contexts carry `shownOn`; `catalogue({ customerContext, q, all })` lists refused articles with `sellable: false` and `reason`; `save` refuses `ARTICLE_NEEDS_STAY` for an external-customer kind |
| controller | `server/src/domains/emails/controllers/suggestedArticlesController.js` | T | §3.H: `context` and `all` on the catalogue read; the new refusal |
| utils | `server/src/domains/payments/utils/addOnPricing.js` | T | §3.L rule 46: `priced()` entries also carry `category` and `alwaysVisible` from the catalogue row; new `groupsOf(entries)` → `addOnGroups` in the list's order (a category placed at its first article) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| page | `client/src/pages/options/ResourceEditorPanel.jsx` / `client/src/pages/options/resourceForm.js` | T | « Personnes par séance au plus » (`sessionMaxPeople`) under the external-sale fields, for a resource shown on the planning and sold outside a stay |
| page | `client/src/pages/OptionsResourcesPage.jsx` | T | §3.H rule 34: tab label « Options proposées » (value `suggested` kept, so old links still open it) |
| page | `client/src/pages/settings/SettingsSuggestedArticlesSection.jsx` | T | §3.H rules 34-36: intro, `StatusBadge` per context from `shownOn`, unit price per row, the warning row and the refused save, the picker below |
| component | `client/src/components/ArticleChecklistPicker.jsx` | C | §3.H rule 36: generic search + grouped checklist that stays open, greyed rows with their reason, a limit; consumes the server's catalogue (`StatusBadge`, existing fields) — generic because the campaign add-ons and any future list can use it |
| constants | `client/src/constants/settingsKeywords.js` (`SETTINGS_KEYWORDS`) | T | « Options proposées », « Proposés à l’arrivée » and « Ajouter à la séance » find Options et ressources |
| plugin page | `client/src/plugins/gift-vouchers/NewVoucherPage.jsx`, `client/src/plugins/gift-vouchers/giftVoucherTexts.js` | T | « Pour » becomes « Prénom » and « Nom », required, each refusal on its field (rule 32) |
| plugin page | `client/src/plugins/gift-vouchers/GiftVouchersPage.jsx`, `client/src/plugins/gift-vouchers/GiftVoucherDetail.jsx` | T | Show the server's `recipientLabel` |

### 4.3 WordPress connector (`integrations/wordpress/guestflow-booking/`)

| File | T/C | Responsibility |
|---|---|---|
| `integrations/wordpress/guestflow-booking/blocks/session-booking/{block.json,render.php,view.js}` | C | The tunnel of rules 1-17; reuses the calendar (`gf-cal-*`), summary (`gf-summary`), bar (`gf-bar`), fold (`GF.voucherExtrasFold`) and field styles; rules 28-31: no hold notice, « Choisissez un horaire », the voucher's lines at « 0 € · inclus dans le bon », the names prefilled |
| `blocks/gift-voucher-use/*` | T | Alias rendering the session tunnel (rule 18); its own `view.js` is removed, the alias runs the session block's script |
| `integrations/wordpress/guestflow-booking/blocks/gift-voucher/view.js` | T | « Vous avez reçu un bon cadeau ? » link (rule 19), from the runtime's `sessionPageUrl`; « Prénom » / « Nom » of the recipient, both required, the card preview naming the first name only (rule 32) |
| `integrations/wordpress/guestflow-booking/assets/voucher-parts.js` | T | `voucherExtrasFold` takes a `title` and a `foot`; §3.H rule 37: and a `maxKey` for the limit text |
| `integrations/wordpress/guestflow-booking/blocks/session-booking/view.js` | T | §3.I rule 38: a focus of the code field without a guest gesture in the first 3 s is undone; connector 1.26.1 |
| `integrations/wordpress/guestflow-booking/blocks/session-booking/view.js` / `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php` / `languages/*en_GB.{po,mo}` | T | §3.H rule 37: passes `maxKey: 'sbAddMax'`; new string « %s au maximum par séance » (EN « %s at most per session »); connector 1.26.0 |
| `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php` / `integrations/wordpress/guestflow-booking/includes/class-gf-settings.php` | T | The block, its French strings, `sessionPageUrl`; the page holding either block is « the use page »; connector 1.24.0 (`sbHold` and `sbIncludedShort` removed, `sbIncludedIn`, `gvFirstName`, `gvLastName` added) |
| `integrations/wordpress/guestflow-booking/assets/style.css` | T | No rotation on `.gf-gv-front` (rule 20); session tunnel styles on the existing tokens |
| `integrations/wordpress/guestflow-booking/blocks/session-booking/view.js` / `integrations/wordpress/guestflow-booking/blocks/gift-voucher/view.js` / `integrations/wordpress/guestflow-booking/assets/style.css` / `languages/*en_GB.{po,mo}` | T | §3.J rules 39-40: the outdated terms version is adopted, the 44 px targets; the 54 missing English strings of the tunnel, the gift-voucher block and the admin pages (site-english-version rule 59); connector 1.27.1 |
| `integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php` | T | Proxies `/sessions/*`; forwards `recipientFirstName` and `recipientLastName` of an order |
| `integrations/wordpress/guestflow-booking/includes/class-gf-redirects.php` | T | `/utiliser` → page holding either block |
| `integrations/wordpress/guestflow-booking/includes/class-gf-shortcodes.php` | T | `[guestflow_session_booking]` |
| `integrations/wordpress/guestflow-booking/assets/voucher-parts.js` / `integrations/wordpress/guestflow-booking/blocks/session-booking/view.js` / `integrations/wordpress/guestflow-booking/assets/style.css` | T | §3.L rules 47-49: new `GF.addOnCategories(opts)` (ungrouped `.gf-line` rows + one `.gf-group` per category, collapsed, picked lines pinned, no heading) drawn from `addOnGroups`, replacing the fold on the session block; the line figures shared with `voucherExtrasFold`; connector minor bump |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

- §3.J (rules 39, 41): `hourly-resources/tests/public-session-terms-outdated.unit.test.js` and `public-session-english.unit.test.js`; `gift-vouchers/tests/gift-voucher-terms-outdated.unit.test.js` and `gift-voucher-english-answers.unit.test.js`; client `wordpress-session-booking.terms-outdated.test.js`, `wordpress-gift-voucher.terms-outdated.test.js`; `server/src/tests/wordpress-connector/wordpress-plugin-english-coverage.unit.test.js`.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.

## 10. Implementation progress

- [x] Server: shared push channel, `notifyOperator`, columns
- [x] Server: public session service + routes + paid basket
- [x] Server: voucher use additions + notifications
- [x] Client: `sessionMaxPeople`, `people` on the fiche
- [x] WordPress: session block, alias, purchase link, straight card, proxy, redirect
- [x] Tests, CHANGELOG fragments, plugin/connector versions
- [x] §3.G (2026-11-26): recap before a slot, voucher lines at 0 €, names prefilled, recipient in two fields — connector 1.24.0, gift-vouchers 1.7.0
- [x] §3.J (2026-11-28, loop round 1): terms version adopted, 44 px targets, English answers, accepted contact cleaning — connector 1.27.1, hourly-resources 1.13.1, gift-vouchers 1.10.2
- [x] §3.I (2026-11-26): the code field never takes the focus on its own — connector 1.26.1
- [x] §3.H (2026-11-26): one list for arrival and site, « Options proposées », checklist picker, shared add-on pricing, « par séance » — connector 1.26.0, SDK 2.36.0, hourly-resources 1.12.0, gift-vouchers 1.9.0

- [x] §3.L (2026-12-15): the session's options grouped by category like the lodging's, `addOnGroups` from the server, no heading, the fold kept on the voucher purchase page — connector 1.37.0, hourly-resources 1.42.0, gift-vouchers 1.27.0

Deviations from the first draft, all written above: the notification links open `/passages/<id>` and `/bons-cadeaux?bon=<id>` (the pages that exist);
`sessionMaxPeople` is a core column; the people are corrected through their own `PATCH` so no price moves; a settled voucher is named from its tender's label
(« bon cadeau n° BC-2026-0042 »).
