# Suspicious website requests — set aside, never refused on a doubt

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/suspicious-site-requests` |
| **Created** | 2027-01-01 |
| **Author** | Adrien |
| **Related PR** | guestflow-plugin-website-booking #3, #5 · guestflow-wordpress #2 |

---

## 1. Context

On 2027-01-01 between 00:03 and 00:57, someone ran an intrusion test against every public domain of the
installation from about 16 rented servers. No access was obtained, but one request went through the website form: a
client (`pentest-…@example.com`), a devis, a Qonto payment link of 640.40 € and the automatic « Votre devis » mail.

The defences of [public-request-abuse-and-grouping.md](public-request-abuse-and-grouping.md) worked as designed: they make
**volume** expensive. They do not stop a person who solves one proof of work and sends one well-formed request.

Two facts separated that request from a guest's:

- **The address cannot receive mail.** `example.com` publishes a null MX record (RFC 7505).
- **It did not come from a browser page.** None of the tester's calls to the form routes carried `Sec-Fetch-Site`, which
  current browsers add by themselves. The two browser-driven visitors seen on the same routes in the 24 hours of logs
  carried `same-origin`. The sample is small, and Safari before 16.4 never sends the header: it is a doubt, not a proof.

The edge was handled separately the same day: the CrowdSec scenario `adn/http-trap-paths` bans for 4 hours an address that
asks for a scanner's file (`/.env`, `/etc/passwd`…). It lives on the `edge` container, outside this repository.

## 2. Goal

A scripted request no longer creates a payment link nor sends a mail, and a real guest is never turned away because their
request looked unusual.

## 3. Functional rules

### A. An address that cannot receive mail

1. Before a booking request or a contact message is handled, the domain of its e-mail address is looked up in the DNS. It
   is refused only when the answer is certain: the domain **does not exist** (`ENOTFOUND`), or it publishes a **null MX**
   (a single MX record whose exchange is empty or `.`).
2. Everything else is accepted: a domain with no MX record (mail may go to its address record), a timeout, a resolver
   error, an unexpected answer. The lookup is given 2 seconds.
3. The refusal is `422 VALIDATION_FAILED` on the e-mail field, printed under it like any other (the site already does
   this). It creates nothing and gives the visitor's hourly hit back
   ([public-request-abuse-and-grouping.md](public-request-abuse-and-grouping.md) rule 6).
   - French: « Ce domaine d’e-mail ne reçoit pas de courrier : vérifiez l’adresse. »
   - English: “This email domain does not receive mail: please check the address.”
4. The lookup runs after the proof of work, so a bot pays before it costs a DNS query. A certain answer is remembered one
   hour, in memory, for at most 500 domains; an uncertain one is not. Only the domain is sent to the resolver, never the
   address, and nothing is logged.
5. An address that is missing or malformed is left to the existing validation, which answers first as today.

### B. A request that did not come from a browser page

6. The WordPress connector relays what the visitor's browser said in `Sec-Fetch-Site`, in a new header
   `X-GuestFlow-Visitor-Fetch-Site`: the value when it is one of `same-origin`, `same-site`, `cross-site`, `none`, else
   `missing`. It is sent on every call.
   > **Sans test** — in the connector's own repository: `wordpress-plugin-visitor-fetch-site.unit.test.js`.
7. A booking request is **set aside** when that header is present and is not `same-origin`. When the header is absent (a
   connector not updated yet), nothing is set aside: the two halves can be installed in any order.
8. A request set aside is accepted with `201` and creates its client and devis as today, with its number and its CGV
   acceptance. It differs on three points only:
   - the answer carries neither `publicToken` nor `requestId`, so no payment can be started from it;
   - the automatic « Votre devis » mail is not armed;
   - the devis notes open with « À vérifier : demande envoyée hors d’un navigateur habituel. Ni lien de paiement ni mail
     automatique. », above the visitor's message.
9. The visitor reads the existing « Demande envoyée ! Référence : … » whatever button they used. Nothing tells a tester
   they were recognised, and a real guest knows their request arrived.
10. The operator is notified as for any request and handles the devis as any other: sending it by hand creates the mail and
    the payment link. Nothing expires sooner; the 30-day purge of untouched requests applies unchanged.
11. A request set aside for a stay that already has an open website devis never changes that devis: its message is added the
    way rule 21 of [public-request-abuse-and-grouping.md](public-request-abuse-and-grouping.md) adds it to a quote the
    operator touched (`messageAdded`), even when the devis is an untouched draft. The notes also say « À vérifier, devis non
    modifié » with the party and times asked for, so the operator can apply them; options and codes are not copied. The same
    request sent later from a browser is applied: it is never read as a double click of the one set aside.
12. An ordinary request for a stay whose devis was set aside follows the existing rules for the same stay; it does not arm
    the mail. The operator decides.
13. Contact messages are never set aside: they create nothing and reach the operator either way. Only part A applies.
14. A suspicious request never counts more, costs more or is limited more than another: the proof of work and the limits are
    unchanged.
    > **Sans test** — no code added: the limits and the proof of work keep their own suites.

**Edge cases:**
- A guest on an old iPhone (Safari before 16.4) → their request is set aside: they get the confirmation, the operator gets
  the request, and only the automatic mail and online payment are missing.
- A gift voucher or promo code typed in a request set aside → held on the devis as today. The voucher's hold lapses after
  72 hours: the operator handles the request before that, or the voucher is typed again.
- A typo in a domain that exists (`gmial.com`) → accepted: the domain is real, the rule cannot know.
- The server loses its DNS → every address is accepted, as today.
- A tester who copies every browser header and uses a real mailbox → passes. Accepted: one request costs one deletion.

---

## 4. Architecture

Everything is in the `website-booking` plugin and the WordPress connector, each in its own repository
(`specs/plugins/plugin-repositories.md`); nothing changes in the core, so no GuestFlow release is needed. The files below are
laid in this repository by `node scripts/fetch-plugins.mjs`.

### 4.1 Server side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin | `server/src/plugins/website-booking/emailDomain.js` | C | `createEmailDomainCheck({ resolveMx, now })` → `unreachable(email)`: the lookup, its 2 s limit and its one-hour memory (rules 1, 2, 4). No database. |
| plugin | `server/src/plugins/website-booking/requestTrust.js` | C | `isSetAside(req)` from the relayed header (rule 7) and the sentence put in the notes (rule 8). Pure. |
| plugin routes | `server/src/plugins/website-booking/routes/bookingRequests.js` | T | The address check as a middleware, after the proof and before the controller, which stays synchronous. |
| plugin routes | `server/src/plugins/website-booking/routes/contactMessages.js` | T | The same middleware. |
| plugin controller | `server/src/plugins/website-booking/controllers/publicBookingRequestController.js` | T | Notes, mail not armed, answer without token nor id (rule 8); message only on an existing devis (rule 11). |

The two sentences of rule 3 live in the plugin, so that no core label is needed.

### 4.2 Client side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| connector | `integrations/wordpress/guestflow-booking/includes/class-gf-api-client.php` | T | Sends `X-GuestFlow-Visitor-Fetch-Site` (rule 6). |

No screen changes in `client/src/`. The booking drawer already handles an answer without a token: it shows the reference and
starts no payment.

**Component reuse:** none consumed, none created.

### 4.3 API contract

| Method | Endpoint | Change |
|---|---|---|
| POST | `/public/v1/booking-requests` | `422 VALIDATION_FAILED` with `details[0]` = `{ field: 'guest.email', issue: 'domain receives no mail', reason: 'emailUnreachable', message }`. A request set aside answers `201` without `publicToken` nor `requestId`. |
| POST | `/public/v1/contact-messages` | The same `422`, on `email`. |
| all | `/public/v1/*` | Reads the optional `X-GuestFlow-Visitor-Fetch-Site`, trusted like the other visitor headers: only behind the API key. |

## 5. Data model

No schema change, no migration. The devis keeps its mark in its notes.

## 6. UI / UX

- **Site:** one new sentence under the e-mail field (rule 3), in the place and style of the existing ones, at every width.
- **GuestFlow:** the line at the top of the devis notes (rule 8). No badge, no filter, no setting.

## 7. Test plan

### Server unit tests (in the plugin's repository)
- [x] `email-domain.unit.test.js` — unknown domain and null MX refused; no MX, timeout, resolver error and odd answer
  accepted; the one-hour memory; an uncertain answer not remembered (rules 1, 2, 4).
- [x] `email-domain-routes.unit.test.js` — both routes answer `422` on the right field in French and English, create nothing
  and give the hit back; a malformed address keeps its current sentence (rules 3, 5, 13).
- [x] `set-aside-request.unit.test.js` — `missing` and `cross-site` set aside, `same-origin` and no header not; no token, no
  id, no mail armed, note first; an open devis left unchanged with the message added (rules 7-12).

### Connector test (in the connector's repository)
- [x] The header carries a known value as is, and `missing` for none or an unknown one (rule 6).

### End to end
- No suite of `guestflow-e2e` sends a public booking, so the manual check below is mandatory after installation.

### Manual verification, after installation
- [ ] A request from a desktop browser and from an iPhone: payment offered, mail armed.
- [ ] The same request sent by a script: devis « À vérifier », no payment link, no mail.
- [ ] `test@example.com` in both forms: refused under the field.

## 8. Out of scope

- The nordic bath and gift voucher forms: they create a paid order, not a devis. To be considered if a tester uses them.
- Blocking addresses, countries or hosting providers in GuestFlow: a guest on a VPN would be refused.
- A third-party captcha (refused on 2026-10-27).
- Reading the message for words such as « test »: a guest may write them.

## 9. Open questions

None.

### Resolved (2027-01-01, Adrien)

- Q1: Does the operator's notification e-mail also say « À vérifier » in its subject? → No: the devis notes say it, and no
  GuestFlow release is needed.
- Q2: Is a request set aside, or only marked? → Set aside (rule 8).
