# Devis: « Envoyer le devis par e-mail » replaces the payment-request button

| Field | Value |
|---|---|
| **Status** | Implemented _(2026-12-18)_ |
| **Branch** | `feature/devis-send-by-email` |
| **Created** | 2026-12-18 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Summary for decision: [docs/specs/2026-12-18-devis-send-by-email.html](../../docs/specs/2026-12-18-devis-send-by-email.html).

---

## 1. Context

A devis typed in the app has two actions in its bar: « Télécharger PDF » and, while a payment provider is
connected, « Envoyer la demande de paiement » (`client/src/pages/reservation/deriveFicheView.jsx`). That second
button mails `deposit_request` or `full_request`: one link, no PDF, and no trace of the installments the devis
offers ([quote-installments-switch.md](../payments/quote-installments-switch.md)).

The complete quote mail already exists — `site_quote`: the devis PDF attached, the recap, the two choices
(paiement intégral or N installments) with their transfer references, « Payer la totalité » and « Payer
l'acompte » links ([site-quote-email.md](../emails/site-quote-email.md),
[quote-full-or-installments.md](../payments/quote-full-or-installments.md) rule 12). It is refused for a devis
that does not come from the website (`siteQuoteMail.ineligibleReason` → `not-public`).

So the operator who offers installments on a hand-typed devis has to download the PDF and send it from their own
mailbox, and the guest gets no card link for the acompte.

## 2. Goal

From any open devis, one button sends the guest the devis itself — PDF, recap, every way to pay it — and it
takes the place of the payment-request button.

## 3. Functional rules

### 3.1 The button

1. The devis action bar loses **« Envoyer la demande de paiement »** and gains, at the same place, **« Envoyer le
   devis par e-mail »** (mail icon, `info` colour). It is shown on a saved devis that is not converted,
   **whether or not a payment provider is connected** (rule 9).
2. The button is disabled with the tooltip « Pas de client lié » while the devis has no client, as « Envoyer un
   email » is on a reservation.
3. A click first saves the pending edits of the fiche (what the replaced button did: the mail and its links are
   computed from the **saved** devis); a refused save opens nothing.
4. It then opens the existing send dialog (`EmailManualSendDialog`) on the quote template, **without the
   template selector**: preview of the subject and text as the guest will read them, the attachment named
   (`Devis-<n°>.pdf` / `Quote-<n°>.pdf`), the language, the recipient (typed there when the client has none), the
   text editable, « Envoyer ».
5. The « Envoyer un email » button of a reservation is unchanged; a devis gets no other template than its quote.

### 3.2 The mail

6. The mail is the `site_quote` template, with the texts the operator set in « Textes des emails ». It carries
   what a website quote carries: the PDF in the devis's language, the recap, the validity date, the dates sentence
   ([deposit-blocks-the-dates.md](../payments/deposit-blocks-the-dates.md) rule 28), the two numbered choices with
   their transfer references when the devis offers installments, and the bank-transfer block.
6a. **Each link sits under the choice it pays** (Adrien, 2026-12-18), in the default French and English texts of
   the template, so for the website's mail too:
   - « Option 1 — Paiement intégral : … (libellé …) », then on the next line « Payer la totalité en ligne : <lien> »;
   - « Option 2 — En N fois : », its schedule, then « Payer l'acompte en ligne : <lien> », then « Pour choisir le
     paiement en plusieurs fois… ».
   Without a provider the two link lines are absent and nothing else moves. The template engine has no nested
   block: the choices are written as consecutive `{{#if offersInstallments}}` / `{{#if hasFullPaymentLink}}` /
   `{{#if hasDepositInstallmentLink}}` blocks. A boot step replaces, in a stored `site_quote` body (FR and EN)
   that still holds the previous default choices block **verbatim**, that block by the new one; an edited body is
   left alone (the pattern of quote-installments-switch rule 10).
7. The template is named **« Devis »** everywhere it is listed (was « Devis du site » / « Devis envoyé suite à
   une demande du site »), and its « when » line reads « 15 minutes après une demande du site, ou depuis la fiche
   d'un devis ». Its send mode (`auto` / `manual` / disabled) still governs the website's automatic mail only: a
   send from the fiche is the operator's own act and leaves in every mode.
8. **Links, with a provider connected** — minted at the send, never by the preview (site-quote rule 14f):
   - the stay link: the acompte when the devis carries one, the whole stay otherwise — what the replaced button
     asked for (`paymentRequestService.resolveRequestType`), not the property's website payment mode; a devis that
     offers installments always gets the **whole-stay** link, so the mail never carries two acompte links;
   - « Payer l'acompte » (`installment-deposit`) beside « Payer la totalité » when the devis offers installments.
   A link that cannot be created is no reason to hold the mail back: it leaves with the sentence « répondez
   simplement à ce mail » (site-quote rule 14c).
9. **Without a provider** the mail leaves with the PDF and the transfer block, no link.
10. **The operator's send does not check the stay rules** (minimum and maximum nights, changeover days): a devis
    typed against them is an exception the operator grants, and its link is created as the replaced button
    created it. Availability is still checked (rule 12). This holds for a website devis sent by hand too (its
    stay rule may have changed since the request); the website's automatic mail and its « Payer » keep judging
    the stay rules.
10a. **The quote template is core**: `site_quote` no longer belongs to the `website-booking` plugin
    (`PLUGIN_OF_TEMPLATE`), so the button, the send and the text in « Textes des emails » work with that plugin
    off. Only the automatic mail after a website request stays the plugin's.

### 3.3 What the send does to the devis

11. Once the SMTP accepted the mail:
    - the devis status becomes **« Envoyé »** (`devisStatus = 'sent'`), which records the printed offer
      (`quoteOfferSnapshot`) the guest's payment is recognised against
      (quote-full-or-installments rule 16) and closes the « modifiée après envoi » flag;
    - the mail is logged in the stay's e-mail history with its text;
    - the fiche shows « Devis envoyé à <adresse>. » and its status select reads « Envoyé ».
    A failed send changes nothing and is logged `failed`. A devis already « Accepté » keeps that status: the
    send records the offer and closes the flag, nothing else. The same holds for a website quote sent from
    « Emails à envoyer »: every send by hand marks the devis sent.
12. The send is refused, in the preview (« Envoyer » off, the reason shown) and at the send (`409
    SITE_QUOTE_CLOSED`), when the devis: is converted; is expired; has nights another stay took, a privatization
    conflict or stay times that are no longer free (« Ces dates ne sont plus disponibles : le mail n'est pas
    envoyé. »).
13. **A devis already sent can be sent again** — it is what the note « Le client a la version envoyée : renvoyer
    le devis. » asks for. The subject is then « Votre devis mis à jour » (`isQuoteUpdate`), the links follow the
    devis as it stands (a stale link is retired, quote-full-or-installments rule 17) and the snapshot is recorded
    again. The refusals `not-public` and `handled` no longer apply to a send by hand; the website's automatic mail
    keeps both (site-quote rule 5).
14. « Vérifier le paiement », offered by the replaced button's confirmation, goes with it: a paid link converts
    the devis through the payment poll and the home row « Devis confirmés » tells the operator
    (quote-full-or-installments rule 20).

**Edge cases:**
- Website devis opened in the app → same button, same mail; the stay link keeps the website's plan (its « Payer »
  must charge the same amount as the mail), without the stay-rule check (rule 10).
- English guest, English text of the template empty → refused with the existing « texte anglais manquant »
  message.
- Devis re-priced after a send → the open links are retired on the save (existing); the next send mints new ones.
- Guest pays the link of a first mail after a second, different one left → not converted, home row « Le devis a
  changé depuis son envoi » (existing rule 17).
- Arrival under 3 months → no installments offered: the mail shows the single payment.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/siteQuoteMail.js` | T | `ineligibleReason` / `siteQuoteRefusal` take `{ manual }`: no `not-public`, no `handled` for a send by hand (rule 13), availability only (no stay rule); `planOf` follows `planOfRow`; `markSent` marks the devis sent (an accepted devis keeps its status) (rules 8, 10, 11). |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/publicDevisPaymentLink.js` | T | Exports `availabilityRefusal` (blocked nights, privatization conflict, stay times) apart from the stay rules (`payRefusal` = both); `planForType` / `planOfRow`: the plan of a given link type, the fiche's request type for a devis typed in the app (also what retires a stale link). |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailsController.js` | T | Preview and send of `site_quote` judge with `manual: true`; after an accepted send, marks the devis sent through the devis port (rule 11). |
| `server/src/domains/emails/ports/` | `server/src/domains/emails/ports/devis.js`, `server/src/db/bootstrap.js` | T | Adds `markSent(devisId)` (wired to `devisModel.updateStatus(id, 'sent')`). |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js`, `server/src/domains/emails/utils/emailTimeline.js`, `server/src/domains/emails/utils/templateWhen.js`, `server/src/domains/emails/utils/templateTokens.js` | T | Name « Devis » and the « when » line (rule 7). |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js` | T | `QUOTE_CHOICES_FR` / `QUOTE_CHOICES_EN` reordered (rule 6a); the previous block kept as the constant the boot step looks for. |
| `server/src/migrations/` | `server/src/migrations/quoteChoicesLinkPlacementMigration.js` | C | Idempotent boot step of rule 6a (also renames the template while it bears its shipped name), run by `server/src/migrations/steps/sinceV4300.js`, which `server/src/db/bootstrap.js` lists. |

`POST /payments/reservations/:id/payment-emails` stays: reservations (balance, installments, reminders) use it.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/reservation/` | `client/src/pages/reservation/deriveFicheView.jsx` | T | Replaces the bar action; removes `handleSendPaymentRequest` and `handleCheckDepositPayment`; the new handler saves then opens the dialog. |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Feeds the dialog the devis id and the quote template; on `onSent`, re-reads the fiche and shows the toast. |
| `client/src/components/` | `client/src/components/EmailManualSendDialog.jsx` | T | Prop `onlyStableKey`: opens on that template (enabled or not) and hides the selector; names the attachment; `onSent(res, recipient)`. |
| `client/src/constants/` | `client/src/constants/emailNames.js` | T | « Devis ». |
| `client/src/services/` | `client/src/services/paymentsApi.js` | T | `sendPaymentRequestEmail` and `pollPayments` removed: the replaced button was their only caller. |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `EmailManualSendDialog`, `PageActionBar`, `useToast` | The preview, the refusal display and the recipient field are the dialog's own. |
| **Created (new generic)** | — | |
| **Specific (kept feature-local)** | — | |

### 4.3 API contract

No new endpoint. `GET /api/emails/preview` and the manual send of `site_quote` accept a devis
whose `requestOrigin` is not `public` and one whose status is `sent`; refusals keep the shape
`{ error: 'SITE_QUOTE_CLOSED', message }`, `409`.

---

## 5. Data model

No schema change. One boot migration rewrites the stored `site_quote` texts that are still the default (rule 6a);
edited texts are untouched. `reservations.devisStatus` and `reservations.quoteOfferSnapshot` are written by the existing
`updateStatus`.

## 6. UI / UX

- Devis action bar: `[Statut] [FR|EN] [Télécharger PDF] [Envoyer le devis par e-mail]`, icon-only, tooltip
  « Envoyer le devis par e-mail », target ≥ 44 px. One action fewer than today when a provider is connected, the
  same count otherwise.
- Dialog: the existing one, `fullScreen` on `xs`; no « Modèle » select; refusal shown as its alert with
  « Envoyer » disabled.
- After the send: toast « Devis envoyé à <adresse>. », status select on « Envoyé ».
- Mobile: nothing differs beyond the dialog's full screen; the bar keeps its existing overflow behaviour.

## 7. Test plan

### Server unit tests
(the three that use the website's quote fixtures live in that plugin's test folder, where the plugin-folder guard allows it)
- [x] `server/src/plugins/website-booking/tests/devis-send-by-email.eligibility.unit.test.js` — a non-website devis and a `sent` devis are
      sendable by hand, still refused for the automatic mail; converted, expired and taken dates refused (rules 12, 13).
- [x] `server/src/plugins/website-booking/tests/devis-send-by-email.links.unit.test.js` — stay link type from the devis (acompte / full),
      « Payer l'acompte » with installments, none without provider, a devis under the minimum nights still gets its
      link (rules 8–10).
- [x] `server/src/tests/devis-send-by-email.link-placement.unit.test.js` — rendered default text: each link under
      its option, with and without provider, FR and EN; the boot step swaps a verbatim old block, leaves an edited
      body, runs twice without change (rule 6a).
- [x] `server/src/plugins/website-booking/tests/devis-send-by-email.after-send.unit.test.js` — accepted send → status `sent`, snapshot
      recorded; failed send → nothing; second send → « Votre devis mis à jour » (rules 11, 13).

### Client tests
- [x] `client/src/pages/__tests__/ReservationPage.devis-send-by-email.test.jsx` — the button replaces the old one,
      saves before opening, dialog without selector, toast and status after the send.

### End-to-end
- [x] `e2e/specs/reservations/devis-send-by-email.spec.js` — real app and API: the button replaces the old one, the dialog
      opens on the quote template without selector and names the PDF; on a phone the entry sits in « Plus d'actions »
      and nothing scrolls sideways (rules 1, 4).

### Manual UI verification
- [ ] Devis with installments, provider connected: preview shows both choices, both links as placeholders; send;
      mail received with PDF.
- [ ] Devis with dates taken since: « Envoyer » off with the reason.
- [ ] Mobile (`xs`): dialog full screen, button reachable in the bar.
- [ ] Regression: « Envoyer un email » on a reservation; « Emails à envoyer » row of a website quote.

## 8. Out of scope

- Sending from the devis list.
- A new template or new tokens: the quote text is `site_quote`'s.
- The payment-request mails of a reservation (`deposit_request`, `full_request`, `balance_request`).

## 9. Open questions

None open.

**Resolved (2026-12-18, Adrien):**
- Q1 — status after a send: goes to « Envoyé » by itself (rule 11).
- Q2 — « Vérifier le paiement »: removed with the old button (rule 14).
- Q3 — without a payment provider: the button stays, the mail leaves with PDF and transfer block (rule 9).
- Q4 — text: the same as the website's quote (rule 6).
- Link placement: each link under its own choice (rule 6a).
