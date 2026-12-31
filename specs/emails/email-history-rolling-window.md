# Email send history — rolling window (current stays only)

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/email-history-rolling-window` _(user-managed)_ |
| **Created** | 2026-06-19 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

GuestFlow already records every email it sends in the `email_log` table
([database.js:1049](../../server/src/database.js#L1049)) — sent / failed / acknowledged-skip, with the
rendered subject + body, recipient, channel (`smtp` | `manual`). A read-only **history page already
exists** at `/emails/historique` ([EmailHistoryPage.js](../client/src/pages/EmailHistoryPage.js)),
reachable via the "Voir l'historique" button on the Emails page, backed by `emailLogModel.history()`
([emailLogModel.js:88](../../server/src/domains/emails/models/emailLogModel.js#L88)) and `GET /api/emails/history`.

Two gaps vs. what the operator wants:
- The history is an **unbounded audit** — it shows every send ever, ordered by `sentAt DESC`. The operator
  only cares about emails for **stays that haven't happened yet**; old sends are noise.
- It is **not in the menu**, so it's easy to miss.

The operator wants the history scoped to **current/upcoming stays only**, with old entries **physically
removed** once a reservation is well past its arrival, and the page surfaced in the navigation.

## 2. Goal

The email history lists only sends whose reservation **hasn't passed arrival + 3 days** yet; entries past
that threshold are **automatically deleted**. The history is reachable from the sidebar (under "Emails").

## 3. Functional rules

1. **Single cutoff = arrival + 3 days.** An `email_log` entry is "current" while
   `today ≤ date(reservation.startDate, '+3 days')`, i.e. up to and including the 3rd day after arrival.
   Once `today > startDate + 3 days`, the entry is out of scope (hidden **and** purged). The cutoff is
   computed server-side in SQLite (`date(...)`) — never trusted from the client.
2. **Display filter.** `emailLogModel.history()` returns only rows whose reservation exists **and**
   `date(r.startDate, '+3 days') >= date('now')`. This makes the list correct even if the purge job
   hasn't run yet. Rows whose reservation was deleted (orphans — `email_log` has no FK cascade) are
   excluded (no `startDate` → can't be "current").
3. **Purge job.** A daily background task deletes every `email_log` row that is NOT current — i.e. where
   no reservation `r` exists with `r.id = l.reservationId AND date(r.startDate, '+3 days') >= date('now')`.
   This covers both past-window rows and orphans. Idempotent; also runs once at server start.
4. **Existing filters keep working.** The status / template / reservation filters already on the page
   combine with the window filter (AND).
5. **All statuses follow the window.** `sent`, `failed`, and `acknowledged-skip` rows all reference a
   reservation and are scoped + purged identically.
6. **Pagination total respects the window** — `total` counts only in-window rows (the page's "X résultats"
   and paging stay correct).
7. **Navigation.** "Emails" becomes a collapsible parent with two children: **Modèles** (`/emails`) and
   **Historique** (`/emails/historique`), mirroring the existing Calendrier / Paramètres parent pattern.
   > **Sans test** — proved in `guestflow-e2e`.

**Edge cases:**
- Reservation deleted after a send → the log row is an orphan → excluded from the list and purged.
- Stay longer than 3 days → still purged at arrival + 3 days (single cutoff, by decision), even though the
  guest may not have checked out yet — for the e-mails written before that; one written later follows
  rule 9.
- Reservation with arrival exactly today → shown (`today ≤ today + 3`).
- Empty/NULL `startDate` (shouldn't happen — `NOT NULL`) → treated as not-current → excluded + purged.
- The purge is destructive (rows are deleted, not archived) — this is the intended behavior; the history is
  a rolling operational view, not a permanent audit.

8. **The time is Paris time** (review of 2026-10-18). `sentAt` is stored as SQLite `datetime('now')`,
   UTC without a zone; the history read it as local time and showed « 00:11 » for a send at 02:11. The
   server words each row's time in Europe/Paris (`sentAtLabel`, « 18/10/2026 02:11 »), and the « déjà
   envoyé » question of the send dialog too.

9. **An e-mail written after the arrival keeps its 3 days** (fixed at the 2026-10-27 spec review). With the
   arrival as the only reference, a J+1 of a stay of 3 nights or more and every season e-mail were out of
   the window the moment they were written: never shown, purged at the next run, out of reach of
   « Renvoyer ». A row is now current while `today ≤ max(arrival, the day it was written) + 3 days` — the
   same predicate for `history()` and `purgeRealizedStays()`. Rows written before the arrival are unchanged.
   The caption reads: *« Historique des emails pour les séjours en cours et à venir. Chaque envoi est retiré
   3 jours après l'arrivée, ou après son envoi s'il part plus tard. »*
   *Amended 2026-11-30 (`specs/emails/outside-stay-email-log.md` rule 15):* an e-mail of no stay (a session, a voucher, the link of a visit: no reservation) is listed with the stays' and kept **30 days after it was sent**, then purged by the same rolling purge; the caption adds « Les emails hors séjour … restent 30 jours après leur envoi ».
10. **Cards below `md`** (2026-10-27 spec review). At 390 px the 6-column table cut the address and pushed
    the status off-screen. Below `md` each e-mail is a card: its name and status, the guest and the
    property, the address, the subject, the failure reason when there is one, the time and the two actions
    (≥ 44 px). The table stays from `md` up. The template names are the display names of
    guest-email-texts-made-simple rule 44 (« Merci et avis »), and the « Modèle » filter lists the
    templates in stay order.
11. **A failed load is an error, and the latest request wins** (audit R3, 2026-10-29). A failed
    `GET /api/emails/history` shows an `ErrorAlert` (« Impossible de charger l'historique des emails. »)
    with « Réessayer » above the filters' results, not « Aucun email dans l'historique » and not an
    unhandled rejection. Each load takes a sequence number (the pattern of `ClientsPage`): a response, or a
    failure, of a request that is no longer the latest is dropped, so typing a reservation number never
    shows the answer to its earlier prefix.

---

## 4. Architecture

> **Fat backend, thin frontend.** The window rule + purge are pure server concerns (SQLite date math). The
> client only renders the already-scoped list it receives and gains a menu entry.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/emailLogModel.js` | T | `history()` gains the window predicate (`date(r.startDate,'+3 days') >= date('now')`) on both the COUNT and the SELECT. New `purgeRealizedStays()` → `DELETE FROM email_log WHERE NOT EXISTS (current reservation)`; returns the deleted count. A shared `STAY_RETENTION_DAYS = 3` constant. |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailsController.js` | — | No signature change — `history` already delegates to the model; the window is applied there. |
| `server/src/scheduledTasks.js` | `server/src/scheduledTasks.js` | T | Register a **daily purge tick** (once/day guard, mirrors the email-auto-send tick) + a one-shot purge at `startScheduledTasks()`. Calls `emailLogModel.purgeRealizedStays()`, logs the count when > 0. |
| `server/src/database.js` | `server/src/database.js` | — | No schema change (reuses `email_log` + `reservations.startDate`). The `idx_email_log_reservation` index already supports the purge join. |

**Notes:**
- Window + purge share one SQL predicate (kept DRY via the model). No new dependency.
- The purge is unit-testable against an in-memory DB (inject `today`).

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/App.jsx` | `client/src/App.jsx` | T | Make "Emails" a collapsible parent: `EMAILS_CHILDREN = ['/emails', '/emails/historique']`, an `emailsMenuOpen` state, and the parent + sub-items JSX (Modèles / Historique), mirroring the Calendrier group. |
| `client/src/pages/` | `client/src/pages/EmailHistoryPage.jsx` | T | Copy tweak only: title/subtitle clarifies it's the **current-stays** history (e.g. caption *« Séjours en cours et à venir — les envois sont retirés 3 jours après l'arrivée. »*). No structural change; the server returns the scoped set. |
| `client/src/pages/` | `client/src/pages/EmailHistoryPage.jsx` | T | **2026-10-27:** cards below `md` or whenever the 920 px table would be clipped (rule 10); the caption of rule 9. |
| `client/src/components/` | `client/src/components/DataPageScaffold.jsx` | T | **2026-10-27:** passes `cardsBelowWidth` through to `ResponsiveTable`. |
| `server/src/domains/emails/models/` (server) | `server/src/domains/emails/models/emailLogModel.js` | T | **2026-10-27:** the window counts from the later of the arrival and `sentAt` (rule 9), in `history()` and `purgeRealizedStays()`. |
| `client/src/services/emailsApi.js` | `client/src/services/emailsApi.js` | — | `getEmailHistory()` already exists; unchanged. |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `DataPageScaffold`, `EmailLogViewDialog`, the existing nav `Collapse`/`ListItem` pattern | Reused as-is. |
| **Created (new generic)** | — | None. |
| **Specific (kept feature-local)** | — | None. |

### 4.3 API contract

No new endpoints, no changed signatures.

| Method | Endpoint | Notes |
|---|---|---|
| GET | `/api/emails/history?limit&offset&status&templateId&reservationId` | Now returns only in-window rows; `total` counts in-window. Same row shape. |

---

## 5. Data model

- **No schema change.** Reuses `email_log` (audit rows) + `reservations.startDate` (arrival).
- **Retention:** `email_log` becomes a **rolling window** — rows are physically deleted once
  `today > startDate + 3 days` (or the reservation is gone). The daily purge job owns the deletion.

**Data impact:** the first purge after deploy deletes all historical `email_log` rows whose reservation is
already > arrival + 3 days (i.e. most existing audit rows). This is intended (operator decision). Documented
as a `Migration`/data note in the changelog. No reservation/client data is touched — only `email_log`.

## 6. UI / UX

**Where:** Paramètres → Emails → **Historique** (`/emails/historique`), now also linked in the sidebar.

- **List:** unchanged table (Date/heure, Modèle, Destinataire, Statut, Sujet, action « voir »), paginated,
  with the existing status / template / reservation filters — but only current-stay rows appear.
- **Copy:** a caption under the title explains the rolling window:
  *« Historique des emails pour les séjours en cours et à venir. Les envois sont automatiquement retirés
  3 jours après la date d'arrivée. »*
- **Empty state:** when no current-stay email exists, the existing empty state shows (no special-casing).
- **Sidebar:** "Emails" expands to **Modèles** + **Historique**. On `xs` the drawer collapses behind the
  menu icon as today; the sub-items are reachable once expanded (≥44px targets — MUI default).
- **Responsive:** cards below `md` (rule 10), the table from `md` up.
- **PageActionBar:** `EmailHistoryPage` keeps its current header; no new page-level action.

## 7. Test plan

### Server unit tests (all green — 1645 total)
- [x] `tests/email-log-model.unit.test.js` (extend) — `history()` keeps in-window stays (incl. exactly
  `startDate + 3 days`), drops `startDate + 4 days` and orphans; `total` reflects the window; existing
  status/template/reservation filters still combine. The pre-existing history tests now pin `today`.
- [x] `tests/email-log-purge.unit.test.js` (new, +4) — `purgeRealizedStays(today)` deletes past-window +
  orphan rows, keeps in-window (incl. boundary), keeps all-current, removes every row for a past reservation;
  returns the count; idempotent.

### E2E (Playwright — `e2e/specs/emails/email-history-rolling-window.spec.js`, +1)
- [x] Reach the history from the sidebar ("Emails" → "Historique"); the rolling-window caption shows; a
  send for a current stay appears, a send for a stay arrived > 3 days ago does not. (New `dbSeed` helpers:
  `seedEmailLog`, `setReservationDates`.) Full suite green (25 passed).

### Manual UI verification
- [x] Sidebar: "Emails" expands to Modèles + Historique; both navigate correctly (E2E-verified).
- [ ] Mobile (`xs`): the history table scrolls; the sub-menu is reachable.

### Added at the 2026-10-27 spec review
- [x] `server/src/tests/email-history-window-late-sends.unit.test.js` (new, 3) — rule 9: a J+1 after a
  7-night stay is shown the day it leaves and 3 days after, then hidden; the purge keeps it while current;
  a season e-mail is visible the day it is written. `email-log-model` / `email-log-purge` now pin `sentAt`
  before the arrival.
- [x] `server/src/tests/email-display-names-history.unit.test.js` (new, 3) — rule 10: display names in the
  history and the pending list, templates in stay order.
- [x] `client/src/pages/__tests__/EmailHistoryPage.mobile-cards.test.jsx` (new, 2) — rule 10: cards at
  390 px, the table at 1280 px.
- [x] E2E `e2e/specs/emails/email-history-rolling-window.spec.js` — the past-stay row is now seeded as sent
  before its arrival (`seedEmailLog({ sentAt })`), the caption of rule 9.

## 8. Out of scope

- The **French/English email language** feature (separate PR, per the operator).
- A permanent/archival audit of old sends (the history is explicitly rolling now).
- CSV export, full-text search on subject/body, date-range filter UI.
- Changing the cutoff to departure-based or making it configurable (fixed at arrival + 3 days).

## 9. Open questions

Resolved during scoping (2026-06-19):
- **Extend the existing history vs new page?** → Extend the existing `/emails/historique` (rolling window) +
  surface it in the menu.
- **Cutoff?** → Single threshold = arrival (`startDate`) + 3 days, for both display and purge.

---

## Implementation progress

- **2026-10-28 — Implemented** (status was left on Approved after the merge). The window (arrival + 3 days),
  the purge and the two-child « Emails » menu are in the code, covered by `email-log-model`,
  `email-log-purge`, `email-history-window-late-sends` and the e2e `email-history-rolling-window`.
  Left unticked in §7: the mobile check.
