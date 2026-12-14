# Gift voucher titles in the translation catalogue

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/gift-voucher-titles-english` |
| **Created** | 2026-12-04 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

On the English gift voucher page of the site (`/en/gift-voucher/`), the three vouchers on sale keep their
French names: « Bain nordique en journée », « Bain nordique sous les étoiles », « Bon cadeau ». Everything
around them is already English (« Sessions », « Stays », « Amount of your choice », the session details).

A campaign title is the operator's own text, typed in the back-office. Since 2026-09-25 the operator's
short labels are translated in **one CSV file** (Réglages → Système → Traductions,
`specs/site/translation-catalogue.md`), never in « (anglais) » fields of the screens. But the catalogue
only collects core tables (options, categories, resources): a plugin has no way to put its own labels
in it, so the campaign titles of the `gift-vouchers` plugin cannot be translated anywhere.

## 2. Goal

The English site shows the English name of each gift voucher, translated in the same CSV file as every
other label — by giving plugins a way to declare their own translatable labels to the catalogue.

## 3. Functional rules

### 3.A Plugins in the catalogue

1. **A plugin can declare translatable labels** with `ctx.translationSource({ kind, label, collect })`
   (SDK 2.58.0), the way it declares a push channel:
   - `kind` — a stable identifier starting with the plugin id (`gift-vouchers.campaign.title`);
   - `label` — the French « Type » column of the CSV (`Bon cadeau · nom`);
   - `collect()` — returns `[{ key, text }]`, synchronously, read from the plugin's own tables.
2. **The catalogue keys a plugin label by its plugin and its provenance**, never by its text:
   `<pluginId>:…` spelled by the plugin (`gift-vouchers:campaign:3:title`), so a renamed campaign keeps its
   translation and is flagged « à revérifier » (translation-catalogue rule 4). A source that yields a key
   outside its plugin's prefix is treated as a failing source (rule 4) at collection. A plugin whose id is
   a core prefix (`option`, `resource`, `category`) cannot declare a source at all.
3. **Every registered plugin is collected, live or not.** A deactivated plugin keeps its entries and their
   translations.
4. **A plugin that did not answer in full never costs a translation.** A plugin entry is removed only when
   its plugin is registered, did not fail to register, every one of its sources answered, and the entry is
   no longer yielded (its campaign was deleted). Otherwise — a source that throws (tables not installed
   yet), a failed registration or migration, a package missing or incompatible with this release (not
   registered at all), the boot pass that runs before plugins register — every existing entry of that
   plugin is kept with its translations, and the rest of the collection proceeds; a failing source is
   logged once, without the labels. (Review of 2026-12-04: the first version removed the entries of a
   failed or missing plugin. A plugin whose code is truly gone leaves inert rows, harmless in the file.)
5. **In the file, plugin rows come after the core rows**, grouped by kind, in the order the plugins
   registered; nothing else about the file changes (columns, encoding, import rules).

### 3.B Gift voucher titles

6. **The `gift-vouchers` plugin declares its campaign titles**: every campaign that is not a one-shot
   (`oneShot = 0`), whatever its state (draft, on sale, closed), with a non-empty title. Kind
   `gift-vouchers.campaign.title`, label `Bon cadeau · nom`.
7. **Every public answer of `/public/v1/gift-vouchers/**` asked in English names a campaign by its English
   title** when the catalogue has one, and by its French title otherwise (translation-catalogue rule 14:
   never an empty label, never a key). Concretely: `GET /offer` (each `campaigns[].title`), the
   amount line of a lodging voucher priced by `POST /offer/price` (its label is the campaign title), and
   the order status `GET /orders/:id` (`voucher.title`, the « Merci » screen). The content lines of an
   issued voucher (`contentLines`, frozen in French at the sale like the PDF) are not translated.
   A French answer is unchanged and does not read the catalogue.
8. **Only the title shown by the site is translated.** The voucher itself — its card back (preview and
   PDF), its e-mail, the back-office, the books — keeps the French title (see §8).

### 3.C Filling the translations

9. **No default is invented.** The three current titles start untranslated; after the release is
   installed, Claude imports them with the production Claude account (owner decision of 2026-12-04):
   « Bain nordique en journée » → « Nordic bath by day », « Bain nordique sous les étoiles » → « Nordic bath
   under the stars », « Bon cadeau » → « Gift voucher ». The operator can correct them in the CSV like any
   other row.

   > **Sans test** — a one-off data import done in production after the release is installed; nothing in the code to run.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/createContext.js` | T | `ctx.translationSource({ kind, label, collect })`: validates the kind prefix, records it on the plugin's record (rule 1–2). |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/registry.js` | T | Empty `translationSources: []` on each record. |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/version.js` | T | SDK 2.57.0 → **2.58.0**. |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/translationCollector.js` | T | `collectAll`: after the core sources, asks every registered plugin's sources (rule 3); refuses keys outside the plugin prefix (rule 2); `keep` protects every plugin entry whose plugin did not answer in full (rule 4). `pluginKinds()` for the CSV. |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/translationsController.js` | T | Refreshes with `collectAll`, passes `pluginKinds()` to the CSV. |
| `server/src/database.js` | — | T | The boot pass runs before plugins register: it keeps every non-core entry. |
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/translationsModel.js` | T | `collect(sources, { keep })`: never removes an entry for which `keep(entryKey)` is true (rule 4). |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/translationCsv.js` | T | `serialise(entries, languages, pluginKinds)` — « Type » column: core labels, then the plugin labels; plugin kinds sorted after the core kinds (rule 5). |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/translationResolver.js` | T | `forLang(lang)` gains `label(entryKey, french)`: the translation or the French, never empty (rule 7). |
| `server/src/plugins/gift-vouchers/` | `server/src/plugins/gift-vouchers/index.js` | T | Declares the campaign-title source (rule 6). |
| `server/src/plugins/gift-vouchers/` | `server/src/plugins/gift-vouchers/translationKeys.js` | C | `campaignTitleKey(id)`, `KIND`, `KIND_LABEL` — the one place that spells the key, shared by the source and the controller. |
| `server/src/plugins/gift-vouchers/models/` | `server/src/plugins/gift-vouchers/models/campaignsModel.js` | T | `titles()` — `id, title` of the non-one-shot campaigns, for the source. |
| `server/src/plugins/gift-vouchers/controllers/` | `server/src/plugins/gift-vouchers/controllers/publicOrdersController.js` | T | English answers: campaign titles through `names('en').label(...)` (rule 7). |
| `server/src/plugins/gift-vouchers/` | `server/src/plugins/gift-vouchers/manifest.json` | T | Version 1.16.0, `"sdk": "^2.58.0"`, French changelog line + « Demande le SDK 2.58.0 de GuestFlow. ». |

### 4.2 Client side (`client/src/`)

No change. The « Traductions » card of Réglages already counts every entry; the new rows appear in its
figures and in the file.

**Component reuse declaration:** none consumed, none created.

### 4.3 API contract

| Method | Endpoint | Change |
|---|---|---|
| GET | `/public/v1/gift-vouchers/offer?lang=en` | `campaigns[].title` English when translated. |
| POST | `/public/v1/gift-vouchers/offer/price` (`lang: 'en'`) | The `amount` line's `label` (a lodging campaign's title) English when translated. |
| GET | `/public/v1/gift-vouchers/orders/:id?lang=en` | The campaign title of the voucher, English when translated. |
| GET | `/api/translations/export` | New rows `gift-vouchers:campaign:<id>:title`, type « Bon cadeau · nom ». |

Additive only: no field added or removed; French answers byte-identical. The WordPress connector needs no
change (it already sends `lang` and displays `title`).

## 5. Data model

No schema change. New rows in the existing `translation_entries` (and `translation_values` once
imported). **Data impact:** none on existing rows; rule 4 guarantees that no existing translation is
removed by a failing plugin source.

## 6. UI / UX

- **Site, English page** (`/en/gift-voucher/`): the chooser, the « Your gift » switcher and the open
  campaign's heading show « Nordic bath by day », « Nordic bath under the stars », « Gift voucher » once
  translated. Same layout on every width; no visual change.
- **Site, French page**: unchanged.
- **Réglages → Traductions**: the downloaded file gains one row per campaign, type « Bon cadeau · nom ».
- No page of the back-office changes; no `PageActionBar` concerned.

## 7. Test plan

### Server unit tests
- [x] `tests/plugin-translation-sources.unit.test.js` (9 tests) — rules 1–5 and the resolver (rule 7): declaration and prefix refusal, core-prefix ids refused, keys,
      a deactivated or unregistered plugin keeps its entries, a failed registration and a throwing source keep entries and translations, plugin
      rows after the core rows in the CSV with their French type.
- [x] `plugins/gift-vouchers/tests/gift-voucher-titles-translated.unit.test.js` (5 tests) — rules 6–8: one-shot campaigns excluded,
      renamed campaign flagged « à revérifier », `/offer?lang=en` English title when translated and French
      otherwise, French answer unchanged, the amount line of `/offer/price`, the order status, the PDF/mail title stays French.
- [x] SDK pin updated for 2.58.0 (`sdk-mail-record`) and the plugin range (`gift-voucher-plugin`).

### Manual verification
- [ ] Local: import a CSV with the three English titles; `/en/` gift voucher page of a local WordPress or
      `curl /public/v1/gift-vouchers/offer?lang=en` shows them; French page unchanged.
- [ ] After installation in production: import the three titles (rule 9), then check `/en/gift-voucher/`
      on desktop and on a phone.

## 8. Out of scope

- The card back, the voucher PDF and its e-mail in English (owner decision of 2026-12-04: a separate spec
  if wanted).
- Other plugin labels (guest-app, hourly-resources…): the mechanism allows them, none is declared here.
- Any « (anglais) » field in a screen — forbidden by translation-catalogue rule 19.

## 9. Open questions

- Q: Which part to translate now? — **A (2026-12-04, Adrien):** the names only.
- Q: Who fills the three translations? — **A (2026-12-04, Adrien):** Claude, after installation (rule 9).
