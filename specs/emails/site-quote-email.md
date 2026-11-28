# Site quote e-mail — the visitor receives their devis as a PDF

| Field | Value |
|---|---|
| **Status** | Approved |
| **Branch** | `feature/site-quote-email` |
| **Created** | 2026-11-28 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for review** | [site-quote-email-resume.html](site-quote-email-resume.html) |

---

## 1. Context

A visitor who asks for a stay on the website (`POST /public/v1/booking-requests`, plugin
`website-booking`) gets a **draft devis** (`kind='devis'`, `requestOrigin='public'`) and, on the
site, a one-line acknowledgement: « Demande envoyée ! Référence : %s. Nous vous recontactons
rapidement. » The site then offers to pay the deposit (or the full stay) online.

Nothing reaches the visitor's mailbox. The operator gets a notification
([site-booking-notifications.md](../site/site-booking-notifications.md) rule 6, grouped per 15-minute
window by [public-request-abuse-and-grouping.md](../site/public-request-abuse-and-grouping.md)
rules 9 and 16); the visitor gets nothing to keep, forward to the people travelling with them, or
come back to. If they leave the page without paying, the only trace of the quote is the reference
shown once on screen.

What the trade does with a quote request (sources in §11):

- **An immediate, written answer** with the quote attached as a PDF: the guest keeps a document
  they can share with the people they travel with.
- **A recap of what was asked** (lodging, dates, party, total) so the guest checks it at a glance
  without opening the attachment.
- **The validity date**, and the plain statement that **the dates are not held** until the deposit
  is paid — the usual French practice (« la réservation devient ferme à réception de l'acompte »).
- **One clear next step** to confirm.
- **An open ending**: questions and special requests welcome, by a reply to the same mail or by
  phone. Warm, personal, short; no sales pressure.
- A follow-up a few days later if the guest stays silent (J+2 to J+5 in the sources) — not part of
  this spec (§8).

GuestFlow already has every piece: the devis PDF (`utils/devisPdf.generateDevisPdf`, the one the app
downloads), bilingual templates, the branded guest mail (`utils/guestEmailHtml`), attachments in
`utils/emailService.send`, the per-template send mode (`utils/autoSendPolicy`) and the « à valider »
queue (`email_manual_queue`).

## 2. Goal

Every visitor who asks for a stay on the website receives, in their language, a mail that carries
their devis as a PDF, recaps it, says how to confirm, and invites them to write or call for any
question or extra request.

## 3. Functional rules

### Which devis, when

1. The mail concerns a devis created by the website booking request (`requestOrigin='public'`).
   A devis typed in the app is out of scope (§8).
2. **The mail leaves at the end of the request's 15-minute window**, the same window as the
   operator's grouped notification — not at the instant of the request. One reason: most visitors
   who pay do it within minutes, and a paid request is already answered by the « Confirmation de
   réservation ». _(Arbitrage A1 — the alternative is « immediately ».)_
3. **A request updated in place** (« demande mise à jour », same stay, same e-mail) re-arms the
   window: the mail leaves 15 minutes after the last update and carries the devis as it stands then.
   A visitor who changes their request three times receives one mail, not three.
4. An update that arrives **after** the mail left arms a new mail (« Votre devis mis à jour »),
   under the same 15-minute rule. The request caps of the abuse spec (per e-mail, per day) bound
   how many there can be.
5. **No mail** when, at sending time, the devis:
   - was converted into a reservation (paid online, or accepted by the operator);
   - was deleted;
   - has expired (`validUntil` before today, Paris time);
   - has no client e-mail (cannot happen from the site; guarded anyway).
   The pending entry is dropped and nothing is logged as sent.
6. The devis status is **not** changed by the mail: a site devis stays `draft`, so the dashboard
   alert « Demandes du site » keeps listing it until the operator handles it
   ([site-booking-notifications.md](../site/site-booking-notifications.md) rule 5).

### Who decides that it leaves

7. The mail is a new template, `site_quote` (« Devis envoyé suite à une demande du site »), listed
   with the others in Emails › modèles, editable in « Textes des emails », in French and English.
8. Its send mode goes through `utils/autoSendPolicy` like every guest mail:
   - **`auto`** → it leaves at the time set by rules 2–4;
   - **`manual`** → at that same time it is added to `email_manual_queue` and appears in « Emails à
     envoyer », sent by the operator's click (the preview shows the attachment);
   - **disabled** → nothing, neither sent nor queued.
9. **Default mode: `auto`.** This mail is the receipt of a request the visitor just made, like the
   gift-voucher receipt ([no-automatic-email-without-approval.md](no-automatic-email-without-approval.md),
   named exception) — it asks for no money and states nothing the visitor did not type themselves.
   The rule « never ship a template in `auto` » is amended for this template only, and the
   exception is added to that spec's list. _(Arbitrage A2 — the alternative is `manual`.)_
10. The template is **event-triggered**: it joins `EVENT_TRIGGERED_STABLE_KEYS`, so the date-driven
    queue and the 08:00 pass never propose it on their own.

### What it contains

11. **Attachment**: the devis PDF, byte for byte the one « Télécharger le PDF » gives in the app for
    the same devis at the same moment, in the devis language. File name `Devis-<devisNumber>.pdf`
    (`Quote-<devisNumber>.pdf` in English).
12. **Language**: the e-mail language rules of
    [email-client-language-and-fiche-polish.md](email-client-language-and-fiche-polish.md) (the
    client's language, the devis value as fallback). The site already stores the visitor's language
    on the devis and the client.
13. **Body** (French; the English version says the same), in this order:
    1. Greeting with the first name, thanks for the request.
    2. « Vous trouverez votre devis en pièce jointe » + reference.
    3. Recap: lodging, arrival (date + check-in time), departure (date + check-out time), party,
       options and equipment when there are some, total.
    4. Validity: « Ce devis est valable jusqu'au {{validUntil}}. »
    5. Dates not held: « Vos dates ne sont pas encore bloquées : elles le seront au règlement de
       l'acompte. » (single-payment devis: « au règlement du séjour »).
    6. How to confirm: the payment link — rules 14–14d.
    6b. Payment in three instalments, only when possible — rule 14e.
    7. Contact: « Une question, une demande particulière (heure d'arrivée, lit bébé, repas…) ?
       Répondez simplement à ce mail ou appelez-nous au {{companyPhone}}. » The phone part is
       omitted when no phone is set.
    8. Sign-off and `{{senderName}}`.
14. **The mail carries the payment link** (decided 2026-11-28, A3): « Pour confirmer, réglez
    l'acompte en ligne : {{paymentLink}} ». It is the link the site's « Payer » button would give for
    this devis at this moment — same resolver as `POST /public/v1/booking-requests/:id/pay`
    ([public-online-deposit.md](../site/public-online-deposit.md) rule 5), never a second rule:
    - the devis owes an **acompte** → a `deposit` link, for the acompte amount;
    - the acompte is **off** (property switch, per-reservation switch, or a last-minute stay whose
      solde falls on or before the validity date —
      [deposit-blocks-the-dates.md](../payments/deposit-blocks-the-dates.md) rule 19) → a `full` link
      for the single payment, and the sentence reads « réglez votre séjour en ligne ».
14b. **Validity: the standard 36 hours** (decided 2026-11-28) —
    [payment-link-lifecycle.md](../payments/payment-link-lifecycle.md) rules 6 and 8, unchanged: a
    link the visitor already opened on the site is reused when it has at least 24 h left, otherwise
    a fresh one is minted. The mail says until when: « Ce lien est valable jusqu'au
    {{paymentLinkValidUntil}}. Passé ce délai, répondez simplement à ce mail : nous vous en envoyons
    un nouveau. » The devis itself stays valid until `validUntil` (rule 13.4).
14c. **No link, no lie**: when no link can be minted (payment provider not configured or not
    answering, amount 0), the mail still leaves, with the fallback sentence « Pour confirmer,
    répondez simplement à ce mail : nous vous envoyons le lien de paiement. » Failing to mint never
    blocks the quote.
14d. **The link counts as a request sent**: the send is recorded where the « Envoyer la demande
    d'acompte » / « … de paiement » actions record theirs, so the fiche shows the request as sent and
    the queue does not propose the same request again while the link is open. The link follows the
    normal lifecycle (withdrawn if the dates are taken, lapsed after 36 h, paid → devis converted and
    confirmation, per the existing rules).
14e. **Three instalments, on request**: when — and only when — a three-instalment plan would be
    possible for this stay, the mail adds « Vous préférez régler en trois fois ? Contactez-nous,
    nous mettons en place un échéancier. » « Possible » is decided by the server with the rules of
    [direct-installments.md](../payments/direct-installments.md): direct channel (always true for the
    site), nothing collected, and at least three distinct due days between today and the solde
    due date (rule 3 of that spec). A flag `canOfferInstallments` in the e-mail context; no
    échéancier is created by the mail — the operator creates it on the reservation when the guest
    asks (a devis cannot carry one, rule 1 of that spec).
14f. **Payment-request exception**: this is the one automatic e-mail that carries a payment link
    without the operator's click. It is recorded as a named exception in
    [no-automatic-email-without-approval.md](no-automatic-email-without-approval.md): the visitor
    asked for this stay and was offered the same link on the site a quarter of an hour earlier. In
    `manual` mode (rule 8) the link is minted only when the operator sends, never at queue time.
15. Wording follows the guest-mail tone: warm, short, no sales push, no option offered; every URL
    written in full with `https://`.
16. The mail is the branded guest mail (logo, Solio colours) with its plain-text part, like every
    template since [guest-email-branding.md](guest-email-branding.md).
17. Replies go to the establishment: `Reply-To` = the SMTP sender address, as for every guest mail.

### Delivery, trace, failures

18. A sent mail writes an `email_log` row on the devis (template, recipient, date) and shows in the
    devis e-mail history; a converted devis keeps that history on the reservation.
19. Best effort, never in the way: the booking-request response never waits for the mail and never
    fails because of it. A send that fails (SMTP down, refused) is retried by the same tick, at most
    3 attempts over the next hour, then given up and logged server-side; the operator is not mailed
    about it.
20. No mail without SMTP configured: the entry waits (rule 19's attempts), then is dropped.
21. The guest's e-mail preferences (marketing opt-out of the season mails) do not apply: this is a
    transactional answer to their own request.

### On the site

22. **The site is unchanged** (decided 2026-11-28, A4): the acknowledgement keeps « Demande envoyée !
    Référence : %s. Nous vous recontactons rapidement. » No change to the WordPress connector nor to
    the public API.

**Edge cases:**
- Visitor pays 4 minutes after the request → devis converted → no quote mail (rule 5); the
  confirmation is the mail they receive.
- Visitor pays 40 minutes after the request → they received the quote at +15 min, then the
  confirmation. Expected.
- Operator edits the devis in the app inside the window → the mail carries the edited devis (rule
  11: the PDF of the moment).
- Operator deletes a spam request inside the window → nothing sent, no link minted.
- Visitor clicked « Payer » on the site, did not pay, link 10 min old → the mail reuses it (24 h+
  left). Link 20 h old → retired, a fresh 36 h link goes in the mail.
- Visitor pays through the link of the mail → the existing paid-link effect converts the devis and
  sends the confirmation; nothing new.
- Link lapsed, visitor replies → the operator sends « Envoyer la demande d'acompte » as today.
- Arrival in 6 days, solde due 30 days before → single payment, `full` link, no « trois fois »
  sentence.
- Template in `manual` and the operator never clicks → the queue row stays until the devis is
  converted, deleted or expired, then disappears (rule 5 applies to the queue too).
- Server restart inside the window → the pending entry is in the database; the next tick sends it.
- English visitor, template without English text (operator emptied it) → no mail, per
  [email-language-fr-en.md](email-language-fr-en.md); logged.

## 4. Architecture

> **Fat backend, thin frontend.** Scheduling, eligibility, rendering, the PDF and the send all live
> on the server. The client gets nothing new to compute: the template appears in the existing pages.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `database.js` | `database.js` | T | Table `site_quote_mails(reservationId PK, dueAt, attempts, lastError, sentAt)`; idempotent migration; `ON DELETE CASCADE` on the devis. |
| `plugins/website-booking/` | `quoteMail.js` | C | `arm(devisId)` (rules 2–4: upsert `dueAt = now + window`), `flushDue()` (rules 5, 8, 19–20: eligibility at send time, policy, send or queue, attempts). Pure decisions exported for tests. |
| `plugins/website-booking/controllers/` | `publicBookingRequestController.js` | T | Calls `quoteMail.arm` after the devis is created and after an in-place update (best effort, after the transaction). Receipt unchanged (rule 22). |
| `plugins/website-booking/` | `index.js` | T | Registers `flushDue` on the plugin's tick (same cadence as the digest tick). |
| `utils/` | `defaultEmailTemplatesRegistry.js` | T | Template `site_quote` FR + EN, `sendMode: 'auto'`, joins `EVENT_TRIGGERED_STABLE_KEYS`. |
| `utils/` | `autoSendPolicy.js` | — | Reused as is (`stableKeyAutoSends`). |
| `utils/` | `reservationEmailSender.js` | T | `sendReservationTemplateEmail` accepts `attachments` and passes them to `emailService.send` + the outbox. |
| `utils/` | `emailContextBuilder.js` | T | Adds `quoteNumber`, `partyLabel` (« 2 adultes, 1 enfant »), `isSinglePayment` (rules 13.5, 14), `hasPaymentLink` (14c) and `canOfferInstallments` (14e) for a devis row; `validUntil`, `paymentLink`, `paymentLinkValidUntil`, `depositAmount` already exist. |
| `utils/` | `devisPdf.js` | — | Reused as is (`generateDevisPdf`), via the same loader as `GET /api/devis/:id/pdf`. |
| `controllers/` | `emailsController.js` | T | Queue preview and manual send of `site_quote` attach the PDF (rule 8 `manual`). |
| `models/` | `emailManualQueueModel` (existing queue) | T | Drops `site_quote` rows of a converted / deleted / expired devis (edge case). |
| `utils/` | `paymentRequestService.js` | T | Reused for the link (`ensurePaymentLink` / the public pay resolver); exposes the resolver to the plugin if not already in the SDK. Records the request as sent (rule 14d). |
| `utils/` | `installments` eligibility (existing helper of direct-installments) | T | A pure `canOfferInstallments(stay, count = 3, today)` built on rule 3 of that spec, used by the context builder (rule 14e). |
| `utils/` | `autoSendPolicy.js` / its spec | T | The named exception of rule 14f. |
| `utils/` | `notificationService.js` | — | Unchanged. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `pages/` | Emails / « Textes des emails » | — | No code change expected: the template is listed and edited like the others. The French name comes from the registry. |
| `components/` | email history / queue rows | T _(if needed)_ | Shows « PDF joint » on a `site_quote` row when the row model already supports a badge; otherwise nothing. |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | existing Emails page, queue, history | No new screen. |
| **Created (new generic)** | — | |
| **Specific** | — | |

### 4.3 API contract

No change to `/public/v1/**` (rule 22). No change to `/api/**` payloads beyond the template list
carrying one more template. Specs amended in the same PR: `no-automatic-email-without-approval.md`
(exception of rule 14f).

## 5. Data model

| Table | Column | Type | Default | Purpose |
|---|---|---|---|---|
| `site_quote_mails` | `reservationId` | INTEGER PK → `reservations.id` | — | The devis awaiting its mail. |
| | `dueAt` | TEXT (ISO UTC) | — | End of the window (rules 2–4). |
| | `attempts` | INTEGER | 0 | Rule 19. |
| | `lastError` | TEXT | NULL | Last failure, server-side only. |
| | `sentAt` | TEXT | NULL | Set when sent; a later update re-arms (`dueAt` new, `sentAt` NULL). |

New template row seeded by the existing registry seed (`stableKey = 'site_quote'`). Existing devis
created before the release get no mail (no back-fill).

## 6. UI / UX

- **Visitor's mailbox**: the mail of rule 13, branded, PDF attached. Mobile first: it is read on a
  phone more often than not; the recap is a short list, not a table.
- **Site**: the acknowledgement sentence of rule 22.
- **App**: nothing new on screen; `site_quote` in Emails › modèles with its mode selector, in « Textes
  des emails » with its live preview, in the queue when `manual`, in the devis e-mail history once
  sent.

## 7. Test plan

Server unit tests in `server/src/tests/site-quote-email.unit.test.js`:
- arm at creation sets `dueAt = createdAt + 15 min`; an in-place update moves it; an update after
  sending re-arms (rules 2–4);
- no send when converted / deleted / expired / no e-mail (rule 5);
- `auto` → sent with one PDF attachment named after the devis, in the devis language; `manual` →
  queued, not sent; disabled → neither (rules 8, 11, 12);
- the devis status stays `draft` (rule 6); an `email_log` row is written (rule 18);
- SMTP failure → retried, 3 attempts max, then dropped; the booking-request response unaffected
  (rules 19–20);
- deposit devis → `deposit` link at the acompte amount; acompte off / last-minute → `full` link;
  open link with ≥ 24 h reused, younger than that retired and re-minted; no provider → fallback
  sentence, mail still sent; `manual` mode mints nothing at queue time (rules 14–14f);
- the request is recorded as sent (rule 14d);
- `canOfferInstallments`: true with enough days, false for a stay too close or a single payment
  (rule 14e);
- the public receipt is unchanged (rule 22);
- template seeded, FR + EN, in `EVENT_TRIGGERED_STABLE_KEYS` (rules 7, 10).

Manual checks:
- a site request in dev, mail captured in the outbox: PDF opens, recap right, FR and EN;
- paid within the window → no quote mail;
- the link of the mail opens the Qonto page (sandbox) at the right amount;
- the mail on an iPhone (light and dark) and in Gmail.

## 8. Out of scope

- A follow-up mail before the quote expires (« votre devis expire dans 2 jours »). The sources
  recommend one; it would be a second spec, probably `manual` in the queue.
- « Envoyer le devis par e-mail » for a devis typed in the app.
- Creating the échéancier from the mail (the guest asks, the operator creates it).
- Any change to the site or the WordPress connector (A4).
- A public page to resume a request from the mail.

## 9. Open questions

None. Resolved 2026-11-28 by Adrien:
- **A1** — at the end of the 15-minute window (rules 2–4).
- **A2** — template shipped `auto`, receipt exception (rule 9).
- **A3** — the payment link is in the mail: acompte, or the single payment when the acompte is off;
  standard 36 h validity; a « trois fois » sentence when an échéancier is possible (rules 14–14f).
- **A4** — the site is not touched (rule 22).

## 10. Implementation progress

Not started.

## 11. Sources

- Holidu, *Conseils et exemples pour la communication par email avec les clients* —
  https://www.holidu.fr/magazine/conseils-communication-email-clients
- Le français des affaires, *Rédiger un courriel de réponse à une demande de réservation* —
  https://www.lefrancaisdesaffaires.fr/wp-content/uploads/2025/11/fiche-dfp-thr-a2-rediger-un-courriel-de-reponse-a-une-demande-de-reservation.pdf
- Gîtes de France, *Conditions générales de vente* (juin 2024) — booking firm on deposit —
  https://www.gites-de-france.com/sites/default/files/pdf/Conditions%20G%C3%A9n%C3%A9rales%20de%20Vente%20G%C3%AEtes%20de%20France%C2%AE%20-%20juin2024.pdf
- Slope, *How to create quotes for hotel stays that convert* —
  https://www.slope.it/en/2020/03/13/how-to-create-quotes-for-hotel-stays-that-convert/
- TourMaG, *Comment relancer efficacement un client qui réfléchit* —
  https://www.tourmag.com/Comment-relancer-efficacement-un-client-qui-reflechit-ABO_a132062.html
