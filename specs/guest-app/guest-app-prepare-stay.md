# Guest app — « Préparer votre séjour »

| Field | Value |
|---|---|
| **Status** | Draft |
| **Branch** | `feature/guest-app-prepare-stay` (this spec); the code goes in the `guest-app` plugin's repository, same branch name |
| **Created** | 2026-12-31 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for decision** | [`docs/specs/guest-app-prepare-stay.html`](../../docs/specs/guest-app-prepare-stay.html) |

---

## 1. Context

- Before arriving, guests ask what is on site and what to pack. The J-7 and J-2 e-mails say part of it (luggage, coffee machine); the listings promise a
  « kit de démarrage offert » that neither the e-mails nor the app describe.
- The app's home says nothing about packing. Its « Venir au domaine » card (`guest-app-come-to-estate.md`) shows from J-2.
- The app has no web push to guests: a guest « notification » is a home card (`guest-app-come-to-estate.md` rule 1).

## 2. Goal

In the days before the arrival, the guest reads in the app what is waiting in the lodging and what to bring. The operator writes every word in the Studio,
per lodging. The card gives way to « Venir au domaine » two hours before the arrival.

## 3. Functional rules

1. The notification is a home card, « Préparer votre séjour ». No web push.
2. It shows from **J-N 00:00** Europe/Paris (`daysBefore`, 1 to 30, 7 by default) to a `preArrival` or `stay` session of a live stay.
3. It goes **H hours before the planned arrival** (`hoursBefore`, 0 to 24, 2 by default; a real duration, DST-safe). At exactly that instant it is gone.
   The planned arrival is the stay's own hour: the one the guest gave, else the lodging's check-in time. When it changes, the end follows.
4. An arrival already validated (SAS, or check-in ticked) ends it at once.
5. « Venir au domaine » keeps its own window (J-2): the J-2 e-mail opens the app on it, and a guest far away leaves well before H-2. While both show,
   « Préparer votre séjour » is above it; at H-2 « Venir au domaine » takes its place. _(open question 2)_
6. The card holds the title, one sentence (`intro`) and a button, « Voir la liste », which opens a sheet with up to three titled lists: « Sur place »,
   « À emporter », « Bon à savoir ». An empty list is not drawn. _(open question 1)_
7. Texts are French and English. A line without English shows its French.
8. No line in any list → no card, whatever the switch says. The plugin ships no text: lodging facts are the operator's.
9. The server decides; `/me` carries the card or not (`prepareStay`). It works offline from the cached `/me`.
10. A demo session shows it in its before-arrival moment, whatever the dates.
11. Outside bath sessions (« Mon bain ») do not have it.

### Studio

12. The module « Préparer votre séjour » (on by default, no tile) switches the card per lodging, in the « Modules » screen.
13. Each lodging gets a screen « Avant l'arrivée »: the two durations, the sentence, and the three lists (20 lines at most each, 200 characters at most per
    text, French required). Refusals are said under the field, in the server's words.

**Edge cases:**
- Booked inside the window → shown at once. Booked less than H hours before the arrival → never shown.
- Arrival hour moved later after the card went → it comes back until the new H-2.
- A line that depends on the booking (towels) is worded for both cases; the card has no per-booking condition.

## 4. Architecture

### 4.1 Server side (`guest-app` plugin repository)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| utils | `server/src/plugins/guest-app/prepareStay.js` (planned) | C | Pure: window (rules 2-4) and card view (rules 6-8) |
| utils | `server/src/plugins/guest-app/modules.js` | T | The `prepareStay` module, card only |
| studio | `server/src/plugins/guest-app/studio/placeScreens.js` | T | The « Avant l'arrivée » screen, from the existing `number`, `bilingualText` and `rows` fields |
| models | `server/src/plugins/guest-app/models/lodgingsModel.js` | T | Reads and saves the values of the screen |
| controllers | `server/src/plugins/guest-app/controllers/sessionController.js` | T | `prepareStay` on `/me` |
| wiring | `server/src/plugins/guest-app/index.js` | T | Builds the card from the stay, its marks and the lodging |

### 4.2 Client side (guest app, in the plugin)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| components | `server/src/plugins/guest-app/apps/guest/src/components/PrepareStayCard.jsx` (planned) | C | The card and its sheet |
| pages | `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx` | T | Places it above « Venir au domaine » |

**Component reuse:** consumed `BottomSheet`, the « Couchages » card's styles; the Studio needs no new component (`RowsField`, `BilingualTextField`, `NumberField`).
`docs/architecture/model.mjs` is updated if it maps the new files.

### 4.3 API

`GET /me` gains `prepareStay` (absent when nothing shows): `{ eyebrow, title, text, action, sections: [{ key, title, lines: [string] }] }`, in the session's language.

## 5. Data Model

No table, no migration. The screen's values live in the lodging's existing `guest_app_subject_values` JSON, key `prepareStay`:
`{ daysBefore, hoursBefore, intro: { fr, en }, onSite: [{ fr, en }], toBring: [{ fr, en }], goodToKnow: [{ fr, en }] }`.

## 6. UI / UX

- Card: the « Couchages » card's form, under the arrival-time card. One button, 44 px high at least.
- Sheet: the app's `BottomSheet`, three headed lists, scrolls inside itself on a small phone.
- Studio on a phone: the French and English of a line stack, as `RowsField` does today.

## 7. Test Plan

- Unit (`server/tests/guest-app-prepare-stay.unit.test.js` in the plugin): opens at J-N 00:00 Paris; gone at exactly H-2; follows a changed arrival hour; gone once the
  arrival is validated; empty lists → no card; English falls back to French; module off; demo.
- Unit: the Studio screen saves and reads back, refuses a missing French text and a duration out of range.
- Guest app: the card and its sheet; absent without `prepareStay`; above « Venir au domaine ».
- Manual: Studio then app, at phone and desktop width, light and night.

## 8. Out of Scope

- A real push to guests; per-booking conditions on a line; ticking lines off; changing the J-7 and J-2 e-mails.

## 9. Open Questions

1. Card + sheet, or the whole list on the home?
2. « Venir au domaine » from J-2 as today, or only from H-2?
3. From when: J-7, J-3, or the booking?
4. Capsule machine: which Nespresso system (Original or Vertuo)? The capsules are not interchangeable, and the texts on file only say « Nespresso ».
   The Gîtes de France listing says « dosettes Senseo ».
5. What the starter kit really contains. On file: bath mat, tea towel, coffee capsules; the dishwashing products are Adrien's (2026-12-31).
