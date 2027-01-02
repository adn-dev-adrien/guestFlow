# Finance — dashboard redesign of the Suivi financier

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/finance-dashboard-redesign` |
| **Created** | 2026-09-29 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (rule-by-rule money audit).** Rule 41 now names the platform penalty in the payout net (`reconciliation-assisted-matching.md` rules 23-31); the other rules match `financeModel` / `financeDashboardModel`.

Validation summary with the interactive mock-up: `docs/specs/2026-09-29-finance-page-redesign-v2.html`
(version 3). The earlier three-direction exploration is in
`docs/specs/2026-09-29-finance-page-redesign-proposals.html`. The visual finish after the first
release (rules 30-32: radii, ink banner, calendar graduations) is in
`docs/specs/2026-09-29-finance-dashboard-polish.html`. The UI/UX review of 2026-10-18
(`docs/rapports/2026-10-18-ui-ux-review.html`, rules 43-46) and its departures from that review's mock
are in `docs/specs/2026-10-19-finance-charts-phone-and-early-exercise.html`.

Supersedes the UI of the former `finance-exercise-overview-charts` spec (deleted 2026-11-26) (the « vue de l'exercice » block is
replaced by this page) and the layout sections of `finance-overview-rework.md`,
`finance-per-property-revenue-chart.md`, `finance-card-breakdown.md` and
`finance-upcoming-payments-table.md`. Their business rules — « total de séjour », attribution date,
element-by-element HT, settled / remaining-to-pay — are unchanged and reused.

---

## 1. Context

The Suivi financier grew one block at a time: two exercise cards, a du/au period with three cards,
« Revenu par logement », a « Répartition » pie, « Canaux de réservation », the « vue de l'exercice »
added in 3.6.0, the operational follow-up with four tabs, and a projection accordion. Each block has
its own window (exercise, du/au, global, a date) and several repeat the same figure. The page is long,
hard to read, and shows none of the figures a lodging operator steers by: occupancy, revenue per night
sold, comparison with last year, cost of each channel.

Adrien asked (2026-09-29) for a page that is pleasant to look at, taking accounting tools (Qonto,
Pennylane) as the visual reference and hotel/campsite software (Septeo, Mews, Cloudbeds) as the
reference for the figures. Three directions were mocked up; the retained design is direction A
(« banque ») with the green hero of direction C, iterated three times with Adrien.

## 2. Goal

One dashboard, one window, no duplicated figure: the operator picks an exercise, a month or dates and
optionally a logement, reads the essentials in the hero, and opens any detail table from its tile —
without losing anything today's page shows.

## 3. Functional rules

### 3.1 Window and filters

1. **One window drives the page**: *Exercice* (the selected exercise, default), *Mois* (a month of
   that exercise) or *Personnalisée* (du / au). The exercise selector stays; the month list is the
   selected exercise's months.
2. A *Personnalisée* window whose start is after its end, or with a missing date, is **refused**:
   message « La date de début doit précéder la date de fin. » / « Choisissez deux dates. », the page
   keeps the previous window. The server rejects it too (400).
3. **Logement filter**: « Tous les logements » (default) or one logement. It filters every figure,
   chart and table of the page, including the operational tiles.
4. Exercise, window kind, month, du / au and logement live in the URL (`?exercice=&periode=&mois=&du=
   &au=&logement=`), so the back button from a reservation restores the view.
5. Money follows the page's existing basis: Σ « total de séjour » (TTC, net of platform commission,
   caisse interne excluded), attributed by **attribution date**; HT element by element.

### 3.2 Hero (banner)

6. Shows the window's revenue, its HT, the number of stays, and « au <date> » while the window is
   running.
7. **Goal bar** — shown only on the *Exercice* window, with no logement filter, when a goal is set for
   that exercise (§3.8): « N % de l'objectif · reste X € » and « objectif Y € ». Capped at 100 % visually,
   the text keeps the real percentage.
8. Four figures that no tile repeats: **nuits vendues**, **taux d'occupation**, **revenu moyen par nuit
   vendue**, **part en direct**.
   > Reading of 2026-11-06 (review R3-4): six figures since the RevPAR spec — rule 55.
9. **Cumulative curve** of the window's revenue (weekly points past 62 days, daily below), current
   year solid; last year dashed **only when every month of the window is comparable** (§3.6).
   Otherwise the legend says the curve comes once the whole period has a year of history.
   Its graduations follow rule 30.
   > 2027-01-02: drawn **only when the page has no « Trésorerie de l'exercice »** (a plugin card selected:
   > bath, gift vouchers). Elsewhere that card, just below, draws the same cumulative money with last year's line
   > (`specs/planning/mobile-dashboard-exercise-cash.md` rules 18, 21-22), and the hero ends on its figures.
10. Hovering the curve shows the date, this year's cumulated revenue and, when drawn, last year's.

### 3.3 Faits marquants

11. Three short insights, written by the server in French, under the hero:
    - **best month** of the selected exercise (revenue, and last year's when comparable);
    - **commissions avoided by direct**: direct revenue × the average commission rate of the
      platforms over the window (commission ÷ gross, on platform stays whose commission is known);
      hidden when no platform stay has a known commission;
    - **late payments**: count and amount overdue, or « Aucun paiement en retard ».
    > 2026-10-18: late payments include the platforms' payouts (rule 34), a fourth insight names the
    > stays without an amount (rule 35), and the savings line is reworded (rule 36).
    > 2026-10-19: the best month is chosen among the months over only, and the cards no longer cut
    > their text (rule 43).

### 3.4 Logements strip

12. Placed **above** the hero, because it filters it. One card per logement plus « Tous les
    logements »: revenue of the window, occupancy, revenue per night. The selected card is outlined.
    > 2026-12-15: amended by specs/accounting/finance-channels-and-stays.md rule 9 — the strip is one scroll-snapping row with « Précédent » / « Suivant » buttons, disabled at its ends and hidden when every card fits.

### 3.5 Tiles and detail tables

13. Six tiles, each opening **its** table directly under the tile row; clicking the open tile (or ✕)
    closes it. **No tile is open on arrival.** Only one table is open at a time.
    > 2026-12-15: amended by specs/accounting/finance-channels-and-stays.md rules 6-8 — the tiles sit on one row from 1536 px, four per row from 900 px, two on a phone, with short one-line titles (« À encaisser », « Versements », « Séjours », « Logements »); « Séjours » and « Logements » show the count alone.

| Tile | Headline · caption | Table (heir of) |
|---|---|---|
| **Encaissé** | amount · « N % du chiffre d'affaires » | Every payment received **for the window's stays**, newest first: date, reservation, client, logement, kind (acompte, solde or « versement plateforme », complément, complément fin de séjour, note en séjour, pourboire / réduction à l'arrivée), amount; refunds as negative lines. Same buckets, exclusions (caisse interne, internal refunds) and commission netting as `comptaCollected`, so the total **is** the tile. A payment's date may fall outside the window; it is shown as it is; a missing date falls back to the stay's attribution date. *(breakdown « Encaissé », « Répartition »)* |
| **À encaisser** | amount · « N séjours » | Today's « Paiements en attente », unchanged: **finished stays not yet settled**, all exercises, their remaining-to-pay; acompte / solde checkboxes, « Tout solder », row → reservation. Field « Encaissable d'ici le <date> » (default today + 1 month, from the server — rule 36; « Arrivées d'ici le » until 2026-10-18) with the three totals *total de séjour · déjà encaissé · reste* of today's projection. *(« Paiements en attente », « En attente de règlement », « Projection à une date »)* |
| **En retard** | amount (error colour) · « N séjours · tous exercices » | Own-channel stays whose acompte or solde is past due, and platform payouts past their due date (rule 34, 2026-10-18), elements overdue with their due dates, amount, « Marquer payé ». *(« Paiements en retard »)* |
| **Réservations** | « N séjours » · « N à venir » | Stays of the window: client, logement, dates, channel, nights, total de séjour, payment chips (réglé / reste, acompte, solde). Filter **De la période · À venir · Sans montant** (the third added on 2026-10-18, rule 35) — the second is today's « Réservations à venir » (the next 5 per logement), unchanged. *(« Réservations période », « Réservations à venir », breakdowns of the revenue cards)* |
| **Logements** | « N logements · en tête : X » (one logement selected: its revenue · RevPAR) | Per logement: nights, occupancy, revenue per night, RevPAR, TTC, HT, change vs last year. Row → filters the page on that logement. *(« Revenu par logement »)* |
| **Canaux** | « X € » · « de commissions » (rule 36; « − X € · commissions payées » until 2026-10-18) | Website grouped by source (stays, nights, net, **demandes · conversion**), then each platform and « Direct (saisie) »: stays, nights, gross, commission, net, share. Channels with no stay are hidden. *(« Canaux de réservation »)* |

> 2026-11-06: the tile « Encaissé » is named « Déjà payé » (rule 54).
> 2026-11-23 (`mobile-dashboard-exercise-cash.md` rules 10-11, 16): the tile is « Encaissé » again; « À encaisser » is « Reste à encaisser » and counts the **window's** stays, past and future (no longer the finished stays of every exercise), listed one line per payment grouped by month — lines open the fiche, nothing is ticked there, and the « Encaissable d'ici le » field is gone (rule 15 and the projection of rule 36 now apply to « En retard » only).
14. « En retard » is operational: it ignores the window (labelled « tous
    exercices ») but honours the logement filter. *(« À encaisser » left this rule on 2026-11-23: « Reste à encaisser » follows the window.)* Every other tile follows the window.
15. Checking a payment or « Tout solder » / « Marquer payé » PATCHes the reservation through the
    existing payment endpoint, then reloads the dashboard (all figures move together). A write the
    server refuses shows its message above the open table and reloads nothing.
    > **Reading of 2026-11-06 (D20, reservation-payment-ledger rule 68).** « Tout solder » ticks the flags the server lists on
    > the row (`settleAllFields`), no longer a list the page builds: every bucket still due, except the end-of-stay complement
    > and an arrival complement deferred to it until the check-out. Test: `end-of-stay-after-checkout`.
    > **Reading of 2026-11-06 (audit R26 finding 3).** A row with nothing to tick but the end of stay before the check-out also
    > carries `settleAllReason` « Après le départ. » (`financeModel.settleAllOf`, absent otherwise): « Tout solder » is drawn
    > disabled with it as its tooltip, and as a caption beside the button on the `xs` card; the click can no longer do nothing
    > in silence. Tests: `end-of-stay-after-checkout`, client `OperationalPaymentsTable.settle-after-checkout`.
16. On `xs`, every table becomes stacked cards (the `OperationalPaymentsTable` pattern), checkboxes
    included.

### 3.6 Comparison with last year (N-1)

17. **Coverage start** = the first day of the month of the earliest reservation (`kind =
    'reservation'`, by start date) **in the filtered scope** (all logements, or the selected one).
18. A month *M* is **comparable** when *M − 1 year* is on or after the coverage start. Nothing is ever
    compared to a month that has no data.
19. **Charts**: last year's bar / dashed line appears on comparable months only.
    > 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 1 — every comparable month shows last year's final figure, whether the month is over or not.
20. **Change badges** (hero, logement table): computed over the comparable part of the window only,
    on both sides — the window shifted one year back, clamped to the coverage start, and the same
    span this year; a *Mois* or *Personnalisée* window works the same way. When not every month of the
    window is comparable, the badge says so (« sur N mois comparables »). With no comparable month,
    no badge.
    > 2026-11-06: the hero's badge no longer says the span — rule 58 (D-HC20).
    > 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 6 — the badge compares the whole window as the page shows it (passé + à venir) with last year's final figures, clamped to the coverage start only.
21. Last year is read **as it stood a year ago** for months not yet over (reservations created on or
    before today − 1 year), so an ongoing month compares like with like.
    > In production (data since April 2026) the first badges appear in April 2027.
    > 2026-10-18: this note was not enforced; rule 33 now does.
    > 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 3 — no « as it stood » reading on the finance pages: last year is final on every comparable month. The booking pace keeps its own.

### 3.7 Charts

22. **Revenu par mois** — the selected exercise's months. Each month: this year's column stacked
    *encaissé ou passé* (sapin) / *à venir* (miel), and **last year's column next to it** (sand) on
    comparable months. The window's months are highlighted when the window is not the whole exercise.
    Tooltip (2026-09-29): **one line per year**, month + year + amount — « Juillet 2026 : 11 938 € »
    (with « (dont X € à venir) » on the same line when non-zero), then « Juillet 2025 : 12 257 € » on
    comparable months.
    > 2026-12-15: amended by specs/accounting/finance-channels-and-stays.md rule 10 — « Revenu par mois » takes the full width, then « Taux d'occupation » the full width.
23. **Taux d'occupation** — **one small chart per logement** (one colour per logement), 12 months,
    this year solid with points, last year dashed on comparable months; header « moy. N % ». A closed
    month is a gap, never a 0. The tooltip of a small chart speaks **of its logement only**: month,
    this year, last year.
    > 2026-12-15: amended by specs/accounting/finance-channels-and-stays.md rule 10 — « Par logement » is a row of small charts, four per row from `md`, two on a phone.
24. **Occupancy** = nights sold ÷ sellable nights. Sellable nights of a logement in a month = days of
    the month minus nights covered by `establishment_closures` (global rows and that logement's rows;
    `endDate` exclusive). Nights sold = nights of `kind = 'reservation'` stays falling in the month
    (night-based, independent of the attribution date). Nights **before a logement's data starts**
    (the first day of the month of its earliest stay) are neither sold nor sellable: such a month is a
    gap on the chart, never 0 %, and does not dilute the rate of a longer window (found on the
    production copy, 2026-09-29: data starts in April 2026).
25. **Revenu moyen par nuit** = revenue ÷ nights sold of the stays of the window. **RevPAR** =
    revenue ÷ sellable nights of the window. Both on the page's revenue basis (extras included) — the
    labels say « revenu moyen », not « prix de la nuitée ».
    > Superseded by rule 53 (2026-11-06).

### 3.8 Annual goal (Settings)

26. Settings → **TVA & exercice** → card « Exercice comptable », under the closing month: section
    « Objectif de chiffre d'affaires » with **two fields**, the current exercise and the next one
    (labelled with their exercise label, « (en cours) » on the first).
    > 2026-12-15: amended by specs/accounting/finance-channels-and-stays.md rule 10 — void: the two cards are stacked at the full width, no card leaves a blank beside it.
27. An empty field means « no goal » (the bar disappears). A value must be a number **> 0 and
    ≤ 10 000 000 €**, at most 2 decimals; spaces and a decimal comma are accepted. Invalid → the field
    turns red with its message (« L'objectif doit être supérieur à 0 €… », « Un montant en euros, sans
    lettres… », « Montant trop élevé… ») and **Enregistrer is disabled**. The server re-validates (400).
28. Below the current exercise's field, a hint shows today's revenue and the resulting percentage.
29. The goal is net of commissions, like the hero figure (the hint says so).

### 3.9 Visual finish (feedback of 2026-09-29, after 3.7.0)

30. **The curve is graduated on the calendar, never on its sampled points**: the 1st of each month
    (« oct. », « nov. »…) past 62 days, the 1st, 8th, 15th, 22nd and 29th (« 8 août ») below. When a
    month name could appear twice (window over 366 days), January is labelled by its year (« 2026 »).
    The server sends the graduations (`hero.axis`) and each point's position in days (`x`); the client
    draws a numeric axis and never computes a date. Labels that would overlap are skipped, the first
    one is kept. *Why:* the points are weekly from the window's first day, so labelling them gave
    « 22 oct., 19 nov., 17 déc. » — a day of the month that changed at every tick.
31. **The banner is ink** (`#27251F`, the theme's text colour) with honey accents (`#E3B566`: the
    kicker line, the curve, the goal bar): a flat fill, no gradient, no halo, every text opaque or at
    80 % white at least. The four figures sit in a 2 × 2 grid separated by hairlines, each cell
    vertically centred. *Why:* on a desktop screen the green gradient and the honey halo lay under
    « 28 % » and « 14 % », and the translucent pill-shaped cells made the text look off-centre; Adrien
    chose ink over a flat fir green and over a white card.
    > **Sans test** — a colour choice, checked on screen at 1440 and 390 px (manual verification of
    > rules 30-32 below and the polish summary).
    > Superseded by rule 52 (2026-11-05).
32. **Radii follow the design system**: 14 px for every card (banner, tiles, insight cards — the
    theme's `shape.borderRadius`, i.e. `borderRadius: 1` in `sx`), 10 px for inner frames (logement
    strip cards, the banner's figure grid, occupancy charts, the detail panel's summary), 8 px for icon
    badges, 6 px for tooltips. A plain number in `sx.borderRadius` is **multiplied by 14**: 3.5 gave
    49 px tiles and 4.5 a 63 px banner in 3.7.0, so inner radii are written in px.


### 3.10 Review fixes (mega review #5, 2026-10-18)

33. **Last year « as it stood a year ago » is known only from the tracking start.** The tracking
    start is the booking pace's own (`paceStartOf`, specs/pricing/booking-pace.md: the day after the earliest
    creation day, i.e. the initial import), on the scope's stays. While *today − 1 year* is before it,
    nothing existed in GuestFlow a year ago, so rule 21 would compare against 0 €. Then a comparable
    month **already over** compares on last year's **final** figure (both sides final), a month not
    over has **no N-1** (`previous: null`, no bar, no « contre … » clause in the best-month insight),
    and the change badges keep the months already over only. *Why:* on 17/10/2026 the page read
    « Août, meilleur mois — 805 €, contre 0 € l'an dernier » while August 2026 made 8 225,79 €.
    > 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 3 — a comparable month always has a final N-1, over or not; the months-over clamp and « no N-1 for a month not over » are gone from the finance pages.
34. **« En retard » covers every channel that can be late.** An own-channel stay
    (`isDirectChannel`, so a platform marked « Compté comme vente directe » too — never
    `platform === 'direct'`) whose acompte or solde is past due, **and** a platform stay whose payout
    is late: departed, solde not received, past departure + the platform's payout delay
    (specs/platforms/platform-payout-due-date.md). Each row lists its overdue elements ready to render
    (`overdueItems`: « Acompte », « Solde », « Versement <plateforme> », amount, due date); the tile
    and the table carry the payouts' count and amount. The insight names both: « X € à relancer, dont
    Y € de versements plateforme », or « X € de versement plateforme attendu » when only payouts are
    late. *Why:* the page said « Aucun paiement en retard / Tout est à jour » while the home dashboard
    listed two overdue payouts and a Lodgify-as-direct solde.
35. **A night of a logement is sold once.** Nights sold, occupancy and the pace's nights count the
    **distinct nights per logement** (a set of `logement|night`): an iCal duplicate of a platform
    booking or a fiche entered twice adds no night. Revenue per night divides by the distinct nights
    of the stays that **carry an amount**. Stays with 0 € on the books are named by an insight
    « N séjours sans montant » (« N nuits sans revenu sur la période : montants à saisir. », or
    « Nuits déjà couvertes par un autre séjour : doublons à vérifier. » when every one of their
    nights is covered by a priced stay) with a « Voir les séjours » action that opens « Réservations »
    on its third filter **Sans montant** (`scope=unpriced`). *Why:* Gîte 9 → 11 Oct carried three
    reservations (Booking 652 €, Airbnb and Lodgify at 0 €): October read 29 % for 16 % booked.
36. **Wording.** The commissions avoided by direct are good news: tone `success`, « Commissions
    évitées par le direct : X € », « … au taux moyen des plateformes (N %) ». The « Canaux » tile reads
    « X € » · « de commissions » (no minus sign, which read like a debt). The projection field of
    « À encaisser » reads **« Encaissable d'ici le »** — it filters on the attribution date, not on
    arrivals — and its default date (today + 1 month) is the server's (`projection.until`).
37. **« Today » is the operator's calendar day.** Every server read of today goes through
    `utils/localDate.js` (the process runs in the accommodations' time zone, Europe/Paris by default),
    never `toISOString()`, the UTC day: between midnight and 01:00 / 02:00 in Paris the page said
    « au 17 oct. » on the 18th, and « late », « upcoming » and the pace were one day behind. The client
    derives its default month from the browser's own calendar day.
    > 2026-10-18 (review of PR #702, minor 3): the plugins too — the « not before » bound of the
    > arrival scheduling (`hourly-resources/schedulingModel.stayBounds`, which pairs it with the local
    > hour) and the school-holiday sync window (`school-holidays/sync.js`, `educationGouvClient.js`) use
    > the local day — with a helper of their own (`school-holidays/localDay.js`), not the core's
    > `utils/localDate`, so that a plugin package never requires a newer core. The server tests'
    > « today » fixtures read `utils/localDate`, so the suites no longer fail between midnight and
    > 02:00 in Paris.

### 3.11 Review of PR #702 (2026-10-18)

38. **« Marquer payé » on a late row ticks exactly what its chips list.** Each element of
    `overdueItems` names the payment flag it settles (`paidField`: `depositPaid` for « Acompte »,
    `balancePaid` for « Solde » and « Versement <plateforme> »), and the button sends those flags and
    nothing else. *Why:* on a late platform payout the button reused « Tout solder » of « À encaisser »
    and also ticked the guest's unpaid on-site complement (22275: 132 €, 11: 21 €), which left
    « À encaisser » and reached the accounts unannounced.
39. **« Sans montant » reads as such.** A stay with 0 € on the books carries `amountMissing`; its
    payment column shows one chip « Montant à saisir » instead of « Réglé · Acompte non payé · Solde
    non payé » (in every « Réservations » filter). The filter's total counts the nights its insight
    announces: those no priced stay covers (`stayNights(...).unpriced.nights`). *Why:* the insight said
    « 15 nuits », the table total 17.

### 3.12 Final code review (2026-10-18)

40. **The email runners and the draft preview read rule 37's day too.** The automatic email pass, the
    guest email sequence, the push runners, the email templates controller and the scheduler take
    « today » from `utils/localDate`; the two private `isoToday` copies are gone. The email draft
    preview picks « the stays that receive this email » and dates its sample stay on the operator's
    calendar day, counted in calendar days, not in 24 h steps. *Why:* the preview used the UTC day, one
    day behind between midnight and 02:00 in Paris. The plugins keep their own helpers (rule 37 note).

### 3.13 Final review — money (2026-10-18)

41. **A late payout is counted at what the platform owes.** The « Versement <plateforme> » element of
    `overdueItems`, the row's `overdueAmount`, the « En retard » tile and the home dashboard's
    « Versement plateforme en retard » card all carry the solde **net of the platform's commission**
    (`balanceAmount − platformCommissionAmount − platformPenalty`, floored at 0 — the platform penalty joined the netting with `reconciliation-assisted-matching.md` lots 2-3, commit `402786961`; the guest's `remainingToPay` nets it the same way) — the **solde part** of what « À
    encaisser » counts (`remainingToPay` adds the unpaid compléments on top: 735,77 € for 22275, of
    which the payout is 573,77 €). Without a commission the payout is the solde. *(Wording corrected
    2026-10-19, second pass minor 2: it used to say « the figure À encaisser counts ».)* *Why:* the final review of
    2026-10-18 (N2) read « En retard 4 866,31 € » with GdF 11 at 1 933,52 € and Abracadaroom 22275 at
    720,82 €, while their fiches recorded payouts of 1 545 € and 573,77 € and « À encaisser » counted
    those: one page, two expected sums for the same stays.
42. **A payout of 0 € is never late (2026-10-19).** When the commission is at or above the solde, the
    stay owes nothing: no row in « En retard », not counted in the tile's stays, no home dashboard
    card. *Why:* the second pass of the final review (minor 4) found such a row listed at 0 € and
    counted as a stay.

### 3.14 UI/UX review (2026-10-18), decisions of 2026-10-19

43. **Faits marquants: never cut, and a best month is a month over** (UI/UX review 2026-10-18,
    proposal 8). The cards sit in a grid of as many 210 px columns as fit (`auto-fit`,
    `minmax(min(100%, 210px), 1fr)`: four at 1280 px, two at 900 px, one on a phone), their text
    column may shrink below its longest word and wraps, never clipped (at 900 px with four insights the
    text was cut mid-word: « Commiss / évitées pa »). The server picks the **best month among the
    months already over**: « Octobre, meilleur mois terminé » while months remain, « Août, meilleur
    mois de l'exercice » once every month is over. While no month over carries revenue, the month
    leading the bookings is named **as such**, never as a best month: « Août, en tête des réservations :
    805 € » — « Mois à venir. » (or « Mois en cours, pas encore terminé. »), without last year's figure.
    Two months at the same amount: **the earliest wins**. A month over whose total is zero or negative
    (refunds only) is never a best month.
    *Why:* on 18 October the page called August, entirely « à venir », the best month of the exercise.
44. **« Revenu par mois » reads without hover** (proposal 9). Each month's total is written above its
    column in compact French (« 8,2 k », « 805 »), on the top segment of the stack; a total under 6 %
    of the tallest column is left to the tooltip (its label would collide). The server makes those
    choices (`revenueMonths[].totalLabel`, '' when not written, and `labelOn`: `upcoming` | `past` |
    null); the client only draws them. The current month
    (`revenueMonths[].isCurrent`, server) is bold sapin and underlined. Months are abbreviated from `sm`
    up (`short`: « janv. », « févr. » — no more two J, two M, two A), initials on a phone. « Pas encore
    d'an dernier à comparer » moves under the chart. The focus ring shows on keyboard focus only
    (`:focus-visible`, sapin), no longer as an orange rectangle after a tap. Last year's column is sand
    with a 1 px `#8E8470` edge; « à venir » is separated from « encaissé » by a 1 px white gap.
45. **One chart palette, in the theme, contrast-checked** (proposal 9). `theme.palette.chart` holds every
    chart colour, kept apart from the semantic palette: this year sapin, **à venir miel profond
    `#B07F2E`** (3.6:1, the old `#C99038` was 2.8:1), last year sand `#D9CFBA` always outlined by
    `#8E8470` (3.7:1, also the dashed ghost), grid, ticks in `text.secondary` (5.4:1, the occupancy ticks
    were `#A39E92`, 2.7:1), the « aujourd'hui » marker, the ink banner's accents and **the logement
    series** (sapin, miel profond, bleu `#2F6690`, brique, prune `#6A4F86`, olive `#71792B`: each ≥ 3:1,
    adjacent pairs told apart under the three colour-vision deficiencies). The six colours cycle: a 7th
    logement reuses sapin (each small chart carries its name, so identity never rests on colour alone).
    The server no longer sends a hex colour: each logement carries `colorIndex`, its **rank by id** among
    the logements, that the client paints from the palette, so the colour lives in one place; deleting a
    logement shifts the colours of the ones after it. A series colour is a mark colour (3:1), never a
    text one: a small chart writes its logement's name in ink, only the dot before it wears the colour. A Vitest suite checks every information-carrying token
    against WCAG (3:1 for a mark, 4.5:1 for a tick or a written value).
    > 2026-11-06 (review R3-4): « the ink banner's accents » is history — the banner is a light card on the
    > chart tokens (rule 52) and `palette.chart.onInk` is gone.
46. **Before the first month of the exercise is over, the curve stays, shorter** (decision 10 — departs
    from the review's recommendation, which replaced it by a summary line). On the *Exercice* window,
    while the exercise's first month is not over (`hero.curveCompact`, server), the cumulative curve is
    drawn 56 px high instead of 120, on the same calendar graduations; no placeholder or summary line
    replaces it. From the 1st of the second month, and on any past exercise or month window, it takes
    its 120 px again. An exercise entirely to come (its first month not begun) is compact too. Rendering: `docs/specs/2026-10-19-finance-charts-phone-and-early-exercise.html` §2.
47. **Soft backgrounds and their text come from the theme** (integrated review of inte/plugins,
    2026-10-19, L3). The year-over-year badge, the pace card's notice and the insight icons read
    `<semantic>.soft` for the background and `<semantic>.text` for what is written or drawn on it
    (≥ 4.5 : 1, specs/planning/shell-and-home-day-first.md rule 14) — never `main` on a pale background, never a
    hex of their own. A « stable » badge is `neutral.soft` / `neutral.text`, a palette entry added for
    it. The « Canaux » tile's dot is `chart.channels` in the chart palette (rule 45).

**Edge cases:**
- A logement with no sellable night in the window (closed all along) → occupancy « — », never ÷ 0.
- Empty window → hero 0 €, figures 0 / « — », tables in their empty state, charts keep their axes.
- A reservation whose logement was deleted still counts, under its stored name (as today).
- A refund attributed to a month with no stay → the column is drawn at 0, the tooltip keeps the
  negative amount (as in 3.6.0).

48. **The « faits marquants » write money like the tiles** (2026-10-27 audit). `financeInsights.eur`
    groups thousands with a regular space — the client's `formatCurrencyRounded` — instead of Intl's
    narrow no-break space, which renders as almost nothing in the app font: « 1300 € » under a tile
    reading « 1 900 € ».

49. **A late installment is an overdue element** (spec review of 2026-10-27). For an own-channel stay,
    `overdueOf` adds every installment the fiche calls late (`specs/payments/direct-installments.md` rule 48) to
    `overdueItems` (`kind: 'installment:<id>'`, `installmentId`, `paidField: null`), and to the row's
    `overdueAmount` and `oldestDueDate`; the « En retard » tile, its insight and its detail follow. Rule 38
    still holds: « Marquer payé » ticks exactly the listed elements — the flags through the payment
    endpoint, each installment through its own.

50. **A stored UTC timestamp read as a day is the operator's day** (2026-10-30, review of PR #899). Where
    the server turns a `createdAt` or a `cancelledAt` into a calendar day, it reads it through
    `vatRegime.bookingDayOf` (the local day, rule 37), never its first ten characters: the pace's
    `bookedOn` and `cancelledOn` (`financeModel.getPaceStays`, live rows, manually cancelled rows and the
    `booking_pace_cancellations` ledger of an approved iCal cancellation alike), the history window of a
    collected complement or schedule (`reservationsController`: an edit counts from the Paris day the money
    was collected, so the tourist tax a legacy complement collected and the lines it lost are found — _amended 2026-11-12: the poste split
    reads the lines and the allocations that name them, no history window_), the
    earliest date of the arrival payment (`bookedAt`, view and refusal,
    `specs/payments/single-payment-from-the-fiche.md`) and the Clients line « Créé le … »
    (`utils/clientWhenLabel`). Added 2026-10-30 (audit R9): the booking date the platform price check
    compares with the tariff journal (`reservationsController`, `specs/payments/reservation-payment-ledger.md`
    rule 65), « Demandée le … » on an installment (`utils/installmentPlan`,
    `specs/payments/direct-installments.md` rule 49) and « Déjà envoyé le … » in the sequence simulation
    (`utils/guestEmailSequenceRunner`, `specs/emails/guest-email-sequence.md` rule 36), whose `requestedAt` and
    `sentAt` are UTC too. The payment schedule follows the same rule
    (`specs/payments/payment-schedule-and-cancellation.md` rule 54). *Why:* a row created between 00:00 and
    01:00 / 02:00 in Paris was booked, counted and dated on the day before.
    > Not covered yet: `requestedOn` of the website request (`plugins/website-booking`), which needs the
    > helper exposed through the plugin SDK.

51. **A *Personnalisée* window is at most 750 days wide** (2026-11-02, audit R19, review of PR #935).
    `utils/financeWindow.resolveWindow` refuses a wider custom window with « Période trop longue : 750
    jours au plus. » (400, the same text `PeriodSelector.customWindowError` shows before any request, the
    page keeping its window). 750 leaves room for two whole exercises (731 days); an exercise is at most
    366, the N-1 comparison and the booking pace read their own fixed windows. The cumulative curve
    (rule 9) now walks whole-day offsets from the window's start and stops on the first offset at or past
    the window's width, its last point always the window's last day. *Why:* « Au » typed as 9999-12-31
    made the weekly loop step past year 9999 into `+010000-…` strings, which sort below `'9999-12-31'`:
    the loop never ended and the process died out of memory after about 3.5 minutes, and a 9999-11-30
    still blocked the whole server for 4 s. Test: `tests/finance-custom-window-cap.unit.test.js`,
    `components/__tests__/PeriodSelector.window-cap.test.jsx`.
    *Reading of 2026-11-02 (Adrien's decision, `specs/tech/reservations-backend-mvc.md` rule 13) — the window
    ends at the date horizon.* A custom window whose « Au » is more than 5 years after today is refused with
    « Date trop lointaine : 5 ans au plus. » (400, after the width cap; `resolveWindow` takes `today` from
    the dashboard model, the Europe/Paris day), and `PeriodSelector.customWindowError` shows the same text
    before any request. The past is not limited.
    *Reading of 2026-11-02 (review of PR #937) — a refused link is not a dead end.* A link to a custom window
    the client refuses (`/finance?periode=custom&du=…&au=…`, too wide, past the horizon or reversed) sends no
    request: `FinancePage` shows the period selector alone, its dates in error with the message, and loads
    as soon as a valid window or another kind is chosen. It used to show only the error alert, with no way
    to change the period but the sidebar. Tests: `tests/date-horizon.unit.test.js` (the window),
    `components/__tests__/PeriodSelector.date-horizon.test.jsx`, `pages/__tests__/FinancePage.refused-window-link.test.jsx`.
    *Reading of 2026-11-03 (review of PR #940, side note) — an impossible day is a refusal, never a throw.* A
    « Du » or « Au » of the right shape that names no day (`2026-13-08`, month `00`, day `00` or `32`) is
    « Deux dates à choisir. » (400), like `2026-02-30` already was: `resolveWindow` judges it with
    `stayDates.isRealIsoDay`. Its own round-trip ran `toISOString()` on an Invalid Date and threw a
    RangeError, so the API answered 500. Test: `tests/impossible-day-is-a-refusal.unit.test.js`.
    *Reading of 2026-11-02, second (Adrien's decision) — the past side.* « du » before today − 5 years is
    refused too, « Date trop ancienne : 5 ans au plus. », by the server and on the spot by `PeriodSelector`
    (`specs/tech/reservations-backend-mvc.md` rule 13, second reading); the exercise and month periods are not typed dates and stay as they are.
    *Reading of 2026-11-03 (audit R20-C1, C3) — no refusal is a dead end.* `customWindowError` refuses a
    custom date that is missing or not a real `YYYY-MM-DD` day (a 5- or 6-digit year typed in Chromium's year
    segment, 30 February) with the server's « Deux dates à choisir. » (the server's `isRealDate` test,
    `utils/isoDay.isRealIsoDay` on the client), so such a link or keystroke is never sent; a year still being
    typed (padded to four digits) is a real day and gets the window's message. Whenever the dashboard is not
    shown because of a refusal — the client's or the server's (a month outside the exercise, « Période
    inconnue. », « Logement inconnu. ») — `FinancePage` keeps the period toolbar under the error: the
    period selector and, when a logement is set, « Tous les logements », so the window is changed in place.
    The dashboard request follows the refusal too: when the server's day arrives (`useServerToday`) and lifts
    a refusal the device's day had made, the dashboard is asked (it used to spin forever). Tests:
    `components/__tests__/PeriodSelector.real-day.test.jsx`, `pages/__tests__/FinancePage.refused-load.test.jsx`,
    `pages/__tests__/FinancePage.server-day-arrives.test.jsx`.

52. **The banner is a light card** (Adrien, 2026-11-05, supersedes rule 31). « Carte claire »
    (`docs/rapports/2026-11-05-bandeau-suivi-financier.html`, variant 3): `background.paper`, a 1 px
    `divider` border, radius 14 px, a 3 px fir rule (`primary.main`) inset at the top; the kicker line
    in fir serif (`sectionHeader`), the revenue in ink (`text.primary`), the sub-line and the figure
    labels in `text.secondary`. The figures sit on white in a grid whose hairlines are the `divider`
    (1 px between the cells and around the grid). The year-over-year pills keep their light-surface
    style (report grammar rule 3, `success.text` / `error.text` on `soft`, ≥ 4.5:1), the « i » its light
    variant. The cumulative curve is `palette.chart.current` with its light area, last year dashed in
    `lastYearEdge`, ticks in `chart.tick`; the goal bar is fir on `neutral.soft`. No `palette.chart.onInk`
    token is left in the theme. In the hero's grid (two columns, the right one wider), each pill stays on
    one line from `sm` up and may wrap on a phone. *Why:* the same grammar as the synthesis, tourist-tax
    and profile pages — one family of pages; the pills keep their usual meaning without a special palette
    for a dark background; no brightness jump at the top of the page, no ink block when printed. The risk
    noted on 2026-09-29 (the key figure stands out less) is met by the fir rule and the 3 rem figure.
    Test: `components/__tests__/FinanceHero.light-card.test.jsx`.
53. **Revenue per night and RevPAR read the revenue of the nights** (Adrien, D-HC9, 2026-11-06, supersedes
    rule 25). The revenue of a window's nights = for each live stay with an amount, its « total de séjour »
    **without its tourist tax** (never revenue; the stay profile's `withoutTouristTax` — the tax inside the
    total since rule 56) spread evenly over its nights by the booking pace's own split
    (`bookingPace.revenueOfNights`, the « CA des nuits »; a stay without a night counts where it starts), the
    share of its nights inside the window. **Revenu moyen par nuit** = that ÷ the distinct nights of the
    priced stays inside the window (rule 35); **RevPAR** = that ÷ the window's open nights (rule 24). Both
    are read this way everywhere they appear — the hero, the logements strip, the « Logements » tile and
    table, the year-over-year comparison — while the page's **revenue** keeps rule 5 (attribution date).
    The definitions say it: « revenu des nuits de la période (chaque séjour réparti sur ses nuits, options
    comprises, hors taxe de séjour) ». *Why:* a cash-attributed revenue over night-based open nights gave a
    RevPAR of 55 € at 0 % occupancy and 1 545 € « per night » in a month whose soldes were paid in it (review
    R3-1: 14 of 108 months off by more than 30 %). Tests: `tests/finance-nights-revenue.unit.test.js`; the
    payload pin and the VAT golden were updated for these fields only.
54. **« Encaissé » is named « Déjà payé »** (Adrien, D-HC11, 2026-11-06). The tile shows the money already
    paid on the window's stays (`tiles.collected`, unchanged): a figure on the stays' amounts, its
    definition « Sur les montants des séjours : paiements déjà reçus pour les séjours de la période, nets de
    commissions, comparés à la même période de l'an dernier », its comparison source `stays`. « Encaissé »
    stays the word for money received in a period (the accounting synthesis, « Sur les encaissements »),
    so one word never names two figures (review R6-3: 786 € here, 861,86 € there, same month). The detail
    table's title follows. Tests: `pages/__tests__/FinancePage.review-fixes.test.jsx`,
    `tests/finance-yoy-comparison.unit.test.js` (source).
    > 2027-01-02: amended by specs/planning/mobile-dashboard-exercise-cash.md rule 23 — the definition ends « comparés à ceux reçus à la même date l'an dernier ».
55. **Rule 8, reading of 2026-11-06: six figures, none repeated by a tile** (review R3-4). The hero carries
    nuits vendues, taux d'occupation, revenu moyen / nuit, RevPAR · par nuit ouverte, en direct and nuits
    ouvertes (`specs/accounting/finance-revpar-year-over-year.md`). With one logement selected, the « Logements » tile
    reads its revenue and the logement's name, no longer its RevPAR (which the hero shows). Test:
    `pages/__tests__/FinancePage.review-fixes.test.jsx`.
56. **The tax left out of the nights' revenue is the tax inside the total** (integration of 2026-11-06,
    amends rule 53's « HT ratio »). The tourist tax rule 53 removes is the one
    `financeModel.withTouristTaxInTotal` places inside each stay's « total de séjour »
    (`utils/stayTouristTaxInTotal.js`, the export's own placement: none in a bucket collected in the caisse
    interne, the whole tax out of a netted solde), the same reading as the stay profile's basket
    (`specs/accounting/stay-profile.md` rule 28). *Why:* the ratio finalPrice ÷ (finalPrice + tax) removed a tax that
    was not in the total and only part of one that was; two screens must never leave out two different
    taxes for one stay. Test: `tests/finance-tax-in-total-shared.unit.test.js`.
57. **A repeated `fiscalYear` is refused; the served exercise is always offered** (Adrien, D-HC16, and V5-11,
    2026-11-06). The shared context of the dashboard, its detail tables and the stay profile refuses a
    `fiscalYear` that is not a single value (`?fiscalYear=2026&fiscalYear=2025`, a nested key) with
    `{ error: 'Exercice inconnu.', code: 'UNKNOWN_EXERCISE' }` (400) — the settings' wording
    (`utils/revenueGoals`) and the data checks' code (`specs/accounting/finance-data-checks.md` rule 22); it names no
    exercise, so it is never read as the current one. None of these endpoints had a message of its own for an
    unknown exercise. A single
    unusable value (`abc`, `1999`) keeps reading the current exercise (fiscal-year-and-nights-sold rule 24).
    The page shows the refusal with its period toolbar and, on that code only, an « Exercice en cours » button
    that clears the exercise (never a dead end, rule 51's reading). The selector's options (`fiscalYears`) always hold the
    exercise the server serves, even one before any data, so the select never shows a blank. Tests:
    `tests/finance-dashboard-round2.unit.test.js`, `tests/finance-dashboard-repeated-exercise.unit.test.js` (over
    the controllers), `pages/__tests__/FinancePage.round2.test.jsx`.

58. **The revenue badge does not repeat the span** (Adrien, D-HC20, 2026-11-06, review V3-5; supersedes the
    hero part of rule 20). The badge under the window's revenue reads « ▲ +45,5 % vs N-1 », never « · sur N
    mois comparables »: the one notice under the card already says « Comparé à l'an dernier sur N mois sur M »
    (`specs/accounting/finance-revpar-year-over-year.md` rule 27, D-HC14), so the span is said once in the hero. The
    « Logements » table's change column is unchanged. Test: `pages/__tests__/FinancePage.round3.test.jsx`.
---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
**Compose, never rewrite.** Every money rule already lives, tested, in `financeModel` — « total de
séjour », attribution date, HT, `comptaCollected`, remaining-to-pay, settled. The dashboard model
**calls** `getSummary`, `getOperational` and `getProjection` and never re-derives a stay's figures.

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/finance/routes/` | `server/src/domains/finance/routes/finance.js` | T | `GET /dashboard`, `GET /dashboard/detail/:tile`, `GET /goal-context`; `/summary`, `/breakdown`, `/projection`, `/operational` removed with the old page |
| `server/src/domains/finance/controllers/` | `server/src/domains/finance/controllers/financeController.js` | T | Pass the query through, map `{ ok:false, status, error }` to the response |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeDashboardModel.js` | C | 2026-10-19 `bestMonthOf` (months over only, rule 43), `revenueMonths[].isCurrent` / `short` (rule 44), `colorIndex` instead of a hex colour (rule 45), `hero.curveCompact` (rule 46). 2026-10-18 `stays` rows carry `amountMissing`, the `unpriced` total counts the insight's nights (rule 39). Resolves window / exercise / logement, composes financeModel, adds occupancy, year-over-year, insights, the payments ledger and the per-channel commission; returns ready-to-render payloads |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeModel.js`, `server/src/domains/finance/models/financeOutlookModel.js` | T | 2026-10-18: `getOperational().overdue` follows rule 34 (`isDirectChannel`, late platform payouts, `overdueItems`, `payouts`), `todayIso` reads `server/src/shared/localDate.js` (rule 37); each `overdueItems` element names its `paidField` (rule 38). `getSummary`, `getOperational`, `getProjection` gain `propertyId`; `getSummary` gains `knownAt` (rule 21) and returns `exerciseMonths` (the 3.6.0 overview reduced to its months); `getGoalContext()`; `getBreakdown` removed; shared helpers exported |
| `server/src/domains/settings/models/` | `server/src/domains/settings/models/settingsModel.js` | T | `revenueGoals` column whitelisted |
| `server/src/domains/settings/controllers/` | `server/src/domains/settings/controllers/settingsController.js` | T | Validates and merges `accounting.revenueGoals`, one error per exercise (rule 27) |
| `server/src/domains/finance/utils/` | `server/src/domains/settings/utils/revenueGoals.js` | C | Pure: parse, validate, merge, read the goals |
| `server/src/domains/finance/utils/` | `server/src/domains/pricing/utils/financeWindow.js` | C | Pure: resolve *exercice / mois / personnalisée* into bounds, reject invalid windows |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/financeOccupancy.js` | C | Pure: sellable nights with closures, nights sold, occupancy from each logement's data start, revenue per night, RevPAR; 2026-10-18 `nightKeys` / `stayNights`: distinct nights per logement, priced nights, stays without amount (rule 35) |
| `server/src/domains/finance/utils/` | `server/src/shared/localDate.js` | C | 2026-10-18 — today's `YYYY-MM-DD` in the process time zone; every server read of « today » (rule 37) |
| `server/src/plugins/` | `server/src/plugins/hourly-resources/schedulingModel.js`, `server/src/plugins/school-holidays/localDay.js` (C), `server/src/plugins/school-holidays/sync.js`, `server/src/plugins/school-holidays/educationGouvClient.js` | T | 2026-10-18 — the local day instead of the UTC one (rule 37 note) |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/bookingPace.js` | T | 2026-10-18 — pace nights distinct per logement (rule 35); `paceStartOf` reused as the tracking start (rule 33) |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/yearOverYear.js` | C | Pure: coverage start, comparable months, comparable range, change (rules 17-21); 2026-10-18 `lastYearSnapshotKnown`, `isMonthOver`, `clampToMonthsOver` (rule 33) |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/financeInsights.js` | C | Pure: the French insight lines (rule 11; payouts, stays without amount and wording, rules 34-36); 2026-10-19 best month over / leading month wording (rule 43) |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/financeChartLabels.js` | C | 2026-10-19 pure: which month totals are written on « Revenu par mois », on which segment, in compact French (rule 44) |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/exerciseOverview.js` | T | Reduced to `exerciseMonths`; 2026-10-19 each month carries its abbreviation `short` (rule 44) |
| `server/src/database.js` | `server/src/database.js` | T | Idempotent `ALTER TABLE app_settings ADD COLUMN revenueGoals TEXT` |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/FinancePage.jsx` | T (rewrite) | URL state, loads `/dashboard`, lays out strip → hero → insights → tiles + detail → charts; 2026-10-18 `handleSettleOverdue` sends the late row's `paidField`s only (rule 38) |
| `client/src/components/` | `client/src/components/FinanceHero.jsx` | C | Ink banner: revenue, badge, goal bar, 4 figures in a grid, cumulative curve (Recharts `AreaChart`, numeric axis on `hero.axis`); 2026-10-19 56 px curve while `hero.curveCompact` (rule 46), ink colours from `palette.chart.onInk`; 2026-11-05 a light card on theme tokens, `onInk` removed (rule 52) |
| `client/src/components/` | `client/src/components/PeriodSelector.jsx` | C | Generic: segmented *Exercice / Mois / Personnalisée* + month select / date pair with its refusal message |
| `client/src/components/` | `client/src/components/ChoiceCardStrip.jsx` | C | Generic: horizontally scrollable selectable cards (label, value, caption, colour dot) |
| `client/src/components/` | `client/src/components/InsightCard.jsx` | C | Generic: icon + bold line + caption, tone (success / warning / error / info); optional text action (`actionLabel` / `onAction`, rule 35); 2026-10-19 text column `min-width: 0`, wraps anywhere (rule 43) |
| `client/src/components/` | `client/src/components/SelectableTile.jsx` | C | Generic: KPI tile with pressed state and the pointer toward its open panel |
| `client/src/components/` | `client/src/components/YearOverYearBadge.jsx` | C | Generic: « ▲ +12 % vs N-1 · sur 6 mois comparables » from server figures |
| `client/src/components/` | `client/src/components/SmallMultiplesLineChart.jsx` | C | Generic: one small line chart per series, solid current / dashed previous, per-chart tooltip |
| `client/src/components/` | `client/src/components/MonthlyRevenueChart.jsx` | C | Finance-specific: stacked current column + last year's column, window highlight; 2026-10-19 totals above the columns (`TotalLabel`), `MonthTick` with the current month marked, abbreviations from `sm` (rule 44) |
| `client/src/pages/` | `client/src/pages/FinancePage.jsx` | T | 2026-10-19 insights in an `auto-fit` 240 px grid (rule 43); logement colours from `seriesColor(colorIndex)` (rule 45) |
| `client/src/theme.js` | `client/src/theme.js` | T | 2026-10-19 `palette.chart` — the chart tokens (rule 45) |
| `client/src/utils/` | `client/src/utils/chartColors.js` | C | 2026-10-19 the chart palette read from the theme and `seriesColor(index)` (rule 45) |
| `client/src/components/` | `client/src/components/SmallMultiplesLineChart.jsx`, ~~`client/src/components/PickupCurveChart.jsx`~~, `client/src/components/FinanceDetailPanel.jsx` | T | 2026-10-19 colours from the chart tokens / `seriesColor` (rule 45) |
| `client/src/components/` | `client/src/components/FinanceDetailPanel.jsx` | C | Finance-specific: the six tables of rule 13, each with its `xs` card layout; 2026-10-18 « En retard » renders `overdueItems`, « Réservations » gains « Sans montant », « Encaissable d'ici le » (rules 34-36); « Marquer payé » calls `onSettleOverdue`, a 0 € stay shows « Montant à saisir » (rules 38-39) |
| `client/src/components/` | `client/src/components/OperationalPaymentsTable.jsx` | T | Reused as is for « À encaisser » |
| `client/src/components/` | ~~`client/src/components/ChannelBreakdownCard.jsx`~~ | Removed | Its table is rebuilt inside `FinanceDetailPanel` (« Canaux »), with the commission / net columns and the website sub-rows |
| `client/src/components/` | ~~`client/src/components/FinanceExerciseOverview.jsx`~~, ~~`client/src/components/RankedBarList.jsx`~~, ~~`client/src/components/FinanceBreakdownDialog.jsx`~~ | Removed | Superseded; no other consumer |
| `client/src/components/` | `client/src/components/FinanceHero.jsx`, `client/src/components/MonthlyRevenueChart.jsx`, `client/src/components/SmallMultiplesLineChart.jsx` | — | Their tooltips are named exports (`CurveTooltip`, `MonthTooltip`, `SeriesTooltip`) so jsdom can test them: Recharts draws nothing without a layout |
| `client/src/components/` | `client/src/components/SettingsFiscalYearSection.jsx` | T | « Objectif de chiffre d'affaires » fields + validation + hint (rules 26-29) |
| `client/src/services/financeApi.js` | `client/src/services/financeApi.js` | T | `getFinanceDashboard(params)`, `getFinanceDashboardDetail(tile, params)`; old finance getters removed |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `PageActionBar`, `EmptyState`, `ErrorAlert`, `LoadingState`, `StatusBadge`, `PlatformChip`, `OperationalPaymentsTable` | |
| **Created (new generic)** | `PeriodSelector`, `ChoiceCardStrip`, `InsightCard`, `SelectableTile`, `YearOverYearBadge`, `SmallMultiplesLineChart` | Next users: the tourist-tax and accounting pages (period selector), the dashboard (tiles, insights), tariff statistics (small multiples). |
| **Specific (kept feature-local)** | `FinanceHero`, `MonthlyRevenueChart`, `FinanceDetailPanel` | Tied to the finance payload and its six tables. |

### 4.3 API contract

`GET /api/finance/dashboard?fiscalYear=2026&period=fy|month|custom&month=2026-09&from=&to=&propertyId=`

```jsonc
{
  "window": { "kind": "fy", "from": "2026-01-01", "to": "2026-12-31", "label": "Exercice 2026", "asOf": "2026-09-29" },
  "fiscalYear": { "key": 2026, "label": "2026", "from": "…", "to": "…", "isCurrent": true, "previousLabel": "2025" }, "fiscalYears": [ … ],
  "months": [ { "month": "2026-01", "label": "janvier 2026" } ],        // the Mois selector's options
  "propertyId": null,
  "hero": {
    "revenue": 61453, "revenueHt": 55866, "stays": 137, "nights": 450,
    "occupancy": 0.36, "revenuePerNight": 127, "directShare": 0.40,
    "yoy": { "current": 40120, "previous": 39700, "change": 1.1, "months": 9, "totalMonths": 12 } | null,
    "goal": { "amount": 85000, "ratio": 0.72, "remaining": 23547 } | null,
    "cumulative": [ { "day": "2026-01-01", "x": 0, "current": 812, "previous": null } ],   // x = days since the window's first day
    "axis": [ { "x": 0, "label": "janv." }, { "x": 31, "label": "févr." } ],             // rule 30
    "curveCompact": false                                                                 // rule 46
  },
  "insights": [ { "key": "bestMonth", "tone": "success", "title": "Juillet, meilleur mois de l'exercice", "text": "11 938 €, contre 12 257 € l'an dernier." },
                { "key": "unpriced", "tone": "warning", "title": "13 séjours sans montant", "text": "…",
                  "action": { "label": "Voir les séjours", "tile": "stays", "scope": "unpriced" } } ],   // rule 35
  "properties": [ { "propertyId": 1, "name": "…", "colorIndex": 0, "revenue": 22104, "occupancy": 0.38, "revenuePerNight": 154 } ],
  "totalRevenue": 61453, "totalOccupancy": 0.36,                        // « Tous les logements » card (never filtered)
  "tiles": {
    "collected": { "amount": 52692, "shareOfRevenue": 0.86 },
    "toCollect": { "amount": 5127, "stays": 12 },
    "late": { "amount": 7054, "stays": 20, "payouts": 2 },            // payouts: late platform payouts among the stays (rule 34)
    "stays": { "count": 137, "upcoming": 17 },
    "properties": { "count": 4, "leader": "Lodge" } | { "count": 1, "name": "…", "revenue": 22104, "revPar": 61 },
    "channels": { "commission": 6225 }
  },
  "revenueMonths": [ { "month": "2026-01", "label": "janvier 2026", "initial": "J", "short": "janv.", "isCurrent": false,
                       "totalLabel": "3,4 k", "labelOn": "past", "past": 3409, "upcoming": 0,
                       "revenue": 3409, "revenueHt": 3099, "nights": 26, "previous": 3100 | null,
                       "previousLabel": "janvier 2025", "inWindow": true } ],
  "occupancy": [ { "propertyId": 1, "name": "…", "colorIndex": 0, "average": 0.38 | null,
                   "months": [ { "month": "2026-01", "label": "…", "initial": "J", "current": 0.22 | null, "previous": 0.18 | null } ] } ]
}
```

> 2026-11-05 — the payload also carries `hero.revPar`, `hero.openNights`, `hero.occupiedNights`,
> `occupancyAll` and `comparison` (every headline figure against last year): see
> `specs/accounting/finance-revpar-year-over-year.md`. No field above changed.

`GET /api/finance/dashboard/detail/:tile` — same query; `:tile ∈ collected | toCollect | late | stays
| properties | channels`; extra `until=` for `toCollect` (omitted → today + 1 month, echoed as
`projection.until`), `scope=window|upcoming|unpriced` for `stays` (rule 35). `late` rows carry
`overdueItems: [{ kind: deposit|balance|payout, paidField: depositPaid|balancePaid, label, amount,
dueDate }]` (rules 34, 38) and its totals `payouts: { count, totalAmount }` (rule 34). `stays` rows
carry `amountMissing` (rule 39); with `scope=unpriced`, `totals.nights` is the insight's uncovered
nights. Each
returns `{ rows, totals }` shaped for its table (amounts, labels, due dates, chips), never computed on
the client. Unknown tile → 404; invalid window or unknown logement → 400 `{ error }`.

`GET /api/finance/goal-context` — `{ current: { key, label, revenue }, next: { key, label } }` for the
Settings goal fields (rules 26 + 28).

`PUT /api/settings` (existing) — `accounting.revenueGoals: { "2026": 85000, "2027": null }`.

Logement colours: the server gives each logement a stable slot `colorIndex` in `properties` order
(also on the `properties` detail rows); the client paints it from `theme.palette.chart.series` (rule
45), so a logement keeps its colour across charts. `insights[0]` (`bestMonth`) follows rule 43.

**Integrated review of inte/plugins (2026-10-19)** — rule 47: `client/src/theme.js` gains `palette.neutral` (soft `#EEEBE4`,
text = `text.secondary`) and `palette.chart.channels`; `YearOverYearBadge`, `BookingPaceCard`,
`InsightCard` and `FinancePage` read tokens only.

---

## 5. Data model

- `app_settings.revenueGoals TEXT` — JSON object `{ "<exercise key>": amount }`, default `NULL`.
  Idempotent `ADD COLUMN` in `database.js`; existing installs start with no goal. No other change.
- **Data impact:** none on existing records; read-only aggregation otherwise.

## 6. UI / UX

Order, top to bottom: `PageActionBar` (« Suivi financier », refresh; the title shows on `xs` too since 2026-10-18 — `titleOnXs`, the bar was an empty white strip on a phone; since 2026-10-19 that title is the top bar's, `specs/planning/shell-and-home-day-first.md` rule 15) → toolbar (exercise + period
selector) → logements strip → ink hero → three insight cards → six tiles (+ open table) → « Revenu
par mois » and « Taux d'occupation » side by side.

- **lg / md**: hero on two columns (figure + goal | six figures, rule 55; from `lg` only since rule 52), curve full width inside the hero;
  tiles 6 across on a wide screen (xl, ≥ 1536 px) and 3 across below, since the
  sidebar leaves too little room for six readable captions; charts side by side (lg), stacked (md).
- **Insights** (rule 43): a grid of as many 210 px columns as fit — four across at 1280 px, two at
  900 px with the sidebar, one on a phone; the text wraps, never cut.
- **Revenu par mois** (rule 44): totals above the columns, current month marked; « janv. » from `sm`,
  initials on `xs`.
- **Hero** (rule 46): the curve is 56 px high until the exercise's first month is over, 120 px after.
- **xs**: toolbar stacked; strip scrolls horizontally; hero single column; insights stacked; tiles
  2 across; open table as cards; charts stacked, small multiples one per row. No horizontal page
  scroll.
- Loading: `LoadingState` for the page, a lighter spinner in the detail panel while its table loads.
  Error: `ErrorAlert` with retry, per call.
- Copy is French and lives next to the components (the page's `TILES` configuration, `PERIOD_MESSAGES`
  in `PeriodSelector`, `TITLES` in `FinanceDetailPanel`).
- A payment the server refuses (e.g. `409` on a drifted reservation) shows its message in an
  `ErrorAlert` above the open table; nothing is reloaded.

## 7. Test plan

### Server unit tests (one file per subject)
- [x] `tests/utc-timestamp-local-day.unit.test.js` (5, 2026-10-30) — rule 50: « Créé le » on the Paris day, the pace's `bookedOn`, an iCal (ledger) and a manual cancellation at 23:30Z booked and cancelled on their Paris days, the arrival payment refused before the Paris booking day and its earliest date on the fiche
- [x] `tests/utc-timestamp-paris-day-labels.unit.test.js` (4, 2026-10-30) — rule 50: the price check's booking day, « Demandée le » and « Déjà envoyé le » stamped 23:30 UTC read on their Paris day
- [x] `tests/complement-history-paris-day.unit.test.js` (2, 2026-10-30) — rule 50: no history window any more (pricing-components rules 74, 76) — the complement's lost option and the tax a legacy complement collected are read from its split and its allocations
- [x] `tests/finance-late-installments.unit.test.js` (3, spec review 2026-10-27) — rule 49; client `FinancePage.settle-late-installment.test.jsx` (1)
- [x] `finance-window.unit.test.js` (4) — rules 1-2: the three window kinds, refusals.
- [x] `finance-custom-window-cap.unit.test.js` (4) — rule 51: 750-day cap, 9999 refused at once, the weekly curve ends on the window's last day.
- [x] `date-horizon.unit.test.js` (1 of 12) — rule 51, reading of 2026-11-02: « Au » on the date horizon accepted, one day past it refused (400).
- [x] `impossible-day-is-a-refusal.unit.test.js` (2 of 3) — rule 51, reading of 2026-11-03: an impossible « Du » / « Au » (month 13 or 00, day 00 or 32) is « Deux dates à choisir. », 400 on the dashboard and its detail, never a throw.
- [x] `finance-occupancy.unit.test.js` (5) — rules 24-25: closures (global, per logement, exclusive end),
      closed month = gap, ÷ 0 guarded, revenue per night, RevPAR.
- [x] `finance-year-over-year.unit.test.js` (6) — rules 17-21: coverage per scope, comparable months,
      partial badge, like-for-like « as it stood », no badge without history.
- [x] `finance-insights.unit.test.js` (3) — rule 11: best month, commissions avoided (hidden without
      known commission), late payments wording.
- [x] `finance-dashboard.unit.test.js` (7) — rules 3, 5-9, 13-14, 22: payload shape; Σ months = Σ
      logements = hero revenue; operational tiles ignore the window but honour the logement; goal only
      on the exercise without filter.
- [x] `finance-dashboard-detail.unit.test.js` (6) — rule 13: each table's total equals its tile; payment
      ledger kinds and refunds; « Arrivées d'ici le » totals; website sources with conversion.
- [x] `finance-exercise-months.unit.test.js` (4) — the exercise's month list the charts and the Mois
      selector share.
- [x] `settings-revenue-goals.unit.test.js` (6) — rules 26-27: validation, empty = no goal, persistence.
- [x] `finance-curve-axis.unit.test.js` (5) — rule 30: one graduation per month on the 1st, weekly on a
      month, a custom window starting mid-month, January named by its year on a long window, points
      and graduations on the same day scale.
- [x] `finance-n1-tracking-start.unit.test.js` (4) — rule 33: snapshot known from the tracking start,
      months over on their final figure, no « contre 0 € ».
- [x] `finance-overdue-payouts.unit.test.js` (4) — rule 34: a platform counted as direct is chased, payouts named by the platform's display name,
      late payouts after departure + delay, the insight names both.
- [x] `finance-distinct-nights.unit.test.js` (5) — rule 35: distinct nights, priced nights, 0 € stays
      insight and its `unpriced` table, pace nights.
- [x] `local-today.unit.test.js` (3) — rule 37: the local day, every helper, no `toISOString` today.
- [x] `local-today-email-runners.unit.test.js` (3) — rule 40: the draft preview's local day across midnight and a DST change, no `isoToday` copy left in the email runners.
- [x] `finance-settle-overdue.unit.test.js` (2) — rule 38: a late payout names `balancePaid` only, a
      late acompte and solde their own flags.
- [x] `finance-unpriced-filter.unit.test.js` (2) — rule 39: the filter total equals the insight's
      nights, `amountMissing` on 0 € stays only.
- [x] `plugins/hourly-resources/tests/hourly-not-before-local-day.unit.test.js` (1) — rule 37 note: at
      00:30 local, « not before » is today 00:30.
- [x] `finance-overdue-payout-net.unit.test.js` (3) — rule 41: GdF 11 (1 545 €) and Abracadaroom 22275
      (573,77 €) shapes on « En retard », its detail and « À encaisser »; no commission → the solde;
      the home dashboard card claims the same payout.
- [x] `finance-overdue-zero-payout.unit.test.js` (2) — rule 42: commission = solde → out of « En
      retard » (tile 240 €, 1 stay); commission > solde → no home dashboard card.
- [x] `finance-charts-readability.unit.test.js` (7) — rules 43-46 and booking-pace rules 14-15: best
      month among the months over / leading month and their wording, ties to the earliest, a month in
      the red never best, the written totals and their segment, month abbreviations, current month,
      colour slots, short curve on the current and a future exercise only, pace current month and
      `hasComparison`.
- 2026-10-18 (rule 37 note): the « today » fixtures of `financeDashboardFixture.js`, `finance-model`,
  `finance-fiscal-year-summary`, `finance-per-property-revenue`, `clients-directory`,
  `sas-stay-payment`, `single-payment-at-check-in`, `arrival-payment-fiche-model`,
  `settings-revenue-goals`, `refunds-model` and `devis-price-lock` read `utils/localDate`; the
  school-holiday sync suite fixes its clock at local noon.
- 2026-10-18: `finance-dashboard.unit.test.js` rule 14 counts the seed's late Airbnb payout (rule 34);
  `finance-insights.unit.test.js` reads the rule 36 wording.
- Removed with their code: `financeBreakdown.unit.test.js`, `finance-exercise-overview.unit.test.js`;
  the breakdown case of `finance-refunds.unit.test.js` now reads `getSummary`.

### Client tests
- [x] `pages/__tests__/FinancePage.round3.test.jsx` (1, 2026-11-06) — rule 58: the revenue badge without its span, the notice saying it.
- [x] `components/__tests__/FinanceHero.light-card.test.jsx` (4, 2026-11-05) — rule 52: white card, divider border and fir rule, kicker in fir, light pills (`text` on `soft`) and light « i », no `onInk` token left.
- [x] `PeriodSelector.test.jsx` (3) — rules 1-2: month window, reversed and missing dates refused.
- [x] `PeriodSelector.window-cap.test.jsx` (2) — rule 51: a window wider than 750 days refused on the spot, never sent.
- [x] `PeriodSelector.date-horizon.test.jsx` (2) — rule 51, reading of 2026-11-02: « Au » past the date horizon refused on the spot, never sent.
- [x] `FinancePage.refused-window-link.test.jsx` (2) — rule 51, reading of 2026-11-02: a refused custom link keeps the period selector, sends nothing, loads once fixed.
- [x] `PeriodSelector.server-today.test.jsx` (1), `FinancePage.server-today.test.jsx` (1) — rule 51, review of PR #938 (V2): the window is judged from the server's day (`today` prop, `GET /api/today`), not the device's.
- [x] `PeriodSelector.real-day.test.jsx` (6), `FinancePage.refused-load.test.jsx` (6), `FinancePage.server-day-arrives.test.jsx` (1) — rule 51, reading of 2026-11-03 (audit R20): a date not a real day or missing refused as « Deux dates à choisir. », a padded half-typed year judged by the window; every refusal keeps the toolbar; the server's day lifting a refusal loads the dashboard.
- [x] `SelectableTile.test.jsx` (2) — rule 13: expanded state, controlled panel.
- [x] `YearOverYearBadge.test.jsx` (3) — rules 18, 20: hidden without comparison, partial wording.
- [x] `SmallMultiplesLineChart.test.jsx` (5) — rules 10, 22, 23: the three chart tooltips (curve;
      one line per year; own logement only, gap never 0 %).
- [x] `FinancePage.dashboard.test.jsx` (6) — rules 4, 12, 13, 15, 16: no tile open on arrival, tile
      opens / closes its table, logement strip above the hero and in the URL, window read from the
      URL, payment checkbox PATCHes then reloads, a refused payment shows its message, cards on xs.
- [x] `FinancePage.late-and-unpriced.test.jsx` (4) — rules 34-36: payout chip in « En retard »,
      « Voir les séjours » opens « Sans montant », channels tile wording, « Encaissable d'ici le » on the
      server's date. Fixtures shared through `financePageFixtures.jsx`.
- [x] `FinancePage.settle-overdue.test.jsx` (2) — rule 38: « Marquer payé » on a payout sends
      `{ balancePaid: true }` only, on a late acompte `{ depositPaid: true }` only.
- [x] `FinancePage.unpriced-chips.test.jsx` (1) — rule 39: « Montant à saisir », no « Réglé » nor
      « non payé », total in the insight's nights.
- [x] `SettingsFiscalYearSection.revenue-goals.test.jsx` (4) — refusals disable Enregistrer, hint.
- [x] `FinanceDashboard.radii.test.jsx` (3) — rule 32: tile and banner at 14 px, logement card at
      10 px, as the browser computes them from the theme.
- [x] `chartPalette.contrast.test.js` (2) — rule 45: the palette is `theme.palette.chart`, marks ≥ 3:1
      (the sand bar's edge included), ticks and values ≥ 4.5:1, the sand bar never alone.
- [x] `FinanceCharts.readability.test.jsx` (8) — rules 43-46 and booking-pace 14-15: abbreviation
      vs initial and the current-month mark, the total above its column, the insight column wraps, the
      pace tick (current month, écart row only with a comparison, focus ring, `aria-pressed`, label
      with its unit, Enter opens the month), the scroll target centring the current month, a month's
      lines without « à la même date » when not comparable, a logement name in ink, the hero curve at
      56 px then 120 px.
- 2026-10-19: `financePageFixtures.jsx` carries `colorIndex` instead of `color`.
- Removed with their components: the `FinanceExerciseOverview`, `RankedBarList`,
  `FinanceBreakdownDialog`, `ChannelBreakdownCard` suites and `FinancePage.test.jsx`.

### Manual UI verification (2026-09-29, isolated instance on a copy of the dev database)
- [x] Hero, logement table and channel table add up; each tile equals its table's total, for the
      exercise, a month, a custom window and one logement; the reversed window is refused.
- [x] Ticking a solde in « À encaisser » moves the tile (4 399 € → 3 693 €) and removes the row.
- [x] Month tooltip on one line per year; occupancy tooltip on its own logement only.
- [x] Goal set in Réglages → TVA & exercice shows in the hero (75 %, reste 7 370 €).
- [x] Every block of today's page found again (mapping table of the summary HTML).
- [x] 375 / 900 / 1280 px, no horizontal page scroll; tables as cards on a phone.
- [x] E2E suite.

### Manual UI verification of rules 33-37 (2026-10-18, copy of the Solio database)
- See the PR of the mega review #5 finance fixes: 390 and 1280 px, Finance page insights, « En retard »
  with payouts, « Sans montant », « Encaissable d'ici le ».

### Manual UI verification of rules 38-39 (2026-10-18, copy of the Solio database)
- See the PR #702 follow-up: 390 and 1280 px, « Marquer payé » on a payout row, « Sans montant ».

### Manual UI verification of rules 43-46 (2026-10-19, copy of the Solio database)
- [x] 390 / 900 / 1280 px, current exercise 2026-2027 on 19 October: four insights, none cut (4 across
      at 1280 px, 2 × 2 at 900 px, one column at 390 px, after the review of PR #719); « Août, en tête des réservations : 805 € · Mois à venir. »; no horizontal page scroll.
- [x] Exercise 2025-2026: « Août, meilleur mois de l'exercice · 8 226 € »; totals 569 / 2,6 k / 3,5 k /
      1,4 k / 5,3 k / 8,2 k / 1 k above the columns at 390 px without collision.
- [x] Hero on 19 October: curve 56 px; on 2025-2026: 120 px.
- [x] Server suite 5 570 / 5 570, client Vitest 1 811 / 1 811.

### Manual UI verification of rules 30-32 (2026-09-29, dev database)
- [x] 1440 px: ink banner, figures centred in their grid, tiles and strip at 14 / 10 px; graduations
      oct. → sept. on the exercise, 1 / 8 / 15 / 22 / 29 août on a month, « 2025 … 2026 » on a
      21-month custom window.
- [x] 390 px: banner single column, graduations thinned without overlap, no horizontal scroll.
- [x] Client Vitest (1407), server suite (4587), E2E suite (84 passed, 1 skipped).

**Integrated review of inte/plugins (2026-10-19)** — rule 47: `components/__tests__/YearOverYearBadge.soft-tokens.test.jsx` (8: each badge tone,
each insight tone, the channels token).

- **2026-10-27 audit (rule 48):** `finance-insights-money-format.unit.test.js` (1 test).

## 8. Out of scope

- **An occupancy heat band** (one coloured cell per month on a phone), proposed by the UI/UX review of
  2026-10-18 as an alternative to the small multiples from three logements: **never** (decision 11,
  2026-10-19). The small multiples stay on every breakpoint.
- The other finance proposals of that review not retained on 2026-10-19 (occupancy ticks and labels,
  detail tables on `md`, tourist-tax strip, one number formatter, accounting chips): not in this
  change.

- Occupancy and price « hébergement seul » (extras excluded) — revenue per night uses the page's basis.
- Pace / pickup and booking lead time: `createdAt` of iCal stays is the import date.
- Guest origin, returning guests, reviews: data missing or too sparse.
- Goals per logement or per month.
- Changing the accounting or tourist-tax pages.

## 9. Open questions

All resolved on 2026-09-29:

- Q: Delivery in one PR or several?
  - A: **One PR, three commits** (settings goal · dashboard API · page), so the app is never
    half-migrated between merges.
- Q: Direction, occupancy chart, last year in the month chart, default tile?
  - A: Direction A with the green hero of C; small multiples per logement; last year's column side by
    side; no tile open on arrival (mock-up version 3).
- Q (2026-09-29, after 3.7.0): colour of the banner once the gradient and halo go?
  - A: **Ink** (`#27251F`) with honey accents, chosen on `docs/specs/2026-09-29-finance-dashboard-polish.html`
    over a flat fir green and a white card (rule 31).
- Q (2026-11-05, Finance reporting inspired by HIPPOCAMP): ink banner or light card, now that the
  synthesis, tourist-tax and profile pages are white report cards?
  - A: **Light card** (« Carte claire », variant 3 of `docs/rapports/2026-11-05-bandeau-suivi-financier.html`),
    Adrien's decision of 2026-11-05: rule 52, which supersedes rule 31.
