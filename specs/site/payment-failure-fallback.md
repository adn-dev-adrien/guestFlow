# Payment failure on the site — the form kept, a request instead of a dead end

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/payment-failure-fallback` |
| **Created** | 2026-12-23 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

The three site flows that end at an online payment — the gift voucher (`gift-voucher` block), the stay
booking (`booking` block) and the bath session (`session-booking` block) — keep their form in JS variables
only. When the payment does not go through (bank refusal, link expired, buyer cancelling at the bank),
the browser's « Précédent » or the « Recommencer » button reloads the page and every field is empty: the
buyer types everything again, or leaves.

On the voucher and session return pages, a failed payment ends with a sentence and nothing else
(« Paiement non abouti. Aucun bon n'a été émis. », « Le lien de paiement a expiré… », « Le paiement n'a pas
abouti : le créneau a été libéré… »). The owner is never told: a buyer who wanted to pay and could not is
lost silently. The stay booking already has « Envoyer une demande sans payer » (a devis and a mail to the
owner); the voucher and the session have no such path.

The pieces exist on the server: a voucher order stays `pending` with every buyer field for 7 days
(`purgeStalePending`), and the admin already mints and mails a payment link for an order
(`server/src/plugins/gift-vouchers/controllers/adminController.js` `sendLink`, template
`voucher_payment_link`). A lapsed session order keeps its slot, people, recap and contact.

## 2. Goal

A buyer whose payment fails finds their form as they left it, and can always leave their request: the
owner receives it by mail, the buyer is told it is taken into account and that the owner comes back to
them for the payment.

## 3. Functional rules

**A. The form is kept (the three blocks)**

1. Each of the three blocks saves its form in the tab's `sessionStorage` as the visitor fills it (on
   `input`/`change`, and just before leaving for the bank), under one key per block and per page
   (`gf_form:<block>:<path>`).
2. At start-up, a block whose key holds a saved form restores it: every field and choice (voucher: campaign,
   amount or period/people/extras, recipient, sender, message, buyer email, billing, promo code; stay: dates,
   party, options, contact, message; session: activity, day, slot, people, add-ons, contact). The terms
   checkbox is **not** restored: the buyer ticks it again.
3. A value restored that is no longer valid (a campaign closed, a slot gone, dates no longer free) is
   dropped silently and the step re-asks it, as on a first visit; the rest of the form stays filled. A party
   size given by the link (`?guests=`) is the whole party: none of the kept composition is added to it.
4. The saved form is erased when the payment is confirmed (voucher issued, session or stay paid) and when a
   request (rules 6, 12) has been sent. It never leaves the tab (no server copy, gone when the tab closes).
5. « Précédent » from the bank, the voucher's « Réessayer le paiement » and the stay's « Refaire la
   réservation » all land on the filled form.

**B. Voucher: retry or leave a request**

6. When the voucher return page ends on a failure (`link-expired`, `cancelled`, `expired`, `failed`), it shows
   the failure sentence then two actions: « Réessayer le paiement » (back to the filled form, rule 5) and
   « Envoyer ma demande » (primary).
7. « Envoyer ma demande » marks the pending order as requested (`paymentRequestedAt`, guarded by the order's
   public token, idempotent: a second click changes nothing and mails nothing) and notifies the owner
   (`notifyOperator`: push + mail) with the buyer, the recipient, the voucher's content and amount, and a link
   to the request in GuestFlow. The server accepts it only after a payment that failed: the order went to the
   bank (a payment link) and that link is now expired or cancelled; otherwise it answers `PAYMENT_NOT_FAILED`
   (409) and marks and mails nothing.
8. The buyer then sees: « Votre demande est prise en compte. Nous revenons vers vous sous 24 h par e-mail
   pour le règlement. Aucun paiement n'a été pris. » The saved form is erased (rule 4). The buyer also
   receives a short mail (template `voucher_payment_request`, FR/EN in the buyer's language, editable like the
   plugin's other templates): the request is received, the voucher's content and amount, nothing was paid, the
   owner comes back within 24 h with a payment link. Sent once, with the owner notice (rule 7); a failed send
   does not undo the request.
9. A requested order is not purged after 7 days: it is purged 30 days after its request
   (`paymentRequestedAt`) when still unpaid, by the same job and with the same promo-code release as today's
   purge; earlier if the owner dismisses it.
10. The « Bons cadeaux » page shows, above the vouchers list, a « Demandes de règlement » section listing the
    requested orders not yet issued (date, buyer, email, content, amount). Each row has « Envoyer un lien de
    paiement » (mints a link and mails it to the buyer with the existing `voucher_payment_link` template, as
    « Nouveau bon → lien de paiement » does; the row then shows « Lien envoyé le … » and the action becomes
    « Renvoyer ») and « Écarter » (deletes the pending order, gives a held promo-code use back as the purge
    does, undo via toast). « Écarter » is absent for 48 hours after a link was mailed (the link's life, rule 16): the
    buyer may still pay it; the server refuses the deletion meanwhile (`PAYMENT_LINK_OPEN`). A request whose
    promo code covers the whole amount is issued at once by « Envoyer un lien de paiement » and leaves the
    section (« Bon émis : le code promo couvre tout le montant. »). The section is absent when there is no request.
11. A request paid through the link issues the voucher exactly as a site sale (receipt, books, the
    « bon vendu » notice); the row leaves the section.

**C. Session: leave a request without holding the slot**

12. When the session return page ends on `sbLapsed` (payment not completed, slot released), it adds
    « Envoyer ma demande » and « Réserver une autre séance » (the latter back to the filled form).
13. « Envoyer ma demande » notifies the owner (push + mail) with the activity, the wished day and slot, the
    people, the add-ons, the amount quoted and the contact; guarded by the order's public token, once per
    order (`requestedAt` on the session order).
14. The buyer then sees: « Votre demande est prise en compte. Le créneau n'est pas bloqué : nous revenons vers
    vous sous 24 h pour le confirmer et le régler. » Nothing is booked; the owner books by hand. The buyer also
    receives a short mail (template `session_payment_request`, FR/EN, editable): the wished day, slot, people,
    the slot is not held, the owner comes back within 24 h.

**D. Stay**

15. The stay gets rule A only: its existing « Envoyer une demande sans payer » on the (now filled) form is
    its alternative. The failure messages change to point there: « Ce lien de paiement a expiré. Votre
    demande est toujours là : la renvoyer ou réessayer le paiement. » with a « Reprendre ma réservation »
    button.

16. **The link of a request lives 48 hours** _(added 2026-12-26, loop dec3 hourly-gift-8)_. The buyer was told « nous revenons vers vous sous 24 h »: a link
    sent in the evening must still be alive the next morning. The link minted for a request (« Envoyer un lien de paiement », « Renvoyer », and « Renvoyer »
    from the mail history of a requested order) is asked with `validityMinutes: 2880` (`REQUEST_LINK_MINUTES`; the core's cap for a sale link goes from 1 440 to 2 880
    minutes); « Écarter » waits as long. The direct « Nouveau bon → lien de paiement » keeps its hour (`gift-vouchers.md` rule 16). The mail says it through the token
    `{{linkValidity}}` (« une heure » / « 48 heures », « one hour » / « 48 hours »); a boot migration swaps the shipped sentence in the stored `voucher_payment_link`
    body, a rewritten sentence is left alone. Test: `gift-voucher-request-link-validity.unit.test.js`.

**Edge cases**

- Request clicked twice, or from two tabs → one mail, one row (rules 7, 13).
- Request on an order already paid (late payment confirmed meanwhile) → refused with « Ce bon est déjà
  payé. » and the voucher page shown.
- Bank cancel with the voucher order already purged (> 7 days) → `gvNotFound` as today, form still restored.
- `sessionStorage` unavailable (private mode refusing it) → the flows work as today, nothing kept.
- Owner's mail not configured → the push still goes; the buyer's confirmation does not depend on it.

---

## 4. Architecture

### 4.1 Server side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| migrations | `server/src/plugins/gift-vouchers/migrations.js` | T | `gift_voucher_orders.paymentRequestedAt TEXT`, `linkSentAt TEXT` (idempotent `ALTER`); template `voucher_payment_request` |
| models | `server/src/plugins/gift-vouchers/models/ordersModel.js` | T | `markRequested`, `listRequested`, `markLinkSent`, `dismiss`; `purgeStalePending` keeps a requested order 30 days from its request |
| service | `server/src/plugins/gift-vouchers/offerService.js` | T | `requestPayment(orderId)`: idempotent mark + owner notice + buyer mail; refuses an issued order |
| notices | `server/src/plugins/gift-vouchers/voucherNotices.js` | T | `paymentRequestNotice` (title, lines, admin URL) |
| controllers | `server/src/plugins/gift-vouchers/controllers/publicOrdersController.js` | T | `request` handler |
| controllers | `server/src/plugins/gift-vouchers/controllers/adminController.js` | T | `requests`, `sendRequestLink` (reuses `startPayment` + `sendLink`), `dismissRequest` |
| routes | `server/src/plugins/gift-vouchers/routes/public.js`, `server/src/plugins/gift-vouchers/routes/admin.js` | T | `POST /orders/:id/request` (status guard), `GET /payment-requests`, `POST /payment-requests/:id/link`, `DELETE /payment-requests/:id` |
| migrations | `server/src/plugins/hourly-resources/migrations.js` | T | session order `requestedAt TEXT` |
| service | `server/src/plugins/hourly-resources/publicSessionService.js` | T | `request(ref)` (the order reference is the capability): lapsed order only, once, owner notice + buyer mail (template `session_payment_request`) |
| notices | `server/src/plugins/hourly-resources/sessionNotices.js` | T | `sessionRequestNotice` |
| controllers / routes | `server/src/plugins/hourly-resources/publicSessionController.js`, `server/src/plugins/hourly-resources/publicSessionRoutes.js` | T | `POST /status/:ref/request` under the status limiter |

The owner notice goes through the plugin's existing `notify` dependency (`notificationService.notifyOperator`).
No new dependency.

### 4.2 Client side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin page | `client/src/plugins/gift-vouchers/GiftVouchersPage.jsx` | T | « Demandes de règlement » section (absent when empty) |
| plugin component | `client/src/plugins/gift-vouchers/PaymentRequestsSection.jsx` | C | one `AttentionCard` with a row per request, two text actions, undo toast |
| plugin api | `client/src/plugins/gift-vouchers/giftVouchersApi.js` | T | three calls |

Components consumed: `AttentionCard`, `useToast`. No new generic component.

**WordPress connector (`integrations/wordpress/guestflow-booking/`):**

| File | T/C | Responsibility |
|---|---|---|
| `integrations/wordpress/guestflow-booking/assets/runtime.js` | T | `GF.keepForm(key)` → `{ save(obj), read(), clear() }` over `sessionStorage`, silent when refused |
| `integrations/wordpress/guestflow-booking/blocks/gift-voucher/view.js` | T | save/restore, failure actions, request call and confirmation |
| `integrations/wordpress/guestflow-booking/blocks/session-booking/view.js` | T | save/restore, request on `sbLapsed` |
| `integrations/wordpress/guestflow-booking/blocks/booking/view.js` | T | save/restore, « Reprendre ma réservation » |
| `integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php` | T | proxies the two public `request` routes |
| `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php` | T | French strings (rules 6, 8, 12, 14, 15) |

English texts in `server/src/plugins/gift-vouchers/publicTextsEn.js` and
`server/src/plugins/hourly-resources/publicTextsEn.js`. `docs/architecture/model.mjs` maps the new client file.
Fragments: `versions.d/gift-vouchers--…`, `versions.d/hourly-resources--…`, `versions.d/wordpress--…`,
`changelog.d/added--payment-failure-fallback.md`.

### 4.3 API contract

| Method | Endpoint | Body | Response | Notes |
|---|---|---|---|---|
| POST | `/public/v1/gift-vouchers/orders/:id/request` | `{ token }` | `{ data: { requested: true } }` · 409 `VOUCHER_ALREADY_ISSUED` · 409 `PAYMENT_NOT_FAILED` | idempotent; only after a dead payment link |
| POST | `/public/v1/sessions/status/:ref/request` | `{}` | `{ data: { requested: true } }` · 409 `NOT_LAPSED` | idempotent |
| GET | `/api/plugins/gift-vouchers/payment-requests` | — | `{ data: [{ id, requestedAt, buyer, email, contentLabel, amountCents, linkSentAt, canDismiss }] }` | admin |
| POST | `/api/plugins/gift-vouchers/payment-requests/:id/link` | — | `{ data: { linkSentAt, canDismiss: false } }` · `{ data: { issued: true } }` when a promo code covers it all | admin; mails the buyer |
| DELETE | `/api/plugins/gift-vouchers/payment-requests/:id` | — | 204 · 409 `PAYMENT_LINK_OPEN` within an hour of a mailed link | admin; refused once issued |

## 5. Data model

- `gift_voucher_orders.paymentRequestedAt TEXT NULL`, `linkSentAt TEXT NULL`.
- Session order table: `requestedAt TEXT NULL`.
- Existing rows: `NULL`, nothing to backfill. No data deleted beyond today's purge.

## 6. UI / UX

Mock-up and decisions: `docs/specs/2026-12-23-payment-failure-fallback.html`.

- Site (voucher, session): failure sentence, then actions; on phone stacked, primary last and full width
  (thumb rule); from 600 px one row.
- Admin: section of `AttentionCard`s on the « Bons cadeaux » page (cards on every width); actions are text
  buttons, « Envoyer un lien de paiement » the only filled one per card. No change to `PageActionBar`.

## 7. Test plan

### Server unit tests
- [x] `server/src/plugins/gift-vouchers/tests/paymentRequest.unit.test.js` (6 tests) — rules 7, 8 (buyer mail once), 9 (30-day purge, promo release), 10, 11, idempotence, refused when issued
- [x] `server/src/plugins/gift-vouchers/tests/gift-voucher-request-link-validity.unit.test.js` — rule 16
- [x] `server/src/plugins/hourly-resources/tests/sessionRequest.unit.test.js` (3 tests) — rules 13, 14 (buyer mail once), refused unless lapsed

### Client unit tests
- [x] `client/src/__tests__/wordpress-connector/wordpress-payment-failure-fallback.test.js` (5 tests) — rules 1-6, 15 (connector: kept form, restore, failure actions, resume button)
- [x] `client/src/plugins/gift-vouchers/__tests__/PaymentRequestsSection.test.jsx` (5 tests) — rules 11, 12

### E2E
- [ ] Voucher: fill, payment link expired → « Réessayer » lands on the filled form; « Envoyer ma demande » → confirmation; row in admin, « Envoyer un lien de paiement »

### Manual UI verification
- [ ] « Précédent » from the bank on each block: form filled, terms unticked
- [ ] Phone ≤ 600 px: failure page actions stacked
- [ ] Admin section empty / 1 / long buyer name

## 8. Out of scope

- Bank transfer as a payment method.
- Booking a session from a request automatically.
- Keeping the form across tabs or devices.

## 9. Open questions

None.

### Resolved (2026-12-23)
- Scope of the kept form: the three blocks.
- Voucher failure: « Réessayer le paiement » + « Envoyer ma demande ».
- Admin: mail + « Demandes de règlement » section with « Envoyer un lien de paiement ».
- Session: the request too, without holding the slot.
- The buyer also receives a short confirmation mail (rules 8, 14).
- Delay announced: « sous 24 h ».
- A voucher request without follow-up is purged 30 days after the request (rule 9).
