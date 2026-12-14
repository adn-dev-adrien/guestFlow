# Site SEO — December 2026 trial: titles, Valentine's Day links, about page, speed

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `docs/site-seo-trial-2026-12` (spec, guestFlow) · `feature/seo-trial-2026-12` (code, solio-site) |
| **Created** | 2026-12-08 |
| **Author** | Adrien |
| **Related PR** | guestFlow #1253 (spec) · solio-site #20 (code) |
| **Decision pages** | `docs/rapports/2026-12-08-essai-seo-domainesolio.html` (audit, P1-P10) · `docs/rapports/2026-12-08-seo-rendu-pages.html` (page-by-page render, three passes) |

---

## 1. Context

SEO and AI-visibility trial of domainesolio.com run on 2026-12-08 (skill `site-seo-audit`). Measured:

- **89 % of clicks** (Search Console, 90 days) come from people already typing the brand name.
- `/saint-valentin-en-ardeche/` is **orphaned**: no internal link points to it, five weeks before its
  season.
- `/bain-nordique/`: Lighthouse mobile LCP **3.9 s**, CLS **0.126**. The hero is a 900 KB JPEG with no
  WebP twin; the session booking block grows from 60 px to 1 805 px (390 px wide) or 1 511 px
  (1 280 px) once loaded and pushes the page down.
- WebP twins exist for 784 of 1 035 uploads and are served by `uploads/.htaccess`, but the ~250
  images uploaded since mid-November have none. No long cache header is sent at all: the `.htaccess`
  sets it through `mod_headers`, which is **not loaded** in `wp_app` (`mod_expires` and `mod_rewrite`
  are).
- `/autour-de-nous/`: 219 impressions, 0 click. People type « safari de peaugres dormir ».
- Searchers' words absent from the site: « jacuzzi », « spa privatif », « nord Ardèche », « Drôme »,
  « nuit insolite », « chèque cadeau ».
- GEO score 73; no « about » page naming the hosts.
- Facts corrected by Adrien during the review: Annonay is **10 minutes** away (not 15 km), the Rhône
  valley **25 minutes** (not 30), Saint-Vallier 25 minutes; La Granja sleeps **10 to 13**; the estate is
  **entirely fenced**; there are no « city lights » to speak of near the bath.

Adrien kept P1-P8 (P9, P10 not kept) and then validated every page of the render, in three passes, on
2026-12-08. The texts below are the validated ones, verbatim.

## 2. Goal

Searches without the brand name (Valentine's Day, gift voucher, private spa, unusual night, Peaugres)
land on the right page with a title that answers them; AI engines can name the hosts and the setting;
the bath page loads under 2.5 s on mobile without jumping.

## 3. Functional rules

### 3.A Never degrade what is online

1. Only the values named in this spec change. Every target `post_content` and SEO meta is saved to
   `/tmp/bak-page-<ID>-<ts>.txt` in `wp_app` before the write; a page whose content no longer matches
   the md5 read on 2026-12-08 is left alone (`ABANDON`). Before replacing a mu-plugin, the online file
   is diffed both ways against `origin/main`; a file that differs is patched, not overwritten.
> **Sans test** — procédure de déploiement sur le site WordPress, hors du code de ce dépôt ; vérifiée en ligne, §10.
2. A database and `wp-content` backup is taken on .23 before the deployment, as on 2026-11-27.
> **Sans test** — procédure de déploiement sur le site WordPress, hors du code de ce dépôt ; vérifiée en ligne, §10.
3. No text hidden from visitors, no review markup (`Review`, `AggregateRating`), no keyword list.
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-trial-2026-12.test.js`, et mesurée en ligne, §10.

### 3.B Facts (`gf-seo-facts.php`, single source)

4. Annonay: **10 min** everywhere (« à 10 minutes d'Annonay », « Annonay 10 min »); the Rhône valley:
   **25 min**; Saint-Vallier stays 25 min. The contact FAQ answer reads « Environ une heure depuis l'une
   comme depuis l'autre. La vallée du Rhône est à 25 minutes, Annonay à 10 minutes. » / « About an hour
   from either. The Rhône valley is 25 minutes away, Annonay 10 minutes. »
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-trial-2026-12.test.js`, et mesurée en ligne, §10.
5. The shared-equipment line of the bath loses « , par créneau d'1 h »: « Bain nordique extérieur
   privatisé — une heure offerte à chaque séjour ».
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-trial-2026-12.test.js`, et mesurée en ligne, §10.

### 3.C Titles and descriptions (P4, and the pages of P1-P3)

6. Validated `<title>` / meta description, stored where each page's current one lives (the
   `gf_seo_pages()` table or the `_gf_seo_*` meta):

| Page | Title | Description |
|---|---|---|
| Saint-Valentin (722) | Saint-Valentin en Ardèche : bain nordique privatif à deux | Le 14 février, rien que vous deux dans l'eau chaude d'un bain nordique privatif, sous un ciel rempli d'étoiles, en nord Ardèche. À vivre, ou à offrir. |
| Bon cadeau (682) | Chèque cadeau Ardèche : bain nordique ou séjour à offrir | Offrez un bain nordique privatif, le jour ou sous les étoiles, ou un séjour au Domaine Solio, en nord Ardèche. Reçu par e-mail, valable {validityMonths} mois. |
| Bain nordique (683) | Bain nordique privatif en Ardèche, spa en plein air \| Solio | Un bain nordique au feu de bois rien que pour vous, face à la vallée, le jour ou sous les étoiles. Un spa privatif en plein air, à 10 min d'Annonay. |
| La Granja (68) | Gîte 10 à 13 personnes avec spa privatif, nord Ardèche | La Granja, gîte 3 étoiles pour 10 à 13 à Satillieu : 4 chambres, poêle à bois, bain nordique privatif au feu de bois (1 h offerte), seuls sur 13 hectares. |
| La Granja EN (652) | La Granja — gîte for 10 to 13, private hot tub, Ardèche | A 3-star gîte for 10 to 13 in Satillieu: 4 bedrooms, a wood stove and a private wood-fired Nordic bath (1 hour free), alone on a 13-hectare estate. |
| L'Estiva (69) | L'Estiva : glamping insolite et bain nordique privatif | Une nuit insolite en Ardèche, en glamping pour 5, dans le pré des chèvres : salle d'eau privative, bain nordique privatif (1 h offerte), ni wifi ni voisin. |
| L'Estiva EN (653) | L'Estiva — unusual glamping, private Nordic bath, Ardèche | An unusual night in glamping for 5, in the goat meadow: private shower room, private Nordic bath (1 hour free), no wifi. Open April to mid-October. |
| Autour de nous (65) | Safari de Peaugres à 25 min : que faire en Ardèche verte | Où dormir près du Safari de Peaugres ? Au Domaine Solio, à 25 min. Lac de Devesset, Via Fluvia, Annonay : nos sorties testées en nord Ardèche. |
| Contact (87) | Domaine Solio, Satillieu : accès, GPS et contact | Venir au Domaine Solio, en nord Ardèche : GPS, gare de Saint-Vallier (Drôme) à 25 minutes, parking sur place. Sophie ou Adrien au 06 15 73 93 37. |
| Qui sommes-nous (new) | Qui sommes-nous — Sophie et Adrien, Domaine Solio | Sophie et Adrien Jouve vous accueillent au Domaine Solio, 13 hectares en nord Ardèche, à Satillieu : La Granja, L'Estiva, le bain nordique et les animaux. |

Typographic apostrophes (’) in the stored strings. Titles ≤ 60 characters.
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-trial-2026-12.test.js`, et mesurée en ligne, §10.
7. The seasonal voucher title (`site-seo-nordic-bath-gift-vouchers` rule 22) keeps its Valentine's Day
   (26 December → 14 February) and Mother's Day windows; the validated title replaces the two others
   (1 November → 25 December, and the rest of the year).
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-trial-2026-12.test.js`, et mesurée en ligne, §10.

### 3.D Valentine's Day linked and written (P1, P2)

8. Home page (51): under the « Le bain nordique » door, after « Réserver une séance », a text link
   « Pour la Saint-Valentin, offre spéciale → » to `/saint-valentin-en-ardeche/`. Nothing on the English
   home (there is no English Valentine's Day page).
> **Sans test** — contenu de page WordPress (base, non versionnée) ; mesuré en ligne, §10.
9. Voucher page: the « Saint-Valentin » occasion ends with the link « La soirée du 14 février → »
   (French only); two occasions are added at the end: « Pour un couple · Un cadeau à deux qui ne prend
   pas de place sur l'étagère : l'eau chaude, les étoiles, et au loin les sons discrets de la forêt. »
   and « Pour soi · Parce qu'on a aussi le droit de s'offrir le silence. » English: « For a couple · A
   gift for two that takes no room on the shelf: hot water, the stars, and far off the quiet sounds of
   the forest. » / « For yourself · Because you are allowed to give yourself silence too. »
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-trial-2026-12.test.js`, et mesurée en ligne, §10.
10. Valentine's Day page (722): the first paragraph becomes « Le poêle rougeoie, la vallée s'éteint.
    Pas un voisin : rien que vous deux, l'eau chaude et le ciel rempli d'étoiles. » (« pas une lumière
    de ville » is not true and goes). After the paragraph group, three short sections:
    - **Rien que vous deux** — « Le bain est privatisé : pas d'autre couple, pas de regard. Pour seule
      musique, quelques animaux discrets de la forêt, au loin. Le crépitement du feu, l'eau autour de
      38 °C, l'air de février qui pique les joues : un instant rare, qui ne s'offre qu'à quelques
      chanceux. »
    - **Ni jacuzzi, ni spa d'hôtel** — « Pas de jets, pas de moteur : l'eau chauffe au feu de bois, en
      plein air. Un spa privatif à ciel ouvert, au calme du nord Ardèche, aux portes de la Drôme. »
    - **Pour celle ou celui qui…** — « …aime les soirs d'hiver dehors, le ciel rempli d'étoiles, et les
      cadeaux qui se vivent plutôt qu'ils ne se rangent. »
    No price, no duration in the copy; the FAQ is unchanged.
> **Sans test** — contenu de page WordPress (base, non versionnée) ; mesuré en ligne, §10.

### 3.E The bath page (P3, P5, P8)

11. « L'essentiel » place line: « À Satillieu, nord Ardèche, à 10 minutes d'Annonay » / « In Satillieu,
    northern Ardèche, 10 minutes from Annonay ». No Valentine's Day link on this page.
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-trial-2026-12.test.js`, et mesurée en ligne, §10.
12. French page (683), before the FAQ: a « Ils y sont venus » block in the markup of the `/le-domaine/`
    reviews (`gf-avis`), two real Google reviews quoted verbatim (spelling only, one cut marked […]),
    then `[solio_note_google]`:
    - « Nous avons profité du bain nordique, regardé les animaux, nous sommes baladés sur un sentier
      indiqué autour du domaine […] Nous avons tous été sous le charme de cet endroit et reviendrons. »
      — Emilie G., en week-end, novembre 2026
    - « Les enfants ont adoré faire des caresses aux ânes ou bien donner à manger aux chèvres, la
      promenade autour du domaine est très agréable, et nous avons apprécié la piscine et le bain
      nordique. » — Lucie G., en famille à 10, août 2026
> **Sans test** — contenu de page WordPress (base, non versionnée) ; mesuré en ligne, §10.
13. While the session booking block shows its loading marker (`.gf-loading` as a direct child of
    `[data-gf-session-booking]`), it reserves its rendered height: `min-height: 1800px` under 600 px
    wide, `1500px` above. Once the marker is replaced, no minimum applies. (`data-gf-ready` cannot be
    the signal: the connector sets it before calling the API — found in review, 2026-12-08.)
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-trial-2026-12.test.js`, et mesurée en ligne, §10.

### 3.F Images and cache (P6)

14. Every JPEG/PNG in the uploads gets its WebP twin (`scripts/webp-twins.php`, run at deployment), and
    every new upload gets one at once (hook on `wp_generate_attachment_metadata`, original and every
    generated size, quality 82, skipped when the server has no WebP encoder).
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-trial-2026-12.test.js`, et mesurée en ligne, §10.
15. Images, fonts, CSS and JavaScript under `wp-content/` are sent with a one-year cache through
    `mod_expires` (loaded), from a versioned `apache/wp-content.htaccess` deployed as
    `wp-content/.htaccess`. HTML pages are not cached.
> **Sans test** — configuration Apache du conteneur WordPress ; mesurée en ligne (en-têtes `Cache-Control`/`Expires`), §10.

### 3.G About page and AI readability (P7, P3)

16. New page `/qui-sommes-nous/` (French) and `/en/about-us/` (English), linked as Polylang
    translations. French text (from the site's own « Vos hôtes », Le Domaine and contact copy):
    - photo `/wp-content/uploads/2026/08/sophie-et-adrien-hotes-domaine-solio.jpg`, alt « Sophie et
      Adrien, vos hôtes au Domaine Solio »;
    - « Nous sommes Sophie et Adrien Jouve. Le Domaine Solio est né d'une envie simple : créer le lieu
      que nous aimerions trouver pour nos propres vacances. Autour de nous, une famille entière le fait
      vivre — les papas bâtisseurs, les mamans couturières et cuisinières, et Tilio, infatigable
      inventeur. » / « Ici, nous aimons les histoires et le fait maison, parce que prendre le temps
      change le goût des choses. Notre plus belle récompense : vous voir repartir plus légers qu'à votre
      arrivée. »
    - **Le domaine** — « Treize hectares de prairie et de forêt au-dessus de Satillieu, en Ardèche
      verte. Une boucle de 2 km en fait le tour, des pins aux chênes, et par temps clair la vue sur la
      vallée du Rhône avec les Alpes en toile de fond. »
    - **Ceux qui vivent ici** — « Des ânes, des chèvres, des moutons Lacaune et du Cameroun, des poules :
      les enfants entrent dans les enclos et les nourrissent eux-mêmes. Autour, la faune sauvage, qui se
      montre quand elle veut. »
    - **Deux hébergements seulement** — « La Granja, maison de caractère entièrement rénovée, et
      L'Estiva, notre glamping dans le pré des chèvres. Réservés ensemble, le domaine devient le
      vôtre. » (links to both pages)
    - **Ce qu'on nous reconnaît** — « La Granja est classée meublé de tourisme 3 étoiles et labellisée
      Gîtes de France. Le domaine est labellisé Accueil Cavalier. » then `[solio_note_google]`.
    - two quotes: « L'accueil était parfait avec Sophie, qui prend volontiers le temps de nous donner
      des informations et de nous parler de l'histoire du lieu. » — Emilie G., novembre 2026; « La
      maison est très jolie, cosy et très bien équipée pour les familles et les enfants, bébés compris.
      L'espace extérieur avec les animaux est un énorme plus. Nous reviendrons ! » — Lucie R., 4 couples
      et 4 enfants, novembre 2026;
    - « Une question ? C'est Sophie ou Adrien qui vous répond, directement : » + phone from the facts,
      linked to `/contact/#ecrire`.
    English page: the same, translated (reviews marked « translated from French »).
> **Sans test** — contenu de page WordPress (base, non versionnée) ; mesuré en ligne, §10.
17. The page carries an `AboutPage` JSON-LD node whose `mainEntity` is the existing `LodgingBusiness`
    `@id`, with Sophie Jouve and Adrien Jouve as `Person` founders. No review markup.
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-trial-2026-12.test.js`, et mesurée en ligne, §10.
18. Footer (template part 86 and `template-parts/footer.html`): « Qui sommes-nous » before « Conditions
    générales », « About us » on English pages (wherever the footer's English labels come from today).
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-trial-2026-12.test.js`, et mesurée en ligne, §10.
19. `llms.txt` summary line, verbatim: « Domaine touristique privé de 13 hectares entièrement clôturé à
    Satillieu (07290), en Ardèche verte, nord Ardèche, proche de la Drôme. Deux hébergements seulement :
    un gîte classé Meublé 3 étoiles pour 10 à 13 personnes, et L'Estiva, un glamping pour 5 personnes.
    Une vue magnifique sur la vallée du Rhône, avec les Alpes en toile de fond, et sur le village de
    Satillieu, sans aucun vis-à-vis. Prairie, forêt, animaux de la ferme en liberté, piscine et bain
    nordique privatif (un spa privatif en plein air, chauffé au feu de bois). » La Granja's line says
    « 10 à 13 personnes »; « Pages » gains « Qui sommes-nous : Sophie et Adrien Jouve, hôtes du domaine,
    et la famille qui le fait vivre. »
> **Sans test** — le code vit dans le dépôt privé `adn-dev-adrien/solio-site` ; la règle y est tenue par `tests/seo-trial-2026-12.test.js`, et mesurée en ligne, §10.
20. After deployment: IndexNow ping of the changed URLs, sitemap resubmitted, URL inspection requested
    for `/saint-valentin-en-ardeche/`, `/bain-nordique/` and `/qui-sommes-nous/`.
> **Sans test** — procédure après déploiement (IndexNow, Search Console), §10.

**Edge cases:**
- GuestFlow down → the voucher description drops its validity sentence, as today (token unfilled).
- No WebP encoder → no twin, the JPEG is served; the upload never fails because of the hook.
- English pages without a translated block (Valentine's Day link, bath reviews) → nothing is shown.

---

## 4. Architecture

No GuestFlow server or client change: the WordPress site (`solio-site`) and page content only.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| — | — | — | None. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| — | — | — | None. **Component reuse declaration:** not applicable. |

### 4.3 WordPress site (`integrations/wordpress/solio-site/`)

| File | T/C | Responsibility |
|---|---|---|
| `integrations/wordpress/solio-site/mu-plugins/gf-seo-facts.php` | T | Distances (rule 4), equipment line (rule 5), contact FAQ, new voucher occasions (rule 9) if they live here. |
| `integrations/wordpress/solio-site/mu-plugins/gf-seo-blocks.php` | T | « L'essentiel » place line (rule 11), occasions (rule 9). |
| `integrations/wordpress/solio-site/mu-plugins/gf-seo-head.php` | T | Titles and descriptions held in `gf_seo_pages()` (rules 6, 7). |
| `integrations/wordpress/solio-site/mu-plugins/gf-seo-schema.php` | T | `AboutPage` node (rule 17). |
| `integrations/wordpress/solio-site/mu-plugins/gf-seo-indexation.php` | T | `integrations/wordpress/solio-site/llms.txt` (rule 19). |
| `integrations/wordpress/solio-site/mu-plugins/gf-seo-images.php` | T | WebP twin on upload (rule 14). |
| `integrations/wordpress/solio-site/mu-plugins/gf-site-style.php` | T | Reserved height of the session block (rule 13). |
| `integrations/wordpress/solio-site/mu-plugins/gf-i18n.php` | T | English labels (occasions, place line, footer). |
| `apache/wp-content.htaccess` | C | One-year cache via `mod_expires` (rule 15). |
| `integrations/wordpress/solio-site/template-parts/footer.html` | T | Footer link (rule 18). |
| `integrations/wordpress/solio-site/tests/seo-trial-2026-12.test.js` | C | Shape tests. |
| `integrations/wordpress/solio-site/rapports/2026-12-08-seo-trial-deploy/` | C | `integrations/wordpress/solio-site/rapports/2026-12-08-seo-trial-deploy/deploy.sh` + `integrations/wordpress/solio-site/rapports/2026-12-08-seo-trial-deploy/apply.php`: guarded deployment, page content, new pages, meta. |

### 4.4 Page content (WordPress database, not versioned)

| Page | ID | Change |
|---|---|---|
| Accueil | 51 | Valentine's Day link (rule 8). |
| Saint-Valentin | 722 | Paragraph, three sections (rule 10). |
| Bain nordique | 683 | Reviews block (rule 12). |
| Contact FR / EN | 87 / 648 | « vallée du Rhône à vingt-cinq minutes, Annonay à 10 minutes » / « the Rhône valley twenty-five minutes, Annonay 10 minutes »; Saint-Vallier station « à 25 minutes de route » / « 25 minutes away by road » (was « une trentaine », contradicting rule 4). |
| Granja, Estiva, Autour, Contact… | see rule 6 | `_gf_seo_*` meta where the title lives in meta. |
| Qui sommes-nous / About us | new | Created, published, linked (rule 16). |
| Footer | 86 | Rule 18. |

### 4.5 API contract

Unchanged.

## 5. Data model

None in GuestFlow. WordPress: content and SEO meta of the pages above, two new pages.
**Data impact:** full backup before deployment (rule 2), per-page backups (rule 1).

## 6. UI / UX

Interactive render validated page by page: `docs/rapports/2026-12-08-seo-rendu-pages.html`.

- The home link is a quiet text link under the bath door's button, not a second button.
- Valentine's Day sections and the about page reuse the existing narrow-section typography
  (`gf-section gf-section-narrow`); reviews reuse `gf-avis`.
- Mobile (≤ 600 px): single column, no horizontal scroll, links ≥ 44 px tall; the reserved height of
  the booking block is the mobile one.
- Copy: evocative; no price or duration outside the FAQ on the bath and Valentine's Day pages; never
  « tente », always « L'Estiva » and « glamping ».

## 7. Test plan

- `tests/seo-trial-2026-12.test.js` (node --test, shape): distances and contact FAQ (rule 4); no
  « créneau d'1 h » in the equipment line (rule 5); every title of rule 6 present and ≤ 60 characters;
  seasonal windows (rule 7); new occasions in FR and EN (rule 9); place line (rule 11); reserved height
  only while `.gf-loading` is a direct child (rule 13); upload hook registered and guarded (rule 14); cache file
  uses `mod_expires` only, no `text/html` (rule 15); `AboutPage` without `Review`/`AggregateRating`
  (rules 3, 17); footer link (rule 18); llms.txt sentence verbatim (rule 19). Existing suite stays green.
- `php -l` on every touched mu-plugin, in `wp_app`, before deployment.
- Online after deployment: titles and descriptions of rule 6; no raw shortcode; words readable without
  JS on the changed pages; `/qui-sommes-nous/` and `/en/about-us/` 200 with hreflang; `/en/` 200 (Polylang
  cache); Lighthouse mobile on `/` and `/bain-nordique/` (LCP, CLS); `Accept: image/webp` serves the
  hero as WebP; `Cache-Control`/`Expires` on an image, a font and a stylesheet; booking a bath slot still
  works; 390 px check of the changed pages.

## 8. Out of scope

- P9, P10 of the audit (not kept by Adrien).
- `/le-domaine/` still says « par créneau d'1 h » about the bath (text and two FAQ answers): flagged to
  Adrien, not changed.
- English Valentine's Day page; English reviews block on the bath page.
- Google Business Profile changes.

## 9. Open questions

- **Resolved 2026-12-08** (render, three passes): every page validated; facts corrected by Adrien
  (§1); Gîtes de France label kept on the about page (La Granja has a gites-de-france.com listing);
  « des pins aux chênes » read from Adrien's « des pains aux des chênes ».

## 10. Implementation progress

- [x] mu-plugins, cache file, tests: solio-site #20 (123 tests), reviewed by a fresh agent (reserved height signal, apply.php exit code, header checks).
- [x] deployment 2026-12-08 by `rapports/2026-12-08-seo-trial-deploy/deploy.sh`: full backup `~/wp-backups/avant-seo-trial-20261208-122533/` on .23; mu-plugins backup `/tmp/bak-mu-plugins-20261208-122533.tgz` and page backups `/tmp/bak-page-*-20261208-112603.txt` in `wp_app`; 294 WebP twins created, 0 failure; pages 745 (`/qui-sommes-nous/`) and 746 (`/en/about-us/`) created and linked.
- [x] the bath hero gets a 640 px mobile variant (`domaine-solio-bain-nordique-hero-mobile-640.jpg` + WebP, 127 KB instead of 288 KB) in the `<source>` srcset of pages 683 and 689 (backups `/tmp/bak-page-68{3,9}-*.txt`).
- [x] online measurement: 14 URLs 200, `/en/` 200 without redirect; titles of rule 6 served; no raw shortcode in the visible text; image/font/CSS served with `Cache-Control: max-age=31536000`, hero served as `image/webp`; hreflang fr/en on the about pages; 390 px without horizontal scroll on the changed pages. Lighthouse mobile: home LCP 1.7 s, CLS 0.006 (perf 100); bath **LCP 3.9 → 2.9 s, CLS 0.126 → 0.001** (perf 95; the remaining time is server response, the connector's render-blocking stylesheet and the font stylesheet, not the image); about page LCP 1.4 s.
- [x] IndexNow ping (17 URLs), sitemap resubmitted 2026-12-08; `/saint-valentin-en-ardeche/` inspected: indexed, rich results pass.
- [ ] follow-up around 2027-01-05: Search Console clicks outside the brand, Valentine's Day page impressions, bath LCP under 2.5 s (connector stylesheet).
