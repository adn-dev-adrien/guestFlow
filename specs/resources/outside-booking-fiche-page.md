# Outside booking fiche — a full page, opened where you are; its arrival reached like a stay's

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-01) |
| **Branch** | `feature/outside-booking-fiche-page` |
| **Created** | 2026-12-01 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Maquette** | `docs/rapports/2026-12-01-outside-booking-fiche.html` |

---

## 1. Context

A booking of an hourly resource made **outside a stay** (the bain nordique for an outside guest) has two screens today:

- **The editor** — `ResourceBookingDialog`, a dialog that only exists inside Calendrier › Ressources
  (`ResourcePlanningPage`). To open it from the Planning, the card navigates to
  `/resource-planning?booking=<id>&resource=<id>&date=<d>` (amendment 2026-11-13 of
  `plugins/plugins-phase-3c-hourly-resources.md`): the page moves to the booking's resource and week, then opens the dialog.
  Closing it leaves the operator on Calendrier › Ressources, not on the Planning they came from.
- **The « Passage » page** — `OutsideBookingPage` at `/passages/:bookingId`
  (`gift-vouchers/gift-voucher-campaigns.md` rule 53): read-only (client, session, sales, payments, terms, arrival,
  history), reached from the Calendrier, the gift vouchers, the arrival SAS and a small « Ouvrir la fiche » link on the
  planning card.

The « Arrivée » button of the planning card has the same detour: `/resource-planning?arrival=<id>`.

A stay's reservation, by contrast, has one fiche (`/reservations/:id`), a page of its own, opened from anywhere with
`?from=`, and both « Enregistrer » and « Annuler » return where it was opened.

## 2. Goal

An outside booking has one fiche, a full page like a stay's reservation: it opens directly from wherever the operator
clicked it, and closing it (back, Annuler, Enregistrer, Supprimer) returns them there. Its arrival (mini SAS) is reached exactly
like a stay's SAS: the same icon on the planning card, the same day lock for reception, and a row in « Arrivées du jour ».

## 3. Functional rules

**One fiche**

1. An outside booking has a single fiche, at `/passages/:bookingId`. It shows and edits everything: the editor's
   content (date, mini day planner, start/end, people, offered time, client, logement, notes, payment, invoice) and the
   « Passage » consultation blocks (sales, payments, terms accepted, arrival and absence, history). The dialog
   `ResourceBookingDialog` is removed.
2. A new outside booking is created on the same page, at `/passages/nouveau?resource=<id>&date=<YYYY-MM-DD>&time=<HH:MM>`.
   Without a booking yet, the consultation blocks are absent. _(Q1, decided 2026-12-01.)_
3. **The fiche takes the form of a stay's reservation fiche** (`pages/ReservationPage.jsx`), element for element, and
   drops what has no meaning for a session (decided 2026-12-01). See §6 for the map. The bar's subtitle carries the
   booking's card state (`StatusBadge`: « À encaisser », « Reste … », « Payé », « Arrivé », « Absent ») from the
   server's `cardState`. Title: `Modifier la séance` / `Nouvelle séance` on the left, the client's name and
   `<resource> · <dd/MM> · <start>–<end>` in the bar's `center` from lg, the same line as `identity` below lg — as
   `Modifier la réservation` with the client in the centre. _(Q5, decided 2026-12-01: Q4's « Bain nordique · Jean
   Dupont » lives in the centre, not in the title.)_

**Opening — directly, with its origin**

4. Every entry point navigates straight to the fiche with `?from=<the path it was opened from>`:
   - Planning: a click (or Enter/Space) on the whole outside-booking card → `from=/planning` with the day shown;
   - Calendrier: the bath items already carry `/passages/:id` from the server (`calendar-bath-sessions.md` rule 2);
     the page adds `from` as it does for reservations;
   - Calendrier › Ressources: a click on an outside booking block → `from=/resource-planning?resource=<id>&week=<monday>`;
     a click on an empty slot or « Nouvelle réservation » → `/passages/nouveau?…&from=…`;
   - gift vouchers (list and detail) and the arrival SAS « Ouvrir la fiche » keep their links; with no `from`, the
     page falls back to the browser's previous in-app entry, then to `/planning` (`navigateBack`).
5. The one-shot hand-off `?booking=&resource=&date=` of Calendrier › Ressources is removed; so is the « Ouvrir la
   fiche » link of the planning card (the whole card opens it).
6. Calendrier › Ressources keeps the resource and the week on screen in its URL (`?resource=<id>&week=<monday>`,
   replaced on each change, not pushed), so returning from a fiche lands on the same resource and week.

**Closing — back where it was opened**

7. The bar's back arrow and « Annuler » return to `from` (`navigateBackWithFrom`), whatever the fiche's state.
8. « Enregistrer » saves, then returns to `from`. _(Q2, decided 2026-12-01.)_ It stays on the fiche only when the save
   leaves something to read or do: the stored price differs from the preview (the existing « Enregistré à … —
   l'aperçu affichait … » warning), an invoice outcome to act on (a Qonto refusal, `ISSUER_REFUSED`), a refused payment.
   A created booking that stays is replaced in the URL by its id (`/passages/<id>`, `replace`).
9. « Supprimer » (after its existing confirm) deletes and returns to `from`.
10. Unsaved changes are guarded exactly as on the reservation fiche: back arrow, « Annuler », the browser's back and a
    reload ask through `UnsavedChangesDialog` (`utils/backGuard.js`), « Rester » / « Quitter sans enregistrer ».

**Arrival — the mini SAS is reached exactly like a stay's SAS** _(decided 2026-12-01)_

11. The outside-booking planning card carries the stay card's SAS launcher (`components/ReservationCard.jsx`): a large
    icon (`ChecklistIcon` 40 px, « Accueil ») on every outside booking, whatever its day, which opens the visit's mini
    SAS (`ResourceArrivalDialog`) **on top of the planning**; closing leaves the operator on the planning, a completed
    arrival reloads the day. Once the visit is arrived the icon becomes `CheckCircleIcon` (success) « Revoir l'accueil »
    and still opens it. The small « Arrivée » button and the `/resource-planning?arrival=` route are removed. On the
    fiche, the bar's « Accueil » / « Revoir l'accueil » opens the same SAS on top of the fiche.
15. **Day window, as for a stay** (amends `sas/outside-booking-sas.md` rules 5, 6 and 51). The administrator opens and
    commits the mini SAS on any day. Reception is bound to the session's day window (`D 00:00 → D+1 04:00`, the stay
    SAS's `sasEditWindow`) and cannot reopen a done visit: the server resolves `arrivalSasLock`
    (`null | 'done' | 'past' | 'future'`) through `sasEditWindow.sasLockReason`, ships it in the reception payload only
    (an admin payload carries none, as `utils/receptionView.js` does for stays), and refuses a reception commit outside
    it (`403`, same codes as the stay SAS). `409 ARRIVAL_NOT_TODAY` no longer applies to the administrator.
16. **Done state.** Every booking payload carries `arrivalSasDone` (the visit is arrived), which draws the green check.
    `actions.arrive` is replaced by this pair (`arrivalSasDone` + `arrivalSasLock`); `actions.noShow` is unchanged.
17. **Locked icon.** When `arrivalSasLock` is set the icon is greyed, stays focusable, and its tooltip gives the reason
    from `constants/receptionSasLock.js`, with words for a session: « Accueil déjà fait — modification réservée à
    l'administrateur », « Séance passée — seules les séances du jour sont modifiables », « Séance à venir — modifiable
    le jour de la séance ».
18. **Reception.** The outside-booking card stays unopenable for reception (no fiche, rule 14); its icon is its only
    action. The mini SAS no longer depends on an admin-only route.

**Arrival — « Arrivées du jour » on the Accueil** _(decided 2026-12-01; **superseded 2026-12-08** by `specs/planning/dashboard-upcoming-events.md`: the day's visits are now an « Arrivée » tile and a « Départ » tile of the single « Événements à venir » list, drawn through `dashboard.events`, fed by `ctx.dayEvents`. Rules 19-21 below describe the replaced « Arrivées du jour » row; the click rules of rule 20 (administrator → fiche, reception → SAS unless locked) carry over to the tiles.)_

19. The day's outside visits (no stay, not absent, `date` = today, Europe/Paris) appear in « Arrivées du jour »
    (`pages/Dashboard.jsx`) among the stays' arrivals, ordered by time by the server. A visit row reads: time = session
    start, Logement = the resource's name, Client, the party (« 2 pers. · Hors séjour ») in the beds column, the
    payment state (admin only, as for stays), « — » in « Prêt » and the « Arrivé » badge once arrived (no checkbox: a
    visit is marked arrived only by its mini SAS).
20. Clicking a visit row: reception → the mini SAS, on top of the Accueil (same lock as rule 17); administrator → the
    visit's fiche with `from=/`, as a stay row opens the stay's fiche. _(Q3, decided 2026-12-01.)_
21. The Accueil knows nothing of the plugin: the visits reach it through a server plugin contribution to the
    planning-today payload (`api.getPlanningToday`, `arrivals[]` items with `kind: 'visit'`), and the row renderer comes
    from a client plugin slot (`dashboard.arrivals`). With the plugin off, nothing changes.
    The Accueil tells a plugin's item from a stay by its `pluginId` (added by `utils/dayArrivals.js`), never by its
    `kind`: every reservation row carries `kind: 'reservation'` too, and reading `kind` hid every stay arrival in
    4.13.0–4.14.0. _(Fixed 2026-12-04.)_

**Unchanged**

12. Every rule of the editor is kept as it is today, only moved: the price is the server's preview, the minimum
    duration and the overlap refusals, payment « À l'arrivée » / « Maintenant » with tender lines, the invoice block, a
    paid or frozen booking cannot be deleted, « Client absent » and « Retirer le paiement » keep their confirms. The
    server stays the only authority (no new client computation). _(Amended 2026-12-10, loop dec2 r3 hourly-resources-d2:)_ the « Heure de début » / « Heure de fin » lists always include the stored start and end and never grey them for today's opening hours, minimum or own-slot availability; end-after-start still applies to them (`OutsideBookingPage.stored-hours.test.jsx`).
13. A session of a stay (`kind: 'session'`) still opens its reservation fiche, with `from`.
14. Reception keeps no access to `/passages` (calendar items without `path`, planning card not openable).

**Same parts as the reservation fiche** _(decided 2026-12-01, second review)_

22. **Shared, not copied.** Every block the two fiches have in common is ONE component used by both (§4.2 « Shared
    with the reservation fiche »), so a fix or an improvement reaches both at once. The session fiche renders no
    hand-made copy of a reservation-fiche block; where a block needs a session variant, the variant is a prop of the
    shared component.
23. **Sizes.** The session fiche uses the reservation fiche's frame and sizes unchanged (measured on master at 1440 px:
    left column 745 px + summary 320 px, gap 24, page padding 24/16; section cards radius 28, border, card shadow,
    content padding 16 (12 on xs), `sectionHeader` 20.8 px; fields 56 px; summary card radius 14, padding 16; history
    card radius 14). They come from the shared components, not from page-level `sx`.
24. **Séance strip.** The « Séance » card carries the reservation fiche's tile strip (`MiniPlanningStrip`, shared):
    the day's half-hours as tiles from the resource's opening to its closing, ‹ › and « Recentrer », the booked ones
    hatched and refused, the session's tiles filled whole, its end hour included (17:00–18:00 fills
    17h00, 17h30 and 18h00 — 2026-12-25), its start and end tiles marked by a thick border; « Heure de début puis heure de fin à cliquer. » The slots, their state and the refusals come
    from the server (`occupied-slots`, preview).
    **Turnover (2026-12-23).** A tile refused only because of another booking's turnover — the reset after it, or
    the reset a session ending there would need before it — is drawn « remise en état » (error soft, dashed error
    border, the Resource planning page's sign) and refused, its tooltip and accessible suffix « remise en état »; the
    booked hours themselves stay hatched « déjà réservé ». The edited session's own turnover (the resource's
    `turnoverMinutes` after its end) is drawn the same way, from the tile after the end hour (a session ending at 18:00
    with a reset of up to 30 min marks 18h30), and stays clickable (to lengthen the session). The end is picked on its own
    hour (17h00 then 18h00 = 17:00–18:00); the closing hour has a tile, clickable as an end only; while the end is picked, a
    turnover or booked tile the session may end on is clickable (2026-12-25). A legend
    under the strip names « Séance », « Déjà réservé » and « Remise en état » (the last only when a turnover tile
    shows). Display only: what is free or refused is unchanged. Mock-up: `docs/specs/2026-12-23-session-strip-turnover.html`.
25. **Participants.** The card is « Participants » (not « Voyageurs »), with the capacity beside its title as the
    reservation fiche does (« Capacité : 6 personnes ») and one `QuantityField` « Personnes »; the equipment-per-person
    note under it.
26. **Options.** An « Options » card lists the resource's « Options proposées » — the list sold with the session on
    the website (`suggested_articles` of the resource, `site-outside-resource-booking.md` rules 34-37), in its order —
    as the reservation fiche's option rows (`OptionRow`: title, price rule, switch, « Qté » and « Total »). An option
    switched on becomes a line of the visit's sale on save; one bought on the site shows switched on. The summary lists
    them under « OPTIONS » with the reservation fiche's « Offrir » toggle. The sale lines (« Ventes de la séance »,
    each with its status and payer) sit in this card, where the reservation fiche shows « Ventes du séjour ».
    _(Amended 2026-12-25:)_ on a stored booking only the options it carries (stored, or switched on before saving)
    stay in view; the others fold behind « Voir l’option » / « Voir l’autre » / « Voir les N options | autres » (the
    reservation fiche's wording), « Réduire » folds them back; a booking being created shows them all
    (`OutsideBookingPage.options-fold.test.jsx`).
27. **Finance = the reservation fiche's Finance.** Same card and parts: « Actualiser tarifs »; « Prix séance brut »
    (the server's) and « Prix séance ajusté » (« Prix ajusté », « Réduction (%) », « Les ventes ajoutées plus tard ne
    sont pas couvertes. ») ; « Paiements » as ledger rows served by the server in the reservation ledger's row
    contract (`specs/payments/reservation-payment-ledger.md`): label, amount with the pencil (« Montant ajusté (€) »,
    « Calcul auto (…) » / « Montant figé — l'écart est absorbé par le total de la séance. »), state badge, « Marquer
    payé » opening `PaymentMarkForm` (« Perçu le », the tenders, split payments, shortfall), « Modifier » on a paid
    row, the reconciliation badge (« À rapprocher » / « Rapproché »), payment-link actions; « + Nouveau remboursement »;
    then « Facture » (`BookingInvoiceBlock`). Removed as meaningless for a session: Échéancier, Acompte, Caution,
    « Sans acompte », « Taxe de séjour en complément », « Déclarer une pénalité », « + Nouvelle note ». The former
    « À l'arrivée / Maintenant » toggle is gone: unpaid reads « À payer à l'arrivée », « Marquer payé » pays now.
28. **Reconciliation keeps working.** A visit paid on the fiche (any tender, adjusted amount included) stays in the
    core `standaloneSales` module exactly as a mini-SAS payment does, so the day's card batch (`reconciliation/matcher.js`
    rule 31) and « Autres fiches » keep counting it with the amount actually received; a payment-link payment keeps its
    Mollie source; the ledger row shows the reconciliation state the online-payment plugin answers for that payment.
    No reconciliation rule changes.
29. **Summary.** The « Résumé tarifaire » follows `PricingSummary`'s rows: subtitle (`<resource> · date · times`),
    « Prix séance » (struck brut + adjusted when adjusted) and its duration note, « Temps offert » with its stepper
    **vertically centred on its label**, « OPTIONS » group with « Offrir », « Total HT » / « TVA », « Total de la
    séance » in fir _(« Déjà payé » / « Reste à payer » and the payment chips left on 2026-12-26: « Finance » says them, rule 46)_. Built from the shared summary row components, not
    re-styled.

30. **Reconciliation badge on a visit's payment** _(decided 2026-12-01, after the server pass found no per-payment
    state)_. The reconciliation remembers which outside-sale payments a confirmed bank credit covered: when the
    operator confirms a day's card-batch proposal (`matcher.js` rule 31) that counted outside-stay card sales, the
    plugin writes one row per covered `standalone_sale_payments` row (new table `bank_reconciliation_sale_payments`:
    transactionId, salePaymentId, amountCents, groupId, createdAt, createdBy), and removes them when the line or group
    is undone. A Mollie payment-link payment is covered when the Mollie settlement that carries it is reconciled (the
    existing `mollie_settlement_payments` link). `buildVisitLedger`'s `reconciliationOf(payment)` reads these: card,
    transfer and Mollie payments show « À rapprocher » until covered, then « Rapproché »; cash, cheque and gift
    voucher show no badge. **Amended 2026-12-28 (`specs/payments/payment-row-status.md`):** the badge is no longer a line of its own — a payment is told on the row of the bucket it settled (rule 36), its tone is the badge (`pending` « attendu en banque » = « À rapprocher », `done` = « Rapproché »), and with no bank reconciliation installed no payment is awaited. The matching itself (which proposals exist, their amounts, their order) does not change —
    only what a confirmation records. Amends `specs/accounting/qonto-bank-reconciliation.md` rule 31 (« nothing is
    written for them » becomes « one row per covered sale payment »). **Amended 2026-12-09:** a Qonto payment-link
    payment (no Mollie split) is « Rapproché » as soon as its reconciliation line exists (second trace in
    `bank_reconciliation_sale_payments`, same transaction as the line); « Défaire » puts it back to « À rapprocher ».

**Arrival SAS of a session = the stay's arrival SAS** _(decided 2026-12-01, third review: « même gestion que pour
les logements, jamais un fonctionnement différent »)_

31. **Same wizard.** The visit's mini SAS becomes the stay arrival SAS's wizard (`ReservationSasDialog`): honey
    header with the step's icon and upper-case title, client · resource subtitle, « Fiche » and ✕, progress bar and
    « n sur N », the round icon above each step's content, « Précédent » / « Suivant » / « Commencer » / « Valider et
    terminer » at the same places, full screen on xs. The steps are the stay SAS's own step components wherever one
    fits, configured for a session; nothing is redrawn. Steps of a session, in order:
    1. **Arrivée** — the stay intro adapted: resource name, client (fir serif), « Hors séjour » badge, date and
       start–end chips, « N participants ».
    2. ~~**Séance** — a « Séance à régler » page~~ _(removed 2026-12-01, owner: « on voit un premier résumé au début
       du sas puis un autre à la fin, il ne faut en conserver qu'un » — the recap is the one kept, for the session
       and for the stay alike: `specs/sas/collect-stay-payment-at-check-in.md` §3.2 amended)_. What is owed on the
       session is settled on the recap (step 5); the online check of rule 32 shows its outcome on the Arrivée page.
    3. **Prestations** — the stay's « Prestations réservées » list: the session line (time, participants) and the
       options already on the visit, with the session's « Temps offert » stepper and « Offrir ».
    4. **Options** — the stay's toggle-list step (as « Restauration »): the resource's « Options proposées » (the
       site's list, rule 26 — towels, drinks, extra bathrobe…), each with its price rule and switch, « Total
       options », plus the existing « Autre article » search. The per-person bathrobe stays the equipment counted from
       the participants (`per-person-equipment.md`).
    5. **Récapitulatif — à percevoir** — the stay recap: lines, « Séance : … » total, the same settlement buttons when
       still owed, « Créer la facture » when paid, « Note (optionnel) », « Valider et terminer ».
32. **Payment checked at opening, only when unpaid.** When the SAS opens on a visit that is not fully paid and has an
    open payment link (Mollie or Qonto, including one created by the website booking), the server asks the provider
    for that link's state before answering (the same call the link poller makes, run now for this visit only), so a
    payment made minutes ago is recorded and the recap asks only what is still owed; the intro shows « Vérification du
    paiement en ligne… » while it runs and « Paiement en ligne reçu : … » when found. A paid visit asks nothing. A
    provider error never blocks the SAS: it shows what is stored, with « Paiement en ligne non vérifié ».
33. **Same roles and windows as the stay SAS** (rules 15-17): admin any day, reception on the day only.
34. **« Envoyer un lien de paiement » in both arrival SAS** _(Q6, decided 2026-12-01: kept for the session AND added
    to the stay)_. The payment step and the recap of the session SAS **and of the stay arrival SAS** carry a fourth
    action beside the three settlement buttons: « Envoyer un lien de paiement ». It mints a link for the amount still
    owed through the core payment-link path (the visit's: `outside-booking-sas.md` rules 39-42; the stay's: the
    reservation's existing payment-link request), shows it with « Copier le lien » and « Envoyer par e-mail »; the
    e-mail leaves only on that explicit click, to the client's address, in the client's language (no e-mail leaves
    by itself). The step then reads « Lien envoyé — en attente du paiement » and lets the operator go on as with « Pas
    maintenant »; a link paid later settles the amount (rule 41 of the outside SAS; the reservation's link poller for
    a stay). Amends `specs/sas/collect-stay-payment-at-check-in.md` and `specs/sas/sas-recap-payment-buttons.md`.
35. **Shared, not copied** (rule 22 applies): the wizard shell, the step header, the payment step, the settlement
    buttons, the toggle list and the recap are the stay SAS's components, extended by props where a session needs it;
    `ResourceArrivalDialog`'s own layout is removed. The server keeps one visit commit (`outside-booking-sas.md` rule
    21) — the wizard collects, then commits once.

**What is added during the session is billed by moment, as on a stay** _(decided 2026-12-01, fourth review: « le même
fonctionnement que pour les logements pour les ajouts d'option ou service durant la séance … à l'arrivée ou au départ
… réutiliser un maximum de ce qui existe »)_

36. **Buckets by moment.** A visit's money is split like a stay's (`specs/sas/complement-buckets-by-moment.md`,
    `specs/sas/arrival-departure-sas.md` §3.3): **Séance** (the booking: session + options chosen when booking, paid
    online at booking or at the door — the stay's solde), **Complément d'arrivée** (what the arrival SAS adds — the
    stay's arrival complement), **Complément de fin de séance** (what is added after the arrival: from the fiche once
    the visit is arrived, or in the departure SAS — the stay's end-of-stay complement,
    `specs/sas/mid-stay-extras-to-end-of-stay-complement.md`). The server assigns a line to its bucket by the moment it
    is sold; the client never decides. Each bucket is a ledger row of the fiche (rule 27) and a group of the summary
    (« À l'arrivée », « En fin de séance »), with the stay's wording and order. **Amended 2026-12-28 (`specs/payments/payment-row-status.md` rules 1-5):** the payments are no longer listed apart (`ledger.payments` is gone): a bucket settled by one payment is one row carrying it (date, tenders, bank state, « Modifier »); a payment that settled several buckets at once is one merged row « Séance + complément d'arrivée »; a bucket paid in several payments or in part has one row per payment (its share) then « <bucket> — reste » with « Encaisser », its amount frozen. The server derives each payment's share per bucket from the sale's allocations (`standaloneSale.paidByOf`).
37. **« Montant ajusté » is per bucket**, exactly as `specs/sas/adjustable-complement-amounts.md`: the pencil of a
    row freezes that row only; the gap is absorbed by that row. _(Reworded 2026-12-01, owner: « même fonctionnement que
    les logements »)_ A frozen bucket **keeps its frozen total and absorbs the lines later sold into the SAME bucket**
    (the arrival reopened and a line added; a line added to the booking before the arrival into a frozen « Séance »),
    as a stay's frozen complement does; a line sold at another moment lands in that moment's bucket and is never
    absorbed by another bucket's freeze. The server computes every line's target first (a line of a still-frozen
    bucket keeps the figure it holds, a line of an unfrozen bucket goes back to its own price), then the absorber
    takes what the others leave; the arrival and departure quotes show that frozen figure; the payment of a commit
    is taken after the pricing, so a paid line is never lowered by the commit that paid it, and `acceptedTotalCents`
    is judged on the priced document. Clearing the field gives the row back to the engine, paid or not. This
    replaces the single `ledgerAmountCents` freeze of rule 27 (review finding: a later sale was silently absorbed).
38. **Arrival SAS recap** offers the stay's fourth settlement choice « En fin de séance » (≙ « En fin de séjour »,
    `specs/sas/defer-arrival-complement-to-checkout.md`): the arrival complement is deferred; every view then shows one
    merged « Complément de fin de séance » (arrival + end-of-session), one detail, one total, one « payé ».
39. **Departure SAS of a session** = the stay's departure SAS (same wizard, shared components, blue « Départ »
    header), steps: **Départ** (intro: client, « Hors séjour », date, end time, participants) → **Pendant la séance**
    (the resource's « Options proposées » toggle list + « Autre article », into the end-of-session complement) →
    **Serviettes / peignoirs** (« Les serviettes et les peignoirs sont-ils tous rendus ? » Oui / Non — the stay's
    missing-items question) → **Éléments manquants** (only on « Non »: the priced Blanchisserie bath items with
    quantities, the stay's rule 14.ter list) → **Récapitulatif fin de séance** (recalls an unpaid arrival complement as
    the stay's departure SAS does, the end-of-session lines « libellé × qté = total », « Complément de fin de séance »,
    « Règlement de fin de séance » CB / Chèque · Payé en liquide · Pas maintenant · Envoyer un lien de paiement, « Valider
    et terminer »). A session still owed (« Pas maintenant » at the arrival) is recalled too, as « Séance (non réglée) » first
    in the recap, and the settlement collects the whole reste at once (the core files it in sale order: Séance, then
    arrival, then end) — the guest leaves with nothing owed unless « Pas maintenant » again _(amended 2026-12-01: the
    server pass first refused a departure payment while the session was owed, `SESSION_STILL_DUE`; that refusal goes)_. _(Amended 2026-12-01: the departure mark alone is allowed on an invoiced visit; `stamp: false` writes the lines before the payment link without stamping — see §10 review fixes.)_
40. **Opening the departure SAS** _(decided 2026-12-01: there was no departure SAS for a session; three entry
    points chosen)_. (a) **Planning card**: before the arrival the card carries « Accueil » (rule 11); once arrived it
    carries the stay departure card's icon « Départ », which opens the departure SAS in place; once departed, the green
    check « Revoir le départ ». (b) **Reminder**: once the session's end time is passed (server clock, served as a
    flag on the booking payload, e.g. `departureDue`), an arrived visit not yet departed shows the warning chip
    « Séance terminée — départ à faire » on its card. (c) **Fiche**: the page bar carries « Départ » / « Revoir le
    départ » (info) beside « Accueil » once the visit is arrived. Not in « Départs du jour » (not chosen). Reception
    locks as rules 15-17 (« Départ déjà fait — modification réservée à l'administrateur », « Séance passée … »,
    « Séance à venir … »). The departure is recorded like a stay's (a `departedAt`-style mark on the visit; history
    line « Départ enregistré »); the card then reads « Parti ».
41. **Server reuse.** The buckets, the per-bucket override, the deferral and the departure commit reuse the stay's
    complement machinery wherever it can be called for a sale document (`utils/complementBuckets.js`,
    `reservationSettlement.js`, the SAS departure commit); where it is keyed by `reservationId`, it is generalised to a
    sale context rather than copied. Reconciliation (rules 28, 30) and the books follow the money of each bucket.

42. **The client search of the fiche tells two clients apart** _(added 2026-12-09, audit plugins-misc-5)_. The `ClientSectionCard`
    search keys its options by client `id`, never by the label, so two clients with the same name are two rows (no duplicate-key
    error, no omitted row). A client with no e-mail is listed by its name alone: no bare « — ». Test:
    `ClientSectionCard.homonyms.test.jsx`.

43. **The fiche of a session to create reads the same resource block as a stored one** _(added 2026-12-25, loop dec3 hourly-gift-3)_.
    `GET /resource-bookings/new-resource?resourceId=N` answers `{ resource }` — the shape of the stored fiche's `resource`, equipment
    `{ label, included }` included — so « Participants » says « 2 peignoirs compris ; au-delà, chaque peignoir en plus … » before the
    first save, not « chaque équipement en plus … » (400 `RESOURCE_REQUIRED`, 404 `RESOURCE_NOT_FOUND`). The new-session page no longer
    reads the raw `GET /resources` row. Test: `outside-booking-fiche-page.new-resource.unit.test.js`.
44. **Layout on small and mid screens** _(added 2026-12-25, loop dec3 hourly-gift-1, -6)_. The « Personnes » stepper sits in a single
    column on `xs` and two from `sm` (its field was 0 px wide in four columns at 900 px). The « Séance » strip shows 4 half-hour tiles
    on `xs` (each at least 44 px wide), 8 above. Checked in a browser at 390 / 900 / 1280 px.

    > **Sans test** — pure layout (CSS grid and tile width), proved in a real browser at 390 / 900 / 1280 px; jsdom has no layout.
45. **One word for the object: « séance »** _(added 2026-12-25, loop dec3 hourly-gift-5)_. The Resource planning page says « Nouvelle séance »
    and « 1 séance »; the mail history of a session e-mail reads « Séance du 23/12 » (a counter sale, which may be a bottle or a shop item, reads « Vente du 23/12 » : neutral, like « Vente hors séjour »); a client's purchase line is « Séance »
    (never « Bain »); the departure SAS step « Éléments remis » asks « Tous les éléments remis sont-ils rendus ? ». Stored mail-history
    rows are not rewritten.
    Tests: `ResourcePlanningPage.compact-bar.test.jsx`, `clientPurchases.unit.test.js`.

46. **The session fiche takes the stay fiche's declutter** _(added 2026-12-26, Adrien, loop dec3 hourly-gift-7, « les quatre points »)_.
    (a) « Prix séance brut » / « Prix séance ajusté » fold under « Ajuster le prix » on the Finance card (« Replier » once open; a billed or absent session
    has no button); a set adjusted price or reduction stays as plain text while folded (« Prix séance ajusté : 50,00 € », « Réduction : 10 % »).
    (b) « Ventes de la séance » is one line per sale « <label> · <state> » + amount; « Détail » (shown only when a line has a payer or is « Non pris ») unfolds « Réglé par … ».
    (c) The summary no longer says « Déjà payé », « Reste à payer » nor the payment chips: the Finance ledger closes with them. The per-line coverage captions stay.
    (d) A billed or absent session reads « Séance » as plain facts (Ressource, Date, Logement, Horaires), not greyed fields; the tile strip goes with it.
    Phone: the card is shorter by the tiles, the sales box and the summary rows. Test: `OutsideBookingPage.declutter.test.jsx` (rule 9 of the coverage test amended).
47. **The core's texts do not say « bain »** _(added 2026-12-26, Adrien, loop dec3 genericity-5, « Corriger seulement le cœur maintenant »)_. The core words the hourly resource
    with « séance » (or the resource's own name where one is in hand): the quote refusals (« Les séances se placent sur une réservation… », « Des séances sont placées… »), the heating
    lock (« La séance est déjà en chauffe… », server message and fiche dialog), the evening-supplement fallback label (« Séance — supplément soirée »), the bathrobe helper (« + 1 pour la séance »),
    the absence and closure lists (« Séances »), the Studio contacts help, the e-mail section « Séances et bons cadeaux », the token labels of the app link, the preview samples
    (« Sauna », « Séance du 12/12 »). Not touched: the guest app's brand « Mon bain » (and its template name « Confirmation Mon bain »), the stored templates, the stored mail history,
    the lines already written in sales, the plugins' own texts, the seeded resource « Bain nordique », and the tokens `nordicBath*` (identifiers). Production keeps its mails word for word:
    nothing rewrites a stored template for this rule. Tests: `core-texts-no-bain.unit.test.js`, `stored-templates-untouched.unit.test.js`.

**Edge cases**
- Unknown or deleted booking id → the page's `ErrorAlert` « Réservation introuvable. » with the back arrow; no blank page.
- `/passages/nouveau` without a valid `resource` → `ErrorAlert` with the back arrow.
- `from` that is not an in-app path → ignored (`getFromParam`), fallback rule 4.
- A booking opened from a week of Calendrier › Ressources then moved to another week → the return lands on the week
  of origin (the one in `from`), which is where the operator was.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin controller | `server/src/plugins/hourly-resources/controller.js` | T (if needed) | `GET /resource-bookings/:id` answers the same shape as a row of the week list (`actions`, `cardState`, payment, invoice, frozen): the page has no week to read it from |
| plugin controller / model | `server/src/plugins/hourly-resources/controller.js`, `server/src/plugins/hourly-resources/visitModel.js` | T | `arrivalSasDone` + reception-only `arrivalSasLock` on every booking payload (replaces `actions.arrive`); the commit window binds reception only |
| core util | `server/src/domains/reservations/utils/sasEditWindow.js` | — | Reused: `sasLockReason` |
| core controller | planning-today controller (`api.getPlanningToday`) | T | Asks plugin contributions for the day's arrivals, merges and orders them by time |
| plugin server module | `plugins/hourly-resources/…` (contribution) | C | The day's outside visits as `arrivals[]` items, `kind: 'visit'`, reception projection without finance |
| plugin model | `server/src/plugins/hourly-resources/ficheModel.js` | T | `pageOf(row)`: the fiche's whole payload (booking, resource summary, occupied slots, options, summary figures, ledger rows, payment link, version) |
| plugin module | `server/src/plugins/hourly-resources/visitLedger.js` | C | The visit's payments as ledger rows in the reservation ledger's row contract (`formatEuros` / `shortDate` and the tender words of the core are reused) |
| plugin module | `server/src/plugins/hourly-resources/summaryFigures.js`, `server/src/plugins/hourly-resources/draftSummary.js`, `server/src/plugins/hourly-resources/sessionAdjust.js` | C | The summary figures read off a sale document (stored or quoted); the same for a preview draft; the pure rules of the adjusted price / reduction / frozen amount |
| plugin model | `server/src/plugins/hourly-resources/visitModel.js` | T | `writeSale` (options, typed prices, session re-priced), `syncOptions`, `applyPricing`, `amendPayment`; `pay` and `amendPayment` validate the payment's date |
| core util | `server/src/domains/payments/utils/standaloneSale.js`, `server/src/domains/payments/models/standalonePaymentsModel.js` | T | `setLineTotal` (a stored line's total moved, its catalogue figure kept) and `amendPayment` (a counter payment re-validated and re-filed); `paymentsOf` rows carry the shortfall |
| plugin migration | `server/src/plugins/hourly-resources/migrations.js` | T | `resource_bookings_fiche_pricing_v18`: three nullable columns (§5) |
| tests | `server/src/plugins/hourly-resources/tests/outside-booking-fiche-page.{payload,reconciliation}.unit.test.js` and `server/src/plugins/hourly-resources/tests/visit-round2-row-actions-and-invoice-reason.unit.test.js` | C | Lock per role and day (`done`/`past`/`future`, admin never locked), reception commit refused outside the window and admin allowed; the payload; options as sale lines; adjusted price; mark paid / modify / adjusted amount; reconciliation (rule 28) |

One new route pair (§4.3) and three nullable columns (§5); no destructive migration.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin page | `client/src/plugins/hourly-resources/OutsideBookingPage.jsx` | T | The fiche: loads the booking, its resource and its consultation payload; `PageActionBar` (back, title, state badge, Arrivée, Client absent, Save, Cancel, Delete); dirty guard; `from` |
| plugin component | `client/src/plugins/hourly-resources/ResourceBookingForm.jsx` | C | The editor's body extracted from the dialog (draft, server preview, money gate, payment, invoice), with `dirty`/`save`/`reset` exposed to the page. Feature-specific, not generic |
| plugin component | ~~`client/src/plugins/hourly-resources/ResourceBookingDialog.jsx`~~ | removed | Replaced by the page |
| plugin page | `client/src/plugins/hourly-resources/ResourcePlanningPage.jsx` | T | Blocks and empty slots navigate to the fiche with `from`; resource and week in the URL; the `?booking=` hand-off and the dialog removed |
| plugin component | `client/src/plugins/hourly-resources/PlanningResourceCard.jsx` | T | The whole card opens the fiche with `from` (admin); « Ouvrir la fiche » link and « Arrivée » button removed; the stay card's SAS icon (Accueil / Revoir l'accueil / locked with reason) opens `ResourceArrivalDialog` in place and reloads the day |
| plugin component | ~~`client/src/plugins/hourly-resources/DashboardVisitRow.jsx`~~ | removed 2026-12-08 | Replaced by `client/src/plugins/hourly-resources/DashboardBookingTile.jsx` (`specs/planning/dashboard-upcoming-events.md`) |
| pages | `client/src/pages/Dashboard.jsx` | T | Renders the plugin's events through the `dashboard.events` slot (was `dashboard.arrivals`) |
| constants | `client/src/constants/receptionSasLock.js` | T | Tooltip words for a session (rule 17) |
| plugin SDK | `client/src/plugins/sdk` + core slot registry | T | Slot `dashboard.events` (was `dashboard.arrivals`) |
| plugin module | `client/src/plugins/hourly-resources/index.js` | T | Route `/passages/nouveau` (declared before `/passages/:bookingId`) |
| pages | `client/src/pages/CalendarPage.jsx` | — | Already passes `from` on item click |
| utils | `client/src/utils/navigation.js`, `client/src/utils/backGuard.js` | — | Reused as is |

**Shared with the reservation fiche (rule 22) — extracted once, used by both pages:**

| Shared component | Extracted from | Props (exact) · session-fiche use |
|---|---|---|
| `client/src/components/fiche/FicheLayout.jsx` (C) | `ReservationPage` frame | `children` (left column), `summary`, `history?`, `headline? { label, amount, secondary? }`, `sheetTitle?` — grid `1fr / 320`, padding, input backgrounds, summary column, history slot, `StickyTotalBar` below lg. Session: whole page frame |
| `client/src/components/fiche/FicheSectionCard.jsx` (C) | `formSectionCardSx` / `formSectionContentSx` + `sectionHeader` | `title?`, `aside?`, `asidePlacement?` (`'beside'` default = capacity, `'end'` = action button), `cardSx?`, `contentSx?`, `headerMb?`, `...rest`; also exports `ficheSectionCardSx` / `ficheSectionContentSx`. Reservation fiche: « Client », « Plateforme », « Notes », « Voyageurs » (« Modifier » as aside, the capacity a caption at the card's foot since 2026-12-28); the page's context still hands the two sx to the other sections. Session: every card |
| `client/src/components/fiche/ClientSectionCard.jsx` (C) | The client card of `ReservationPage` | `client`, `clients`, `clientId`, `searchOpen`, `onSearchOpenChange`, `onSearchInput`, `onPick`, `onEdit`, `onCreate`, `badges?`, `footer?`, `title?`, `cardSx?`, `contentSx?`. The parent owns the client dialog and the search state. Session: client card |
| `client/src/components/MiniPlanningStrip.jsx` (T, generalised) | The day strip of `StaySection` | Day mode unchanged. Slot mode when `tiles` is given: `tiles [{ key, hour, minute, busy?, busyLabel?, inRange?, isStart?, isEnd? }]`, `onTileClick(key)`, `title`, `onPrev`, `onNext`, `prevDisabled?`, `nextDisabled?`, `recenterDisabled?`; common `onRecenter`, `isLocked`, `caption?`, `prevLabel?`, `nextLabel?`. Session: half-hour tiles |
| `client/src/components/reservation/OptionRow.jsx` (T, unchanged) | Option rows of `ExtrasSection` | Already renders from a minimal `ReservationFormProvider` value (`form { selectedOptions, selectedResources, autoOptionsInComplement }`, `updateForm`, `quantityPersons`, `quantityNights`, `setOptionEnabled`, `setOptionQuantity`; the rest optional) — test `OptionRow.session-context`. Session: the bath's options |
| `client/src/components/fiche/AdjustedPriceBlock.jsx` (C) | « Prix hébergement brut / ajusté » of `FinanceSection` | `grossLabel`, `grossValue`, `grossCaption?`, `adjustedLabel`, `adjustedFieldLabel?`, `adjustedValue`, `onCommitAdjusted`, `deltaText?`, `hideAdjusted?`, `disabled?`, `formatAmount`, `children?` (the reservation's discount fields), `containerSx?`. Session: « Prix séance brut / ajusté » |
| `client/src/components/fiche/PaymentLedger.jsx` (C) | The ledger wiring of `FinanceSection` | `usePaymentLedgerPanels()` → `{ panel, setPanel, folds, toggleFold, close }` handed in as `panels`; props `rows`, `closing`, `formatAmount`, `footer`, `today`, `locked`, `lockedReason`, `onAction(row)` (every kind but `mark`), `onSubmitMark(row, values)`, `markFormProps?(row)`, `onCheckAmount(rowKey, raw)`, `onApplyAmount(formPatch)`, `onRefundFromAmount?`, `amountLabelFor?(row)`, `renderPanel?(row, panels)`, `foldable?`, `renderFold?`, `renderPenalties?`, `onResend?`, `onWithdraw?`, `onSettle?`, `onModifySettlement?`, `onCollectRemainder?`, `renderBefore?`. It draws the amount pencil, state, « Marquer payé » + `PaymentMarkForm`, « Modifier » / reste of split settlements, the reconciliation badge, link actions; échéancier, caution, pénalité, complements, platform statement stay in `FinanceSection` through the `render*` slots. Session: Paiements |
| `client/src/components/fiche/SummaryRows.jsx` (C) | Row / group / « Offrir » / card primitives of `PricingSummary` | `SummaryCard { title?, subtitle, held?, heldReason?, topNotice?, children }`, `SummaryRow { label, amount, sign?, strong?, color?, pt? }`, `SummaryGroupLabel`, `OfferButton { offered, onClick, label?, disabled? }`, `OfferedAmount { amount, offered? }`, `HeldContext`. Session: Résumé tarifaire |
| `components/HistoryPanel.jsx` (T, renamed from `components/reservation/ReservationHistoryPanel.jsx`, then generic and moved up by `outside-booking-client-record.md` rule 19) | — | `entries`, `loading`, `open`, `onToggle`. Session: Historique des modifications |
| `client/src/hooks/useUnsavedGuard.js` (C) | `backGuard` + `UnsavedChangesDialog` wiring of `ReservationPage` | `useUnsavedGuard({ isDirty, save(action), saveDisabledReason? })` → `{ requestLeave(action), dialog }` (render `dialog` once). Session: dirty guard |

The reservation fiche is refactored onto these components with **no visible change** (its existing Vitest and E2E
suites must pass untouched — they are the proof). Server side, the visit's ledger rows are built in the reservation
ledger's row contract by `server/src/plugins/hourly-resources/visitLedger.js` (C), reusing the core ledger row helpers
rather than a second format; « Marquer payé », « Modifier », the adjusted amount and the adjusted price write through
the visit's existing payment/sale endpoints (extended additively), so `standaloneSales` stays the single source the
reconciliation reads (rule 28).

**Component reuse:** `PageActionBar`, `StatusBadge`, `UnsavedChangesDialog`, `ConfirmDialog`, `ErrorAlert`,
`LoadingState`, `MiniDayPlanner`, `ClientPickerField`, `DateField`, `QuantityField`, `BookingPaymentFields`,
`BookingInvoiceBlock`, `ResourceBookingSummary`, `PeopleField`, `ResourceArrivalDialog`. No new generic component.

### 4.3 API contract

Everything below is additive; `actions.arrive` and `409 ARRIVAL_NOT_TODAY` are the two removals (rules 15-16). All bodies are judged before the model (`400 INVALID_PAYLOAD`); money is integer cents.

- **Every booking payload** (`GET /api/resource-bookings`, `/:id`, `/planning-events`, the answer of `POST /:id/no-show`): `arrivalSasDone: boolean`; `arrivalSasLock: null | 'done' | 'past' | 'future'`
  on the **reception's** payload only; `actions: { noShow }`.
- **`GET /api/resource-bookings/:id/fiche`** → `{ fiche }`, the former payload (`booking`, `client`, `sessions`, `lines`, `totals`, `payments`, `refunds`, `terms`, `arrival`, `history`) plus
  `booking` extended with the booking as every route answers it (`cardState`, `actions`, `arrivalSasDone`, `invoice`, …), `lines[]` gaining `id`, `articleRef`, `offered`, `catalogueCents`, and:
  `resource { id, name, openTime, closeTime, slotMinutes, minimumUsageMinutes, capacity, equipment: { label, included } | null }`, `occupiedSlots[]` (the booking itself among them, by `id`),
  `options[] { articleRef, label, priceRule: { unitCents, unitLabel }, max, proposed, selected, quantity, offered, lineId, totalCents, status, statusLabel, settledCents }` (the resource's « Options proposées », in
  order), `summary { resourceName, date, startTime, endTime, session { lineId, label, detail, brutCents, totalCents, offered, adjusted, status, settledCents, offeredMinutes, adjustCents,
  reductionPercent }, equipment, options[], vat[], htCents, tvaCents, totalCents, paidCents, remainingCents, buckets[] }`, `ledger { rows[], payments[], remaining }`, `paymentLink`, `version`.
- **`POST /api/resource-bookings/preview`** also answers `summary` (same shape, for the draft) and `summaryRefusals[]`, from the body's optional `options: [{ articleRef, quantity, offered? }]`,
  `session: { adjustedCents?, reductionPercent? }`, `ledger?: { seance? }` (a booking still to be made is all « Séance »).
- **`PUT /api/resource-bookings/:id/visit/sale`** (administrator; `403 ADMIN_ONLY`) `{ options?, session?: { adjustedCents?, reductionPercent? }, ledger?: { seance?, arrival?, end? }, deferComplementToEnd?, confirmRefund? }` → `{ fiche }`.
  `options` is the wanted state of the proposed options (`quantity` 0 removes the line); each `ledger` value is the TOTAL of that bucket (paid part included) or `null` to give it back to the engine (rule 37; § 10, « Buckets, freezes, departure »);
  refusals `409 LINE_PAID` (a paid option's quantity, a paid session lowered without `confirmRefund`), `409 LEDGER_AMOUNT_TOO_LOW`, `400 OPTION_UNKNOWN`.
- **`POST /:id/visit/payment`** (existing) `{ paidAt?, tenders, shortfall? }` — « Marquer payé »; `paidAt` is judged (`400 PAID_AT_INVALID | PAID_AT_FUTURE | PAID_AT_TOO_OLD`), by `standaloneSale.takePayment` itself — one rule for every way of taking money on a document: counter, « Modifier » when the day is edited, the sale's own payment; `server/src/domains/payments/utils/standaloneSale.js` `paidAtRefusal`; test `server/src/tests/standalone-sale-paid-at.unit.test.js`, 3).
- **`PATCH /api/resource-bookings/:id/visit/payment/:paymentId`** (administrator) `{ tenders, shortfall?, paidAt?, version? }` → `{ fiche }` — « Modifier »; `404 PAYMENT_NOT_FOUND`,
  `409 PAYMENT_NOT_EDITABLE` (a link or prepaid payment).
- **Ledger rows** (`fiche.ledger.rows[]`) keep the reservation ledger's contract: `key`, `label`, `amount` (euros) + `amountCents`, `state`, `tone`, `stateLabel`, `action` (`{ kind: 'mark', label, dateLabel,
  split: { dueCents, methods } }` on the unpaid row, `{ kind: 'modify', label }` on a payment row), `amountEdit` (`{ editable, mode, min, max, reason, adjusted, autoCents, paidCents, help }`), `detail`,
  `paidDate`, `paymentId`, `split.settlements[].edit` (the prefill of « Modifier »). Rows (amended, rule 36): one per non-empty bucket, keys `seance` / `arrival` / `end`; the payments are `ledger.payments[]` (the former `payment-<id>` rows).

**Plugin:** `hourly-resources` is touched → version bump, French plugin changelog, SDK requirement and the two plugin
tests, before the PR.

---

## 5. Data model

Three nullable columns on `resource_bookings` (migration `resource_bookings_fiche_pricing_v18`, additive, `NULL` for every existing row, so nothing changes for them): `sessionAdjustCents INTEGER` (the typed
« Prix ajusté »), `sessionReductionPercent REAL` (the typed « Réduction (%) »), `ledgerAmountCents INTEGER` (the ledger's frozen document total, « Montant ajusté » — superseded by the per-bucket columns below, emptied and unused). Precedence: frozen bucket total (session = total
less the other lines) > adjusted price > reduction > the engine's gross. The session line of the sale document keeps the gross as its `catalogueCents` and the adjusted figure as its `totalCents`.
_(Amended 2026-12-01, rules 36-39 — migration `resource_bookings_buckets_v19` adds the nullable freezes `ledgerSeanceCents`, `ledgerArrivalCents`, `ledgerEndCents` (the bucket's total, NULL = the engine's), `arrivalDeferred INTEGER NOT NULL DEFAULT 0` and `departedAt TEXT`; an existing `ledgerAmountCents` is moved to `ledgerSeanceCents` and emptied, so a second run changes nothing.)_
_(Amended 2026-12-01 — the first draft said « no schema change »: the typed figures must survive a reload and a slot move, and the sale line alone cannot say which of the three the operator typed.)_

## 6. UI / UX

The maquette is the reference. The fiche reuses the reservation fiche's frame: page width 1300, `px 2 · py 3`, grid
`minmax(0, 1fr) 320px` from lg (one column below), section cards `formSectionCardSx` (outlined, radius 2) with a
`sectionHeader` title, 20 px between cards.

| Reservation fiche (`ReservationPage`) | Session fiche | Notes |
|---|---|---|
| Page bar: back · « Modifier la réservation » + status chips · client + N° centred (lg) / identity line (below lg) · actions · Save · Cancel · Supprimer | back · « Modifier la séance » + card-state badge · client + `Bain nordique · 01/12 · 10:00–12:00` centred / identity line · Accueil (info), Client absent (warning) · Save · Cancel · Supprimer (error) | Q5. Below sm the extra actions go to the overflow menu |
| Banners above the cards (duplicate, locked fiche, unlocked…) | Saved-price warning, invoice outcome, absent visit (« Client absent : la visite est close. ») | Same place, same `Alert`s |
| **Séjour**: Logement + N° · `MiniPlanningStrip` (day tiles) · arrival / departure dates · arrival / departure times · red refusals below | **Séance**: Ressource (full width, no number — as a devis) · the same strip in half-hour tiles (rule 24) · Date + Logement (optionnel) · Heure de début / Heure de fin · refusals below (overlap, minimum duration, opening hours) | |
| **Client**: name chip (opens the client dialog) · language and origin badges · « Changer le client » / « Nouveau client » · CGV line | Same; « Hors séjour » badge; phone beside the badges; the CGV line replaces the former « Conditions générales acceptées » block. A visitor without client record shows its typed name in the chip; « Changer le client » opens the same search | `ClientPickerField` / `FormDialog` of the client shared |
| **Voyageurs** (capacity beside the title) | **Participants** « Capacité : 6 personnes »: one `QuantityField` « Personnes », the equipment note | Rule 25 |
| Plateforme | — removed | No platform |
| Options et ressources › Options (`OptionRow`) | **Options**: the bath's « Options proposées » (the site's list), same rows | Rule 26 |
| « Ventes du séjour » box inside the options card | « Ventes de la séance » box, same place; each line's status and « Réglé par … » | Existing booking only |
| **Finance**: Actualiser tarifs · Prix brut / Prix ajusté · Paiements (ledger rows) · remboursements | **Finance**, same parts, session wording; Facture after Paiements | Rules 27, 28 |
| Plugin cards | — none | |
| **Notes** | **Notes** | |
| Right: **Résumé tarifaire** (sticky from lg; below lg in the flow after the cards + `StickyTotalBar`) | Same card and rows (rule 29) | Same `StickyTotalBar` below lg |
| Below the left column: **Historique des modifications** (folded, « Voir historique ») | Same component and fold; the visit's journal | |
| — | « Arrivée et absence » block removed: the state is the bar's badge | |

Mobile (`xs`): one column in this order — Séance, Client, Participants, Options (with Ventes), Finance, Notes, Résumé tarifaire,
Historique — with the identity line under the bar and the total bar at the bottom, as on the reservation fiche.

## 7. Test plan

- **Client (Vitest)**, one file per subject:
  - `OutsideBookingPage.navigation.test.jsx` — back/Annuler/Enregistrer/Supprimer return to `from`; fallback without
    `from`; save that must stay (price warning) stays; created booking replaces the URL.
  - `OutsideBookingPage.unsaved.test.jsx` — dirty guard on back and Annuler.
  - `PlanningResourceCard.open-fiche.test.jsx` — whole card opens `/passages/:id?from=…` (admin), not for reception.
  - `PlanningResourceCard.arrival-sas.test.jsx` — icon Accueil / Revoir l'accueil / locked with each reason; opens the SAS in place.
  - `Dashboard.visit-arrivals.test.jsx` — visit rows rendered from `kind: 'visit'`; click per role.
  - `ResourcePlanningPage.url-state.test.jsx` — resource/week read from and written to the URL; block and empty slot
    navigate to the fiche.
  - Former `ResourceBookingDialog.*` suites move to `ResourceBookingForm.*` unchanged in substance.
  - _(2026-12-11)_ every `OutsideBookingPage.*` suite waits for the fiche with `ficheShown()` (shared fixtures): the page
    renders its bar and title while the fiche is still read, so the title alone does not say the fiche is shown; the
    helper also waits for the loading spinner to be gone. `stored-minimum` asserts the Save button disabled, not its name
    (the name follows the price preview).
- **Server:** `outside-booking-fiche-page.unit.test.js` — visit ledger rows in the reservation-ledger contract; mark paid / modify / adjusted amount / adjusted price; options written as sale lines; **reconciliation**: a visit paid by card on the fiche (adjusted amount) is in `standaloneSales` with the received amount and counted by the day's card batch, a payment-link payment keeps its Mollie source (rule 28).
- **Reservation fiche non-regression:** its full Vitest and E2E suites pass unchanged after the extraction (rule 22).
- **E2E:** the existing outside-booking scenarios open the fiche instead of the dialog; one new scenario: Planning →
  card → edit → Enregistrer → back on the Planning, same day.
- **Manual:** reception account: icon locked on another day and after the arrival, mini SAS from the planning and the
  Accueil on the day; Planning, Calendrier and Calendrier › Ressources round trips at 390, 900 and 1280 px; a dirty fiche left
  by the browser's back button.

## 8. Out of scope

- The sessions of a stay (they live on the reservation fiche).
- The content of the mini SAS of the arrival.
- Reception access to outside bookings.

## 9. Open questions

- **Q1** — resolved 2026-12-01: creation opens the full-page fiche (`/passages/nouveau`).
- **Q2** — resolved 2026-12-01: « Enregistrer » returns to the origin (rule 8's exceptions).
- ~~Former Q3 (the card's « Arrivée »)~~ — resolved 2026-12-01: the stay card's SAS icon, SAS on top of the planning (rule 11).
- **Q3** — resolved 2026-12-01: the administrator's click on a visit row opens the visit's fiche, as a stay row.
- **Q4** — resolved 2026-12-01: `Bain nordique · Jean Dupont`, not « Passage ». Its place in the bar is Q5.
- **Second review 2026-12-01** — sizes of the reservation fiche, summary layout, « Participants », the site's options, the reservation fiche's Finance parts with reconciliation intact, the reservation fiche's tile strip, shared components: rules 22-29.
- **Q6** — resolved 2026-12-01: « Envoyer un lien de paiement » kept in the session SAS and added to the stay arrival SAS (rule 34).
- **Fourth review 2026-12-01** — additions during the session billed by moment as on a stay, per-bucket « Montant ajusté », departure SAS of a session: rules 36-41.
- **Q5** — resolved 2026-12-01: « Modifier la séance » / « Nouvelle séance » as the title, client and session centred, as the reservation fiche.

## 10. Implementation progress

**Server — done (2026-12-01).** Rules 1-3, 15-16, 19-21, 26-30, 32 on the server side.

- Rules 15-16: `arrivalSas.js` (`lockOf`, `arrivalSasOf`); `arrivalSasDone` on every booking payload, `arrivalSasLock` reception-only; the controller takes an injectable clock; `visitController.writeRefusal`
  is the single window judge (reception `403 SAS_LOCKED` + `reason`, admin any day). `actions.arrive` and `ARRIVAL_NOT_TODAY` removed.
- Rules 19-21: `ctx.dayArrivals` (SDK 2.53.0), `utils/dayArrivals.js` (list + merge by time), `planningController.today` merges; plugin side `dayArrivals.js`.
- Rules 1-3, 26-27, 29: `ficheModel.pageOf`, `visitLedger.js`, `summaryFigures.js`, `PUT /:id/visit/sale`, preview `summary`; adjusted price through `standaloneSale.setLineTotal`.
- Rules 27-28: « Marquer payé » = the existing `POST /:id/visit/payment` (date now judged); « Modifier » = `PATCH /:id/visit/payment/:paymentId` (`standaloneSale.amendPayment`); every payment stays in
  `standalone_sale_payments`, so `standaloneSales.list` and the card batch read them unchanged (test `outside-booking-fiche-page.reconciliation`).
- **Rule 30 — the ledger row's reconciliation badge (done 2026-12-01).** `bank_reconciliation_sale_payments` (online-payment migration `reconciliation_v5`); core sales carry their day's `cardPayments`, the card-batch proposal carries them (`standalone.payments`, absent when none) and `writePairs` records them when a proposal is confirmed (« Confirmer » batch, « Tout confirmer »); `undo` removes them. Read through the core module `salePaymentReconciliation.badgesOf(payments)` (SDK 2.53.0) into `buildVisitLedger`'s `reconciliationOf`. A confirmation made without its proposal (legacy `POST /links` with typed amounts) records nothing; no backfill for batches confirmed earlier. A Mollie link payment is covered when the `#immediat` line of its split (`mollie_payment_splits`, sale link `payment-link:<id>`) is confirmed; **Amended 2026-12-09:** a Qonto link payment (no Mollie split) is « Rapproché » once its reconciliation line exists — the line (`sale:…:link-<id>`, no `#` suffix), written automatically or by the operator, ALSO writes the matching `bank_reconciliation_sale_payments` row (the `standalone_sale_payments` row whose `source` is `payment-link:<id>`) in the same transaction, and « Défaire » removes it, putting the payment back to « À rapprocher » (the earlier « no bank counterpart » reading was wrong: the « Paiements en ligne » credit is the counterpart). Migration `reconciliation_v9` backfills the lines written before. Tests: `qonto-link-sale-payment-trace` (online-payment), then `outside-booking-fiche-page.reconciliation-badge`.
- **Rule 32 — payment checked at opening (done 2026-12-01).** `visitController.getVisit` calls `sdk.core.payments.refreshBasketLink(linkId, { strict: true, timeoutMs: 5000 })` when the visit owes something and has an open link, re-reads the visit when the link was paid, and answers `onlineCheck: { checked, found, failed }`. Tests: `outside-booking-fiche-page.sas-online-check` (the 5 s timeout itself is not exercised).
- **Rule 34 — stay SAS payment link, server (done 2026-12-01): nothing to add.** `POST /api/payments/reservations/:id/payment-links` `{ type }` already mints or reuses a stay's link with no e-mail (`{ id, type, amountCents, url, status, expiresAt, reused }`); `POST …/payment-emails` `{ type }` then reuses that open link and sends the e-mail. The client picks `type` (`balance`, or `full` when nothing is paid); `api.createStayPaymentLink(id, type)` added. The amount is the stored bucket's, so the SAS must have committed its changes before it mints.
- Tests: 4 files, `outside-booking-fiche-page.{payload,reconciliation,reconciliation-badge,sas-online-check}.unit.test.js` (the lock cases live in `server/src/plugins/hourly-resources/tests/visit-round2-row-actions-and-invoice-reason.unit.test.js`).

**Client shared components — done (2026-12-01).** Rules 22-23: the ten components of §4.2 extracted and the reservation fiche moved onto them
with no visible change (its Vitest suites untouched; one test file per shared component under `client/src/components/fiche/__tests__/`). The session
fiche itself is not started.

**Client session fiche — done (2026-12-01), rules 1-30 except the arrival SAS (31-35, a later pass).**

- Files: `OutsideBookingPage.jsx` (load, `PageActionBar`, save, guard, confirms), `useResourceBookingForm.js` (draft state, server preview, money gate, dirty), `ResourceBookingForm.jsx` (« Séance » with the tile strip, « Client », « Participants », « Notes »),
  `ResourceBookingMoney.jsx` (« Options » + « Ventes de la séance », « Finance », « Résumé tarifaire »), `sessionSlots.js` (time grid), `DashboardVisitRow.jsx` (rule 21, `dashboard.arrivals`); `ResourceBookingDialog`, `ResourceBookingSummary`, `MiniDayPlanner` removed. SDK 2.53.0 exports the shared parts (`CLIENT_EXPORTS`, with `ClientDialog`).
- Save order (rule 8): `PUT /:id` (slot, offered time, client, notes), then `PATCH /:id/people` when the party moved, then `PUT /:id/visit/sale` (options, adjusted price / reduction, frozen amount) when one of those moved; a refusal stops there, the fiche is read again and the reason is said. A `LINE_PAID` refusal asks the operator before re-sending with `confirmRefund`.
- Summary: the stored `fiche.summary` while the fiche is as stored, the preview's `summary` for a dirty draft or a creation. « Déjà payé / Reste à payer » read the stored summary and are drawn only while the fiche is clean (a draft preview carries no payments).
  While the fiche is dirty the ledger's marks and « Modifier » are withheld (« Enregistrez la séance pour mettre à jour les paiements. »); the amount pencil stays and types the frozen amount.
- Deviations, with the reason:
  - **« + Nouveau remboursement »** is not drawn: the server offers no refund route for a visit; `fiche.refunds` (« À rembourser ») show as warnings under the ledger and are settled in the mini SAS.
  - **Frozen amount in the preview**: the preview reads the document's total, the sale write the unpaid row's amount, so the draft sends `ledgerCents + stored paidCents` (one sum of two server figures).
  - The ledger row's `modify` action is not drawn (the settlement's own « Modifier » of the shared ledger does it, once).
  - `OptionRow` gained two optional context/option flags for the session: `hideComplement` (no « Compl. » switch) and `opt.priceLabel` (the server's unit words); `ClientSectionCard` gained `renderSearch` (the session's picker ordered by stay).
  - « À l'arrivée / Maintenant », the payment typed at booking and the invoice question of the draft are gone with the dialog (rule 27); the invoice block shows for an existing invoice, a legacy booking payment to invoice, or an outcome.
  - The booking-level « Retirer le paiement » of a legacy payment (`payment.onTheBooks`) stays as a banner.
- **Fixes after the first trial (done 2026-12-01).**
  - **Strip window (rule 24).** `sessionSlots.stripWindowStart` opens the half-hour window on the session — its start tile second from the left, its end inside the window when the session fits — on load, when the width changes (8 tiles wide, 5 narrow) and on « Recentrer » (disabled while no start is chosen).
  - **« Temps offert » (rule 29)** is one non-wrapping row, label left, stepper right, centred on each other: `OfferedTimeField` gained `compact` (the unit rides inside the stepper, « 15 min »).
  - **Options bought elsewhere (rule 26).** `ficheModel.optionsOf` lists, after the resource's « Options proposées » (`proposed: true`), the options the visit's sale holds that the list no longer carries (`proposed: false`, priced from their line), so an option bought on the site shows switched on and is never silently dropped; `visitModel.syncOptions` accepts them (the client sends the whole option state back) instead of refusing `OPTION_UNKNOWN`. Test `outside-booking-fiche-page.site-options`.
  - **Creation** (`/passages/nouveau`) shows « Options » like the reservation fiche: `GET /api/resource-bookings/proposed-options?resourceId=N` → `{ options[] }` (the same rows as `fiche.options`, none on; test `outside-booking-fiche-page.proposed-options`). The preview carries the options typed; after the booking is created the options go through `PUT /:id/visit/sale` before the fiche returns (one save from the operator's side). A refusal of the sale leaves the created booking open at `/passages/<id>` with « Séance créée, mais … » (rule 8). « Ventes de la séance » and the ledger still need a stored booking.
  - **Client** — the reservation fiche's own dialog: `components/fiche/ClientDialog.jsx` (`FormDialog` + `ClientFormFields`, mail/phone checks, communes of the postcode; exported by the SDK with `EMPTY_CLIENT` and `resolveDuplicateClient`) is shared by both fiches. « Nouveau client » opens it (prefilled with the typed name and phone of a visitor without a record); the new client becomes the booking's client, written with the booking on a creation (clients rule 13) and at once on a stored booking; a client already holding the mail or phone is offered first (clients rules 12, 14). The chip of a registered client opens the same dialog in edit mode (`PUT /clients/:id`, not an unsaved change of the booking), no longer the Clients page. A visitor without a record still shows its typed name in the chip; its pencil keeps the small name/phone dialog.
- Tests: Vitest `OutsideBookingPage.{navigation,unsaved,actions,offered-time-row,creation-client}`, `sessionSlots.strip-window`, `PlanningResourceCard.{open-fiche,arrival-sas}`, `ResourcePlanningPage.url-state`, `Dashboard.visit-arrivals`; the former `ResourceBookingDialog.*` suites are folded into `OutsideBookingPage.actions` (preview, stale slots, party, no-show, paid actions), the pay-now and invoice-question suites went with the removed flow.

**Arrival SAS of a session, rules 31-35 — done (2026-12-01).**

- Shared parts (generic, `client/src/components/sas/`, exported by the client SDK 2.53.0, floor row in `plugin-client-sdk-floor`): `SasWizardShell { open, onClose, closing, color, Icon, title, stepKey, subtitle, onFiche, onBack, progress, showProgress, titleRef, bandRef, footerRef, actions, error, extras, children }` (band, progress, body, footer, full screen on xs), `SasStepBody { Icon, color, children }`, `SasSettlementButtons { value, onChange, showDefer, deferLabel, disabled, children }` (children = the link block), `~~SasPaymentStep~~ (removed 2026-12-01 with the « Séjour / Séance à régler » pages)`, `SasToggleList` / `SasToggleRow { title, caption, checked, onChange, disabled, children }`, `SasRecapFrame { title, children, noteLabel, noteValue, onNoteChange, noteHelper }`. The stay SAS (`ReservationSasDialog`, `SasStayPaymentPage` as a thin adapter) is rebuilt on them with no visible change; its suites pass untouched.
- `ResourceArrivalDialog` keeps its name, props and openers (planning card icon, fiche « Accueil », Accueil row) and its whole commit/quote/invoice logic; only its layout became the wizard: Arrivée (online check texts; while the visit GET runs more than 0.5 s the intro says « Vérification du paiement en ligne… »), Séance (skipped when the STORED visit owes nothing, so also after `onlineCheck.found`), Prestations, Options (toggle list of `suggestions` + « Autre article » + « Total options » = server `totals.optionsCents`), Récapitulatif — à percevoir (lines, totals, VAT, obligations, settlement, link, invoice block, note, « Nouvelle vente »). Read-only visits have no « Options ».
- Rule 34 in both SAS: session = `mintVisitPaymentLink` / `emailVisitPaymentLink` / `withdrawVisitPaymentLink` through `SalePaymentLink` (new props `actionLabel`, `waitingNote`, `hint`, optional `onWithdraw`); stay = `SasStayPaymentLink` (see `collect-stay-payment-at-check-in.md`, amendment 2026-12-01).
- Server: `totals.optionsCents` added to the visit payload (test `outside-booking-fiche-page.sas-options-total`).
- Plugins: sas 1.13.0 (SDK ^2.53.0), hourly-resources 1.19.0 lines added. Tests: `ResourceArrivalDialog.{wizard-steps,payment-link}` + the existing `ResourceArrivalDialog.*` suites walking the wizard (`goToStep` in `arrivalVisitFixtures`), `ReservationSasDialog.stay-payment-link`; E2E `planning/outside-visit.spec.js` rewritten for the wizard (+ the « Revoir l'accueil » walk).
- Deviations, with the reason:
  - **No split over several methods, no partial payment** in the visit SAS: the three buttons settle the whole reste with one tender (`cash` = internal till), as the stay's do; the fiche's « Marquer payé » keeps the mixed methods and the shortfall. The old « Reste à percevoir / Geste commercial » block went with the tender lines.
  - **Sticky « Reste à payer » on a phone** is gone: the amount is the page of « Séance » and the recap.
  - **« Note (optionnel) »** is the booking's notes, saved through `PUT /:id { notes }` just before the commit when changed (the commit takes no note); hidden for the reception.
  - **Stay recap** keeps its own content; only the frame, the buttons and the link are shared. The stay link is not drawn on the unified recap (see the amended stay specs).
  - `SasStayPaymentLink` receives the `SalePaymentLink` block from the dialog, so the dialog keeps gating its sale blocks on `useSaleComponentsReady`.

**Targeted fixes after the SAS rebuild — done (2026-12-01).**

- **Amending a reconciled payment (rules 27, 30).** `standaloneSale.amendPayment` re-files the payment under a new id, and `bank_reconciliation_sale_payments` is keyed by it: a payment counted by a confirmed bank credit is refused — 409 `PAYMENT_RECONCILED`, « Déjà rapproché avec la banque : défaites le rapprochement d’abord. » (the stay's own wording) — and the ledger row of such a payment carries no « Modifier » (`action` and `split.settlements[].edit` null). `salePaymentReconciliation.isCovered(paymentId)` is the shared read. Link payments are already not editable. Test `outside-booking-fiche-page.amend-reconciled`.
- **Closing the visit SAS from the Accueil on a phone.** `VisitCard` rendered the dialog inside the clickable card, so the portal's events reopened it; the dialog now sits beside the card as `VisitRow`'s does. Test `DashboardVisitRow.close-sas`.
- **No unsaved dialog after a save (rule 10).** A successful save leaves through `goBack()` while the form is still dirty; `useUnsavedGuard` returns `releaseGuard()`, called right before leaving, so the back-entry guard lets the page go. Test `OutsideBookingPage.save-leaves`.
- **A paid option changed from the fiche (rule 26).** `syncOptions` answers 409 `OPTION_PAID` (« une quantité plus basse se règle depuis le mini SAS (remboursement) ») instead of `LINE_PAID`, which the page reads as « confirm the refund » and which looped. `LINE_PAID` keeps its meaning (lowering a paid line through the sale write or the mini SAS). The sale write is one transaction, so the refusal keeps nothing of the same write; the booking's own fields were written by the step before, as for any refused sale step. Tests `outside-booking-fiche-page.option-paid` (server), `OutsideBookingPage.option-paid`.
- **Stay SAS: no payment link on an unknown amount.** `stayLinkBlock` is withheld while the recap's recompute has failed (the `useLatestPreview` failed-recompute invariant: no live money control on an unknown amount).
- **Suites that drove the one-screen layout** now walk the wizard: `useLatestPreview.failed-recompute` (visit row: type on « Options », read on « Récapitulatif », the offered time on « Prestations ») and `moneyDialogs.invariants.visit` (each gesture goes to its step and comes back to the recap; settlement = the three buttons). No assertion was weakened.

**Server — buckets, per-bucket freeze, deferral and departure SAS, rules 36-41 — done (2026-12-01).**

- **Bucket of a line = its `source` on the sale line** (`visit` = Séance, `visit-arrival`, `visit-end`; any other source — the site, a payment link, a session paid before the document — reads « Séance »). It is stored at the moment of sale, not derived from `soldAt` vs `arrivedAt`: the two stamps have different formats (ISO vs SQLite `datetime('now')`) and a one-second resolution, and a derived bucket would move a line whenever `arrivedAt` is reopened. Nothing else read `source`. Pure code: `plugins/hourly-resources/visitBuckets.js` (filing, `absorberOf`, the buckets' amounts through the stay's `splitComplementBuckets`).
  - Séance: the session, the equipment of the booking's people (also when the people change after the arrival), what the fiche sells before `arrivedAt`. Arrival: the extras of the arrival commit (also when it is reopened). End: what the fiche sells once `arrivedAt` is set, the departure commit's lines (`visit-end`).
  - The arrival commit now sells in two steps in one transaction (the booking's lines as Séance, then the extras as arrival; payment and `acceptedTotalCents` on the last).
  - A quantity changed from the fiche keeps the line in the bucket it was sold into (deviation from the stay, which moves « only the added unit » to the end: a visit's option lines are replaced whole, and splitting them would need aggregated option rows on the fiche; to revisit if the operator asks).
- **Payloads.** `summary.buckets[]` and `GET …/visit` `buckets[]`: `{ key, label, group, lines[{ lineId, label, quantity, totalCents, offered, status, settledCents }], totalCents, paidCents, remainingCents, adjusted, overrideCents, autoCents }`, only non-empty buckets, in order; `group` = « Séance » / « À l'arrivée » / « En fin de séance ». `fiche.lines[]` and visit `lines[]` carry `bucket`. `fiche.ledger = { rows[], payments[], remaining }`: `rows` one per bucket (`key` `seance` | `arrival` | `end`, `label`, `amount`/`amountCents` = the bucket's total, `paidCents`, `remainingCents`, `lines`, `state` `due` | `paid` | `none`, `stateLabel` « À payer à l'arrivée » / « À payer en fin de séance » / « Reste … » / « Perçu », `action` « Marquer payé » while owed, `amountEdit` with `adjusted`, `autoCents`, `help`); `payments[]` the former payment rows (« Modifier », reconciliation badge). Payments are the document's: SETTLEMENT files them on the lines in sale order, so a payment fills Séance first; « Marquer payé » on a row carries what is owed up to and including its bucket (`split.dueCents`, amended 2026-12-01).
- **Per-bucket « Montant ajusté » (rule 37).** `PUT …/visit/sale` `{ ledger: { seance?, arrival?, end? } }` (cents or `null`; unknown key, non-integer, negative → 400 `INVALID_PAYLOAD`, field `ledger.<key>`). Absorber: the session line for Séance, else the last priced line of the bucket; the gap is that line's alone (`409 LEDGER_AMOUNT_TOO_LOW`, field `ledger.<key>`, when the bucket's other lines exceed the freeze). Re-applied by every write path: the fiche write, the arrival and departure commits, `patchLine` (« Offrir » / « Retirer »), `applyPeople`, `repriceSession`. A freeze on a bucket with no line is given back (column emptied); clearing restores each line's own price, a paid line lowered answers `409 LINE_PAID` until `confirmRefund` (admin). A freeze is applied even when the visit has no document yet (the document is born with its session). `ledgerAmountCents` is gone from the sale write and the preview (`ledger.seance` in the preview). The review scenario (Séance frozen at 80 €, a 10 € towel added at the door → Séance 80 €, towel 10 € in the arrival bucket, no refund asked) is test `per-bucket-override`.
- **Deferral « En fin de séance » (rule 38).** `POST …/visit` and `POST …/visit/quote` accept `deferComplementToEnd: boolean`; `PUT …/visit/sale` too (the fiche takes the choice back). Stored in `arrivalDeferred`; payloads answer `deferComplementToEnd`, the arrival lines are filed under `end` (one bucket, one detail, one « payé », one pencil), `ledger.arrival` is then refused `409 ARRIVAL_DEFERRED`. Changing the choice gives back the arrival and end freezes (their lines move); history « Complément d'arrivée reporté en fin de séance ».
- **Departure SAS (rules 39-40).**
  - `GET /api/resource-bookings/:id/departure` → `{ departure }`: `booking`, `departure { done, departedAt, arrived, due, lock? }` (`lock` reception only), `lines[]` (with `bucket`), `buckets[]`, `deferComplementToEnd`, `totals` (no refund amounts for the reception), `options[]` (the resource's « Options proposées »: `articleRef`, `label`, `unitCents`, `max`), `missingItems[]` (`{ id, label, unitCents }` — the Blanchisserie's `category = 'towel'` priced items through the core `linenItemsModel`, the stay's rule 14.ter list; bed linen excluded), `sessionOwedCents` (« La séance elle-même reste due »), `collect { arrivalCents, endCents, totalCents }` (the arrival complement still owed — recalled — and the end; one figure when deferred), `paymentLink`, `invoice`, `history`, `access`.
  - `POST …/departure/quote` `{ options?, missing? }` → the same payload for the draft (`quoted: true`, `refusals[]`), nothing written.
  - `POST …/departure` `{ options?: [{ articleRef, quantity, offered? }], missing?: [{ itemId, quantity 1-99 }], payment?: { tenders, shortfall?, paidAt? }, acceptedTotalCents?, version? }` → `{ departure }`. Options go through the core `sell` lines (the arrival extras' pipeline); missing items are fulfilment lines `hourly-slot:<id>:missing:<itemId>` (VAT class `options`, as the stay's custom lines; the external rate of that class must exist, else `VAT_RATE_UNKNOWN`), all `visit-end`. « Pas maintenant » = no `payment`; « Envoyer un lien de paiement » = the existing `POST …/visit/payment-link` (the link bills the document's whole reste). Refusals: `409 NOT_ARRIVED`, `409 SESSION_STILL_DUE` (a payment while the Séance bucket is unpaid: it would pay the session first), `400 MISSING_ITEM_UNKNOWN`, `400 INVALID_PAYLOAD`, `409 BOOKING_NO_SHOW`, `409 BOOKING_INVOICED`, `403 SAS_LOCKED` + `reason` (reception: `done` | `past` | `future`, the stay's window `D 00:00 → D+1 04:00`; admin any day). Re-committing (admin) appends the lines and keeps one « Départ enregistré ».
  - Marks: `resource_bookings.departedAt`; every booking payload (list, one, planning events, planning-today `arrivals[]` visits) carries `departureSasDone`, `departureDue` (arrived, not departed, not absent, end time passed on the server clock in Europe/Paris, an end at or before the start being the next day) and, reception only, `departureSasLock`; the reception projection (`receptionView.PLANNING_EVENT_KEEP`) keeps the three. `fiche.arrival.departedAt` is added (state stays `arrived`).
  - Client API (`client/src/services/reservationsApi.js`): `getResourceDeparture`, `quoteResourceDeparture`, `commitResourceDeparture`.
- **Reconciliation (rules 28, 30, 41).** Unchanged: every payment of every bucket is a `standalone_sale_payments` row; test `departure-reconciliation` proves a departure card payment in `standaloneSales.list` with the amount received, and the fiche's `ledger.payments[]` carries its « Modifier ».
- Deviations, with the reason: the payment rows move out of `ledger.rows` (a row is a bucket, a payment belongs to the document); « Marquer payé » is offered on every owed bucket row but the core files money in sale order, so a payment on a later row fills the earlier owed ones first; the link of the departure bills the whole document reste (the core mints the document's reste, not a bucket's); no « Complément durant le séjour » bucket (a visit has no notes in séjour).
- Tests: `outside-booking-fiche-page.{buckets-by-moment,per-bucket-override,deferral,departure,departure-reconciliation}`; the payload, reconciliation and badge suites follow `ledger.payments` and `ledger`.

**Client — buckets, per-bucket freeze, deferral and departure SAS, rules 36-41 — done (2026-12-01).**

- **Fiche Finance** (`ResourceBookingMoney.jsx`): one ledger row per bucket from `ledger.rows`, then `ledger.payments` (« Modifier » + reconciliation badge, as before). `values.ledger = { seance, arrival, end }` (bucket totals in cents, `null` = engine) replaces `ledgerCents`; the pencil (« Montant ajusté (€) ») sends `ledger.<key>` through `PUT …/visit/sale`, the preview only `ledger.seance`; « Calcul auto (…) » (from `amountEdit.autoCents`) gives a bucket back. `PaymentLedger` is unchanged (rows are just concatenated). A deferred arrival is the server's single `end` row.
- **Résumé tarifaire**: « Séance » label + the existing session/options rows, then one group per moment from `summary.buckets` (« À l'arrivée », « En fin de séance », bucket total loud while owed); options sold at the door/after are drawn in their group, not twice (matched by `lineId`).
- **Arrival SAS**: `SasSettlementButtons` gains `showEnd`/`endLabel` (fourth choice « En fin de séance », shown once an extra is added); it sends `deferComplementToEnd` with the quote and the commit and collects nothing now.
- **Departure SAS** (`ResourceDepartureDialog`, `useDepartureQuote`, `sasSettlement.js`): Départ → Pendant la séance (« Options proposées » + « Autre article ») → Serviettes / peignoirs → Éléments manquants (on « Non ») → Récapitulatif fin de séance; everything from `GET/POST …/departure(/quote)`; session and arrival owed recalled, `collect.totalCents` collected in one tender; refusals of the draft not tied to an option (e.g. `VAT_RATE_UNKNOWN`) are shown. Extracted to `components/sas/`: `SasAnswerButtons`, `SasIntroDateRow`, `SasQtyRow` (the stay SAS uses them, no visible change). Server change (rule 39 amended): no more `SESSION_STILL_DUE`, `collect.sessionCents`.
- **Entry points**: planning card icon (ExitToApp « Départ », green « Revoir le départ », reception lock words in `receptionSasLock.js › sessionDeparture`), chip « Séance terminée — départ à faire », « Parti » badge; fiche bar « Départ » / « Revoir le départ » once arrived. Consequence of rule 40: once arrived, the card no longer offers « Revoir l'accueil » (the fiche bar does).
- Deviations: « Parti » is a client badge from `departureSasDone` (the server's `cardState` has no such state); « Autre article » is offered always; the generated money-dialog invariants family for the departure covers options/settlement/commit only (missing items are held by `ResourceDepartureDialog.steps`); the visual check ran on the E2E admin, not `claude-test`.
- Tests: `OutsideBookingPage.{buckets-ledger,departure}`, `ResourceArrivalDialog.defer-to-end`, `ResourceDepartureDialog.steps`, `PlanningResourceCard.departure-sas`, the guard tables (invariants family, failed-recompute, focus, lazy code, labels); E2E `outside-visit` extended.

**Review fixes — 2026-12-01 (server + client).**

- **Frozen bucket (rule 37, reworded).** `applyPricing` computes every line's target first, then the absorber takes what the others leave: a frozen bucket keeps its total when a line is sold into the same bucket (arrival reopened, departure adding to a frozen end), a line sold at another moment never moves another bucket's freeze. The arrival/departure quotes show the frozen figure (`freezeQuoted`); the payment of a commit is taken after the pricing (`settleAfterPricing`, `acceptedTotalCents` judged on the priced document), so a paid line is never lowered by the commit that paid it. Test `frozen-bucket-growth`.
- **Invoiced visit departure (rule 39).** `POST …/departure` with nothing sold and no payment is allowed on an invoiced visit (departure mark + journal); lines, payment or `stamp: false` answer `409 BOOKING_INVOICED`. The payload's `access` adds `departureMark`; the departure SAS then shows the steps read-only (no « Pendant la séance »), the reason, and « Valider et terminer ». Tests `departure-invoiced`, `ResourceDepartureDialog.invoiced-and-link`.
- **« En fin de séance » taken back (rule 38).** A reopened deferred visit starts on that choice; any other choice sends `deferComplementToEnd: false` with the quote and the commit, even with no new extra. Test `ResourceArrivalDialog.defer-take-back`.
- **Payments by bucket (rules 27, 36).** The sale's stored lines are filed Séance → arrival → end (stable sort in `standaloneSale.storedOf`), so a session re-sold after the arrival (new slot, people) is still paid first; each ledger row's « Marquer payé » is due what is owed up to and including its bucket (replaces « the document's reste »). Test `payment-order`.
- **Draft preview of a stored visit (rules 29, 36).** `bookingsModel.momentOf` gives `{ arrived, deferred, byArticle }`; `draftSummary` files each stored option under its bucket and a new draft line under the moment's; a Séance freeze only subtracts the lines filed under « Séance ». Arrival/end freezes are not applied in the preview (the figure is the fiche's, on save). Test `draft-buckets`.
- **Departure payment link (rule 39).** `POST …/departure` takes `stamp: false` (lines and pricing written, departure not stamped, same refusals and locks); « Envoyer un lien de paiement » of the departure SAS first writes the added lines that way, then mints the link; « Valider et terminer » stamps later. Test `departure-link`, `ResourceDepartureDialog.invoiced-and-link`.
- Nits: unused `displayDateLong` import and `MAX_MISSING_QUANTITY` (now the controller's limit for missing items) fixed; the `NO_SECOND_REQUEST` reason of the departure SAS corrected.
- **One settlement summary per arrival SAS (done 2026-12-01).** `ResourceArrivalDialog` no longer draws the « Séance à régler » step (Arrivée → Prestations → Options → Récapitulatif); `ReservationSasDialog` no longer draws « Séjour à régler » (`SasStayPaymentPage` deleted; the stay is settled in the recap's « Règlement du séjour » block, which now also carries the platform-payout notice). Tests: `ResourceArrivalDialog.wizard-steps`, `ReservationSasDialog.stay-payment`, E2E `outside-visit`.

## 11. Amends

- `gift-vouchers/gift-voucher-campaigns.md` rule 53 — the « Passage » page becomes the editable fiche.
- `plugins/plugins-phase-3c-hourly-resources.md` amendment 2026-11-13 — the `?booking=` hand-off is replaced by rule 4.
- `resources/resource-booking-pricing-and-invoicing.md` — every mention of the booking dialog now reads « the fiche »;
  rule 28's arrival entry points follow rule 11.
- `sas/outside-booking-sas.md` rules 5, 6, 51 — window per role, entry points and `actions.arrive` replaced by rules 11, 15-17.
- `sas/reception-sas-today-only.md` — its lock now also covers the outside visit's mini SAS.

- **Bundle budget (done 2026-12-01).** The static SDK re-exports of §4.2's components put the first page at 346.3 kB gzip (budget 315.3 kB). They now load on demand through `LazyFicheComponents` (one `ficheBundle` chunk, `plugins-phase-1-sdk.md` rule 54, amended 2026-12-01); `usePaymentLedgerPanels`, `EMPTY_CLIENT` and `resolveDuplicateClient` moved to their own modules so the hook and constants stay eager; `PageTabs` rides in the same chunk. First page: 312.1 kB. The reservation fiche and the stay SAS are unchanged.
