# Book a session on the website — paid online or with a gift voucher

| Field | Value |
|---|---|
| **Status** | Implemented (§3.G and §3.H implemented 2026-11-26; §3.I implemented 2026-11-26) — §3.L implemented 2026-12-15 |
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

### 3.A The page

1. **A WordPress block « Réserver une séance »** (`guestflow/session-booking`, shortcode `[guestflow_session_booking]`) shows every
   resource that can be booked outside a stay: `sellableExternally = 1` and banded (`priceType = 'per_hour'`, planning card on), with
   a sellable external rate. With one resource, it is shown selected and nothing is asked; with several, the visitor picks one first.
   With none, the block shows a short French line (« Aucune activité à réserver en ce moment. ») — never an empty form.
2. **One scrolling form, laid out like the lodging tunnel** (`specs/site/wp-booking-widget-redesign.md` rules 32-33): from 900 px of block
   width, two columns with the recap as a sticky aside holding the main button; below, one column and a sticky bottom bar (amount +
   button). Order of the sections: activity → gift voucher code → session (duration, people) → date → slot → « Ajouter à la séance »
   (folded extras, campaigns rule 64) → contact → terms.
3. **Duration before slots.** The visitor sets the duration first (the resource's minimum, then whole steps of its grid, up to the
   close); the slot list shows only the starts where the whole session fits, so changing the duration reloads the slots and drops a
   chosen start that no longer fits.
4. **People, for information.** A stepper « Personnes », 1 to the resource's `sessionMaxPeople` (new, rule 25); it does not change the
   price. *(Amended 2026-11-29 by [per-person-equipment.md](../resources/per-person-equipment.md) rules 5, 8, 9, 11: for a resource with an equipment per person the price follows the people — the stepper re-quotes, defaults to 2, and the equipment is folded into the session's price, never named. A resource with no equipment keeps this rule as written.)* *(Amended again 2026-11-29 by [per-person-equipment.md](../resources/per-person-equipment.md) §3.H, rules 27-30: the equipment is no longer folded — it is its own « Personne supplémentaire × N » line of the recap, rendered like an add-on, after the session; the slot buttons show the session's price alone; the payment link lists one item per line.)* It is stored on the booking and shown on the outside-booking fiche, the planning card tooltip and the notification. A booking made with a
   voucher is bounded the same way (the resource's `sessionMaxPeople`, 20 when none is set), and refused above it.
5. **Dates.** Month chips and a day grid bounded by the resource's booking horizon (campaigns rule 51, default 3 months); a day with
   no free start of the chosen duration is shown unavailable.
6. **Slots.** Each free start is a chip `HH:MM – HH:MM` with the amount the session would cost from it (rule 9). Taken starts are shown
   disabled with « Pris ».
   *Amended 2026-12-08:* the list also holds the starts chained to another use — the end of its reset, or one reset before it —
   as ordinary chips in time order, with no badge (`specs/resources/session-start-after-reset.md`).
7. **Contact.** First name, last name, e-mail, phone — all required — and the activity's terms checkbox (the `resource` terms,
   campaigns rule 37). Refusals are shown at their field and the first wrong field takes the focus; the server is the judge.
8. **Abuse.** The confirm call carries the proof of work and the rate limits of the lodging tunnel. The proof is judged by the one guard the SDK
   exposes (`sdk.proofGuard`, the lodging request's own): signed for the visitor's address, solved at the difficulty the address owes now, and
   spent once in one memory shared by `/booking-requests`, `/gift-vouchers/*` and `/sessions/confirm`. The booking-request budget (5 an hour)
   counts the confirmations that went through: every refusal of the visitor's — a field, a taken slot, the horizon, the terms, a proof
   refused — is answered 422, as in the lodging tunnel, and gives its hit back.

### 3.B Price — every hour at its own band

9. **Each slice of a session is billed at the band it starts in and at its rank** (`hourlyPricing.priceSessions`): a 19:00–21:00
   session with the evening switch at 20:00 owes the day first-hour rate for 19:00–20:00 and the evening following-hour rate for
   20:00–21:00. The slot chip, the recap and the bar show that amount, and the recap names each part with its band (« 20:00 – 21:00 ·
   soirée »). A chip carries « · dont soirée » when part of it is in the evening band.
10. **With a voucher**, the voucher settles what it covers at the band it was sold for (campaigns rules 25-26, unchanged): a « 1 h
    journée » voucher placed at 19:00 for 2 hours (evening switch at 20:00) leaves the 20:00–21:00 hour due at the evening following-hour rate;
    on a half-hour grid, placed at 19:30 for 1 hour it leaves the evening supplement due (campaigns rule 44). A voucher offers the starts of
    its own band only: a day voucher has no start at 20:00, the evening part is due when the session runs past the switch. The chip then shows « Inclus dans le bon » when nothing is due,
    else « + x € » with « · soirée » when the amount comes from the evening band.
11. **Every amount comes from the server** (`POST …/quote`); the page renders it. VAT lines as in the voucher recap.

### 3.C Settlement

12. **Without a voucher the session is paid online in full** before it exists: confirm holds the slot 15 minutes
    (`resourceBookingOffer.hold`), creates a Qonto link (`payments.saleLink`, 15 min) and sends the visitor to it. Only the bank's
    paid callback books the session (`bookOutside`, channel `site`, tender `card`). There is no « request without payment ».
13. **A paid callback after the hold lapsed** books the session if the slot is still free, else records the payment as owed back
    and tells the operator (same path as the voucher remainder, campaigns rule 29).
14. **With a voucher**, the tunnel is the voucher redemption of campaigns rules 24-32: nothing due → booked at once; something due →
    the same hold + link. The voucher's own contents (included options, extra time) show as « Inclus ». Redeeming does not depend on the
    activity being sold online on its own: the page still draws the code field when `GET /resources` is empty (with « Aucune activité à
    réserver en ce moment. » above it), and a known resource voucher brings its activity from the `use` answer — `resource` carries its
    `stepMinutes`, `maxMinutes` and `maxPeople`, the answer its `horizonUntil` and `termsVersionId`; the browser computes none of them.
15. **The voucher code field.** « Code bon cadeau · facultatif » + « Appliquer ». A known resource voucher shows its title, number,
    sender and recipient and a « Retirer » button; an unknown code says « Ce code n'est pas reconnu. Vérifiez les caractères au dos du
    bon (0 et O, 1 et I). »; a lodging voucher says it settles a stay and links to the lodging booking page with `#bon=<code>`. A
    resource voucher for another resource selects that resource, and one for a resource not on the list opens it from its own answer.
16. **The return page** (`?gf_session=<ref>`) polls the booking status and shows « Séance réservée », the date, the slot, the people
    and the paid recap — not a bare « Paiement reçu ». The remainder of a voucher returns to `?gf_use=paid&gf_ref=<ref>` and reads the same
    answer from `GET /public/v1/gift-vouchers/use/status/:ref` (the use's unguessable reference, the recap chosen, no name, no e-mail).
17. **Confirmation e-mail to the visitor** as the voucher one (campaigns rule 31): date, slot, people, recap, terms, address. *Amended 2026-11-30 (`specs/emails/outside-stay-email-log.md`):* its words are the stored template `session_booking_confirmation` (« Modèles › Bain et bons cadeaux », French and English), the plugin handing over only the facts; it is recorded in « Historique des emails » with a « Renvoyer », and a failure is told to the operator.

### 3.D One page for both, old links kept

18. **The voucher redemption moves into this page.** `/<base>/utiliser` (campaigns rule 9) now leads to the page holding
    `guestflow/session-booking`, the fragment `#bon=<code>` filling the code field. The block `guestflow/gift-voucher-use` stays
    registered as an alias that renders the same tunnel, so the page already published keeps working.
19. **The purchase page links to it**: below the purchase form, « Vous avez reçu un bon cadeau ? » + link « Réserver votre séance »,
    rendered by the plugin from the page found in rule 18 (no link when no page holds the block).
    *Amended 2026-12-14 by `specs/gift-vouchers/gift-voucher-night-at-the-domain.md` rule 9: shown only under a bath (`resource`) voucher, never under a lodging voucher.*
20. **The voucher card stands straight** on the purchase page (amends campaigns rule 62): no rotation, the entrance keeps its fade and
    rise, none under `prefers-reduced-motion`.
21. **Site navigation (Solio, deployment step, not code):** a header menu entry « Bain nordique » and a footer link to the page, next
    to « Bon cadeau ». The header and footer template parts are not versioned: back them up before editing (as on 2026-11-24).
    > **Sans test** — a deployment step on the production site's template parts, not code.

### 3.E Operator notifications

22. **One push channel « Bons cadeaux et séances en ligne »** (key `online-sales`), declared by both gift-vouchers and
    hourly-resources as a *shared* channel (rule 24): one toggle in « Notifications push », listed while either plugin is live.
23. **Sent on, and only on:**
    - a voucher paid by a customer — on the website or through a payment link the team sent — when the bank confirms it
      (`orderPaid`). A voucher the team issues itself (« Offert », « Nouveau bon » without payment) sends nothing;
    - a session booked from the website, with or without a voucher (`bookOutside` with channel `site` or `mon-bain`);
    - a paid session that could not be booked (rule 13): « Paiement à rembourser ».

    Each sends a push on the channel **and** an e-mail to `notificationRecipientEmail` when the operator typed one (never the sender's own
    address by default, unlike « Nouvelle demande »). The e-mail does not depend on the push toggle; « Activer les notifications par email »
    (`notificationsEnabled`) is the operator's master switch for these e-mails and is honoured. A notice is sent after the booking's transaction
    has committed, never from inside it (a rolled-back booking tells nobody). Texts are built from the voucher and the resource, never a literal
    activity name:
    - voucher: « Bon cadeau vendu · 70 € » / « <campaign title>, offert par <sender> à <recipient>. N° <number>, valable jusqu'au
      <date>. »
    - session: « Séance réservée en ligne · <resource name> », or « Réservation via bon cadeau · <resource name> » once a voucher pays all or part of it (2026-12-25) / « <day> · <start> – <end> · <first name> <initial>., <n> pers. ·
      <settlement> » where settlement is « 90 € payés », « bon n° 0042 » or « bon n° 0042 + 40 € payés ».
    - The push opens the outside-booking fiche (`/passages/<booking id>`) or the voucher (`/bons-cadeaux?bon=<voucher id>`); the e-mail
      carries the same link built on `publicUrl`.
24. **SDK: a shared push channel.** `ctx.pushChannel({ key, label, shared: true })` may be declared by several plugins when every
    declaration carries the same key and label and `shared: true`; the toggle is listed once while any declaring plugin is live. A
    non-shared key stays unique (unchanged).

### 3.F Data

25. **`resources.sessionMaxPeople`** (INTEGER, NULL — a column of the core `resources` table, added in `database.js` and `schema.sql` like
    `bookingHorizonMonths`): the most people in one session, set on the resource fiche in the « Vente hors séjour » section, under the external
    sale fields, for a resource shown on the planning and sold outside a stay. NULL → the stepper allows 1 to 20. To set to 8 for the bath in production.
26. **`resource_bookings.people`** (INTEGER, NULL): the people declared at booking. NULL for every existing row and for bookings made
    in GuestFlow (the operator may fill it on the fiche).
27. **`resource_bookings` channel `site`** is used for the bookings of rule 12; voucher bookings keep `mon-bain`.

### 3.G The recap before a slot, and a voucher that fills the form (amendment 2026-11-26)

Asked by Adrien on 2026-11-26 after the page went live: the visitor read a hold notice they cannot act on, a recap that said
nothing until a slot was chosen, and had to type again what the giver already gave.

28. **No hold notice.** The line « Le créneau vous est réservé 15 minutes pendant le paiement. » under the button is removed
    (`sbHold`). The 15-minute hold of rules 12 and 14 is unchanged; only its notice goes.
29. **« Choisissez un horaire ».** While no slot is chosen, the recap's date line — which said « Le récapitulatif apparaît dès
    qu'un créneau est choisi. » (`sbSummaryEmpty`) — says « Choisissez un horaire », in the muted text colour. It turns red (the
    connector's error colour) once the visitor presses the button (in-flow or sticky bar) without a slot, and back to muted when a
    slot is chosen or the activity, duration or voucher changes. The red is announced (`role="status"` region already in place).
30. **A voucher's contents at 0 €, at once.** As soon as a resource voucher is accepted, the recap lists, before any slot, every
    line of the voucher's `contents` from `POST /gift-vouchers/use` (the session with its band, included minutes and any extra time
    given; every option and every add-on of the voucher, with its quantity), each priced « 0 € » with « inclus dans le bon » under
    it in the success colour. Once a slot is chosen, the quote's `included` lines are drawn the same way (« 0 € » + « inclus dans
    le bon », replacing the bare « Inclus »); the supplement and the extras keep their amounts. The page builds no line of its own:
    a held option or add-on missing from `contents` or from `included` is a server defect, and a server test asserts that every
    option and add-on of a voucher appears in both, with its quantity.
31. **The form filled from the voucher.** The duration and the activity follow the voucher (unchanged). The contact's first name
    and last name are filled from the recipient's first and last names stored on the voucher (rule 32), only into empty fields,
    never over what the visitor typed. Never the e-mail or the phone: the voucher holds the giver's e-mail, not the recipient's.
    The voucher holds no party size: « Personnes » is not filled. *(Superseded 2026-11-29 by [per-person-equipment.md](../resources/per-person-equipment.md) rules 12-17 for a resource with an equipment per person: the voucher is sold for a number of people, « Personnes » is filled with it and locked.)* « Retirer » the voucher clears a filled name only if the visitor
    left it untouched. A voucher issued before rule 32 (no last name) fills nothing.
32. **The recipient in two fields.** Where a voucher is ordered — the site's purchase block (`guestflow/gift-voucher`, every
    campaign kind) and « Nouveau bon » in GuestFlow — « Pour » becomes « Prénom » and « Nom » of the recipient, **both required**,
    40 characters each, refused by the server when empty (`RECIPIENT_FIRST_NAME_REQUIRED`, `RECIPIENT_LAST_NAME_REQUIRED`, with
    their `field`). They are stored separately on the order (`recipientFirstName`, `recipientLastName`). **The recipient's first
    name alone** is printed on the voucher PDF, in the e-mails and in the tunnel (« Pour Marie »); GuestFlow's voucher list and
    detail show « Prénom Nom », and the list search covers both. Amends `specs/gift-vouchers/gift-voucher-campaigns.md` rules 18 and 41. The public order path still accepts the legacy single `recipientName` (taken as the first name, last name empty, optional as before) from connectors before 1.24.0, so the release stays a minor under CLAUDE.md §5.6; « Nouveau bon » and any request carrying the new fields get the two-required rule. The operator's list search also matches the full « Prénom Nom ».
33. **Data.** `gift_voucher_orders` gains `recipientFirstName` and `recipientLastName` (TEXT NOT NULL DEFAULT ''), added by a
    gift-vouchers plugin migration. Existing rows: `recipientFirstName` takes the old `recipientName`, `recipientLastName` stays
    empty — nothing lost, the printed name unchanged. `recipientName` stays readable as that first name for every reader that
    prints it (PDF, mails, notices), so no reader changes meaning. No voucher had been sold in production on 2026-11-26.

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
37. **The site reads the voucher fold's figures.** Each entry of `GET /resources` `addOns` carries `unitLabel`, `linear` and
    `prices: [{ qty, cents }]` computed by the **same function** as a campaign's add-ons (`extrasPricing.addOn`, moved to the core
    `utils/addOnPricing.js` and used by both plugins), for 1 … `min(max, 10)`; an article the engine cannot price for one unit is left
    out, as before. The block passes the fold a session limit text: « N au maximum par séance » (new string `sbAddMax`), never « par
    bon ». The fold itself (`GF.voucherExtrasFold`, campaigns rule 64) is unchanged. A session booked with a voucher keeps its
    campaign's add-ons (rule 14, unchanged).

### 3.I The code field never takes the focus on its own (amendment 2026-11-26)

Adrien, 2026-11-26: on Safari (iPhone and Mac), opening the bath page puts the cursor in « Code bon cadeau » — on the phone the
keyboard can come up before the guest has chosen anything. No script of the page calls `focus()` at load (traced in Safari: the
block rebuilt with a trap on `HTMLElement.prototype.focus`, `load` / `pageshow` / `DOMContentLoaded` replayed — nothing); the focus
lands about 0.5 s after `load` on the real origin only, never on a local copy nor in Playwright's WebKit, so it is Safari's own
AutoFill heuristics (the field looks like a one-time code). The field stays where it is, at the top of the form, open: it is what
lets a voucher fill the form (§3.G).

38. **A focus the guest did not ask for is given back.** For 3 s after the block is built, a `focus` on the code field that no guest
    gesture preceded is undone with `blur()`. A gesture is a `pointerdown` or `touchstart` on the field or its « Appliquer »
    button, or a `keydown` anywhere in the document (capture phase), since the block was built — so a tap or click in the field,
    or Tab from the previous element, focuses it as before, while a touch elsewhere (scrolling the page) does not disarm the guard.
    After those 3 s the field is left alone. The page's own `focus()` after « Appliquer » on an empty or malformed code (rule 15)
    follows a press on the button and is unaffected. A malformed code read from `#bon=` (§3.G) shows its message without taking
    the focus. No visible
    change otherwise; nothing on desktop browsers that do not steal the focus.

### 3.J The three tunnels stay usable and speak the page's language (amendment 2026-11-28, defect loop round 1)

39. **« Les conditions ont changé » is not a dead end.** A `TERMS_OUTDATED` refusal of `POST /sessions/confirm`, `POST /gift-vouchers/use/confirm` and
    `POST /gift-vouchers/orders` carries the version in force: `details: [{ field: 'terms', currentVersionId, currentVersion }]` (additive on
    `/public/v1`, not an X change). The blocks (`session-booking`, `gift-voucher`) adopt `currentVersionId`, untick the box, move the terms link to
    `currentVersion` and keep the server's sentence, so the second confirmation carries the new id. Before this rule the id loaded with the page
    (the offer is cached 60 s by the proxy) was re-sent forever and the visitor could only reload. `TERMS_NOT_ACCEPTED` and `TERMS_UNPUBLISHED`
    name the field only. Connector 1.27.1, hourly-resources 1.13.1, gift-vouchers 1.10.2.
40. **Touch targets of the session tunnel.** « Retirer » on an accepted voucher and the duration and people steppers are 44 px at every width
    (`min-height: 44px` on `.gf-sb-msg .gf-btn`; `.gf-block .gf-sb .gf-step-btn, .gf-block .gf-gv .gf-step-btn` back to 44 px on small screens, where the shared booking rule
    gave 40 — the gift-voucher purchase block draws the same `voucher-parts.js` steppers, so it is covered too).
    > **Sans test** — styling only: no browser layout runs in the suite; the stylesheet was loaded in Chromium on a `.gf-sb` and a `.gf-gv` stepper and both measure 44 x 44 at 360 / 390 / 900 / 1280 px.
41. **The public answers follow `lang`.** The connector states the page's language on every call (`lang`, site-english-version rule 56), and
    `/public/v1/sessions/*` and `/public/v1/gift-vouchers/**` say their **answer** in it. Owner decision, Adrien, 2026-11-28: the refusals of the
    sessions and of « Mon bain » and of the sale, the band words of a recap (« journée / soirée » → « day / evening »), the period labels and
    period hints of an offer, the labels of a session's contents and the supplement labels (« Supplément soirée », « Heure offerte », « Boisson offerte », « Temps
    supplémentaire ») are English when `lang=en`, as are the priced lines of `/offer/price` (« <name> · journée · week-end » → « <name> · day · weekend », the
    « Jour / Soir · HH:MM–HH:MM · 1 h × … » detail segments of a price or of a `/use/quote` recap → « Day / Evening · … ») and the `ADDON_NOT_OFFERED` refusal. The services keep writing French — the recap stored with an order and the back-office stay French; *since 2026-11-30 the mails follow the language stated at the confirmation, stored on the order* (`resource_session_orders.language`, `gift_voucher_uses.language`) — and the controllers localise the answer (`hourly-resources/publicTextsEn.js`, `gift-vouchers/publicTextsEn.js`): an exact
    French sentence → its English, a pattern for the sentences that carry a figure, a date or a name, then a generic sentence per code, and a
    sentence the table does not know is left as written, never invented. An absent or unknown `lang` is French. The week hints name public
    holidays (rule 6 of the week-weekend spec). The operator's own texts (campaign titles, option and resource names) are not translated.
    This replaces « French messages » in §4.4.
    - *Amended 2026-11-28 (Adrien, loop R2, RR2-10 and RR2-16):* (a) an option, an add-on or a campaign title (`kind` option / addOn / amount, or an `option:<id>` `articleRef`) is **never** run through the sentence table: « Plateau en soirée »
      stays as written even though it looks like « … en soirée »; only the service-written session lines (session detail, supplements, band words) are said in English; a session line carries `resource:<id>` and does go through it, but its leading resource name is held out of the table, so a resource named « X en soirée » is never rewritten; an extra-time line also carries `resource:<id>` but starts with no resource name (« Temps supplémentaire · 1 h »), so it goes through the table whole and reads « Extra time · 1 h », catalogue or not. (b) The **names** of the bath, of the
      options and of the add-ons follow the translation catalogue (`translationResolver.forLang('en')`, `resource:<id>` / `option:<id>`) on the English session page, in « Mon bain » and in the English voucher purchase answers (`/offer` campaigns, `contents`, `contentsByPeriod`, `addOns`, and the lines of `/offer/price`): the English of the catalogue when it
      exists, the French otherwise; campaign titles stay as written, `unitLabel` is untouched (the connector compares it), and the stored recap, the mails and the back-office stay French. The services tag their
      lines with `articleRef` (and the status with `resourceId`) so the controllers can resolve them. Tests: `gift-voucher-english-names.unit.test.js`, `public-session-english-names.unit.test.js`.
    - *Accepted gaps (loop round 3, RL3-19):* the English-page edge cases left open here (gift-voucher back stays French, add-on refusals) are recorded in `specs/site/site-english-version.md`, « Out of scope » → « Accepted gaps ».
42. **Accepted: the contact fields are trimmed and bounded, not cleaned like the lodging form** (Adrien, 2026-11-28 reading of the audit). The
    session and « Mon bain » confirmations judge first name, last name, e-mail and phone like the lodging tunnel's required checks, but only
    `trim()` and bound them (80 characters; `PHONE` accepts `\s`); they do not strip control or format characters (Cf) as the website-booking
    plugin's `cleanFreeText` does (D13). The cleaner lives in `website-booking`, which `hourly-resources` and `gift-vouchers` cannot import (they go
    through the SDK only). A crafted request can therefore put a CR/LF or a bidi mark in a name or phone; the cost is cosmetic (history line, mails),
    no money moves. Extending D13 would take a new SDK entry; it is Adrien's call if it is ever wanted.
    > **Sans test** — an accepted limit, not a behaviour: nothing to assert.

### 3.K Bath sessions judged by their own price, and payment books what was confirmed (amendment 2026-11-28, defect loop round 1)

43. **A session is judged by what it costs, never against a week reference** (2026-11-28, loop r1 C8). The site's slot list, quote and
    confirmation quote a session with `coveredPeriod: null`: it covers its own placed price, owes no supplement, and is refused only
    when the slice it is placed on is itself in an unsold band. The dateless check of a length (`sessionOf`) ignores
    `SESSION_BAND_NOT_SOLD` and `SESSION_OUT_OF_BAND` as it ignores `SESSION_AFTER_CLOSE`: a band sold in one period only (a weekend-only
    day or evening) and a day band shorter than the session stay bookable, each listed start quotes the figure the planning booking
    prices. « Mon bain » vouchers are unchanged (they always pass their own period). Accepted, voucher branch: when the operator sets the
    voucher's own band and period to 0 after the sale, its slots are refused until the grid is restored.
44. **The slot list asks the engine once per distinct figure** (2026-11-28, loop r1 R8): `slots()` shares one memo across its quotes, as
    « Mon bain » does; 62 days of 30-minute starts cost a few hundred engine quotes, each start equal to the quote of that start alone.
45. **Payment books what was confirmed** (2026-11-28, loop r1 M1). At the bank's word, the add-ons stored on the order are judged on shape
    and quantity only, not against the suggested list as it stands (removed, reordered, archived: booked); the offered hour of a voucher
    use and the session itself are judged by what is booked and by the past, not by the heating (`atPayment` / `judgeHeat: false`),
    which the passing minutes have moved. A line switched to « not sellable outside a stay » after the confirmation is booked too: the
    payment's lines carry `confirmed: true`, which the standalone sale honours for that check only (a new confirmation is still refused).
    The gift-voucher use follows the same rule for the add-ons of its campaign (judged on shape at payment). Still refused, money owed
    back: a slot another booking took and a changed price. Tests: `hourly-resources/tests/public-session-add-ons-paid.unit.test.js` (4),
    `gift-vouchers/tests/gift-voucher-paid-add-ons.unit.test.js` (2) and `tests/suggested-articles-row-reasons.unit.test.js` (4, rule 36 reasons of the rows).

### 3.L The session's options grouped by category, like the lodging's (amendment 2026-12-15)

Owner request of 2026-12-15: on the « Bain nordique » page, replace the single fold « Ajouter à la séance » by the lodging
presentation, the options grouped under « Boissons », « Restauration »… Measured before: the 11 options of the bath (rule 34 list)
sit flat in one fold closed by default (`GF.voucherExtrasFold`); 10 of them carry a catalogue category (7 « Boissons », 3
« Restauration »), which `GET /sessions/resources` does not send; the lodging tunnel shows its ungrouped options, then one
collapsible section per category (`specs/options/option-categories.md` rules 15-16). Owner choices (mock-up
[`docs/specs/2026-12-15-session-add-ons-by-category.html`](../../docs/specs/2026-12-15-session-add-ons-by-category.html)): the
operator's order, the session page in both modes, **no section title** (the category headers say it), the server's price line.

46. **Grouped by the server, in the operator's order.** Each entry of `addOns` — `GET /sessions/resources` and the voucher's `addOns`
    when a code is accepted (`POST /gift-vouchers/use`) — carries `category` (trimmed, `''` when none) and `alwaysVisible`
    (boolean), read from the catalogue; a resource article (`resource:<id>`) has `''` and `false`. Beside `addOns` the payload
    carries `addOnGroups: [{ category, articleRefs }]`, ready to draw: the group of `''` first (omitted when empty), then one group
    per category, **placed where its first article sits in the list** (the ↑ ↓ order of « Options proposées » for a resource, the
    campaign's order for a voucher), each listing its articles in that same order. The page groups, sorts and counts nothing (§6.0).
47. **Drawn like the lodging's options, without a title.** The single fold is replaced by an open block with **no heading**: the
    ungrouped options as `.gf-line` rows, always visible, then each category as `.gf-group` — header with the label, a soft count
    of the **picked** options, a chevron; **collapsed by default**; « Voir les N options » / « Voir les N autres » / « Réduire »
    (and the singular forms, option-categories rule 10), the lodging's strings. The foot « Prix TTC, ajoutés au montant de la
    séance. » stays under the block. No add-ons offered → no block, as before.
48. **A picked line is never hidden.** Taking a line from 0 to 1 moves it above the fold at once (node moved, focus restored, as
    option-categories rule 16); `alwaysVisible` pins it too without counting it. Folding a category never hides a charge.
49. **The figures stay the server's.** Each row keeps the quantity stepper (44 px) and, under the name, the server's figure: « 7,50 €
    l’unité », then « 2 × 7,50 € = 15 € » (or « n : total » for a non-linear table), and « N au maximum par séance » at the limit
    (rule 37) — the same text as the fold's lines. The page multiplies nothing.
50. **Everything else unchanged.** The recap (`gf-summary`) stays a flat list of the chosen lines; the quote, confirm and payment
    calls send the same `addOns`; the list is still chosen on « Options proposées » (rule 34), the category in the catalogue. The
    gift-voucher purchase page keeps its « Ajouter au bon » fold (`GF.voucherExtrasFold`, campaigns rule 64), unchanged.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin | `server/src/plugins/hourly-resources/publicSessionService.js` | C | Rules 1-13, 16-17: resources on offer, slots, quote, confirm (hold + sale link), paid callback (`bookOutside` channel `site`), status for the return page, notifications |
| plugin | `server/src/plugins/hourly-resources/publicSessionController.js` / `server/src/plugins/hourly-resources/publicTextsEn.js`, `server/src/plugins/gift-vouchers/controllers/publicUseController.js` / `server/src/plugins/gift-vouchers/controllers/publicOrdersController.js` / `server/src/plugins/gift-vouchers/publicTextsEn.js` | T/C | §3.J rules 39, 41: the refusal names the current terms version; the answer is localised by the request's `lang` |
| plugin | `server/src/plugins/hourly-resources/publicSessionController.js` | C | Parses and guards `/public/v1/sessions/*`, the proof of work, refusals answered 422 |
| plugin | `server/src/plugins/hourly-resources/publicSessionRoutes.js` | C | Mounts `/public/v1/sessions/*` behind the public guard; the confirmation has the booking-request limiter, the status read the payment-status limiter |
| plugin | `server/src/plugins/hourly-resources/sessionOrdersModel.js` / `server/src/plugins/hourly-resources/sessionNotices.js` / ~~`server/src/plugins/hourly-resources/sessionMail.js`~~ / ~~`server/src/plugins/hourly-resources/sessionProof.js`~~ | C | The orders awaiting payment (`resource_session_orders`), the operator's push/e-mail texts, the visitor's confirmation mail, the proof-of-work check |
| plugin | `server/src/plugins/hourly-resources/routes.js` / `server/src/plugins/hourly-resources/controller.js` / `server/src/plugins/hourly-resources/bookingsModel.js` | T | `PATCH /api/resource-bookings/:id/people` (rule 26), moving no price |
| plugin | `server/src/plugins/hourly-resources/index.js` | T | `ctx.paymentBasket({ source: 'outsideSession' })`, shared push channel `online-sales`, lapse job |
| plugin | `server/src/plugins/hourly-resources/outsideOffer.js` | T | `bookOutside` stores `people`; history line names the channel |
| plugin | `server/src/plugins/hourly-resources/ficheModel.js` | T | `people` on the fiche payload (the planning tooltip reads the booking rows, which carry it) |
| utils | `server/src/domains/settings/utils/proofOfWorkGuard.js` / `server/src/domains/settings/models/proofOfWorkStore.js` | C | The one proof-of-work judgment and its memory (spent challenges, request log), shared by every public form; `sdk.proofGuard` (SDK 2.35.0) |
| plugin | `server/src/plugins/hourly-resources/outsideOffer.js` | T | `limits({ resourceId })`; `bookOutside` returns `announce()` when called inside a transaction (SDK 2.35.0) |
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
| plugin migrations | `server/src/plugins/hourly-resources/migrations.js` | T | `resource_bookings.people` (rule 26), `resource_session_orders` |
| utils | `server/src/domains/payments/utils/addOnPricing.js` | C | §3.H rule 37: `createAddOnPricing({ engine, priceTypeOf })` → `addOn(articleRef, maxQty)` / `priced(list)` → `unitLabel`, `linear`, `prices`, moved from `server/src/plugins/gift-vouchers/extrasPricing.js` (which keeps `extraTime` and builds on it); `priceTypeOf` defaults to the catalogue's own row. Exposed to plugins as the core module `addOnPricing` (SDK 2.36.0) |
| plugin | `server/src/plugins/hourly-resources/publicSessionService.js` | T | §3.H rule 37: `addOnsOffered` builds each entry through `addOnPricing` |
| plugin | `server/src/plugins/hourly-resources/index.js` / `server/src/plugins/hourly-resources/sessionQuote.js` | T | §3.H rule 35: `shownOnSite(id)` on the `resource` suggestion context = `isOfferedOnline(resource)`, the one test `publicSessionService` also applies (rule 1) |
| sdk | `server/src/plugins/sdk/createContext.js` / `server/src/plugins/sdk/index.js` / `server/src/plugins/sdk/version.js` / `server/src/plugins/sdk/coreModules.json` / `server/src/plugins/sdk/coreModuleHistory.json` | T | §3.H rule 35: `suggestionContexts` accepts the optional `shownOnSite` (a function, or refused); the `addOnPricing` core module; SDK 2.36.0 (manifests of `hourly-resources` 1.12.0 and `gift-vouchers` 1.9.0 ask `^2.36.0`) |
| utils | `server/src/domains/emails/utils/suggestedArticles.js` | T | §3.H rules 35-36: `kinds()` contexts carry `shownOn`; `catalogue({ customerContext, q, all })` lists refused articles with `sellable: false` and `reason`; `save` refuses `ARTICLE_NEEDS_STAY` for an external-customer kind |
| controller | `server/src/domains/emails/controllers/suggestedArticlesController.js` | T | §3.H: `context` and `all` on the catalogue read; the new refusal |
| utils | `server/src/domains/payments/utils/addOnPricing.js` | T | §3.L rule 46: `priced()` entries also carry `category` and `alwaysVisible` from the catalogue row; new `groupsOf(entries)` → `addOnGroups` in the list's order (a category placed at its first article) |
| plugin | `server/src/plugins/hourly-resources/publicSessionService.js` / `server/src/plugins/gift-vouchers/useService.js` | T | §3.L rule 46: `resources()` and the voucher opening answer `addOnGroups` beside `addOns` |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| page | `client/src/pages/options/ResourceEditorPanel.jsx` / `client/src/pages/options/resourceForm.js` | T | « Personnes par séance au plus » (`sessionMaxPeople`) under the external-sale fields, for a resource shown on the planning and sold outside a stay |
| page | `client/src/pages/OptionsResourcesPage.jsx` | T | §3.H rule 34: tab label « Options proposées » (value `suggested` kept, so old links still open it) |
| page | `client/src/pages/settings/SettingsSuggestedArticlesSection.jsx` | T | §3.H rules 34-36: intro, `StatusBadge` per context from `shownOn`, unit price per row, the warning row and the refused save, the picker below |
| component | `client/src/components/ArticleChecklistPicker.jsx` | C | §3.H rule 36: generic search + grouped checklist that stays open, greyed rows with their reason, a limit; consumes the server's catalogue (`StatusBadge`, existing fields) — generic because the campaign add-ons and any future list can use it |
| constants | `client/src/constants/settingsKeywords.js` (`SETTINGS_KEYWORDS`) | T | « Options proposées », « Proposés à l’arrivée » and « Ajouter à la séance » find Options et ressources |
| plugin page | `client/src/plugins/hourly-resources/OutsideBookingPage.jsx` (« Passage ») | T | Shows `people` in the session block and corrects it in place |
| plugin page | `client/src/plugins/hourly-resources/ResourcePlanningPage.jsx` | T | The booking tooltip names the people |
| plugin page | `client/src/plugins/gift-vouchers/NewVoucherPage.jsx`, `client/src/plugins/gift-vouchers/giftVoucherTexts.js` | T | « Pour » becomes « Prénom » and « Nom », required, each refusal on its field (rule 32) |
| plugin page | `client/src/plugins/gift-vouchers/GiftVouchersPage.jsx`, `client/src/plugins/gift-vouchers/GiftVoucherDetail.jsx` | T | Show the server's `recipientLabel` |

Reused: `ExternalSaleFields`, existing fiche components. No new generic component.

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

### 4.4 API contract (public, `/public/v1/sessions`)

All POST except where noted; refusals `{ code, message }`, the message French by default and English when the request states `lang=en` (rule 41). A `TERMS_OUTDATED` refusal names the version in force in `details` (rule 39).

- `GET /resources` → `[{ id, name, blurb, fromCents, minMinutes, stepMinutes, maxMinutes, maxPeople, includedPeople?, extraPersonCents?, horizonUntil, termsVersionId, addOns: [{ articleRef, label, maxQty, unitLabel, linear, prices: [{ qty, cents }] }] }]`
- `POST /slots { resourceId, from, to, minutes }` → `{ horizonUntil, days: [{ date, slots: [{ start, end, dueCents, evening } | { start, end, taken: true }] }] }` (≤ 62 days; only the days with a free start)
- `POST /quote { resourceId, start: 'YYYY-MM-DDTHH:MM', minutes, addOns: [{ articleRef, qty }] }` → `{ date, start, end, parts: [{ label, band, cents }], extras[], dueCents, vat[] }`
- `POST /confirm { resourceId, start, minutes, addOns, people, firstName, lastName, email, phone, termsVersionId, returnPath }` + proof → `{ payUrl, heldUntil, dueCents }`
- `GET /gift-vouchers/use/status/:ref` → the same shape for the remainder of a voucher (`recap` = the chosen recap: included, supplement, extras, dueCents, vat); `use` answers `resource: { id, name, band, minutes, stepMinutes, maxMinutes, maxPeople }`
- `GET /status/:ref` → `{ state: 'held' | 'booked' | 'lapsed' | 'refundOwed', resourceName, date, start, end, people, recap }` (`ref` is the 32-hex token of the order, also the sale link's `ref`)
- `PATCH /api/resource-bookings/:id/people { people }` (admin) → `{ ok, people }`
- Gift-voucher `use/*` endpoints: `slots` gains `dueCents` and `evening` per slot, `confirm` gains `people`, `firstName`, `lastName`
  (`name` kept for older connectors).
- §3.G: `POST /gift-vouchers/use` also answers `recipientFirstName` and `recipientLastName` (`recipientName` stays the first name);
  `POST /gift-vouchers/orders` and `POST /api/gift-vouchers` take `recipientFirstName` and `recipientLastName` in place of `recipientName`, both required (the public orders endpoint still accepts the legacy `recipientName` alone, as the first name, from connectors ≤ 1.23.0)
  (`RECIPIENT_FIRST_NAME_REQUIRED`, `RECIPIENT_LAST_NAME_REQUIRED`, with `field` in the public `details` and in the admin body); the admin list items and the detail carry
  both names and `recipientLabel`.

Refusal codes: `RESOURCE_UNAVAILABLE`, `SLOT_TAKEN`, `BEYOND_HORIZON`, `SESSION_*` (from `quoteSession`), `PEOPLE_INVALID`,
`EMAIL_INVALID`, `PHONE_INVALID`, `NAME_REQUIRED`, `TERMS_*`, `PROOF_INVALID`, `RATE_LIMITED`; voucher orders: `RECIPIENT_FIRST_NAME_REQUIRED`, `RECIPIENT_LAST_NAME_REQUIRED`.

## 5. Data model

- `resources.sessionMaxPeople INTEGER NULL` — core `database.js` migration and `schema.sql`, NULL for every existing row.
- `resource_bookings.people INTEGER NULL` — plugin migration, NULL for every existing row.
- `resource_session_orders` — plugin migration, starts empty: the sessions ordered on the website and their 15 minutes (`held` / `booked` / `lapsed` / `refund_owed`), keyed by an unguessable `ref`.
- `gift_voucher_uses.people INTEGER NULL`, `.ref TEXT` (unique, random) and `.recap TEXT` — plugin migrations, NULL for every existing use.
- `gift_voucher_orders.recipientFirstName`, `.recipientLastName` TEXT NOT NULL DEFAULT '' — plugin migration `gift_voucher_recipient_names_v4` (rule 33): each existing order takes its `recipientName` as first name, last name empty.
- Payment basket source `outsideSession` (sale link `ref` = the order's `ref`; the slot hold is `site-session:<ref>`).
- No data rewritten except the first-name copy of rule 33. CHANGELOG `Migration` fragments for the columns and the table.

## 6. UI / UX

See the mock-up. Mobile: one column, the bar sticky at the bottom with the amount and the button (« Choisir un créneau », « Payer
x € », « Confirmer la séance »), 44 px targets, 16 px inputs, no horizontal scroll at 360 px. Desktop (≥ 900 px of block): recap aside
sticky, in-flow button hidden. Texts French, short, impersonal.

## 7. Test plan

**Implemented 2026-11-25** — server: the 4 suites below plus `resource-session-max-people.unit.test.js`; client: 7 new files
(`wordpress-session-booking{,.voucher,.return,.site}.test.js`, `resourceForm.session-max-people.test.js`, `OutsideBookingPage.people.test.jsx`,
`ResourcePlanningPage.people.test.jsx`); the two suites of the former use block were replaced by the first four.

**Server unit tests** (one file per subject):
- §3.J (rules 39, 41): `hourly-resources/tests/public-session-terms-outdated.unit.test.js` and `public-session-english.unit.test.js`; `gift-vouchers/tests/gift-voucher-terms-outdated.unit.test.js` and `gift-voucher-english-answers.unit.test.js`; client `wordpress-session-booking.terms-outdated.test.js`, `wordpress-gift-voucher.terms-outdated.test.js`; `server/src/tests/wordpress-connector/wordpress-plugin-english-coverage.unit.test.js`.
- §3.L (rule 46): `tests/add-on-groups.unit.test.js` (3: `groupsOf` order, empty group omitted, `priced` category and `alwaysVisible`), `hourly-resources/tests/public-session-add-on-groups.unit.test.js` (2: `resources()` groups in the operator's order) and `gift-vouchers/tests/gift-voucher-use-add-on-groups.unit.test.js` (1: the voucher opening); client (rules 47-50): `wordpress-session-booking.add-on-categories.test.js` (7: no heading, collapsed groups and toggles, pinned and counted lines with the focus kept, `alwaysVisible`, the server's figure under each name, older server without groups, the quote's `addOns` unchanged) — `wordpress-session-booking.add-ons.test.js` and `wordpress-session-booking.test.js` follow the lines replacing the fold.
- `hourly-resources/tests/public-session-booking.unit.test.js`: offerable resources; slots respect duration, horizon, holds; quote
  across the evening switch (19:00–21:00 = day first + evening following; 20:00–22:00 = evening first + evening following); confirm
  holds and links; paid books with channel `site`, `people`, card tender; paid after lapse → booked or refund owed; refusals.
- `gift-vouchers/tests/voucher-across-evening.unit.test.js`: a « 1 h journée » voucher at 19:00 for 2 h (switch at 20:00) leaves the evening
  following hour due; at 19:30 for 1 h on a half-hour grid leaves the evening supplement; a day voucher has no start at 20:00.
- `gift-vouchers/tests/voucher-use-return.unit.test.js`, `voucher-proof-guard.unit.test.js`: the opening answer's limits, the party bound,
  the return page of a remainder by reference, announcements after commit; one challenge spent once across the forms, `tooEasy`.
- `tests/operator-notifications-online-sales.unit.test.js`: push on `online-sales` + e-mail for a paid voucher, none for an issued
  one, one for each site booking, texts without a literal activity.
- `tests/shared-push-channel.unit.test.js`: shared declaration listed once; mismatched label refused; non-shared still unique.

**§3.G, implemented 2026-11-26** — server: `gift-vouchers/tests/gift-voucher-recipient-names.unit.test.js` (6: both names required with their field, 40 characters,
trimming, storage with `recipientName` = first name, `open` payload, the backfill migration and its idempotence, « Nouveau bon » refusals, list search and detail) and
`gift-voucher-use-contents-complete.unit.test.js` (2: every option and add-on held, with its quantity, in `contents` and in the quote's `included`); the
existing voucher suites were moved to the two-field body. Client: `wordpress-session-booking.voucher-prefill.test.js` (10: no hold notice, « Choisissez un horaire »
muted / red / muted again, the voucher's lines at 0 € before and after a slot, the prefill rules), `wordpress-gift-voucher.recipient-names.test.js` (4),
`NewVoucherPage.recipient-names.test.jsx` (3).

**§3.H** — server: `tests/suggested-articles-site-list.unit.test.js` (`shownOn` true only for a resource on offer and false for `property`; `catalogue all` lists a per-person
article greyed with the rule-65 sentence; `save` refuses `ARTICLE_NEEDS_STAY` on a `resource` list and accepts it on a `property` list), `tests/add-on-pricing.unit.test.js`
(`unitLabel`, `linear`, `prices`, a step the engine refuses ends the table) and `hourly-resources/tests/public-session-add-ons.unit.test.js` (`GET /resources` addOns = the
list, in its order, with the shared function's fields; an edit of the list changes the site's offer). Client: `ArticleChecklistPicker.test.jsx` (stays open, several ticks,
greyed row not tickable with its reason, 13th tick refused), `SettingsSuggestedArticlesSection.site-list.test.jsx` (badges, prices, warning row, save refused),
`wordpress-session-booking.add-ons.test.js` (« au maximum par séance », the voucher's own limit unchanged). Manual: tick 3 articles on « Options proposées », save, see them
on the session block in that order; reorder; a per-person article greyed; phone 390 px.

**§3.H as built, 2026-11-26** — server: `suggested-articles-site-list.unit.test.js` (8), `add-on-pricing.unit.test.js` (4), `hourly-resources/tests/public-session-add-ons.unit.test.js` (4); `suggested-articles.unit.test.js` kept
(its resource lists now hold sellable articles, its settings payload carries `shownOn`, `unitCents` and `reason`). Client: `ArticleChecklistPicker.test.jsx` (4), `SettingsSuggestedArticlesSection.site-list.test.jsx` (4),
`wordpress-session-booking.add-ons.test.js` (2); `SettingsSuggestedArticlesSection.test.jsx` kept in step with the new rows and picker.
**§3.H, loop rounds 1-2 (2026-11-28)** — server: `hourly-resources/tests/public-session-add-ons-paid.unit.test.js` (4: the add-ons of a paid order judged on shape only) and `tests/suggested-articles-row-reasons.unit.test.js` (4: an archived article says it is not offered with no suffix, an article the engine refuses carries its reason and the suffix, a deleted one is « Article supprimé »). `ARTICLE_UNKNOWN` answers `{ error: 'L’article n’existe plus dans le catalogue. Retirer pour enregistrer.', code, articleRef }`, like `ARTICLE_NEEDS_STAY`.

**§3.I (rule 38)** — client: `wordpress-session-booking.focus-guard.test.js` (6 tests): a focus with no gesture in the first 3 s is undone; a focus after a `pointerdown` on the field / a `keydown` stays; a focus after a touch elsewhere is undone; a focus after 3 s stays; the empty-code `focus()` after « Appliquer » stays. Manual: Safari on iPhone and Mac, open `/bain-nordique/` → no cursor in the field; tap it → keyboard; Tab to it → focused.

**§3.H deviations, written down:**
- The shared function is the factory `createAddOnPricing({ engine, priceTypeOf })` of the core module `addOnPricing` (SDK 2.36.0), not two bare functions: the engine is the caller's (the standalone sale quote). `priceTypeOf` defaults to the catalogue's own row of the reference; gift-vouchers passes its catalogue view's.
- `maxQty` of a site add-on stays the length of its price table (as before the move), bounded by `min(entry.max, 10)`.
- The settings payload (`GET /api/settings/suggested-articles`) gives each listed article `unitCents`, `unitLabel` (what a unit is counted in, from `addOnPricing.unitLabelOf`: the page words nothing) and `reason` (null when it sells; « Prix introuvable : l’article n’est pas proposé. » when the engine cannot price it now, which `resolve` drops silently), so the page draws the warning row and the price without a second read; the page computes nothing.
- `ARTICLE_NEEDS_STAY` answers `{ error, code, articleRef }`, the error being the rule-65 sentence (or « Pas marqué « vendable hors séjour » dans le catalogue. ») followed by « Retirer pour enregistrer. ».
- The page does not disable « Enregistrer » for a list holding a refused article: the server is the judge, its sentence is drawn on that card and by the toast, the other lists still save.
- « Ajouter des articles » stays enabled at 12 (to untick); « 12 articles au plus. » appears when a 13th tick is attempted. A card for a context shown at the arrival only says « Proposés à l’arrivée uniquement. ».


**WordPress:** PHP lint; block JS checked in the browser on a dev site.

**Manual (browser, dev copy):** book a 2-hour session 19:00–21:00 and check the recap parts; pay through the Qonto sandbox and land on
the return page; apply a voucher at 19:00 for 2 h; an unknown code; a lodging code; refusals on empty contact; mobile 390 px with the
sticky bar; the purchase page card straight with its link; push + e-mail received.

**E2E:** one Playwright journey on the public API (book without voucher up to the payment link, voucher booked with nothing due).

## 8. Out of scope

- A session requested without payment; several sessions in one order; per-person pricing; a customer account, online change or
  cancellation (the team cancels, campaigns rule 54).
- Turning the e-mail off separately from the push toggle.
- Selling options alone (without a session) on this page.
- §3.H: a second list for the site; a per-person option sold with a session (the engine refuses it without a stay); a setting on each option's fiche.

## 9. Open questions

_Resolved 2026-11-25 (Adrien, mock-up §4 + chat):_ the e-mail is always sent when the recipient is set (the toggle governs the push only) · one page with a code field · people asked for information, max from the resource · paid
in full online · one push line « Bons cadeaux et séances en ligne » covering vouchers sold and every site session · header « Bain
nordique » + footer + purchase-page links · notify only customer-paid vouchers · push **and** e-mail · each hour of a session billed
at its band, the evening part due even with a day voucher.

_Resolved 2026-11-26 (Adrien, chat):_ « Choisissez un horaire » muted then red on a press without a slot · voucher lines « 0 € » +
« inclus dans le bon » · recipient first and last names entered separately at purchase, both required, stored in GuestFlow,
used to fill the booking · the printed voucher, e-mails and tunnel name the recipient by first name only.

_Resolved 2026-11-26 (Adrien, chat + mock-up §3.H):_ the GuestFlow page is a tab of Options et ressources · one list for the arrival and the site, the
existing one, nothing migrated · its ↑ ↓ order is the site's · the tab is renamed « Options proposées ».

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
