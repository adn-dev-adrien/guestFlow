# Tariff recipe — cleaning fee charged by a platform

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-tariff-recipes`: rules 1-7, 11-15 |
| **Branch** | `feature/recipe-platform-cleaning-fee` |
| **Created** | 2026-10-26 |
| **Author** | Adrien |
| **Related PR** | [#788](https://github.com/adn-dev-adrien/guestFlow/pull/788) |

> **Reviewed 2026-11-26 (spec reorganization).** Recipe file path and shipped recipe versions in §4.1 updated (gite-2027 is at 3.7.0).

---

## 1. Context

Since Airbnb's checkout-chores policy (bookings made from 2026-11-20, see
[airbnb-no-checkout-chores.md](../platforms/airbnb-no-checkout-chores.md)), an Airbnb guest can no longer be asked to
wash the dishes, strip the beds or take the trash out. The work moves to the host, and on 2026-10-26 its
cost was put into the **Airbnb cleaning fee**, set by hand in the Airbnb console:

| Listing | Ménage (net) | Extra chores | Net to recover | Airbnb fee (15.5 %) | Cleaning fee set |
|---|---|---|---|---|---|
| Gîte | 80 € (not in the nightly price) | 55 min × 25 €/h = 22.92 € | 102.92 € | ÷ 0.845 | **122 €** |
| L'Estiva | — (already in the nightly price) | 25 min × 25 €/h = 10.42 € | 10.42 € | ÷ 0.845 | **13 €** |

A first figure of 108 € for the Gîte forgot that Airbnb's commission is also taken on the cleaning fee;
it netted 91.26 € for a 102.92 € cost. That is exactly the slip a recipe exists to prevent.

Today a tariff recipe (`server/src/plugins/tariff-recipes/recipes/*.json`, [tariff-recipes/spec.md](tariff-recipes.md))
knows nothing about cleaning fees. The « Prix plateformes » grid (`PlatformPriceCard`) shows, per
channel, the nightly price and the extra-guest price to configure — not the cleaning fee. At the next
tariff update, nothing reminds the operator that Airbnb carries one, nor how much it must be.

## 2. Goal

The recipe declares what a ménage costs and which channels bill it as a separate cleaning fee; the
« Prix plateformes » grid shows, per channel, the cleaning fee to configure, commission included.

## 3. Functional rules

### 3.3 Grid
8. `GET /api/properties/:id/platform-prices` serves, per platform, `cleaningFee`: the whole-euro
   gross `grossFromNet(net, commissionPercent)` (rounded up, the same function as the nightly prices),
   and `cleaningFeeDetail`: `{ cleaningNet, choresNet, net }`. `null` for a channel without an entry.
9. The commission is the platform's current one, read at request time: changing Airbnb's commission in
   Paramètres → Plateformes moves the displayed fee without re-applying the recipe.
10. The grid shows a « Ménage / séjour » column only when at least one channel has a fee. A channel
    without one shows « — ».

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/propertiesModel.js` | T | `setPlatformCleaningFees`; `platformPrices` serves `cleaningFee` + detail (rules 8–9). |
| `server/src/database.js` | `server/src/database.js` | T | Idempotent `properties.platformCleaningFees TEXT DEFAULT '[]'`. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/` | `client/src/components/PlatformPriceCard.jsx` | T | « Ménage / séjour » column with the detail in a tooltip (rule 10). |
| `client/src/components/__tests__/` | `client/src/components/__tests__/PlatformPriceCard.cleaning-fee.test.jsx` | C | Column shown / hidden, « — » cell. |

### 4.3 API contract

| Method | Endpoint | Response change |
|---|---|---|
| GET | `/api/properties/:id/platform-prices` | Each `platforms[]` item gains `cleaningFee: number \| null` and `cleaningFeeDetail: { cleaningNet, choresNet, net } \| null`. Additive. |
| GET | recipe preview (unchanged route) | Gains `cleaningFees` and `cleaningFeeChanges` (rule 11). |

### 4.4 Skills and docs

| File | Change |
|---|---|
| `.claude/skills/tariff-recipe/SKILL.md` | Documents the `cleaning` block next to `welcomePack`. |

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
