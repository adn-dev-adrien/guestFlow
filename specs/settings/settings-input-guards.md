# Settings input guards — bounded day and percent fields, pool all year, social links, account plan grouping

| Field | Value |
|---|---|
| **Status** | Implemented _(2026-10-28 — arbitrations A1–A4 resolved, §9; see §10)_ |
| **Branch** | `feature/settings-input-guards` _(Claude-managed, cut from `inte/plugins`)_ |
| **Created** | 2026-10-28 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for decision** | [docs/specs/2026-10-28-settings-input-guards.html](../../docs/specs/2026-10-28-settings-input-guards.html) |
| **Amends** | [property-deposit-switch.md](../payments/property-deposit-switch.md), [payment-schedule-and-cancellation.md](../payments/payment-schedule-and-cancellation.md) §3.1–§3.3, [deposit-blocks-the-dates.md](../payments/deposit-blocks-the-dates.md), [guest-email-texts-made-simple.md](../emails/guest-email-texts-made-simple.md) rule 34, [settings-rationalization.md](settings-rationalization.md) (Plateformes page), [plugins-phase-p-productisation.md](../plugins/plugins-phase-p-productisation.md) rule 27 + [accounting-platform-commission-and-no-deposit.md](../accounting/accounting-platform-commission-and-no-deposit.md) rule 17 (Plan comptable layout), [guest-email-sequence.md](../emails/guest-email-sequence.md) §6.2 (Instagram link) |

> **Why one umbrella spec.** Adrien's feedback of 2026-10-28 on the `inte/plugins` shadow lists six
> settings defects that share one cause — a field accepts what the business cannot mean — and one cure,
> a shared input contract enforced by the server. The rules live here, numbered once, so the tests cite
> one place; each owning spec carries an **Amended 2026-10-28** note under the rule it changes, pointing
> back here (the convention of `ui-review-2026-10-19-operations.md`).

---

## 1. Context

Adrien's feedback (verbatim excerpts, French):

> « si j'active l'acompte je peux mettre un nombre de jour négatif […] il faut aussi limiter le maximum
> de jours pour l'acompte à 30 jours, et si c'est 0 il faut considérer que l'acompte doit être réglé pour
> prendre en compte la réservation. Pareil pour le champ Solde et Annulation dans Solde & caution, il ne
> peut pas être négatif et le max doit être de 60 jours. Pour l'ouverture de la Piscine, c'est soit toute
> l'année, soit une date […] la date de fermeture ne doit pas être avant celle d'ouverture. […] Les
> commissions ne peuvent pas être négatives […] si c'est autre qu'un chiffre, lorsqu'on clique ailleurs ou
> sur Entrée, il faut re-saisir l'ancien montant. […] Plan comptable : pourquoi le compte par défaut et
> indemnités d'annulation ne se trouvent pas regroupés dans Comptes comme les autres ? […] Lien
> Instagram : proposer les liens vers les réseaux sociaux, et pouvoir en mettre plusieurs. »

What the code does today (`origin/inte/plugins` 714ed5e4):

### 1.1 Payment delays — a negative is *silently replaced*, not refused

- [PropertyPaymentTab.jsx:13-26](../../client/src/components/property/PropertyPaymentTab.jsx#L13) renders
  the four numbers as raw `<TextField type="number">` with no `min`/`max` — the native field lets the
  operator type `-3`.
- [propertyValidation.js](../../server/src/domains/catalogue/utils/propertyValidation.js) checks `depositPercent`, the tourist
  tax and the caution, but **none of the three day counts**.
- [propertiesModel.js:79-91](../../server/src/domains/catalogue/models/propertiesModel.js#L79) `dayCountOr()` (replaced by `delayOf`, rule 45) turns a negative
  or non-numeric value into the policy default (7 / 30 / 7). So `-3` is *saved as 7* with a success
  toast: the operator believes he stored something he did not. There is no upper bound at all — `400`
  days is stored as is.
- [paymentSchedule.js:34-38](../../server/src/domains/payments/utils/paymentSchedule.js#L34) `positiveDays()` repeats the
  same silent fallback when the schedule is derived.
- Shadow data (2026-10-22): both properties hold `depositDueDays 7`, `balanceDaysBefore 30`,
  `cancelAfterBalanceDueDays 7` — inside the new bounds.

### 1.2 `depositDueDays = 0` — what it means today

`resolveDepositDueDate` ([paymentSchedule.js:58-80](../../server/src/domains/payments/utils/paymentSchedule.js#L58)) gives
`bookingDate + 0` = **the booking day**. Everything downstream already copes:

| Path | Effect of 0 today |
|---|---|
| Devis (quote, website request) | No effect: a devis's acompte is due on its validity date (payment-schedule rule 5), and a devis **never holds the dates** — the paid link converts it ([paymentPollRunner.js:58-72](../../server/src/domains/payments/utils/paymentPollRunner.js#L58)). The website's « Envoyer une demande sans payer » is a devis too. |
| Website « Payer » | Pays the acompte → converts → dates held. Already « paid to count ». |
| Reservation created by the operator (fiche « Nouvelle réservation ») | **Holds the dates at once**, acompte due the same day, unpaid. |
| Devis accepted by the operator (status « Accepté », [devisController.js:114](../../server/src/domains/devis/controllers/devisController.js#L114)) | Converts **without payment**: dates held, acompte unpaid. |
| Acompte request e-mail (`deposit_request`, anchor `depositDueDate`, [emailLogModel.js:265](../../server/src/domains/emails/models/emailLogModel.js#L265)) | Proposed on the booking day (manual send mode). |
| Dashboard deadlines ([paymentDeadlines.js:194-196](../../server/src/domains/payments/utils/paymentDeadlines.js#L194)) | Acompte late from the next day. |
| Rule 47 cap (acompte never after the solde) | Unchanged — a same-day acompte cannot fall after the solde. |
| Platform reservations | Never concerned: `depositDueDate` is NULL off the own channels (rule 6). |

So « 0 = the acompte must be paid for the reservation to count » is **already true on every path the
guest drives** and **false on the two paths the operator drives** (direct creation, manual acceptance).
Adrien decided on 2026-10-28 (A1 = label only) that this gap stays open on purpose: 0 means « due on
the booking day », with no blocking. §3.3 keeps only the label and the website check.

### 1.3 Pool season — no « all year », no order check

[PropertyStayTab.jsx:52-116](../../client/src/components/property/PropertyStayTab.jsx#L52): a « Piscine »
switch and two `MonthDayField`s. The server ([propertyValidation.js:77-86](../../server/src/domains/catalogue/utils/propertyValidation.js#L77))
checks each bound's format and « both or none », **never the order**. The J-7 overlap test
([stayContentContext.js:255-262](../../server/src/domains/emails/utils/stayContentContext.js#L255)) assumes `start ≤ end`
within one year, so `10-01 → 05-31` silently matches nothing. Also: switching « Piscine » on without
dates saves *no pool* and the switch is off again after reload (`poolOpen` is client-only state).

### 1.4 Plateformes — the server refuses, the field does not say so

[PlatformsSettingsPage.jsx:133-144](../../client/src/pages/settings/PlatformsSettingsPage.jsx#L133): a free
text field. The bulk save ([platformsController.js:101-105](../../server/src/domains/calendar/controllers/platformsController.js#L101))
**does** refuse `< 0` (« Entre 0 et 99,99 %. »), but only after Enregistrer, and the typed text stays.
The legacy `PUT /api/platforms/:id/commission` ([platformsModel.js:215-218](../../server/src/domains/calendar/models/platformsModel.js#L215))
*clamps* silently (`-5` → `0`); no client calls it any more. The page's slowness is handled by the
`inte-performance` spec, not here.

### 1.5 Plan comptable — two generations of settings, two cards

[PlatformAccountsPage.jsx:293-377](../../client/src/plugins/accounting-export/PlatformAccountsPage.jsx#L293):
« Comptes » renders the rows of the account plan made into plugin settings by
`plugins-phase-p-productisation.md` rule 27 (2026-10). « Compte par défaut » and « Indemnités
d'annulation » are **older** settings (`accounting-platform-commission-and-no-deposit.md` rule 17,
2026-06; `cancellation-compensation.md` rule 16) that were already on the page with their own cards;
rule 27 added the new card above them instead of absorbing them. Same endpoint, same save
(`PUT /api/accounting/platform-accounts`) — the split is purely historical.

### 1.6 Instagram link — one URL, one e-mail

`app_settings.instagramUrl` (validated by `validatePublicUrl`, [settingsController.js:89](../../server/src/domains/settings/controllers/settingsController.js#L89))
is read in **one place**: the J+1 thank-you e-mail, paragraph `instagram` of the stay-text catalogue
([stayTextCatalogue.js:92](../../server/src/domains/reservations/utils/stayTextCatalogue.js#L92)) — `{{#if hasInstagram}}{{instagramParagraph}}`
in the J+1 template, `{{link}}` inside the sentence. The website does not read it (the WordPress footer
has its own links; the public API does not expose it).

## 2. Goal

Every number of the settings accepts only what the business can mean, says so the moment the field is
left, and the server refuses the rest with the same French message; a deposit due « at booking » truly
conditions the booking; a pool can be open all year; several social links can be listed; the account
plan reads as one list of accounts.

## 3. Functional rules

### 3.1 The shared input contract — `BoundedNumberField`

1. **One generic field for every bounded number of the settings.** `BoundedNumberField` renders a text
   input (`inputMode="numeric"` or `"decimal"`, never `type="number"`, so no native spinner and no
   browser-specific parsing) and is driven by a **limits descriptor** the server sends:
   `{ min, max, integer, decimals, unit }`. The client never hardcodes a bound (fat backend).
2. **A minus sign never reaches the field when `min ≥ 0`.** It is removed as it is typed or pasted
   (`-5` → `5`, caret kept in place); the helper reads « Positif uniquement. » for 2 s. No other
   character is filtered while typing — the operator's text stays as typed until he leaves the field.
3. **Commit on blur or Enter, never per keystroke.** The parent form receives the value only then.
4. **Not a number → the previous value comes back.** On commit, a text that is not a number (`abc`,
   `1,2,3`, `—`) or is empty on a required field restores the last committed value, and the helper reads
   « Nombre attendu. » for 2 s. Escape restores the last committed value too. French and English decimal
   separators are both read (`12,5` = `12.5`).
5. **A number outside the bounds is refused, never clamped.** `45` in a 0–30 field stays `45`, the
   field turns red, `aria-invalid="true"`, and the helper reads the limit (« Entre 0 et 30 jours. »). The
   value is committed as typed, so Enregistrer sends it and the server answers the same message (rule 8)
   — the page cannot save it. *Why refuse rather than clamp:* a clamped value is a value nobody chose; on
   a payment delay it silently moves a deadline the guest will be told. Adrien's two explicit asks (strip
   the minus, restore a non-number) are both « the typed text has no meaning »; an out-of-range number has
   a meaning, just a forbidden one, and the operator must see it (arbitration A2, resolved 2026-10-28: refuse).
6. **A decimal in a whole-number field is refused** (« Nombre entier de jours. »), same treatment as rule 5.
7. **Keyboard.** ArrowUp / ArrowDown step by 1 (or `10^-decimals` in decimal mode) and stop at the
   bounds. Focus selects the content (the existing `onZeroFocus` behaviour). The field keeps ≥ 44 px of
   touch height.
8. **The server is authoritative and speaks first.** Every bound below is enforced by the server with a
   **400** and a French message per field, in the error shape the endpoint already uses
   (`{ error: 'PROPERTY_INVALID', errors }`, `{ code: 'PLATFORMS_INVALID', errors: { [id]: {...} } }`).
   The message the field shows (rule 5) is built from the same descriptor, so both read identically.
   The limits descriptors live in one server module and are sent with the payload that fills the form (the
    property's through `GET /api/properties/limits`, which also serves a property not created yet).
    A descriptor may carry its own `message`, shown as is (`depositPercent`, `payoutDueDays`).

### 3.2 Payment delays of a property (« Paiement & caution » tab)

9. **`depositDueDays` is a whole number from 0 to 30** (« Entre 0 et 30 jours. »). Checked when the
   acompte is on (`depositEnabled`), like `depositPercent`.
10. **`balanceDaysBefore` is a whole number from 0 to 60** (« Entre 0 et 60 jours. ») **and
    `cancelAfterBalanceDueDays` from 1 to 60** (« Entre 1 et 60 jours. »), whatever the acompte switch
    (they apply to the single payment too — `property-deposit-switch.md` rule 11).
    **Amended 2026-11-26** (Adrien): the cancellation delay starts at **one day** — a stay is never proposed
    for cancellation on the very day its solde falls due, the guest keeps that day to pay. The schedule
    settings (`utils/pricing/schedule.js`) refuse 0 too. A stored 0 stays savable until touched (rule 11);
    none existed in production.
11. **A stored out-of-range value stays savable until touched.** The three checks run only when the
    field is present **and differs from the stored value** (or on creation) — the pattern of the
    capacity check (`settings-rationalization.md` rule 23a). An instance sold with `balanceDaysBefore =
    90` keeps working; the operator is told the day he edits that field. No migration rewrites a delay.
12. **No more silent fallback on write.** A negative, non-numeric or out-of-range day count in a
    property payload is refused by rule 9–10; `delayOf()` (formerly `dayCountOr()`) keeps its fallback only for an *absent*
    field (null / undefined / ''), which is what its comment says it is for.
13. **`depositPercent` uses the same field** (decimal, 1–99, message unchanged: « Entre 1 et 99 %. Pour
    tout encaisser à la réservation, désactivez l'acompte. »). Its server rule is unchanged.
14. **Helpers.** `depositDueDays`: « 0 : à régler à la réservation. » `balanceDaysBefore`: unchanged
    (« Échéance du solde — ou du paiement unique quand l'acompte est désactivé. »). The value 0 of
    `balanceDaysBefore` means « due on the arrival day » — no special copy. (`cancelAfterBalanceDueDays`
    cannot be 0 since 2026-11-26, rule 10.)

### 3.3 An acompte due at booking (`depositDueDays = 0`)

_Arbitration A1 resolved 2026-10-28: **label only**. Rules 16–20 (a 409 guard on the operator's paths)
were written then withdrawn the same day; their numbers stay reserved._

15. **0 means « due at booking ».** The acompte deadline is the booking day (unchanged arithmetic), the
    rule 47 cap still applies, and the property page, the fiche and the PDF read « à la réservation »
    where they print a delay of 0 days. Nothing is blocked: an operator-created reservation or an
    accepted devis holds its dates as with any other delay; the existing deadline alert flags the unpaid
    acompte from the next day. _(Implementation note: no screen prints a delay in days — the fiche and the
    PDF print the deadline as a date — so the label lives where the delay is typed, the helper of rule 14;
    no `depositDueLabel` helper was needed.)_
16. _Withdrawn 2026-10-28 (A1 = label only)._ Was: an operator-created direct reservation refused (409
    `DEPOSIT_DUE_AT_BOOKING`) without its acompte.
    > **Sans test** — withdrawn rule, nothing to prove.
17. _Withdrawn 2026-10-28 (A1 = label only)._ Was: the « Enregistrer en devis / Acompte reçu / Annuler »
    dialog.
    > **Sans test** — withdrawn rule, nothing to prove.
18. _Withdrawn 2026-10-28 (A1 = label only)._ Was: the same guard on devis acceptance.
    > **Sans test** — withdrawn rule, nothing to prove.
19. _Withdrawn 2026-10-28 (A1 = label only)._ Was: the payment-link conversion left below the guard.
    > **Sans test** — withdrawn rule, nothing to prove.
20. _Withdrawn 2026-10-28 (A1 = label only)._ Was: the guard's exemptions (A4, moot).
    > **Sans test** — withdrawn rule, nothing to prove.
21. **The website needs nothing new.** « Payer » already converts on payment; « Envoyer une demande sans
    payer » is already a devis. Covered by a test, not by code (`deposit-blocks-the-dates.md` rule 16).

### 3.4 Pool season — off, all year, or a season

22. **Three states.** « Piscine » off → no pool. On → a segmented choice **Toute l'année** (default when
    switched on) | **Saison**; Saison reveals « Ouverte du » / « Au » (`MonthDayField`).
23. **All year is stored as `01-01` → `12-31`.** No new column: the J-7 overlap test is true for every
    stay with these bounds, including one that crosses the New Year. Read back, `01-01`/`12-31` shows
    « Toute l'année ».
24. **The server owns the mapping.** The property payload accepts `poolSeasonMode: 'none' | 'allYear' |
    'season'`; `none` empties both bounds, `allYear` writes `01-01`/`12-31`, `season` requires both bounds.
    A payload with only the two dates (older client, CSV, plugin) keeps today's meaning. `GET` returns
    `poolSeasonMode`, derived.
25. **The closing day is never before the opening day.** In `season`, `poolSeasonEnd < poolSeasonStart`
    (as `MM-DD`) is refused on `poolSeasonEnd`: « La fermeture suit l'ouverture. » Equal bounds (a one-day
    season) are accepted. A season crossing the New Year is therefore not expressible — out of scope.
26. **Saison with a missing bound** is refused on the missing one: « Les deux dates. » (replaces « Les deux
    dates, ou aucune. », which described the switch the old payload could not send).
27. **The switch is persisted.** Switching « Piscine » on and saving keeps it on after reload (it saves
    `allYear`), which fixes the client-only `poolOpen` of §1.3.

### 3.5 Platform commissions (Paramètres › Plateformes)

28. **`commissionPercent` is a decimal from 0 to 99.99, two decimals** (« Entre 0 et 99,99 %. », message
    unchanged), rendered by `BoundedNumberField` (rules 1–7): the minus is stripped as typed, a non-number
    restores the previous rate on blur / Enter, `120` is refused in red.
29. **`payoutDueDays` on the same page uses the same field** (whole, 0–365, message unchanged « Un nombre
    entier de jours (0 à 365). »), so one page never mixes two input behaviours.
30. **The legacy `PUT /api/platforms/:id/commission` refuses instead of clamping**: 400
    `{ error: 'Entre 0 et 99,99 %.' }` for a negative, a non-number or a value above 99.99. Nothing in the
    client calls it; the change removes the only silent clamp left on commissions.
31. **`GET /api/platforms/settings` sends the limits** (`limits.commissionPercent`, `limits.payoutDueDays`).

### 3.6 Plan comptable — one « Comptes » card

32. **Every account number sits in « Comptes »**, in three labelled groups, then the journal code:
    - **Ventes** — Hébergement, Prestations complémentaires, Activités, Rabais accordés;
    - **Taxes** — TVA collectée 20 %, TVA collectée 10 %, Taxe de séjour, TVA déductible (commissions);
    - **Commissions et produits divers** — Commission par défaut, Indemnités d'annulation (with its « TVA
      sur indemnités (%) » right under it), Pourboires;
    - **Journal** — Code journal des ventes.
    The « Compte par défaut » and « Indemnités d'annulation » cards disappear; « Par plateforme » stays as
    it is (its « TVA déductible sur commissions (%) » rate included).
33. **Nothing moves on the server.** Same endpoint, same payload, same validation, same storage; the page
    only regroups. A plan row the client does not know (a future account) goes at the end of « Ventes »
    with its key as label, as today.
34. **Helpers keep their substance, shorter.** Commission par défaut: « Pour les plateformes sans compte
    propre. » Indemnités d'annulation: « Crédité quand une plateforme indemnise une annulation. »

### 3.7 Social links (Emails & notifications › Contenu des mails)

35. **« Lien Instagram » becomes « Réseaux sociaux »**: an ordered list of `{ network, url }`, up to 8
    entries, empty allowed.
36. **The networks are a server catalogue**: Instagram, Facebook, TikTok, YouTube, Pinterest, LinkedIn, X.
    Each has a label and the hosts it accepts (`instagram.com`; `facebook.com`, `fb.com`, `fb.me`;
    `tiktok.com`; `youtube.com`, `youtu.be`; `pinterest.com`, `pinterest.fr`, `pin.it`; `linkedin.com`;
    `x.com`, `twitter.com` — any subdomain, e.g. `www.`, `m.`). The catalogue is sent with the settings.
37. **Validated by the server, per entry**, 400 with the existing settings error shape, keyed
    `socialLinks.<index>.<field>`: unknown network « Réseau inconnu. »; not `http(s)` / unparsable
    « Doit commencer par http:// ou https:// » / « URL invalide. » (existing `validatePublicUrl`); host not
    of that network « Lien d'un autre réseau. »; the same network twice « Déjà dans la liste. »; more than
    8 « 8 liens au plus. ». Whitespace is trimmed; an entry whose URL is empty is dropped, not refused.
38. **The order is the operator's** — up / down on each row; the e-mail lists the links in that order.
39. **The J+1 e-mail renders byte-identically for existing data.** One link → `{{link}}` is that URL,
    exactly what `instagramUrl` produced. Zero link → no paragraph (`hasInstagram` false). Two or more →
    `{{link}}` expands to one line per link, « Instagram : https://… », in the operator's order (A3,
    resolved 2026-10-28).
40. **Template identities are kept.** The paragraph key `instagram`, the tokens `instagramParagraph` and
    `hasInstagram` keep their names — stored templates and translation-catalogue overrides reference them.
    Only their labels change (« Paragraphe réseaux sociaux », « Si réseaux sociaux » — already so).
41. **Migration, once and idempotent.** A new `app_settings.socialLinks` (JSON) is filled from a non-empty
    `instagramUrl` as `[{ network: 'instagram', url }]` the first time it is empty; an empty
    `instagramUrl` writes `[]`. A URL that would fail rule 37's host check (an old free value) is still
    migrated, so no e-mail changes; it is flagged the first time the list is saved.
42. **`instagramUrl` stays written for rollback.** Every save keeps `instagramUrl` equal to the
    Instagram entry's URL (or `''`), so installing the previous release renders the same J+1 e-mail.
43. **The old input still works.** A `PUT /api/settings` carrying `emails.instagramUrl` (an older client,
    a script) replaces the Instagram entry of the list (or removes it when empty) and keeps the others.
44. **Nowhere else, yet.** The links feed the J+1 e-mail only. Exposing them to the website footer through
    the public API is out of scope (§8).

### 3.8 Review amendments (2026-10-28, after the first review)

45. **What is written is what was validated.** The three delays are written as the validator parsed them
    (`45,0` is 45, never replaced), and only an ABSENT or empty field (null / undefined / '') keeps the
    STORED value on update — the policy default (7 / 30 / 7) applies to a creation only. With the acompte
    off, `depositDueDays` is hidden, not validated, and not overwritten: the stored one stays.
46. **A lone pool bound is completed from the stored season** before the checks: `{ poolSeasonEnd }` alone
    is compared with the stored opening (reversed → refused on the end), and a bound with no stored
    counterpart is a half season, refused « Les deux dates. ».
47. **The pool pair is judged on what changes (rule 11's approach).** The order and « both dates » checks
    run only when the payload changes a bound or turns the pool into a season; a legacy reversed season
    sent back unchanged never blocks an unrelated save. Both bounds empty with the legacy payload stays
    « no pool ».
48. **The model refuses too.** `platformsModel.setCommissionPercent` (reachable by plugins) returns `null`
    and writes nothing outside 0–99.99; a commission with more than two decimals is refused (« Au plus 2
    décimales. »), never rounded, and `-0` reads as 0. The payout bound derives from
    `MAX_PAYOUT_DUE_DAYS`. A refusal answers the parser's own message (« Nombre attendu. », « Au plus 2
    décimales. », the range message), on the bulk save, the legacy PUT and the payout delay alike.
    `propertiesModel` holds the delay bounds as well: a plugin calling `update` cannot store 400 days (a
    refused value leaves the stored one in place).
49. **Social links, details.** Two links or more start on a new line, so the J+1 sentence reads
    « Pour suivre nos nouvelles : » then one « Network : url » per line (rule 39 otherwise unchanged); a URL
    containing a space is refused (« URL invalide. »); the legacy `emails.instagramUrl` input is held to
    the Instagram host like a list entry (rule 43). The 8-link cap guards the raw API: with 7 networks and
    one entry per network the form reaches 7.
50. **Field behaviour, details.** `BoundedNumberField`: the arrows step from the typed number (else from the
    committed value), stop at the bounds from inside them, and never snap a refused value (↑ on 45 in a
    0–30 field does nothing, ↓ gives 44); only `-` and `−` (U+2212) are stripped as a minus, a pasted « — »
    is « Nombre attendu. »; the 2 s messages are announced through a polite live region; more decimals
    than the field holds are shown « Au plus 2 décimales. »; a typed value already at a bound is committed by
    the arrow that cannot step. The pool « Saison » starts from the stored season, empty when there was
    none (never prefilled with the all-year bounds); the paiement tab shows a loading state, or an error with « Réessayer », while the property
    limits load; after « Retirer » focus moves to the next row (or « Ajouter un réseau »); the ↑ ↓ ✕
    buttons name their network; the list-level error reads in the error colour. The « TVA sur
    indemnités (%) » field is its own cell, after « Indemnités d'annulation » (helper « 0 % = hors champ de
    TVA. »).
51. **Every number of a property is judged** (audit R22, 2026-11-04). On top of the rules above,
    `validatePropertyInput` refuses, field by field under `PROPERTY_INVALID`, a value that is not a number or lies
    past `Number.MAX_SAFE_INTEGER` (`usableNumber`, `utils/lineInputBounds.js`) on the capacity and bed counts (whole),
    `extraGuestPrice`, the tourist-tax amounts, the caution, `welcomePackCost`, `cleaningHours` and
    `parkingDistanceMeters` (≥ 0, half hours allowed, blank is not sent), and `depositPercent` with the acompte off
    (0 to 100). A stored number sent back unchanged is not re-judged, so a questionable property stays savable for
    an unrelated edit. *Why:* `1e999` was stored as Infinity, `1e308` as a tax a stay then overflowed on, `-2` as a
    cleaning time. No business ceiling is decided. Tests: `tests/numeric-bounds-catalogue.unit.test.js`.
52. **Every number of a season is judged at its route** (audit R22, 2026-11-04). On `POST` and `PUT
    /properties/:id/pricing` and on `assign-dates` (the new season it would create), `seasonInputRefusal`
    (`utils/propertyValidation.js`) answers 400 `INVALID_SEASON` with its `field`: `pricePerNight`, the net targets and
    the extra-guest price usable and ≥ 0; `minNights` whole ≥ 1; `maxNights` whole ≥ 0, where 0 still means unlimited;
    the same two on a date range; the progressive and extra-guest tier tables usable, their prices ≥ 0. Absent, null
    or empty (`''`) is not sent, text of spaces alone is not a number; a stored value sent back unchanged is not re-judged. A recipe apply calls the model
    directly: it computes its own numbers and is not judged here. *Why:* a season at `1e999` poisoned every stay
    created on its nights, at Infinity and through the public quote, `-100` stored a stay at -400 €, `-5` a minimum
    of nights. Tests: `tests/numeric-bounds-catalogue.unit.test.js`.
53. **The progressive preview walks a stay's worth of nights at most** (audit R22, 2026-11-04). `maxNights` is a
    whole number from 1 to `MAX_STAY_NIGHTS` (absent stays 14), `pricePerNight` usable and ≥ 0, tiers as rule 52, or
    400 `INVALID_SEASON`. *Why:* the loop's bound came from the body: `maxNights: 1e999` exhausted the heap and stopped
    the server for everyone. Tests: `tests/numeric-bounds-catalogue.unit.test.js`.
54. **A price of « Facturables au SAS » is a usable number ≥ 0** (audit R22, 2026-11-04), on the linen list and the
    repair list: refused with 400 `INVALID_PAYLOAD` and its message, never clamped, the list left as it is. A row with
    no label is dropped by the save and not judged; text of spaces alone is not a number; a price already stored passes when sent back. Test:
    `plugins/sas/tests/sas-billable-prices.unit.test.js`.
    *Reading of 2026-11-05 (audit R23-P2):* a label that is neither a string nor absent is 400 `INVALID_PAYLOAD`, the list left as it is; it used to be stored as « [object Object] ». Same test (sas 1.7.11).
55. **The first price of a new property is a usable number ≥ 0** (audit R23-I1, 2026-11-05). `POST /api/properties`: a sent `pricePerNight` outside that, numeric text included, is 400 `PROPERTY_INVALID` `errors.pricePerNight`; not sent or empty still takes 100. It used to store Infinity, then a non-finite stay total. The start assistant reads its own comma and answers « Prix positif ou nul » past the usable range. An update does not read this key; stored rows are not touched. Test: `tests/property-body-guards.unit.test.js`.
56. **A tourist-tax mode is one of the three** (audit R23-I3, 2026-11-05): `per_day_per_person`, `percentage_accommodation`, `percentage_and_fixed`, on create and update, 400 `errors.touristTaxMode` « Choix invalide. »; empty is not sent, a stored value sent back is exempt. `utils/pricing.js` computes those three: any other silently quoted no tax. Test: `tests/property-body-guards.unit.test.js`.
57. **The upload is the only way to set a photo** (audit R23-I4, 2026-11-05). A `photo` in a body passes only as the stored value, else 400 `errors.photo` « Valeur invalide. »: a property's deletion removes the file its row names, so a body could remove the logo or another property's photo. The property page sends a file, never this text. Test: `tests/property-body-guards.unit.test.js`.
58. **A season's label and colour are text, its mode one of two** (audit R23 section 4, 2026-11-05). `label`, `color` a string, `null` or absent; `pricingMode` `fixed`, `progressive`, not sent, or the stored value; else 400 `INVALID_SEASON` with `field`, on the season routes and `assign-dates`. A recipe apply goes through the model unjudged, as rule 52 says. They used to answer 500 or store « [Object object] ». Test: `tests/property-body-guards.unit.test.js`.
59. **A photo the image library cannot read is refused, by name** (audit R24-I2, 2026-11-05). On `POST` and `PUT /api/properties`, a file sent as `photo` that `sharp` cannot decode (text, SVG, empty, damaged) answers 400 « Image illisible. » (`code` `PHOTO_UNREADABLE`) before the model writes anything: no property created, the stored photo kept, no partial file left. It used to answer 500 « Erreur lors de la création du logement » and drop the rest of the form. Test: `tests/property-upload-refusals.unit.test.js`.
60. **A document name never reaches the disk too long, and an upload failure never shows the server** (audit R24-I3, 2026-11-05). The stored name keeps the last 200 characters of the cleaned base, then its extension, so the timestamp prefix and the name stay under the 255 bytes of a file name; a long name is stored, shortened. On `POST /api/properties/:id/documents`, the size and type refusals keep their messages; any other failure answers 400 « Fichier non enregistré. » and logs its code, never the library's or the disk's text (a 245-character name used to answer `ENAMETOOLONG` with the absolute uploads path, against finding M3 of the 2026-06-01 audit). Test: `tests/property-upload-refusals.unit.test.js`. *Reading of 2026-11-05 (audit R24 verification N2):* the property photo (create and update) answers the same way: over 5 Mo « Photo trop volumineuse (max 5 Mo). », a format outside JPG, JPEG, PNG, WEBP its own refusal, any other failure (a wrong field) « Fichier non enregistré. », never multer's English text; the unreachable error middleware of the properties router is gone.
61. **A property save writes an absent column as its stored value** (audit R25-DB-1 sweep, 2026-11-06). On `PUT /api/properties/:id`, a column the body does not carry (name, capacity, beds, extra guests, acompte switch and percentage, delays, times, cleaning hours, tourist tax, deposit) is written as if the stored value had been sent back; a key sent, empty included, is read as before. The property page sends its whole form, so nothing moves for it. *Why:* an absent `depositEnabled` switched the acompte off and an absent name blanked the property, through any partial caller. Test: `tests/catalogue-absent-keeps-stored.unit.test.js`; `tests/property-deposit-enabled-column.unit.test.js` pins the bit.
62. **A property's option list names a real property and real options** (audit R25-I1, 2026-11-06). `PUT /api/properties/:id/options` with an unknown property or an id that is no option answers 400 « Liste d’options invalide. », nothing written; it used to answer 500 from the foreign key, or 200 writing nothing. A list left out still means an empty one. Test: `tests/catalogue-absent-keeps-stored.unit.test.js`, one row in `tests/authenticated-input-shape.unit.test.js`. *Reading of 2026-11-06 (audit R25 verification N2):* an option named twice (`[33, 33]`, `[33, "33"]`) is the same 400, nothing written; it used to answer 500 from the unique key. Same tests, one more baseline row.
63. **A document's type and name are judged before its row** (audit R42-DB-L1 / R42-INJ-L2, 2026-11-10). On `POST /api/properties/:id/documents`, `type` is `contract`, `rules`, `other`, empty or absent (empty and absent read `other`); `name` is one text of 200 characters at most (rule 60's bound), empty, blank or absent (then the file's own name, shortened to 200 characters with its extension kept; a sent name is stored trimmed). Anything else answers 400 with `field` (« Valeur invalide. », « Un nom de 200 caractères au plus. »), no row, and the uploaded file is removed, as on an unknown logement (reservations-backend-mvc rule 26); an INSERT that throws removes it too. *Why:* the route judged neither field: a repeated `type` answered 500 (« Too many parameter values »), a bracketed one 500, a bracketed `name` 400 from the last-resort net, each leaving the private file on disk with no row; a repeated `name` stored « A,b »; a type or name of 100 000 characters was stored whole. The page sends one type from its list and one name. Tests: `tests/property-document-fields.unit.test.js`, `tests/property-document-name.unit.test.js`.
64. **The e-mail facts of a property are judged with the rest of the form** (audit R42-INJ-L1, 2026-11-10). On `POST` and `PUT /api/properties`, `validatePropertyInput` judges `emailHook` / `emailHookEn` (text of 300 characters at most, the bound of `PUT /properties/email-hooks`, a stored value sent back exempt), `hasWifi` / `depositEnabled` (`true`, `false`, `1`, `0`, `'1'`, `'0'`, `'true'`, `'false'`) and `cleaningIncluded` / `towelsProvided` / `bedLinenProvided` (the same, or `options`: the options decide); not sent, `null` or empty is not judged. Anything else is 400 `PROPERTY_INVALID` with its field, before the first write. *Why:* nobody judged them (hosting-h2 rule 68's promise): an object was stored « [object Object] » and reached the J-7 e-mail, 5 000 characters were stored whole, and a value `String()` cannot read threw after the main UPDATE (logement, photo saved, rule 20's re-write and the pricing event skipped) or after the INSERT (a ghost logement counted in the plan quota). Test: `tests/property-email-facts-shape.unit.test.js`; the input-shape baseline sends `'1'` where it sent `'yes'`, which the model read as « options ».

**Edge cases:**
- Deposit days `0` on a property whose acompte is **off** → hidden field, not validated (rule 9), no guard
  (A1 = label only).
- `depositDueDays` changed from 7 to 0 while reservations exist → nothing moves (rule 20); new ones only.
- Paste `-12,5` into a whole-number days field → minus stripped → `12,5` → refused on blur « Nombre entier
  de jours. ».
- Paste `-12,5` into a commission → `12,5` → committed `12.5`.
- `  ` (spaces) on blur in a required field → previous value restored (rule 4).
- Pool mode `season` with `06-15 → 06-15` → accepted, one-day season.
- Pool previously `01-01 → 12-31` typed by hand → reads « Toute l'année » (same meaning).
- Social link `https://instagram.com/x?igsh=…` → accepted, kept verbatim (query string included).
- Social link `instagram.com/x` (no scheme) → refused « Doit commencer par http:// ou https:// ».
- A plan comptable with no plan rows (`planRows` empty) → « Comptes » still shows the commission and
  indemnity accounts (they no longer depend on the plan rows' card).

---

## 4. Architecture

> **Fat backend, thin frontend.** Bounds, messages, the pool mode mapping, the network catalogue, the host
> check, the deposit-at-booking guard and the `{{link}}` expansion are server-side. The client strips a
> minus and restores a non-number — pure input ergonomics, mirrored from a descriptor the server sends —
> and regroups the account plan, which is presentation.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/settings/utils/` | `server/src/domains/settings/utils/inputLimits.js` | C | The limits descriptors (`PROPERTY_LIMITS`, `PLATFORM_LIMITS`), `parseBoundedNumber(value, limits)` → `{ value }` or `{ error }`, and `limitMessage(limits)` (rules 1, 5, 6, 8). Pure. |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/utils/propertyValidation.js` | T | Rules 9–11 (day counts, changed-only), 24–26 (pool mode, order, missing bound), 45–47 (stored value completes a lone bound; the pair is judged on change). |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/poolSeason.js` | C | `resolvePoolSeason(body)` → stored bounds; `poolSeasonModeOf(start, end)` (rules 23–24). Pure. |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/propertiesModel.js` | T | Writes the bounds from `resolvePoolSeason`; `delayOf` writes the validated value within the same bounds and falls back to the stored one only for an absent or refused field (rules 12, 45, 48); exposes `poolSeasonMode` + `limits` on read. |
| `server/src/domains/catalogue/controllers/` | `server/src/domains/catalogue/controllers/propertiesController.js` | T | New `limits` handler behind `GET /properties/limits` (rule 8). |
| `server/src/domains/catalogue/routes/` | `server/src/domains/catalogue/routes/properties.js` | T | One line: `GET /limits`. |
| `server/src/domains/calendar/controllers/` | `server/src/domains/calendar/controllers/platformsController.js` | T | Legacy `setCommission` refuses (rule 30); `planRow` reads `PLATFORM_LIMITS` (rules 28–29); `listSettings` adds `limits` (rule 31). |
| `server/src/domains/calendar/models/` | `server/src/domains/calendar/models/platformsModel.js` | T | `setCommissionPercent` refuses (returns `null`) outside 0–99.99, never clamps (rule 48). |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/socialLinks.js` | C | `SOCIAL_NETWORKS` catalogue, `validateSocialLinks(list)` (rules 36–37), `instagramUrlOf(list)` (rule 42), `mergeLegacyInstagram(list, url)` (rule 43), `renderSocialLinks(list, lang)` (rule 39). Pure. |
| `server/src/domains/settings/controllers/` | `server/src/domains/settings/controllers/settingsController.js` | T | `EMAILS_FIELDS` gains `socialLinks` (JSON, validated); keeps writing `instagramUrl` (rule 42); legacy `instagramUrl` input mapped (rule 43). |
| `server/src/domains/settings/models/` | `server/src/domains/settings/models/settingsModel.js` | T | `socialLinks` in the readable/writable columns. |
| `server/src/domains/settings/utils/` | `server/src/domains/settings/utils/settingsResponse.js` | T | Returns `emails.socialLinks` (parsed) and `emails.socialNetworks` (catalogue). |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/stayContentContext.js` | T | `instagramParagraph` built from `socialLinks` via `renderSocialLinks` (rule 39); falls back to `instagramUrl` when the column is absent (minimal test DB). |
| `server/src/domains/emails/utils/` | `server/src/migrations/socialLinksMigration.js` | C | Rule 41, idempotent, guarded by a `migrations` row (`social_links_from_instagram_v1`), the pattern of `balance_days_before_30_v1`; called from `server/src/database.js` after `applyGuestEmailSequenceSchema`. |
| `server/src/domains/emails/utils/` | `server/src/migrations/steps/guestEmailSequenceSchema.js` + `server/src/database.js` | T | `app_settings.socialLinks TEXT NOT NULL DEFAULT '[]'` is added next to `instagramUrl` (same idempotent `addColumns`); `server/src/database.js` calls the migration. |
| `server/src/middleware/` | — | — | (none) |
| `server/src/scheduledTasks.js` | — | — | (none) |
| `server/src/plugins/accounting-export/` | — | — | (none — rule 33) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/` | `client/src/components/BoundedNumberField.jsx` | C | Rules 1–7. Generic, JSDoc'd. |
| `client/src/utils/` | `client/src/utils/numberInput.js` | C | `stripMinus`, `parseLocaleNumber`, `limitMessage(limits)` (mirrors the server text from the descriptor). Shared with `BoundedNumberField`; `QuantityField` may adopt `parseLocaleNumber` later. |
| `client/src/components/property/` | `client/src/components/property/PropertyPaymentTab.jsx` | T | The four numbers → `BoundedNumberField` with `limits` from the payload; helper of rule 14. |
| `client/src/components/property/` | `client/src/components/property/PropertyStayTab.jsx` | T | Pool: switch + `SegmentedSelect` (Toute l'année / Saison) + the two `MonthDayField`s; sends `poolSeasonMode` (rules 22–27). |
| `client/src/pages/` | `client/src/pages/PropertyDetail.jsx` | T | Loads the limits (`api.getPropertyLimits`), carries `poolSeasonMode` in the form; drops `poolOpen`. |
| `client/src/pages/settings/` | `client/src/pages/settings/PlatformsSettingsPage.jsx` | T | Commission and payout cells → `BoundedNumberField` (rules 28–29). |
| `client/src/components/` | `client/src/components/SocialLinksField.jsx` | C | Specific to the e-mail settings: rows of network `Select` + a plain `TextField` URL (the helper line carries only the server's error) + up/down/remove, « Ajouter un réseau » (rules 35, 38). A network already used is disabled in the other rows' pickers. |
| `client/src/components/` | `client/src/components/SettingsEmailContentSection.jsx` | T | Replaces « Lien Instagram » by `SocialLinksField`. |
| `client/src/hooks/` | `client/src/hooks/useSettingsForm.js` | T | Carries `socialLinks` (array) and its indexed errors; `instagramUrl` and `socialNetworks` are read-only for the page. |
| `client/src/plugins/accounting-export/` | `client/src/plugins/accounting-export/PlatformAccountsPage.jsx` | T | One « Comptes » card, groups of rule 32. |
| `client/src/plugins/accounting-export/` | `client/src/plugins/accounting-export/accountGroups.js` | C | The presentational group map (key → group, order). |
| `client/src/services/catalogueApi.js` | — | T | `getPropertyLimits`. |
| `client/src/constants/` | — | — | (none — bounds and networks come from the server) |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `PageActionBar`, `HelpedTextField`, `MonthDayField`, `SegmentedSelect`, `FormDialog`/`ConfirmDialog`, `ErrorAlert`, `useToast` | Unchanged contracts. |
| **Created (new generic)** | `BoundedNumberField` | Not `QuantityField`: that one *clamps* by design (a quantity of 0 would drop a fiche line) and carries steppers; this one *refuses* and mirrors a server descriptor. Next consumers already visible: the property tariff numbers, payout days, tourist-tax rates, the hourly resource minutes, the linen stock. |
| **Specific (kept feature-local)** | `SocialLinksField`, `client/src/plugins/accounting-export/accountGroups.js` | One settings list / one plugin page's layout. |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/api/properties/limits` | — | `{ depositDueDays: { min: 0, max: 30, integer: true, unit: 'jours' }, balanceDaysBefore: {…max 60}, cancelAfterBalanceDueDays: {…max 60}, depositPercent: { min: 1, max: 99, decimals: 2, unit: '%', message } }` | New (read-only, any user): serves a new property's form too. |
| GET | `/api/properties/:id` | — | `{ …, poolSeasonMode }` | Added field only. |
| PUT/POST | `/api/properties[/:id]` | `{ …, depositDueDays, balanceDaysBefore, cancelAfterBalanceDueDays, poolSeasonMode?, poolSeasonStart?, poolSeasonEnd? }` | 400 `{ error: 'PROPERTY_INVALID', errors: { depositDueDays: 'Entre 0 et 30 jours.', poolSeasonEnd: 'La fermeture suit l\'ouverture.' } }` | Multipart strings parsed. |
| GET | `/api/platforms/settings` | — | `{ platforms, limits: { commissionPercent: { min: 0, max: 99.99, decimals: 2, unit: '%' }, payoutDueDays: { min: 0, max: 365, integer: true, unit: 'jours' } } }` | Rule 31. |
| PUT | `/api/platforms/:id/commission` | `{ commissionPercent }` | 400 `{ error: 'Entre 0 et 99,99 %.' }` | Rule 30 (legacy, refuses). |
| GET | `/api/settings` | — | `{ emails: { googleReviewUrl, instagramUrl, socialLinks: [{ network, url }], socialNetworks: [{ value, label }] } }` | `instagramUrl` kept (read-only meaning). |
| PUT | `/api/settings` | `{ emails: { socialLinks: [{ network, url }] } }` (or legacy `instagramUrl`) | 400 `{ errors: { 'socialLinks.1.url': 'Lien d\'un autre réseau.' } }` | Rules 37, 43. |

All endpoints keep their existing auth (admin; Plan comptable admin + accountant).

---

## 5. Data model

| Change | Detail |
|---|---|
| `app_settings.socialLinks TEXT NOT NULL DEFAULT '[]'` | JSON array `[{ network, url }]`. Added by an idempotent `ALTER TABLE` guarded on `PRAGMA table_info`. |
| Migration `social_links_from_instagram_v1` | Rule 41: once, when `socialLinks = '[]'` and `instagramUrl <> ''`. Re-running is a no-op. |
| `properties.*` | **No change.** Pool « all year » is `01-01`/`12-31` in the existing columns; day counts keep their columns and values. |

**Data impact:** no value is rewritten. The only write is the social-links copy, which preserves the URL
verbatim and keeps `instagramUrl` (rule 42) — a rollback renders the same e-mail. Stored out-of-range day
counts are left alone (rule 11).

---

## 6. UI / UX

Interactive mockups: [docs/specs/2026-10-28-settings-input-guards.html](../../docs/specs/2026-10-28-settings-input-guards.html)
(desktop and 390 px, every refusal state reachable by typing).

### 6.1 `BoundedNumberField` states

| State | Look | Helper |
|---|---|---|
| Idle | MUI outlined, unit as end adornment (« jours », « % ») | the field's own helper |
| Minus typed | sign removed, border honey 2 s | « Positif uniquement. » (2 s) |
| Non-number on blur / Enter | previous value back, short honey pulse | « Nombre attendu. » (2 s) |
| Out of range / decimal in whole field | red border, `aria-invalid` | « Entre 0 et 30 jours. » / « Nombre entier de jours. » (until fixed) |
| Server 400 after Enregistrer | same red state | the server's message |

Motion: the pulse is a 160 ms border-colour transition; `prefers-reduced-motion` keeps the colour, drops
the transition. No shake.

### 6.2 Screens

- **Logement › Paiement & caution.** Same two cards. Acompte on: « % acompte » and « Acompte (jours après
  réservation) » side by side (`sm+`), stacked on `xs`. Solde & caution: Solde, Annulation, Caution.
- **Logement › Séjour › Piscine.** Switch; on → `SegmentedSelect` « Toute l'année | Saison »; Saison →
  « Ouverte du » / « Au » side by side (`sm+`), stacked on `xs`.
- **Paramètres › Plateformes.** Unchanged table (`lg`) / cards (`xs`); the commission and payout fields
  behave per §6.1.
- **Paramètres › Emails & notifications › Contenu des mails.** « Lien d'avis Google » then « Réseaux
  sociaux »: one row per link — network select (120 px), URL field (flex), ↑ ↓ ✕ icon buttons (44 px).
  « Ajouter un réseau » text button; disabled at 8 or when every network is used. Empty list: the button
  alone, helper « Proposés dans le mail de remerciement (J+1). » On `xs` each row stacks: select + icons on
  one line, URL full width below.
- **Plan comptable.** « Comptes » card: three groups with a small uppercase-free sub-heading
  (`subtitle2`, `text.secondary`), two-column grid on `sm+`, one on `xs`; then « Par plateforme ».

`PageActionBar` actions are unchanged on every touched page (Save / Cancel as today).

---

## 7. Test plan

Every new rule is cited by at least one test (`check-spec-coverage`).

### Server unit tests (`server/src/tests/`)

| File | Cases | Rules |
|---|---|---|
| `settings-input-guards-limits.unit.test.js` | 9 — descriptors, bounds inclusive, comma/dot, non-numbers, integer vs decimal, message per descriptor | 1, 5, 6, 8 |
| `settings-input-guards-property-days.unit.test.js` | 13 — each field in and out of bounds; deposit off skips; stored 90 untouched passes, edited to 91 refused; absent field keeps the default; one message per field | 9–13, 45 |
| `settings-input-guards-deposit-at-booking.unit.test.js` | 6 — 0 days = booking day; rule 47 cap; nothing blocked; platform never concerned; devis ignores the delay; website payment converts | 15, 21 |
| `settings-input-guards-pool-season.unit.test.js` | 13 — allYear / none / legacy dates / mode derived; order, equal, missing bound, unknown mode; J-7 overlap all year incl. New Year | 22–27, 46–47 |
| `settings-input-guards-platform-commission.unit.test.js` | 6 — bulk refusals write nothing, comma accepted, payout message, legacy PUT refuses, limits in GET | 28–31, 48 |
| `settings-input-guards-social-links.unit.test.js` | 24 — migration (copy / empty / idempotent / odd URL / no column), catalogue, hosts, each message, 8 max, trim and drop, order, instagramUrl sync, legacy merge, J+1 golden FR/EN, no link, several links, template identities, nowhere else | 35–44, 49 |
| `property-document-fields.unit.test.js` | 2 — repeated, bracketed, foreign and long fields refused with no row and no file left; the page's uploads land | 63 |
| `property-email-facts-shape.unit.test.js` | 3 — PUT refusals move nothing, POST refusals create nothing, the page's and a JSON caller's values save | 64 |

### Client unit tests (Vitest)

| File | Cases | Rules |
|---|---|---|
| `components/__tests__/BoundedNumberField.input-guards.test.jsx` | 23 | 1–7, 50 |
| `components/property/__tests__/PropertyPaymentTab.day-bounds.test.jsx` | 5 | 9–14 |
| `components/property/__tests__/PropertyStayTab.pool-mode.test.jsx` | 10 | 22–27, 50 |
| `pages/__tests__/PropertyDetail.limits-loading.test.jsx` | 2 | 8, 50 |
| `pages/settings/__tests__/PlatformsSettingsPage.commission-guard.test.jsx` | 4 | 28–29 |
| `components/__tests__/SocialLinksField.test.jsx` | 11 | 35–38, 50 |
| `pages/settings/__tests__/EmailSettingsPage.social-links.test.jsx` | 2 | 35, 37, 42 |
| `plugins/accounting-export/__tests__/PlatformAccountsPage.account-groups.test.jsx` | 6 | 32–34, 50 |

### E2E (Playwright)

`e2e/specs/settings/settings-input-guards.spec.js` — 2 flows: property days `-5` → `5`, `45` → red → the
server refuses the save; Plateformes commission `abc` → blur → previous rate back.

### Manual UI verification

At 390 / 900 / 1280 px: each §6.1 state on the payment tab; a 0-day acompte reads « à la réservation » on the fiche; pool Toute l'année → reload keeps it; three social links reordered, J+1
preview reflects the order; Plan comptable reads as one list.

---

## 8. Out of scope

- The Plateformes page slowness (`inte-performance` spec).
- Any blocking tied to a 0-day acompte (409, dialog, « option » state) — A1 decided label only.
- A pool season crossing the New Year.
- Social links on the website footer / public API, link icons in the e-mail.
- Bounding other numeric settings (tariffs, linen, resources): they adopt `BoundedNumberField` when touched.
- Rewriting stored out-of-range delays.

## 9. Open questions

None open.

**Resolved 2026-10-28 (Adrien):**
- **A1 — 0 deposit days on the operator's paths → label only.** « Due on the booking day », no 409, no
  dialog; rules 16–20 withdrawn, lot 5 reduced to the label.
- **A2 — Out-of-range number → refuse** (rule 5), never clamp.
- **A3 — Two or more social links → one line per link** « Instagram : https://… » (rule 39).
- **A4 — Last-minute stay at 0 days → moot** (no guard exists after A1).

---

## 10. Implementation progress

Implemented 2026-10-28 on `feature/settings-input-guards`, one commit per lot.

| Lot | Content | State |
|---|---|---|
| 1 | Shared contract (`inputLimits`, `BoundedNumberField`) + property delays 0–30 / 0–60 | Done |
| 2 | Pool: off / « Toute l'année » / « Saison », order check, persisted switch | Done |
| 3 | Plateformes: commission and payout fields, legacy PUT refuses | Done |
| 4 | Plan comptable: one grouped « Comptes » card (`accountGroups.js`, data-driven) | Done |
| 5 | Social links: list, catalogue, migration, J+1 expansion, golden test | Done |

Deviations from the first draft, recorded where they apply: the limits of a property come from
`GET /api/properties/limits` (a new property has no payload to carry them); `socialNetworks` rides in the
`emails` group of `GET /api/settings`; no `depositDueLabel` helper (rule 15 note). `GET /platforms/settings`
carries a `message` on `payoutDueDays` so the field reads the sentence the server always used.
