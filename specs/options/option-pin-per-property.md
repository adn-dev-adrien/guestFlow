# « Toujours visible » chosen per property

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/option-pin-per-property` |
| **Created** | 2026-12-28 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Amends [option-categories.md](option-categories.md) rule 9bis (the pin moves from the option to the option × property pair) and [options-resources-ux.md](options-resources-ux.md) rule 14 (the « Logements et prix » table gains a column).

---

## 1. Context

« Petit déjeuner » is one catalogue option (`Restauration`), offered on La Granja and L'Estiva, with `options.alwaysVisible = 1`. The flag is global: on the site's booking drawer, the breakfast line stays outside the folded « Restauration » section on **both** properties. The operator wants it unfolded on L'Estiva only; on La Granja it must fold like the other options of its category.

The option's other per-property settings (offered, price, included, given) already live in the « Logements et prix » table of the option editor. The pin is the only one still set for every property at once.

## 2. Goal

The operator decides, property by property, whether an option of a category stays visible when its category is folded.

## 3. Functional rules

1. **The pin belongs to the option × property pair.** `property_options.alwaysVisible` (0/1) replaces `options.alwaysVisible` as the source of rule 9bis of [option-categories.md](option-categories.md). An option is pinned on a property when that property's link carries the flag.
2. **Where it is set.** The « Logements et prix » table of the option editor gains a « Toujours visible » column, a switch per property, shown only when the option has a category (an ungrouped option is never folded: the column would do nothing). The switch is disabled on a property where the option is not proposed; turning « Proposée » off clears it.
3. The « Toujours visible » checkbox under the category field disappears.
4. **Where it applies.** The site's booking drawer (rules 15-16 of [option-categories.md](option-categories.md)) and the reservation fiche being created or a stored quote (rules 9-9bis) pin the option on the properties that carry the flag only. A composed stay applies, per property card, that property's flag.
5. **Outside a property** (the nordic bath's add-ons, gift voucher campaigns) nothing is pinned: no option there carries the flag today, and these screens have no property to read it from.
6. **Migration.** A boot migration copies `options.alwaysVisible = 1` onto every existing `property_options` link of that option, so nothing changes at install: « Petit déjeuner » stays pinned on both properties until the operator turns off La Granja's switch. `options.alwaysVisible` is then no longer read or written; the column is dropped at the release after.

**Edge cases:**
- An option gets a category after being proposed → the column appears, every switch off.
- An option loses its category → the column disappears; the stored flags stay, inert (rule 9bis only acts inside a category).
- The property's option list rewritten as a whole (`PUT /api/properties/:id/options`) → the options still linked keep their pin.
- `pinnedPropertyIds` not an array of positive ids → 422 on the field.
- A fresh install has no pinned option: the old breakfast seed (`runBreakfastCategoryMigration`) still writes `options.alwaysVisible`, which is no longer read; the operator pins per property.
- A property newly proposed → its switch starts off.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| schema | `server/src/schema.sql` | T | `property_options` gains `alwaysVisible INTEGER NOT NULL DEFAULT 0` |
| migrations | `server/src/migrations/optionPinPerPropertyMigration.js` | C | Idempotent: add the column, copy `options.alwaysVisible = 1` onto the option's links (rule 6) |
| migrations | `server/src/migrations/steps/sinceInstalledRelease.js` | T | Runs the migration |
| `models/` | `server/src/domains/catalogue/models/optionsModel.js` | T | `pinnedPropertyIds` on each option of the catalogue payload; `create` / `update` take `pinnedPropertyIds` (kept only among the proposed properties); `listForProperty` reads the link's flag as `alwaysVisible`; `persistAlwaysVisible` removed |
| `models/` | `server/src/domains/catalogue/models/readViews.js` | T | `read_property_options` exposes `alwaysVisible`; `read_options` stops exposing it |
| `utils/` | `server/src/domains/catalogue/utils/optionGrouping.js` | T | `isPinnedOption` keeps reading `alwaysVisible`, which is now the flag of the option's property link (set by `listForProperty`); the admin payload loses it |
| `utils/` | `server/src/domains/catalogue/utils/publicCatalogProjection.js` | T | `alwaysVisible` of the public option = the property's flag (fed by `listForProperty`) |
| `utils/` | `server/src/domains/payments/utils/addOnPricing.js` | T | `placeOf` returns `alwaysVisible: false` (rule 5) |
| `models/` | `server/src/domains/reservations/models/pricingInputModel.js` | T | The stay-wide group's options carry `alwaysVisible: 0` (outside a property, rule 5) |

The architecture map (`docs/architecture/model.mjs`) is updated for the new migration file.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `pages/` | `client/src/pages/options/OptionPropertyTable.jsx` | T | « Toujours visible » column (rule 2), cleared with « Proposée » |
| `pages/` | `client/src/pages/options/CategoryField.jsx` | T | Checkbox removed (rule 3) |
| `pages/` | `client/src/pages/options/optionForm.js` | T | `pinnedPropertyIds` replaces `alwaysVisible` in the form and the payload |
| `components/` | `client/src/components/reservation/ExtrasSection.jsx` | - | Unchanged: each property's catalogue (`listForProperty`) already carries that property's `alwaysVisible`, so a composed card pins per property without client derivation |

### 4.3 WordPress plugin

None: the drawer already reads `alwaysVisible` on each public option; the server now fills it per property.

### 4.4 API contract

- `GET /api/options` (admin): each option gains `pinnedPropertyIds: number[]`, loses `alwaysVisible`.
- `POST` / `PUT /api/options[/:id]`: take `pinnedPropertyIds`; ids outside `propertyIds` are dropped.
- Public options of a property: `alwaysVisible` unchanged in shape, now the property's flag.

## 5. Data model

```sql
ALTER TABLE property_options ADD COLUMN alwaysVisible INTEGER NOT NULL DEFAULT 0;
UPDATE property_options SET alwaysVisible = 1
 WHERE optionId IN (SELECT id FROM options WHERE alwaysVisible = 1);
```

Data impact: none visible at install (rule 6). Production today: one option pinned (« Petit déjeuner », id 6) on two links.

## 6. UI / UX

Interactive summary: [docs/specs/option-pin-per-property.html](../../docs/specs/option-pin-per-property.html).

- **Option editor — « Logements et prix »**: desktop, a 70 px « Toujours visible » column after « Offert », header on two lines if needed; switch disabled (greyed) where « Proposée » is off. Mobile (`xs`): one more label / switch line in each property block, « Toujours visible ».
- The column is drawn only when a category is set.
- Site and fiche: no new element; the line is folded or pinned according to the property.

## 7. Test plan

### Server unit tests
- `server/src/tests/optionPinPerProperty.unit.test.js`: migration copies the flag onto every link and is idempotent; `update` keeps only proposed ids; `listForProperty` returns `alwaysVisible` true on the pinned property, false on the other; `isPinnedOption` per property; a property's option list rewritten keeps its pins; a malformed `pinnedPropertyIds` is refused on the field (8 tests).

### Client tests
- `client/src/pages/options/__tests__/OptionPropertyTable.pin.test.jsx`: column hidden without category; switch disabled when not proposed; « Proposée » off clears the pin.
- `client/src/components/reservation/__tests__/ExtrasSection.pin-per-property.test.jsx`: the same option pinned in one property's catalogue is above the fold, folded in the other's.

### Manual UI verification
- Editor at ≤600, ~900, ≥1200: turn off La Granja, save, reopen.
- Site drawer on La Granja: « Restauration » folded with the breakfast inside; on L'Estiva: breakfast shown above the fold.

## 8. Out of scope

- Pinning in the bath and gift-voucher screens (rule 5).
- Any other per-property display setting.

## 9. Open questions

None open.

**Resolved**
- 2026-12-28 — The per-property pin applies to the site AND the reservation fiche (rule 4).
- 2026-12-28 — It is set in a column of the « Logements et prix » table, not under the category field (rule 2).
