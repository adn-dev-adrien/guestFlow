# Field titles and notes — one behaviour, set once

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `fix/field-labels-and-notes` |
| **Created** | 2026-11-30 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary to validate** | [`docs/specs/2026-11-30-field-labels-and-notes.html`](../../docs/specs/2026-11-30-field-labels-and-notes.html) — open in Safari |

---

## 1. Context

Two display defects, both reported on Safari for Mac (2026-11-30):

1. **Notch out of step with the title.** On an empty outlined field (e.g. « Catégorie » in the option
   editor), the border shows the title's gap while the title sits inside the box; once focused, the title
   rises but the border runs through it. The state logic is right — Chromium and Playwright WebKit both
   render `data-shrink` and the legend width in step. MUI opens/closes the notch by a 50–100 ms
   `max-width` transition on the `<legend>` of the `<fieldset>`, and Safari does not repaint the fieldset
   border when that transition ends: the border keeps the previous state.
2. **Note clipped under a field.** « Départ posé à N nuits… »
   (`client/src/components/reservation/StaySection.jsx`, `departure-note`) is placed under the dates grid
   and pulled up with `mt: '-8px !important'`. Safari's native date input is taller than Chromium's, so
   the note slides under the field's border. About ten notes in the app are placed the same way
   (`SettingsSmtpSection`, `HourlyPriceGrids`, `FinanceSection` lock reasons, `PropertyPaymentTab`,
   `PricingSummary`, `TouristTaxPage`, `DataChecksPanel`, `OnboardingPage`, `EmailSettingsPage`,
   `AccountingPage`, `PlatformAccountsLink`, `FinancePage`).

Underlying cause of both: no single owner. 47 fields force `shrink: true` locally, the others float; every
page spaces its notes by hand.

## 2. Goal

Every field title and every note under a field displays cleanly on every browser — the title keeps its
sliding animation — without any page having to do anything, and a new page cannot reintroduce either defect.

## 3. Functional rules

1. **The notch snaps, the title still slides.** Theme override on `MuiOutlinedInput` (`notchedOutline`):
   the `<legend>` gets `transition: none`, in both the closed and the notched state. The floating title
   keeps MUI's 200 ms `transform` animation. Safari then repaints the border on every state change
   (verified by the operator in Safari on the summary page, 2026-11-30). One rule for the whole app, in
   `client/src/theme.js` — no field sets it locally.
2. **Date and time fields own their raised title.** A native date/time input always shows its own
   placeholder (`jj/mm/aaaa`, `--:--`), so its title must stay up:
   - `DateField` (existing) forces `slotProps.inputLabel.shrink = true` itself;
   - new `TimeField` (`type="time"`, or `datetime-local` via the `dateTime` prop) does the same;
   - every `TextField` with `type="date"` becomes a `DateField`, every `type="time"` / `"datetime-local"`
     becomes a `TimeField`, and their call sites drop their local `shrink: true`.
3. **Other fields float.** A local `shrink: true` remains only where the field shows a `placeholder`
   (MUI hides it while the title is inside the box) or another documented reason, with a one-line comment.
4. **No field contradicts the theme**: no `shrink: false`, no `notched={false}`.
5. **A note about one field is that field's `helperText`.** The departure note
   (« Départ posé à N nuits… ») is the `helperText` of « Date de départ ».
6. **A note about a group of fields or a switch is a `FieldNote`.** Generic component: helper-text
   typography (`caption`, `text.secondary`), fixed 4 px gap above, 14 px inline inset like a helper under
   fields — none under a switch or a checkbox (`flush`), so it starts at the control's edge —, `id`
   passthrough for `aria-describedby`. Never a negative margin.
7. **No negative top margin in the client** (`mt`, `my`, `marginTop`, `marginBlock(Start)`, a `margin`
   string starting negative — plain or responsive), except a named allow-list giving, per file, the exact
   number of cases and their reason: a new case in an allow-listed file still fails. A negative `mt` on a
   direct child of a `Stack` with `spacing` is dead style (the Stack's margin rule outranks the child's
   `sx`) and is removed, not allow-listed.
8. **Guard test** (source scan, client): fails on rule 4, on rule 7 outside the allow-list, on a
   `type="date|time|datetime-local"` outside `DateField` / `TimeField`, and on a `transition` set on the
   notch legend anywhere but the theme.

**Edge cases:**
- `Select` with an empty value → floats like any field (rule 1 covers it).
- `Autocomplete` / `ClientPickerField` → built on `TextField`, follow rule 1.
- Field with `startAdornment` → unchanged (MUI already raises the title).
- `prefers-reduced-motion` → the title movement follows MUI; the notch has no animation at all.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

None — display only.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `theme` | `client/src/theme.js` | T | `MuiOutlinedInput.styleOverrides.notchedOutline`: legend `transition: none` (rule 1) |
| `client/src/components/` | `client/src/components/DateField.jsx` | T | Forces the raised title (rule 2) |
| `client/src/components/` | `client/src/components/TimeField.jsx` | C | Native time / datetime-local field with raised title (rule 2) — generic: 8 call sites |
| `client/src/components/` | `client/src/components/FieldNote.jsx` | C | Note under a group of fields or a switch (rule 6) — generic: ~10 call sites |
| `client/src/components/reservation/` | `client/src/components/reservation/StaySection.jsx` | T | Departure note becomes the departure field's `helperText` (rule 5) |
| `client/src/components/`, `client/src/pages/`, `client/src/plugins/` | ~10 files listed in §1 | T | Negative-margin notes → `helperText` or `FieldNote` (rules 5–7) |
| `client/src/components/`, `client/src/pages/`, `client/src/plugins/` | 37 date/time sites | T | `TextField type=date/time` → `DateField` / `TimeField`; local `shrink: true` dropped (rule 2) |
| `client/src/__tests__/` | `client/src/__tests__/field-labels-and-notes.guard.test.js` | C | Source scan — rule 8 |
| `client/src/components/__tests__/` | `client/src/components/__tests__/FieldNote.test.jsx`, `client/src/components/__tests__/TimeField.test.jsx`, `client/src/components/__tests__/DateField.shrink.test.jsx` | C | Text + `id` forwarding; raised title |

### 4.3 API contract

None.

---

## 5. Data model

None.

## 6. UI / UX

See the summary page (column A). Same look as today; the border's gap opens at once while the title slides.
Desktop and mobile identical; notes wrap under their field on xs.

Visible side effect: « Numéro de réservation » (empty on a new stay) loses its local `shrink: true` (no
placeholder, rule 3) — its title now rests inside the empty box and slides up on focus, like every field.

Docs: `DESIGN.md` « Fields » and `specs/design-system/ds-components.md` gain rules 1, 2, 5, 6, 7.

## 7. Test plan

- **Client unit (done, 19 new tests):** `StaySection.departure-note-under-field.test.jsx` (2, rule 5), `FieldNote.test.jsx` (4), `TimeField.test.jsx` (3), `DateField.shrink.test.jsx` (3),
  guard `field-labels-and-notes.guard.test.js` (7: rules 1, 2, 3, 4, 7 + allow-list not stale + pattern self-check).
  Client suite: 5233 → 5252 tests, all green. `TimeField` / `FieldNote` are exported by the plugin SDK (plugins import
  through `../sdk`).
- **Existing suites:** Vitest client suite + E2E (`DateField` blurs on a calendar pick: sites that become
  a `DateField` are checked for it).
- **Manual, Safari for Mac (the only engine that shows defect 1):** option editor « Catégorie » empty →
  focus → type → clear → blur; reservation/devis with a min-stay departure note; one dialog form;
  at ≤600, ~900, ≥1200. Playwright WebKit does not reproduce defect 1, so this check is the operator's.

## 8. Out of scope

- Field look (colours, radius, sizes) and helper texts that already render well.
- Negative margins unrelated to a field (page action bar, checkbox alignment) — allow-listed.

## 9. Open questions

Resolved 2026-11-30 (summary page + dialog):
1. Title behaviour → **A**: floating title kept with its animation, the notch snaps (Safari check passed).
2. Departure note → under « Date de départ » (`helperText`).
3. Scope → every note under a field + guard test.
4. The 47 local `shrink: true` → owned by `DateField` / new `TimeField` (37 sites); the ~10 with a
   placeholder keep theirs, commented.
