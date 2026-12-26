# Settings — fewer fields, one word per notion

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/settings-fewer-fields` |
| **Created** | 2026-12-19 |
| **Author** | Adrien |
| **Related PR** | — |
| **Summary for review** | [`docs/specs/2026-12-19-settings-fewer-fields.html`](../../docs/specs/2026-12-19-settings-fewer-fields.html) |
| **Builds on** | [`settings-rationalization.md`](settings-rationalization.md), [`../plugins/plugins-list-detail.md`](../plugins/plugins-list-detail.md) (rules 6 and 16 land on the plugin pages it creates) |

---

## 1. Context

The ergonomics study of 2026-12-18 (`docs/rapports/2026-12-18-etude-ergonomie.html`) counted about 275 fields
typed by the operator. The owner kept thirteen simplifications (2026-12-19), then asked for a second pass on
what is duplicated, recoverable from another value, or deducible. That pass found twenty more candidates; nine
are kept here, three were put to the owner and accepted (rules 22–24), eight are left out (§8).

Checked on a copy of production of 2026-12-19: the intra-community VAT number stored equals the one computed from
the SIRET; nine of the twelve cleaning and linen values of the four properties are already empty and read from
the options; the account holder typed differs from the company name, so that field stays.

## 2. Goal

The operator types each fact once, in the place where it is expected, under one word. Nothing that the
application can work out is asked.

## 3. Functional rules

### Kept by the owner on 2026-12-19

1. **Company phone.** Asked once in the start assistant (step « Entreprise »); the step « Emails » shows it and no
   longer asks it.
2. **Sender name.** One label, « Nom d'expéditeur », in the assistant and in the e-mail settings.
   > **Sans test** — wording only: one label, no behaviour.
3. **Web addresses.** _Abandoned on 2026-12-20 (owner's choice)._ The three addresses live in three stores written by
   three saves, and the gift-voucher links would need an override model with its own migration: the gain is small for
   the risk. The pages keep their own address field.
   > **Sans test** — abandoned, nothing was built.
4. **Booking horizon.** The general horizon in months is asked only while the website-booking plugin is active.
   _Amended 2026-12-20 (owner's choice):_ the hourly resources and Google Vacation Rentals keep their own horizon;
   making them follow the general one would change what is bookable and what Google receives.
5. **Bank account of online payment.** _Abandoned on 2026-12-20 (owner's choice)._ The account of the payment links is
   not a setting but the Qonto connection itself; writing it from the reconciliation field would reconnect Qonto.
   > **Sans test** — abandoned, nothing was built.
6. **Fields of the guest application.** The cards « Venir au domaine » and « Contacts des clients » leave
   Établissement for the page of the plugin « Application clients ». Adapted 2026-12-19: only the fields that this plugin
   alone reads move — « Nom dans la navigation » (read through `settings.destination()` by the plugin only) and the
   contacts list. « Position GPS » (calendar invitations, outside e-mails) and « Identifiant Google » (the review link of
   rule 15) stay in Établissement, in a card « Position sur la carte »; the plugin's card points to it. Stored values do not
   move; the plugin's card saves them through the core settings (`PUT /api/settings`, `company.arrivalName`,
   `company.guestContacts`).
7. **Platform fields that can be prefilled.** « Sans corvées » and « Adresse e-mail relais » are prefilled from the
   platform chosen (Airbnb, Booking) when a platform is added; they stay editable.
8. **Tourist tax wording.** « Reversée par la plateforme », « Encaissée par la plateforme, reversée par vous »,
   « Encaissée à l'arrivée ».
   > **Sans test** — wording only: the captions of an existing choice.
9. **Deposit.** No field removed. Under each deposit setting (general, property, platform, privatization) one line
   says which one applies, computed by the server. Adapted 2026-12-19: each setting carries the line of both states of its
   switch, `{ on, off }` (`server/src/domains/settings/utils/depositRule.js`), so the screen shows the line of the switch as it
   stands in the form; the general switch outranks the property's and the platform's, read with the predicate the schedule
   engine itself uses (`isDepositFlagOff`, extracted from `pricing/schedule.js`). Done for the general setting
   (`derived.depositRule.general`), the property (`depositRule` of `GET /api/properties/limits`, the same for every property) and the
   platforms (`depositRule` per row of `GET /api/platforms/settings`). **Left: the privatization** — its percentage lives in the
   plugin's own settings, served by the generic plugin settings route, which carries no derived value.
   _Amended 2026-12-20:_ the line exists for the general, property and platform settings; the privatization percentage
   has none (its plugin settings route carries no derived value).
10. **« E-mail »** is the only spelling in the interface.
    > **Sans test** — wording only: a spelling.
11. **Credentials.** « Identifiant » and « Clé secrète » everywhere; « prestataire » for « provider ».
    > **Sans test** — wording only: labels.
12. **Fixed fee of the reconciliation** is typed in euros. The stored value stays in cents.

(The thirteenth, the day-note button of the calendar, shipped with `planning-two-views`.)

### Second pass

13. **Intra-community VAT number.** Empty, it is computed from the SIRET (`FR` + key + SIREN, key =
    (12 + 3 × (SIREN mod 97)) mod 97) and shown as such under the SIRET; the field stays for a number that
    differs (foreign company). The quote prints the stored number, otherwise the computed one — except while the
    VAT regime in force is « not subject »: such a company has no number to print, so an empty field stays empty
    (adapted 2026-12-19, so no quote of an existing franchise company starts printing a number).
14. **Bank name.** The field is used as the account holder on the quote and in the e-mails: its label becomes
    « Titulaire du compte », empty meaning the company name.
15. **Google review link.** Empty, it is built from the Google identifier of « Venir au domaine »
    (`https://search.google.com/local/writereview?placeid=<id>`); the field stays for another link.
16. **Wi-Fi.** The switch « Wifi dans le logement » is removed: a property has Wi-Fi when its network name is filled.
    A property whose switch was off said it has none: the boot migration clears its network name and password, so
    no e-mail starts announcing a network (changelog, « Migration »).
17. **Article of the property name.** The select « Article du nom » is shown only when the server cannot tell the
    article from the name: `GET /api/properties/article-labels?name=` answers `certain` beside the labels.
18. **VAT of sales outside a stay.** The setting of the hourly-resources plugin is removed; the rate is the
    « Taux client extérieur » of the resource's class, which already wins. The boot migration refuses to drop the
    setting while a resource sold outside a stay has no class rate, and says which. Adapted 2026-12-19: it also keeps
    the setting when its value differs from the 20 % the sales fall back on and no class rate is typed, whether or not a
    resource is sold outside yet (dropping it would change the rate of the next sale); the sales keep reading the kept
    value, and the next start drops it once the class rate is typed.
19. **VAT of a lodging gift voucher.** A new campaign starts with the stay VAT rate in force (0 without VAT) instead
    of a fixed 10 %: the editor is prefilled from `GET /api/gift-vouchers/campaigns/defaults`, and a campaign created through the
    API without a rate takes that rate (`validateCampaign`, `stayVatRate`; before, it was refused). A rate sent is kept, a blank one is
    refused, a stored campaign is never filled in. The first campaign a new install is seeded with keeps the plugin's default draft
    (10 %), which the operator sets before putting it on sale. Existing campaigns do not change.
20. **Name of the guest application.** Defaults to the company name, then « Mon séjour » when that is empty too
    (`appNameOf` in `server/src/plugins/guest-app/settings.js`, one function for the app and the Studio preview); the fixed default
    « Domaine Solio » is gone.
    The address of the map has no default; the boot migration writes the address an install was using (the former
    default) when it never typed one, so no installed map goes dark (adapted 2026-12-19).
21. **Google Vacation Rentals.** The hour of the full resend is no longer a setting (04:00). _Amended 2026-12-20
    (owner's choice):_ « Séjour le plus long » stays a typed setting; reading it from the tariff rules would move its
    default and change the feed.

### Chosen by the owner on 2026-12-19

22. **Cleaning and linen per property.** The three lists « Ménage de fin de séjour », « Linge de toilette » and
    « Linge de lit » are removed from the property sheet and from the start assistant. What is included is what the
    property's options say (« Inclus par défaut » / « Offert »). Adapted 2026-12-20 (the first version carried the stored
    answers onto the options and dropped the columns; offering an option changes money — the departure SAS stops billing the
    cleaning, a priced default becomes free, the planning linen alert disappears — so it is withdrawn): **the boot migration never
    writes an option.** The columns `properties.cleaningIncluded`, `towelsProvided` and `bedLinenProvided` stay in the schema, the
    read views and the readers (a non-NULL answer wins, NULL reads the options, as before); nothing writes them any more. At each
    boot the migration sets an answer to NULL when it says what the options say (same rule as the readers), and leaves an answer
    that differs in force, naming in the log the property, the flag, what it says and what the options say. A later release drops
    the columns once every answer is NULL. The pending facts `cleaning`, `towels` and `linen` keep their effect on a property that
    carries them (their sentences stay left out, as before); a property created by the assistant starts with the deposit only
    (`ASKED` in `server/src/domains/catalogue/utils/propertyFacts.js`), and the readiness list no longer asks the three, which
    nobody can answer.
23. **Hourly resource.** The resource form shows one field « Durée minimale » while the shortest session
    (`resources.minimumUsageMinutes`) and the step of the start times (`resources.slotDuration`) agree, and writes both; a resource that
    is not slotted has the minimum alone (the step is fixed). A slotted resource whose two differ keeps its two fields (« Temps minimum
    d'utilisation », « Pas des heures de début »). Adapted 2026-12-20 (the first version folded the minimum into the step and dropped the
    column): no existing pair can be folded without changing what is sold — slot 30 / minimum 90 sells 120 min, which a step of 90 refuses;
    slot 5 / minimum 60 offers a start every 5 min, which a step of 60 does not; a resource without slots asks the booking dialog for its
    minimum alone — so `minimumUsageMinutes` stays, its readers, `SESSION_TOO_SHORT` and the « minimum not a multiple of the step » refusal
    are those of before, and `server/src/plugins/hourly-resources/tests/hourly-minimum-pairs-kept.unit.test.js` pins them. A new resource
    starts at 1 h for both.
24. **Columns nobody reads are dropped** by the boot migration, all or nothing in one transaction: `app_settings.poolSeasonStart`,
    `app_settings.poolSeasonEnd`, `properties.hasFilterCoffeeMaker`, `resources.hourlyDegressiveTiers`,
    `properties.hasWifi` (rule 16), and the guest-app keys `estatePosition`, `arrivalName`, `arrivalPosition`,
    `arrivalGooglePlaceId`. Each is dropped only after a grep of its name across the server, the client, the guest
    application, the Studio and `integrations/` finds no reader; `resources.propertyId`, `resources.closedDays`,
    `resources.minimumUsageMinutes` and the three columns of rule 22 stay (still read).
25. **No Wi-Fi on the property sheet nor in the start assistant** (owner, 2026-12-26, settings-3). Nothing read them since #1356
    took the Wi-Fi out of every guest e-mail: the fields « Réseau Wi-Fi » / « Mot de passe Wi-Fi » of the « Arrivée » block and
    of the assistant's « E-mails » step are removed, and `GET/PUT /api/properties/:id/arrival-facts` and
    `/api/onboarding/emails` no longer carry `wifiName`, `wifiPassword`, `hasWifiPassword` (a key sent is ignored). The guest
    app takes its Wi-Fi from the Studio only (`guest_app_lodgings.wifiNetwork` / `wifiPassword`, lodging subject « Wifi »).
    The columns `property_arrival_facts.wifiName` / `wifiPasswordEncrypted` stay in the schema for this release, untouched
    (no data lost), and are **listed for removal at the next release** with `properties.hasWifi`'s sibling cleanup.
26. **A Logements card opens the sheet, nothing else** (owner, 2026-12-26, settings-13). « Supprimer » leaves the card; the
    deletion stays in the sheet's bar (guarded: 409 when the lodging has stays, confirmation dialog).
27. **Logement › Tarifs shows one line per season** (owner, 2026-12-26, settings-10): name, price per night, minimum nights, the
    next range (or « aucune période à venir ») and the extra-guest price when the season carries its own. The table with every
    range, past ones included, lives on « Gestion tarifaire » only.

## Implementation notes (2026-12-20)

Columns this release drops: `app_settings.poolSeasonStart`, `app_settings.poolSeasonEnd`, `properties.hasFilterCoffeeMaker`,
`properties.hasWifi`, `resources.hourlyDegressiveTiers`. Kept: `properties.cleaningIncluded`, `towelsProvided`, `bedLinenProvided`
(until every answer is NULL; the boot log names the ones that differ from the options; a later release drops them) and
`resources.minimumUsageMinutes` (no stored pair folds without changing what is sold).

`GET /api/settings` carries `derived` with `companyTva`, `bankAccountHolder`, `googleReviewUrl` and `depositRule`.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | Responsibility |
|---|---|---|
| Utils | `server/src/domains/settings/utils/settingsValidation.js` | VAT number computed from the SIRET (rule 13) |
| Models | `server/src/domains/settings/models/settingsModel.js` | Derived values returned with the settings: computed VAT number, review link, account holder, which deposit applies (rules 9, 13–15) |
| Utils | `server/src/domains/devis/utils/devisPdf.js` | Prints the derived VAT number and account holder |
| Utils | `server/src/domains/emails/utils/emailContextBuilder.js`, `server/src/domains/emails/utils/stayContentContext.js` | Account holder, review link, Wi-Fi from the network name (rules 14–16) |
| Utils | `server/src/domains/catalogue/utils/propertyArticle.js` | `certain` returned with the property (rule 17) |
| Plugins | `server/src/plugins/hourly-resources/settings.js` | `standaloneVatRate` removed; horizon taken from the general one (rules 4, 18) |
| Plugins | `server/src/plugins/gift-vouchers/voucherRules.js` | Default VAT of a new lodging campaign (rule 19) |
| Plugins | `server/src/plugins/guest-app/settings.js` | Name default; the two cards of rule 6 |
| Plugins | `server/src/plugins/google-vacation-rentals/settings.js` | Horizon, longest stay, resend hour (rules 4, 21) |
| Migrations | `server/src/migrations/` (new step, listed in `server/src/db/bootstrap.js`) | Rules 16, 18, 22, 23, 24; idempotent |
| Schema | `server/src/schema.sql` | Columns of rules 16 and 24 removed (not those of rules 22 and 23) |

### 4.2 Client side (`client/src/`)

| Layer | File | Responsibility |
|---|---|---|
| Components | `client/src/components/SettingsCompanySection.jsx` | Rules 13, 14 |
| Components | `client/src/components/SettingsEmailContentSection.jsx`, `client/src/components/SettingsArrivalSection.jsx`, `client/src/plugins/guest-app/SettingsGuestPlaceSection.jsx` | Rules 6, 15 |
| Components | `client/src/components/property/PropertyStayTab.jsx`, `client/src/components/property/PropertyGeneralTab.jsx` | Rules 16, 17 |
| Components | `client/src/components/OnboardingEmailsStep.jsx`, `client/src/pages/OnboardingPage.jsx` | Rules 1, 2 |
| Pages | `client/src/pages/settings/PlatformsSettingsPage.jsx` | Rules 7, 8 |
| Plugins | `client/src/plugins/hourly-resources/SettingsSection.jsx`, `client/src/plugins/gift-vouchers/CampaignEditor.jsx`, `client/src/plugins/google-vacation-rentals/SettingsGoogleVrSection.jsx`, `client/src/plugins/online-payment/ReconciliationSettingsCard.jsx` | Rules 4, 5, 12, 18, 19, 21 |

Reused: `AdvancedDetails`, `SettingsFormPage`, `BoundedNumberField`. No new component.

### 4.3 API contract

`GET /api/settings` gains a read-only `derived` object: `companyTva`, `bankAccountHolder`, `googleReviewUrl`,
`depositRule`. No field is removed from a write payload that another client still sends.

## 5. Data model

No column added. The plugin settings `standaloneVatRate` and `fullResendHour` are deleted by the boot migration.
Columns dropped: those of rules 16 and 24 (`app_settings.poolSeasonStart/End`, `properties.hasFilterCoffeeMaker`, `properties.hasWifi`,
`resources.hourlyDegressiveTiers`). Kept: `properties.cleaningIncluded`, `towelsProvided`, `bedLinenProvided` (until every answer is NULL, then a
later release drops them) and `resources.minimumUsageMinutes`. Changelog: a « Migration » fragment.

## 6. UI / UX

Follows `DESIGN.md`. Summary and interactive before/after: `docs/specs/2026-12-19-settings-fewer-fields.html`.
A derived value is shown under its source field as a caption (« TVA intracommunautaire : FR44 732829320, calculée
du SIRET »), never as a disabled input. Phone: the card « Adresses » stacks its three fields; no other layout change.

## 7. Test plan

- **Server (written: `settings-derived` 8, `settings-fewer-fields-migration` 9, `outside-vat-setting-migration` 5, `property-article-certain` 2, `campaign-defaults` 2, `platform-starting-rules` 4, `deposit-rule-lines` 5):** VAT number from SIRET (valid, invalid, foreign number kept); review link; account holder fallback;
  Wi-Fi from the network name; article certainty; cleaning and linen answers read as before and the migration never writing an option (`included-flags-kept` 3); the column drop all or nothing (`settings-fewer-fields-drop-atomic` 1); the pairs of an hourly resource sold as before (`hourly-minimum-pairs-kept` 7); the app name of the Studio preview (`studio-preview-app-name` 5); a campaign created without a rate (`campaign-created-without-rate` 2); outside-stay VAT without the plugin setting and the migration's
  refusal; default VAT of a new campaign under each regime; longest stay from the tariff rules.
- **Client (written: `SettingsGuestPlaceSection.card` 3, `PlatformsSettingsPage.deposit-rule` 1, `EstablishmentSettingsPage.booking-horizon` 2, `ReconciliationSettingsCard.fixed-fee-euros` 2, `PropertyGeneralTab.article-certain` 2, `CampaignEditor.vat-default` 2, assistant and settings tests adapted):** each removed field is absent, each caption present; assistant asks the phone once.
- **E2E:** the start assistant; a quote PDF prints the computed VAT number.
- **Manual:** Chromium and WebKit at 1280, 900 and 390 px on a copy of real data; a quote PDF compared before and after.

## 8. Out of scope

- Neat and Meetch wording (owner's choice).
- BIC from the IBAN (needs a bank table the application does not have).
- « Max voyageurs » from the beds (two of the four properties differ from the computed value).
- « Prévenance client » from the heat-up time (the operator's margin for staff).
- « Exiger l'acceptation des CGV » (a legal choice).
- Fees and retained share of the reconciliation read from Mollie (accounting figures).
- VAT franchise threshold as a constant (the law changes it).
- Privatization balance delay (its contract differs from a stay's).
- Values stored twice with nothing typed twice (`instagramUrl`, commission VAT regime, linen flags of options).

## 9. Open questions

None.

### Resolved (2026-12-19 and 2026-12-20, owner's choices)

1. Cleaning and linen per property → **removed, read from the options** (rule 22).
2. Hourly resource → **one field « Durée minimale »** (rule 23).
3. Columns nobody reads → **dropped in this lot** (rule 24).
4. Rules 3 and 5, the overrides of rule 4 and « Séjour le plus long » of rule 21 → **abandoned** (2026-12-20): small gain, real risk.
5. « Annexe Granja » says cleaning and towels included while its options charge them → **the options are right** (2026-12-20); the owner sets its three lists to « Selon les options » before installing the release.
