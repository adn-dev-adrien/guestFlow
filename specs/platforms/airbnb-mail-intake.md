# Airbnb — fill the reservation fiche from the booking e-mail

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-airbnb-intake`: rules 0-3, 5-20, 24, 25, 27, 28, 35, 37, 39 |
| **Branch** | `feature/airbnb-mail-intake` → `master` |
| **Plugin id** | `airbnb-intake` — installed inactive, like the other intake plugins |
| **Created** | 2026-10-24 |
| **Author** | Adrien |
| **Related PR** | — |
| **Decision page** | [docs/specs/2026-10-24-airbnb-mail-intake.html](../../docs/specs/2026-10-24-airbnb-mail-intake.html) |

---

## 1. Context

An Airbnb booking reaches GuestFlow through the Airbnb iCal feed. The feed only carries dates: the import
creates a placeholder fiche (client « Reserved Ical », 1 adult, no booking number, empty « Paiement
plateforme »). Everything else is copied by hand from Airbnb. Booking and Gîtes de France already have an
intake plugin (`booking-intake`, `gites-de-france-intake`); Airbnb has none, and the
`/platform-booking-intake` skill has no Airbnb reference.

For every new booking Airbnb sends to `contact@domainesolio.com` — the mailbox the Gîtes de France plugin
already reads — a mail from `Airbnb <automated@airbnb.com>`, subject « Réservation confirmée : <Prénom Nom>
arrive le <date> ». Measured on the raw message of réservation 202610003 (fiche 22326), saved as `.eml` on
2026-10-25: `multipart/alternative` with a **text/plain** part (6,8 kB) and an HTML part (80 kB). The plain
part, condensed (guest replaced by a fictitious one in the test fixture, tracking parameters dropped):

```
NOUVELLE RÉSERVATION CONFIRMÉE ! LOUIS ARRIVERA LE 26 DÉC.
https://www.airbnb.fr/hosting/reservations/details/HMN2HQHJAQ?isPending=true&…   Lucas Delmas
Identité vérifiée · 1 commentaire
Sur Airbnb depuis 2024
<guest's message, free text, several lines>
Envoyer un message à Louis [https://www.airbnb.fr/hosting/thread/2709230398?…]
https://www.airbnb.fr/rooms/1398287456607254737?…
GÎTE 3* 10 PERS., VUE, BAIN NORDIQUE, ÂNE, CHÈVRE
Arrivée        Départ
sam. 26 déc.   mer. 30 déc.
16:00          10:00
VOYAGEURS
5 adultes, 6 enfants, 2 bébés
CODE DE CONFIRMATION
HMN2HQHJAQ
LE VOYAGEUR A PAYÉ
288,65 € x 4 nuits   1 154,60 €
Frais de service voyageur   0,00 €
Taxes   81,66 €
TOTAL (EUR)   1 236,26 €
VERSEMENT DE L'HÔTE
Taxes   52,80 €
Frais de chambre pour 4 nuits   1 598,00 €
Ajustement du tarif par nuit   -443,40 €
Frais de service hôte (15,5 %)   -178,96 €
VOUS GAGNEZ   1 028,44 €
```

It carries the guest's name, the party, the confirmation code, the **listing id** (`/rooms/<id>`), the
links to the reservation and to the message thread, the dates and the whole money breakdown. It does
**not** carry the guest's phone, e-mail or language, nor the year of the dates.

### 1.1 What the two « Taxes » lines are — measured, not yet explained

Measured on two bookings on 2026-10-24 (the mail of 202610003 and the « Revenus » panel of 202609003):

| | 202610003 | 202609003 |
|---|---|---|
| Guest paid (« Total ») | 1 236,26 | 868,87 |
| Taxes paid by the guest | 81,66 | 63,87 |
| Taxes handed to the host (« Versement de l'hôte ») | 52,80 | 24,00 |
| Taxes kept by Airbnb (difference) | 28,86 | 39,87 |
| « Vous gagnez » | 1 028,44 | 704,22 |
| « Frais de service hôte (15,5 %) » | 178,96 | 124,78 |
| Total − Vous gagnez − taxes kept by Airbnb | **178,96** | **124,78** |

- The taxes handed to the host are exactly **1,20 € × guests other than babies × nights** (52,80 =
  1,20 × 11 × 4 ; 24,00 = 1,20 × 10 × 2) — La Granja's tourist-tax tariff, children included, whereas
  GuestFlow taxes adults only.
- With « taxe retenue » = taxes kept by Airbnb, the fiche's commission lands **exactly** on Airbnb's own
  host service fee, on both bookings.
- So the guest appears to pay two taxes: one Airbnb collects and remits itself, and 1,20 €/person/night
  that Airbnb collects for the host and pays out to him. This looks like a tax configured on the Airbnb
  listing on top of Airbnb's automatic collection. Whether to keep that listing setting is the operator's
  call, outside this plugin (§8).
- Fiche 202609003 was entered by hand with taxe retenue 24,00 and commission 140,65, i.e. the
  opposite reading of the two lines.

## 2. Goal

When an Airbnb booking arrives, the operator opens a fiche that is already complete — guest name, party,
confirmation code, guest message, and « Paiement plateforme » reconciled to the payout — and only has to
add the phone and e-mail from Airbnb. When the mail cannot be applied, the fiche says why.

---

## 3. Functional rules

### 3.1 Reading the mailbox
4. **The IMAP reader moves to the SDK.** The Gîtes de France plugin's `mailboxReader.js` becomes the SDK
   helper `sdk.mailbox.readMailsFrom({ host, port, user, password, sender, sinceDays })` and both plugins
   call it; no IMAP code is duplicated. It also returns the subject and the `Date` header, which rule 6
   needs. **The IMAP server is deduced from the sending one** when the plugin's « Serveur IMAP » is
   empty: `smtp.<domain>` → `imap.<domain>` (`sdk.mailbox.imapHostFor`). *Found at implementation,
   2026-10-25:* GuestFlow sends through `smtp.gmail.com`, and the Gîtes de France plugin read the mailbox
   on that SMTP host — a pass could never have connected; it went unnoticed because no gîte is mapped in
   production yet. Both plugins now read on `imap.gmail.com` by default.

### 3.4 Matching and applying
21. *(Fixed at the 2026-10-27 spec review.)* The guest's client is created **in the same transaction as the
    fiche's update**: the plugin hands its find-or-create payload to `ctx.core.reservations.update(id, patch,
    { label, client })` (SDK 2.7.0) instead of calling `ctx.core.clients.findOrCreate` first. A fiche the core
    refuses for any reason (capacity, validation, a race with the start of the stay) rolls the client back:
    no orphan client holds the guest's personal data. Test: `tests/plugin-intake-client-in-update-transaction.unit.test.js`.
22. *(Added 2026-10-28, audit finding F2.)* **The sender is proven, not read.** IMAP `SEARCH FROM` is a substring
    match over the whole From field, display name included; the SDK reader (`mailAuthentication.js`) therefore
    keeps a mail only when its header From address **equals** the configured sender
    (case-insensitive), and flags it `authenticated` only when the `Authentication-Results` header written by the
    mailbox's own server reports `dkim=pass` with a signing domain (`header.d`, or the domain of `header.i`) equal
    to the sender's domain or listed in the `senderDomains` setting, **or a subdomain of one of them** (DMARC relaxed
    alignment, amended 2026-12-22: Airbnb signs as `automated.airbnb.com`, so every Airbnb mail had been a proposal;
    test `server/src/tests/mail-dkim-subdomain-signer.unit.test.js`); an entry without a dot is never an accepted domain. Only one such header is trusted: the one
    whose `authserv-id` is the `trustedAuthservId` setting (« Serveur de réception »), or, when empty, the provider's
    known name (`smtp.gmail.com` → `mx.google.com`); for any other provider with the setting empty, no mail is
    authenticated, so every one is a proposal. The header is read with an RFC 8601 tokenizer (quoted strings and
    nested comments never split a result) and only the `dkim` result's `header.d` / `header.i` count. A mail that
    fails is stored (`senderVerified = 0`) and, once matched, becomes a **proposal** — also listed on the dashboard
    (rule 15 / 14) so it never sits unseen — whose banner is
    « Expéditeur non vérifié » — it is never auto-applied, whatever `autoApply` says; the operator can still
    apply it by hand. A forged proposal never counts as « already handled » for rule 8's dedup, so it cannot
    shadow the genuine mail, and an unauthenticated mail that does not parse is kept as an `ignored` row (rule 26; it used to leave no row). Tests:
    `server/src/tests/mail-sender-authentication.unit.test.js`, `airbnb-intake/tests/sender-verification.unit.test.js`,
    `IntakeBanner.sender-verification.test.jsx`.
23. *(Added 2026-10-28, audit finding H1 of authz.)* **The mailbox password has one destination.** The reader
    connects over implicit TLS on 993 and requires STARTTLS on any other port (never plaintext); **the SDK pins the
    host itself** (`sdk.mailbox.resolveImapHost`, applied inside `readMailsFrom` / `testConnection` against the core's
    SMTP host, whatever the caller passes — so it holds for any plugin version): the SMTP server's own host, its
    `imap.` counterpart, or a host one label away under the same parent (never two labels, a public suffix or an
    IP), a configured host elsewhere being refused at save and ignored at use. The card shows the host used.
    `imapHost`, `imapPort`, `senderAddress`, `senderDomains` and `trustedAuthservId` are declared `supportLocked`:
    refused to a support session when changed (`specs/hosting/hosting-h2-account-security.md` rule 18, which also refuses a
    plugin rollback). Test:
    `server/src/tests/mail-intake-credential-destination.unit.test.js`.

26. *(Added 2026-10-28, audit finding F2.)* **A hostile mail costs milliseconds and is read once.** The SDK reader
    never reads a part past 256 KB (the mail is skipped) and turns HTML into text in linear time; the parser
    ignores lines over 300 characters for its headers and caps the guest message at 4 000 characters, so 1 MB of
    filler parses (or is refused) in under 200 ms. An unauthenticated mail that does not parse used to leave no
    row, so it was re-read and re-parsed at every pass for 30 days; it is now stored as `ignored` (never open,
    never on the dashboard), and an authenticated one stays an `error` row. Tests:
    `airbnb-intake/tests/mail-injection.unit.test.js`, `server/src/tests/mail-reader-limits.unit.test.js`.

29. **DKIM counts only the verdicts before the first `smtp.*` result** of the trusted header; the non-standard `d` alias is no signing domain (audit R2 external N3, 2026-10-29). A sender-written header under another name is never trusted; when the receiving server wrote none, a header forged under its own name cannot be told apart (accepted residual). A header with a bare value inside a result (`dkim=pass header.d=… x@evil.test`, the mark of an unquoted echo) is refused whole (`malformed-authentication-results`). The cut is kept as is: a provider that writes `spf` before `dkim` (Microsoft 365) gives only a proposal, never an auto-apply — auto-apply is tested on Gmail only. Auto-apply also assumes direct delivery to the trusted receiving server: no forward, no « check mail from other accounts » (POP fetch), no filter from another mailbox, or a forged header under the server's name would be the only one. Test: `tests/mail-sender-authentication.unit.test.js`.
30. **A pass downloads each mail once, and holds none** (audit r3, external N5, 2026-10-29; amends rule 2's
    « without a trace » and rule 26). The reader (SDK 2.15.0) takes `seen(messageId)` — a known Message-ID is
    skipped before its body is downloaded — `onMail(mail)` — each mail is handed over as it is read, none is
    kept — and `limit` (the service passes 200: a pass downloads at most 200 bodies, newest first). Every mail
    that is not an intake is remembered as an `ignored` row, out of every list: a message, reminder or payout
    (« Autre type de mail »), and a part over 256 KB (`skipped: 'tooLarge'`, « Mail trop volumineux »). Like the
    other `ignored` rows they are read again when the plugin's version changes (rule 26). Heap and downloads are
    bounded however many mails the sender flooded. Tests: `tests/mail-reader-flood.unit.test.js`,
    `airbnb-intake/tests/mail-flood.unit.test.js`.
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
    `null` when nothing was written, and a pass counts as `read` only the rows it wrote. Test:
    `tests/mail-intake-single-flight.unit.test.js`. (d) `count()` (« N mails … lus ») leaves out `ignored`
    rows, and an `ignored` row older than the 30-day window plus one day is purged at the start of a pass.
    Tests: `tests/mail-reader-flood.unit.test.js`, `airbnb-intake/tests/mail-flood.unit.test.js`.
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
    (`unreadMails`, `unreadStreak` settings). The home line is « Mails Airbnb non lus : N (afflux). » with
    « Plafond de lecture atteint » and counts as ONE subject; with mails to check it adds « · N non lus
    (afflux) » to « Mails Airbnb à vérifier ». (c) `verifyDkim`: the FIRST `Authentication-Results` header whose
    authserv-id is the trusted one decides, as before (the receiving server writes its own on top; a header
    below is the sender's). It is found by a prefix test plus a boundary (`;`, whitespace or end of value), so
    `mx.google.com.x` is not it, and only it is tokenized; when it is over 4 KB the verification is REFUSED
    (`oversized-authentication-results`) and no later header is tried: skipping it would believe a forged header
    below it. An authserv-id preceded by a comment (RFC 8601 CFWS) is not found and fails closed. The batch loop
    gives the event loop a turn (`setImmediate`) every 25 mails, so 500 mails of 64 KB headers no longer block the
    server for a second. Airbnb 1.1.4 asks for `sdk ^2.16.0`. Tests: `tests/mail-reader-unverifiable.unit.test.js`,
    `tests/sdk-mail-intake-base.unit.test.js`.
33. **The reader keeps small records, never the envelopes** (audit r5, external N3, 2026-10-30). Rule 32 kept the
    whole envelope of every unseen unauthenticated mail until the cap was applied (+200 MB for 6 000 forged
    32 KB subjects). A pass now keeps per mail only the uid, the verdict, the part ids, the dates, a subject
    truncated to 998 characters and a Message-ID truncated to 998 characters (copied, so the sender-written string
    is not kept alive); the Message-ID is also the `*_intakes` row key, now bounded. Test:
    `tests/mail-reader-envelope-retention.unit.test.js` (child process with `--expose-gc`). Airbnb 1.1.5 and
    Gîtes de France 1.4.7 ask for `sdk ^2.17.0` (also the `internal` counters, `plugins-phase-1-sdk.md` rule 34).
34. **An unparsable Date header or a throwing mail never stops a pass** (audit r5, review of PR #874, R1, 2026-10-30).
    imapflow hands a Date header it cannot parse over as the raw string; `new Date(raw).toISOString()` threw and one
    forged mail blocked every pass for 30 days (on Gmail a verified booking stayed `pending`). The reader now keeps a
    date only if it parses (otherwise the other date, then `now`, is used) and the service isolates each mail. One that
    makes the intake step throw never stops the pass: a database error (`err.code` starting with `SQLITE_`) stores
    nothing, is logged, and the mail is read again by the next pass (review of PR #874, R2: storing it would lose a
    verified genuine mail for good); any other error is stored like a mail that does not parse (rule 26): `error` with
    « Erreur de lecture : <reason> » for a verified mail, `ignored` otherwise. Tests: `airbnb-intake/tests/unparsable-date-header.unit.test.js`.
36. **A socket error stays inside the pass** (audit R22, E22-4, 2026-11-04). imapflow emits `'error'` once `connect()`
    has resolved, and an EventEmitter with no listener throws: a plain network reset or socket timeout reached
    `uncaughtException`, an alarming false signal, and would kill any process without that handler. `readMailsFrom` and
    `testConnection` now listen before connecting and log `mail intake: <code> <message>`, the real cause, through the
    caller's `log` (optional on `testConnection`). The call under way still rejects as before, so a pass never hangs.
    Shared by every plugin reading a mailbox through `sdk.mailbox`. Test: `tests/mail-reader-socket-error.unit.test.js`.
38. **The operator is told why a sender was not recognised** (operator request 2026-12-22, after « Expéditeur non vérifié »
    hid that Airbnb signed as `automated.airbnb.com`; decision page `docs/specs/2026-12-22-intake-sender-reason.html`,
    choices 1A, 2A, 3A). *Why:* the vague title, and a body that said « n'est pas signé par Airbnb » when the mail was
    signed, left no way to see the sender's address was the cause.
    - **Recorded.** `verifyDkim` also returns `signers`: the signing domains of the `dkim=pass` results it read (empty
      otherwise). The SDK reader passes it on with `authReason`, and the sender's header From address as `from`.
      `sdk.mailIntake` stores, for an unauthenticated mail, a new nullable `senderCheck` TEXT column (JSON
      `{ reason, from, expected, signers }`, `expected` = the accepted domains), added on boot like `senderVerified`;
      a verified mail stores `NULL`. Rows read before the column existed keep `NULL`.
    - **Worded on the server** (`sdk.mailIntake.senderIssue(check, { senderAddress, reference })`, pure, French, one per reason) as
      `{ title, text, line }`, `reference` (« la réservation <code> sur Airbnb ») adding the banner's closing sentence to `text`; the plugin's banner block carries it as `senderIssue` (null when verified) and its
      dashboard line uses `line`. The client renders the strings, nothing else:

      | Reason(s) | Title | Text (the banner adds « Rien n’est rempli : vérifier la réservation <code> sur <platform>, puis appliquer. ») | Dashboard `line` |
      |---|---|---|---|
      | `dkim-domain-mismatch` | Expéditeur non reconnu : signé par `<signer>` | Le mail dit venir de `<from>`, mais il est signé par `<signer>` et non par `<expected>`. | signé par `<signer>` au lieu de `<expected>` |
      | `no-dkim-result`, `no-authentication-results` | Expéditeur non prouvé : mail sans signature | Le mail dit venir de `<from>`, mais il ne porte aucune signature : n’importe qui peut écrire cette adresse. | sans signature (adresse `<from>` non prouvée) |
      | `dkim-not-pass` | Signature invalide | Le mail dit venir de `<from>`, mais sa signature ne correspond pas à son contenu : il a pu être modifié ou imité. | signature de `<expected>` invalide |
      | `no-trusted-authserv-id`, `untrusted-authserv-id` | Vérification impossible : serveur de réception inconnu | La boîte de réception n’est pas chez un fournisseur connu : GuestFlow ne sait pas quel en-tête croire pour vérifier `<from>`. Le réglage « Serveur de réception » du plugin est à remplir. | serveur de réception inconnu (réglage à remplir) |
      | `malformed-authentication-results`, `oversized-authentication-results`, `no-domain`, a mismatch with no named signer, any other | Vérification impossible : en-tête illisible | L’en-tête qui dit qui a envoyé le mail est mal formé : impossible de prouver qu’il vient de `<from>`. | en-tête d’authentification illisible |
      | `senderCheck` NULL on an unverified row (read before 2026-12-22) | Expéditeur non vérifié | Ce mail a été relevé avant que GuestFlow n’enregistre la cause : rien ne prouve qu’il vient de `<senderAddress setting>`. | expéditeur non vérifié (cause non enregistrée) |

      `<signer>` is the first of `signers`; `<expected>` the accepted domains joined by « ou »; `<from>` falls back to the
      `senderAddress` setting when empty.
    - **Unchanged:** an unauthenticated mail is still only a proposal, the « Voir sur Airbnb » link stays hidden (rule
      25), no button accepts a domain (choice 3A: a forged mail would be trusted in one click; `senderDomains` stays a
      support setting), mails already read are not re-read.
    Tests: `server/src/tests/mail-sender-issue.unit.test.js` (each row of the table, stored and worded),
    `client/src/plugins/airbnb-intake/__tests__/IntakeBanner.sender-issue.test.jsx`.
## 4. Architecture

### 4.1 Core — generic additions

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/mailboxReader.js` | C (moved) | Moved from the Gîtes de France plugin: read-only IMAP, recent mails of one sender → `[{ messageId, receivedAt, sentAt, subject, text }]` (plain part, or the HTML reduced to text when there is none); `testConnection`; `imapHostFor(smtpHost)` (rule 4). |
| `client/src/plugins/sdk/` | `client/src/plugins/sdk/index.js` | T | `sdk.mailbox.{ readMailsFrom, testConnection, imapHostFor }`, lazily required. |
| `client/src/plugins/gites-de-france-intake/` | `client/src/plugins/gites-de-france-intake/index.js` | T | Reads through `sdk.mailbox`; IMAP host deduced (rule 4); `/mailbox` also returns `defaultHost`. |
| `client/src/components/` | `client/src/components/IntakeBanner.jsx` | C | Generic, presentational banner: `severity, title?, children, details?, notes?, choices?, actions?, link?, onClose?, busy?, error?`. Exported from `client/src/plugins/sdk`. The Booking spec planned this extraction « when a third intake plugin appears »: this is it. The Gîtes de France and Booking banners render it, copy unchanged. |

### 4.2 The plugin — server (`server/src/plugins/airbnb-intake/`)

| File | T/C | Responsibility |
|---|---|---|
| `server/src/tests/*.unit.test.js` | C | §7. |
| `server/src/plugins/gites-de-france-intake/index.js` | T | Calls `ctx.core.mailbox.readFrom` instead of its own reader (deleted). |
| `server/src/domains/settings/utils/pluginCatalogue.js`, `server/src/plugins/index.js` | T | Catalogue, seed ledger v3, registration. |

### 4.3 The plugin — client (`client/src/plugins/airbnb-intake/`)

| File / slot | Responsibility |
|---|---|
| ~~`IntakeBannerSlot.jsx`~~ → `reservation.banners` | Fetches the banner payload, renders `IntakeBanner`. |
| `client/src/plugins/index.js`, `client/src/constants/plugins.js`, `client/src/services/calendarApi.js` | Registration and the calls of §4.4. |

### 4.4 API contract (behind auth, 404 `PLUGIN_INACTIVE` when inactive)

| Method | Endpoint | Body | Response |
|---|---|---|---|
| GET | `/api/airbnb-intake/reservation/:reservationId` | — | `{ intake: { id, status, error, receivedLabel, code, airbnbUrl, details[] } \| null }` |
| POST | `/api/airbnb-intake/:intakeId/apply` | — | `{ status }` (`applied` when already applied, nothing written: rule 14) or 400 `{ error }` (« Saisie ignorée » when dismissed) |
| POST | `/api/airbnb-intake/:intakeId/dismiss` | — | `{ ok }` |
| GET | `/api/airbnb-intake` | — | `{ items }` (dashboard) |
| POST | `/api/airbnb-intake/run` | — | `{ read, applied, proposed, pending, error, ignored }` or `{ skipped }` |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

- [x] 2026-10-28 audit fix (rules 22–23): `server/src/tests/mail-sender-authentication.unit.test.js` (11), `mail-dkim-subdomain-signer.unit.test.js` (2, 2026-12-22: subdomain signer aligned, dotless entry refused), `mail-intake-credential-destination.unit.test.js` (5), `airbnb-intake/tests/sender-verification.unit.test.js` (8), client `IntakeBanner.sender-verification` (2). Plugin 1.1.0, SDK 2.12.0.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.
