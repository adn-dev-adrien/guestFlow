# Settings (Paramètres : Société + Devis + Google Calendar)

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/settings-redesign` _(user-managed)_ |
| **Created** | 2026-05-24 |
| **Author** | Adrien |
| **Spec type** | Retro-spec + MVC refactor + UX humanization |

> **Reviewed 2026-11-26 (spec reorganization).** Rules 12–17 (service-account Google Calendar) retired in place: they described the mechanism replaced on 2026-07-18; Google Calendar lives in `specs/settings/google-calendar-oauth-rework.md`.

> **⚠️ Google Calendar parts superseded (2026-07-18).** The service-account mechanism, the
> 3-field Settings section, the `googleCalendar` group in `GET/PUT /api/settings` and rules
> 12–17 below were replaced by an OAuth connect flow with its own endpoints — see
> [[google-calendar-oauth-rework]] (`specs/settings/google-calendar-oauth-rework.md`), now the source
> of truth for everything Google Calendar. The sections below are kept as history.

---

## 1. Context

The "Paramètres" page (`client/src/pages/SettingsPage.js`, 596 LOC) holds three groups of settings: **Société** (company identity + bank + logo, used as PDF devis header/footer), **Devis** (default validity in days, footer text), and **Google Calendar** (sync credentials).

What's wrong today:
- Backend (`routes/settings.js`, 126 LOC) does everything inline: no validation, no MVC, private key returned in clear text.
- Page is a 596-LOC monolith with inline sticky bar (duplicated from `ReservationPage.js`), inline dirty-state + nav-guard logic, inline logo upload.
- **Labels are too technical** for a non-developer user: "Service Account Private Key", "Numéro de TVA intracommunautaire", "BIC". No helpers, no help links.
- No way to verify Google credentials without going to Réservations and clicking "Sync Google".

This is the first retro-spec of Bloc 1 and ratifies the shared component library: `PageActionBar`, `MaskedTextField`, `HelpedTextField`, `LogoUpload`, `useDirtyFormGuard` (the last two created in this spec).

## 2. Goal

A simpler, more human Paramètres page where the user can:

1. **Fill in their company identity** (logo + name + address + contacts + SIRET + TVA + bank) — every field with a plain-language label and, where it helps, a short helper text or an external help link.
2. **Tweak quote defaults** (validity, footer).
3. **Configure Google Calendar sync** — with the private key hidden by default, and a **"Tester la synchronisation"** button to verify in one click.

UX kept simple: **one page, three cards stacked, all fields editable inline**, with a sticky `PageActionBar` (Save + Cancel) at the top. No dialogs to navigate, no wizard, no tiles — just clearer language and better helpers.

## 3. Functional rules

### General
1. Single singleton row in `app_settings` (id=1).
2. Save sends the **dirty fields only**, grouped per section (`company`, `quote`, `googleCalendar`). Absent groups/fields → preserved server-side.
3. Save and Cancel in the sticky bar are disabled unless the form is dirty.
4. Navigation away with unsaved changes → confirm dialog "Quitter sans enregistrer ?". This guards both internal navigation (sidebar) and tab close/reload (`beforeunload`).
5. Save success → reload settings from server, dirty state cleared.
6. Save failure with `400 SETTINGS_INVALID` → field-level errors shown under each affected input, page stays dirty.

### Société (Informations sur votre activité)
7. All fields optional. The form can be entirely empty without blocking save.
8. Logo: image upload (PNG/JPEG, ≤2 MB). Stored as `server/uploads/company-logo.<ext>`; path persisted as `companyLogoPath`. Delete removes the file from disk and clears the path. Logo upload/delete commit immediately (independent of the Save button).
    *Corrected 2026-11-05 (audit R24-I1):* the rule promised WEBP, and GIF was accepted too, but the devis PDF prints
    PNG and JPEG only: one WEBP or GIF logo made every devis PDF answer 500. The upload now takes a PNG or a JPEG, judged
    on its name, its type and its first bytes, and the image must decode whole; else 400 « Logo en PNG ou JPEG
    uniquement. », and the stored logo is left as it was (the file is held in memory until judged). Any other upload
    failure answers « Fichier non enregistré. », never the library's or the disk's text. A new logo removes the
    `company-logo.*` files of the other extensions, so no former logo stays public. A logo already stored that the PDF
    cannot read (WEBP, GIF, truncated, garbled) leaves the devis without its logo and writes a `[devisPdf] logo` line to
    the server log; the PDF is still served. The picker offers PNG and JPEG and says so under the field. Tests:
    `tests/logo-upload-formats.unit.test.js`, `client/src/components/__tests__/SettingsCompanySection.logo-formats.test.jsx`.
    *Corrected 2026-11-05 (audit R24 verification N1, N3):* « decode whole » did not mean printable: a PNG whose alpha
    stream fails its zlib check decodes in the image library, yet PDFKit inflates it itself and threw outside any caller, so
    every devis PDF request hung. The PDF now reads only bytes the image library wrote: the upload stores the logo
    re-encoded by it (same format, orientation applied), and the PDF re-encodes a stored PNG or JPEG the same way before
    drawing it (older logos included); a stored WEBP or GIF still prints no logo. The stored name follows the format the
    bytes hold, not the file's name: a JPEG named `.png` is stored as `company-logo.jpg` (the name and the type still have
    to say PNG or JPEG).
    *Reading 2026-11-05 (audit R24 combined verification):* the PDF draws the logo at 100×60 pt, so the bytes it reads hold
    at most 1200 px a side (`printableLogo`, aspect kept, never enlarged): a 10000 px logo under 2 MB no longer costs
    seconds and gigabytes per devis. Tests: `logo-printable-size`.
9. **Server-side validation** when non-empty:
    - Email → basic email regex.
    - SIRET → exactly 14 digits (whitespace tolerated, stripped before validation).
    - TVA → `^[A-Z]{2}\d+$` (intracom format).
    - IBAN → mod-97 check after whitespace removal.
    - BIC → `^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$` (8 or 11 chars).

### Devis (Paramètres des devis)
10. `quoteValidityDays`: integer 1–365 (default 30), validated server-side.
11. `quoteFooterText`: free multiline text. No validation.

### Google Calendar (Synchronisation avec Google Agenda)
12. *(Retired 2026-11-26 — the service-account fields are gone, Google Calendar is an OAuth connection; see specs/settings/google-calendar-oauth-rework.md rule 1.)*
    > **Sans test** — retired rule
13. *(Retired 2026-11-26 — the private key no longer exists; see specs/settings/google-calendar-oauth-rework.md rule 6.)*
    > **Sans test** — retired rule
14. *(Retired 2026-11-26 — the `googleCalendar` group left `GET /api/settings`; see specs/settings/google-calendar-oauth-rework.md rule 25.)*
    > **Sans test** — retired rule
15. *(Retired 2026-11-26 — there is no private key to write; see specs/settings/google-calendar-oauth-rework.md rule 1.)*
    > **Sans test** — retired rule
16. *(Retired 2026-11-26 — `POST /api/google-calendar/test-connection` is now served by the plugin with OAuth; see specs/settings/google-calendar-oauth-rework.md rule 25.)*
    > **Sans test** — retired rule
17. *(Retired 2026-11-26 — the route was reworked with the OAuth flow; see specs/settings/google-calendar-oauth-rework.md rule 24.)*
    > **Sans test** — retired rule
18. **A replaced logo shows at once (audit R25-C4, 2026-11-06).** A new file of the same format is stored under the same path (`/uploads/company-logo.png`), so after each successful upload the preview of Paramètres → Établissement asks for that path with a `?v=<upload time>`, the same mark the tab icon gets; the saved `logoPath` stays the plain path, and the page Save is not lit by it. *Why:* the preview kept the former image until a reload (and a broken preview stayed broken), so the operator believed the upload had failed while the devis and the tab icon already used the new file. Test: `client/src/pages/settings/__tests__/EstablishmentSettingsPage.logo-replace.test.jsx`.

## 4. Architecture

> **Reminder — Fat backend, thin frontend.** All business logic, validation, masking, status derivation lives on the server.

### 4.1 Server side (`server/src/`)

#### Target state

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/domains/settings/routes/settings.js` | T | T | **Thin**: 4 routes wired to controllers. |
| ~~`server/src/routes/googleCalendar.js`~~ | T | T | Adds `POST /test-connection` (thin → controller). Existing routes untouched (Bloc 6). |
| `server/src/domains/settings/controllers/settingsController.js` | C | C | `getSettings`, `updateSettings`, `uploadLogo`, `deleteLogo`. |
| `server/src/plugins/google-calendar/controller.js` | C | C | Only `testConnection`. |
| `server/src/domains/settings/models/settingsModel.js` | C | C | `read()`, `upsert(payload)`, `updateLogoPath(path)`. Factory `(db) => {...}` for testability. |
| `server/src/domains/settings/utils/multerLogoUpload.js` | C | C | Multer config (2 MB, image MIME only). |
| `server/src/domains/settings/utils/settingsValidation.js` | C | C | Pure validators: `validateEmail`, `validateSiret`, `validateTvaIntracom`, `validateIban`, `validateBic`, `validatePrivateKey`, `validateQuoteValidityDays`. Return `null` (valid) or French message. |
| `server/src/domains/settings/utils/settingsResponse.js` | C | C | Pure helpers: `maskEmail`, `fingerprintPrivateKey`, `computeConfigured`, `computeStatusLabel`, `formatUpdatedAtLabel`, `shapeResponse`. |
| `server/src/plugins/google-calendar/client.js` | C | C | `getGoogleCalendarConfig` (reads from `settingsModel`), `getGoogleCalendarClient` (lazy `require('googleapis')`), `testConnection(config, { calendarApi? })` with French error mapping. |
| `server/src/database.js` | T | T | Keeps DDL + migrations + bootstrap. **Removes** `db.getAppSettings` / `db.upsertAppSettings`. |

### 4.2 Client side (`client/src/`)

#### Consumed (existing or already-created untracked components)

| Component | Used for |
|---|---|
| `PageActionBar` (new contract — see CLAUDE.md §7) | Sticky top bar with built-in Save + Cancel. |
| `MaskedTextField` | Private key field. |
| `HelpedTextField` | Fields with a help link (Google Calendar fields). |
| `ConfirmDialog` (existing) | Navigation-guard "Quitter sans enregistrer ?" prompt. |

> **Not used here** to keep the design simple: `StatusCard`, `SummaryItem`, `StatusBadge`. The Google Calendar section is plain card with inline status + fields + test button — no "status card" wrapper.

#### Created — new generic components (reusable)

| File | Purpose |
|---|---|
| `client/src/components/LogoUpload.jsx` | Image upload component with preview + Replace + Delete. Props: `{ value, onUpload, onDelete, maxSizeMb=2, accept='image/*', placeholder='Aucun logo', helperText? }`. Used by Settings; will also serve property photos later. |
| `client/src/hooks/useDirtyFormGuard.js` | Hook encapsulating: dirty detection (deep-equal draft vs saved), `beforeunload` listener, `popstate` listener, integration with the project's existing `window.__guestflowBeforeNavigate`, and a confirm-dialog state. Returns `{ isDirty, guardDialogOpen, openGuard, dismissGuard, confirmLeave }`. Used by Settings; reusable for any future form-heavy page. |

#### Specific — kept feature-local

| File | Purpose |
|---|---|
| ~~`client/src/pages/SettingsPage.jsx`~~ | Slimmed to ~150 LOC. Loads settings, holds the draft, renders the three section components in stack, wires `PageActionBar` Save/Cancel, integrates `useDirtyFormGuard`. |
| `client/src/components/SettingsCompanySection.jsx` | Card "Informations sur votre activité": `LogoUpload` + 6 identity fields + RIB sub-section (3 fields). Props: `{ values, errors, onChange, onUploadLogo, onDeleteLogo, disabled }`. ~150 LOC. |
| `client/src/components/SettingsQuoteSection.jsx` | Card "Paramètres des devis": 2 fields. ~50 LOC. |
| `client/src/plugins/google-calendar/SettingsGoogleCalendarSection.jsx` | Card "Synchronisation Google Agenda": status caption (server-provided `statusLabel`) + 2 `HelpedTextField` + 1 `MaskedTextField` + "Tester la synchronisation" button + inline result `Alert`. ~150 LOC. |

### 4.3 API contract

| Method | Endpoint | Body | Response |
|---|---|---|---|
| GET | `/api/settings` | — | `{ company: { name, address, email, phone, siret, tva, iban, bic, bankName, logoPath }, quote: { footerText, validityDays }, updatedAt, updatedAtLabel }` — the `googleCalendar` group was **removed 2026-07-18** ([[google-calendar-oauth-rework]]) |
| PUT | `/api/settings` | `{ company?: {...}, quote?: {...} }` (per-group; field omitted → preserved) — `googleCalendar?` **no longer accepted** (2026-07-18) | Same shape as GET on success. `400 { code: 'SETTINGS_INVALID', errors: { fieldName: frenchMessage } }` on validation failure. |
| POST | `/api/settings/logo` | multipart with `logo` file (≤ 2 MB, PNG or JPEG by name, MIME and first bytes; rule 8) | `{ company: { logoPath } }`; 400 `{ error }` refused, stored logo kept |
| DELETE | `/api/settings/logo` | — | `{ company: { logoPath: '' } }` |
| POST | `/api/google-calendar/test-connection` | — | Reworked to the OAuth path — see [[google-calendar-oauth-rework]] §4.3 |

Client + server move in the same session (no compat shim).

## 5. Data model

No schema change. The existing `app_settings` table (singleton, 15+ columns including `companyLogoPath` and `quoteValidityDays` added via in-place migrations) is fine as-is. The MVC refactor only reorganizes access.

## 6. UI / UX

### 6.1 Page structure

```
┌── PageActionBar ────────────────────────────────────────────────┐
│ Paramètres    Modifications non enregistrées       [💾] [✕]    │
└─────────────────────────────────────────────────────────────────┘

┌── Informations sur votre activité ──────────────────────────────┐
│ Logo de votre activité                                          │
│ [preview]  [Choisir un logo / Remplacer]  [Supprimer]           │
│ ↳ Ce logo apparaît sur vos devis et comme favicon. Max 2 Mo.    │
│                                                                 │
│ Raison sociale     [ ___________________________________ ]      │
│ ↳ Nom officiel de votre entreprise.                             │
│                                                                 │
│ Adresse            [ ___________________________________ ]      │
│                    [ ___________________________________ ]      │
│                                                                 │
│ Email professionnel [_____________]  Téléphone [____________]   │
│                                                                 │
│ SIRET              [______________]  TVA intracom [_________]   │
│ ↳ 14 chiffres.                       ↳ FRxx + 11 chiffres.      │
│   Identifiant unique d'entreprise.     Laissez vide si non      │
│                                        assujetti à la TVA.      │
│                                                                 │
│ ─── Vos coordonnées bancaires ──────────────────────────────    │
│                                                                 │
│ Nom de la banque   [______________]  BIC          [_________]   │
│                                       ↳ 8 ou 11 caractères.     │
│ IBAN               [ ___________________________________ ]      │
│ ↳ Ex: FR76 3000 6000 0112 3456 7890 189                         │
└─────────────────────────────────────────────────────────────────┘

┌── Paramètres des devis ─────────────────────────────────────────┐
│ Validité d'un devis (en jours) [30]                             │
│ ↳ Combien de temps un nouveau devis reste valable.              │
│                                                                 │
│ Texte affiché en bas de chaque devis                            │
│ [ _____________________________________________________ ]       │
│ [ _____________________________________________________ ]       │
│ ↳ Laissez vide pour utiliser le message par défaut.             │
└─────────────────────────────────────────────────────────────────┘

┌── Synchronisation Google Agenda ──── 🟢 Synchronisation active ─┐
│ Vos réservations seront automatiquement copiées dans votre      │
│ Google Agenda.                                                  │
│                                                                 │
│ Identifiant de votre Google Agenda                              │
│ [ mon.agenda@gmail.com __________________________ ]             │
│ ↳ Trouvez-le dans Google Agenda > Paramètres > Intégrer le      │
│   calendrier. [Voir l'aide Google ↗]                            │
│                                                                 │
│ Adresse du compte technique Google                              │
│ [ robot@projet.iam.gserviceaccount.com _______ ]                │
│ ↳ Adresse robot créée dans Google Cloud Console.                │
│   [Voir l'aide Google ↗]                                        │
│                                                                 │
│ Clé d'authentification                                          │
│ ┌─────────────────────────────────────────────┐                 │
│ │ •••••••••••••••• [ Modifier ]               │                 │
│ └─────────────────────────────────────────────┘                 │
│ ↳ Collez la valeur du champ `private_key` du fichier JSON       │
│   téléchargé. [Voir l'aide Google ↗]                            │
│                                                                 │
│ [ Tester la synchronisation ]                                   │
│ ┌─────────────────────────────────────────────┐                 │
│ │ ✓ Connexion réussie. Agenda "Nom" accessible.│                 │
│ └─────────────────────────────────────────────┘                 │
└─────────────────────────────────────────────────────────────────┘
```

- **Layout (reworked 2026-06-08):** the section cards live in a **CSS masonry** container —
  `columnCount: { xs: 1, lg: 2 }`, `columnGap: 3` — inside a centered wrapper
  `maxWidth: { xs: '100%', md: 920, lg: 1240 }`. Each section is wrapped in a
  `break-inside: avoid` box so a card never splits across columns; the cards' own `mb: 3`
  gives the vertical rhythm. Effect: a single readable column up to `md`, two balanced
  columns on `lg+` so the small sections (TVA, verrou réservations, blanchisserie) no
  longer waste the full width. The global alert + `PageActionBar` stay full-width above.
- All fields are **always editable inline** — no Modifier dialog except for the private key, which uses `MaskedTextField`'s toggle.
- The Google Calendar section header shows the status as a small chip on the right (`success` / `warning` / `error` / `neutral` color). No `StatusCard` wrapper — just a card with a chip next to the title.
- Field-level errors (from `400 SETTINGS_INVALID`) appear in red under the offending field.

### 6.2 Responsive

| Breakpoint | Cards | PageActionBar | Nav-guard dialog |
|---|---|---|---|
| `xs` (≤600px) | Padding `p: 2`. All field pairs (Email/Téléphone, SIRET/TVA, Banque/BIC) stack vertical full-width. Logo preview + buttons stack vertical. "Tester la synchronisation" full-width. | Title hidden, dirty caption visible; Save + Cancel always rendered. | `fullScreen={true}`. |
| `md` (~900px) | Padding `p: 3`. Field pairs side-by-side. Single column (masonry `columnCount: 1`). | Standard layout. | Standard `maxWidth="sm"`. |
| `lg` (≥1200px) | Container `maxWidth: 1240`; **two-column masonry** of section cards. | Same as md. | Same as md. |

### 6.3 Strings (FR) — humanized vocabulary

#### PageActionBar
- Title: `Paramètres`
- Dirty caption: `Modifications non enregistrées`
- Clean caption: `Réglages enregistrés le DD/MM/YYYY à HH:MM` (was « Dernière mise à jour : … » until 2026-11-11, which read as the software's update on Système, right above « Système et mises à jour »; every Paramètres page shares the bar, `SettingsFormPage`; test `SettingsFormPage.saved-caption.test.jsx`)
- Save tooltip: `Enregistrer`
- Cancel tooltip: `Annuler`

#### Section "Informations sur votre activité"
- Card title: `Informations sur votre activité`
- Subtitle: `Ces informations apparaissent sur vos devis (en-tête et pied de page).`
- Sub-label: `Logo de votre activité`
- Logo placeholder: `Aucun logo`
- Logo buttons: `Choisir un logo` / `Remplacer le logo`; delete tooltip: `Supprimer le logo`
- Logo helper: `Affiché sur les devis et dans l’onglet du navigateur. PNG ou JPEG, 2 Mo maximum.` (rule 8, 2026-11-05)
- Field: `Raison sociale` — helper `Nom officiel de votre entreprise.`
- Field: `Adresse` — helper `Vous pouvez utiliser des retours à la ligne.`
- Field: `Email professionnel`
- Field: `Téléphone`
- Field: `SIRET` — helper `14 chiffres. Identifiant unique de votre entreprise.`
- Field: `TVA intracommunautaire` — helper `Format FRxx + 11 chiffres. Laissez vide si vous n'êtes pas assujetti.`
- Divider: `Vos coordonnées bancaires`
- Field: `Nom de la banque`
- Field: `BIC` — helper `8 ou 11 caractères.`
- Field: `IBAN` — helper `Ex : FR76 3000 6000 0112 3456 7890 189`

#### Section "Paramètres des devis"
- Card title: `Paramètres des devis`
- Field: `Validité d'un devis (en jours)` — helper `Combien de temps un nouveau devis reste valable. 30 par défaut.`
- Field: `Texte affiché en bas de chaque devis` — helper `Laissez vide pour utiliser le message par défaut (bienveillant et commercial).`

#### Section "Synchronisation Google Agenda"
- Card title: `Synchronisation Google Agenda`
- Subtitle: `Vos réservations seront automatiquement copiées dans votre Google Agenda.`
- Status labels: `Synchronisation active` / `Configuration en cours` / `Synchronisation non configurée` / `Échec de la dernière synchro`
- Field: `Identifiant de votre Google Agenda` — helper `Trouvez-le dans Google Agenda > Paramètres > Intégrer le calendrier.`
- Field: `Adresse du compte technique Google` — helper `Adresse robot créée dans Google Cloud Console.`
- Field: `Clé d'authentification` — helper `Collez la valeur du champ "private_key" du fichier JSON téléchargé.`
- Help link label (next to each helper): `Voir l'aide Google ↗`
- MaskedTextField controls: `Modifier` / `Annuler la modification`
- Button: `Tester la synchronisation` / `Test en cours…`
- Test alerts:
  - `NOT_CONFIGURED` → `Configurez d'abord les identifiants avant de tester.`
  - `INVALID_CREDENTIALS` → `Email du compte technique invalide ou clé non reconnue.`
  - `FORBIDDEN` → `Le compte technique n'a pas la permission d'accéder à cet agenda. Partagez l'agenda avec lui depuis Google Agenda.`
  - `CALENDAR_NOT_FOUND` → `Agenda introuvable. Vérifiez l'identifiant.`
  - `UNKNOWN` → `Erreur Google : <message>`
  - Success: `Connexion réussie. Agenda « <name> » accessible.`

#### Validation errors (samples)
- Email: `Email invalide.`
- SIRET: `Le SIRET doit contenir 14 chiffres.`
- TVA: `Format TVA invalide (ex : FR12345678901).`
- IBAN: `IBAN invalide.`
- BIC: `BIC invalide (8 ou 11 caractères).`
- PEM: `Clé d'authentification invalide : marqueur de début ou de fin introuvable.`
- Validity: `Doit être un entier entre 1 et 365.`

#### Navigation guard
- Title: `Modifications non enregistrées`
- Body: `Vous avez des modifications non enregistrées. Quitter sans sauvegarder ?`
- Buttons: `Rester` / `Quitter sans enregistrer`

#### Status / load / save
- Save success: `Paramètres enregistrés.`
- Save failure (global, when no field-level errors): `Impossible d'enregistrer les paramètres.`
- Load failure: `Impossible de charger les paramètres.`

## 7. Test plan

### Server unit tests
- [ ] `tests/settings-validation.unit.test.js` — each validator (email, SIRET, TVA, IBAN mod-97, BIC, PEM, quoteValidityDays).
- [ ] `tests/settings-response.unit.test.js` — `maskEmail`, `fingerprintPrivateKey`, `computeConfigured`, `computeStatusLabel`, `formatUpdatedAtLabel`, `shapeResponse` (3 groups wrapping).
- [ ] `tests/settings-model.unit.test.js` — `read()` defaults, `upsert()` trims and refreshes `updatedAt`, `updateLogoPath()` updates only one column. Uses `:memory:` DB with the same DDL.
- [x] `client/src/pages/settings/__tests__/EstablishmentSettingsPage.logo-replace.test.jsx` (1) — rule 18: two uploads under the same path each change the preview's `src`, the page Save stays grey.
- [ ] `tests/google-calendar-test-connection.unit.test.js` — `testConnection` returns `NOT_CONFIGURED` when empty; ok on mocked success; maps 401 / 403 / 404 / 500; returns UNKNOWN (no crash) when `googleapis` not installed.

### Manual UI verification — desktop
- [ ] Page loads with the 3 cards; PageActionBar shows clean state, Save/Cancel disabled.
- [ ] Edit any field → Save/Cancel enabled, caption switches to "Modifications non enregistrées".
- [ ] Cancel → form reverts; Save → success, caption switches back to "Dernière mise à jour".
- [ ] Submit invalid SIRET / IBAN / email → red error under field, page stays dirty.
- [ ] Reopen page after save → private key shows masked + Modifier button.
- [ ] Click Modifier → editable field appears with "Annuler la modification".
- [ ] Save without touching key → key preserved.
- [ ] Modifier + leave empty + save → key cleared, status drops to "Synchronisation non configurée".
- [ ] Click "Tester la synchronisation" with valid creds → green Alert (or red with friendly French if Google rejects).
- [ ] Upload logo → preview updates; Delete → placeholder shows.
- [ ] Try to navigate away (sidebar) while dirty → confirm dialog; "Quitter" navigates, "Rester" stays.
- [ ] Reload tab while dirty → browser confirm appears (`beforeunload`).
- [ ] Regression: Réservations → "Sync Google" still works.

### Manual UI verification — mobile (`xs`)
- [ ] 3 cards stack with reduced padding; field pairs stack vertical full-width.
- [ ] PageActionBar compact; Save + Cancel always visible; tooltips appear on long-press.
- [ ] Logo: preview + buttons stack vertical.
- [ ] Tester la synchronisation full-width.
- [ ] Nav-guard dialog opens fullscreen.

### Manual UI verification — tablet (`md`)
- [ ] Field pairs side-by-side; dialog standard `maxWidth="sm"`.

## 8. Out of scope

- **Encryption at rest** of credentials (tracked as `[[settings-encryption]]`).
- **Authentication** on `/api/settings*`.
- **Full MVC refactor of `routes/googleCalendar.js`** (Bloc 6 spec).
- **README correction** about the (non-existent) encryption promise.
- **Removing the env-var fallback** for production.
- **Persisting test results** in DB.
- **PDF devis generation** logic itself.
- **IBAN display formatting** (group-of-4 cosmetic) — possible follow-up.

## 9. Open questions

- Q: Should the Save action send all groups or only dirty ones?
  - **A:** Only dirty fields, grouped per section. Absent groups → preserved.
- Q: Tooltip delay on `PageActionBar`?
  - **A:** 500ms (MUI default is ~100ms; the legacy bar used 1000ms). Compromise between discoverability and not getting in the way.
- Q: SIRET / TVA / IBAN: trim spaces before validation?
  - **A:** Yes — tolerant input, strict storage.
- Q: Reuse `useDirtyFormGuard` requirements — any existing global state we should integrate with beyond `window.__guestflowBeforeNavigate`?
  - **A:** No — same mechanism as today, just packaged in a hook.

---

## 10. Tech debt addressed

- MVC extraction (controllers + model + utils + middleware).
- Server-side validation for all critical fields (email, SIRET, TVA, IBAN, BIC, PEM, quote validity).
- Private key masking + fingerprint (no clear text leaving the server).
- Server computes `configured`, `statusLabel`, `serviceAccountEmailMasked`, `updatedAtLabel` (fat-backend rule).
- Inline sticky bar (596-LOC `SettingsPage.js`) replaced with shared `PageActionBar`.
- Inline dirty + nav-guard logic replaced with `useDirtyFormGuard` hook.
- Inline multer config moved to `middleware/multerLogoUpload.js`.
- Logo upload UI extracted to generic `LogoUpload` component.
- Response shape wrapped under 3 groups (`company`, `quote`, `googleCalendar`) for future extensibility.
- Test connection action + UI button — fixes the "no way to verify Google credentials" pain point.
- `googleapis` lazy-loaded inside `getGoogleCalendarClient` so a missing package doesn't crash boot.

## 11. Deferred (separate future specs)

- TD-D1: encrypt sensitive columns at rest (`[[settings-encryption]]`).
- TD-D2: app-wide authentication.
- TD-D3: README correction.
- TD-D4: full MVC refactor of `routes/googleCalendar.js` (Bloc 6).
- TD-D5: IBAN display formatting (group-of-4).
