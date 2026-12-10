# Send the app link by e-mail from its QR

| Field | Value |
|---|---|
| **Status** | Approved |
| **Branch** | `feature/guest-app-link-email` |
| **Created** | 2026-12-10 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary** | `docs/specs/2026-12-10-guest-app-link-email.html` |

---

## 1. Context

A stay's « Mon séjour » link and an outside bath session's « Mon bain » link each have a QR dialog:

- the stay fiche's page bar icon « QR Mon séjour » (`StayAppQrDialog`, specs/sas/arrival-sas-rework.md rule 19):
  QR, « Partager » / « Copier le lien », « Ouvrir », « Régénérer le lien » — **no way to e-mail the link**;
- the « Passage » fiche's page bar icon « Lien Mon bain » (`BathLinkDialog`,
  specs/guest-app/guest-app-bath-session-access.md rule 4): QR, « Copier le lien », « Régénérer le lien » and
  « Envoyer la confirmation », which re-sends the **whole** session confirmation (date, recap, address…) only to
  hand over the link.

When a guest lost the link, never received it, or the link was just regenerated, the operator has to copy it into
a mail by hand. They want one click from the QR, and a short, friendly mail that only gives the link and says what
the app is for — one text that fits both a stay and a bath.

## 2. Goal

From either QR dialog, « Envoyer par e-mail » sends the guest a new short mail, « Lien de l'application », holding
the link and two lines on what it is for. The mail is a regular editable template (FR/EN) and lands in the fiche's
e-mail history like every other guest mail.

## 3. Functional rules

1. **One template, both apps.** A new seeded template `guest_app_link`, named « Lien de l'application », FR + EN,
   `sendMode 'manual'` (never sent by a cron, never offered by the date-driven queue), editable in Réglages →
   Emails → Modèles like the others. Its text names no app (« Mon séjour » / « Mon bain ») so it fits both.
2. **`{{appUrl}}`.** A token for this template only: the stay's « Mon séjour » link for a reservation, the
   session's « Mon bain » link for an outside booking. Same link as the QR shows at that moment (a regenerated link
   is the new one). `{{clientFirstName}}` is available as everywhere.
2bis. **`{{appOccasion}}`** (added 2026-12-10). The mail says what the link is for, with its date, worded by the
   server in the mail's language: a stay → « votre séjour du samedi 12 au mardi 15 décembre » / « your stay from
   Saturday 12 to Tuesday 15 December »; a bath session → « votre séance du samedi 12 décembre, de 18:00 à 20:00 » /
   « your session on Saturday 12 December, 18:00 to 20:00 » (dates and times formatted like the other guest mails).
   It replaces the full session confirmation the bath dialog used to send: a bath booked by the team gets its date
   and time this way (Q5).
3. **One block, four places, the same buttons.** The app-link block — the line saying what the app is for, the
   QR, then « Partager » (native share sheet, else « Copier le lien »), « Ouvrir », « Régénérer le lien » (confirmed
   first) and « Envoyer par e-mail » — is ONE shared component, identical for a stay and a bath (asked 2026-12-10).
   It appears in: the stay fiche's QR dialog, the stay arrival SAS's « Mon séjour » step, the « Passage » fiche's
   « Lien Mon bain » dialog, and a new « Mon bain » step of the bath arrival SAS (right after « Arrivée », shown only
   when the session has a link). Only the words (lead line, share text) and the link differ. Mails go to the
   reservation's / booking's client address, in the client's mail language.
4. **Bath.** « Envoyer la confirmation » disappears from the bath dialog (Q1): its « Envoyer par e-mail » sends
   `guest_app_link` with the session link. The full confirmation stays re-sendable from the e-mail history
   (« Renvoyer », specs/emails/outside-stay-email-log.md rule 9). The bath dialog gains « Partager » and « Ouvrir »
   like the stay.
5. **Sending.** A click first asks « Envoyer le lien ? » — « Le lien de l'application part à <address>. »,
   Annuler / Envoyer (`useAppDialogs().confirm`, Q3). On Envoyer the button shows its spinner, then the dialog says
   « Lien envoyé à <address>. ». Sending again sends again (no « already sent » guard: re-sending the link is the
   point).
6. **Refusals, said on the dialog.** No client address → the button is disabled, still focusable, with the reason
   « Ce client n'a pas d'adresse e-mail. » under it. Template switched off → « Le modèle « Lien de l'application »
   est désactivé. ». Link unavailable (cancelled stay, lodging or resource outside the app, no guest host) → the
   dialog already shows the server's reason and offers no send. SMTP failure → the server's error under the button.
7. **History.** A stay send is logged in `email_log` for the reservation (fiche → Historique des e-mails); a bath
   send in the outside-stay mail log of the booking (Passage → Historique), with « Renvoyer » like the other
   outside mails.
8. **Server only.** Rendering, language choice, link resolution, address check and logging are server-side; the
   client posts one request and prints the answer.

**Edge cases:** link regenerated, then sent → the mail carries the new link (rule 2). Two addresses on a fiche →
the client's main address only, as every other guest mail. A gate-less establishment → the default text mentions
the gate; the owner edits the template (rule 1).

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `utils/` | `defaultEmailTemplatesRegistry.js` | T | Seeds `guest_app_link` (FR/EN, manual, anchor `appLink`: no queue lists it) |
| `utils/` | `templateTokens.js` | T | Declares `appUrl` for `guest_app_link` only; a `appLink` group in Modèles |
| `utils/` | `emailTimeline.js` + `client/src/constants/emailNames.js` | T | Display name « Lien de l'application » (mirror kept by its test) |
| `plugins/guest-app/` | `controllers/stayLinksController.js` | T | `send`: resolves the stay link, renders and sends `guest_app_link`, logs in `email_log` |
| `plugins/guest-app/` | `controllers/bathAdminController.js` | T | `send` now sends `guest_app_link` with the session link (via the hourly-resources offer), logs in the outside mail log |
| `plugins/hourly-resources/` | `publicSessionService.js` / `index.js` | T | Offers `sendAppLink({ bookingId })` beside `sendConfirmation`; registers its `onResend` |
| `plugins/guest-app/` | `index.js` | T | Route `POST /api/reservations/:id/stay-link/send`; renames the bath route to `/guest-link/send` |
| `database.js` | — | — | (none — the registry seeds the template on startup, idempotent by `stableKey`) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `plugins/guest-app/` | `AppLinkPanel.jsx` | C | The shared block (lead, QR, Partager/Copier, Ouvrir, Régénérer, Envoyer par e-mail) driven by a link `source` |
| `plugins/guest-app/` | `appLinkSources.js` | C | `stayLinkSource(reservationId)`, `bathLinkSource(bookingId)`: load / regenerate / send + their words |
| `plugins/guest-app/` | `StayAppQrDialog.jsx`, `SasStayAppStep.jsx` | T | Render `AppLinkPanel` with the stay source (SAS keeps « QR du portail seul ») |
| `plugins/guest-app/` | `BathLinkDialog.jsx` | T | A `FormDialog` around `AppLinkPanel` with the bath source |
| `plugins/guest-app/` | `index.js` | T | Fills the bath arrival SAS slot with the « Mon bain » step |
| `plugins/hourly-resources/` | `ResourceArrivalDialog.jsx` | T | Renders the steps plugins contribute to its new slot, after « Arrivée » |
| `plugins/guest-app/` | `guestAppApi.js` | T | `sendStayLink(id)`, `sendBathLink(bookingId)` |

| Category | Components | Notes |
|---|---|---|
| **Consumed** | `FormDialog`, MUI `Button`, `Alert` | |
| **Specific** | `AppLinkPanel` | Plugin-local (guest-app): one component for every app link, stay or bath; meaningless outside the guest app |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| POST | `/api/reservations/:id/stay-link/send` | — | `{ email }` | 409 `{ error, code }`: `NO_EMAIL`, `TEMPLATE_DISABLED`, `LINK_REFUSED`; 502 `SEND_FAILED` |
| POST | `/api/resource-bookings/:id/guest-link/send` | — | `{ email }` | Replaces `/send-confirmation`; same refusals |

The link GET answers already carry `email` (bath); the stay link answer gains `email` too, so the button can be
disabled before any click.

## 5. Data model

No schema change. One seeded row in `email_templates` (`stableKey = 'guest_app_link'`).

## 6. UI / UX

See the summary (`docs/specs/2026-12-10-guest-app-link-email.html`). Same block everywhere: lead line, QR, then
one row « Partager » · « Ouvrir » · « Régénérer le lien », then « Envoyer par e-mail » on its own line, full width
on xs (thumb rule). Success and refusal lines sit under it. Mobile: dialogs and SAS are already full-screen on xs.

### Default text

**FR — Objet :** Le lien de votre application

```
Bonjour {{clientFirstName}},

Pour {{appOccasion}}, voici le lien de votre application, rien que pour vous :
{{appUrl}}

Elle s'ouvre directement sur votre téléphone : rien à installer, aucun compte à créer. Vous y trouverez tout ce qu'il faut sur place : l'ouverture du portail, les infos pratiques et la boutique, pour commander sans vous déplacer.

Gardez ce message sous la main, et partagez le lien avec ceux qui vous accompagnent.

Profitez bien !
```

**EN — Subject:** The link to your app

```
Hello {{clientFirstName}},

For {{appOccasion}}, here is the link to your own app:
{{appUrl}}

It opens straight on your phone: nothing to install, no account to create. You'll find everything you need on site: opening the gate, practical information and the shop, to order without moving.

Keep this message handy, and share the link with the people who are with you.

Enjoy!
```

## 7. Test plan

- Server `guest-app-link-email.unit.test.js`: stay send renders the link + first name in FR and EN, logs in
  `email_log`; bath send carries the session link and logs in the outside log; refusals (no address, template off,
  no link); a regenerated link is the one sent; the template is never listed by the date-driven queue.
- Client `StayAppQrDialog.send-link.test.jsx`, `BathLinkDialog.send-link.test.jsx`: button, success line,
  disabled-with-reason, server refusal shown.
- Manual: send from a stay and a bath fiche (desktop + 390 px), read both mails, check both histories.

## 8. Out of scope

- An SMS or WhatsApp send. Sending to several addresses.
- Any automatic send of this mail.

## 9. Open questions

None open. Resolved 2026-12-10 (Adrien):

- **Q1** Bath dialog → « Envoyer la confirmation » is **replaced** by « Envoyer par e-mail » (rule 4).
- **Q2** Arrival SAS step → the **same button** is there too (rule 3).
- **Q3** Click → **confirmation naming the address first** (rule 5).
- **Q4** Default text → **version A** (§6).
- **Q5** A bath booked by the team only got its date through the removed « Envoyer la confirmation » → the link mail
  carries `{{appOccasion}}` (rule 2bis); the old operator confirmation send is removed.
- Added 2026-12-10: stay and bath share **one component and the same buttons** in the fiche dialogs and both arrival SAS (rule 3).
