# Gîtes de France — fill the reservation fiche from the booking e-mail

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-gites-de-france-intake`: rules 0-16, 18, 21, 23, 24, 26, 28, 29, 35-38 |
| **Branch** | `feature/plugin-gites-de-france-intake` → **`inte/plugins`** _(created once approved)_ |
| **Plugin id** | `gites-de-france-intake` — not installed by default |
| **Created** | 2026-10-15 |
| **Author** | Adrien |
| **Related PR** | — |
| **Decision page** | [docs/specs/2026-10-15-gites-de-france-mail-intake.html](../../docs/specs/2026-10-15-gites-de-france-mail-intake.html) |

> **Amended 2026-12-19 (`specs/plugins/plugins-list-detail.md`).** The plugin's card is on its plugin page (Paramètres › Plugins › Gîtes de France), no longer a tab of Intégrations; the gîte numbers are typed in the property sheet, tab Plateformes, through `ctx.propertyIdentifier` (storage unchanged: `giteNumbers`).

---

## 1. Context

A Gîtes de France booking reaches GuestFlow through the iCal feed of gîte 309700
(`reservation.itea.fr/iCal_…`). The feed only carries dates: the import creates a placeholder fiche
(client « Ical Booked », 1 adult, no booking number, empty « Paiement plateforme »). Everything else
has to be copied by hand from the ITEA owner portal (`prop.itea.fr`).

On 2026-10-15 the first fiche was completed this way with `/platform-booking-intake` (dossier 11773 →
réservation 22308), and the money rule was measured on 8 settled dossiers
(`.claude/skills/platform-booking-intake/references/gites-de-france.md`):

```
Montant net propriétaire = Prix location + Options − round(10 % × Prix location)
Brut to type             = Prix location + Options + Taxe de séjour        (frais de dossier excluded)
```

Copying by hand is where the errors come from: three past fiches (Xray, Borealis, Quebec) hold
the guest's « Prix total client » as brut, so their commission silently absorbed the centrale's
booking fees — and the ✓ « cohérent avec le virement » still showed.

Two automatic sources exist:

**A — the booking e-mail.** For every new booking the centrale sends, to `contact@domainesolio.com`,
a mail « Une nouvelle réservation a été effectuée pour votre logement 309700 Domaine Solio ». Real
sample (dossier 11773):

```
Réservation n° 11773-2026            État : Réservation confirmée
Gîte 309700 | Domaine Solio
du 13/11/2026 à partir de 16h00      au 15/11/2026 avant 10h00 (2 nuits)
Réservation effectuée par : IOTA Lucie
8 adultes, 2 enfants et 2 bébés      Pas de chien, pas de chat
lucie.renard@example.com                 0700000001
Détail des suppléments    Forfait ménage ( 1 ) x 1    80.00 €
Montant net de la location 454.00 €  Total des options 80.00 €   Total net : 534.00 €
une taxe de séjour d'un montant de 19.20 € … Nous la reverserons directement à votre mairie
```

It carries everything **except** the guest's postal address and the **gross rent** (it gives the
rent *net of commission*: 454 = 504 − 50).

**B — the ITEA portal.** `prop.itea.fr` shows the full contract (gross rent, address, fees) and offers
a CSV export (« Recherche/Export »). Reading it automatically means GuestFlow storing Adrien's ITEA
password and logging in as him on a third-party portal whose HTML can change at any time. The
« Liste dossiers par mail » tab is not a per-booking feed (yearly recap only).

## 2. Goal

When a Gîtes de France booking arrives, the operator opens a fiche that is already complete — guest,
party, booking number, options and « Paiement plateforme » reconciled to the payout — and only has to
glance at it. When the e-mail cannot settle a figure, the fiche says exactly which one and offers the
choice in one click.

---

## 3. Functional rules

### 3.4 Matching and applying
17. `ctx.core.reservations.update` refuses a stay that has started or is past (`409 PAST_RESERVATION`):
    those stay the operator's, as the fiche's own lock already says.
19. *(Fixed at the 2026-10-27 spec review.)* The guest's client is created **in the same transaction as the
    fiche's update**: the plugin hands its find-or-create payload to `ctx.core.reservations.update(id, patch,
    { label, client })` (SDK 2.7.0) instead of calling `ctx.core.clients.findOrCreate` first. A fiche the core
    refuses for any reason (capacity, validation, a race with the start of the stay) rolls the client back:
    no orphan client holds the guest's personal data. Test: `tests/plugin-intake-client-in-update-transaction.unit.test.js`.
20. *(Added 2026-10-28, audit findings F2 and injection #1.)* **The sender is proven, not read.** IMAP `SEARCH FROM` is a substring
    match over the whole From field, display name included; the SDK reader (`mailAuthentication.js`) therefore
    keeps a mail only when its header From address **equals** the configured sender
    (case-insensitive), and flags it `authenticated` only when the `Authentication-Results` header written by the
    mailbox's own server reports `dkim=pass` with a signing domain (`header.d`, or the domain of `header.i`) equal
    to the sender's domain or listed in the `senderDomains` setting, or a subdomain of one of them (DMARC relaxed
    alignment, amended 2026-12-22 — `airbnb-mail-intake.md` rule 22). Only one such header is trusted: the one
    whose `authserv-id` is the `trustedAuthservId` setting (« Serveur de réception »), or, when empty, the provider's
    known name (`smtp.gmail.com` → `mx.google.com`); for any other provider with the setting empty, no mail is
    authenticated, so every one is a proposal. The header is read with an RFC 8601 tokenizer (quoted strings and
    nested comments never split a result) and only the `dkim` result's `header.d` / `header.i` count. A mail that
    fails is stored (`senderVerified = 0`) and, once matched, becomes a **proposal** — also listed on the dashboard
    (rule 15 / 14) so it never sits unseen — whose banner is
    « Expéditeur non vérifié » — it is never auto-applied, whatever `autoApply` says; the operator can still
    apply it by hand. A forged proposal never counts as « already handled » for rule 8's dossier dedup, so it cannot
    shadow the genuine mail, and an unauthenticated mail that does not parse leaves no row. Tests:
    `server/src/tests/mail-sender-authentication.unit.test.js`, `gites-de-france-intake/tests/sender-verification.unit.test.js`,
    `IntakeBanner.sender-verification.test.jsx`.
22. *(Added 2026-10-28, audit finding H1 of authz.)* **The mailbox password has one destination.** The reader
    connects over implicit TLS on 993 and requires STARTTLS on any other port (never plaintext); **the SDK pins the
    host itself** (`sdk.mailbox.resolveImapHost`, applied inside `readMailsFrom` / `testConnection` against the core's
    SMTP host, whatever the caller passes — so it holds for any plugin version): the SMTP server's own host, its
    `imap.` counterpart, or a host one label away under the same parent (never two labels, a public suffix or an
    IP), a configured host elsewhere being refused at save and ignored at use. The card shows the host used.
    `imapHost`, `imapPort`, `senderAddress`, `senderDomains` and `trustedAuthservId` are declared `supportLocked`:
    refused to a support session when changed (`specs/hosting/hosting-h2-account-security.md` rule 18, which also refuses a
    plugin rollback). Test:
    `server/src/tests/mail-intake-credential-destination.unit.test.js`.
25. *(Added 2026-10-28, audit finding F2.)* **A hostile mail costs milliseconds and is read once.** Mail text over
    256 KB is refused, the supplements are cut after each « € » (no pattern backtracks across the mail), the SDK
    reader skips parts over 256 KB and reduces HTML in linear time. An unauthenticated mail that does not parse
    is stored as `ignored` (never open, never on the dashboard) instead of leaving no row, so it is not parsed
    again at each pass (rule 20 amended). Tests: same file, `server/src/tests/mail-reader-limits.unit.test.js`.
27. *(Added 2026-10-28, review of PR #849.)* **A real HTML-only mail reads like the plain-text fixture.** `htmlToText`
    renders as a browser does: entities are decoded, whitespace of the source is one space inside a text run, and only
    block tags (`tr`, `td`, `th`, `br`, `p`, `div`, `li`, headings, lists) start a line, so a label and its value split
    over source lines, a `<tr>` per line, a `<br>` per line or every cell in one row give the same result. The party
    is the « picto personnes » line, or the line right after the name; a second « N adultes » line, e-mail line
    or phone line in the contact block refuses the mail (a name carrying a line break, raw or `&#10;`). Tests:
    `gites-de-france-intake/tests/html-layouts.unit.test.js`.
30. **A pass downloads each mail once, and holds none** (audit r3, external N5, 2026-10-29; amends rules 3 and
    25). The reader (SDK 2.15.0) takes `seen(messageId)` — a known Message-ID is skipped before its body is
    downloaded — `onMail(mail)` — each mail is handed over as it is read, none is kept — and `limit` (the service
    passes 200: a pass downloads at most 200 bodies, newest first). A mail of another kind from the centrale
    (« Autre type de mail ») and a part over 256 KB (`skipped: 'tooLarge'`, « Mail trop volumineux ») are
    remembered as `ignored` rows, out of every list, and read again when the plugin's version changes (rule 25).
    Heap and downloads are bounded however many mails were forged. Tests: `tests/mail-reader-flood.unit.test.js`,
    `gites-de-france-intake/tests/mail-flood.unit.test.js`.
31. *(Added (review of PR #865, 2026-10-29). (a) The cap bounds only the UNAUTHENTICATED mails: a mail with a good DKIM verdict
    is read whatever the cap, in a first phase (the verdict comes from the headers, known before any body). That
    guarantee holds ONLY when the receiving server's `authserv-id` is known (Gmail, or `trustedAuthservId` set):
    on any other mailbox no mail can be verified and rule 32 applies instead (rewritten 2026-10-29, audit r4,
    external N1: the first wording claimed « a forged flood cannot push a genuine booking out of the 30-day
    window » without that condition).
    (b) The envelopes and the authentication header are fetched in bulk, 500 UIDs per request, instead of one
    request per mail. (c) A pass is single-flight: the running promise lives at `register()` scope of the plugin's
    `index.js` (each call builds its own service), so the job tick and « Lire maintenant » share one IMAP pass and
    one result; the guard lives in the SDK mount (`specs/plugins/sdk-mail-intake-base.md` rule 5). `insert` is `ON CONFLICT(messageId) DO NOTHING`, returns
    `null` when nothing was written, and a pass counts as `read` only the intake rows it wrote: a mail of another
    kind (invoice, newsletter), remembered `ignored` as « Autre type de mail », is not counted (amended 2026-12-18,
    `specs/plugins/sdk-mail-intake-base.md` question 1: it used to be, unlike the Airbnb plugin). Test:
    `tests/mail-intake-single-flight.unit.test.js`. (d) `count()` (« N mails … lus ») leaves out `ignored`
    rows, and an `ignored` row older than the 30-day window plus one day is purged at the start of a pass.
    Tests: `tests/mail-reader-flood.unit.test.js`, `gites-de-france-intake/tests/mail-flood.unit.test.js`.
32. **When nothing can be verified, the cap is shared between the newest and the oldest unread mails; a capped
    pass says so; a batch never blocks the server** (audit r4, external N1 and N2, 2026-10-29, SDK 2.16.0).
    (a) With no trusted `authserv-id` every mail is unauthenticated, so a forged flood used to share the 200-mail
    cap with the genuine mails, newest first, and could keep a genuine booking unread. The reader now reads the
    newest half of the cap (a fresh mail is still read at once) and the OLDEST half of the unread mails: the front
    of the backlog moves by half a cap every pass whatever arrives behind it, so a mail with `k` unread mails older
    than it is read within `ceil((k + 1) / 100)` passes. This is a DELAY, not a guarantee against loss. Measured
    (deque model, 30-day window): under a sustained flood of `r` forged mails per pass, `r` above 200, a mail can
    wait up to 30 days (about t/2 for a mail arriving on day t at `r` = 250) and mails start to be lost after about
    `30 + 3000 / (r - 200)` days (day 89 at 250 per pass, day 60 at 300, day 34 at 1000), never inside the first
    30 days. Setting `trustedAuthservId` removes the limit (rule 31(a)); a WRONG `trustedAuthservId` verifies
    nothing yet keeps the newest-only cap, as a trusted one does. (b) A pass that leaves mails behind reports them
    (`onCap({ notRead, limit })`, the pass result carries `unread`); the plugin shows the line only once TWO passes
    in a row hit the cap (a first read of a 30-day backlog or a re-read after a parser update drains within a
    pass or two and is no flood), and clears it with a pass that is not capped, is skipped or throws
    (`unreadMails`, `unreadStreak` settings). The home line is « Mails Gîtes de France non lus : N (afflux). » with
    « Plafond de lecture atteint » and counts as ONE subject; with mails to check it adds « · N non lus
    (afflux) » to « Mails Gîtes de France à vérifier ». (c) `verifyDkim`: the FIRST `Authentication-Results` header whose
    authserv-id is the trusted one decides, as before (the receiving server writes its own on top; a header
    below is the sender's). It is found by a prefix test plus a boundary (`;`, whitespace or end of value), so
    `mx.google.com.x` is not it, and only it is tokenized; when it is over 4 KB the verification is REFUSED
    (`oversized-authentication-results`) and no later header is tried: skipping it would believe a forged header
    below it. An authserv-id preceded by a comment (RFC 8601 CFWS) is not found and fails closed. The batch loop
    gives the event loop a turn (`setImmediate`) every 25 mails, so 500 mails of 64 KB headers no longer block the
    server for a second. Gîtes de France 1.4.6 asks for `sdk ^2.16.0`. Tests: `tests/mail-reader-unverifiable.unit.test.js`,
    `tests/sdk-mail-intake-base.unit.test.js`.
33. **The reader keeps small records** (audit r5, N3, 2026-10-30): see `airbnb-mail-intake.md` rule 33; the
    counters `lastRunAt`, `unreadMails`, `unreadStreak` are `internal` settings (`plugins-phase-1-sdk.md` rule 34).
    Gîtes de France 1.4.7 asks for `sdk ^2.17.0`.
34. **An unparsable Date header or a throwing mail never stops a pass** (audit r5, review of PR #874, R1): see
    `airbnb-mail-intake.md` rule 34. The genuine booking is applied beside a forged `Date: not a date` or 32 KB Date,
    with and without a trusted server. A database error (`SQLITE_*`) on a mail stores nothing and the next pass retries it (R2); any other error is stored `error` for a verified mail, `ignored` otherwise. Test: `tests/unparsable-date-header.unit.test.js`.
## 4. Architecture

### 4.1 Core — generic SDK additions (no Gîtes de France code in the core)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | `update(req, res)` becomes a 3-line adapter over `performUpdate(id, body, { unlockPast })` → `{ status, body }`: the same validation, pricing, history and `reservation.updated` event, callable without Express. Verified identical on the dev base: a fiche saved from the UI and through the service give the same figures (réservation 22270). |
| `server/src/domains/payments/utils/` | `server/src/domains/reservations/utils/resultRecorder.js` | C | The stand-in `res` that records `{ status, body }`. |
| `utils/` | `server/src/domains/reservations/utils/reservationUpdateBody.js` | C | `toUpdateBody(stored, autoEnabledIds)`: a stored reservation → the full PUT body the fiche sends (the PUT rewrites every column, so a partial update must carry the rest as it is). Mirrors `client/src/utils/bookingFormHydration.js` + the fiche's save payload. |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/coreServices.js` | T | `ctx.core.reservations.update(id, patch, { label })` (stored body + patch → `performUpdate`; `label` adds a history line « Origine »; refused on a started stay, rule 17), `ctx.core.reservations.suggestBeds(propertyId, party)`, `ctx.core.clients.findOrCreate(fields)` (by e-mail), `ctx.core.settings.mailbox()` → `{ host, user, password }` of the sending mailbox. |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | New slot **`reservation.banners`** at the top of the form column, with `onReservationChanged` to reload the fiche after a plugin wrote it (`reservation.cards` sits below the finance section — too late for a « vérifie ceci » banner). |
| `client/src/constants/` | `client/src/constants/plugins.js` | T | `/settings/integrations` also exists when only this plugin is active. |
| `client/src/components/` | `client/src/components/PluginCard.jsx` | T | The `mail` icon. |

### 4.2 The plugin — server (`server/src/plugins/gites-de-france-intake/`)

| File | T/C | Responsibility |
|---|---|---|
| `server/src/plugins/sdk/mailboxReader.js` | C | `imapflow` wrapper: recent messages from the sender, text body, read-only. |
| `server/src/tests/*.unit.test.js` | C | §7. |
| `server/src/domains/settings/utils/pluginCatalogue.js` | T | `PLUGIN_CATALOG` entry. |
| `server/src/plugins/index.js` | T | Registration. |
| `server/package.json` | T | `imapflow` (single dependency file; plugins are built in). |

### 4.3 The plugin — client (`client/src/plugins/gites-de-france-intake/`)

| File / slot | Responsibility |
|---|---|
| `client/src/plugins/index.js`, `client/src/constants/plugins.js` | Registration, `PLUGIN_IDS`. |
| `client/src/services/calendarApi.js` | The seven calls of §4.4. |

### 4.4 API contract (plugin routes, behind auth, 404 `PLUGIN_INACTIVE` when the plugin is not live)

| Method | Endpoint | Body | Response |
|---|---|---|---|
| GET | `/api/gdf-intake/reservation/:reservationId` | — | `{ intake: { id, status, error, receivedAt, receivedLabel, dossierNumber, netRent, rentCandidates: [{ rent, commission }], customLines: [{ label, amount }], iteaUrl } \| null }` — the banner, ready to render |
| POST | `/api/gdf-intake/:intakeId/apply` | `{ rent? }` | `{ status }` (`rent` chooses between two candidates; without one, a written intake answers its status and writes nothing, rule 12; « Saisie ignorée » when dismissed; 400 + `{ error }` on refusal) |
| POST | `/api/gdf-intake/:intakeId/dismiss` | — | `{ ok }` |
| GET | `/api/gdf-intake` | — | `{ items }` — intakes in error, or pending > 24 h (dashboard) |
| POST | `/api/gdf-intake/run` | — | `{ read, applied?, needs_rent?, proposed?, pending?, error?, ignored? }` or `{ skipped }` (« Relever maintenant ») |
| POST | `/api/gdf-intake/test-mailbox` | — | `{ ok, error? }`, never echoes the password |
| GET | `/api/gdf-intake/mailbox` | — | `{ host, port, user, hasPassword, lastRunAt }` |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

- [x] Core `server/src/tests/reservation-update-service.unit.test.js` (6): recorder, `performUpdate` =
  HTTP answer (success, refusal), `toUpdateBody`, `ctx.core.reservations.update` (patch + history line,
  started stay refused).
- [x] 2026-10-28 audit fix (rules 20–22): `server/src/tests/mail-sender-authentication.unit.test.js`, `mail-dkim-subdomain-signer.unit.test.js` (2), `mail-intake-credential-destination.unit.test.js`, `gites-de-france-intake/tests/sender-verification.unit.test.js` (9), client `IntakeBanner.sender-verification` (2). Plugin 1.4.0, SDK 2.12.0.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.
