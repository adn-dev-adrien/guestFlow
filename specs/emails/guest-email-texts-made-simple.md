# Guest email texts made simple — one page in send order, live preview, arrival facts, one file

| Field | Value |
|---|---|
| **Status** | Implemented (2026-10-08; rules 41–45 on 2026-10-19; rules 53–57 on 2026-12-02) |
| **Branch** | `feature/email-texts-made-simple` (from `inte/plugins`) |
| **Created** | 2026-10-08 |
| **Author** | Adrien |
| **Related PR** | — (target `inte/plugins`) |
| **Parent** | [`specs/plugins/plugins-phase-p-productisation.md`](../plugins/plugins-phase-p-productisation.md) — texts as data (stay texts, mentions) |
| **Summary for review** | [`docs/specs/2026-10-08-guest-email-texts-made-simple.html`](../../docs/specs/2026-10-08-guest-email-texts-made-simple.html); rules 53–57: [`docs/specs/2026-12-02-every-email-one-page.html`](../../docs/specs/2026-12-02-every-email-one-page.html) |

---

## 1. Context

Phase P made every sentence of the guest emails data. Writing them is still hard for a new customer.
Measured on `inte/plugins` at 4a5a66ae:

- **Text is typed in five places.**
  - Email templates (`EmailTemplatesPage.jsx`, raw textarea).
  - Stay texts (`settings/EmailTextsSettingsPage.jsx`, 30 keys × FR/EN).
  - Per-property overrides (`PropertyStayTexts.jsx`).
  - The per-property hook, reachable only from inside the J-7 template dialog (`PropertyHooksEditor.jsx`).
  - Mentions (`MentionEditor.jsx`).
- **The variable chips are a client constant.** `VARIABLE_BUTTONS` has about 30 tokens. The sequence
  templates use about 40 more that have no chip.
- **The two editors disagree on bad tokens.** An unknown token is dropped silently in a template but
  refused with a 422 in a stay text.
- **A full email is previewed only in the manual send dialog**, and only as saved. No preview while
  editing, no test send.
- **The neutral J-2 has no address, no way in, no Wi-Fi.** No property field holds them. A new
  customer's arrival email says nothing practical.
- **Empty settings leak into sentences.** An empty company phone renders « appelez-nous au . ».

**Competitors (research 2026-10-08):**

| Product | What they do | What GuestFlow takes from it |
|---|---|---|
| Smoobu, Superhote, Hostfully, Amenitiz | Working default messages on day one | Same |
| Lodgify | Filled once per property: arrival, door, Wi-Fi, rules | Same |
| Elloha | No variable syntax; split screen with a live preview | Same |
| Hospitable | Preview on a real reservation | Same |
| Guesty | Per-add-on sentences through conditions | GuestFlow's mentions already do more |

No competitor documents a file import/export of its texts, a test send or an automatic translation of
templates.

## 2. Goal

A new owner fills a few facts per property and gets complete, correct emails without writing anything.
Changing a sentence happens on one page, in the order the guest receives the emails, with the real
email shown beside the text. The whole wording can also go out and come back as one spreadsheet file.

## 3. Functional rules

### 3.A Arrival facts per property

1. Each property has arrival facts:
   - address (one line);
   - map link (optional; built from the address when empty);
   - how to get in, as free text FR/EN;
   - the key-box or door code (optional);
   - ~~Wi-Fi network and Wi-Fi password (optional).~~ *Amended 2026-12-26 (settings-3):* no longer asked; see `specs/settings/settings-fewer-fields.md` rule 25.
2. The code is a secret (the Wi-Fi password was one too until settings-3, `specs/settings/settings-fewer-fields.md` rule 25). They are stored encrypted (`ENCRYPTED_COLUMNS` rule of
   CLAUDE.md §8) and never logged. They are shown masked in the property form (`MaskedTextField`).
3. The server composes three paragraphs from these facts: `addressParagraph`, `accessParagraph`,
   `wifiParagraph`. Each is FR/EN, from new stay-text keys with neutral defaults. A paragraph whose
   facts are empty is omitted.
4. The neutral J-2 places these paragraphs. **A database migrated by phase P (Solio) keeps its J-2
   unchanged.** Its stay texts already say all this, and its properties have no arrival facts, so the
   paragraphs are empty.
5. When a property declares a gate code through the `gate-access` plugin, the access paragraph does not
   repeat it.

   *2026-10-08:* the stay-text keys are those named in rule 3; in the templates the paragraphs are the
   variables `addressParagraph`, `accessParagraph` and `arrivalWifiParagraph` (with `has…` flags), because
   `wifiParagraph` already means « pas de wifi » in Solio's stored J-7. The map link, when not typed, is a
   Google Maps search on the address. A gate code is « declared » when the stay's `hasGateAccess` flag is
   true (the plugin is live and the stay has a key): the access paragraph then drops the key-box code and
   keeps the free text. An empty English « accès » sends the French (rule 14).

   *2026-10-17:* a property without an address of its own takes the company's (Paramètres ›
   Établissement): in `addressParagraph`, and in `{{propertyAddress}}`, which until now always rendered
   empty. No stored template of Solio uses either, so its emails do not move.

### 3.B Missing facts are computed, not guessed

6. `GET /api/email-readiness` lists what would render badly, per email and per property, with a link
   target for each item. It checks:
   - company name, company phone, sender name;
   - the property's article (never confirmed);
   - address and access missing on a property that has a future stay;
   - a mention or a stay text with FR but no EN;
   - an unknown token in a stored template.
7. The page « Textes des emails » opens on this list when it is not empty. The onboarding wizard shows
   it on its last step. The dashboard shows one alert « Emails incomplets » while an item concerns a
   stay in the next 14 days.
   > **2026-10-18 (code review m6):** the alert reads `GET /api/email-readiness`, an admin route: the
   > dashboard loads it for an admin only, so an accountant's dashboard no longer gets a 403.
8. A sentence that depends on an empty setting is omitted, never printed with a hole. This covers the
   company phone, the Google review link and Instagram.

   *2026-10-08:* « never confirmed » is the new column `properties.nameArticleConfirmed`. Every property
   that exists when the column is added counts as confirmed (it was saved through its form); afterwards a
   property is confirmed when a form sends its `nameArticle` — so only a property created by the
   assistant without a choice is listed. « Sender name » is missing when neither the sender name nor the
   company name is set. Each item carries a router target (`path`, `search`, `hash`). For the phone, the
   neutral templates (fresh databases only) wrap the sentence in the new flag `hasCompanyPhone`; the
   review and Instagram sentences were already conditional.

   *2026-10-17 (rule 6, review of PR #693):* ask the least configuration possible. A fact is listed only
   when a stored, enabled template uses it: the address when one uses `addressParagraph`,
   `hasAddressParagraph` or `propertyAddress` (and the company has no address either); the access when
   one uses `accessParagraph` / `hasAccessParagraph`; the Wi-Fi (new check) when one uses
   `arrivalWifiParagraph` / `hasArrivalWifiParagraph` and the property has Wi-Fi; the phone only when a
   template prints `{{companyPhone}}` outside a `{{#if hasCompanyPhone}}` block; the company name and the
   sender name only when a template names them. Solio's J-2 writes its address by hand, so Solio gets no
   item and no dashboard alert; a new instance's neutral J-2 keeps every check. A French without English
   is listed only for a sentence a template places (rule 25), and counts for the dashboard only when a
   stay within 14 days is written to in English.

   *2026-10-17 bis:* when a template places the address and a property has none of its own while the
   company has one, the list says so once, never as urgent and never on the dashboard: « Adresse —
   <logement> : celle de l'entreprise est utilisée », linked to the property, so a company domiciled
   elsewhere notices. Solio's templates never place the address, so its list stays empty.

### 3.C One page, in send order

9. Paramètres › « Textes des emails » becomes the single editing page. It shows one section per email,
   in send order:
   1. Confirmation;
   2. Demande d'acompte / de solde;
   3. J-7;
   4. J-2;
   5. Lendemain du départ;
   6. Relances novembre / janvier;
   7. Annulation.

   Each section shows only the sentences of that email: stay texts, mentions, the per-property hook,
   and the subject. The raw template body is behind « Modifier le modèle complet ».
10. Variables are inserted by clicking chips. The chip list comes from the server per template
    (`GET /api/email-templates/:id/variables`), with a French label for each token, so every token used
    by a template has a chip. The text shows a chip as its label (« Prénom du voyageur »), not as
    `{{firstName}}`.
11. Templates, stay texts and mentions share one validation. An unknown token is refused with the same
    422 and the same message everywhere.

    *2026-10-17:* a subject line offers only the variables of every email (guest, property, company)
    and those it already uses — no paragraph, no condition; the full list made the field unreadable.

    *2026-10-08:* the validator also refuses a `{{…}}` whose name is not a plain identifier (a space, an
    accent): the renderer would have left it as literal braces. A template validates against the whole
    catalogue plus every registered plugin's names; the chips are scoped to its email.

    *2026-10-17:* a known variable used where it means nothing is refused by its label (« Variable non
    disponible ici : Prix »); only a name nobody knows is shown raw. A subject line offers only the
    variables of every email and those it already uses.

    *Reading of 2026-11-05 (audit R24-I4):* a label is one the catalogue holds as its own. A name only an
    object's prototype carries (`constructor`, `toString`, `__proto__`…) is a name nobody knows: « Variable
    inconnue : {{constructor}} », never the text of a native function; its chip, on a stay text or a mention,
    is labelled by the name itself. Test: `tests/template-token-prototype-names.unit.test.js`.
12. The former entry points stay as links to the right section of the page: the template list, the J-7
    property-hook dialog and the property's « Textes » block.

    *2026-10-08:* the template list answers each row's `textsSection`; a shipped template's dialog links to
    it (the J-7's « Accroche par logement » editor is replaced by that link). The property's Séjour tab
    keeps a « Textes » card linking to `?propertyId=<id>#j7`, and its « Arrivée » block links to `#j2`. The
    hook endpoints `/api/properties/email-hooks` stay (specs/settings/settings-rationalization.md rule 17c); the
    page writes hooks through `PUT /api/email-texts`.

### 3.D Live preview and test send

13. Beside the text (below it on mobile), the full email is rendered by the server, debounced, from the
    draft being typed: `POST /api/emails/preview` with `{ templateId, draft, reservationId?, language }`.
    The default reservation is the next upcoming stay that receives this email. A selector picks another
    one, or « Exemple » (a sample stay).
    > **2026-10-23 (review of inte/plugins):** the preview always shows the latest draft. A request
    > made for an older draft that answers after a newer one began — its rendering or its refusal
    > (rule 41) — is dropped, never shown.
    > **2026-11-11 (shadow trial of 4.0.0, E2E flake under load):** the rolled-back transaction of the preview is `IMMEDIATE`: it
    > takes the write lock up front and waits for the busy timeout when another connection writes, instead of failing at once
    > with `SQLITE_BUSY` (a deferred read-then-write transaction cannot upgrade after a concurrent commit) and answering 500.
    > Test: `email-draft-preview-concurrent-writer.unit.test.js`.
14. Language FR/EN is a toggle on the preview. An empty EN text falls back to the FR text, and the
    preview says so (« Texte anglais manquant : le français sera envoyé »).
15. « M'envoyer un test » sends the previewed email to the company address. The subject is prefixed
    « [Test] ». Nothing is recorded in the email history or on the reservation.

    *2026-10-08:* the draft is written inside a database transaction that is always rolled back, so the
    preview runs the real send path on the data as it would be saved, and nothing persists; « Exemple » is
    a sample stay (Camille Exemple, 2 adults, 3 nights from today + 9) inserted the same way. The stays
    offered are those that receive the email: upcoming for the stay emails, ending from yesterday for the
    J+1, past for the season emails, cancelled for the cancellation notice. The email is shown as the
    plain text it is sent as, not in an iframe. Rule 14's fallback cannot change how stored texts render:
    Solio's golden fixture holds a French hook without English, which has always been left out of the
    English email. So an empty English template or « accès » sends the French (« le français sera
    envoyé »), and any other sentence without its English is absent from the English email, which the
    preview says (« Texte anglais manquant : phrase absente de l'email anglais ») and the readiness list
    reports. The company address is `companyEmail`, else the sender address; without either the test is
    refused, naming Paramètres › Établissement.

    *2026-10-17:* the test goes through the account mailer of specs/hosting/hosting-h2-account-security.md, so a
    development instance with `GUESTFLOW_MAIL_OUTBOX` writes it to the mail catcher instead of SMTP. The
    preview renders again after every save or import.

### 3.E One file out, one file in

16. « Exporter les textes » downloads one CSV (UTF-8 with BOM, `;` separator, opens directly in Excel and
    LibreOffice). There is one row per text. Columns: `email`, `clé`, `description`, `français`,
    `english`, `texte par défaut (FR)`. The file covers subjects, stay texts, mentions (offer and
    confirmation), property hooks and arrival free texts. Secrets are never exported.
17. « Importer » reads the same file back. It applies in one transaction and shows the changes before
    they are saved: « 12 textes modifiés, 0 refusé ». A row whose key is unknown, or whose text holds an
    unknown token, is refused with its line number, and nothing is saved until the owner confirms. An
    empty cell means « garder le texte actuel ». The literal `-` means « vider ».
18. The parser and the one-transaction import reuse the translation catalogue's mechanism
    (`utils/translationCsv.js`, `specs/site/translation-catalogue.md`).

    *2026-10-08:* the `clé` column holds one key space, shared with the page and the preview draft:
    `subject:<stableKey>`, `text:<key>`, `text:<key>@<propertyId>`, `mention:<id>:offer|booked`,
    `hook:<propertyId>`, `access:<propertyId>`. The line number is the spreadsheet row (header = 1), not
    the text line a multi-line cell would shift. At confirmation the accepted rows are written in one
    transaction and the refused ones are ignored (summary: « N textes modifiés, M refusés »). A key listed
    twice is refused on its second row; a subject cannot be emptied.

    *2026-10-17 (rule 17):* the summary shows both languages of each changed row as they will read once
    saved, the changed one in bold.

### 3.F English without retyping

19. « Traduire les textes manquants » fills every empty EN field from its FR text through the
    translation service. Tokens are protected from translation. Each filled field is marked « traduit
    automatiquement, à relire » until it is edited or confirmed.
20. The service key is the platform's (`GUESTFLOW_TRANSLATE_API_KEY`, set by the operator), never the
    owner's. Without it, the button is not shown and nothing else changes.

    *2026-10-08:* the service is the Anthropic Messages API (`claude-sonnet-5-5`), called with plain
    `fetch`, structured output, 40 texts per request. Every `{{…}}` becomes a numbered marker before
    sending; a marker missing, repeated or invented fails the whole run, and nothing is written until every
    text came back. The marks live in `stay_text_flags`, keyed by the text key; « Relu » clears one.

    *2026-10-17:* each request gives up after 30 seconds. A text whose variables did not all come back
    is skipped and counted (« N à traduire à la main »), never written; a failed call still writes
    nothing. « Accès » is never sent to the service: it may hold a code.

### 3.G Onboarding

21. The wizard gains a step « Vos emails », before « C'est prêt ». It asks for:
    - the company phone and the sender name, pre-filled from step 1 when known;
    - the property's article, shown as a choice: « au gîte », « à la maison », « dans le chalet »…;
    - the property's address and how to get in (the Wi-Fi is no longer asked: `specs/settings/settings-fewer-fields.md` rule 25, 2026-12-26).

    Then it shows the J-2 preview of a sample stay. Every field can be skipped.

    *2026-10-08:* the article choices are the five articles a property accepts (« au », « à la »,
    « à l' », « aux », « à »), each shown with the property's name by the server; « dans le » is not one of
    them. The assistant now has five steps, and « C'est prêt » shows the readiness list.

    *2026-10-17:* every property gets its block, not only the first; a property without Wi-Fi is not
    asked for one. The address is offered from the company address typed at step 1; left as offered it
    is not copied onto the property, so it keeps following the company's.

**Edge cases:**
- Import with a different column order, or Excel's `,` separator → detected from the header row.
- Import of a file exported before a key was renamed → that row is refused, with its line number.
- A test send while SMTP is not configured → a refusal naming Paramètres › Emails, nothing queued.
- No upcoming stay → the preview uses « Exemple ».
- The translation service fails → the fields stay empty and one message is shown. No partial
  half-marked state.

### 3.H Review of 2026-10-17 (PR #693)

22. **A text never turns into a formula.** A cell starting with `=`, `+`, `-` or `@` is exported behind an
    apostrophe, which Excel and LibreOffice read as « text », and the import takes the apostrophe off. A
    cell Excel already turned into an error value (`#NAME?`, `#NOM?`, `#VALUE!`, `#VALEUR!`, `#REF!`,
    `#DIV/0!`, `#N/A`, `#NUM!`, `#NULL!`…) is refused: « Excel a transformé ce texte en formule — ligne
    N. Remettre le texte avec une apostrophe devant, puis réimporter le fichier. » The translation
    catalogue's file follows the same rule (`utils/translationCsv.js`).

    *Known edges (2026-10-17):* a text that really starts with `'=`, `'+`, `'-` or `'@` loses its
    apostrophe on import, and a French text that is exactly `-` cannot be stored through the file
    (`-` means « vider », rule 17). Both are typed on the page instead.
23. **Accents survive Excel's « CSV (point-virgule) ».** The browser reads a picked file as UTF-8 if it
    is valid UTF-8, else as Windows-1252; a file that then still holds C1 control characters
    (U+0080–U+009F, e.g. MacRoman) is refused in the browser. The server refuses a file that still holds
    « � » (U+FFFD). Both say « Fichier mal encodé : l'enregistrer en « CSV UTF-8 ». », nothing read.
    Same for the translation catalogue. The shared uploader (`FileUploadButton`) is for text files only.
24. **Every sentence an automatic email sends is in the key space.** A resource's sentence once booked
    is the key `resource:<id>` (section J-2): on the page, in the file, in the English check and in the
    translation. Option and resource names stay in the translation catalogue (Paramètres › Système),
    which the page links to: one source per text.
25. **The page shows what the stored template sends.** A sentence whose variable no stored template of
    its email places goes under a folded « Phrases non utilisées par le modèle »; the readiness list
    ignores it. A property without Wi-Fi is not asked for its network. On a phone each sentence is one
    line (its name and the start of its French, with « EN manquant » or « À relire » when due) until
    tapped, and the opened editor takes the focus: Solio's J-2 section went from about 7,000 px to
    3,400 px at 390 px. Only an enabled template counts as placing a sentence.
26. **A « recette » never emails a guest** (added 2026-10-18, code review m3). With
    `GUESTFLOW_MAIL_OUTBOX=<dir>` set and `NODE_ENV` not `production`, every email the instance would
    send — guest emails, account emails, notifications, the SMTP test — is written as one JSON file in
    `<dir>` (`to`, `subject`, `text`, `from`, `replyTo`, `at`) and no SMTP connection is opened. Nothing
    else changes: an instance without SMTP still refuses to send, and a send is still logged as sent. In
    production the variable is ignored. The safe way to try a copy of the production database is
    therefore `GUESTFLOW_MAIL_OUTBOX=/tmp/outbox npm run dev:server` (README › Recette).

### 3.I Review of 2026-10-18 (emails, start assistant)

27. **A broken variable or condition is refused at save.** The renderer passes a piece it cannot read
    through as literal text, so the guest would read it. The shared validation (rule 11) refuses, before
    any unknown name: a `{{` or `}}` without its other half, a label bracket `⟦` / `⟧` left from the
    page, a `{{#if …}}` without its `{{/if}}`, a `{{/if}}` or a `{{else}}` outside a condition, a
    condition inside a condition. Messages: « Variable incomplète : la remettre depuis les boutons. »,
    « Condition sans fin : ajouter « fin si ». », « « fin si » sans condition : le retirer. », « « sinon »
    hors d'une condition : le retirer. », « Condition dans une condition : une seule à la fois. » A text
    or a template already stored that way is listed in « À compléter » (« Texte à corriger — … »,
    « Modèle à corriger — … »). On the page a variable is one unit: the caret never stops inside
    `⟦…⟧` (it selects all of it), Backspace after it or Delete before it removes all of it, and a refusal
    is shown with `⟦ ⟧`, never with the stored braces.
    *2026-10-18 bis (review of PR #705):* a known variable in one pair of braces (« {clientFirstName} »,
    « { propertyName } ») is refused too, with « Variable incomplète : la remettre depuis les boutons. »:
    the renderer would send it as it is. Braces around any other text stay prose (« {à bientôt} »).
28. **A fresh instance asserts nothing nobody said.** A property created by the start assistant has no
    deposit (0 €) and three facts left unsaid (`properties.pendingFacts`): the deposit, whether the
    end-of-stay cleaning is included, whether bath towels are provided. While a fact is unsaid, every
    sentence built on it is left out of the emails (no « caution de 500 € », no « ménage non compris »,
    no « vos serviettes de toilette »), and « À compléter » lists it (« Caution — X », « Ménage compris ou
    non — X », « Linge de toilette fourni ou non — X ») when a template would say it. « Vos emails » asks
    the three with no answer chosen; the property page shows them empty (« Vide : rien n'est dit aux
    voyageurs. »). An answer, on either page, brings the sentences back: « Ménage de fin de séjour » and
    « Linge de toilette » take « Compris / Non compris » (« Fourni / À apporter ») or « Selon les
    options », which leaves it to the property's options as before. A property that existed before this
    rule has nothing pending: no Solio email moves. A property created from the Logements page starts at
    a 0 € deposit.
    **Amended 2026-12-20** (specs/settings/settings-fewer-fields.md rule 22): the deposit is the only fact still
    asked. The cleaning, the bath towels and the bed linen are no longer asked (property sheet, « Vos emails »,
    assistant): what the stay includes is what the property's options say (« Inclus par défaut » / « Offert »).
    The columns `properties.cleaningIncluded`, `towelsProvided` and `bedLinenProvided` stay and still win when they
    hold an answer; the boot migration empties an answer equal to the options, never writes an option, and names an
    answer that differs. A property created by the assistant starts with `caution` pending only; one that already
    carries `cleaning`, `towels` or `linen` keeps its sentences left out, and « À compléter » lists « Caution — X »
    only.
    *2026-10-18 bis (review of PR #705):* the bed linen is the fourth fact (`linen`): the option created
    at install no longer makes a fresh instance say « Le linge de lit n'étant pas compris, pensez à
    prendre draps et taies d'oreiller ». While unsaid, the J-7 has no beds paragraph (unless the guest
    booked the linen) and the legacy flags `bedLinenProvidedByDefault` / `bedLinenBringYourOwn` are
    false; « À compléter » lists « Linge de lit fourni ou non — X » (J-7). « Linge de lit » is answered
    like the towels (« Fourni / À apporter / Selon les options ») on the Séjour tab and in « Vos
    emails » (`properties.bedLinenProvided`). Saving the property page never resets what it does not
    send: an empty deposit is not sent and keeps the stored amount (« Vide : rien n'est changé. 0 : pas
    de caution. ») — before, the server put 500 € back and an emptied 400 € became 500 €. The
    reservation page no longer falls back to 500 € either.
29. **The start assistant never creates a property twice.** It remembers the property it created
    (`app_settings.onboardingPropertyId`): « Précédent » then « Suivant », a reload or the assistant
    opened again from Réglages › Système edits that property and its price. An instance that already
    has properties it did not create gets none from it: step 2 reads « Logements : N » with « Modifier
    dans Logements », and the server answers `409 PROPERTIES_EXIST` to a direct call.
    *2026-10-18 bis (review of PR #705):* « its price » is the price of the rule the assistant created
    (the property's first pricing rule), shown at step 2 and written only when it changed. A season the
    owner added since is never touched: reopening the assistant and clicking « Suivant » used to set
    every rule of the property to the step's price.
30. **The article comes from the name.** « Le X » takes « au X », « La X » « à la X », « Les X » « aux X »,
    « L'X » « à l'X »: such a name says its article, so it is confirmed at once and the chip offers
    that one only; the leading article contracts (« au Fournil », never « au Le Fournil »). Any other
    name is offered « au / à la / aux / à » (« à l' » too when it starts with a vowel or an h), with
    nothing chosen until the owner clicks: the article is saved and confirmed only then, so the
    readiness check of rule 8 still fires. No « à l'Gite ».
    *2026-10-18 bis (review of PR #705):* « y » and « h » are no vowels here: « la Yourte », « le Hameau »
    (h aspiré) but « l'Hôtel ». A name starting with one is not guessed « à l' »; it is offered the five
    articles. On the property page, an article nobody confirmed shows empty (« À choisir pour les emails
    clients. ») and is not sent by a save of another field, so it stays unconfirmed and listed; the
    choices and the preview are the labels the server writes (`GET /api/properties/article-labels`:
    « au Fournil », never « au Le Fournil »), no longer composed in the page.
31. **The sample stay arrives and leaves at the property's own times.** The preview's « Exemple » stay
    (rule 13) takes the property's check-in and check-out times, as a real stay would: the assistant's
    J-2 says « à partir de 16 h » for a property saved at 16:00.
32. **A key-box code is never in the file.** « Vos emails » has its own « Code de la boîte à clés » field,
    stored encrypted like the property page's (rule 1). The « Accès » texts are not exported in the CSV
    (rule 16), since an owner may still type a code there by hand; an imported row naming one is refused
    (« « Accès » se modifie sur la page, pas dans le fichier »). A text emptied by `-` reads « (vidé) » in
    the import summary.
33. **The J-7 subject names the stay with its article.** The neutral J-7 subject reads « Plus qu'une
    semaine avant votre séjour au Fournil » (« One week to go before your stay at Le Fournil »), not
    « avant Le Fournil ». A stored subject is not rewritten: Solio's keeps its own.
34. **The pool season belongs to the property.** « Piscine » (on/off) and its two dates, picked as a day
    and a month, sit on the property's Séjour tab; Réglages › Emails no longer holds them. Off, or no
    dates: no pool sentence. Both dates or none (« Les deux dates, ou aucune. »). The upgrade copies the
    season the instance had onto every property once, so no email moves. An instance upgraded from
    the release where an empty bound still meant `06-15` / `08-31` (its `app_settings` columns are
    declared with those defaults) copies that default for an empty or NULL bound, as its emails
    used it (2026-10-23, inte/plugins review); an instance born after
    `plugins-phase-p-productisation.md` rule 14 reads empty as no pool.
    **Amended 2026-10-28** (specs/settings/settings-input-guards.md rules 22-27): « Piscine » on offers « Toute
    l'année » (stored `01-01`/`12-31`) or « Saison »; the closing day is never before the opening day;
    « Les deux dates, ou aucune. » becomes « Les deux dates. ».
35. **Typed text is never lost.** « Textes des emails » and the property page ask before leaving with
    unsaved changes — through the menu, « Retour », a link inside the page, the browser's back or a
    reload. The property's « Arrivée » block is saved by the page's own Enregistrer / Annuler (no button
    of its own) and lights the Séjour tab. A property's own text left empty reads « Texte commun utilisé :
    … » with the shared text (mobile) and « Vide : texte commun utilisé » under the field (desktop),
    never « Vide ». On a phone the page's title is « Textes » and its buttons stay on one row.
36. **The CGV sentence is never printed with a hole.** A stored template printing `{{cgvUrl}}` outside
    `{{#if hasCgvUrl}}` (a sentence rewritten by hand) gets that paragraph wrapped in the condition by a
    one-shot upgrade (`cgv_link_condition_v1`): unchanged while the link exists, left out while it does
    not. « À compléter » lists a template still printing the link while there is none (« Lien des
    conditions générales vide — … »). Whether a platform guest accepted the CGV is out of this rule.


### 3.J Guest emails in HTML (UI/UX review 2026-10-18, proposal 25, decision 15)

The « text only » rule is lifted (decision 15, 2026-10-19; it was `specs/emails/email-automation.md` §8).

37. **A guest email leaves as text and HTML.** Every email sent to a guest — the sequence (automatic
    or « Envoyer »), the manual send, the confirmation, the automatic pass of the other templates, and
    the « M'envoyer un test » of rule 15 — leaves as `multipart/alternative`: the `text/plain` part is
    the rendered text, unchanged byte for byte (what the history records), and a `text/html` part is
    derived by the server from that same rendered text (`utils/guestEmailHtml.js`). The text stays the
    one thing the operator writes; there is no second template, so the two parts cannot say different
    things. The account emails (reset link, login codes) and the internal notifications stay plain
    text. The preview answers both parts and shows either one (« Texte | HTML », text first; the HTML
    in a sandboxed frame). The dev mail catcher (rule 26) keeps the HTML part and the raw message
    (`mime`), so the multipart can be read without sending anything.
38. **The HTML says what the text says, and nothing more.** A blank line is a paragraph, a line break
    stays a line break; a run of « - » / « • » lines is a list, and a two-column recap when every line
    of it reads « Libellé : valeur » (« Votre séjour : » and its lines). A web address, an email address
    and a French phone number are plain links showing their own text (`https://…`, `mailto:`, `tel:`);
    no other scheme is ever linked, no link is rewritten. An amount keeps its « € » on the same line, a
    phone number is not cut. Everything else is escaped: a `<`, `&` or quote in a name or a text is
    printed, never interpreted. *Departs from the review's mock (decision 15):* no « Payer
    l'acompte » button — the payment link is a plain link, like every other.
39. **The HTML is sober and self-contained.** The sender's name (as the email signs, rule 12 of
    settings-rationalization) heads it in the Maison serif; the body is the system sans at 16 px,
    1.55 line height, in a column of 600 px at most. Nothing is loaded: no image, no remote stylesheet
    or font, no tracking pixel, no script. The colours are Maison's (ink on paper, fir-green links), with
    a dark variant (`prefers-color-scheme: dark`, `color-scheme: light dark`); a client that ignores both
    (Outlook desktop) shows the light version at full width.
    *Superseded in part on 2026-11-27 by `guest-email-branding.md`: the company logo now travels inline (« no image »
    is lifted; nothing remote is still loaded), the layout is a white letter on the house's page colour, and the
    dark variant is its warm night palette (rule 4), not the near-black one described here.*
40. **Links only where they are meant** (added 2026-10-19, review of PR #720).
    - A number glued to a letter, a slash or a dash is a reference, never a phone (« HA-0123456789 »,
      « 2026-0412345678 »). Ten digits in a row (« 0612345678 ») are a phone only right after a word
      that announces one (« appelez-nous », « téléphone », « tél. », « call », « au ») — alone they may
      be a Wi-Fi or key-box code. A grouped number (« 06 12 34 56 78 ») and « +33 … » always link.
    - A web address keeps a closing parenthesis it opened (« …/Gîte_(hébergement) »); one that closes
      the sentence's own parenthesis stays outside the link.
    - An apostrophe in an email's local part stays in it (« jean.o'brien@… »).
    - No heading when the instance has no name of its own (the sender falls back to « GuestFlow »):
      the software's name never heads a guest's email.
### 3.K UI/UX review of 2026-10-18 (decisions 5, 10, 11, 12, 13)

Arbitrated by the owner on 2026-10-19 (`docs/rapports/2026-10-18-ui-ux-review.html`, settings mocks
1–4 and 8). Each rule cites its decision.

41. **Variables on demand, refused where they are typed** (decision 5). No chip wall under a field: one
    « + Variable » button beside its name, and the `[` key in the field, open one filterable list at the
    field (`VariablePicker`): typing filters by the label (« pré » → « Prénom du voyageur »), ↑ ↓ choose,
    Entrée inserts, Échap closes without inserting. Conditions follow the variables as « Seulement si :
    … ». The server stays the only validator (rule 11): its refusal now also carries the word typed
    (`unknown`) and, when one is close enough, the variable this text may use that it most likely meant
    (`suggestion: { name, label }` — a name or label starting with what was typed, else at most a third
    of its letters apart, two at least). The field shows the refusal under itself with « <label> ? »
    and a « Remplacer » button that swaps the word for the variable. While a draft is refused, the
    preview keeps the last email it rendered, dimmed, with « Texte à corriger : l'aperçu montre le
    dernier texte valide. » — it no longer replaces the email by the error. The subject of « Modèle
    complet » shows its variables by their label too (one notation). The three private characters of
    rule 45 are refused in any typed text (« Variable incomplète … »).
    *2026-10-19 bis (review of PR #723):* a typed `[` stays in the text and opens the list there:
    picking a variable replaces that `[`, Échap keeps it. It is read on the change, not the key, so it
    works whatever the layout (« ⌥⇧( » on a French Mac) and never while an input method composes; where
    a keyboard reports no key (Android), « + Variable » remains. Échap and Entrée stop at the list:
    the template dialog, « Modèle complet » or the phone's sheet around the field stays open. Tab or
    leaving the list closes it. A tag character is refused with its own message: « Caractère
    invisible collé dans le texte : le retirer. »
42. **One language at a time** (decision 10). FR | EN at the top of the texts (and in « Modèle complet »
    and the template dialog) shows one field per text, full width. In EN, each English field has the
    French above it as a grey reference line. Beside the switch, the server's count: « N à traduire »
    (a text a stored template places, French written, English empty — `toTranslate`), « Anglais
    complet » at zero. The page reads it from `GET /api/email-texts`, then from every preview while a
    draft is typed (the count follows what is typed, computed on the draft in the rolled-back
    transaction). « Traduire » (rule 19) moves next to the count and shows only while something is to
    translate. The preview follows the same switch; its own FR/EN toggle is gone from this page
    (« Aperçu · EN »). On a phone the rows show the language chosen, « À traduire » in EN.
43. **« Quand ? » is one sentence** (decision 11). The server says when an email leaves:
    « Envoyé 2 jours avant l'arrivée », « Envoyé le jour de l'arrivée », « Envoyé 3 jours après
    l'échéance du solde », « Envoyé à la réservation », « Envoyé le 15 novembre »
    (`utils/templateWhen.js`, `when` on each template; `whenLabel` is the same without « Envoyé »).
    The template dialog edits it as « Envoyé [n] jours [avant | après | le jour même de] <ancre> »
    (`RelativeDayField`); every change is read by `POST /api/email-templates/when`, which answers the
    signed offset, the sentence and the day it would leave for the next stay (« Prochain séjour (Gite,
    vendredi 23 octobre au lundi 26 octobre) : envoyé le mercredi 21 octobre. »), or refuses under the
    number: « Indiquer un nombre de jours. », « Un nombre entier de jours, sans signe. », « 0 jour :
    choisir « le jour même de ». », « 90 jours au plus. ». « Enregistrer » waits for a valid reading;
    the stored value stays the signed `dayOffset`. Only a moment the scheduler counts from the offset is
    editable: a template of the operator's own (arrival) and the deposit and balance reminders (their due
    dates). The guest sequence computes its own days and the event emails leave on an action: their
    sentence reads fixed.
    - *Amended 2026-11-28 (loop R14):* under « Automatique », an event-triggered template (`when.event`, from `EVENT_TRIGGERED_STABLE_KEYS`: « Solde reçu », « Confirmation de réservation »…)
      is worded by that sentence, never by « à 08:00, à sa date » (the 08:00 pass never sends it): the menu reads « Automatique : envoyé quand le solde est payé en ligne », the helper and the
      confirmation « Part sans validation. Envoyé quand le solde est payé en ligne. ». Date-driven templates keep their wording. Tests: `email-template-when-event.unit.test.js`,
      `EmailTemplatesPage.event-auto-wording.test.jsx`.
    - *Amended 2026-11-28 (loop R2, RR2-6):* a template whose mode is fixed is listed with `sendModeLocked`, `sendModeLabel` and a server-written `sendModeHint`, shown in place of the Select in its editor and
      without the « Envoi automatique… » row menu entry: the dates-taken notice (rule 45 of payment-link-lifecycle, « Automatique (exception) »), the seven payment emails (« Manuel (demande d’argent) ») and the
      cancellation notice (« À l’annulation »). Tests: `email-template-fixed-send-mode.unit.test.js`, `EmailTemplatesPage.fixed-mode-hint.test.jsx`.
    - *Amended 2026-12-10 (loop 2 r3, emails-d2):* the badge says only the **mode**, never the moment — the « Quand » beside it says that, and the same information is never shown twice on a row
      (DD6). The cancellation notice reads « Sur ma confirmation » (it leaves when the operator confirms with « prévenir le client », its « Quand » stays « À l’annulation »); the three
      automatic e-mails of no stay (`session_booking_confirmation`, `voucher_use_confirmation`, `voucher_receipt`) read « Automatique » (the hint keeps « en réponse à l’action du client »).
      Test: `email-template-badge-vs-quand.unit.test.js` (no locked row's badge repeats the words of its « Quand »).
    - *Amended 2026-12-10 (loop 2 r4, emails-e2):* the e-mails that leave only on an operator act show a fixed mode and offer no « Envoi automatique… » (no sender reads their mode): `session_cancellation_notice` reads
      « Sur ma confirmation » (it leaves when the deletion of the session is confirmed with « Prévenir le client »), `guest_app_link` and `outside_invoice` read « Manuel » (they leave when the operator sends them from
      the fiche; the badge says « Manuel », not « Sur ma demande », which would repeat their « Quand » « À la demande »). `PUT sendMode` other than the stored one answers 409 `SEND_MODE_LOCKED`, except a PUT back to `manual` (a row stored `auto` before the lock is put back; the idempotent migration `operator_act_templates_manual_v1` does it at boot).
      Tests: `email-template-fixed-send-mode.unit.test.js`, `EmailTemplatesPage.locked-mode.test.jsx`.
    *Departure from the mock:* the anchor is not a choice (« l'arrivée ▾ / le départ ▾ »): the scheduler
    has no departure anchor for a template of the operator's own (`utils/emailAutoSendRunner.js`), so
    offering it would save a moment nothing sends at. The anchor reads as words.
    *2026-10-19 bis (review of PR #723):* the save carries the sentence itself, `when: { days,
    direction }`, on `POST` / `PUT /api/email-templates`; the server reads it against the template's
    own moment and stores the offset it reads — never an offset a page kept from an earlier answer
    (« Enregistrer » right after 3 → 12 used to store 3). « Enregistrer » waits while a reading is on its
    way, and a late answer to an earlier reading is dropped. A moment the application fixes (the
    sequence, an action) is refused, read or written: `422` « Moment fixé par l'application : il ne se
    règle pas ici. ». The example names the next stay the offset still reaches (its send day today or
    later), with its year when it is not the current one.
44. **One name per email, in stay order** (decision 12). The server names every shipped email by its
    purpose (`utils/emailTimeline.js`): Confirmation, Demande d'acompte, Rappel d'acompte, Demande de
    paiement, Demande de solde, Rappel de solde, Préparation du séjour, Accès et arrivée, Merci et avis,
    Bons cadeaux, Vœux et dates, Avis d'annulation; a template of the operator's own keeps its name,
    **which no other email prints** (loop 2 r2, emails-c3, 2026-12-09): create and update refuse, with 409 `NAME_TAKEN` « Un email porte déjà ce nom. », a name (trimmed, case- and apostrophe-insensitive — a typed ' is the shipped ’, ‘ and ʼ fold to it, a non-breaking space is a space; amended 2026-12-10, loop 2 r4, emails-e4, test `email-template-name-unique.unit.test.js`) that another email prints; a shipped email keeps
    its own name whatever `name` holds. The row's button on Emails › Modèles is named by its content (a hidden « Modifier les textes : » prefix + the row), so the « personnalisé » chip, the mode badge and the « Quand » are read out.
    The same name is used by Emails › Modèles, the sections of this page (« Accès et arrivée » with
    « Envoyé 2 jours avant l'arrivée » under it, no number, no « J-2 »), the email column of the file
    (rule 16), the manual send and compose dialogs, the history filter and the assistant's preview.
    Emails › Modèles becomes a timeline grouped by moment — À la réservation, Avant l'arrivée,
    Pendant le séjour, Après le départ, Saison, Annulation (`GET /api/email-templates?view=timeline`)
    — each row its name, « personnalisé » for the operator's own, « Auto » only when it leaves by
    itself (« Manuel » is no longer repeated on every row), its « Quand » under it, the « Envoyer »
    switch, and « ⋯ » holding « Envoi automatique » / « Revenir à l'envoi manuel », « Modifier le
    modèle », « Modifier les textes » and « Supprimer ». A shipped row opens its texts; one of the
    operator's own opens its editor. The editor of a shipped email is titled by its name and no longer
    shows the internal « Nom du modèle » field; only the operator's own template has a name to type. A shipped email is switched off, never deleted: « Supprimer » is
    disabled for it (« Email livré : il se coupe seulement ») and the server answers `409
    SHIPPED_TEMPLATE` « Email livré : il se coupe, il ne se supprime pas. » — the seed used to put it
    back at the next start anyway.
    *2026-10-19 bis (review of PR #723):* no guest email leaves without validation unless it is said
    once, explicitly: « Envoi automatique… » is no longer the first item of « ⋯ » (after « Modifier le
    modèle » and « Modifier les textes ») and asks first, « Cet email partira sans validation, à sa
    date. »; so does saving a template switched to « Automatique » in its dialog. Back to manual needs
    no confirmation.
45. **The rendered email is the map** (decision 13). The preview (rule 13) answers the email cut into
    `segments: [{ text, key }]`, `key` being the text key of §4.3 the words come from (`text:house@1`,
    `mention:4:booked`, `hook:1`, `access:1`, `resource:9`…) or null for the template's own words, and
    `subjectKey`. On the page each sentence is a button: hover marks it, a click (or Entrée) opens its
    field — on a computer the column scrolls to it and focuses it; on a phone a sheet opens over the
    email with the field and « OK ». The text being edited is highlighted in the email while typing.
    The template's own words open « Modèle complet ».
    > **2026-10-23 (review of inte/plugins):** the template's own words are a button like a sentence
    > (focusable, Entrée or Espace opens « Modèle complet »), named « Modèle complet : <first words> ».
    **No tag ever leaves.** The tagging happens only in `utils/emailDraftPreview.js`, inside its
    rolled-back transaction: every stored text is rewritten wrapped with three private-use characters
    (U+E000 key U+E001 … U+E002) around each piece holding words — never around a condition, never
    around the spaces — so an empty text, a false condition and a trimmed paragraph render exactly as
    untagged. The rendering is then split into the segments and the plain text, which is what `body`
    carries, what « M'envoyer un test » sends, and character for character what a real send renders
    (tested on every sequence email, FR and EN). Nothing persists (rolled back), the send path
    (`emailsController.buildPreview`, the scheduler, and the HTML part of rule 37)
    never tags, and the shared validator refuses the three characters in anything typed.
    *2026-10-19 bis (review of PR #723):* `body` and `subject` are the email rendered before any tag;
    the tagged rendering only cuts it into segments, and is kept only when its text is exactly that
    email — otherwise the email is shown whole, not clickable (an empty first name before a comma,
    a value carrying one of the characters). A tag character a value carried, alone, is text. A
    sentence whose field is folded away (its section closed, or « Phrases non utilisées ») unfolds it,
    then the field is reached.
    *2026-10-19 ter (merge of PR #720):* the preview's HTML part (rule 37) is built from that same
    email rendered before any tag — the plain text — never from the tagged rendering; so is the HTML
    of « M'envoyer un test ». The sentences are clickable in the « Texte » view only; the « HTML »
    frame is a plain rendering.
46. **« + Variable » on a field never clicked adds at the end** (integrated review of inte/plugins,
    2026-10-19, L6). A browser reports a caret at 0 for a field nobody has placed one in, so the
    variable used to land before the first word, glued to it. Until the field has had a caret (a
    click, a tap or a key in it), « + Variable » appends the variable at the end of the text, after a
    space when the text does not already end in one; once it has, the variable lands at the caret.

47. **The property page applies rule 30 too** (fixed at the 2026-10-27 spec review). Only the start
    assistant derived the article: a property created from Logements as « La Bergerie » was stored « au »,
    unconfirmed, and its guests read « votre séjour au La Bergerie »; the page's select offered the five
    articles (« à l'La Bergerie », « aux La Bergerie »…). Now `propertiesModel.create` / `update` set a name's
    own article, confirmed, whatever the form sent; a create without an article starts from the guess of
    `propertyArticle.derive`, unconfirmed. `GET /api/properties/article-labels` returns
    `propertyArticle.choices(name)` — the one article of « La Bergerie », the four or five of any other
    name — and the select shows that single choice selected. A one-shot boot repair
    (`property_own_article_v1`, `migrations/propertyOwnArticleRepair.js`) corrects every stored property whose
    name holds its article and whose article differs or was never confirmed. **By design** (accepted at
    the adversarial review of the 2026-10-27 fixes): the own article of a name starting with « Le », « La »,
    « Les » or « L' » overrides any other choice, even one the operator had confirmed — « La Bergerie »
    stored « à » and confirmed is rewritten « La » by a save and by the boot repair; the article lives in
    the name.
48. **The history and the pending list use the names of rule 44** (fixed at the 2026-10-27 spec review).
    `GET /api/emails/history` and `GET /api/emails/pending` named a shipped email by its stored name
    (« Séquence — J+1 merci et avis »); they now carry its display name (« Merci et avis »). The plain
    `GET /api/email-templates` list is in stay order (`emailTimeline.compare`), so the history filter and
    the send dialog list the emails as the guest receives them, no longer by day offset and name.
49. **The installment request has its name and its moment** (adversarial review of the 2026-10-27 fixes).
    `installment_request` had no entry in `utils/emailTimeline.js` nor `utils/templateWhen.js`: Emails ›
    Modèles showed its seed name « Demande de règlement d'une échéance (lien de paiement) », grouped it
    « Pendant le séjour » and read « Le jour de l'arrivée », editable. It is now « Demande d’échéance »,
    in « Avant l’arrivée » first (the payment emails of that moment), and its « Quand » is fixed: « À chaque
    échéance, à la demande ». The client mirror `constants/emailNames.js` (settings search) carries the name too.
50. **The first preview does not wait** (performance review of 2026-10-28, `specs/tech/inte-performance.md`).
    The debounce of rule 13 (`PREVIEW_DELAY_MS`, 400 ms) applies to typing only. Opening the page, a
    section, another email of the section, another stay, the language, or a reload after a save renders
    the preview at once (`POST /api/emails/preview` sent in the same tick). Rule 13's « latest draft
    wins » still holds. Measured: click in Emails › Modèles → preview 598 → 154 ms.
51. **Only the open email's fields are mounted** (same review). A folded section's fields are not in the
    page (`<Accordion>` details unmounted on exit); opening it mounts them. Rule 45 (a sentence of the
    preview opens its folded field) and rule 34 (drafts survive) are unchanged: drafts live in the page
    state, not in the fields. Measured: 136 → 52 inputs, page 670 → 201 ms in a production build.
52. **Each section's « Email » selector shows its own email** (same review). The selector of a section
    reads that section's choice (or its first email), never the open section's template id — which put
    a value out of its options and logged 6 warnings per render.

### 3.L Every email on this page (owner's request, 2026-12-02)

Two emails of Emails › Modèles opened somewhere else: « Dates plus disponibles » was missing from
`SECTIONS`, and a template of the operator's own opened the old dialog (subject and body as raw text, no
preview). The page's « Retour » always led to Paramètres › Emails & notifications (SMTP), wherever the
operator came from. Interactive summary:
[`docs/specs/2026-12-02-every-email-one-page.html`](../../docs/specs/2026-12-02-every-email-one-page.html).

53. **Every email opens this page.** A click on any row of Emails › Modèles, shipped or the operator's
    own, opens « Textes des emails » on that email's section. `textsSection` is set on every template
    of the list. This amends rule 44 (« one of the operator's own opens its editor ») and rule 12. The
    email editor is still used for « Nouveau modèle » and for « ⋯ › Modifier le modèle ».
54. **« Dates plus disponibles » has its section.** It is `dates-taken`, titled « Dates plus disponibles »,
    « Envoyé quand les dates sont prises », holding `dates_unavailable_notice`. It comes right after
    « Demandes de paiement », in stay order (`utils/emailTimeline.js`). Like the payment emails, it holds
    the subject on the page and the body behind « Modifier le modèle complet ». The preview offers the
    upcoming stays (the default of rule 13).
55. **A template of the operator's own has its section.** Its id is `template-<id>`, titled by the
    template's name, with its « Quand » (rule 43) under the title. These sections come after the shipped emails, under a
    « Mes modèles » heading, in the timeline's order (resolved 2026-12-02, open question 1).
    It holds its subject (key `subject:#<id>`, written through `PUT /api/email-texts` like a shipped
    subject) and, behind « Modifier le modèle complet », its body. The preview, the test send, FR | EN
    and « N à traduire » work as for a shipped email. A template created or deleted appears or disappears
    at the next load. The CSV file of rule 16 carries its subject too (resolved 2026-12-02, open
    question 2): `email` = the template's name, `clé` = `subject:#<id>`. The file already keys every row
    by `clé`, never by name, so two templates with the same name stay distinct; an id that no longer
    exists is an unknown key and its row is refused (rule 17), and a key listed twice is refused on its
    second row (rule 18 note).

    *Review of 2026-12-02 (owner's decision the same day):* a **shipped** email with no fixed section gets
    one too, the same way — « Solde reçu », and the emails of no stay (« Confirmation de séance », « Lien de
    paiement d'un passage », the gift-voucher emails while their plugin is live). They come after the
    fixed sections, in the timeline's order, and before « Mes modèles » (`custom: false`); their subject
    is `subject:#<id>` with the default subject and the variables of their own email
    (`templateAllowed(stableKey)`); an email of no stay is previewed on the sample facts of
    `specs/emails/outside-stay-email-log.md` rule 21. So every row of Emails › Modèles has a section:
    no email falls back to the editor, and a shipped email added later without a fixed section is
    covered without a code change.
56. **One email editor.** « Modèle complet » (this page) and « Nouveau modèle » / « Modifier le modèle »
    (Emails › Modèles) are the same component, `EmailTemplateDialog`, built from the Emails page's
    current editor: name (the operator's own only, rule 44), « Quand », send mode (with rule 44 bis's
    confirmation), FR | EN, subject, body, « Modèle activé ». The page's second, reduced dialog
    (language, subject, body) is removed.
57. **« Retour » goes back where the operator came from.** Every in-app link into the page carries its
    origin (`location.state.from`: path, query and hash of the page left): Emails › Modèles and its
    « ⋯ › Modifier les textes », Paramètres › Emails & notifications and the settings menu, the
    property's Séjour and Arrivée links, the readiness card. « Retour » leads there through the
    unsaved-changes guard (rule 34). With no origin (address typed, link opened in a new tab), it
    leads to Emails › Modèles (`/emails`). The origin rides along the page's own navigation (property
    select, tabs, `#section`), so changing the property does not lose it. Generic: `hooks/useReturnTo`
    + `utils/withReturnTo`, reusable by any page with several entry points.
58. **The J-2 address is said on one line** (2026-12-09, loop 2). The address of the « Adresse » paragraph
    (the property's own, else the company's) is folded once in `buildStayContent`: each line break and its
    surrounding spaces become « , », so the bullet stays whole and the map link's query carries no `%0A`. Same fold
    as the outside-stay mails' `routeUrlOf`. Test: `j2-address-one-line.unit.test.js`.
    *Review 2026-12-09 (loop 2 r2, emails-c1):* the fold is one core helper, `utils/oneLineAddress.js` — each line trimmed, its trailing « , » / « ; » dropped (a comma already typed is not doubled), empty lines dropped, joined with « , » — used by the J-2, the outside mails' route link, the calendar invitation's `LOCATION` and, through `sessionMailFacts.oneLineAddress` (SDK 2.71.0), the `{{companyAddress}}` of « Confirmation de séance » and « Confirmation Mon bain ». Test: `address-one-line.unit.test.js`.

59. **No Wi-Fi line in the J-2** (owner's request, 2026-12-17; `specs/emails/guest-email-sequence.md` rule 40). The
    arrival paragraph `arrivalWifiParagraph` / `hasArrivalWifiParagraph` (stay text `wifiParagraph`, tokens `wifiName`,
    `wifiPassword`) is removed from the shipped J-2, the variable list, the stay-text catalogue and the e-mail context; the
    readiness check « Wi-Fi — <property> » goes with it. The boot migration of rule 40 strips the block from every stored
    template and deletes the stored `wifiParagraph` texts. Rules 1-3 and 6 keep their history, but the Wi-Fi network and
    password of the arrival facts no longer reach any e-mail; the fields then stayed in the property form and the start assistant (owner's choice: e-mails only) — removed on 2026-12-26 (settings-3, `specs/settings/settings-fewer-fields.md` rule 25).

60. **The two automatic installment mails say when they leave** (2026-12-25, loop dec3 settings-2). `installment_upcoming`
    (« 7 jours avant chaque échéance ») and `installment_overdue` (« 3 jours après une échéance impayée ») are in
    `FIXED` of `utils/templateWhen.js` and filed « Avant l’arrivée » by `momentIdOf` of `utils/emailTimeline.js`, after
    `installment_request`; they no longer read « À la demande » nor sit under « Pendant le séjour ». Test:
    `email-template-when-installments.unit.test.js`.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/database.js` / schema | `property_arrival_facts` table | C | Rule 1, encrypted columns for code and Wi-Fi password |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/propertyArrivalFactsModel.js` | C | CRUD, encryption |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/stayTextCatalogue.js` | T | Keys `addressParagraph`, `accessParagraph` (`wifiParagraph` removed: rule 59), test-send labels |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/stayContentContext.js` | T | Compose the three paragraphs (rules 3–5) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailContextBuilder.js` | T | Omit sentences built on empty settings (rule 8) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/templateTokens.js` | C | One token catalogue per template with French labels; the shared validator (rules 10–11) |
| `server/src/domains/emails/utils/` | `server/src/shared/emailTemplateRenderer.js` | T | `structureError`: what the renderer cannot read, refused by the shared validator (rule 27, 2026-10-18) |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/utils/propertyFacts.js` | C | The facts left unsaid by the assistant and their answers (rule 28, 2026-10-18) |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/utils/propertyArticle.js` | C | The article derived from the name, its contraction, the chips worth offering (rule 30, 2026-10-18) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/guestEmailHtml.js` | C | The HTML part derived from the rendered text, `guestEmailMessage` (rules 37–39, 2026-10-19) |
| `server/src/domains/emails/utils/` | `server/src/domains/settings/utils/emailService.js` | T | Sends `html` beside `text` when given (rule 37) |
| `server/src/domains/emails/utils/` | `server/src/domains/settings/utils/mailOutbox.js`, `server/src/domains/settings/utils/accountMailer.js` | T | The catcher keeps `html` and the raw `mime`; the test send carries the HTML (rule 37) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/guestEmailSequenceRunner.js`, `server/src/domains/reservations/utils/reservationEmailSender.js`, `server/src/domains/emails/utils/emailAutoSendRunner.js` | T | Send through `guestEmailMessage` (rule 37) |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailsController.js`, `server/src/domains/emails/utils/emailDraftPreview.js` | T | Preview answers `html`; manual and test sends carry it (rule 37) |
| `server/src/domains/settings/controllers/` | `server/src/domains/dashboard/controllers/onboardingController.js` | T | Step 2 edits its own property; « Vos emails » saves the deposit, cleaning, towels and code (rules 28–32, 2026-10-18) |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailReadinessController.js` | T | Lists broken texts, unsaid facts and an empty CGV link (rules 27, 28, 36, 2026-10-18) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailTextsCsv.js` | C | Export/import on top of `server/src/domains/emails/utils/translationCsv.js` (rules 16–18) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/textTranslator.js` | C | Token-safe translation through the platform key (rules 19–20) |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailReadinessController.js` | C | Rule 6 |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailTextsController.js` | C | Sectioned payload in send order (rule 9), export/import, translate |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailsController.js` | T | Draft preview, default reservation, test send (rules 13–15) |
| `server/src/domains/emails/routes/` | `server/src/domains/emails/routes/emailTexts.js`, `server/src/domains/emails/routes/emails.js`, `server/src/domains/catalogue/routes/properties.js` | C/T | Thin endpoints |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/guestEmailSequenceTemplates.js` | T | The neutral J-2 places the paragraphs (fresh databases only) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js` | T | Phone sentences under `hasCompanyPhone` (rule 8, fresh databases only) |
| `server/src/domains/emails/utils/` | `server/src/shared/emailTemplateRenderer.js` | T | `unknownToken` refuses malformed `{{…}}` too (rule 11) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailDraftPreview.js` | C | The draft written in a rolled-back transaction, the candidate stays, « Exemple » (rules 13–15) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/translationCsv.js` | T | Exposes `cell`, `splitRows`, `detectSeparator` (rule 18); formula-safe cells, encoding check (rules 22–23) |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/translationsController.js` | T | Refuses a badly encoded file (rule 23) |
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/emailTextsModel.js` | C | The one key space of every editable sentence: list, validate, apply in one transaction, marks |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/stayFactsModel.js`, `server/src/domains/catalogue/models/propertiesModel.js` | T | Arrival facts in the email context; an article sent by a form is confirmed; a name holding its article sets it, confirmed (rule 47) |
| `server/src/domains/catalogue/controllers/` | `server/src/domains/catalogue/controllers/propertiesController.js` | T | Rule 47: `article-labels` returns the choices worth offering |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailsController.js`, `server/src/domains/emails/controllers/emailTemplatesController.js` | T | Rule 48: display names in the history and the pending list; the template list in stay order |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/propertyArrivalFactsController.js` | C | `GET/PUT /api/properties/:id/arrival-facts` |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailTemplatesController.js` | T | Shared validation (rule 11), `GET /:id/variables`, `textsSection` (rule 12) |
| `server/src/domains/settings/controllers/` | `server/src/domains/dashboard/controllers/onboardingController.js` | T | `emails` block and `PUT /api/onboarding/emails` (rule 21) |
| `server/src/domains/emails/routes/` | `server/src/domains/emails/routes/emailReadiness.js`, `server/src/domains/dashboard/routes/onboarding.js`, `server/src/domains/emails/routes/emailTemplates.js` | C/T | Thin |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/templateTokens.js` | T | `closestVariable`: the suggestion of a refusal (rule 41); sections named by purpose with their « Quand » (rule 44); the private tag characters refused (rule 45) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/previewTags.js` | C | Tags a stored text with its key, splits a tagged rendering into segments and plain text (rule 45) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailDraftPreview.js` | T | Tags every stored text inside the rolled-back transaction; answers `segments`, `subjectKey`, `toTranslate` (rules 42, 45) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/templateWhen.js` | T | The « Quand » sentence, whether its number is editable, and the reading of a typed sentence (rule 43); the installment request's fixed sentence (rule 49) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailTimeline.js` | C | One name per email and its moment; the timeline in stay order (rule 44); the installment request's name and moment (rule 49) |
| `server/src/domains/emails/utils/` | `server/src/shared/dateFr.js` | T | `weekdayLabel` — « mercredi 21 octobre » (rule 43) |
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/emailTextsModel.js` | T | `countToTranslate` (rule 42); subjects described by the email's name (rule 44) |
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/emailTemplatesModel.js` | T | `nextStay` — the stay of the « Quand ? » example (rule 43) |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailTemplatesController.js` | T | `displayName`, `when`, `shipped`, `?view=timeline`, `POST /when`, `409 SHIPPED_TEMPLATE` (rules 43–44) |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailTextsController.js` | T | `toTranslate`, section `when`, template names; the 422 carries `unknown` and `suggestion` (rules 41, 42, 44) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/templateTokens.js` | T | `dates-taken` section; `sectionOf(template)` — a shipped key's section, or `template-<id>` for the operator's own (rules 54–55) |
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/emailTextsModel.js` | T | Sections and subject items for the operator's own templates, `subject:#<id>` read, written, exported and imported (rule 55) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailDraftPreview.js` | T | Section through `sectionOf(template)`; an operator's template previews on the upcoming stays (rules 54–55) |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailTemplatesController.js` | T | `textsSection` on every template (rule 53) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/pages/settings/` | `client/src/pages/settings/EmailTextsSettingsPage.jsx` | T | The single page: readiness list, sections, preview pane, file and translate actions |
| `client/src/components/` | `client/src/components/TokenTextField.jsx` | T | Chips from the server, labels shown instead of raw tokens |
| `client/src/components/` | `client/src/components/EmailPreviewPane.jsx` | C | Generic rendered-email viewer (iframe, language toggle, reservation selector, test send) |
| `client/src/components/` | `client/src/components/ReadinessList.jsx` | C | Generic « à compléter » list with links |
| `client/src/components/property/` | `client/src/components/property/PropertyArrivalFacts.jsx` | C | Arrival facts block of the property form |
| `client/src/pages/` | `client/src/pages/OnboardingPage.jsx` | T | Step « Vos emails » |
| `client/src/pages/` | `client/src/pages/EmailTemplatesPage.jsx` | T | Links to the sections (rule 12); chips from the server |
| `client/src/components/` | `client/src/components/EmailMentionsPanel.jsx` | C | Specific: « Options citées », moved out of the page |
| `client/src/components/` | `client/src/components/OnboardingEmailsStep.jsx` | C | Specific: the step « Vos emails » |
| `client/src/components/` | `client/src/components/EmailReadinessAlert.jsx` | C | Dashboard « Emails incomplets » (rule 7) |
| `client/src/components/property/` | `client/src/components/property/PropertyStayTab.jsx` | T | « Arrivée » block and the « Textes » link; `PropertyStayTexts.jsx` deleted |
| `client/src/components/` | ~~`client/src/components/PropertyHooksEditor.jsx`~~ | D | Replaced by the link of rule 12 |
| `client/src/utils/` | `client/src/utils/tokenDisplay.js` | C | `{{token}}` ⇄ « ⟦label⟧ » with the server's labels (rule 10) |
| `client/src/utils/` | `client/src/utils/readTextFile.js` | C | A picked file as UTF-8, else Windows-1252 (rule 23) |
| `client/src/components/` | `client/src/components/FileUploadButton.jsx` | T | Reads through `readTextFile` (rule 23) |
| `client/src/components/` | `client/src/components/MentionEditor.jsx`, `client/src/pages/ResourcesPage.jsx` | T | Labelled chips |
| `client/src/components/` | `client/src/components/TokenTextField.jsx` | T | A variable is one unit for the caret, Backspace and Delete; refusals in `⟦ ⟧`; `emptyHint` (rules 27, 35, 2026-10-18) |
| `client/src/pages/settings/` | `client/src/pages/settings/EmailTextsSettingsPage.jsx` | T | Unsaved-changes guard on the menu, « Retour » and in-page links; « Texte commun utilisé »; « Textes » on a phone (rule 35) |
| `client/src/pages/` | `client/src/pages/PropertyDetail.jsx` | T | Holds the « Arrivée » draft and saves it with the page; sends a pending fact only once answered (rules 28, 35) |
| `client/src/components/property/` | `client/src/components/property/PropertyArrivalFacts.jsx` | T | Controlled by the page, no save button of its own (rule 35) |
| `client/src/components/property/` | `client/src/components/property/PropertyStayTab.jsx` | T | Cleaning, towels, « Piscine » and its two dates (rules 28, 34) |
| `client/src/components/` | `client/src/components/MonthDayField.jsx` | C | Generic: a day and a month without a year, `MM-DD` (rule 34) |
| `client/src/components/` | `client/src/components/OnboardingEmailsStep.jsx` | T | Deposit, cleaning and towels with no answer chosen; key-box code field (rules 28, 30, 32) |
| `client/src/pages/` | `client/src/pages/OnboardingPage.jsx` | T | Step 2 resumes its property or lists the existing ones (rule 29) |
| `client/src/components/` | `client/src/components/EmailMentionsPanel.jsx` | T | A proposal reads « ⟦Prix⟧ », as in its editor |
| `client/src/components/` | `client/src/components/EmailPreviewPane.jsx` | T | Optional `html` prop: « Texte \| HTML » switch, the HTML in a sandboxed frame (rule 37) |
| `client/src/pages/settings/` | `client/src/pages/settings/EmailTextsSettingsPage.jsx` | T | Passes the preview's `html` to the pane (rule 37) |
| `client/src/components/` | `client/src/components/VariablePicker.jsx` | C | Generic: the filterable list of variables and conditions opened by « + Variable » or `[` (rule 41) |
| `client/src/components/` | `client/src/components/TokenTextField.jsx` | T | No chip wall; « + Variable » / `[`; refusal with « Remplacer »; `language` (one field, French reference in EN) (rules 41–42) |
| `client/src/components/` | `client/src/components/EmailPreviewPane.jsx` | T | `segments` as buttons, `activeKey`, `stale`, « Aperçu · FR » without its own toggle (rules 41, 45) |
| `client/src/components/` | `client/src/components/RelativeDayField.jsx` | C | Generic: « Envoyé [n] jours [avant ▾] <ancre> », refusal and example from the server (rule 43) |
| `client/src/pages/settings/` | `client/src/pages/settings/EmailTextsSettingsPage.jsx` | T | FR | EN and the count; sections by name and « Quand »; a sentence of the preview opens its field or the phone's sheet (rules 42, 44, 45) |
| `client/src/pages/` | `client/src/pages/EmailTemplatesPage.jsx` | T | The timeline with « ⋯ »; the « Quand ? » sentence; FR | EN (rules 42–44) |
| `client/src/components/` | `client/src/components/EmailManualSendDialog.jsx`, `client/src/components/EmailComposeDialog.jsx`, `client/src/pages/EmailHistoryPage.jsx`, `client/src/components/OnboardingEmailsStep.jsx` | T | The email's one name (rule 44) |
| `client/src/utils/` | `client/src/utils/tokenDisplay.js` | T | `replaceVariable` — the suggested fix (rule 41); `chipLabel` gone with the chips |
| `client/src/components/` | `client/src/components/EmailTemplateDialog.jsx` | C | **Generic, new** — the one email editor (name, « Quand », mode, FR/EN, subject, body, enabled), extracted from Emails › Modèles; used there and by « Modèle complet » (rule 56) |
| `client/src/hooks/` | `client/src/hooks/useReturnTo.js` | C | **Generic, new** — the origin a page was opened from (`location.state.from`), or a fallback (rule 57) |
| `client/src/utils/` | `client/src/utils/withReturnTo.js` | C | **Generic, new** — the `state` a link passes to say where it comes from (rule 57) |
| `client/src/pages/` | `client/src/pages/EmailTemplatesPage.jsx` | T | Every row opens its section with its origin; editor through `EmailTemplateDialog` (rules 53, 56–57) |
| `client/src/pages/settings/` | `client/src/pages/settings/EmailTextsSettingsPage.jsx` | T | « Retour » through `useReturnTo('/emails')`; « Mes modèles » sections; « Modèle complet » through `EmailTemplateDialog` (rules 55–57) |
| `client/src/components/` | `client/src/components/EmailReadinessAlert.jsx`, `client/src/components/SettingsEmailContentSection.jsx`, `client/src/components/property/PropertyStayTab.jsx`, `client/src/components/property/PropertyArrivalFacts.jsx`; `client/src/constants/settingsMenu.js` consumer | T | Links into the page carry their origin (rule 57) |

**Component reuse:**
- Reused: `MaskedTextField`, `HelpedTextField`, `PageActionBar`, `StatusBadge`, `EmptyState`,
  `ErrorAlert`, `FormDialog`.
- Generic and new: `EmailPreviewPane` (the manual send dialog can use it) and `ReadinessList`.
- *2026-10-19:* generic and new: `VariablePicker` (any editor inserting server-labelled tokens) and
  `RelativeDayField` (any moment counted in days from an anchor). Reused: `StatusBadge` for « N à
  traduire » and « Auto », MUI `Drawer` for the phone's sheet, MUI `Menu` for « ⋯ ».

### 4.3 API contract

| Method | Path | Body / answer |
|---|---|---|
| GET | `/api/email-texts?propertyId=` | `{ sections: [{ id, title, templates, items: [{ key, kind, label, fr, en, defaultFr, defaultEn, placeholderFr, placeholderEn, chips, autoTranslated }] }], properties, propertyId, canTranslate }` |
| PUT | `/api/email-texts` | `{ changes: { [key]: { fr?, en? } } }` → `{ applied }` or 422 `{ key, field, message }` |
| POST | `/api/email-texts/confirm` | `{ key }` — « Relu » |
| GET | `/api/email-texts/export` | the CSV |
| POST | `/api/email-texts/import[?confirm=true]` | raw CSV → `{ changed, refused, unchanged, applied }` |
| POST | `/api/email-texts/translate` | `{ translated }`; 404 without the key, 502 on failure |
| GET | `/api/email-readiness` | `{ items: [{ id, check, label, section, propertyId, target, soon }], soonCount }` |
| POST | `/api/emails/preview` | `{ templateId \| stableKey, draft, reservationId? \| 'sample', language, propertyId? }` → `{ subject, body, html, lang, reservationId, sample, reservations, englishNotice }` (`html` since 2026-10-19, rule 37; `GET /api/emails/preview` answers it too) |
| POST | `/api/emails/test` | same body → `{ ok, to }`; 409 `EMAIL_NOT_CONFIGURED` |
| GET | `/api/email-templates/:id/variables` | `{ variables: [{ name, label }], conditions }`; `new` for a template not created yet |
| GET / PUT | `/api/properties/:id/arrival-facts` | the facts, secrets as `hasAccessCode` / `hasWifiPassword` |
| PUT | `/api/onboarding/emails` | `{ phone, senderName, properties: [{ id, nameArticle?, address, access, accessCode?, caution?, cleaningIncluded?, towelsProvided? }] }` — an absent field is left unanswered (rules 28, 30, 32, 2026-10-18) |
| GET | `/api/onboarding` | adds `property: { id, existing, draft }` — the property the assistant created, to edit (rule 29, 2026-10-18) |
| PUT | `/api/onboarding/property` | edits the assistant's own property; 409 `PROPERTIES_EXIST` on an instance it did not equip (rule 29, 2026-10-18) |
| GET | `/api/properties/article-labels?name=` | `{ labels: [{ value, label }] }` — the five articles as the emails write them (rule 30, 2026-10-18 bis) |

*2026-10-19 (rules 41–45):*

| Method | Path | Body / answer |
|---|---|---|
| GET | `/api/email-texts` | adds `toTranslate` and, per section, `when`; section `templates[].name` is the email's one name |
| PUT | `/api/email-texts` | the 422 adds `unknown` and `suggestion: { name, label }` when one is close |
| POST | `/api/emails/preview` | adds `segments: [{ text, key }]`, `subjectKey`, `toTranslate`; its 422 carries `unknown` / `suggestion` |
| GET | `/api/email-templates` | each row adds `displayName`, `when: { editable, anchor, anchorLabel, days, direction, label, sentence }`, `shipped`; `whenLabel` reads « 2 jours avant l'arrivée » |
| GET | `/api/email-templates?view=timeline` | `{ groups: [{ id, label, templates }] }` in stay order |
| POST | `/api/email-templates/when` | `{ templateId?, days, direction }` → `{ offsetDays, sentence, example }` or 422 `{ field, message }` |
| POST / PUT | `/api/email-templates[/:id]` | accept `when: { days, direction }`, read by the server into `dayOffset`; 422 `{ field: 'days' \| 'direction' \| 'when', message }` (2026-10-19 bis) |
| DELETE | `/api/email-templates/:id` | 409 `SHIPPED_TEMPLATE` for a shipped email |

*2026-12-02 (rules 53–57):*

| Method | Path | Body / answer |
|---|---|---|
| GET | `/api/email-texts` | adds the section `dates-taken` and, after the shipped ones, one section per template of the operator's own: `{ id: 'template-<id>', title: <name>, when, custom: true, templates: [{ id, stableKey: null, name }], items }`; its subject item is keyed `subject:#<id>` |
| PUT | `/api/email-texts` | accepts `subject:#<id>` (same validation as a shipped subject; an unknown id is a 422 unknown key) |
| GET | `/api/email-texts/export` · POST `/import` | carry `subject:#<id>` (`email` = the template's name) |
| GET | `/api/email-templates`, `/:id` | `textsSection` on every row (`template-<id>` for the operator's own); `GET /:id` answers the same shape as a list row plus the bodies, so the one editor reads it whole |

*2026-10-18 bis:* `PUT /api/onboarding/emails` and `PUT /api/properties/:id` also take
`bedLinenProvided`; `PUT /api/properties/:id` keeps the stored `nameArticle` and `defaultCautionAmount`
when they are absent or empty (rules 28, 30).

**Integrated review of inte/plugins (2026-10-19)** — rule 46: `client/src/components/TokenTextField.jsx` remembers whether
each field has had a caret (pointer or key in it) and appends at the end otherwise.

## 5. Data model

The new table `property_arrival_facts` holds:
- `propertyId` (PK, FK cascade);
- `address`, `mapUrl`;
- `accessFr`, `accessEn`;
- `accessCodeEncrypted`;
- `wifiName`, `wifiPasswordEncrypted` (unread and unwritten since settings-3, rule 25 of `specs/settings/settings-fewer-fields.md`; dropped at the next release);
- `updatedAt`.

The new table `stay_text_flags` holds `key`, `language`, `autoTranslated`.

Migration is idempotent and needs no backfill. An empty table means no paragraph.

*2026-10-08:* `stay_text_flags.key` is the text key of §4.3 (`text:house`, `hook:1`…), with
`language` always `en` today. `properties.nameArticleConfirmed INTEGER NOT NULL DEFAULT 0` is added, and
set to 1 for every property that exists when it is added (rule 8 note).

*2026-10-18 (rules 28, 29, 34, 36):* `properties.pendingFacts TEXT NOT NULL DEFAULT ''` (comma-separated
`caution`, `cleaning`, `towels`; empty on every property that exists when it is added),
`properties.cleaningIncluded INTEGER` and `properties.towelsProvided INTEGER` (1 / 0, NULL: the options
decide), `properties.poolSeasonStart` / `poolSeasonEnd TEXT NOT NULL DEFAULT ''` (copied once from
`app_settings`, whose two columns stay in the table, unread), `app_settings.onboardingPropertyId INTEGER`.
One-shot content migration `cgv_link_condition_v1` (rule 36).

*2026-10-18 bis (rule 28):* `properties.bedLinenProvided INTEGER` (1 / 0, NULL: the options decide);
`pendingFacts` may also hold `linen`, set on a property the start assistant creates. Existing rows keep
NULL and nothing pending: no email moves.

## 6. UI / UX

See the summary page.
- **Desktop:** the sections sit on the left and the preview stays pinned on the right.
- **Mobile:** one column, and the preview opens under the section being edited (« Voir l'email »).
- *2026-10-18:* the bar reads « Textes » on a phone; leaving with unsaved texts asks first (rule 35);
  a property's empty text reads « Texte commun utilisé : … » (rule 35). The property's Séjour tab adds
  « Ménage de fin de séjour », « Linge de toilette » and « Piscine » (rules 28, 34); « Vos emails » adds
  « Code de la boîte à clés », « Caution (€) », and the two yes/no chip pairs (rules 28, 32).
- *2026-10-18 bis:* « Linge de lit » joins the Séjour tab and « Vos emails » (rule 28); the property
  page's article menu lists « au Fournil »… from the server and shows empty while unconfirmed (rule 30).
- *2026-10-19 (rules 41–45, the review's settings mocks 1–4 and 8):*
  - **Desktop (≥ 900 px):** above the sections, FR | EN and « N à traduire » (« Traduire » beside it
    when the platform key exists). One field per text, full width of the column; « + Variable » at the
    right of each text's name. The preview (« Aperçu · FR ») says « Cliquer une phrase pour la
    modifier. »; hover marks a sentence, a click scrolls the column to its field and focuses it, the
    sentence stays highlighted while it is typed.
  - **Tablet (~900 px):** the same; the one-language column is about twice as wide as each of the two
    side-by-side columns before.
  - **Mobile (≤ 600 px):** the rows stay one line until tapped (rule 25) and show the language chosen,
    « À traduire » in EN. « Voir l'email » shows the preview under the section; a tapped sentence opens a
    bottom sheet (rounded top, safe-area padding, at most 85 % of the height) with its field focused
    and « OK ». The variable list opens under the field, the width of the screen less 32 px.
  - **Emails › Modèles:** one list for every width — moment headers, rows of 44 px at least, the
    switch and « ⋯ » at the right; no table, no horizontal scroll at 390 px. The template dialog reads
    « Envoyé [2] jours [avant ▾] l'arrivée », the example day under it, the refusal under the number.
- *2026-10-19 (rules 37–39):* the preview pane of « Textes des emails » gains « Texte | HTML » beside
  FR | EN (text first). On a phone the switch wraps under the language toggle; the HTML frame is
  520 px high (640 px from `md`), and the email itself, 600 px at most, fills the 390 px width with a
  20 px margin. The start assistant's preview stays text only. Interactive mock (the real renderer,
  editable text, 390 / 1280, light / dark):
  [`docs/specs/2026-10-19-otp-field-and-guest-email-html.html`](../../docs/specs/2026-10-19-otp-field-and-guest-email-html.html).

## 7. Test plan

**Server unit tests:**
- `emails-without-wifi.unit.test.js` (new, 2, 2026-12-17) — rule 59: no Wi-Fi in the J-7 / J-2; the migration strips the stored blocks and the two stay texts; the Wi-Fi readiness check is gone.
- `property-own-article.unit.test.js` (new, 5, 2026-10-27) — rule 47: « La Bergerie » created from the
  page reads « à la », confirmed; a guess stays unconfirmed; a rename to « Les Pins »; the choices; the
  one-shot repair. `property-article-ambiguous-initial` now asserts the choices the page receives.
- `email-display-names-history.unit.test.js` (new, 3, 2026-10-27) — rule 48;
- paragraph composition and omission;
- encryption of the two secrets;
- the readiness checks, one test per check;
- token validation shared by the three editors;
- CSV round trip (export → import = no change), refusals with line numbers, `-` empties a text,
  separator detection;
- draft preview with the default reservation;
- test send not recorded;
- the translator protects tokens and fails without a partial state;
- **golden test: Solio's J-7/J-2 renderings are unchanged** (`productisation-golden`).

**Client unit tests:** sections in send order, chips shown as labels, preview pane states, import
summary, onboarding step.

**E2E:** fill the arrival facts, see them in the J-2 preview, export then re-import the file, run a test
send against the dev mail catcher.

**Manual check on mobile:** the page at 390px.

*2026-10-18 review:* server `email-texts-structure` (5, rule 27), `onboarding-facts-and-article` (12,
rules 28–33), `email-texts-csv-secrets` (3, rule 32), `property-pool-season` (4, rule 34),
`email-texts-cgv-link` (3, rule 36); client `TokenTextField.atomic-token` (4, rule 27),
`EmailTextsSettingsPage.unsaved-and-inherited` (4, rule 35), `PropertyDetail.arrival-and-facts` (4,
rules 28, 34, 35), `OnboardingPage.facts-and-resume` (4, rules 28–30, 32), `PropertyArrivalFacts` (4,
rewritten for the controlled block).

*Review of PR #720 (rule 40):* `guest-email-html` +3 (references and announced phones, parentheses and
apostrophe, no heading for the fallback name).

*2026-10-19 (rules 37–39):* server `guest-email-html` (10: escaping, links and only them, paragraphs /
lists / recap, a self-contained document, **golden: Solio's six sequence emails FR/EN keep their text
byte for byte and print no variable in HTML**, the heading, the sequence sending both parts with the
recorded text, the transport, the mail catcher's `multipart/alternative`, preview and test send);
client `EmailPreviewPane.html-part` (2); E2E `email-texts` reads the HTML part and the multipart from
the catcher and switches the preview to HTML.

*2026-10-18 bis (review of PR #705):* server `onboarding-reopen-keeps-seasons` (3, rule 29),
`property-update-keeps-unsent-facts` (4, rules 28, 30), `property-article-ambiguous-initial` (3,
rule 30), `bed-linen-pending-fact` (4, rule 28), `template-single-brace` (3, rule 27); client
`PropertyDetail.article-and-deposit` (4, rules 28, 30), `OnboardingPage.facts-and-resume` (+1, rule 28).
The `previewWithArticle` helper tests are gone with the helper.

*2026-10-19 (rules 41–45):* server `email-preview-tags` (5, rule 45: tagging keeps the words, split,
segments keyed by the page's keys, the preview equal to the real send on four emails × FR/EN, nothing
persisted, the test send and a real send carry no tag, the characters refused), `email-texts-variable-suggestion`
(3, rule 41), `email-texts-translate-count` (2, rule 42), `email-template-when-sentence` (3, rule 43),
`email-templates-timeline` (4, rule 44); `email-installment-template-timeline` (3, rule 49, adversarial review of the 2026-10-27 fixes, failed before); `email-texts-page`, `email-texts-csv`, `email-texts-tokens`,
`email-send-failure-and-when`, `email-mentions`, `stay-texts` follow the new names and the refusal's
`unknown`. Client `TokenTextField.variables-on-demand` (5, rules 41–42), `EmailTextsSettingsPage.one-language`
(3, rule 42), `EmailTextsSettingsPage.click-preview` (4, rules 41, 45), `EmailTemplatesPage.when-sentence`
(3, rule 43); `EmailTemplatesPage` rewritten for the timeline (rule 44), `TokenTextField`,
`MentionEditor`, `EmailTemplatesPage.texts-link`, `EmailTemplatesPage.token-view` and the page fixtures
follow the picker and the names. E2E `email-texts.spec.js` and `emails-page.spec.js` follow the names;
`email-texts.spec.js` adds a click on a sentence of the J-2 preview.

*2026-10-19 bis (review of PR #723):* server `email-preview-tags` +2 (a lone tag character, an empty
first name), `email-template-when-sentence` +3 (`when` in a write, a fixed moment refused, the
reachable example and its year); client `VariablePicker.inside-dialogs` (5: Échap and Entrée inside a
dialog and a sheet, Tab), `TokenTextField.variables-on-demand` (6: the typed `[` kept, replaced, input
method), `EmailTemplatesPage.when-sentence` +1 (pending and late answers), `EmailTemplatesPage` +1
(confirmation before « Envoi automatique », its place), `EmailTextsSettingsPage.click-preview` +1
(a folded field unfolds).

*2026-10-19 ter (merge of PR #720; rules 37–40 are its HTML part, this section's rules became
41–45):* `email-preview-tags` asserts the preview's `html` equals the HTML sent and carries no tag,
and that the test send and a real send carry their HTML part, tag-free; client
`EmailTextsSettingsPage.click-preview` +1 (no clickable sentence in the HTML view).

**Integrated review of inte/plugins (2026-10-19)** — rule 46: `components/__tests__/TokenTextField.never-focused.test.jsx` (3: appended with a
space, no double space / empty field, at the caret once placed).

**Performance review (2026-10-28, `specs/tech/inte-performance.md`)** — rules 50–52:
`pages/settings/__tests__/EmailTextsSettingsPage.performance.test.jsx` (6, fake timers: the preview is
requested at 0 ms on open, on a section change and after a save; typing still waits 400 ms and sends
once for a burst; a folded section's fields are absent and appear on opening; the payment section's
selector holds one of its own emails while another section is open). The `click-preview` suite keeps
rule 45 green with folded sections unmounted.

**2026-12-09 (rule 58, loop 2):** `j2-address-one-line.unit.test.js` (4: company and own address, CRLF, FR/EN); loop 2 r2 — `address-one-line.unit.test.js` (6: the helper, J-2, route link, ICS, both plugins' facts) and, for rule 44, `email-template-name-unique.unit.test.js` (3) + client `EmailTemplatesPage.row-names.test.jsx` (1).

**2026-12-02 (rules 53–57):** server `email-texts-every-email.unit.test.js` — the `dates-taken`
section and its preview; an operator's template gets its section, its subject read, written and refused
like a shipped one, its preview on an upcoming stay; its subject in the exported file and re-imported, a
deleted template's row refused; `textsSection` on every row (rules 53–55). Client
`EmailTemplatesPage.every-email.test.jsx` (every row navigates with its origin; « Nouveau modèle » opens
the dialog), `EmailTextsSettingsPage.return-to.test.jsx` (« Retour » to the origin, to `/emails` without
one, through the guard when dirty; the origin survives a property change), `EmailTemplateDialog.test.jsx`
(name only for the operator's own; auto mode asks first). E2E `email-texts.spec.js` + one path: Emails →
« Dates plus disponibles » → Retour lands on Emails. Manual: 390, 900, 1280 px.

## 8. Out of scope

- A rich-text (WYSIWYG) editor. The HTML part (rule 37) is derived, never edited.
- A payment button or any other markup in the HTML part (decision 15: plain links).
- HTML for the account emails and the internal notifications.
- A library of alternative tones.
- `.docx` import (formatting runs split tokens; research 2026-10-08).
- Per-channel templates.

## 9. Open questions

None. The choices are those recommended by the research of 2026-10-08, taken under the owner's
instruction to run the plan through.

**2026-12-02 (rules 53–57), resolved by the owner the same day in the interactive summary:**

1. ~~Where the operator's own templates sit on the page.~~ **After the shipped emails, under « Mes
   modèles ».**
2. ~~Whether the CSV file carries the operator's own templates' subjects.~~ **Yes.** The summary feared
   a name clash; the file keys rows by `clé`, so `subject:#<id>` needs no new column (rule 55).

## 10. Implementation progress

Implemented 2026-10-08 on `feature/email-texts-made-simple`.

**Server (50 tests, 8 files, one per subject):** `email-texts-arrival-facts` (6, rules 1–5),
`email-texts-readiness` (11, rules 6–8), `email-texts-tokens` (5, rules 10–11), `email-texts-page` (4,
rules 9, 24–25), `email-texts-csv` (8, rules 16–18, 22–23), `email-texts-preview` (7, rules 13–15),
`email-texts-translator` (5, rules 19–20), `email-texts-onboarding` (4, rule 21).
`email-mentions` now expects the labelled refusal (rule 11 note). The golden test
`productisation-golden` is unchanged and green. Server suite after merging `inte/plugins` (H2, #683):
5,038 tests after the review of 2026-10-17.

**Client (Vitest):** `EmailTextsSettingsPage` (8), `EmailTextsSettingsPage.preview` (4),
`EmailTextsSettingsPage.file` (4), `TokenTextField` (3), `ReadinessList` (3), `EmailPreviewPane` (3),
`PropertyArrivalFacts` (3), `EmailTemplatesPage.texts-link` (2), `OnboardingPage.emails-step` (2),
`readTextFile` (2);
`PropertyStayTexts` (1) and `EmailTemplatesPage.property-hooks` deleted with their components.

**E2E:** `e2e/specs/emails/email-texts.spec.js` (2): the arrival facts in the J-2 preview and a test send
read back from the dev mail catcher; export, then re-import with one changed and one refused row.
`onboarding.spec.js` follows the fifth step.

**Manual check:** the page, typing with the live preview, FR/EN, export then import with a refused row,
the property « Arrivée » block and the assistant's « Vos emails » at 390, 900 and 1280 px, on a copy of
the dev database: no console error, no horizontal scroll.

**2026-10-19 (rules 41–45):** see the Test plan note of the same date; measured on a copy of Solio's
database below.

**Solio, measured on a copy of the dev database (65 reservations, 12 templates):** every template ×
every reservation × FR/EN rendered before and after through the real preview path: 1,560 renderings
(780 of the six sequence emails), 0 differences — measured again after the review of 2026-10-17, with
the readiness list empty and no dashboard alert on that copy (70 texts, 7 folded as unused).

**UI/UX review, 2026-10-19 (`feature/ui-otp-html-emails`, target `inte/plugins`), rules 37–39:** every
guest send goes through `guestEmailMessage` (text unchanged, HTML derived); the preview answers `html`
and shows « Texte | HTML »; the dev mail catcher keeps `html` and `mime`. Server `guest-email-html` (10),
client `EmailPreviewPane.html-part` (2), E2E `email-texts` extended. Checked in a browser: the preview at
390 and 1280 px, the HTML part alone at 390 and 1280 px in light and dark, no horizontal scroll.

**2026-12-02 (rules 53–57, `feature/every-email-one-page`):** server `email-texts-every-email` (9 tests:
a shipped email of no fixed section gets its section before « Mes modèles », its subject written by id and an id of a fixed-section email refused;
`dates-taken` section and order, `sectionOf`, `textsSection` on every row and `GET /:id`, the operator's own
sections flagged `custom`, `subject:#<id>` written / refused / never reaching a shipped template,
CSV export and import with a duplicate and an unknown id, « N à traduire »); `email-texts-page` follows the
new section. Client `EmailTemplateDialog` (7), `EmailTemplatesPage.every-email` (4),
`EmailTextsSettingsPage.return-to` (5), `EmailTextsSettingsPage.own-templates` (3), `withReturnTo` (2),
`ReadinessList` (+1: the origin rides along on the page itself); `EmailTemplatesPage.*` suites follow the
row click (the former `body-on-open` suite, 3 tests, moved to the dialog: the editor now reads the whole
template from `GET /:id`). Totals: server 16,823 → 16,831 tests, client 5,445 → 5,464, E2E 241 green
(`email-texts.spec.js` +1: Emails → « Dates plus disponibles » → Retour lands on `/emails`).
Deviation: the dialog on the texts page is mounted only while open (its `useAppDialogs` needs the
provider), and its draft reaches the preview through `onDraftChange`.
