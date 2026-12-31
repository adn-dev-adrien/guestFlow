# Guest app « Mon séjour » — booklet, gate, Soliomap and in-stay shop

| Field | Value |
|---|---|
| **Status** | Implemented — rules 1-64 (2026-11-09) and rules 65-113 (pricing-components PR C and its stabilisation loop, 2026-11-20), rule 115 (cleaning once per stay, 2026-12-05; `midStayOrderCommit` was removed by C30, 2026-11-13); ships in **4.2.0** — approved 2026-11-04 |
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

### 3.A Opening the app — one link per stay (Q10, option A, decided 2026-11-06)

1. **One link per stay.** Each reservation gets a `stayToken`: 128 random bits, base64url, created the first time
   it is needed (the SAS step, the confirmation and J-7 e-mails, the fiche), stored **encrypted** in `guest_stay_links` (it must be
   shown again at the SAS, in the e-mails and after a regeneration) with its SHA-256 for lookup. The link is
   `https://<guest host>/s/<stayToken>`. « Régénérer le lien » (SAS step and fiche) replaces it: the old link and
   every session opened from it die at once. A guessed, stale or revoked token answers like an unknown one (no
   oracle); the app shows one copy for every unknown code: « Ce code n'est pas reconnu. »
2. **What the link opens, and when.** `POST /public/v1/guest/sessions { stayToken }` resolves the reservation
   (non-cancelled, its lodging enabled for the app, rule 11quater) and opens, depending on *now* against the
   stay window — `startDate`+`checkInTime` − 3 h → `endDate`+`checkOutTime` + 2 h, Europe/Paris, the gate key's
   window (`utils/stayWindow.js`, shared with `gate-access`):
   - from the booking until the window opens → a **pre-arrival** session (booklet, Soliomap, the shop and the orders of
     rule 65, no gate) (Amended 2026-12-23 by specs/emails/stay-app-from-booking.md);
   - inside the window → a **stay** session (everything the lodging's modules allow);
   - after the window → the lodging's visitor mode with « Votre séjour est
     terminé. Le livret reste disponible. ».
   The link proves the stay: **no name is ever asked** (not for the bill either, rule 33). Whoever holds the link —
   the guests it was shared with, by design — acts for that stay; a link that leaks is the operator's to
   regenerate (accepted risk, stated).
3. **The lodging poster opens the visitor mode only.** Each enabled lodging keeps a `lodgingCode` (128 bits,
   base64url, regenerable from the studio) printed as a QR in the lodging: `https://<guest host>/l/<lodgingCode>`
   opens that lodging's **visitor** mode, never a stay — so a photo of the poster shows nothing of anyone's stay,
   at any time. The visitor home offers « Vous séjournez ici ? Retrouver mon séjour » (rule 6).
4. **A session is a stay capability.** Opening the link creates a `guest_sessions` row bound to `reservationId` +
   `propertyId` (+ the link's id), returned as an `HttpOnly; SameSite=Strict` cookie `gf_guest` — `Secure` exactly when the core's own session cookie is
   (`HTTPS_ENABLED`; over plain HTTP a browser drops a Secure cookie, review of 2026-11-09) — scoped to
   `/public/v1/guest` (32 random bytes, only its SHA-256 stored), expiring at the window's end (pre-arrival: when
   the window opens). The app keeps the stay link on the device and exchanges it again when a session ends, so a
   pre-arrival session becomes a stay session by itself at H-3. The same device reopening the link during the same
   phase reuses its session; two devices have two sessions on the same stay.
5. **Visitor mode.** The lodging's booklet, Soliomap and the wifi; « Bienvenue à La Granja » without any personal
   data; no gate, no shop, no orders. A visitor session (`reservationId` NULL) lasts 24 h.
   _(Amended 2026-12-04 by specs/guest-app/guest-app-feedback-4-14.md rules 8, 9c-9d: once the stay window has closed the home thanks the guest — « Merci pour votre séjour au Domaine Solio. Revenez quand vous voulez, nous serons ravis de vous retrouver. », « Le livret reste disponible. » — on a card above a still, blurred, inert copy of the home with one action « Ouvrir le livret » and no tab bar; the arrival-day sentence « … le portail et la boutique s'ouvriront à … » of the pre-arrival home is gone.)_
6. **Fallback, from anywhere: name + reservation number — a platform's number only.** `/retrouver` asks the last name
   and the reservation number (`reservations.reservationNumber`, which carries the platform's number for OTA stays
   filled by the intake skills) and opens the same session as the stay link would (pre-arrival or stay), from **the
   booking** until the window's end (Amended 2026-12-23 by specs/emails/stay-app-from-booking.md). One generic error for every failure (« Nous n'avons pas trouvé ce séjour. Vérifiez
   le nom et le numéro. »), 5 attempts / 15 min per IP, constant-time comparison. Two live stays sharing a number are
   each tried against the name (review of 2026-11-09). **Amended 2026-11-10 (D28, audit R36 A36-1):** the rule assumed
   every number was a platform's; a direct stay's is the core's sequential `AAAAMM###`, so a surname walked through a
   month of them and held the gate key and the note. The lookup never opens a stay whose number the core made — rule
   54; the stay link stays the capability of direct guests.
7. **Name matching** (the fallback only). Normalised on both sides: NFD, accents stripped, lower-case, every
   non-letter removed (`Le Goff-Durand` = `legoffdurand`). Compared to the reservation's client `lastName`.
8. **Data minimisation.** A session reads only: the guest's first name, lodging name, arrival / departure
   instants, party size, language, its own stay's orders. Never the email, phone, address, amounts of the stay,
   nor any other stay. The visitor mode reads no personal data at all.
9. **Session end.** At its expiry the session is dead (401 `SESSION_EXPIRED`); the app reopens the stored link,
   or falls back to the lodging's visitor mode, keeping the booklet. A cancelled or deleted reservation, a
   regenerated link and a lodging switched off kill their sessions on the next request. After any such
   re-exchange the app reads `/me` and `/lodging` again, so the screen shows the session it now holds (visitor
   mode, or « Ce code n'est pas reconnu » when nothing on the device reopens one); a re-exchange that fails for
   the network alone keeps the session on screen and the link on the device (review 2026-11-09). The link of
   `/s/:token` is kept on the device **before** its exchange and forgotten only on `CODE_NOT_FOUND`: opened
   without network, the page stays, says « Pas de réseau » and « Réessayer » runs the exchange again.
9bis. **Where the link is given.** (a) The arrival SAS: while `guest-app` is active and the lodging enabled, its
   « Portail » step becomes « Mon séjour » — the QR of the stay link (« Flashez pour ouvrir Mon séjour : le portail,
   le livret, la boutique et le bain »), the gate keypad code, « Partager » (native share sheet, else « Copier le
   lien »), « Régénérer le lien », and a discreet « QR du portail seul » that shows today's gate QR for weak
   coverage. Plugin inactive, lodging disabled → the step is today's gate step, unchanged (contribution through
   the existing `sas.portal` slot, rule 22). (b) The J-7 and J-1 reminder e-mails: the plugin declares its own
   variable `{{stayAppUrl}}` « Lien Mon séjour » and the condition `hasStayApp` (offered in the confirmation, J-7 and J-2 e-mails
   only; confirmation added Amended 2026-12-23 by specs/emails/stay-app-from-booking.md), like `gate-access` declares the gate's: the stay link, else the gate key's link (lodging disabled, no
   e-mail address), `hasStayApp` true only for the app's own link. It is not a core variable (Adrien, 2026-11-09:
   the core keeps only generic extension points): while the plugin is inactive both are empty, so a template
   writes the app's sentence under `{{#if hasStayApp}}` and keeps its gate paragraph under `{{#if hasGateAccess}}`. (c) The fiche: « Lien Mon séjour »
   (copy, regenerate) contributed to the reservation page. When the server refuses the link (409: cancelled stay,
   lodging outside the app, app address not set) the card stays and states that reason in place of the link
   (Adrien, 2026-11-13); a new fiche, an unknown stay or a devis (409 with `code: 'NOT_A_STAY'`) shows no card. A
   finished stay keeps its link (rule 2).

### 3.B Home

10. **Personalised home** (stay session): hero photo of the lodging, « Bonjour Marie », lodging name, a
    **stay card** with arrival / departure dates and a server-computed status line (« Arrivée aujourd'hui à
    partir de 16 h », « Jour 2 sur 4 », « Départ demain avant 10 h »), then the **quick tiles** of the
    lodging's modules (rule 11bis), in the order configured for that lodging (default: Portail · Wifi ·
    Boutique · Bain nordique · Soliomap · Livret). A module that is off for the lodging is not rendered (no
    greyed tile).
    _(Amended 2026-12-04 by specs/guest-app/guest-app-feedback-4-14.md rules 6-9a: before the stay window a stay-only module whose prerequisites hold — Portail, Domotique — is drawn **locked** in its place (dimmed icon, a padlock; a tap says when it opens), and a tile that opened today carries « Nouveau » until tapped or until the end of the day. Each such tile has its own opening instant: the gate's Sowel key start, Domotique 12:00 or the close of a same-day departure of the lodging, otherwise the window start.)_
    _(Amended 2026-11-26 by specs/guest-app/guest-app-local-amenities.md rules 19-23: beyond six tiles, one endless
    row swiped with the finger under 900 px, one line from 900 px.)_
11. **Contextual highlight.** One card under the tiles, chosen by the server among: « Votre commande est prête » (an order marked delivered in the last hour),
    « Départ demain : les consignes » (eve of departure → booklet page *Départ*). At most one highlight, plus at most one suggestion (rule 15bis), never a marketing carousel. A highlight is only chosen among the lodging's enabled modules. Priority: the order,
    the departure. _(Amended 2026-12-25 by specs/sas/arrival-sas-rework.md rule 47: « Le portail est actif » is gone, the gate tile says it.)_ _(Amended 2026-11-15 by specs/guest-app/guest-app-bath-home-scheduling.md rule 6: the bath has no
    highlight any more; the home's bath card says what the stay owns and, as an offer, « Un bain nordique ce soir ? » with
    « Premier créneau libre à 20 h ».)_

#### Per-lodging configuration — each lodging decides what its guests see

11bis. **Modules per lodging.** Each lodging has its own list of modules, each **on / off** and ordered:
    `gate` (Portail), `wifi`, `shop` (Boutique), `bath` (Bain nordique shortcut), `soliomap` (tile « Activités »,
    Adrien 2026-11-06), `booklet`
    (Livret), `orders` (Mes commandes), `contacts` (Urgences & contacts shortcut), and — since 2026-11-15, `specs/guest-app/guest-app-home-automation.md` rule 17 — `home` (Domotique, **off** by default until the operator configures it in the Studio). The server resolves them:
    a module is shown only if it is **on for the lodging** *and* its prerequisite holds (gate → `gate-access` active and the stay inside the gate window — before Sowel's key exists the tile reads « Accès en préparation », rule 13; shop → at least one item sold for this lodging; bath → an hourly resource
    sold for this lodging; wifi → wifi configured for this lodging, rule 11ter; soliomap → its URL set;
    contacts → at least one contact). The `bath` module is a shortcut tile only: the slot list, the quote and the orders belong to `shop`; `shop` off hides the bath tile too. A visitor has no `gate`, `shop`, `bath` or `orders`; a pre-arrival session
    keeps `shop` but has no `gate`, `bath` or `orders` (rules 5, 6). By default the six modules of rule 10 and
    `orders` are on, `contacts` off; `orders` feeds the tab of rule 51 and the home's « Commandes en cours » row,
    never a tile, so the home keeps rule 10's six. _(2026-12-04, specs/guest-app/guest-app-feedback-4-14.md rule 9a: `home` is usable from its own opening instant even in a pre-arrival session; a locked module has no endpoint, no tab and no route.)_ Every endpoint of an
    **off** module answers 404 `MODULE_OFF` for that lodging's sessions — hiding is enforced server-side,
    not only in the UI. The app's tab bar / rail follows the same list (no « Boutique » tab in a lodging
    without shop). _(Amended 2026-11-26 by specs/guest-app/guest-app-local-amenities.md rule 1: a tenth module `places` — tile « Pratique », EN « Essentials » —
    is **on** by default, right after `soliomap`, shown to every mode (visitor included) while at least one place is published; its endpoint answers 404 `MODULE_OFF` like the others.
    A lodging whose stored list predates it gets it at the end of its list, on, until the operator moves it.)_
11ter. **Lodging facts** live per lodging, not in the booklet text: **wifi** (« Wifi disponible » on/off,
    network name, password, optional « Wifi seulement dans la pièce principale » note — off → no wifi tile,
    no wifi block, and the booklet may show the lodging's « Pas de wifi » message, prefilled from the
    existing stay text `noWifi` of `stayTextCatalogue.js`), **hero photo** (default: the hero of domainesolio.com's
    home page, the aerial view of the estate), **check-in /
    check-out wording**, **emergency contacts**. The `wifi` and `contact` booklet blocks read these facts
    (one place to change a password, both the tile and the booklet follow). The lodging's **name** is never stored
    by the plugin: it is the GuestFlow property name, read live (rule 48, Adrien 2026-11-06).
11quater. **App enabled per lodging.** A lodging can be left out of the app entirely (« Application
    clients » off for that lodging): no QR code is issued and its lookup answers like an unknown stay. A new property created in GuestFlow starts
    **off** but appears in the studio at once (rule 48), greyed « Hors application » with the switch to turn it on. Switching a lodging off kills its live sessions on their next request (401 `SESSION_EXPIRED`, then the generic « Ce code n'est pas reconnu » screen, without lookup).

### 3.C Gate — a door to the existing gate app

12. **The gate app already exists** (the one Sowel's key URL opens — the same link as the emails'
    `{{gateAccessUrl}}`). The guest app **does not rebuild any gate screen**: the « Portail » tile opens the
    stay's key URL (new tab / standalone window). No new gate logic: GuestFlow still never calls the house.
13. **Source and window.** The URL is read from the `gate-access` plugin — the very `{{gateAccessUrl}}` of its e-mail
    context (`gate_key_results` of the stay), read through what that plugin declares, never its tables — and returned
    only for a stay session inside the gate window (`GET /gate` and the gate tile carry `state` `active` | `preparing` |
    `outside`). Before the key exists (Sowel has not pulled
    yet) the tile reads « Accès en préparation » and is not clickable; outside the window the tile is absent.
    _(Amended 2026-12-25 by specs/sas/arrival-sas-rework.md rule 47: the arrival-day highlight « Votre accès au portail se prépare » is removed; the tile's
    « Accès en préparation » state is the only word.)_
14. **Plugin off** (`gate-access` inactive or not installed) → tile absent, endpoint 404 `PLUGIN_INACTIVE`.

### 3.D Soliomap

15. **Tile + page.** The tile reads **« Activités »** (EN « Activities », Adrien 2026-11-06; the module key stays
    `soliomap`). Soliomap (`https://map.domainesolio.com`, URL stored in the studio settings) opens inside
    the app shell, in a full-height frame under the app bar, with « Ouvrir dans le navigateur » in the bar.
    A place opens on its permalink `/#<activity id>` (Soliomap's own deep link); Soliomap reads no language
    nor lodging from the URL. Checked on 2026-11-05: Soliomap answers `frame-ancestors 'self'` and
    `X-Frame-Options: SAMEORIGIN`, so framing needs the guest host allowed on Soliomap's side (§9 Q8). The
    studio switch « Intégrer dans l'app » is off by default and is turned on only once Soliomap allows the guest
    host; while it is off the tile and the suggestion card open Soliomap in a new tab (with ↗) — decided by that
    switch, not detected at runtime. The frame opens an address asked for only when it has Soliomap's own
    origin (compared as `URL.origin`, not as a prefix), else Soliomap's home (review 2026-11-09).
15bis. **One activity suggestion on the home.** Under the contextual highlight, a card « À faire pendant
    votre séjour » shows ONE dated event read from Soliomap's feed (`GET /api/activities`, the items that
    carry `startsOn` / `endsOn`, cached by the server for an hour): among the events still to come during the
    stay — they overlap the days from today (or, from 14 h on, from tomorrow; a pre-arrival session counts
    from the arrival day) to the eve of the departure day, and `visibleFrom` is reached; no such day left → no card — the one with the smallest
    `driveMinutes`, then the soonest. The card carries the date (one day: « sam. 7 nov. »; several days: « jusqu'au sam. 28 nov. », the event's
    real `endsOn`), the drive time (« 8 min en voiture », Soliomap's own estimate), the name, the category and
    opens that event on Soliomap (rule 15). No such event, Soliomap unreachable, a visitor session or the
    `soliomap` module off → no card. The guest sees no ranking, no list: one idea, never a carousel.
    _(Amended 2026-12-04 by specs/guest-app/guest-app-feedback-4-14.md rule 14: the card shows the event's first photo, `photos[0]` made absolute on Soliomap's address, when it is a `/photos/…` path; without one the drawn ground stays.)_

### 3.E Welcome booklet

16. **One booklet per lodging.** Each lodging has **its own booklet**: its own list of pages, in its own
    order, with its own cover photos. Each page has an icon, a cover photo, a title and a sequence of blocks.
    Seeded from the paper booklets (§9 Q1); typical pages: *Bienvenue*, *Arrivée*, *Le logement*
    (équipements & modes d'emploi), *Bain nordique*, *Le domaine* (règles, tri, animaux, calme), *Autour de
    nous* (→ Soliomap), *Départ*, *Urgences & contacts* — but a lodging may have pages the other does not
    (e.g. *Le poêle à bois* at La Granja only) and skip others.
17. **Sharing without copying, or copying to diverge.** What is truly common (the estate rules, the
    surroundings) need not be written twice:
    - a page can be **shared** with several lodgings — one content, edited once, placed independently in
      each lodging's booklet (own position, can be unpublished in one lodging only);
    - inside a shared page, a block can be **restricted** to some lodgings (« Seulement pour : La Granja »);
    - « Dupliquer vers… » copies a page into another lodging as an independent page, to diverge from there.
    The guest only ever sees their lodging's resolved booklet (server-resolved: the lodging's pages, in its
    order, with restricted blocks filtered and lodging facts injected). Visitor mode resolves the same
    booklet for the lodging of the QR.
18. **Block types** (closed list, each with a dedicated renderer): `text` (rich text: paragraphs, bold,
    lists, links), `image`, `gallery`, `callout` (info / warning), `steps` (numbered how-to with optional
    photo per step), `wifi` (network + password + « Copier », QR to join), `contact` (name, role, phone →
    `tel:`, WhatsApp, email), `place` (address + « Itinéraire » → the directions links, same behaviour as « Pratique » rule 7 of `guest-app-local-amenities.md`), `faq` (accordion),
    `button` (label + target `{ kind:'page', slug }` | `{ kind:'item', itemKind, itemId }` | `{ kind:'places', category? }` | `{ kind:'url', href }`), `hours` (opening times table). A `button`
    whose target is not available to the session (module off, item not sold here, a shop or bath target for a
    visitor or a pre-arrival session) is not rendered. _(Amended 2026-11-26 by specs/guest-app/guest-app-local-amenities.md rule 18: the `places` target opens the « Pratique » page,
    on the chip of `category` when it names one; it is rendered for every mode while the `places` module is shown.)_ Reading of 2026-11-10 (audit R36-INJ-L1): the wifi join QR
    escapes every character the `WIFI:` scheme reserves — backslash, `;`, `,`, `:` and `"` — so a password with a
    backslash joins as typed. Reading of 2026-11-13: the join QR is scanned by **another** phone, and the 68 px
    thumbnail did not catch. The server draws it at 600 px with a one-module margin; the ticket shows it at
    104 px with « Toucher pour agrandir », and a tap opens it full screen on white with the network's name and
    « Scanner avec l'appareil photo d'un autre téléphone » — closed by a tap anywhere, « Fermer » or Escape, the
    sheet underneath kept (mock-up: `guest-app-wifi-qr-maquette.html` (deleted 2026-11-26), variant B).
19. **Languages.** Every text field has FR and EN. The app language is the guest's `clients.emailLanguage`
    for a stay session, else the browser's (`fr` default), switchable from the app bar. A missing EN text
    falls back to FR, flagged in the studio (« 3 textes non traduits »). Reading of 2026-11-10 (audit R36-C-L1): the
    switch sets the language of every request before any screen reads again, so the orders and the booklet come back
    in the new language at once; the server's refusals follow it too (rule 56).
20. **Search.** A search field on the booklet index searches titles and texts of the resolved booklet
    (server-side, accent-insensitive).
21. **Offline.** The resolved booklet (texts + images at mobile size) is cached by the service worker on
    first load and readable without network (the domain has weak mobile coverage). The shop and the gate
    always require the network and say so (« Connexion nécessaire », the gate tile included — never « Accès en
    préparation » for a read that failed offline). The worker's data cache keeps at most 200 photos, oldest
    dropped first, and is emptied (the shell kept) once the device holds no stay any more — visitor mode or no
    session: the page posts it a `purge` message (review 2026-11-09). _(Amended 2026-12-09: the shell is not all « refreshed
    in the background » — the page is re-fetched on every navigation, the same-name `/fonts`, `/img` and `/icons` files are
    stale-while-revalidate, the hashed `/assets/*` are cache-first. The hashed files of earlier releases stay in the shell
    cache until the worker's `VERSION` changes: accepted, about 0.5-1 MB per release a device loaded.)_

### 3.F In-stay shop

22. **Everything lives in the `guest-app` plugin — the sell switch included.** Whether an option or a
    resource is sold in the app is stored in the plugin's own table (`guest_app_items`, §5), never in a core
    column. The « Vendu dans l'app » switch (and the photo / short description / `maxQuantity` fields
    beside it) is **contributed by the plugin** to the GuestFlow option and resource editors through the
    client contribution points `options.fields` (new, mirroring the existing `resources.fields` the
    `hourly-resources` plugin uses) and `resources.fields`. **While the plugin is not installed or not
    active, the switch is not rendered at all**, `/public/v1/guest/**` answers 404 `PLUGIN_INACTIVE`, and
    nothing in the core behaves differently. Deactivating keeps the plugin's rows (reactivation restores
    the catalogue as it was); uninstalling follows the usual plugin data rules.
23. **What is sold.** Options and resources **linked to the stay's lodging** (`property_options`,
    `resource_properties`; a resource with **no** row there is « Tous les logements » in GuestFlow — choosing every
    lodging collapses to it — and is linked to every lodging, like the engine reads it, 2026-11-12) that are flagged
    in `guest_app_items`, not archived, and of a price type the app can sell by quantity:
    - options: `per_stay` (unit), `per_person` (unit = one person), `free` (always included), and the breakfast
      (rule 27bis); an internal option (`displayToClient = 0`), the cancellation insurance and the auto timed
      options (early check-in, late check-out) never;
    - resources: hourly resources (`per_hour`, scheduled — the nordic bath) and the `per_stay` and `free` resources,
      each only with an explicit `resource_properties` link to the stay's lodging. **Amended 2026-11-10 (audit R36b
      N2):** a `per_person` resource is refused, « Une ressource au prix par personne ne se vend pas dans
      l'application. »: the engine bills it quantity × party (`pricing.getTypeMultiplier`), so « 1 × Vélo » for 4 people
      was 40 € under « 10 € par personne », and « 4 » ordered for them paid 16 persons. A switch already on sells
      nothing (the shop re-judges every row); its editor then shows the reason under the switch, which stays enabled
      so it can be switched off (verification R36b R1, `GuestAppItemFields.stored-on.test.jsx`).
    Other types (`per_night`, `per_person_per_night`, `percent_of_stay`, progressive tiers, cancellation
    insurance, auto timed options such as late check-out) cannot be flagged — the switch is disabled with the
    reason. An item flagged but not linked to a lodging is simply absent from that lodging's shop.
24. **Prices come from GuestFlow, per lodging, as the site shows them.** Each item reuses the
    website-booking projections (`toPublicOption` / `toPublicResource`, `publicProjections.js`) for the
    **stay's** property: effective per-property price (`property_option_prices.price`,
    `property_resource_prices.price`), server-made `priceUnitLabel`, EN title from the translation catalogue.
    The guest-app projection adds only `imageUrl`, `shortDescription`, `maxQuantity`, `needsStaff` and the
    free / included state of rule 25. Prices are TTC. **Every amount is priced by the same core engine as
    the fiche** (`utils/pricing.js` + the `hourly-resources` price contributor): the app's quote, the order
    and the line written on the fiche can never disagree.
25. **Free in one lodging, paid in the other.** The per-lodging rules GuestFlow already holds are applied
    as they are, never re-implemented:
    - a per-property price of **0 €** → the item shows « Inclus » for that lodging (and its price elsewhere);
    - an option's **free units** (`property_option_prices.freeUnits`, own-channel bookings only — rule 53 of
      `tariff-recipes/spec.md`, `applyFreeUnitsToLine`) and a resource's **free minutes**
      (`property_resource_prices.freeMinutes`) are granted **once per stay** (the stay's tariff snapshot grant wins over today's catalogue): the server
      subtracts what the stay already received (its lines on the fiche, which already carry its confirmed, paid
      and delivered orders, rule 34; a card order awaiting payment reserves nothing, rule 35) and shows what is left
      (« 1 h offerte avec votre séjour », « 1 h offerte — déjà utilisée »);
    - an option **offered by default** to the lodging that the stay already carries is ordered again as a line of its own, billed
      (rule 107, which replaced « Déjà inclus dans votre séjour » on 2026-11-13); the **cleaning** the stay already carries is not sold
      again (rule 115);
    - an item not linked to the stay's lodging is not shown;
    - a 0 € item (included or free) is limited per stay to its `maxQuantity`, counted across orders.
    The quote prices an order on the stay **as it is**: a card order awaiting payment reserves no free unit and no minute, so the
    shop's « déjà utilisée » counts only what is on the fiche. *Reading of 2026-11-13 (owner), replaces the review of 2026-11-09, which
    priced after the pending orders (`pending`): an unpaid card order does not exist (rule 35).*
    An order whose quote total is **0 €** (only free / included units) needs no payment and no name: one
    button « Réserver », the order is `confirmed` and written to the fiche like a note order (rule 34).
26. **Categories.** Items are grouped by the existing option `category` (e.g. « Boissons »,
    « Alimentation », « Bien-être »), in the core's category order (French collation, `groupOptionsByCategory`) until the studio gets a category
    order, and inside a category by the plugin's `sortOrder`, then title; hourly resources appear in « Bien-être »;
    items without a category and non-hourly resources come last under « Autres ». An empty category is not shown.
27. **When the shop is open.** Exactly when the core mid-stay extras window is open for the stay
    (`midStayExtrasWindow.js`: from `startDate` until the end-of-stay complement is collected). Pre-arrival sessions see the catalogue read-only (a visitor has no shop, rule 11bis) with « Disponible pendant votre séjour ». After the
    complement is collected: « La boutique est fermée. Bon retour chez vous ! ».
27bis. **Breakfast** (decided 2026-11-05 with Q9). The seeded breakfast option (`autoOptionType='breakfast'`,
    `per_person_per_night`, `utils/breakfastSeed.js`) is sellable despite rule 23's exclusion of its price
    type. Ordering it means choosing the mornings left in the stay, the number of people (up to the party size) and
    the hour: one hour chosen applies to every chosen morning where it is a valid delivery time (rule 41), a
    morning where it is not is shown unavailable at that hour; each morning keeps its own time in the stay's
    breakfast line `cardOccurrences`. Priced per person and night by the core engine, shown to the guest « par
    personne et par matin »;
    it appears on the planning's `BreakfastDayCard` only, never on a « Commande client » card. A stay that already
    includes it orders it at 0 €, which only sets its mornings and hour; a stay's breakfast line with no morning
    placed yet keeps its quantity — the order places mornings, never lowers the line. Staff-prepared items also follow the
    service hours of §3.G.

#### Hourly resources — the GuestFlow resource planning is the only truth

28. **Availability is read from GuestFlow's resource planning, never from a copy.** The slot list of an
    hourly resource is computed by the `hourly-resources` plugin itself, through the same functions as the
    arrival SAS picker and the Calendrier › Ressources page:
    - occupancy = `occupancyModel.listRange` — every **guest session** of every reservation
      (`reservation_resources.sessions`), every **outside booking** (`resource_bookings`, the
      « extérieurs ») — the slots of guest-app orders awaiting payment are **not** held (rule 35, reading of 2026-11-13);
    - slots = `availability.buildDays` / `validateBlock` — slot grid (`slotDuration`), opening window
      (`openTime`/`closeTime`), open days and closed days, turnover between uses (`turnoverMinutes`),
      minimum use (`minimumUsageMinutes`), capacity (`quantity` units of the resource), the thermal model
      (`heatUpMinutes` from cold, `heatRetentionMinutes` once warm), the past (`notBefore = now`), and the
      stay's own bounds (check-in → check-out);
    - prices = `hourlyPricing.priceSessions` — day rate, evening rate after `hourlyEveningStart`, the
      lodging's price and free minutes (rule 25).
    The guest app never sees another guest's identity (the occupancy rows carry none) — it receives only
    `{ date, slots:[{ start, end, state, priceLabel }] }` with `state ∈ free | evening | taken | closed |
    heating | staff | past`.
29. **Several uses, several days.** The guest may book several slots, on several days of the stay, of one
    or more hourly resources, in one order; each slot is validated against the others of the same order
    (they occupy the resource too). Removing a slot re-validates the others; the quote returns any session no
    longer bookable (past, taken, heating, staff) as `unavailable`, and a slot that was warm only thanks to a
    removed or moved session is re-checked under rule 31. In the cart each unavailable session has its own
    « Retirer » and blocks the order until removed; from the slot picker only the sessions still free go to the
    cart (review 2026-11-09).
30. **Ordering writes the planning.** A committed order adds its sessions to the stay's
    `reservation_resources` line (creating the line if the stay had none, raising its sold hours otherwise),
    so the session appears at once on Calendrier › Ressources, on the day's planning card, and on the
    ignition card « Allumer le bain » of `resource-ignition-task.md` — exactly as if the operator had placed
    it from the fiche. A slot taken between the quote and the order is refused (`SLOT_TAKEN`) and the picker
    reloads.
31. **Lighting needs staff.** When a slot needs the resource heated from cold, its ignition time
    (`start − heatUpMinutes`, as the ignition card computes it) must fall inside the service hours of §3.G;
    otherwise the slot is `staff` and is not listed (§6.4). A slot
    that follows a use while the resource is still warm needs no ignition and is not constrained.

#### Cart, payment, commit

32. **Cart.** Lives on the device (local UI state, persisted in `localStorage` for the session only). The
    total shown is **always** the server's answer to `POST /guest/orders/quote` — the client never adds
    prices. A quote that fails leaves no total: the order button waits for a quote that succeeds. Adding to
    the cart never goes past the article's bound: the product sheet's stepper counts what the cart already
    holds (review 2026-11-09). The cart survives a reload of the app.
33. **Two ways to pay, the guest chooses** at checkout (for a non-zero total):
    - **« Payer maintenant »** (card): the server creates the order `awaiting_payment` and a Qonto payment
      link of type `complement` for exactly its quoted total, with the order's lines as VAT basket (what the engine raised
      beside them, such as a percentage of the stay, is one more line « Ajustement du séjour lié à la commande »); the app
      redirects to Qonto; the return lands on `/commande/<id>` which polls the order status.
      No name asked — the stay link is the proof (rule 2).
    - **« Ajouter à ma note »** (end-of-stay bill): no name asked either (rule 2); the order is `confirmed` at
      once and its lines join the stay's end-of-stay complement, collected at the departure SAS as today.
    « Payer maintenant » is hidden while the `online-payment` plugin is inactive or Qonto is disconnected.
34. **How an order lands on the fiche.** A confirmed order (note or 0 €) or a paid order (card) is written
    by the **core** as mid-stay extras on the reservation — the same write path as the operator's `PUT
    /api/reservations/:id` on a locked fiche (rules 1 and 9 of `mid-stay-extras-on-locked-fiche.md`), in one
    transaction with the order status, with the reservation history entry « Commande client #12 ». Quantities
    add to the existing line of the same option/resource (no duplicate line). Note orders flow into
    `endOfStayComplementDetail` with `source:'midStayExtra'` exactly like an operator addition — no new
    arithmetic.
    > **Amended (pricing-components rules 13, 85, slice d of PR C):** an order no longer adds to the stay's line of the same article — each unit, per-person and resource
    > line of an order is a NEW line (breakfast mornings still join the stay's breakfast line). Consequences: a per-person article ordered twice is two lines whose persons add up for
    > the ceiling of rule 55; the free units and minutes of an article are counted once across its lines, so an article the fiche offers is ordered as a billed line of its own and the
    > « never confirmed at 0 € » refusals of rules 55, 60 and 61 no longer fire for it (a quote asked beyond the free units left is billed, not refused).
35. **Card orders** are recorded as **already paid**: the lines join the reservation, and the payment is
    recorded against the reservation's payment ledger as a `complement` payment (amount, date, Qonto
    reference), so the end-of-stay complement owes nothing for them and the accounting books the money on
    the payment date. This wires the `complement` type end to end: `ensurePaymentLink` accepts it **only**
    with an explicit guest-order basket, `applyPaidEffect` gets a `complement` branch that commits the order.
    Exempt from the arrival-day lapse (`payment-link-lifecycle.md` rule 9); its own lifetime is **30 min**.
    **Amended 2026-11-12 (owner, Q-C3):** the order's line appears **only once paid**. A pending card order writes no line on the
    fiche, and the line is written by the paid effect.
    **Reading of 2026-11-13 (owner): an unpaid card order does not exist** — « tant que le paiement n'est pas passé, la commande ne
    doit pas nous arriver, elle ne doit même pas être enregistrée. Sauf s'il choisit de l'ajouter à sa note de séjour. » While
    `awaiting_payment` the order **reserves nothing**: no offered unit or minute, no price, no person (rule 55), no stock unit (rule 37ter), no
    hourly slot (rule 28); the staff sees nothing of it (not in « Commandes clients », « À préparer » or « Toutes », not on the planning, not in
    the SAS) and receives no push until it is paid. The row only lets the payment find its order (its link, its 30 minutes). The guest can
    abandon it from « Mes commandes » (status `abandoned`, chip *Abandonnée*, its lines back in the cart; a payment that lands on it anyway
    is `paid_conflict`, never committed). Rule 108 states what the payment does. At payment, a `deliverAt` earlier than payment + lead moves to the next valid slot and the order says so.
    **The fiche is never billed beyond the payment** (review of 2026-11-09): when the commit costs more than was paid
    (a price raised meanwhile, or the offered units spent by another order), the order is `paid_conflict`; no `deferredCents` gap exists any more (reading
    of 2026-11-13). When it costs less (a price lowered), the order is committed and
    only the gap is flagged « à rembourser » on the link (`basketJson.refundCents`), with its history entry
    (« 6,00 € sur 18,00 € payés… ») and the ledger row for that part. An unpaid order held no unit, so the stock is judged at payment,
    always (rule 37quater). **Several card orders may wait at once** (reading of 2026-11-13, replaces the final review of 2026-11-09 and its 409
    `CARD_ORDER_PENDING`): a second order, card or note, is accepted while one awaits its payment; each is sold at the price of the moment it is paid.
36. **Unpaid card order.** If the link is not paid within 30 min the order goes `expired`, nothing reaches the fiche. A payment confirmed after expiry (late webhook) still commits the
    order if its slots are still free; otherwise the order goes `paid_conflict`, the operator is pushed, and
    refunds by hand (refund out of scope). A `paid_conflict` payment is recorded on the reservation ledger as a
    `complement` payment flagged « à rembourser », with a history entry; no line is added. A late payment whose
    `deliverAt` is already past moves to the next valid delivery time and the order says so. A payment that lands after the
    stay was cancelled (or deleted) still reaches its order: the core hands a basket link to its owner before its
    cancelled / missing-stay exits, and the order goes `paid_conflict`.
    _(2026-12-10, loop December 2 round 3, guest-app-stay-d3)_ Whatever the reason of a stay order's `paid_conflict` (hour already on the fiche, price risen, order abandoned or cancelled, slot or stock gone), the guest reads ONE sentence naming none: « Ce paiement n’a pas pu être utilisé : l’équipe vous rembourse. » / « This payment could not be used: the team will refund you. » (the same for « Mon bain » orders other than an extension); the staff push carries the conflict's own reason (`outcome.reason`), the generic per-kind text only as fallback. Test: `guest-app-conflict-wording.unit.test.js` (2).
37. **Limits.** Per order: ≤ 20 lines, each quantity 1…`maxQuantity` (plugin field, default 10), total
    ≤ 500 € (plugin setting). Per session: 10 orders / hour. Out-of-range → 400 with the documented code;
    the app's steppers already respect `maxQuantity` (UX only).
37bis. **Stock per article** (Adrien, 2026-11-06). Each option, and each non-hourly resource, may follow a stock,
    set in the GuestFlow editor's « Application clients » section (rule 22, §6.6) — the only place it is edited; the
    studio's shop screen shows it read-only with « Modifier dans GuestFlow »:
    - « Suivre le stock » (off by default — an article without it is never limited), « En stock » (an integer the
      operator types at each restock; saving it sets the stock at that moment, with the history line « Stock réglé
      à 24 — Sophie, 6 nov. 14:02 »), « Prévenir sous » (optional low-stock threshold);
    - « En rupture » (a manual switch, independent of the count: on = sold out now, whatever the count says).
    One stock per article for the whole estate (a single cellar), never per lodging. Hourly resources (the bath)
    have no stock: the resource planning is their truth (rule 28); neither has the breakfast, ordered by the morning
    (rule 27bis) — the editor refuses the switch for both (`NO_STOCK`). Switching « Suivre le stock » on asks for « En
    stock » once; a restock is what the cellar holds *now*: what the stays already took is not taken from it again.
37ter. **Every sale counts, when the article leaves the cellar** (Adrien, 2026-11-06). (Amended 2026-12-23 by specs/emails/stay-app-from-booking.md rules 3bis-3e): an app order taken before J-7 of its stay is a pre-order that neither counts nor holds until then. The stock goes down for the
    app's orders *and* for the lines the website or the staff put on a reservation, at the moment the article is
    actually taken:
    - an app order counts when it is confirmed (note, 0 €) or paid (card); a card order awaiting its payment holds **nothing** (rule 35,
      reading of 2026-11-13);
    - a line already on the reservation counts on the **arrival day** of the stay (the plugin's arrival sweep —
      idempotent, every 5 minutes, so within minutes of midnight — and at once for a stay created or moved to a start
      date already reached); a line added or raised
      during the stay counts when it is written; a stay cancelled before its arrival never counted anything;
    - a counted quantity that goes down (a line lowered or removed, a cancellation after arrival) returns to the stock.
    The plugin keeps what it has counted per reservation and article (`guest_app_stock_counts`) and reacts to the
    core's `reservation.created / updated / cancelled / deleted` events (`plugins/sdk/eventBus.js`), so nothing in
    the core changes; an app order writes its count in the same transaction as its commit, so the event that
    follows finds nothing left to count. Staff and website sales are never refused: the stock may go below 0
    (shown « −2 » in the editor).
37quater. **Sold out = the app stops selling it, the staff is told.** An article whose stock (minus the units held)
    is 0 or less, or switched « En rupture », shows **« Épuisé »** in the app, its « Ajouter » disabled; the
    stepper stops at what is left (« Plus que 2 »); a quote or an order beyond it answers 409 `OUT_OF_STOCK` with
    the units left (`{ itemKey, left }`), and the cart shows the line « Plus que 1 disponible » with the quantity lowered. The website keeps
    selling it for future stays (the cellar will be restocked) and the reservation editor shows a warning
    « Stock : épuisé » without blocking. Reaching the « Prévenir sous » threshold, then 0, pushes the channel
    « Commandes clients » once each (« Stock bas : Cidre — plus que 3 », « Cidre épuisé ») until the next restock.
    A late card payment (rule 36) whose units are no longer available goes `paid_conflict`, like a taken slot.
38. **Order follow-up.** « Mes commandes » lists the stay's orders with status chips: *En attente de paiement*, *Payée*, *Sur votre note*, *Offerte* (0 €), *Payée · à rembourser* (`paid_conflict`), *Expirée*, *Abandonnée*; a second chip *Prévue {jour heure}* / *Livrée* for orders with a delivery, *Prête {jour heure}* / *Retirée* in
    pickup mode (rule 41bis). An
    unpaid card order shows « Paiement par carte en attente » and no preparation step until it is paid. The guest cannot cancel a
    confirmed order from the app (« Contactez-nous » → booklet contact block). The return from Qonto follows the
    order without giving up on the network (tried again, waiting longer each time); after its try limit it says
    the payment is not confirmed yet and offers « Vérifier à nouveau ». « Abandonner et revenir au panier » merges
    the order's lines into the cart as it stands (review 2026-11-09). « Reprendre le paiement » is not offered: the
    order payload carries no payment link (§9).

38bis. **« Commandes en cours » on the home only while something is pending** _(Adrien 2026-12-05)_. Each order of
    `GET /orders` carries `inProgress`, decided by the server (`orderProgress.js`); the home's row shows the latest
    order where it is `true` and disappears when none is. An order is in progress while it **waits for its payment**
    (`awaiting_payment`), or, `confirmed` / `paid`, while one of its lines is **still to hand over**: an article the
    team prepares (`needsStaff`, rule 39) not yet `delivered`, a breakfast with a morning today or later (Paris
    calendar). A **booked bath is not**: its card already sits above the row on the home
    (`specs/guest-app/guest-app-bath-home-scheduling.md`) and nobody ever marks a session delivered; nor is a
    self-service article, which nobody delivers; nor an **arrival hour awaiting its card** (not `bathOnly`): the arrival card
    (`arrivalTime.state = pending`, « Reprendre le paiement ») already shows it (loop-dec round 1; a bath moved alone has no
    such card, so its row stays). An expired, abandoned or to-refund order is not either. « Mes
    commandes » still lists every order (rule 38).

### 3.G Service hours — orders that need someone on site

39. **Staff-prepared items.** Each sold item has a plugin flag **« Préparé par l'équipe »** (`needsStaff`)
    and a **preparation lead time** (`leadMinutes`, default 30). Drinks, platters, firewood, breakfast… are
    staff-prepared; a self-service item (e.g. a code-locked product) is not. Hourly resources are governed by
    rule 31 (their ignition), not by `needsStaff`.
40. **Service hours are configured in the plugin** (Studio › Réglages › Horaires du service): for each
    weekday, zero to three time ranges (e.g. Mon–Sat 08:00–12:00 and 16:00–20:00, Sun 09:00–12:00), plus
    **exception dates** (closed day or different ranges — holidays, staff absence). The establishment
    closures of GuestFlow (`establishment_closures`, all-properties rows) close the service too. Optionally
    per lodging (both lodgings share them by default). An operator absence entered by the hour
    (`specs/pricing/hourly-absences.md`) leaves the shop open and offers no delivery time inside it.
41. **Ordering a staff item = choosing a delivery time.** The cart asks « Quand souhaitez-vous la
    recevoir ? » with server-computed delivery times t (30-min steps) such that check-in ≤ t < check-out and the preparation
    interval [t − max(leadMinutes), t] lies after *now* inside one service range. Delivery times have no
    capacity limit (decided 2026-11-05): an order holds no delivery slot and there is no `DELIVERY_SLOT_GONE`. The first slot is preselected, labelled « Dès que possible — vers 17 h 30 » only while the service is open now.
    No service hours stored at all (neither shared nor per lodging) = no constraint: the service counts as always
    open and the plugin's setup status says « horaires du service à configurer ». Once anything is stored — shared or
    of any lodging — a day without a range is closed. A lodging with weekly ranges of its own follows them with its
    own exceptions; one with exceptions only keeps the shared week, its dates replacing the shared ones (review of
    2026-11-09). t is strictly before the check-out. While nothing is stored, establishment closures are not applied either (a closed
    domain has no stay in progress). An ignition may fall at the very end of a range. Reading of 2026-11-10 (audit
    R36-S2): the times are real instants, labelled by the Paris wall clock — on the night the clocks go back the first
    time is still the lead away, and on the night they go forward a wall time that does not exist is never offered.
41bis. **Delivered or picked up — one setting for every lodging** (Adrien, 2026-11-06). Studio › Réglages ›
    Service holds « Les commandes sont… » **Livrées au logement** (default) | **À retirer**; « À retirer » asks for
    the **pickup place**, one plain text field (e.g. « À l'accueil, maison principale — sonnez à la porte
    verte »), required to save, relayed as typed in both languages. The mode and the place are stored on each order
    when it is taken, so a later change rewrites no order; « À retirer » saved without a place (through the generic
    plugin settings, which judge one key at a time) leaves the orders delivered rather than pointing nowhere. Pickup mode only changes the words: the cart asks
    « Quand souhaitez-vous la récupérer ? », a time t means « ready at t » (the same preparation interval as rule
    41), the push and the Commandes clients page say « à retirer » and their check reads « Retirée ».
41ter. **After ordering, the guest knows when and where.** The confirmation screen (once paid for a card order) and
    the order in « Mes commandes » state, built by the server from `deliverAt` and the mode:
    « Prête aujourd'hui à 17 h 30. Lieu de retrait : À l'accueil, maison principale… » (the place as typed) or
    « Livrée à L'Estiva aujourd'hui vers 17 h 30 ». The
    time is the chosen one (« Dès que possible » = now + the longest `leadMinutes` of the order's staff items,
    rounded to the next 30-min step inside the service hours, rule 41). Only staff-prepared items carry it: an
    hourly resource keeps its own line (« Bain nordique — ven. 20 h, il sera chaud »), a self-service item none;
    an order with no staff item shows no preparation time. A time moved at payment (rule 35) is stated once, by the order's notice « Livraison décalée au … »: the view carries no `promise` and no `movedNotice` for it (_loop December R2, 2026-12-09_; the same information never twice on a screen).
42. **Outside service hours the guest can still order, for later.** The shop shows a banner « Le service
    reprend demain à 8 h — vous pouvez commander dès maintenant pour plus tard » and the delivery picker
    starts at the next opening + lead time (rule 41). No opening left before departure: « Le service est fermé
    jusqu'à votre départ ». During an operator absence the banner reads « Vos articles seront disponibles à
    partir du … Vous pouvez commander dès maintenant. », also in the cart, and « Dès que possible » is not offered
    (`specs/pricing/hourly-absences.md` rules 12-12bis). When the service does not reopen before the check-out, the
    shop is closed to that guest, « La boutique est fermée jusqu’à votre départ. », for every article; the bath is
    not concerned (same spec, rule 12ter). An item whose last possible delivery is past check-out is shown
    « Plus disponible pour votre séjour ».
43. **The delivery time drives the staff.** The order carries `deliverAt`; the push of rule 44 states it;
    a planning card « Commande client » appears on the planning day of `deliverAt` (contributed by the plugin
    through `planning.days`), with the staff-prepared lines only (flagged `needsStaff` in the order's snapshot when it
    was taken; a self-service article of the same order is not prepared) and a « Livrée » check.

### 3.H Staff side

44. **Push.** Every confirmed or paid order pushes the new channel **« Commandes clients »**, **once**: an order put
    on the end-of-stay complement (or at 0 €) pushes as soon as it is confirmed; a card order pushes **only once
    paid**, never while it awaits its payment, nor when it is abandoned or expires (Adrien, 2026-11-06)
    (`guest-orders`, declared by the plugin with `ctx.pushChannel`, whose keys are kebab-case) to subscribed staff. Its words (Adrien,
    2026-12-30): title « Achat boutique — Marie Dupont »; first line the lodging, with « du ven. 6 nov. au lun. 9 nov. » until the stay's planned
    check-in hour, no dates once it has begun; second line « Achat : 2 × Cidre pour 18 h, 1 h bain nordique ven. 20 h (sur la note) » (pickup mode:
    « … à retirer 18 h »). An order to refund is titled « Commande client à rembourser — Marie Dupont ». A session booked outside any stay gives the first
    name only (all the plugin receives), the resource and its hours, with its day until it starts. The push opens **the stay's fiche** (`/reservations/:id`), where the order's
    lines already stand (rule 46), so the operator sees what was added (Adrien, 2026-12-28, after a « Ménage » taken in the
    app opened the orders list instead); an order of a session booked outside any stay, and an order paid but impossible to
    honour (« Commande client à rembourser »), still open the order on the *Commandes clients* page (`?order=`), where its
    delivery or its refund is handled.
44bis. **Dashboard card « Commandes clients ».** The home's « À traiter » box shows, for the admin, one information
    subject (`guest-orders-recent`, severity `info`, never pinned) listing the orders that pushed (rule 44) during the
    last 24 hours, newest first, the same way as « Nouvelles réservations » (`specs/planning/dashboard-ical-new-reservations.md`):
    title « Commandes clients », detail « Sur les dernières 24 h ». Each row: guest and lodging, the order's lines
    in the words of its push (« Ménage (sur la note) »), its age (« il y a 2 h »); a click opens the same page as its
    push (the stay's fiche, or the order on *Commandes clients*). Read-only, no « Vu »: a row leaves at the end of its
    24 hours; an order cancelled since leaves at once. The window is read from the moment the order pushed
    (`confirmedAt`: for a card order, when GuestFlow saw its payment; `closedAt` for an order to refund, an arrival-hour or
    travellers one included). Nothing new is stored.
45. **Orders list in GuestFlow.** A page *Commandes clients* (the same name as the push channel, review of
    2026-11-05) (contributed by the plugin; sidebar, under the
    day-to-day group) lists orders by delivery time, filter « À préparer / Toutes », each row: lodging, guest,
    lines, delivery time, payment mode, status, « Marquer livrée ». « À préparer » keeps to the stays not ended yet
    (an undelivered order of a past stay ages out; « Toutes » still shows it). Bath sessions appear in the resource
    planning as any session (rule 30). The page is the admin's (2026-11-09): the reception role sees only the
    dashboard, the planning and its account (`reception-role-checkin-only.md`) and marks an order delivered from its
    planning card (rule 43), whose endpoints it may call. Since 2026-11-10 (audit R36 A36-3) the list itself
    (`GET /api/guest-app/orders`, amounts and payment included) answers 403 to the reception: no money reaches it
    (`reception-role-checkin-only.md` rule 4).
46. **The fiche** shows the order's lines as normal lines (they are), and the history entry links to the
    order.

### 3.I Booklet studio (dedicated web app)

47. **A separate web app**, « Studio du livret », served by GuestFlow at `/studio` on the admin host while
    the plugin is active, with its own lightweight layout optimised for content editing (tablet-first),
    **signed in with the GuestFlow admin account** (same session cookie as `/api`, so no second login on the
    same browser). Roles: admin only; the reception role has no access. The user is re-read on every request through the
    core's own `requireAuth.revalidate`: a deactivated, deleted or demoted admin, or one held to a password change,
    gets no studio from an old session.
    _(2026-12-31, mock-up `docs/specs/guest-app-studio-menu-entry.html`; the owner chose the top bar)_ **One icon in the top bar**, « Studio
    de l'appli », on every page, admin only, gone with the plugin: a `nav.items` entry with `topBar` (specs/planning/shell-and-home-day-first.md
    rule 27). A GuestFlow older than that rule draws it in the side menu, right under « Commandes clients » (guest-app 1.43.0). Its route
    `/studio-appli` only leaves GuestFlow for `/studio`, in the same tab and without a step in the browser's history; the Studio's top bar
    leads back. The button of the plugin's settings stays.
48. **Lodging first, read from GuestFlow** (Adrien, 2026-11-06: nothing hard-coded). The studio opens on a
    **lodging switcher** listing every non-archived GuestFlow property, with its GuestFlow name, in GuestFlow's
    order, read on each load — a property added in GuestFlow appears without any action (greyed « Hors
    application » until switched on, rule 11quater), a renamed one shows its new name, an archived one disappears
    (its configuration is kept). The articles, prices, titles, categories and stock are also read live. Only
    what comes from outside GuestFlow is cached — the Soliomap feed (rule 15bis) — and Réglages carries a
    **« Synchroniser »** button that refreshes it at once (« Synchronisé il y a 2 min »). Every screen works
    on the selected lodging: *Modules* (switches + drag order, rule 11bis), *Infos du logement* (wifi, hero,
    contacts, rule 11ter), *Livret* (that lodging's pages), *Boutique* (presentation of the items sold there).
    A shared page shows a « Partagée avec L'Estiva » chip, and saving it says « Modifie aussi L'Estiva ».
    **Edits:** pages (create, reorder by drag per lodging, share with / restrict to lodgings, duplicate to a
    lodging, publish / draft, icon, cover photo),
    blocks (add from a palette, reorder, edit FR / EN side by side), photos (upload, crop to the block's
    ratio, alt text), shop presentation (per sold item: photo, short description FR/EN, `maxQuantity`,
    `needsStaff`, `leadMinutes`, category order; the price, title and stock stay GuestFlow's — read-only here with
    « Modifier dans GuestFlow »), service hours and delivery / pickup (rules 40, 41bis), app settings (app name, hero photo per lodging,
    Soliomap URL + « Intégrer dans l'app », order limits, regenerate a lodging's QR code, print the QR poster
    PDF per lodging). « Publier » publishes one lodging's booklet; publishing a shared page republishes it in
    every lodging it is placed in.
    _(2026-12-09, `guest-app-studio-subject-interface.md`)_ **Amended:** the Studio holds no screen of its own. GuestFlow lists the *subjects* (a lodging, a bath, the establishment's shared settings, tomorrow a sauna) with their instances and screens (`GET /studio/subjects`), and every screen — sections, typed fields, words, limits, values, refusals, preview model — is what GuestFlow answers; the addresses are `/logement/:id/…`, `/bain/:id/…`, `/etablissement/…`. The switcher, its screens and the lists above are what that interface sends today.
    _(2026-12-08, `guest-app-studio-bath-as-lodging.md`)_ The switcher's list is titled **« Lieux »** and, after the lodgings, also holds
    the bath spaces (one per hourly resource sold outside a stay), which open their own screens — Modules, Infos du bain, Livret — with the phone preview.
49. **Live preview.** The editing screen shows a phone-frame preview of the page rendered by the real guest
    components, for the chosen lodging and language. « Publier » makes the draft the guest version; until
    then guests see the previous version.
    _(2026-12-09, `guest-app-studio-subject-interface.md` rules 18-23)_ **Amended:** the Studio draws the phone with the guest components, but from a *preview model* GuestFlow answers for the posted draft (home, page, shop, smart home) — the tiles are the guests' own, the sample stay or session is the subject's; a refused draft keeps the last model with « Aperçu figé : corriger les champs signalés ».
50. **One flag, two views.** The sell switch and its fields (rule 22) are edited in the studio's shop
    screen *and* in GuestFlow's option / resource editors (plugin contribution) — same rows.

### 3.J App shell, install, look & feel

51. **One codebase, three layouts.** Mobile: bottom tab bar (Accueil · Portail · Domotique · Livret · Boutique · Commandes — each only when its module is
    usable now, six at most, labels at 10 px when six; _amended 2026-12-04 by specs/guest-app/guest-app-feedback-4-14.md rules 10-12, which also give every screen but the home a back arrow to the previous screen of the app_) +
    floating cart bar. Tablet (≥ 900 px): navigation rail + two-pane booklet (index | page) and shop (catalogue
    | cart). Desktop (≥ 1200 px): same, content max 1200 px, hero wider.
52. **Installable PWA.** Manifest (`GET /public/v1/guest/manifest.webmanifest`: name from the studio, theme fir-green
    `#2E3B2A`, ground `#F5F0E6`, icons `/icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`), standalone display,
    offline shell + booklet (rule 21). After the second visit a discreet « Installer l'app » card (Android
    `beforeinstallprompt`; iOS: a sheet with the share → « Sur l'écran d'accueil » steps). Never on first load.
53. **Look & feel** — §6: the Domaine Solio identity of the site and the gate app (Marcellus + Karla,
    sapin / ocre / paper, square-cut, photo-led), the night register at night, one orchestrated motion per
    screen, WCAG AA in both registers, 44 px touch targets.
54. **The lookup opens a platform's number only** (D28, Claude under Adrien's standing « refuse first » order,
    2026-11-10; audit R36 A36-1). « Retrouver mon séjour » never opens a stay whose number the core generated
    (sequential, guessable): a stay sold on an own channel — judged by the platform's mode (`isDirectChannel`: `direct`
    and every platform « Compté comme vente directe »), never by its name — and a platform stay still carrying the
    core's `AAAAMM###` (or older `AAAA-MM-###`) number answer the one generic 404 `STAY_NOT_FOUND`, as an unknown stay
    does; a lookup session already open on such a stay dies on its next request. « Régénérer le lien » (SAS and
    fiche) also ends every lookup session of that stay: the operator's one way to close a stay to everyone. The stay
    link stays the capability of direct guests (rule 2).
    **Amended 2026-11-10 (audit R36b N1):** the shape is the core's exact one, `20YY` + month + a 3-digit counter
    (`^20\d{2}(?:(0[1-9]|1[0-2])\d{3}|-(0[1-9]|1[0-2])-\d{3})$`), pinned to `utils/reservationNumber.js` by the suite. The
    first shape (`\d{4}-?MM-?\d{3,}`) took any 10-digit Booking number whose digits 5-6 read 01-12 for the core's (3 of
    10 on the production copy): those guests read « Nous n'avons pas trouvé ce séjour ». A month's 1000th core number
    (4-digit counter) is not recognised by its shape; a direct stay is refused by its mode all the same.
    **D28 scope (2026-11-10, round 36b):** a platform's number (Booking, Airbnb, Gîtes de France…) is the platform's
    own; how guessable it is — Gîtes de France's 4-5 digits included — is the platform's matter, with the surname as the
    second factor and the per-IP limit of rule 6. Nothing more is refused for it.
55. **Never more persons than the stay can still be served, never a priced article at 0 €** (audit R36-M-H1). The
    engine serves a per-person line at most max(1, party, the lodging's capacity) persons
    (`pricing.resolveServedPersons`): an order whose persons exceed what is left of it is refused before anything is
    priced — 409 `PERSONS_EXCEEDED` « 3 personnes au plus pour « Planche apéritive ». » / « « Couverts » sert déjà
    toutes les personnes du séjour. », on the quote and the order, on the note, by card (no link minted), at 0 € and in
    pickup mode alike; the persons of a card order awaiting its payment are **not** counted (rule 35, reading of 2026-11-13). A breakfast asking more
    persons than its line already serves (that line keeps its persons, rule 27bis) is refused the same way: « Le
    petit-déjeuner du séjour est prévu pour 2 personnes. ». The refusal is the core's
    (`midStayOrderCommit` `ORDER_PERSONS_EXCEEDED`, `plugins-phase-1-sdk.md` rule 47 reading of 2026-11-10). And a
    priced article the engine adds nothing for, with no free unit or minute left to explain it (a line the fiche
    offers), is refused 409 `ITEM_UNAVAILABLE` « « Fagot de bois » ne se commande pas dans l'application pour ce séjour :
    contactez l'équipe. », never confirmed at 0 €.
56. **Every refusal in the guest's language** (audit R36-PUB-L1). The `code` of a `/public/v1/guest/**` refusal never
    moves; its `message` follows `?lang=`, else the guest's language (rule 19), as the public API's own envelope does
    (`site-english-version.md` rule 8) — the rate limits' answers included. One table (`refusals.js`) holds every
    refusal in French and English.
57. **Card orders per stay** (audit R36-PUB-L2). Each card order mints a payment link at the provider, abandoning frees
    the next one at once (rule 35) and a new session costs a link exchange: a stay places at most **6 card orders per
    hour**, whatever its sessions or addresses (`GUEST_CARD_ORDER_RATELIMIT_*`), the 7th → 429 « Trop de paiements par
    carte pour ce séjour en une heure : ajoutez la commande à votre note. ». A refused card order spends nothing; the
    note stays open.
58. **The guest host is never GuestFlow's own** (audit R36 A36-2 = R36-CON-M1 = R36-P1). A host-bound web app claims
    every path of its host but the core's trees (`plugins-phase-1-sdk.md` rule 48): set to the admin's address, the
    guest app took the back office over, its login and its settings included. « Adresse de l'application » is refused
    at save — 400 « C'est l'adresse de GuestFlow : en choisir une autre, par exemple sejour.domainesolio.com. » — when it
    equals the host of GuestFlow's public URL or one the saving request came through (its `Host`, its `Origin`). It is
    written by the plugin's own route only (`PUT /api/guest-app/studio/settings`, which sees that request): the generic
    plugin settings route refuses it, its GET leaves it out (an internal setting). A value already stored equal to
    GuestFlow's public host is ignored — no link, no QR, no app on it, the setup asks for an address again — and the
    core's loader never hands GuestFlow's own public host to any plugin's web app, so the back office stays reachable.
59. **The erase says what it drops, and drops the photos** (audit R36-P2). « Effacer aussi ses données » names the
    booklet pages and the photos besides the lodgings, orders and sessions (« 3 pages de livret », « 12 photos »), and
    deletes the photo files (`<uploads>/guest-app/`): erased, they are served no more. **Amended 2026-11-10 (audit R36b
    N5):** the core runs the plugin's clean-up inside its erase transaction, before the tables are dropped; the files
    are deleted once that transaction is over, and only when it dropped `guest_media`. A rolled-back erase (« Échec de
    l'effacement : rien n'a été effacé ») keeps the photos; a file deletion that fails after the commit is logged and
    leaves the files on the disk.
60. **Free units explain a 0 € line only up to what they cover** (audit R37-M-L1, reading of rule 55). The exemption of
    rule 55 for a priced article the engine adds nothing for holds only while the stay's free units left cover the
    line's quantity (an option), or its free minutes left cover the line's hours (an hourly resource). A line the fiche
    offers, asked beyond them, is refused 409 `ITEM_UNAVAILABLE` « « Fagot de bois » ne se commande pas dans
    l'application pour ce séjour : contactez l'équipe. », on the quote and the order, nothing written. *Why:* an option
    with 2 free units, offered on the fiche for 1 unit: an order of 4 units was confirmed at 0 €, the fiche line at 5
    units for 0 €, 30 € delivered unbilled per order.
61. **The article's title follows the request's language** (audit R37-C-L2, reading of rule 56). The quote's line
    labels (« 2 × Farm cider ») and every refusal naming an article — its `maxQuantity`, rule 55's persons left or
    none, rule 55 and 60's article not billable — read the title the shop shows in the request's language (the
    translation catalogue, French when none). The order stores the French catalogue title, as the stay-link notes
    say: its page, the staff's list, the push and the payment link read that one.
62. **The studio's refusals are sentences** (audit R37-INJ-L1). A refusal key of the guest's table that a shared helper
    returns (the booklet search's `searchLength`) reaches the studio as its French words, « La recherche fait de 2 à
    100 caractères. », never as the key.
63. **The plugin switched off during a visit shows « Application indisponible »** (audit R37-C-L1). Any request of the
    guest app answered 404 `PLUGIN_INACTIVE` naming the guest app — the loader's bare code — opens the « app
    unavailable » screen (§7, French or English), whichever page asked: never the code under « Réessayer ». `/gate`
    answering `PLUGIN_INACTIVE` for `gate-access` leaves the app open (rule 14). The studio reads the same answer as
    « Module inactif. ».
64. **The booklet import never echoes the password** (audit R37-EXT-2). `tools/livret/import.mjs` (repository `guestflow-plugin-guest-app`) reads the
    password at a prompt that writes nothing back (`prompt.mjs` `askSecret`: the question only, the typed keys never
    reach the terminal, Ctrl-C still stops the script), so it stays out of the scrollback, a screen share or a
    recording; `GUESTFLOW_PASSWORD` still replaces the prompt. The 2FA code keeps a plain prompt.
    **Sans test** here — the script and its test live in the plugin's repository, outside what GuestFlow lays (2026-12-30).

> **Rules 65-106 — « Mon séjour »** (ported from the branch `feature/guest-app-from-j7` into PR C, 2026-11-12). The J-7 code is
> rebuilt on the line API of `pricing-components.md`: rules 66, 67, 85, 90-93, 95-101 are reworded as references, **68 and 94 are dropped**
> (owner Q-C4, 2026-11-12), the card order line appears only once paid (Q-C3, rule 35), and rules 104-106 are new. Numbers are identities.

65. **The app is usable from the booking, ordering included** (Adrien, 2026-11-10; from J-7 until Amended 2026-12-23 by specs/emails/stay-app-from-booking.md, which opens it from the booking). The pre-arrival session of rule 2 — opened by
    the stay link, or by the lookup of rule 6 for a platform's number only (rule 54 and D28 unchanged: a number the core
    made never opens anything) — from **the booking** (the J-7 opening of the former `preArrivalOpensAt` is gone) until the window opens (check-in − 3 h) reads and
    uses the shop like a stay session: the catalogue, the slots, the delivery times, the quote, the order, « Mes
    commandes ». It still has no gate (rule 13). There is no visitor mode before the stay any more: the visitor mode serves the ended stay and the poster only. A lookup session and a link session get exactly the same. The session
    keeps rules 4 and 9: at the window's opening a link session ends and the app exchanges the link again; a lookup
    session moves to the stay by itself. *Why:* a guest who wants cold drinks or a bath on the evening of the arrival
    orders them before leaving home.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
66. **An order taken before the arrival is collected at the arrival.** *Reworded in PR C (2026-11-12) on the pricing refonte.* The
    order is a sale on the stay's line API (`extraSale`, `pricing-components.md` rules 8, 9, 10, 13: it appends its own lines, it
    never re-prices the nights, the extra guests or the tourist tax, and it is not measured against a bucket). SCHEDULE routes
    the amount to the **arrival complement** while the arrival is not reached (rule 104) and the line is stored with `collectAt =
    'arrival'`; once the arrival is marked it is today's end-of-stay commit (rule 34, `collectAt = 'departure'`). The retired
    `midStayOrderCommit` measure and its refusals (`ORDER_OFF_ARRIVAL_COMPLEMENT`, `ORDER_STAY_PRICE_MOVED`, `ORDER_PAID_BEFORE_ARRIVAL`,
    `ITEM_UNAVAILABLE` on a zero remainder) are replaced by the line API's own refusals (rule 9, rule 30 `PRICE_CHANGED`). The arrival SAS
    collects that complement with the rest of the arrival payment — one payment (`single-payment-at-check-in.md`), the
    mixed-method rules of `mixed-method-payments.md`, « Plus tard » and « Percevoir en fin de séjour » as for any complement; a
    complement left « Plus tard » or deferred carries it to the departure (`defer-arrival-complement-to-checkout.md`), never billed
    twice. *Why:* before the arrival there is no end-of-stay remainder.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
67. **Before the arrival, card or « Régler à l'arrivée ».** *Amended 2026-11-10 (Adrien, fifth message; Q13), reworded in PR C.* From
    the booking the guest pays by card exactly as during the stay: the `complement` basket link of rule 35 (30-minute life, one card order
    awaiting payment reserves nothing, `paid_conflict` rules unchanged), committed at payment by rule 85. `canPayCard` is true whenever the
    shop is open and the `online-payment` plugin is live and connected; `CARD_AFTER_ARRIVAL` is retired. The note button reads the
    server's `noteLabel`: « Régler à l'arrivée » / « Pay on arrival » before the arrival, « Ajouter à ma note » / « Add to my bill »
    after it. The shop payload carries `orderCollection` ∈ `arrival | departure | closed`, read from the stay clock (rule 104) and
    the settlement of the stay (`pricing-components.md` rules 20, 21): `arrival` while the arrival is not marked, `departure` once
    marked with the end-of-stay complement open, `closed` once it is collected. The choice is presented by rule 86.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
68. ~~**A stay whose pre-arrival money is still due orders on site.**~~ **Dropped 2026-11-12 (owner, Q-C4).** The shop is open from the booking
    for every stay whatever its payment state: an order is accepted and added to the arrival complement, and `ORDERS_OPEN_ON_ARRIVAL`
    / `orderCollection = 'unavailable'` no longer exist. The amendment of 2026-11-10 (platform stays order from J-7) holds for
    every stay. The number stays an identity.
    > **Sans test** — dropped rule (owner Q-C4, 2026-11-12): nothing to prove, the refusal no longer exists.
69. **Every time offered lies inside the stay, and the server judges it.** The bounds of rules 28, 27bis and 41 are kept
    and pinned for a pre-arrival session, where *now* lies days before the check-in: a delivery or pickup time t has
    check-in ≤ t < check-out (arrival day never before the check-in time, departure day strictly before the check-out
    time); an hourly session starts at or after the check-in and ends at or before the check-out (`hourly-resources`
    `boundsOf`); a breakfast morning is a morning of the stay (the day after each night). The check-in and check-out
    are the reservation's `checkInTime` / `checkOutTime` (filled from the lodging at creation), else 15:00 / 10:00
    (`stayWindow`), read the same by the delivery times, the slots and the window. A time sent outside is refused at the
    quote (`deliverAtUnavailable`, `unavailable` on the session or morning) and at the order (409
    `DELIVERY_TIME_UNAVAILABLE` for a time; `SLOT_TAKEN` or `ITEM_UNAVAILABLE` for a session or a morning, as rule 29
    answers), never moved into the stay. Before the check-in, « Dès que possible » is never offered (`asap: null` while now < check-in): the first time
    is preselected with its day (« ven. 13 nov., 16 h 30 »), and the service banner of rule 42 reads « À partir de votre
    arrivée, le ven. 13 nov. » / « From your arrival, Fri 13 Nov » (pickup alike).
    **Amended 2026-11-10 (Adrien, second message):** the day list the guest picks from holds **only the stay's days**
    (arrival day to departure day): a day that holds no time once presence, service hours and lead are combined (rule 77)
    is shown greyed with its reason (« Service fermé », « Complet ») and cannot be picked; a day before the arrival or
    after the departure is never listed, not even greyed (**amended 2026-12-25, rule 132(d): a day already past is no longer listed either**). The nordic bath follows the
    same presence bound with the bath's own hours (rules 78-80).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
70. **The J-7 e-mail gives the link and says what the guests can already do.** **Amended 2026-11-10 (Adrien, third
    message):** no word about paying or settling, no app name, no tour of the features: two short sentences and the link.
    The operator script `tools/livret/import.mjs` (repository `guestflow-plugin-guest-app`), which already adds the J-2 paragraph (slice I), also adds a
    paragraph to the stored J-7 template (`arrival_reminder_7d`), French in `body`, English in `bodyEn`:
    - FR: `{{#if hasStayAppBath}}Vous pouvez déjà commander ce que vous aimeriez trouver à votre arrivée, et programmer
      votre séance de bain nordique : {{stayAppUrl}}` + blank line + `{{/if}}{{#if hasStayAppShopOnly}}Vous pouvez déjà
      commander ce que vous aimeriez trouver à votre arrivée : {{stayAppUrl}}` + blank line + `{{/if}}`
    - EN: the same two blocks (« You can already order anything you would like to find on arrival, and book your nordic
      bath session: … » / « … on arrival: … »).

    **Implementation note (2026-11-10):** the template renderer's conditionals do not nest (single-level, non-greedy), so the
    nested `{{#if hasStayAppShop}}…{{#if hasStayAppBath}}` first written here could not render; the paragraph is two flat
    blocks and the plugin declares a third flag, **`hasStayAppShopOnly`** « Si boutique Mon séjour sans bain » (`hasStayAppShop`
    and not `hasStayAppBath`). The three flags are offered in the J-7 and the J-2.

    ~~Earlier wording (« Votre séjour a sa petite application, « Mon séjour » … vous le réglerez sur place. »), struck by
    the third message.~~ The paragraph hangs on `hasStayAppShop` only: a stay whose guests cannot order (shop module off,
    nothing sold, `unavailable`, `closed`) gets no paragraph at all, so the sentence never promises something the link
    does not give. The bath clause hangs on **`hasStayAppBath`** (rule 89): it appears only when the stay holds the bath
    (booked on the reservation) or a session is offered to it, never otherwise.
    It goes immediately before « Une question » / « Any question » — at the anchor itself, never at its line start: in
    the J-7 that line opens with the `{{/if}}` of the previous block, and inserting at the line start would put the
    paragraph inside it. A body already holding `{{stayAppUrl}}` is left alone; no anchor → the script stops with
    « ajoutez le paragraphe à la main dans Paramètres › E-mails ». It sends `body` and `bodyEn` only: subject, `enabled`
    and `sendMode` are untouched (`no-automatic-email-without-approval.md`; every template stays manual unless the
    operator chose otherwise). The plugin's flags offered in the J-7 and J-2 (rule 9bis b) gain **`hasStayAppShop`**
    « Si boutique Mon séjour »: true only while `hasStayApp` is, the lodging shows the `shop` module with at least one
    article sold, and `orderCollection` is `arrival` or `departure` when the e-mail is rendered. Plugin inactive, lodging
    out of the app, no guest host, no e-mail address, stay not live → `hasStayApp` false and the paragraph renders
    nothing: never a dead link, never the gate link under the app's words (`stayAppUrl` falls back to it, the paragraph
    does not). The core seed stays neutral (`plugins-phase-p-productisation.md` rule 13). The J-2 paragraph stays.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
71. **The arrival SAS names the app's orders it collects.** While the stay holds orders with `collectAt = 'arrival'`,
    status `confirmed` or `delivered`, payment `note`, and its arrival complement is not collected (`complementPaid` and
    `complementPaidCash` 0), the plugin's SAS data (`ctx.sasData`) carries `ordersAtArrival: { orders: [{ id, label,
    lines: [{ label, amountLabel }], deliveryLabel? }], total, totalLabel, changed }`, and its step **« Commandes Mon
    séjour »** (`sas.arrival.steps`, just before the recap) lists them read-only under « Comprises dans le complément
    d'arrivée. »; the recap recalls « Commandes Mon séjour : 18,00 € (dans le complément d'arrivée) ». The step collects
    nothing itself: the recap's single payment does (rule 66), so nothing is billed twice; a card order never appears
    (none exists before the arrival, rule 67). Amounts are the orders' snapshots; when the fiche's lines were lowered
    since (Σ snapshots above the arrival complement), `changed` is true and the step adds « Lignes modifiées depuis la
    commande : le montant à percevoir est celui du récapitulatif. ». The reception runs it (door money,
    `reception-role-checkin-only.md` rule 4): these lines and their amounts, nothing of the stay's other money. No such
    order → no step; plugin inactive → no step, the SAS as today.
    **Reading of 2026-11-10 (audit items 4, 5, 9, 10):** the payload also carries `summaryLabel` (« 2 commandes · 34 € à percevoir
    · 18 € payés par carte », the line that folds the list — the step repeats no title, the dialog's header is the title) and
    `recapNote` (the recap's recall, in the server's words; the step seeds a value so the recap shows it); `changed` is the
    fiche-lowered reading above (Σ unpaid snapshots − the arrival complement ≥ 0,01 €), not « amended »; no `ordersAtArrival` at
    all — no step — once the arrival complement is collected, however many orders the stay holds. A row is one article: a bath's
    evening supplement is said **inside** the bath's row (« Bain nordique » / « ven. 13 nov., 20 h – 21 h · offerte · + 10 € soirée »,
    its price added to the row's), never a row of its own; line keys have one namespace per kind (`opt:`, `res:`, `brk:`, `chg:`),
    so an option and a resource of the same id never share a React key nor a payload key. Amounts read in the app's price format
    (« 12 € », « 4,50 € »). Rendered first in `guest-app-j7-resume.html` (deleted 2026-11-26) (390 and 1280 px, headless Chromium).
    **Amended 2026-11-10 (Adrien, fourth and fifth messages).** The step is the stay's orders taken before the arrival,
    shown as a **collapsible list** under its line « Commandes Mon séjour — 2 commandes · 36,00 € à percevoir »: folded by
    default when every order is paid, unfolded otherwise; each order a group headed by its number, its delivery day and
    time (« ven. 13 nov., 18 h ») and its status chip, then one row per article — label, quantity, unit price, line price
    (« Cidre fermier · 2 × 6,00 € · 12,00 € »; a bath session « Bain nordique · ven. 13 nov. 20 h – 21 h · offerte ·
    + 10,00 € soirée »), then the order's total; under the list, « Total à percevoir » (the unpaid orders) and, when
    any, « Déjà payé par carte » (the paid ones). Every label, figure and caption is the server's
    (`ordersAtArrival.orders[].lines[] = { key, label, quantity, unitLabel, amountLabel, editable, maxQuantity }`,
    `order.{ number, deliveryLabel, statusLabel, paid, totalLabel, editable }`, `toCollectLabel`, `paidLabel`); the client
    folds and unfolds, nothing else. A **paid** order (card, rule 85) is listed read-only with « Payée par carte » and never
    counts in « Total à percevoir »: the SAS never collects it again. An **unpaid** order (`payment = note`, not
    collected) can be edited from the step (rule 87). Orders taken during the stay (`collectAt = 'departure'`) stay out of
    the arrival step. The step reads at 390 px as a single column, rows wrapping the price under the label.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
    > _Amended 2026-11-15 (end review R3-8):_ the fold of the list honours « reduce motion » like its chevron (no height animation). Test
    > `SasArrivalOrdersStep.reduced-motion`.
72. **A cancelled stay cancels its orders.** **Amended 2026-11-10 (Adrien, fourth message):** a stay cancelled,
    superseded or deleted ends its sessions (rule 9) and moves every order of it not yet `expired`, `abandoned` or already
    `cancelled` to the new status **`cancelled`** (`cancelledAt`, `cancelReason = 'stay'`), in the plugin's handler of the
    core's `reservation.cancelled / deleted` event (and `updated` when `kind` leaves `reservation`): its held stock is
    released (rules 37ter, 74 — a unit already counted by the arrival sweep returns through the cancellation's count), its
    hourly holds end, it leaves « À préparer » and the planning's « Commande client » cards, it is never prepared nor
    billed, and the guest — whose session is closed by rule 9 — reads it « Annulée » if the stay comes back. Under
    « Toutes » it reads « Séjour annulé ». An unpaid order (note, collected at the arrival) was never collected: nothing to
    refund. A **paid** card order is cancelled too and its money is owed back (rule 88). A card order awaiting its payment
    is cancelled (link left to expire); a payment that still lands follows rule 36 (`paid_conflict`). The order rows and
    their history stay. No push to the guest; the staff's « Commandes clients » channel is not pushed either.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
73. **A moved stay keeps its orders, flagged when they fall outside.** The session follows the new dates (rule 9, the
    « dates changed » edge case); a pre-arrival link session whose phase no longer matches dies and the app exchanges
    the link again. The order's lines move with the fiche like any line. An order whose `deliverAt` now lies outside
    [check-in, check-out) is never moved nor re-billed by the plugin: the staff list and its planning card read « Hors
    des dates du séjour : à replanifier », the guest's order « Horaire à revoir avec l'équipe ».
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
74. **An order taken before the arrival holds its stock until the arrival day.** (Amended 2026-12-23 by specs/emails/stay-app-from-booking.md rules 3bis-3e): the hold starts at J-7 00:00 (Europe/Paris) of the stay, not at the confirmation; the count is not judged before, and the staff is told once when the pre-order is short at J-7 (`preorderCheckedAt`). Rule 37ter counts a reservation's lines
    on its arrival day; an app order with `collectAt = 'arrival'` holds its units (rule 37quater's « Plus que 2 ») from its confirmation until that day, when the sweep counts the line and the hold
    ends; a cancelled stay releases it. Nothing is counted twice.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
75. **The staff reads the day and the payment.** An order whose delivery time is not today names its day in the push
    and on the orders list (« Achat : 2 × Cidre pour ven. 13 nov. 18 h (à régler à l'arrivée) »); the
    payment words are « à régler à l'arrivée » for `collectAt = 'arrival'`, the rest unchanged (rule 44).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
76. **The guest's chips say when the order is paid.** An order with `collectAt = 'arrival'` reads « À régler à
    l'arrivée » while the arrival complement is open, « Sur votre note » once it is deferred to the departure, « Réglée »
    once collected (rule 38's other chips unchanged), built by the server from the stay's stored markers.
    _(2026-12-10, loop December 2 round 3, guest-app-stay-d2)_ An order with `collectAt = 'departure'` paid on the note likewise reads « Réglée » once the end-of-stay complement is collected (arrival-sas-rework rule 35: everything reads as
    paid at once) or a « Régler ma note » link of the stay was paid after the order was created; else « Sur votre note ». _(2026-12-10, round 4, guest-app-stay-e1)_ The ORDER is judged, never its sale lines: any sale
    withdraws the open note link (arrival-sas-rework rule 40), so a link paid after an order covers whatever that order sold — including a breakfast whose mornings JOIN the stay's existing breakfast line (rule 96,
    the line then carries the first order's `orderRef` only, and its status in the sale detail no longer tells the orders apart). Two breakfasts then one paid note read « Réglée » both; an order placed after that
    payment stays « Sur votre note » until the next payment while the earlier one stays « Réglée ». The timeline's payment step (`onSiteLabel`) follows the same label. Test: `guest-app-order-note-settled.unit.test.js` (4).
    **Amended 2026-11-10:** a card order paid before the arrival reads « Payée » (rule 85); a cancelled order « Annulée »
    (rule 72); an order the team changed at the arrival keeps its chip and adds the line « Modifiée à votre arrivée »
    with its new lines and total (rule 87).

**Added 2026-11-10 (Adrien, second, fourth and fifth messages) — times, the nordic bath, card from J-7, editing at the
arrival.** Everything below is judged by the server; the apps render what it offers.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
77. **One judge for an order's times: presence × service × lead.** A delivery or pickup time is offered only when all
    three hold at once (`serviceHours.deliveryTimes`, the only producer): the guest is there (rule 69: arrival day from
    the check-in time, departure day strictly before the check-out time, the days between whole), the shop's service is
    open for the whole preparation interval [t − max(leadMinutes), t] (rules 40-41, exceptions and establishment closures
    included — never during a closing hour), and that interval starts after *now*. The payload is `days: [{ date,
    label, available, reasonLabel?, times: [{ at, label }] }]`, every day of the stay in order, `available: false` with
    its reason when no time is left; the client draws the day chips and the times it is given, never a time it could tap
    that the server did not send. A crafted `deliverAt` outside → refused, never moved (rule 69:
    `deliverAtUnavailable` at the quote, 409 `DELIVERY_TIME_UNAVAILABLE` at the order).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
78. **The nordic bath from the app, from the booking: presence × the bath's own hours.** An hourly resource sold in the shop
    (rule 23) is bookable by a pre-arrival or stay session through the slot picker of rule 28. A slot is offered only when
    it lies inside the stay (starts at or after the check-in, ends at or before the check-out — the same bounds as rule
    69) **and** inside the bath's own opening: its `openTime` / `closeTime`, `openDays`, `closedDays`, its
    `minimumUsageMinutes` and `slotDuration` grid (never the shop's service hours, which govern only the ignition of rule
    31). Every day of the stay is in the day list; a day on which the bath is closed or has no slot left reads greyed
    « Fermé » / « Complet » and cannot be picked; outside the stay nothing is listed. The chosen day shows the bath's
    opening as a thin bar of the day (`openingBands: [{ from, to, open }]`, closed hours greyed); taken, heating and
    staff slots are not offered and never drawn (rule 28, §6.4: no other guest's use shows).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
79. **A slot is offered only if the bath can be hot by then, counted from now.** For the app, the thermal model of
    `hourly-resources` (`heatUpMinutes` from cold, `heatRetentionMinutes` once warm) is measured **from the present
    moment**, not from the check-in: a slot starting sooner than now + `heatUpMinutes` is `heating` and not offered, unless
    the bath is already warm at its start from a use ending within `heatRetentionMinutes` before it (another stay's
    session, an outside booking, a held order, or a session of the same order taken earlier in time — rule 29). A cold
    slot also needs someone to light it at start − `heatUpMinutes` inside the service hours (rule 31, `staff`). A week
    ahead, the arrival evening is reachable; on the day, at 17 h with a 4 h heat-up, the first cold slot is 21 h. This is
    `hourly-resources`' `heatFrom` (`hourly-resource-quantity-and-sas-scheduling.md` rule 36): the arrival SAS keeps
    max(now, check-in), unchanged.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
80. **Other uses of the bath come first, and a crafted slot is refused before anything.** Every guest session of every
    stay, every outside booking (« extérieurs ») and every use of the bath occupies it with
    its turnover (rule 28, capacity `quantity`); a slot they take is not offered. A quote or an order asking a session the
    picker would not offer (taken, heating, staff, closed, past, outside the stay, off the grid, shorter than the minimum)
    is refused first, before any pricing, with one short sentence per reason and nothing written: `unavailable` on the
    session at the quote, 409 `SLOT_TAKEN` (taken) or 409 `SLOT_UNAVAILABLE` « Ce créneau n'est pas proposé. » / « This
    slot is not offered. » (every other reason) at the order. `SLOT_UNAVAILABLE` joins `refusals.js`. **Reading of 2026-11-10 (audit
    item 12):** a crafted session starting before the check-in answers `unavailable` with « Ce créneau est hors de votre séjour » /
    « This slot is outside your stay » (reason `outside`), no longer « Ce créneau est passé » (reserved for a slot of today already gone).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
81. **« 1 h offerte » covers the day rate, never the evening supplement.** The free time configured in GuestFlow for the
    stay's lodging (`property_resource_prices.freeMinutes`, granted once per stay — rule 25) is valued at the bath's
    **day rate**: an offered hour placed before `hourlyEveningStart` costs 0 €; placed in the evening it costs the
    evening supplement (evening rate − day rate per hour, `hourly-resources` `eveningSupplement`), shown and billed as
    such; a session straddling the switch owes the supplement of its evening part only. This is the reading the arrival
    SAS already applies (`hourly-resource-quantity-and-sas-scheduling.md` rules 22, 30); `hourlyPricing.priceSessions`
    is aligned on it (that spec's rule 37), so the fiche, the SAS and the app say the same. R36b N4 (« inside the free
    minutes the order is confirmed at 0 € ») holds for the day rate; an offered evening hour is a priced order.
    **Implementation note (2026-11-10):** a saved line replays its free minutes at 0 €, so the fiche's hourly line leaves the
    evening supplement of the offered minutes out of its own total (`priceSessions.freeSupplement`, kept by the line contributor);
    the supplement is billed on its own — the app's order charge (rule 83) or the arrival SAS (hourly rules 30, 38). The order's total is the same.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
82. **Hours already on the stay are placed first, at no charge.** When the reservation already holds the bath (a sold
    line: hours bought at booking or offered) whose hours are not all on a slot yet (`quantity` − placed hours), the
    bath sheet says « 2 h comprises dans votre séjour, à programmer » / « 2 h included in your stay, to schedule » and the
    sessions the guest picks take those hours first: they add sessions to the line without raising its sold hours (the
    line's quantity becomes max(sold, placed), `hourly-resource-quantity-and-sas-scheduling.md` rule 31), so they cost
    nothing but their evening supplement (rule 81). Beyond those hours, the free minutes left (rule 25), then the
    lodging's price. `midStayOrderCommit.withResource` follows: an order's sessions raise the line's quantity only by
    what they place beyond the hours not yet placed. Such an order needs no payment when its total is 0 € (rule 25,
    « Réserver »). One session longer than the hours not yet placed (an « à la suite » block,
    `guest-app-bath-home-scheduling.md` rule 10) is cut where those hours run out: its first hours join the stay's line,
    the rest is sold as a line of its own; the two halves touch and make one continuous bath, with no turnover between
    them (review of 2026-11-15: before, the whole block was sold and the held hours stayed unplaced).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
    > _Reading of 2026-11-16 (loop t2 N-6, pricing-components rule 102 f):_ the evening supplement line an order writes carries the stable key
    > `fulfilmentRef = evening:resource:<id>`; the arrival recompute (`hourly-resources` `orderChargedFor`) sums the order lines of that key, so a
    > second supplement numbered « … (2) » (rule 94) is read too (a line without the key is still read by its words). Test `guest-order-evening-stable-key`.
83. **The evening supplement of an app session is billed once, with its order.** _(Reworded in PR C, 2026-11-15, end review R3-5: the
    `orderChargeKey` charge described before was never built — hourly spec rule 38.)_ The order's quote and commit carry the evening supplement
    of its sessions, computed by `hourly-resources` (the scheduler's `orderSupplement({ resourceId, propertyId, sessions, lineGain })`: the
    evening difference of those sessions minus what the order's line gain already bills above the day rate, rule 30 of the hourly spec). The
    order re-quotes with it: the supplement is one more line of the order, « Bain nordique — supplément soirée », a custom line sold by
    `extraSale` with the rest of the order (`ordersController`, `requestsOf`), so the price the guest accepts and the price written are one, and
    the line carries the order's `orderRef` like every line of the order. It is collected like the rest of the order (card or note). Being a line
    of the order, it never travels the fiche by its label: the fiche's save keeps it by its line id (rule 85 of `pricing-components.md`), and the
    arrival SAS's recompute of the supplements subtracts what the order's supplement lines already bill (hourly rule 38), so the same evening is
    never billed twice, whether the SAS runs before or after the order, re-opened or not. An offered supplement line still covers its evening:
    its amount is kept, only its billing is waived.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
84. **Each slot says what it costs this stay, now.** The slot payload's `priceLabel` is the server's reading for one
    slot picked alone after the stay's lines: « Compris dans votre séjour » (hours of rule 82),
    « Offert » (free minutes, day), « Offert · + 10,00 € soirée » (free minutes, evening), « 30,00 € », « 40,00 € · tarif
    soirée »; with `band: 'day' | 'evening'` for the gold dot of §6.4. Several picks are priced by the quote, the only
    total (rule 32); the slot labels never add up on the client.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
85. **A card order before the arrival is paid at once and never collected again.** Reference rule, reworded in PR C. At payment
    (`applyPaidEffect`, rule 35) the order's lines are written by the line API with the `holds` of the fulfilment adapter
    (`pricing-components.md` rule 49), settled as one mid-stay note naming its lines (rule 29), allocated (rule 74) and read net by
    SCHEDULE (rule 21): the arrival complement, the SAS, the ledger, the J-2 and J-1 complement lines and the payment links read what
    is left to collect. **The order's line appears only once paid** (owner Q-C3; rule 35 as in production): a card order awaiting
    payment writes no line and reserves nothing (rule 35, reading of 2026-11-13), and `deferredCents` / `PRICE_ROSE` end.
    The order is `paid`, `collectAt = 'arrival'`, chip « Payée »; the SAS lists it read-only (rule 71). The money is the provider's:
    the fiche's register can neither cancel nor edit it.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
86. **« Payer par carte » first, preselected, in the same family as the other choice.** For a non-zero total with
    `canPayCard`, the cart's payment choice is one group of two options of the **same component, size and weight**
    (`PaymentChoice`, one radio group): « Payer par carte » / « Pay by card » first and **selected when the cart opens**,
    its row carrying the card mark and the line « Paiement sécurisé, rien à régler sur place » / « Secure payment, nothing
    to settle on site »; « Régler à l'arrivée » (or « Ajouter à ma note ») second. The selected row takes the sapin
    outline and tint every selected control of the app takes; no banner, no badge, no colour or type style the rest of the
    app does not use. The main button follows the choice (« Payer 18,00 € » / « Régler à l'arrivée · 18 € » — the server's `noteLabel` and the total the guest commits to; reading of 2026-11-10, audit item 14). The
    guest's last choice is not remembered between carts: the card is preselected each time. Without `canPayCard`, the
    group shows the note alone, already selected.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
87. **The arrival SAS can change an unpaid order.** From the step of rule 71, an order still unpaid (`payment = note`,
    `collectAt = 'arrival'`, status `confirmed` or `delivered`, arrival complement not collected) can be edited before it
    is collected: an article's quantity (stepper, 1 to the article's bounds of rules 37 and 37quater — `maxQuantity`, stock
    left, persons ceiling), an article removed (quantity 0), a bath session or a breakfast morning removed (moving a
    session stays the « Planifier les ressources » step's job), the whole order removed (« Retirer la commande », with a
    `ConfirmDialog`). Each edit is one request (`POST /api/guest-app/orders/:id/amend`), applied at once through the core
    (`midStayOrderCommit.amendOrder`): the stay's lines lowered by the difference, never below what the stay held without
    the order; re-priced by the engine (free units and minutes return to the allowance, rule 25), measured on the arrival
    complement (rule 66 guards); the order's snapshot and total rewritten; the stock released or taken (rules 37ter, 74,
    raising refused 409 `OUT_OF_STOCK` with what is left); the stay's history « Commande client #12 modifiée à l'arrivée :
    Cidre fermier 4 → 2 (Sophie) »; the order's own `amendmentsJson` entry `{ at, by, changes }`. An order left with no
    line is `cancelled` with `cancelReason = 'sas'`. The step then re-reads the SAS data and the recap's preview. The guest
    sees the new lines and total with « Modifiée à votre arrivée » (rule 76). A **paid** order is read-only: the request
    answers 409 `ORDER_PAID_READ_ONLY` « Commande payée par carte : non modifiable ici. »; an order of another stay, an
    already collected complement or a stay whose arrival is marked → 409 `ORDER_NOT_EDITABLE` « Commande non modifiable. ».
    Roles: the admin and the **reception** (`reception-role-checkin-only.md` rule 4, door money: these lines and their
    amounts only) — the reception only on a stay whose arrival SAS it may run, its arrival day (`reception-sas-today-only.md`),
    otherwise 403 as any reception call outside its scope.
    **Amended 2026-11-10 (audit items 3, 11):** after every edit the dialog reads the SAS data again (`onRefresh`: the payload is
    replaced in place, the wizard keeps its page, the recap's figures are read afresh), so leaving the step and coming back never
    shows the pre-edit orders nor sends steppers computed from them; a page whose last order was removed hands over to the recap
    (« Plus aucune commande à percevoir. » if it is still shown). A quantity beyond the article's own `maxQuantity` is 409
    `ITEM_MAX_QUANTITY` « 5 au plus pour « Cidre fermier ». »; beyond the stock, 409 `OUT_OF_STOCK` « Plus que 1 en stock. » — two
    limits, two sentences; the « + » of the step stops at the smaller.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
    > _Owner reading of 2026-11-16 (loop t1 AG-2, rule 110 a):_ the order stays editable at the arrival SAS **until the arrival is validated**,
    > whatever the hour — the check-in time does not close it (rule 109 c's reading is withdrawn). What is kept is re-sold into the arrival complement.
88. **A paid order of a cancelled stay is owed back, never kept.** When a stay with a card-paid order is cancelled
    (rule 72), the order is `cancelled` and its payment is flagged « à rembourser » on its link (`basketJson.refundOwed`,
    `refundCents` = what the order's note collected) with a history entry « Commande client #12 payée 18,00 € : à
    rembourser (séjour annulé) »; « Commandes clients » shows « Payée · à rembourser ». The money is given back by the
    operator through the existing refund of a cancelled stay (`reservation-refunds.md`: D3, booked as any refund on a
    cancelled stay; D15, never above what that line collected — the order's note is that collected money); no automatic
    refund at the provider (§8). The flag clears when refunds on the stay cover the order's notes. The cancellation's own
    retention rules are not changed by this rule.
    > _Owner reading of 2026-11-16 (loop t1 B-2, rule 110 b):_ the refund of an order paid by card before the cancellation lives in the
    > **cancellation's refund dialog only** (the order's note is a collected line there); the « À rembourser » register holds no row for it.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
89. **The J-7 knows whether the stay has a bath to schedule.** The plugin's e-mail flags gain **`hasStayAppBath`** « Si
    bain nordique à programmer », offered in the J-7 and the J-2 beside `hasStayAppShop`: true only while
    `hasStayAppShop` is, the lodging's shop sells an hourly resource (rule 23), and the stay either holds a line of that
    resource with hours (booked on the reservation, bought or offered, rule 82) or has free minutes of it left for the stay
    (« 1 h offerte », rule 25). Neither → false and the bath clause of rule 70 renders nothing. **Reading of 2026-11-10 (audit item
    14):** « holds a line of that resource with hours » means hours **not yet placed on a slot** (`includedHoursLeft` > 0), the better
    reading: a stay whose bought hours are all placed has nothing left to schedule, so the sentence would promise a dead end. The
    shop flag and the bath flag are computed by one function, `emailFacts`, from the same `orderCollection` as the shop (rule 90).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
90. **One judge decides whether a shop is offered.** Reworded in PR C: the shop's `orderCollection` / `canPayCard`, the quote, the
    order, the J-7 and J-2 flags (`hasStayAppShop`, `hasStayAppBath`, `hasStayAppShopOnly`, rule 89) and the SAS step's `editable`
    all call the same function over the stay clock (rule 104) and `extraSale.quote`, so the J-7 e-mail never invites to a shop the
    sale would refuse. *Test:* `guest-app-email-flags`, `guest-order-stay-started-routing`.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
91. **What each owner message decided, in one place** (2026-11-10, reworded in PR C). Fourth message: the SAS step lists the orders
    in a collapsible, server-worded list (rule 71) and a cancelled stay cancels its orders (rule 72). Fifth message: an unpaid order
    is editable at the SAS (rule 87), card payment opens with the booking (rules 67, 85) with « Payer par carte » first and preselected
    (rule 86). Money rules that hold: a card-paid order is never collected again (rule 85), a cancelled stay owes its paid orders
    back through the refund of a cancelled stay (rule 88), the books take the card payment as the basket links do. The reception
    edits only on its arrival day, door money only (Q25).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
92. **An order's charges are keyed by a stable id.** Superseded in PR C by the stable line id (`pricing-components.md` rule 79): the
    evening supplement is a component of the session line (rule 24), not a separate charge row. *Test:* `hourly-order-supplement`.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
93. **An order never re-prices the stay** (third pass, 2026-11-10). Reference rule: `pricing-components.md` rules 8 and 9. The order's
    write adds its own lines and nothing else; the nights, the tourist tax, the payout, the deposit and the installments are not
    rewritten. The guard `pinOrderGrowth` / `orderGrowth` is retired with the save-path sale. *Test:* `guest-order-never-reprices-stay` (named `extra-sale-parity` until 2026-11-15, rule 109 e).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
94. ~~**A stay whose arrival complement carries an operator's adjustment orders on site.**~~ **Dropped 2026-11-12 (owner, Q-C4).** An
    order is accepted and added to the complement; the operator's adjustment stays on its own line. The number stays an identity.
    > **Sans test** — dropped rule (owner Q-C4, 2026-11-12): nothing to prove, the refusal no longer exists.
95. **An order never moves the installment plan** (fourth pass, 2026-11-10). Reference rule: `pricing-components.md` rules 8 and 9 (the
    sale path never touches the plan). The shop is not refused for it: the order lands in the arrival complement.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
96. **An order merged into a line held at an older price never drifts** (fourth pass). Reference rule: `pricing-components.md` rules 12
    and 13 (a line stores its total; a sale after the stay is sold appends a line). `exactMergedTotals` is not ported.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
97. **The arrival note of a card order stores the quantity sold** (fourth pass). Reference rule: `pricing-components.md` rules 12 and 13.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
98. **Paid bath hours work on a platform stay exactly as on a direct one** (fifth pass). Reference rule: `pricing-components.md` rule 17
    (« inside the platform price » is the line fact `collectAt = 'platform'`; a paid bath hour is outside it).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
99. **`exactMergedTotals` is the order commit's own switch** (fifth pass). Superseded: the switch is not ported (`pricing-components.md`
    rules 12 and 13).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
    > **Sans test** — superseded rule (pricing-components rules 12, 13): the switch it described does not exist, nothing to prove.
100. **The arrival note of a card order, and the SAS list, state the TRUE unit price** (fifth pass). Reference rule:
    `pricing-components.md` rules 12 and 31 (the line stores its total; `saleDetail` is the one read model).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
101. **The judge never promises what the measure refuses** (fifth pass; completes rule 90). Reference rule: `pricing-components.md` rule 10
    (one engine for every seller: the quote is the commit).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
102. **The bath slots follow the shop (fifth pass, 2026-11-10).** `GET /shop/resources/:id/slots` answers `open` beside its days; a
    shop that does not take orders answers `{ open: false, closedReason, days: [] }` (the shop's own sentence) and the slot picker draws
    that sentence, no day and no button; a crafted order for a session is refused before anything is priced (rule 94's refusal). *Test:*
    `guest-app-sas-free-order`, guest app `BathPlanPage.shop-door-closed`.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
103. **A 0 € order is an unpaid order for the SAS (fifth pass, 2026-11-10).** The free bath hour (`payment = 'none'`) reads « Offert »,
    never « À régler à l'arrivée » (nothing to settle: it adds nothing to « à percevoir »), is editable and removable like any unpaid
    order, and removing it cancels the order (`cancelReason = 'sas'`) and frees its slot. A card order stays read-only. *Test:*
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
104. **An order is routed by the stay clock: the arrival date and the check-in time** (PR C, 2026-11-12; owner Q-C4). An order
    belongs to the arrival complement while the arrival is not reached, and to the end-of-stay complement once it is, where « reached »
    is `arrivalDayReached` / the check-in hour of `pricing-components.md` rule 20 (Europe/Paris): the date **and the check-in time**, no
    longer `startDate < today`. The same judge serves the stock, the shop state and the slots. *Test:* `guest-order-stay-started-routing`.
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
105. **A line held inside the platform price is a line fact** (PR C). An order line the platform price already contains carries
    `collectAt = 'platform'` (`pricing-components.md` rule 17); the guest app reads that fact, never the platform's name or a routing
    guess. *Test:* `guest-order-platform-bath` (named `guest-app-held-in-stay-price` until 2026-11-15, rule 109 e).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).
106. **The collected split is net of card orders** (PR C). The arrival detail, the collected split and the SAS recap are net of the
    card-paid lines: `pricing-components.md` rule 21 (paid is stored on the line, `settledCents` = Σ allocations).
    > **Delivered by PR C** (pass 4, C26-C29, C31-C32): server `guest-app` 1.3.0 on `extraSale` / `saleDetail`; tests listed in §7 (`guest-order-*`, `guest-app-arrival-orders`, `guest-app-orders-from-j7`, …).

107. **Offered units already in place are never consumed by an app order** _(owner, 2026-11-13; appended)_. An article the stay offers and an order asks
    again is billed as a line of its own (`pricing-components.md` rule 13). The offered units of a **drink** are already in the fridge at the arrival:
    every app order of such an article is billed from the first one, the allowance is consumed there and never by an order. The switch is the
    article's (`guest_app_items.offeredInPlace`, NULL follows the class — on for the drinks class, 1 / 0 the operator's word; `PUT /api/guest-app/items/:kind/:id
    { offeredInPlace }`); the order sends `noFreeUnits` (`pricing-components.md` rule 92) and its line stores that it took none. An article that is
    not in place keeps rule 25: its granted free units cover a first order. A card order awaiting its payment reserves nothing (rule 35, reading of 2026-11-13). Breakfast mornings sold by an order
    merge into the stay's breakfast line and are edited on the fiche, not from the SAS step (rule 87).
    > **Delivered by PR C** (pass 4). Tests: `guest-order-offered-in-place`, `guest-order-card-hold`.
108. **An unpaid card order does not exist** _(owner, 2026-11-13; appended; replaces the one-pending-card-order guard `CARD_ORDER_PENDING` of rule 35)_. « Tant que le paiement
    n'est pas passé, la commande ne doit pas nous arriver, elle ne doit même pas être enregistrée. Sauf s'il choisit de l'ajouter à sa note de séjour. Mais sinon oui il peut refaire une demande
    pour une nouvelle commande. » Consequences: (a) `POST /orders` never refuses a second order because of a card order awaiting payment, and `extraSale.quote` has no `pending`
    parameter: every quote and sale is priced on the stay as it is; (b) the `awaiting_payment` row is a technical record that matches the incoming payment, never read by a staff view
    (« Commandes clients » lists, planning cards, SAS, stock, `ctx.resourceHolds` — the plugin declares no hold any more); an `expired`, `abandoned` or never-paid `cancelled` card order is
    as invisible; (c) a note order, and a 0 € order, are recorded at once (rule 34); (d) **at payment the order is sold at that moment's price** by `extraSale.sell`: if the sale is refused
    for any reason (slot taken, stay cancelled, units gone, offered units spent by an order placed meanwhile so that it now costs more than was paid, `PRICE_ROSE`) the order is
    `paid_conflict`, nothing reaches the fiche, the staff is pushed and the money stays an open `orderConflict` refund obligation (`pricing-components.md` rule 75) — never lost, never
    sold above what was paid; a sale that costs less than was paid is committed and the gap is the existing overpayment handling (rule 35). Tests: `guest-app-unpaid-card-order`.
    > _Amended 2026-11-15 (end review R2-3, `pricing-components.md` rule 93):_ an order paid by card before the arrival is netted out of the stay's stored arrival
    > complement in the sale's own transaction: the SAS reads « Rien à encaisser », the bucket states and a complement link bill nothing for it — the guest is
    > never asked again at the door for what the card paid. Test: `guest-app-card-order-before-arrival-netted`.
109. **The money of an order on a cancelled stay, and the SAS's change of a bath** _(stabilisation loop t1, 2026-11-15; readings of rules 72, 87, 88, 92,
    93, 105, 108)_. (a) **Rule 88 as delivered:** no `basketJson.refundOwed` flag and no « à rembourser (séjour annulé) » history line were built; the
    cancellation opens one `orderConflict` row (`pricing-components.md` rule 75) for what the order's link paid **less what the register already holds
    for that link, open or closed** (an order sold below its payment already left its gap owed, rule 108 d): the gap is never owed twice and the honoured
    part never forgotten (before: 0 € opened while the gap row was open, the whole payment again once it was closed). The same money also stays a
    collected line of the cancelled stay's refund dialog (`reservation-refunds.md`); which of the two is its home is the owner's open question (loop t1 B-2).
    **Superseded 2026-11-16 by rule 110 b** (the cancellation opens no row; the gap row of a sale below its payment, and the row of a payment that lands
    after the cancellation, stay the register's).
    (b) A payment that lands on an order cancelled with its stay — the stay restored since or not — is a conflict (`paid_conflict`, staff pushed, « Payée
    · à rembourser », the money an `orderConflict` row): it is never sold on the fiche (before: sold already paid while the order stayed `cancelled`).
    (c) **Rule 87, reading:** the step's edit closes at the check-in hour (rule 104: from then on a sale is the departure's, so a re-sold line could not
    stay in the arrival complement); a guest who arrives after that hour has the order edited on the fiche. **Withdrawn 2026-11-16 by rule 110 a.** (d) The SAS removes an order's evening
    supplement (a custom line of its own, rules 83 and hourly 38 — **rule 92's « component of the session line » is superseded**, the supplement is a
    line `« <bain> — supplément soirée »` carrying the order's `orderRef`) together with its bath; a bath that keeps some sessions keeps its supplement
    whole, so taking one session of a supplemented bath off is refused here (409 `ORDER_NOT_EDITABLE` « Supplément soirée : retirer le bain entier, ou
    modifier sur la fiche. »). A bath whose sessions sit partly on hours the stay already held (rule 82) is shown not removable and its change refused:
    those sessions are on the stay's own line. (e) Test names: rule 93's proof is `guest-order-never-reprices-stay`, rule 105's `guest-order-platform-bath`.
    Tests `guest-order-cancelled-stay-money`, `guest-order-arrival-amend-bath`.
110. **Owner decisions of 2026-11-16 on an order at the arrival and on a cancelled stay** _(stabilisation loop t1, AG-2 and B-2; readings of rules 87,
    88, 109 a and c)_. (a) **An order taken before the arrival stays editable at the arrival SAS until the arrival is validated, whatever the
    hour.** « Validated » is the arrival marked (`checkInDone`) or the arrival SAS committed (`arrivalSasDoneAt`); the collected arrival complement
    and a stay that is no live reservation or whose departure is settled close it too (409 `ORDER_NOT_EDITABLE`). The check-in hour no longer
    closes it: a guest who arrives after it has the order changed at the door. What the change keeps is re-sold **into the arrival complement**
    (`extraSale.sell(…, { atArrival: true })`: an unpaid re-sale routed to the arrival whatever the clock), so the door collects it in the same
    piece and nothing moves to the departure. Test: `guest-order-arrival-amend-after-check-in`. **Bounded 2026-11-16 by rule 111 a:** never
    after the stay's departure day.
    > _Reading of 2026-11-16 (loop t2 N-2, pricing-components rule 102 d):_ the core now reads the amend's own `now` (it read the wall clock, so the
    > suite proved nothing past the hour): the removal of the unpaid arrival line is no longer refused `ARRIVAL_EXTRAS_FROZEN` while the arrival is
    > not validated, and the re-sale lands in the arrival complement (it was written to the end-of-stay complement). Test `sale-one-moment`.
    (b) **The refund of a card order paid before the stay was cancelled lives in the cancellation's refund dialog only.** The order's note is a
    collected line of the cancelled stay (`reservation-refunds.md` D3, D15): the dialog offers it, at most what it collected, and once given
    back it leaves the dialog — a second refund of it is refused (`REFUND_UNKNOWN_LINE` / `REFUND_EXCEEDS_LINE`). The cancellation
    (`cancelOrdersOf`) opens **no** `orderConflict` row any more, so the « À rembourser » register never repeats that money and it cannot be paid
    out twice. The register keeps only money that never reached the fiche: the gap of an order sold below its payment (rule 108 d) and a payment
    that lands after the cancellation (`paid_conflict`, rule 109 b) — those the dialog does not offer. The staff list reads « Payée · à
    rembourser » on the cancelled order until the dialog gave it back, then « Remboursée » (rule 111 b). Test: `guest-order-cancelled-stay-refund-home`
    (both paths, and the gap case).
111. **Owner decisions of 2026-11-16 on the end of an order's edit and on a refunded order's label** _(stabilisation loop t2, AG2-2 and the
    observation on rule 110 a; readings of rules 87, 110 a and b)_. (a) **An app order is never editable at the arrival SAS after the stay's
    departure day.** Rule 110 a's edit stays open until the arrival is validated, but an arrival never validated (no SAS, no check-in mark, the
    departure not settled) no longer keeps it open once the stay is over: from the day after `endDate` (Paris day) the step shows the order not
    editable and the change is refused, 409 `ORDER_NOT_EDITABLE`. The departure day itself is still editable. The order is then changed on the
    fiche. Test: `guest-order-arrival-amend-departure-day`. _(Loop t4, A4-1, 2026-11-16:)_ « the arrival still open » has one judge, the core's
    `extraSale.arrivalOpenAt` (SDK 2.32): the step's `editable` and the sale's `atArrival` refusal both read it. A stay whose false start was kept
    (a baseline stored, unticked before the hour) already carves its sales out to the departure: until the check-in hour the order is shown not
    editable, and the sale refuses `atArrival` 409 `ARRIVAL_CLOSED` « Les ventes de ce séjour se règlent déjà au départ : la commande aussi. »
    (never « Arrivée déjà validée » when it is not). Test: `guest-order-arrival-kept-false-start`. (b) **A paid card order of a cancelled stay reads « Remboursée » in the staff list
    once the cancellation's refund dialog gave it back** (before: « Payée · à rembourser » for ever). The register keys a line by its article,
    not by its order, so « given back » means: every article key of the lines the order placed on the fiche (`orderRef` `order:<id>:…`) has
    been refunded outside a requalification **and** the dialog offers nothing more on it; a part given back, or a key still holding refundable
    money, reads « Payée · à rembourser ». The reading is the core's (`refundGivenBack`, `plugins-phase-1-sdk.md` rule 56); a `paid_conflict`
    order (paid after the cancellation, the register's row) keeps « Payée · à rembourser ». Test: `guest-order-cancelled-refunded-label`.
112. **Readings of 2026-11-16 on an order with two baths and on two orders of one article** _(stabilisation loop t3, A3-1 and A3-2; readings of
    rules 109 d and 111 b)_. (a) **The evening supplement goes with ITS bath, not with the order.** The arrival SAS reads the supplement of the bath it
    changes by the stable key the order gave it (`fulfilmentRef = evening:resource:<id>`, rule 82 reading N-6; a line written before the key, by its
    words « <bain> — supplément soirée »). Removing a bath removes its own supplement only; another bath of the same order — supplemented or not —
    keeps its line and its money. The « Supplément soirée : retirer le bain entier » refusal (rule 109 d) applies to a supplemented bath only: taking a
    session off an unsupplemented bath of the same order is accepted. Test: `guest-order-arrival-amend-two-baths`. (b) **« Remboursée » keys a line
    as the register does.** The first line of an article on the stay is keyed by the article (`opt:<id>` / `res:<id>`), every later line of that
    article `line:<table>:<lineId>` (`pricing-components.md` rule 85); `refundGivenBack` keys the order's lines with the same scheme over every line of
    the stay. Two paid orders of one article are two keys: giving back the first order's line leaves the second « Payée · à rembourser » until its
    own line is given back; giving back the stay's own line of the article does not read a later order's line « Remboursée ». Test:
    `guest-order-cancelled-refunded-label`.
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

114. **The hours beyond the held ones continue its ranks** (2026-11-28, loop r2 R2-10; reads rule 82). A bath block running past the hours the
    stay holds is one continuous bath: the rest, sold as a line of its own, starts its ranks after the paid minutes of the held part
    (`rankAfterMinutes` on the request, `selected.rankAfterMinutes` for the contributor, `priceSessions`' `firstRankAfterMinutes`), so its first
    hour is priced at the following-hours rate, not at the first-hour rate. Of the offered minutes the stay's lines took, only those that sit in
    held hours not yet on a stored session count (`freeUsedMinutes`: the stored sessions take the offered minutes first): they go to the order's
    earliest placed sessions first, and the rest's ranks skip only the ones inside the held part of the cut session (an offered hour already placed
    elsewhere, or taken by an earlier session of the order, is a paid rank of the held part). A block starting after the held hours are used, or a stay holding nothing, prices from the first rank as before. The
    evening supplement (rule 83) is the evening of the placed held hours and of the offered minutes, never of the order's own line (hourly
    quantity spec rule 39). Tests: `guest-order-rest-after-held-ranks.unit.test.js`, `guest-order-rest-free-placed.unit.test.js`, `hourly-evening-supplement-following-rates.unit.test.js`.

115. **The cleaning is sold once per stay** _(owner, 2026-12-05; appended)_. The departure booklet tells a guest without the cleaning
    option that it is booked in the Shop, so the operator sells the core's cleaning option (`autoOptionType = 'cleaning'`) in the app, at each
    lodging's own price (rule 24: 80 € at the gîte, 30 € at the lodge — read from `property_option_prices`, never from the app). A stay that
    already carries it — a catalogue line on the fiche, a custom « ménage » line, the lodging's default offered cleaning
    (`isCleaningSoldForReservation`), an earlier app order, or an order that stands (`orderedUnits`) — does not list the article
    (hidden, no longer greyed, `specs/sas/sas-cleaning-platform-price.md` rule 7; the price a platform bills for it — 122 € Airbnb at the
    gîte — is the engine's, rule 1 of that spec), and a quote or an order of it answers the
    line `unavailable` with « Déjà prévu pour votre séjour » (« Already booked for your stay ») (`POST /orders` → 409 `ITEM_UNAVAILABLE`): a second cleaning is never sold. One order holds one
    cleaning: `quantityBoundOf` answers 1 for it (the shop's `maxQuantity`, the order's judge and the arrival SAS edit all read it). An
    unpaid card order holds nothing (rule 108), so a card cleaning whose payment lands after the stay got one meanwhile (a note order, the
    fiche) is `paid_conflict` (rule 36: nothing on the fiche, the money « à rembourser »). The flag is
    `alreadyTaken` on the sold item (`sellable.js`, read from `stay.cleaningTaken` too), filtered out of the shop read and said by the order's judge; no client change, the
    card and the sheet already render `unavailableReason`. Making the cleaning appear is the operator's « Vendu dans l'app » switch on the
    option, not code. Tests: `guest-app-cleaning-once-per-stay.unit.test.js`.

116. **A frame of another build is never reused** _(2026-12-09, loop r1 guest-app-maps-sw)_. The Studio loads its phone frame as
    `preview.html?build=<build id>`, so a `preview.html` a browser cached under another build can never be served for this one. A
    browser that opened the Studio under 4.22.x keeps that day-cached frame (rule of §4, before #1262) for at most 24 h: it speaks the
    old protocol, so the phone stays empty until the entry expires or the caches are emptied — accepted, nothing is lost and
    #1262 prevents it from recurring. The service worker is not involved: the guest worker only answers on the guest host, and
    passes navigations to the network first. Tests: `PhonePreview.handshake.test.jsx` (« the frame names its build »).
117. **A first visit already opens offline** _(2026-12-09, loop December 2, guest-app-maps-sw-b1, -c1, -c3; completes rule 21)_. Every response of the server carries
    `Vary: Origin` and the page's own CORS-mode requests (bundle, CSS, preloaded fonts) send an Origin the worker's precache requests (`install`, `warm`)
    do not, so the worker looks the shell up with `ignoreVary` (same-name `/fonts`, `/img`, `/icons`, the page `/`, the hashed `/assets/*`): a hashed
    name or a public file does not change with the Origin. Measured: on Chromium both the shell and the data failed before the fix; on WebKit the page's requests do carry an
    Origin yet the old worker matched the shell anyway, so only the data failed there. A request started before the worker takes the page is never seen by its `fetch`
    handler, and one still in flight when `ready` resolves is in no resource-timing list either (40-150 ms of API latency, a normal phone, loses `/booklet` or `/me`):
    so the page's `warm` message hands over the finished resource entries AND, by name, the three reads the home needs — `/me`, `/lodging`, `/booklet`, built with the api's own
    `urlOf` (same `?lang=`) by `warmReads()`. The worker stores them in the data cache (same-origin credentials, `Accept: application/json`); an answer that is not ok (a 401, no
    session yet) stores nothing, and the later reads go through the worker anyway. `/uploads` photos and the other `/public/` paths stay out. So the install card, the shell and
    the « Venir au domaine » card (come-to-estate rule 10) hold after ONE visit. A data request the worker can answer neither from the network nor from its cache gets an explicit
    503 `NETWORK` response, never `undefined` (WebKit logged « Returned response is null » for the latter). Tests: `apps/guest sw.first-visit.test.js` (3), `api.warm-reads.test.js` (2), `sw.offline.test.js`.
118. **A closed shop speaks with one voice; a moved delivery says the chip's day** _(2026-12-09, loop December 2, guest-app-stay-b2 / -b5; completes rules 27, 104)_.
    When the shop is closed for a stay (`open: false`, the departure complement collected: « La boutique est fermée. Bon retour chez vous ! »), the breakfast sheet
    prints the server's `closedReason` like the product sheet, and the shop's bath card draws no « Dès votre arrivée » label under the closed banner (the old
    pre-arrival words stay only when the server gives no reason). The « Livraison décalée … » notice (`orderLabels.movedNotice`, orders of a stay and of « Mon bain », the
    arrival-hour move notes) says « à 20 h aujourd'hui » / « demain » when the new time falls today or tomorrow in Paris and keeps
    « au mar. 7 juil., 20 h » for any other day — now ONLY for the arrival-hour move notes (`moveDeliveriesAfter`), which have no chip beside them. Amended 2026-12-09 (loop December 2 round 2,
    guest-app-stay-c1, owner): an order's own notice (`orderView`, stays and « Mon bain ») says only « Livraison décalée » / « Delivery moved » when the order has a delivery time (the
    card's chip « Prévue … » carries the new time, so the time is said once, in one format), and « Livraison à convenir avec l'équipe » without one.
    Tests: `BreakfastSheet.closed-reason.test.jsx` (3), `guest-app-moved-notice-day.unit.test.js` (3), `guest-app-fulfilment`, `guest-app-order-card`, `guest-session-paid-late-delivery` (notice `['Livraison décalée']`).
119. **An order page says each thing once** _(2026-12-09, loop December 2 round 2, guest-app-stay-c2, DD6)_. On the detail of an order (and its confirmation), the number lives in the bar
    (the card is `untitled`; the confirmation page, which has no bar, keeps « Commande n° … » as its card title) and the payment is the timeline's step, so the status chip
    (« À régler sur place », « Payée »…) is drawn only in list rows and for a cancelled order; the demo chip stays. For that to hold the timeline's payment step must wear the
    chip's own words: the server gives every LIVE (`confirmed` / `paid` / `delivered`) `note` order `onSiteLabel = statusLabel` (stay orders included — « À régler à l'arrivée » when collected at the arrival, « Sur votre note », « Réglée »),
    so no wording is lost with the chip. A cancelled note stay order has no `onSiteLabel` (the bath order view still sends it; the timeline ignores it once cancelled) (its one « Annulée » is the chip, never also a green payment step): its timeline drops the payment step. The delivery time is likewise said once: the delivery chip is dropped on the detail, and the timeline's « En préparation » step carries `deliveryLabel` only when the order has no `promise` (a moved order); a standing order's `promise`, printed above the card, already says when and where;
    list rows keep the chip. _(Round 3, guest-app-stay-d1)_ The « Paiement par carte en attente » notice is gone from both order views (stay and « Mon bain »): the timeline step on the detail, the status chip in a row, say it. Tests: `OrderPage.said-once.test.jsx` (8), server `guest-app-order-view-onsite-label` (2), `guest-app-order-card` (notices empty while awaiting).

120. **The stay app, as a guest of any establishment reads it** _(2026-12-25, loop December 3, guest-stay-1 to -7, genericity-2; makes rule 21's « on first load » true, extends rule 117)_.
    (a) *The booklet is kept from the home.* As soon as the home knows the booklet index (the `booklet` module shown) it reads every page once per `lang:version`, at idle,
    so the worker holds the arrival page and « En cas de pépin » whatever screen the guest opened; « Pratique » reads its list (`/places`) at idle the same way, so it opens offline
    after a home-only visit. Nothing is read without the module or without network. (b) *Tablet portrait.* From 600 to 899 px a looped tile is at most 132 px wide, not a 330 px square.
    (c) *The hero is read at the screen's size.* `GET /lodging` sends `heroSizes` (`{ 400, 800, 1600 }`, the copies next to the upload) beside `heroUrl`; `HeroHeader` and the Domotique
    hero pass them to `Photo`. The « Ouverture de votre séjour » screen draws the CSS ground, not a photo; the default hero file stays the picture of a lodging with no photo of its own
    (the worker still precaches it). Whether the host compresses the bundle is not decided here (production check). (d) *One word in English.* « Guide » everywhere (the tile too) and the
    farewell's button reads « Ouvrir le livret » / « Open the guide ». (e) *A dead link has its own words.* A stay link that no longer opens (`/s/<token>`) reads « Ce lien n'est plus valable. »
    and « Retrouvez votre séjour avec votre nom et votre numéro de réservation. » (the guest holds no code); the QR sentence stays for `/l/<code>` and `/a/<code>`; an `/a/<code>` is
    sent in upper case. (f) *No lodging name on booklet cards* (the page's hero keeps it); a highlight or suggestion without a picture is drawn without thumbnail. (g) *The app names the
    establishment the server names* (`/me.appName`: the Studio's name, else the company's): the farewell title, the native share text, « Mon bain »'s thanks (`ended.thanks`), the hero brand
    and the opening screen (read from the install manifest) — no source of `apps/guest/src` holds a fixed establishment name (guard test). The install manifest's `description` lists the modules
    some enabled lodging shows, `lang` is the request's language. Tests: `HomePage.booklet-warm.test.jsx` (3), `styles.tablet-tiles.test.js`, `HomePage.stay-details.test.jsx` (4),
    `EntryPage.unknown-link.test.jsx` (4), `guest-app.no-establishment.test.js`, `guest-app-establishment-name.unit.test.js` (4).
121. **Owner decisions of the December 2026 review on the stay app** _(Adrien, 2026-12-26, loop December 3 round 2, guest-stay-8, guest-shop-4, -7, -8; validated on the decisions page)_.
    (a) *Contact in one tap.* While the lodging lists contacts (`/lodging.contacts`) and no `contacts` tile is on the home, a quiet « Nous contacter » button closes the home and opens the same « Urgences & contacts » sheet.
    (b) *Compact booklet.* In the booklet index a page without a cover is a 56 px row (icon, title, chevron) in the same list, a page with a cover stays the photo card; a search result keeps its card (it carries the excerpt).
    (c) *« Horaires non renseignés »* is the place rule 28 of `guest-app-local-amenities.md`. (d) *A card order waiting for its payment is found again.* The basket and the shop open with « Paiement en attente — Reprendre le paiement / Revenir au panier »
    while `GET /orders` lists a non-arrival order `awaiting_payment` with its `paymentUrl` (the server sends the link only for the 30 minutes it lives); « Revenir au panier » is the order's abandon (rule 35) and gives its lines back to the basket. The basket stays emptied at the bank redirect.
    (e) *The pay button sticks.* On the basket the button, with its hint, sits in a sticky block flush above the tab bar (`.cart-pay`; its sticky offset cancels the scroller's bottom padding, `--padb`, which the basket page shrinks to the tab bar's height); the terms hint is quiet until a tap without the box turns it red, the button stays open until then and sends nothing.
    (f) *No unit for a per-stay article.* The shop and the Studio's article list send `priceUnitLabel: null` for a `per_stay` article (« 7,50 € », not « 7,50 € · au séjour »); « par personne », « par nuit », « par personne et par matin » stay.
    Tests: `HomePage.contact-line.test.jsx` (3), `CartPage.pending-order.test.jsx` (4), `CartPage.terms.test.jsx`, `guest-app-shop.unit.test.js` (rule 24 unit).
130. **The count offered is what the stay can still be served** _(2026-12-25, loop December 3, guest-shop-3; reads rules 55, 5-7 of `specs/linen/bathrobe-stay-option.md`)_. On the
    bath linen (a per-person article), the shop's `count` is read from what the stay's own lines of the article already serve: the ceiling `max(1, party, lodging capacity)` less
    the persons they serve (`cardPersons`, else the party). `count.default` is the party capped to what is left, `count.max` and the item's `maxQuantity` are what is left; at 0 the
    item is unavailable with « Déjà prévu pour tout le monde » (« Already covered for everyone »), and an order or a quote of it answers the same unavailable line. The server
    ceiling of rule 55 is unchanged. The check-in step's amend adds back the persons of the order's own line of the article to what is left (its line is already counted as served), so an order that fills the ceiling stays editable. Tests: `guest-shop-count-left.unit.test.js` (2), `guest-shop-count-left-sas.unit.test.js` (1).
131. **The guest reads the article titles in their language everywhere** _(2026-12-25, loop December 3, guest-shop-5; reads rule 61)_. An order's lines (list, detail, confirmation,
    « Mon bain » orders), its promises (« Bain nordique — … il sera chaud »), the paid card orders and the sales of « Ma note » read each article's title through the shop's
    translation lookup (`translator(lang)`, the article id being on the line / its key); the stored French title stays the team's (the order's snapshot, the planning, the staff push).
    The equipment of a bath session carries its own translated `equipmentLabel` on the quote's session, so the cart names it whatever the cart remembers of the article (an abandoned
    order restored included). Tests: `guest-order-labels-lang.unit.test.js` (2), `CartPage.sold-out.test.jsx`.
132. **Small things of the shop** _(2026-12-25, loop December 3, guest-shop-11; amends the day list of rules 69 and 77)_. (a) A photo that fails to load shows the surface's fallback ground,
    never the browser's broken-image glyph (`Photo`). (b) An order refused `OUT_OF_STOCK` names the article in its sentence (« Cidre — Épuisé »); with nothing left the cart asks the quote again,
    so the line reads gone (named, to remove) and the pay button closes. (c) A refused line with no count is labelled with the article alone, never « undefined × … ». (d) The delivery
    picker's day chips start at today once the stay has begun (a day already past is no longer listed, not even greyed); before the arrival they start on the arrival day. (e) The Studio's
    module text names the stay's tab « Ma note »; on a phone the Studio's top bar shows the open screen's title (the page bar leaves it to the top bar); the Boutique cards put their
    badges under the title at 390 px. Tests: `Photo.error-fallback.test.jsx`, `CartPage.sold-out.test.jsx`, `guest-app-service-hours.unit.test.js` (picker days), `StudioShell.phone-title.test.jsx` (2).

**Edge cases:**
- Guest scans the La Granja poster while staying at L'Estiva → La Granja's visitor mode; their own stay opens
  from their stay link or the fallback lookup.
- Two devices of the same family → two sessions on the same stay; orders are per
  session, « Mes commandes » shows the stay's orders from every session.
- Reservation dates changed by the operator → the session expiry follows on the next request (re-derived).
- Option archived or unflagged while in a cart → quote returns the line `unavailable`, the cart shows it
  struck through with « Plus disponible », checkout disabled until removed.
- Price changed while in a cart → the quote is the truth; the cart re-renders the new price, no warning
  needed (the total shown before paying is always fresh).
- Qonto disconnected → « Payer maintenant » hidden, « Ajouter à ma note » only.
- Reservation from a platform with no client last name (rare iCal-only stay) → the fallback lookup is
  impossible; the stay link works as for any stay.
- Stay cancelled mid-cart → next request 401, app back to visitor mode, cart cleared — on the device too — and the
  service worker's offline data purged (rules 9, 21).
- Operator places a bath session from the fiche while the guest looks at the picker → the guest's next
  quote / order sees it (`SLOT_TAKEN` if they picked that slot); no cache between the planning and the app.
- Operator moves or deletes a session that came from an app order → the planning is the truth; the order
  keeps its history, its status line reads « Modifiée par l'équipe ».
- Free minutes partly used by a session placed at the arrival SAS → the app offers only the remainder
  (rule 25), priced by the same engine.
- A resource linked to La Granja only → absent from L'Estiva's shop; free at La Granja (0 € or free
  minutes) and paid at L'Estiva → each lodging sees its own price.
- Service closed on an exception date for the whole stay remainder → staff items read « Plus disponible
  pour votre séjour »; self-service items and the bath (if warm or lit in hours) stay orderable.
- `hourly-resources` plugin inactive → hourly resources are absent from the shop (the guest app never
  prices hours itself); `gate-access` inactive → no gate tile; `online-payment` inactive → note only.

---

## 4. Architecture

> **Fat backend, thin frontend.** Stay resolution, windows, name matching, catalogue filtering, every price,
> every total, free units / minutes left, slot availability (from the resource planning), service-hour
> delivery slots, the payment link, the commit to the fiche and the booklet resolution (scope + language
> fallback) are server-side. The guest app and the studio render payloads and keep local UI state (cart
> lines and quantities, open sheet, current tab, editor drafts).

### 4.1 Server side (`server/src/`)

New plugin **`guest-app`** (« Application clients »), installed and activated from Paramètres ›
Intégrations like every plugin. It owns `/public/v1/guest/**`, `/api/guest-app/**`, its tables, its
settings and its client contributions. **Nothing in the core changes behaviour when it is absent.** Money
and the reservation write stay core (plugins phase 2 rule 2), reached through `sdk.coreModule`.

Dependencies: `requires: []` — the plugin degrades instead: `hourly-resources` inactive → no hourly
items; `gate-access` inactive → no gate tile; `online-payment` inactive → note only. It reaches those
plugins only through the functions they export to other plugins (no direct table reads).

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/manifest.json`, `server/src/plugins/guest-app/index.js` | C | Declares the plugin, push channel `guest-orders`, settings, migrations, public + admin mounts, its jobs (`ctx.jobs`: the order expiry every minute, rule 36; the stock's arrival sweep, rule 37ter; the session purge) |
| `server/src/plugins/guest-app/routes/` | `server/src/plugins/guest-app/routes/public.js` | C | `/public/v1/guest/**` — thin: parse → controller → JSON |
| `server/src/plugins/guest-app/routes/` | `server/src/plugins/guest-app/routes/admin.js` | C | `/api/guest-app/**` — items, studio, service hours, orders list; admin session guard |
| `server/src/plugins/guest-app/middleware/` | `server/src/plugins/guest-app/middleware/guestSession.js` | C | Reads `gf_guest`, loads the session, re-derives the window, 401 when dead |
| `server/src/plugins/guest-app/controllers/` | `server/src/plugins/guest-app/controllers/sessionController.js` | C | Stay link → stay / pre-arrival / visitor, lodging poster → visitor only, fallback lookup, `/me` payload |
| `server/src/plugins/guest-app/controllers/` | `server/src/plugins/guest-app/controllers/stayLinksController.js` | C | `GET …/reservations/:id/stay-link` (created on first need) and `POST …/regenerate` for the SAS and the fiche; `available` (the SAS payload's switch) and `emailUrl` (the `{{stayAppUrl}}` variable) (rules 1, 9bis) |
| `server/src/plugins/guest-app/controllers/` | `server/src/plugins/guest-app/controllers/bookletController.js` | C | Resolved booklet + search for a session / visitor |
| `server/src/plugins/guest-app/controllers/` | `server/src/plugins/guest-app/controllers/shopController.js` | C | Sellable catalogue for the stay's lodging, slots, delivery slots, quote, create order |
| `server/src/plugins/guest-app/controllers/` | `server/src/plugins/guest-app/controllers/itemsController.js` | C | Read/write `guest_app_items` (the switch + fields shown in GuestFlow's editors and the studio) |
| `server/src/plugins/guest-app/controllers/` | `server/src/plugins/guest-app/controllers/studioController.js` | C | CRUD pages / blocks / media / settings / service hours, publish, QR poster |
| `server/src/plugins/guest-app/controllers/` | `server/src/plugins/guest-app/controllers/ordersController.js` | C | Quote, order, follow-up, abandon (rules 24-38, 41); the order's side of its paid card link (`paid`, rules 35-36) and the expiry pass; the staff push and its target page (rule 44) |
| `server/src/plugins/guest-app/controllers/` | `server/src/plugins/guest-app/controllers/ordersAdminController.js` | C | Orders list, mark delivered, the planning's « Commande client » cards — the `planning.days` server feed (rules 43, 45); the dashboard subject `guest-orders-recent` and its feed `GET /api/guest-app/orders/recent` (`recent`, `summarizeRecent`, read by `ordersModel.pushedSince`, rule 44bis) |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/orderLabels.js` | C | Pure: the chips, notices, line labels and the staff push text (rules 38, 44) |
| `server/src/plugins/guest-app/controllers/` | `server/src/plugins/guest-app/controllers/lodgingsController.js` | C | Read/write the per-lodging configuration, validated at the boundary (rules 11bis-11quater) |
| `server/src/plugins/guest-app/models/` | `server/src/plugins/guest-app/models/lodgingsModel.js`, `server/src/plugins/guest-app/models/sessionsModel.js`, `server/src/plugins/guest-app/models/staysModel.js`, `server/src/plugins/guest-app/models/itemsModel.js`, `server/src/plugins/guest-app/models/bookletModel.js`, `server/src/plugins/guest-app/models/ordersModel.js`, `server/src/plugins/guest-app/models/mediaModel.js`, `server/src/plugins/guest-app/models/serviceHoursModel.js` | C | DB access (prepared statements). `server/src/plugins/guest-app/models/staysModel.js` holds the only SELECT of a reservation on the session path: rule 8's minimisation is its column list |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/modules.js` | C | Pure: the modules a lodging shows, from its configuration, the facts and the session's mode (rule 11bis) |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/settings.js` | C | The declared settings and their checks (§5) |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/currentStay.js` | C | Pure: lodging + instant → current stay (rules 2, 3, 5, 6) |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/nameMatch.js` | C | Pure: normalisation + comparison, for the fallback lookup only (rule 7) |
| `server/src/plugins/guest-app/models/` | `server/src/plugins/guest-app/models/stayLinksModel.js` | C | The stay links: create on first need, read back for the SAS / e-mails / fiche, regenerate (rule 1); a token that no longer decrypts is replaced like a regeneration |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/emailContext.js` | C | The plugin's own e-mail variable `{{stayAppUrl}}` « Lien Mon séjour » and condition `hasStayApp` (J-7, J-2): the stay link, else the gate key's link (rule 9bis b) |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/rateLimiters.js` | C | The plugin's own limits, built with the core's `express-rate-limit`: sessions 30/h/IP, lookup 5/15 min/IP, orders 10/h/session, each `GUEST_*_RATELIMIT_*`-overridable |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/templateTokens.js` | T | Generic: a plugin's e-mail variable or condition may name its e-mails (`in`), honoured by the editor's chips like the catalogue's (`specs/plugins/plugins-phase-1-sdk.md` rule 13) |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/sellable.js` | C | Pure: which items a lodging's shop shows and their free / included state (rules 23, 25) |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/serviceHours.js` | C | Pure: open ranges for a date, next opening, delivery slots from now + lead time to check-out, ignition-in-hours check (rules 31, 40-42) |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/homeHighlight.js` | C | Pure: status line + the single highlight (rules 10, 11) |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/soliomapFeed.js` | C | Reads Soliomap's `GET /api/activities` (outbound HTTPS, 1 h cache, 5 s timeout; a failure → no card) and picks the stay's suggestion (rule 15bis) |
| `server/src/domains/payments/utils/paymentPollRunner.js` · `server/src/domains/reservations/utils/reservationLedger.js` | — | T | A basket link goes to its owner before the cancelled / missing-stay exits; `refundCents` flags part of a payment « à rembourser » (rules 35, 36) |
| `server/src/domains/catalogue/models/resourceOtherUsesModel.js` | — | T | The fiche save's conflict check reads the live plugins' holds (`coreServices.resourceHolds`) for another stay (rule 35), and the hourly-resources plugin's own unreleased, unexpired `resource_booking_holds` (a site visitor or a « Mon bain » recipient paying; loop round 2 RR2-4) |
| `server/src/domains/settings/utils/requireAuth.js` · `server/src/plugins/sdk/index.js` | — | T | `requireAuth.revalidate` (generic, the session's user re-read) and the `requireAuth` / `securityConfig` core modules (rules 4, 47) |
| `server/src/plugins/online-payment/reconciliation/` | `server/src/plugins/online-payment/reconciliation/expectedReceipts.js` | T | A paid basket link is one expected receipt for its whole amount (online-payment 1.7.3) |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/migrations.js` | C | Tables of §5 |
| `server/src/plugins/guest-app/models/` | `server/src/plugins/guest-app/models/stockModel.js` | C | The stock of rules 37bis-37ter: held units of the unpaid card orders, a reservation's counts brought to date (idempotent), the restock, the arrival sweep's reads, the low / out alerts due |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/stock.js` | C | Pure: the editor's « Stock » view and restock line, the shop's `stock`, the quote's `outOfStock`, the editor warning, the push texts (rule 37quater) |
| `server/src/plugins/guest-app/controllers/` | `server/src/plugins/guest-app/controllers/studioSettingsController.js` | C | The studio's lodging switcher read live, the app settings judged together (« À retirer » needs its place), « Synchroniser » (rules 41bis, 48) |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/gate.js` | C | The gate tile's state and URL, read from `gate-access`'s own e-mail context (rules 12-14) |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/sun.js` | C | Pure: sunrise / sunset at the estate, `isNight` (§6.1) |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/webManifest.js` | C | The install manifest (rule 52) |
| `server/src/plugins/guest-app/` | `server/src/plugins/guest-app/appHosting.js` | C | Serves the guest build on the guest host and the studio build at `/studio` for an admin (caching, SPA fallback, CSP, 503 without a build) — plan step 50 |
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

New dependency: `qrcode` (server, QR poster + wifi QR) if not already present; `pdfkit` already serves the
devis PDF.

### 4.2 Client side

Two new Vite apps, kept in the plugin's own folder (`server/src/plugins/guest-app/apps/guest/` and `…/apps/studio/`,
2026-11-09: everything the feature needs lives in its plugin). `scripts/build-plugin-packages.mjs` finds any plugin's
`apps/<name>/` (its own `package.json`), never ships its sources, and copies its build output (the `dist` folder) into the package's
`server/assets/<name>` (`specs/plugins/plugins-phase-1-sdk.md` rule 48); a build not made is skipped with a warning and that
app answers 503. The release builds every plugin app first. Below, `apps/<name>` is short for that folder. Plus plugin
contributions to the GuestFlow admin client.

**`server/src/plugins/guest-app/apps/guest/` — the guest PWA** (React 19, MUI 9 for the modal layer of the sheets only, React Router 8; its own
package and lockfile; `server/src/plugins/guest-app/apps/guest/src/theme.js` is the single source of the §6.1 tokens, written as CSS custom properties on the
`.app` root and as the MUI theme; the look itself is `server/src/plugins/guest-app/apps/guest/src/styles.css`, the validated review boards v5 ported to a real
viewport — safe areas, `46dvh` hero, rail and two panes from 900 px, content capped at 1200 px from 1200 px; fonts: the
site's own Marcellus 400 and Karla variable woff2 in `server/src/plugins/guest-app/apps/guest/public/fonts/` (OFL), preloaded, no request to Google; icons
`lucide-react`, tree-shaken, 1.75 px stroke):

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/` | `server/src/plugins/guest-app/apps/guest/src/main.jsx`, `server/src/plugins/guest-app/apps/guest/src/App.jsx` | C | Mount, routes, the `.app` root (register tokens, `wide` / `desk` layout classes, `lang`), the service worker registration and its warm-up |
| `client/src/` | `server/src/plugins/guest-app/apps/guest/src/theme.js`, `server/src/plugins/guest-app/apps/guest/src/styles.css` | C | Tokens (day / night) and the look |
| `client/src/pages/` | `HomePage`, `BookletPages` (index + search + page, two panes from 900 px), `ShopPage`, `BathPlanPage` (`/bain/programmer/:id`, also `/boutique/bain[/:id]`), `CartPage`, `OrdersPages` (`OrdersPage`, `OrderPage` — confirmation, detail, the Qonto return `/commande/:id`), `SoliomapPage` (`/activites`), `LookupPage` (`/retrouver`), `EntryPage` (`/s/:token`, `/l/:code`), `GateScreens` (unknown code, app unavailable) | C | Route-level views |
| `client/src/components/` | `AppShell` (tab bar / rail, cart bar, offline pill), `AppBar`, `HeroHeader` (+ the language / day-night pill), `StayCard`, `QuickTile`, `MomentCard`, `PhotoCard`, `Photo`, `BlockRenderer` + `blocks/*` (one renderer per block type, props only), `ProductCard`, `ProductSheet`, `BreakfastSheet`, `QuantityStepper`, `SlotGrid`, `DeliveryTimeChips`, `ServiceHoursBanner`, `CartBar`, `CartBody` (phone page and tablet panel), `PaymentChoice`, `OrderCard`, `OrderTimeline`, `StatusChip`, `Banner`, `EmptyState`, `ErrorAlert`, `Skeleton`, `BottomSheet` (sheet on a phone, centred dialog from 900 px, pull-to-dismiss), `Toast`, `InstallPrompt`, `OfflineBanner`, `Icon` | C | Rendering only — anatomy in §6.4 |
| `services/` | `server/src/plugins/guest-app/apps/guest/src/services/api.js`, `server/src/plugins/guest-app/apps/guest/src/services/device.js` | C | `fetch` with the cookie, the envelope → `ApiError`, `?lang=`, one re-exchange on `SESSION_EXPIRED`; what the device keeps (stay link, poster code, language, register, visits, the cart) |
| `client/src/hooks/` | `useSession`, `useCart`, `useLineQuote`, `useOrderStatus`, `useLoad`, `useLayout`, `useOnline`, `useActions` | C | UI state: the session and its re-exchange (rules 4, 9), the cart and its quotes (rule 32), the price of one prospective line (§6.5 rule 4), the order poll, the layout of rule 51, the network, what a tile / button opens |
| `client/src/utils/` | `server/src/plugins/guest-app/apps/guest/src/utils/format.js` | C | Presentational only: a clock time `HH:MM` or an instant as the guest reads it, the stay card's « 6 → 9 nov. », copy to the clipboard |
| `server/src/plugins/guest-app/apps/guest/src/i18n/` | `server/src/plugins/guest-app/apps/guest/src/i18n/index.js`, `server/src/plugins/guest-app/apps/guest/src/i18n/fr.json`, `server/src/plugins/guest-app/apps/guest/src/i18n/en.json` | C | App chrome strings (booklet content, titles, prices and order words come from the server) |
| `client/public/` | `server/src/plugins/guest-app/apps/guest/public/sw.js`, `server/src/plugins/guest-app/apps/guest/public/icons/`, `server/src/plugins/guest-app/apps/guest/public/fonts/`, `server/src/plugins/guest-app/apps/guest/public/img/hero-domaine.jpg` | C | Offline shell + booklet (rule 21; same-name fonts/img/icons revalidated, `/assets/*` cache-first), install icons (sapin ground, the site's Marcellus « S »), the default lodging photo (the site's home hero). The manifest is the server's `GET /public/v1/guest/manifest.webmanifest` |

Built to `apps/guest/dist` (`npm run build`), checked by `node scripts/check-bundle-budget.mjs --dist
server/src/plugins/guest-app/apps/guest/dist --budget 200000` (151 kB gzip on 2026-11-09). Development: `cd
server/src/plugins/guest-app/apps/guest && GUEST_API=http://localhost:4000 npm start`
(port 5175, `/public/v1/guest` and `/uploads` proxied).

**`server/src/plugins/guest-app/apps/studio/` — the booklet studio** (React, MUI using GuestFlow's `client/src/theme.js` and shared components,
read-only through the `@guestflow` alias; the guest app's renderers and styles through `@guest` / `@guest-public`; its
dependencies deduplicated to its own copy, so it tests and builds with its own install only). Base `/studio/`, two
pages: `server/src/plugins/guest-app/apps/studio/index.html` (the studio) and `server/src/plugins/guest-app/apps/studio/preview.html` (the phone preview, isolated in an iframe so neither app's CSS
reaches the other, rule 49). Development: `STUDIO_API=http://localhost:4000 npm start` (port 5176).

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/pages/` | `ModulesPage`, `LodgingInfoPage`, `BookletPage` (pages list + page editor), `ShopItemsPage` (per lodging); `ServicePage`, `SettingsPage`, `MediaLibraryPage` (shared) | C | Studio screens (rules 47-50) |
| `client/src/components/` | `StudioShell`, `StudioPage`, `LodgingSwitcher` (« Hors application » greyed, still selectable), `PagesList`, `PageEditor`, `BlockEditor` + `blockEditors/*` (one per type), `BilingualField`, `MediaDialog`, `MediaPicker`, `PhonePreview`, `RangesEditor`, `SortableList`, `Section`, `ModuleIcon` | C | Editing UI; every screen saves through `PageActionBar` |
| `server/src/plugins/guest-app/apps/studio/src/preview/` | the phone preview entry | C | Draws the guest app's own components from what the studio posts (home, a booklet page, the shop); fetches nothing itself, shows the saved draft and says so |
| `client/src/hooks/`, `client/src/utils/`, `services/` | `useDirtyGuard`, `useLoad`, `usePreviewLang`; `pageDraft` (only what changed is written; a partial refusal keeps the draft and never creates a block twice), `previewViews`, `richText`; `server/src/plugins/guest-app/apps/studio/src/services/api.js` (a 401 opens `/login?next=…`) | C | State, drafts, the API |

**`client/` (GuestFlow admin) — only through the plugin's client module `client/src/plugins/guest-app/`:**

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/plugins/guest-app/` | `client/src/plugins/guest-app/index.js` | C | Contributions: `options.fields`, `resources.fields` (with `section`), `routes` (`/commandes-app`, admin only), `nav.items`, `planning.days` card, `reservation.cards` (« Lien Mon séjour »), `reservation.optionLine` / `resourceLine` (« Stock : épuisé »), `sas.portal`, `settings.integrations` card |
| `client/src/plugins/guest-app/` | `client/src/plugins/guest-app/guestAppApi.js` | C | Every `/api/guest-app/**` call, the stay link included, through the core's generic `api.pluginRequest` |
| `client/src/plugins/guest-app/` | ~~`client/src/plugins/guest-app/StayLinkCard.jsx`~~, `client/src/plugins/guest-app/StockLineWarning.jsx` | C | The fiche's « Lien Mon séjour » card (rule 9bis c); the never-blocking stock warning under a line (rule 37quater) |
| `client/src/plugins/guest-app/` | `client/src/plugins/guest-app/SasStayAppStep.jsx` | C | The SAS « Mon séjour » step (rule 9bis a): the stay link's QR and validity line, the keypad code, Partager / Copier le lien, Régénérer le lien (confirmed first), « QR du portail seul » unfolding the gate step. Contributed to `sas.portal` with `leadsStep: { title: 'Mon séjour' }` |
| `client/src/plugins/sas/` | `client/src/plugins/sas/ReservationSasDialog.jsx` | T | A `sas.portal` contribution with `leadsStep` takes the « Portail » step (and its title) while its plugin's SAS data says `available`; the other contributions are handed to it as `gateStep` (without the keypad code, shown once). Otherwise today's step |
| `client/src/plugins/guest-app/` | `client/src/plugins/guest-app/SettingsGuestAppSection.jsx` | C | « Application clients » card of Paramètres › Intégrations: the guest host, saved by the page's bar through `PUT /api/guest-app/studio/settings` (rule 58), and « Ouvrir le Studio » |
| `client/src/plugins/guest-app/` | `client/src/plugins/guest-app/GuestAppItemFields.jsx`, `client/src/plugins/guest-app/itemDraft.js`, `client/src/plugins/guest-app/GuestAppMediaPicker.jsx` | C | « Application clients » section of the option / resource editor (rule 22) with its Stock group (rule 37bis); a new article shows « Enregistrez d'abord… » so the core row is never created twice |
| `client/src/plugins/guest-app/` | `client/src/plugins/guest-app/GuestOrdersPage.jsx`, `client/src/plugins/guest-app/PlanningOrderCard.jsx`, `client/src/plugins/guest-app/planningOrders.js`, `client/src/plugins/guest-app/planningOrderTasks.js` | C | Orders list (rule 45, the push deep-link `?order=`) and planning card (rule 43) |
| `client/src/plugins/guest-app/` | `client/src/plugins/guest-app/RecentOrdersAlert.jsx` | N | Dashboard card « Commandes clients » (rule 44bis), on the shared `PolledAlertList` + `ReservationLinkLine` |
| `client/src/pages/options/` | `client/src/pages/options/OptionEditorPanel.jsx`, `client/src/pages/options/ResourceEditorPanel.jsx`, `client/src/pages/options/usePluginFields.js` | T | New contribution point `options.fields`, rendered like `resources.fields`; a `*.fields` contribution with `section: { title }` saves its own rows after the core row, counted by « Enregistrer » and the unsaved guard (an editor with only plugin changes no longer rewrites the core row) — empty when no live plugin contributes |
| `client/src/constants/`, `client/src/App.jsx`, `client/src/services/pluginsApi.js`, `client/src/services/settingsApi.js`, `client/src/utils/navigation.js` | `client/src/constants/navMenu.js`, `client/src/App.jsx`, `client/src/services/pluginsApi.js`, `client/src/services/settingsApi.js`, `client/src/utils/navigation.js` | T | Generic points: `nav.items` (a plugin page at the top level of the side menu), `api.pluginRequest(path, options)`, `/login?next=` (same-origin paths only: no `//`, scheme, backslash or control character, never `/login`) |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `PageActionBar`, `DataPageScaffold`, `StatusBadge`, `EmptyState`, `ConfirmDialog`, `FormDialog` (admin page + studio) | Studio and admin keep GuestFlow's component library. |
| **Created (new generic, guest app)** | `QuickTile`, `PhotoCard`, `BottomSheet`, `QuantityStepper`, `StatusChip`, `BlockRenderer`, `OrderTimeline` | Generic inside the guest app; `BlockRenderer` is shared with the studio preview. |
| **Specific** | `SlotGrid`, `DeliveryTimeChips`, `PaymentChoice`, `StayCard`, `MomentCard`, `GuestAppItemFields` | Tied to the stay / order flows. |

Why not reuse `client/` for the guest app: different audience, origin, auth and bundle budget (the guest
app must load fast on 3G and be cacheable offline; the admin bundle is several MB).

### 4.3 API contract

Envelope as `specs/site/public-api.md` §4.3: `{ data }`, and `{ error: { code, message, details? } }`. All guest routes are
same-origin with the guest app (served by GuestFlow on the guest host — no CORS), cookie-authenticated,
never accept the site's shared key. Plugin inactive → every route 404 `PLUGIN_INACTIVE`, in the loader's
shape for every plugin: `{ error: 'PLUGIN_INACTIVE', plugin }`.

| Method | Endpoint | Auth | Request | Response |
|---|---|---|---|---|
| POST | `/public/v1/guest/sessions` | — | `{ stayToken }` or `{ lodgingCode }` | `{ mode: 'stay'\|'preArrival'\|'visitor', lodging:{id,name,slug}, opensAt?, ended? }` + cookie; a `lodgingCode` always opens the visitor mode; unknown → 404 `CODE_NOT_FOUND` (one answer for every unknown, stale, revoked or disabled code) |
| POST | `/public/v1/guest/sessions/lookup` | — | `{ lastName, reservationNumber }` | same; 404 `STAY_NOT_FOUND` generic — a number the core made included (rule 54) |
| GET | `/public/v1/guest/me` | session | — | stay / pre-arrival: `{ mode, appName, guest:{firstName}, lodging, stay:{arrival,departure,partySize,statusLine}, language, isNight, tiles:[{key,label,order, state?, url?, stateLabel?}] (the gate tile carries rule 13's `state`, its `url` once active, « Accès en préparation » before), suggestion?:{id,name,category,dateLabel,driveLabel,url}, highlight?:{key,text,module,page?} }`; a pre-arrival session on the arrival day, before the window, adds `opensAt` and `openingLine`; visitor: `{ mode, appName, lodging, language, tiles:[…], welcome }` — nothing of any stay (rule 3); dead session 401 `SESSION_EXPIRED` |
| GET | `/public/v1/guest/booklet?lang=` | session or `lodgingCode` | — | `{ version, pages:[{slug,icon,title,cover}] }` |
| GET | `/public/v1/guest/booklet/pages/:slug?lang=` | idem | — | `{ slug, title, cover, blocks:[{type, …}] }` |
| GET | `/public/v1/guest/booklet/search?q=&lang=` | idem | — | `{ results:[{slug,title,excerpt}] }` |
| GET | `/public/v1/guest/lodging` | session or `lodgingCode` | — | `{ name, heroUrl, modules:[{key, label, order}], wifi?:{network, password, note?, joinQr}, contacts:[…], soliomap?:{url, embed} }` (`soliomap` only while the module shows; `embed` = the studio switch « Intégrer dans l'app », rule 15) — only enabled modules / configured facts |
| GET | `/public/v1/guest/gate` | session | — | `{ state:'active'\|'preparing'\|'outside', url? }` — `url` only when `active` (a stay session whose key exists); any other session `outside`; the lodging's gate module off → 404 `MODULE_OFF`; `gate-access` off → 404 `{ error:'PLUGIN_INACTIVE', plugin:'gate-access' }` |
| GET | `/public/v1/guest/shop` | stay or pre-arrival session (visitor → 404 `MODULE_OFF`) | — | `{ open, closedReason?, service (slice C), canPayCard, canPayNote, categories:[{ name, items:[{ kind:'option'\|'breakfast'\|'resource', id, title, shortDescription, imageUrl, price, priceLabel, priceUnitLabel, included?, includedLeft?, freeLeftLabel?, maxQuantity, needsStaff, scheduling?:'hourly', unavailableReason?, stock?:{ soldOut, left, leftLabel } }] }] }` (`stock` only on a tracked article: `left` never below 0, `leftLabel` « Plus que 2 » once `left` ≤ `maxQuantity`, rule 37quater); a `breakfast` item adds `state:'included'\|'sold'`, `defaultTime`, `mornings:[{date,label}]`, `occurrences:[{date,time}]` |
| GET | `/public/v1/guest/shop/resources/:id/slots?from&to` | stay session, `shop` module | — | `{ freeMinutesLeft, freeLabel?, days:[{date, label, slots:[{start, end, state:'free'\|'evening', priceLabel}]}] }` — bookable slots only, days without one dropped; 404 `ITEM_NOT_FOUND` (not a sold hourly item here, or `hourly-resources` inactive), 400 `INVALID_INPUT` |
| POST | `/public/v1/guest/shop/delivery-slots` | stay session | `{ lines:[{kind, id}] }` (1-20) | `{ needed, mode:'delivery'\|'pickup', question (« Quand souhaitez-vous la recevoir ? » / « … la récupérer ? », rule 41bis), asap:{at,label}\|null (null while the service is closed), days:[{date, label, slots:[{at, label}]}], bannerLabel? }`; lead = the longest `leadMinutes` of the cart's staff items |
| POST | `/public/v1/guest/orders/quote` | stay session, `shop` module, shop open | `{ lines:[{kind:'option',id,quantity} \| {kind:'resource',id,sessions:[{date,start,end}]} \| {kind:'breakfast',id,mornings,time,persons}], deliverAt? }` | `{ lines:[{kind, id, title, label, quantity?, sessions?:[{…, unavailable?, reason?, reasonLabel?}], mornings?, unavailableMornings?, unitPrice, total, totalLabel, unavailable?, unavailableReason?, outOfStock?:{left, label}}], total, totalLabel, needsDelivery, deliverAt?, deliverAtUnavailable? }`; 409 `SHOP_CLOSED`, 400 `INVALID_INPUT` / `ORDER_LIMIT` |
| POST | `/public/v1/guest/orders` | idem, 10 / hour / session; optional header `Idempotency-Key` (8-100 of `A-Z a-z 0-9 . _ : -`, else 400): a replay within the session answers the first order's response (a card order's link only while it is live; a paid one `{ orderId, status }`), nothing created again | `{ lines, deliverAt?, payment:'card'\|'note'\|'none', returnPath? }` | card → `{ orderId, paymentUrl }`; note/none → `{ orderId, status:'confirmed' }` (a card order awaiting its payment never blocks another order, rule 108; the staff sees it only once paid); 409 `SLOT_TAKEN` (details `{ quote }`), `OUT_OF_STOCK` (details `{ itemKey:'option:12', left, quote }`), `ITEM_UNAVAILABLE`, `DELIVERY_TIME_UNAVAILABLE`, `SHOP_CLOSED`, `CARD_UNAVAILABLE`, `ORDER_KEY_SPENT` (a replayed key whose card order is no longer awaiting payment: start again with a new key), `STAY_NOT_WRITABLE`, `PERSONS_EXCEEDED` (rule 55); 400 `ORDER_LIMIT`, `INVALID_INPUT`; 429 (10 / hour / session; 6 card orders / hour / stay, rule 57) |
| POST | `/public/v1/guest/orders/:id/abandon` | idem | — | the order, `abandoned`, with `cartLines`; 409 `ORDER_NOT_PENDING` |
| GET | `/public/v1/guest/orders` | stay session | — | `{ orders:[{id, createdAt, deliverAt, lines, total, payment, status, statusLabel, deliveryLabel?, fulfilment:'delivery'\|'pickup', promise:string\|null (null once the time moved), extraPromises?:[string], notices?, cartLines?, paymentUrl?}] }` — `paymentUrl` (« Reprendre le paiement ») only on a card order still `awaiting_payment` whose link lives (its 30 minutes); `promise` (rule 41ter) once the order stands (confirmed, paid) and has a `deliverAt`: « Livrée à L'Estiva aujourd'hui vers 17 h 30 » / « Prête aujourd'hui à 17 h 30. Lieu de retrait : … »; `extraPromises` the bath's own lines (« Bain nordique — ven. 9 oct., 20 h, il sera chaud »); a moved time is stated by `notices` « Livraison décalée au … », `promise` null; `deliveryLabel` « Prévue … » / « Livrée », pickup « Prête … » / « Retirée » |
| GET | `/public/v1/guest/orders/:id` | stay session, the core's `paymentStatusLimiter` | — | one order (an unpaid card order reads its link at the provider, like `/booking-requests/:id/status`, at most once per 10 s per link) |
| GET | `/public/v1/guest/manifest.webmanifest` | — | — | manifest with the plugin's app name (rule 52), `application/manifest+json`, `Cache-Control: no-cache` |
| GET | `/api/guest-app/items` | admin | — | every option and resource: `{ kind, id, title, priceType, category?, archived?, sellable:{ok, reason}, sold, mediaId, shortDescriptionFr, shortDescriptionEn, maxQuantity, needsStaff, leadMinutes, stockable, stock:{ tracked, quantity, quantityLabel (« −2 »), held, heldLabel, left, alertBelow, soldOut, out, restockLine (« Stock réglé à 24 — Sophie, 6 nov. 14:02 ») } }` |
| GET | `/api/guest-app/items?propertyId=` | admin | — | the studio's Boutique: only the options and resources linked to that lodging, each with that lodging's `price`, `priceLabel` (« 4,50 € », « Inclus (0 €) ») and `priceUnitLabel` (rule 50) |
| GET | `/api/guest-app/stock` | admin, reception | — | `{ items:[{ kind, id, title, quantity, held, left, soldOut, out, label:'Stock : épuisé'\|'Stock : 3' }] }` — the tracked articles, for the reservation editor's warning (rule 37quater), never a refusal |
| GET/PUT | `/api/guest-app/items/:kind/:id` | admin | `{ sold?, mediaId?, shortDescriptionFr?, shortDescriptionEn?, maxQuantity?, needsStaff?, leadMinutes?, stockTracked?, stockQuantity? (0-100 000, a restock), stockAlertBelow?, soldOut? }` (only the keys sent are written; unknown keys refused) | the item view; 400 on a description over 140 characters, `maxQuantity` outside 1-50, `leadMinutes` outside 0-240, an unknown `mediaId`; 400 `NOT_SELLABLE` + the reason for `sold:true` on a type rule 23 excludes; `needsStaff` always false for a resource; 400 `NO_STOCK` for a stock on an hourly resource or the breakfast; 400 « Quantité en stock requise. » for tracking without a count |
| GET | `/api/guest-app/studio/lodgings` | admin | — | `{ lodgings:[{ propertyId, name, enabled, hasLodgingCode, stateLabel:'Hors application'\|null }] }` — every GuestFlow property, by name as GuestFlow lists them, read live (rule 48) |
| GET/PUT | `/api/guest-app/studio/settings` | admin | PUT any of `{ appName, guestHost, soliomapUrl, soliomapEmbed (boolean), maxOrderTotal, fulfilment:'delivery'\|'pickup', pickupPlace (≤ 200) }` | `{ appName, guestHost, soliomapUrl, soliomapEmbed, maxOrderTotal, fulfilment, pickupPlace, soliomap:{ syncedAt, syncedLabel (« Synchronisé il y a 2 min »), ok, count } }`; 400 on an unknown key, a key its own check refuses, « À retirer » without a place, `{ error, field:'guestHost' }` on GuestFlow's own address (rule 58) — the only write path of `guestHost`, also used by Paramètres › Intégrations |
| POST | `/api/guest-app/studio/soliomap/sync` | admin | — | the `soliomap` sync state after reading the feed again now; 409 without a Soliomap address (rule 48) |
| GET/PUT | `/api/guest-app/lodgings/:propertyId` | admin | `{ enabled, heroMediaId, modules:[{key, on, order}], wifi:{available, network, password, note}, contacts:[{name, role?, phone?, whatsapp?, email?}] }` — a PUT writes the keys it names, an unknown key (`displayName` included: the name is GuestFlow's, rule 48) refused; a `wifi` without `password` keeps the stored one, `''` clears it | the lodging config with `hasLodgingCode`, never the code itself (rules 11bis-11quater) |
| POST | `/api/guest-app/studio/pages/:id/duplicate` | admin | `{ toPropertyId }` | the new independent page |
| PUT | `/api/guest-app/studio/lodgings/:propertyId/booklet` | admin | `{ pages:[{pageId, sortOrder, published}] }` | that lodging's page order and visibility |
| GET/PUT | `/api/guest-app/service-hours[?propertyId=]` | admin | PUT `{ weekly:{0..6 (0 = Sunday):[{from,to}]}, exceptions:[{date, closed:true} \| {date, ranges:[{from,to}]}] }` (both keys required, the whole configuration replaced) | `{ propertyId, shared, weekly, exceptions }`; 400 on more than 3 ranges, a bad `HH:MM`, start ≥ end, an overlap, a duplicate date, a closed exception with ranges |
| GET/PUT | `/api/guest-app/studio/lodgings/:id/booklet` | admin | PUT `{ pages:[{pageId, sortOrder, published}] }` (every page once) | the lodging's pages with `sharedWith`, `placeholder`, `blockCount`, plus `version`, `upToDate`, `untranslated` |
| GET | `/api/guest-app/studio/lodgings/:id/preview?lang=` · `…/search?q=` | admin | — | the lodging's draft resolved like the guest's · search results |
| POST | `/api/guest-app/studio/lodgings/:id/publish` | admin | — | `{ versions:[{propertyId, id, publishedAt}] }` (a shared page is patched into the other lodgings' latest version, rule 48) |
| POST/GET/PUT/DELETE | `/api/guest-app/studio/lodgings/:id/pages`, `…/studio/pages/:id` | admin | `{ slug, title:{fr,en?}, icon?, coverMediaId? }` | the page; slug unique within one lodging's booklet |
| POST/DELETE | `…/studio/pages/:id/placements[/:propertyId]`, `…/pages/:id/duplicate` | admin | `{ propertyId }` · `{ toPropertyId }` | share / unshare (409 on the last placement) · independent copy (blocks the target would see, `-2` on a slug clash) |
| POST/PUT/DELETE | `…/studio/pages/:id/blocks`, `…/pages/:id/blocks/order`, `…/studio/blocks/:id` | admin | `{ type, data, onlyForPropertyIds? }` · `{ blockIds }` | the block, validated per type (rule 18), rich text sanitised |
| GET/POST/PUT | `/api/guest-app/studio/media[/:id]` | admin | multipart `file` (JPG / PNG / WEBP, ≤ 10 MB, ≤ 50 MP) + `altFr`, `altEn` | `{ id, url, sizes:{1600,800,400}, width, height, alt }` (WebP, never enlarged) |
| POST | `/api/guest-app/lodgings/:propertyId/regenerate-qr` | admin | — | the lodging view (never the code); the old code dies at once, its live visitor sessions survive; 409 if the lodging is off |
| GET | `/api/guest-app/reservations/:id/stay-link` | admin, reception | — | `{ url, qrDataUri, createdAt, validUntil, validUntilLabel }` (« Le lien vaut jusqu’au lun. 9 nov., 12 h. », the window's end), created on first need, `no-store`; 404 unknown reservation, 409 not a live reservation (`code: 'NOT_A_STAY'` for a devis), lodging off or guest host not set (rules 1, 9bis) |
| POST | `/api/guest-app/reservations/:id/stay-link/regenerate` | admin, reception | — | the new link, same shape; the old link, every session opened from it and every lookup session of the stay die at once (rule 54); same 404 / 409 |
| GET | `/api/guest-app/lodgings/:propertyId/qr-poster.pdf` | admin | — | A4 PDF of `https://<guestHost>/l/<code>`; 409 if the lodging is off or the guest host is not set |
| GET | `/api/guest-app/orders?status=todo\|all` | admin (reception 403, rule 45) | — | `{ orders:[{ id, reservationId, lodging, guest, lines:[{label,total,totalLabel}], deliverAt, deliverLabel, payment, paymentLabel, status, statusLabel, total, totalLabel, canMarkDelivered }] }` by delivery time, each row also `fulfilment`, `fulfilmentLabel` (« Livraison au logement » / « À retirer »), `markLabel` (« Marquer livrée » / « Marquer retirée »), `pickupPlace?`, a delivered pickup's `statusLabel` « Retirée », a pickup's `deliverLabel` « À retirer ven. 9 oct., 18 h »; `todo` (default) = on the fiche, not delivered; `all` = the last 30 days (rule 45) |
| POST | `/api/guest-app/orders/:id/delivered` | admin, reception | — | `{ status:'delivered' }` (twice is once); 409 `ORDER_NOT_DELIVERABLE`, 404 |
| GET | `/api/guest-app/planning/order-cards?from&to` | admin, reception | — | `{ days:[{ date, cards:[{ orderId, reservationId, time, timeLabel (pickup: « À retirer 18 h »), lodging, guest, lines, paymentLabel, delivered, fulfilment, doneLabel:'Livrée'\|'Retirée' }] }] }` — the staff-prepared lines only (rule 43) |

A stay session only (`mode = 'stay'`, else 403 `STAY_REQUIRED`) reaches the slots, the delivery times, the quote, the
orders and an order's page or abandon; a pre-arrival session reads `/shop` read-only (rule 27).

Rate limits: sessions 30/h/IP, lookup 5/15 min/IP, orders 10/h/session, card orders 6/h/stay (rule 57),
reads under the existing `publicApiLimiter` budget. Every refusal answers in the request's language (rule 56).

**The two apps' pages** (plan step 50, through `ctx.webApp`): on the guest host, every path but `/api`, `/public`,
`/uploads` and `/plugin-assets` is the guest app — a file of its build, else its `server/src/plugins/guest-app/apps/guest/index.html` (`/`, `/s/<token>`,
`/l/<code>`, `/retrouver`, `/commande/<id>`, `/livret/…`); a missing file with an extension is a 404. `/assets/*` is
`Cache-Control: public, max-age=31536000, immutable`, every `.html` page of a build (`server/src/plugins/guest-app/apps/guest/index.html`, the studio's
`server/src/plugins/guest-app/apps/studio/preview.html`), `server/src/plugins/guest-app/apps/guest/public/sw.js` and `client/public/manifest.webmanifest` `no-cache`, the rest a day _(2026-12-08: a day-cached `server/src/plugins/guest-app/apps/studio/preview.html`
kept the 4.21 preview after 4.22.0, and the bath's Studio preview drew an empty phone)_. Policy: `default-src 'self'`, styles `'self' 'unsafe-inline'` (MUI), images `'self' data: blob:`,
`frame-src` the Soliomap origin only while « Intégrer dans l'app » is on, else `'none'`, `frame-ancestors 'none'`. The
studio is the same at `/studio` on any other host, for an admin session: none → 302 `/login?next=/studio…`, another role
→ 403. No build → 503 « Application indisponible ».

---

## 5. Data model

**One core column only:** `payment_links.basketJson` (`{ source, ref, refundOwed?, refundCents? }` — `refundCents`: only
that part of the payment is owed back, rule 35), the basket a `complement` link
bills (rule 35). Everything below is created by the `guest-app` plugin's migrations:

- `guest_app_lodgings(propertyId PK, enabled INTEGER DEFAULT 0, lodgingCode TEXT UNIQUE,
  heroMediaId, modulesJson, wifiAvailable INTEGER DEFAULT 0, wifiNetwork, wifiPasswordEncrypted, wifiNote,
  contactsJson, bookletSeededAt)` — the per-lodging configuration (rules 11bis-11quater). No name: it is GuestFlow's (rule
  48); the `displayName` lot A wrote is gone from the v1 migration, which never shipped. The QR code is generated when a
  lodging is enabled, never logged. The wifi password is encrypted at rest like the other stored secrets
  (`settingsModel` encryption helper) — it is shown to guests, but must not sit in clear in a backup.
- `guest_app_items(kind 'option'|'resource', itemId, sold INTEGER DEFAULT 0, mediaId, shortDescriptionFr,
  shortDescriptionEn, maxQuantity DEFAULT 10, needsStaff INTEGER DEFAULT 0, leadMinutes DEFAULT 30,
  sortOrder, stockTracked INTEGER DEFAULT 0, stockQuantity INTEGER NULL, stockSetQuantity INTEGER NULL (the count typed at
  the last restock, for its history line), stockSetAt, stockSetBy, stockAlertBelow NULL,
  soldOut INTEGER DEFAULT 0, stockLowPushedAt, stockOutPushedAt, PRIMARY KEY(kind,itemId))` — the sell switch, its
  presentation and the stock (rules 22, 37bis, 39); the two `…PushedAt` keep rule 37quater's pushes to once each until
  the next restock clears them. `stockQuantity` is what is left now: set at a restock, lowered and raised by the counts of rule 37ter.
- `guest_app_stock_counts(reservationId, kind, itemId, quantity, PRIMARY KEY(reservationId,kind,itemId))` — what
  rule 37ter has already taken from the stock for each reservation (a later event moves the stock by the difference). Default
  `sold = 0`: nothing is sold until the operator flags it.
- `guest_app_service_hours(weekday 0-6, fromTime, toTime, propertyId NULL)` and
  `guest_app_service_exceptions(date, propertyId NULL, closed, rangesJson)` (rule 40).
- `guest_sessions(id, tokenHash UNIQUE, propertyId, reservationId NULL, mode, origin 'link'|'poster'|'lookup',
  stayLinkId, createdAt, lastSeenAt, expiresAt)` — purged 30 days after
  expiry. `reservationId` is NULL for a visitor session (rule 5).
- `guest_stay_links (id, reservationId UNIQUE while not revoked, tokenEncrypted, tokenHash UNIQUE, createdAt,
  revokedAt)` — one live link per reservation (rule 1); `tokenEncrypted` through the core encryption helper so
  the SAS, the e-mails and the fiche can show it again; regenerating revokes the row and creates a new one.
- `guest_booklet_pages(id, slug, icon, coverMediaId, titleFr, titleEn, placeholder INTEGER DEFAULT 0, updatedAt)` — page
  content (`placeholder`: a seeded page not written yet, shown as such in the studio, cleared at its first edit);
  `guest_booklet_placements(pageId, propertyId, sortOrder, published, PRIMARY KEY(pageId, propertyId))` —
  which lodgings' booklets show the page, where (a page placed in two lodgings is « shared », rule 17);
  `guest_booklet_blocks(id, pageId, sortOrder, onlyForPropertyIdsJson NULL, type, dataJson, updatedAt)`;
  `guest_booklet_versions(id, propertyId, publishedAt, publishedBy, snapshotJson)` — « Publier » freezes the
  resolved booklet of one lodging.
- `guest_media(id, path, width, height, altFr, altEn, createdAt)` — files under `server/uploads/guest-app/`,
  resized at upload (1600 / 800 / 400 px, WebP).
- `guest_orders(id, reservationId, sessionId, payment 'card'|'note'|'none', status 'awaiting_payment'|
  'confirmed'|'paid'|'delivered'|'expired'|'paid_conflict'|'abandoned', linesJson (priced snapshot, sessions included),
  total, deliverAt NULL, deliverMoved, fulfilment 'delivery'|'pickup', pickupPlace NULL, heldUntil NULL, paymentLinkId NULL,
  paymentUrl NULL, createdAt, confirmedAt, paidAt, closedAt, deliveredAt, deliveredBy, deferredCents DEFAULT 0, clientKey NULL,
  UNIQUE(sessionId, clientKey))` — `heldUntil` makes the hourly `holds` provider cheap to query; `paymentUrl` the card
  link's address (« Reprendre le paiement », an `Idempotency-Key` replay); `deferredCents` what an order was quoted above
  what its commit added to the fiche because a card order awaiting payment held an allowance (rule 35); `clientKey` the
  `Idempotency-Key` of §4.3. A line of `linesJson` carries `needsStaff: true` when staff-prepared (rule 43).
- Plugin settings (`ctx.settings.declare`): `appName`, `soliomapUrl`, `soliomapEmbed` (default off), `maxOrderTotal`,
  `fulfilment` (`delivery` | `pickup`, default `delivery`), `pickupPlace` (rule 41bis),
  `guestHost`. The property has no slug column: `lodging.slug` is derived from its name (`L'Estiva` → `l-estiva`).

**Data impact:** additive only, all in plugin tables. Reservations receive lines and resource sessions only
through the existing mid-stay path. Changelog `Migration` note at implementation.

- *(Amendment 2026-11-10, rules 66 and 74)* `guest_orders.collectAt TEXT NOT NULL DEFAULT 'departure' CHECK (collectAt IN
  ('arrival', 'departure'))` — where the order's money is collected; added by the plugin migration
  `guest_app_orders_collect_at_v2` (one `ALTER TABLE … ADD COLUMN` carrying the default and the CHECK). Every existing row
  keeps `departure`: until now an order was only taken during the stay. No core column.
- *(PR C, rules 72 and 88)* `guest_orders.status` gains `cancelled`; `cancelledAt`, `cancelReason`, `amendmentsJson` are added by the plugin migration `guest_app_orders_status_v3` (rebuild of the table). `deferredCents` stays a column, no longer read (`pricing-components.md` rule 26).

## 6. UI / UX

Review boards: **`guest-app-planches.html`** (deleted 2026-11-26, its decisions are in this spec) (v2, 2026-11-05: every surface wired to one simulated state —
the guest app on a bench of moments and conditions, the studio, the editor contribution, the orders page, the
access proposal). The v1 charter board and prototype stayed in `guest-app-maquettes.html` (deleted 2026-11-26).

### 6.0 Two identities, one rule: who is looking

| Surface | Identity | Why |
|---|---|---|
| **Guest app** (`apps/guest/`) | **Domaine Solio — « forêt et heure dorée »**, the charter of the showcase site (`gf-site-style.php`, 2026-09, now in the site's private repo) and of the gate app (`gate-access-portier.md` / `guest-gate-access.md` §6.0) | The guest is a guest of the estate, not a user of GuestFlow. Website → booking → gate app → guest app must read as one house: same fonts, same ocre button, same night register. Tapping « Portail » hops into the gate app without a visual jolt. |
| **Studio** (`apps/studio/`) and the **Commandes clients** page | **GuestFlow « Maison »** (`design-system.md`, `design-system-reference.md`, `client/src/theme.js`) | Operator tools. Same component library (`PageActionBar`, `StatusBadge`, `EmptyState`…), same tokens, same rules (formatters, tabular figures, fullscreen dialogs on `xs`). |
| **Studio's phone preview** | Domaine Solio | It renders the real guest components (rule 49). |

What both share, so the house stays coherent: the **semantic colours** of « Maison » (success / warning /
error soft-chip pattern, contrast ≥ 4.5:1), the **money and date formats** (`1 234,50 €`, « ven. 9 oct. »,
« 20 h – 21 h »), **figures never in a display face** (Karla / Inter, `tabular-nums`), 44 px touch targets,
and French copy written from the guest's side.

### 6.1 Guest app tokens (`apps/guest/src/theme.js`, single source)

| Token | Day | Night | Use |
|---|---|---|---|
| `paper` | `#F5F0E6` | `#161C16` (« nuit ») | page ground |
| `card` | `#FDFAF3` | `#1F261E` | cards, sheets, fields |
| `ink` | `#22271F` | `#EFE8D6` | text |
| `inkSoft` | `#5C6153` | `#A9AE9C` | secondary text (5.6:1 / 7.6:1) |
| `sapin` | `#2E3B2A` | `#EFE8D6` | headings, outline buttons, active tab |
| `lichen` | `#5A6B48` | `#9DB087` | icons, quiet accents |
| `ocre` | `#B87B2A` | `#E8C286` (« or ») | non-text accents: active chip, progress, stars, focus ring |
| `ocreInk` | `#8A5816` | `#E8C286` | eyebrows, links, prices in accent (5.3:1 on paper) |
| `action` / `onAction` | `#9A6318` / `#FFFFFF` | `#E8C286` / `#161C16` | the primary button (5.0:1 / 10.3:1) |
| `line` | `#DCD4C2` | `#2E362C` | rules, borders |
| `scrim` | `linear-gradient(to top, rgba(10,14,10,.74), rgba(10,14,10,.22) 45%, rgba(10,14,10,.12))` | same | over every photo carrying text — the site's hero gradient |
| semantic | « Maison » `success` / `warning` / `error` main + soft | darkened soft, light text | status chips only |

**Accessibility adjustment, recorded:** the site's button (`#B87B2A` + white, 3.6:1) fails AA for the
app's 15 px label, so the app's filled button uses `ocre-deep` `#9A6318` (5.0:1); the bright ocre is kept
for non-text accents. Eyebrows use `ocreInk` `#8A5816` because `#9A6318` on paper is 4.4:1.

**Night register.** Under `prefers-color-scheme: dark` — and automatically from sunset to sunrise
(Europe/Paris, server-provided `isNight`) unless the guest chose « Jour » in the app bar — the app moves to
« nuit » with the header's gold, the pairing the site uses for its header and « band ciel ». A guest
opening the app on the terrace at 22:00 must not be blinded; the bath, the gate and the evening drinks
are night-time uses.

### 6.2 Typography (the site's faces, self-hosted)

| Role | Face | Spec |
|---|---|---|
| `display` (hero greeting, page titles) | **Marcellus** 400 | 30–34 px mobile / 44 px desktop, line-height 1.1, mixed case for the greeting (« Bonjour Marie »), **uppercase + `letter-spacing .06em`** for page titles (« LA BOUTIQUE ») |
| `title` (card / sheet titles) | Marcellus 400 | 19–22 px, mixed case |
| `eyebrow` (the site's signature) | Karla 700 | 11.5 px, uppercase, `letter-spacing .32em`, `ocreInk` — above each title (« VOTRE SÉJOUR », « BIEN-ÊTRE ») |
| `body` | Karla 400 / 500 | 16 px, line-height 1.55; 15 px in dense lists |
| `label` (buttons, tabs) | Karla 700 | 13 px uppercase `letter-spacing .16em` for buttons (site: .22em, tightened for phones); tabs 11 px sentence case |
| `figure` (prices, times, codes) | Karla 700 `tabular-nums` | never Marcellus |

Fonts are the very woff2 files the site serves (Marcellus 400, Karla variable + italic), bundled in
`apps/guest/public/fonts/`, `font-display: swap`, preloaded — no Google Fonts request in production (the
mock-ups load them from Google Fonts only because they are static files).

### 6.3 Shape, depth, iconography, photography, motion

- **Shape.** The site is square-cut: buttons **2 px**, cards and photos **4 px**. The app keeps it — it is
  what makes it read as Domaine Solio rather than a generic rounded app. Exceptions where the platform
  speaks: bottom sheets **16 px** top corners, chips and the cart pill fully rounded, the phone's own
  safe-area curves.
- **Depth.** Paper is flat; cards are set off by a `line` border, not a shadow. One shadow only, for things
  that float: the cart bar and sheets (`0 12px 32px rgba(22,28,22,.22)`).
- **Icons.** One line set, 1.75 px stroke, rounded caps (Lucide, MIT, tree-shaken), drawn in `lichen` on
  a `card` tile; filled glyphs only for the active tab. No emoji anywhere in the UI.
- **Photography carries the brand.** Every page opens on a real photo of the estate — golden hour, forest,
  stone, steam on the bath — under the site's scrim. Product photos are square, natural light, on wood or
  linen. The studio enforces ratios (hero 4:5 mobile / 16:9 desktop, product 1:1, page cover 3:2) and
  shows a warning on a photo under 1200 px.
- **Motion, one orchestrated moment per screen.** Page enter: 8 px rise + fade, 220 ms ease-out.
  Sheets: 280 ms decelerate. Add to cart: the product thumbnail flies to the cart bar (320 ms) and the
  count ticks. Order confirmed: a gold check is drawn (600 ms). Nothing loops, nothing auto-plays.
  `prefers-reduced-motion` → cross-fades only.

### 6.4 Components (guest app)

| Component | Anatomy & behaviour |
|---|---|
| `HeroHeader` | Full-bleed photo (≈ 46 % of the viewport on mobile, never 100 vh), scrim, eyebrow (lodging), greeting in Marcellus, language + day/night switch top-right on a frosted pill. |
| `StayCard` | `card` panel overlapping the hero by 48 px: dates (« 6 → 9 oct. »), status line from the server, a 3-segment night progress (« nuit 2 sur 3 »). |
| `QuickTile` | 1:1 tile, `line` border, 4 px radius, lichen line icon, Karla 13 px label; pressed state darkens the border to `sapin` and scales 0.98. External tiles (Portail, Soliomap) carry a small ↗. |
| `MomentCard` | The single highlight of rule 11: photo left, eyebrow + one sentence + one text button. Time-aware copy (« Ce soir », « Demain matin »). |
| `PhotoCard` | Booklet / shop entry: photo with scrim, eyebrow + Marcellus title inside the photo, bottom-left. |
| `ProductCard` | Square photo, title (Karla 600), price `figure` + unit (« 4,50 € · la bouteille »), a 44 px « + » button on the photo corner. Included / free states replace the price with a success soft chip « Inclus » / « 1 h offerte ». |
| `ProductSheet` | Bottom sheet (`xs`) / centred dialog (`md+`): large photo, eyebrow, Marcellus title, description, stepper, full-width primary button carrying the server total (« AJOUTER · 12,00 € »). |
| `SlotGrid` | Day chips (weekday + date) of the days that still have a bookable slot, then 2-column slot buttons: time range + price. Only bookable slots are shown (free, evening with gold dot + « tarif soirée », selected in sapin fill); taken, past, heating and staff slots are not rendered, and no « bain déjà chaud » note (review of 2026-11-05). |
| `DeliveryTimeChips` | Horizontal chips grouped by day, first one « Dès que possible · 17 h 30 ». Out-of-hours banner above (warning soft). |
| `CartBar` | Floating pill above the tab bar: count, « Voir le panier », server total; slides up on first add. |
| `PaymentChoice` | Two large selectable cards with icon, title, one-line explanation; the selected one gets a sapin border and check. |
| `OrderTimeline` | Status as a vertical 3-step line: Reçue → En préparation → Livrée (or Payée / Sur votre note), times in `figure`. |
| `TabBar` / `NavRail` | 4 entries max (rule 11bis decides which); active = filled icon + sapin label + 2 px ocre bar on top. |
| `BlockRenderer` | One renderer per booklet block; `steps` as a vertical timeline with lichen numerals, `wifi` as a ticket with a perforated edge (104 px QR, a tap opens it full screen, rule 18), `callout` as a soft panel with a left icon, `contact` as a row with « Appeler » / « WhatsApp » buttons, `place` with a static map tile + « Itinéraire ». |

States, for every list: skeletons in the final layout (no spinner on a blank page), `EmptyState` with an
illustration-free icon + one sentence + one action, `ErrorAlert` with « Réessayer », offline banner
« Hors connexion — le livret reste disponible ».

### 6.5 UX principles — what makes it feel effortless

1. **Zero steps before value.** The QR opens straight on the guest's home — no splash, no login, no cookie
   wall (the session cookie is strictly necessary). The app never asks who the guest is: the stay link proves it (rule 2); only the fallback lookup asks a name
   and a number (rule 6).
2. **The home answers « what now? ».** Tiles are the stable map; the `MomentCard` is the one thing that
   matters at this hour (arrival day → Portail; evening → bath; morning → breakfast delivery; eve of
   departure → « Départ : les consignes »).
3. **Thumb zone.** Primary actions sit in the bottom third: cart bar, sheet buttons, payment confirmation.
   Nothing important in the top corners except language / night.
4. **Show the real price before every commitment.** Each button that commits carries the server total
   (« COMMANDER · 33,00 € »); free and included items say so in green before the guest asks.
5. **Never a dead end.** Every refusal names the next step: slot taken → the next free slots; service
   closed → « commandez pour demain 8 h 30 »; name mismatch → « Payer par carte plutôt »; offline → the
   booklet still works.
6. **One house.** Same eyebrow, same button, same night register as the site and the gate app; the gate
   tile opens the gate app, Soliomap opens Soliomap — the guest app is the hall, not a copy of the rooms.
7. **Readable anywhere.** 16 px body minimum, supports system text size up to 200 % without overlap,
   contrast ≥ 4.5:1 in both registers, visible focus (2 px ocre ring, 2 px offset), every tile and price
   labelled for screen readers (« 12 euros, plateau picodons, ajouter »), `lang` switched with the content.

### 6.6 Screen by screen

- **Home** — hero (46 %), `StayCard`, tiles grid (3 × 2 on phone, 6 in a row on desktop; beyond six, the endless row of guest-app-local-amenities rules 19-23), `MomentCard`, the suggestion card (rule 15bis), « Commandes en cours » row while an order is in progress (rule 38bis), « Le livret » photo strip.
- **Booklet index** — search field (sticky), then `PhotoCard`s in one column (phone) / 2 (tablet) / 3
  (desktop); a shared page is indistinguishable from a lodging one.
- **Booklet page** — cover photo with title inside, then blocks with 24 px rhythm; « Page suivante » card at
  the bottom (no dead end); offline-cached badge discreet in the footer.
- **Shop** — page title « LA BOUTIQUE », sticky category chips, a featured `PhotoCard` for the bath when it
  is sold here, then a 2-column `ProductCard` grid (3 on tablet, 4 on desktop). Service banner on top when
  closed. `CartBar` floats.
- **Bath** — eyebrow « BIEN-ÊTRE », title, free-time chip (« 1 h offerte · déjà utilisée lundi »), day
  chips, `SlotGrid`, sticky button with the server price of the selection.
- **Cart** — lines with thumbnails and steppers, delivery chips (if any staff item), total, `PaymentChoice`,
  one primary button whose label follows the choice (« PAYER 33,00 € » / « AJOUTER À MA NOTE · 33,00 € » / « RÉSERVER » at 0 €).
- **Confirmation** — gold check drawn, « Commande envoyée », one-sentence promise built by the server
  (« Livrée à L'Estiva vers 18 h » or « Prête à 18 h. Lieu de retrait : {lieu} », « Le bain sera chaud à 20 h », rule 41ter), `OrderTimeline`, « Retour à
  l'accueil ».
- **Orders** — current orders first with `OrderTimeline`, then past ones collapsed.
- **Lookup** (`/retrouver`) — night-register hero photo, two fields, one button; the same calm error.

**Responsive:**
- `xs` (≤ 600): bottom tab bar, single column, bottom sheets, cart bar floating, hero 46 % of the viewport.
- `md` (~900): navigation rail left (72 px), booklet two-pane (index 320 px | page), shop two-pane (catalogue
  | cart panel always visible — no cart bar), sheets become centred dialogs (max 560 px).
- `lg` (≥ 1200): content max 1200 px centred, hero 420 px high with the greeting at 44 px, tiles 6 in a row,
  booklet 3 columns.

**GuestFlow option / resource editors (plugin contribution, « Maison »):** while `guest-app` is active, a
section « Application clients » appears at the bottom of the editor: switch « Vendu dans l'app », and when
on: photo, short description FR/EN, « Préparé par l'équipe » + « Délai de préparation (min) », « Quantité
max. par commande », then the **Stock** group (rule 37bis): « Suivre le stock », « En stock » with the last restock
line and what is held by unpaid orders, « Prévenir sous », « En rupture ». Plugin inactive → the section does not exist.

**PageActionBar:** applies to the GuestFlow admin page *Commandes clients* (title « Commandes clients », action
« Actualiser » `RefreshIcon` info) and to the studio pages (editor: Save « Enregistrer le brouillon »,
Cancel, `actionsBefore` « Aperçu » and « Publier » success, `actionsAfter` « Supprimer la page » error).
The **guest app does not use `PageActionBar`**: it is not a GuestFlow back-office page, and its app bar +
tab bar is the guest-facing pattern (deliberate exception to CLAUDE.md §7, accepted 2026-11-04).

Copy (FR; EN in `en.json`): « Bonjour {prénom} », « Votre séjour », « Le livret », « La boutique »,
« Ajouter », « Voir le panier », « Quand souhaitez-vous la recevoir ? », « Dès que possible », « Inclus »,
« 1 h offerte avec votre séjour », « Le service reprend demain à 8 h », « Payer maintenant », « Ajouter à
ma note », « Commande
envoyée », « Hors connexion — le livret reste disponible », « Nous n'avons pas trouvé ce séjour. Vérifiez
le nom et le numéro. »

## 7. Test plan

### Server unit tests (one file per subject)
- [x] `guest-order-cancelled-stay-money` — rule 109 a-b (loop t1 B-2, AG-4, AG-5, AG-6): the cancellation leaves the register alone (rule 110 b); a payment on a cancelled order is a conflict
- [x] `guest-order-cancelled-stay-refund-home` — rule 110 b (owner 2026-11-16, B-2): paid before the cancellation → the refund dialog only, never twice; paid after → the register only
- [x] `guest-order-arrival-amend-after-check-in` — rule 110 a (owner 2026-11-16, AG-2): editable past the check-in hour until the arrival is validated, re-sold into the arrival complement
- [x] `guest-order-arrival-kept-false-start` — rule 111 a reading (loop t4, A4-1): a kept false start before the hour shows the order read-only and refuses `atArrival` without « validée »; editable again from the check-in hour
- [x] `guest-order-evening-stable-key` — rule 82 (loop t2 N-6): the supplement carries its bath's key; the recompute reads every supplement of that bath
- [x] `guest-order-arrival-amend-bath` — rule 109 d (AG-1, AG-3): the supplement goes with its bath; a bath on held hours is not changed from the SAS
- [x] `guest-order-cancelled-refunded-label` — rules 111 b, 112 b (loop t2 AG2-2, t3 A3-2): « Remboursée » once given back; two orders of one article are two keys
- [x] `guest-order-arrival-amend-two-baths` — rule 112 a (loop t3 A3-1): an order with two baths — the supplement goes with its own bath only; a session off the unsupplemented bath is accepted
- [x] `guest-orders-recent` (8) — rules 44, 44bis: the push shows the stay's dates until its check-in hour, not after; it opens the stay's fiche (a refund and an outside session keep `?order=`), the card lists the last 24 hours (23 h in, 25 h out), a cancelled or unpaid order never, a card order dated by its payment, `summarizeRecent` null when empty
- [x] `client/src/plugins/guest-app/__tests__/RecentOrdersAlert.rows.test.jsx` (2) — rule 44bis: nothing when empty; one row per order, its lines and age, linked to the server's target
- [x] `guest-app-fulfilment` — rule 41ter: the pickup push names the day of a slot past midnight
- [x] `plugins/guest-app/tests/guest-app-current-stay.unit.test.js` (14) — rules 2, 4, 5, 6, 9 (window edges and
  DST, what the link opens from the booking / in the window / after, cancelled, a pre-arrival link session
  ending at H-3, a lookup session moving on by itself)
- [x] `…/guest-app-name-match.unit.test.js` — rule 7 (accents, hyphens, second name, empty)
- [x] `…/guest-app-sessions.unit.test.js` (30) — rules 1-6, 8, 9, 33 (two stays sharing a number, the cookie's `Secure` following `HTTPS_ENABLED`): the stay link (stay / pre-arrival from
  the booking / visitor « ended » after), the poster opens the visitor mode only and tells nothing of a stay,
  no name state left, phase-bound reuse, a regenerated link kills its sessions, lookup throttling, generic
  errors, payload minimisation
- [x] `…/guest-app-stay-links.unit.test.js` (11) — rules 1, 2, 9, 9bis, 11quater: created on first need and shown
  again, regenerate kills the old link and its sessions, undecryptable token replaced, cancelled stay / lodging
  off / no guest host → 409, SAS switch reads without writing, e-mail URL (none without an address), the plugin's
  own `{{stayAppUrl}}` → gate-link fallback (absent from the core context), reception allowed
- [x] `client/src/plugins/sas/__tests__/ReservationSasDialog.stay-app.test.jsx` (7) — rules 1, 9bis a: « Mon séjour »
  replaces the step, « QR du portail seul », regenerate after confirmation, plugin off / lodging off → gate step,
  link unreadable → warning + gate step
- [x] `…/guest-app-block-validation.unit.test.js` (8) — rule 18: shapes per type, sanitising, unavailable buttons dropped
- [x] `…/guest-app-media.unit.test.js` (5) — limits, three WebP sizes · `…/guest-app-qr.unit.test.js` (4) — rule 1: regenerate kills the old code, poster PDF
- [x] `…/guest-app-booklet.unit.test.js` (11) — rules 16, 17, 19, 20: each lodging resolves only its own
  placements in its own order, shared page edited once appears in both, restricted block filtered,
  duplicate diverges, per-lodging publish, draft vs published
- [x] `…/guest-app-lodging-config.unit.test.js` — rules 11bis-11quater: module off → absent from `/me` and
  404 `MODULE_OFF` on its endpoints, prerequisites, wifi off → no tile / no wifi block, wifi password
  encrypted at rest, lodging disabled → no QR and lookup refused, new property starts off
- [x] `…/guest-app-input-shape.unit.test.js` — rules 1, 3, 6: a stay token, poster code or lookup whose fields are
  not text answers the generic 404 (never a 500)
- [x] `…/guest-app-plugin-gating.unit.test.js` — rule 22: plugin inactive → 404 `PLUGIN_INACTIVE`, items
  rows kept, no core column touched
- [x] `…/guest-app-items.unit.test.js` (11) — rules 22, 23, 27bis: the admin routes' validation, `NOT_SELLABLE` (a
  per-person resource included, R36b N2), roles
- [x] `…/guest-app-shop.unit.test.js` (12) — rules 11bis, 24, 25, 26, 27, 27bis (a pre-arrival session reaches nothing but the catalogue): payload per lodging and language, categories, window states, visitor, `canPayCard`
- [x] `…/guest-app-sellable.unit.test.js` (17 tests) — rules 23, 25, 27bis: per price type (a per-person resource refused
  and absent from the shop with its switch on, R36b N2), archived, lodging scope, 0 € in
  one lodging and paid in the other, free units (direct only) and free minutes left after existing lines,
  offered-by-default already on the stay
- [x] `…/guest-app-shop-quote.unit.test.js` (13) — rules 23, 24, 25, 27, 27bis, 29, 30, 32, 37, 41: quote equals the
  fiche's pricing engine for the same lines and writes nothing, free hour, sessions of one order judged together,
  `SLOT_TAKEN`, breakfast mornings, delivery time, input shapes, pre-arrival refused, « Modifiée par l'équipe »
- [x] `plugins/hourly-resources/tests/resource-scheduler-hook.unit.test.js` (9) + `guest-app/tests/guest-app-slots.unit.test.js` (8) — rules 11 (the home's bath card from the planning), 28-31: guest sessions of other
  stays, outside bookings, held orders, turnover, capacity, heat-up / retention, closed days, evening rate,
  multi-slot order, ignition outside service hours → `staff`, warm slot not constrained
- [x] `…/guest-app-service-hours.unit.test.js` (16) — rules 39-42 (unconstrained only when nothing is stored, a lodging's exceptions over the shared week, t strictly before the check-out): weekly ranges, exceptions, establishment
  closures, lead time, next opening, last delivery before check-out
- [x] `…/guest-app-order-note.unit.test.js` (12) — rules 11bis, 25, 27, 33, 34, 37, 38, 44: no name asked, 0 € order and
  its allowance, lines land on the fiche and in `endOfStayComplementDetail`, quantities merge, limits, 10 / hour, push
- [x] `…/guest-app-order-card.unit.test.js` (10) — rules 33, 35, 36, 38, 44 (the fiche refuses a held slot): complement link, paid → lines + payment,
  abandon, holds, expiry releases slots, late payment committed or `paid_conflict`, delivery moved
- [x] `…/guest-app-order-money.unit.test.js` (11) — rules 25, 33, 35, 36, 37quater, §4.3 (review of 2026-11-09): a card
  order awaiting payment holds its free hour, a price raised → `paid_conflict`, lowered → the gap « à rembourser », on-time
  payment never judged on the stock, abandoned → conflict, cancelled stay → conflict, provider read once per 10 s,
  `Idempotency-Key`, the link equals the quote, a 0 € order needs no link, `paymentUrl` while the link lives
- [x] `…/guest-app-orders-admin.unit.test.js` (8) — rules 11, 38, 43, 45 (staff-prepared lines only on the card, « À préparer » ages out): the list, « Marquer livrée », planning cards, reception
- [x] `tests/payment-complement-link.unit.test.js` (9) — a part owed back (`refundCents`), a basket paid after its stay was cancelled, `ensurePaymentLink` / `applyPaidEffect` complement
  branch, refusal without basket, 30 min, no arrival lapse, « à rembourser », `ctx.paymentBasket`
- [x] `tests/mid-stay-order-alias.unit.test.js` (renamed from `mid-stay-order-commit`, C30; the pending-lines test was dropped 2026-11-13) — a breakfast line kept, rules 24, 25, 27bis, 30, 34, 35: the core commit and its pricing
- [x] `…/guest-app-stock.unit.test.js` (13) — rules 37bis-37quater (a per-person article counts its people): restock sets the count with its history line and
  is what the cellar holds now, « En rupture », no stock for the bath or the breakfast, holds of an unpaid card order
  released on expiry / abandon and counted once paid, a site line counted on the arrival day and not before, a line
  added mid-stay counted at once, lowered / cancelled / deleted after arrival returned, the app order not counted twice
  by the event, the four reservation events listened to, `OUT_OF_STOCK` with `left`, website and staff never refused
  (« −2 », « Stock : épuisé »), the two pushes once each until a restock, late payment without its units → `paid_conflict`
- [x] `…/guest-app-fulfilment.unit.test.js` (6) — rules 41bis-41ter: pickup needs a place, the picker's question, the
  sentence per mode with the order's own place, longest lead of the staff items only, the bath's own line and no time for
  a self-service order, the moved time and its notice, the staff's « à retirer » / « Retirée »
- [x] `…/guest-app-studio-lodgings.unit.test.js` (4) — rule 48: every property listed live in GuestFlow's order, a new one
  greyed « Hors application », a renamed one renamed, no name of the plugin's; the settings read and judged together;
  « Synchroniser » re-reads the Soliomap feed at once (GuestFlow properties are never archived: nothing to hide)
- [x] `…/guest-app-gate.unit.test.js` (6) — rules 11bis, 12-14: active with the key URL, « Accès en préparation » and the
  arrival-day card, no URL outside the window or for a visitor, module off, plugin off, the URL read from gate-access's
  e-mail context
- [x] `…/guest-app-install.unit.test.js` (4) — rules 52, 53: the manifest, `isNight` by the season's sun
- [x] `…/guest-app-hosting.unit.test.js` (7) — rules 15, 47 (the studio's admin re-read), 52 (plan step 50): caching, the app's routes, 404, no file
  outside the build, the CSP and its Soliomap frame, 503 without a build, the studio's admin gate
- [x] `tests/plugins-web-apps.unit.test.js` (4) — `plugins-phase-1-sdk.md` rule 48: host and path web apps, the core's
  trees kept, a plugin not live falls through, registration refusals
- [x] `…/guest-app-home.unit.test.js` — rules 10-11
- [x] `…/guest-app-suggestion.unit.test.js` (9) — rule 15bis: 14 h cut-off, eve of departure, `visibleFrom`, nearest
  then soonest, multi-day label with the real end date, feed down or slow → no card, visitor → none
- [x] `…/guest-app-lookup-core-numbers.unit.test.js` (7) — rules 6, 54 (D28): a direct stay's sequential numbers walked
  with the right surname open nothing, a platform counted as a direct sale refused by its mode, a platform stay still
  carrying the core's number refused and its own number opening it, an open lookup session dying once the stay becomes
  an own-channel sale, « Régénérer le lien » ending that stay's lookup sessions only; genuine 10-digit platform numbers
  (digits 5-6 between 01 and 12) opening their stay, and the refused shape pinned to the core's generator for every
  month, both forms, nothing wider (R36b N1)
- [x] `…/guest-app-order-free-units.unit.test.js` (2) — rules 25, 55 (R36b N4): a priced option's free unit confirmed at
  0 € and the next unit billed; the bath's free hour confirmed at 0 € and the next hour billed
- [x] `…/guest-app-order-persons.unit.test.js` (6) + `tests/mid-stay-order-persons.unit.test.js` (2) — rule 55 and
  `plugins-phase-1-sdk.md` rule 47 reading: a full party's repeat order refused, the persons left named and billed whole
  (pickup mode), a 0 € per-person item, a pending card order's persons, a card order beyond them minting no link, the
  breakfast line's persons, an offered line never confirmed at 0 €; the core's `priceOrder` / `commitOrder` refusal
- [x] `…/guest-app-refusals-language.unit.test.js` (4) — rule 56: the table complete in both languages, no route writing
  its own words, the auditor's refused orders in English, the lookup, a dead session and the throttle in English
- [x] `…/guest-app-card-order-limit.unit.test.js` (1) — rule 57: the 7th card order of a stay in an hour refused across
  sessions, refused ones and the note free
- [x] `…/guest-app-own-host.unit.test.js` (3) + `…/guest-app-register-wiring.unit.test.js` (4) + `tests/plugins-web-apps-own-host.unit.test.js` (1) — rules 58, 59 and
  `plugins-phase-1-sdk.md` rule 48 reading: the request's Host, its Origin and the public URL's host refused at save,
  the generic route unable to write it, a stored own host ignored at boot, the loader never handing GuestFlow's host to
  a web app; the erase naming the booklet pages and photos and deleting the photo files, only once the erase has
  committed (a rolled-back erase keeps them, R36b N5)
- [x] `…/guest-app-wifi-qr.unit.test.js` (2) — rule 18 readings: the join text read back as typed, backslash included;
  the join QR is a 600 px PNG (2026-11-13)
- [x] `…/guest-app-delivery-dst.unit.test.js` (2) — rule 41 reading: the next two Paris clock changes, computed from
  today: the first time the lead away, no wall time that does not exist, the times in their real order
- [x] `…/guest-app-cleaning-once-per-stay.unit.test.js` (4) — rule 115: the cleaning at each lodging's price, once; a stay
  that carries it reads « Déjà prévu pour votre séjour » and its order is refused; an order of 2 is refused; a card cleaning paid
  after the stay got one is `paid_conflict` (2026-12-05)

### Guest app client tests (Vitest, `apps/guest/src/__tests__/`, 81)
- [x] `HomePage.language-switch.test.jsx` (1) — rule 19 reading: after « EN » the orders and the booklet are read with
  `lang=en`, never again in the old language
- [x] `HomePage.modules.test.jsx` (6) — rules 3, 5, 10, 11, 11bis, 13, 51: server tiles in order, gate « Accès en
  préparation » / absent outside, no shop tab without shop, visitor home, the highlight's words
- [x] `ShopPage.free-states.test.jsx` (6) — rules 25, 27, 32, 37quater, 42: included / free chips, « Épuisé » without
  « + », « Plus que 2 », unavailable reason, pre-arrival read only, closed-service banner, the cart bar's server total
- [x] `SlotGrid.states.test.jsx` (4) — rules 28-31: only the slots sent, evening rate, FR / EN times, several picks
- [x] `CartPage.payment-choice.test.jsx` (6) — rules 25, 32, 33, 37quater, 41bis: note / card choice and the button's
  server total, card off → note stated, 0 € → « Réserver », a line lowered to the stock left, pickup question, the order
- [x] `BlockRenderer.blocks.test.jsx` (10) — rules 11ter, 18, 49: every block type, wifi copy / « Pas de wifi », targets
- [x] `WifiBlock.enlarge.test.jsx` (2) — rule 18 reading of 2026-11-13: a tap on the QR opens it full screen with the
  network's name, « Fermer » closes it; no QR, nothing to enlarge
- [x] `AppShell.night.test.jsx` (4) — §6.1, rules 19, 53: day / server night / device dark, the guest's choice kept, EN
- [x] `session.reexchange.test.jsx` (5) — rules 1, 4, 9, 22: the stay link kept, a dead session reopened once, a stale
  link forgotten, the poster's visitor fallback, « Application indisponible »
- [x] `sw.first-visit.test.js` (3) and `api.warm-reads.test.js` (2) — rule 117: the page hands the worker `/me`, `/lodging`, `/booklet` by name, so a first visit already opens offline at any API latency
- [x] `EntryPage.held-link-offline.test.jsx` (15) — come-to-estate rule 19: a link the device already opened reopens the cached home offline, even while another link is pending (which is then dropped: the last choice wins); a link whose open failed offline keeps « Réessayer » and only that link (`pendingLink`) is exchanged once online, its « ended » answer kept
- [x] `guest-app-order-note-settled.unit.test.js` (4) — rule 76: a departure-collected order reads « Réglée » once a note link paid after it (breakfasts joining one line included); `guest-app-conflict-wording.unit.test.js` (2) — rules 35, 36, arrival-time rule 47: the reason-free conflict sentence, the true reason to the staff
- [x] `sw.offline.test.js` (11) — rule 21: the service worker run without network: the booklet, `/me` and `/lodging`
  from the cache, the photos stale-while-revalidate, the shell offline; the shop, orders, gate and sessions never cached; the data cache purged on `purge` (shell kept) and capped at 200 photos
- [x] `session.recovery.test.jsx` (4) — rules 1, 4, 9, 21, edge case « stay cancelled mid-cart »: a link opened
  offline kept and « Réessayer », a 401 reopened as a visitor or not at all (cart cleared, `purge` posted), a
  re-exchange offline keeps the stay
- [x] `cart.integrity.test.jsx` (5) — rules 24, 29, 32, 37quater: a failed quote leaves no total to order, an
  unavailable bath session removed alone and blocking the order, the picker drops it, the sheet's bound counts the
  cart, `mergeLine` clamps
- [x] `OrderPage.unpaid.test.jsx` (2), `useOrderStatus.retry.test.jsx` (3) — rules 33, 35: « Vérifier à nouveau », an
  abandoned order merged into the cart, network retries with a growing wait, the try limit, a refusal stops
- [x] `BreakfastSheet.hours.test.jsx` (2), `BottomSheet.close.test.jsx` (3) — rules 27bis, 41, §6.4: the first hour
  offered taken, a single hour stated, « pas à » / « not at »; « Fermer » named, 44 px, focus kept in the sheet
- [x] `links.guard.test.jsx` (4), `HomePage.gate-offline.test.jsx` (1), `styles.touch-targets.test.js` (3) — rules 13,
  15, 18, 21, §6.4: Soliomap's origin only, a bad suggestion URL, web links in a new tab, the gate tile offline,
  44 px targets and the search focus ring

### Studio client tests (Vitest, `apps/studio/src/__tests__/`, 35)
- [x] `ModulesPage.test.jsx` (4), `LodgingSwitcher.test.jsx` (2) — rules 10, 11bis, 48: the lodging's tiles, a
  lodging « Hors application » greyed but selectable
- [x] `PageEditor.blocks.test.jsx` (6), `richText.test.js` (3) — rules 16-18, 49: one editor per block type, a shared
  page's block kept to one lodging, only what changed written, a partial refusal keeps the draft
- [x] `ShopItemsPage.test.jsx` (4) — rule 50: the lodging's own articles at its price, the sell switch shown, edited
  in GuestFlow
- [x] `ServiceHoursPage.test.jsx` (5), `SettingsPage.test.jsx` (3) — rules 38-41ter, 47: shared and per-lodging hours,
  « À retirer » needs a place, the app settings
- [x] `PageEditor.save.test.jsx` (4) — rules 16-18, §4.2: clean after a save the server trimmed, a partial save
  retried without the page read back creates each block once, « Annuler » resets the editors, blocks compared as stored
- [x] `SettingsPage.max-order.test.jsx` (2), `studio.a11y.test.jsx` (2) — rules 40, 48: an emptied ceiling sent as
  null; followed hours `inert`, the article toggle 44 px

### GuestFlow admin client tests (Vitest, `client/src/`)
- [x] `GuestAppItemFields.sell` (7), `GuestAppItemFields.stock` (5) — rules 22, 37bis: the sell switch and its
  reason, the stock group (follow, count, restock line, « Prévenir sous », « En rupture »)
- [x] `GuestOrdersPage` (7), `PlanningOrderCard` (4) — rules 43-45: by delivery time, « Marquer livrée / retirée »,
  the push deep-link, only the latest read lands; the planning card and the day counter
- [x] `StayLinkCard` (6), `StockLineWarning` (2), `SasStayAppStep.sas-portal` (7, moved from the SAS folder), the SAS's
  generic `ReservationSasDialog.portal-lead` (2) — rules 1, 9bis, 37quater
- [x] `SettingsGuestAppSection` (6, rule 58: GuestFlow's own address said on the field), `itemDraft.unsold` (3), `roles.plugins` (Intégrations follows every plugin that
  contributes to it) — rules 22, 39, 47: the URL field's attributes through `slotProps`, the bound and lead time
  judged only while sold, the Intégrations page kept visible for guest-app
- [x] `OptionEditorPanel.plugin-fields` (4), `ResourceEditorPanel.plugin-fields` (2), `navMenu.plugin-entries` (3),
  `navigation.safe-return-path` (3) — the generic client points (`plugins-phase-1-sdk.md` rule 49)

### Manual UI verification
- [ ] Happy path mobile (390 px): scan QR → home → order 2 drinks for 18 h + 1 h bath → note with name → push
  received → bath session visible on Calendrier › Ressources and its ignition card, order card on the
  planning → line on the fiche → collected at the departure SAS.
- [ ] Card path: Qonto sandbox payment → return page → order paid → fiche shows paid lines, end-of-stay
  complement unchanged.
- [ ] Free per lodging: same resource free at La Granja, paid at L'Estiva → each shop shows its own price;
  free hour used at the arrival SAS → app shows « déjà utilisée ».
- [ ] Out of service hours (e.g. 22:00): banner, drinks orderable for tomorrow 8 h + lead time; cold-bath slot whose ignition falls outside service hours is not listed.
- [ ] Plugin deactivated → switch gone from the option / resource editors, guest app answers « indisponible »;
  reactivated → flags back.
- [ ] Edge: slot taken from the fiche between quote and order.
- [ ] Arrival SAS (390 px and desktop): « Mon séjour » step, QR flashed opens the stay, Partager, Régénérer (the
  old QR shows « Ce code n'est pas reconnu »), « QR du portail seul »; plugin off → the gate step as before.
- [ ] Visitor mode (no stay) and pre-arrival lookup; offline booklet in airplane mode.
- [ ] Tablet (900 px) two-pane layouts; desktop (1280 px); dark mode; EN.
- [ ] Per lodging: wifi off at one lodging → no wifi tile, wifi block replaced by « Pas de wifi »; shop off at
  one lodging → no Boutique tab; booklet of La Granja and L'Estiva differ (own pages, shared page edited
  once shows in both).
- [ ] Studio: create page, add each block type, preview, publish, service hours, regenerate QR (old QR no
  longer resolves).
- [ ] Regression: website booking tunnel prices unchanged; mid-stay extras from the fiche unchanged; arrival
  SAS bath picker unchanged.

## 8. Out of scope

- Late check-out / early check-in purchase (auto timed options) — next iteration.
- Guest-side cancellation or refund of an order (operator refunds by hand).
- Guest push notifications, chat / messaging with the operator.
- Online check-in, ID upload, police forms.
- Any gate screen in the guest app — the existing gate app (Sowel key link) is opened as is; Portier
  (`feature/guest-gate-access`) is not used.
- Any change to Soliomap itself.
- Selling to people without a stay (day visitors of the nordic bath).
- Native store apps.
- The guest host of a console-hosted instance (audit R36-CON-M1, recorded 2026-11-10): the console routes only
  `<slug>.<domain>` to an instance and provisions no second host (DNS, Caddy site, certificate), so the guest app
  needs its own address pointed at the server by the operator; on a hosted customer it waits for a console step.

## 9. Open questions

Raised by the browser-side review of 2026-11-09:
- **Q11 — « Reprendre le paiement ».** Resolved the same day: the order view carries `paymentUrl` while an unpaid
  card order's link is live (§4.3), and the order page offers « Reprendre le paiement » beside « Abandonner et
  revenir au panier ».
- **Q12 — `lang="fr"` on French read in English.** Rule 19 falls back to the French per field, but the resolved
  booklet does not say which fields fell back, so the app cannot mark them `lang="fr"` for screen readers. Needs
  `resolvePages` to tag the fallback (e.g. a `lang` beside each picked text).

### Settled while implementing the orders (2026-11-06, lot D server)

Decided by Adrien:
- **The core column `payment_links.basketJson`** is kept (§5): without a marker, `staleLinks`, `retireSettled` and
  the ledger's complement line would read an order's `complement` link as the arrival complement's.
- **Overpayment when a price changes during the 30 minutes** → ignored: the order's note books at most what was
  paid, the engine keeps the rest on the end-of-stay complement, and an excess is neither flagged nor recorded.

Points the rules left open, decided in code:
- The plugin owning a basket settles its payment through `ctx.paymentBasket({ source, paid })`
  (`specs/plugins/plugins-phase-1-sdk.md` rule 47); with no live owner the effect is `basket-unallocated` and the usual admin
  alert fires.
- A card payment is a settled mid-stay note (`midStaySettledNotes`, `source: guestOrder`, `ref` = the order id, the provider's reference
  and payment day). `paid_conflict` books no note (it would count as revenue): the link stays paid with `refundOwed`,
  the history says « Remboursement à faire » and the ledger shows « Commande client à rembourser ».
- A late payment on an abandoned order is handled like an expired one: booked if its slots are free, else
  `paid_conflict`. A cancelled stay takes the existing `reservation-cancelled` path and alert.
- Platform stays accept the basket link (extras are paid on the spot).
- A planning option other than breakfast cannot be « Vendu dans l'app » (`NOT_SELLABLE`): it sells by moment, not
  by quantity. A per-person option's ordered quantity adds that many persons served.
- Breakfast: an existing line keeps its persons; more persons than the stay → 400; chosen mornings take the chosen
  time, a morning already prepared keeps that status; a morning outside the stay or at an invalid delivery time
  comes back in `unavailableMornings`.
- Inputs: the same item twice → 400; the quote needs the shop open (409 `SHOP_CLOSED` before arrival);
  `payment: 'none'` with a positive total → 400; a card or note order at 0 € is recorded as `none`.
- Codes: `ITEM_UNAVAILABLE`, `DELIVERY_TIME_UNAVAILABLE`, `CARD_UNAVAILABLE`, `STAY_NOT_WRITABLE` (409); a missing
  delivery time is a 400; the core's `RESOURCE_SLOT_TAKEN` / `SESSIONS_OVERLAP` map to `SLOT_TAKEN` and
  `MID_STAY_EXTRAS_CLOSED` to `SHOP_CLOSED`; `ORDER_NOT_PENDING`, `ORDER_NOT_DELIVERABLE`. The 10 orders per hour and
  session answer 429 `TOO_MANY_REQUESTS`; a refused order does not count.
- `returnPath` is ignored: the return is always `https://<guestHost>/commande/<id>`, built server-side (no open
  redirect); no host configured, no return. A provider failure expires the order and relays the error (502
  `PAYMENT_UNAVAILABLE` by default).
- Delivery moved at payment: the next valid time at or after the one asked; none left → `deliverAt` emptied and
  « Livraison à convenir avec l'équipe ».
- Modules: quote, order, order page and abandon belong to `shop`; the list to `orders`. « Commandes clients »:
  « À préparer » = confirmed or paid, not delivered; « Toutes » = the last 30 days. Reception sees « Marquer livrée »
  and the planning cards, never the list and its amounts (rule 45, 2026-11-10). A planning card lists prepared option lines only (breakfast- or bath-only orders
  have none).
- Push (French, link `/commandes-app?order=<id>`) on creation (note or 0 €), on payment, and on a conflict
  (« Commande client à rembourser »).
- Stored line titles are the French catalogue titles (the quote and the refusals, which store nothing, read the
  request's language, rule 61). The payment link reads « Commande #N », VAT at the stay's
  rate; the history writes « Commande client #N » (+ « — payée par carte »). Abandon returns `cartLines`. « Modifiée
  par l'équipe » shows when a booked session of the order is no longer on the stay record.
- Expiry runs every 60 s (first pass at 30 s) on `heldUntil` (creation + 30 min); the link expires through its own
  lifecycle. Status `abandoned` and columns `deliverMoved`, `paidAt`, `closedAt` are in the unreleased v1 migration.

### Settled while implementing the stay link (2026-11-06, step 13bis)

Points the rules left open, decided in code and recorded here:
- A link session keeps its phase; the app exchanges the link again when it ends (rule 4). A lookup session moves
  from pre-arrival to stay by itself, having no link to exchange.
- A visitor session opened by a link before D-7 lasts 24 h at most and ends at D-7 00:00.
- Regenerating kills every session opened from the link, visitor ones included; since D28 (2026-11-10, rule 54) the
  stay's lookup sessions die with it.
- The poster's visitor `/me` no longer carries `opensAt` / `openingLine` (rule 3); the pre-arrival `/me` does.
- `stayToken` wins when a request sends both `stayToken` and `lodgingCode`.
- A token that no longer decrypts (key changed) is revoked and replaced, like a regeneration.
- The stay-link routes answer 409 for a non-active reservation, a lodging off the app or an unset app host, and
  404 for an unknown reservation. Reception may read and regenerate (it runs the SAS).
- `{{stayAppUrl}}` was first a core template variable; since 2026-11-09 (« cœur générique ») it is the plugin's own
  (`emailContext.js`), its gate-link fallback computed in the plugin, empty while the plugin is inactive; the
  operator writes the sentence in the template under `{{#if hasStayApp}}`. A guest with no
  e-mail address gets no link from the e-mails.
- The `sas.portal` slot: a contribution flagged `leadsStep: { title }` leads the step while its SAS data says
  `available`; the other contributions are passed to it as `gateStep`, so the keypad code shows once
  (`specs/plugins/plugins-phase-1-sdk.md`, slots table).
- The SAS line « Le lien vaut jusqu'au… » shows the end of the stay window (check-out + 2 h).

### Resolved (2026-11-09, « cœur générique »)

Adrien: the feature is a plugin — what GuestFlow does not have is built in the plugin; the core keeps only generic
extension points any plugin could use, with no guest-app name or wording, and the money and the reservation write
stay on the core's path (plugins phase 2 rule 2). Applied:
- the session / lookup / order limits live in the plugin (`rateLimiters.js`), no longer in the core's limiters;
- `coreModule('guestOrderCommit')` became `coreModule('midStayOrderCommit')`: the caller names its order (`source`,
  `ref`) and writes the history entry in its own words;
- `ctx.paymentBasket({ source, paid, labels })`: the ledger row of a basket to refund reads its owner's words, the
  core's neutral « Paiement en ligne à rembourser » otherwise; the provider origin is `basket`;
- a resource hold carries its `label` (« Commande client en attente de paiement »), hourly-resources showing
  « Créneau réservé, en attente » for a hold without one;
- `{{stayAppUrl}}` is the plugin's own e-mail variable (rule 9bis b); a plugin e-mail variable may name its e-mails
  (`in`).

### Resolved (2026-11-08, review of the boards v5)

Adrien validated the four remaining verdicts as drawn on the boards v5:
- **Stock** → rules 37bis-37quater as written: one stock for the estate, none on the bath, the site and the staff
  never blocked, « Stock bas » / « épuisé » pushed to the staff.
- **Delivered or picked up** → rules 41bis-41ter as written.
- **Studio built from GuestFlow** → rule 48 as written; the lot A `displayName` is removed server-side.
- **Tablet / desktop** → rule 51 as written: navigation rail and two-pane booklet and shop from 900 px, content
  capped at 1200 px from 1200 px.

### Resolved (2026-11-06, review of the boards v4)

Adrien's verdicts: phone app, studio, Réglages › Intégrations card, Commandes clients validated; the editors'
« Application clients » section to rework with a stock.
- **Tile** « Soliomap » → « Activités » (rule 15).
- **When and where the order is ready** → rules 41bis-41ter: one estate-wide setting delivered / to pick up with a
  free-text pickup place; the guest keeps « Dès que possible » or a later time; the summary states the time (the
  longest preparation of the order's staff items) and the place; activities such as the bath are not concerned.
- **Studio built from GuestFlow** → rule 48: lodgings, names, articles read live; « Synchroniser » for the
  Soliomap feed only.
- **Stock** → rules 37bis-37quater: count + « En rupture », edited in GuestFlow only, every sale counts on the day the
  article leaves (arrival day for lines booked ahead), the app alone stops selling at 0, the staff is pushed.
- Tablet / desktop: no verdict yet, asked again on the boards v5 (validated 2026-11-08, see above).

### Resolved (2026-11-06, review of the boards v3)

- **Q10 — How the guest opens the app** → option A: one link per stay, shown as the QR of the arrival SAS step in
  place of the gate QR and sent in the J-7 / J-1 e-mails; it proves the stay, no name is ever asked; the lodging
  poster opens the visitor mode only (rules 1-9bis, 33).
- **Q8 — Soliomap framing** → Soliomap allows `sejour.domainesolio.com` (solioMap PR #34, edge note homelab PR
  #40; Safari checked on an iPhone once deployed); the studio switch « Intégrer dans l'app » is turned on once that change is live (rule 15).

### Resolved (2026-11-05, review of the boards v1)

- **Q1 — Booklet content** → the user's own complete booklets of both lodgings, entered in a dedicated slice
  (plan, slice I); until then the booklet holds neutral placeholder pages.
- **Q2 — Guest host** → `sejour.domainesolio.com`.
- **Q3 — App name** → « Domaine Solio », subtitle « Mon séjour ».
- **Q9 — Sold at launch** → the breakfast, the nordic bath, and every option of the GuestFlow categories
  « Boissons » and « Alimentation ». Nothing else is flagged at launch.
- **Bath picker** → only bookable slots are listed, without the « bain déjà chaud » note (§6.4 `SlotGrid`).
- **Activity suggestion** → one dated Soliomap event on the home (rule 15bis).
- **Home photo** → the hero of domainesolio.com by default, per lodging in the studio (rule 11ter).

### Resolved (2026-11-04)

- **Identification** — *(superseded on 2026-11-06 by Q10: one link per stay)* lodging QR + current stay;
  fallback last name + reservation number.
- **Payment** — the guest chooses card (Qonto `complement` link) or end-of-stay bill (rules 33-36).
- **Hosting** — served by GuestFlow, plugin `guest-app`, `/public/v1/guest/**` with a per-stay session; the
  catalogue projections are those of the website-booking API on `inte/plugins` (rules 4, 24).
- **Gate** — the gate app already exists: the tile opens the stay's Sowel key link, no gate screen is built
  (rules 12-14). The gate link is served to stay sessions only, opened from the stay's own link (Q10, 2026-11-06), so a photo of
  the lodging poster never reaches it.
- **Soliomap** — existing app at `map.domainesolio.com` (address corrected 2026-11-05), opened from a tile (rule 15).
- **Booklet editing** — a dedicated web app (« Studio du livret », `/studio`, GuestFlow account) (rules
  47-50).
- **Staff notification** — admin push channel « Commandes clients » (rule 44).
- **Plugin-only** — the whole feature is a plugin; the « Vendu dans l'app » switch exists only while it is
  installed and active (rule 22).
- **Per-lodging free items and the bath planning** — prices, free units / minutes and included options are
  read per lodging from GuestFlow; hourly availability comes from the GuestFlow resource planning through
  the `hourly-resources` plugin (rules 25, 28-31).
- **Service hours** — staff-prepared items follow configurable service hours; outside them the guest orders
  for later by picking a delivery time (rules 39-43).
- **Per-lodging configuration** — what the app shows (modules, wifi and other lodging facts) and the booklet
  are configured per lodging; common content can be shared without being copied (rules 11bis-11quater,
  16-17, 48).
- **Visual identity (Q6)** — the guest app wears the Domaine Solio charter of the site and the gate app
  (Marcellus + Karla, sapin / ocre / paper, square buttons, night register); the studio and the admin page
  stay GuestFlow « Maison »; both share the semantic colours and formats (§6.0-§6.3).
- **Accepted as proposed** — PageActionBar exception for the guest app (§6); 30-min card link lifetime
  (rule 35).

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
