# Property display order

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/property-display-order` |
| **Created** | 2026-12-12 |
| **Author** | Adrien |
| **Related PR** | — |

Decision summary (interactive mock-up): [docs/specs/2026-12-12-property-display-order.html](../../docs/specs/2026-12-12-property-display-order.html)

---

## 1. Context

The operator cannot choose the order in which the logements appear. The server lists them in three different orders:

- `GET /api/properties` (`propertiesModel.list`) sorts by **name**: every dropdown of the back office reads it (fiche « Logement »,
  calendar and planning filters, finance filters), the « Logements » page and the « Paramètres › Logements » sub-menu.
- The finance dashboard, the tourist-tax report, the e-mail texts, the e-mail readiness check and the onboarding sort by **id**
  (creation order).
- `listEmailHooks`, the CGV caution list, the Studio subject and the guest-app lodgings sort by name again.

« Nouveau devis » and « Nouvelle réservation » preselect the first logement of `GET /api/properties`, so today the alphabetically
first one, whatever the operator books the most.

## 2. Goal

The operator sets once, on the « Logements » page, the order of the logements; every list of logements in GuestFlow follows it.

## 3. Functional rules

1. Each property has a display rank `sortOrder`. Every server read that **lists** properties for display returns them by
   `sortOrder`, then name (case-insensitive) as a tie-break.
2. Migration: existing properties get the rank of their **current alphabetical order**, so the dropdowns do not move on install.
   The lists that sorted by creation order (finance dashboard, tourist-tax report, e-mail texts, onboarding) become alphabetical
   too: one order everywhere (Q2). A logement's **colour** on the finance charts stays tied to the logement (its id rank), never
   to its place in the order: reordering recolours nothing (review 2026-12-12).
3. A new property (page or onboarding) is appended **last**.
4. Deleting a property leaves a gap; ranks are never renumbered on read (the order stays the same).
5. The « Logements » page offers an « Ordre » mode: a compact list of the logements, one row each, with
   « Monter » / « Descendre » buttons (first row cannot go up, last cannot go down), and the bar's Save / Cancel. Save sends the
   whole order; Cancel restores the list as loaded. Leaving with unsaved changes asks through `UnsavedChangesDialog`.
6. `PUT /api/properties/order` takes `{ ids: [id, …] }`: the list must name **every** property exactly once, otherwise 400
   « La liste des logements a changé, rechargez la page. » (a property created or deleted meanwhile). Ranks are written
   `0..n-1` in one transaction. Admin only, like the other property writes.
7. A blank new fiche (devis or reservation) preselects the **first** logement of that order. A
   privatization still opens on the largest property (`largestProperty`, unchanged).
   > **Sans test** — no code of its own: the fiche keeps preselecting `props[0]` of `GET /api/properties`, whose order rule 1 tests.
8. Only one logement: the « Ordre » entry is hidden (nothing to order).

**Edge cases:**
- Two tabs reorder at once → the last save wins (whole-list write, no merge).
- A property with an identical name → the tie-break name then `id` keeps the order deterministic.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/database.js` / `server/src/schema.sql` | both | T | `properties.sortOrder INTEGER NOT NULL DEFAULT 0`; idempotent migration seeding ranks from `name COLLATE NOCASE` (rule 2) |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/propertiesModel.js` | T | `list()` and every display list sort `sortOrder, name COLLATE NOCASE, id`; `create` appends (`MAX(sortOrder)+1`) |
| `server/src/domains/catalogue/controllers/` | `server/src/domains/catalogue/controllers/propertiesController.js` | T | `saveOrder` handler (calls `propertyOrder.saveOrder`) → 200 `{ properties }` or 400 |
| `server/src/domains/catalogue/routes/` | `server/src/domains/catalogue/routes/properties.js` | T | `PUT /order` (admin), declared before `/:id` |
| `server/src/domains/finance/models/` `server/src/domains/emails/controllers/` `server/src/domains/catalogue/utils/` `server/src/studio/` `server/src/plugins/` | `server/src/domains/finance/models/financeDashboardModel.js`, `server/src/domains/pricing/models/touristTaxReportModel.js`, `server/src/domains/emails/models/emailTextsModel.js`, `server/src/domains/emails/controllers/emailTextsController.js`, `server/src/domains/emails/controllers/emailReadinessController.js`, `server/src/domains/dashboard/controllers/onboardingController.js`, `server/src/domains/settings/controllers/termsController.js`, `server/src/studio/lodgingSubject.js`, `server/src/domains/catalogue/models/propertyOptionDefaultsModel.js` (the logements of an option), `server/src/plugins/guest-app/models/lodgingsModel.js`, `server/src/plugins/google-vacation-rentals/index.js` | T | Their `ORDER BY id` / `ORDER BY name` becomes the display order (rule 1). Plugin files touched → plugin version bumped (guest-app 1.25.1, google-vacation-rentals 1.0.9, both requiring SDK 2.77.0, the first core with the column — floor row in `server/src/tests/plugin-core-hardening-floor.unit.test.js`; a packaged plugin cannot `require` the core, so both inline the same `ORDER BY` text) |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/utils/propertyOrder.js` | C | `PROPERTY_ORDER_SQL` (one `ORDER BY` fragment shared by every reader), `validateOrder(ids, knownIds)`, `saveOrder(db, ids)` (rule 6; kept out of `propertiesModel` so the plugin SDK's core surface does not grow), the migration seed |
| `server/src/tests/` | `server/src/tests/property-display-order.unit.test.js` | C | Migration seeding, append on create, `saveOrder` accept/refuse, readers follow the order |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/PropertiesPage.jsx` | T | « Ordre » mode: compact list with Monter / Descendre, Save / Cancel in `PageActionBar`, `UnsavedChangesDialog` |
| `client/src/components/` | `client/src/components/ReorderableList.jsx` | C | Generic list with up/down buttons (44 px, aria-labels « Monter · X »), extracted from the pattern of `RepeatedRowsField` / `SettingsSuggestedArticlesSection` |
| `services/` | `client/src/services/catalogueApi.js` | T | `savePropertyOrder(ids)` → `PUT /api/properties/order` |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | — | Unchanged: `props[0]` is now the first of the order (rule 7) |

No ordering is computed in React: the client renders the list as the server returns it, and only moves rows locally in the
« Ordre » draft.

### 4.3 API

| Method | Path | Body | Response |
|---|---|---|---|
| PUT | `/api/properties/order` | `{ ids: number[] }` | 200 `{ properties }` (new order) · 400 `{ error }` · 403 |
| GET | `/api/properties` | — | unchanged shape, new order, each row carries `sortOrder` |

## 5. Data model

`properties.sortOrder INTEGER NOT NULL DEFAULT 0` — display rank, 0 first. Migration (idempotent, flag-free: runs only when the
column is added) seeds `ROW_NUMBER() OVER (ORDER BY name COLLATE NOCASE, id) - 1`. No data lost; `CHANGELOG` Migration note.

## 6. UI / UX

- « Logements » page, `PageActionBar`: a text button « Ordre » (icon `SwapVert`) beside « Nouveau logement », shown with 2+ logements.
- « Ordre » mode: the card grid is replaced by one `Card` holding the rows (name, capacity in muted text, Monter / Descendre on
  the right). The bar shows Save (filled) and Cancel; « Nouveau logement » and « Ordre » are hidden meanwhile.
- A moved row keeps the focus on the same button so the operator can press it again; the row slides 150 ms
  (`cubic-bezier(0.2,0,0,1)`), none with `prefers-reduced-motion`.
- Save → toast « Ordre des logements enregistré », back to the card grid in the new order.
- Mobile (xs): same list, full width, buttons 44 × 44; Save / Cancel stay in the page bar (no bottom bar).

## 7. Test plan

### Server (`cd server && npm test`)
- [x] `property-display-order.unit.test.js` (7 tests) — rule 2 seeding (ranks 0..3 alphabetical, case-insensitive, ties by id), rule 3 append, rule 4 gap, rule 6 refusals
      (missing id, duplicate, unknown id, non-list) and accepted write, rule 1 `list()` and `listEmailHooks()` follow the order, every other core reader (finance, tourist tax, e-mail texts, onboarding, CGV, Studio) carries the shared fragment.

### Client (`cd client && npx vitest run`)
- [x] `components/__tests__/ReorderableList.test.jsx` (5 tests) — moves, first/last disabled, focus kept.
- [x] `pages/__tests__/PropertiesPage.order.test.jsx` (4 tests) — Save sends the ids in order, Cancel restores, mode hidden with one logement, the server's refusal shown above the list.

### E2E
- [ ] `e2e/specs/properties/property-order.spec.js` — reorder, save, the fiche « Logement » dropdown and the new devis follow.

### Manual
- [ ] Desktop and xs 390 px: reorder, save, reload; fiche dropdown, planning filter and « Nouveau devis » preselection follow.

## 8. Out of scope

- Per-user order (one order for the establishment).
- Hiding a logement from the lists (archiving).
- Drag and drop (Q3: the Monter / Descendre buttons only).
- The public website's order (the WordPress plugin orders its own pages).

## 9. Open questions

None.

### Resolved (2026-12-12, Adrien)

- **Q1** — Where: an « Ordre » mode on the « Logements » page (rule 5).
- **Q2** — Scope: every list of logements in the app follows the order (rule 1).
- **Q3** — Interaction: Monter / Descendre buttons, no drag and drop.
- **Q4** — A blank new devis or reservation preselects the first logement of the order (rule 7).
