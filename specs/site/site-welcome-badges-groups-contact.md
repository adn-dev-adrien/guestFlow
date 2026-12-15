# Site — two-wheelers, families and groups on the home page, and a contact form

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/site-two-wheels-families-contact` (GuestFlow) · a `feature/…` branch of `solio-site` |
| **Created** | 2026-11-30 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Validated mock-up (three versions, the last one approved on 2026-11-30):
`solio-site/rapports/2026-11-30-velo-moto-enfants-contact/index.html`, the three medallion images in its
`medaillons/` folder.

---

## 1. Context

domainesolio.com undersells three things that are true:

- **Two-wheelers.** Nothing says that motorcyclists and cyclists are welcome, that their machines spend
  the night in a secured shed, or that the estate has the tools for small repairs (spanners,
  compressor). Searches such as « gîte motard Ardèche » or « hébergement vélo » land elsewhere.
- **Children.** The welcome for children is described on Le Domaine and La Granja, never on the home page.
- **Groups.** The site still says « 15 people, up to 20 on request » (`gf-seo-facts.php`
  `capacite_totale` / `capacite_max_demande`, the Le Domaine page, the `privatisation` FAQ, `llms.txt`)
  and that the whole estate can only be had from April to mid-October. Both are wrong: with extra rooms
  opened on request, the estate now takes **26 people while L’Estiva is open (14 of them in double beds),
  21 the rest of the year**.

Two further defects were found while preparing the change:

- The `enfants` FAQ promises « lit bébé sans supplément et chaise haute au gîte », and La Granja's
  equipment table says « Équipement bébé : complet, sur demande ». The cot is in fact a paid option on
  request (GuestFlow option, `specs/options/baby-bed-supplement.md`, #1160); only the high chair is
  always there, at La Granja.
- There is **no contact form**. The contact page offers a `mailto:` link and the phone number, and every
  « écrivez-nous pour un devis » sends the visitor to their own mail client. WordPress cannot send mail at
  all (no SMTP, no `sendmail` in the `wp_app` container, checked 2026-11-30), so a form needs a relay.

## 2. Goal

A visitor sees on the home page, at a glance, that they can come by motorbike or bicycle, with children,
or as a large group; finds the true capacities and the answers to the obvious questions; and can write to
the hosts from the site itself — a question, a stay for several households, or a quote for the whole
estate — without opening their mail client. The message reaches the hosts by e-mail; GuestFlow keeps no
copy of it.

## 3. Functional rules

### A. Facts (solio-site, `gf-seo-facts.php` — the single source)

1. **Capacities are seasonal facts.** `capacite_totale` and `capacite_max_demande` are replaced by
   `capacite_saison` = 26, `capacite_hors_saison` = 21 and `lits_doubles_saison` = 14. Every text that
   states the estate's capacity reads them (visible pages, FAQ, `llms.txt`, JSON-LD). The season's bounds
   are L’Estiva's opening dates already in the facts (`gf_seo_lodgings()['lodge']['ouverture']`, today
   « avril → mi-octobre »); they are never written a second time.
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.
2. **The extra places are « des chambres supplémentaires, sur demande »** — in French, and « extra rooms,
   on request » in English. No count, no description, no price. The word « couchage » is not used.
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.
3. **Two-wheelers.** A new estate equipment line « Hangar sécurisé pour vélos et motos, outillage de
   réparation » (EN « Secure shed for bicycles and motorbikes, repair tools ») joins
   `gf_seo_equipements_domaine()`, hence the visible table, `llms.txt` and `amenityFeature`. No label of
   any kind is named anywhere (the estate holds none).
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.
4. **Baby equipment.** La Granja's equipment line becomes « Équipement bébé : chaise haute ; lit bébé sur
   demande, avec supplément » (EN « Baby equipment: high chair; cot on request, at extra cost »). No
   amount is written: the cot's price lives in GuestFlow and is shown by the booking engine.
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.

### B. The medallions on the home page

5. A new section sits **right after the two lodgings block** (« Plusieurs façons de vivre le Domaine ») on the
   home page (FR page 51 and its EN counterpart): heading « À moto, à vélo, en famille ou en tribu », with no
   eyebrow (« Comme vous venez » removed at Adrien's request, 2026-12-04), then three
   medallions, in this order:

   | Title (h3) | Image |
   |---|---|
   | Moto & vélo | a motorbike and a bicycle in the hills |
   | Enfants & bébés | a child and a baby lying in the grass |
   | Groupes & amis | three generations, seen from behind, facing the hills |

   Under each medallion, a short list of four lines (Adrien's wording, 2026-11-30, the « Moto & vélo » one
   proposed to match):

   - **Moto & vélo** — « Un hangar sécurisé pour vélos et motos » · « L’outillage pour les petites
     réparations : clés, compresseur… » · « Les routes de l’Ardèche verte au départ du domaine » · « Un
     domaine au calme pour souffler après la route »
   - **Enfants & bébés** — « L’accueil des bébés (lit bébé, chaise haute, équipements) » · « Des équipements
     et des espaces adaptés aux enfants » · « Les séjours en famille » · « Un domaine pensé pour accueillir
     petits et grands »
   - **Groupes & amis** — « Toutes générations : familles, grands-parents, enfants, cousins… » · « Groupes
     d’amis : retrouvailles, week-ends, moments partagés » · « Un cadre nature : on se retrouve, on ralentit,
     on profite » · « Jusqu’à 26 personnes : une capacité qui évolue en fonction de vos demandes »

   No intro sentence under the heading. The « 26 » is `capacite_saison` (rule 1). Each list is a `<ul>`,
   left-aligned under the centred medallion, Karla 0.95 rem, a small ochre dot as bullet, 6 px between
   lines; the three lists start at the same height.
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.

6. **The title is real HTML text set inside the medallion**, over the top of the image (an `<h3>`
   absolutely positioned in the medallion, with a short ochre rule under it) — never text drawn into the
   image. Search engines and AI crawlers read it as an ordinary heading; it stays sharp and translatable.
   Each `<img>` carries a descriptive `alt` in the page's language, `width`/`height`, `loading="lazy"`.
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.
7. **Images.** The three medallion images are Adrien's own drawings, stripped of the Solio logo, the text,
   the ring and the « 20 personnes » pill, desaturated and graded to the site palette (sapin/lichen
   greens, ochre warms, paper background), each scene whole and centred with a soft fade before the ring.
   They are WebP, 600 × 600 px, 11–17 KB each, served from `wp-content/uploads/gf/badges/`
   (`deuxroues.webp`, `enfants.webp`, `groupes.webp`). The ring (3 px sapin + 1 px ochre inner line) and
   the shadow are CSS, not part of the image.
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.
8. **Size and layout.** Medallion 240 px on desktop, three in a row; on a phone (≤ 600 px) one per row,
   260 px. The section uses the existing tokens of `gf-site-style.php` (Marcellus headings, Karla body,
   `--gf-card` background, `--gf-line` borders); no new colour. The section takes the layout of the lodgings
   block above it (2026-12-04, solio-site #15 then #16): a `.gf-section` (1 140 px column, heading on the
   page background) with each medallion and its list in its own card, like a `.gf-door` (`--gf-card`
   background, `--gf-line` border, 4 px radius, equal heights). Inside the theme's 645 px constrained
   column the medallions overflowed their frame; a full-width band was tried and judged too heavy.
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.
9. The section is rendered server-side by a shortcode (`[solio_accueil_badges]`) placed in the page: the
   whole of it is in the HTML sent by the server, readable without JavaScript.
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.
10. These are display texts: they evoke, and give no practical detail (memory rule « vitrine »); the shed
    and the tools are facts, not booking modalities, and stay in one short line.
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.

### C. FAQ

11. **A FAQ at the bottom of the home page** (`[solio_faq page="accueil"]`, FR and EN), marked up as
    `FAQPage` like every other FAQ of the site, with five questions:
    1. *Peut-on venir à vélo ?* — « Oui, avec plaisir. Vos vélos passent la nuit dans un hangar sécurisé, et
       nous avons de quoi faire les petites réparations : clés, compresseur, le nécessaire pour resserrer ou
       regonfler avant de repartir. Dites-nous simplement que vous arrivez à vélo. »
    2. *Et à moto ?* — « Même accueil : les motos dorment elles aussi dans le hangar sécurisé, et clés comme
       compresseur sont à votre disposition. »
    3. *Le domaine convient-il aux enfants ?* — « C’est même leur terrain de jeu. Ils entrent dans les
       enclos, nourrissent les chèvres et les ânes, et pas une voiture ne circule sur les treize hectares. »
    4. *Combien de personnes pouvez-vous accueillir ?* — « Jusqu’à 26 personnes d’avril à mi-octobre, dont 14
       en lits doubles, et jusqu’à 21 le reste de l’année. Au-delà de nos deux hébergements, des chambres
       supplémentaires s’ouvrent sur demande. [Parlez-nous de votre groupe](/contact/?objet=groupe#ecrire). »
    5. *Peut-on réserver plusieurs hébergements, ou tout le domaine ?* — « Oui, sur devis. Deux familles qui
       partent ensemble, un anniversaire qui réunit tout le monde, un petit séminaire : on vous prépare une
       proposition pour plusieurs hébergements ou pour le domaine entier. [Demander un
       devis](/contact/?objet=domaine#ecrire). »

    Numbers and season bounds come from rule 1; the English text is in §6.3.
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.
12. **`privatisation` FAQ** (Le Domaine): « Combien de personnes en privatisant ? » → « Jusqu’à 26 personnes
    d’avril à mi-octobre, 21 le reste de l’année. Vous êtes alors seuls sur les 13 hectares. » ; « À quelle
    période ? » → « Toute l’année. D’avril à mi-octobre, l’Estiva s’ajoute à La Granja et aux chambres
    supplémentaires. » ; « Proposez-vous des prestations pour les groupes ? » ends with « [Demander un
    devis](/contact/?objet=domaine#ecrire) ».
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.
13. **`enfants` FAQ**: « Le domaine convient-il aux jeunes enfants ? » → « Oui : les enfants entrent dans les
    enclos, le gîte a une salle de jeux et une chaise haute, un lit bébé est proposé sur demande, et le
    domaine est sans circulation. » ; « Faut-il apporter le matériel de bébé ? » → « Un lit bébé vous est
    proposé sur demande, avec supplément, et une chaise haute vous attend à La Granja. Prévenez-nous à la
    réservation. »
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.
14. **`gite` and `lodge` FAQs** gain « Peut-on venir à plus de dix ? » (La Granja) / « Peut-on venir à plus
    de cinq ? » (L’Estiva) → « Oui : avec l’autre hébergement et des chambres supplémentaires, le domaine
    accueille jusqu’à 26 personnes. [Demandez-nous un devis](/contact/?objet=groupe#ecrire). » The number in
    the question is the lodging's own capacity, read from the facts.
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.
15. **`acces` FAQ** gains « Peut-on venir à moto ou à vélo ? » with the answer of rule 11.1 and the moto
    sentence of 11.2 joined.
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.
16. A FAQ answer may hold a link (rules 11, 12, 14). The visible FAQ renders it as a link; the `FAQPage`
    JSON-LD keeps its text without the markup (`acceptedAnswer.text` is plain text).
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.

### D. Le Domaine, Réserver, footer

17. **Le Domaine › Privatiser le domaine** (FR page 317 and EN): the first paragraph's « quinze personnes,
    jusqu’à vingt sur demande, seules sur treize hectares. Possible d’avril à mi-octobre — le reste de
    l’année, La Granja seule vous laisse de toute façon seuls sur le domaine. » becomes « jusqu’à vingt-six
    personnes d’avril à mi-octobre, vingt et une le reste de l’année, seules sur treize hectares. » The
    second paragraph's « écrivez-nous pour un devis — nous répondons directement, sans intermédiaire » loses
    its mail link; a button **Demander un devis** (site button style) follows the paragraph, to
    `/contact/?objet=domaine#ecrire`.
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.
18. **Réserver** (FR and EN), above the booking engine, one line: « Plusieurs hébergements, un groupe, tout le
    domaine ? [Demandez-nous un devis](/contact/?objet=groupe#ecrire). »
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.
19. **Footer** (template part, every page): a « Nous écrire » / « Write to us » entry in the practical links,
    to `/contact/#ecrire` (EN `/en/contact/#ecrire`).
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.

### E. The contact form

20. **Where.** On Accès & contact (FR and EN), under the four cards and before « En voiture », a section
    with id `ecrire`: eyebrow « Nous écrire », heading « Une question, un projet à plusieurs ? », line « Dites-nous
    tout. C’est Sophie ou Adrien qui lit votre message et vous répond. », then the form.
21. **Fields**, in this order:
    - **Votre demande** — three choice chips, one always selected: « Une question » (`question`, default),
      « Un séjour à plusieurs » (`group`), « Tout le domaine » (`estate`).
    - **Prénom** and **Nom** — both required, 1–80 characters each.
    - **E-mail** — required, a valid address. **Téléphone** — optional, 8–20 characters among digits, spaces,
      `+ ( ) . -`.
    - **Arrivée**, **Départ**, **Combien serez-vous ?** — shown only for `group` and `estate` (they fold
      open under the chips), all optional. Arrival not before today (Europe/Paris); departure after
      arrival; a whole number 1–99.
    - **Votre message** — required, 2–2 000 characters. Its placeholder follows the choice: « Votre
      question… », « Qui vient, pour quelle occasion, ce dont vous avez envie… », « Votre projet :
      retrouvailles, anniversaire, séminaire… ».
    - Under the fields: « Vos coordonnées servent uniquement à vous répondre. », then the **Envoyer** button.
22. **Above 26 people** the form does not refuse: a hint under the field reads « Au-delà de 26, dites-nous en
    un peu plus dans le message : on regarde ensemble ce qui est possible. » The number shown is
    `capacite_saison`, passed to the form by the site.
23. **Pre-selection.** `?objet=question|groupe|domaine` on the page URL selects the matching chip (and opens
    the dates for the last two); an unknown value is ignored. Every link of rules 11–19 uses it.
24. **Errors** appear under the field, the first faulty field takes the focus, nothing is lost:
    « Votre prénom, pour qu’on sache à qui l’on écrit. » · « Votre nom aussi, s’il vous plaît. » · « Cette
    adresse ne semble pas complète : vérifiez-la, c’est là que part notre réponse. » · « Ce numéro ne
    ressemble pas à un téléphone : laissez-le vide si vous préférez. » · « Cette date est déjà passée. » ·
    « Le départ doit suivre l’arrivée. » · « Entre 1 et 99 personnes. » · « Des lettres, des espaces, des traits
    d’union, des apostrophes ou des points uniquement. » (a name holding other characters) · « Cette date n’est pas valide. » · « Un petit mot, même court, et
    c’est parti. » The browser checks are a convenience; GuestFlow re-checks everything (rule 28) and its
    refusals are shown at the same place, in the page's language.
25. **Sending.** The button reads « Vérification… » while the anti-bot proof finishes (rule 29), then
    « Envoi… ». On success the form is replaced by: eyebrow « Message envoyé », « Merci, c’est bien arrivé »,
    « Merci {prénom}. Nous vous répondons très vite, à {e-mail}. », and a « Écrire un autre message » button
    that brings back an empty form. On a network or server failure: « Le message n’est pas parti. Réessayez,
    ou écrivez-nous à {contact e-mail}. » with the form intact.
26. **Without JavaScript** the form cannot prove it is not a bot (rule 29): a `<noscript>` line replaces it,
    « Pour nous écrire, utilisez l’adresse {contact e-mail} ou appelez le {téléphone}. » The four cards above
    already carry both.
27. **No automatic reply** is sent to the visitor; the confirmation screen is the acknowledgment. This keeps
    the form from being usable to send mail to a third party.

### F. GuestFlow relays the message

28. **Endpoint.** `POST /public/v1/contact-messages` (plugin `website-booking`), API key as every public
    route, relayed by the WordPress connector. GuestFlow validates every field of rule 21 with the same
    bounds (`publicInputValidation`) and answers `422 VALIDATION_FAILED` with bilingual messages
    (`publicLabels`) naming the field.
29. **Anti-bot, the booking request's own.** The message carries the `challenge` and `nonce` of
    `specs/site/public-request-abuse-and-grouping.md` rules 1–5b — same `GET /public/v1/booking-requests/
    challenge`, same proof check (adaptive difficulty per address, minimum fill time, single use) — and
    the honeypot field. The proof is required **from the first message**, without waiting for the booking
    route's « proof enforced » latch: only a connector that solves challenges (1.29.0+) ships the form. A separate per-visitor limiter, **5 messages per hour per IP** (IPv6 /64), so a
    contact message never spends the booking budget and the reverse. **At most 3 messages per normalised
    e-mail per 24 h**; beyond: `429` « Plusieurs messages sont déjà arrivés de cette adresse. Nous vous
    répondons rapidement. » No global or per-key counter (abuse spec rule 8).
30. **E-mailed, never stored.** An accepted message is e-mailed **at once** to the
    operator's notification address (`notificationSettings().explicitRecipientEmail`, the « Activer les
    notifications par email » switch applies as for every operator e-mail):
    - **Subject**: « Site — {Une question | Séjour à plusieurs | Tout le domaine} — {Prénom Nom}{, N pers.}{, du
      JJ/MM au JJ/MM} ».
    - **Body**: the choice, name, e-mail, phone, dates, number of people, the message verbatim, the site
      language, the date and time received.
    - **Reply-To**: the visitor's e-mail, so « Répondre » writes to them.
    - Messages are not grouped into a digest: each is its own thread. The bounds of rule 29 cap the volume.
31. **The e-mail is the only copy** (Adrien, 2026-11-30): GuestFlow keeps no message, no name, no address.
    Hence the answer follows the e-mail: when it cannot leave (notifications off, SMTP not configured or
    failing, no notification address), the endpoint answers `503 CONTACT_UNAVAILABLE` and the visitor sees
    the failure message of rule 25 with the contact address, never a success that would lose their words.
    The per-e-mail limit of rule 29 is counted on a keyed hash of the normalised address and the time
    alone (`HMAC-SHA-256` with the plugin secret), deleted after 24 hours. The place is taken **before** the
    send and given back when the e-mail does not leave, so messages sent at once cannot pass the count
    together.
    *(Added 2026-12-09, loop dec2 site-b1 — by design.)* Only the per-e-mail place is given back on that `503`: the
    per-visitor limiter of rule 29 refunds a `422` alone, like the booking request's (D18). A visitor who retries five
    times in an hour during an outage reads the `429` wording on the sixth attempt; nothing was kept and the failure
    line with the contact address was shown before. Accepted, not coded.
32. Nothing is shown in GuestFlow's interface: the operator reads and answers the messages in their
    mailbox.

    > **Sans test** — absence of a screen: no client file is touched by this change, which the diff itself shows.
33. **Read-only mode.** While the instance is read-only (`closedWhenReadOnly`), the endpoint refuses like
    the booking request does, and the form shows the failure message of rule 25.

### G. WordPress connector and site

34. **Connector (generic).** `guestflow-booking` gains a `[guestflow_contact]` shortcode: the form of rules
    21–27, its REST proxy route (`POST /wp-json/guestflow/v1/contact-messages`), the proof-of-work it already
    ships for the booking drawer (`assets/pow.js`, `pow-worker.js`, fetched once the form is in view or
    touched — abuse spec rule 29), French and English strings in its catalogue. Attributes: `capacity`
    (rule 22 hint; no hint when absent), `email` and `phone` (rules 25–26). Its markup uses neutral
    `gf-contact-form__*` classes and no colour of its own beyond the plugin's defaults; the site styles it.
35. **Site (Solio-specific).** `gf-contact.php` styles the form to the mock-up (chips, two-column rows that
    stack under 600 px, 46 px fields, 16 px inputs so iOS does not zoom, ochre button). The contact pages hold
    `[guestflow_contact capacity="…" …]`, the values read from the facts by a small `[solio_contact]`
    wrapper so no number is typed in the page.
> **Sans test** — code du dépôt `solio-site`, couvert par son `tests/welcome-badges-groups-contact.test.js` et vérifié en exécutant le PHP ; contenu des pages posé par le script de déploiement et mesuré en ligne.

**Edge cases:**
- `?objet=` absent or unknown → « Une question », dates folded.
- Group chosen, dates filled, then « Une question » chosen → dates folded and **not sent**.
- Same visitor submits twice quickly → the second needs a new challenge (single use); two messages arrive
  if both are valid (no merge — they are messages, not quotes).
- SMTP not configured, notifications off or the send failing → `503 CONTACT_UNAVAILABLE`, nothing kept, the
  visitor sees the failure message with the contact e-mail address (rule 31).
- Connector older than the release (site not yet updated) → the shortcode is unknown and WordPress would
  print it raw: the deployment refuses to place it until the connector is at the new version (§7).
- English page → every label, error and the e-mail's « Langue : anglais » line follow `/en/`.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/plugins/website-booking/routes/` | `server/src/plugins/website-booking/routes/contactMessages.js` | C | `POST /` → limiter, `closedWhenReadOnly`, `requireProof`, controller (rules 28–29, 33). |
| `server/src/plugins/website-booking/routes/` | `server/src/plugins/website-booking/routes/index.js` | T | Mounts `/contact-messages` under `/public/v1`. |
| `server/src/plugins/website-booking/controllers/` | `server/src/plugins/website-booking/controllers/publicContactMessageController.js` | C | Validate, per-e-mail limit, e-mail the operator, answer from the send's outcome (28–31). |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/contactMessages.js` | C | Pure: input normalisation/validation, subject and body building (rules 21, 30). Unit-tested. |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/requestStore.js` | T | `public_contact_log` table: record and count a keyed e-mail hash in 24 h, purge older rows (29, 31). |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/index.js`, `server/src/plugins/website-booking/manifest.json` | T | Migration, route, purge of the 24-hour log on each write; version **1.11.0** (SDK **2.49.0**: `notifySiteContactMessage` and `contactMessageLimiter` join the core-module contract), changelog FR incl. « Demande le SDK 2.49.0 de GuestFlow. » |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/publicInputValidation.js` | T | Shared bounds for name / e-mail / phone / dates / message reused by the contact form. |
| `server/src/domains/devis/utils/` | `server/src/domains/catalogue/utils/publicLabels.js` | T | `contactTooManyForEmail`, `contactUnavailable`, `tooManyContactMessages`, field messages of rule 24 under `contactErrors` (fr + en). |
| `server/src/domains/emails/utils/` | `server/src/domains/settings/utils/emailService.js` | T | `send({ …, replyTo })`: own SMTP sets `replyTo`; shared platform sender uses it in place of its default (rule 30). |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/notificationService.js` | T | `notifySiteContactMessage(message)` → `{ sent, skipped? }`, through the same recipient / switch / SMTP checks as `notifyOperator`, with Reply-To; the caller turns any `skipped` or error into `503` (31). |
| `server/src/middleware/` | `server/src/domains/catalogue/utils/rateLimiters.js` (exposed to plugins as `rateLimiters`) | T | `contactMessageLimiter`, 5/hour per visitor IP (/64 for IPv6), same key function as `bookingRequestLimiter`. |
| `server/src/database.js` | — | — | (none — the table is a plugin migration) |

### 4.2 Client side (`client/src/`)

None (rule 32).

### 4.3 WordPress connector (`integrations/wordpress/guestflow-booking/`) — version 1.29.0

| File | T/C | Responsibility |
|---|---|---|
| `integrations/wordpress/guestflow-booking/includes/class-gf-shortcodes.php` | T | `[guestflow_contact]` server render: section markup, chips, fields, `noscript`, data attributes. |
| `integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php` | T | `POST /contact-messages` → GuestFlow, visitor IP relayed as for booking requests. |
| `integrations/wordpress/guestflow-booking/assets/contact-form.js` | C | Chips + fold, `?objet=` pre-selection, field checks, proof (reuses `integrations/wordpress/guestflow-booking/assets/pow.js`), send, success/failure states. |
| `integrations/wordpress/guestflow-booking/assets/contact-form.css` | C | Neutral structural styles. |
| `integrations/wordpress/guestflow-booking/languages/` | T | FR/EN strings. |
| `integrations/wordpress/guestflow-booking/readme.txt`, `integrations/wordpress/guestflow-booking/guestflow-booking.php` | T | Version, changelog. |

### 4.4 Site (`solio-site`, Solio-specific)

| File | T/C | Responsibility |
|---|---|---|
| `integrations/wordpress/solio-site/mu-plugins/gf-seo-facts.php` | T | Rules 1–4, FAQ `accueil` + edits of rules 12–15 (fr + en), links in answers. |
| `integrations/wordpress/solio-site/mu-plugins/gf-seo-blocks.php` | T | FAQ link rendering (16); `[solio_accueil_badges]` (5–9); `[solio_contact]` wrapper (35). |
| `integrations/wordpress/solio-site/mu-plugins/gf-seo-schema.php` | T | `FAQPage` on the home page; answer text without markup (16). |
| `integrations/wordpress/solio-site/mu-plugins/gf-seo-indexation.php` | T | `integrations/wordpress/solio-site/llms.txt` capacity line, shed and tools, baby equipment. |
| `integrations/wordpress/solio-site/mu-plugins/gf-site-style.php` | T | Medallion section styles (8). |
| `integrations/wordpress/solio-site/mu-plugins/gf-contact.php` | T | Form styles (35). |
| `integrations/wordpress/solio-site/template-parts/footer.html` | T | « Nous écrire » (19). |
| `assets/badges/*.webp` | C | The three images (7), copied to the WordPress uploads folder (`gf/badges`). |
| `integrations/wordpress/solio-site/rapports/2026-11-30-…-deploy/deploy.sh` | C | Controlled deployment (§7), not versioned, like the bath deployment. |
| `server/src/tests/*.test.js` | T/C | Facts, FAQ keys, badges shortcode, contact wrapper. |

### 4.5 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| POST | `/public/v1/contact-messages` | `{ subject: 'question'\|'group'\|'estate', firstName, lastName, email, phone?, arrival?, departure?, guests?, message, language: 'fr'\|'en', website (honeypot), challenge, nonce }` | `201 { data: { received: true } }` once the e-mail has left | API key. `422 VALIDATION_FAILED` (`details[].field`), `403 CHALLENGE_INVALID`, `429 TOO_MANY_REQUESTS` (per IP or per e-mail), `503 CONTACT_UNAVAILABLE` (e-mail could not leave, rule 31), `503` read-only. `arrival`/`departure`/`guests` ignored unless `subject` ≠ `question`. Honeypot filled → `201` and nothing stored or sent. |
| POST | `/wp-json/guestflow/v1/contact-messages` | as above, minus API key | as above | WordPress proxy, nonce-checked like the other proxy routes. |

Additive: no existing consumer of `/public/v1` changes — a minor version (Y), not X.

---

## 5. Data model

Plugin migration `contact_log_v1` (website-booking):

```
public_contact_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,        -- ISO UTC
  emailKey TEXT NOT NULL   -- HMAC-SHA-256(plugin secret = the proof-of-work secret, 'contact-email:' + normalised e-mail), never the address
)
INDEX (emailKey, at)
```

Rows older than 24 hours are deleted on each write. No message, name or address is stored (rule 31).
New table only; nothing existing is touched.

## 6. UI / UX

### 6.1 Site

As the validated mock-up: medallions section after the two lodgings block (rules 5–10), home FAQ at the bottom
(11), Le Domaine button (17), Réserver line (18), footer entry (19), contact section (20–27).

**Responsive:** medallions 3 per row ≥ 900 px, one per row ≤ 600 px (260 px), two-plus-one is avoided
between 600 and 900 px by keeping three narrower columns (medallion 200 px) down to 640 px. Form rows
(prénom/nom, e-mail/téléphone, arrivée/départ) side by side from 600 px, stacked below; chips wrap;
touch targets ≥ 44 px; inputs 16 px (no iOS zoom); no horizontal scroll. Motion: the dates fold opens in
350 ms with a soft ease, none under `prefers-reduced-motion`.

### 6.2 GuestFlow

No screen changes (rule 32).

### 6.3 English copy

- Section (no eyebrow since 2026-12-04): heading « By motorbike, by bike, with family or with the whole
  tribe ». « Motorbike & bike » — « A secure shed for bikes and motorbikes » · « Tools for small repairs:
  spanners, compressor… » · « The roads of green Ardèche from the estate » · « A quiet estate to unwind
  after the ride ». « Children & babies » — « A welcome for babies (cot, high chair, equipment) » ·
  « Equipment and spaces suited to children » · « Family stays » · « An estate designed for young and old ».
  « Groups & friends » — « All generations: families, grandparents, children, cousins… » · « Groups of
  friends: reunions, weekends, shared moments » · « A natural setting: get together, slow down, enjoy » ·
  « Up to 26 people: a capacity that adapts to your requests ».
- FAQ: « Can we come by bike? » — « Yes, gladly. Your bikes spend the night in a secure shed, and we have
  what it takes for small repairs: spanners, a compressor, enough to tighten or pump up before you set off
  again. Just let us know you are arriving by bike. » · « And by motorbike? » — « Same welcome: motorbikes
  sleep in the secure shed too, and spanners and compressor are yours to use. » · « Is the estate good for
  children? » — « It is their playground. They go into the enclosures, feed the goats and donkeys, and not a
  single car drives on the thirteen hectares. » · « How many people can you host? » — « Up to 26 from April
  to mid-October, 14 of them in double beds, and up to 21 the rest of the year. Beyond our two places to
  stay, extra rooms open on request. Tell us about your group. » · « Can we book several places, or the
  whole estate? » — « Yes, by quotation. Two families travelling together, a birthday that gathers
  everyone, a small seminar: we prepare an offer for several places or the whole estate. Ask for a
  quote. »
- Form: « Write to us » · « A question, a plan for several of you? » · « Tell us everything. Sophie or
  Adrien reads your message and replies. » · chips « A question », « A stay for several », « The whole
  estate » · « First name », « Last name », « E-mail », « Phone (optional) », « Arrival (if you know) »,
  « Departure », « How many of you? (roughly) », « Your message » · « Your details are only used to reply
  to you. » · « Send » · « Message sent » / « Thank you, it arrived » / « Thank you {first name}. We will
  reply very soon, at {e-mail}. » · the errors of rule 24 translated in the connector's catalogue.

## 7. Test plan

### Server unit tests
- [ ] `plugins/website-booking/tests/public-contact-messages.unit.test.js` — validation bounds and the
      `question` case dropping dates (21, 28); honeypot; per-e-mail limit on the keyed hash, rows gone after 24 h
      and no address in the table (29, 31); e-mailed with Reply-To and the subject format (30); `503
      CONTACT_UNAVAILABLE` when notifications are off, SMTP missing or the send throws (31); read-only refusal (33).
- [ ] `tests/public-contact-guests-wording.unit.test.js` — the guests refusal reads « Entre 1 et 99 personnes. » / « Between 1 and 99 people. » (24, 3 cases).
- [ ] `tests/email-service-reply-to.unit.test.js` — `replyTo` on own SMTP and on the platform sender.
- [ ] Plugin version checks: `node scripts/check-plugin-versions.mjs --base origin/master`, the SDK-line tests,
      `check-spec-coverage`.

### WordPress connector
- [ ] Shortcode renders server-side with `noscript`, `?objet=` pre-selection, proxy relays IP; plugin tests of
      the repository (version and changelog checks).

### Site (`solio-site`, `node --test tests/*.test.js`, `php -l`)
- [ ] Facts: no `capacite_totale` / `capacite_max_demande` left; FAQ `accueil` has 5 FR + 5 EN entries;
      no « couchage », « hangar fermé », « sans supplément » in any text.
- [ ] `[solio_accueil_badges]` output: three `<h3>` inside the medallions, `alt` in the page language.
- [ ] `FAQPage` on the home page, answers without HTML.

### Manual verification (staging render, then production after deployment)
- [ ] Home FR/EN at 1280, 900 and 375 px: medallions, FAQ; no horizontal scroll.
- [ ] Contact: send each of the three choices; errors; > 26 hint; `?objet=domaine` from Le Domaine and from
      the privatisation FAQ; success screen; the e-mail received with « Répondre » to the visitor; the
      failure message when SMTP is off on a dev instance.
- [ ] Read-only and SMTP-off paths on a dev instance.
- [ ] Measured online: marker counts in the rendered pages, read from the container (a merge deploys
      nothing on this site — no rule is « done » on merge).

### Deployment order
1. GuestFlow release (website-booking 1.11.0 + core) and connector 1.29.0 published; Adrien installs GuestFlow;
   the connector updates itself on the site.
2. `solio-site` PR merged; `deploy.sh`: refuses if the connector is below 1.29.0; backs up the mu-plugins and
   each page it edits; refuses a page whose content changed since measured (md5); copies the images; writes the
   shortcodes and texts; purges the page cache; measures the result.

## 8. Out of scope

- The booking engine: 26 people are not bookable online; beyond the two places to stay, it is a quote.
- Describing the extra rooms, or a page for them.
- Any label (Accueil Vélo or other), and any third-party logo.
- An automatic reply to the visitor; keeping, listing or answering messages inside GuestFlow; turning a message into a devis.
- A push notification for contact messages.
- Aligning Booking, Airbnb and the other platforms with 26 / 21.
- A captcha of any kind.

## 9. Open questions

- Q: Pictograms — style, number, title placement?
  - A (2026-11-30): three medallions from Adrien's drawings, graded to the palette, title as HTML inside the
    medallion.
- Q: Home FAQ, where messages go, which links, English?
  - A (2026-11-30): 5-question FAQ at the bottom of the home page; relayed by GuestFlow; links on Le Domaine,
    privatisation FAQ, lodging FAQs, Réserver, footer; everything in English too.
- Q: The cot and the high chair?
  - A (2026-11-30): cot on request at extra cost; high chair available at La Granja.
- Q: Without JavaScript? Where does the operator read the messages?
  - A (2026-11-30): without JavaScript, the contact e-mail and phone replace the form; messages go by e-mail
    only, nothing kept in GuestFlow (rules 26, 31, 32).
