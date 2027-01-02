# Arrival complement total computed by the server

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-sas`: rules 1-9, 15-22, 22bis, 23-25 |
| **Branch** | `docs/sas-arrival-total-server` |
| **Created** | 2026-10-23 |
| **Author** | Adrien |
| **Related PR** | #759 |

> **Reviewed 2026-11-26 (spec reorganization).** Code paths corrected to the current tree (SAS and accounting export now live under `server/src/plugins/`, `client/src/plugins/sas/`; `.js` components are `.jsx`) and relative links re-based for the folder move.

---

## 1. Context

The arrival SAS recap (`client/src/plugins/sas/ReservationSasDialog.jsx`, plugin `sas`) shows the
arrival complement the guest owes and decides whether the operator settles it **in one gesture**
together with the stay ([single-payment-at-check-in.md](../payments/single-payment-at-check-in.md) §3.1). Both
answers are computed **in React** today, from figures the client partly owns and partly rebuilds:

| Client value | Where | What it does |
|---|---|---|
| `bedLines` | `ReservationSasDialog.jsx:692-701` | prices each missing linen element as `item.price × qty` |
| `cleaningLine`, `bathLinenLine` | `:702-715` | copies the server's price, nets it to 0 € when offered |
| `soldOptionLines` | `:753-760` | prices each prestation sold at check-in as `unitPrice × units` |
| `arrivalAdded` | `:761-762` | sum of the four kinds above |
| `sasOriginSum` | `:769-771` | rebuilds, from `r.options`, what a prior run of this SAS already put in `complementAmount` |
| `preservedArrivalSum` | `:772-775` | re-edit lines whose label no longer maps to a priced item |
| `pluginRecapLines`, `pluginRecapSum` | `:777-780` | asks every plugin step for its `recapLines` and sums them with `storedPluginLines` |
| `complementDetailLines` | `:787-829` | itemises the stored complement (options, resources, custom, extra guests, tourist tax) |
| `preExistingOfferDelta` | `:833-836` | what this run's « Offrir » toggles take out of / give back to the stored complement |
| **`arrivalComplementTotal`** | `:841-844` | `max(0, complementAmount − sasOriginSum − preExistingOfferDelta) + arrivalAdded + preservedArrivalSum + pluginRecapSum` |
| **`unifiableNow`** | `:845-848` | `arrival && complementOpen && stayPayment.applicable && arrivalComplementTotal > 0` |
| « Total à percevoir à l'arrivée » | `:1683-1687` | `stayDue + total` |
| sale-step subtotals | `:1376`, `:1425`, `:1446-1457`, `:1531` | « 4 petits déjeuners — 32,00 € », « Total restauration : 67,00 € » |

`unifiableNow` is then **sent back** to the server as the split decision —
`arrivalPaymentSplit: splitSettlement || !unifiableNow` (`:1068`) — and the server obeys it
(`server/src/plugins/sas/controller.js:365-386`). So a client-side sum decides which settlement path
the commit takes.

The server already owns most of the arithmetic, in a different place:

- `reservationsModel.commitArrivalSas` (`server/src/domains/reservations/models/reservationsModel.js:2728`) applies the
  offered set (`applyOfferedComplementExtras`, `:2829`), re-prices the sold options
  (`resolveSasOptionSales`, `:2228`), resolves the cleaning / bath-linen catalogue options
  (`getSasUpsellOptions`, `applyUpsell` `:2911-2938`), replaces the SAS-origin lines and moves
  `complementAmount` by `next = max(0, complementAmount − priorSum + added)` (`:2940`), then hands
  the amount back to an operator adjustment if there is one (`reapplyComplementOverride`, `:409`).
- The plugin lines are billed by the `sasCommit` hooks (`server/src/domains/reservations/utils/sasCommitHooks.js`,
  `prepare`), whose `complementItems(reservation, payload)` is the server-side twin of the client
  `recapLines`.
- The itemised stored complement already exists server-side:
  `buildArrivalComplementDetail(id, { includeOffered: true })` (`reservationsModel.js:2290`), served
  to the **departure** SAS as `arrivalComplement`.

### 1.1 What the code reading found

1. **Two implementations of the same total.** The client formula and the model's delta arithmetic
   compute the same number by different routes. Every SAS spec since August added a term to both
   (`sasOriginSum` for catalogue upsells, `preExistingOfferDelta` for « Offrir », the extra guests,
   the tourist tax, plugin lines). Nothing ties them together except the client tests' hard-coded
   totals.
2. **The linen elements are not re-priced at commit.** `complementItems` carries `{ label, amount }`
   built by the client (`:1048-1051`), and the model stores `amount` verbatim (`:2824`, `:2903`). The
   « the server re-prices every line at commit » sentence of
   [single-payment-at-check-in.md](../payments/single-payment-at-check-in.md) §3.1 rule 1 is true for the
   catalogue options and the plugin lines, **not** for the linen elements nor for the preserved
   re-edit lines.
3. **An operator adjustment silently wins over the recap.** When the fiche carries a
   `complementAmountOverride` ([adjustable-complement-amounts.md](adjustable-complement-amounts.md)
   rule 4), the commit writes the SAS lines then resets `complementAmount` to the override. The
   recap, which knows nothing about the override, announces `override + added`: the operator may
   collect an amount the books will not show. (To confirm on a copy of production — §9 Q3.)
4. **The plugin money is computed twice.** `hourly-resources` keeps a `supplements` map in its step
   value only so that its client `recapLines` can show what the server will bill
   (`client/src/plugins/hourly-resources/sasStep.js:27-31`); the same figure is recomputed by its
   `complementItems` hook (`server/src/plugins/hourly-resources/sasStep.js:41-47`).

The owner's rule ([CLAUDE.md](../../CLAUDE.md) §6.0, restated 2026-10-23): **the front only displays
money, it never computes it**, so that a figure is the same wherever it is read.

## 2. Goal

The arrival recap shows the lines, the total and the « one gesture or two » decision **as the server
computes them**, live while the operator toggles « Offrir » or changes what is sold — with the very
code the commit runs, so that what the operator is told to collect is what the books record.

---

## 3. Functional rules

### 3.3 The plugin steps
10. **A plugin's recap lines come from its `sasCommit` hook.** The preview calls
    `sasCommitHooks.prepare({ reservation, pluginSteps: draft.pluginSteps })` exactly like the commit;
    `prepare` returns the items and the stored lines of a plugin that is off (rule 8 of
    plugins-phase-3c-hourly-resources.md). Its `writes` are discarded by the preview.
11. **`complementItems` must be pure.** The hook is now called on every preview, i.e. many times per
    check-in: it may read, never write, and must return the same items for the same reservation and
    payload. `validate` likewise.
12. **A refusal is answered by the preview too.** When a hook's `validate` refuses the draft (e.g. the
    `SLOT_CONFLICT` of the hourly-resources step), the preview answers the same status and body as the
    commit would. The recap shows it before « Valider », instead of after.
13. **The client `recapLines` contract is removed, with no deprecation window** (decided 2026-10-23).
    The dialog no longer reads it; the lines a plugin bills are those of the preview. A step that still
    declares it is a step built against SDK 1.x. `recapNotes` (not money — e.g. « 1,5 h non
    planifiée ») stays a client contract.
14. **SDK 2.0.0.** Removing an entry point of the client SDK is a MAJOR bump
    (`server/src/plugins/sdk/version.js` header; plugins-phase-4-registry.md rule 3): `SDK_VERSION`
    goes from `1.8.0` (inte/plugins moved it from 1.7.0 meanwhile) to `2.0.0`. The SDK changelog says: « `sas.arrival.steps[].recapLines` is
    removed — bill through `ctx.sasCommit().complementItems`, now also called by the arrival preview
    and required to be pure ». `hourly-resources` drops its `recapLines` and the `supplements` map of
    its step value.
14bis. **A 2.0.0 host refuses every plugin declaring `^1.x`** (plugins-phase-4-registry.md rule 12: the
    SDK must satisfy the manifest's `sdk` range). Every in-repo plugin therefore moves its range to
    `^2.0.0` **in the same release**, with a version bump and a changelog line (rule 28 of the same
    spec). The fourteen manifests and their current range:

    | Plugin | `sdk` today |
    |---|---|
    | `accounting-export`, `sas`, `school-holidays` | `^1.0.0` |
    | `hourly-resources` | `^1.1.0` |
    | `gate-access`, `gites-de-france-intake`, `linen`, `tariff-recipes` | `^1.4.0` |
    | `google-calendar`, `neat`, `weather-alerts` | `^1.5.0` |
    | `booking-intake`, `online-payment` | `^1.6.0` |
    | `website-booking` | `^1.7.0` |

    Release steps, in this order, inside the single feature PR then the release:
    1. bump `SDK_VERSION` to `2.0.0` and remove `recapLines` from the client contract;
    2. move all fourteen `sdk` ranges to `^2.0.0`, bump each plugin's version — a patch from
       `check-plugin-versions.mjs --bump` for the twelve whose code does not move, a minor for `sas`
       (1.2.0) and `hourly-resources` (1.1.0), whose behaviour does — and add a French changelog line
       (« Compatible avec le SDK 2 de GuestFlow. »);
    3. `node scripts/check-plugin-versions.mjs` must pass on the PR (it already checks the bump and the
       changelog lines);
    4. the release publishes the core and the fourteen packages together (`release.yml`), so an
       instance updating to it gets plugins it can load;
    5. **plugins installed from outside this repository** (built against `^1.x`) are refused by the new
       host until their author republishes them against `^2.0.0`; the release notes' operator digest
       says so in one line. No such plugin is known today — to check against the registry before the
       release.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | New `planArrivalSas(id, input, { withExistingLines })` (pure read: lines, before/after, totals, sales, adjusted) and `resolveSasArrivalItems(id, { linenItems, keptLines })` (intent → priced items); `planOfferedComplementExtras` split out of `applyOfferedComplementExtras`; `commitArrivalSas` executes the plan instead of recomputing; `listSasArrivalCustomLines` returns the row `id`. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/arrivalSasPlan.js` | C | Pure arithmetic of the plan (delta, offered netting, override, rounding) on plain rows — unit-testable without a database. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/sasCommitHooks.js` | T | Doc comment: `complementItems` / `validate` are pure and called by the preview; no behaviour change. |
| `server/src/plugins/*/` | `server/src/plugins/*/manifest.json` ×14 | T | `sdk` range `^2.0.0`, version bump, changelog line (rule 14bis). |
| `server/src/plugins/hourly-resources/` | — | — | Server side unchanged: its `sasCommit` hook already bills the evening supplement; a preview calls it like the commit. |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/version.js` | T | `SDK_VERSION = '2.0.0'` (rule 14). |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/index.js`, `server/src/plugins/sdk/coreModules.json` | T | Expose the `arrivalSasPlan` core module and `reservationsModel.planArrivalSas` / `resolveSasArrivalItems`. |
| `server/src/database.js` | — | — | (none) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/sasStep.js`, `client/src/plugins/hourly-resources/index.js`, ~~`client/src/plugins/hourly-resources/SasSchedulingStep.jsx`~~, ~~`client/src/plugins/hourly-resources/SasResourceSchedulingPage.jsx`~~ | T | Drop `recapLines`, the `supplements` map and the `onSupplement` plumbing that fed it. |
| `client/src/services/reservationsApi.js` | `client/src/services/reservationsApi.js` | T | `previewArrivalSas(id, draft, { signal })`; `request()` learns `readOnly` so a preview POST does not broadcast « data changed » to the open pages. |

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `OfferableLine`, `StatusBadge`, `ErrorAlert`, `PaymentModeButtons` (local) | Unchanged visuals. |
| **Specific (kept feature-local)** | `useArrivalRecapPreview`, `arrivalDraft` | Only the arrival SAS previews this plan. If the departure follow-up (§8) needs the same plumbing, the hook is generalised then. |

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| POST | `/api/reservations/:id/sas/arrival/preview` | the arrival commit body (below) | `ArrivalRecap` | admin + reception; writes nothing; 404 / 403 `SAS_LOCKED` / plugin 409 as the commit |
| POST | `/api/reservations/:id/sas/arrival` | same body + settlement fields + `displayedArrivalTotal` | `{ ok, complementAmount, recap: ArrivalRecap, warning: null \| { code: 'ARRIVAL_TOTAL_DIFFERED', displayed, stored }, pluginLines }` | always commits on its own plan; `warning` when displayed ≠ stored by ≥ 0,01 € (rules 22, 22bis) |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

### Server unit tests

- [x] `server/src/tests/sas-arrival-plan.unit.test.js` (14 tests, rules 1, 2, 3, 6, 7, 9, 16, 22, 24 —
  the pure arithmetic and the plan on a migrated in-memory database):
  - pillow 1 × 5,00 € + ménage 80,00 € → 85,00; pillow offered → 80,00 (real price kept);
  - linen priced from « Facturables »: qty 2 → 10,00; unknown item and qty 0 dropped;
  - stored « Panier gourmand » 20,00 € offered → 0,00;
  - « Repas du soir » 16 × 5,00 + tourist tax 4,80 → 84,80; the tax line not offerable;
  - extra guests 40,00 → offered → 0,00;
  - 4 × 8,00 breakfasts + 2 × 25,00 + 17,00 of restauration → 99,00; fewer covers → 42,00;
  - the preview writes nothing; the commit stores the very total it planned (105,00);
  - a re-run with an unchanged draft plans 85,00, not 170,00; a kept line is read from its row;
  - adjusted complement 50,00 with engine 135,00 → stored 50,00, `adjusted` announced (Q3);
  - a paid complement is frozen, the run's lines announced apart (`supplementOutsideComplement`).
- [x] `server/src/plugins/hourly-resources/tests/sas-preview-hook.unit.test.js` (2 tests, rules 10-12):
  the evening supplement 20,00 shows once as a plugin line, the hook's `write` never runs on a
  preview; a stale block answers 409 `SLOT_CONFLICT` on the preview.
- [x] `server/src/tests/sdk-v2-plugin-ranges.unit.test.js` (2 tests, rules 14, 14bis): SDK 2.0.0
  refuses `^1.x`; the fourteen manifests declare `^2.0.0` with a changelog line naming SDK 2.
- [x] `server/src/tests/sas-commit.unit.test.js` (existing, 54 tests) green unchanged: the refactor of
  rule 2 is behaviour-preserving.

### Client tests (Vitest)

| File | Migration |
|---|---|
| `ReservationSasDialog.arrival.test.jsx` | commit payload: `linenItems` / `keptLines` / `arrivalPaymentSplit: false` / `displayedArrivalTotal` |
| `ReservationSasDialog.offered-lines.test.jsx` | totals awaited after « Offrir »; `linenItems[].offered` |
| `ReservationSasDialog.catering.test.jsx` | the sale-step amounts awaited (18 assertions) |
| `ReservationSasDialog.extra-guests.test.jsx`, `upsells.test.jsx` | totals awaited; `linenItems` |
| `ReservationSasDialog.evening-supplement.test.jsx`, `plugin-lines-off.test.jsx` | plugin line from the preview; nothing kept |

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.
