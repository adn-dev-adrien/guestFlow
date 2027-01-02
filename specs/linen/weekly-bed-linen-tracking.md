# Weekly bed-linen tracking for the laundry service

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-linen`: rules 1-14, 20-22, 24-27, 13bis, 13ter, 36, 37 |
| **Branch** | `feature/weekly-bed-linen-tracking` |
| **Created** | 2026-06-02 |
| **Implemented** | 2026-06-02 |
| **Author** | Adrien |
| **Related PR** | _(opened at the end of implementation — see commit log)_ |

> **Reviewed 2026-11-26 (spec reorganization).** Code paths refreshed to the current plugin layout (linen/sas/hourly-resources plugins, .jsx files); no behaviour change found.

---

## 1. Context

Adrien drops dirty bed linens at the laundry service once a week and picks up the
previous batch the same day. Today the count of sheet sets needed is done by eye
("how many reservations had the linen option?") and is error-prone: he sometimes
brings too few sheets and has to make a second trip, sometimes too many and overpays.

There is no in-app support for this routine. The reservation already carries the
information needed (single / double / baby bed counts + the "linge de lit" option
on / off) but it's not surfaced anywhere as a weekly aggregation.

The Planning page (`client/src/pages/PlanningPage.jsx`) is the natural home: it's
already the operational dashboard for the next 14 days, with one section per day
showing arrivals + departures. The laundry day fits in as a small block under the
day header of each laundry-day cell.

---

## 2. Goal

On the Planning page, on each occurrence of the configured weekly laundry day,
Adrien sees at a glance:

- **What he should bring** — number of single + double + baby sheet sets used by
  reservations that ended since the previous laundry day.
- **What he picks up** — the count he brought to the laundry the **previous**
  laundry day.

The laundry weekday is configurable (default: Tuesday). Each row appears
independently — a week may show only a drop-off, only a pick-up, both, or
neither.

---

## 3. Functional rules

### 3.5 Option marking
15. The Option entity gains a boolean flag `countsAsBedLinen`. Default `false`. **The flag is
    NOT exposed in the UI** (2026-06-02 follow-up — Adrien's call: the two typed seeds
    "Linge de lit" + "Linge de toilette" are always present on every install with the
    title-alias promotion picking up legacy rows, so the operator never needs to flag a third
    option). The flag is set exclusively by `utils/bedLinenSeed.js` (at boot on a fresh
    install or during a promotion) and round-tripped through `OptionsPage.fromItem` /
    `toPayload` so it isn't accidentally cleared when the operator edits the option's
    price/description.

16. **One seeded option per flag.** The bed-linen typed seed (`autoOptionType = 'bed_linen'`)
    is the sole carrier of `countsAsBedLinen = 1` in steady state. Same for the bathroom-linen
    seed. A brand-new custom option created from the form always starts with both flags off.

17. The flag is purely a metadata tag — it does **not** affect pricing,
    invoicing, accounting, or any existing logic. The engine ignores it.

17.bis. **Discriminator change in client UI (2026-06-02 follow-up).** Before this feature,
    `autoOptionType` was set only on engine-derived options (early/late check-in/out) and the
    client used `Boolean(option.autoOptionType)` as the proxy for "auto-added by the engine".
    The linen seeds repurpose `autoOptionType` as a **typed-default / undeletability marker**
    (the seeded "Linge de lit" + "Linge de toilette" are NOT engine-derived — `autoEnabled = 0`,
    Adrien toggles them per reservation like any manual option). The two concepts are now
    decoupled:

    | Marker | Meaning | Set by | Read by |
    |---|---|---|---|
    | `autoOptionType` (truthy) | Typed default; undeletable in the catalog | early/late seed + linen seeds | `OptionsPage.isDeleteDisabled` |
    | `autoEnabled === 1` | Auto-added by the pricing engine; not in `selectedOptions` | early/late seed only | `ExtrasSection.isAutoTimedOption`, `ReservationPage` payload filters, `PricingSummary.isAuto` |

    Every client site that previously used `Boolean(autoOptionType)` as the "auto-added" proxy
    (`ExtrasSection.js`, `ReservationPage.js` payload + autoOptionsInComplement loader,
    `PricingSummary.js`) was moved to `Number(autoEnabled || 0) === 1`. Without this change, a
    Switch on the linen options was rendered **disabled** in the reservation form + the option
    was silently stripped from the payload — making the feature non-functional from the UI.
    Pinned by `ExtrasSection.test.js` regression case (2026-06-02).

### 3.5.bis Bathroom-linen tracking (towels) — 2026-06-02 follow-up
18. The Option entity gains a **second** independent boolean flag
    **`countsAsBathroomLinen`**. Default `false`. Shown as a second checkbox in the option form
    just below the bed-linen one, with the label *"Cette option compte des serviettes de
    toilette"* and helper text *"Une grande et une petite serviette par personne (adultes, ados
    et enfants — bébés exclus)."*.

19. The two flags are **completely independent**. An option may carry the bed flag, the bathroom
    flag, both, or neither. The reservation-level booleans are computed per flag (one EXISTS query
    per flag in `laundryModel`).

23. **Default "Linge de toilette" option seeded at boot** via `utils/bathroomLinenSeed.js`,
    strict mirror of the bed-linen seed (`autoOptionType = 'bathroom_linen'`, undeletable in the
    UI). Non-destructive: skipped when the typed seed already exists OR when any operator-
    adopted option already carries `countsAsBathroomLinen = 1`. The two seeds are independent —
    skipping one does not skip the other.

### 3.7 Per-property option defaults (2026-06-03 follow-up)
28. **Property-scoped default options + offered flag.** Adrien can declare, per logement, that
    one or more linen options are **added by default** on every NEW reservation for that
    property, optionally with the **offered flag pre-set** ("le linge est inclus dans le
    tarif du logement, gratuit pour le client"). Examples:
    - Gite always includes bed linen → `Linge de lit` added by default, offered = true.
    - Tente provides bed linen on demand → `Linge de lit` added by default, offered = false.
    - Studio: no auto-add (operator picks per reservation).

29. **Data model — dedicated table** `property_option_defaults` keeps the new semantic fully
    decoupled from the existing `property_options` (which is a per-property availability
    filter that we do NOT want to repurpose: a global option like `Linge de lit` must stay
    available on every property, regardless of its default-status on any specific property).
    Schema:
    ```sql
    CREATE TABLE property_option_defaults (
      propertyId INTEGER NOT NULL,
      optionId   INTEGER NOT NULL,
      offered    INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (propertyId, optionId),
      FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE,
      FOREIGN KEY (optionId)   REFERENCES options(id)    ON DELETE CASCADE
    );
    ```
    A row's presence ≡ `addedByDefault = 1`. Removing the row ≡ no default. `offered` is the
    second binary flag; nothing else is stored. ON DELETE CASCADE on both FKs prevents orphan
    rows when a property or an option is hard-deleted.

30. **Auto-add on NEW reservation only.** The client pre-populates `form.selectedOptions` from
    `GET /api/properties/:id/option-defaults` exactly once, on the **fresh reservation create
    path** for the chosen property. Editing an existing reservation NEVER re-applies the
    defaults — historical reservations must stay frozen as the operator left them. The
    pre-population uses `quantity: 1` + `offered: <row.offered>`.

31. **UI edit + read-only mirror** (Adrien's UX choice, 2026-06-03; amended 2026-06-14 —
    specs/reservations/reservation-option-immutability.md):
    - **OptionsPage (canonical edit)**: per-property defaults are configured when editing an option,
      via the per-property grid (`OptionDefaultsSection`) — *"Inclus par défaut"* + *"Offert
      (gratuit)"* per applicable property, saved with the option's own PUT payload
      (`propertyDefaults`). The read-only mirror (`OptionPropertyDefaultsMirror`, *"Logements par
      défaut"*) stays beside it.
    - **PropertyDetail (removed 2026-06-14)**: the former *"Options incluses"* card
      (`PropertyDefaultOptionsCard`) on the property page is removed; per-property defaults are now
      configured only from the Options page (above).

32. **API endpoints**:
    - `GET /api/properties/:id/option-defaults` → `[{ optionId, offered }]`.
    - `PUT /api/properties/:id/option-defaults/:optionId` → `{ offered: boolean }` body, idempotent
      upsert. Returns the row.
    - `DELETE /api/properties/:id/option-defaults/:optionId` → 204 (idempotent unset).
    - `GET /api/options/:id/property-defaults` → `[{ propertyId, propertyName, offered }]` (the
      read-only mirror feed).

33. **Non-regression contract** (Adrien explicitly flagged): no change to existing reservation
    create / edit paths beyond the new fresh-reservation pre-population. The current global
    availability of the linen options (no `property_options` rows = available everywhere) is
    untouched. The existing `selectedOptions` payload shape (`optionId`, `quantity`,
    `inComplement`, `offered`) is unchanged. The `property_options` filter rule still drives
    "which options the operator can pick from" — no new joins / filters / coupling added.

34. **Forbidden interactions** (pinned by tests):
    - Auto-add MUST NOT fire on reservation EDIT (re-applying defaults would silently mutate
      historical bookings).
    - Auto-add MUST NOT duplicate an option already in `form.selectedOptions` (e.g. when the
      operator changes property mid-edit: keep what they picked manually, just add the
      new property's defaults that are not already there).
    - `offered` defaults sourced from the row must be honoured even when the option was added
      manually before the auto-add ran (last write wins is OK — the auto-add only inserts
      rows it didn't find).

35. **Manual re-toggle mirrors the property contract** (2026-06-03 follow-up). When the operator
    toggles an option **back ON** on an EXISTING reservation (i.e. removed earlier + re-added
    via the same form), the `offered` flag is set from the property's default for that option:
    - Default exists with `offered = true` → option is offered (free) on re-add.
    - Default exists with `offered = false` → option is paid on re-add.
    - No default → leave `offeredOptionIds` untouched (preserve the historical state).

    Rationale: the property contract is "linen is included" / "linen costs X" — a manual
    re-toggle should honour that contract, not the now-stale state captured at load time. The
    client caches the property's defaults in `propertyOptionDefaults` state, refreshed via a
    useEffect on every `form.propertyId` change (including the edit-load path — so the cache
    is populated even though `applyPropertyDefaultsAsync` is NOT called there per rule 30).
    The mirror is applied by `setOptionQuantity` on the absent → present transition.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/database.js` | `server/src/database.js` | T | Idempotent migration: `options.countsAsBedLinen INTEGER NOT NULL DEFAULT 0`; `options.countsAsBathroomLinen INTEGER NOT NULL DEFAULT 0` (§3.5.bis); `app_settings.laundryWeekday INTEGER NOT NULL DEFAULT 2`. |
| `server/src/domains/catalogue/models/optionsModel.js` | `server/src/domains/catalogue/models/optionsModel.js` | T | Reads/writes `countsAsBedLinen` + `countsAsBathroomLinen`. `getById`, `list`, `create`, `update` include both; `update` accepts both in the payload. |
| `server/src/domains/settings/models/settingsModel.js` | `server/src/domains/settings/models/settingsModel.js` | T | Adds `laundryWeekday` to `COLUMNS` (plain integer, no encryption, no mask). |
| `server/src/domains/calendar/routes/planning.js` | `server/src/domains/calendar/routes/planning.js` | C | New file. Mounts `GET /api/planning/laundry`. Uses `requireAuth`. |
| `server/src/index.js` | `server/src/index.js` | T | Wires the new router. |
| `server/src/domains/catalogue/models/bedLinenSeed.js` | `server/src/domains/catalogue/models/bedLinenSeed.js` | C | **Follow-up §4.4**. Boot-time seed of the default "Linge de lit" option. Three branches: idempotent skip if the typed row already exists; **promote in place** if a row already carries `countsAsBedLinen=1` without `autoOptionType` (keeps title/price/description, only adds the type marker so the row becomes undeletable); fresh insert otherwise. |
| `server/src/domains/catalogue/models/bathroomLinenSeed.js` | `server/src/domains/catalogue/models/bathroomLinenSeed.js` | C | **§3.5.bis follow-up**. Strict mirror of the bed-linen seed for the "Linge de toilette" option (`autoOptionType = 'bathroom_linen'`, same three branches: skip / promote in place / fresh insert). Independent of the bed-linen seed (each only checks its own flag). |
| `server/src/tests/` | `server/src/tests/bed-linen-seed.unit.test.js` | C | **Follow-up §4.4**. 6 cases: fresh DB inserts the typed seed; idempotency on second boot; operator-adopted option already with `countsAsBedLinen=1` skipped; unrelated options don't prevent seed; schema missing the new column degrades gracefully; SQLite error caught + returned as `{ action: 'error' }`. |
| `server/src/tests/` | `server/src/tests/bathroom-linen-seed.unit.test.js` | C | **§3.5.bis follow-up**. 7 cases: mirror of the bed-linen-seed suite, plus a dedicated test confirming the two seeds do NOT conflict (a prod that adopted only the bed flag still gets the bathroom seed). |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/services/calendarApi.js` | `client/src/services/calendarApi.js` | T | New helper `getLaundryPlanningSummary({ from, to })` → `GET /api/planning/laundry?from=…&to=…`. |
| `client/src/pages/PlanningPage.jsx` | `client/src/pages/PlanningPage.jsx` | T | On `from/to` load, calls `api.getLaundryPlanningSummary` alongside the existing reservations fetch (`Promise.all`). Builds a `laundryByDate: Record<dateIso, { dropOff, pickUp }>` from the response. In the day-rendering loop (line ~720), conditionally renders `<LaundryDayCard data={laundryByDate[date]} />` under the day header. |
| ~~`client/src/components/OptionFormDialog.js`~~ | ~~`OptionFormDialog.js`~~ | T | Adds the `countsAsBedLinen` checkbox + helper text. Threads the boolean through the submit payload. |
| ~~`client/src/pages/SettingsPage.jsx`~~ | ~~`client/src/pages/SettingsPage.jsx`~~ | T | Originally imported/rendered `SettingsLaundrySection` here. **Moved 2026-06-16** to the « Blanchisserie » page (`LinenStockPage`, next to the linen stock) — see the former « settings-submenu-reorg » spec (deleted 2026-10-27). |

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `Card`, `CardContent`, `Chip`, MUI Select, `PageActionBar` (untouched on SettingsPage) | All MUI / pre-existing. |
| **Specific (kept feature-local)** | `LaundryDayCard`, `SettingsLaundrySection` | Both carry domain-specific French labels and a specific data shape. `LaundryDayCard` could in theory be generalised to "two-column summary card with N badges per side" but that's premature — extract only when the second use case appears (CLAUDE.md §7). |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/api/planning/laundry?from=YYYY-MM-DD&to=YYYY-MM-DD` | — | `{ laundryWeekday: 0..6, laundryDays: [{ date: 'YYYY-MM-DD', dropOff: { singleBeds, doubleBeds, babyBeds }, pickUp: { singleBeds, doubleBeds, babyBeds } }, …] }` | Auth required (any role allowed by `requireAuth` — but Planning is admin-facing today, so effectively admin). 400 on missing/invalid `from`/`to` or `from > to`. |

### 4.4 Default "Linge de lit" option (follow-up, 2026-06-02)

| Column | Value |
|---|---|
| `title` | `Linge de lit` |
| `description` | `Parure complète (drap, drap-housse, taie d'oreiller). Compte les parures à apporter / récupérer à la blanchisserie.` |
| `priceType` | `per_stay` |
| `price` | `0` (Adrien sets the actual price via the OptionsPage form) |
| `autoOptionType` | `bed_linen` (drives undeletability) |
| `autoEnabled` | `0` (no automatic add; Adrien picks the option per reservation) |
| `countsAsBedLinen` | `1` (drives the LaundryDayCard out of the box) |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

See the other half.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.
