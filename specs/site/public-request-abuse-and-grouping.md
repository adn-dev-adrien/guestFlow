# Website requests — bot-proof without a global lockout, one quote per stay

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-website-booking`: rules 1-5, 5b, 6-8, 10-16, 19-25, 27, 29, 30, 32, 34, 36 |
| **Branch** | `feature/public-request-abuse-and-grouping` |
| **Created** | 2026-10-27 |
| **Author** | Adrien |
| **Related PR** | #805 |

---

## 1. Context

`POST /public/v1/booking-requests` (plugin `website-booking`, relayed by the WordPress plugin) is the
only public write. Each accepted request today:

- creates a **client** when the e-mail is unknown;
- creates a **draft devis**, which takes the next **devis number**;
- e-mails the operator (`notificationService.notifyNewSiteDevis`, specs/site/site-booking-notifications.md
  rule 6).

The protections are a honeypot field and `bookingRequestLimiter`, 5 requests per hour **per visitor
IP** (the IP the WordPress proxy relays). A bot that rotates IPs is not slowed down: thousands of
requests mean thousands of junk clients and devis numbers, and thousands of e-mails in the operator's
mailbox. (`specs/site/public-api.md` rule 9 also says « 20/hour/API-key »: the code never did that, and it
must not — the whole site shares one key, so it would be a lockout for every guest.)

A global ceiling was proposed and refused by Adrien (2026-10-27): it stops the service for everyone,
which is the denial of service we want to avoid. The defence must be **internal** (no third-party
captcha or service).

Separately, a guest who sends the same request twice (double click, back button, changed their mind
on the number of guests) gets two devis with two numbers for the same stay.

## 2. Goal

A bot cannot flood GuestFlow with quotes, clients or e-mails, and a real guest is never refused because
someone else is attacking. One guest asking twice for the same stay gets one quote, kept up to date.

## 3. Functional rules

### C. What an unhandled request may consume
9. **Operator e-mails grouped.** The first site request of a 15-minute window e-mails the operator at
   once, as today. The following ones in the same window are gathered into one summary e-mail sent at
   the end of the window (« 3 nouvelles demandes du site »). Requests are never refused for this.
### D. One quote per stay
17. **Who opened it** (implementation, 2026-10-27). Nothing recorded that the operator had opened a
    devis, so rule 10 needed a signal: `reservations.operatorSeenAt` is stamped the first time
    `GET /api/devis/:id` (the fiche) reads it. A request counts as handled — never purged — once it has
    that stamp, a status other than draft, a conversion, a history line other than creation / website
    update / CGV acceptance (an operator edit), a guest e-mail logged against it, or any payment link.
18. **The « modifiée après envoi » flag ends with the operator's next action** (implementation,
    2026-10-27): saving the devis or setting its status clears `publicUpdatedAfterSendAt`. A devis
    counts as sent when its status is `sent` / `accepted` or a guest e-mail was logged for it.
26. **A summary leaves before it is forgotten** (review). The rows of a 15-minute summary are marked
    while it is sent and deleted only once it left; a failed send keeps them for the next flush; a
    mark older than 10 minutes (a crash mid-send) is taken again.
28. **The summary is pushed even without e-mail** (re-review). Like the immediate notification, the
    15-minute summary is pushed whatever the e-mail settings, once, before its e-mail; with e-mail off
    or SMTP unconfigured the rows are then cleared, and a retried e-mail never pushes twice.
31. **The summary has one line per quote, the dates read the French way** (same review). The
    15-minute summary of rule 9 groups its rows by quote: one line per quote, tagged « nouvelle »,
    « mise à jour », « nouvelle, puis 12 mises à jour » or « 3 mises à jour » (plus « message non
    ajouté : limite atteinte » when one was dropped); the subject counts quotes, new when one of its
    requests created it in the window. One stay sent 13 times used to read as 13 lines. The immediate
    e-mail writes the stay `du 01/07/2027 au 11/07/2027`, like the summary (it printed ISO dates).
33. **A value on a « label : value » line of an operator e-mail is one line** (audit 2026-10-28, F5). The
    notification e-mails (new/updated site devis, the digest, an imported iCal reservation, a booking conflict)
    replace control characters and Unicode line separators in every interpolated value (names, e-mail, phone,
    property, platform, option and resource titles, iCal summary) by a space, so a visitor cannot forge a line
    (« IMPORTANT : le client a déjà payé : <link> ») above « Ouvrir le devis ». The mails are plain text, so there
    is nothing to HTML-escape. The phone is also validated at the boundary (`specs/site/public-api.md` rule 21). Test:
    `plugins/website-booking/tests/public-request-line-injection.unit.test.js`.
35. **Every deleted devis retires its number** (verification R34b core, N3-2, 2026-11-09). Rule 10's « a quote number
    may have gaps, not repeats » held for the purge only: a devis deleted from its fiche (« Supprimer… », allowed again
    on the devis of a cancelled stay by deposit-blocks-the-dates rule 23) or by the cascade of a client or a logement
    deleted gave its number back, and the next devis of the month carried the number a guest already held on a PDF. An
    `AFTER DELETE` trigger on `reservations` (`devis_number_retire_on_delete`, kind `devis`, number `YYYY-MM-N`) now
    records it in `devis_number_retired`, whatever deleted the row; the purge's own call is gone. Test:
    `server/src/tests/devis-number-never-reused.unit.test.js`.
## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/notificationService.js` | T | 15-minute grouping of site-request e-mails (9, 16): `notifyNewSiteDevis(id, { updated })`, `flushDueDigests()`; one summary line per quote and French dates (31). |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/models/notificationDigest.js` | C | Generic window store (admit / takeDue) in the database. |
| `server/src/scheduledTasks.js` | — | T | `flushDueDigests` every minute, and 45 s after boot. |
| `server/src/domains/devis/models/` | `server/src/domains/devis/models/devisModel.js`, `server/src/domains/devis/models/devisPublicRequestModel.js` | T | `updateFromPublicRequest` reusing the creation path (13), `appendPublicMessage` (rule 21), `markOperatorSeen`, `purgePublicRequest`; the flag set / cleared by `update` and `updateStatus`. |
| `server/src/domains/devis/controllers/` | `server/src/domains/devis/controllers/devisController.js` | T | `getOne`, `pdf`, `history`, `extensionPreview` stamp `operatorSeenAt` (rule 25). |
| `server/src/database.js` | — | T | The two columns, `devis_number_retired` (read by `generateDevisNumber`, written by the `devis_number_retire_on_delete` trigger, rule 35), the digest tables. |
| `server/src/domains/devis/utils/` | `server/src/domains/catalogue/utils/publicLabels.js` | T | `challengeInvalid`, `challengeMissing`, `requestsPendingForEmail` (fr + en). |

### 4.2 Client side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| WordPress `integrations/wordpress/guestflow-booking/` | `integrations/wordpress/guestflow-booking/blocks/booking/view.js`, `integrations/wordpress/guestflow-booking/assets/pow.js`, `integrations/wordpress/guestflow-booking/assets/pow-worker.js`, `integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php`, `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php` | T/C | Proxy route for the challenge; fetch it once the contact form is in view or touched (`armProof`, rules 2, 29) and solve it in a Web Worker, « Vérification… », « mise à jour » message (13), « Demande reçue. » on `messageAdded: false` (30). Plugin 1.18.0 ([wordpress-plugin.md](https://github.com/adn-dev-adrien/guestflow-wordpress/blob/main/specs/site/wordpress-plugin.md) rule 31). |
| `client/src/pages/` | `client/src/pages/DevisPage.jsx`, `client/src/pages/ReservationPage.jsx` | T | « Modifiée par le client après envoi » badge (14) — `StatusBadge`, existing component. |
| `client/src/components/reservation/` | `client/src/components/HistoryPanel.jsx` | T | Title of the `public_update` history entry. |

### 4.3 API contract

| Method | Endpoint | Change |
|---|---|---|
| GET | `/public/v1/booking-requests/challenge` | New. `{ data: { challengeId, salt, difficulty, issuedAt, expiresAt, signature } }`, `Cache-Control: no-store`. Records the plugin version the proxy reports. |
| POST | `/public/v1/booking-requests` | Carries `challenge` (the object received, verbatim) and `nonce` (base 36). May carry `publicToken` (the quote the drawer created). Returns `updated` (boolean), `messageAdded` (rule 21; a boolean on every message-only answer, `false` past the cap — rule 30) and `requestedOn` (`YYYY-MM-DD` of the first request); for an existing quote, `requestId` / `reference` / `finalPrice` / `publicToken` only to the token's holder (rule 20). New errors `403 CHALLENGE_INVALID` (`details[0].issue` ∈ missing · forged · expired · tooFast · wrong · used · tooEasy; `tooEasy` removed by rule 29, back with rule 32), `429 TOO_MANY_REQUESTS` per e-mail, `422 VALIDATION_FAILED` on a message over 2 000 characters. |
| GET | `/api/settings/website-connection` | Gains `antiBot: { active, pluginVersion, requiredVersion }`. |
| GET | `/api/dashboard/public-devis-pending` | Gains `requestsLastHour`. |
| GET | `/api/devis/:id` | Stamps `operatorSeenAt` the first time. The devis rows carry `publicUpdatedAfterSendAt`. |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

### Results (2026-10-27)

- `server/src/tests/devis-number-never-reused.unit.test.js` — 3 tests (rule 35, 2026-11-09): « Supprimer… » on the
  latest devis, the devis of a cancelled stay, a client deleted with its devis — the next devis never gets the number.
- `server/src/tests/site-request-email-digest.unit.test.js` — 2 tests (rules 9, 16, restart).
- `server/src/tests/wordpress-connector/wordpress-plugin-proof-of-work.unit.test.js` — 7 tests (the solver run against the
  server's check, proxy route, drawer, strings).

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.
