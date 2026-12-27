# Devis — creation date in the list, one home row per website request

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/devis-created-date-home-rows` |
| **Created** | 2026-11-28 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for review** | [docs/specs/2026-11-28-devis-created-date-and-home-rows.html](../../docs/specs/2026-11-28-devis-created-date-and-home-rows.html) |
| **Amends** | [site-booking-notifications.md](../site/site-booking-notifications.md) rule 5 (the home card) |

---

## 1. Context

- The Devis list (`client/src/pages/DevisPage.jsx`) is sorted newest first (`devisModel.list`,
  `ORDER BY d.createdAt DESC`) but never says when a devis was created. Columns: N° Devis, Statut,
  Client, Séjour, Montant; on a phone, cards.
- The home card « Demandes de devis depuis le site »
  (`client/src/plugins/website-booking/DevisPublicRequestAlert.jsx`) shows a count and « N devis en
  attente », and its only action, « Voir les devis », opens the whole list: the operator then looks
  for the request. The server already returns every pending request with its client, lodging, stay
  dates and creation time (`GET /api/dashboard/public-devis-pending`,
  `reservationsModel.listPendingPublicDevis`).

## 2. Goal

The operator sees when each devis was created, and opens a website request straight from the home.

## 3. Functional rules

### Devis list

1. A **« Créé le »** column, placed right after « N° Devis », shows the devis's creation **date and
   time** in Paris time (decided 2026-11-28, A2–A3), on two lines like the « Séjour » column: the date
   (`28/11/2026`), the time (`10:04`) in a caption under it. Two lines keep the table inside its card at
   ~1280 px next to the sidebar; the client, lodging and « Message du client après envoi » cells wrap
   (client and lodging capped at 160 px, `overflowWrap: break-word`: `anywhere` crushed the column to one letter per line at 1280 px, loop dec3 money-7) instead of truncating.
2. On cards (below `lg`), the same value on its own caption line: « Créé le 28/11/2026 10:04 ».
3. The Paris date and time are computed by the server and sent ready to format
   (`createdAtParis`, local ISO `YYYY-MM-DDTHH:MM`); the client only formats it through
   `utils/formatters.js` by splitting the string (`displayLocalDate`, `displayLocalTime`), never through
   `Date`, which would move it by the browser's zone. A request made at 00:30 Paris (23:30 UTC the day before) reads on its own
   day.
4. A devis with no creation time (legacy row) shows `—`.

### Home card « Demandes de devis depuis le site »

5. **One row per pending request**, newest first, with no cap: the same rows as
   `listPendingPublicDevis` (site-booking-notifications rule 5: public origin, `draft`, not
   converted).
6. Each row (decided 2026-11-28, A1):
   - line 1, bold: client name · lodging;
   - line 2: « Du **12 mars 2027** au **15 mars 2027** » (stay dates, `displayDateShort` like the « Nouvelles réservations » card);
   - line 3, caption: « Reçue il y a 2 h » (relative to the creation time).
   Same layout as the « Nouvelles réservations » card. A long name wraps, never truncates.
7. **A click (or Entrée) on a row opens that devis** — the same page as a click on the devis in the
   list (`/reservations/new?mode=devis&devisId=<id>`), with « Retour » back to the home. The row is
   a link named « Ouvrir le devis {numéro} de {client} » for assistive technology (« Ouvrir le devis de {client} » when the devis has no number); ≥ 44 px tall.
8. The card keeps its title, count, detail line (including the « trafic inhabituel » wording) and its
   **« Voir les devis »** action (A4), which now opens the list **filtered on website requests**
   (`/devis?origin=public`, pre-selecting the « Origine » filter). The filter is written back to the URL
   when changed (`replace`, « Toutes » clears it), and `?origin=` is honoured, and sent to the server, only
   while the website-booking plugin is on.
9. A request handled elsewhere (sent, accepted, converted, deleted) leaves the card at the next
   refresh; the card refreshes every 5 minutes like its siblings. The subject itself (title, count,
   detail, « Voir les devis ») is the server's and always shows, including inside the home's inbox; only
   the rows depend on the fetch — while it is pending, after it fails, or when it returns nothing, the
   card shows no rows and keeps its action.

**Edge cases:**
- Request with no creation time → no « Reçue … » line.
- A row too wide for its card (very long unbroken content) → the cards replace the table (`cardsWhenOverflow`, forwarded by `DataPageScaffold`) rather than hiding « Montant » in a scroller: a safety net only; at ~1280 px next to the sidebar typical rows fit the table from `lg`.
- 0 pending → the server declares no subject, so no card (unchanged). The fetch failing while the subject is declared → the card without rows.
- 30 pending (spam burst) → 30 rows; the detail line already flags unusual traffic.
- Client without a name → the server's existing fallback (`#<id>`).
- Lodging deleted → line 1 shows the name only.

## 4. Architecture

> Fat backend, thin frontend: the Paris conversion is server-side; the client renders.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/domains/devis/utils/` | `server/src/shared/parisDateTime.js` | T | Gains `parisLocalIso(utcTimestamp)` (local `YYYY-MM-DDTHH:MM`, Europe/Paris) beside the existing `parisDateTimeLabel`; both share one `toInstant` normalisation. |
| `server/src/domains/devis/models/` | `server/src/domains/devis/models/devisModel.js` | T | `list` rows carry `createdAtParis` (rule 3), through `parisLocalIso`. |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/version.js` | T | SDK 2.39.0: the plugin client reaches `displayDateShort`, `relativeFromNow` and `devisPath`. |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/manifest.json` | T | 1.10.0, `sdk ^2.39.0`, changelog lines. |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | — | `listPendingPublicDevis` already returns `id`, `devisNumber`, `clientName`, `propertyName`, `startDate`, `endDate`, `createdAt`; unchanged unless a field is missing. |
| `server/src/tests/` | `server/src/tests/devis-created-date-and-home-rows.unit.test.js` | C | Rule 3 (Paris day across midnight UTC, DST), rule 4. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/DevisPage.jsx` | T | « Créé le » column on two lines + card line (rules 1–2, 4), wrapping client / lodging / badge cells; reads `?origin=` (plugin on only) to pre-select the Origine filter and writes it back (rule 8). |
| `client/src/plugins/website-booking/` | `client/src/plugins/website-booking/DevisPublicRequestAlert.jsx` | T | Fetches the pending list, one `ReservationLinkLine` row per request (rules 5–7, 9), « Voir les devis » → `/devis?origin=public`. |
| `client/src/components/` | `client/src/components/DataPageScaffold.jsx` | T | Forwards `cardsWhenOverflow` to `ResponsiveTable` (the Devis table is wider with the new column). |
| `client/src/components/` | `client/src/components/ReservationLinkLine.jsx` | T | Optional `to` / `ariaLabel` props so a line can open a devis, not only a reservation fiche (generic). |
| `client/src/utils/` | `client/src/utils/formatters.js` | T | `displayLocalDate` / `displayLocalTime` (split the server's local ISO, rule 3); `relativeFromNow` extracted from the three alert cards that copy it (`NewReservationsAlert`, `IcalCancellationAlert`, `IcalDateDriftAlert`), now shared. |
| `client/src/utils/` | `client/src/utils/devisPath.js` | C | `devisPath(devis)` shared by `DevisPage` and the alert (was `editPathOf` inside `DevisPage`); exported by the client SDK. |
| `client/src/plugins/sdk/` | `client/src/plugins/sdk/index.js` | T | Exports `displayDateShort`, `relativeFromNow`, `devisPath`. |
| `client/src/services/dashboardApi.js` | — | T | `getPublicDevisPending` (the endpoint already existed, no client function did). |
| tests | `client/src/plugins/website-booking/__tests__/DevisPublicRequestAlert.rows.test.jsx`, `client/src/pages/__tests__/DevisPage.created-date.test.jsx`, `client/src/utils/__tests__/formatters.relative-from-now.test.js` | C | Rows, click target, empty, filter pre-selection; column and card line; the shared formatter. |

**Component reuse:** consumes `AttentionCard`, `ReservationLinkLine`, `DataPageScaffold`; no new
component — `ReservationLinkLine` is widened (generic props), `relativeFromNow` de-duplicated.

### 4.3 API contract

| Method | Endpoint | Change |
|---|---|---|
| GET | `/api/devis` | Each row gains `createdAtParis` (additive). |
| GET | `/api/dashboard/public-devis-pending` | Unchanged. |

## 5. Data model

No change.

## 6. UI / UX

See rules 1–9 and the summary page. Mobile: rows full width, wrap, 44 px; list cards carry the
date line. Checked at ≤ 600, ~900, ≥ 1200 (DESIGN.md « Before the PR »).

## 7. Test plan

- Server: rule 3 across midnight UTC and both DST changes; rule 4.
- Client: one row per request with name · lodging, stay dates, « Reçue il y a … »; a click navigates
  to the devis path with `from` = home; « Voir les devis » → `/devis?origin=public`; the list
  pre-selects « Demandes du site internet »; empty / pending / failed fetch → the card keeps its words and « Voir les devis » with no rows; a devis with no number is still named; « Origine » written back to the URL and ignored with the plugin off; « Créé le » column (date, time under it) and card line; `displayLocal*` formatters.
- Browser (not a test): the table shows at 1280 px with typical rows, a long name and the long badge; cards at 390.
- E2E: the existing home and devis smoke specs stay green.

## 8. Out of scope

New sorting or filters in the list; devis typed in the app on the home.

## 9. Open questions

None — A1 stay dates + « reçue il y a », A2 date and time, A3 after the number, A4 button kept
(Adrien, 2026-11-28).

## 10. Implementation progress

Implemented 2026-11-28.

- Server: `devis-created-date-and-home-rows.unit.test.js`, 6 tests (rule 3 across midnight UTC, winter/summer time and both DST changes, rule 4, `list` rows).
- Client: `DevisPublicRequestAlert.rows.test.jsx` 8 tests (rules 5-9), `DevisPage.created-date.test.jsx` 7 tests (rules 1-2, 4, 8), `formatters.relative-from-now.test.js` 3 tests, `formatters.local-datetime.test.js` 3 tests.
- Decision: a pre-selected `?origin=` is honoured only for `public` / `internal` (and only with the plugin on); any other value is ignored.
- Review fixes (2026-11-28): the subject never disappears with its fetch; two-line « Créé le » and wrapping cells so the table fits at 1280 px; `displayLocal*` instead of `Date`; filter in the URL.
