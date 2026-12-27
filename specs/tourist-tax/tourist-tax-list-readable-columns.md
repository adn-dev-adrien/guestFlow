# Tourist tax list — readable columns: dates first, majeurs / mineurs, stay amount, no person-night columns

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/tourist-tax-list-readable` |
| **Created** | 2026-12-14 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Amends rules 58 and 62 of [tourist-tax-report-v2.md](tourist-tax-report-v2.md) (the per-logement table of the « Liste » view).
Summary for decision: `docs/specs/2026-12-14-tourist-tax-list-readable-columns.html`.

---

## 1. Context

The per-logement table of « Taxe de séjour » (`client/src/pages/TouristTaxPage.jsx`, `stayHead` / `stayRowOf` /
`totalRowOf`) reads, after the tick: Séjour (name, dates in small grey caption, platform) · Nuits · a group header
« PERSONNES » over Total / Taxées / Exonérées · a group header « NUITÉES » over Taxées / Exonérées · (percentage mode
only) Nuit HT / occupant, Montant du séjour HT · Montant.

Operator feedback (2026-12-14):
- the stay dates are the first thing looked for, and they are the smallest text of the row;
- the two group headers float above their columns: one cannot tell which columns « PERSONNES » and « NUITÉES » cover,
  and « Taxées / Exonérées » appears twice;
- what is wanted is the number of **majeurs** and **mineurs** (that is what « taxées / exonérées » are: the report
  counts adults as taxed, children, teens and babies as exempt — `server/src/domains/pricing/utils/touristTaxReport.js` rule 7);
- the « Nuitées » columns repeat the persons × nights the row already shows;
- the stay amount, without options and extra costs, is missing (shown only for a percentage-mode logement, and there
  it is the tax base net of included services, not the stay amount).

## 2. Goal

Each row of the table reads at a glance: when the stay was, how many majeurs and mineurs, how many nights, what the
accommodation cost and the tax it owes — with every column header standing on its own.

## 3. Functional rules

1. **Dates lead the row.** The « Séjour » cell starts with the stay dates « jj/mm → jj/mm » in `body2` weight 600,
   ink colour, tabular figures; the guest's name follows under it in `body2` regular, then the platform caption and
   the existing notes. The column header reads « Séjour {logement} ».
2. **One header row, no group header.** The row of group headers « Personnes » / « Nuitées » is removed. Every header
   names its column alone.
3. **Majeurs / Mineurs.** The persons columns become « Majeurs » (today's `taxedPersons`) and « Mineurs » (today's
   `exemptPersons`), each with a hover hint: « Majeurs : soumis à la taxe. » / « Mineurs : exonérés. ». The « Total »
   persons column is removed (majeurs + mineurs reads it).
4. **No person-night columns in the table.** « Nuitées taxées » and « Nuitées exonérées » leave the table and its
   « Total {logement} » row. They stay in the CSV export, the logement card tile « nuitées taxées » and the banner pill
   (the figure the commune's per-person form asks for).
5. **« Hébergement HT » column, for every logement.** After « Mineurs », a column « Hébergement HT » shows the
   accommodation the guest paid for the stay, **HT, without options and without the extra-guest supplement** — the
   engine's `stayAccommodationPaid` (the nights after discounts; on a brut-pinned stay, the brut less the platform-billed
   extras and the extra-guest supplement — never the tax a reversing platform paid, which `touristTaxBaseBeforeDeduction`,
   the percentage base, keeps) taken net of the accommodation VAT (`netFirst(…, vatPercentageAccommodation)`), pro-rated on the declared nights like the row's other
   figures. Its hint: « Prix des nuits payé, HT, hors options et suppléments. ». A row of added guests (`addedOnly`) and a row « Écart de taxe, aucun
   voyageur ajouté » show « — ». A platform-remitted stay shows its amount too (greyed like the rest of the row); a stay
   that cannot be priced shows « — » and never fails the report. A declared row kept whole (report v2 rule 26) keeps the
   amount it was declared with (`stayAmount` joins the kept snapshot; a snapshot from before keeps the live figure).
6. **The « Total {logement} » row** carries the sum of « Hébergement HT » (server-computed `stayAmount` in `byProperty`),
   the majeurs, the mineurs and the nights — **our stays only**, like every figure of that row: a platform-remitted stay
   counts for nothing (review 2026-12-14). React adds nothing.
7. **Percentage-mode logement.** The percentage columns are the logement's own (`byProperty[].percentageBase`, a row of
   ours taxed on a percentage there): a per-person logement's table never shows them, even beside a percentage one on
   the same page (`columns.percentageBase` stays for the page as a whole). « Nuit HT / occupant » stays; « Montant du séjour HT » is renamed « Base taxée HT »
   (it is the tax base: accommodation HT net of the services included in the rate — `tourist-tax-included-services-deduction.md`
   rule 15). Order: … Mineurs · Hébergement HT · Nuit HT / occupant · Base taxée HT · Taxe.
8. **The tax column** is headed « Taxe » (was « Montant »: two amounts now sit in the row).
9. **Below `lg` (list of rows)**, each row reads: first line the dates (600) and the tax amount on the right; second line
   the name; third line « {n} majeur(s) · {n} mineur(s) · {n} nuit(s) · {hébergement} HT » (the amount is named: it sits beside the tax; amended 2026-12-25, tourist-tax-9) (no amount on a row showing « — »), fourth the platform — the « nuitées taxées »
   mention leaves the line. Singular for one. Touch targets unchanged (≥ 44 px), no sideways scroll.
10. **Rule 62 is narrowed**: the « nuitée » hint stays on the card tile and the banner pill only.
11. **A composed stay splits its accommodation on each logement's own price** _(2026-12-25, tourist-tax-2)_. « Hébergement HT » and « Base taxée HT » of each logement row are the stay's amount spread on the
    parts' own accommodation prices (`touristTaxSplit` rows carry `price` and `stayPrice`, the prices of ALL the stay's logements: each occupied row takes `amount × price ÷ stayPrice`, rounded to the cent. A logement blocked on the stay keeps its own part out of the rows, so Σ rows = the stay's amount less the blocked logement's part, never pushed onto an occupied row); the tax and its refunds keep the tax-share
    split. A part with no price falls back to the tax share. Test: `tourist-tax-composed-split-amounts.unit.test.js`.
12. **The logement card counts « n séjour(s) »** _(2026-12-25, tourist-tax-7)_ — not « à déclarer »: the line under the amount (« reste … à déclarer » / « ✓ tout est déclaré ») says what remains.

**Edge cases:**
- Stay with refunded nights → « Hébergement » is pro-rated on the declared nights like the tax (`declaredNights / nightsCount`).
- Frozen tax (declared or collected) → « Hébergement » reads the frozen quote's figure, like the tax.
- Stay with 0 mineurs → « 0 », never « — ».
- Long guest name → wraps under the dates, the dates never wrap.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `models/` | `server/src/domains/finance/models/financeTouristTaxModel.js` | T | Each extraction row (ours and platform-remitted) carries `stayAmount` = `stayAccommodationPaid` of its quote net of VAT, pro-rated on the declared nights; null on an `addedOnly` row; kept in the declared-row snapshot. The monthly extraction drops it (its payload is unchanged) |
| `models/` | `server/src/domains/finance/models/touristTaxReportModel.js` | T | Platform-remitted rows get `stayAmount` from the stay's stored quote (`quoteStoredReservation`), null when it cannot be priced or the pricing throws |
| `utils/` | `server/src/domains/pricing/utils/pricing/compose.js` | T | Additive quote key `stayAccommodationPaid` (rule 5): brut − platform-billed extras − extra-guest supplement on a pinned brut, else the nights after discounts. The price-gate `server/src/tests/fixtures/price-gate/quotes.json` is re-hashed for it, each quote proven unchanged without the key |
| `utils/` | `server/src/domains/pricing/utils/touristTaxReport.js` | T | Passes `stayAmount` to each row (null on added-guests / no-guest-added rows), splits it on shared stays like `accommodationAmount`, sums it in `byProperty` over our rows only, and gives each logement its `percentageBase` |
| tests | `server/src/tests/tourist-tax-list-stay-amount.unit.test.js` | C | Stay amount excludes options and supplement, pro-rated on refunded nights, null on added-guests rows, summed per logement |

No route, controller, schema or migration change. The CSV is unchanged.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `pages/` | `client/src/pages/TouristTaxPage.jsx` | T | One header row; dates-first « Séjour » cell; Majeurs / Mineurs / Nuits / Hébergement / Taxe; total row and below-`lg` list line follow |
| `constants/` | `client/src/constants/touristTaxReport.js` | T | New labels (`TAX_COLUMNS`); `PERSON_NIGHT_HINTS` keeps only the card/banner hint, `COLUMN_HINTS` carries the three header hints |
| tests | `client/src/pages/__tests__/TouristTaxPage.readable-columns.test.jsx` | C | Headers, dates-first cell, no nuitée column, Hébergement « — » on an added-guests row, total row |

Components consumed unchanged: `TouristTaxPropertyCard`, `TouristTaxDock`. No file added to the architecture map
beyond the two test files (tests are not mapped).

### 4.3 API contract

`GET /api/finance/tourist-tax-report` — each `stays[]` row gains `stayAmount: number | null`; each `byProperty[]`
entry gains `stayAmount: number` and `percentageBase: boolean`. Nothing removed. The engine quote gains `stayAccommodationPaid`.

## 5. Data model

None.

## 6. UI / UX

See the interactive summary (desktop and phone, gîte and lodge, before / after). Design tokens and ledger rule of
`DESIGN.md`: amounts and dates tabular, right-aligned in the table; dates never serif.

## 7. Test plan

- Server: `tourist-tax-composed-split-amounts.unit.test.js` (rules 5, 11: composed split on prices, tax on shares); `tourist-tax-list-stay-amount.unit.test.js` — 9 cases (rules 5-7: engine figure on our row, platform-remitted row, null on added-guests rows, shared-stay split, per-logement sum of our rows only, option left out, reversed platform tax left out, refunded night pro-rata, per-logement percentage columns).
- Client: `TouristTaxPage.readable-columns.test.jsx` — 8 cases (rules 1-10); existing `TouristTaxPage.*` tests
  updated for the removed group header and renamed headers.
- Manual: the page at 375, 900 and 1280 px, a gîte month and a lodge month, a stay with an added-guests row.

## 8. Out of scope

- The « Par nuit » register, the CSV columns, the card and the banner (apart from rule 10).
- Any change to how the tax or its base is computed.

## 9. Open questions

None open.

**Resolved (2026-12-14, operator, from the interactive summary):**
- Q1. Dates at the head of the « Séjour » cell, in bold, the name under them (recommended).
- Q2. « Hébergement » in **HT** (not the recommended TTC).
- Q3. Person-nights out of the table only; kept on the logement card and the banner (recommended).
- Q4. Lodge: « Hébergement HT » + « Nuit HT / occupant » + « Base taxée HT » (recommended).
