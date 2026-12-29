# Purchase reminder — a push two days before an option that must be bought

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/purchase-reminder-push` |
| **Created** | 2026-12-29 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary** | `docs/specs/option-purchase-reminder.html` |

---

## 1. Context

An aperitif board (« Planche ») or a meal (« Le repas des trappeurs ») is sold with a stay or with a bath session
booked outside a stay. The operator has to buy it beforehand, and nothing reminds them.

In production on 2026-12-29: the meal is a planning-card option, its lines carry dates and times
(`reservation_options.cardOccurrences`); the five boards have no planning card, so a board sold with a stay has no
serving date. On an outside session, both are lines of the visit's sale (`standalone_sale_lines`), dated by the session.

## 2. Goal

Two days before a board or a meal is due, the operator's phone says what to buy, for whom and for which day.

## 3. Functional rules

### 3.1 Which articles
1. An option gains the switch **« Rappel d'achat 2 jours avant »** (`options.purchaseReminder`, OFF by default),
   offered on manual options only (no `autoOptionType`): breakfast has its own push.
2. At install the switch is turned ON for the live manual options of the category « Restauration » (in production: the
   five boards and the trappers' meal). This happens once; a switch turned off later stays off.

### 3.2 Which day
3. **Stay, line with moments** (`cardOccurrences`): each date with at least one moment not ticked « fait ».
4. **Stay, line without moments** (a board, or a card option « à planifier »): the **arrival day**, even when the stay
   holds a bath session.
5. **Bath session outside a stay**: the session's day.
6. Counted: `kind = 'reservation'`, not cancelled; sessions not marked no-show; sale lines neither cancelled nor marked
   « non pris ». A line that is offered or paid by a gift voucher counts: it must be bought all the same. A devis never counts.

### 3.3 When
7. The push leaves at **09:00, two days before** the day of rules 3-5 (process clock, `Europe/Paris`).
8. **Sold later than that** → at the next pass (within a minute), as long as the day itself is not over. A line
   without moments sold during the stay is announced at once too, for « aujourd'hui », until the departure day.
9. **Restart**: a reminder due while the server was down leaves at the next pass. Unlike arrivals, the first pass after
   boot is not silent: a lost reminder means a missing board, and rule 10 already prevents repeats. A send that
   reached no device (network down) is tried again at the next pass; with nobody subscribed it counts as done.
10. Each article is announced **once** per reservation (or session) and day. An article added after the push gets a push
    naming that article only. A stay moved to other dates is a new day: it is announced again.
11. A changed quantity on an article already announced does not push again.

### 3.4 The notification
12. **One push per reservation (or session) and day**, listing all its articles.
    - Title: « À acheter pour jeudi 31/12 » (« aujourd'hui », « demain » when it is).
    - Body: « Planche M × 1, Le repas des trappeurs × 4 — Dupont · Gîte »; a session shows the resource's name as the place.
    - The number: with moments, that day's moments, × people served for a per-person option; without, the line's quantity,
      or the people served for a per-person option. People served are those billed on the line (`billedUnits`), so a stay
      over several properties counts each property's own; the push then names each property (« Gîte + Estiva »).
    - Tap: `/reservations/:id`, or `/passages/:id` for a session.
13. Channel « Achats à prévoir » (`purchaseReminder`) in the notification settings, per user, ON by default.

**Edge cases:**
- Meals on two days of a stay → two pushes, each two days before its day.
- Board at arrival and meal the next day → two pushes.
- `hourly-resources` off → stays still notify, sessions do not.

---

## 4. Architecture

The core owns the rule (day, hour, text, once). The plugin only says which option lines its sessions hold.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| schema | `server/src/schema.sql` | T | `options.purchaseReminder`, table `purchase_reminder_log` |
| migrations | `server/src/migrations/purchaseReminderMigration.js` | C | Adds the column and, in that step only, turns it on (rule 2) |
| migrations | `server/src/migrations/steps/sinceInstalledRelease.js` | T | Runs the migration |
| models | `server/src/domains/catalogue/models/optionsModel.js` | T | Reads and writes the switch |
| models | `server/src/domains/catalogue/models/readViews.js` | T | Column in `read_options` |
| models | `server/src/domains/reservations/models/planningOptionCardsModel.js` | T | Exports the parsing of a line's moments |
| models | `server/src/domains/emails/models/pushSubscriptionsModel.js` | T | The channel's per-user preference |
| models | `server/src/domains/reservations/models/purchaseReminderLinesModel.js` | C | The stays' flagged lines with their day (rules 3, 4, 6) |
| models | `server/src/domains/emails/models/purchaseReminderLogModel.js` | C | Owner of `purchase_reminder_log` |
| utils | `server/src/domains/emails/utils/purchaseReminderPushRunner.js` | C | Due articles, grouping, text; sends through `server/src/domains/emails/utils/scheduledPushPass.js` |
| utils | `server/src/domains/emails/utils/pushChannels.js` | T | The core channel (rule 13) |
| ports | `server/src/domains/settings/ports/pluginHost.js` | T | `optionPurchases(window)` |
| scheduled | `server/src/scheduledTasks.js` | T | Per-minute pass, its own in-progress guard |
| plugin SDK | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js`, `server/src/plugins/sdk/coreServices.js` | T | `ctx.optionPurchases(({ from, to }) => [{ key, optionId, quantity, date, client, place, url }])`; the core names the article and keeps the flagged ones; a source that throws is logged and skipped |
| plugin | `server/src/plugins/hourly-resources/optionPurchases.js` | C | The option lines of the outside sessions of the window |
| plugin | `server/src/plugins/hourly-resources/index.js` | T | Declares the source |

`docs/architecture/model.mjs` maps the new files. Fragments: `changelog.d/`, `versions.d/` for `sdk` and `hourly-resources`.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| pages | `client/src/pages/options/OptionEditorPanel.jsx` | T | The switch, in the « Planning » section |
| pages | `client/src/pages/options/optionForm.js` | T | Carries the field |

**Consumed:** the MUI `Switch` + `FormHelperText` pair the panel already uses. **Created:** none. The notification
settings card renders the served channel list as is.

### 4.3 API contract

| Method | Endpoint | Change |
|---|---|---|
| GET / POST / PUT | `/api/options`, `/api/options/:id` | `purchaseReminder` (0/1); absent from a write = unchanged |

## 5. Data model

- `options.purchaseReminder INTEGER NOT NULL DEFAULT 0`.
- `user_push_prefs.purchaseReminder INTEGER NOT NULL DEFAULT 1` (rule 13).
- `purchase_reminder_log (source, sourceId, optionId, date, sentAt, UNIQUE (source, sourceId, optionId, date))`,
  `source` = `stay` or the plugin's id. Rows are kept: a few per week.

No existing row is changed except the switch of rule 2.

## 6. UI / UX

Option editor, section « Planning », under « Afficher une carte dans le planning »: switch « Rappel d'achat 2 jours
avant », help « Notification à 09:00, deux jours avant le repas, la séance ou l'arrivée. » Same layout on `xs`, `md` and
`lg`: the panel is already full-width on a phone. No page is added, so no action bar changes.

## 7. Test plan

**Server (one file per subject):**
- runner: 08:59 nothing, 09:00 sends; late sale; past day silent; once only; added article alone; moved stay; first pass
  after boot sends; two dates → two pushes; several articles → one push; text and links;
- stay lines: moments, « fait », no moments → arrival, devis and cancelled excluded, switch off;
- outside sessions: paid online, sold with a gift voucher, no-show, cancelled and « non pris » lines, plugin off;
- migration: the category's manual options only, replay keeps a switch turned off;
- options model: the switch round-trips, absent = unchanged.

**Client:** the switch shows on a manual option, not on breakfast, and is saved.

**Manual:** desktop and phone width of the editor; a real push on a phone after install.

## 8. Out of scope

- A delay or an hour set per option: two days and 09:00 are fixed.
- A shopping list screen, a « bought » tick, stock.
- Free-text lines typed on a fiche (`reservation_custom_options`).

## 9. Open questions

None.

**Resolved (2026-12-29):** switch per option; undated board = arrival day; 09:00; one push per reservation. A sale made
less than two days ahead pushes at once, evenings included (rule 8).
