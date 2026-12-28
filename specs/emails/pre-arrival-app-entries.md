# Pre-arrival mails name what the guest has to enter in the stay app

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/pre-arrival-app-entries` |
| **Created** | 2026-12-28 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

Since 4.38.0 the guest assigns the sleepers to the lodging's bed plan in the stay app, until the end of the third day before the arrival (`specs/guest-app/guest-app-party-and-beds.md` rule 27), and books a cot there (`specs/guest-app/guest-app-baby-bed-offer.md`). The mails sent before the arrival do not say so: the J-7 still states the beds as the fiche counts them and asks for a reply by mail (« Si une autre installation vous convient mieux, dites-le nous »), and offers the cot as something the house installs on request. A guest who never opens the app before D-3 finds the bed plan closed.

Release 4.39.0, being cut while this spec is written, rewrites one line of the confirmation (« Montant total du séjour (taxe de séjour incluse) », #1458, stored templates migrated by `server/src/migrations/quoteTotalWithTouristTaxMigration.js`). This change leaves that line alone, branches from a `master` that holds #1458, and replaces no stored template body.

## 2. Goal

The confirmation and the J-7 tell the guest what is theirs to enter in the stay app before the arrival — the beds, with their closing date, and the cot — and never ask again for what is already entered. The Airbnb scheduled messages, which stand for these mails on a channel with no address, carry the same request.

## 3. Functional rules

1. The stay app's plugin declares the state of the stay's bed plan to the mails, per reservation: `toFill` (the lodging has a bed plan, the stay has bed linen, the freeze is not reached, and at least one traveller or cot is still to place — never validated, or validated then travellers added), `done` (same, everyone placed), or none (no plan, no linen, frozen, plugin inactive, or no stay link of the app's own). It also gives the last open day (rule 27 of the party-and-beds spec) and whether the app offers a cot to this stay (rule 1 of the baby-bed-offer spec).
2. **J-7 — beds.** `bedsParagraph` becomes, by that state:
   - `toFill` → text `beds.planToFill`: « Qui dort où ? Répartissez vos voyageurs dans les chambres depuis votre application de séjour, avant le {{date}} au soir : nous ferons les lits d'après votre répartition. {{stayAppUrl}} »
   - `done` → text `beds.planDone`: « Nous préparerons les lits d'après votre répartition : {{bedConfig}}. Vous pouvez encore la modifier dans l'application jusqu'au {{date}} au soir. » — a reminder, never a request.
   - none → today's `beds.made` / `beds.linenNotIncluded`, unchanged.
   `{{date}}` is the last open day in the mail's language, without the year (« 24 décembre », « 24 December »).
3. **J-7 — cot.** When the app offers a cot to the stay, `babyParagraph` is the text `baby.offerInApp`: « Pour le plus petit, un lit bébé avec son linge se réserve dans votre application de séjour{{#if hasPrice}} ({{price}} pour le séjour){{/if}} : de quoi laisser le lit parapluie à la maison. » Otherwise today's `baby.booked` / `baby.offer`.
4. **Confirmation.** A new paragraph `bedPlanParagraph` (flag `hasBedPlanParagraph`), filled only in the state `toFill`, text `beds.planAnnounce`: « Les couchages (qui dort où) sont à indiquer dans l'application séjour, au plus tard le {{date}}. » The default template places it as a list line right after `stayHoursParagraph`; a stored template is never rewritten (rule 7).
5. **J-2.** Unchanged: the beds are closed since D-3 and the arrival time is already asked there.
6. **Airbnb scheduled messages** (`specs/platforms/airbnb-scheduled-messages.md` rules 6-8) are written once per property, not per stay. For a property with a bed plan in the Studio whose bed linen is provided by default, the J-7 message's `bedsParagraph` and the confirmation message's `bedPlanParagraph` are the text `beds.planGeneric`: « Qui dort où ? Répartissez vos voyageurs dans les chambres depuis votre application de séjour, au plus tard trois jours avant votre arrivée : nous ferons les lits d'après votre répartition. » Neither is listed in `leftOut` then. Any other property: as today (left out).
7. The five texts are entries of the stay-text catalogue: editable on « Textes des emails » with their English version, previewed like the others. No boot migration: the J-7 templates already place `bedsParagraph` and `babyParagraph`; the confirmation line reaches production's stored template by an operator edit after the installation (release queue).
8. The English versions: `beds.planToFill` « Who sleeps where? Place your party in the bedrooms from your stay app by the evening of {{date}}: we will make up the beds from your plan. {{stayAppUrl}} » · `beds.planDone` « We will make up the beds from your plan: {{bedConfig}}. You can still change it in the app until the evening of {{date}}. » · `baby.offerInApp` « For the little one, a baby cot with its linen can be booked in your stay app{{#if hasPrice}} ({{price}} for the stay){{/if}}: you can leave the travel cot at home. » · `beds.planAnnounce` « The sleeping arrangements (who sleeps where) are to be entered in the stay app, by {{date}} at the latest. » · `beds.planGeneric` « Who sleeps where? Place your party in the bedrooms from your stay app, three days before your arrival at the latest: we will make up the beds from your plan. »

**Edge cases:**
- A J-7 queued late (booking taken inside the week) after the freeze → state none → today's sentences.
- A stay with a bed plan but no bed linen → none: the app shows no plan either (party-and-beds rule 13).
- A cot booked in the app after the beds were validated → `toFill` again in the mail (the cot is to place); the app's home card keeps counting travellers only (party-and-beds rule 15), unchanged here.
- Bed linen « by default » in rule 6 is the property's own answer (`bedLinenProvided`), else its offered bed-linen option default — the test the real mails use.
- Plugin `guest-app` inactive → every new token empty, every new flag false; the mails read as before.
- The freeze stays at D-3 23:59 Europe/Paris (confirmed 2026-12-28) and the home card stays removed after it (rule 27 as amended by #1450).

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin utils | `server/src/plugins/guest-app/emailContext.js` | T | New token `bedPlanDeadline` (`YYYY-MM-DD`) and flags `hasBedPlanToFill`, `hasBedPlanDone`, `hasBabyBedInApp`, from facts given by the caller |
| plugin | `server/src/plugins/guest-app/index.js` | T | `emailEntries(reservationId)` (bed plan state and cot offer, feeding the e-mail context only for a stay with the app's own link); the `stayCodeLink` provider gains `hasBedPlan(propertyId)` for rule 6 |
| plugin controllers | `server/src/plugins/guest-app/controllers/bedPlanController.js`, `server/src/plugins/guest-app/controllers/babyBedController.js` | T | `emailStateOf(stay)` reuses the page's own context (plan, linen, freeze, assignment); `offeredTo(stay)` reuses the home card's rule |
| plugin SDK | `server/src/plugins/sdk/createContext.js` | T | The `stayCodeLink` provider may also answer `hasBedPlan(propertyId)` (optional member, documented: an addition to the SDK, fragment `versions.d/sdk--added--pre-arrival-app-entries.md`) |
| core utils | `server/src/domains/emails/utils/emailContextBuilder.js` | T | Passes the plugin's bed-plan state, deadline and cot flag to `buildStayContent` |
| core utils | `server/src/domains/emails/utils/stayContentContext.js` | T | Rules 2-4: composes `bedsParagraph`, `babyParagraph`, `bedPlanParagraph` |
| core utils | `server/src/domains/reservations/utils/stayTextCatalogue.js` | T | The five texts of rules 2-4, 6 and 8 |
| core utils | `server/src/domains/emails/utils/templateTokens.js` | T | `bedPlanParagraph` / `hasBedPlanParagraph` (confirmation) |
| core utils | `server/src/domains/emails/utils/guestEmailSequenceTemplates.js` | T | Default confirmation places `bedPlanParagraph` after `stayHoursParagraph` (FR and EN) |
| core utils | `server/src/domains/emails/utils/platformListingMail.js` | T | Keeps `bedsParagraph` / `bedPlanParagraph` (instead of leaving them out) when the caller's flag `hasBedPlanGeneric` is set |
| plugin | `server/src/plugins/airbnb-intake/scheduledMessages.js` | T | Rule 6: passes `hasBedPlanGeneric` when the link provider says the property has a bed plan; the core adds the linen-by-default test and writes `beds.planGeneric` |

**Notes:** no route, no model, no SQL. Versions: fragments in `versions.d/` for `guest-app`, `airbnb-intake` and `sdk` — never a version.

### 4.2 Client side (`client/src/`)

None. « Textes des emails » lists the catalogue as the server gives it.

**Component reuse declaration:** nothing consumed or created.

### 4.3 API contract

Unchanged.

## 5. Data model

No schema change. **Data impact:** none; stored templates and stored texts are not rewritten.

## 6. UI / UX

No screen changes. The five texts appear on « Textes des emails » under « Confirmation » and « J-7 », desktop and mobile alike, through the existing list.

## 7. Test plan

### Server unit tests

- `server/src/tests/pre-arrival-app-entries.unit.test.js`: `buildStayContent` — `toFill` (request with date and link, FR and EN), `done` (reminder with `bedConfig`), none (today's sentence), cot offered in the app with and without a price, `bedPlanParagraph` only in `toFill`.
- `server/src/plugins/guest-app/tests/guest-app-email-bed-plan.unit.test.js` : the state from the plan, the linen, the assignment and the freeze (open, partial after an addition, done, frozen, no plan).
- `server/src/plugins/airbnb-intake/tests/scheduled-messages-bed-plan.unit.test.js` : the generic sentence for a property with a plan and linen by default, nothing listed in `leftOut`; left out otherwise.

### Manual UI verification

- « Textes des emails »: the five texts listed and editable, previews of the J-7 in the three states, on a phone (≤ 600 px) and on desktop.
- « Créer un email » on a stay with an open bed plan: the J-7 asks; after validating the plan in the app, it reminds.

## 8. Out of scope

Naming the travellers page or the arrival time in the J-7 (not chosen); a drawn plan on the fiche (the text block of party-and-beds rule 30 is enough); moving the freeze; rewriting production's stored templates by migration; a reminder push or a second mail before the freeze.

## 9. Open questions

Resolved 2026-12-28: confirmation + J-7 only; beds and cot only; reminder when already entered; Airbnb messages in the same lot; freeze kept at D-3; fiche block kept as text.
