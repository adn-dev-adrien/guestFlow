# Site SEO — the nordic bath and the gift vouchers

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/site-seo-nordic-bath-gift-vouchers` (spec, guestFlow) · `feature/seo-nordic-bath-gift-vouchers` (code, solio-site) |
| **Created** | 2026-11-26 |
| **Author** | Adrien |
| **Related PR** | guestFlow #1117 (spec) · solio-site #6 (code) · solio-site #8 (copy without a duration nor add-ons, 2026-11-26) |
| **Decision page** | `solio-site/rapports/2026-11-26-seo-bain-bons/index.html` |

---

## 1. Context

Since 4.5.0 (2026-11-26) the nordic bath can be booked by the hour without a stay (`/bain-nordique/`,
`site-outside-resource-booking`), and gift vouchers are on sale for Christmas (`/offrir-un-bon-cadeau/`,
`gift-vouchers/gift-voucher-campaigns`). Both pages are rendered by GuestFlow blocks in JavaScript.

Measured on 2026-11-26 on the public site:

- `/bain-nordique/` carries **25 words** of HTML a crawler can read; Google does not know the URL yet.
  `/offrir-un-bon-cadeau/` carries **44 words**. Neither page states a price, a time band, a party
  size or a validity in HTML.
- Neither page has an entry in `gf_seo_pages()` nor a `_gf_seo_title` override: the `<title>` and
  description are built from the first text of the page (« Satillieu · Ardèche verte Bain nordique
  Une séance… »). Same on the English twins.
- `/le-domaine/` carries the Google title « Bain nordique privatif en Ardèche, face aux prés »
  (`_gf_seo_title`, 2026-10-19) and is the page ranking 4.6 on « bain nordique ». Left as is, it would
  compete with `/bain-nordique/` for the same query.
- `llms.txt` says nothing of the outside sessions nor of the vouchers, and quotes « à partir de 30 €
  l'heure », which is the guests' rate, without saying so.
- Search Console, 90 days: 184 clicks, almost all on the brand name.
- Competition within ~1 h (research of 2026-11-26): nobody rents a wood-fired private bath by the
  hour. Moments de Douceur (Boulieu-lès-Annonay) owns « spa privatif Ardèche / Annonay » with FAQ and
  Product markup; Le Spa des Pins (Davézieux) is an indoor private jacuzzi/sauna/hammam at 41 €/h;
  Cap Oxygène (Pilat) has a shared wood-fired bath; the Spa du Haut Plateau (Saint-Bonnet-le-Froid) is
  a shared spa. All of them target couples; none uses the calendar (Christmas, Valentine's Day,
  Mother's Day), groups of friends, solo guests or the view.

## 2. Goal

A person searching for a private nordic bath, a relaxing outing for two, with friends or alone, or a
gift idea in northern Ardèche finds Domaine Solio — on Google and in AI answers — and the page they
land on states plainly what is offered, when, for how many and at what price.

## 3. Functional rules

### 3.A Never degrade what is online

1. Every change is **additive or a replacement of a value named in this spec**. Blocks already on
   `/le-domaine/`, the home page, the lodging pages and `/reserver/` are not touched, except the
   `/le-domaine/` Google title and description (rule 20) and the home description (rule 21).
> **Sans test** — procédure de déploiement sur le site WordPress, hors du code de ce dépôt ; vérifiée en ligne le 26/11/2026, §10.
2. The GuestFlow blocks (`guestflow/session-booking`, `guestflow/gift-voucher`) stay where they are,
   unchanged. New content is placed **below** them, except the bath page H1 (rule 6).
> **Sans test** — procédure de déploiement sur le site WordPress, hors du code de ce dépôt ; vérifiée en ligne le 26/11/2026, §10.
3. Before any write to the WordPress database, the target `post_content` and post meta are saved to
   `/tmp/bak-page-<ID>-<timestamp>.txt` inside `wp_app`; before any mu-plugin is replaced, the online
   file is diffed both ways against `origin/main` (memory: the container is often behind or ahead).
> **Sans test** — procédure de déploiement sur le site WordPress, hors du code de ce dépôt ; vérifiée en ligne le 26/11/2026, §10.
4. A change is « done » only once measured on the public site (HTTP 200, words readable without
   JavaScript, `<title>`, JSON-LD parses), never at merge time.
> **Sans test** — procédure de déploiement sur le site WordPress, hors du code de ce dépôt ; vérifiée en ligne le 26/11/2026, §10.

### 3.B Facts are read, never written

5. Every price, time band, party size, validity, add-on and amount range shown or marked up comes from
   GuestFlow at render time — `/sessions/resources` and `/gift-vouchers/offer` through
   `GF_Api_Client`, cached 1 h like `[solio_seance]`. When GuestFlow does not answer, the line or the
   FAQ answer that needs the value is **omitted**, never guessed. No price, hour or head count is
   written in PHP, in a page or in a test fixture used as content.
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.

### 3.C The nordic bath page (`/bain-nordique/`, `/en/nordic-bath/`)

6. H1: « Bain nordique en Ardèche verte » / « Nordic bath in the Ardèche verte ». The eyebrow
   (« Satillieu · Ardèche verte ») and the sentence under it stay.
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
7. Below the booking block, in this order: « L'essentiel » (rule 8), « Le jour, le soir » (rule 9),
   the FAQ (rules 11-13). All of it is server-rendered HTML. (« Pour qui », rule 10, was removed on
   2026-11-26.)
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
8. « L'essentiel » is a list: wood-fired bath, water around `bain_temperature` °C (`gf_seo_domaine()`);
   private, up to `maxPeople`; daytime band `from`–`to`; evening band `from`–`to`; Satillieu, distance
   to Annonay (`gf_seo_distances()`). Bands come from the bath campaigns of `/gift-vouchers/offer`
   (`band`). **No price and no duration** here (amended 2026-11-26, rule 8a). The tub's material is
   **not** stated (Adrien, 2026-11-26).
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
8a. **The site never counts the bath time and never sells an add-on** (Adrien, 2026-11-26): the
   guest chooses how long they stay, so no evocative text, title or description says « une heure »
   (« un moment » instead), and no drink, platter or towel is pushed. The hourly prices (day, evening,
   each extra hour) appear **only in the FAQ** answer « Combien coûte une séance ? » (rule 11) and in
   the Valentine FAQ (rule 23), still read from GuestFlow (rule 5); the home band (`[solio_seance]`)
   reads « Sans séjourner · {maxPeople} personnes au plus », without a price. Out of this rule: the
   booking engine itself (it is the tool where the duration is chosen), the JSON-LD offers (rules 15,
   18), `llms.txt` (rule 24) and the lodging pages, whose « une heure offerte à chaque séjour » is the
   guests' real offer (Adrien, 2026-11-26).
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
9. « Le jour, le soir »: two short evocative texts, no practical modality
   (memory `site-texte-evocateur-sans-pratique`). FR: « L'eau fume, la vallée s'ouvre jusqu'aux
   crêtes. Le poêle crépite, le vent passe dans les prés. Rien entre vous et l'horizon. » /
   « Dans la lueur du soir, les étoiles s'illuminent au doux chant des bruits sauvages. » (EN: « In the
   evening glow, the stars light up to the soft song of the wild. »). The evening text was rewritten
   by Adrien on 2026-11-26, replacing « Le poêle rougeoie… Aucune lumière de ville pour les cacher. »;
   an empty paragraph label is not rendered. Both moments are always in the HTML (no toggle).
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
10. **Removed 2026-11-26** (Adrien: he did not like it). The bath page has no « Pour qui » block: no
    « À deux » / « Entre amies » / « Seul·e » tiles, and no labels or styles for them. The number stays
    retired, never reused.
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
11. FAQ, new key `bain-seance` in `gf_seo_faq()` (the existing `bain-nordique` key stays for
    `/le-domaine/`), questions in this order: what a nordic bath is (also called « bain norvégien »
    or hot tub, wood-fired, no material named); is a stay needed (no, for the time the guest chooses;
    guests get one hour free per stay); price (per hour for the whole bath, not per person; extra
    hour — the only place the bath prices are shown, rule 8a); how many people;
    nordic bath vs spa or jacuzzi; winter, rain, snow (all year; a session may be moved if the
    weather makes it dangerous); children (not advised under 12, minors under their parents'
    responsibility — bath CGV); pregnancy or treatment (« Une eau à 38 °C est déconseillée pendant la
    grossesse et en cas de problème cardiaque sans l'avis d'un médecin. »); what to bring (rule 12);
    how long from Annonay, Tournon, Saint-Étienne, Lyon, Valence (rule 14); can it be offered (« en
    journée ou sous les étoiles », no duration, link to the voucher page).
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
12. « Que faut-il apporter ? » answers: a swimsuit; a shelter to change near the bath (confirmed by
    Adrien). **Amended 2026-11-26 (rule 8a): towels are no longer mentioned.** Previously « Serviettes en option » was added **only if** a bath add-on whose label contains
    « serviette » / « towel » is returned by GuestFlow. Created on 2026-11-26: option 35 « Location de
    serviette », 8 € per unit (renamed from « Serviette de bain » so it does not read as a towel for
    sale, Adrien, 2026-11-26) (the price of the lodgings' « Linge de toilette », Adrien's choice), sold
    outside a stay, attached to no lodging so the lodging booking flow is unchanged. The lodging option
    itself could not be reused: it is priced per person and feeds the linen counts, and the engine
    refuses per-person options outside a stay. It shows on the site once added to the bath voucher
    campaigns (« Options proposées ») and, for direct bookings, to the bath's suggested articles.
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
13. **Removed 2026-11-26 (rule 8a)** — the question and the add-on reader behind it are gone. It was:
    « Peut-on boire un verre ? » lists the add-on families GuestFlow returns for the bath campaigns
    (drinks, platters) without prices; omitted when there are none. On 2026-11-26 a direct session
    booking offers no add-on yet: that choice is being developed separately and ships in the same
    release, so the answer is kept as written (Adrien, 2026-11-26).
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
14. Travel times (OSRM, measured 2026-11-26, rounded): Annonay 15 min, Saint-Vallier 25 min, Tournon
    40 min, Valence 1 h, Saint-Étienne 1 h 05, Lyon 1 h 20. They live in **one folded FAQ question**,
    visible to anyone who opens it. **Never hidden from visitors while shown to crawlers** (cloaking;
    Adrien asked for it, refused for this reason, folded question chosen instead). The figures join
    `gf_seo_distances()` so `llms.txt` and the page read the same source.
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
15. JSON-LD on this page: a `Service` node (`serviceType` « Bain nordique privatif »,
    `provider` → `#domaine`, `areaServed` Ardèche verte, `offers`: one `Offer` per band with a
    `UnitPriceSpecification` per hour, EUR); `FAQPage` built from the same `bain-seance` array as the
    visible FAQ; `BreadcrumbList` Accueil → Bain nordique. No `AggregateRating` (self-serving reviews).
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.

### 3.D The gift voucher page (`/offrir-un-bon-cadeau/`, `/en/gift-voucher/`)

16. H1: « Offrir un bain nordique ou un séjour » / « Give a nordic bath or a stay ».
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
17. Below the voucher block: a line of occasions (Noël, Saint-Valentin, Anniversaire, Fête des mères,
    Entre amies, Pour dire merci), each with its one-line evocative text from the decision page, all
    present in the HTML; then a FAQ, key `bons-cadeaux`: when it arrives, validity, how it is used.
    **Amended 2026-11-26**: the « Les bons » list (one line per campaign with band and price, the stay
    range, the validity) is **removed everywhere**, the Valentine page included — Adrien found it
    useless, the voucher block already says what it sells; the FAQ question « what can be added » is
    removed (rule 8a).
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
17a. The occasion texts never count the time and never name an add-on (rule 8a): « un moment d'eau
    chaude face à la vallée » (Noël), « À deux, le soir, quand les étoiles arrivent. » (Saint-Valentin,
    the bottle on ice is gone), « Un moment rien qu'à elle. Ou à deux, avec vous. » (Fête des mères).
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
18. JSON-LD: one `Product` per campaign on sale with an `Offer` (price, EUR, `availability` InStock);
    the stay voucher with an `AggregateOffer` (`lowPrice`/`highPrice`); `FAQPage` from `bons-cadeaux`.
    Every `Product` also carries what Google's merchant listings require (Search Console, 2026-12-02):
    the page image, a one-line description per voucher (FR and EN, no price, no duration), and on its
    offer `hasMerchantReturnPolicy` = `MerchantReturnNotPermitted` (a voucher is never taken back nor
    refunded, CGV art. 16, owner's decision) and `shippingDetails` = email delivery, 0 EUR, 0 day, FR.
    No `review` / `aggregateRating`: the domain's reviews are not reviews of the voucher.
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.

### 3.E Titles and descriptions

19. New `gf_seo_pages()` entries (French), descriptions with their figures injected from GuestFlow
    (rule 5):
    - `bain-nordique` — « Bain nordique privatif en Ardèche verte | Solio » / « Un bain
      nordique au feu de bois, rien que pour vous, face à la vallée. Jusqu'à {maxPeople} personnes, de
      {jour.from} à {soir.to}, à 15 km d'Annonay. » (no price, rule 8a)
    - `offrir-un-bon-cadeau` — « Bon cadeau bain nordique en Ardèche : Noël, Saint-Valentin » /
      « Offrez un moment au bain nordique, le jour ou sous les étoiles, ou un séjour au Domaine Solio.
      Reçu par e-mail avec la carte à imprimer, valable {validityMonths} mois. »
    - `saint-valentin-en-ardeche` — rule 23.
    English pages get the same through their `_gf_seo_title` / `_gf_seo_description` meta (the table is
    keyed on French slugs).
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
20. `/le-domaine/` (page 317): `_gf_seo_title` « Le Domaine Solio : 13 hectares de nature en Ardèche
    verte », `_gf_seo_description` « Prairie, forêt, ânes, chèvres et moutons, une boucle de 2 km et un
    bain nordique face à la vallée : 13 hectares rien que pour vous à Satillieu. » Its bath section gains
    one link to `/bain-nordique/`; nothing else on the page changes.
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
21. Home description: « 13 ha rien que pour vous à Satillieu : gîte 3 étoiles pour 10, glamping pour 5,
    bain nordique privatif face à la vallée, ânes et chèvres. Bons cadeaux. » (« à l'heure » dropped
    2026-11-26, rule 8a) Title: « Domaine Solio : gîte pour 10 et glamping en Ardèche verte ».
    Changed 2026-12-02 (Adrien): the site never calls L'Estiva a « tente safari ». Where the copy means
    the place it says « L'Estiva »; beside the name it says « glamping ». « 3 étoiles » stays: La Granja
    is classée meublé de tourisme 3 étoiles.
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
22. The voucher page title follows the calendar, computed from the date in PHP (Europe/Paris) — no
    manual edit:
    - 1 November → 25 December: « Bon cadeau bain nordique en Ardèche : Noël, Saint-Valentin »;
    - 26 December → 14 February: « Bon cadeau Saint-Valentin : bain nordique en Ardèche »;
    - 15 February → French Mother's Day (last Sunday of May, or the first Sunday of June when it is
      Pentecost): « Bon cadeau fête des mères : bain nordique en Ardèche »;
    - otherwise: « Bon cadeau bain nordique en Ardèche, à offrir toute l'année ».
    Each title stays ≤ 60 characters.
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.

### 3.F The Valentine's Day page (`/saint-valentin-en-ardeche/`)

23. A permanent French page, online **before 2027-01-05**, same URL every year. Title « Saint-Valentin
    en Ardèche : bain nordique à deux sous les étoiles », short evocative copy: the evening bath for
    two, the evening voucher, a stay voucher to use later (L'Estiva is closed in February — the page
    never suggests a February stay at L'Estiva). Links to `/bain-nordique/` and
    `/offrir-un-bon-cadeau/`. FAQ key `saint-valentin` (evening band and price read live, voucher
    arrives by e-mail, validity). No English twin (out of scope). Amended 2026-11-26 (rules 8a, 17):
    tagline « À deux dans l'eau chaude, sous les étoiles. », the paragraph opens on « Le temps file sans
    qu'on le compte. » (bottle and platter gone), no voucher list.
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.

### 3.G AI readability

24. `llms.txt`: the bath line distinguishes the outside session (day/evening price, bands, party size,
    not advised under 12) from the guests' free hour and their 30 €/h extra; a gift voucher line; the
    two pages (and the Valentine page once published) in « Pages » with one-line summaries; the stale
    slugs of `$resumes` that no longer exist (`hebergements`, `privatiser-le-domaine`,
    `bain-nordique-ardeche`, `faq`, `acces`, `vos-hotes`) are removed. All figures from GuestFlow.
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-nordic-bath-gift-vouchers.test.js`, et mesurée en ligne, §10.
25. After each deployment: IndexNow ping of the changed URLs (`gf_indexnow_signaler`), sitemap
    resubmitted in Search Console, URL inspection requested for `/bain-nordique/`.
> **Sans test** — procédure après déploiement (IndexNow, sitemap Search Console), faite le 26/11/2026, §10.

### 3.H Off-site (Google Business Profile — Adrien's account)

26. On the existing profile: service « Bain nordique privatif » with its price, products for each
    voucher, three posts (Christmas vouchers now, outside bath bookings now, Valentine's Day around
    2027-01-10). Texts and images: `solio-site/rapports/2026-11-26-seo-bain-bons/fiche-google.md`.
    No second profile. No marketplace (Funbooker etc.: their calendar is not linked to GuestFlow). No
    press release (Adrien, 2026-11-26).
> **Sans test** — action sur la fiche Google de l'établissement, hors de tout code.

**Edge cases:**
- GuestFlow down → « L'essentiel » keeps the non-priced lines; FAQ answers that need a figure are
  dropped from both the HTML and the `FAQPage`; `Service`/`Product` nodes without a price are not
  emitted.
- A campaign is withdrawn from sale → its line, its `Product` node and its mention in the
  description disappear at the next cache refresh.
- English page → every label from `gf-i18n.php` (`en` half); FAQ answers from the `_en` fields.

---

## 4. Architecture

No GuestFlow server or client code changes: everything lives in the WordPress site
(`solio-site` repository, deployed manually to `wp_app` on .23) and in page content.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| — | — | — | None. The public endpoints `/sessions/resources` and `/gift-vouchers/offer` already return every figure. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| — | — | — | None. |

**Component reuse declaration:** not applicable (no GuestFlow UI).

### 4.3 WordPress site (`integrations/wordpress/solio-site/mu-plugins/`)

| File | T/C | Responsibility |
|---|---|---|
| `integrations/wordpress/solio-site/mu-plugins/gf-seo-facts.php` | T | FAQ keys `bain-seance`, `bons-cadeaux`, `saint-valentin` (FR + `_en`); travel times in `gf_seo_distances()`; a reader `gf_seo_offre_bain()` returning bands/prices/party size/add-on families from `/gift-vouchers/offer` + `/sessions/resources` (cached 1 h, null on failure). |
| `integrations/wordpress/solio-site/mu-plugins/gf-seo-blocks.php` | T | Shortcodes `[solio_bain]` (L'essentiel, le jour/le soir) and `[solio_bons]` (occasions, les bons); token replacement for live figures in FAQ answers, dropping an answer whose token cannot be filled. |
| `integrations/wordpress/solio-site/mu-plugins/gf-seo-schema.php` | T | `Service` node on the bath page, `Product`/`AggregateOffer` nodes on the voucher page; `FAQPage` reuses the same token-filled arrays. |
| `integrations/wordpress/solio-site/mu-plugins/gf-seo-head.php` | T | `gf_seo_pages()` entries for the three pages, seasonal voucher title, home title/description, live figures in descriptions. |
| `integrations/wordpress/solio-site/mu-plugins/gf-seo-indexation.php` | T | `integrations/wordpress/solio-site/llms.txt` bath and voucher lines, page summaries, stale slugs removed. |
| `integrations/wordpress/solio-site/mu-plugins/gf-i18n.php` | T | Every new label in `fr` and `en`. |
| `integrations/wordpress/solio-site/mu-plugins/gf-site-style.php` | T | Styles for the new blocks, reusing the existing tokens (`.essentiel`-like list, moments, occasions). |
| `integrations/wordpress/solio-site/tests/seo-nordic-bath-gift-vouchers.test.js` | C | Shape tests (rules 5, 8, 10-15, 17-19, 22, 24). |

### 4.4 Page content (WordPress database, not versioned)

| Page | ID | Change |
|---|---|---|
| Bain nordique FR / EN | 683 / 689 | H1; `[solio_bain]` + `[solio_faq page="bain-seance"]` appended under the booking block. |
| Offrir un bon cadeau FR / EN | 682 / 688 | H1; `[solio_bons]` + `[solio_faq page="bons-cadeaux"]` appended under the voucher block. |
| Le Domaine | 317 | `_gf_seo_title`, `_gf_seo_description`; one link to `/bain-nordique/` in the bath section. |
| Saint-Valentin | new | Created and published (rule 23). |

### 4.5 API contract

Unchanged — read only: `GET /sessions/resources`, `GET /gift-vouchers/offer` (WordPress proxy
`/wp-json/guestflow/v1/...`, server side through `GF_Api_Client`).

---

## 5. Data model

None in GuestFlow. WordPress: post content and the `_gf_seo_*` meta of the pages above, one new page.
**Data impact:** each touched page is backed up before the write (rule 3).

## 6. UI / UX

Decision page with interactive mock-ups: `solio-site/rapports/2026-11-26-seo-bain-bons/index.html`.

- Bath page: hero and booking block unchanged; under them « L'essentiel » (bordered list on the paper
  background), the two moments side by side from 760 px and stacked below, the FAQ as native `<details>` (text in the source even when folded).
- Voucher page: occasions as a wrapping row of short lines (all visible, no toggle in production),
  FAQ (the « Les bons » list was removed on 2026-11-26).
- Mobile (≤600 px): every block single column, padding reduced, no horizontal scroll, touch targets of
  the FAQ summaries ≥ 44 px.
- Copy: evocative above the fold, practical only in « L'essentiel » and the FAQ; prices only in the FAQ,
  never « une heure », never an add-on (rule 8a).

## 7. Test plan

- `tests/seo-nordic-bath-gift-vouchers.test.js` (node --test, shape only — PHP has no runner here):
  shortcodes registered; no literal price/hour/head count in the new code; every new label in both
  halves of `gf-i18n.php`; FAQ keys present in FR and EN; travel-time question exists and no
  `display:none` / `hidden` / `visibility` / off-screen class wraps any SEO block; `Service`, `Product`,
  `FAQPage` builders read the offer reader; seasonal title switch dates; `llms.txt` stale slugs gone;
  no price in « L'essentiel » nor in the home band, no voucher list, no « heure » / add-on in the
  evocative labels, no drinks / add-ons FAQ (rules 8a, 17, 17a); merchant listing fields (rule 18).
  85 tests in the site suite.
- `php -l` on every touched mu-plugin (in `wp_app`, before deployment).
- Online, after deployment (rule 4): words readable without JS on the 2 + 2 + 1 pages; `<title>` and
  description; JSON-LD parses and holds the expected types; Rich Results Test on `/bain-nordique/` and
  `/offrir-un-bon-cadeau/`; unchanged pages (`/`, `/la-granja/`, `/estiva/`, `/le-domaine/` body,
  `/reserver/`) return the same visible text as before except the named fields; booking a bath slot and
  opening the voucher purchase still work; mobile 375 px check.

## 8. Out of scope

- One page per origin city (doorway pages) — the folded travel-time question covers it.
- Marketplaces (Funbooker, Cap Adrénaline…), press release, a second Google Business Profile.
- English Valentine's Day page; blog.
- The towel add-on itself (created by Adrien in GuestFlow; rule 12 picks it up automatically).
- Review markup on the site.

## 9. Open questions

- **Resolved 2026-11-26** (decision page): H1 with place; three « Pour qui » tiles (removed 2026-11-26, rule 10); permanent Valentine
  page before 5 January; no city pages; pregnancy line in the FAQ; no marketplace; service + products on
  the existing Google profile; no press release; English twins at the same time; tub material not
  stated; towels as a paid option; changing shelter exists; travel times measured by Claude; « spa de
  Pain » = Le Spa des Pins (Davézieux).
- **Resolved 2026-11-26**: travel times hidden from visitors → refused (cloaking); one folded FAQ
  question instead (Adrien's choice).

## 10. Implementation progress

- [x] mu-plugins (solio-site #6, deployed 2026-11-26, backups `/tmp/bak-mu-plugins-20261126-115242.tgz` in `wp_app`)
- [x] page content and new page (683, 689, 682, 688, 317 and 51 meta; Valentine's Day page id 722; backups `/tmp/bak-page-*-20261126-115243.txt`)
- [x] online measurement (rule 4): readable words without JS — bath 25 → 528, bath EN 22 → 512, vouchers EN 48 → 287, Valentine 229; titles, descriptions and JSON-LD as specified; no raw shortcode; other pages unchanged (staged render diff before deployment); mobile 390 px without horizontal scroll; sitemap resubmitted to Search Console
- [ ] Google Business Profile (rule 26) — posts and texts ready in `solio-site/rapports/2026-11-26-seo-bain-bons/fiche-google.md`, to publish with Adrien logged in
- [x] copy without a duration nor add-ons, voucher list removed (solio-site #8, deployed 2026-11-26 by `rapports/2026-11-26-bain-sans-heure-deploy/deploy.sh`; backups `/tmp/bak-mu-plugins-20261126-182725.tgz` and `/tmp/bak-page-{682,688,722}-20261126-182725.txt` in `wp_app`; pages 682, 688, 722 and home meta 51 updated; measured online: all pages 200, no « une heure de bain », no bottle, no voucher list, prices only in the FAQ)
- [x] merchant listing fields (rule 18): solio-site #12, deployed 2026-12-02 by targeted replacement (backup `/tmp/bak-mu-estiva-20261202-222403` in `wp_app`); measured online on both voucher pages
- [ ] towel option 35 added to the two bath voucher campaigns (Adrien, campaign editor) and its English label « Towel hire » in the translation CSV
