# Site quote e-mail — the visitor receives their devis as a PDF

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/site-quote-email` |
| **Created** | 2026-11-28 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for review** | [docs/specs/2026-11-28-site-quote-email.html](../../docs/specs/2026-11-28-site-quote-email.html) |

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

1. The AUTOMATIC mail concerns a devis created by the website booking request (`requestOrigin='public'`).
   The operator can also send it by hand for a devis typed in the app. *(Amended 2026-12-18: the operator's send from the fiche is not limited to a website devis — see [devis-send-by-email](../devis/devis-send-by-email.md).)*
2. **The mail leaves at the end of the request's 15-minute window**, the same window as the
   operator's grouped notification — not at the instant of the request. One reason: most visitors
   who pay do it within minutes, and a paid request is already answered by the « Confirmation de
   réservation ». _(Arbitrage A1 — the alternative is « immediately ».)_
3. **A request updated in place** (« demande mise à jour », same stay, same e-mail) *before the mail left* starts
   the window again: the mail leaves 15 minutes after the last update and carries the devis as it stands then.
   A visitor who changes their request three times receives one mail, not three. *(Reread 2026-11-29, rule 23: it
   postpones, it never arms — nothing once the mail left or was given up.)*
4. ~~An update that arrives after the mail left arms a new mail.~~ **Superseded 2026-11-29 (Adrien, rule 23):** an update
   after the mail left sends nothing more. « Votre devis mis à jour » remains the subject of an operator's manual send
   once a first mail left (`isQuoteUpdate`).
5. **No mail** when, at sending time, the devis:
   - was converted into a reservation (paid online, or accepted by the operator);
   - was deleted;
   - has expired (`validUntil` before today, Paris time);
   - has no client e-mail (cannot happen from the site; guarded anyway);
   - was already handled by the operator (`devisStatus` `sent` or `accepted`) — for the automatic mail only; a send by hand is allowed, and the stay rules are not judged for it *(Amended 2026-12-18: manual send — see [devis-send-by-email](../devis/devis-send-by-email.md).)*
   - can no longer be booked: the site's pay checks refuse it (dates taken, stay times, stay rules) — nothing is sent and no link is minted.
   The pending entry is dropped and nothing is logged as sent.
   *(2026-11-29, loop r3 RL3-5)* The operator's manual send is judged by the very same rule as the automatic one
   (`siteQuoteMail.siteQuoteRefusal`): the preview carries the refusal (« Envoyer » is off) and the send answers it, `409
   SITE_QUOTE_CLOSED`, with the message of the reason — a reservation « Ce mail ne part que pour un devis du site. », a handled
   devis « Ce devis a déjà été envoyé ou accepté… », taken dates « Ces dates ne sont plus disponibles… », besides the converted,
   expired, missing and not-from-the-site ones. The manual send alone may type an address when the client has none.
6. The devis status is **not** changed by the mail: a site devis stays `draft`, so the dashboard
   alert « Demandes du site » keeps listing it until the operator handles it
   ([site-booking-notifications.md](../site/site-booking-notifications.md) rule 5).

### Who decides that it leaves

7. The mail is a new template, `site_quote` (« Devis envoyé suite à une demande du site »; *amended 2026-12-18:
   named « Devis » and core, no longer the plugin's — see devis-send-by-email rules 7, 10a*), listed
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
   exception is added to that spec's list. `auto` on an existing installation; a fresh installation starts `manual`, as `balance_received`
   (the one-time settings-rationalization migration runs after the seed). _(Arbitrage A2 — the alternative is `manual`.)_
10. The template is **event-triggered**: it joins `EVENT_TRIGGERED_STABLE_KEYS`, so the date-driven
    queue and the 08:00 pass never propose it on their own.

### What it contains

11. **Attachment**: the devis PDF, byte for byte the one « Télécharger le PDF » gives in the app for
    the same devis at the same moment, in the devis language. File name `Devis-<devisNumber>.pdf`
    (`Quote-<devisNumber>.pdf` in English).
12. **Language**: the e-mail language rules of
    [email-client-language-and-fiche-polish.md](email-client-language-and-fiche-polish.md) (the
    client's language, the devis value as fallback). The site already stores the visitor's language
    on the devis and the client. *(Amended 2026-11-29, loop r3 RL3-8: for this mail the language is the one of the request —
    the devis's `pdfLanguage`, which the attached PDF reads too — then the client's. Nothing is stored back, so a client's own
    language is never rewritten; the manual path (preview, English-text check, send) reads the same value, and the dialog's language
    badge then says « langue de la demande ».)*
13. **Body** (French; the English version says the same), in this order:
    1. Greeting with the first name, thanks for the request.
    2. « Vous trouverez votre devis en pièce jointe » + reference.
    3. Recap: lodging, arrival (date + check-in time), departure (date + check-out time), party,
       options and equipment when there are some, total.
    4. Validity: « Ce devis est valable jusqu'au {{validUntil}}. »
    5. Dates not held, ONCE in the whole mail (the « Option 2 » block no longer repeats it): the server token
       `{{datesNotHeldNotice}}` — « Tant que l'acompte n'est pas réglé, vos dates ne sont pas bloquées : elles restent
       disponibles et d'autres voyageurs peuvent les réserver. » (single-payment devis: « le séjour »; both options
       offered: « le paiement intégral ou l'acompte »). See [deposit-blocks-the-dates.md](../payments/deposit-blocks-the-dates.md) rule 28.
       Every payment date of the mail reads « jusqu'au » (rule 29).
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
    blocks the quote. A quote that prepaid money (a voucher) already covers promises no link and asks for no reply: the site confirms it itself.
14d. **The link counts as a request sent**: the send is recorded where the « Envoyer la demande
    d'acompte » / « … de paiement » actions record theirs, so the fiche shows the request as sent and
    the queue does not propose the same request again while the link is open. The link follows the
    normal lifecycle (withdrawn if the dates are taken, lapsed after 36 h, paid → devis converted and
    confirmation, per the existing rules). "Sent" is read over the whole stay: the reservation and the devis it came from (the log and the
    links stay on the devis at conversion). A link this mail minted is stored with `origin = 'site-quote-mail'` and, while unpaid, is
    no sign that the visitor acted: it does not make the request « touched », so a later request for the same stay still updates the
    quote in place. A link the visitor opened on the site (reused) stays theirs.
    *(Amended 2026-11-29, loop r3 R3-4, R3-5, RL3-7.)* The 30-day purge ignores such a link only once it is dead and settled — expired
    or cancelled, its deactivation at the provider done and no last look owed (`remoteCancelPendingAt` and `lastLookAt` both empty,
    the marker of `paymentLinksModel.liveLinkReasonForStay`; payment-link-lifecycle rules 18-19, 63); an open one, one still owed its
    deactivation and one still owed its last look keep the request, so no payment is left without its stay. Whether the link was
    ever read after its end does not matter: the poll's own lifecycle settles a lapsed link by itself. A request that
    changes the devis in place retires the open mail link that no longer charges what the saved devis asks, at once and not at the
    next mail (the old URL stays in the visitor's inbox): the devis model's re-pricing does it for every open link
    (`devisModel.retireStaleLinks`, payment-ledger rule 29), pinned for the mail link by `site-quote-email.stale-link.unit.test.js`;
    a link still at the right amount stays. *(Amended 2026-11-29, loop r4 R4-4.)* A voucher the request holds moves no devis amount
    (the link charges the bucket minus the prepaid money held), after an in-place update the controller judges every open public link
    (`site-quote-mail`, `public-payment`; never a basket link) by `publicDevisPaymentLink.amountCentsFor(row, planFor(row))`
    (`siteQuoteMail.retireMismatchedLinks`, SDK 2.41.0): the plan's own type at another amount, or the other type, is retired through the
    devis model's own `retireLinks` (cancelled locally at once, remote cancel marked, history entry « Lien de paiement — retiré », the
    poll books a link paid meanwhile and retries an unreachable provider); a link already at that amount stays, a voucher kept
    unchanged included. The model's re-pricing (`retireStaleLinks`) judges public links the same way whenever prepaid money is held, so an
    operator's re-save of such a devis keeps the reduced mail link. No new mail goes (rule 23). Tests: `site-quote-email.stale-link.unit.test.js` (the voucher is held after `releaseFor`, as in production; added and dropped), `site-quote-email.kept-voucher.unit.test.js`.
    Only the clock's own mail and link leave a quote « untouched »:
    a quote the operator sent from « Emails à envoyer », marked as sent there (« Marquer comme envoyé ») or dismissed (« Ignorer »)
    stamps `operatorSeenAt` like opening it, so the next request only adds its message and the purge keeps it.
14e. **Two ways to pay** *(replaced 2026-12-13 by [quote-full-or-installments.md](../payments/quote-full-or-installments.md) rules 5-13; the « Contactez-nous » line is gone)*: when the
    devis offers three instalments (`offersInstallments`: setting on, direct channel, devis open, at least 30 days from `max(validUntil, today)` to the arrival — decided by
    `utils/quoteInstallmentOffer.js`), the mail prints **Option 1 — Paiement intégral** and **Option 2 — En 3 fois** (the first instalment, « Acompte », holds the dates),
    each with its due date and its transfer reference (`<devis n°> INTEGRAL | ACOMPTE | ECH2 | SOLDE`); the two Qonto link slots (`fullPaymentLink`, `depositInstallmentLink`,
    flags `hasFullPaymentLink`, `hasDepositInstallmentLink`) are filled by the send (lot 2). Every site quote also carries the bank-transfer block (`bankTransfer`:
    IBAN, BIC, reference), absent without an IBAN in Établissement. The flag `canOfferInstallments` no longer exists.
14e-bis. **The two links of the choices** *(added 2026-12-13, [quote-full-or-installments.md](../payments/quote-full-or-installments.md) rules 12, 17)*: when the devis offers the three installments, the send mints (or reuses) the
    full link AND a « Payer l'acompte » link (`payment_links.type = 'installment-deposit'`, installment 1 of the offer, VAT basket of its share) and fills `fullPaymentLink` / `depositInstallmentLink`
    with their flags; the single-link sentence of rule 14 then gives way to the choices block. Plugin not connected or a link that cannot be minted: the choices keep their transfer block, nothing is
    promised. The operator's preview shows a placeholder for each link, replaced at the send.
14f. **Payment-request exception**: this is the one automatic e-mail that carries a payment link
    without the operator's click. It is recorded as a named exception in
    [no-automatic-email-without-approval.md](no-automatic-email-without-approval.md): the visitor
    asked for this stay and was offered the same link on the site a quarter of an hour earlier. In
    `manual` mode (rule 8) the link is minted only when the operator sends, never at queue time, and only if the text that leaves carries
    it: a link taken out of the text is neither minted nor recorded. When no link can be minted at the click, the unedited preview is
    written again with the fallback sentence of rule 14c; a text the operator edited is refused with a clear message.
    *(Amended 2026-11-29, loop r3 RL3-6)* The same holds in `auto` mode, and for the text as stored: a link is minted only when the
    text actually sent — the operator's override, else the template side for the send language — carries `{{paymentLink}}` (or the
    preview's placeholder). A template edited to drop the variable mints no link and the request is not counted as sent.
14g. **The amount of the link is written beside it** (2026-11-29, loop r3 RL3-17): « réglez l'acompte en ligne ({{paymentLinkAmount}}) :
    … » / « réglez votre séjour en ligne ({{paymentLinkAmount}}) : … » (and the English equivalents). The recap's total once left the tourist
    tax out (rule 14h now includes it), while a `full` link charges what the stay owes with it, so the visitor
    reads the figure they will pay next to the link. `paymentLinkAmount` is the minted link's amount, or in a preview what the send
    would mint; empty without a link.
14h. **The recap's total includes the tourist tax** (2026-12-27, asked by the operator): the line reads « Montant total du séjour (taxe
    de séjour incluse) : {{stayTotalWithTax}} » / « Total stay amount (tourist tax included): {{stayTotalWithTax}} », where
    `stayTotalWithTax` = `finalPrice` + `touristTaxTotal`, summed server-side (`server/src/domains/emails/utils/emailContextBuilder.js`).
    The deposit and balance requests and their reminders carry the same line, and so does the reservation confirmation
    (2026-12-28, asked by the operator: every guest mail that names the stay's total names it tourist tax included; no shipped
    mail prints `{{finalPrice}}` any more). When the guest settles the tax on arrival (forced to the
    arrival complement, or a named channel whose platform does not collect it — the engine's two cases, read from the stored row), the
    token names it so the total still meets acompte + solde: « 852,60 € (dont 12,60 € de taxe de séjour à régler sur place) » /
    « (of which … tourist tax paid on site) ». A stored template that still holds a whole shipped line `{{finalPrice}}` (« Montant total
    du séjour : » or the confirmation's « Montant du séjour : », its condition kept) gets the new
    one at boot (`server/src/migrations/quoteTotalWithTouristTaxMigration.js`); a line the operator rewrote or extended is left alone.
    The link's amount of rule 14g stays beside the link.
15. Wording follows the guest-mail tone: warm, short, no sales push, no option offered; every URL
    written in full with `https://`.
16. The mail is the branded guest mail (logo, Solio colours) with its plain-text part, like every
    template since [guest-email-branding.md](guest-email-branding.md).
17. Replies go to the establishment: `Reply-To` = the SMTP sender address, as for every guest mail.
    > **Sans test** — unchanged behaviour of `emailService.send`, pinned by its own suite; this mail goes through it.

### Delivery, trace, failures

18. A sent mail writes an `email_log` row on the devis (template, recipient, date) and shows in the
    devis e-mail history. *(Reread 2026-11-29, loop r3: the row keeps the devis id, so the history is listed under the devis and
    does not follow the converted reservation.)*
19. Best effort, never in the way: the booking-request response never waits for the mail and never
    fails because of it. ~~A send that fails is retried by the same tick, at most 3 attempts.~~ **Superseded 2026-11-29 (Adrien,
    rule 23):** a send that fails (SMTP down, refused) is logged `failed` and given up; the operator is not mailed about it.
20. No mail without SMTP configured: ~~the entry waits~~ the attempt is logged `failed` (`EMAIL_NOT_CONFIGURED`) and the entry is dropped (rule 23).
21. The guest's e-mail preferences (marketing opt-out of the season mails) do not apply: this is a
    transactional answer to their own request.
    > **Sans test** — a negative: the send path (`sendReservationTemplateEmail`) reads no e-mail preference, as for every transactional guest mail.

### On the site

22. **The site is unchanged** (decided 2026-11-28, A4): the acknowledgement keeps « Demande envoyée !
    Référence : %s. Nous vous recontactons rapidement. » No change to the WordPress connector nor to
    the public API.

### Once per devis

23. *(Added 2026-11-29, loop r3 RL3-1 / RL3-2, Adrien.)* **The automatic quote mail goes out ONCE per site request.**
    - It is armed by the request that creates the devis and by nothing else: a later request for the stay (a message, a change of
      party, a message past the cap of the abuse spec) never sends another — it only postpones a mail that has not left yet
      (rule 3). The `site_quote_mails` row stays after the send, so nothing re-arms it.
    - A failed delivery (SMTP down or refused, SMTP not configured) is logged `failed` and given up: no retry, nothing queued.
    - An address receives **at most one automatic quote mail per 24 h**; the next is dropped (logged `failed`, `RECIPIENT_CAP`),
      not queued, and mints no link. The address is not verified, and that is accepted: the cost of a stranger using the form is one
      mail a day to an address of their choice, under the establishment's brand, with the visitor's own first name in the greeting.
    - The operator's manual send (« Emails à envoyer ») is not capped: it is a deliberate act. It is counted, though: a quote
      the operator sent from GuestFlow uses the address's daily automatic mail up (a « marked as sent » row is no mail and does not).
      The history shows the dropped one as « Non envoyé : un devis a déjà été envoyé à cette adresse dans les dernières 24 h. ».
    - Which request of an address goes when several wait is rule 24 (the most recent one that can still be sent).

24. *(Added 2026-11-29, loop r4 emails-r4-1 / wordpress-site-8, Adrien; rewritten 2026-11-29, loop r5 emails-r5-2 / wordpress-site-10, Adrien.)*
    **When several requests from the same address are waiting for their quote mail, only the MOST RECENT ONE THAT CAN STILL BE SENT
    is sent.** A visitor who corrects their dates, or asks for the other lodging, gets the quote they want now, not the superseded
    one. The tick looks at every unsent `site_quote_mails` row of an address (lower-cased, trimmed), not only the due ones.
    - A request counts as newer only when its devis can still be sent (`sendable`: not converted, not handled by the operator, not
      expired, dates still bookable, an address): a refused newest request never makes an older, sendable one be given up. Newer =
      later `dueAt` (ties: the higher devis id). A throw while judging one row makes that row not sendable; it never aborts the tick.
    - The due entries of an address are judged newest first. An older one is given up (deleted, its devis logs `failed` /
      `SUPERSEDED`, « Non envoyé : une demande plus récente de cette adresse a remplacé celle-ci. », nothing minted or queued; the
      operator still answers it by hand from the fiche) only once a newer sendable one has LEFT (sent or queued).
    - While a newer sendable request is still inside its window, the older due ones stay pending, neither sent nor deleted; if the
      newer one then drops out (refused, deleted, failed delivery), the older becomes the newest and leaves in the same tick.
    - In `manual` mode nothing is superseded and nothing waits: every devis is queued for the operator at its own due time, whatever
      newer request of its address is still inside its window (`siteQuoteMail.autoSends`).
    The 24 h cap and once-per-request (rule 23) are unchanged.
25. *(Added 2026-11-29, loop r4 wordpress-site-9, decided by the dev, no owner call needed.)* **The cap and the grouping of rule 24
    are per literal address** (lower-cased, trimmed). `visitor+1@…` and `visitor+2@…`, or two addresses of a catch-all domain,
    are separate addresses although they reach one inbox. Accepted: normalising a `+tag` is a partial answer (it does nothing
    for catch-all domains or Gmail dots) and would change the grouping of the abuse spec's rule 7; the IP limiter and the proof of
    work still bound the rate, and no money is at stake.

    > **Sans test** — a documented limit of the cap, not a behaviour to assert.

**Edge cases:**
- A crash between the SMTP acceptance and the moment the entry is settled can send the mail once more after the restart (accepted).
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
- *(2026-11-29, loop r3 RL3-20)* The preview of the manual send shows the placeholders of the link and its validity in French on an
  English mail (`(lien de paiement créé à l'envoi)`): they are replaced at the send, and a hard guard refuses any send that still
  holds one. Accepted, as for every manual e-mail.
- Server restart inside the window → the pending entry is in the database; the next tick sends it.
- English visitor, template without English text (operator emptied it) → no mail, per
  [email-language-fr-en.md](email-language-fr-en.md); logged.

## 4. Architecture

> **Fat backend, thin frontend.** Scheduling, eligibility, rendering, the PDF and the send all live
> on the server. The client gets nothing new to compute: the template appears in the existing pages.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/quoteMail.js` | C | The clock: table `site_quote_mails` (created by the plugin migration `site_quote_mails_v1`, `ON DELETE CASCADE` on the devis), `arm(devisId)` (rules 2, 23: insert-or-ignore `dueAt = now + 15 min`, called only by the request that created the devis), `postpone(devisId)` (rules 3, 23: `dueAt = now + 15 min` on an unsent row only), `flushDue()` (one pass per tick: due entries → the core's `dispatch`, flagging those superseded by a later request of the same address — rule 24; sent or queued → `sentAt` set, anything else deletes the row: no retry — rules 19-20, 23). |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/index.js` | T | Migration, the `site-quote-mail` job (every minute, first pass 50 s after boot) and the table in `ctx.data`. |
| `server/src/plugins/website-booking/controllers/` | `server/src/plugins/website-booking/controllers/publicBookingRequestController.js` | T | Calls `quoteMail.arm` after a devis is created and `quoteMail.postpone` after a request changed it in place (never for a message appended to a touched devis); `email_log` rows of `site_quote` no longer count as « touched » when a later request looks for the open quote of the same stay. Receipt unchanged (rule 22). |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/index.js`, `server/src/plugins/sdk/coreModules.json`, `server/src/plugins/sdk/coreModuleHistory.json`, `server/src/plugins/sdk/version.js` | T | SDK 2.39.0: the core module `siteQuoteMail` (`defaultDeps`, `dispatch`, `pruneQueue`). The plugin asks `^2.39.0`, version 1.10.0. |
| `utils/` | `server/src/domains/emails/utils/siteQuoteMail.js` | C | Core, so the operator's manual send does not depend on the plugin: `ineligibleReason` (rule 5), `pdfOf` (rule 11), `resolveLink` / `canMint` (rules 14-14c), `contextExtras` (the link and the flags of the template), `deliver` (auto send), `dispatch` (send, queue or drop; rules 5, 8, 20) and `pruneQueue`. |
| `utils/` | `server/src/domains/payments/utils/publicDevisPaymentLink.js` | C | The pieces of the site's « Payer » that the quote mail shares with `POST /public/v1/booking-requests/:id/pay` — `payRefusal`, `planFor` (acompte or single payment, prepaid money), `retireOtherPublicLink`, `ensureLink`, `returnUrlFor`. The `pay` handler of `server/src/domains/payments/controllers/public/publicPaymentController.js` now calls them: one rule, not two. |
| `utils/` | `server/src/domains/payments/utils/publicPaymentMode.js` | T | `modeOf(depositEnabled, depositCents)`: the decision, for a caller that holds the property row (the e-mail context). |
| `utils/` | `server/src/domains/pricing/utils/quoteInstallmentOffer.js` | C | The offer of rule 14e: anchor, room rule (30 days), three dates and whole-euro parts, references (replaces `installmentPlan.canOfferInstallments`). |
| `utils/` | `server/src/domains/emails/utils/emailContextBuilder.js` | T | `quoteNumber`, `partyLabel`, the flags `isSinglePayment`, `offersInstallments`, `bankTransfer` and the quote offer variables for a devis row (`hasPaymentLink` already existed; `hasDepositLink`, `hasFullLink`, `isQuoteUpdate` and the link itself come with the send). |
| `utils/` | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js`, `server/src/domains/emails/utils/templateTokens.js`, `server/src/domains/emails/utils/templateWhen.js`, `server/src/domains/emails/utils/emailTimeline.js` | T | Template `site_quote` FR + EN (`sendMode: 'auto'`, `EVENT_TRIGGERED_STABLE_KEYS`, `PLUGIN_OF_TEMPLATE` = website-booking), the section « Devis du site » (« Devis » since devis-send-by-email rule 7) of « Textes des emails » with its names, its « Quand » and its place in the timeline. |
| `utils/` | `server/src/domains/reservations/utils/reservationEmailSender.js`, `server/src/domains/emails/utils/guestEmailHtml.js` | T | `sendReservationTemplateEmail` and `guestEmailMessage` carry `attachments` (after the logos). |
| `utils/` | `server/src/domains/emails/utils/autoSendPolicy.js` | T | Doc comment only: the fourth named exception. Behaviour unchanged (`site_quote` is a real `auto` mode, like `balance_received`). |
| `controllers/` | `server/src/domains/emails/controllers/emailsController.js` | T | Preview of `site_quote` (placeholder instead of a link, attachment named, nothing minted) and manual send (resolves the link at the click, attaches the PDF, refuses a devis that is converted or expired). |
| `models/` | `server/src/domains/emails/models/emailManualQueueModel.js` | T | Lists the queued `site_quote` of an open devis (the queue only listed reservations). |
| `models/` | `server/src/domains/reservations/models/reservationsModel.js`, `server/src/domains/devis/models/devisModel.js` | T | A sent `site_quote` whose stay has a link counts as the acompte request sent (rule 14d); `site_quote` log rows are not an operator action for the « sent » flag, the update-after-send flag and the purge of untouched requests. |
| `server/src/database.js` | — | — | Untouched: the table belongs to the plugin (its own migration). |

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
carrying one more template. Specs amended in the same PR: `specs/emails/no-automatic-email-without-approval.md`
(exception of rule 14f).

## 5. Data model

| Table | Column | Type | Default | Purpose |
|---|---|---|---|---|
| `site_quote_mails` | `reservationId` | INTEGER PK → `reservations.id` | — | The devis awaiting its mail. |
| | `dueAt` | TEXT (ISO UTC) | — | End of the window (rules 2–4). |
| | `attempts` | INTEGER | 0 | Unused since 2026-11-29 (rule 23: no retry); kept for the existing table. |
| | `lastError` | TEXT | NULL | Unused since 2026-11-29, only ever set to NULL; kept for the existing table. |
| | `sentAt` | TEXT | NULL | Set when the window's work is done — sent, or handed to the « Emails à envoyer » queue; it is never reset: a later request only postpones an unsent row (rules 3, 23). |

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

Server unit tests in `server/src/plugins/website-booking/tests/site-quote-email.unit.test.js` (the plugin's own folder: the suite runs only while the plugin ships):
- arm at creation sets `dueAt = createdAt + 15 min`; an in-place update moves it; an update after
  sending arms nothing (rules 2–4, 23: `site-quote-email.once.unit.test.js`);
- no send when converted / deleted / expired / no e-mail (rule 5);
- `auto` → sent with one PDF attachment named after the devis, in the devis language; `manual` →
  queued, not sent; disabled → neither (rules 8, 11, 12);
- the devis status stays `draft` (rule 6); an `email_log` row is written (rule 18);
- SMTP failure → logged `failed` and dropped, never retried; the booking-request response unaffected
  (rules 19–20, 23); one mail per address per 24 h (rule 23);
- preview and send share one refusal (rule 5: `site-quote-email.refusal-symmetry.unit.test.js`); the language of the request
  (rule 12: `site-quote-email.language.unit.test.js`); a link only when the text carries it, and its amount beside it (rules 14f,
  14g: `site-quote-email.link-text.unit.test.js`); the recap's total with the tourist tax and its boot migration (rule 14h:
  `quote-total-with-tourist-tax.unit.test.js`); the stale mail link retired (rule 14d: `site-quote-email.stale-link.unit.test.js`);
  a manual send is an operator act (rule 14d: `site-quote-email.operator-sent.unit.test.js`; the other acts, « marked as sent » and « Ignorer »: `site-quote-email.operator-acts.unit.test.js`); the most recent request of an address wins (rule 24: `site-quote-email.latest-request.unit.test.js`, `site-quote-email.latest-sendable.unit.test.js`, which also pins the manual mode); the purge of an abandoned request and its mail link (`public-request-purge.mail-link*.unit.test.js`, rules of the abuse spec);
- deposit devis → `deposit` link at the acompte amount; acompte off / last-minute → `full` link;
  open link with ≥ 24 h reused, younger than that retired and re-minted; no provider → fallback
  sentence, mail still sent; `manual` mode mints nothing at queue time (rules 14–14f);
- the request is recorded as sent (rule 14d);
- `offersInstallments`: true with the setting on and 30 days or more after the anchor, false for a stay too close or with the setting off (rule 14e; `quote-payment-offer`,
  `email-context-bank-transfer` and `quoteInstallmentOffer` unit tests);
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
- ~~« Envoyer le devis par e-mail » for a devis typed in the app.~~ Done: [devis-send-by-email](../devis/devis-send-by-email.md).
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

Implemented on `feature/site-quote-email`.

- Server: the clock and the plugin wiring (`quoteMail.js`), the core module `siteQuoteMail` and the payment-link pieces shared with `/pay`
  (`publicDevisPaymentLink.js`), the template, the context, the manual path (preview, send, queue), the attachment, SDK 2.39.0.
- Client: only the name mirror `constants/emailNames.js`; the template, its section and its mode selector appear in the existing pages.
  The queue and the history do not show a « PDF joint » badge (the preview API answers `attachments: ['Devis-….pdf']`, nothing draws it yet).
- Review fixes: links of the mail carry `origin` (new column `payment_links.origin`, idempotent); rule 14d reads the stay over its devis; no mail for dates that cannot be booked or a devis already sent/accepted; English check before the mint; no confirm sentence for a covered quote (`asksToReply`); manual send mints only if the text carries the link and re-renders the unedited preview with the fallback.
- Tests: 27 in `site-quote-email.unit.test.js` and 1 client test (`EmailTemplatesPage.site-quote-row.test.jsx`); five existing assertions were updated (the plugin's job and migration counts, the `paymentLinkValidUntil` scope, the rollback-floor list of `auto` templates) and the context builder declares the three flags the send turns on.
- Deviations from the first draft of the spec: the new tests live in the plugin's folder (not `server/src/tests/`);
  `canOfferInstallments(stay, { count, today })` takes an options object; the three sentences of rule 14 are three sequential blocks
  (`hasDepositLink`, `hasFullLink`, `hasPaymentLink` else) because the template renderer has no nested conditions; `sentAt` also
  marks a quote handed to the queue.
- Queue rows of a devis open the devis fiche (the row model now carries `kind`). The row's date column still reads the stay's arrival date: the row model has no due date for a devis.
- On a brand-new database the one-time settings migration sets every `auto` template to `manual` after the seed, `site_quote` included,
  exactly as for `balance_received`; an existing installation gets the template in `auto`.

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
