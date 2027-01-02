# Terms and conditions (CGV) owned by GuestFlow, with a recorded acceptance

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-website-booking`: rules 7-17, 23-25, 30 |
| **Branch** | `feature/terms-acceptance-record` |
| **Created** | 2026-09-21 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Release** | **X** — `/public/v1/booking-requests` refuses a request without acceptance (§3.4, decided by Adrien 2026-09-21) |
| **Depends on** | [public-api.md](../site/public-api.md), [wordpress-plugin.md](https://github.com/adn-dev-adrien/guestflow-wordpress/blob/main/specs/site/wordpress-plugin.md), [public-online-payment.md](../site/public-online-payment.md) |
| **Decision page** | none kept — the interactive mock-up validated on 2026-09-22 was folded into this spec (§6) and removed in the 2026-11-26 reorganization |


> **Reviewed 2026-11-26 (spec reorganization).** The mock-up `resume.html` carried nothing beyond this spec; its references are replaced by prose.

---

## 1. Context

A guest booking on domainesolio.com must tick « J'ai lu et j'accepte les conditions générales de
location » before the « Réserver » button unlocks. That checkbox is **not part of the booking engine**:
it is injected by the site mu-plugin `gf-seo-reservation.php` (then under `integrations/wordpress/solio-site/`,
the deployment's private repository since 2026-10-19 ([phase P](../plugins/plugins-phase-p-productisation.md) rule 30); lines 403-411) and only toggles the button's `disabled` state (line 611). The click then forwards to
the GuestFlow plugin's own button, which posts `stay + guest + message + _hp` to
`POST /public/v1/booking-requests`. Nothing about the terms travels:

- `publicBookingRequestController.create` reads no acceptance field;
- no column or table stores an acceptance, a timestamp, or which text was accepted;
- the only date kept is the devis `createdAt`, which proves a request was made, not that the terms
  were accepted;
- the check is purely cosmetic: a request that skips the checkbox is accepted by the server.

The CGV themselves live in a WordPress page (`/cgv/`, FR + EN blocks with a language switch), edited in
place, whose text also moves when a quoted fact changes (`[solio_caution]`). « The current page » is
therefore no evidence of what a guest saw on a given day. For a distance contract the burden of
proving the pre-contractual information rests on the professional (Code de la consommation,
art. L221-7), and the contract must be confirmed on a durable medium (art. L221-13).

**Rate-limit defect found on the way (fixed here, §3.6).** The plugin's PHP proxy calls GuestFlow
server-to-server without forwarding the visitor's address, so every booking request reaches GuestFlow
from the WordPress host's single IP. `bookingRequestLimiter` (5 / hour / IP) therefore caps the
**whole site** at 5 booking requests an hour — the sixth guest of a busy hour is refused.

## 2. Goal

The CGV are written and versioned in GuestFlow and published to the site from there. Every booking
made on the website carries a tamper-resistant record of the version accepted — server time, IP,
browser — shown on the fiche; a request without it is refused; the confirmation email links to the
exact version accepted.

## 3. Functional rules

### 3.1 Writing and publishing the CGV (GuestFlow)
1. A new page **Paramètres → Conditions générales** holds the CGV as **Markdown, one text in French and
   one in English**, with a live preview of each.
2. The text may use **variables** resolved by GuestFlow from its own data: `{{raisonSociale}}`,
   `{{adresse}}`, `{{siret}}`, `{{email}}`, `{{telephone}}` (Paramètres → Établissement) and
   `{{cautions}}` (a Markdown list « <logement> : <montant> » of every property's default security
   deposit — properties carry no active/archived flag). An unknown variable blocks publication; the page
   names it in an alert above the draft.
3. There is always at most **one draft** (saved with the page's Save) and zero or more **published
   versions**, numbered 1, 2, 3… **A published version can never be edited or deleted.** « Publier »
   freezes the **saved** draft into version N+1 (the button stays disabled while the editor holds
   unsaved changes, and when nothing changed since the current version); the draft stays as it is.
4. Publishing **freezes** the version: variables are resolved, Markdown is rendered to sanitised HTML
   (FR and EN), and GuestFlow stores that HTML with its SHA-256 and the publication instant. A later
   change to a fact (a deposit amount, the address) does **not** alter a published version; the page
   instead shows « Un élément cité a changé depuis la version N — publiez une nouvelle version pour
   l'intégrer » with the list of the changed variables.
5. The **current version** is the most recent published one. Publishing a version makes it current
   immediately (no scheduled date in this spec).
6. The page lists the published versions (number, publication date, number of acceptances, « Voir »),
   newest first.

### 3.5 What is recorded, and where it shows
18. An **acceptance** holds: the reservation/devis, the **acceptance instant** (GuestFlow server clock,
    UTC, millisecond precision — never a client time), the **version** accepted, the visitor's **IP**
    and **User-Agent** relayed by the proxy, and the plugin version (`X-GuestFlow-Plugin` header).
19. It is **append-only**: no endpoint edits or deletes it; editing the devis, converting it into a
    reservation, re-pricing or cancelling keep it. It is deleted only with its row. (Amended
    2026-10-01: the conversion inserts a **new** reservation row and the acceptance stays on the devis
    — see rule 29.)
20. The creation writes a `terms_accepted` entry in `reservation_history` (« Historique des
    modifications »).
21. The fiche of a public request (`GET /api/reservations/:id` and `GET /api/devis/:id` both carry the
    block as `cgv`) shows in the client block « CGV v3 acceptées le 21/09/2026 à
    14:32:07 » (Europe/Paris) with « Détails » opening a dialog: instant (Paris + UTC), IP, browser, plugin
    version, version number, publication date and short hash, and « Voir le texte accepté » (the frozen HTML, in a
    sandboxed iframe, FR/EN tabs). A public request without acceptance (made before this feature, or
    while the emergency switch was off) shows « CGV : aucune acceptation enregistrée » in the warning
    colour. A back-office devis shows nothing.
22. The server ships this block ready to print (`termsAcceptance` + `termsAcceptanceState:
    'recorded' | 'missing' | 'not_applicable'`); the client formats nothing.

### 3.7 Confirmation email
26. The `reservation_confirmation` template (FR and EN) gains a variable **`{{cgvUrl}}`** =
    `<PUBLIC_SITE_ORIGIN>/cgv/?v=<accepted version>` — the online CGV pinned to the version accepted.
    For a reservation without acceptance the variable resolves to the current version's URL.
27. The default template gets one paragraph, in the tone of guest emails, just before « Une question… »:
    FR « Vous retrouverez à tout moment les conditions générales de votre séjour ici : {{cgvUrl}} » /
    EN « You can find the terms and conditions of your stay here at any time: {{cgvUrl}} », wrapped in
    `{{#if hasCgvUrl}}…{{/if}}` so it disappears while no version is published or no site origin is
    known. (Wording changed at implementation from « que vous avez acceptées »: a stay booked by phone
    gets the current version and never ticked anything.) A migration inserts the same paragraph into the
    stored FR and EN confirmation templates when they do not already contain `{{cgvUrl}}` (end of body
    when the operator removed « Une question… »). The template editor gains « Lien CGV » and « Si CGV
    publiées ». Sending mode is unchanged (each template's `sendMode`). The origin is
    `app_settings.publicSiteOrigin`, else `PUBLIC_SITE_ORIGIN`.

### 3.8 Rollout order (production)
28. (1) Install the release; online booking answers 503 until (2). (2) In Paramètres → Conditions
    générales, publish version 1 (Claude prepares the draft from the current `/cgv/` text, with
    variables in place of the hard-coded facts; Adrien reviews and publishes). (3) Update the plugin to
    1.8.0 from WordPress, set « Proxys de confiance », replace the `/cgv/` page content with
    `[guestflow_cgv]`, deploy the mu-plugin without its checkbox. (4) Test booking end to end.
    Window of unavailability: between (1) and (3), to be done in one sitting, off-peak.
    > **Sans test** — production procedure, not behaviour of the code.

### 3.9 A converted request keeps its proof (added 2026-10-01)
29. Converting a website request inserts a new reservation row (`convertToReservation`), and the
    acceptance stays on the devis row, which keeps `convertedReservationId`. Until this rule, the stay
    looked for an acceptance under its own id only: its fiche read « CGV : aucune acceptation
    enregistrée » and its `{{cgvUrl}}` pointed at the current version. Now:
    - the fiche block (rule 21) and `{{cgvUrl}}` (rule 26) of a reservation read the acceptance recorded
      on the reservation **or on the devis it was converted from**. The record itself is not moved or
      copied (rule 19);
    - deleting a converted devis that carries an acceptance is refused with 409 « Ce devis porte
      l'acceptation des CGV de la réservation qui en est issue : il ne peut pas être supprimé. », since
      the delete would cascade the stay's proof away. An unconverted request is deleted with its
      acceptance, as before.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/settings/routes/` | ~~`server/src/routes/public/index.js`~~ | T | Order: API key → `visitorContext` → `publicApiLimiter` (rule 24); mounts `terms`. |
| `server/src/domains/settings/routes/` | `server/src/domains/settings/routes/terms.js` | C | Admin: overview, draft save, preview, publish, enforcement switch, version content. |
| `server/src/index.js` | `server/src/index.js` | T | Mounts `/api/terms` (admin-only through the deny-by-default role guard). |
| `server/src/domains/settings/controllers/` | `server/src/domains/settings/controllers/termsController.js` | C | Overview (can publish? unknown variables, stale facts, outdated plugin), publication of the saved draft, fiche block (rules 21-22), Paris-time labels. |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js`, `server/src/domains/devis/controllers/devisController.js` | T | Add the `cgv` fiche block to `GET /api/reservations/:id` and `GET /api/devis/:id`. |
| `server/src/domains/settings/models/` | `server/src/domains/settings/models/termsModel.js` | C | Draft, versions (insert-only, number allocated in a transaction), acceptances (insert-only, with their `terms_accepted` history entry). Statements prepared lazily so controllers stay loadable on test schemas. |
| `server/src/domains/settings/models/` | `server/src/domains/settings/models/settingsModel.js` | T | `requireTermsAcceptance` (default 1), `lastSeenPluginVersion`, accessor `termsSettings()`. |
| `server/src/middleware/` | `server/src/shared/visitorContext.js` | C | Reads `X-GuestFlow-Visitor-IP` (validated), `-UA` (≤ 512), `X-GuestFlow-Plugin` into `req.visitor`, after the key check. |
| `server/src/middleware/` | `server/src/domains/catalogue/utils/rateLimiters.js` | T | `publicVisitorKey` (visitor IP, else `req.ip`, through `ipKeyGenerator`) for the three public limiters. |
| `server/src/domains/settings/utils/` | `server/src/domains/settings/utils/termsRenderer.js` | C | Pure: variables, escape-first Markdown subset → HTML, SHA-256. **No dependency**: every character is HTML-escaped before any tag is produced, so no operator HTML can reach the site; supported: `##`/`###`, paragraphs, `-` lists, `**bold**`, `*italic*`, `[text](https://…)`. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationEmailGraph.js` | T | `loadTermsVersion` — accepted version, else current, else null. |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailContextBuilder.js` | T | `{{cgvUrl}}` + flag `hasCgvUrl`. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationEmailSender.js`, `server/src/domains/emails/utils/emailAutoSendRunner.js`, `server/src/domains/emails/controllers/emailsController.js` | T | Pass `termsVersion` to the context builder (the sequence runner gets it from the graph). |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/guestEmailSequenceTemplates.js` | T | The confirmation paragraph (rule 27), exported for the migration. |
| `server/src/database.js` / `server/src/schema.sql` | both | T | Tables, settings columns, migration (§5). |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/settings/TermsSettingsPage.jsx` | C | Draft editor FR/EN + preview, publish, versions, emergency switch; renders the server overview. |
| `client/src/App.jsx`, `client/src/constants/` | `client/src/App.jsx`, `client/src/constants/settingsMenu.js`, `client/src/constants/roles.js` | T | Route `/parametres/conditions-generales` (admin), menu entry after Plateformes (Q6). |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | `TermsAcceptanceLine` in the client block, from `res.cgv` / `devis.cgv`. |
| `server/src/domains/emails/utils/`, `client/src/components/` | `server/src/domains/emails/utils/templateTokens.js`, `client/src/components/EmailTemplateDialog.jsx` | T | Chips « Lien des CGV » (`{{cgvUrl}}`) and « Si CGV publiées » (`{{#if hasCgvUrl}}`), served by the token catalogue (`chipsForTemplate`) and shown in the template dialog. *Were buttons of `client/src/pages/EmailTemplatesPage.jsx`, replaced by the catalogue in #693 (`specs/emails/guest-email-texts-made-simple.md`).* |
| `client/src/components/` | `client/src/components/reservation/TermsAcceptanceLine.jsx` | C | Line + « Détails » dialog + archived text. |
| `client/src/components/` | `client/src/components/HistoryPanel.jsx` | T | Title « CGV acceptées en ligne » for `terms_accepted`. |
| `client/src/components/` | `client/src/components/SandboxedHtmlFrame.jsx` | C | Generic: server HTML in an `<iframe sandbox="">` — the one way GuestFlow shows HTML it did not build as React. |
| `client/src/components/` | `client/src/components/ArchivedHtmlDialog.jsx` | C | Generic: dialog around `SandboxedHtmlFrame`, optional tabs (FR/EN). |
| `client/src/components/` | `client/src/components/MarkdownEditorField.jsx` | C | Generic: textarea + server-rendered preview; side by side from `md`, « Aperçu » toggle below. |
| `client/src/services/reservationsApi.js` | `client/src/services/reservationsApi.js` | T | Terms endpoints. |

| Category | Components | Notes |
|---|---|---|
| **Consumed** | `PageActionBar`, `ConfirmDialog`, `SummaryItem`, `EmptyState`, `ErrorAlert`, `LoadingState` | |
| **Created (generic)** | `SandboxedHtmlFrame`, `ArchivedHtmlDialog`, `MarkdownEditorField` | Archived emails (`email_log`) and email-template editing are the next users. |
| **Specific** | `TermsAcceptanceLine` | Tied to this record's shape. |

### 4.3 WordPress

| File | T/C | Responsibility |
|---|---|---|
| `integrations/wordpress/guestflow-booking/includes/class-gf-api-client.php` | T | `X-GuestFlow-Plugin`, `X-GuestFlow-Visitor-IP` (REMOTE_ADDR, or the right-most untrusted `X-Forwarded-For` hop behind a trusted proxy), `X-GuestFlow-Visitor-UA` on every call. |
| `integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php` | T | `GET /terms` (60 s) route; booking body: drops `termsAcceptance` / `acceptedAt`. |
| `integrations/wordpress/guestflow-booking/includes/class-gf-settings.php` | T | « Page des conditions générales » (URL) and « Proxys de confiance ». |
| `integrations/wordpress/guestflow-booking/includes/class-gf-shortcodes.php` | C | `[guestflow_cgv]` (rule 8), output through `wp_kses_post`. |
| `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php`, `integrations/wordpress/guestflow-booking/assets/style.css` | T | `cgvPageUrl` + i18n strings; checkbox style. |
| `integrations/wordpress/guestflow-booking/blocks/booking/view.js` | T | Checkbox, refusal on click, `termsVersion`, `TERMS_OUTDATED` handling. |
| `integrations/wordpress/guestflow-booking/guestflow-booking.php`, `integrations/wordpress/guestflow-booking/readme.txt` | T | 1.8.0 + changelog. |
| site `integrations/wordpress/solio-site/mu-plugins/gf-seo-reservation.php` (private repository since 2026-10-19) | T | Removes its own checkbox and its gating of « Réserver »; dresses the plugin's checkbox in the site colours. |

### 4.4 API contract

| Method | Endpoint | Response / errors |
|---|---|---|
| GET | `/public/v1/terms` | `{ data: { version, publishedAt, html: { fr, en }, currentVersion } }` · `503 TERMS_NOT_CONFIGURED` |
| GET | `/public/v1/terms/:version` | same shape · `404 TERMS_NOT_FOUND` |
| POST | `/public/v1/booking-requests` | body + `termsVersion` · new errors `422 TERMS_NOT_ACCEPTED`, `409 TERMS_OUTDATED` (`details[0].currentVersion`), `503 TERMS_NOT_CONFIGURED` |

| Method | Endpoint | Body / response |
|---|---|---|
| GET | `/api/terms` | Overview: `draft`, `current`, `nextVersion`, `canPublish`, `publishBlockedReason`, `unknownVariables`, `staleVariables`, `variables`, `versions[{ version, publishedAtLabel, shortHash, acceptanceCount }]`, `requireTermsAcceptance`, `lastSeenPluginVersion`, `pluginOutdated`, `minPluginVersion` |
| PUT | `/api/terms/draft` | `{ fr, en }` → overview |
| POST | `/api/terms/preview` | `{ fr, en }` → `{ html: { fr, en }, unknownVariables }` |
| POST | `/api/terms/publish` | → overview · `422` if empty text, unknown variables or nothing new |
| PUT | `/api/terms/enforcement` | `{ requireTermsAcceptance: boolean }` → overview |
| GET | `/api/terms/versions/:version` | `{ version, publishedAtLabel, contentHash, html: { fr, en } }` |
| GET | `/api/reservations/:id`, `/api/devis/:id` (existing) | + `cgv: { termsAcceptanceState, termsAcceptance }` |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

See the other half.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.

## 10. Implementation notes (2026-09-22)

Deviations from the approved text, all reflected in the rules above: booking block French-only
(rule 10); the proof travels in headers, not in the body (rule 12); no Markdown dependency (§4.1);
`{{cautions}}` lists every property (rule 2); confirmation wording « de votre séjour » and paragraph
conditional on `hasCgvUrl` (rule 27); no dashboard alert (rule 16); `GET /api/devis/:id` also carries
the block (rule 21); the page names unknown variables and warns about an outdated plugin, both verdicts
computed by the server.
