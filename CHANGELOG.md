# Changelog

All notable changes to GuestFlow are documented in this file. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [4.28.0] - 2026-12-12

### Summary
- Le client peut signaler son arrivée depuis l'appli séjour ou « Mon bain » : notification « Client arrivé », heure sur la fiche et pastille sur le planning.
- Bain nordique : nouveau réglage « Prévenance client (h) », délai minimum pour réserver en ligne, distinct de la montée en chauffe (0 par défaut).
- Suivi financier : nouvel onglet « Plateformes par mois », nuits et montants de chaque plateforme mois par mois, comparés à l'exercice précédent.
- Logements : un mode « Ordre » fixe l'ordre d'affichage partout ; à l'installation, les finances passent à l'ordre alphabétique.
- Devis et fiche : changer de logement applique ses heures d'arrivée et de départ par défaut, sauf une heure choisie à la main.

### Added
- **Plugin `guest-app`** — **« Signaler mon arrivée »** (spec `guest-app-arrival-signal.md`, 2026-12-11). The day of the arrival, from 3 h before the planned hour until the SAS is validated or the day ends, the guest taps one button in the arrival card of « Mon séjour » (« Vous êtes arrivé ? ») or in « Ma séance » of « Mon bain »; a confirmation comes first. The team gets the new push « Client arrivé » (on by default), which opens the arrival SAS; the fiche and the « Passage » fiche read « Arrivé à 16 h 42 (signalé par le client) » and the planning card carries the chip « Arrivé 16 h 42 » until the SAS is validated. The signal validates nothing. New plugin table `guest_arrival_signals`, new `/public/v1/guest/arrival-signal` and three admin reads.
- **Plugin `hourly-resources`** — **Customer booking notice** (spec `hourly-resource-booking-notice.md`, 2026-12-12). A new setting « Prévenance client (h) » on an hourly resource (whole hours, 0 to 48, default 0) sets the minimum notice a customer gives to book a cold slot online, apart from the heat-up: website, « Mon bain », gift-voucher redemption, guest app shop and orders, extras sold from the shop. The stricter of the notice and the heat-up wins; warm slots, held or paid blocks, arrival-time shifts and every operator screen ignore it, and the ignition (push, « allumage » card) still reads the heat-up only. New column `resources.bookingNoticeHours`.
- « Plateformes par mois » under « Suivi financier »: for any exercise and logement, the nights sold and the net amount (tourist tax excluded) of each platform month by month, against the previous exercise, with a ranking by exercise (shares, change in points, year view), a monthly chart and a months × platforms table whose cells open their detail.
- **Logements order** (spec `property-display-order.md`, 2026-12-12). The « Logements » page gets an « Ordre » mode (Monter / Descendre, Save / Cancel) that sets one display order for the whole establishment; every list of logements follows it (dropdowns, planning and finance filters, finance dashboard, tourist-tax report, e-mail texts, the guest app and Google Vacation Rentals lists), a new logement goes last, and a blank devis or reservation preselects the first one. New `PUT /api/properties/order`, `properties.sortOrder`, plugins guest-app 1.25.1 and google-vacation-rentals 1.0.9.

### Fixed
- Fiche: choosing another logement on a devis or a reservation now gives the stay that logement's default arrival and departure times (a « Nouveau devis » opened on the first logement used to keep its arrival time); a time chosen by hand is kept.

### Migration
- `resources.bookingNoticeHours INTEGER NOT NULL DEFAULT 0` added on startup (database.js); existing rows get 0, so nothing changes until an operator sets a notice.
- `properties.sortOrder INTEGER NOT NULL DEFAULT 0` is added on startup and seeded from the current alphabetical order (`name` case-insensitive, then `id`), so no list moves on install, except the finance screens, which used the creation order and now follow it too. No data is lost; a logement created later goes last.

## [4.27.0] - 2026-12-11

### Summary
- Bain nordique : une notification indique quand l'allumer (la veille à 20:00 si c'est avant 8 h), puis une autre au début de chaque séance.
- Ces deux notifications s'activent par téléphone dans Réglages › Notifications : « Allumage des ressources » et « Début des séances ».
- Suivi financier : le bain compte comme un logement, les séances réservées mais pas encore payées entrent dans le CA de l'exercice.
- Suivi financier : un bandeau « CA HT · encaissé · reste à encaisser » s'affiche sous le grand chiffre, et sur la carte du bain.
- « Revenu par mois » montre l'an dernier en ligne pointillée au lieu d'une seconde colonne.
- Devis : changer de logement juste après l'ouverture ne garde plus les options par défaut de l'ancien logement.

### Added
- **Push notifications for lighting a resource and for the start of its sessions** (spec `resource-ignition-and-session-push.md`, 2026-12-11). The `hourly-resources` plugin sends « Allumer <resource> à HH:MM » at the moment a resource must be lit (its own heat-up setting; from 08:00 at that moment, otherwise the evening before at `ignitionReminderTime`, default 20:00) and « <resource> HH:MM » at the start of every session, stay or outside a stay (an outside session opens its arrival SAS from the push, `/passages/:id?sas=arrival`). Two per-user toggles in Réglages › Notifications (« Allumage des ressources », « Début des séances »), once per session in `hourly_resource_push_log`, nothing caught up after a restart. New setting « Heure du rappel d'allumage la veille ». `hourly-resources` 1.38.0.

### Changed
- **Suivi financier — the nordic bath counts like a logement.** In « Tout le domaine », a session's revenue is its full price on the books, paid or still owed (the share paid by a voucher or kept in the caisse interne stays out); « encaissé » and « reste à encaisser » split it. The HT collection band under the big figure now covers the same scope as that figure (stays plus plugin cards) and is drawn on a plugin card too; its first label is « CA HT » (« CA » without VAT).
- **Bath refunds** no longer reopen the session as « à encaisser »: money given back is not owed again.
- **Suivi financier — HT revenue split and last year as a line** (spec `finance-ht-collection-and-last-year-line.md`, 2026-12-11). The hero card shows the window's HT revenue as « CA HT », « encaissé HT » and « reste à encaisser HT » (computed per stay by the server, `hero.htCollection`), replacing the « € HT · » mention; « Revenu par mois » draws last year as a dashed line over the columns instead of a second sand column.
- The send-once / stamp / no-flood-after-restart engine of the lodging arrival and departure push is extracted into `utils/scheduledPushPass`, and the arrival / departure and breakfast runners go through it (no behaviour change; their private clock helper is gone). SDK 2.76.0 exposes it to plugins as the `scheduledPushPass` core module and the client SDK exports `useSasDeepLink`, extracted from the planning page.
- Tests: the session fiche suites (`OutsideBookingPage.*`, among them `stored-hours`) wait for the fiche itself, not for its title shown while it still loads; `stored-minimum` asserts the Save button disabled rather than its name; the arrival and departure SAS walks wait for « Commencer » to be live; the E2E `devis-property-switch-offered` opens the devis dated by its URL and ticks once the fiche is idle — none of them depends on the runner's speed any more.

### Fixed
- Reservation / devis fiche: switching the logement while the previous logement's price was still being computed could keep that logement's default options ticked on the new one (billed at its price); the switch now drops that late quote, so the option list is really emptied (`per-property-default-options` rule 11).

## [4.26.0] - 2026-12-11

### Summary
- Les encaissements transmis à l'outil comptable portent l'identifiant Qonto du crédit ; la première lecture Qonto relit tout le compte une fois.
- Une séance réservée sur le site et payée par lien apparaît avec son client, sa facture et son crédit dans les encaissements du mois.
- Un paiement par lien encaissé par Qonto n'est plus compté comme de l'argent à venir.

### Added
- Repository skill `guestflow-flaky-test`: the method for a test that fails in CI without the change at fault — the cause read from the CI log and Playwright trace, the test rebuilt on a state it controls (no race against the clock, no path through another page, no shared record, no literal date), proved by mutation, CPU load and a dirty base, shipped and merged on green CI, every further red test of that CI treated the same way in the same PR.

### Changed
- Tests: three tests that failed once in CI no longer depend on the runner's speed or on the calendar (#1302) — the stay-link send test holds the send open and reads the button it clicked, the client-picker E2E opens the new-session fiche of its own resource by URL, and the reconciliation E2E reads every date from today and gives each run its own client names.

### Fixed
- **Accounting receipts connector on real data** (spec `accounting-receipts-connector.md` rules 15, 19, 23). Found by the first signed call in production: credits are named by Qonto's API id (UUID), which the Qonto tool reads, and the credits read before 2026-12-09 get it from one full read of the account; a session booked on the website and paid by link carries its client, invoice and credit (F-2026-020 now in November's `paidLater` with its 01/12 credit); a Mollie split left on a Qonto-acquired link payment no longer counts as money to come. `online-payment` 1.15.1.
- **The Studio's build id is the guest-app version, not the build time** (spec `guest-app-studio-subject-interface.md` rule 23). Two builds of the same sources now give the same plugin package, so a release no longer refuses an unchanged `guest-app` as « changed under the same version ». `guest-app` 1.24.3.

## [4.25.0] - 2026-12-10

### Summary
- Séances de bain hors séjour : chaque séance a maintenant une fiche client avec e-mail, et chaque fiche client garde son historique.
- Le QR de l'application (séjour et « Mon bain ») s'envoie par e-mail, et la confirmation de séjour ajoute le séjour à l'agenda du client.
- Supprimer une séance confirmée peut prévenir le client par le nouveau mail « Annulation de séance ».
- Le journal des ventes est daté du jour du crédit bancaire ; un connecteur en lecture seule fournit les encaissements à l'outil Qonto.
- Taxe de séjour corrigée (remises, séjours composés, mode figé) : une « reprise de taxe » datée du jour d'installation peut apparaître.
- Nombreuses corrections : rapprochement, export comptable, privatisation, appli séjour hors ligne, confirmations de bain du site.

### Added
- **Accounting receipts connector** (spec `accounting-receipts-connector.md`, 2026-12-10). `GET /connector/accounting/v1/receipts?month=YYYY-MM`, read-only, gives the Qonto tool the month's bank credits (Paris time) with their state (`reconciled`, `partial`, `unmatched`, `outside`), who paid and for what (client, stay or sale outside a stay, ledger row, invoice, provider payment id), the breakdown into lodging, tourist tax, services and commission when the accounting journal states it to the cent, and the sales of the month credited later (`paidLater`). It writes nothing and calls no external service. It is signed with its own `ACCOUNTING_API_KEY` and `ACCOUNTING_SIGNING_SECRET` (set by hand in `.env.local`, never auto-generated; every call is refused while one is missing). SDK 2.75.0 allows public mounts under `/connector/`, exposes the generic signed-connector guard (`sdk.middleware.signedConnector`, now also behind the gate connector) and the accounting journal (`ctx.accountingJournal`); `online-payment` 1.15.0, `accounting-export` 1.5.2 and `gate-access` 1.8.3 ask for it.
- **History of a client record** (spec `outside-booking-client-record.md` rules 17-19, 2026-12-10). Every write on a client (creation, edit, completion or rename by an online booking, migration) leaves one line in the new `client_history` table, written in the same transaction, with its origin (« À la main · <user> », « Réservation en ligne · <resource> · <channel> », « Migration des séances sans fiche ») and the changed rows built by the server; a write that changes nothing leaves none. `GET /api/clients/:id/history` reads it; « Modifier le client » (Clients page, reservation, devis, session) ends with it, folded. The reservation fiche's `HistoryPanel` is now the generic `components/HistoryPanel` (title, empty text, `card` / `inline` variants, per-entry title and source).
- **« Envoyer par e-mail » from the app QR** (spec `guest-app-link-email.md`, 2026-12-10). The « Mon séjour » QR (reservation fiche and arrival SAS) and the « Mon bain » QR (fiche « Passage ») share one panel — « Partager », « Ouvrir », « Régénérer le lien », « Envoyer par e-mail » — and the outside session's arrival SAS gains a « QR Code de l’application « Mon bain » » step after « Arrivée » (« Commencer » waits for the availability probe, so the step never appears after the operator started). The new manual template « Lien de l'application » (FR/EN) reads `{{appUrl}}`, `{{appOccasion}}` (« votre séjour du samedi 12 au mardi 15 décembre » / « votre séance du samedi 12 décembre, de 18 h à 20 h »), the first name and the house's name and contact, and is logged in the stay's e-mail history or the outside-stay mail log. Both routes answer the same codes (`NO_EMAIL`, `TEMPLATE_DISABLED`, `LINK_REFUSED`, `ENGLISH_MISSING`, 502 `SEND_FAILED`). « Envoyer la confirmation » of the bath dialog is replaced: an old confirmation row of a team-made booking in the history re-sends as the link mail, which carries the session's day and hours. The generic stay send of this template carries the stay's real link and is refused when the stay has none. SDK 2.74.0 (`guestAppLinkMail`). +34 server tests, +27 client tests.
- **« Annulation de séance » mail** (spec `emails/stay-confirmation-calendar-invitation.md` rules 9-11, 2026-12-10). Deleting a confirmed session (website order or « Mon bain » use) from its fiche offers « Prévenir le client par email », unticked, only when a confirmation of that session was sent and the client has an address. Ticked, the session is deleted first, then the new editable mail `session_cancellation_notice` (FR/EN, in Mails and in the « Historique des emails » with « Renvoyer ») leaves with the cancellation of the session's calendar event; a mail that fails never undoes the deletion and is reported (« Séance supprimée, mais le mail n’est pas parti. »). `DELETE /api/resource-bookings/:id` accepts `{ notifyClient }` and answers `mail: { sent, warning? }`; the booking payload gains `cancellationMail: { offered, to }`. hourly-resources 1.36.0, gift-vouchers 1.22.0, SDK 2.73.0 (`ctx.mail.sentCount`, `invitation.cancel`).
- **Calendar invitation for the stay confirmation, and a cancel for stays** (spec `emails/stay-confirmation-calendar-invitation.md` rules 1-8, 2026-12-10). The confirmation of a stay (`reservation_confirmation`, on every path that sends it) carries one calendar block from arrival (`checkInTime`) to departure (`checkOutTime`) at the arrival address, with the house's pin and travel time when the stay is at the house, no reminder, UID `stay-<id>` (« Renvoyer » moves the event, SEQUENCE = confirmations already sent). The « Annulation » mail takes that event back (`METHOD:CANCEL`, same UID) only when a confirmation of the stay was sent; neither text changes. The iCalendar mechanics move to the generic `utils/calendarInvitation.js` (the session's invitation keeps its exact output); `utils/stayInvitation.js` describes the stay. SDK 2.73.0.

### Changed
- **Bath booklet module named « Livret »** (spec `guest-app-bath-session-access.md` rule 12, 2026-12-09). The bath's booklet module is « Livret » / « Booklet » like a lodging's, in the Studio Modules list, on the guest tile and in the bath's Livret screen, instead of « Infos pratiques » / « Good to know »; the ended screen's « Infos pratiques » action is unchanged. guest-app 1.23.9.
- **The sales journal is dated on the bank credit day** (spec `accounting/journal-on-bank-credit-day.md`, 2026-12-10). From 2026-11-01, a sale whose money is matched to a bank credit by the reconciliation (stay deposit, balance, installment, complement, split payment, single payment, card batch, Qonto link) is exported on the Paris day of that credit — the latest one when several carry it — so a payment made on the 30th and credited on the 1st is in the next month, beside the credit the accountant sees on the Qonto statement. A Qonto-acquired link not yet matched is dated on its expected payout day (the day after the payment). The VAT cut and the invoice date keep the payment day; Mollie receipts, mid-stay complements, avoirs, compensations, penalties and every month before November 2026 are unchanged. The month reads look back 62 days to find the entries that moved in.
- A devis can no longer be created or saved on a platform channel: the server refuses it with `DEVIS_DIRECT_ONLY` (« Un devis se fait en vente directe. »).
- One rule for every discount on a percentage tourist tax: the legacy « Réduction (%) » aimed at Tout / Articles (its accommodation share) and the legacy « Remise € » on the nights now lower the tax base like « Nuits », the manual price and the stay discount; paid stays keep their frozen tax.
- Guest app: « Mon bain » home card is titled « Ma séance » (the bath name is said once, in the hero).
- Tests: the payment-coverage generative harness is split over two files under the 60 s file cap, and the test reporter now fails any server file whose tests run past the cap on every Node version (Node 24 no longer cuts it).
- Tooling: `npm run prepush` always runs the pricing import-graph and compose guards and the whole test folder of every touched plugin; the gift-vouchers manifest test reads its SDK floor from the changelog line instead of a literal.
- Tests: the « Aujourd'hui » goto-anchor test tells the settled hook from the old one, two HTTP tests listen on 127.0.0.1 only, and the clients-directory E2E reads the arrival on the client's own row after the search debounce.
- Test tooling: the nightly removal guards follow names handed on by an optional plugin binding, `npm run prepush` always runs six deterministic meta tests, the spec gate flags a link broken by a deleted file, two flaky E2E locators are scoped, and the studio app takes the client's test harness.
- The removal matrix meta test judges the importers of the six `optionalPlugin`-loading fixture modules: each names the plugin in a guard or carries `removal-matrix: fixture-core-only`.
- Switching a platform's tourist-tax mode in Réglages applies to the stays not yet paid only: a stay keeps the mode under which its tax was collected in its fiche, the declaration, the report and the export.
- **An outside session always has a client record, with an e-mail** (spec `outside-booking-client-record.md`, 2026-12-10). The « visitor » (a typed name and phone on the booking) is gone from the fiche, the arrival SAS, the invoice and the payment link: the « Client » card of a session is the stay's (language and origin badges, « Hors séjour », « E-mail manquant »), « Modifier le client » opens the same client dialog, and the e-mail is mandatory for a session dated today or later (`CLIENT_REQUIRED` / `CLIENT_EMAIL_REQUIRED`). The site, « Mon bain » and the vouchers find or make the client by e-mail (case-insensitive), fill its empty phone and language, replace its name when another one is typed, and sell to it instead of « Passage ». The invoice address and the payment-link e-mail are the client record's. `clientName` / `clientPhone` and the typed billing address are no longer written. hourly-resources 1.35.0, website-booking 1.13.1, SDK 2.72.0 (`clients.findOrCreate(…, { fillEmpty, rename, source })`).
- Réglages → Système et mises à jour: the « Version publiée » line is gone; the badge and the install button already name the available version.
- Repository skill `guestflow-verification-loop`: the method of the December 2026 verification loop (slices, briefs, Sonnet fixer + Opus verifier workflow, integration branch, one PR per round, recap table), with its scripts and the lessons that made it converge.

### Fixed
- Offering the early check-in or late check-out of a composed stay (domain privatization or several properties) now works: « Offrir » flagged a copy of the engine-derived line that the next quote overwrote, so the line stayed billed; it now rides the page-wide offered ids like on a one-property fiche.
- The finance dashboard's Canaux figures, commission tile and average platform rate count a split solde's commission pro rata, like the journal and the stay total.
- Accounting export: a platform's commission VAT regime, account and VAT rate now apply from the month they are chosen (dated periods); a month already exported never changes because of a later setting. « Plateformes » shows « À partir de <mois> ».
- Accounting export: on a counts-as-direct channel with a commission, a solde paid partly in the caisse interne counts the commission pro rata in « Encaissé », like the journal.
- The Plan comptable page labels the drinks account « Boissons » instead of its technical key.
- The solde's commission in « Encaissé », the Synthèse and the Canaux figures follows the solde's own split: a complement paid partly in the caisse interne no longer lowers it.
- A split solde's commission counts pro rata in the Synthèse total de séjour and in the finance dashboard « Encaissé » rows, so Encaissé, Synthèse and the journal client debit agree.
- Guest app, extension sheet: after "the session changed" the new proposal keeps the guest's chosen way to pay; on-site orders withdrawn because nothing reached the booking are no longer listed as cancelled in "Commandes".
- Studio: the Domotique off message no longer names the Plugins page twice; the bath Livret section shows its explanation again; Settings > Establishment refuses a contact phone or WhatsApp that is not a number.
- Tourist tax: a remitted-platform stay declared for its added guests alone counts as one stay of ours (and its nights) everywhere — extraction, report bar, night register, CSV, logement card, declarations due and accounting synthesis; only the persons are split between our row (added adults) and the platform's row (the party it sold and the minors).
- Composed stay at a negotiated price, percentage tourist tax: the extra-guest surcharge of a property no longer enters its tax base (a negotiated price replaces the nights, as a manual price does on a one-property fiche), and the stay discount follows. The composed tax is the sum of the single fiches (e.g. 21,87 € instead of 32,07 €); a negotiated price equal to the list price taxes what the list price taxes. Domain-privatization plugin 1.6.8.
- Guests added after the booking on a platform that remits the tourist tax itself are no longer taxed by nobody: their tax is collected in the arrival complement and declared on a row of its own (the party the platform sold stays the platform's), before and after the solde is paid, like on a platform that reverses the tax to us.
- The tourist-tax follow-ups of that platform case: "Total du séjour" and the stored summary keep the platform's stated withheld amount next to the added guests' tax, the tax follow-up report lists the added guests on our row only, and the fiche prints them as a separate line (to collect on site) instead of inside the struck platform amount.
- The row declaring the added guests of a platform-remitted stay carries those guests only: no child, teen, baby or exempt person (they stay on the platform's row), so nobody is counted twice in the person-nights register, the nights register or the CSV; the stay still counts as one stay of ours (and as a platform-remitted stay on the platform's row). Accounting-export plugin 1.4.6.
- A devis now reads its custom lines with their « Compl. » flag: opening and saving a devis, « Prolonger » and the PDF no longer un-force a line forced to the arrival complement (acompte/solde, discount spread and the PDF tax / TOTAL TTC stayed off by the complement).
- A devis is direct and nothing else: a boot migration writes every devis stored on another channel as `direct` with the price columns the payment link charges, a paid-link conversion of such a devis now gives a direct stay worth the link amount (no platform stamp, no 7,20 € overpayment), the schedule reads one channel, a save naming a counts-as-direct channel is refused like a named platform, and « À vérifier » lists any devis still not direct.
- A devis fiche no longer offers a platform channel and always saves as direct, so a legacy platform devis is no longer refused with DEVIS_DIRECT_ONLY.
- A devis is now read as a direct sale on every path: « Créer un devis » from a fiche on a platform, « Prolonger » and a website request on a devis stored on a platform no longer hit a 400 « Un devis se fait en vente directe. ».
- Saving a stay again after its acompte / solde no longer raises the price when « Remise % » is aimed at the extras or everything: a paid line keeps the share of the discount it carried (new `stayDiscountShareCents` column on the three line tables), single and composed fiches. Stays saved before this fix keep their paid lines undiscounted at their next save.
- A paid stay can no longer be moved between a platform that remits the tourist tax itself and one that does not (or a direct sale): 409 PLATFORM_CHANGE_MOVES_PAID_MONEY.
- Remitting platform: the platform's part of the tax is no longer read back as 0 once the solde is marked, and the added guests' tax is declarable (and listed in the declarations-due reminder) as soon as the complement is collected.
- Remitting platform with added guests: the « Taxe de séjour en complément » switch is no longer offered and a stay carrying it keeps taxing its added guests; « Reprendre le calcul » and the payout check read the platform's own part of the tax.
- A cancelled stay order paid by note says « Annulée » once (the chip) and no longer shows a completed payment step; the server sends the on-site payment wording only for live orders.
- Guest app: a closed shop prints the server's reason in the breakfast sheet and the bath card (no « Dès votre arrivée »); the moved-delivery notice says « aujourd'hui » / « demain » like the chip.
- Guest app, orders: a stay order whose payment cannot be used tells the guest one reason-free sentence; the staff push carries the true reason.
- Guest app « Mon bain »: a card « Prolonger d'une heure » link lapses at the cutoff (end − 15 min) and is not offered within 3 minutes of it, so a payment can no longer land after the cutoff and be refunded.
- Guest app « Mon bain »: an extension paid after its link lapsed is recorded as « prolongation payée après l'heure limite » (staff push and guest notice no longer claim the slot was taken).
- Guest app, « Prolonger d’une heure »: the ask carries the end shown; a session that changed since is refused (409 `EXTENSION_STALE`) and the sheet shows the new proposal; a refused card falls back to « Régler sur place »; the idempotency key follows the cart’s pattern and a withdrawn on-site order is never replayed as confirmed.
- Guest app: a moved delivery’s notice says only « Livraison décalée » (the card’s chip carries the new time), and the order page says its number and its payment once.
- Guest app: the service worker looks the shell up ignoring `Vary: Origin` and keeps the first `/me` and `/lodging` reads, so the app opens offline after a single visit.
- Guest app: the page hands the service worker `/me`, `/lodging` and `/booklet` by name (a read in flight when the worker takes the page is no longer lost), a held link reopened offline opens the cached home, and the worker never resolves `undefined`.
- Guest app, offline: a stay link the device stored after a failed try but never opened keeps « Réessayer » instead of opening the home of the stay opened before; once online it is exchanged before the session is read (`openedLink` marker; guest-app 1.23.11).
- Guest app, orders: after « Régler ma note » every note order reads « Réglée » (departure-collected ones included, or once the end-of-stay complement is collected).
- Guest app, orders: the order page no longer says the delivery time twice (the promise suffices) nor « Paiement par carte en attente » twice (timeline only).
- Guest app: a stay or "Mon bain" link re-exchanged once online now remembers that it has ended, and a link already opened on the device still opens its cached home offline while another link is waiting to be exchanged.
- Guest app: every `tel:` and WhatsApp link comes from one helper — a trunk 0 typed after the country code (`+33 (0)6 …`, `+33 06 …`) is dropped, short numbers (15, 112) are kept; Pratique places use it too.
- Guest app: a device that opened its stay link before the offline markers existed keeps its cached home offline; a lookup of another stay no longer lets a stored stay link open that stay's home offline; a pending link the server no longer knows falls through to the held session; a departure note order is « Réglée » once a note link paid after it (joined breakfasts included); the « Partager » text of the stay and bath QR names the establishment from the server.
- Guest app: « Nous contacter » in the arrival-hour and bath-move sheets shows the shared contacts whatever the « Urgences & contacts » tile switch, and is hidden when there are none.
- Studio: the Domotique channel carries its own link — a connector that is off points at Paramètres › Plugins, never at an Intégrations tab that does not exist.
- « Renvoyer » of a session cancellation repeats the hours the first notice cancelled, also when the session had been moved after its booking.
- A client named by a session outside a stay can no longer be deleted from the Clients page (the session would lose its client); the dialog says to change the session's client first.
- The outside session's e-mail check (save and visitor migration) is the core one: `a@b.c` accepted, `a<b@x.fr` refused.
- Hourly stay line: the free minutes of a lodging are valued on the first session's own slices, so a free window ending off the step grid inside the slot holding the evening start no longer under-prices the line (19:00-21:00, 30 min free, evening 19:15: 75 €, was 67.50 €).
- A voucher recipient stored under the « Bénéficiaire du bon cadeau » fallback name is no longer greeted by that label (one shared list of placeholder names with « Client séance n° <id> »).
- The « invitation sent » fact of a team-made session is kept on the booking (migration `resource_bookings_invitation_sent_v23` copies it from the e-mail log), so the cancellation notice survives the log's 30-day purge, and a session with a voucher use but no live resend owner offers it too.
- Outside session fiche: the start and end time lists always include and enable the stored times, even when the opening hours or the minimum duration changed since (end-after-start still applies).
- Outside bath fiche: a stored booking below a minimum raised since can be saved again from the fiche (the stored day, start and end are exempt on the client as on the server); moved to another day at the same hours, it is judged by today's minimum. On a stay, a session chained to another line's or a linked outside booking's session reads « enchaîne », and its « Fin » list offers start + whole steps so it can be lengthened.
- A session typed with a single word (« Léa ») keeps it as the client's first name, so « Mon bain », the gate-key alert and the link mail greet it; an empty first name falls back to the last name, never « Bonjour , ».
- Deleting a team-made session whose old confirmation carried a calendar invitation offers the cancellation notice, cancelling the same event (uid `session-booking-<id>`).
- An outside bath booking sold below a minimum the operator later raised can be saved again (notes, offered minutes, tariff refresh, arrival SAS): its stored start and end are exempt from the minimum, a moved booking is still judged.
- The stay fiche shows a stored bath session's real start and end even when they are off the grid (chained start, hours or step changed since), flagged « enchaîne » / « hors grille » by the server, instead of blank fields.
- The built client's page is served with `{ root }`, so an install under a hidden folder no longer answers 404 on every admin deep link.
- **Console under a hidden folder**: the customer's export download, the plugin registry an instance reads and the console page itself answered 404 when the console was installed (or kept its data) under a folder whose name starts with a dot; the files are now sent through a root, like the application's.
- Gate key alert of a morning bath session reads « 9 h » instead of « 09 h ».
- A failed gate key of an outside bath session is named after its bath, guest and start on the home and in the admin push, and links to the session's fiche instead of being an orphan line.
- **Bath invoice e-mail**: a client stored under a placeholder name (« Bénéficiaire du bon cadeau », « Client séance n° 12 ») is no longer greeted « Bonjour Bénéficiaire » / « Bonjour Client ». Folded into hourly-resources 1.37.2.
- **Daily purge of site requests** no longer names the client history table itself (the core removes it with the client): on an older core that lacks the table the job stopped at the first request each day. website-booking 1.13.2.
- Favicon from the company logo and property document downloads are served from an install under a hidden folder (shared `sendRooted` helper).
- Studio: hints that point at a GuestFlow page say « Paramètres › Établissement / Intégrations / Plugins » instead of « Réglages », which is the Studio's own sidebar group; the Domotique link opens the gate-access tab.
- The caution of a composed stay is unsaid as soon as one occupied property has its caution still to be filled in (lead or not): the e-mails announce no caution instead of the sum of the others.
- « Caution reçue » on a composed stay with an occupied property's caution still to complete now freezes the sum of the cautions, like a one-property stay, instead of 0; only the e-mails announce no caution.
- A composed stay (reservation or devis, create / update / conversion) on any channel other than « direct » is refused by the server with COMPOSED_STAY_DIRECT_ONLY.
- Tourist tax of a composed stay: a property row ticked « Déclaré » keeps what it declared when the stay's tax changes afterwards; a rise collected since is listed as its own « Complément de taxe de séjour » row per property (tickable, counted in the declaration reminder), a fall shows no negative row.
- Composed stay: a property-scoped insurance line under a negotiated price below the extra-guest surcharges now adds up to the stay-wide line instead of billing the whole surcharge.
- A « % du séjour » / insurance line sold on one property of a composed stay now bills what that property's own fiche bills under a negotiated price or a « Remise € » (nights share plus its own surcharge).
- A legacy « Remise € » on the nights or on Tout now lowers the percentage tourist tax of a composed stay like it lowers each single fiche's (composed = sum of the single fiches).
- A composed devis stored on a platform channel before the direct-only rule is refused by a manual conversion only (400 COMPOSED_STAY_DIRECT_ONLY); a paid link converts it; the payment-link readers no longer report it as « dates taken ».
- The live payment coverage of a composed stay keys an option line by property and article: a payment on one property's line of a shared article is no longer read on another property's line.
- A saved multi-property or privatization fiche or devis no longer reads « pris par <its own client> » on its own properties: the composition preview sends the stay's id, so a property can be unticked then ticked again.
- Privatization plugin card: « Ce qu’il ajoute » names Paramètres › Intégrations › Privatisation du domaine (no « Réglages » page exists for it).
- Bank reconciliation: a daily card batch that the day's sales outside a stay account for is « À confirmer » (confirming records those payments), then « Rapproché »; it is no longer a permanent « Non rattaché » on the home.
- **Reconciliation:** a fiche row paid by a Mollie payment and a bank credit linked in two batches (either order) is marked paid as soon as their total covers it, `Défaire` of either credit takes the mark back, and the preview reads « couvert » exactly when the write marks the row paid (one `rowCompletion` for every write path; a seeded generative suite guards it).
- **Reconciliation:** an invoice joined to a credit picked by its Qonto UUID or reference before GuestFlow read it is not joined a second time once the credit is read; the Qonto reconnection hints say « Paramètres › Paiements en ligne ».
- Invoice attachments created with a pasted Qonto UUID before online-payment 1.14.4 are re-keyed once (`reconciliation_v10`) to the credit's own id, so the PDF is not joined a second time; nothing is deleted.
- The invoice block names the reserve share the server read from the payment's split (« retenue de 15 % ») instead of a hard-coded 20 %.
- **Reconciliation:** a card batch confirmed on the outside sales alone is listed under « Rapprochés » with its « Défaire », and « Tout confirmer » counts it.
- Bank reconciliation: a Mollie payment smaller than the row it is linked to no longer marks the whole row received; the row stays due with its remainder expected, and the preview no longer says « couvert ». A bank credit and a Mollie credit on the same row in one batch are previewed together, whatever the order of the pairs.
- Bank reconciliation: a bank credit and a Mollie credit ticked together on a balance due inside the period now read the same in the preview as the write does: both « couvert » when the row is paid, and the real remainder otherwise.
- Emails › Modèles: the badge of a fixed-mode e-mail gives only the mode (« Sur ma confirmation », « Automatique »), no longer repeating the « Quand » beside it.
- An arrival complement taken in one piece no longer files money on a line collected at departure: a line moved to the end of stay, or sold during the stay on a platform stay, keeps its coverage « none » until the end of stay is collected.
- A line sold during the stay and collected at departure now reads paid once the end of stay is collected (split or not), and no longer reads paid, nor tints another line partly, from pre-arrival money.
- A paid stay no longer shows a line « 80,00 € sur 100,00 € » when the line carries its own discount or a « Réduction % » on the extras: the line is judged against what is due on it, on the live and the stored summary (and the stored « Prix hébergement » no longer absorbs the line's discount).
- Money filed on no line (a split solde, an instalment, an acompte paid by several methods) pays only the lines of its moment: an unpaid arrival line no longer reads « paid » while « Reste à payer » is above 0, and a settled balance line no longer reads « partiel ».
- After a tourist tax fell, the payment chip under "Reste à payer" states the money actually collected, and the accommodation reads paid (not "partiel") when nothing is left to pay.
- The fiche's own payment marks (`PATCH /payment`: complement, caisse interne, end of stay, note adjust or cancel, split payments) now withdraw an open « Régler ma note » link, like the home actions do.
- The calendar invitation of a re-sent session confirmation now carries a rising `SEQUENCE` (0, then 1, 2…), so a calendar that follows RFC 5546 moves the event to the new hour instead of keeping the old one.
- The J-2 e-mail's « Adresse » line stays on one line when the company address is typed on several, and the map link no longer carries a line break.
- A line paid through a payment in several methods or by instalments now reads as paid everywhere (sale detail, move, removal, offer, discount): it is no longer offered "at departure" and billed twice, and lowering it asks the over-payment confirmation like any paid line.
- Emails > Modèles no longer offers "Envoi automatique…" on "Annulation de séance", "Lien de l’application" and "Facture", which only leave on the operator's own action; one name per e-mail now also holds for a typed apostrophe.
- A shipped e-mail that leaves only on an operator act and was switched to "auto" before the lock is put back to "manual" at boot, and a PUT back to "manual" is accepted.
- A multi-line address ending a line with a comma is no longer printed « Lac,, 20000 » in the J-2 e-mail, its route link, the session confirmations (« Confirmation de séance », « Confirmation Mon bain ») and the calendar invitation; hourly-resources 1.34.5 and gift-vouchers 1.21.4 ask SDK 2.71.0.
- A partial refund no longer turns a paid summary line into « X sur Y »: the line stays « paid » and the Finance card says the refund.
- The calendar invitation of a re-sent session confirmation keeps rising after the 30-day purge of the e-mail history (its SEQUENCE follows a clock), so a later move is never ignored by the guest's calendar (SDK 2.73.0).
- The "Prévenir le client par email" box stays offered when a session booked online or with a gift voucher is deleted more than 30 days after its confirmation was sent.
- Two texts that named « Réglages » now say « Paramètres › TVA & exercice » (catalogue, sale outside a stay) and « Paramètres › Textes des emails » (last onboarding step).
- The « Taxe de séjour en complément » switch reads « … complément (31,80 €) » with its space.
- Emails › Modèles: an e-mail can no longer take the name another e-mail prints (409 « Un email porte déjà ce nom. »), and each row's button is named by its content so the « personnalisé » chip, the mode badge and the moment are read out.
- A stay paid partly by an acompte and partly by a multi-method payment no longer reads its lines « 90,00 € sur 300,00 € » while nothing is left to pay: money filed on no line pays the lines in order, for the display only. The tourist tax a settlement carries is paid first, so an unsettled complement line never reads « paid » while a balance remains.
- Money that is not stay money (a mid-stay note settled with several methods, a note row) and the tourist-tax share of a paid installment no longer read an unpaid arrival option or resource as paid.
- Planning: « Aujourd'hui » now lands on today after a long scroll through a deep history (a long distance is pinned instead of scrolled smoothly; a short one is corrected until it settles).
- A tourist-tax fall after a solde paid in the caisse interne (wholly or in part) is booked pro rata of the share the books hold: the tax account of the stay no longer goes negative for tax the books never held, and the boot-time sync of split payments is idempotent.
- A reversing platform's tourist tax no longer jumps to the sold party's tax once the arrival complement is collected before the payout, and the platform's own part (struck amount, report, CSV) is the tax of the party it sold.
- A « Taxe de séjour » refund made in the caisse interne absorbs the over-collection like any method (no night freed, no second fall); a refund made after the stay was ticked « Déclarée » keeps the declared figure and adds the refunded part as a separate negative row to declare; undoing a payment mark clears the tax-mode snapshot so an unpaid stay follows its platform's current mode.
- A stay ticked « Déclarée » whose tourist tax changes afterwards keeps the row it declared; the difference collected since is a separate « Complément de taxe de séjour » row to declare, with its reminder.
- A tourist tax that falls after it was collected (a party corrected after the solde, a surcharge added in the same save) is now booked on the stay's next entry as a debit of the tax account, so the accounting export's tax account equals the declared tax.
- Accounting: a tourist tax that fell after it was collected is settled by its dated zero-money entry after every gesture that can leave it without an entry to carry it (a save, a payment mark or unmark, a refund), for stays on an installment plan too; an end-of-stay complement already collected is never rewritten by a later fall.
- The tax settlements a stay makes in one day are one entry (3 → 2 → 3 → 2 adults the same day writes one entry, not three).
- A tourist tax collected that falls with no later collection (a party corrected after the solde, nothing more to collect) is settled the day of the change by a zero-money entry in the accounting export (debit 46710000, credit the stay's revenue, new journal kind « Taxe de séjour ajustée »), so the tax account always equals the tax declared; a month already exported never moves. A « Taxe de séjour » refund first gives back the over-collection and only the rest frees nights, the same way in the journal and on the declaration.
- Marking the solde paid after the party shrank no longer changes the figures the reopened fiche reads: preview and stored row agree (the sold tax stays the platform's part).
- A platform solde already received keeps the tourist tax it collected: a party change after the payout no longer rewrites the paid solde nor its exported entry, and the added guests' tax is asked in the arrival complement, with or without a brut typed.
- A « Taxe de séjour » refund that frees no whole night is booked as a reduction of revenue (dated zero-money entry) so that the tax account equals the declaration; the cents of a settled fall retain no night.
- On a platform that collects and remits the tourist tax itself, a stay entered without a brut keeps the party its solde was paid for: guests added afterwards owe their own tax in the arrival complement and on the declaration, while the platform's part stays what it sold.
- A reversing platform stay with a brut whose party changed after the payout shows, when reopened, the "Versement" and the total it stored and was paid; a party that shrank in adults after the sale no longer asks a 0,06 € « Complément de taxe de séjour ».
- A paid solde never moves when the party is restored to the sold one after the solde was paid on a shrunk party (the platform's box stays the tax sold, June keeps its entry), and a one-time recapture records on each paid solde that grew after its payment the tax its entry booked, so the tax-fall catch-up of an already-right stay writes nothing and an exported month does not move.
- A tourist tax that rises after it was collected with no money to carry it (a child who does not come on a percentage lodging, a cancelled paid line with a party change, a reversing platform stay with a paid solde) is settled the day of the change by a dated zero-money entry crediting 46710000 (the mirror of the fall entry), so the tax account equals the declaration; the end-of-stay line « Ajouté après l'encaissement du complément d'arrivée » books its tax part on 46710000 and its supplement on the accommodation account instead of the prestations.
- Tourist tax: the tax of the party a platform sold is frozen with the sale, so a party that shrank still shows the platform's part (preview, report, CSV) and the payout check at the tax sold, not recomputed on the new base; a « Taxe de séjour » refund in the caisse interne now absorbs the over-collection whichever means paid the solde.
- A paid solde keeps the tourist tax it collected in the journal when the platform statement is typed after the payout or a pre-arrival line is re-priced: the month's entry no longer follows the party and the fall is booked once (Σ 46710000 = the declaration).
- **The confirmation of a bath booked on the website is sent again**: the session service was given an offer without `sessionOf`, so the send failed with a TypeError (regression of #1276). Hourly-resources 1.36.1; one wired server test.
- **`Pièce` of a session sold on the website.** The journal now carries the live invoice number of the booking (`resource_bookings.invoiceNumber`) for a standalone sale that has none of its own — it was empty, so such invoices never reached the CSV; a cancelled invoice leaves it empty.
- **A payment link's day is always the Paris day.** `settlePaidLink` no longer falls back to the UTC day of `paidAt`: a link paid at 00:30 on the 1st is booked on the 1st, not the 30th.

### Migration
- New column `reservations.splitSoldeBooksShare` (nullable): the share of the solde the books carry, written by the settlements' sync; the boot's `syncAll` fills it for stays holding a split payment.
- New column `stayDiscountShareCents INTEGER NOT NULL DEFAULT 0` on the three booking line tables (added idempotently at startup, default 0, no backfill): a stay saved before the fix carries its paid lines' share of the stay discount from its first save after the update.
- Migration: new table `tourist_tax_fall_entries`, new columns `reservation_refund_lines.taxAbsorbedCents` (0 for every refund already made: nothing declared moves), `reservations.touristTaxSoldAdults` and `touristTaxSoldOccupants` (the stays already paid on a platform get the party of today, once).
- Migration: `reservations.touristTaxDeclaredRow` and `reservations.touristTaxModeSnapshot` (idempotent); the stays already paid on a platform get the platform's mode of today, so nothing declared today moves.
- **Outside bookings without a client get one** (spec `outside-booking-client-record.md` rule 14, hourly-resources migration `resource_bookings_client_record_v22`). Every outside booking still holding only a typed name and phone gets a client record: the existing client of its sale's e-mail when exactly one, else the one with the same phone and last name when exactly one, else a new client (name, phone, e-mail of the sale, typed billing address; an empty name gives « Client séance n° <id> »). Its sale moves from « Passage » to that client unless it is invoiced (an issued invoice is never touched), with a line in the sale's journal; the new client's history says « Migration des séances sans fiche ». Idempotent; `clientName` / `clientPhone` columns stay, read by nothing. A new `client_history` table is added.
- The `session_cancellation_notice` template (« Annulation de séance », FR + EN, manual) is added to `email_templates` by the registry seed at startup; no existing template is edited, no column or table changes.

## [4.24.0] - 2026-12-09

### Summary
- Accueil : toucher une tuile ouvre la fiche, un bouton ouvre le sas ; un départ n'apparaît qu'une fois l'arrivée cochée, et la tuile du bain est plus compacte.
- Le résumé de chaque fiche montre en vert les lignes réglées et quel paiement les a réglées ; les bandeaux du haut de la fiche d'une séance disparaissent.
- Contacts et itinéraire « Venir au domaine » se saisissent une seule fois dans Réglages › Établissement : vérifier ce qui y a été copié depuis le Studio.
- La feuille « Urgences & contacts » propose aussi WhatsApp et l'e-mail, et la carte « Venir au domaine » a son propre interrupteur, sans « Pratique ».
- Le devis peut porter une réduction sur le séjour, en pourcentage ou en euros, juste avant le total.
- Une séance payée par lien Qonto passe « Rapproché », et une soixantaine de corrections (devis, privatisations, Mon bain, Studio) sont incluses.

### Added
- **Stay discount line on the devis** (spec `devis-discount-line.md`, 2026-12-09). The Finance card of a devis or a direct reservation gets « Réduction sur le séjour »: a percentage or an amount (%/€ toggle), with an optional label (60 characters, « Réduction » by default). It covers the accommodation, the extra-guest supplement and the paid options and resources sold with the stay — never the tourist tax, an offered line or a shop/SAS sale. The pricing summary prints it as a negative line just before « Total du séjour »; the devis PDF (French and English) prints it as the last line of the totals block, before TOTAL TTC, with the sub-totals still before the discount. A value the price cannot take (over 100 %, over the amount of the stay, a third decimal) is refused on the field and never saved. Not offered on a platform stay (a discount stored before the stay became a platform sale is cleared at the next save, with a history line); kept when the devis is accepted; journaled in the history. Money already received on a line never shrinks the discount's base. « Hébergement » carries only its own share of the discount, the others ride a separate « Réduction sur le séjour » entry of the sale detail, and the accounting books each family net of its share.
- The accommodation-only « Réduction (%) » field no longer shows on a stay that does not use it; a stay that does keeps its price and the field.
- **Guest app — the estate's contacts and its « Venir au domaine » destination are typed once, in Réglages › Établissement** (spec `guest-app-establishment-contacts-and-directions.md`, 2026-12-09). Two new cards: « Contacts des clients » (up to 20 contacts — name, role, phone, WhatsApp, e-mail — added, removed and reordered, each refusal drawn under its own field) and « Venir au domaine » (name in the navigation, GPS position — moved there from « Informations sur l'activité » — and optional Google place id). « Mon séjour » and « Mon bain » read them for every lodging and every bath. New generic `RepeatedRowsField` component for ordered lists of small records in a settings form.
- **Guest app — « Venir au domaine » has its own switch per lodging and per bath** (rule 11): a module « Venir au domaine » in Studio › Modules, on by default, not a tile and independent of « Pratique ». The J-2 e-mail's route line follows the stay's lodging switch.
- **Fiche summaries say what each payment paid** (spec `payments/fiche-payment-coverage.md`, 2026-12-09). On the session fiche and the stay fiche, every priced line of the « Résumé tarifaire » carries the server's `coverage` (paid / partial / none / offered, built by the new `paymentCoverage` core module from the sale document's allocations or the stay's `payment_allocations`): paid lines are tinted green with their payment named under them (« CB · 12/12 »), a partly paid line says « 20,00 € sur 35,00 € », and one chip per payment picks the lines it paid. The session fiche loses its « Client absent », « Encaissé : … » and « Facturée, donc à annuler… » banners: a « Facturée » badge joins the bar (invoice number in its tooltip) and « Retirer le paiement » of a payment taken on the booking sits in the Finance card. hourly-resources 1.33.0, SDK 2.69.0 (`paymentCoverage`, client `CoverageFrame` / `PaymentCoverageChips`). +11 + 4 + 6 + 8 server tests, +9 + 8 + 4 + 5 client tests.

### Changed
- **Devis PDF of a composed stay** — the « Occupé » / « Choisi » / « Bloqué seulement » badge no longer prints above each property (the « Appoint » badge of an extra bed stays), and in a privatization the price of every « Bloqué seulement » property is added to the « Forfait privatisation » row instead of being detailed; the total, VAT and schedule are unchanged (specs/reservations/domain-privatization.md rules 21bis, 21ter).
- **Studio — contacts and arrival point leave the Studio** (spec `guest-app-establishment-contacts-and-directions.md`). A lodging's and a bath's Infos show the estate's contacts as read-only lines with « Modifier dans Réglages »; Studio › Établissement › Pratique loses « Venir au domaine » and « Position du domaine » (the map and its 15 km radius are centred on the GPS position of Réglages › Établissement). The lodging and bath routes and the Studio's save refuse `contacts`, `arrivalName`, `arrivalPosition`, `arrivalGooglePlaceId` and `estatePosition` (« Champ inconnu. »). guest-app 1.23.0, hourly-resources 1.34.0.
- **Home « Événements à venir »: the tile opens the fiche, a button opens the SAS** (spec `dashboard-events-fiche-and-sas.md`, 2026-12-09). Like a Planning card, every arrival and departure tile — stay and nordic bath — carries one SAS button (green check once done, still reopenable); touching the tile opens the fiche (`/reservations/:id`, `/passages/:id`) for the administrator, and does nothing for a reception account, whose only door is the button. A stay's SAS opens over the home instead of jumping to the Planning. The bath tile is as compact as a stay tile (one line from `md`), without the « Arrivé / Parti » badge nor « Hors séjour ». The `ctx.dayEvents` events of a plugin may carry the state of their SAS button (`sas`), and plugins get a shared `SasLaunchButton`. SDK 2.68.0, hourly-resources 1.32.0.
- CI: the test files a pull request adds are replayed twice more (burn-in, blocking); every workflow takes Node from `.nvmrc` (pinned to 24.23.0) with a daily canary on the latest 24.x; Dependabot batches the guest app, studio and control-plane apps monthly; `npm run prepush` runs the CI gates, the release lockfile check, the meta tests and the touched E2E specs before a push.
- CI: eight flaky tests fixed at the root (proof-of-work wrong nonces are searched instead of guessed, waits on effects, the fiche drops its quote on unmount, five E2E waits on the server's answer), Playwright traces kept on failure, npm cached with one retry on `npm ci` and the browser install, the guest app's tests get the client suite's timeout and mock reset, and the nightly plugin-removal issue closes itself when a night is green.
- « Mon bain »: the ended screen has no tab bar and offers « Infos pratiques » (booklet) next to the gift and booking actions, like the lodgings' farewell.
- Laundry inline-quantities spec now states eight types (bathrobes included), bath mats and bathrobes shown only when tracked.
- The sas and domain-privatization plugins ask for SDK 2.70.0, the core they rest on (history line of the home actions, composed-stay hooks): an older core no longer loads them.

### Fixed
- **A converted privatization or multi-property stay lives as a reservation** (spec `composed-stay-guest-lifecycle.md`, 2026-12-09). Guest app: a breakfast ordered for the whole party is one line (stay-wide, else the lead property's) and is no longer refused by one property's persons; every line the app sells is scoped like the fiche's (stay-wide article or lead property) so it is priced by the same rules; the free units shown follow the composed stay; the app header, the staff's order notifications and the delivery promise say « Le domaine » / « La Granja et Estiva ».
- **Caution of a composed stay**: the e-mails announce the sum of its properties' cautions (not the lead's), and marking it received (home « Reçue », arrival SAS) stores that sum.
- **E-mail option lists**: « Option(s) réservée(s) » names each article once (no more « Ménage, Ménage ») and never lists the privatization fee, in French and English; a multi stay reads « à La Granja et Estiva ».
- **Composed stay, money in the guest app**: a breakfast or a per-person article ordered for the whole party is billed for the party (not the lead's capacity), a morning is never billed on two lines, and a stay-wide article shows and quotes the price it is billed at (the stay-wide one). SDK 2.67.0.
- **A departure shows on the home once its arrival is recorded**: a stay's departure appears when « Arrivé » is ticked (by the SAS or by hand) — a stay never ticked no longer shows a departure tile (it still shows on the Planning) — and a nordic bath booked outside a stay gives its « Départ » tile once its arrival SAS is done, instead of two tiles all afternoon.
- Re-sending a session confirmation (« Mon bain », site order or gift voucher) says the live date, hours and party of the booking, and keeps the same calendar event; the team's « Envoyer la confirmation » goes through the booking's own order or voucher use (no second calendar event), its history row can be re-sent, and a voucher confirmation sent from the fiche is labelled « Confirmation Mon bain ».
- « Envoyer la confirmation » on a booking paid with a gift voucher while gift-vouchers is off no longer answers a 500: it sends the session's own confirmation. A refusal of the booking's owner answers 409 with its message, and a switched-off template is named generically (« Le modèle de l’e-mail est désactivé. »).
- A crafted request can no longer store a stay discount from a boolean or an array: the value, mode and label of the stay discount must be a number or text, otherwise the save is refused.
- A stay discount no longer shares into a line forced to the arrival complement: the base excludes it, so a large discount can no longer over-ask the guest or drop the tourist tax from the schedule.
- A discounted stay's stored discount, its shares and « Hébergement » now follow every line gesture (Offert, remove, line discount, sale from the fiche); before, the sale detail and the stored summary showed stale figures.
- A line gesture refused by an amount stay discount now tells the operator to lower the discount first, instead of showing the discount field's sentence.
- A platform date change is no longer applied automatically when the stay's cots or stock lines are gone on the new nights, or when a bath session or option occurrence would fall outside them: it waits for the operator as a pending change.
- On a stay that still uses the old accommodation percentage, the two discount fields no longer carry the same label: the old one reads « Réduction hébergement (%) ».
- « Tout le domaine » no longer counts a gift voucher spent on a stay twice in « Déjà payé »: the share is taken back from the amounts received as well as from the revenue.
- A discounted live stay's refund register offers, line by line, what each line collected (the lodging and extras are read net of the stay discount's shares).
- A stay discount now lowers the percentage-mode tourist-tax base by its accommodation share, as the old « Réduction (%) » did; the cancellation insurance, a covered line, nets to its rate × the discounted accommodation through its own share (base unlowered).
- The « Taxe de séjour à déclarer » card no longer repeats the month and the amount when it lists a single line.
- « Mon bain »: « Prolonger d'une heure » no longer fails when the bath's shop module is off (the quote carries the ways to pay and the end hour), the session's orders list newest first, the cart says « pendant votre séance » instead of the stay's words, and a card order paid after its delivery time moves to the next time with the usual notice.
- **Guest app** — the service worker now revalidates the same-name `/fonts`, `/img` and `/icons` files in the background (a changed hero photo or icon reaches a device that cached it), and the Studio loads its phone frame as `preview.html?build=<id>` so a cached frame of another build is never reused (specs/guest-app/guest-app.md rules 21, 116).
- Guest app: a card-pending arrival hour no longer appears a second time in « Commandes en cours » (the arrival card already shows it).
- Guest app: an early-arrival hour paid by card after the fiche already holds that hour is now flagged « à rembourser » and the staff is notified, instead of staying « Payée ».
- Hourly resources: the settings refuse a minimum that is not a multiple of the step, the fiche's « Ajouter une séance » proposes the server's first-session length (`firstSessionMinutes`), and a session sold on a stay that the planning would never offer is refused « Séance hors des créneaux de la ressource. » (`SESSION_OUT_OF_HOURS`) instead of « Ce créneau n’est plus disponible. ».
- A bath session of a stay that does not sit on the whole-hour grid (a start chained after or before a reset, a half-hour opening, a session stored under other hours or step) is no longer silently dropped by a save while its hours stay billed: the stay is priced and stored with it. A new session the planning would not offer is refused (`SESSION_OUT_OF_HOURS`) instead of lost.
- Two clients with the same name are two rows in the client pickers (no duplicate-key error), and a client with no e-mail is listed without a trailing dash.
- The SDK history records three core names it missed (`stayWindow#windowOfSession`, `arrivalTimeChange#composedStayName` and `#stayWidePrices`), and `check-plugin-versions` now fails when a core module or name gained since the last tag has no history line.
- Gift vouchers: an expired, never-used voucher now says « expiré » (not « déjà servi ») under the disabled « Annuler le bon », and the company phone on card backs (PDF and site) is printed as « 06 15 73 93 37 ».
- A whole-party breakfast order on a composed stay never lowers or re-prices a line that holds mornings (a line held at arrival no longer answers « STAY_NOT_WRITABLE »): the order bills only the extra people, and orders for the same number of people share one line.
- A whole-party breakfast ordered in the guest app on a composed stay no longer re-bills the mornings the line already holds: they keep the persons they were sold for, the order's mornings are a line of their own.
- A guest-app breakfast order on a composed stay no longer double-bills a morning held by a count-less line on another property: such a line serves the people placed on its own property.
- A whole-party breakfast order on a composed stay bills only the people a morning is missing (asked minus the sum served over every line holding it): re-ordering a morning bills nothing more and lowers nothing, and a line that follows the party on a privatization serves the whole party.
- On a composed fiche a date change writes, and the label states, the stay's default times from the quote (latest check-in / earliest check-out), not the lead property's.
- A devis on several properties (privatization or multi) is refused on nights any property of the stay has closed or holds, on creation and update; the conversion names a closure as a closure.
- A « Remise % » on a multi-property or privatization stay no longer takes anything off the extra-guest surcharge (on screen, in the stored price and on the devis PDF): the stay costs what its properties' own fiches cost.
- Guest app: the WhatsApp link of a contact uses the international number (a French `06 …` or `00…` number no longer opens an invalid wa.me link); « Mon bain » words its free orders, closed shop and empty cart without stay wording; the farewell action reads « Infos pratiques » on both apps; a late-paid order states its delivery move once.
- On a composed stay, a « % du séjour » line (cancellation insurance) sold on a property is a percentage of that property's own accommodation, and an app breakfast order for fewer persons than the line it would join bills its new mornings for the persons asked.
- A composed stay's percentage tourist tax now honours the stay discount, like each property's own fiche (nights' part only, surcharge never discounted): the stored tax, the devis PDF rows and the declaration split follow, and `POST /api/privatizations/quote` prices the stay discount (domain-privatization 1.6.4).
- « Offert », removing a line or a line discount on a stay with an amount discount and a percentage tourist tax now moves the stored tax with the money it moves, so nothing is declared that was not collected.
- The home's « Taxe de séjour à déclarer » reminder reads only our rows still to declare: no platform stay is priced and no declared stay replayed, so it no longer slows down with the history.
- A WhatsApp number typed « +33 (0)6 … » gives a working wa.me link and the same migration key as « 06 … »; a missing app address is named once in Studio › Application (no warning badge under each QR poster); the platform colour picker no longer logs a React prop warning.
- The home « En attente » actions on the arrival complement (card, cash, end of stay) and a retired complement link paid anyway now publish `reservation.updated`, so an open « Régler ma note » link is withdrawn instead of staying payable.
- Nightly plugin-removal matrix green again: the CI lockfile check ignores lockfiles of the removed plugin, the accounting-export fixture tests skip without it, and the removal guard now judges `optionalPlugin` use per test.
- Composed stays: a blocked property keeps its share of the stay discount's tax base and of a negotiated price (tourist tax no longer drops to 0, property insurance line no longer bills the whole price), and per-property tax rows stay lowered once the tax is frozen.
- Pick a bank transaction for an invoice with Qonto's UUID (or the bank reference): the attachment is kept under the credit's own id, so reconciling it later no longer joins the same invoice twice.
- The arrival field puts back the departure the fiche had when the edit began when an earlier final value follows a later intermediate one (Safari segment picks, arrow keys).
- Typing the arrival date no longer carries the stay by a length measured from a half-typed date: the nights are read once when the arrival field starts being edited.
- The SAS « Bain nordique » page is read-only (no « Changer » / « Planifier ») when the guest app is not active.
- A stored summary's line coverage totals are net of the stay discount shares: a fully paid discounted stay reads every line paid, on the stored summary and the live quote.
- A sale on a stay withdraws its open « Régler ma note » link so a stale amount can never be paid; a link whose withdrawal answers « expired » is closed like a cancelled one.
- The home's « En attente » actions (caution received or waived, complement by card or cash, deferred to the end of the stay) and the guest's paid note link now leave their line in the reservation history.
- A sale or complement written by the arrival or departure SAS commit withdraws the stale open note link and publishes reservation.updated.
- The gift-voucher card's amount field on the fiche opens the decimal keypad again and no longer raises React's inputProps warning (MUI 9 slotProps).
- Site: the free-amount gift voucher form no longer shows « Indiquer un montant. » before the visitor types, and its Safari tap tracking works again (the funnel handler no longer shadows the `touched` flag); the contact form says « Entre 1 et 99 personnes. » for a group above 99 and the name refusal names the dots (connector 1.34.1).
- The Studio's Application screen shows the app address read-only with a link to Paramètres › Intégrations, where it is typed; the missing-address messages name Paramètres › Intégrations.
- « Mon bain »: a space whose resource is no longer sold outside a stay stops working (links, sessions, demo) like it already disappeared from the Studio.
- The Infos screens of a lodging and of the bath print « Contacts » once instead of twice.
- Studio: the Livret list no longer scrolls sideways on a phone; the bath's sample card prints the app's own labels (« 19 h–21 h », « Coming up »); a Studio tab left open across an update reloads once if a chunk is gone.
- A bath session paid on the site through a Qonto payment link now reads « Rapproché » on its fiche once the Qonto « Paiements en ligne » credit is reconciled (it stayed « À rapprocher » forever); « Défaire » puts it back to « À rapprocher ».

### Migration
- **Stay discount columns**: `reservations.stayDiscountMode`, `stayDiscountValue` and `stayDiscountLabel` (what the operator typed) and `stayDiscountAmount` and `stayDiscountShares` (the amount taken off, TTC, and its shares per family as JSON `{ accommodation, options, resources }`, written at every save from the quote). All nullable, added on startup; NULL = no discount. No backfill: every stored stay keeps its price.
- **Guest app contacts and directions move to Réglages › Établissement, copied once from the Studio.** Three `app_settings` columns (`guestContactsJson`, `arrivalName`, `arrivalGooglePlaceId`, all with defaults) and the guest-app migration `establishment_shared_facts_v1`: the lodgings' then the baths' contacts (duplicates collapsed, first 20 kept) and the Studio's arrival name and place id fill the empty Réglages fields only; when the Studio's arrival point and the GPS position differ, the arrival point wins and the former position is written to the update log. Nothing is deleted: the old keys stay, unread, until a later release removes them.
- `reconciliation_v9` (online-payment): for each existing reconciliation line of a Qonto link sale payment, adds the missing `bank_reconciliation_sale_payments` row. Additive and idempotent; no existing row is changed.

## [4.23.0] - 2026-12-09

### Summary
- L'accueil regroupe départs, arrivées et séances de bain des 7 jours dans une seule liste « Événements à venir », dans l'ordre de l'heure.
- Privatisations et fiches multi-logements sont chiffrées comme des locations simples : chaque logement facture les personnes qui y sont placées.
- Une fiche composée déjà enregistrée peut changer de prix au prochain enregistrement, puisque son logement n'est plus facturé à sa capacité maximale.
- Le surcoût voyageurs d'une fiche composée s'affiche et s'offre logement par logement, sur la fiche comme dans le devis PDF.
- Un enregistrement refusé pour les lits propose « Forcer l'enregistrement », et factures et relevés Mollie se joignent enfin à la bonne transaction Qonto.
- Le Studio est refait sur un seul moteur : les contacts du bain se saisissent dans Infos, et l'aperçu téléphone ne reste plus vide après une mise à jour.

### Added
- The home lists the day in one « Événements à venir » section instead of « Départs » and « Arrivées »: a tile per event in chronological order, with a header band (kind, place, hour), the stays' departures and arrivals of the day and the nordic bath of the next 7 days (an « Arrivée » and a « Départ » tile per booking outside a stay, a « Séance » tile per session placed on a stay). Done events are greyed at the end of their day. `GET /api/planning/today` now returns `events` in place of `arrivals` / `departures`; SDK 2.65.0 adds `ctx.dayEvents`, and the hourly-resources plugin is 1.30.0.

### Changed
- **Per-property « Surcoût voyageurs » on composed stays** (spec `composed-stay-solo-parity.md` rules 5bis-5quater). The surcharge reads like a one-property devis, one row per property (« 1 pers. au-delà de 10 incluses × 25,00 €/nuit × 2 nuits »), on the fiche and in the devis PDF (French and English), and can be offered property by property (`privatization_properties.extraGuestSurchargeOffered`).
- Studio, server side of the subject interface: anything that should appear in the Studio — a lodging, a nordic bath, the establishment's shared settings — declares itself through `ctx.studioSubject(declaration)` (SDK 2.66.0), and GuestFlow decides what the Studio shows. New generic routes under `/api/guest-app/studio/subjects` return every screen with its sections, typed fields, labels, helper texts, limits and values, save a draft all-or-nothing with each refusal named by the path of its field, answer the phone preview's model for a draft (home, page, shop, smart home), and route the composite fields' operations (booklet, shop, places, photos, demo link, QR posters) to the existing controllers. The lodging is declared by the core, the bath by `hourly-resources`, the establishment by `guest-app`. The former Studio routes keep working and write to the same store: the guest payload pins and GuestFlow's own client still use them as their write path.
- Studio, client side: the Studio is now one generic engine. It lists the subjects GuestFlow offers (`GET /studio/subjects`), draws every screen from its descriptor (one renderer per field type, an unknown type shown read-only with a notice), keeps the draft and the dirty guard, shows each refusal under its field, runs the declared actions with the server's confirmation, and draws the phone preview from the model GuestFlow answers (the card is `StayCard` or `SessionCard` by `card.kind`, no sample lives in the Studio; a preview frame of another build than the Studio reloads itself). The hand-written pages, `utils/previewViews.js` and the business knowledge of `constants/studio.js` are gone. Addresses are `/logement/:id/…`, `/bain/:id/…`, `/etablissement/…`; the former ones redirect.
- A bath's contacts, which the server accepted but no screen could enter, are now part of its Infos, and the home tiles of the preview are computed by the same functions as the guests' own, so a module without its prerequisite is no tile in the preview and is explained on the Modules screen. « Pratique » saves the estate position and the destination with the page bar; the screens of the establishment may carry a `savedMessage`, and a text constraint a `requiredMessage`.

### Fixed
- **Composed stays priced like single stays** (spec `composed-stay-solo-parity.md`, 2026-12-08). Each property of a privatization or a multi-property fiche is priced for the people placed there, extra-guest surcharge included (the privatization used to bill every property for its maximum capacity); a property « Bloqué seulement » costs its base price. The default times of a composed fiche are the latest check-in and the earliest check-out of its properties, and the early arrival / late departure is computed on every included property and summed, with the amount of each shown under the line.
- **Composed fiche no longer refused for its beds** — the fiche and the devis conversion no longer compare the sum of the properties' beds to the lead property's inventory.
- **A refused save always has a way out** — beds above the inventory are now a confirmation (« Forcer l'enregistrement » / « Annuler », `forceCapacity` lifts the beds guard on the server too); a refusal that cannot be lifted offers « Quitter sans enregistrer » when it comes from « Enregistrer et quitter ».
- **Composed early arrival / late departure** no longer doubles at each save (a fixed price was read back from the stored sum) and bills a single line per type; the devis PDF lists each property's amount instead of a « N h suppl. » suffix.
- **Tourist tax of a composed property** is the one of its own fiche (the extra-guest surcharge is no longer in its percentage base).
- **Devis converted with forced beds** — « Accepté » and « Confirmer en réservation » now offer « Forcer l'enregistrement » when the beds exceed the lead property's inventory.
- Invoices and Mollie statements are now joined to the right Qonto transaction: the upload goes to Qonto's transaction UUID instead of the readable `transaction_id`, which Qonto answered with HTTP 404. A credit Qonto does not list yet leaves the attachment pending (« Transaction introuvable chez Qonto : nouvel essai dans l’heure. »). The « Choisir la transaction » field accepts either identifier (online-payment 1.14.2).
- Studio: the bath's phone preview could stay empty for a day after an update — every `.html` page of the guest app and Studio builds (the preview page included) is now revalidated on every load.

### Migration
- `privatization_properties.extraGuestSurchargeOffered INTEGER NOT NULL DEFAULT 0` — added idempotently by the `domain-privatization` plugin; existing rows read 0 (the surcharge stays billed). A saved composed fiche is re-priced for the people placed at its next save (a privatization property used to be billed for its maximum capacity).
- Plugin migration `reconciliation_v8` adds the nullable column `bank_transactions.qontoId` (Qonto's transaction UUID). No row is changed; credits read before get their UUID the first time a file must be joined to them.
- Plugin migration `guest_app_subject_values_v12` creates `guest_app_subject_values (type, instanceId, valuesJson, updatedAt)` and copies into it, with `INSERT OR IGNORE`, the Studio values of every `guest_app_lodgings` row (switch, home photo, modules, wifi — the password stays encrypted — contacts) and every `guest_app_bath_spaces` row (switch, home photo, modules, contacts, both end-screen addresses). Nothing is lost or changed: the old columns and table are kept, no longer read, and are dropped in the next release. `lodgingCode` and `bookletSeededAt` stay in `guest_app_lodgings`.

## [4.22.0] - 2026-12-08

### Summary
- Les paiements par lien encaissés par Qonto (crédit « Paiements en ligne ») sont rapprochés tout seuls, attendus en une fois le lendemain.
- La facture d'une séance ou d'un bon payé en ligne est jointe à ce crédit « Paiements en ligne » dans Qonto.
- « Voir la facture » affiche enfin le PDF, et « Ouvrir dans Qonto » ouvre directement la facture.
- L'accueil « Mon bain » reprend celui des logements, avec la carte « Venir au domaine » sous « Ma séance ».
- Le Studio règle les espaces « Mon bain » comme les logements (Modules, Infos du bain, Livret) ; « Réglages › Mon bain » disparaît.

### Changed
- The « Mon bain » home gets the « Venir au domaine » card under « Ma séance » (J-2 until 2 h after the arrival SAS, or the session end), replacing the itinerary button inside « Ma séance ».
- The « Mon bain » home is now the lodgings' home itself (same hero, card slot, two-column grid on wide screens, « Commandes en cours », booklet strip when « Infos pratiques » is on, same farewell screen), so it no longer sits squeezed to the left on a desktop browser.
- The Studio now edits the « Mon bain » spaces like lodgings: they join the first list (titled « Lieux ») after the lodgings, with Modules, Infos du bain and Livret screens and a phone preview; « Réglages › Mon bain » is removed.

### Fixed
- **Plugin `online-payment`** — **Payment links paid on or after 2026-10-27 are acquired by Qonto, not Mollie** (spec `qonto-online-payouts.md`). They get no Mollie split and one receipt, the whole amount, expected the next day; the « Paiements en ligne » credit is recognised, proposed against the links it carries (« sûr » when one matches to the cent, then confirmed automatically) and the invoice of a sale paid online is joined to it. While it waits for its credit, the invoice line is an info line, no longer a warning.
- **Plugin `hourly-resources`** — **« Ouvrir dans Qonto » opens the invoice itself** (`/organizations/<slug>/receivable-invoices/<id>`), the organization slug being read once from Qonto; an unreachable Qonto answers 502 « Qonto n’a pas pu être ouvert. Réessayez dans un instant. » instead of a guessed address.
- **Plugin `gift-vouchers`** — **« Ouvrir dans Qonto » opens the invoice itself**, like the bath sessions' one.
- **« Voir la facture » shows the PDF in production**: the production CSP now declares `frame-src 'self' blob:` (it had none, so the browser drew an empty frame); no remote origin may be framed.

### Migration
- **Migration `reconciliation_v7` (plugin online-payment)**: deletes the `mollie_payment_splits` rows of payment links acquired by Qonto (paid on or after 2026-10-27) that carry no Mollie payment and that no bank line rests on (two on production: links 28 and 30). A split with a Mollie payment or a bank line is kept and logged. Idempotent; the split is derived data, nothing else is lost.

## [4.21.1] - 2026-12-08

### Summary
- Historique des mails : « Voir l'email » affiche de nouveau le logo dès la première ouverture après une mise à jour ou un redémarrage.

### Fixed
- Email history: « Voir l'email » shows the company logo again on the first view after a restart (it appeared without it until another e-mail or preview had read the logo).

## [4.21.0] - 2026-12-08

### Summary
- « Mon bain » : un client qui réserve le bain seul reçoit un lien vers une appli légère (séance, portail, livret, boutique, prolongation).
- Studio › « Mon bain » règle cette appli pour chaque bain ; la fiche « Passage » donne le lien, son QR et le renvoi de la confirmation.
- Le bain se réserve aussi juste après la remise en état d'une autre séance, ou juste avant la suivante, sur tous les canaux.
- Le mode démo montre le chauffage des chambres et « Mon bain », sans rien envoyer à Sowel ni rien enregistrer.
- Historique des mails : « Voir l'email » affiche le mail tel que le client l'a reçu, avec le logo et la mise en forme.
- Migration : trois tables de l'appli séjour et du portail sont reconstruites à l'installation, toutes les lignes conservées.

### Added
- **« Mon bain » — a light guest app for a bath booked outside a stay** (`specs/guest-app/guest-app-bath-session-access.md`). A guest who books the nordic bath alone (website, gift voucher, or by the team) opens `/b/<token>` from their confirmation e-mail: « Ma séance » (state read from the booking, countdown, itinerary), the gate during the stay's window on the session's own hours (3 h before, 2 h after), the practical-information booklet of the bath, the shop — items are ordered from the link's receipt and delivered only during the session, on the 30-minute grid, refused by the server otherwise (`DELIVERY_OUTSIDE_SESSION`) — paid by card or « Régler sur place » into the booking's « En fin de séance » bucket, « Prolonger d'une heure » when the next hour is free (until 15 minutes before the end), and a thank-you screen with two actions once the window has closed. Studio › « Mon bain » configures each hourly resource (switch, modules, photo, booklet pages, addresses); the fiche « Passage » gains a « Lien Mon bain » icon (QR, regenerate, « Envoyer la confirmation »). The two session confirmations (website, gift voucher) carry the link through `{{sessionAppUrl}}` / `{{#if hasSessionApp}}`. The gate keys list `session-<bookingId>` keys (no `stay` block). SDK 2.63.0 adds `ctx.outsideSessionApp`.
- **Demo mode shows the heating and « Mon bain »** (`specs/guest-app/guest-app-demo-mode.md` rules 21-32). In a demo stay the rooms with a heating are pilotable like the lights: the state is the demo's own (on at 20 °C), the readings are the house's, orders are judged like real ones (same refusals, same 12-per-10-minutes budget) and simulated — nothing reaches Sowel. The demo sheet also lists the « Mon bain » spaces under « Bain hors séjour », with a fictitious two-hour session the server places around the current instant: orders, « Prolonger d'une heure » (priced on the real planning and closing hour) and the gate keypad are simulated, nothing is written to a booking, a payment link or the staff. `resourceBookingOffer.extendQuote` accepts a fictitious `session` (SDK 2.64.0). guest-app 1.19.0, hourly-resources 1.28.0.

### Changed
- Email history: « Voir l'email » now shows the e-mail as the guest read it (logo, colours, recap laid out), rebuilt from the stored text by the send's own HTML derivation; a « Texte brut » switch shows the stored text (`GET /api/emails/history/:id/html`).
- Guest app, heated bedroom: the temperature curve gets a vertical axis (at most 4 round degree marks, no grid line) and its dashed setpoint line is named (« Consigne 20° »); touching or sliding a finger over the header reads the nearest hourly point (hour, value, how long ago) in the large figure, and the state line under « Chauffage » now says the state only. `TemperatureCurve` becomes the generic `CurveChart`.
- Hourly resources: a session can now start right after another use's reset (16:15 after a use ending 16:00 with a 15-min reset) or end one reset before the next use, on every channel (site, gift voucher use, « Mon bain », guest app shop), priced like the stored booking; the operator's picker gains the « before » start.

### Fixed
- Fiche: an arrival date picked after the departure date is no longer refused; the departure follows and keeps the same number of nights (a stay from 1 to 3 September moved to 1 October → departure on 3 October).
- Dashboard calendar on a phone: the row of a stay that is over fades again, like a past bath session (only its platform chip was tinted).

### Migration
- **guest-app**: `guest_orders` (`reservationId` becomes nullable, `+ resourceBookingId`) and `guest_sessions` (`propertyId` nullable, `+ resourceBookingId`, three new modes) are rebuilt in one transaction with every row copied and the row count checked; two new tables (`guest_session_links`, `guest_app_bath_spaces`). **gate-access**: `gate_key_results.reservationId` becomes a TEXT key (every row kept) so `session-<id>` keys can be stored. The two stored session-confirmation templates are rewritten to carry the « Mon bain » link only where they still equal the previous default, and the website one prints « Réglé en ligne » only when something was paid online (same rule: byte-identical stored text only). The id counters of both rebuilt tables are kept even when a table is empty. Test on a copy of the production database before releasing.
- **guest-app**: `guest_sessions.demoResourceId INTEGER NULL` (plain `ADD COLUMN`, idempotent) — the « Mon bain » space a demo session shows; every existing row reads NULL (a lodging demo, or a real session). No data is rewritten.

## [4.20.0] - 2026-12-07

### Summary
- Suivi financier : la caisse interne apparaît à côté du CA, et le bain nordique et les bons cadeaux ont leurs cartes, réunies dans « Tout le domaine ».
- Les bains payés en ligne et tous les bons cadeaux vendus reçoivent leur facture Qonto, jointe ensuite au virement qui les a payés.
- Le week-end du bain se règle sur sa fiche ; à l'installation rien ne change, ni les prix ni les séances déjà réservées.
- Les mails de confirmation de séance sont plus chaleureux et ajoutent la séance à l'agenda du client ; position GPS à saisir dans Réglages.
- Accueil : un rappel liste les mois dont la taxe de séjour reste à déclarer, avec le montant par logement.
- « Réservations à venir » se lit en une réponse, une courbe et une ligne par mois ; un nouveau devis s'ouvre sur l'arrivée du jour.

### Added
- **Suivi financier — caisse interne** (`specs/accounting/finance-internal-cash-and-plugin-activity.md`): the caisse interne is shown beside the turnover, never inside it. A line « + 1 860 € en caisse interne, hors compta » under the CA TTC (hidden at 0 €), a « Caisse interne » tile with its N-1 and a table of every movement (acompte, solde, compléments, notes, cash part of a split payment, net tip of a cash group, refunds paid from the caisse as negative lines), and a hatched honey segment stacked on top of each month's bar in « Revenu par mois ». Attributed like the CA (the stay's attribution date), same window, logement filter and N-1. No change to how the caisse is managed, to the accounting export or to any existing figure.
- **Suivi financier — the plugins' activity** (plugin SDK 2.60.0, `ctx.financeActivity`): a plugin adds cards beside the logements; the first one is renamed « Tout le domaine » and adds their revenue, « Déjà payé », « À encaisser » and caisse to the stays' (the night figures stay the logements'). A card selected is a scope of its own: its CA, its caisse, its measure, its tables; the cards that only mean something for the logements are hidden. `hourly-resources` 1.24.0 contributes the nordic bath (sessions outside a stay, hours and occupancy of the open hours, € per hour) and `gift-vouchers` 1.18.0 the vouchers sold.
- **Plugin SDK 2.60.0**: `ctx.financeActivity(({ from, to, today }) => [card])`, `standaloneSale.refundsOf(saleId)`.
- **Invoices of the sales paid online** (spec `accounting/online-sale-invoices.md`, 2026-12-07). A bath session paid through a payment link is invoiced in Qonto right after its booking commits (marked paid, retried hourly, the voucher part left to the voucher's own invoice); every gift voucher sold — on the site and at the desk — gets its invoice (one line per VAT rate, the buyer's name), its number in the accounting export; « Caisse interne » on a cash desk sale keeps a voucher out of the books. The invoice PDF is joined to each bank credit that carries the payment (the 80 % Mollie credit, then the 20 % reserve release 90 days later) through the new `core.payments.creditsOf` seam; « Voir la facture », « Ouvrir dans Qonto » and « Envoyer par mail » (new manual `outside_invoice` template, FR + EN) sit under every invoice. SDK 2.61.0.
- **Plugin `hourly-resources`** — A session paid online is invoiced at payment, its invoice joined to the provider's credits, with « Voir la facture » / « Ouvrir dans Qonto » / « Envoyer par mail ».
- **Plugin `gift-vouchers`** — Each voucher sold gets its Qonto invoice; « Caisse interne » on a cash desk sale; the « Facture » row of the voucher detail.
- **Plugin `online-payment`** — The invoice of a sale paid online is joined to each Mollie credit that carries it (`sale_invoice_attachments`).
- Calendar invitation: each session confirmation carries an iCalendar `METHOD:REQUEST` (`text/calendar` part plus the `.ics` attachment, e.g. `bain-nordique-2026-12-12.ics`) — hours at the house's clock (Europe/Paris), location = the address set in Réglages → Maison, a reminder the day before at 18 h, a stable UID so « Renvoyer » updates the event instead of duplicating it, no reply asked of the visitor (`RSVP=FALSE`). `ctx.mail.sendTemplate({ …, invitation })` (SDK 2.62.0) builds it in the core (`utils/sessionInvitation.js`) from the facts the mail was rendered with (`specs/emails/session-confirmation-warm-and-calendar.md` rules 8-12).
- Réglages → Maison: a « Position GPS » field under « Adresse » (« latitude, longitude » or a Google Maps link, stored as `lat, lng` in `app_settings.companyPosition`). With it the invitation also carries the pin and the Apple Calendar « time to leave » alert, and the mail's directions link goes to the exact position (rules 11, 13).
- Home: « Taxe de séjour à déclarer » lists, per month and logement, the finished months (six back) with tourist tax of ours still to declare and its amount; each line opens the report on that month and logement, and the card is pinned in red from the 16th of the next month (`specs/tourist-tax/tourist-tax-declaration-due-alert.md`).

### Changed
- The « Réservations à venir, à date » card of the Suivi financier now answers first: « En avance / En retard sur l'an dernier à la même date », one cumulative curve by booking date (this year against last year's same calendar, with last year's final), and one bullet row per month instead of the grouped bars — no more sideways scrolling on a phone. The default horizon is the stay year (« Année 2027 » from 1 October, kept in the URL as `pace=`) with a switch to the rolling 12 months, and the default measure is nights. Tapping a month swaps the answer and the curve to that month. Until a year of booking dates exists (10 April 2027) last year's line is not drawn, only its final (`specs/pricing/booking-pace-readability.md`).
- Composed stays: the automatic placement never leaves children or babies in a property without adults — such a property gets two adults (one when the party is short); a hand split with minors alone shows « Enfants sans adulte » without blocking the save (`specs/reservations/composed-stay-party-per-property.md` rules 18-19; domain-privatization 1.5.0).
- **Plugin `hourly-resources`** — **The weekend of an hourly resource is a setting** (spec `hourly-weekend-window.md`, 2026-12-07). The outside customer's weekend is a window of the week set on the resource — start day and time, end day and time (`24:00` allowed), and a « Jours fériés et leur veille » switch — under « Prix pour les extérieurs ». The evening switch stays the evening switch: the band (day / evening) and the period (week / weekend) are two independent axes. A booking, an unpaid order and a sold voucher keep the window they were sold with until the session is moved. Every sentence that tells the customer what « semaine » and « week-end » mean (editor line, voucher hints in French and English) is written by the server from the window. A new `POST /api/resources/weekend-window` answers the sentence and the refusal as the editor is typed in.
- **Plugin `gift-vouchers`** — The period hints of a campaign (« Semaine : du lundi au vendredi … », « Week-end : … ») are written from the weekend window of the bath instead of being fixed in code; a voucher freezes the window it was sold with (`contents.resource.weekendWindow`) and is judged with it when used.
- A new devis opens on today's arrival, its departure set to the minimum stay, so a privatization or a multi-property fiche shows its sleeping plan and price at once (`specs/reservations/multi-property-stays.md` rule 34).
- Session confirmations: the two e-mails a bath visitor gets once a session is booked — « Confirmation de séance » (paid on the site) and « Confirmation Mon bain » (gift voucher) — read like the stay's: first name, a welcoming sentence, a short recap with no price per line, « Votre arrivée » (address, directions, ten minutes early), « Dans votre sac » adapted to what is provided (bathrobes of the resource's per-person equipment, towels told by the catalogue — an option counted as bathroom linen with a per-person towel count — never by a word), the terms-and-conditions link, « Une question ? » and the signature; subject « Votre bain nordique du samedi 12 décembre », French and English. New facts for the templates: `resourceNameLower`, `sessionDayLabel`, `sessionDateLong`, `sessionStartLabel`, `sessionEndLabel`, `sessionProvided`, `sessionPaid`, `routeUrl`, `cgvUrl`, `bringsTowel`, `providedBoth`, `providedRobesOnly`, `providedTowelsOnly`, `clientFirstName`; the former ones stay supplied (`specs/emails/session-confirmation-warm-and-calendar.md` rules 1-6; hourly-resources 1.26.0, gift-vouchers 1.20.0, SDK 2.62.0).

### Fixed
- **A bath invoice of an online payment was joined to the wrong bank transaction** (spec `accounting/online-sale-invoices.md` rule 12). The attachment looked for the day's on-site card batch (`Paiements-En-Personne-…`) whatever the payment, so an invoice of money paid through a payment link landed on the desk terminal's batch, or turned « failed » after 7 days. Where the money arrived now decides: a payment link → the payment provider's credits, a card at the desk → the day's batch, cash/cheque/transfer → nothing. Invoices already misattached are not detached (Qonto's API cannot): the PR lists them.

### Migration
- **Plugin `hourly-resources`** — **Migration `hourly_weekend_window_v20`** — `resources.hourlyWeekendWindow`, `resource_bookings.weekendWindow` and `resource_session_orders.weekendWindow` (JSON). Each hourly resource gets the window that reproduces today's weekend (Friday from its evening switch to the end of Sunday, holidays on; a resource with no evening switch: Saturday and Sunday), and every existing booking and unpaid order takes that same window: **no price changes on update**. Moving the bath's weekend to Friday 17:00 is a setting changed after the installation.
- **Plugin `gift-vouchers`** — **Migration `gift_vouchers_weekend_window_v8`** — every sold bath voucher and every order in progress gets the same window in `contents.resource.weekendWindow`, so a week voucher sold before the change keeps its week.
- **Migration — online-sale-invoices**: new columns `invoiceAutoState` / `invoiceAutoError` on `resource_bookings`; `internalCash`, `qontoInvoiceId`, `invoiceNumber`, `invoiceIssuedAt`, `invoiceState`, `invoiceError`, `invoiceCancelledAt`, `invoiceBilling` on `gift_vouchers`; new table `sale_invoice_attachments` (online-payment). All idempotent, existing rows get null / 0, nothing is backfilled and no data is rewritten: only sales paid after the update are invoiced.
- `app_settings.companyPosition TEXT NOT NULL DEFAULT ''` added (empty for every existing install). One-shot `session_confirmation_warm_text_v1`: the stored templates `session_booking_confirmation` and `voucher_use_confirmation` (subject and body, French and English) move to the new warm text only where all four fields are still, byte for byte, the previous defaults; a template the operator reworded is left as is (the calendar invitation still leaves with it) (`specs/emails/session-confirmation-warm-and-calendar.md` rule 7).

## [4.19.0] - 2026-12-07

### Summary
- Privatisation et séjour multi-logements : le groupe se place à la main par logement (adultes, enfants, bébés) ; « Reste à placer » doit être à 0.
- Les lits bébé se choisissent librement dès qu'il y a un bébé ou un enfant, plafonnés par les lits libres aux dates (fiche et site).
- Le ménage d'un séjour composé est facturé une fois par logement, à son prix ; un ancien « Ménage » archivé ne s'ajoute plus.
- Le calendrier éclaircit un séjour dès son SAS de départ fait, sinon deux jours après le départ.
- Le site mesure le parcours des bons cadeaux et les abandons de réservation, sans donnée personnelle (connecteur WordPress 1.34.0).

### Added
- **Composed stays — the party placed per property, by hand** (spec `composed-stay-party-per-property.md`, 2026-12-07). On a privatization or a « Plusieurs logements » fiche, each occupied or included property tile carries « Adultes / Enfants / Bébés » counters bounded by the property's beds; the first change puts the whole placement by hand and the server then moves nobody. « Reste à placer » at the top of « Plan de couchage » (server text and tone) says who is not placed yet; the save stays refused until it is 0. A group rise goes to « Reste à placer », a drop is taken off the smallest properties first; « Répartir automatiquement » gives the placement back to the server. The tile's bed line now reads « Couchages possibles : … ».
- **Finer website measurement** (spec `site-analytics-finer-measurement.md`, 2026-12-06). The WordPress connector (from 1.33.0) reports the gift voucher funnel, the month and lead time of requested dates, and drop-outs, as Umami events with no personal data.

### Changed
- The number of baby beds is chosen freely, as soon as the group has a baby or a child, and is bounded only by the cots still free for the dates (reservation form, composed stays, website booking widget). The website quote now answers `babyBeds.available`; WordPress connector 1.34.0.

### Fixed
- Typing a bed number on a privatization or multi-property fiche no longer makes the page jump: the sleeping-plan preview waits for the party to be re-placed instead of flashing a refusal of the intermediate state, and the steppers of a composed fiche stay under the pointer while the page re-lays itself out (Safari has no scroll anchoring) (`specs/reservations/multi-property-stays.md` rule 33).
- Composed stays (several properties or a whole-domain privatization): each property's cleaning is its live « Ménage » at that property's own price — an archived « Ménage » still linked to a property no longer adds a second, billed line; in a privatization, what a property's rate includes (« Comprise ») stays offered, as in multi; a stored devis gets the mandatory cleaning of a property that lacks it (a stored reservation does not).
- Calendars tint a stay as over once its departure SAS is done, and otherwise two days after its departure day; the check-out time no longer matters.
- Open calendars check whether their loaded months changed when the app comes back into view (at most twice a day) and reload only the ones that did.

### Migration
- **`privatizations.placementByHand`** (plugin `domain-privatization`, migration `party_by_hand_v1`): `INTEGER NOT NULL DEFAULT 0`, 1 once the operator placed the party by hand. Existing fiches read 0 (the server places, as before); no data change.

## [4.18.1] - 2026-12-06

### Summary
- Appli séjour : le ménage ne se vend plus qu’une fois par séjour ; un séjour qui l’a déjà lit « Déjà prévu pour votre séjour ».
- Pour le proposer dans la Boutique, allumez « Vendu dans l’app » sur l’option Ménage : chaque logement garde son prix.

### Fixed
- **Guest app — the cleaning is sold once per stay.** The departure booklet sends a guest without the cleaning option to the Shop; once the option is sold in the app it shows each lodging's own price, and a stay that already has the cleaning (on the fiche or by an earlier order) sees « Déjà prévu pour votre séjour » and cannot order a second one. One order holds a single cleaning, and a card cleaning paid after the stay got one meanwhile is flagged « à rembourser » instead of reaching the fiche.

## [4.18.0] - 2026-12-05

### Summary
- Mon séjour › Domotique : une fois la maison préchauffée pour le séjour, les voyageurs règlent le chauffage de chaque chambre (17 à 22 °C, ou hors gel).
- Studio › Domotique : chaque pièce peut recevoir son « Chauffage », choisi parmi les thermostats que Sowel confie aux voyageurs.
- Fiche réservation, QR « Mon Séjour » : un bouton « Ouvrir » ouvre l’appli du séjour dans un nouvel onglet.
- Mon séjour : « Commandes en cours » n’apparaît que si une commande attend son paiement ou sa livraison.

### Added
- **Guests drive the bedroom heating** (spec `guest-app/guest-app-heating-control.md`, 2026-12-05). Once the house pre-heated for the stay, « Domotique » shows the entrusted rooms as tappable tiles; a room page draws the last 10 hours of its temperature behind the current reading, with a Chauffage switch (comfort / frost protection) and a setpoint from 17 to 22 °C by 0.5 °C. The server decides who is pilotable, the states and the curve; orders travel as a second command kind (`heating`) on the Sowel channel, limited to 12 per stay per 10 minutes, and the house checks them again. Studio pairs each room with a heating Sowel entrusts (`guestHeatable`). Plugins: `guest-app` 1.17.0, `gate-access` 1.7.0. It appears once Sowel runs `heater-cap` 1.5.0, `guest-home` 0.3.0 and the `guestflow` plugin 0.6.0.
- **Reservation page — « Ouvrir » in the « Mon Séjour » QR dialog.** Next to « Partager », it opens the stay's guest app
  in a new tab, as the guests see it. The arrival SAS step does not get it. « Régénérer le lien » keeps asking first, now
  pinned by a test on the fiche dialog too (specs/sas/arrival-sas-rework.md rule 19).

### Changed
- **Guest app — « Commandes en cours » only while something is pending.** The home's row now shows only an order
  waiting for its payment or for a delivery (a staff-prepared article not yet delivered, a breakfast still to come).
  A booked nordic bath no longer shows there: its card already sits just above. `GET /orders` gives each order an
  `inProgress` flag decided by the server (specs/guest-app/guest-app.md rule 38bis).

### Migration
- **`gate-access` 1.7.0** — migration `home_commands_kind_v1`, additive and idempotent: `home_commands.kind` (`light` by default, so existing commands stay lights) and `payloadJson`, `home_catalog.guestHeatable` (0 by default). Nothing is rewritten.

## [4.17.0] - 2026-12-05

### Summary
- Appli séjour, petit déjeuner : le lait rejoint café, thé et chocolat chaud, une boisson par personne comme au sas d'arrivée.
- Appli séjour, « Ma note » : le bain nordique offert n'apparaît plus dans les commandes du client.

### Changed
- Guest app breakfast: milk is one of the drinks (with coffee, tea and hot chocolate), one drink per person in all, as the arrival SAS counts it (spec `specs/sas/arrival-sas-rework.md` rule 26).

### Fixed
- Guest app « Ma note »: the offered nordic bath (an order paid by nobody) no longer shows under « Commandes » (spec `specs/sas/arrival-sas-rework.md` rule 14).

## [4.16.0] - 2026-12-04

### Summary
- Le SAS d'arrivée s'allège : plus de vente petit déjeuner ni restauration, et une page Bain nordique pour voir ou changer la séance au prix du calendrier.
- Caution et complément peuvent rester « En attente » : le client voit un rappel dans Mon séjour, et l'accueil liste ce qui reste à régler avec les actions.
- Dans Mon séjour, « Ma note » remplace « Mes commandes » et le client peut régler sa note par carte ; le paiement est notifié et rapproché.
- Le petit déjeuner commandé dans l'appli se compose comme au SAS (une boisson et une viennoiserie par personne) ; une commande peut être annulée.
- Le QR Mon séjour passe dans la barre de la fiche, l'appli se partage d'un geste, et le mail J-7 la présente en trois lignes.
- Les plugins se désinstallent depuis le menu ⋯, et les noms des bons cadeaux se traduisent.

### Added
- **Arrival SAS rework** (spec `specs/sas/arrival-sas-rework.md`, 2026-12-04). The caution and the arrival complement can be answered « En attente »: the guest app home then shows a notice (« Pensez à nous remettre votre caution », « Il vous reste un complément à régler de X € » with its detail and a card payment), and the GuestFlow home lists them under « En attente » with the actions that settle them without opening the fiche. « Ma note » replaces « Mes commandes » in the guest app and offers « Régler ma note » by card (the pending complement collected by card, the stay's sales settled as one card note, one `stay-payments` push, one expected bank receipt). The guest app header gets a share icon. The breakfast is ordered in two steps (how many, then the composition, one per person at most) and written like the SAS writes it. The Mon séjour QR moves to an icon of the fiche's page bar; the Mon séjour step loses its validity line and keypad fallback; the orders recap is always open and condensed; the operator can cancel any order (a card order without refund). The J-7 e-mail presents the app in three short lines.
- **Bain nordique page in the arrival SAS** (rules 22-25). The property arrival SAS has a « Bain nordique » page for stays that include the bath: the booked session in large type with « Changer », or « Bain nordique non planifié » with « Planifier » / « Plus tard ». The planning opens inside the page on the guest app's own slots, prices and move rules (a dearer evening slot adds its supplement to the arrival complement, a cheaper one never refunds what is collected; slot taken or price changed meanwhile is re-checked on write). The supplement notice names where the line really goes (arrival complement, or the end-of-stay note once the arrival's is collected); the write must carry the price it was shown (`acceptedTotal`); the operator's move withdraws the guest's waiting card payment on that session; a session that heats or has started moves after the server's warning (`SESSION_HEATING` / `SESSION_STARTED`, then `force: true`); a bath of several hours not planned yet is placed as one block judged whole. It replaces the old « Planifier » step. A bath session moved in the guest app was priced at nothing because the hourly plugin did not hand its evening pricing to the app: fixed.
- **Gift voucher titles in the translation catalogue** (spec `gift-voucher-titles-translated.md`, 2026-12-04). Plugins can declare their own translatable labels (SDK 2.58.0, `ctx.translationSource`); the campaign titles of the gift vouchers appear in the translations file (type « Bon cadeau · nom ») and the English offer and order status show the English title when translated. Plugin gift-vouchers 1.16.0.

### Changed
- **Arrival SAS** — the breakfast and catering sale pages leave the property arrival SAS (the guest orders them in Mon séjour); the caution answer « Reporter au départ » becomes « En attente »; the « Lien Mon séjour » card and the gate card leave the reservation fiche (the QR is one icon of the page bar, the gate lives in Mon séjour); the SAS breakfast hint reads « N viennoiseries ou céréales pour P personnes ». The guest app « Mes commandes » tab is « Ma note ». SDK 2.59.0.
- **Plugins — « Désinstaller… » is visible** (spec `plugins/plugins-phase-0-foundation.md` rule 33, 2026-12-04). The ⋯ menu now shows on every installed plugin card and holds « Désinstaller… »; both it and the unfolded card's button open one confirmation dialog (with the « Effacer aussi ses données » choice for erasable plugins) instead of the two-click arming, and a toast with a « Voir » action confirms the uninstall.

### Migration
- **Migration** — `reservations.breakfastComposedAt` (TEXT, NULL on existing rows: the SAS defaults keep applying), the guest app table `guest_note_payments` (the snapshot of a « Régler ma note » link), and a one-shot rewrite of the stored J-7 reminder paragraph when it still carries the seeded long stay-app text (`j7_stay_app_line_v1`; an operator's own wording is never touched). `guest_orders.cancelReason` accepts `operator`.

## [4.15.0] - 2026-12-04

### Summary
- Tableau de bord : les arrivées du jour s'affichent de nouveau sur l'accueil.
- Appli séjour : le client voit sa séance de bain dans le calendrier et peut la déplacer.
- Appli séjour : Portail et Domotique apparaissent verrouillés avant leur ouverture, puis marqués « Nouveau » le jour même.
- Appli séjour : la Domotique s'ouvre à 12 h le jour d'arrivée, ou dès la clôture du séjour qui part.
- Appli séjour : flèche de retour sur chaque écran, Portail et Domotique dans la barre d'onglets, remerciement après le séjour.
- Site : les bons cadeaux du bain nordique s'affichent avant le bon séjour (connecteur WordPress 1.32.0).

### Added
- **Guest app — what the guest has and what is coming** (spec `guest-app-feedback-4-14.md`, 2026-12-04). The guest's own bath session appears in the calendar (« Votre séance », day « Réservé », « Déplacer »), which opens on today; Portail and Domotique are shown locked before they open, with the opening time in a toast, and carry « Nouveau » on the day they open; every screen has a back arrow that returns to the previous screen; the tab bar offers Portail and Domotique; after the stay the home thanks the guest above a still copy of the home. Plugin guest-app 1.14.0, gate-access 1.5.1.

### Changed
- **Guest app wording and photos** (spec `guest-app-feedback-4-14.md`). « À quelle heure pensez-vous arriver ? » replaces « À quelle heure arrivez-vous ? »; the « À faire pendant votre séjour » card shows the Soliomap activity's first photo; Domotique opens at 12:00 on the arrival day, or when the lodging's departing stay closes.
- **Gift vouchers on the site**: the nordic bath vouchers are listed before the stay voucher, both in the offer list and in the « Votre cadeau » switcher (WordPress connector 1.32.0).

### Fixed
- Dashboard: today's stay arrivals show again on the home. Since 4.13.0 every reservation row was mistaken for an outside bath session and left out of « Arrivées du jour » (departures were not affected).
- **Guest app Pratique map** (spec `guest-app-feedback-4-14.md`). A station that offers charging beside fuel now shows the charging glyph instead of the fuel pump.

## [4.14.0] - 2026-12-04

### Summary
- Appli séjour : dès J-2, les voyageurs donnent leur heure d’arrivée ; une arrivée anticipée se paie par carte ou sur la note.
- Appli séjour : les voyageurs déplacent eux-mêmes leur séance de bain ; chaque changement est notifié (canal « Arrivées et séances »).
- Appli séjour : carte « Venir au domaine » avec l’itinéraire, à renseigner dans le Studio (Pratique › Venir au domaine).
- Peignoirs vendus au séjour (site, appli, sas, fiche) et suivis en blanchisserie ; installer le connecteur WordPress 1.31.0 avant de les rattacher.
- Logements : « Arrivée au plus tard » à 17 h par défaut ; le mail J-2 renvoie vers l’appli pour l’heure d’arrivée et l’itinéraire.
- Tout mail s’ouvre sur « Textes des emails » avec un seul éditeur ; les quantités de blanchisserie se modifient sur la carte du planning.

### Added
- Each lodging has a setting « Arrivée au plus tard » (`properties.latestCheckIn`, 17:00 by default, not before the default arrival). A new core module `arrivalTimeChange` (`times`, `quote`, `apply`; SDK 2.55.0) lists the arrival hours a stay allows and changes the hour on a stored stay together with its early-arrival surcharge (arrival complement, card or note) and a moved bath session, in one transaction. An early line already stored keeps its routing (only the difference is asked, collected money is never asked again) and a surcharge collected in the acompte, the solde or the complement is kept by a later hour; a bath moved alone on a started stay collects its evening difference where a sale taken now is collected. A composed stay's guest-app and gate windows start at the event's earliest default check-in (`defaultCheckInOf`). `specs/guest-app/guest-app-arrival-time.md`.
- **Peignoirs as a stay option and a laundry type** — the catalogue article flagged « Peignoir » (one at most, sold per unit) is offered wherever bath linen is: the website quote and booking (optional `persons` on an option line, `optionCounts` on the quote), the guest-app shop (`count`), the arrival SAS (third upsell `bathrobe` with `bathrobeCount`; `bathLinenPersons` adjusts the bath linen too) and the reservation fiche. The count defaults to adults + teens (at least 1), is bounded from 1 to max(party, capacity), follows the party while untouched (`reservation_options.countFollowsParty`) and is flagged like any typed count when the party moves. A hosted guest pays the property's price, an outside bath customer the article's base price. The J-2 email confirms booked bathrobes (new role `bathrobes`).
- **Linen: the bathrobe is the eighth type** — « À apporter », « À récupérer », « Encore à la blanchisserie », the stock « Peignoirs » (`towelStockBathrobe`), manual additions and removals, extra trips, skipped trips and the shortage alert count it. Each bathrobe is counted once: the stay's own at departure, the sessions' of the bath (new SDK hook `ctx.equipmentHandouts`, SDK 2.54.0) the day after the session.
- **Peignoirs and bath linen — adjustable count on the website drawer (WordPress connector 1.31.0), in the guest-app shop (1.10.0) and in the mid-stay note** (stale-count alert, « Revenir à N »).
- Guest app: from two days before the arrival, an arrival card on the home lets the guests give and change their arrival hour (`GET/POST /public/v1/guest/arrival-time`, `/arrival-time/quote`, `guest_arrival_times`). The hours come from the lodging's settings, the surcharge of an early arrival is announced before accepting and paid by card (an order of kind `arrivalTime` on the shop's own payment path: judged again at payment, `paid_conflict` and a refund when it is no longer possible) or on the note; the hour is the fiche's own. A surcharge paid is never refunded. The demo plays it and writes nothing. Any successful change withdraws the waiting card payment, a lost free or note answer is replayed under its `Idempotency-Key`, the sheet sends the hour it read (`CURRENT_CHANGED`), the deliveries a later hour leaves behind move to the next slot, and a bath moved alone by card is worded as a bath move. `guest-app` 1.10.0 (SDK 2.55.0). `specs/guest-app/guest-app-arrival-time.md`.
- Guest app: a bath session of the stay moves, before heating, to any free slot of the stay (earlier, later, another day, the scheduler's own slots for the session's duration, heat-up counted from now) and, while it heats, later by one hour at most the same day (`guest_bath_shifts` records heating shifts only); a started session does not move. `GET/POST /public/v1/guest/shop/resources/:id/shifts` answer the days and slots with the regime, `POST /arrival-time[/quote]` take `bathShifts` with an optional `toDate`. The evening difference is priced both ways (see `changed--guest-app-bath-move-money`). `hourly-resources` 1.20.0: `slotsForStay` and `validateSessions` ignore the stay's own moved session, and `validateSessions` takes `alreadyHeating`.
- **Guest app — « Venir au domaine » card**: from two days before the arrival, a home card opens the phone's navigation to the estate (Google Maps with the place name and Google place id, Plans on the coordinates). It goes 2 h after the arrival SAS, or the day after the arrival at 12:00 at the latest. The name, position and Google place id are set in the Studio (« Pratique » › « Venir au domaine »); nothing shows until they are filled in. The demo shows it before the arrival. Guest-app plugin 1.11.0.
- Push channel « Arrivées et séances » (`guest-arrival-time`, on by default): every change of arrival hour and every bath session a guest moves is pushed once, when written (a card payment: once paid) — « Séance déplacée », the day and hour before and after, « Bain en chauffe » for a heating bath, the surcharge (paid or on the note); a first answer equal to the planned hour pushes « Arrivée confirmée ».

### Changed
- **Back office: the bathrobe** — the option editor has a « Peignoir » switch (the server's refusal shows on it); the reservation fiche, the mid-stay note and the quote show the stay's bathrobes as a − n + field with the server's default (« Revenir à N », the alert of a typed count the party left behind) and the bath sessions' units beside it (« + 3 pour le bain »), and a row holding only session units can take stay bathrobes; the arrival SAS offers the towels and the bathrobes on one page « Linge de toilette et peignoirs », one row per article with its count and the preview's price (a fiche that holds only the sessions' units still gets the bathrobe offer); the departure step reads « Serviettes, peignoirs et draps » and the price family « Serviettes et peignoirs »; the linen stock page, the laundry card, the manual additions, the extra trips and the shortage alert carry « Peignoirs »; the session picker prices the equipment at the stay's property.
- **« Textes des emails » opens for every email** — a click on any row of Emails › Modèles opens that email's section of the texts page, the operator's own templates included; « Dates plus disponibles » now has its section, and each template of the operator's own has one under « Mes modèles » (its subject is written, exported and imported like the others).
- **One email editor** — « Modifier le modèle complet » on the texts page and « Nouveau modèle » / « Modifier le modèle » on Emails › Modèles are now the same dialog (name, « Quand », send mode, FR | EN, subject, body, enabled); the reduced second dialog is gone.
- **« Retour » goes back where you came from** — the texts page returns to the page that opened it (Emails, the property's Séjour or Arrivée tab, the settings summary, the readiness card) instead of always landing on Paramètres › Emails & notifications.
- Moving a bath session to a cheaper band keeps what was collected (never refunded, never credited, no trop-perçu) and lowers the evening supplement line not yet collected; a move back to a band already paid owes nothing twice and an offered supplement stays offered (core `arrivalTimeChange` `sessionMoves` take `toDate`, `quote`/`apply` take the `evening` port, and answer `eveningLoweredCents` / `eveningKeptCents`; SDK 2.57.0).
- **Plugin `guest-app` 1.9.4** — the guest app and the Studio take the pending dependency updates (`@mui/material`, `@mui/icons-material`, `lucide-react`, `react-router`, `vite`, `vitest`); nothing changes on screen.
- « Arrivée au plus tard » of a lodging defaults to 17:00 (schema, form, new lodgings); a lodging whose default arrival is later gets its default arrival.
- The J-2 e-mail rewritten by hand asks for the arrival hour in the guest app when the stay has its link, and keeps the operator's own sentence otherwise (one-shot `j2_custom_arrival_time_line_v1`).
- J-2 e-mail: when the stay has a link of the guest app, the line asks the guests to give their arrival hour in the app instead of replying to the mail; without the app the former sentence stays. Both sentences are editable paragraphs of the « Textes des emails » page (`arrivalTimeAppParagraph`, `arrivalTimeParagraph`).
- The J-2 e-mail gives, just under the address, a link that opens the guest app on its « Venir au domaine » card (`?ouvrir=venir`); the line is an editable text (« Arrivée — itinéraire, dans l'application »), shown only with the app's own link and a destination set. Guest app 1.12.0. Migration `j2_route_line_v1` adds it once to a stored J-2 (right after the address block, else before the arrival-time block).
- **Laundry card: quantities edited in place** (spec `linen/laundry-inline-quantities.md`, 2026-12-03). « À apporter » lists one line per linen type; the « + » dialog of signed differences is replaced by a pencil that shows `− n +` on every type. The figure typed is the total to bring (0 to 999), saved on its own after a short pause; a changed line says the computed quantity and offers « Revenir au calcul ». New `PUT /api/laundry/drop-off/:date` derives the signed manual line; `PUT /api/laundry/manual-additions/:date` is removed. Planning cards gain `dropOffComputed` and `editableTypes`; a card with a manual line stays drawn. Linen plugin 1.3.0, SDK 2.54.0.
- Lodging settings: « Arrivée au plus tard » left blank or absent from a save keeps its stored value, and moving the default arrival past it lifts it instead of refusing a field that was not sent.
- Moving a bath session that heats or is lit (stay fiche, arrival SAS, outside booking) is warned, never refused for good: the first save answers 409 `SESSION_MOVE_LOCKED`, the screen asks « Déplacer quand même », and the save repeated with `confirmHeatingMove: true` passes. The « Démarrer » tick stays on the same day and is cleared on another.
- The window of a stay (gate key, shop) opens 3 h before the earlier of the planned arrival and the lodging's default arrival: a late hour announced by the guest never opens it later (`gate-access` 1.5.0).

### Fixed
- Home: the « Demandes de devis depuis le site » subject no longer lists website quotes whose validity date has passed; the quote itself stays in the devis list.

### Migration
- `properties.latestCheckIn` (default `'17:00'`) and `reservations.earlyArrivalDueTime` (NULL) are added on startup; no existing value changes.
- **Bathrobe columns** — `options.countsAsBathrobe`, `reservation_options.countFollowsParty`, `reservation_options.sasSessionUnits` (the units of an arrival-SAS row that belong to the bath sessions, NULL = all of them: what such a row has always meant, so no backfill), `app_settings.towelStockBathrobe` and, in the linen plugin, `bathrobes` on `laundry_trip_manual_additions` and `laundry_extra_trips` (migration `bathrobes_v1`). All additive with a default of 0: existing options, lines, stocks and trips read as before.
- `j2_arrival_time_line_v1`: a stored J-2 template holding the former « Pouvez-vous nous dire vers quelle heure vous pensez arriver ? … » sentence exactly (French or English) gets the app/reply block in its place, once; a sentence rewritten by hand is left alone. New table `guest_arrival_times` and `guest_bath_shifts` in the guest app plugin.

## [4.13.0] - 2026-12-01

### Summary
- Un passage au bain hors séjour s'ouvre en fiche pleine page, comme une réservation, avec son sas d'arrivée et un nouveau sas de départ.
- L'argent d'une séance se range par moment (séance, complément d'arrivée, fin de séance), chacun avec son propre montant ajusté.
- Les sas d'arrivée du séjour et de la séance se règlent sur le récapitulatif et créent un lien de paiement à copier ou à envoyer.
- Les séances de bain hors séjour apparaissent dans « Nouvelles réservations » et dans « Arrivées du jour » du tableau de bord.
- Bons cadeaux : un bon annulé se supprime, les bons terminés sont masqués, et le verso porte le téléphone et l'e-mail de contact.
- Calendrier sur téléphone : la liste ne saute plus et ne bouge que sous le doigt.

### Added
- **Gift vouchers — phone and email on the card backs** (`specs/gift-vouchers/gift-voucher-week-weekend-and-print.md` rule 18b): the voucher's back and the merchant card's now print the company's phone and contact email on one line under « Domaine · town · department », in the PDF and on the website's card, from Settings → Company. Gift vouchers 1.14.0, WordPress connector 1.30.0.
- **Plugin `gift-vouchers`** — **Gift vouchers — delete a cancelled voucher, hide the finished ones** (`specs/gift-vouchers/gift-voucher-delete-and-hide-finished.md`): « Supprimer le bon » takes a cancelled voucher whose refund is made off the list for good, while its sale, its avoir and its ledger stay in the books untouched; the list hides the exhausted, expired and cancelled vouchers by default, and « Afficher les terminés (n) » shows them again. Gift vouchers 1.15.0.

### Changed
- The dashboard card « Nouvelles réservations » also lists the bath sessions booked outside any stay (website or entered in GuestFlow) during the last 24 hours, with day, slot, people and source; a click opens the passage. New plugin SDK entry point `ctx.newBookings` (SDK 2.52.0); `hourly-resources` 1.18.0.
- **Outside booking fiche (server).** An outside booking (hourly resource, no stay) now answers a whole-page fiche payload: `GET /api/resource-bookings/:id/fiche` carries its card state, resource summary, occupied slots, « Options proposées », summary figures and payments as ledger rows in the reservation ledger's row contract (`specs/resources/outside-booking-fiche-page.md`).
- The fiche's sale is written by `PUT /api/resource-bookings/:id/visit/sale` (options as sale lines, « Offrir », adjusted price, reduction %, frozen « Montant ajusté ») and a counter payment is corrected by `PATCH /api/resource-bookings/:id/visit/payment/:paymentId`; the preview answers the same `summary` for a draft. Payments written this way are counted by the journal and the card-batch reconciliation like the mini SAS's. A payment's date is now judged (real day, not in the future, at most 5 years old).
- The outside visit's mini SAS follows the stay SAS's lock: every booking payload carries `arrivalSasDone`, the reception's carries `arrivalSasLock` (`done` / `past` / `future`) and its commit outside the window is refused `403 SAS_LOCKED`; the administrator is never locked. `actions.arrive` and `409 ARRIVAL_NOT_TODAY` are removed.
- The day's outside visits are contributed to the planning-today `arrivals[]` (`kind: 'visit'`, ordered by time with the stays) through the new `ctx.dayArrivals` plugin entry (SDK 2.52.0); nothing changes with the plugin off.
- Each payment row of an outside visit carries a reconciliation badge in `detail.reconciliation` (« À rapprocher » / « Rapproché »; none for cash, cheque or voucher). Confirming a day's card batch records the outside-sale payments it counted (`bank_reconciliation_sale_payments`), « Défaire » removes them, a Mollie link payment is « Rapproché » once its immediate tranche's credit is confirmed; the proposals themselves do not change. A new core module `salePaymentReconciliation` (`badgesOf`) exposes the read (SDK 2.52.0). Amends `specs/accounting/qonto-bank-reconciliation.md` rule 31.
- `GET /api/resource-bookings/:id/visit` asks the provider for the visit's open payment link when the visit is not fully paid (bounded to 5 s, `refreshBasketLink` now takes optional `{ strict, timeoutMs }`), records a payment found, and answers `onlineCheck: { checked, found, failed }`; a paid visit asks nothing, a provider error never blocks the answer.
- Client API: `api.createStayPaymentLink(id, type)` mints a stay's payment link without any e-mail (`POST /api/payments/reservations/:id/payment-links`, already existing); the e-mail leaves only on the explicit `sendPaymentRequestOfType`.
- **Outside booking fiche (client).** An outside booking is a full page like a stay's reservation fiche, at `/passages/:id` and `/passages/nouveau`, built from the parts it shares with the reservation fiche (frame, section cards, client card, tile strip, option rows, adjusted price, payment ledger, summary rows, history panel, unsaved-changes guard). It opens from where the operator clicked with `?from=` and back, « Annuler », « Enregistrer » and « Supprimer » return there. The booking dialog of Calendrier › Ressources, its `?booking=` / `?arrival=` hand-offs and the « Ouvrir la fiche » link of the planning card are removed.
- The planning card of an outside booking opens the fiche as a whole and carries the stay card's SAS icon (« Accueil », « Revoir l'accueil », greyed with the session's words when the reception is locked), which opens the mini SAS in place. Calendrier › Ressources keeps the resource and the week in its URL. The day's outside visits are rows of « Arrivées du jour » through the new `dashboard.arrivals` slot. « À l'arrivée / Maintenant » is gone from the booking: « Marquer payé » on the ledger pays now.
- The session fiche's tile strip opens on the session (start tile near the left, end inside) and « Recentrer » returns to it; « Temps offert » in the summary is one row, label left and stepper right.
- An option bought on the site shows switched on in the session fiche and in « Ventes de la séance » even when the resource no longer proposes it, and can be saved back unchanged. The fiche of a session to create shows « Options » (`GET /api/resource-bookings/proposed-options?resourceId=`), written right after the booking; « Nouveau client » and the chip of a registered client open the reservation fiche's client dialog (now the shared `ClientDialog`, SDK 2.52.0).
- **Arrival SAS of a session = the stay's wizard.** The outside visit's mini SAS (`ResourceArrivalDialog`) is rebuilt on the stay SAS's own parts, now shared (`components/sas/`: `SasWizardShell`, `SasStepBody`, `SasSettlementButtons`, `SasPaymentStep`, `SasToggleList`, `SasRecapFrame`; client SDK 2.52.0): Arrivée, Séance (only while owed), Prestations, Options, Récapitulatif — à percevoir. « CB / Chèque » and « Payé en liquide » settle the whole remainder through the one visit commit, « Pas maintenant » leaves a reste, and a split over several methods is no longer offered in the SAS (the fiche's « Marquer payé » keeps it). The visit payload carries `totals.optionsCents` for « Total options ».
- **« Envoyer un lien de paiement » in both arrival SAS.** The session's (visit link) and the stay's (`api.createStayPaymentLink`, e-mail only on `sendPaymentRequestOfType`) payment step and recap mint a link without any e-mail, show it with « Copier le lien » / « Envoyer par e-mail », then read « Lien envoyé — en attente du paiement ». The stay's waits while the SAS holds a change of the stay amount.
- Fixed on the same branch: a payment of an outside visit already matched at the bank is no longer amendable (409 `PAYMENT_RECONCILED`); the visit SAS closes on the Accueil's phone cards; a saved fiche opened without `from` leaves without the unsaved dialog; a paid option changed from the fiche answers `OPTION_PAID` instead of looping on `LINE_PAID`; the stay SAS withholds its payment link while a recompute has failed.
- **Outside visit money by moment (server).** A visit's sale is split like a stay's: « Séance » (the booking), « Complément d'arrivée » (what the arrival SAS adds) and « Complément de fin de séance » (what is sold after the arrival, from the fiche or the departure SAS). Each line carries its moment in its sale-line `source` (`visit`, `visit-arrival`, `visit-end`); the fiche's `ledger.rows` is one row per non-empty bucket, the payments move to `ledger.payments`, and `summary.buckets[]` groups the lines. « Montant ajusté » is per bucket (`PUT …/visit/sale` `{ ledger: { seance, arrival, end } }`, each the bucket's total or `null`): a frozen bucket absorbs only its own lines, so an article added at the door no longer moves a frozen « Séance ». `ledgerAmountCents` is removed from the sale write and the preview (`ledger.seance`).
- The arrival commit and the fiche accept `deferComplementToEnd` (« En fin de séance »): the arrival lines are then filed under the one merged « Complément de fin de séance ».
- **Departure SAS of a session (server).** `GET /api/resource-bookings/:id/departure`, `POST …/departure/quote` and `POST …/departure` (`{ options, missing: [{ itemId, quantity }], payment?, acceptedTotalCents? }`): end-of-session options priced like the arrival's extras, the Blanchisserie's priced towels as missing items, payment of everything still owed at once, in sale order (the session still owed, the arrival complement, then the end; `collect.sessionCents`), `departedAt` and « Départ enregistré ». Same window and roles as the arrival. Every booking payload carries `departureSasDone`, `departureDue` and (reception) `departureSasLock`. Client API: `getResourceDeparture`, `quoteResourceDeparture`, `commitResourceDeparture`.
- **Outside visit money by moment, departure SAS (client).** The fiche's Finance lists one ledger row per bucket (« Séance », « Complément d'arrivée », « Complément de fin de séance ») each with its own « Montant ajusté » pencil (`ledger.<key>`, « Calcul auto (…) » gives it back), then the payments (`ledger.payments`); the Résumé tarifaire groups the lines by moment. The arrival recap offers « En fin de séance » (`SasSettlementButtons` gains `showEnd`). The departure SAS (`ResourceDepartureDialog`) is the stay's departure wizard on the shared SAS components (new `SasAnswerButtons`, `SasIntroDateRow`, `SasQtyRow`, extracted from the stay SAS without visible change); the planning card and the fiche bar carry « Départ » / « Revoir le départ », the card « Séance terminée — départ à faire » and « Parti ».
- **Outside visit — review fixes.** A frozen « Montant ajusté » bucket keeps its total when a line is added to the same bucket; an invoiced visit can still be departed (mark alone); « En fin de séance » can be taken back from the arrival SAS; « Marquer payé » is due per bucket and money files in bucket order; the draft preview of an arrived visit files each option under its bucket; the departure SAS writes its added lines (`stamp: false`) before minting the payment link.
- **One settlement summary in each arrival SAS.** A session's SAS no longer has the « Séance à régler » step (Arrivée → Prestations → Options → Récapitulatif) and the stay's SAS no longer draws the « Séjour à régler » page: the amount due, the settlement buttons (« En fin de séance » included), the payment link and the internal till are all settled on the recap.
- Agent guidance: CLAUDE.md condensed further (spec sync, architecture principle, changelog and communication rules restated once) and its stack line brought up to date (React 19, MUI 9, React Router 8, Vite, Express 5).

### Fixed
- Calendar on a phone (Dashboard and Calendrier): only the finger moves the list. Months now arrive already filled and out of sight, nothing jumps while the finger is down or the list is coasting, a swipe is no longer dropped, the calendar box fills the visible screen, and the opening loads just enough months to fill it.
- **Guest app — Domotique:** the footer line « Mesures transmises par la maison dès qu’elles changent » is removed; it described internal mechanics, not something the guest can act on (guest-app 1.9.3).

### Migration
- **Plugin `gift-vouchers`** — `gift_vouchers` gains `deletedAt` and `deletedBy` (migration `gift_vouchers_deleted_v1`, idempotent). Both are null for every existing voucher; nothing is ever removed from the database, a deletion only hides the voucher from the operator's screens.
- `hourly-resources` migration `resource_bookings_fiche_pricing_v18` adds three nullable columns to `resource_bookings` (`sessionAdjustCents`, `sessionReductionPercent`, `ledgerAmountCents`): the operator's typed adjusted price, reduction and frozen ledger amount. `NULL` for every existing booking, nothing else changes for them.
- online-payment migration `reconciliation_v5` creates `bank_reconciliation_sale_payments` (additive; no existing row touched, no backfill: a card batch confirmed before this version shows its payments « À rapprocher »).
- `hourly-resources` migration `resource_bookings_buckets_v19` adds to `resource_bookings` the nullable freezes `ledgerSeanceCents`, `ledgerArrivalCents`, `ledgerEndCents`, `arrivalDeferred` (default 0) and `departedAt`. An existing `ledgerAmountCents` value (unreleased on master, only on this branch) is moved to `ledgerSeanceCents` and the old column is emptied and left unused; running it twice changes nothing. Every existing sale line keeps its `source` and is read as « Séance ».

## [4.12.0] - 2026-12-01

### Summary
- Le calendrier de tous les logements affiche les séances de bain nordique du mois, aussi sur téléphone.
- Les mails hors séjour (séance, bon cadeau, lien de paiement) figurent dans « Historique des emails » et se renvoient.
- Ces mails deviennent des modèles modifiables, en français et en anglais, envoyés dans la langue de la page.
- Rapprochement : les fiches au montant exact du virement sont proposées sans recherche, même hors période.
- Rapprochement : une ligne Mollie n'accepte plus qu'un versement Mollie, et le terminal de paiement Qonto n'est plus pris pour Mollie.

### Added
- The all-logements calendar (Dashboard and Calendrier) now shows every nordic-bath session of the month as a pill under the stays, and on the phone mixes them with the stays in one chronological list; the `hourly-resources` plugin serves them at `GET /api/resource-bookings/calendar-items` (1.16.0).
- **E-mails of no stay in « Historique des emails »** (spec `specs/emails/outside-stay-email-log.md`, 2026-11-30). The session confirmation of the website, the « Mon bain » confirmation, the voucher receipt (and its operator resend), the voucher payment-link mail and the payment link of a visit are recorded at each attempt (sent or failed), listed with the stays' rows for 30 days, with the client, the fiche they belong to and a « Renvoyer » (confirmation, same address, owner of the mail sends again; refused with a sentence when the voucher is used or the link closed, disabled with a reason when its module is off). The passage fiche's history gets « … envoyé à … » or « … : échec de l'envoi à … ». An automatic mail that fails for good (confirmations at once, the receipt when its three days of retry end) notifies the operator (« Mail non envoyé », push + e-mail).
- **These mails are editable templates** (« Modèles › Bain et bons cadeaux »: Confirmation de séance, Confirmation Mon bain, Bon cadeau, Lien de paiement du bon, and the link of a visit), French and English, with a preview on an example; the shipped French reads exactly what was sent before (pinned byte for byte). A switched-off confirmation or receipt is not sent.
- **The confirmations leave in the language of the page** (`hourly-resources` 1.16.0, `gift-vouchers` 1.13.0): the session and « Mon bain » confirmations are sent in English from the English page, also when the payment arrives later or on « Renvoyer »; an empty English side sends the French.
- **SDK 2.51.0**: `ctx.mail.send({ record })`, `ctx.mail.sendTemplate(...)`, `ctx.mail.onResend(...)`, and the core module `emailMoney`.
- **Reconciliation:** without typing anything, the « Rattacher » dialog of a credit proposes « Fiches au montant exact »: the fiches (finished or already perçue included, ended at most 90 days before the credit) with a row that equals the credit to the cent, at most 5, under « Échéances probables ». A muted line under the list says to type the client's name to search every fiche.

### Fixed
- **Reconciliation:** a credit that is not a Mollie settlement (a platform payout, a transfer) can no longer be linked to a Mollie tranche (`#immediat` / `#retenue`): such lines are no longer offered to it and the preview, the batch link and the legacy confirm refuse with 422 `MOLLIE_TRANCHE_NEEDS_MOLLIE_CREDIT`. Closes the case where 2,80 € of a GreenGo payout was linked to a Mollie reserve line.
- **Reconciliation:** a payout of Qonto's card terminal (`card_acquirer_payout`, « Paiements-En-Personne-… ») is no longer read as a Mollie settlement: it is the day's on-site card batch, and when no fiche covers it, it stays « Non rattaché » with its own note.
- **Reconciliation:** a perçue row already linked in part can be ticked for its remainder in the link dialog (the preview refused it while the link itself accepted it).

### Migration
- `email_log` gains seven nullable columns (`kind`, `label`, `mailKey`, `ownerPluginId`, `clientLabel`, `placeLabel`, `ficheUrl`) and an index on `mailKey` (`email_log_outside_stay_v1`); existing rows keep `NULL`. A row of no stay is now kept 30 days after it was sent (a link e-mail of a visit used to follow its sale's date + 3 days). `resource_session_orders.language` and `gift_voucher_uses.language` (`fr` by default), `gift_vouchers.mailGaveUpAt` (every voucher whose receipt had not left is closed, so no old voucher is announced). Four default templates are seeded on start (`session_booking_confirmation`, `voucher_use_confirmation`, `voucher_receipt`, `voucher_payment_link`).

## [4.11.1] - 2026-11-30

### Summary
- Les mises à jour s’installent de nouveau derrière le proxy HTTPS : la vérification ne les annule plus à tort.
- Une mise à jour annulée reste affichée à l’Accueil et dans Réglages, avec son journal, jusqu’à « J’ai compris ».
- L’écran n’annonce plus « terminé » avant que la nouvelle version ait été vérifiée.

### Fixed
- Self-update: a failed or rolled-back update is no longer silent. The new version's boot waits for the helper's verdict while the helper is alive (no more premature "done" before a rollback), the helper reports `confirming` / `rolling_back` phases, a rollback proven by the running version is reported as rolled back with its original cause instead of "may be stopped", and the failure stays on the home page (with its log) and in Settings until acknowledged or until a later update succeeds.
- Self-update: the post-install health check now probes plain HTTP when TLS ends at the reverse proxy (`GUESTFLOW_TLS_UPSTREAM=1`). It used to speak HTTPS to the plain-HTTP listener, so every update failed its verification and rolled back a healthy release.

## [4.11.0] - 2026-11-30

### Summary
- Séjours à plusieurs logements : options communes à tout le séjour, une carte par logement, lits et lits bébé saisis par logement.
- Un changement de dates d’une plateforme sur des nuits libres s’applique seul ; « Montants à mettre à jour » rappelle de reprendre les montants.
- Rapprochement : un crédit se rattache à n’importe quelle fiche, et la retenue Mollie est attendue puis rattachée à sa libération.
- Site : un formulaire de contact envoie les messages par e-mail à l’adresse de notification (connecteur WordPress 1.29.0).
- Les lits bébé ne sont plus facturés sur les réservations Booking.com ; les autres canaux restent à 5 € le lit.
- Safari : le titre d’une case ne bute plus sur sa bordure, et les notes sous les champs ne glissent plus dessous.

### Added
- **Composed stays — stay-wide options, one card per property, beds per property** (spec `composed-stay-shared-options.md`, 2026-11-30). A new « Commune à tout le séjour » flag on options (seeded on Boissons, Animations, Restauration, early arrival, late departure and the cancellation insurance): on a « Plusieurs logements » fiche or a privatization the article is one line for the whole stay, priced at the highest of the included properties that offer it, counting the whole party, its free units summed (multi) and a property's « Comprise » giving free units for the people placed there. The fiche reads one card per property, then « Options du séjour »; « Ménage » and « Linge de lit » are mandatory for each included property that offers them; the doubles and singles are typed per property (server suggestion, inventory bounds) and their sum feeds the laundry. Card titles are larger (`sectionHeader` 1.3 rem) and sub-titles use the new `subsectionHeader` everywhere. Server and client tests.
- **A platform's date change is applied by itself onto free nights**: when a platform lengthens, shortens or moves a stay that has not started and the new nights are free (other stays, closures, privatization holds), the iCal sync applies the new dates without waiting for « Approuver » — only the dates and the payout deadline move, the history says « Dates modifiées par <plateforme>, appliquées automatiquement », plugins and Google Calendar hear of it. A change onto taken nights, or on a stay that has started, still raises the orange « dates modifiées » alert, and an alert raised earlier is closed by the next change that qualifies. Nothing is ever sent to the guest.
- **« Montants à mettre à jour »**: every applied date change (automatic or approved by hand) on a platform stay opens a subject of « À traiter » listing the stay, its old and new dates, « Ouvrir sur <plateforme> » (Booking: the reservation page of the extranet; Airbnb: the page of its confirmation mail), « Voir la fiche » and « Montants à jour ». It closes by itself when a platform amount is saved or when the Booking script finds the fiche already up to date. The operator also gets a push (opening the platform page in a new window when its link is known, else the fiche) and an e-mail. SDK 2.50.0: `ctx.platformLinks.provide`, `ctx.core.reservations.platformAmountsChecked`; saisie Booking 1.4.0, saisie Airbnb 1.2.0.
- **Reconciliation:** « Rattacher à des fiches » now finds any fiche by name, booking number or property (« Autres fiches »), finished stays and rows already marked received included. A row that carries a bank line joins the reconciliation even outside the period, and a Mollie credit linked to a row of a fiche or to an open receipt of the period records its payment — a due row becomes received, the reserve Mollie kept is expected and links itself when Mollie releases it. A received row linked short of its amount is no longer a gap. « Rattacher des virements » on a fiche outside the period no longer answers « hors du périmètre ».
- **Site contact form**: a message typed in the website's contact form (`POST /public/v1/contact-messages`, `[guestflow_contact]` shortcode in the WordPress connector 1.29.0) is e-mailed at once to the notification address, Reply-To the visitor. GuestFlow keeps no message, name or address: when the e-mail cannot leave the visitor is told so. Same proof of work as the booking request, 5 messages per hour per visitor and 3 per e-mail address per 24 h (website-booking 1.11.0, SDK 2.49.0).

### Changed
- Baby cots are no longer billed on Booking.com reservations (the supplement was against the platform's rules); a Booking reservation that already holds a cot line keeps it, and every other channel still pays 5 € per cot.
- **Reservations**: on a composed stay (several properties or a privatization), the beds typed in a property's card now decide how many people sleep there (a double counts 2 places, a single 1, a baby bed 1 baby); the party that does not fit goes to the next property or is named as unplaced. « Répartir automatiquement » puts every property's beds back to the suggestion. The « Lits bébé » counter moves from the property tile to the property's card, next to the doubles and singles; the « Ajuster » / « Personnes ici » control of the tiles is removed.

### Fixed
- Composed stays (privatization, several properties): the baby beds are now typed per property on its tile (« Lits bébé »), one per baby placed until the operator types a number; the cot line, the stock check, the laundry and the mails follow it. Stored fiches are unchanged.
- **Field titles on Safari** — the border gap of an outlined field now opens and closes in step with its title (the notch no longer animates; the title still slides), and every native date / time field keeps its title raised through the shared `DateField` / `TimeField` (spec `field-labels-and-notes.md`).
- **Notes under fields** — the « Départ posé à N nuits… » note is now the helper of « Date de départ », and the other notes pulled up under a field or a switch use a shared `FieldNote`: none slides under the field's border any more.

### Migration
- **`options.stayWide`, `reservation_options.stayWide`, `privatization_properties.doubleBeds / singleBeds`** (composed-stay-shared-options). New columns, existing rows keep their meaning (0 = a property line, NULL = the suggestion); the one-shot `option_stay_wide_v1` ticks the flag on the Boissons / Animations / Restauration options, the early-arrival and late-departure options and the cancellation insurance, and is never re-run. No stored line, price or quantity changes; `reservations.doubleBeds / singleBeds` of a stored composed stay are set at its next save.
- `ical_date_drift_alerts.amountsUpdatedAt` (nullable) is added at boot; existing rows are backfilled with their own `acknowledgedAt` so past approvals do not appear in « Montants à mettre à jour ». Nothing else changes for existing data.

## [4.10.1] - 2026-11-29

### Summary
- La privatisation se choisit dans le champ « Logement » de la fiche ; le bouton « Nouvelle privatisation » des devis disparaît.
- Nouveau « Plusieurs logements » : une seule fiche pour louer quelques logements, chacun avec ses options, son ménage et sa caution.
- Option obligatoire « Forfait privatisation » créée à 0 € : réglez son prix dans Options, il s'ajoute à chaque nouvelle privatisation.
- Le départ se propose seul au minimum de nuits de la saison dès que l'arrivée est saisie.
- Bain : les personnes en plus forment une ligne à part « Personne supplémentaire × N » sur le site, les mails et les factures.
- Safari sur Mac : un jour choisi dans le calendrier d'un champ date change bien toute la date.

### Added
- **Departure proposed from the minimum stay** (spec `multi-property-stays.md` rules 24-27, 2026-11-29). Setting the arrival on any fiche proposes the departure at the season's minimum stay when it is empty or too short; `GET /api/properties/min-nights` answers the strictest minimum of the stay's properties.
- **Several properties on one fiche** (spec `multi-property-stays.md`, 2026-11-29). « Plusieurs logements » in the « Logement » field gathers ordinary rentals on one fiche: each chosen property is priced for the people placed there and holds its own options, defaults, cleaning, caution and tourist tax; only the chosen properties are blocked. A new mandatory « Forfait privatisation » option (per night) is added to every new privatization; it is created at 0 €, and its price is set on the Options page. SDK 2.47.0, domain-privatization 1.1.0.

### Changed
- Extra people of a bath session or voucher (bathrobes) are now a line of their own, « Personne supplémentaire × N », after the session and before the options — on the site recap, the confirmation mails, the voucher use page, the visit and its invoice — instead of being folded into the session price. The payment link lists one item per line, and the slot and period prices show the session alone.
- **Privatization entered from the fiche** (spec `multi-property-stays.md`, 2026-11-29). The privatization is picked in the « Logement » field instead of the devis list; its composition card sits under « Séjour », tiles no longer draw beds, the strip under the page bar recaps the bed inventory, and options, cleaning and caution are sold property by property. A composed fiche hides the « Plateforme » card and the linen bed inputs.

### Fixed
- A date picked in the calendar of a date field (arrival, departure, payment and installment dates…) is applied whole in Safari on macOS. Before, when a segment of the field had the focus, only that segment changed (the month, for instance).

### Migration
- **Option lines carry their property** (spec `multi-property-stays.md`, 2026-11-29). `reservation_options.propertyId` (nullable, no backfill: NULL is the fiche's own property) and `privatizations.mode` (default `'privatization'`) are added on startup; existing rows keep their meaning.

## [4.10.0] - 2026-11-29

### Summary
- Privatisation du domaine : un seul devis et une seule réservation pour tout le domaine (plugin à activer dans les réglages).
- Les demandes du site reçoivent leur devis par mail une fois par demande, et la liste des devis affiche « Créé le ».
- Bain : équipement par personne (peignoirs), tâche « Démarrer » hors séjour, et plus de déplacement une fois l'allumage passé.
- Échéancier déjà entamé : une hausse comme une baisse de prix se reporte sur les échéances restantes.
- « À vérifier » : écarter un séjour en doublon et accepter, séjour par séjour, une taxe de séjour manquante.
- Une centaine de corrections sur l'argent, les réservations, les mails et le site en anglais.

### Added
- **Devis list shows when each devis was created, and the home opens a website request in one click** (spec `devis-created-date-and-home-rows.md`, SDK 2.39.0, website-booking 1.10.0). A « Créé le » column (a caption line on cards) reads the creation date and time in Paris time, computed by the server (`createdAtParis` on `GET /api/devis`); a legacy devis with none shows `—`. The home card « Demandes de devis depuis le site » lists one row per pending request (client · lodging, stay dates, « Reçue il y a … ») that opens the devis, and « Voir les devis » opens the list pre-filtered on website requests (`/devis?origin=public`). `relativeFromNow` is now one shared formatter instead of three copies.
- **Privatisation du domaine** (spec `domain-privatization.md`, 2026-11-29). New opt-in plugin `domain-privatization` 1.0.0 (SDK 2.41.0): one devis and one reservation for the whole domain, priced as the sum of every property's normal price at its capacity plus free extra-bed lines, with the party placed property by property (adults, children, babies) and a tourist tax computed per occupied property. SDK 2.41.0 adds the seams `stayComposer`, `stayHolds`, `staySave`, `touristTaxSplit` and `devisConversion`; hourly-resources 1.13.2 lets the event's own stay through the closure a privatization puts on a resource. Nothing changes for any stay a plugin does not compose.
- **Domain privatization — saving.** A privatization devis or reservation saves through the usual `POST/PUT` with its `stayComposition` (lead property, party, times and baby beds set by the plugin; per-band refusals), stores each property's price, tax, frozen nights and tariff, and answers `pluginBlocks['domain-privatization']`. « Accepté » is refused (409 `PRIVATIZATION_CONFLICTS`) while a property of the event is taken or an outside resource booking falls in its dates (hourly-resources 1.13.3: `resourceBookingOffer.bookingsIn`); the paid link of such a devis is neither minted nor paid over a conflict, and an open one is withdrawn. The payment schedule of the fiche comes from the plugin's settings (30 %, 7 days, 30 days).
- **Domain privatization — simpler entry.** The server opens as few properties as possible and places the group; the sleeping plan is one tile per property (beds drawn, « Ajuster »), and when beds are short the fiche offers « Ouvrir <logement> » or a pre-filled extra room (default price in the plugin's settings, 35 € per person per night). The bar under the header fits in one sentence.
- A payment mark taken or undone on the fiche (acompte, solde, complément, fin de séjour, caution) is traced in the history.
- « Écarter comme doublon » on a stay flagged « Conflit de dates » (admin): the stay becomes the copy of the one other stay on its nights, money included; « Rétablir » undoes it while its keeper is the only stay on those nights. A commission far above the platform's rate is told (never refused) on the payout mark.
- Bath bookings made outside a stay (site, "Mon bain", operator) now get the « Démarrer » ignition task the evening before, tickable on the planning like a stay session, and they count when deciding whether the bath is still hot.
- **« Taxe de séjour manquante » can be accepted stay by stay** in the Suivi financier « À vérifier » panel: « Accepter » moves the stay to an information check « Taxe de séjour manquante acceptée », where « Rétablir » undoes it. Stored per stay (`reservations.touristTaxMissingAcknowledgedAt`), nothing else reads it (spec `finance-data-checks` rule 24).
- Guest app: « Changer une séance » asks `GET /shop/resources/:id/move-check` first; while the bath is heating or lit, the home shows the server's sentence in the app's error component instead of opening the contacts. (`specs/guest-app/guest-app-bath-home-scheduling.md` rule 23.)
- **Equipment per person of an hourly resource** (`specs/resources/per-person-equipment.md`, hourly-resources 1.14.0, gift-vouchers 1.11.0, WordPress connector 1.28.0). A resource sold by the hour can name an article of the catalogue as its equipment per person (the bath's bathrobe) and how many units an outside price already includes. An outside customer owes the equipment of every person beyond the included ones: the website re-quotes when the people change and folds the amount into the session's price, a bath voucher is sold for a number of people (frozen in its contents, printed wherever they are listed, pre-set and locked on the use page), a team booking and a visit declare their people (`PEOPLE_REQUIRED`, `PEOPLE_PAID`, `PEOPLE_LOCKED`) and the team reads the distinct « Article × n » line. A hosted session carries a count of equipment: the fiche writes it as one option line of the stay, paid like any option. The planning card shows the equipment to prepare. SDK 2.44.0 (optional `equipmentFor` on the resource booking offer). The guest app's bath order offers the count per session (priced by GuestFlow, `guest-app` 1.9.0), the arrival SAS « Planifier » keeps it, sells the units it raises at arrival as an ordinary SAS option row and moves the stay's managed line by the difference (`sas` 1.12.0, optional `soldOptions` and `after` hooks), and « Sur mesure » vouchers ask for people.
- **Quote e-mail for website requests** (spec `site-quote-email.md`, 2026-11-28). Fifteen minutes after a visitor asks for a stay on the website, they receive their devis as a PDF (`Devis-<number>.pdf`, the one « Télécharger le PDF » gives), with a recap of the stay, the validity date, the statement that the dates are not held until the deposit is paid, and a link to pay the deposit online (or the whole stay when there is no deposit; valid 36 hours, a link already opened on the site is reused). A request changed inside the window sends one mail; a change after it sends « Votre devis mis à jour ». The new template `site_quote` ships in `auto` mode (the fourth named exception of `no-automatic-email-without-approval.md`: the receipt of a request the visitor just made); in `manual` mode it waits in « Emails à envoyer » and the link is minted only by the operator's send. A failing send is retried at most three times over the next hour. Website-booking plugin 1.10.0 (SDK 2.39.0, core module `siteQuoteMail`); the site and the public API are unchanged.

### Changed
- **Licence metadata** (loop r1 R27, R34). The WordPress connector's header and readme state `GPLv2 or later` with its URI (connector 1.27.1); every `package.json` is `UNLICENSED` and `server/package.json` is `private`; the guest app ships the OFL text of Karla and Marcellus beside the fonts (guest-app 1.8.1). `LICENSE` §1 names the switch by version: this licence applies from 4.6.0, versions up to and including 4.5.0 stay under the AGPL v3 (README says the same).
- **Spec folders: stale citations fixed and the conventions gated** (spec `spec-rule-coverage.md` rule 22, loop r1 R28, R29). `rewrite-spec-paths.mjs` now reads every Markdown file and accepts a link to a folder; `check-spec-coverage --changed` also refuses a changed spec with a new broken relative link or no line in its folder's `INDEX.md`, a non-Markdown file under `specs/`, and a `specs/….html` path that points to nothing. Fixed in the same change: the 19 links broken by the move (and 2 in `specs/tourist-tax/`), the 7 `.html` references, the missing `guest-email-branding` index line (its summary page moved to `docs/specs/`), and the stale citations in the gate-access, gift-vouchers and hourly-resources sources (patch bumps gate-access 1.4.3, gift-vouchers 1.10.2, hourly-resources 1.13.1).
- **J-7 e-mail: the bath line no longer says « offerte »** in the spec (rule 39), since the line also shows for paid, unplaced bath hours. The stored wording in production is corrected by a data script after a dry run.
- **Plugin guest e-mails wear the house letter** (SDK 2.39.0, gift-vouchers 1.10.2, hourly-resources 1.13.1). The voucher receipt and payment-link mails, the « Mon bain » mail and the site session confirmation now carry the logo, the colours and the night variant of the Settings, through `ctx.mail.send({ letter: true, lang })`. Their HTML is derived from their text; the voucher PDF stays attached.
- **Specs:** rule 11 of the e-mail approval policy lists the two plugin mails that also leave by themselves (« Mon bain », site session confirmation); the voucher back's long-title behaviour (the period survives in the contents line) is recorded as accepted.
- **Accepted limit recorded** (`site-outside-resource-booking.md` rule 42): the session and « Mon bain » contact fields are trimmed and bounded, not cleaned of control and format characters like the lodging form (D13); no money moves, extending D13 would need a new SDK entry.
- **Public session and voucher answers follow the page's language** (`site-outside-resource-booking.md` rule 41, Adrien 2026-11-28). With `lang=en` the refusals of `/public/v1/sessions/*`, « Mon bain » and the voucher sale, the « journée / soirée » bands of a recap, the period labels and hints (public holidays named) and the supplement labels are English; French stays the default and what is stored, mailed and read in the back-office. +9 server tests.
- **Plugin `hourly-resources`** — The public session answers are said in English when the site page is English.
- **Plugin `gift-vouchers`** — The public voucher answers are said in English when the site page is English.
- A bath session can no longer be placed on a devis: the devis save refuses placed sessions (the hours stay sold), « Transformer en devis » is locked while the stay carries sessions, and the fiche hides the sessions picker on a devis. A conversion therefore never meets a placed session.
- English voucher and bath pages: an option, add-on or campaign text written by the operator is never rewritten by the service sentence table; the bath, option and add-on names follow the translation catalogue (English when it exists, French otherwise).
- The automatic quote e-mail of a website request now leaves once per request: a later request (a message, a change of party) never sends another, a delivery that fails is logged and not retried, and an address receives at most one automatic quote mail per 24 h (website-booking 1.10.1; site-quote-email rule 23).
- Test-only: the hidden-tax tourist-tax test is anchored on today + 480 so it no longer collides with another stay on the 24th to 27th of a month, and two client tests wait for their fetched data instead of the first render.
- A bath session whose ignition time (start minus the resource's heat-up) has passed, or whose « Démarrer » task is ticked even earlier, can no longer change its day or its start: the fiche, the arrival SAS and the outside-booking update answer 409 `SESSION_MOVE_LOCKED` (« Le bain est déjà en chauffe : l'heure ne peut plus être changée. »). Removing or cancelling a session stays possible; the SAS keeps the ticks of a session it leaves in place. (`specs/resources/resource-ignition-task.md` rule 9, SDK 2.42.0 core module `sessionMoveLock`.)
- A price drop on an installment plan with an installment already paid (offered option, discount, removed line, shorter stay) is now taken off the unpaid installments, the last first and never below 1 €, instead of leaving them at their old amount and raising an « Échéancier au-dessus du séjour » warning; hand-typed installments are untouched and the open payment link of a changed installment is retired.
- **Domain privatization — lead property.** The lead property of a privatization fiche (the one it is filed under, whose guest-app link the event uses) is now the largest occupied property, ties by name, instead of the first occupied by name.
- **Domain privatization — property order.** Every list of a privatization's properties (sleeping-plan tiles, price lines, tourist-tax rows, PDF table, planning cards and rows) comes the most people first, ties by name.

### Fixed
- **Counter sales ignore the payment-only `confirmed` mark** (`site-outside-resource-booking.md` rule 45): a crafted admin request can no longer sell an article set « not sellable outside a stay » at the counter.
- **« Rétablir » on a duplicate set aside still judges availability**: only the keeper is forgiven; a closure or a changeover/cleaning conflict with another stay refuses the restore (`calendar-property-parity.md` rule 32).
- The occupancy-conflicts test seeds the weekend outside rates, so it stays green on Saturdays, Sundays and Mondays.
- A paid website session or « Mon bain » use books the add-ons it was confirmed with whatever the suggested or campaign list became (or if an option stopped being sold outside a stay), and a paid bath no longer owes a refund because the heating delay elapsed between confirmation and payment.
- The website's bath sessions are judged by their own price: a band sold in one period only, or a day band shorter than the session, no longer refuses the slot; the slot list shares one quote memo.
- Hourly bath hours sold on a stay and not yet placed are priced like the same hours placed in the day band (first hour, then the following-hours rate, ranks after the free minutes), instead of every hour at the first-hour rate.
- Saving a stay with more single or double beds than the property has is refused even when the party is unchanged; a platform stay over capacity switched to direct, and a PUT that omits the channel, are judged like the preview says; a devis with too many beds is no longer converted.
- The departure SAS no longer keeps a caution return date that precedes the receipt: today is stamped instead.
- « À vérifier » no longer hides a direct stay whose 0 € tourist tax was frozen at payment, and lists every unticked past month of the exercise once the operator has ticked anything (not only the months after the first tick); raising the beds of a stay whose stored bed counts are empty is refused like any other.
- The price preview no longer builds a manual-price review from a reference placement whose dates are reversed, impossible, outside the date window or over 366 nights.
- A progressive season now prices night 366 (the longest stay allowed) at the carried last tier instead of the full base rate.
- A deleted stay's reservation number is retired: the next stay never receives it again (numbers may have gaps, never a repeat). Migration: one small table and trigger, no existing data touched.
- The accounting export's account plan now lets a « Code TVA » be emptied: an empty code means « no code » on the matching CSV lines instead of falling back to the shipped code.
- guest app: the bath scheduling page asks the quote and the session card again after any refused order, and drops a picked session that is no longer offered (`SLOT_TAKEN` / `SLOT_UNAVAILABLE`), instead of leaving a stale quote and a ghost pick.
- guest app demo mode: a card order with no active provider is refused `CARD_UNAVAILABLE` like a real one; the demo census of « nothing written » counts `terms_acceptances`; the demo sheet's choices are `aria-pressed` buttons, not radios without arrow keys. The demo spec no longer calls the pre-arrival shop read-only.
- guest app: opening « Pratique » offline no longer blanks the app. The page and map chunks are fetched at idle once the module is listed, and a chunk that is still missing shows « Connexion nécessaire » with « Réessayer » (a retry fetches it afresh). The map no longer refits on every refetch of identical places.
- guest app: a booklet button aimed at a « Pratique » category with no published place is no longer drawn; the endless tiles row waits for the scroll to settle even where `scrollend` exists; the Studio's phone preview draws the endless row beyond six tiles; the Studio reads a deleted place as « Ce lieu n’existe plus. » and reloads the list.
- The commission booking sentence of the platform block follows what the journal books: « sans TVA » under the franchise regime, no self-assessed amount when the export leaves those lines out.
- The « Options <platform> » line the server writes from a platform statement is now recognised by its label once stored: correcting the statement lowers or raises that one line instead of duplicating it or turning it into a fake gift.
- Submitting the platform statement unchanged on a stay whose stored brut no longer reproduces its price is refused (409) instead of writing the engine's drift into the paid solde.
- A platform statement typed after the payout that moves the option lines now re-captures the received solde's frozen split, so the options leave the rent account in the journal.
- The platform statement written after the payout keeps the « Hébergement » sale line in step with the final price it moved.
- **« Options proposées » — the row says what the save does** (spec `site-outside-resource-booking.md` rule 36, loop r1 R9). The settings payload carries the whole sentence of each row: « Retirer pour enregistrer. » ends it only when the save would refuse the row (an article the engine does not sell outside a stay, or one gone from the catalogue); an archived or unpriceable article is only told it is not offered. A deleted article is named « Article supprimé » instead of `resource:3`.
- **Nightly plugin-removal matrix is green again** (spec `plugin-removal-resilience.md` rules 24-26, loop r1 R2). The cells and the sweep run with a fixed `GIFT_VOUCHER_PEPPER` (the seed issues vouchers, so gift-vouchers refused to register in every cell since 2026-11-24); the static guard now covers a plugin read per test instead of per file, and follows an id held in a constant; `gift-voucher-sdk`, `build-plugin-packages-floor` and the price-gate suites skip without the plugin they read (`website-booking`, `airbnb-intake`, `school-holidays`); the toggle sweep expects `REQUIRED_BY` first and a plugin's own blocker once its dependants are off.
- **« Solde reçu » names the plan's amount and is not sent by hand on an unpaid stay** (online-payment-notices rules 9-10, C4 + R16). The receipt of a plan's last échéance said « 0 € »: it now names what the plan collected (new token `balanceReceivedAmount`, default FR/EN bodies migrated when still unmodified). A manual « Solde reçu » on a stay whose balance is open is refused (preview and send). +5 server tests.
- **« Reste de l'échéancier » only on a closed plan, before and after its last payment** (rules 63, 65, C14). A price rise on a fully paid open plan reads as the plain « Complément d'arrivée » in the engine, the fiche, the SAS and the J-2 mail alike; a closed plan (every installment pinned) keeps its rest's name once fully paid. Amounts unchanged. +9 server tests.
- **A hand-set arrival complement can no longer swallow a closed plan's rest** (rules 62, 67, C6). Typing the last installment under a fixed complement, fixing a complement on a closed plan with a rest, or raising the price under a fixed complement answers 409 `COMPLEMENT_OVERRIDDEN`; money received at another amount clears the fixed complement instead (the rest wins). +9 server tests.
- **Plan guards cover the caisse interne, the acompte take-back and « Sans acompte »** (rules 64, 68, C10). Beside a plan, ticking the caisse-interne acompte/solde, taking a collected acompte back (untick, voucher undo) and saving the fiche with « Sans acompte » over a collected acompte answer 409 `INSTALLMENTS_IN_PLACE`. +5 server tests.
- **Platform stays collected above their price: reading and report** (reservation-refunds rule 38 reading, prod-data-4). The engine never asks a platform stay's line twice (replay test); a complement collected above what the stay then asks stays on the books and is listed by a read-only report for the operator. +2 server tests.
- **Installment plans book what they cover** (rules 61, 66, loop r1 C5). The accounting split of an installment leaves out what the acompte beside the plan already booked and settles the rounding cents over the whole plan; what the plan does not cover (a closed plan's rest, or the rise of a fully paid plan) books on the buckets its installments have not booked — a dinner added later lands on the dinner (70600010), and a later refund of it leaves no 706 account negative. Stored splits are not rewritten. +6 server tests.
- **No more silent 0 € acompte** (editable-deposit-amount rules 10-12, prod-data-3). An acompte typed above 0 on a property with no acompte is refused with the reason — on a save, on a creation and over a 0 € acompte ticked collected — and a paid full link no longer ticks a 0 € acompte. The Neat scan counts « no acompte to collect + solde paid » as engaged (plugin neat 1.3.7). +7 server tests.
- **Merchant card back: the printed offer link is no longer cut.** A long link (a 60-character slug on a long domain) takes two lines instead of ending with « … », breaking after a « - » or « / » rather than inside a word (gift-vouchers 1.10.2).
- **Guest e-mails, dark mode:** the logo tile no longer overflows its column and the night logo is capped at 56 px on a phone, like the day one.
- **Printing a voucher is audited.** The PDF of a voucher and its print sheets add a « Code affiché » movement with the author, as « Afficher le code » does (gift-vouchers 1.10.2).
- **E-mail templates: « Automatique » names the real moment.** An event-triggered template (« Solde reçu », « Confirmation de réservation ») reads « envoyé quand le solde est payé en ligne » instead of « part seul à 08:00, à sa date ».
- **« Mon bain »: a payment refused after confirmation gives the voucher back.** A remainder paid with the wrong amount, for a changed slot or a cancelled voucher is flagged « à rembourser » and the slot and the voucher are released at once, instead of leaving the voucher at 0 (gift-vouchers 1.10.2).
- **Voucher period hint:** the « Semaine » choice now says public holidays (and their eve, in the evening) are priced as the week-end (gift-vouchers 1.10.2).
- **The session tunnel is English on an English page** (`site-english-version.md` rule 59). 54 strings of the session block, the gift-voucher block and the admin pages had no English in the connector's catalogue (« Choose a time » sat beside « Réserver une séance »); the guard now reads every block of `GF_Blocks::BLOCKS` and the shared scripts. Connector 1.27.1.
- **Site tunnels: « Les conditions ont changé » is no longer a dead end** (`site-outside-resource-booking.md` rule 39). The refusal of the session confirmation, of « Mon bain » and of the voucher order names the terms version in force (`details[0].currentVersionId` / `currentVersion`); the connector adopts it, unticks the box and keeps the server's sentence, so the second attempt carries the new id instead of the outdated one forever. +4 server tests, +2 client tests. Connector 1.27.1.
- **Plugin `hourly-resources`** — The session confirmation names the current terms version when the visitor's is outdated.
- **Plugin `gift-vouchers`** — The voucher order and « Mon bain » confirmation name the current terms version when the visitor's is outdated.
- **Session tunnel touch targets** (`site-outside-resource-booking.md` rule 40): « Retirer » and the duration / people steppers are 44 px at every width. Connector 1.27.1.
- Bath: the evening supplement of the arrival SAS and of guest-app orders follows the following-hours rates and the free hour — an evening already carried by the bath line is no longer billed a second time (+10 to 20 €), and the free hour placed across 20:00 owes its evening once (loop r2, R2-2).
- Guest app: an offered bath hour already placed on a stored session, or taken by an earlier session of the same order, no longer counts as a rank skipped, so a bath ordered after held hours is no longer billed 10 € too much (loop r2, R2-10, R2-2).
- Guest app: a bath ordered right after the hours the stay already holds continues their ranks, so its first extra hour is billed at the following-hours rate instead of restarting at the first-hour rate (loop r2, R2-10).
- Tests: the quantity-path suite no longer crashes at load when `hourly-resources` is removed, and a static guard refuses any test file that uses an `optionalPlugin` binding at its top level without a guard (loop r2, RR2-11).
- Bath: an hour added to a bath line already sold is billed at the following-hours rate, like the same duration on a new stay, and an hour removed gives back what it would cost new instead of the line's average; reservation fiche, arrival SAS, planning card and sales all follow (loop r2, R2-1).
- "Créer un devis" from an unsaved stay fiche no longer carries the placed bath sessions (the sold hours stay), and the sessions picker is the only line contribution hidden on a devis: the stock warning still shows.
- The fiche save now sees the bath slot a site visitor or a « Mon bain » recipient holds for 15 minutes while paying: placing a session on it is refused, so the visitor who paid is no longer refunded for a slot taken meanwhile.
- A save of a stored stay (platform statement, mail intake, discount, dates, party) no longer drops a sold line whose article the lodging stopped offering: the line keeps its sale price and the arrival complement keeps asking its money. A NEW line of such an article is still refused.
- Guest app: Leaflet's CSS is imported by the entry instead of the map chunk (an offline map load no longer blanks the app or leaves an unstyled retry), `isChunkError` also matches « Unable to preload », and the bath page clamps the extra hours to 1 when the held hours drop to 0 and clears a stale refusal banner on any selection change.
- « Écarter comme doublon » now refuses a copy that holds a present or future night its keeper does not (409 `COPY_LONGER_THAN_KEEPER`), so no night goes back on sale; set-aside and restore also notify the plugins (Google Calendar, guest app).
- After the payout, « Options (relevé) » on a platform stay with no host amount is refused (409) instead of raising the price and the received solde; the drifted-stay refusal now says how to get out (a different host amount, or unlock the fiche).
- Tests no longer turn red with the calendar: the English-answers voucher test asks for a day inside its own clock's horizon, the hidden-tax data-check test anchors its stays on a month, and the bath conflict test also runs under a pinned Saturday and 11 November. The toggle sweep writes the Google Vacation Rentals seed back before each group holding it (shard 2/2).
- The three `package-lock.json` root versions follow `package.json` (they were stuck on 4.2.0); the release skill bumps them with it and a test guards them.
- A save of a stay with a closed installment plan and a hand-set arrival complement is no longer refused (409 COMPLEMENT_OVERRIDDEN) when it moves no money: the guard now reads the quote the save stores, and a save that changes no pricing input keeps the plan's stored target.
- The installment plan card no longer prints « Reste à régler à l'arrivée » once the closed plan's rest has been collected.
- Gift vouchers: the merchant card back prints a long « Vous avez reçu cette carte ? » link whole (three lines) instead of cutting it with « … ».
- Gift vouchers: the voucher detail is read again after « Télécharger le bon » and after a print, so the new « Code affiché » row shows without a reload.
- Email templates: the 7 payment-request emails and the cancellation notice show their fixed send mode with a sentence (« Manuel (demande d’argent) », « À l’annulation ») instead of an « Automatique » switch that does nothing or is always refused; a cancellation-notice mode change is refused with its own message.
- Gift vouchers: the English voucher mail writes the validity and the recap date in words (« 15 February 2027 ») instead of raw ISO.
- J-7 reminder: a stored template that still says « séance de bain nordique offerte » is rewritten to « votre séance de bain nordique » at startup (idempotent, that exact phrase only).
- The arrival SAS no longer bills again the evening of a bath ordered in the guest app after the hours the stay holds: the rest line stores its rank origin (`reservation_resources.rankAfterMinutes`), read by the SAS credit and supplement, and re-attached when the SAS rewrites the sessions.
- A legacy OFFERED bath line (billed units gross of the free hour) no longer earns a phantom evening credit: its offered hour placed from 20:00 owes the evening again.
- Migration: nullable column `reservation_resources.rankAfterMinutes` (idempotent, no existing row changes).
- Bath page: when a held hour is lost under the page (e.g. 2 h to 1 h after a refusal), the count and both picks hold and the stale refusal banner clears.
- Guest app: the map's font rules now win over Leaflet's stylesheet (import order).
- **« Transformer en devis » on a platform or paid stay with bath sessions now says why the stay is locked** (platform / already paid) instead of asking to remove the sessions first (spec `devis-accept-to-reservation` rule 12).
- **Changing a stay's platform no longer re-prices a paid or past stay.** A save that changes « Plateforme » on a started stay, or one with money collected, is refused (409 `PLATFORM_CHANGE_MOVES_PAID_MONEY`, nothing written) when it would move the price, the tourist tax or a paid amount; a money-neutral switch and an unpaid future stay behave as before (spec `reservation-save-keeps-pricing` rule 22).
- **« Détail de la vente » no longer lists more than the stay costs** when the stored plan is short of its lines: the difference reads as plan lines collected at the arrival, not an extra « Complément d’arrivée » line (spec `pricing-components` rule 126).
- **« Rétablir » on a duplicate set aside now judges its bath sessions** (409 `RESOURCE_SLOT_TAKEN` when a slot was taken meanwhile), and the « copy longer than its keeper » refusal prints its dates as dd/mm/yyyy (spec `calendar-property-parity` rules 33-34).
- A sale, an offer or a removal of a line on a stay with an instalment plan no longer rewrites the plan's target to 0 (nor zeroes unpaid instalments): the plan bucket is read as the plan's target plus the collected acompte.
- The operator's manual send of the site quote is judged like the automatic one (the preview shows the refusal and disables « Envoyer »: reservation, already handled, taken dates), writes the mail in the language of the request, and mints a payment link only when the text sent carries it; the amount the link charges is written beside it.
- The 30-day purge of untouched site requests no longer deletes a request whose quote-mail payment link is still open, withdrawn with its deactivation owed, or expired and not yet read after its end; a quote the operator sent by hand is no longer rewritten by a new request nor purged.
- Spec and text sync: the English site-quote recap labels, the auto-send exception count, site-quote-email rule 18, devis-accept-to-reservation rule 11 tests, and the SDK rule 59 version.
- Gift vouchers: on an English page the time-band sentence reads « Day session, from 11:00 to 20:00. » (the block capitalises the first letter of the sentence) instead of « Session in the day, … » (WordPress connector 1.27.2). The `gift-voucher-plugin` rule 1 test now asserts the pepper inside the callback, so it passes with `GIFT_VOUCHER_PEPPER` set.
- A session lengthened in the arrival SAS keeps its « Démarrer » tick (the move lock stays), a save that removes a free session no longer hides the move of a ticked one, and the SAS recap says why a lit bath cannot be moved.
- A save that removes a locked bath session and brings any new session is refused as a move, even when a free session is removed in the same save: a bath lit by its ignition time alone can no longer slip through (the operator removes, then adds, in two saves; `specs/resources/resource-ignition-task.md` rule 9).
- A bath ordered in the guest app after the hours the stay holds no longer stamps the held line with the order's rank origin once the arrival SAS has merged the sessions: moving the blocks later no longer makes the next commit bill the evening less than announced.
- Programming the bath: after a slot refusal, the page no longer pre-sets a paid hour for held hours lost at the same time, and keeps the « slot taken » message until the next pick.
- A payment received for the amount of a withdrawn link no longer leaves open the link of another installment whose amount has just changed.
- « Détail des ventes » no longer lists a closed installment plan's rest a second time as « Complément d'arrivée »: the lines now add up to the stay total.
- **« Rétablir » beside its keeper forgives the keeper's bath slot** (calendar-property-parity.md rule 34): a set-aside copy holding the same bath session as its keeper comes back with the pair flagged « Conflit de dates »; a third stay on the slot still refuses (409 RESOURCE_SLOT_TAKEN).
- A line discount sent in an unknown shape is now refused (400 `INVALID_DISCOUNT`) instead of silently removing the existing discount (`pricing-components.md` rule 127).
- Deleting a refund on a duplicate set aside is refused (409) like creating one, and the platform-penalty deletion checks the stay id (`calendar-property-parity.md` rule 35).
- A voucher added by an in-place website request now withdraws the payment link the quote e-mail sent at the un-reduced amount (website-booking 1.10.2); the guest can no longer overpay from the mail.
- The quote e-mail link is judged by what « Payer » charges for every re-pricing (website request or operator save): a link already at the voucher-reduced amount stays valid, a retirement the provider cannot confirm still cancels it locally and is retried by the poll, and the other link type is retired explicitly. SDK 2.41.0 (`siteQuoteMail.retireMismatchedLinks`).
- The automatic quote mail of a website request: when several requests from the same address are waiting, only the most recent is sent (the superseded ones are logged « Non envoyé », nothing is minted or queued), so a visitor who corrects their dates gets the quote they want. The per-address cap stays per literal address (plus-tags and catch-all domains documented as accepted). Spec `site-quote-email` §4.1, §5, §7 brought back in line with the no-retry clock.
- Test suite: the accepted-tax data-check test no longer goes red on 20 days of every year (its two stays are anchored on one month).
- Test suite: the formula guards of `no-duplicate-formulas` skip build outputs (`dist`), so the server suite stays green in a checkout that holds a guest-app build.
- Tooling: a plugin removal cell run from a normal clone gets a `.git` file pointing at the source, so `plugins-bundled-admit-release` no longer fails there.
- Guest app 1.8.5: the « Changer une séance » refusal (session being lit) now shows right above the tapped card instead of at the top of the home, and is dropped when `/me` is re-read.
- A price drop on a part-paid instalment plan is now spread over all unpaid floating instalments, like a rise, so a drop then an equal rise restores the instalments exactly, unless a row was held at the 1 € floor.
- Fixed: the fiche's occupancy hint no longer refuses a turnover next to a « Bloqué seulement » property of a privatization; the held occupancy row carries `occupied` and the hint adds no cleaning window for `occupied === false`, like the server.
- A privatization's held properties now count in every conflict judgement outside the fiche save: approving an iCal date drift and setting a duplicate aside keep or set the "Conflit de dates" flag, and the fiche's occupancy hint lists the held stays.
- The refusal of a platform switch on a paid stay that is not a platform sale (direct, Lodgify) no longer points to a correction path that does not exist.
- A domain-privatization plugin with a privatization still to come can no longer be deactivated or uninstalled (409 `PRIVATIZATIONS_UPCOMING`): its non-lead properties would have gone back on sale on every channel.
- A privatization devis keeps the lines of an article only the former lead offers when the lead flips (rule 17bis now holds for a devis too).
- The privatization quote route's accommodation total follows « Remise € » and a discount on everything for a reservation body, so it equals the stored price for every discount form (no sold line); a devis reads only « Remise % » on the nights, so its announced price follows that one form. The plugin requires SDK 2.44.0.
- Changing a privatization's lead property (the largest one switched to « Bloqué seulement ») keeps its locked prices on a devis and a reservation instead of re-pricing the whole domain at today's tariff; the fiche's price preview now reads the same lock as the save, and a line of an article only the former lead offers is no longer dropped by the flip.
- A privatization devis with a « Remise % » now prints discounted rows on its PDF (and in the site-quote mail attachment), so rows + tax equal the stored total; the quote route's `total` follows it for a « Remise % » on the nights.
- A privatization's default arrival and departure times no longer bill an early arrival or a late departure; a real early arrival or late departure is priced from the lead property's night, and neither inflates the base of a percentage tourist tax.
- Domain privatization: the baby-bed stock of a privatization is judged over the global stock plus the scoped stock of every occupied property of the event (it was the lead property's only); a property added to the establishment after the booking stays out of a save that names it.
- Domain privatization: converting a devis and « Rétablir » of a set-aside copy now judge the baby-bed stock over every property of the composition; a plain stay turned into a privatization is judged on the other properties it names, blocked-only included.
- Domain privatization: a paid privatization devis converted over a stay of a non-lead property is now flagged as a conflict, « Rétablir » of a set-aside privatization is refused while a property of the event is taken, baby beds placed are judged against the « Lit bébé » stock, a save without composition re-stores the per-property rows, and switching a property to « Occupé » is judged again.
- Deleting a converted privatization devis now judges its single-payment promise with the plugin's balance delay, the one the pricing engine reads, instead of the lead property's.
- While the domain-privatization plugin is off, the installment-plan gestures (create, resize, remove, amounts, dates) and the arrival SAS commit are refused (`400 STAY_COMPOSITION_UNAVAILABLE`) instead of re-pricing a privatization as a one-property stay; a payment is still recorded without restating the stored arrival complement.
- With the site-quote template in manual mode, a website quote request is queued in « Emails à envoyer » at its own due time instead of waiting for a newer request of the same address.
- The English devis PDF of a privatization now reads « Estate privatization », « Entire estate » and « Extra bed »; the « Emails à envoyer » list and the e-mail history show « Domaine entier » for a privatization, like the other lists.
- The guest-sequence simulation (« Envois à venir ») and the manual-compose reservation picker now name a privatization « Domaine entier » instead of its lead property.
- Privatization: an extra bed created from the fiche or from the placement suggestion now prints « Extra bed » in the English devis PDF (its default label is no longer taken for a typed one).
- The English devis PDF of a privatization now takes its English words (title, property label, default extra-bed label) from the plugin's own display instead of a French-to-English map in core; the « Quand ? » example of the template editor names a privatization like the other lists.
- Site quote mails: a newer request from the same address that can no longer be sent (dates taken, converted, expired, deleted) no longer makes the older, still bookable quote be given up; the older one is sent instead.
- Guest mails of a privatization now name the stay « au domaine » (« the estate » in English) instead of the raw « le domaine », in subjects, bodies and stay paragraphs.
- Test suites: the privatization tourist-tax report test, the far-year resource-booking fixtures (weekend-proof from 2028) and the privatization E2E event (inside the booking horizon) no longer depend on the day the suite runs; the client initial-JS budget gains 1 kB for the CI/local measurement gap.

### Migration
- `balance_received_amount_v1`: the shipped « Solde reçu » bodies (FR/EN) are rewritten to the new `balanceReceivedAmount` token only when still exactly the previous default; a reworded body is left as it is.
- `reservations.installmentsClosed` (new column, default 0): whether the installment plan is closed, backfilled once from the stored installments; no amount changes.
- Migration: at startup, the stored J-7 reminder template (`arrival_reminder_7d` only) has « votre séance de bain nordique offerte, » rewritten to « votre séance de bain nordique, » (and « your complimentary nordic bath session, » to « your nordic bath session, » in the English body). Idempotent, those two exact phrases only; a no-op in production, where the template was already edited.
- **Outside-booking ignition task**: the hourly-resources plugin adds the nullable `resource_bookings.ignitionDoneAt` column (migration `resource_bookings_ignition_done_v15`). No data is written: existing bookings start unticked.
- New nullable column `reservations.touristTaxMissingAcknowledgedAt` (additive, NULL for every existing stay: nothing changes until the operator accepts a stay).
- `resources.equipmentArticleRef` (TEXT, NULL) and `resources.equipmentIncludedExternal` (INTEGER, default 0) and `resource_bookings.peopleLocked` (INTEGER, default 0) are added on startup; every default reproduces today's prices, no existing row changes.
- **Site quote e-mail**: the website-booking plugin creates the table `site_quote_mails` (one row per devis waiting for its mail); `payment_links` gains a nullable `origin` column (`site-quote-mail` for the link that e-mail mints). Existing devis get no mail (no back-fill). On a brand-new database the one-time « per-template sending » migration still sets the new template to `manual`, as it does for « Solde reçu ».

## [4.9.0] - 2026-11-28

### Summary
- Appli séjour : « Itinéraire » ouvre directement la navigation, sans choisir d’application (Google Maps, ou Plans sur iPhone sans Google Maps).
- Appli séjour : dans « Pratique », une borne de recharge seule a sa propre icône, distincte des stations essence.
- Appli séjour : programmer un bain offert affiche enfin les conditions générales à lire et cocher ; la réservation était refusée sans elles.
- Bons cadeaux : le recto garde les proportions du visuel (plus rien de rogné en haut ni en bas) et le prix « à partir de » devient un médaillon sapin.

### Changed
- Gift vouchers: the « à partir de » price on the merchant card's front is a round fir medallion at 60 % opacity with white text, instead of a white rounded label that echoed the logo's frame; the campaign editor's miniature shows the same medallion.
- Guest app: « Itinéraire » opens navigation directly, with no app chooser and nothing remembered. Android and others open the Google Maps directions link; iPhone and iPad try the Google Maps app, then Plans, then Google Maps on the web. The server sends `links: { google, googleApp, appleApp }` for « Pratique » places and booklet `place` blocks (`mapsUrl` and the Waze and `apple` links are gone).
- Guest app « Pratique »: a fuel place that only offers electric charging is drawn with a charging-station icon (the server sends `glyph: 'charging'`); places selling petrol or diesel keep the pump. Guest app 1.8.0.

### Fixed
- Gift vouchers: the front of the merchant card, of the voucher PDF and of the print sheets keeps the visual's proportions — it covers the 105 × 148 mm trim instead of being enlarged by 5.7 % to cover the bleed (which cut about 4 mm off its top and bottom); the 3 mm bleed mirrors the visual's edges.
- Guest app: scheduling the bath at 0 € now shows the terms owed (checkbox and « Lire ») above the button and sends `acceptedTerms`; before, the order was refused with `TERMS_NOT_ACCEPTED` and the guest could neither read nor accept the terms. A changed version (`TERMS_OUTDATED`) re-asks the quote.
- Guest app booklet source (`scripts/guest-app-livret`): the arrival page no longer says the gate does not close by itself — it closes on its own; the page now only points to the « Portail » tile — and the departure page no longer asks to close the gate. Domaine Solio's published booklet was corrected the same way in the Studio.

## [4.8.0] - 2026-11-27

### Summary
- Bons cadeaux bain : semaine, week-end ou les deux, validité de 3 à 24 mois, et impression de 1 à 8 cartes par feuille A4.
- Un bon bain s’échange sur n’importe quel créneau selon sa valeur : inclus, supplément affiché, ou boisson offerte si le créneau coûte moins.
- Les prix du bain se saisissent tous dans « Prix », semaine et week-end ; le prix propre à un logement disparaît, le tarif du bain s’applique.
- Vérifiez les tarifs extérieurs du bain après l’installation : une 1re heure extérieure à 0 € n’est plus vendue.
- Les e-mails aux voyageurs portent votre logo et vos couleurs (Paramètres › Emails & notifications, logo de nuit dans Établissement).
- Appli séjour : un lien de démo fait parcourir un séjour fictif complet sans rien enregistrer.

### Added
- **Week and weekend bath vouchers** (spec `gift-voucher-week-weekend-and-print.md`, 2026-11-27, connector 1.27.0, SDK 2.38.0, hourly-resources 1.13.0, gift-vouchers 1.10.0). The outside grid of an hourly resource gets a weekend set (Friday from the evening switch, Saturday, Sunday, public holidays and the evening before one); a bath campaign sells the week, the weekend or both and the giver chooses inside it, the period frozen on the voucher (`contents.resource.period`, « · semaine » / « · week-end » in its title). The validity is picked from 3, 6, 12, 18 or 24 months, on a campaign, on « Nouveau bon » and for a hand-made voucher. Held by new suites on the server (the period redemption, the booking-pricing invariant harness with a negative control per invariant, the back, print and migration suites) and on the client.
- **Redeeming by value on any slot.** Every slot is offered to a bath voucher and tagged against its value: « Inclus », « + x € » (a named supplement: soirée, week-end, soirée week-end, or créneau when neither explains it), « Inclus · boisson offerte » for a cheaper slot (a 0 € line from the option set in the plugin settings, the gap traced as « Écart de créneau »), « Inclus · 2 h + boisson offerte » for an evening-weekend voucher on a free day-week slot (a 0 € « Heure offerte » line; « Inclus · 2 h » — tag `twoHours` — when no drink option is set). The slot is listed with its doubled end, the offered hour survives a remainder paid online, the added time is offered only within what fits after it, and the confirmation refuses (`RECAP_CHANGED`) rather than silently dropping the hour if the slot changed since the recap; when the recipient adds time its price shows next to the gift (« + 45 € · boisson offerte »).
- **Redrawn card backs, price on the merchant card and print sheets.** Both backs are redrawn on white (the website draws the same back; a voucher's back is drawn at its own smaller sizes so « Valable jusqu'au », the contents with their period and the message always print, the contents' first item losing its name before its period); GuestFlow and the WordPress connector update in either order (`/offer` keeps sending the 4.7.0 back under `back.layout` / `back.texts`, the new one under `back.design`; a public request without `period` gets the cheapest). The merchant card's front carries « à partir de » and the campaign's lowest price in the corner chosen per campaign; « Imprimer… » lays 1, 2, 4 or 8 cards per A4 sheet two-sided, or 1, 2 or 4 pairs to fold (fronts cropped like the single card, each picture embedded once, crop marks 3 mm from the edge at every cut line, backs turned half a turn with « De haut en bas »), with a live preview and the server's sentence (`print-layout` and `print.pdf` endpoints for a campaign and a voucher).
- **Plugin `gift-vouchers`** — Week and weekend vouchers, a validity menu, redemption by value, redrawn backs, the front price and print sheets.
- **Plugin `hourly-resources`** — The weekend grid, every price explicit and entered in « Prix », every session priced through the engine with its real date.
- **Plugin `guest-app`** — **Demo mode** (spec `guest-app-demo-mode.md`). Studio › Réglages › « Lien de démo » gives one link (QR, « Copier le lien », « Ouvrir », « Régénérer le lien ») that opens the guest app on a fictitious stay, « Camille », 2 adults: any enabled lodging, before arrival, during the stay or after departure, switched from a « Démo » bar. The whole journey is tried (cart, bath slot, order, both payment choices, gate with a fictitious keypad code, simulated lights, real readings) and nothing is written: no reservation line, planning hold, payment link, stock count, push or e-mail. The simulated orders are kept in memory for the demo's life and shown in « Mes commandes » with a « Démo » chip. +40 server tests, +15 guest app tests, +4 studio tests.
- **Guest emails wear the house's identity** (spec `guest-email-branding.md`, 2026-11-27). The HTML part is now a white letter on a page colour: the company logo (inline, never loaded from the network) centred above the sender's name and a thin accent rule. Paramètres › Emails & notifications gains « Couleurs des e-mails » (page, accent, links — `#RRGGBB`, an unreadable link colour is refused with its contrast ratio) and Paramètres › Établissement an optional « Logo sur fond sombre » (`POST/DELETE /api/settings/logo-dark`). Readers in dark mode get a warm night variant instead of the near-black one; without a night logo the day logo sits on a white tile. The `text/plain` part is unchanged. `guestEmailMessage` is now async. +23 server tests, +7 client tests.

### Changed
- **Every price of an hourly resource of the planning is explicit and set in « Prix »** (spec `gift-voucher-week-weekend-and-print.md` §3.A). The guests' and outside grids (week and weekend, first hour and following hours) are entered in the section « Prix » of the resource panel, contributed by the `hourly-resources` plugin (new `resources.priceFields` slot, `ctx.resourceValidator`, SDK 2.38.0); « Horaires » keeps hours and planning settings. No price falls back to another: an outside first hour at 0 is not sold, an empty following-hours field no longer means « same as the first hour », « Prix par logement » keeps only « Heure offerte par logement » (a `per_hour` resource with no planning card keeps « Prix de base » and its per-lodging prices). `outsideOffer.quote` and the public session check price through the engine's standalone-sale quote, with the real date.

### Fixed
- **Plugin `hourly-resources`** — An outside session booked at the planning (« séance hors séjour ») off the slot grid was billed at the guests' flat day rate (a Sunday 13:00–14:30 outside booking cost 45 €): a new or moved one is now priced by the hourly engine with its real date, week or weekend, any start and duration, cut where the price changes. A booking already stored keeps its figure and its way of pricing until it is moved.

### Migration
- **Plugin `hourly-resources`** — `resource_bookings.engineRated` (migration v14, nullable): the fact that a booking is priced by the one engine path with its real date. Every booking of before is left empty and keeps its stored figure and its way of pricing through any save that does not move it (a notes-only save of an off-grid outside booking keeps its 45 €); a booking made or moved afterwards is engine rated, so the fiche preview, the stored total, the visit's session line and the invoice agree. Migration v14 only adds the column and writes no figure.
- **Plugin `guest-app`** — Plugin tables only, no core table: new `guest_demo_links` (the demo link, token encrypted + hash) and two nullable columns on `guest_sessions` (`demoLinkId`, `demoMoment`). The origin CHECK of `guest_sessions` must allow `demo`, so the table is rebuilt inside the migration with every row copied; existing sessions are untouched.
- **Guest email branding** — four nullable `TEXT` columns on `app_settings`: `companyLogoDarkPath`, `emailColorPage`, `emailColorAccent`, `emailColorLink`. NULL means « no night logo » / Maison's default colours (`#F8F5EF`, `#C99038`, `#2F5D46`): existing instances change only in layout (a white card, light variant) until colours are set. No data is rewritten.
- **Hourly resources — explicit prices** (migration `explicit_hourly_rates_v13`, idempotent, logged), for every hourly resource of the planning (a `per_hour` resource with a planning card). Each empty following-hours rate takes its first-hour rate; each outside first-hour rate at 0 or empty takes the guests' rate it fell back to — a resource sold outside only (one that is not keeps its week columns, and a lodging with no stay on it is still priced at the guests' live rate); the four weekend columns copy the week columns wherever those are set and the weekend value is empty, a captured weekend value is never overwritten; and a per-lodging price on such a resource is dropped (the log names the lodging and the price) — a `per_hour` resource with no planning card keeps its per-lodging prices. The migration has not shipped in a release: its scope is the one above from its first run. A lodging whose own price on the bath differed from the bath’s grid now pays the grid. Gift voucher campaigns get `periods` (both) and `frontPricePosition` (bottom right), their validity snapped to the nearest of 3, 6, 12, 18, 24 months (`gift_voucher_week_weekend_v5`).

## [4.7.0] - 2026-11-26

### Summary
- Un séjour vendu par une plateforme s'enregistre toujours : durée, jours d'arrivée et capacité hors règle deviennent une simple information.
- Le délai d'annulation après l'échéance du solde commence à 1 jour : 0 jour est refusé.
- Site : la carte du bon cadeau prend toute la largeur du formulaire sur téléphone (connecteur WordPress 1.26.1 à installer).
- Site : Safari ne place plus le curseur dans le champ du code de bon au chargement de « Réserver une séance ».

### Changed
- Property « Paiement & caution »: the cancellation delay after the solde's due date now starts at **1 day** (0 is refused, « Entre 1 et 60 jours. »), so a stay is never proposed for cancellation on the very day its solde falls due (spec `settings-input-guards.md` rule 10, 2026-11-26).
- **Reservations**: a stay sold by a platform (any channel but direct, Lodgify included) is always saveable: the minimum and maximum nights, the changeover days and the guest capacity no longer block it. The « Séjour » section states the broken rule as an information line (`quote.stayRuleNotes`), and overlap, beds, resources and the past-stay lock still refuse. A save that moves neither the dates, the property nor the party never re-judges those rules, whatever the channel; a direct stay that moves them keeps the « Forcer l'enregistrement » dialog. See `specs/reservations/platform-stays-always-saveable.md`.

### Fixed
- **Gift voucher card on a phone:** the card preview on the « Offrir un bon cadeau » page is as wide as the form (up to 420 px) instead of 180 px (WordPress plugin `guestflow-booking` 1.26.1).
- **Gift voucher card frame:** the card's root class is now `gf-vcard`, so a site theme's generic `.gf-card` frame (white box, padding, shadow) no longer applies to it.
- **Session block — no stolen focus** (spec `site-outside-resource-booking.md` §3.I rule 38). Safari no longer leaves the cursor in the gift voucher code field of « Réserver une séance » on page load (connector 1.26.1).

## [4.6.0] - 2026-11-26

### Summary
- Séjours plateforme : le bloc se remplit avec le relevé hôte (location et options) ; au démarrage, le brut des séjours existants est recalculé au centime près.
- Comptabilité : chaque plateforme a un régime de TVA (France, UE, sans TVA) qui propose le compte de commission et autoliquide la TVA des commissions UE.
- Chaque paiement en ligne est annoncé (push, e-mail, accueil) et le reçu « Solde reçu » part seul au client, repassable en manuel dans Emails.
- Échéancier : la dernière échéance se saisit, le reste passe au complément d'arrivée, et un acompte déjà perçu n'empêche plus de le créer.
- Appli séjour : nouvelle carte « Pratique » des commerces, services et points de collecte autour du domaine, à remplir dans le Studio.
- Site : bon cadeau en recto/verso, prénom et nom du bénéficiaire, et les options de séance reprennent la liste « Options proposées ».

### Added
- **Commissions follow the platform's VAT regime** (spec `platform-host-statement-and-commission-vat.md`, 2026-11-26). *Comptabilité › Plateformes* replaces the « TVA déductible » box by a « Régime de TVA » per platform — France (20 % deductible), UE (autoliquidation) or Sans TVA — and choosing one proposes its commission account (`62260500` / `62260300` / `62260600`, three roles of the plan; a typed account is never overwritten). The export self-assesses the VAT of an EU commission (two lines: `44566200` deductible, `44520000` due, switchable by `reverseChargeLines`), shows it in *Synthèse › TVA*, and writes a « Code TVA » in a new last column of the CSV (`TI` / `TN` / `TR` by rate of a sale, `INTRACOM` on an EU commission, editable in the plan; no other column moves). The Mollie journal's fee account defaults to the no-VAT commission account `62260600`. « Revenu brut » becomes « Montant hôte » on platform rows.
- Guest app: new « Pratique » tile (« Essentials ») opening a map of the bakeries, pharmacy, butchers, grocery shops, tobacconist, post office, cash machine, fuel stations and waste points around the estate (Satillieu, Saint-Romain-d'Ay, Saint-Alban-d'Ay). Chips filter by category, a list view sits next to the map, each place opens a sheet with its hours (open / closed computed by the server at Paris time), its drive time from the estate, what can be dropped or which fuels are sold, and « Itinéraire » to Plans (Apple devices), Google Maps or Waze, remembered per device. « Me localiser » shows the phone's position without sending it anywhere. The places list is cached by the service worker, so the list and sheets work offline; only the OpenStreetMap tiles need the network (`img-src` of the guest app now allows `tile.openstreetmap.org`). Booklet buttons can target the page, on a given category (`{ kind: 'places', category? }`). Studio: a « Pratique » page to enter, publish and re-verify (12 months) the places, with the estate position as a setting. New table `guest_app_places` and setting `estatePosition`; guest-app plugin 1.6.0, `leaflet` added to the guest app. Spec: `specs/guest-app/guest-app-local-amenities.md`.
- Installment plan: the last installment's amount can be typed too. When no installment adjusts any more the plan is closed, and what it does not cover (« Reste de l'échéancier ») is paid with the arrival complement at once — on the fiche, in the SAS arrival step (the unpaid installments, then the complement with that line) and in the J-2 / arrival emails — booked on the accommodation like the auto-gap. A typed amount that would put the plan above the stay is refused; a price rise goes to the complement, a drop lowers it (and, beyond the plan and before any payment, frees the last installment). « Ajuster automatiquement » on the last row re-opens the plan; the card ends with « Reste à régler à l'arrivée ».
- Installment plan: a plan can be created or resized on a stay whose acompte is already collected (cash included). It splits what is left of the pre-arrival amount, the acompte keeps its amount, date and accounting entry and shows as a paid row on the card; a collected solde still refuses it.
- **Online payments announced** (spec `online-payment-notices.md`, 2026-11-26). Every online payment recorded on a stay — acompte, solde, full payment, échéance — tells the operator: a push on the new « Paiements en ligne reçus » channel (own toggle in « Notifications push »), an e-mail to the notification address, and a « Paiements reçus » subject on the home listing the last 24 hours, each line opening its fiche. A payment that already raises an alert (paid after cancellation, double payment, amount mismatch) keeps that alert only; a payment ticked by hand is not announced.
- **« Solde reçu » e-mail.** A balance paid online (or the last échéance of a schedule) sends the guest a receipt: the new default template `balance_received`, FR and EN, ships `auto` — the third named exception to the manual-by-default e-mail policy, granted by the operator; it can be switched to `manual` on the Emails page, then it waits in « Emails à envoyer ».
- **Devis converted by hand confirms the stay.** Converting a devis from its fiche now hands the new stay to the confirmation e-mail, whose own mode decides (sent at once when `auto`, otherwise queued). Converting twice, or a devis already confirmed by a payment, sends nothing more.

### Changed
- Gift vouchers: the website shows the voucher the buyer will receive, front and back. The card turns (Recto / Verso, « Agrandir »), turns to its back by itself while the buyer types « Pour », « De la part de » or « Un mot », and stays beside the form on a wide page. The back is drawn like the PDF's (logo, QR code, contents, names, message, code, validity) from what the public offer now sends (`back` on `/offer` and on the order status, `/gift-vouchers/logo`); the grey « Aperçu du bon » ticket is gone. After payment the same card shows the real code and QR code, and « Imprimer » prints both faces at 105 × 148 mm. WordPress plugin 1.25.0, gift-vouchers plugin 1.7.0.
- Guest app home: with more than six tiles, a phone (under 900 px) shows them as one endless row swiped with the finger (a part of the neighbouring tiles shows on both edges, repeats hidden from screen readers and the keyboard); from 900 px they sit on one line. Up to six tiles, the grid is unchanged. Spec: `specs/guest-app/guest-app-local-amenities.md` §3.E.
- Online payment: when a payment settles a bucket, the other open links of that bucket are deactivated at Qonto in the same pass instead of the next one (the next pass stays the fallback).
- **Platform stays are booked from the host statement** (spec `platform-host-statement-and-commission-vat.md`, 2026-11-26). The « Paiement plateforme » block takes the host side of the platform's statement in two figures — « Location (relevé) » and « Options (relevé) » — and never the guest total: the tourist tax and the fees the guest pays the platform are out of it. The option lines of the fiche follow « Options (relevé) » by themselves (a ménage left offered that the statement bills becomes paid, and the block says so). The « Taxe de séjour » box reads the statement by the platform's mode: informational where the platform keeps the tax, « versée avec le virement » where it reverses it — then GuestFlow's own tax stays the right one for `46710000` and the office declaration, and the gap with the platform's figure goes into the accommodation. « Calculer la commission » is host amount + tax paid with the transfer − transfer − acompte commission; under the block the server words the closing line, the tax gap, the commission's booking, a warning when the commission rate is more than one point off the platform's, and the few refusals. Gîtes de France, Airbnb and Booking intakes write the statement from their source (SDK 2.37.0: `ctx.core.reservations.touristTaxMode`, and `platformCommission` takes the platform's key). Airbnb moves to « nous reverse » after the release (an operator setting, not part of this change).
- GuestFlow is no longer released under the AGPL v3: from this version on, the code is proprietary and source available, all rights reserved — it may be read, not used, copied, modified or distributed, commercially or not, without written permission. Versions up to v4.5.0 keep the AGPL v3; the WordPress plugins stay GPLv2 or later.
- **Session page: a clearer recap and a voucher that fills the form** (spec `site-outside-resource-booking.md` §3.G, 2026-11-26, connector 1.24.0). The « Le créneau vous est réservé 15 minutes » notice under the button is gone (the hold itself is unchanged); before a slot the recap says « Choisissez un horaire », in red once the button is pressed without one; an accepted resource voucher lists everything it holds at « 0 € · inclus dans le bon » at once, then at the chosen slot; the recipient's first and last names prefill the contact fields (never the e-mail, phone or people). Where a voucher is ordered — the purchase block and « Nouveau bon » — « Pour » becomes two required fields « Prénom » and « Nom »; the printed voucher, the mails and the tunnel still name the first name only, and the list and detail in GuestFlow show both. `POST /public/v1/gift-vouchers/orders` and `POST /api/gift-vouchers` take `recipientFirstName` and `recipientLastName` (refusals `RECIPIENT_FIRST_NAME_REQUIRED`, `RECIPIENT_LAST_NAME_REQUIRED`), `use` answers both. gift-vouchers 1.7.0.
- **The site's session options are the « Options proposées » list** (spec `site-outside-resource-booking.md` §3.H, 2026-11-26, connector 1.26.0, SDK 2.36.0, hourly-resources 1.12.0, gift-vouchers 1.9.0). « Ajouter à la séance » on the website offers the resource's own suggested-articles list, in the operator's order: no second list, nothing to migrate. The tab « Proposés à l'arrivée » of Options et ressources is renamed « Options proposées » (the old link still opens it, and the settings search finds both names); each card says where its list shows (« Sur le site » for an activity sold online, « À l'arrivée seulement » otherwise) and each row shows its unit price. « Ajouter des articles » opens a search and a checklist grouped by category that stays open, so several articles are ticked in one pass; an article the engine does not sell outside a stay is listed greyed with its reason, and one already listed and now refused is drawn in warning (« … Retirer pour enregistrer. »). The save of a list for an outside customer refuses it (`PUT /api/settings/suggested-articles/:kind/:id` → 400 `ARTICLE_NEEDS_STAY`); `GET /api/suggested-articles/catalogue` takes `context=<kind>:<id>` and `all=1`. On the site each option now carries its unit and the engine's price for each quantity, computed by the same function as a voucher's add-ons (`utils/addOnPricing.js`), and the limit reads « N au maximum par séance ».
- Specs are grouped by domain (`specs/<domain>/<name>.md`) with an `INDEX.md` per folder and a root `specs/INDEX.md`, so a spec is found by reading two short indexes instead of a flat folder of 333 files. The audit that came with it deleted 27 obsolete specs (finished migrations, superseded or duplicated specs, implementation plans), moved 3 studies to `docs/rapports/`, folded the 21 HTML mock-ups into their specs, and corrected the specs that no longer matched the code.
- The `spec rules` CI job reads the domain folders, refuses two specs with the same name, and refuses a citation to a spec path that does not exist; `node scripts/rewrite-spec-paths.mjs` rewrites stale paths after a move or a merge.

### Fixed
- Installment plan on the fiche: the « fixé » mark no longer pushes the amount off the date's line, and an installment's actions are now icon buttons with a tooltip (« Envoyer la demande », « Copier le lien », « Marquer payée »); the row no longer overflows on a phone.
- A complement already perceived can no longer be re-dated through a crafted « caisse interne » request: it is refused like any other mark of a perceived bucket (409 `ALREADY_PAID`).
- Tourist tax declaration: a night leaves the declaration only once it is wholly refunded; half a night refunded no longer removes the whole night.

### Removed
- Finance summary: `totalPending` and `totalPendingHt` removed from `getSummary()` (read by no screen); the pending amount stays in the operational « Paiements en attente » tab.

### Migration
- **Migration — the recipient of a voucher in two fields.** `gift_voucher_orders` gains `recipientFirstName` and `recipientLastName` (TEXT NOT NULL DEFAULT ''); each existing order takes its `recipientName` as its first name and keeps an empty last name, `recipientName` stays readable as the first name, nothing is lost or reprinted differently.
- **Migration — platform brut re-based on the host amount** (spec `platform-host-statement-and-commission-vat.md` rule 4). Once, at the first start (`migrations`: `platform_host_statement_brut_v1`), the stored « brut » of every platform stay loses the tourist tax it held: mode « plateforme » with a filled box → `brut − box`; mode « nous reverse » → `brut − T` and the box takes `T`, the tax the engine subtracted on that row. Every stored price, schedule, tourist tax and accounting entry stays to the cent (a test re-prices one prod-shaped fixture per mode before/after); fees inside a historical brut stay. New columns: `reservations.platformOptionsAmount` (NULL on every existing row: no check on history) and `platforms.commissionVatRegime` (`hasVatOnCommission = 1` → `fr_vat`, else `no_vat`: exports stay byte-identical until the regimes are set, but for the new last CSV column).
- **Migration safeguards.** A stay whose tourist tax is frozen at 0 (priced while its platform kept the tax) is left exactly as it was, its tax box included; the stored sale figures of the stays the migration rewrites are written again; if the migration fails the server refuses to start rather than run the new semantics on old data.

## [4.5.0] - 2026-11-26

### Summary
- Une séance (bain nordique…) se réserve sur le site : créneau, personnes, options, paiement en ligne ou par bon cadeau.
- Chaque bon payé par un client et chaque séance réservée en ligne arrivent en notification et par e-mail.
- Une séance payée mais impossible à placer est signalée « Paiement à rembourser ».
- Le nombre de personnes d'une séance s'affiche et se corrige sur la fiche « Passage ».
- À régler après l'installation : « Personnes par séance au plus » du bain nordique (8).

### Added
- **Push and e-mail for every voucher sold and every session booked online** (spec `site-outside-resource-booking.md` rules 22-24, 2026-11-25). One shared push line « Bons cadeaux et séances en ligne » (`online-sales`) and an e-mail to the notification address announce a voucher paid by a customer (website or a payment link the team sent; never a voucher the team issued), every session booked from the website with or without a voucher, and « Paiement à rembourser » for a paid session that could not be booked. The e-mail does not depend on the push toggle. SDK 2.35.0: `ctx.pushChannel({ shared: true })` lets several plugins declare one channel (listed once while any is live), and `notificationService.notifyOperator` sends the push and the e-mail.
- **Book a session on the website, paid online or with a gift voucher** (spec `site-outside-resource-booking.md`, 2026-11-25). A new WordPress block « Réserver une séance » (shortcode `[guestflow_session_booking]`, connector 1.23.0) lets a visitor pick an activity sold outside a stay, its duration, the people, a date and a slot — each slot carries the amount of the whole session, every hour at the band it starts in — add extras, then pay online in full (the slot is held 15 minutes; the session exists only once the bank confirms, and a payment after the hold lapsed is booked if the slot is still free, else flagged « à rembourser »). The same page takes a gift voucher code: a resource voucher settles what it covers and only the rest is paid. `/<base>/utiliser` and `#bon=` lead to it, « Utiliser un bon cadeau » stays as an alias, the purchase page links to it. New public API `/public/v1/sessions/*`, `use/confirm` gains `people`, `firstName`, `lastName` and `use/slots` gains `dueCents` and `evening`. hourly-resources 1.11.0, gift-vouchers 1.6.0, SDK 2.35.0.
- **People per session** — a session carries the people declared at booking (informational, 1 to the resource's « Personnes par séance au plus », 20 when unset); shown and corrected on the « Passage » fiche, named in the planning tooltip.

### Fixed
- **The voucher card stands straight on the purchase page** (spec `site-outside-resource-booking.md` rule 20, connector 1.23.0). The 1° tilt is gone; the entrance keeps its fade and rise, and none under reduced motion.

### Migration
- **Migration — session people and website orders.** `resources.sessionMaxPeople` (INTEGER, NULL) and `resource_bookings.people` (INTEGER, NULL) are added, `gift_voucher_uses.people` too, and the plugin table `resource_session_orders` is created empty; every existing row keeps NULL, nothing is rewritten. After installing, set the nordic bath's « Personnes par séance au plus » (`sessionMaxPeople`) to 8.

## [4.4.0] - 2026-11-25

### Summary
- Bons cadeaux sur le site : un sélecteur « Votre cadeau » passe d'une campagne à l'autre, et le titre devient « Choisir son cadeau ».
- Temps en plus et options d'un bon de bain sont regroupés dans « Ajouter au bon », chaque ligne avec son prix.
- « Options à proposer » d'une campagne : des cases à cocher, la liste reste ouverte pour en choisir plusieurs d'un coup.
- Une option impossible à vendre hors séjour est grisée dans le catalogue, avec la raison, au lieu de disparaître de l'offre.
- Plugin WordPress 1.22.0 à installer sur le site pour profiter des changements des bons cadeaux.

### Changed
- Gift vouchers: the « Options à proposer » campaign list shows a checkbox before each option and stays open after a pick, so several options are ticked in one pass.
- Gift vouchers: the site catalogue heading reads « Choisir son cadeau » (« Choose your gift ») instead of « Offrir un séjour », which no longer fitted once bath vouchers were sold.
- Gift vouchers: the extra time and the add-ons of a bath voucher sit in one closed « Ajouter au bon » fold on the site's purchase block, on « Utiliser un bon cadeau » and on « Nouveau bon », each line showing the price GuestFlow gives for its quantity and the head showing what the choices add (WordPress plugin 1.22.0).
- Gift vouchers: the offer, the price answer and the use recap now carry the price of every add-on quantity and extra-time step, the add-on unit label and `extrasCents`, all priced by the engine for the outside customer.
- Gift vouchers (site, WordPress plugin 1.22.0): an open campaign is headed by an offer switcher « Votre cadeau » — one card per campaign with its visual, title and price — in place of the « Choisir une autre offre » link; a click opens the other campaign without leaving the page.
- Release signing is mandatory (`specs/hosting/self-update-and-releases.md` rule 41): the release process no longer publishes a release without its signature, since an installation that checks signatures refuses an unsigned one.

### Fixed
- **Plugin `gift-vouchers`** — The campaign catalogue no longer offers an option the pricing engine cannot sell with no stay (per person, per night, percentage of the stay, progressive per participant, with no planning card): it is greyed with the engine's reason, and a campaign that already carries one is reported (`withdrawn`) in the editor instead of silently losing it from the offer.
- Outside-stay sales: one function, `articles.outsideSale`, now says which articles sell with no stay; the counter, the « Autre article » suggestions, the fiche's « Vendable hors séjour » and the gift-voucher catalogue read it instead of four lists of families. The fiche explains before the save (new `GET /api/standalone-sales/sellability`) and the fiche, the counter and the suggestions now all refuse the cancellation insurance. The price-type names shown in the gift-voucher catalogue are now those of the fiche's « Type de prix » menu.

## [4.3.0] - 2026-11-24

### Summary
- Bain nordique : chaque ressource horaire a un tarif « 1re heure » et un tarif « heures suivantes », pour les hébergés et les extérieurs.
- Sans réglage, les prix restent identiques ; une ancienne table de remises en % est convertie au démarrage.
- Déplacer une résa à prix ajusté propose de garder le prix, garder l'écart au tarif ou appliquer le nouveau tarif.
- Bons cadeaux sur le site : la carte de chaque campagne s'affiche, et les bons de bain ne montrent plus d'horaire fictif.
- Plugin WordPress 1.20.1 à installer sur le site pour profiter des changements des bons cadeaux.

### Added
- **Gift vouchers on the website** — the purchase page shows each campaign's card, read from GuestFlow: small on each offer, full size at the top of the form. Changing a campaign's visual (Bons cadeaux → Campagnes) changes the site, and a new campaign gets its card straight away. WordPress plugin 1.20.1.
- **Price of the following hours (hourly resources)** — a banded hourly resource (the nordic bath) carries, for hosted guests and for outside customers, in the day and in the evening, a first-hour rate and a following-hours rate (empty = same as the first hour, so an unedited resource prices exactly as before). Every price of the resource follows it: guest app, reservation fiche and SAS, evening supplement, session outside a stay, planning card, gift-voucher campaigns and the dateless session quote. A guest's free hour is not a rank: the first paid hour is at the first-hour rate. The resource form shows the rates as two grids « Clients hébergés » / « Clients extérieurs » (rows day / evening, columns « 1re heure » / « Heures suivantes »); the catalogue says « puis X €/h » where the following hours differ. It replaces the percent-per-hour-rank table of `specs/gift-vouchers/gift-voucher-campaigns.md` rules 43-45 (specs/resources/hourly-extra-hour-rates.md).
- **Prix ajusté et déplacement d'une réservation** — when a booking with a manual accommodation price (« Prix ajusté ») is moved to other dates or another logement and the tariff changes, the fiche opens « Tarif modifié »: tariff before → after with the nights by season, then keep the manual price, keep the same € gap to the new tariff (preselected), or apply the tariff — or cancel the move. Every figure comes from the live quote (`manualPriceReview`); nothing is saved before « Enregistrer » (specs/reservations/manual-price-on-placement-change.md).

### Fixed
- **Gift vouchers (bath)** — the purchase page of a session voucher no longer mentions « montant au choix » or « une ou plusieurs fois », and its summary no longer shows a made-up time slot (« Jour · 11:00–12:00 » becomes « Jour · 1 h × 50,00 € »). After payment, the voucher shown lists its content instead of its amount. WordPress plugin 1.20.1.
- **E2E — `reception/sas-day-window.spec.js` no longer fails at random** (spec `reception-sas-today-only.md` §7, 2026-11-23). The tap on the locked ✓ was a forced click at coordinates taken before the planning re-pinned today under its bar, so it sometimes landed on today's ✓ and opened today's wizard; the locators also picked the first matching card of any spec sharing the database. Every locator now targets the cards and dialogs of the stays the test seeded, and the tap is an ordinary click on the tooltip `<span>` of the disabled button. Test-only change.

### Migration
- **Following-hours rates** — four nullable columns on `resources` (`hourlyNextDayRate`, `hourlyNextEveningRate`, `hourlyExternalNextDayRate`, `hourlyExternalNextEveningRate`; NULL = same as the first hour). A resource that still has a percent table (`hourlyDegressiveTiers`, never set in production) gets, for both audiences and both bands, a following-hours rate equal to its first-hour rate discounted by the percent of its 2nd hour, rounded to the cent; the later rows are dropped and the boot log says so. The `hourlyDegressiveTiers` column stays in the table but is no longer read or written.

## [4.2.1] - 2026-11-23

### Summary
- Bons cadeaux : campagnes, bons de bain composés, cartes A6 imprimables, vente sur le site et réservation du bain par le bénéficiaire.
- Vente hors séjour au comptoir ou à l'arrivée ; chaque vente devient une ligne du séjour, sans changer aucun montant existant.
- Mollie : un paiement CB arrive en deux virements (immédiat et retenue), rapprochés seuls et listés dans « Versements à venir ».
- La fiche se verrouille à l'heure d'arrivée ; « Mon séjour » s'ouvre dès J-7, avec Domotique et le bain à programmer depuis l'accueil.
- Suivi financier : « Encaissé », « Reste à encaisser » et la trésorerie de l'exercice ; chaque sujet de l'accueil ouvre sa fiche.
- Le site ne réserve plus qu'à 12 mois par défaut au lieu de 2 ans, réglable dans Paramètres › Établissement.

### Added
- **Reservation fiche — « Détail » of the arrival complement lists its lines** (option, resource, added guests, tourist tax…), like the end-of-stay complement. `GET /api/reservations/:id` gains `arrivalComplementLines`.
- Fiche: a free-text line (linen pieces, a surcharge) is sold through the same path as articles, and an unpaid line can be removed (a paid line is offered instead); two lines with the same label each keep their own when the first one is removed (specs/pricing/pricing-components.md, rules 25, 79 and 90).
- **Gift vouchers — campaigns, composed vouchers and one-shot vouchers** (`specs/gift-vouchers/gift-voucher-campaigns.md`). A voucher is sold from a campaign: a free amount towards a stay (`lodging`), or a content composed from the catalogue (`resource`) — one hourly resource in the day or evening band with its included minutes, options, add-ons and extra time. Every price is read from the pricing engine for the outside customer and never stored on a campaign; a campaign the engine cannot price is not offered. The operator can also issue a one-shot voucher, « Payé », « Offert » (no sale, no VAT) or sent as a payment link. A voucher only pays for its own kind. New public routes list and price the campaigns for the website; SDK 2.33.0.
- **Gift vouchers — visual library, printed cards, mail, cancellation, recipes** (`specs/gift-vouchers/gift-voucher-campaigns.md`). A library of A6 portrait visuals (JPEG or PNG, at least 1240 × 1748 px), versioned so that each voucher keeps the image it was issued with. The voucher PDF is a two-sided A6 card with bleed (visual on the front; QR code, contents, code, validity and legal mention on the back), and each campaign has a printer's merchant card. The mail carries the code, the contents, an invoice-style recap and the PDF. A voucher can be resent to another address, and cancelled within the 14-day withdrawal period (forced with a reason after it), which opens a refund line booked as a credit note. The website's terms acceptance is recorded per order. A composed campaign can be exported and imported as a recipe (`.zip`).
- **Gift vouchers — « Mon bain », the recipient's use of a composed voucher** (`specs/gift-vouchers/gift-voucher-campaigns.md`). From the website, the recipient opens the voucher with its code, sees its contents and the free slots (« Inclus » or with an evening supplement), may add extra time or add-ons, and confirms. Nothing is booked before the bank confirms: when something remains to pay, the slot and the voucher are held 15 minutes behind a 15-minute payment link, then released by a job if unpaid. A payment confirmed after the slot was taken is flagged « à rembourser » and leaves the voucher intact. The recipient gets an automatic confirmation mail, and an option not taken is traced on the voucher (« Écart non utilisé »). SDK 2.33.0 exposes the generic booking offer and prepaid tender behind it.
- **Gift vouchers — the back-office screens** (`specs/gift-vouchers/gift-voucher-campaigns.md` §4.2). Under « Bons cadeaux »: « Campagnes » (list, editor with the composition picked from the catalogue, add-ons, extra time, lodging amount bounds, VAT, visuals, permanent links, merchant card and the server's live price on `md+`, recipe import with per-field refusals) and « Visuels » (thumbnails, usage, add, rename, replace, delete). « Nouveau bon » becomes a full page following the buyer's steps and ends on « Payé », « Offert » or « Envoyer un lien de paiement ». The voucher list gains « Campagne », « Contenu » and « Utilisé le » with filters; the detail downloads, resends, cancels and marks the refund as made. The settings page keeps only the page address and the new link base.
- **Gift vouchers — WordPress connector 1.20.0** (`specs/gift-vouchers/gift-voucher-campaigns.md` rules 9, 16–19, 22–32, 37, 40). The purchase block lists the campaigns on sale by kind and draws a composed voucher from the server's lines, total and VAT; the new « Utiliser un bon cadeau » block (`[guestflow_gift_voucher_use]`) opens a voucher from `#bon=` or a code field, lists its contents, the slots tagged « Inclus » / « + x € soirée » and confirms or sends the remainder to the bank; `/<base>/offrir/<slug>` and `/<base>/utiliser` are redirections the connector resolves (`GET /public/v1/gift-vouchers/links/:slug`); `POST /use` also answers `termsVersionId`.
- **Gift vouchers — online purchase** (`specs/gift-vouchers/gift-vouchers.md` rules 12-23). The website sells a voucher: the order is validated again by the server (amount bounds, texts, e-mail, terms version recorded with the date and a visitor hash, 5 orders per visitor per hour, proof of work), paid through a payment link with no reservation, and the voucher is issued only when the bank confirms the link is paid — once, whatever the replays. The buyer reads and prints it from a personal link (24-byte token, stored hashed) and gets a receipt e-mail with the amount, the expiry and the link, never the code; a failed send is retried and flagged « Mail non parti ». Orders never paid are deleted after 7 days. Core, generic: `core.payments.saleLink` (SDK 2.33.0) mints the link of a plugin's basket with no stay and `ctx.paymentBasket` settles it. The gift-voucher receipt is the one guest e-mail exempt from `specs/emails/no-automatic-email-without-approval.md`.
- **Gift vouchers — paying a booking with a voucher** (`specs/gift-vouchers/gift-vouchers.md` rules 36-42). The booking engine of the website gains a « Bon cadeau » field: the code is checked in the browser before any call, the server holds the voucher's amount for the quote (never more than the stay, one winner when two requests race for the last cents) and returns the amount applied and « À payer aujourd'hui ». The voucher pays the acompte first, then the solde; the card link is minted for what the chosen mode still asks, and when nothing is due the quote becomes a reservation at once, with no link. The voucher is a means of payment, not a discount: the stay keeps its price, tourist tax and commission, and carries the amount as money received « Bon cadeau », its own line in the fiche's payments. The hold is given back when the quote is deleted or lapses unpaid. The fiche gains « Payer par bon cadeau » (undoable) and, on a cancelled stay, « Recréditer le bon » for the voucher part (the indemnity is taken from the card first); an expired voucher that receives a refund is extended by 3 months. Core, generic (SDK 2.33.0): `ctx.prepaid` and the modules `prepaidSources` / `prepaidReceipts` — a prepaid tender line is received money, never expected at the bank nor booked as an encaissement (`specs/payments/mixed-method-payments.md` rules 60-63).
- « Mon séjour » opens from J-7: the shop, the Nordic bath and « Mes commandes » can be used before the arrival, the card is offered as the first choice and « Régler à l'arrivée » remains possible. An order adds its own lines to the stay, without ever recalculating its price; its card-paid line appears only once the payment is received and is never collected again at the arrival.
- The arrival SAS lists, in the « Commandes Mon séjour » step, the app orders placed before the arrival; an unpaid order can be edited there, a paid order stays read-only. The J-7 and J-2 e-mails know whether the stay has a shop and a bath to schedule.
- **Plugin `guest-app`** — **« Domotique » page in the guest app** (module off by default, stay mode only): room temperatures with their trend, outdoor weather, rain over 24 h, the lodging's electricity, and the lights entrusted to guests — one tap on, one tap off. Configured per lodging in Studio › Domotique (blocks, sensors, labels, pilotable lights) with a live preview of the real readings (specs/guest-app/guest-app-home-automation.md).
- **Plugin `gate-access`** — **The Sowel connector carries the house's readings** on `/public/v1/home/**`, with the gate's key and signature: catalogue, readings, series, and the light commands Sowel collects by long poll. GuestFlow still holds no Sowel credential and never calls the house.
- **SDK 2.28.0**: `ctx.homeData()` / `ctx.homeSelection()` extension points, read as `ctx.core.homeData()` / `ctx.core.homeSelection()`.
- **Hourly resources — degressive pricing by hour rank** (`specs/gift-vouchers/gift-voucher-campaigns.md` rules 43–45). A resource shown on the planning card may carry a table « à partir de la Nᵉ heure, −x % ». Each slice of a session takes the rate of its band (day or evening, guest or outside), then the discount of its hour's rank. Free minutes take the first ranks. It applies everywhere the resource is priced: the reservation fiche, the SAS, the guest app and outside visits. With an empty table, prices are unchanged.
- The mini SAS shows the VAT rate of each line, and an invoiced outside visit offers « Nouvelle vente » on the same client (the counter sale dialog, seeded with that client, is exported by the client SDK 2.32.0).
- **Mollie rolling reserve — a paid card link is two bank tranches** (spec `mollie-rolling-reserve-and-incoming-payments.md`, 2026-11-16). The payment link a guest pays by card reaches the Qonto account in two credits: the immediate share and the reserve Mollie keeps (20 % for 90 days by default; settings « Retenue Mollie », « Durée de la retenue », « Retenue appliquée depuis »). The split is computed once, stored in `mollie_payment_splits`, and never changes what the guest owes or the fiche's paid flags. The payments ledger of `GET /api/reservations/:id` gains `bankTranches[]` on a paid row and a `schedule` recap.
- **Reconciliation — Mollie credits replace the acquirer rule** (rules 8-13). A paid link yields two receipts keyed `<ledgerKey>#immediat` and `<ledgerKey>#retenue`; a credit from « Stichting Mollie Payments », whatever its operation type, is matched against the open tranches (one → « sûr », a grouped credit → « probable »), short of Mollie's estimated fees at most. Confirming one never writes the fiche. Every reconciled tranche carries the Qonto transaction id (`bank_transactions.qontoReference`), the Mollie settlement reference and the Mollie payment id. A reserve past its window raises « Retenue Mollie non reçue » on the home page.
- **Optional « Compte Mollie »** (rules 14-17): an advanced access token (read-only, stored encrypted as a plugin secret) lets the reconciliation read the settlement behind a credit — its exact composition from the balance transactions (each payment's immediate share, each reserve release by its payment id), its fees (cancelled today by Mollie's « Fee Discount ») and the real reserve held — so a grouped credit is « sûr » tranche by tranche; the card shows what Mollie still holds (`pendingAmount`). The bank's `REF T…` reference is matched to Mollie's form without the `T`. `POST /api/plugins/online-payment/mollie/test` reports the cause in words (profile-restricted token, refused token). A Mollie failure never blocks the reconciliation.
- **Suivi financier — « Versements à venir »** (rules 21-27): `GET /api/finance/incoming[?recent=1]` and `tiles.incoming` on the dashboard list every sum still to arrive on the bank (Mollie reserve, Mollie in transit, instalments, platform payouts), grouped by client, with server-built state labels; `?recent=1` lists the last 30 days' receipts. Readable by the accountant role.
- **Accounting export — Mollie journal** (rules 28-31): journal `MO`, clearing account `46720000` (a paid link debits it and credits the client; a reconciled credit debits the bank `51200000` and credits it; settlement costs debit `62780000`), the switch « Exporter les versements Mollie reçus », the clearing balance at month end and the unattached Mollie credits on `GET /api/accounting/sales`.
- **Plugin SDK 2.29.0**: `ctx.ledgerBankTranches`, `ctx.incomingPayments`, `ctx.journalEntries`; the `journalEntries` core module. `online-payment` 1.8.0 and `accounting-export` 1.3.0 require it.
- **Card payments taken with the Qonto app go through Mollie too** (rule 1, second half): a Qonto invoice paid by card (paired with its Mollie payment by the invoice number, gross and date exact), and — from the new setting « CB sur place via Mollie depuis » — a card payment recorded on a fiche instalment, on the CB line of a split payment or on a sale outside a stay. They get the same two tranches, reconciliation, ledger lines, « Versements à venir » (a sale outside a stay groups under its client or its label) and Mollie journal entries; such a sale leaves the day's card batch.
- **Reads never write, and a failing settlement never stops the others** (review 2026-11-16): Mollie splits are stored only when a payment is seen paid, never by a read of the fiche, quote, dashboard or journal; a settlement Mollie cannot give is retried after 24 hours without holding up the others; a settlement whose composition does not match the open tranches is never « sûr » by amount; a late reserve is flagged everywhere, including the home alert.
- **Mollie reserve — final corrections** (review 2026-11-16): a settlement read from the payments list only frees a reserve whose window is reachable on the credit's day; the Mollie clearing per client takes the fees off as well as the credits, so the client list always sums to the total; the card lists every settlement Mollie still cannot give (a network failure stops the read without putting the others on hold for 24 h); refunds are refreshed in rotation; a late reserve is on the home alert even while a proposal waits, and the alert draws the server's line; a card payment corrected across « Retenue appliquée depuis » decides its reserve again.
- **Mollie settlement statement joined to its Qonto credit** (spec `mollie-settlement-receipts.md`, 2026-11-17). With Qonto connected and a Mollie token saved, a new setting « Joindre le relevé de chaque versement Mollie dans Qonto » (`mollieStatementsSince`, empty = off) makes GuestFlow write, for each Mollie credit settled on or after that date, a PDF « Relevé de versement Mollie » built from Mollie's own balance transactions (one line per payment or released reserve with its guest and reservation, gross, reserve held, fees, net) and attach it to the credit in Qonto. It is uploaded only when the lines add up to the credit to the cent, once (idempotent), hourly, 20 per run, retried up to 24 times; a Qonto connection that predates `attachment.write` asks to be reconnected. New endpoints `GET /api/payments/reconciliation/mollie-statements/status`, `GET …/mollie-statements/:transactionId.pdf` and `POST …/mollie-statements/:transactionId/retry`; the reconciliation line of a Mollie credit shows the statement state, « Voir le relevé » and « Réessayer ». Plugin `online-payment` 1.9.0.
- **Outside bookings — « Fiche passage », the preparation card and the prepaid lines of the arrival** (`specs/gift-vouchers/gift-voucher-campaigns.md` rules 35, 36, 53; hourly-resources 1.9.0). A new « Passage » page (`/passages/:id`) shows an outside booking's client, session, each line with what paid it, the payments, refunds, terms accepted, arrival or no-show and its full history. The planning card shows the options to prepare and a badge for what a voucher paid; the arrival dialog lists the lines paid in advance, each of which can be marked « Non pris » (recorded, never refunded, never offered or removed).
- **Sale outside a stay and the small arrival sale: the screens** (`specs/pricing/pricing-components.md` rules 53 and 74, `specs/sas/outside-booking-sas.md` rules 6, 9 and 35; « Ressources à l'heure » plugin 1.8.0). The « Vente hors séjour » button of the « Suivi financier » opens the counter sale: articles « vendables hors séjour », quantities bounded by the server, « Offrir », the outside customer's VAT, the « Passage » client by default (a client record only on an identical e-mail or « Enregistrer comme client »), payment straight away (a shortfall stays « Reste à percevoir ») or a payment link, then « Nouvelle vente »; the « Ventes hors séjour · aujourd'hui » card lists the day's sales. The arrival of a client without a stay becomes the small sale: « Sa séance », « Proposés à l'arrivée » (chips, « Autre article », quantity, « Offrir », « Retirer »), « Récapitulatif » (« Total », « Déjà payé », « Reste à payer », « TVA »), « Paiement », « Facture ». The planning card shows « À encaisser », « Reste … », « Payé » or « Absent »; « Client absent » opens from the booking. « Réglages → Options & ressources » → « Proposés à l'arrivée »: an orderable list per resource. The option and resource records gain « Vendable hors séjour », the VAT class and the outside customer's rate. All amounts come from the server.
- **Arrival of a client without a stay — the day's small sale** (`specs/sas/outside-booking-sas.md` rules 1 to 34, `specs/resources/resource-booking-pricing-and-invoicing.md` rule 52, `specs/sas/reception-role-checkin-only.md` rule 17, `specs/payments/payment-link-lifecycle.md` rule 69; « Ressources à l'heure » plugin 1.8.0). On the server, the arrival of a resource booking outside a stay becomes a sale: the session (with its free time), the articles sold at the counter, « Offrir » on each line, a partial payment that leaves a « reste à percevoir », a payment link for the remainder, « Client absent ». All amounts come from the server. The planning card shows « À encaisser », « Reste … », « Payé » or « Absent ». Reception opens and reopens the day's arrival until 4 a.m. the next day; a paid line, a refund and « Client absent » stay with the administrator. The Qonto invoice includes every paid line once the remainder is settled. A session already paid on the booking keeps its payment and its log; if drinks or articles are sold at the arrival, a single Qonto invoice covers the whole visit, once everything is settled.
- **Pricing built from components, no price moves** (spec `pricing-components.md`, part 1 of 3): the price of a stay is now computed by small units (nights, extra guests, tourist tax, articles and their price families, VAT, totals, schedule, settlement, refunds, platform payment, stay clock) chained in a pipeline. A price gate over every production stay and a full replay prove that no figure, export line or payment link changes.
- A plugin can now declare an article family (`ctx.articleFamily`, SDK 2.27.0); hourly-resources does.
- **Discount aimed at the extras or the whole stay (pricing refonte, PR B)**: a stay discount can now target « Articles » or « Tout » besides « Nuits »; it is shared out in cents over the unpaid lines sold with the stay (never a paid, offered, shop or SAS line), and a single unpaid line can carry its own discount. Existing stays keep their « Nuits » discount to the cent.
- **Sell a product on an existing stay, one detail everywhere (pricing refonte, PR B)**: the stay now offers « ajouter un produit » (quote, then sale at the accepted price), moves an unpaid line between « à payer à l’arrivée » and « à payer au départ », and discounts or offers a line; a paid line cannot be lowered without confirmation and the excess is then owed back. The detail of every line (amount, source, moment, status, VAT) comes from one server payload. « Hébergement » and « Taxe de séjour » are lines of the stay, kept current at each save. On a started stay, a line sold for the departure and offered by mistake can be billed again or removed while the end-of-stay complement is not collected; an hour offered then billed again is billed again.
- **A sale can be collected on the spot (pricing refonte, PR B)**: an added product paid in cash, by terminal or by card on a stay that has started is written paid, off the departure complement.
- **A second sale of the same article is added as a line of its own** (« une deuxième vente du même article s'ajoute en ligne »; spec `pricing-components.md` rules 13 and 85). Selling an article the stay already sells (fiche « Ajouter un produit », SAS, shop) writes a separate line with its own frozen price, source, moment and status instead of completing the first one. Offering, paying or moving targets one line; the fiche and the SAS group an article's lines under one title (« Bière locale — 3 × 6,50 € (2 lignes) ») and the e-mails name it once. A session added to an already paid line makes a new line; the free units and minutes of an article are counted once. Existing stays (one row per article) are unchanged.
- **Reserving an hour of bath checks the slot when the sale is made (pricing refonte, PR B)**: a slot taken in the meantime refuses the sale instead of leaving a line without its place.
- A reservation's fiche (`GET /api/reservations/:id`) carries the sales detail (`saleDetail`): no more second request to read the sold lines (specs/pricing/pricing-components.md, rule 31).
- Arrival SAS: the stay's sales planned « au départ » can now be collected, line by line (« Percevoir maintenant ») or all at once (« Tout percevoir maintenant »); lines already paid fold under « Déjà payé » and a line added on reopening carries the « Ajoutée à la réouverture » badge (specs/pricing/pricing-components.md, rules 32 and 85).
- Departure SAS: sales already paid are listed under « Déjà payé » and can be offered; if the stay is then overpaid, a confirmation states the amount to refund (« Offrir · 13,00 € à rembourser ») and the SAS shows the reminder « À rembourser (depuis la fiche) » (specs/pricing/pricing-components.md, rules 14, 23 and 32).
- **The arrival SAS lists the sales due at departure separately (pricing refonte, PR B)**: a « Ventes du séjour — au départ » block at the top of the summary, outside the total collected at the arrival.
- **Sale outside a stay — accounting** (`specs/pricing/pricing-components.md` rule 63, `specs/sas/outside-booking-sas.md` rules 30, 32, 43). Sales outside a stay enter the journal on the day they are paid, per product class and per VAT rate (internal till and offered lines excluded), and in the card batch, once only. New « Compte des boissons » setting of the « Export comptable » plugin: without it, an export whose period contains a drink is refused (409 `DRINKS_ACCOUNT_REQUIRED`). Months already exported do not move.
- **Sale outside a stay — the core** (`specs/pricing/pricing-components.md` rules 53 and 74). A catalogue article marked « vendable hors séjour » is sold to a client without a stay: priced by the same families, the outside customer's VAT per class (drinks, catering, options, resources), lines frozen at the sale, remaining balance and payment allocation in order of sale. The client is « Passage » unless the e-mail address is identical to an existing client's or « Enregistrer comme client » is used. New routes `POST /api/standalone-sales/quote` and `POST /api/standalone-sales`, SDK 2.32.0.
- **Sale outside a stay — payment link** (`specs/sas/outside-booking-sas.md` rules 39 to 42, `specs/payments/payment-link-lifecycle.md` rule 68). The remainder of a sale outside a stay can be paid through a Qonto link: amount computed by the server, valid 36 hours, a single open link per sale (reused or replaced), withdrawn with the sale. A link paid afterwards settles the sale in full; the excess is a refund owed, with an alert to the administrator. The link's e-mail is sent only on a click, never on its own. That refund owed is listed for the administrator on the visit and in « À rembourser » on the counter card (any day) until « Marquer remboursé » closes it; the reception never sees it.
- **Articles suggested at the arrival** (`specs/sas/outside-booking-sas.md` rules 35 to 38). A list of suggested articles per sales context (an hourly resource, a lodging), 12 at most, in the order the operator chooses and filtered by client (outside a stay: articles « vendables hors séjour » only). The options and resources catalogue gains the fields « Vendable hors séjour », VAT class and outside customer's rate, validated by the server. SDK 2.32.0: `ctx.suggestionContexts`.
- **Core terms (CGV) per activity** (`specs/gift-vouchers/gift-voucher-campaigns.md` rules 37-38). The terms become one document per activity — `lodging` (existing) plus the ones a plugin declares with `ctx.termsActivity` (hourly-resources: « Bain nordique et activités », its first draft seeded from the retained text, never published). Each has its own draft, numbered versions and tab in Réglages → Conditions générales; `GET /public/v1/terms?activity=` reads one (default `lodging`). Every acceptance carries its activity, subject (`reservation` / `voucherOrder` / `outsideBooking`) and channel (`site` / `guest-app` / `payment-link` / `mon-bain`). The guest app asks the bath terms once per version and stay before « Commander ». SDK 2.33.0 gains `ctx.termsActivity`, `ctx.terms` and `attachments` on `ctx.mail.send`.
- **Migration** — `terms_draft`, `terms_versions` and `terms_acceptances` are rebuilt with an `activity` column (versions numbered per activity) and a nullable `reservationId`; every existing row is kept as the `lodging` activity with its id, nothing is lost and the columns only grow.
- **Guest app — schedule the nordic bath from the home** (`specs/guest-app/guest-app-bath-home-scheduling.md`, guest-app 1.5.0): a home card shows the bath hours the stay owns and has not placed, the sessions to come or the first free slot, replacing « Un bain nordique ce soir ? ». A new screen places them in a row or spread over the stay, adds extra hours and shows the server's quote line by line (evening supplement included); 0 € confirms at once. An hour the stay already holds now places at 0 € instead of being refused.
- **Finance — « Encaissé », « Reste à encaisser » and « Trésorerie de l'exercice »** (`specs/planning/mobile-dashboard-exercise-cash.md`): « Déjà payé » becomes « Encaissé »; « Reste à encaisser » now counts the window's stays, past and future, so the two add up to the window's revenue to the cent. Both open a list grouped by month; « Reste à encaisser » lists each expected payment (acompte, solde, échéance, platform payout) in the order the money comes in, late ones first. A new card draws the exercise's cumulative cash, received then expected, with a date cursor. SDK 2.34.0.
- **Home — every subject about a reservation opens its fiche**: the identity line of each row (payment deadlines, cancellation indemnities, iCal changes, new reservations, plugin subjects) is a link; « Mise à jour disponible » and « Indemnités d'annulation » gain « Ouvrir ».

### Changed
- **Accounting — neutral journal lines** (`specs/pricing/pricing-components.md` rule 63). Each entry now reads as lines by role (client, product, VAT, tourist tax, commission), computed once; the CSV, the sales JSON and the summary only format them. No exported month changes by a single byte.
- **Accounting export, internal (pricing refonte, PR B)**: the monthly journal and its three writers (CSV, sales JSON, synthesis) now live in the core as `AccountingOutput` and its exporters, with the legacy bucket derivation in one module; the plugin keeps its routes, account plan and settings. Every month of the CSV, the sales JSON and the synthesis is byte-identical.
- How far ahead the public may book is now a setting instead of a constant. The lodging's « Horizon de réservation en ligne » (Paramètres › Établissement, 1 to 36 months) replaces the 730 days of the public booking API, and bounds the booking engine, its availability calendar and the next-availability search: **the site's horizon goes from 2 years to 12 months by default**. A date past it is refused with « Réservable jusqu'au … » and the availability answer carries `horizonUntil`, so the WordPress calendar greys out the days past it, stops its navigation at that month and offers month chips to jump to one (plugin 1.20.0). Each hourly resource has its own « Réservable jusqu'à » (3 months by default, 1 to 24) that the guest app's slots stop at. The back-office is never bounded.
- **Gift vouchers — the payment link lives one hour, and the VAT is configurable.** The online payment link of a voucher now lives 60 minutes (it was 30): the buyer who comes back before the end gets the same link, and past the hour the link is lapsed, deactivated at the provider by the payment poll, and the voucher page says « Le lien de paiement a expiré. Aucun paiement n'a été pris. » with « Recommencer ». A payment made in time but confirmed by the bank after the withdrawal still issues the voucher; an order never paid is kept 7 days, invisible, then purged. A new setting « TVA des bons cadeaux » (10 % by default, 0 to 100, two decimals at most) is frozen on each voucher when it is sold; the receipt e-mail gains the `{vat}` variable (« dont TVA 10 % : 13,64 € »), the operator's detail shows HT and VAT, and each voucher sale enters the accounting export as HT + VAT at its rate. Generic core: `core.payments.saleLink` takes an optional `validityMinutes` (1 to 1440; a sale that states it holds the end as a hard bound) and `refreshBasketLink` lapses a sale link read past its end. A stay paid with a voucher books only the collected part, so the voucher's VAT is never counted twice (`specs/payments/mixed-method-payments.md` rule 65, to be confirmed by the accountant).
- **Guest app — an order taken before the arrival stays editable at the arrival SAS until the arrival is validated**, whatever the hour: a guest who arrives after the check-in time has the order changed at the door, and what is kept stays in the arrival complement (never moved to the departure). Spec `guest-app.md` rule 110 a (owner decision of 2026-11-16).
- A card-paid order on a cancelled stay is given back from the cancellation's refund dialog, where the order is a collected line (at most what it collected, never twice); the refunds register (« À rembourser ») no longer repeats it. The register keeps only the money that never reached the stay: the gap of an order sold below its payment, and a payment that lands after the cancellation (origin « commande non honorée »). Spec `guest-app.md` rule 110 b (owner decision of 2026-11-16).
- An offered article ordered again in the app is billed as a line of its own. An offered drink is already in place at the arrival: every app order is billed from the first one, the offered unit is never consumed by an order (« offert déjà en place à l'arrivée » setting per article, on by default for the drinks class).
- **Plugin `guest-app`** — The reservation's « Lien Mon séjour » card no longer disappears silently when the stay has no link: it states why (cancelled stay, lodging outside the app, app address not set). A devis still shows no card. Spec rule 9bis (c). +2 client tests, 1 server assertion.
- An unpaid card order does not exist: it reserves nothing (no offered unit, no slot, no stock, no headcount), the team does not see it and is not notified until it is paid, and the guest can place another order in the meantime. On payment, it is sold at the current price; if the sale is no longer possible (slot taken, offered unit consumed by another order, price gone up), the money stays owed to the guest in the refunds register.
- **Mon séjour — the wifi QR scans from another phone.** The join QR was a 68 px thumbnail that another phone's camera
  could not catch. It is now drawn at 600 px, shown at 104 px in the wifi ticket with « Toucher pour agrandir », and a
  tap opens it full screen on white with the network's name (guest-app plugin 1.0.9).
- `plugin:guest-app` — « Domotique »: every figure shown is a value Sowel already holds. Rooms show the day's
  min/max (Sowel's `temperature_min_today` / `_max_today`, absent until `sowel-core` spec 211 extends them to plain
  thermometers); the trend arrow and the rain totals summed from the bars are gone; a new « Réseau » block shows the
  main meter's power as Sowel's energy page does, green when the surplus goes back to EDF, red when drawn. The house
  is « en direct » while it polls, so an unchanged value is no longer muted (specs/guest-app/guest-app-home-automation.md
  rules 24-29).
- `plugin:gate-access` — the home connector accepts batches of changed readings only and keeps no trend samples.
- **The first free hour of an hourly rental is counted at the day rate (pricing refonte, PR B)**: on a new resource booking whose free hour falls in the evening band, the discount is worth the day rate, as on a stay. A booking already saved keeps its price and its breakdown as long as the operator does not move its slot or its lodging.
- **Plugin `hourly-resources`** — **Nordic bath — the free hour is worth the day rate** (`specs/resources/hourly-resource-quantity-and-sas-scheduling.md` rules 37 and 38). On a line not yet sold, a free hour placed in the evening is counted at the day rate: its evening surcharge is billed separately, in the arrival SAS or through the app order, never twice. Stays already sold keep their price.
- **Reservation fiche — the lock starts at the arrival time.** A fiche used to lock at midnight of the arrival day; it now locks when the arrival time has passed, or earlier once the check-in or the arrival SAS is validated. Before that, the fiche is a normal one (`specs/sas/lock-at-arrival-time-and-arrival-complement-lines.md`).
- Outside visits and counter sales: the screens now render what the server decides instead of rebuilding its rules. « Client absent » follows the booking's `actions.noShow` (no browser-clock date check), « Créer la facture » follows `invoiceable` and shows its reason otherwise, the moment menu of a stay's sale lists only the moments the server allows (none before the arrival), a payment link's validity shows in Paris time whatever the browser's zone, refunds still owed on the counter card sit above the day's list and name the day of their sale, and the catalogue's VAT classes are named by the server.
- **Faster fiche saves and sales** (spec `pricing-components.md` rule 48, reading of 2026-11-18). The server compiles each SQL statement once per database and reuses it, instead of compiling it again at every read: one fiche save used to compile the same stay read about 40 times. No figure changes.
- **Plugin `guest-app`** — **An app order is no longer editable at the arrival SAS after the stay's departure day**, even when the arrival was never validated: from the next day the step shows it read-only and the change is refused (409 `ORDER_NOT_EDITABLE`); it is changed on the fiche. Spec `guest-app.md` rule 111 a (owner decision of 2026-11-16).
- **Plugin `guest-app`** — **A paid card order of a cancelled stay reads « Remboursée » in the staff list** once the cancellation's refund dialog gave its lines back (it read « Payée · à rembourser » for ever); a part given back keeps « à rembourser ». The reading is the core's new `coreModule('refundGivenBack')` (SDK 2.32.0). Specs `guest-app.md` rule 111 b, `plugins-phase-1-sdk.md` rule 56 (owner decision of 2026-11-16).
- **Lighter first page, steady sale dialogs** (spec `plugins-phase-1-sdk.md` rule 54). The sale screens of the check-in / check-out wizard and of the outside visit's arrival are no longer loaded by every first page (initial JavaScript 315.3 → 309.4 kB gzip); they are fetched when the dialog opens. A block that waits for a second server answer (the « Facture » block, the check-in « Séjour » step, the « Total » of « Vente hors séjour », the wizard's « Calcul du total ») is drawn at its final size in a pending state, so nothing moves when the answer comes.
- The last order module of the old shop is removed: every sale (fiche, SAS, shop) goes through the single sale service. Nothing changes for the team or for guests.
- Planning: a click on the card of a resource booking outside a stay (bain nordique…) opens that booking in Calendrier › Ressources, on its resource and week.
- **A platform booking's extras carry their moment (pricing refonte, PR B)**: what the platform included in its price and what is collected at the arrival are recorded at import, instead of being guessed later.
- **Platform payments, one home for the formulas (pricing refonte, PR B)**: the penalties of a platform payout, the stored summary, the « Reste à percevoir » net of commissions and the Airbnb intake's commission check all read the same platform-payment unit; a link is refused on a platform stay by one rule of the settlement. The tourist-tax collector no longer compares the platform to the word « direct » by hand. No figure changes; Saisie Airbnb 1.1.11.
- **Pricing internals**: the parameters of every unit come through one settings provider (article, then property, then global, then the engine's default); a package that needs a newer SDK now says « Nécessite une version plus récente de GuestFlow. ».
- **Trop-perçu split by poste without the history (pricing refonte, PR B)**: the poste of an excess (options, activities, tourist tax, accommodation) is read from the lines and the payments that name them, no longer from the edit log. A stay whose payments name no line is refunded on the accommodation.
- **A card-paid sale is not asked again at arrival (pricing refonte, PR B)**: on a stay whose arrival has not been reached, a prestation already paid by card leaves the arrival complement and the amount to collect, like any sale of the stay.
- **Pricing — a single read of what was received** (`specs/pricing/pricing-components.md` rule 48). The instalment schedule and the refunds read what a stay has received (payments, share received per instalment) in a single read; the payment allocations are read again only when requested. No amount changes.
- **Refunds, one trop-perçu formula (pricing refonte, PR B)**: the excess a guest paid is now one figure for every stay: the money received (allocations) minus what the stay costs, minus only the refunds opened on the trop-perçu. A commercial gesture on a free line no longer lowers it, the live figure no longer counts the drift of today's engine price, and what the end of stay collected for the departure's own sales is not an excess. The un-tick of a payment and the correction of a split payment share one guard. The cancellation stores the sum it kept and the refunds its avoir netted. Money received in a way that must go back (a link paid twice, a basket not honoured, a payment on a withdrawn link, a paid line lowered) is kept in a register of refunds to make, each with a « Marquer remboursé » action; « Carte » is a means of refund with the provider's reference.
- **A sale on the arrival day follows the check-in hour (pricing refonte, PR B)**: an extra sold on the arrival day before the check-in hour is collected at arrival; from the check-in hour on it is collected at departure. A fixed amount of a stay discount is now kept on the stay.
- **Pricing — one sale path per seller** (`specs/pricing/pricing-components.md` rule 54). The fiche, the SAS and the stay app's shop each sell through their named path (`ficheSale`, `sasSale`, `shopSale`), all three on the stored nights; a sale that names no known path is refused. No amount changes.
- **Pricing — a sale reads back the stored extra guests and tourist tax** (`specs/pricing/pricing-components.md` rule 8). Selling, offering, removing or discounting a line no longer recalculates the extra-guest surcharge or the tourist tax: a tax or surcharge setting changed since then no longer moves the stay being sold on. A change to the stay recalculates them as before. Since rule 93 the stay moves by the line only, even when its stored values no longer match (rewritten without recalculation).
- **The SAS's prices come from the same engine as the fiche (pricing refonte, PR B)**: the breakfast, the catering and the bath-linen and cleaning offers are priced like any other line, and the departure sales appear apart in the SAS. The prices do not change.
- **Stay clock decides « started » (pricing refonte, PR B)**: a stay counts as started once its check-in time has passed (Europe/Paris), not when the check-in box or the arrival SAS is ticked. The extras sold from then on are routed to the end-of-stay complement; the arrival mark only changes what the fiche displays. The reception SAS window, the end-of-stay collection and the mid-stay window read the same clock (no change of behaviour there). Timed options now read a `HH:MM:SS` time like the clock does.
- **Hourly bookings cut their VAT like the rest of the VAT component (pricing refonte, PR B)**: the VAT of an hourly booking is the rounded share of its TTC and the net is what is left; at 20 % a booking can move by one cent between its net and its VAT, the total never changes.
- The sales detail lists as « à l'arrivée » lines the tourist-tax share collected with the complement, the added guests and the « Complément d'arrivée » beyond the lines; guest e-mails now detail the arrival complement from this detail (identical lines and amounts on every measured reservation) (specs/pricing/pricing-components.md, rule 91).
- **Google Calendar is updated when an extra is sold, moved or removed (pricing refonte, PR B)**: the stay's event no longer waits for the next edit of the fiche.
- **The « Suivi financier », the accounting journal and payment links read the sold lines — for stays booked after this version is installed.** The « Suivi financier » computes the pre-tax amount line by line and still shows what the stay earns, drawn from the receipts as today; each receipt is spread over the sold lines and its VAT computed once per class and per rate, like credit notes; a new payment link names the lines it collects (« Solde séjour — Ménage »), each at its rate, for the same amount. Figures that move: none on stays already booked — their amounts, their next links and the months already declared stay those of today (production copy of 11/11: no difference). On a stay booked afterwards, the pre-tax amount in the « Suivi financier » may differ by one cent, and so may the VAT of a receipt (a single rounding per rate).
- **Sale screens — the server shapes what they show** (`specs/pricing/pricing-components.md` rule 31, `specs/sas/outside-booking-sas.md` rule 11). The « Remise » chip of a sale line shows the discount total the server computed, and the « Autre article » search of an outside visit arrives grouped by category from the server. No figure changes.
- **Plugin `guest-app`** — The orders list of the arrival SAS folds without animation when the device asks for reduced motion.
- **A sale on a stay no longer recalculates the nights** (`specs/pricing/pricing-components.md` rules 8 and 9). Adding, offering, removing, discounting or moving an extra from the fiche, the SAS or the stay app reads the nights as they were sold, without reading the tariff again, and no longer refuses the sale because the stay no longer meets a minimum or maximum length or an arrival day changed since then. Editing the stay itself keeps these checks. No amount changes.
- Arrival SAS: the arrival complement is the one the stay calculation gives to the written lines, and the summary preview is the step itself, played then rolled back: the preview and the save can no longer diverge. A complement saved with no line behind it is no longer carried over; measured on the production copy of 11/11, no stay changes (specs/pricing/pricing-components.md, rule 90.1).
- Departure SAS charges (cleaning, missing linen, fire extinguisher): each becomes a line of the stay, written with the detail of the end-of-stay complement and outside the stay price; totals, accounting entries and e-mails unchanged (specs/pricing/pricing-components.md, rule 90.2).
- Arrival SAS: a bath's evening surcharge becomes a part of the session line as long as that line is to be collected at the arrival; it follows the placed sessions (it grows or goes back to 0) without changing the hours sold, and a save of the fiche keeps it. A line already paid or sold with the stay keeps the separate « supplément soirée » line; a stay that already has one keeps it, the evening is never billed twice (specs/pricing/pricing-components.md, rule 90.3; hourly-resources 1.6.3).
- Evening surcharge of a bath whose sessions line is not the arrival complement's (already paid, offered or sold with the stay): it becomes a line of the resource without hours, collected at the arrival, which the next save of the fiche keeps (specs/pricing/pricing-components.md, rule 90.3).
- **Plugin `sas`** — « Offrir » in the arrival SAS — cleaning, towels and lines already sold — is sent to the server as a single list, the same offered property as the fiche (`specs/pricing/pricing-components.md` rule 14). Nothing changes on screen or in the amounts.
- Reopened arrival SAS: lines already written are changed in place (same line, same identity) and new ones are added, instead of being erased then rewritten; a line added on reopening carries the « Ajoutée à la réouverture » badge and a log entry. Totals are unchanged (specs/pricing/pricing-components.md, rules 14 and 25).
- Arrival SAS: an extra sold in the SAS uses the offered units the stay has not consumed yet (« 2 offerts »), as on the fiche; the line keeps what it consumed, and a later sale on the fiche no longer calls it into question (specs/pricing/pricing-components.md, rules 26 and 41).
- **Plugin SDK 2.32.0 — the 2.26.0 call shape of `midStayOrderCommit` still works** (`specs/plugins/plugins-phase-1-sdk.md` rule 54). `priceOrder`'s `pending` lines are accepted as an explicit no-op (an unpaid card order reserves nothing, guest-app rule 108) and `commitOrder` answers `excessCents` again beside `overpaidCents`. The SDK history records the VAT and accounting-output modules under 2.30.0, the first minor that ships them; the sales outside a stay are recorded as SDK 2.32.0. The core table of those sales names no payment provider.
- **Sale outside a stay — a link surplus kept is a tip** (`specs/sas/outside-booking-sas.md` rule 50, owner decision 2026-11-16, stabilisation loop t1 B-6). A payment link paid above what the sale still asked, closed « rien à rembourser », is now booked as a tip on the day it is closed, on the tip account, like a stay's tip (history: « 13,00 € gardés en pourboire »); before, the money was kept but booked nowhere.
- **Tourist tax, internal (pricing refonte, PR B)**: the person-nights arithmetic of the tax, the report of the tax a platform remits itself and the net-of-VAT readers of the finance view and the devis PDF now go through the tourist-tax and VAT components; every figure is unchanged.
- **Tourist tax page — a « nuitée » explains itself on hover** (1 person for 1 night: taxed = adults × nights, exempt = minors × nights) on the table headers, the property tile and the bottom banner; the banner gets more inner padding so « À reverser » no longer brushes its rounded corner.
- **VAT per rate**: the reservation card prints one VAT line per rate with its base, and the devis PDF gains a « Récapitulatif TVA » table (rate, net base, VAT, gross); a « Sans TVA » stay keeps its legal mention and prints no VAT line.
- Client tests: every mock goes back to its own default before each test (`mockReset`), so an answer one test set can no longer reach the next one's call — the source of intermittent CI failures. `npm run test:shuffle` runs the client suite in a random order to find what still depends on it (`specs/tech/server-test-isolation.md` rule 21).
- **Finance — « Reste à encaisser » no longer ticks payments from the tile's table**: its lines open the fiche. The « Encaissable d'ici le » field gives way to the cash projection card. On the home, « Vérifier » and « Voir la fiche » give way to the row's fiche link.
- **Plugin `guest-app` 1.5.2**: the guest app and the Studio take their pending dependency updates; nothing changes on screen.
- **Internal**: the server test suite runs four files at a time (850 → 232 s locally, `specs/tech/server-test-isolation.md` rules 15 and 24), and `CLAUDE.md` moved its detailed rules to `docs/agent/`. No application change.

### Fixed
- **Plugin `hourly-resources`** — The arrival dialog no longer shows a second error after a failed draft is retried, spans its failed-quote alert across the grid, and says why « Marquer remboursé » waits for the draft to be saved — « Enregistrer d’abord les modifications. », whatever made the draft dirty (an added article, offered minutes or an offered session).
- **Devis PDF — « Sous-total HT » agrees with the « Récapitulatif TVA »** (spec `pricing-components.md` rules 15 and 65): the sub-total is the recap's base total, the VAT being cut once per rate group instead of row by row (a cent could separate them).
- **Fiche busy while « Ventes du séjour » re-reads it** (spec `pricing-components.md` rule 101, reading 2026-11-16). After a sale or a moment change, the fiche re-read the stay while staying editable: a note typed in that window was saved on a stale form, which either deleted the sold line or lost the note. Until the re-read's form is applied, the fields are read-only and « Enregistrer » is disabled with its spinner, and the clean baseline is the re-read form. +1 client test; the E2E `mobile/page-tabs` now measures the tab strip inside its bar, so an app-wide banner mounting during a parallel run no longer reads as a jump.
- A fiche save that renames a free line onto the label of another free line of the stay is now refused (409 `LINE_LABEL_TAKEN`, « Libellé déjà utilisé sur ce séjour. ») instead of leaving two lines under one key; a new line under an existing label is still numbered « (2) ».
- **Gift vouchers — a prepaid part is never refunded in money.** The refund register of a stay no longer counts what a prepaid instrument (a gift voucher) paid as money to give back: a cancelled stay paid by voucher and card offers only the card money, the cancellation indemnity is taken from the card first, and a stay paid only by voucher owes nothing in money (`specs/payments/mixed-method-payments.md` rule 64). A code refused on a booking request is now counted as a failed try (the refusal used to roll the try back with the request), and the voucher PDF names the right missing setting (the booking page address).
- **Plugin `guest-app`** — **Orders on a cancelled stay and the arrival SAS's bath** (spec `guest-app.md` rule 109, stabilisation loop t1). A card order of a cancelled stay is owed once; a payment landing on an order cancelled with its stay is never sold on the fiche, even once the stay is restored, and shows « Payée · à rembourser »; removing a bath at the arrival SAS removes its evening supplement, and a bath placed on hours the stay already held is changed on the fiche. +5 server tests.
- **Échéancier** : a date or an amount being saved can no longer be posted a second time (Enter then leaving the field), and the field shows the saved value as soon as the answer arrives, so what is typed right after is never overwritten. This also ends the intermittent failures of the card's client tests on CI (`specs/payments/direct-installments.md` rule 52).
- Installment plan: a hand-typed installment amount accepts cents (« 250,50 ») and the field opens the decimal keypad on iPhone, which has a comma; the server no longer refuses amounts that are not whole euros (`specs/payments/direct-installments.md` rule 9a).
- SAS: a line that cannot change moment says so as a move (« Cette ligne ne peut pas changer de moment : elle a été vendue à l’arrivée. »), no longer with a removal's message (specs/pricing/pricing-components.md, rule 37).
- Fiche and SAS: an extra switched to « à l'arrivée » on a started stay (« Percevoir maintenant ») enters the arrival complement the SAS collects, instead of swelling the balance (specs/pricing/pricing-components.md, rules 31 and 37).
- **Mollie — sales outside a stay** (spec `mollie-rolling-reserve-and-incoming-payments.md` rules 32-33, 2026-11-17). The payment link of an outside sale (no stay) now yields its two Mollie tranches on the reconciliation page, in « Versements à venir » and as a `link` entry of the Mollie journal; its split is stored with no reservation id under `sale:<sale key>:link-<id>`. A document paid by card on several days gets one split per card day: the invoice number keys the first card day only, so two card payments are no longer merged into one tranche.
- **Accounting export — Mollie entries** (rules 28-29). The synthesis reads the Mollie entries with the export's own settings (« Exporter les versements Mollie reçus » off now totals like the CSV); an anonymous outside sale paid through Mollie is labelled with the sale's label instead of « RÉSERVATION #null ».
- **Reservation fiche — an option ticked while the logement is being switched is no longer lost** (`specs/options/per-property-default-options.md` rule 11 reading, loop t10 UI10-1): the fiche is read-only and inert from the switch until the new logement's options are applied.
- **Mollie — two card payments under one invoice are no longer merged** (`specs/payments/mollie-rolling-reserve-and-incoming-payments.md` rule 33 reading, loop t11 B11-1): a second Mollie payment naming the same invoice number goes to the document's next card day of that amount, and a split already bound to a payment is never re-pointed.
- **Reservation fiche — a free line already paid keeps its label** (`specs/pricing/pricing-components.md` rule 123, loop t11 S11-1): renaming it is refused (« Ligne déjà payée : son libellé ne change pas. ») and its description is greyed, so the arrival recap no longer lists it as still to pay.
- **Mollie — a payment of a several-day invoice with no matching day stays unknown** (`specs/payments/mollie-rolling-reserve-and-incoming-payments.md` rule 33 reading, loop t12 B12-1): when no free card day of the document has the payment's amount, the Mollie payment is left unknown instead of being bound to the invoice's first day; a single-day invoice keeps its fallback.
- Reservation fiche: every save-first action (quote PDF, payment and balance requests, status « Accepté », unsaved-changes dialog) is refused while a logement switch is still reading its context. Reconciliation: a sale outside a stay prints its label once on the home alert, in « couvre aussi » and in the shares dialog (specs/options/per-property-default-options.md rule 11, specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 1).
- A free line renamed in the fiche keeps its own line on a save that re-prices the stay: its number, moment, sale date and line discount stay its own (before, a discounted line renamed lost its discount and the total grew by it), and two lines swapping their labels no longer trade discounts (pricing-components rule 79, loop t13 S13-1).
- **Reservation fiche — no save-first action while the fiche re-reads after a sale** (`specs/pricing/pricing-components.md` rule 101 reading, loop t13 UI13-1): « Nouvelle note », « Envoyer la demande de solde », the PDF and the payment requests no longer save the fiche while its re-read after a « Ventes du séjour » write is in flight or has failed — before, they could save the pre-sale form and delete the sold line.
- **Reservation fiche — a repeated free-line label is numbered in the price preview and at creation** (`specs/pricing/pricing-components.md` rule 94, loop t14 S14-1/S14-2): a new « Bois » beside a discounted « Bois » is priced as « Bois (2) » at its own price, as the save stores it, and a stay created with two lines of one label keeps each line's discount its own.
- **Reservation fiche — the price preview routes the lines as the save does** (`specs/pricing/pricing-components.md` rule 94 reading, loop t14 S14-3): it reads the stored payment flags and, on a started stay, the locked fiche's routing, so a line added after the solde is paid is previewed in the arrival complement where the save stores it.
- **Reservation fiche — save-first actions disabled, and a refused save never closes « Nouvelle note »** (`specs/pricing/pricing-components.md` rule 101 reading, `specs/sas/mid-stay-notes.md` rule 24 reading, loop t14 UI14-1/UI14-2): while the fiche re-reads after a « Ventes du séjour » write (or switches logement), « Nouvelle note », the devis PDF and status, and the payment and balance requests are disabled with « Fiche à relire. » (on a phone too) instead of silently doing nothing; and a save the fiche refuses keeps the note dialog open with nothing settled — before, « CB / Chèque » closed it as if paid while nothing was recorded.
- **Reservation fiche — the price preview agrees with the save on an unlocked fiche and for a late guest** (`specs/pricing/pricing-components.md` rules 94 and 102 readings, loop t15 S15-1/S15-2): once « Déverrouiller cette fiche » is clicked the live quote carries the unlock the save carries, so a line moved between buckets is previewed where it is stored; and a late guest's unpaid arrival line raised at the door is previewed in the arrival complement, on the save's own baseline.
- **Devis — a repeated free-line label is numbered** (`specs/pricing/pricing-components.md` rule 94 reading, loop t15 S15-3): a devis with two « Ménage » stores « Ménage (2) », so the stay it converts into keeps each line's discount its own; a line with a blank label is no longer turned into a priced « (2) » line (S15-4).
- **Reservation fiche — a started stay stays locked while it is re-read** (`specs/pricing/pricing-components.md` rule 101 reading, loop t15 UI15-1): the quiet re-read after a « Ventes du séjour » write no longer drops the fiche's lock before reading the stay back, so a failed or in-flight re-read never shows a started stay as unlocked; « Annuler le séjour », « Supprimer » and « Transformer en devis » are also disabled with « Fiche à relire. » during the re-read (on a phone too). Before, a failed re-read let « Supprimer » delete an ongoing stay.
- **Price preview: an option added on a stay or a devis holding a free line is priced at its own price.** The fiche sent the free line's
  amount as a unit price under a key naming no article, and the preview priced the new option (or a raised quantity) at it — 225 € shown
  for a 120 € option the save stored at 120 €. The fiche no longer sends it, and the server ignores any such key (pricing-components rule 94
  reading, loop t16 S16-1).
- **An admin-unlocked fiche saves the routing its preview shows.** Every quote of the fiche — the live preview, the one taken at
  « Enregistrer », « Actualiser les tarifs », the ledger's — now goes through one request body; the quote taken at the save lacked the
  unlock, so a resource moved out of the complement on an unlocked fiche was saved where it was (loop t16 S16-2).
- **Free lines keep their own identity.** A 0 € line no longer turns the only « Ménage » into « Ménage (2) »; a free line removed and typed
  again in one save is a new line (no inherited discount or number; a paid one is refused); an arrival SAS re-run that only changes an
  item's case keeps its line (loop t16 S16-3).
- **Reservation fiche — one busy state for every write path** (`specs/pricing/pricing-components.md` rule 101 reading, loop t16 UI16-1): while the fiche is re-read or failed to re-read, while a « Ventes du séjour » moment change is on its way, while a save is in flight and during a logement switch, the form, the action bar (« Créer un devis » included), the pricing summary's « Offrir » / « compl. » / « Recalculer la taxe de séjour » toggles and the leave dialog's « Enregistrer et quitter » are disabled with « Fiche à relire. », and a second save is refused while one is in flight. Before, a click on « Offrir » during the re-read was dropped silently, a note typed during a moment change was wiped, « Nouvelle note » during a save sent a second save that the server refused, and « Enregistrer et quitter » mid-switch did nothing without a word.
- **Reservation fiche — unlocking no longer marks the fiche modified** (rule 94 reading, loop t16 UI16-2): the quote that follows « Déverrouiller cette fiche » moves the clean baseline with it, so « Supprimer » and « Annuler le séjour » stay available on a stay whose unlocked routing differs.
- **Free lines — a label changed only by case keeps its line** (`specs/pricing/pricing-components.md` rule 79 reading, loop t17 D17-1): the save writes each free line on the stored row the save's checks chose, case and spacing aside. Before, a line sent without its row id whose label changed only by case (« Bois » → « bois ») was the same line for the checks but a new row for the writer: it lost its number and its discount, a line paid by a note was refused « LINE_PAID », and on an admin-unlocked fiche a line written by the arrival SAS lost its SAS marker.
- **Reservation fiche — the ledger amount check reads the fiche as it stands** (rule 94 reading, loop t17 UI17-1): « Modifier le montant » builds its quote from the current form instead of the last live quote's body, so after a save that kept the fiche open it no longer sends a stored line as new.
- **Devis — « Enregistrer le devis » with a repeated label leaves the fiche clean** (rule 94 reading, loop t17 S17-1): the devis now runs the same post-save steps as a stay, so after the save the fiche shows « Bois (2) » and no longer reports unsaved changes (also after « PDF du devis » and the payment request).
- **Free lines — a 0 € or blank line names no stored line** (rule 79 reading, loop t17 O-V17-1): every check of a save, its preview and its writer read the same rule of what a priced free line is, so a line sent at 0 € with its id no longer keeps the removed line's discount in the price while the stored line has none (API callers only; the fiche never sends such lines).
- **Stay sales — a free line under half a cent is refused** (`specs/pricing/pricing-components.md` rule 25 reading, loop t18 O18-1): the line API (`POST …/extras` with `articleRef: 'custom'`) now judges the amount as the price engine does, so 0.004 € answers « Libellé ou montant invalide. » instead of succeeding with nothing sold and a « Vente » entry left in the history (API callers only; no screen or plugin sends such an amount).
- **Plugin removal and SDK floors** — the arrival-SAS bath suite of guest-app skips when hourly-resources is not shipped (the hourly-resources removal cell was red), `StandaloneSaleDialog` (client SDK 2.32.0) joins the client floor list and the suite now refuses any barrel export announced at SDK ≥ 2.24.0 without its row, and the cancelled-stay refund test dates its refund on the Paris day (it failed between 00:00 and 01:00 Paris). Specs `plugins-phase-1-sdk.md` rule 55, `plugin-removal-resilience.md` rules 4, 7.
- **A sale outside a stay books what its money pays after a line is lowered** (stabilisation loop t2, B2-1 to B2-4): « Marquer remboursé » on a row opened for a lowered line gives the money back from that line first, so a row closed « rien à rembourser » keeps the right line's revenue and VAT; the open « À rembourser » rows follow what the sale owes after every change (an offered line made payable again, a line sold on it), so the counter, the invoice and « Marquer remboursé » no longer act on money nobody owes; money a lowered line holds while another line is still due now pays that line, booked on the day of the change (the day the money came in is never rewritten). The choice of the line a refund leaves now lives in the refunds component.
- **Plugin `hourly-resources`** — **« Créer la facture dans Qonto » at « Payé maintenant » is the server's answer** (B2-7): the arrival of an outside visit and the booking dialog ask the server, with the payment typed, whether the save could make the invoice, instead of guessing it from the tenders.
- Spec wording: outside-booking-sas rule 44 now points at rule 49 for the avoir, and pricing-components rule 99 says when a payment day is frozen (the first read of the stay's allocations after the payment) (B2-6).
- **A fiche save no longer re-dates a stay's first lines.** A save stamped every unstamped line of the stay with its own date, including the lines written when the stay was booked; a receipt dated between the booking and that save (a transfer ticked with its own date) was then frozen without those lines, and its options money cut over no options line. Only the lines the save itself wrote take its date; the others keep the booking's (`specs/pricing/pricing-components.md` rule 100).
- **A guest-app card link pays only the order it was issued for.** After the guest app was erased and reinstalled, an old open link could pay a new order that had taken its id. The order id counter now also restarts above the orders an open link names, and a link whose order points to another link sells nothing and owes its money back (`specs/plugins/plugin-removal-resilience.md` rule 23).
- **One moment for the lock, the sale and the SAS** (spec `pricing-components.md` rule 102, stabilisation loop t2). The stay clock now reads the validated arrival (check-in box or committed arrival SAS) as the start of the stay, so the fiche lock and the moment of a new sale agree: a sale on an arrival marked before its hour is written whole to the departure and can be undone (it wrote part of the line to no bucket). The save and every sale gesture read the `now` their caller injects, never the wall clock. Card money paid before the arrival stays netted after the check-in hour: the arrival SAS no longer asks it again nor writes it into the complement. Past the check-in hour, until the arrival is validated, an unpaid order line is changed at the door and stays in the arrival complement. A custom line appended under a label the stay holds is numbered on the arrival SAS and the fiche too, and the guest app's evening supplement is read back by a stable key. The sale detail's arrival and departure buckets are the stored complements. +10 server tests.
- « Ventes du séjour » on the fiche of a started stay sells again and moves its lines while the mid-stay window is open; only a closed fiche or a stay whose departure is collected takes the panel's actions away (specs/pricing/pricing-components.md rules 27, 37).
- A fiche with unsaved edits holds the panel's writes (« Enregistrer d'abord les modifications. ») instead of re-reading the stay and silently dropping the typed edits; after a write on a clean fiche the page re-reads without its loading screen, keeping the scroll and the administrator's unlock.
- The panel renders the `saleDetail` the fiche already read, as the fiche's payload intended: no second request on opening (rule 31).
- **Plugin `hourly-resources`** — The outside-visit dialog no longer shows a stored invoice reason that does not apply: none without Qonto or with nothing to invoice (`invoiceable.silent`), and none while a payment or a draft is being typed (specs/sas/outside-booking-sas.md rule 48).
- **Plugin `hourly-resources`** — The resource planning rows and cards carry `actions` (`noShow`, `arrive`) judged on the server's clock, and « Client absent » answers the booking with them: « Arrivée » no longer compares the session's day with the browser's clock, and the booking dialog no longer reads the booking a second time (rules 6, 27).
- An external VAT rate emptied in an article form is refused with the field named instead of being ignored (rule 11).
- On a phone, « Vente hors séjour » is one button at the top of Suivi financier from the first frame; it no longer jumps down to the day's card when the dashboard arrives (specs/pricing/pricing-components.md rule 88).
- **Sale dialogs keep the focus, the typed text and a way out** (specs `plugins-phase-1-sdk.md` rule 54, `outside-booking-sas.md` rule 54, `pricing-components.md` rule 117, readings of 2026-11-18). The billing address of the « Facture » block can no longer be typed into while the invoice question is pending: a refusal, « Caisse interne » or a silent answer used to remove the field being typed in, losing the text and dropping the focus on the page. When a server answer, « Réessayer » or a collected line removes the control that holds the focus, the focus now stays in the dialog, on the nearest block still shown. The check-in's « Séjour » step and the check-out's extinguisher page say « Montant indisponible » with « Réessayer » when the preview fails, instead of « — » for ever, and the stay's settlement buttons wait for an amount. « Vente hors séjour » offers « Réessayer » when its total or its articles could not be loaded.
- **Nothing moves when the answer comes** (same readings). « Vente hors séjour » opens as a full-height sheet from a tablet up, so its « Total » row, its VAT line and its buttons stay where they are when the total arrives (before: up to 101 px); an article not priced yet shows « — » in its place; the outside visit's summary puts several VAT rates on one line; a booking paid now reads « Enregistrer et facturer » as soon as the « Facture » box is shown ticked. On a refusal or a failure some content may still move: that is accepted.
- **The check-in / check-out wizard keeps the keyboard in place** (spec `arrival-departure-sas.md` §3.0, reading of 2026-11-18). Every page change, forward or back, puts the focus on the new page's title: it no longer falls on the page, and it no longer stays on a footer button that the next page reuses for another answer (« Suivant » becoming « Valider et terminer »).
- **A failed price check no longer leaves stale figures on screen** (specs `plugins-phase-1-sdk.md` rule 54, `pricing-components.md` rule 117, `outside-booking-sas.md` rule 54, loops t23–t24). « Vente hors séjour », the outside visit's arrival, the hourly booking, the SAS recaps, the payout split and the platform penalty show « — » (or « Prix indisponible ») with the reason and « Réessayer », accept no payment on the unknown amount and keep saving disabled until a new answer; what is being typed stays in place. The error goes as soon as the draft changes, the « Facture » block waits for the new answer instead of flashing « Facture non vérifiée », and removing the last line no longer leaves a « Réessayer » on an empty sale.
- **The reservation fiche says when its live price could not be recalculated** (spec `reservation-save-keeps-pricing.md` rule 21). A failed live quote used to leave the previous figures on screen with no word; the fiche now shows « Tarif non recalculé : les montants ci-dessous ne sont pas à jour. » with the reason and « Réessayer », and dims the finance card until a price lands. Saving is unchanged: it recalculates before writing. A price the server refuses shows its reason without « Réessayer » (the same request would be refused again).
- **No more false invoice refusal while an hourly booking or a visit arrival is being edited** (specs `outside-booking-sas.md` rule 54, reading of 2026-11-18, loop t24). The question « can this payment be invoiced? » is now asked only once the new amount is known and the payment lines have followed it; before, it was asked with the payment of the older amount and answered « Les moyens font … dus » for about a second, while the booking's button read « Enregistrer » instead of « Enregistrer et facturer ».
- **The amounts typed in « Plusieurs moyens » are no longer reset** (spec `mixed-method-payments.md` rule 59). In the arrival and departure SAS, the payment lines come back exactly as typed after a failed recompute, after going back a step and returning to the summary, or when the amount due comes back from 0; a line that no longer fits the new amount is left as typed and the meter says so.
- Several payment methods: a collect button is never enabled, even for one frame, on lines typed for a total that just changed, and the commit refuses them — no shortfall choice made for an older total can be sent (SAS, counter sale, fiche, ledger rows, mid-stay notes, visit arrival and hourly booking; `specs/payments/mixed-method-payments.md` rule 59, reading of 2026-11-19).
- Platform penalty: an amount with more than two decimals is refused on the field, as its message says.
- Visit arrival and hourly booking paid « now »: while the invoice check for the payment being typed is on its way, « Créer la facture dans Qonto » is drawn pending (disabled, ticked or not as left, address kept) instead of showing the previous payment's answer as current (`specs/sas/outside-booking-sas.md` rule 54, reading of 2026-11-19).
- Platform penalty, payout split and « Modifier la répartition »: while the draft cannot be priced (an amount emptied or unreadable) the screen no longer shows the figures of an earlier draft as current; it shows « — » until the draft can be asked again (`specs/plugins/plugins-phase-1-sdk.md` rule 54, reading of 2026-11-19).
- SAS « Plusieurs moyens »: when the lines come back on their own (after a failed recompute, a due back from 0) the focus stays on the control just used; only opening the block focuses the first amount (`specs/payments/mixed-method-payments.md` rule 59, reading of 2026-11-19).
- Several payment methods: a shortfall choice (« Geste commercial », « Reste à percevoir ») is kept only for the amount due it was chosen for; when « Plusieurs moyens » comes back on another total, or the total changes while it is open, the typed amounts stay and the question is asked again before anything can be recorded (`specs/payments/mixed-method-payments.md` rule 59, reading of 2026-11-19).
- Server tests: four arrival-day cases of the stay clock judged « today » in the runner's time zone while the stay clock judges in Paris, so they failed on CI (UTC) once Paris had passed midnight, the last hour (two in summer) before midnight UTC; they now run at a fixed Paris moment and check both sides of the check-in hour (`specs/tech/server-test-isolation.md` rule 6, reading of 2026-11-19).
- Payout split, « Modifier la répartition » and platform penalty: an amount typed with its decimal separator last (« 100, ») reads as the whole amount instead of flashing « Montant invalide » / « — » for one keystroke.
- Money dialogs (counter sale, outside visit arrival, hourly booking, SAS arrival and departure recaps, « Nouvelle note », platform penalty, payout split, credit link, the fiche's « Encaisser en une fois » and ledger payment forms) now share one contract module (`client/src/hooks/useMoneyCommit.jsx`, SDK 2.32.0): the payment lines the operator typed stay as typed when the due changes, after a failed recompute and when their block comes back — the default card line of the whole due follows the new due until it is typed; a click on a commit button keeps the focus in the dialog while it is busy (no longer on the page or the dialog itself); a refusal of the server (4xx) shows its reason without « Réessayer », which stays for a server that did not answer (5xx, 408, 429). Nothing about the amounts changes: they are the server's (`specs/plugins/plugins-phase-1-sdk.md` rule 58).
- A generative test harness drives every money dialog through thousands of generated runs (operator gestures, server answers held, failed, refused or answered out of order) and checks the six invariants of rule 58 after every step; a failing run prints its seed and a shrunk list of steps.
- Money previews no longer ask again a draft that came back to the one already on its way or already answered (« Plus 15 minutes » then « Moins 15 minutes »): for one render the screen read the earlier answer as current and then as pending, so the visit's and the booking's invoice question could leave for a draft about to be asked over, and the booking's save could send a price just put back in question. A draft back to a failed one is still asked afresh.
- « Ajouter un produit » on the fiche follows the same contract: a failed price says why with « Réessayer », « Ajouter » waits for the price of the product and quantity on screen. A visit's « Valider l’arrivée » no longer lights up for a frame when a quantity goes up and back down.
- Counter sale (« Vente hors séjour »): typing the e-mail, the name or ticking « Enregistrer comme client » no longer blanks the Total and the payment nor erases the typed payment lines (CB 2 + Espèces 4,00 came back as one card line); in « Envoyer un lien » the mode switch stays. The quote carries the address once it is one; the sale stays refused on an invalid address or a missing name (`specs/plugins/plugins-phase-1-sdk.md` rule 54, reading of 2026-11-19).
- « Nouvelle note »: a failed total shows « — » with its reason and « Réessayer » instead of « 0,00 € »; while the total is recomputed the settle buttons wait for it; the « Plusieurs moyens » lines stay as typed and take the focus only when opened (`specs/sas/mid-stay-notes.md` rule 22, reading of 2026-11-19).
- **Plugin `guest-app`** — At the arrival SAS, removing one bath of an order with two baths removes that bath's evening supplement only (read by its `evening:resource:<id>` key); the other bath keeps its supplement, and a session can be taken off an unsupplemented bath (guest-app rule 112 a).
- Guest app: a refunded card order of a cancelled stay keys its lines as the refund register does, so two orders of the same article are two lines and giving back one never reads the other « Remboursée » (guest-app rule 112 b).
- Outside-visit documents: money a payment link brought above the reste now pays the lines sold or made payable again before anything is owed back,
  and its « À rembourser » row shrinks or closes with it; a link surplus marked refunded or kept as a tip no longer pays a line sold later; the
  « Ligne payée » confirmation names what the change would really give back, and asks nothing when the money only moves to the reste.
- While the fiche re-reads after a sale in « Ventes du séjour », every field is really read-only: the « Logement », hour, « Plateforme » and « Réduction sur » selects no longer open, so a change made then can no longer be dropped or shown without being saved; the summary keeps the last figures on screen instead of blanking until the new quote; and a re-read that fails keeps the page, read-only, with « Fiche non relue après la vente. » and « Réessayer », instead of replacing the fiche with the load error (specs/pricing/pricing-components.md rule 101).
- **Plugin `hourly-resources`** — At « Payé maintenant », the arrival of an outside visit and the booking dialog wait for the server's answer on the invoice before saving, keep the last answer on screen while a new one is asked, and show « Facture non vérifiée pour ce paiement. » with « Réessayer » when it fails; « Caisse interne » and any other refusal under « Facture » are the server's words, no longer guessed from the tenders (specs/sas/outside-booking-sas.md rule 54).
- **A sale outside a stay keeps its books, its invoice and its « À rembourser » rows in step with its money** (stabilisation loop t4, B4-1 to B4-6): a paid line offered, removed or cancelled whose row is closed « rien à rembourser » is now money kept as a tip, like a kept link surplus — its revenue and VAT leave the journal on the close day and the tip is booked, so the journal states exactly what the Qonto invoice states; a closed row is no longer subtracted forever from what the sale owes (a line made payable again is asked again, removing a line owes what its money no longer pays); a cancelled sale gives back the lines no other row was opened for first; the invoice is refused « Caisse interne » only while the sale still holds caisse-interne money; the preview of a sale shows the lines the unallocated money will pay and the rows at the amounts the save leaves them.
- **The Qonto invoice of a sale states the VAT the books declare** (B4-4): Qonto computes the VAT item by item; the items of each VAT class and rate are now sent so their VAT is the one cut once on the group, as in the journal (two beers at 6,50 € : 2,17 € of VAT, no longer 2,16 €).
- Selling an extra: a discount reduced or removed on an arrival line before or at the open arrival gives the money back to the arrival complement; before, the arrival collected the line whole and the departure billed the given-back part a second time.
- Sales: a line paid now (cash, card terminal) then offered or discounted keeps its money credited to the stay: it comes off the arrival complement still due (then the end-of-stay remainder, then an unpaid solde of a direct stay); what nothing can take is the trop-perçu confirmed as owed back, and on a platform stay the gesture is refused. Before, the SAS asked the guest again for the money already in the till (pricing-components rule 104).
- Sales: unticking the arrival before the check-in hour keeps the start of a stay whose arrival complement was entered by hand, so its departure sales keep their money (rule 103 b).
- Sales: a quote paid now announces the buckets the sale writes (no departure amount the note settles at once) (rule 30).
- Sales: before the arrival, a plan line of a stay whose arrival complement was collected early is no longer offered or moved to the departure (rule 95).
- Sales: a discount given back after the arrival is validated stays at the departure across later sales, and « Ventes du séjour — au départ » lists that part (rule 103 d).
- Guest app: one judge decides whether an app order is still changed at the arrival SAS (`extraSale.arrivalOpenAt`, SDK 2.32); on a stay whose false start was kept the order shows read-only until the check-in hour and the refusal no longer claims the arrival was validated (guest-app rule 111 a).
- Outside visits: a link surplus kept as a tip is booked on the Paris day of the application's clock when it is closed, never on SQLite's clock (outside-booking-sas rule 50).
- After a re-read of the fiche that fails following a sale in « Ventes du séjour », the mini-planning strip is read-only too: a click on one of its days no longer moves the dates of the read-only fiche, which « Réessayer » then dropped (specs/pricing/pricing-components.md rule 101).
- **Plugin `hourly-resources`** — At « Payé maintenant », a refusal or a failure of the arrival's draft is shown once, no longer a second time for the payment typed with a second « Réessayer » (specs/sas/outside-booking-sas.md rule 54).
- A payment of an outside sale dated before an earlier payment day no longer re-cuts the VAT of a month already exported: the document journal cuts each VAT group in the order the money was recorded.
- The Qonto invoice of an hourly booking states the VAT its journal declares (a session with free time at 10 % no longer drifts a cent), and a discounted basket that Qonto makes fold stays invoiceable with a rounding line.
- Selling an extra: a discount given back on an arrival line after a kept false start (ticked then unticked before the check-in hour) stays at the departure; before, the arrival baseline was raised and the given-back money left every bucket once the arrival was ticked.
- Startup repair of arrival baselines: a stay whose arrival complement is overridden keeps its baseline across a restart, and a stay whose stored dates cannot be read is skipped and logged instead of stopping the server.
- Outside visits: closing a lowered-line refund row no longer fails when it takes money twice from the same line; the refund rows are merged per line.
- A stay's per-line paid amounts are rebuilt before they are read when a payment was changed outside the application's hooks.
- Selling an extra: offering, discounting or removing a paid line from the reservation form is judged exactly as from the line's own action. A paid line can no longer be removed (offer it instead), and money paid on a line no remaining amount can take back is a confirmed overpayment owed back to the guest, on platform stays too (the establishment collected it). Before, a card order paid in the guest app then offered in the form left its amount on no bucket.
- A paid line once offered can be billed again but is neither removed nor moved, and a later sale of the same article no longer reads as already paid.
- Offering then re-billing a paid line on a stay whose arrival complement the engine no longer reproduces asks nothing again; the refund owed is closed instead. A confirmed save that lowers the overpayment lowers the refund owed too.
- The credit of a paid line given back is shown as its own « Déjà réglé (…) » line in the arrival e-mail, the arrival SAS recap and « Ventes du séjour — au départ », and the end-of-stay line it lowered says so; each article keeps its price.
- A note paid online (guest-app or shop card payment) can no longer be cancelled; its money is refunded through the register.
- The check-in box ticked before the arrival day no longer closes the arrival for app orders: the arrival is validated from its day only.
- **A paid line offered on a platform stay can be refunded from the fiche** (`specs/pricing/pricing-components.md` rule 106 a): the money a note paid to the establishment and the operator confirmed as owed shows as the « Trop-perçu » row with « Rembourser », the refund dialog opens pre-filled with it, and the refund settles it. Before, the obligation existed but no screen of the fiche showed or paid it, and a refund on the trop-perçu was refused.
- **Cash note money is refunded from the caisse interne by default** (rule 106 b): when the excess is money a cash note took, the refund dialog defaults to « Caisse interne », so the default refund writes no credit note for money never booked.
- **The sale panel's « Reste à payer » reads what the stay still asks** (rule 106 c): its open acompte, solde, installments and complements, instead of every line minus what was paid on lines only — a fully paid stay no longer shows its whole price. On a platform stay it is the net still to collect, the same figure as the payment register's « Reste à percevoir ». Display only; no stored amount moves.
- **The « Déjà réglé » credit is listed in the fiche's sale panel** (rule 104 e) as a read-only line; at the departure it no longer offers « Offrir » (which answered « Ligne introuvable »), and an arrival SAS draft no longer lists a credit its total no longer takes.
- **A cancelled stay's refund dialog offers a card order paid before the arrival on its own line** (rule 106 d), no longer inside « Hébergement », and refunding it there closes the amount the stay owed back for it.
- **A note paid online can no longer be adjusted from the fiche** (`specs/guest-app/guest-app.md` rule 113 a): « Modifier la note » refuses a new amount or « Caisse interne » on an app or shop card order, as « Reporter au départ » already did; only its date can change, and the fiche no longer draws those actions on such a note. Before, lowering it asked the guest again for money paid online, and « Caisse interne » took card money off the books.
- Note money already refunded on the trop-perçu no longer counts as credit: a line sold after the refund is asked in full at the departure, on direct and platform stays, whether the note was paid by card or in cash — before, the stay's total rose and nothing was asked (pricing-components rule 110).
- The trop-perçu of a note line offered, discounted or lowered is pre-filled on « Prestations complémentaires » (or « Activités »), so its avoir reverses the account that booked the sale instead of the accommodation (rule 111).
- A trop-perçu made of cash and card notes opens the refund dialog on the cash part « Caisse interne » and announces the rest, which then defaults to the means it came by: the avoir covers only booked money (rule 112).
- A paid line offered and whose money was then refunded can no longer be un-offered or un-discounted: every save (fiche, line actions, arrival and departure SAS) answers 409 « Ligne remboursée : la revendre comme une nouvelle ligne. », and the fiche and the SAS no longer offer « ✓ Offert » on it — before, the guest kept the line and the money (pricing-components rule 108).
- On a cancelled stay, a refund given back on a line a note paid settles only the obligation of that line (the note money beyond what the line still charges), never another line's (rule 106 d).
- The « Caisse interne » default of a save's trop-perçu is capped by what the save charges anew, so a save that adds an unpaid line never defaults booked money to the caisse interne (rule 106 b).
- **plugin:sas — unticking « Offert » on a paid line at the arrival SAS settles it the fiche's way** (`specs/pricing/pricing-components.md` rule 109): the line is billed again and its card payment pays it again, so the refund the offer had opened is closed, and the credit the offer had taken off an unpaid balance is asked again. Before, the money was either still shown as owed back or never asked again.
- **A plain « Enregistrer » keeps the lines of a stay booked before 4.2.0** (rule 82 reading): a missing automatic option (early arrival) no longer re-prices a save that changed nothing, which dropped a sold line its lodging no longer offers and moved the price.
- **The live « Trop-perçu » of an edited fiche reads what the save keeps** (rule 106 a reading): it is floored only by the note money no line claims, so an edit that absorbs a confirmed excess (a discount taken back) reads 0 again.
- **An edited fiche keeps showing the money owed back** (`specs/pricing/pricing-components.md` rule 106 a): on a platform stay, typing anything on the fiche no longer hides the « Trop-perçu · À rembourser » row of a paid line that was offered; the live preview reads the open obligation as the stored fiche does. Display only; no stored amount moves.
- **plugin:sas — « Garder » on a paid line puts it back to billed** (rule 107 d): after the « Ligne déjà payée » question at the arrival or the departure SAS, « Garder » removes exactly the paid line the server names from the offered set, so the recap shows its price again and « Valider et terminer » does not ask the same question twice. The confirm button is red, as in « Ventes du séjour ».
- **Plugin manifests — one wording for what they need**: sas 1.11.0, guest-app 1.3.0 and hourly-resources 1.8.0 now say the same thing about what they need: « Demande GuestFlow 4.2 (SDK 2.32). ».
- **plugin:sas — reception can no longer undo a refund decision at the SAS** (`specs/sas/reception-role-checkin-only.md` rule 18, loop t8 A8-1): an offered paid line whose money is owed back to the guest is shown locked offered to an « Accueil » account at the arrival and the departure, and a commit that bills it again is refused with « Ligne déjà payée : à voir avec l’administrateur. », nothing written. Before, one untick closed the administrator's 30 € refund.
- **plugin:sas — the reception refusal names the lines it refused, without amount** (A8-2): the dialog puts exactly those lines back to billed, as « Garder » does for the administrator, so the next « Valider » goes through.
- A refund of a stay's own trop-perçu (a solde line discounted before the arrival) is no longer read as note money already refunded: a note line offered afterwards keeps its credit, can be un-offered, and a cash note still refunds through the caisse interne (pricing-components rule 115, loop t8 B8-2).
- A note line discounted refunds its excess on « Prestations complémentaires » (70600010), as an offered one does, instead of « Hébergement » (rule 111 reading, loop t8 B8-1).
- On a platform stay whose arrival complement was collected before the arrival, offering, discounting or lowering a line of it now asks to confirm the trop-perçu and keeps it owed back on the line's poste; the money no longer vanishes (rule 116, loop t8 B8-5, also on master). Removing such a line is refused (offer it instead).
- A line lowered before the arrival on a collected complement no longer makes every later sale of the stay fail with « Une prestation vendue à l'arrivée ne peut être ni retirée ni réduite. » (loop t8 B8-6).
- After a note's trop-perçu was refunded on « Prestations complémentaires », cancelling the stay no longer takes that refund off « Hébergement »: the cancelled register deducts a refund that names no line from its own poste first, so giving everything back returns each poste exactly what it collected (reservation-refunds rule 49 reading of 2026-11-16).
- **plugin:sas — the arrival « Séjour à régler » is the amount the commit marks paid** (`specs/pricing/pricing-components.md` rule 117): when unticking « Offert » on a paid line raises the unpaid balance, the stay step and the recap show the raised balance, and a commit sent with a recap read before that change is refused (409 `STAY_DUE_CHANGED`) and read again. Before, the SAS could mark paid 45 € more than it had shown.
- **plugin:sas — offering a paid line at the arrival SAS credits the unpaid balance like the fiche's line action** (rule 118): no refund to confirm when the balance still due absorbs it. Before, the same gesture at the same hour left 45 € owed back while the full balance was still asked.
- **Deleting a refund on the trop-perçu gives its money back as credit first** (rule 119): what the stay still asks (open complement, end-of-stay remainder, balance, deposit) absorbs it before anything is owed back again, so « refund deleted, then a line sold » and « line sold, then refund deleted » end the same.
- **« Enregistrer et rembourser » proposes the right refund** (`specs/pricing/pricing-components.md` rules 112, 113): after a paid in-stay line is offered in the fiche, the refund window opens on « Prestations complémentaires », on a platform stay too (it fell back on « Hébergement » and the avoir reversed 70600000), and on a trop-perçu paid partly in cash it opens on the cash part « Caisse interne » first, then the rest by the means it came by — as from the ledger's « Trop-perçu » row. The avoir covers only the booked money. The cash announcement disappears when another means is chosen.
- **A refunded offered line is locked at once** (rules 108, 114): right after the refund that gives back a paid line's money, the fiche reads « ✓ Offert · remboursée » without the toggle (it needed a reload), and deleting that refund gives the toggle back. Custom lines are matched on the key the server serves.
- **A line sold unpaid after a paid solde line was offered or discounted is paid by that money first** (`specs/pricing/pricing-components.md` rule 121, loop t9 B9-2): the sale API, the fiche and a deleted refund now end the same — the stay never asks for the new line while it still owes the freed money back. Once the arrival complement is collected, the refund of a solde line offered is proposed on « Prestations complémentaires » (70600010), not on the accommodation.
- **A solde line whose trop-perçu was refunded cannot be put back to billed** (rule 108 reading, B9-4): un-offering or removing its discount answers « Ligne remboursée : la revendre comme une nouvelle ligne. », as for a note-paid line; the fiche no longer offers the gesture. Before, the guest kept the line and the money.
- **Platform stays: the collected arrival complement's freed money pays what is still due, like a note** (rule 116 reading, B9-3), and offering a line that credit paid owes the credit back again. A caisse-interne refund of complement cash is no note money (B9-1): the rest of a mixed excess is proposed by transfer.
- **Two lines of one article keep their own routing inside the stay** (rule 85 reading, B9-5): the paid solde's beer no longer moves to the complement and is no longer asked again at departure when the same article was sold at the arrival.
- **Platform stay: the arrival complement's cash refunded through the till is not proposed again** (`specs/pricing/pricing-components.md` rule 115 reading, loop t9 D9-1): after a caisse-interne refund of a complement line, a card-note line offered next is refunded as card money only. Before, the till's 30 € was proposed a second time and 30 € of booked card revenue got no avoir.
- **A lowered paid line's « À rembourser » row closes through a refund only** (rule 120, D9-2): `PATCH /refund-obligations/:oid` answers 409 `OBLIGATION_REFUND_ONLY` on a `lineLowered` row, so a line whose money was given back can no longer be put back to billed after a hand close.
- **Creating or deleting a refund is one write** (rule 119 reading, D9-3): the refund row, its history entry, the obligations it settles or reopens and the credit it gives back change together or not at all.
- **The `refund_obligations.noteCents` column and its backfill run in one transaction** (rule 115 reading, D9-4): an interrupted upgrade can no longer leave already-settled rows unstamped.
- **plugin:sas — the arrival check-in no longer drops an arrival complement the price engine now places in the unpaid solde** (`specs/pricing/pricing-components.md` rule 122 a, loop t9 S9-1): on a stay booked before 4.2.0 whose solde was un-marked from the fiche, validating the arrival without changing anything set the complement to 0 € while the solde stayed as stored, so the stay asked less than its total (60,40 € on the stay concerned). The complement is now kept.
- **Offering a paid extra on an older stay credits what is still due, as the check-in does** (rule 122 b, loop t9 S9-2): on a stay booked before 4.2.0 whose arrival complement the price engine now computes higher than the stored one, offering a paid line from the fiche credited that unstored part, so the money was owed back while the end-of-stay remainder still asked it in full. The credit now goes to the end-of-stay remainder, the solde and the acompte still due; a line sold while such a refund is open absorbs it.
- **plugin:sas — a sale at check-in paid by money owed back to the guest lowers what is owed** (rule 122 d, loop t9 A9-1): when a paid line had been offered and its money was owed back, an extra sold at the arrival check-in was paid by that money but the full amount stayed proposed for refund. The amount owed now shrinks by what the sale used, and the check-in recap shows the « Déjà réglé » line.
- **plugin:sas — the lines of an arrival complement already collected can no longer be offered at check-in** (`specs/sas/sas-offer-complement-lines.md` rule 12 reading, loop t9 A9-2): the « Offrir » button was drawn and the check-in reported the gift, but nothing was recorded.
- **plugin:sas — reception is no longer stuck on « Ligne déjà payée » at check-in** (`specs/sas/reception-role-checkin-only.md` rule 18 reading, loop t9 A9-4): a line offered by the administrator after the dialog opened shows offered, and the refusal puts it back to offered so the next « Valider » goes through.
- **plugin:sas — the arrival « Séjour » step follows the stay amount the check-in will leave** (`specs/pricing/pricing-components.md` rule 117 reading, loop t9 UI9-1): once the recap is priced, the step is shown only when the stay is still due and shows exactly that amount. Before, a solde settled by a gesture at the recap still showed its stored 300 € on the step, and a solde the recap raised from 0 € had no step at all, so it was left unasked at the door.
- **Refund dialog — the « paid in cash » announcement disappears once the proposed lines are changed** (rule 112 reading, loop t9 UI9-2): typing another amount, removing the line or ticking a refundable line no longer leaves « Reste … à rembourser ensuite » on screen.
- **E2E — the VAT specs no longer run beside the reconciliation, laundry and support-access specs** (`specs/tech/e2e-playwright-smoke-suite.md` rule 20 reading, loop t9 E9-1): a reservation created by one of them between the regime-switch preview and its confirmation made the switch stale in parallel runs.
- **One home for the outside rate and the visits' money** (specs `outside-booking-sas.md` rule 47, `pricing-components.md` rule 98, `plugins-phase-1-sdk.md` rule 50 amended; stabilisation loop t1). The catalogue's rate for resources is the booking dialog's and the invoice's too; a resource, lodging or client whose visit holds money on its sale can no longer be force-deleted; the hourly-resources removal warning names that money and the counter keeps a sale whose booking is gone; deleting a refund made on the trop-perçu reopens the « À rembourser » rows it had settled; the SDK floor of `ctx.articleFamily` is 2.30.0. +6 server tests.
- **Outside visit — a sale keeps its client and its e-mail record** (`specs/sas/outside-booking-sas.md` rules 8a, 42). The client cleanups no longer delete a client who has a sale outside a stay, nor the shared « Passage » client, and deleting either is refused. The e-mail sent for a sale (a payment link, a failed send included) is kept as long as a stay's, instead of being purged the same day.
- **Payment allocations are written as money moves**: a payment ticked, taken back, split, refunded or paid by link after the boot is allocated to the stay's lines in the same transaction (before, only the boot's backfill wrote them).
- **The platform statement can be entered after the payout.** On a platform reservation, clicking the amount of the payout row now opens « Montant total payé par le client » and the commissions even when the payout is already received or the stay is over (locked fiche), without unlocking it. The correction is written at once, re-splits the received transfer between turnover and commission without moving the money, shows the net against the transfer before « Valider » (a gap is accepted with a warning), refuses any statement that would also change the tourist tax, the complement or the options, and appears in the history as « Relevé plateforme corrigé ». Every finished stay listed by « À vérifier » under « Séjours plateforme terminés sans « Paiement plateforme » » can now be cleared from its fiche. (`specs/platforms/platform-statement-after-payout.md`)
- **An early-arrival option a stay never stored is no longer asked again at departure (pricing refonte, PR B)**: it stays in the stay total as before, a started stay does not owe it at check-out, and the next save of a stay not yet over stores the line at its price, which a later catalogue edit no longer moves.
- **Accounting — a receipt keeps the VAT cut of its month** (`specs/pricing/pricing-components.md` rules 61-63). On a stay booked from 4.2.0, a receipt is split over the lines sold by its payment day; a line sold later on the same stay no longer re-splits the receipts of a month already declared.
- **Accounting — a receipt keeps the cut it was paid with** (`specs/pricing/pricing-components.md` rule 99, stabilisation loop t1 B-4). On stays booked once 4.2.0 is installed, the sale lines each payment day is cut over by VAT class are frozen when the money is taken: a paid line removed or offered later no longer moves an already declared month by a cent. Stays booked before keep their figures.
- SAS: a reception account offering or removing a paid line is refused without the refund amount and cannot force it (`forceOverpayment` ignored); admin unchanged (specs/sas/reception-role-checkin-only.md rule 18).
- **Refund register and fiche lines across a restart** (spec `pricing-components.md` rule 97, stabilisation loop t1). A restart no longer adds a second « À rembourser » row beside a guest order's or a quote's own (nor reopens one already refunded), and a refunded sale link no longer stops the server at boot; settling a withdrawn payment refuses an outside sale's link; a line added on the fiche keeps the day it was sold and its moment. +6 server tests.
- **Outside-sale documents and visits** (spec `outside-booking-sas.md` rules 44-46, stabilisation loop t1). A paid line offered or removed on an outside sale, or a paid sale cancelled, now opens an « À rembourser » row closed by « Marquer remboursé », and the visit's invoice waits for it; the confirmation names the amount; the reception no longer sees the customer's e-mail address nor a matched client's name, and can no longer ask the invoice; the billing address is written only with an accepted arrival; a client changed on a booking follows on its sale document; the screens receive « Client absent », the invoice, « Retirer le lien », the link's validity, the « À rembourser » block's title and day, and the VAT class names from the server. +15 server tests.
- Fiche: a stay's sales detail uses the stored amounts (lines and accommodation), instead of a new calculation that could show a price other than the one sold, for example 0 € for a bath billed 50 € (specs/pricing/pricing-components.md, rules 31 and 74).
- **Extra sales — custom lines, moves and breakfast before the arrival** (spec `pricing-components.md` rules 94-96, stabilisation loop t1). A custom line paid by card before the arrival (the guest app's evening supplement) is settled instead of failing and leaving the card money on no stay; a second sale of one custom label is written « Libellé (2) » so its discount, payment and removal are its own; before the arrival a line can no longer be moved to the departure (409 `MOMENT_NOT_AVAILABLE`, `saleDetail` serves each line's `moments`); the stay's first breakfast sold before the arrival goes to the arrival complement and a breakfast morning paid by card is settled on its line; a sale rewrites no instalment row of a plan it does not move; the quote refuses a payment before the arrival like the sale. +11 server tests.
- **Pricing — a sale moves the stay by its line, and by nothing else** (`specs/pricing/pricing-components.md` rule 93). Selling, offering, discounting, moving or removing a line now adds, changes or removes that line's amount only: the nights, the extra guests, the tourist tax, the platform price, the deposit, the balance and the other buckets keep their stored figures, even on a stay today's engine no longer reproduces (a platform's tax mode changed since, a price agreed by hand). The quote is exactly what is written. A line already sold is kept when its article is no longer offered at the lodging, and an hourly line keeps the hours it billed; a started stay no longer refuses every sale for that reason. A card order paid before the arrival is no longer asked again at the door.
- Selling an extra: the moment a line announces and the bucket its money lands in come from one judge (`extrasCarvedOut`, `specs/pricing/pricing-components.md` rule 103). A stay whose arrival complement was collected before the arrival now sells to the departure everywhere — label, bucket, e-mail, departure section, « déplacer » — instead of announcing « À payer à l’arrivée » for money written to the departure; unticking « Arrivé » before the check-in hour undoes the false start (the lines it carved out return to the arrival with their money).
- Selling an extra: at an open arrival (check-in hour passed, arrival not validated) an arrival line offered by mistake can be billed again, discounted or removed at the door (before: 400 `ARRIVAL_EXTRAS_FROZEN`).
- Selling an extra: a line discounted on the fiche is weighed net by the arrival baseline — it no longer blocks every later sale once the stay has started, and it can be moved to the arrival and back.
- Arrival SAS: the recap lists what it collects — a line moved to the departure is no longer listed, a discounted line shows its net amount; two linen items whose own labels end in « (n) » keep their own rows on a re-run.
- Fiche save: a line added on a stay whose plan is settled reads « À payer à l’arrivée » (its money goes to the arrival complement), and a line added during the stay reads « À payer au départ »; `saleDetail.buckets.plan` is the stored deposit + balance; a sale `atArrival` is refused 409 `ARRIVAL_CLOSED` once the arrival is validated or its complement collected, and its quote announces the arrival bucket.
- Un-offering a paid line whose money had absorbed the whole arrival complement no longer asks that complement again at the arrival.
- A paid line lowered after a refund on the trop-perçu no longer owes the already refunded money a second time.
- The arrival SAS reopens an offered line of an article sold on several lines under its own line, so validating it keeps exactly that line offered.
- The arrival and departure SAS judge a paid line they offer like the fiche: the trop-perçu is asked to confirm (« Offrir · X à rembourser ») and, confirmed, owed back.
- **Sale outside a stay — the money given back leaves the books** (`specs/sas/outside-booking-sas.md` rule 49, stabilisation loop t1 B-1). « Marquer remboursé » on a paid line offered, removed or cancelled now records the refund on that line, and the journal books an avoir of the sale on the refund day (revenue and VAT reversed, internal till excluded); before, the journal kept the line's revenue and VAT forever. Months already booked do not move.
- **Outside visit — a payment link that no longer bills the remainder is withdrawn at once** (`specs/sas/outside-booking-sas.md` rules 40, 41). Collecting the remainder at the counter, offering, removing or adding a line now withdraws the open link in the same step, so the guest can no longer pay it a second time. A link paid anyway is booked in full and its surplus is kept as a refund owed (one record per link, shown to the administrator on the visit).
- Unlocked fiche: offering an option is no longer refused on the grounds that the final price must stay the same; the price is recalculated by deducting what is offered.
- **Plugin `hourly-resources`** — Withdrawing or e-mailing a visit's payment link follows the rules of the other gestures: the reception on the day of the session only, nobody on a closed visit (no-show, invoiced); a payment that settles the remainder withdraws the open link (`specs/sas/outside-booking-sas.md` rules 7, 39, 40).
- **Phone — the fiche's total is no longer cut by the screen's rounded corners**: the page declares `viewport-fit=cover`, so the sticky total, the app bar, dialogs and the side padding keep clear of the notch and the home indicator.

### Removed
- **Old arrival of a resource booking** (`POST /api/resource-bookings/:id/arrival`, « Ressources à l'heure » plugin 1.8.0). The arrival screen goes through the visit routes (`/visit`); the old route has no caller left and is removed along with its server function.

### Migration
- `app_settings.bookingHorizonMonths` (default 12) and `resources.bookingHorizonMonths` (default 3) are added on startup. Existing installs move from the 730-day public limit to 12 months; existing resources are bookable 3 months ahead in the guest app. Both can be changed in Paramètres › Établissement and on the resource form.
- The gift-voucher plugin's settings (amount bounds, validity, VAT rate, price ideas) move into one `lodging` campaign « Bon cadeau séjour » (`gift_voucher_campaigns`, slug `sejour`): on sale when the voucher page address was set, otherwise a draft. `campaignId`, `contents` (default `{"kind":"lodging"}`) and `vatLines` are added to `gift_vouchers` and `gift_voucher_orders`; every existing voucher and order points to the campaign. No row is deleted; the migration is idempotent. The five settings are no longer declared by the plugin (the page « Bons cadeaux » edits them on the campaign from now on).
- Visual library and refunds: `gift_voucher_visuals`, `gift_voucher_visual_versions` and `gift_voucher_refunds` are created; `gift_vouchers` gains `visualVersions`, `cancelReason` and `cancelForced`. The terms a voucher order accepted (`gift_voucher_orders.termsVersionId` / `termsAcceptedAt`) are copied into the core's `terms_acceptances` (activity `lodging`, subject `voucherOrder`, channel `site`) when that table exists; the columns stay, unread and no longer written. The gift-voucher plugin no longer declares its mail template settings (`mailSubjectFr`, `mailBodyFr`, `mailSubjectEn`, `mailBodyEn`) nor `bookingUrl`; stored values stay in `plugin_settings`, unread. No row is deleted.
- « Mon bain »: `gift_voucher_uses` (a recipient's use of a composed voucher: slot, extra time, add-ons, contact, terms version, hold reference, state `held` / `booked` / `lapsed` / `refund_owed`) and `gift_voucher_unused` (what a voucher paid for that was not taken) are created, empty. The ledger is unchanged: a use writes its own `hold`, `release` and `redeem` movements under the keys `hold:use:<id>`, `release:hold:<movement>` and `redeem:use:<id>`.
- **Migration — `payment_tenders` accepts the prepaid method.** The CHECK on `payment_tenders.method` is widened to `'prepaid'` and the table gains the nullable columns `source`, `ref` and `label` (a plugin's prepaid line). SQLite cannot widen a CHECK in place: at the first boot the table is rebuilt in one transaction, every row, id and value copied as stored (existing split payments read exactly as before), its index created again; a second boot changes nothing. A rollback to the previous release runs on the rebuilt table (it knows neither the method nor the columns, and no row uses them until a voucher is applied).
- **Migration — `gift_vouchers.vatRatePercent`.** The gift-vouchers plugin adds the column `vatRatePercent REAL NOT NULL DEFAULT 10` (migration `gift_vouchers_vat_v1`, run once). Every voucher sold before it is backfilled to 10 %, the rate the new setting defaults to; no row is lost or rewritten otherwise, and a rollback to the previous release ignores the column.
- New empty tables, created on first start: `guest_home_blocks` (guest-app) and `home_catalog`, `home_readings`, `home_series`, `home_commands`, `home_connector_state` (gate-access). No existing row is touched.
- `plugin:guest-app` — `guest_home_blocks` is rebuilt to accept the `grid` kind (migration
  `guest_home_blocks_grid_v1`); every saved block is kept, and lodgings read back « Réseau » switched off.
- `resources.hourlyDegressiveTiers` (JSON, default `[]`) is added on startup. Existing resources stay linear and their prices are unchanged.
- **Migration**: `resource_bookings.freeHourAtDayRate` (NULL = booking priced before the rule, 1 = single hourly grid), no existing price is changed.
- **Schema of 4.2.0, named in full** (stabilisation loop t1): new tables `standalone_sale_obligations`, `standalone_sale_history`, `line_id_sequence`, `payment_allocations_dirty` (with triggers) and `departure_line_deletes` (an older version cannot delete departure-charge lines); new columns on the sale and reservation line tables and on `guest_app_items` (`offeredInPlace`). The backfill of the refund register from payment links runs once. No amount moved.
- `standalone_sale_obligations.lineRef` (nullable, NULL on every existing row): the line a `lineLowered` row was opened for (stabilisation loop t2, B2-1). A row the system cuts to nothing is closed `cancelled` by `system`. Ignored by the previous release; no amount moved.
- The boot repair of the arrival-extras baselines (`specs/sas/arrival-moment-is-the-check-in.md` rule 3, runs on every start) now clears a baseline only on a stay the stay clock has not started — before the arrival day, or on it before the check-in hour — and never one that carved a line out to the departure. Before, a restart between the check-in hour and the check-in tick erased the baseline the stay's own save had laid, and the departure part of a line that grew above it left every bucket. No stored figure moves on the existing stays (every baseline of the operator's copy belongs to a checked-in stay).
- `refund_obligations.noteCents` (INTEGER NOT NULL DEFAULT 0): the part of a settled `lineLowered` row that gave back note money (pricing-components rule 115, loop t8 B8-2). Added once; rows already settled when the column appears are stamped whole (`noteCents = amountCents`), the reading they had, so no figure moves. A reopened row is reset to 0. Ignored by the previous release.
- **Plugin `online-payment` migrations `reconciliation_v3` and `reconciliation_v3b`** — additive: the Mollie split, settlement, balance-transaction and settlement-failure tables, and `bank_transactions.qontoReference`. Reconciliation lines recorded on the bare key of a paid payment link are rewritten once to `<ledgerKey>#immediat` (idempotent, nothing lost). Every paid link is split the first time it is seen, from « Retenue appliquée depuis » (default: the reconciliation start date). A database that ran a draft of `reconciliation_v3` is brought to the final shape.
- **Plugin `online-payment` migration `reconciliation_v4`** — additive: the new table `mollie_settlement_statements` (the state, the attempts and the Qonto attachment of the statement of each Mollie credit). No existing row is touched; nothing is sent to Qonto until the operator sets a start date.
- Outside bookings: `resource_booking_holds` (a slot held for 15 minutes while a remainder is being paid: `resourceId`, `date`, `startTime`, `endTime`, `ref`, `expiresAt`, `releasedAt`) and `resource_visit_line_marks` (the elements a prepaid tender paid that the client did not take) are created, empty. Standalone payments may now carry a `prepaid` tender whose allocations (`payment_allocations.paymentRef` ending `:prepaid`) are off the books, like the caisse interne's but never counted as caisse-interne money. No row is changed or deleted; the migration is idempotent.
- Migration: `guest-app` (`guest_orders_counter_floor_v5`) and `hourly-resources` (`resource_bookings_counter_floor_v7`) raise their id counter above the ids still cited by `orderRef` / `originRef` — and, for orders, by the order payment links that can still be paid (`payment_links.basketJson.ref`) — so a plugin erased then reinstalled never reuses an order or booking id that stay lines, sales or an open link still name. No-op on an existing install.
- **Pricing allocations, stored data (pricing refonte, PR B)**: every paid deposit, balance, arrival complement, end-of-stay complement, mid-stay note and installment that kept no per-line detail now has one stay-level payment allocation derived from the stored amounts, so the sum allocated to a paid bucket is the bucket. No amount is rewritten and a second boot changes nothing.
- **Pricing lines, stored data (pricing refonte, PR B)**: every line of a reservation (option, resource, free line) gets a stable number that a fiche save keeps, and new columns record when a line is collected and what was sold (article, family, label). Each stay gets its « Hébergement » and « Taxe de séjour » lines, and tables for refund obligations, refund nettings and payment allocations are added. Everything is derived from what is already stored: no stored euro amount is rewritten (the new cent columns are copies of them, named in the entry « the remaining schema named in full »), the migration takes well under a second on the production copy, a second boot changes nothing, and the previous release keeps running on the migrated tables.
- **Pricing refonte B, the remaining schema named in full** (stabilisation loop t2): table `reservation_stay_lines` (one « Hébergement » and one « Taxe de séjour » line per stay); new columns on `reservations` (`discountTarget`, `'nights'` on every existing stay so the discount keeps applying to the nights; discount amount; cancellation kept and indemnity sums), on `options` / `resources` (`vatClass`), on the refund tables and on the three reservation line tables (source, collection moment, sale date, VAT, article, family, label). Backfilled once with derived copies of stored values: no stored euro amount is rewritten.
- Schema of the pricing refonte (PR C), no amount moved: new tables `standalone_sales`, `standalone_sale_lines`, `standalone_sale_payments`, `suggested_articles`; column `sellableExternally` (0) on `options` and `resources`; `payment_links` and `email_log` rebuilt once (rows and identifiers kept, `reservationId` becomes optional, column `saleRef`); `reservation_options` and `reservation_resources` rebuilt without their (reservation, article) key: the key is the line number, rows are copied in their physical order. The database's minimum version number (`schema_floor`, 4.2.0) is recorded: the update refuses to install a version older than the database. E-mail template `visit_payment_request` (manual). Plugins: `guest_orders` gains `collectAt` and the `cancelled` status, `resource_bookings` gains `saleRef` and `noShowAt`. A re-run changes nothing.
- Columns `storedExtraGuests` and `storedTouristTax` (text, empty by default) on `reservations`: what the extra-guest and tourist-tax calculation gave at the stay's last calculation, read back by a sale. Filled once at startup for every current stay, with what a sale on that stay calculates today; no other column is written, no amount moves. On the production copy of 11/11: 55 stays out of 62, the other 7 already refuse every sale. A re-run writes the same values; the previous version ignores these columns.
- New table `receipt_line_splits` (empty at migration): the sale lines a payment day of a stay booked once 4.2.0 is installed is cut over, frozen when the money is taken. Never written for a stay booked before; no amount moves; the previous version ignores it. Refund rows of a sale outside a stay are written in the existing `payment_allocations` (no new column).
- **Update safety — going back to an older version after 4.2.0** (`specs/hosting/self-update-and-releases.md` rule 57). If the update to 4.2.0 fails its check and the application returns to 4.1.0 by itself, 4.1.0 finds a database it runs normally: the one change it cannot run on (the option and resource lines keyed by line) is applied only once 4.2.0 is confirmed. After that, installing an older version is refused, and a fiche saved by an older version cannot bill the departure charges a second time. Running an older version by hand on a database 4.2.0 has used is not supported.
- `reservations.readsSaleLines` (0 by default): 0 on every existing stay, 1 on stays, iCal imports and quotes created afterwards. No amount is rewritten; a previous version ignores the column.
- Column `addedOnReopen` (0) on the three reservation line tables: it marks the lines a reopened SAS added. No amount moved.
- **Sale outside a stay — schema**: `vatClass` columns on `options` and `resources` (empty = the original class), `vat_external_rates` table (outside customer's rate per class), `clients.isPassage` column (shared « Passage » client, created at the first sale without a name). Additions only: no amount and no existing row changes.

## [4.1.0] - 2026-11-13

### Summary
- Site : des dates déjà réservées sont refusées dans le calendrier, sans prix ni « Suivant » ; mettez l’extension WordPress à jour en 1.19.1.
- Tableau de bord : le calendrier s’ouvre sur la semaine en cours, avec les jours de la semaine fixés sous le titre du mois.
- Séance de bain nordique : la liste des clients est triée par séjour (sur place, à venir, passés) et se filtre en tapant.
- Appli séjour : une ressource « Tous les logements » (le bain) est de nouveau vendue dans chaque logement ; l’écran d’entrée n’est plus étroit sur Mac.

### Added
- **`GET /api/clients/picker?date=`** — the clients of a picker grouped and ordered against a day, with the line under each name and the text to search in; the generic `ClientPickerField` renders it and is exported to plugins (plugin SDK 2.27.0). +13 server tests, +7 client tests, +2 E2E tests.

### Changed
- **Dashboard calendar opens on the current week** — on load and on « Aujourd'hui » the week holding
  today sits right under the month title instead of the month's first week (on a phone: the first stay of
  the month not yet over), and stays there while the months load. The day names (Lun → Dim) now stick
  under each month title on both cumulative calendars. (`specs/planning/cumulative-month-calendar.md` rules 13-14)
- **Plugin `hourly-resources`** — **Resource session — client picker ordered by stay and searchable** (spec `resource-booking-client-picker.md`, 2026-11-12). The « Client enregistré » list of a session opens on the clients on site or arriving within 7 days of the session's date, then the other upcoming clients, then the past ones (clients without a stay last); each line shows the property and the dates, and typing matches every word against first name, last name, email, phone and property, accents ignored. Plugin 1.6.0.

### Fixed
- **Plugin `guest-app`** — A resource set to « Tous les logements » in GuestFlow (no lodging row — choosing every lodging collapses to it) is now linked to every lodging, like the pricing engine reads it: sold in each lodging's shop, counted for the bath tile, listed by `/api/guest-app/items?propertyId=` (so the booklet import finds the bath). It was excluded everywhere, so a bath shared by both lodgings could not be sold. +2 server tests, 1 updated.
- **Plugin `guest-app`** — From 900 px wide, the screens without navigation (entry, « Ce code n'est pas reconnu », « Retrouver mon séjour ») were squeezed into the 84 px column kept for the navigation rail: on a Mac, the app looked a few pixels wide. Their shell is now one column at every width (spec rule 51). +3 guest-app tests.
- **WordPress plugin 1.19.1 — taken dates are refused in the calendar** (spec `wordpress-plugin.md` rule 36, 2026-11-12). Dates already booked (arriving by a link, or booked since the page loaded) showed a red banner while the site drawer's « Suivant » stayed open with a price on its bar; the booking engine now refuses them in the calendar like a too-short stay — no total, every send disabled, the taken nights reloaded — and a `409` on times reads there too. GuestFlow already refused such a request and its payment link server-side; a new test pins that the public `pay` on taken nights mints no link.

## [4.0.1] - 2026-11-12

### Summary
- La reconnexion à Qonto (Réglages → Paiements) fonctionne de nouveau ; elle échouait depuis la 4.0.0.
- Après l'installation, reconnecter Qonto une fois pour activer les factures des réservations hors séjour.

### Fixed
- Reconnecting Qonto from Réglages → Paiements failed since 4.0.0 with « Échec de la connexion Qonto »: the consent asked the scope `client_invoice.read`, which Qonto does not know — the read scope is `client_invoices.read`. The control plane's billing scopes carried the same typo.

## [4.0.0] - 2026-11-12

### Summary
- Comptabilité : septembre et octobre 2026 recalculés (TVA corrigée), renvoyez-les au cabinet ; « Prix payé client » suit le brut plateforme enregistré.
- Le lien de solde déjà envoyé pour le séjour 22306 expire 36 h après l'installation : renvoyez la demande s'il n'est pas réglé d'ici là.
- 7 liens Qonto retirés (5 fiches supprimées, 2 devis convertis) restent payables chez Qonto : la relève les désactive, « À traiter » les liste.
- Reconnectez Qonto une fois (Réglages › Intégrations) pour autoriser la facturation des ressources réservées hors séjour.
- Les fonctions Solio deviennent des plugins, tous actifs (Paramètres › Plugins) ; 4 séjours en conflit de dates sont signalés au calendrier.
- Taxe de séjour : un total, un export et « Marquer déclaré » par logement, pour déclarer chaque hébergement séparément.

### Added
- **Pay a direct reservation in several times**: the fiche of a direct reservation gets an « Échéancier » of 2 to 12 installments, the first due the day it is created. Each installment has its own Qonto payment link and bank match; there is **no automatic reminder** and no automatic cancellation for non-payment: the request goes by the manual mail « Demande de règlement d'une échéance » (one « à valider » entry per installment from its due date, never settable to automatic). The plan replaces acompte and solde (arrival complement and caution untouched); an installment is always its own accounting encaissement.
- **One payment, several methods**: a payment recorded by hand (acompte, solde, complement, end of stay, single payment, mid-stay note) takes 1 to 4 lines among CB, espèces, chèque, virement, chèques-vacances and autre; only cash can go to the caisse interne (off the books). The books, « Déjà payé » and turnover count only the part on the books.
- **Payments as a status ledger on the fiche**: one row per money movement (acompte, solde or « Versement <plateforme> », complements, refunds) with state, link, undo and detail. Acompte and solde are settable from their row; once the acompte is perceived, a different solde re-prices the whole stay (nearest reachable cent, never below the acompte received) and the consequence is shown before « Valider ».
- **Restore an archived option**: a folded « Archivées » section restores an archived option (`POST /api/options/:id/restore`; per-property defaults dropped by the archive are not brought back).
- **« Prix {plateforme} à vérifier »**: an alert flags an upcoming platform stay whose paid price is more than 15 % below or 25 % above (and 30 € or more away from) the channel's « Prix plateformes » grid. The fiche shows stored amounts, not today's calculation, until modified.
- **Payment links expire**: every link minted from this version is valid 36 hours (30 minutes for a guest-app card order), and acompte, solde, séjour and échéance links also lapse at 00:00 Paris on the arrival day (a link minted that day keeps its 36 hours; complement links untouched); a link is reused only while it has 24 hours left. The default payment e-mails state the date until which the link works (a template edited by hand keeps its text: add {{paymentLinkValidUntil}} to it), and the acompte reminder carries a fresh link. The WordPress plugin must be 1.19.0 to show « lien expiré ».
- **Paid dates are held**: a reservation holds its nights once it carries money or comes from a platform. A request whose dates another stay took loses its link and shows on the « Dates prises » card. The guest notice « Dates plus disponibles » is **sent automatically** — the only exception to « no guest mail without validation » (its mode is locked, 409 `SEND_MODE_LOCKED`) — once per stay, after the provider's read made one hour after the link's deactivation found it unpaid; nothing is sent when the template is disabled. New refusals: 409 « Dates déjà prises… : aucun lien créé »; a devis cannot be created or moved onto held nights (409).
- **A closure is refused over a stay or an open payment request** (409 `RESERVATION_OVERLAP`, `OPEN_PAYMENT_REQUEST`), and « Retirer le lien » withdraws a link by hand. No link is created on a closed night (409 `CLOSED_DATES`). A payment received on a link withdrawn by hand or for taken dates blocks new requests of that stay (409 `UNSETTLED_WITHDRAWN_PAYMENT`) until the operator uses « Marquer remboursé » or « Enregistrer sur le séjour ».
- **Bank reconciliation (Qonto)**: the credits of the account are read every 8 hours (and on « Actualiser ») and matched to the expected payments, confirmed one by one or with « Tout confirmer ». Unambiguous « sûr » matches are confirmed automatically after each read (paid flag and date only, « auto » badge; « Défaire » also discards the pair); the setting « Confirmer automatiquement les correspondances sûres » turns it off. Split payouts over several stays need typed shares summing to the credit (422 `SHARES_DO_NOT_SUM`); the bank line shows on « Échéances ». A platform payout is proposed only inside the stay's payout window: from the stay's arrival (up to 400 days before the expected date for a platform that pays at booking) to 30 days after the expected date; with no arrival date the early bound is 3 days before the expected date.
- **Platform penalties** are declared on the stay (« Déclarer une pénalité », or from a reconciliation gap) and booked on account 658000 « Pénalités plateformes » by default, without VAT — **ask the accountant to confirm the account** (editable in the Plan comptable). The payout row, « encaissé » and cash flow are net of penalties.
- **Google Vacation Rentals feed** (new plugin `google-vacation-rentals`): for every enabled property, the website's own quote priced for Google (tax-included totals, availability, minimum and maximum stay, changeover days, closures). Simulation by default — nothing is sent — until Google opens a partner account.
- **Website booking requests resist abuse** (plugin `website-booking`): an internal proof of work solved by the browser (enforced only once the site runs WordPress plugin 1.18.0; until then Paramètres › Intégrations › Site says « Protection anti-robot inactive »); at most 3 new quotes per e-mail address per 24 h (a 4th is refused); the same e-mail, property and dates update an untouched draft in place. Operator mails are grouped (the first of a 15-minute window at once, the rest in one summary) and the home flags more than 20 requests per hour. **Requests never opened, sent, edited, paid or converted are deleted 30 days after the guest's last request, together with their CGV acceptance and the client created for them when nothing else names it** (numbers are never reused).
- **Public API, additive**: the availability answer carries `nextAvailableDate`, and a refused contact field names the field and the reason in the request's language.
- **Website set up in two pastes**: Paramètres › Intégrations › « Site internet (WordPress) » shows the API URL and the key to paste into WordPress.
- **« Sans TVA »: a dated VAT regime**: Paramètres › TVA & exercice › « Changer de régime… » switches an installation to or from « Sans TVA » (mention art. 293 B or art. 261 D 4°) from a date, with the history of regimes kept; the legal mention replaces VAT lines and prices already paid do not move. A preview announces the effect; confirming **recalculates and stores the proportional tourist tax of the stays concerned** (frozen or declared tax, installment plans and stays the preview lists as keeping their tax excepted) and abandons open payment links whose amount changes; a change touching collected money or accounting months always asks confirmation; a future-dated change can be cancelled until its date, unless a stay it re-priced has since been paid.
- **Franchise threshold**: under « Sans TVA » with the art. 293 B mention, a « Seuil de franchise (€) » field (empty: GuestFlow ships no legal amount) feeds a card in Suivi financier with the turnover collected during the year, its projection to 31 December and a gauge, and a « Seuil de franchise » line in « À traiter » from 80 % of the threshold, or as soon as the projection goes beyond it.
- **Accounting synthesis** (plugin `accounting-export`): for a month, a quarter, the exercise or a custom window, the revenue, collected, tourist tax and VAT to declare by rate, with the last-year comparison.
- **Suivi financier › « À vérifier »**: a panel counts the finished stays whose tourist tax is missing while it is ours to remit, the past months not fully ticked « Déclarée », the finished platform stays without « Paiement plateforme » and the finished stays still on an iCal placeholder client; each row opens the stays or the month concerned.
- **Suivi financier › « Profil des séjours »** (`/finance/profil`): the stays of the window by channel, length, booking lead time and price band, with the average basket per month against last year.
- **RevPAR and year-over-year**: RevPAR with the open nights of the window (closures excluded), KPI tiles with a definition button and a pill against last year.
- **Tourist-tax report over any period**: a month, a quarter, a year or a custom range, by logement.
- **Guest email texts on one page, in send order**: Paramètres › « Textes des emails » groups the texts email by email (confirmation, deposit and balance, J-7, J-2, day after, November and January, cancellation) with a live preview. « M'envoyer un test » sends a test to the operator; J-7 and J-2 gain `{{stayAppUrl}}` (empty while the guest-app plugin is inactive).
- **Guest emails in text and HTML**: every guest email leaves as text plus a sober HTML part.
- **Several social links in the thank-you email**: « Réseaux sociaux », up to 8 links.
- **Duplicates set aside**: a stay that the old « platform disabled » filter hid, sitting on a visible stay of the same logement with no money in, is set aside as a duplicate (`superseded`); it leaves the calendars and an admin can « Rétablir » it (`POST /api/reservations/:id/restore`); every logement calendar now shows the same stays as « Tous ».
- **Plugins**: twelve optional features become plugins driven from Paramètres › Plugins; what is not installed disappears from the menus. Plugins ship as signed packages from a registry and are installed, updated and rolled back from the Plugins page (an update restarts the instance, 7-day rollback). An inactive plugin's routes answer 404 `PLUGIN_INACTIVE`; deactivation is refused while a Qonto link is open or a reception-only or accountant-only account exists; activation and deactivation take requirements and dependants along under one confirmation, uninstall never cascades, a dependency cycle is refused (`REQUIREMENT_CYCLE`). Without `hourly-resources` nothing is sold by the hour; erasing it drops paid external bookings after a warning.
- **A new instance starts neutral**: the start assistant (`/demarrage`) sets company, first property and recommended plugins; neutral seeds replace the former Solio defaults.
- **Guest app « Mon séjour »** (plugin `guest-app`): one link per stay, a booklet studio, a shop with stock, delivery or pickup, bookable hourly slots, card orders and a PWA. Orders paid « sur la note » or at 0 € are written at once on the fiche as mid-stay extras; a card order paid late whose slots are gone shows « Payée · à rembourser ». Stock sales are never refused for staff or the website (stock may read −2), the app answers `OUT_OF_STOCK`.
- **Hourly resources** (plugin `hourly-resources`): a booking outside a stay is priced line by line, takes a payment and, on « Créer la facture », an invoice issued in Qonto (reconnect Qonto once in Réglages › Intégrations to grant the invoicing scopes).
- **Laundry days** (plugin `linen`, 1.2.5 in this release): several laundry trips a week and a turnaround of 1 to 14 days, applied from tomorrow; `GET /api/planning/laundry` and `/api/planning/linen-inventory` are removed.
- **Accounts**: « Mot de passe oublié ? » sends a one-hour, single-use link (3 per address and 20 per IP per hour); two-step login (authenticator app or e-mail code, backup codes, trusted devices) locks for 15 minutes after 5 wrong codes — a two-step activation begun before the update must be restarted (« Recommencer »); support access is granted by the operator, with a journal. Writes under `/api` from another site are refused (403), and a hosted instance refuses its own update (403).
- **Hosting (control plane)**: a console deployed separately provisions and updates a fleet of instances, bills subscriptions in Qonto and sets the modules of each customer. An instance hosted on the platform reads a signed licence: it has no Plugins page (the console sets its modules), units and accounts beyond the plan are refused, and an unpaid subscription turns the instance read-only (reads, exports, calendar sync and payment collection keep working; the website stops taking new bookings). Inert for self-hosted installs. **Before upgrading the console, set `CP_SESSION_SECRET` and `CP_PROXY_SECRET`**: it refuses to start outside development and test without them.
- **Paramètres opens on a summary**: each page on one row with its state line (« 2 logements », « Envoi non configuré »…), four groups (Établissement, Séjours, Paiements et emails, Compte et système) and a search that understands wifi, iban, smtp, 2fa.
- **Piscine**: « Toute l'année » or « Saison » on the Séjour tab; a season closing before it opens is refused.

### Changed
- **The end-of-stay complement is collected after the check-out only**: « Marquer perçu », « Encaisser en une fois » and a bank reconciliation refuse it before the check-out — the departure SAS committed, or the last day reached without the SAS plugin (409 `END_OF_STAY_BEFORE_CHECKOUT`, « Complément de fin de séjour encaissable après le départ. »); « Tout solder » leaves it out.
- **An unlocked fiche keeps its final price**: « Déverrouiller cette fiche » on a started stay accepts only changes that leave the final price and the tourist tax unchanged (409 `UNLOCKED_PRICE_CHANGED`); on a platform that remits the tax, the withheld tax and a brut correction are entered on the locked fiche.
- **Dates are bounded**: a date more than 5 years ahead or back is refused (« Date trop lointaine / trop ancienne : 5 ans au plus. ») on stays, devis, iCal date changes, closures and the custom finance window, and the server now judges every operator-typed date (payment marks, installments, refunds, penalties, compensations, calendar notes, seasons, laundry, school holidays, resource bookings) — several took any text before. Bad stay dates answer 400 `INVALID_STAY_DATES`; a stay lasts at most 366 nights. Dates already stored are never re-judged.
- **An acompte paid with several methods is paid whole** (all on the books or all in the caisse interne); an installment is always on the books, never with a reste or a geste commercial. These are the amounts a cancellation keeps.
- **Recording a payment is checked by the server**: no future date, no 0 € bucket, the amount seen must still be the stored one, a caution is returned only after it was received, a payment already recorded cannot be marked again, a payout commission above the billed amount is refused. An open link whose amount the fiche changes is withdrawn at save; if the guest pays it anyway it is recorded at the amount really paid.
- **Raising the price of a fiche whose end-of-stay complement is collected** is refused (`MID_STAY_EXTRAS_CLOSED`) — always before arrival, and on a started locked fiche unless an unpaid payment can take the rise; « Percevoir en fin de séjour » is refused when it is already collected (409 `DEFERRAL_END_OF_STAY_SETTLED`).
- **Clients**: « À venir » opens first, « Passés » and « Sans séjour » (with « Nettoyer les clients ») beside it; the per-row delete icon is gone (delete from the client sheet); `GET /api/clients/directory` keeps `items` for one release.
- **Arrival SAS**: the breakfast offer price is computed by the server; in Calendrier › Ressources, a resource booking's total comes from the server.
- **Options & ressources** are read by category and edited in a side panel, with search, property filter and category chips.
- **Bank reconciliation**: a linking dialog, filters on the counters and « Tout confirmer » for the proposals of the view; the start date must be a real day within today ± 5 years; a newly picked account is read from 13 months before the start date.
- **Payment links**: a plugin provides the payment provider (Qonto is the first); the core keeps what a payment means. A direct payment link is refused for a platform stay (« Réservation plateforme : aucun lien de paiement. »; before, « Demande de solde » on a platform fiche mailed the guest a real link). A request on the arrival day mints a fresh link instead of reusing one that lapses minutes later; a bucket collected at arrival retires its open link at once.
- **A logement's payment delays are bounded**: acompte delay 0 to 30 days, solde and annulation 0 to 60; out-of-range values are refused by the server (a negative delay used to be saved as 7); the per-platform commission endpoint refuses a negative or excessive rate instead of clamping. A stored out-of-bounds delay stays until edited; an acompte delay of 0 reads « à régler à la réservation ».
- **Booking, Airbnb and Gîtes de France intakes join the plugin catalogue** and run on the full plugin engine (master v3.10.0 to v3.21.0 merged, including the Airbnb checkout-chores rules, the platform cleaning fee and the tourist tax of guests added on a reversing platform). On a « Sans corvées de départ » platform the SAS stops reminding dishes and bins and unfinished cleaning is no longer billed at departure.
- **Paramètres › Plateformes**: « E-mails aux voyageurs » per platform (relay address — no season e-mail goes to a relay address —, where the review is asked) and « Compté comme vente directe ». The guest e-mail sequence no longer recognises Airbnb, Booking or Gîtes de France by name. Platform names `BookingCom`, « Booking.com » or `gites-de-france` merge into the existing platform and source instead of creating duplicates; a new platform appears in Paramètres at once.
- **Public booking form — a tightening**: first and last names accept only letters of any script with marks, space, hyphen, both apostrophes and dot; any other character is refused 422 `VALIDATION_FAILED` (reason `nameInvalid`) (website-booking 1.8.10). The back office, the intakes and stored clients are not judged.
- **Neat insurance** leaves the core and becomes the `neat` plugin; without an active Neat, cancellation insurance is offered nowhere (existing lines stay read-only).
- **The VAT rate is the rate of the regime period in force**: changing it in Paramètres › TVA & exercice recalculates that period's reservations, not earlier ones; with a single period nothing moves, to the cent.
- **Plan comptable, one « Comptes » card**: the default commission account and the cancellation-indemnity account join the other accounts.
- **A payment on a stay whose amounts drifted** is split on its stored amounts in the export (also « Encaisser en une fois » and the arrival payment), never booked whole on the tourist-tax account; the Comptabilité page warns about any entry of the month booked whole on the tourist-tax account (« … À vérifier avant l'envoi au cabinet. »). The tourist tax of guests added on a reversing platform is booked with the complement.
- **Tourist tax**: a stay whose tax is frozen at 0 € no longer appears « à déclarer »; « Déclarée » refuses a stay whose platform remits the tax itself. The tax report refuses a repeated query key, a period before the year 1000 or one after the current month (9999 included).
- **Suivi financier**: the banner is a light card; « revenu moyen / nuit » and RevPAR read the revenue of the period's nights (tourist tax excluded); the tile « Encaissé » is renamed « Déjà payé ». Suivi financier refuses a repeated or nested `fiscalYear` (`UNKNOWN_EXERCISE`); a single unusable value still reads the current exercise. The home no longer shows the three KPI tiles.
- **The quote PDF draws every word with embedded fonts** (Source Sans 3 and Source Serif 4): accents and symbols print correctly everywhere.
- **Email templates**: an unknown variable is refused at save (« Variable inconnue : {{x}} »); a template without an English version is never sent to an English-speaking guest (manual send refused « Version anglaise manquante pour ce modèle : la rédiger dans Emails › Modèles, ou passer le mail en français. », automatic passes skip it, the history says why); amounts share one format (« 1 234,56 € », « €1,234.56 »). The texts page opens faster and the list of models no longer carries every body. Outside production, `GUESTFLOW_MAIL_OUTBOX=<dir>` catches every e-mail.
- **SMTP**: a login requires STARTTLS; a server without TLS now fails the test (`SMTP_TEST_FAILED`) instead of sending the password in clear; a relay without a login keeps working.
- **A GuestFlow major does not switch plugins off by itself**: a plugin is judged on its SDK range and the floor of its GuestFlow range, so a package declared « <4.0.0 » keeps loading while SDK 2 is served. **A plugin whose required plugin is installed but off, or at the wrong version, is still switched off at boot** (e.g. Vigilance Météo-France over an off SAS plugin: the home reads « <Plugin> éteint : nécessite <Plugin> » with « À réactiver depuis la page Plugins », or « À mettre à jour puis réactiver depuis la page Plugins » when the version is wrong) — switch the requirement on or update it, then reactivate the dependant.
- **Plugins leave the core one after another**: Météo-France, school holidays, Google Agenda, tariff recipes, Linge, Export comptable, Réservation depuis le site, Arrivée et départ guidés, Paiement en ligne, Neat and hourly resources are plugins with their own settings, tables and versions; nothing changes while they are installed. Uninstalled, a plugin leaves no trace and « Effacer aussi ses données » removes its data (prices, payments and the tariff journal are never touched); without a connected payment provider the fiche shows no payment-request button and the dashboard no « Relancer ».
- **Deactivating a plugin another active plugin requires is refused** (409 `REQUIRED_BY`). Plugin-created clients go through the client validation (`INVALID_CLIENT`, SDK 2.13.0).
- **Neutral seeds** for a new database only (no catering catalogue, no pool season, neutral guest emails; Lodgify counts as direct through « Compté comme vente directe »); Paramètres › Intégrations has one tab per plugin.
- **A hosted customer** no longer sees the plugin lifecycle (404 for every role); the operator sets the modules from the console. The start assistant asks 3 questions and a « non » switches nothing off.
- A stay places at most 6 card orders per hour (`GUEST_CARD_ORDER_RATELIMIT_MAX`). `TRUST_PROXY_HOPS` without `GUESTFLOW_PROXY_SECRET` logs a `[security]` warning at boot.
- **Rollback**: an instance with property documents needs `data/private-documents/*` moved back to `data/uploads/` (the boot move is not undone by a rollback).
- **Home and planning without a date picker**: the planning is a timeline of days that scrolls into the past and the future, the home reads its day lists in one call and folds empty ones.
- **Faster pages**: pages load on demand, built files are cached for a year, identical reads are merged, and the planning, upcoming reservations and fiche payloads are lighter.
- **A release body is capped at 125,000 characters** (GitHub's limit): `build-changelog.mjs --check-digest` fails above it and the preview warns; the 4.0.0 section is condensed, its full detail is archived in `docs/changelog/4.0.0-detail.md`.
- **Paramètres: « Réglages enregistrés le … »** replaces « Dernière mise à jour : … », which read as the software's update on Système.
- **The update log records every step with its result**: download, signature, SHA-256, extraction, dependencies, database backup and hand-over to the helper, and the step that failed.

### Fixed
- **Saving never rewrites what was not edited**: « Enregistrer » is disabled on an untouched fiche; a fiche opened before an import, mail intake or another tab changed the stay is refused on save (« Fiche modifiée entre-temps »: reload, keep the draft, or « Enregistrer quand même », which overwrites the newer version). A save no longer re-prices an untouched stay (paid stays used to move by a few euros); sold night prices are kept only while the arrival is unchanged; the extra-guest supplement no longer follows the live season price; free-unit options (welcome pack) keep their value on every save (after removing the option or lowering its quantity, adding it back no longer bills the free units, 300 → 380 €).
- **Money changes to know**: a guest added after the booking is now billed the supplement (e.g. 0 → 31 €; a stay sold for the included guests before this version keeps billing 0 € until its tariff snapshot is rewritten); the acompte deadline is cleared when the acompte is 0 €; the cot supplement is stored at creation; a platform commission is clamped to its échéance; a platform « Compté comme vente directe » is a direct sale everywhere (existing stays keep their schedule); « Total perçu » counts a rise after payment once (600 paid, raised to 700, reads 700); a collected complement above the stay total is a trop-perçu with « Rembourser » on direct channels. A growth after solde and arrival complement are paid is claimed at end of stay; a cancelled plan gives back everything it collected.
- **New refusals**: a save bringing a paid stay below what was collected is 409 `OVERPAID` until confirmed (the fiche then offers the refund, split by poste); a known e-mail or phone is 409 `CLIENT_EXISTS` (`GET /api/clients/duplicate`; « Créer un nouveau client » writes nothing until the stay is saved); an hourly session overlap is 409 `SESSIONS_OVERLAP`; a missing client is 400 `CLIENT_REQUIRED`; an option or nordic-bath date outside the stay is « Date hors du séjour. »; a served-persons count of 0 is 400 `INVALID_CARD_PERSONS`; a non-integer linen quantity is 400 `INVALID_QUANTITY`; editing a received compensation is 409 `COMPENSATION_LOCKED`; the cancellation insurance cannot be deleted; converting a devis onto nights sold meanwhile is 409 `DATES_UNAVAILABLE`, a devis created or moved onto closed nights is 409, « Transformer en devis » is 409 `DATES_HELD` or `CLOSED_DATES`; a check-out at 17:00 or later the day a closure starts (check-in at 10:00 or earlier the day it ends) is refused; a resource booking must end after it starts.
- **Cancellation**: only money really collected can be refunded (a refund above it, or an indemnity share in caisse interne, is refused); a refund made before the cancellation is not kept again (acompte 274, 100 refunded, cancelled → 174 kept); the cancel dialog shows the sum the guest is told is kept and the notice `{{retainedDepositAmount}}` states the sum actually kept. A refund can be deleted from a cancelled stay only if the cancellation never read it; « Acompte conservé » cannot be deleted. Refunds on a live stay above what was collected are refused (`REFUND_EXCEEDS_COLLECTED`, `REFUND_EXCEEDS_LINE_COLLECTED`); a trop-perçu cannot be refunded twice; un-ticking a payment, « Sans acompte » or a lowered complement is refused (409 `REFUND_BLOCKS_UNTICK`) while a refund needs that money.
- **Deleting** a stay, devis, client or property is refused when it holds money (including a settled mid-stay note or a caution not yet returned), history or a paid or invoiced resource booking; open links of a deleted row are deactivated at the provider first, and a link that cannot be deactivated refuses the delete.
- **Availability**: a new stay's own night blocks count against closures, cots and per-stay resources respect the stock (409 past stock), changing only the times re-runs the overlap check.
- **Devis**: a devis whose acompte would fall after its solde now owes ONE payment on its validity date (open acompte links are withdrawn and the devis re-stored at boot); devis are dated and expire on the operator's day; a converted devis keeps its promised deadline and cannot be deleted while its stay exists; every deleted devis retires its number (never reused).
- **Payment links**: a full link charges acompte + solde with the tourist tax on its own 0 % VAT line and no arrival-complement line (it used to charge the final price and tick the whole solde). **A link paid at another amount than the quote asks — re-priced quote, older full link, a full link paid after an acompte appeared — is booked at the amount really received** (acompte and solde together: 250 € on a 90 + 217,20 stay leaves 57,20 owed), the shortfall stays due, the « autre montant » alert is raised and the confirmation is still sent; an acompte link paid after the solde was collected is booked on top and the excess shows as a trop-perçu to refund. A retired complement link paid late is recorded like « Marquer perçu ». An acompte link paid after the stay was switched to « Sans acompte » no longer loses the money (« Acompte réactivé : payé par un lien retiré », solde lowered by the same amount). A payment on a link whose stay was deleted alerts the admin.
- **Online payments are split across the stay's lines like a hand-ticked payment** (before, the bucket was only ticked). A link GuestFlow abandons (stay cancelled, amount changed) is deactivated at Qonto and retried at each check if Qonto is unreachable; a payment that still lands on the link of a **cancelled** stay is not booked and the admin is told to refund it (when the amount changed, the money received is booked, see above); a link settled another way is retired, and one retired because its bucket was ticked by hand, then found paid, becomes the payment itself. Reminding a stay no longer creates a Qonto link while online payment is off; a platform stay never gets a direct payment link.
- **Qonto**: one token refresh at a time, bounded requests (a hung request no longer blocks the poll), a failed webhook check stays shown. **An instance already switched to production needs ONE new Qonto consent** so the webhook is subscribed on the right account.
- **Bank reconciliation** follows the payments ledger for every non-direct platform, refuses unknown stays and credits, and « sûr » matches need a credit from checkout on and within 14 days after the due date.
- **Installment plan guards**: while a payment waits to be settled or a link deactivation is unconfirmed, a plan cannot be made or resized (409 `UNSETTLED_WITHDRAWN_PAYMENT`, `LINK_DEACTIVATION_PENDING`, `LINK_LAST_LOOK_PENDING`); beside a plan only an échéance is paid (409 `INSTALLMENT_PLAN_IN_PLACE`); a payment received after a withdrawal shows as « Paiement après retrait » in « À traiter ». Every payment flag must be true/false/1/0 (400 `INVALID_PAYMENT_FLAG`).
- **Split payments** (several methods): price cuts, refunds and cancellations after a split payment no longer leave a reste, a phantom indemnity or a settlement behind.
- **Held dates**: the first boot after the install, failures while withdrawing a link and a link minted during a withdrawal no longer leave a stay payable. A website devis re-priced (operator save or guest resend) retires its open links at the provider; two concurrent pay calls mint one link; a payment on closed nights books the stay unconfirmed and alerts the admin.
- **Mail intakes (Airbnb, Gîtes de France)** no longer trust a forged sender: a mail from an unverified sender is stored as a proposal « Expéditeur non vérifié », never auto-applied (only Gmail is verified out of the box: **on any other mailbox, set « Serveur de réception » in the plugin's advanced settings**, or every mail waits as a proposal); the mailbox password is sent only over TLS. A guest's text can no longer steer the application (Booking intake included); an Airbnb or Gîtes de France pass reads at most 200 unauthenticated mails (with no trusted mailbox server, the newest half and the oldest half; the home shows « Mails Airbnb non lus : N (afflux). » or its Gîtes de France twin; a mail with a good DKIM verdict is read whatever the cap), skips known Message-IDs and remembers non-intakes as ignored; a mail part over 256 kB is skipped and a forged Date header no longer blocks the intakes. « Appliquer » writes a fiche once and no longer erases the planned moments of a planning-card option. Mail for an unmapped gîte waits and is applied once mapped; a started stay is refused before a client is created. The intake plugins refuse an older core (booking-intake needs SDK 2.15, airbnb-intake and gites-de-france-intake SDK 2.21).
- **Website booking is tightened** (WordPress plugin 1.19.0; it verifies the archive SHA-256 since 1.17.1): a phone must have 8 to 15 digits after a `+` (10 to 15 without), only spaces, dots, dashes and brackets as separators, else 422 `VALIDATION_FAILED` (reason `phoneInvalid`); name, phone and e-mail are capped (100, 40, 254); a stay longer than the season maximum is 409 `MAX_NIGHTS`, off changeover days 409 `CHANGEOVER`; an arrival or departure time the house cannot take is 409 `STAY_TIMES_UNAVAILABLE` before any payment; only public-catalogue options are accepted; `/quote` and `/booking-requests` refuse a stay starting in the past, longer than 365 nights or ending more than 730 days ahead, and `/quote` refuses a party over capacity (409 `OVER_CAPACITY`); a wrong JSON type gets the documented 422 (no 500); the read-only key works again.
- **Closures and properties**: a malformed `propertyId` is 400 `INVALID_PROPERTY` (it used to close every property); `POST /api/properties` refuses an unknown `touristTaxMode`; a null no longer clears the access code or the Wi-Fi password.
- A Booking event wholly over held nights is created and flagged; a platform price check and date labels are read on the operator's day.
- **Accounting export — money already collected never moves**: a tourist tax that rises after the solde no longer rewrites the exported solde entry; the arrival complement created by a tax increase books on 46710000 in its own month; a collected installment books its stored split; a stay paid then reduced is booked pro-rata instead of putting a negative credit on 46710000; re-pricing a paid stay (free-text line, « Utiliser les tarifs actuels », change of logement) no longer moves booked entries. **The VAT of some entries changes** (e.g. an October 2026 stay 265,38 → 82,47 €, a September 2026 stay 37,13 → 19,47 €): **a month already imported by the accountant needs a corrective entry on their side.** **An acompte no longer vanishes from its month's export** when the solde of an older stay is recorded. A stay paid with several methods and refunded in full leaves every account at 0; one paid with a single method does too from the month after 4.0.0 is installed (fallback 1 Dec 2026; months already exported keep their cents); the TTC-share split also applies from the month after 4.0.0 is installed (fallback 1 Nov 2026).
- **Added guests**: the added-guests supplement is accommodation revenue from its first entry and its tax is out of pre-arrival money (46710000 no longer books it twice); it is declared with the right amount; a tourist-tax plan pins the tax it collected so a rate move no longer asks more; « Taxe de séjour en complément » cannot be set over a collected tax (409 `TOURIST_TAX_ALREADY_COLLECTED`); an added tax grown after its tick gets its own row, « Complément de taxe de séjour ».
- **Tourist tax**: a stay paid through an installment plan reaches « Suivi taxe de séjour » at the month of its last night; « Déclarée » refuses a tick (409) unless the stay is paid and its end date is past (unticking stays possible); no year or month past the current one can be picked.
- A trop-perçu refunded after a paid stay is reduced is counted once (journal, « Encaissé », « Total perçu ») and the tourist-tax account never goes negative.
- **Suivi financier**: a window naming no month is refused (« Ce mois n'appartient pas à l'exercice choisi. ») and one naming no day gets its usual refusal; « Personnalisée » is limited to 750 days and a date typo no longer freezes the server; last year is no longer « 0 € » before GuestFlow existed; « En retard » lists late installments and counts a late payout at the solde net of the platform commission (a late payout of 0 € no longer shows); « Marquer payé » on a late row ticks only what its chips list; « Tout solder » respects the end-of-stay complement; installment-plan stays count in full and « Reste » is the unpaid buckets; switching KPI tiles quickly no longer crashes the page.
- **Quote PDF**: the logo upload takes a PNG or a JPEG only (judged on bytes); an unreadable stored logo (WEBP, GIF, damaged) gives the PDF without logo instead of an error; the « Surcoût voyageurs » row no longer prints the tier detail.
- **Guest emails**: a broken variable or condition is refused at save, English emails list the booked options in English, payment-request mails write the amount in the guest's language, an English event path without an English text is refused 422 before any link is minted, a cancellation whose notice did not leave returns `emailWarning`, the cancel dialog's « Prévenir le client par email » box keeps its state after a failed cancel (an unchecked box stays unchecked, so a retry cannot mail the guest unasked), rendering is linear on long inputs, the From name is encoded by the mail library and the EHLO name is the sender's domain (deliverability), and a rollback never mails « Ce lien est valable jusqu'au . ». A property created by the start assistant no longer has its e-mails announce a 500 € deposit, « ménage non compris » or towels to bring until answered; saving the property page no longer resets the deposit.
- **Textes des emails**: the preview always shows the latest draft; the send dialog no longer keeps the previous row's template.
- **iCal**: nameless feeds no longer hand a cancelled stay's fiche to a new booking, and two platforms' nameless stays on the same dates are both created, the second flagged; shared placeholder clients are split; an unused « Ical … » placeholder client with no coordinates is deleted at the next sync; impossible dates, feeds over 5 MB and private or loopback addresses are refused (`GUESTFLOW_ICAL_ALLOW_PRIVATE=1` for development); a stale feed or a stopped source is never applied; overlapping syncs share one run (one empty answer cannot wipe the mappings); approving a date drift checks clashes and moves the payout deadline; the export publishes early check-in and late check-out nights and is RFC 5545 conformant (exported dates unchanged). A stay already cancelled is never proposed for deletion. **A feed seen for the first time imports its past stays** (intended; no past bound).
- **School holidays**: the sync imports every period on the right days; on Solio the next sync moves synced dots one day later and adds 2027-2028 (delete a hand-typed « Été 2027 » on the Vacances tab if a duplicate remains).
- **Calendars**: the logement calendar shows every stay « Tous » shows; a duplicate is set aside only when its nights sit inside its keeper's. The planning never stalls on an empty fortnight, loads the past on a fast swipe and reaches « Aujourd'hui »; cleaning alerts land on the right card.
- **Plugins**: a plugin that failed to start is off everywhere (404 `PLUGIN_INACTIVE`) and a missing plugin folder no longer crashes boot; activation, update, rollback and removal refuse what would close a dependency (`REQUIREMENT_CYCLE`, `REQUIREMENT_INACTIVE`, `REQUIREMENT_MISSING`, `REQUIREMENT_OUT_OF_RANGE`, `REQUIRED_BY_RANGE`); an install in progress refuses another change (409 `UPDATE_IN_PROGRESS`) and « Tout activer » refuses a list that changed (409 `CONFIRMATION_STALE`); reinstalling after an erasure and partial erasures behave; licences unreadable or issued for another instance (`GUESTFLOW_SLUG`) are refused; a plugin step that throws no longer stops the arrival and departure sas.
- **Hourly resources**: a paid resource booking is not deleted in one click (« Retirer le paiement » first); the VAT rate is frozen at payment; an invoice whose lines differ from the paid total is refused before Qonto; a Qonto-numbered invoice is kept and « marquer payée » retried hourly for 7 days; « Valider l'arrivée » of a guest who paid at booking time no longer issues a Qonto invoice nobody asked for (the invoice comes only from « Créer la facture » or the ticked box).
- **Guest app and others**: « Retrouver mon séjour » no longer opens a stay with a core-generated number; a per-person resource is no longer sold in the app; a card order awaiting payment holds its stock; a deactivated Neat no longer prices the insurance; the Plugins card of Vigilance Météo-France reads « Nécessite Arrivée et départ guidés » without the SAS plugin.
- **Search the production logs for `refresh_token`** after installing: a network failure while renewing the Google access token used to log it (plugin `google-calendar`). If found, reconnect Google and purge those logs.
- **Authentication**: login timing no longer reveals whether an account exists; a deactivated or default-password account can no longer read; changing the own e-mail asks the password (old address notified, other sessions end); the confirmation password in Mon compte is limited (5 wrong in 15 minutes lock for 15 minutes, 429 `REAUTH_LOCKED`); removing two-step or minting backup codes needs the password AND a current code; password-reset links are voided on e-mail or password change; adopting the company e-mail as login in the start assistant ends other sessions and only happens if « Utiliser aussi cette adresse » is ticked; push reaches only active non-support administrators.
- **Support sessions** cannot write an account or credential, change the keypad code, the notification recipient or the IBAN/BIC, read or rotate secrets (Booking userscript, gate keys, iCal export token), roll back or uninstall a plugin; their reads are logged.
- **Files**: property documents leave the public `/uploads` tree; iCal, mail and logo inputs are bounded.
- **Self-update and console**: the install refuses a lockfile that resolves outside the npm registry or lacks an integrity hash and runs `npm ci --ignore-scripts`; with `GUESTFLOW_RELEASE_PUBLIC_KEY` set a signed `SHA256SUMS.sig` is required. Console: renames wait for the previous one (409 `RENAME_PENDING`), a customer held off its address gets no licence download (409 `ADDRESS_HELD`), « Réessayer » on a failed full export cancels open invoices and Qonto links, « Réinitialiser l'accès » ends live sessions.
- **Phone and keyboard**: touch targets of 44 px, no horizontal scroll on Paramètres, dates can be typed again, no reload loop on a missing page file, load failures show « Réessayer » instead of an empty page.
- **Manual trial of 4.0.0 — eleven points** (2026-11-12). The home's « Liens de paiement encore actifs » names each row « Fiche n° … » as a visible link (a converted devis: « Fiche n° {stay} · devis {devis} »). The tooltips of the calendars name the platform. A stay is « past » once its check-out hour has gone, and the logement calendar's day cells draw the same soft tint as the ribbons. The planning card of a booking outside a stay reads like the check-in card. The check-in's caution page is asked once (a deferral no longer comes back before the recap) and gains « Non » (no caution for this stay, `reservations.cautionWaived`). The recap's note field no longer sits under its neighbour's line. « Changer le client » and « Nouveau client » are buttons. The « Voyageurs ajoutés » line aligns like the others. An editable ledger amount is a centred standard field. « Encaisser en une fois » is withdrawn while the fiche holds an unsaved change. « Taxe de séjour » is shown per logement (a card and its own table each, « Marquer {logement} déclaré » in one call, « Exporter {logement} »), with a redesigned bottom banner. Specs: `calendar-property-parity.md`, `arrival-departure-sas.md`, `payment-link-lifecycle.md`, `tourist-tax-report-v2.md`, `reservation-client-inline-edit.md`.
- **Migration — `reservations.cautionWaived`**: additive column (`INTEGER NOT NULL DEFAULT 0`), 0 = the caution is asked as before; no existing row changes.
- **Manual trial of 4.0.0 — verification round** (2026-11-12). The fiche's live preview freezes an arrival complement that is already collected, like the save: a guest added afterwards reads in the end-of-stay complement (85 € on stay 11773, not 35 €), the Détail, the summary, « Calcul auto » and « Valider » agree. A check-in's sales and gifts now move the stored total, so the stored summary and the refund dialog keep a right « Prix hébergement ». A floating label no longer clips under a dialog title nor touches the line above its field (one rule in the theme). The fiche's mini planning and the clients' stays tint a past stay by the server's `past`. The tax banner is a strip on a phone; « Marquer {logement} déclaré » reads the server's count; readings and file names refined. Amounts of the fiche are centred; the planning's departure card names the platform; the client buttons stack on a phone.
- **Manual trial of 4.0.0 — last round** (2026-11-12). Reopening a check-in whose complement it collected and sending the same sales again no longer bills them a second time (only a raised quantity or a new line rides the end-of-stay complement). « Offrir » on « Voyageurs ajoutés » moves the stored total. The label-room rule of the theme no longer lifts a stepper's « − » and does not add to a Stack's gap. The planning's departure cards carry the platform. The tax banner keeps « À reverser » and « Plateformes » short on a phone.
- **Manual trial of 4.0.0 — collected complement, announced = recorded** (2026-11-12). On a check-in whose arrival complement is already collected, the recap no longer re-announces money already added to the end-of-stay complement, and the linge de toilette, the ménage and the custom lines (linen pieces, hourly-resource supplements) are now written and billed there like the sales — the recap says « Ajouté au complément de fin de séjour : X € », exactly what the commit adds. The school-holidays period form keeps the same label room as the other forms.
- **Manual trial of 4.0.0 — a collected complement's hold is its entry** (2026-11-12). A sale lowered or dropped on a reopened check-in and then put back is no longer billed again, and a run that would take a prestation out of an end-of-stay complement already collected is refused (« le décocher sur la fiche avant de retirer une prestation »).
  - A reopened check-in treats an end-of-stay complement collected at the departure SAS as closed too: it can neither sell into it nor take a paid line out of it (`specs/sas/arrival-departure-sas.md` rule 36).
- **Plugin `accounting-export`** — Comptabilité › Plateformes: « Brut » is the platform's gross recorded on the fiche (the stay price without the complements paid on site when none is recorded) and no longer goes blank; no debit or credit changes, but the « Prix payé client » column of the sales CSV follows the new « Brut », and its « Commission » column stays empty on an entry with no commission line (it read 0).
- **A 3.21.0 → 4.0.0 upgrade boots without the « baseline applique partiellement » warning**, and the `TRUST_PROXY_HOPS` warning says exactly what to set (`GUESTFLOW_PROXY_SECRET`, and the `X-GuestFlow-Proxy` header on the proxy).
- **A withdrawn payment link still payable at the provider is listed in « À traiter »** (« Liens de paiement encore actifs »), whichever path withdrew it, with the action to take; the boot log no longer says to deactivate them by hand (the poll does it while the provider is connected).
- **Plugin `online-payment`** — Rapprochement bancaire without a Qonto connection says so with no console error.
- **After a rollback, the dormant support account cannot be reactivated** by the previous release's user screens: the database itself refuses the write.
- **A write that meets another writer waits for it** instead of failing with « database is locked » (the draft preview of the email texts answered 500 under load); the lock is taken when the transaction starts.
- **« Liens de paiement encore actifs » lists each link** (kind, amount, Qonto reference, stay, reason, date) so it can be found and deactivated by hand.
- **The pointer to the full detail of a condensed release is its own « Détail » section** in the update dialog of every release, including 3.21.0's.
- **« Liens de paiement encore actifs » names the devis behind a link** (« Devis 2026-08-001 · séjour … ») and opens the stay it became, instead of a raw row id that answered « Réservation introuvable ». A link whose row is gone reads « Fiche n° … · Fiche supprimée » (nothing left tells a stay from a devis), and a withdrawn devis link without a reason reads the stay it became (« Doublon écarté » for a set-aside one).

### Removed
- **`GET /api/planning/alerts` and `GET /api/planning/option-cards` removed** (spec `dashboard-planning-scroll.md` rule 10): `GET /api/planning/days` returns the same data per day, in one call.
- **Domaine Solio's site material leaves the product repository** (`specs/plugins/plugins-phase-p-productisation.md` rule 30). `integrations/wordpress/solio-site/` (the site's mu-plugins), `scripts/configure-aventura-lodge-2026.mjs` and the Solio section of `integrations/wordpress/INSTALL.md` now live, with their history, in the deployment's private repository; the server tests that read only those mu-plugins moved with them, and the ones that also read the public `guestflow-booking` plugin keep their plugin assertions here (the calendar locale check is now `wordpress-plugin-calendar-locale`). A new guard fails if the folder or the script comes back.

### Migration
- `reservations` gains nullable or defaulted columns, added idempotently at boot, no stored amount moved: `complementCollectedTax` (recorded when the arrival complement is collected; rows collected before stay NULL and read as before), `complementPaidSplit`, `removedLineContribs` (a complement collected earlier reads live until it is re-collected), `publicUpdatedAfterSendAt`, `operatorSeenAt`, `platformPenaltyAmount` (0 on every stay: no figure changes until a penalty is declared; past penalties already hidden in a commission are not detected), `splitOffBooksAmount`, `splitWaivedAmount`, `splitWaivedCashAmount`, `splitShortfallDue` (0), `installmentsPaidAmount`, `installmentsUnpaidAmount`, `installmentsTarget` (0), `installmentsLastPaidDate` (NULL), `vatPeriodId`, `supersededAt`, `supersededByReservationId`, `supersededReason`. Tax declaration: `platformPaidOccupants` is backfilled once with the current occupants on every non-direct stay with a brut (a stay that already moved under v3.21.0 keeps `platformPaidGuests`), `touristTaxAddedGuestsAdults` is backfilled where an added tax is stored, `touristTaxDeclaredWithAddedAmount` stays NULL (existing rows keep the date test). Triggers: `reservations_clear_complement_paid_split`, `reservations_clear_added_guests_declared` and the tax-complement triggers. A rollback ignores `complementPaidSplit` and `removedLineContribs` and reads entries live again.
- New tables `reservation_installments` (no existing reservation has a plan: no amount or date changes), `reservation_platform_penalties`, `payment_settlements`, `payment_tenders`, `breakfast_fallback_done`, `devis_number_retired` (trigger `devis_number_retire_on_delete` records, per month, the highest number of a deleted devis, so it is never issued again), `notification_digest_windows`, `notification_digest_items`, `vat_periods`. `email_log.occurrenceKey` is `''` on existing rows; `payment_links` (rows and ids kept) and `email_manual_queue` are rebuilt once in one transaction; a queued e-mail whose reservation or template no longer exists is dropped (`email_manual_queue` primary key becomes `(templateId, reservationId, occurrenceKey)`); the manual template `installment_request` is seeded.
- `reservation_refunds.afterCancellation` (NULL on existing rows, which keep reading their date against `cancelledAt`); `reservation_installments.paidSplit` (NULL, no backfill); `reservation_custom_options.quantity` (1) and `sasLineKey` (NULL).
- `reservation_history` is rebuilt once without its foreign key (`reservation_history_outlives_reservation_v1`): every row and id kept; deleting a stay now leaves its history in place.
- `zero_deposit_deadline_cleared_v1` (one-shot): clears `depositDueDate` on reservations (not devis) whose acompte is 0 € and was never marked paid (`[migration:zero-deposit-deadline] cleared the deadline of N reservation(s) with a 0 € acompte`); no other row is touched.
- `created_complement_amount_repaired_v1` restores the arrival complement of reservations created with a line routed to it and never saved since, only for stays not yet ended (`endDate` today or later) that are unpaid, not adjusted, SAS not done and have no `update` history entry, and only when the missing amount is exactly what the row's own totals leave uncollected; each repaired row gets a history entry. `sas_custom_line_quantity_v1` turns an arrival-SAS custom line that is a priced linen item at an exact multiple into a counted quantity.
- `stale_links_of_converted_devis_retired_v1` (one-shot): the open deposit, balance and full payment links of a converted devis and of the stay it became that no longer match the stay's amounts are retired (`amount-changed`, deactivation owed to the poll when the link has a provider id), never a paid one; the boot logs `[migration:stale-links-of-converted-devis] retired N link(s)`.
- **Open devis are re-written at every boot and after every save of a logement for its devis**: an open devis whose solde falls on or before its validity date but whose stored row still holds an acompte becomes a single payment (acompte 0, the pre-arrival total due on the validity date) and its open payment links billing the old amounts are withdrawn (`amount-changed`) — **re-send the requests still wanted**; an open devis whose stored schedule differs from its read is re-written to it, and one with no validity date is stamped with the date it reads. One history entry per devis; converted devis are never touched; on the production copy of 2026-11-09 no row qualifies.
- Shared iCal placeholder clients are split by a pass that runs at every boot (a client used only by nameless iCal stays, with no e-mail, phone, address or note, is kept by its first stay, every other stay gets a copy logged in its history); placeholders are renamed « Ical <platform> ».  Clients with a guest's coordinates are never touched (`node server/scripts/diagnose-shared-clients.js <db>` lists them).
- `calendar_parity_superseded_v1`: only the true duplicates the removed « platform disabled » display filter hid are set aside (`superseded`, with a history entry); a candidate carrying money, a longer one or two hidden stays on the same nights are left as they are and stamped `bookingConflictAt`; the other hidden stays become visible in their logement calendar. The boot log lists the ids.
- `ical_sources.feedMarksStaysClosed` (INTEGER, NULL = not chosen, the platform's spelling decides) and the one-shot `ical_feed_marks_stays_closed_v1`: sets it to 1 on every existing iCal source whose platform, label or name reads « booking… » under any spelling (`BookingTente` included); other spellings now keep their stays (switch in « Plateformes & iCal »). Boot de-duplication merges platform spelling pairs (GitesDeFrance / Gitesdefrance) into the most-referenced row, with settings and references.
- **After the update: open payment links lapse 36 hours after the first boot; links on taken dates and orphan links are withdrawn without any guest e-mail.** Check the boot lines `[migration:dates-taken-links]`, `[migration:orphan-links]`, `[migration:link-validity]` and `[migration:link-valid-until]`.
- `payment_links` keeps `qontoPaymentLinkId` / `qontoPaymentId` next to the neutral `providerLinkId` / `providerPaymentId` (copied on upgrade, kept equal by triggers, so a rollback keeps links working), and gains `provider` ('qonto' for every existing row), `remoteCancelPendingAt`, `cancelReason`, `lastLookAt`, `deactivationAlertedAt`, `takenByReservationId`, `unpaidReadAt`, `noticeJudgedAt`, `withdrawnAt`, `noticeClosedReason`, `basketJson` and `installmentId`. Nothing is lost.
- `orphan_payment_links_withdrawn_v1`: every `open` link whose stay row is missing becomes `cancelled` / `orphan` with the deactivation owed, one `[migration:orphan-links]` log line per link. No network call at boot: the first poll pass reads each link's payment, then deactivates it (or sends the orphan alert if it was paid meanwhile); paid, cancelled and expired links are untouched. With the provider not connected the link stays listed in « À traiter » (« Liens de paiement encore actifs »).
- `payment_link_validity_backfill_v1`: every `open` link (Qonto's `0001-01-01…` sentinel and complement links included, one `[migration:link-validity]` line each) gets `expiresAt` = the later of its creation + 36 h and the install + 36 h; every later boot repairs only the open links with no known end (a rollback window), never pushing a known end back, then lapses like any link; re-send the requests still wanted.
- `dates_taken_links_withdrawn_v1`: open links of an unpaid devis or reservation whose nights another stay already holds are withdrawn once (`cancelReason = 'dates-taken'`, one `[migration:dates-taken-links]` line per link, no network call at boot; the first poll reads each payment and books a link paid meanwhile in date conflict), without telling the guest; paid rows are untouched. `dates_taken_notice_backlog_v1`: stays already holding such a link get a « Dates prises » row `not-sent` / `upgrade` (never a guest e-mail; `dates_taken_notices` is a new table, rebuilt once to allow the `sending` status, rows and ids kept); the template `dates_unavailable_notice` is seeded (Manual) and re-anchored to `datesTaken` (`dates_unavailable_notice_anchor_v1`).
- `payment_link_valid_until_sentence_v1` / `_v2`: the default payment e-mails (deposit, balance, full, installment requests, acompte reminder) gain « Ce lien est valable jusqu'au … » in a conditional block, on templates nobody edited (v1: a template still holding, to the character, a shipped default text; v2: recognised by SHA-256); an edited template keeps its text and is named in the boot line `[migration:link-valid-until] …; edited, left as they are: …`. No send mode changes (every template stays Manual); after a rollback the earlier release drops the line instead of printing « valable jusqu'au . ». `installment_template_anchor_v1` moves the installment request from `start` to `installmentDueDate`.
- `cancellation_notice_kept_sum_v1` and `cancellation_notice_neutral_opening_v1` reword only the exact seeded sentences of the stored `cancellation_notice` (French and English); a body the operator reworded, the send mode and the enabled flag are left alone.
- `bank_reconciliation_lines.auto` (0) and `groupId` (NULL) (`plugin:online-payment:reconciliation_v2`): existing lines count as confirmed by the operator.
- `plugins` (already present since v3.10.0 with the intake plugins): `plugins_builtin_seed_v1` installs the twelve built-in plugins **active** on every existing database (one with a property or a reservation), so nothing changes on screen; a brand-new database starts with none. The registry adds `manifest`, `pinned_sha256`, `previous_version`, `previous_source`, `previous_sha256`, `rollback_until`, `off_at`, `hooks_pending` (0), `off_reason` (nullable, no backfill: they record that the system switched a plugin off because a requirement was off; any later toggle clears them); `builtin` rows become `bundled` and take the version of the copy the release ships. The phase 0 seed installs the twelve former core features only: on an existing database meeting the engine for the first time, « Saisie Gîtes de France », « Saisie Booking » and « Saisie Airbnb » wait, not installed, on the Plugins page; a database upgraded from master v3.10.0 or later keeps the state of its intake plugins. Vigilance Météo-France (`weather-alerts` 1.3.0) now requires the SAS plugin: without it, after the update, it reads « Nécessite Arrivée et départ guidés » (installed, not loaded, settings and data kept) until the SAS plugin is installed.
- `plugin_settings` (already present since v3.10.0): `plugin_settings_from_app_settings_v1` copies the Météo-France key and the eight Google Agenda fields; Linge (8), Export comptable (4), Site WordPress (2), Paiement en ligne (19 `qonto*` columns, secrets as encrypted values) and Neat (13 `neat*` columns) copy theirs once through a `settings_from_app_settings_v1` migration of their own, when the plugin loads. The old `app_settings` columns stay in place, unread, for one release (« Effacer aussi ses données » empties them for Paiement en ligne, Neat, Export comptable and Site WordPress; the Google Agenda, Météo-France and Linge columns keep their values).
- Plugin tables are created by their plugin on install (`neat_subscriptions`, `neat_price_cache`, the three laundry tables, `resource_bookings`, `guest_app_*`, `guest_sessions`, `guest_stay_links`, `guest_booklet_*`, `guest_media`, `guest_orders`, the website-booking `public_request_*` tables); an existing database keeps every row, and nothing is created for a plugin that is not installed.
- `hourly-resources`: `resource_bookings_v2` (offered time, payment lines and date, arrival, billing address and Qonto invoice columns; a booking already ticked « Payé » keeps it with no method, gets its last change as payment day and stays out of the accounting export; the Qonto connection must be reconnected once to grant the invoicing scopes), `_v3` (`paidVatRate`, `invoiceMarkPending`; paid bookings get the rate in force at install), `_v4` (`qontoClientIdentity`), `tag_evening_supplements_v1`, and `property_resource_prices.price` accepts NULL (`resource_property_price_nullable_v1`, table rebuilt with every value kept and no row reinterpreted: a stored `0 € + 1 h offerte` line stays « free there », a stored 30 € line stays a frozen copy until the price is blanked). Bookings invoiced before `_v4` keep their Qonto client id but carry no identity: the next invoice of that guest creates a Qonto client from his record.
- `linen` 1.2.0: `laundry_schedule_versions` seeded once from `laundryWeekday` (every regular trip, pick-up and card of an existing install unchanged; a past manual line now stays counted for the week after it); `laundry_trip_manual_additions.bathMats` (0, `manual_additions_bath_mats_v1`); `laundryWeekday` stays stored (frozen) for a rollback to 1.1.x and the generic settings write now refuses it.
- `airbnb_intakes` and `gdf_intakes` gain `senderVerified` (rows already applied set to 1, open rows stay 0 and are proposed with the warning at the next pass).
- Plugin SDK 2.0.0 removes the client step contract `sas.arrival.steps[].recapLines`: a plugin built against SDK 1 and installed from outside this repository is refused until republished against `^2.0.0` (none known).
- `productisation_v1`, once, on a database that already holds properties or reservations: today's wording of the guest emails becomes data (stay texts, option phrases, confirmation order, nordic-bath sentence), Lodgify is marked as a direct sale, the push subject and the SAS extinguisher check are kept; the onboarding is marked complete (`app_settings.onboardingCompletedAt`); new columns and tables (`platforms.countsAsDirect`, `resources.emailBookedText(En)`, `stay_texts`, `email_mentions`…); Solio's emails render as before.
- `platforms.relaysGuestEmail`, `reviewWhereFr`, `reviewWhereEn` added; `platform_guest_contact_v1` ticks the relay switch on existing Airbnb / Booking rows and writes the former review wordings. `platforms.forbidsGuestChores` (0); `chore_free_channels_v1` ticks existing platforms whose name starts with « Airbnb » once. `user_push_channel_prefs` added, carrying the « Souscriptions Neat » choices over (`push_channel_prefs_v1`).
- `properties` gains `pendingFacts` (empty on every existing property), `cleaningIncluded`, `towelsProvided` and `bedLinenProvided` (NULL: the options decide, as before), `poolSeasonStart` / `poolSeasonEnd` (copied once from `app_settings`, whose columns stay, unread), `nameArticleConfirmed` (set to 1 on every existing property when the column is added, so their e-mails render unchanged); `property_own_article_v1` gives every property whose name starts with its own article that article, confirmed; tables `property_arrival_facts` and `stay_text_flags` (no backfill, Solio's emails unchanged); `app_settings.onboardingPropertyId`. `cgv_link_condition_v1` wraps the `{{cgvUrl}}` paragraph of a stored template in its condition.
- `vat_periods`: period 1 takes the current VAT rate (`app_settings.vatRate`, kept as a mirror), every existing reservation is attached to it and a trigger attaches each new one; nothing priced or collected is modified. `app_settings`: `vatFranchiseThreshold` and `vatFranchiseThresholdSetAt` (empty), `socialLinks` (the Instagram address copied once by `social_links_from_instagram_v1`; `instagramUrl` kept in sync for a rollback).
- Property documents already uploaded are moved from `uploads/` to `private-documents/` and their `documents.filePath` rewritten (`private/<name>`); a missing file is logged and its row left alone. This move is not undone by a rollback.
- Account security: tables `password_reset_tokens`, `user_two_factor`, `user_backup_codes`, `user_security_events`, `support_access`, `support_access_links`, `support_access_log`; `users.twoFactorSnoozedUntil`; additive columns on `user_two_factor` (an activation begun before the update reads as expired: one click on « Recommencer »; protected accounts keep method, secret, backup codes and trusted devices).
- `users.isSupportAccount` marks the inactive « Support GuestFlow » account (`support@guestflow.invalid`, never listed, never counted); a trigger now refuses any write that reactivates, re-keys or unflags it, so a release below 4.0.0 cannot open it after a rollback.
- Control-plane database (separate from the instance database, a service 3.21.0 did not ship): it creates its whole schema on first start (`instances`, `fleet_updates`, `fleet_update_items`, `backup_checks`, `mail_counters`, `host_redirects`, `host_alerts` among others); a control plane from an earlier pre-release build gets `provisioning_steps` rebuilt once to accept `running` (rows kept). The instance database is unchanged.
- Every boot deletes the push subscriptions of an owner who is not an active, non-support administrator, so a row left by an older version cannot come back to life when an account is reactivated (devices of reception and accountant accounts included).
- New tables `legacy_settings_seen` (a rollback to before the plugins writes the old `app_settings` columns again; at every boot a Météo-France or Google Agenda column that changed since it was last seen is carried into that plugin's settings — a Linge, Export comptable, Site WordPress, Paiement en ligne or Neat setting changed during a rollback is not carried back), `plugin_provisioning` and `plugin_provisioning_meta` (empty and never written on a space no operator manages).
- Plugin migrations run when the plugin loads, every row kept unless stated: `weather-alerts` `cache_table_v1` (`weather_vigilance_cache`); `tariff-recipes` `runs_table_v1` (`tariff_recipe_runs`); `gate-access` `stay_property_v1` (each key result remembers its property, so a revoke still names it after the reservation is deleted; a key whose reservation was already deleted stays without one); `accounting-export` `settings_from_app_settings_v1`, `ttc_split_from_v1` and `stay_closing_from_v1` (store the first day of the month after the install from which the TTC split and the stay-closing rules apply, so a month the accountant may already hold keeps its cents); `airbnb-intake` and `gites-de-france-intake` `intakes_table_v1`, `intakes_sender_verified_v2` and `intakes_parser_version_v3` (a `parserVersion` column: an intake row whose parse failed — status `error` or `ignored`, not dismissed — under another parser version, which includes every such row from before the update, is deleted at the next mailbox pass so the mail is read again; a dismissed row stays); `website-booking` `public_request_tables_v1` to `_v3` (`_v3` drops `public_request_issued`, created empty by `_v1`; the request log is kept 24 h); `online-payment` `reconciliation_v1` (tables `bank_transactions`, `bank_reconciliation_lines`, `bank_reconciliation_fiche_writes`, `bank_reconciliation_discards`, `bank_transactions_outside`) and `reconciliation_v2`; `linen` `laundry_tables_v1` and `laundry_schedule_v1`; `guest-app` `guest_app_tables_v1`; `hourly-resources` as above.

### Détail
- This section condenses 4.0.0: the full, unabridged detail of every change (all fragments, grouped by category) is in `docs/changelog/4.0.0-detail.md` in the repository.

## [3.21.0] - 2026-11-03

### Summary
- Sur une plateforme qui reverse la taxe, celle des voyageurs ajoutés après la saisie passe au complément, sur sa propre ligne.
- L'hébergement ne baisse plus quand des voyageurs s'ajoutent ; le client paie sa taxe à l'arrivée et elle est déclarée une fois encaissée.
- Si le séjour est déjà déclaré, la part ajoutée a sa ligne et sa case dans le Suivi taxe de séjour, le mois de l'encaissement.
- « Marquer solde payé » n'est plus refusé sur une fiche plateforme avec voyageur ajouté.
- Les fiches existantes ne bougent pas : les voyageurs déjà ajoutés ne sont pas facturés de cette taxe.

### Fixed
- **Tourist tax of guests added after a platform booking.** On a platform that reverses the tax to us, guests added after the platform amounts were entered no longer take their tax out of the accommodation: it is collected in the arrival complement, on its own line, and declared once collected (`specs/tourist-tax/platform-added-guests-tourist-tax.md`).
- **« Marquer solde payé » refused on a platform fiche with added guests.** The payment capture counted the added guests' supplement in the solde and answered 409.

### Migration
- `reservations` gains `platformPaidAdults`, `touristTaxAddedGuestsAmount` and `touristTaxAddedGuestsDeclaredAt`. Non-direct reservations with a brut take their current adults as the paid base, so no stored amount moves.

## [3.20.0] - 2026-11-03

### Summary
- Options : un nombre de personnes ou de nuits saisi reste ce nombre quand le groupe ou le séjour change, sans virgule.
- Si ce nombre ne correspond plus, la case passe en rouge et les flèches circulaires appliquent la nouvelle valeur.
- À l'enregistrement, une fenêtre propose d'annuler ou de forcer, sur les réservations comme sur les devis.
- À l'installation, les lignes d'options existantes sont converties, sans changer aucun montant.
- Un nombre déjà à virgule reste tel quel : le ressaisir le corrige.

### Fixed
- **Decimal option quantities.** A number of people or nights typed on an option stays that number when the party or the stay changes: 3 meals for 4 people no longer become 3.75 at 5 people. A line nobody touched follows the party and the nights.
- **A typed value that no longer matches is visible.** The field turns red with an alert, circular arrows apply the new value, and saving asks « Annuler » or « Forcer l'enregistrement », on reservations and quotes alike.

### Migration
- New column `reservation_options.cardNights`. One-shot migration `non_card_served_persons_v1`: non-card lines with a proportional quantity move to a typed count (`cardPersons` / `cardNights`, `quantity = 1`) and no amount changes. Lines that already drifted (non-integer count) stay as they are and are logged at boot.

## [3.19.0] - 2026-10-30

### Summary
- Gîte : la nuit du 25 décembre passe en très haute saison, 2 nuits minimum, en 2026 comme en 2027. Seule la nuit du 24 garde le tarif de Noël.
- Un séjour minimum posé sur une période reste appliqué quand la nuit tombe un jour férié.
- Après l'installation, réappliquer la recette Gîte 3.7.0 pour mettre à jour les saisons de Noël.

### Changed
- Gîte recipe `gite-2027` 3.7.0: 25 December leaves the flat Noël rate for Très haute with a 2-night minimum, in 2026 and 2027; only the night of the 24th keeps the Noël premium (`specs/pricing/tariff-recipe-gite.md` rule 14bis).

### Fixed
- Tariff recipes: a minimum stay declared on a period no longer reverts to its season's minimum when the night is a public holiday (`specs/pricing/tariff-recipes.md` §3.3 rule 19bis).

## [3.18.0] - 2026-10-26

### Summary
- La grille « Prix plateformes » affiche les frais de ménage à poser sur chaque plateforme (Airbnb : 122 € pour le gîte, 13 € pour le lodge).
- Après l'installation, réappliquer les recettes Gîte 3.6.0 et Aventura Lodge 1.2.0 pour voir ces frais (aucune saison ne bouge).
- Le sas d'arrivée ne demande plus de rappeler vaisselle et poubelles aux voyageurs Airbnb, comme Airbnb l'exige.
- Les mails J-2 / J-1 ne disent plus à un voyageur Airbnb que le ménage est à sa charge, et le sas de départ ne le lui facture plus.

### Added
- **Tariff recipes — cleaning fee billed by a platform.** A recipe can declare what a ménage costs, the hourly rate of the chores, and which channels bill a separate cleaning fee (ménage included or chores only). The « Prix plateformes » grid gains a « Ménage / séjour » column with the fee to configure, commission included, and its net make-up. Shipped recipes: Gîte 3.6.0 (Airbnb 122 €), Aventura Lodge 1.2.0 (Airbnb 13 €) — the cost of the dishes, trash and beds Airbnb no longer lets hosts ask of guests (`specs/pricing/tariff-recipe-platform-cleaning-fee.md`).

### Changed
- **Arrival SAS — no checkout chores for Airbnb guests.** Airbnb forbids asking its guests to do the dishes, take out the trash or strip the beds, or adding such a request at arrival (bookings made from 2026-11-20). The SAS no longer tells the operator to remind an Airbnb guest that « la vaisselle doit être faite et rangée, et les poubelles vidées »; every other channel keeps the reminder. The SAS read serves the new `cleaning.guestReminder` flag (`specs/platforms/airbnb-no-checkout-chores.md`).
- **Airbnb guests are never asked for the ménage, nor billed for it.** The J-2 / J-1 e-mails count the « Frais de ménage (Airbnb) » line as a booked ménage and never tell an Airbnb guest the ménage is « à votre charge »; the departure SAS no longer offers to bill an undone ménage on an Airbnb stay, and the commit drops such a line server-side.

### Migration
- `properties.platformCleaningFees` (TEXT JSON, default `'[]'`), written by the tariff recipe apply only. Existing rows: empty, the grid is unchanged until a recipe carrying a `cleaning` block is re-applied — re-apply Gîte 3.6.0 and Aventura Lodge 1.2.0 after installing (no season moves).

## [3.17.0] - 2026-10-26

### Summary
- Séjour commencé : options, ressources et lignes libres s'ajoutent sans déverrouiller la fiche, jusqu'à l'encaissement du complément de fin de séjour.
- Ces ventes partent dans le complément de fin de séjour ; ce qui a été vendu à l'arrivée peut augmenter, jamais diminuer ni disparaître.
- Dates, voyageurs, notes et suppression restent verrouillés comme avant.

### Added
- **Extras on a locked fiche.** Once a stay has started, options, resources and custom lines can be added and corrected without « Déverrouiller cette fiche », until the end-of-stay complement is collected. The sale goes to the end-of-stay complement. Lines sold at arrival can be increased but never removed, reduced or offered; dates, guests, notes and deletion stay locked (spec `mid-stay-extras-on-locked-fiche.md`).

### Fixed
- Saving a reservation whose resource turns out to be unavailable no longer leaves part of the changes written: the whole save is now rolled back.

## [3.16.0] - 2026-10-25

### Summary
- Roostview a désormais sa propre clé d'API, en lecture seule : la clé du site WordPress ne change pas.
- La nouvelle clé ROOSTVIEW_API_KEY est créée au démarrage dans server/.env.local, à coller dans Roostview.

### Added
- **Roostview API key** (spec `roostview-api-key.md`, 2026-10-25). A second public-API key, `ROOSTVIEW_API_KEY`, auto-generated in `server/.env.local`: read-only (catalogue, availability, quote), 403 everywhere else, never a relayed visitor. The WordPress key is unchanged and either can be rotated alone. +5 server tests.

## [3.15.1] - 2026-10-25

### Summary
- Sur le site, un champ de coordonnées oublié est signalé en rouge et l'écran défile jusqu'à lui : sur téléphone, « Payer » semblait inactif.
- Mettre à jour le plugin GuestFlow Booking en 1.14.3 depuis l'administration WordPress pour en profiter.

### Fixed
- **Site booking (plugin 1.14.3):** a refused contact form now marks each empty field in red and scrolls to the first one. In the Solio drawer on a phone, the refusal message sat below the fold, so « Payer » looked inert: on 2026-10-25 a guest tapped it 17 times without ever seeing why.

## [3.15.0] - 2026-10-25

### Summary
- Nouveau module « Saisie Airbnb », installé inactif : il remplit la fiche depuis le mail « Réservation confirmée » d'Airbnb.
- Pour l'utiliser, activer « Saisie Airbnb » dans Paramètres › Modules, puis « Tester la connexion » dans Intégrations.
- La saisie des mails (Gîtes de France comprise) lit désormais la boîte sur imap.<domaine> quand « Serveur IMAP » est vide.

### Added
- **Saisie Airbnb** (spec `airbnb-mail-intake.md`, plugin `airbnb-intake`, installed inactive). The « Réservation confirmée » mail Airbnb sends to the mailbox GuestFlow sends from fills the matching iCal fiche: the guest on a client of their own, the party, the confirmation code, the guest's message in the notes, and « Paiement plateforme » — brut, the tourist tax Airbnb keeps, the payout, and a commission equal to Airbnb's host fee. A fiche already edited gets an « Appliquer / Ignorer » banner instead; every banner links to the reservation on Airbnb, where the phone and e-mail are. Each mail is matched to its property through the listing id carried by that property's Airbnb iCal feed, so nothing is typed per property and a new one is covered as soon as its feed is added. To use it: activate « Saisie Airbnb » in Paramètres › Modules, then « Tester la connexion » in Paramètres › Intégrations.

### Fixed
- **The mail intake reads on the IMAP server** (spec `airbnb-mail-intake.md` rule 4). With « Serveur IMAP » left empty, the Gîtes de France intake read the mailbox on the sending server (`smtp.gmail.com`), where no reading can connect; it now uses `imap.<domain>` (`imap.gmail.com`).

## [3.14.1] - 2026-10-24

### Summary
- Une fiche de séjour passé ou en cours portant une ligne libre peut de nouveau être enregistrée.
- L'historique n'affiche plus de faux changement « Options » à chaque enregistrement de ces fiches.

### Fixed
- **A past stay carrying a custom line can be saved again** (spec `reservation-history-granular-diff.md` rule 12, 2026-10-23). « Enregistrer » answered « Cette réservation est passée ou en cours… » even with nothing edited, because the custom line was keyed differently before and after the save and looked like a change to the locked options. The same mismatch wrote a phantom « Options » row into the history on every save of such a fiche; it no longer does.

## [3.14.0] - 2026-10-23

### Summary
- Le solde d'une réservation Airbnb ou Gîtes de France avec taxe de séjour retenue peut de nouveau être marqué payé.
- Un paiement refusé par le serveur s'affiche désormais sur la fiche au lieu d'un bouton sans effet.
- Changer de logement sur un devis ne garde plus les options offertes du logement précédent.
- La liste des devis est lisible sur téléphone : voyageur, logement, séjour, puis numéro et total.

### Changed
- **Devis list on a phone is readable** (spec `devis-list-mobile-card.md`, 2026-10-22). The logement and the dates no longer run together (« Gite10/05/2027 »): each card reads guest, logement, stay (« 10 → 13 mai 2027 · 3 nuits »), then number and total. A website request shows one origin badge, and « Confirmer en réservation » / « Supprimer » moved into a « ⋯ » menu. `GET /api/devis` rows gain `nights`, `stayLabel` and `totalTtc`.

### Fixed
- **Switching logement no longer keeps the previous one's offered options** (spec `per-property-default-options.md` rule 11, 2026-10-22). A devis opened on L'Estiva, where the Ménage is offered by default, then moved to La Granja showed the Ménage « ✓ Offert » at 0 € instead of 80 €. Devis already saved that way keep their 0 € line: reopen them and click « Offert » to bill it.
- **A platform booking whose tourist tax the platform withheld can be marked paid again** (spec `platform-tourist-tax-out-of-the-commission.md` rule 25, 2026-10-23). « Marquer solde payé » did nothing on an Airbnb or Gîtes de France fiche carrying a « Taxe de séjour retenue »: the server re-priced the solde with that tax back in it and refused the payment, and the fiche swallowed the refusal. The refusal is now shown on the fiche if it ever happens again.

## [3.13.0] - 2026-10-22

### Summary
- Avant d'installer : renseignez « Max voyageurs » sur chaque logement (Réglages des logements, onglet Général), par exemple La Granja 15 et L'Estiva 5.
- Site : le récapitulatif de prix affiche enfin la ligne « Personne(s) supplémentaire(s) », et les lignes s'additionnent au total.
- Site : le choix des voyageurs rappelle combien de personnes le prix de base couvre ; le supplément se recalcule dès qu'on change le nombre.
- Site : on ne peut plus demander plus de voyageurs que la capacité ; sans capacité saisie, la limite est le nombre de personnes incluses.
- Le plugin WordPress passe en 1.14.2, à mettre à jour depuis l'admin WordPress (Extensions → Mises à jour) après l'installation.

### Added
- **Site booking — extra-guest supplement shown** (spec `site-extra-guest-line.md`, 2026-10-22). The public quote carries a ready-to-print `extraGuests` row (`count`, `total`, `originalTotal`, `offered`), and WordPress plugin 1.14.2 lists it in the price summary so the lines add up to the total; the guest selector says how many guests the base price covers. +16 server tests.

### Changed
- **Public guest cap never unconfigured** (spec `site-extra-guest-line.md`, 2026-10-22). On `/public/v1`, a property with `maxGuests = 0` now advertises and enforces its included guests (then 2) instead of accepting any party; the back-office tolerance is unchanged. Set `maxGuests` on each property (La Granja 15, L'Estiva 5) before installing.

## [3.12.0] - 2026-10-22

### Summary
- Saisie Booking : le script ouvre le tableau des prix, lit le téléphone et ne retient plus la taxe que Booking reverse (script à réinstaller).
- Réservation plateforme : les voyageurs ajoutés après la réservation sont facturés à l'arrivée, dans le complément.
- Une plateforme sans montant brut saisi n'affiche plus de supplément voyageurs provisoire ; les fiches déjà saisies ne bougent pas.
- Site : demande de réservation sans paiement (à activer par bloc), prix par personne et par nuit, séjour minimum visible dans le calendrier.
- Site : les voyageurs se choisissent avant les dates ; le plugin WordPress passe en 1.14.1, à mettre à jour depuis l'admin WordPress.
- Comptabilité : un solde encaissé à l'arrivée et une écriture plateforme brute sont ventilés sur les bons comptes.

### Added
- **Booking without paying, and the price for your own group** (specs/site/booking-drawer-friction.md). The site's récapitulatif can now offer « Envoyer une demande sans payer » next to « Payer 652,40 € ». A new block setting enables it, off by default; Domaine Solio turns it on for both lodgings. The total is followed by « soit X € par personne et par nuit », computed by GuestFlow (`perPersonPerNight` on the public quote). `booking-requested` now carries `mode` (`pay` / `request`).
- **The minimum stay is visible before choosing.** The public availability serves, for each bookable arrival, its minimum and its earliest valid departure (`arrivals`), plus each free night's price (`nightPrices`). Both are computed with the same rule the quote enforces. The calendar shows the price under each day, hatches the departures under the minimum (« min. 2 »), and refuses the tap by naming the earliest departure. An arrival that cannot reach its minimum before a booked night is no longer offered.
- **Guests added after a platform booking are billed on arrival** (spec `platform-extra-guest-complement.md`, 2026-10-22). A platform reservation counts no extra-guest supplement until its brut is entered; the composition at that moment becomes the paid base (internal, no new field). Guests added afterwards beyond the free count land in the arrival complement as « Voyageurs ajoutés », shown on the fiche and in the arrival SAS recap, offerable in both. +21 server tests, +5 client tests.

### Changed
- **Travellers first in the booking widget**: the party is chosen before the dates, so the first price a visitor reads is the one for their group (the 21 quotes of 29/09 → 18/10 had all stayed at the default 2 guests).
- **The Solio booking drawer gets a sticky bar on screen 1**: the calendar's hint or refusal, the live total with its per-person line, and « Suivant » (amends rules 4-5 of specs/site/site-booking-drawer.md). After a request is sent, screen 2 shows only its confirmation. The theme's `.gf-section` padding no longer leaks into the engine's blocks.

### Fixed
- **Booking intake works on the page Booking really serves** (specs/platforms/booking-extranet-intake.md rules 27–29, first production intake on 2026-10-22). The price table (« Sous-total », « Taxe de séjour ») sits in the room's folded accordion: the script now opens it before reading the page, which is what every « Sous-total introuvable » since 2026-10-16 was — **reinstall the script** from Réglages → Intégrations → Saisie Booking (`@version 3`). The guest's phone is read when Booking prints it at the end of its « Un simple appel suffit » sentence. And the tourist tax is filled as « retenue » and taken off the commission only when Booking keeps it to pay the commune; with Booking reversing it to us (the setting since 2026-10-16), the commission is « Commission et frais » and the fiche no longer shows an écart equal to the tax. +6 server tests.
- **WordPress plugin never auto-updated from wordpress.org** — the `guestflow-booking` header now declares `Update URI: false`. Without it, WordPress (and the homelab's monthly plugin updater) would offer a same-slug plugin published later on wordpress.org as an « update » and install it in place of ours. Security audit 2026-10-08, HL-13b follow-up.
- **A platform stay of the `clientGrossAmount` era no longer books its commission as VAT** (specs/accounting/accounting-books-the-money-collected.md rule 12). Ticking the solde of such a stay (Gîtes de France #13: 706 € net, 907,20 € paid by the guest) captured per-line contribs from the net solde; the export used them against a CA grossed up to 907,20 € and put the 201,20 € gap on the VAT line (`44571100 C265,38` on 641,82 € of revenue). A grossed-up entry now ignores its contribs and is pro-rated from the stored money: `70600000 C824,73 | 44571100 C82,47`. No month already collected changes on the Solio base.
- **A solde collected at the door no longer lands entirely on the tourist-tax account** (specs/sas/collect-stay-payment-at-check-in.md rule 26). When a direct stay's acompte had captured its accounting split and the solde's capture then failed (stored amounts that drifted from today's pricing), « Encaisser en une fois » and the SAS stay payment left the solde without a split, and the monthly export credited the whole solde to 46710000 — no revenue, no VAT (stay 22224, June 2026). The solde now gets a split on its stored amounts; a stay with no split anywhere keeps the stored-money accounting, and the payment is always recorded. Existing rows are not rewritten.

### Migration
- **`reservations.platformPaidGuests`, `extraGuestComplementSurcharge`, `extraGuestComplementCount`** (spec `platform-extra-guest-complement.md`). Non-direct reservations whose brut is already entered take their current composition as the paid base: their totals do not change. Non-direct reservations **without** a brut lose their provisional extra-guest supplement until the brut is entered.

## [3.11.0] - 2026-10-22

### Summary
- Une réservation Booking annulée puis refaite sur les mêmes nuits n'est plus ignorée : elle réapparaît à la synchronisation suivante.
- Une alerte d'annulation disparaît d'elle-même quand la plateforme renvoie le séjour sous un nouvel identifiant.
- Créer une réservation ne plante plus après une annulation ; les séjours restés sans numéro sont numérotés et listés dans « À vérifier ».
- Saisie Booking : compléter une fiche ne renomme plus les autres séjours Booking ; le script attend le tableau des prix (à réinstaller).
- L'export iCal ne transmet plus aucune donnée client aux plateformes : chaque séjour s'y affiche « Réservé ».

### Changed
- **The iCal export carries no guest data** (specs/platforms/ical-export-guest-privacy.md, review 2026-10-18 M1). Every stay of a property's public feed now reads « Réservé », with no name, e-mail (`ATTENDEE`), platform or party (`DESCRIPTION`): every platform subscribed to the feed used to receive the guests of all the others. UIDs, dates and closures are unchanged, so the platforms keep blocking the same nights.

### Fixed
- **Booking intake no longer renames other guests' stays** (specs/platforms/booking-extranet-intake.md rules 25–26, review 2026-10-18 B1). The iCal import gives one placeholder client to every Booking stay (« Closed Not available ») and every Airbnb stay (« Reserved Ical »); filling one fiche from the extranet wrote the guest's name and e-mail onto that shared client, so every other stay sharing it — and the automatic e-mails sent for them — carried the wrong guest. The intake now finds the guest's client by e-mail or creates it, links it to the fiche, and never writes a client another reservation uses; a fiche whose client is shared still counts as untouched. `node server/scripts/diagnose-shared-clients.js <guestflow.db>` lists, read-only, the stays whose client was overwritten before this fix, so they can be relinked by hand.
- **Booking intake script waits for the price table** — Booking renders « Sous-total » and « Taxe de séjour » after the reservation number, so the script sent the page too early and every intake was refused « Sous-total introuvable ». It now sends once the page text has settled. **Reinstall the script** from Réglages → Intégrations → Saisie Booking (`@version 2`).
- **A Booking stay cancelled then re-booked on the same nights is no longer hidden as an echo** (specs/platforms/lodgify-decommission.md rule 14, incident 2026-10-22). Approving the cancellation of a Booking stay left a 72-hour export tombstone on its nights, and the Booking echo filter then skipped the guest's new booking on those nights — same UID or not — so it was missing from GuestFlow and its nights stayed open in the export to every other channel. A tombstone now remembers the iCal source that owned the stay, and a Booking feed never counts its own tombstones; tombstones left by other channels or by hand-entered stays cover Booking's echoes as before. +6 server tests.
- **A Booking stay re-booked under a new UID no longer keeps a cancellation alert that would delete it** (specs/platforms/lodgify-decommission.md rule 15). When a cancelled stay came back under a new UID before the operator handled its alert, the sync re-claimed the fiche but left the alert pending; approving it deleted the live stay. The alert is now resolved as soon as the fiche is re-claimed. +3 server tests (takeover ownership, source merge, rule 15).
- **Reservations — creation no longer fails after a cancellation** (spec `reservation-number-and-search.md` rules 13-14, 2026-10-18). A cancelled stay keeps its number, but the generator skipped it: once the latest number of the month belonged to a cancelled stay, every new reservation, devis conversion and iCal import failed with HTTP 500 until the month changed, and the failed fiche creation left a numberless stay blocking the dates and exported in the iCal feed. The generator now counts every numbered row (numeric max), and a creation writes its row and lines in one transaction. Each stay the boot repair numbers stays on the dashboard « À vérifier » card until the operator clicks « Vu » (rule 15). +12 server tests.

### Migration
- `ical_export_ranges` and `ical_export_tombstones` gain a nullable `sourceIcalSourceId` (specs/platforms/lodgify-decommission.md rule 14). Existing rows stay `NULL`, which behaves exactly as before; the export snapshot is rewritten with owners at the next feed served. No data rewritten or lost.
- **One-shot repair of numberless reservations** (`reservation_number_repair_numberless_v1`, spec `reservation-number-and-search.md` rule 14). Every `kind = 'reservation'` row still without a number gets one in the month of its creation, with a history line, and is listed in the boot log (`[migration:reservation-number-repair]`) so the operator can check whether it is a real stay. Nothing is deleted. Idempotent. New column `reservations.numberRepairedAt` (rule 15), stamped by the repair: the dashboard card « À vérifier » lists each repaired stay until « Vu ».

## [3.10.0] - 2026-10-16

### Summary
- Nouveau : des modules optionnels, inactifs par défaut (Paramètres › Intégrations) ; le premier lit les mails Gîtes de France.
- Saisie Booking : un script du navigateur remplit la fiche iCal depuis l'extranet ; une alerte du tableau de bord signale les fiches Booking à compléter.
- Le tableau de bord garde chaque nouvelle réservation 24 heures, toutes origines confondues, au lieu de l'effacer à minuit UTC.
- SAS : le pas « Portail » gagne un bouton « Partager » pour envoyer le lien d'accès aux autres occupants.
- Sécurité : une session s'arrête dès que son compte est désactivé ; l'export CSV neutralise les formules ; la réception ne voit plus les prix du planning.
- Corrections : soirée d'une ressource horaire facturée une seule fois, majuscules des notes conservées, mails J-2 et J-7 de nouveau complets sur les options.

### Added
- **Booking intake (module, inactive by default)**: a script installed in the browser sends the Booking reservation open in the extranet to GuestFlow; the fiche the iCal created is filled in (guest, party, booking number, arrival time, requests, « Paiement plateforme » matched to the payout). A fiche already filled in receives a proposal instead. A dashboard alert lists the Booking reservations still to complete. « Calculer la commission » now computes server-side.
- **Minimal plugin engine** (spec `plugin-engine-backport.md`, 2026-10-15). GuestFlow can now host optional modules (plugins) without the rest of the plugins integration branch: a loader, the slots a plugin renders into (top of the fiche, dashboard alerts, Intégrations) and per-database plugin state. Plugins are seeded **installed but inactive**: nothing runs until switched on from the new « Modules » card in Paramètres → Intégrations; an inactive plugin answers 404, runs no job and shows nothing. First plugin on it: « Saisie Gîtes de France ». The fiche's save handler is split into `update` / `performUpdate` so a plugin saves through the very same path as « Enregistrer ». +12 engine tests, +6 client tests, +2 E2E tests.
- **Plugin « Saisie Gîtes de France »** (`gites-de-france-intake`): every 3 hours (1–24 h, setting) the plugin reads, read-only, the « nouvelle réservation » mails of the centrale (`resa@gdf07.com`) in the mailbox GuestFlow already sends from, and fills the matching iCal fiche — guest, party, dossier number, ménage paid to the platform, beds and « Paiement plateforme » (brut = rent + options + tax, the centrale's booking fees left out). The mail only gives the rent net of commission: the gross rent is solved from the platform's commission %, and when two rents fit (one case in ten) the fiche shows both with their commission, one click to choose. A fiche already edited by hand gets a proposal, never a write; unreadable mails and bookings still without a fiche after a day show on the dashboard. Nothing is read until a property is tied to its gîte number (Paramètres › Intégrations). Spec: `specs/platforms/gites-de-france-mail-intake.md`.
- **Plugin SDK**: `ctx.core.reservations.update` (a plugin saves a reservation through the fiche's own path — validation, pricing, history, event — never on a started stay), `ctx.core.reservations.suggestBeds`, `ctx.core.clients.findOrCreate`, `ctx.core.settings.mailbox()`, and the `reservation.banners` slot at the top of the fiche. The fiche's save handler is now `performUpdate`, callable without Express; HTTP behaviour unchanged.
- **SAS — share the gate access** (spec `gate-access-sowel-connector.md` rule 24b). The « Portail » step gains a « Partager » button under the QR: it opens the phone's native share sheet (Messages, WhatsApp, mail…) with the same link the QR carries, key included, so guests renting together can send the access to one another. Without a share sheet (desktop) it becomes « Copier le lien ». 4 client tests.

### Changed
- **Dashboard — new reservations stay 24 hours** (spec `dashboard-ical-new-reservations.md`, amended 2026-10-06). The « Nouvelles réservations » card keeps each reservation for exactly 24 hours after it arrives, instead of clearing at UTC midnight (a booking imported in the evening used to vanish within hours). It now lists every origin — platform imports, paid website bookings (« Site ») and reservations entered in GuestFlow (their channel, e.g. « Direct ») — and refreshes every 5 minutes. Endpoint renamed `/api/dashboard/ical-new-today` → `/api/dashboard/new-reservations`, component `IcalNewReservationsAlert` → `NewReservationsAlert`. 10 server tests (was 7), 6 client tests (was 5).

### Fixed
- **Sessions are now re-validated and revocable** (spec `security-auth-encryption.md` rules 3 & 7, 2026-10). Every `/api` request re-reads the user row, so deactivating, deleting or demoting a user ends their open session on the next request instead of letting the login snapshot live for the 30-day window. Deactivation, admin password reset and role changes revoke all of a user's sessions; a voluntary password change logs out every other device; the session id is regenerated on login (anti-fixation). Closes 2026-10-08 audit findings AUTH-1, AUTH-2 and AUTH-6 (sessions). +13 server tests.
- **Accounting export — formula injection neutralised** (2026-10). A client name starting with `=`, `+`, `-`, `@`, a tab or a carriage return (e.g. `=HYPERLINK(...)`, `=cmd|'/C calc'!A0`) is now prefixed with an apostrophe in the CSV, so Excel/LibreOffice show it as text instead of running it. Amounts (numbers) and ordinary labels are unchanged. Closes 2026-10-08 audit DATA-3.
- **Manual laundry additions — non-finite counts neutralised** (2026-10). An `Infinity`/`NaN` count (e.g. `1e999` through JSON) is brought back to 0 instead of corrupting the linen sums. Closes 2026-10-08 audit DATA-5. +7 server tests.
- **Notes keep their capitals** (spec `free-text-keeps-case.md`, 2026-10-15). Reservation, client, devis and calendar notes, option descriptions and resource notes were lowercased on save except for their first letter (« Booking » → « booking », every new line lost its capital). They are now stored as typed, with only the first letter raised; names and labels keep the existing normalisation. Notes already saved are not rewritten. +7 server tests.
- **Hourly resources — the evening is billed once** (spec `hourly-resource-quantity-and-sas-scheduling.md` §3.6, rules 30–33). A fiche save after the arrival SAS no longer re-prices the sold line at the evening rate on top of the SAS supplement; the supplement subtracts what the line already bills for the evening and is recomputed by the server on every arrival commit, so a re-opened SAS bills it once. A fiche save keeps the SAS marker on the SAS's own custom lines (linen lines included), which a re-opened SAS used to duplicate. A re-opened SAS now starts from the hours already placed (rule 26) instead of erasing them, a partly placed line keeps every hour sold, and the recap shows the supplement the server bills. +12 server tests, +3 client tests.
- **Reception role — finance/PII leak on the resource planning fixed** (spec `reception-role-checkin-only.md` rule 12ter, 2026-10). `GET /resource-bookings/planning-events` now projects its events through an allow-list for a reception account: client phone, notes, prices and the « paid » marker are no longer sent (the displayed name stays). Admin unchanged.
- **Date-range cap on planning requests** (spec `reception-role-checkin-only.md` rule 12ter, 2026-10). `GET /planning/laundry` and `GET /resource-bookings/planning-events` reject a range over 750 days (`DATE_RANGE_TOO_WIDE`) before touching the database: an unbounded range made the laundry ledger a CPU/SQL denial of service reachable by reception. Closes 2026-10-08 audit AUTH-4 and DATA-1. +6 server tests.
- **Guest emails:** the J-2 confirms the drinks, the board, the trappers' dinner and the animals again, and the J-7 stops proposing them once booked. Since the English names moved to the translation catalogue, the option details these emails read failed to load without a sign.

### Migration
- Two new tables, `plugins` and `plugin_settings`, created at boot; one row per shipped plugin with `enabled = 0` under the ledger entry `plugins_backport_seed_v1`. No existing table changes.

## [3.9.0] - 2026-10-05

### Summary
- Accès au portail : chaque clé transmise à Sowel indique désormais le logement et les dates du séjour, pour que le chauffage sache quand il est occupé.
- Le plugin guestflow actuel de Sowel (v0.3.0) continue de fonctionner sans aucun changement.
- Une demande du site convertie en réservation garde son acceptation des CGV, et le lien des CGV de ses e-mails pointe de nouveau vers la bonne version.
- Un devis converti portant cette acceptation ne peut plus être supprimé, pour ne pas effacer la preuve du séjour.
- Au démarrage, les clés de portail existantes sont rattachées à leur logement ; aucune donnée n'est réécrite ni perdue.

### Added
- **Gate keys carry their stay — Sowel connector contract v3** (`specs/sowel-stays-in-keys.md`, `gate-access-sowel-connector.md` rule 4b). Every key returned by `GET /public/v1/gate/keys`, and every `create` / `revoke` sent to Sowel, now carries an optional `stay: { propertyId, propertyName, arrival, departure }`: the stay's own check-in and check-out, Europe/Paris wall clock with its offset, without the gate's margins. Sowel's heating can then tell when each property is occupied. A deleted reservation's revoke rebuilds the block from the results table. The change is additive: the Sowel `guestflow` plugin v0.3.0 keeps working unchanged.

### Fixed
- **A website request converted into a reservation keeps its CGV acceptance** (`specs/reservations/terms-acceptance-record.md` rule 29). The fiche no longer reads « CGV : aucune acceptation enregistrée » once the devis becomes a stay, `{{cgvUrl}}` in its emails points again at the version the guest accepted, and a converted devis carrying that acceptance can no longer be deleted, since deleting it would erase the stay's proof.

### Migration
- New nullable column `gate_key_results.propertyId`, added at startup and backfilled from the reservation for every row whose reservation still exists. A row whose reservation was deleted earlier stays NULL, and its revoke goes out without `stay`. No data is rewritten or lost.

## [3.8.0] - 2026-10-01

### Summary
- Suivi financier : nouvelle carte « Réservations à venir, à date » qui compare les 12 prochains mois à la même date l'an dernier.
- Elle compte en réservations, nuits ou CA des nuits, montre le rythme des 7 et 30 derniers jours, et un clic sur un mois trace sa montée en charge.
- La comparaison n'apparaît qu'un an après l'import initial : la date de réservation retenue est celle de la création de la fiche.

### Added
- **Réservations à venir, à date** on the Suivi financier (`specs/pricing/booking-pace.md`): for each of the
  next twelve stay months, what is booked today next to what was booked on the same date last year
  and what that month finally made, in réservations, nuits or CA des nuits; the pickup of the last
  7 / 30 days; a click on a month shows its « montée en charge ». The booking date is the fiche's
  creation date, so the comparison appears one year after the initial import.

### Migration
- New table `booking_pace_cancellations` (written when an iCal cancellation is approved, so the
  deleted stay keeps counting on the dates it was booked) and index `idx_reservations_createdAt`.
  Additive; no existing row changes.

## [3.7.1] - 2026-09-30

### Summary
- Suivi financier : cartes et tuiles retrouvent les coins de la charte, bien moins arrondis qu'en 3.7.0.
- Le bandeau du chiffre d'affaires passe en encre et miel, plus lisible sur ordinateur, avec ses quatre chiffres bien centrés.
- La courbe du chiffre d'affaires est graduée au 1er de chaque mois (chaque semaine sur un mois) au lieu de dates irrégulières.

### Fixed
- **Suivi financier — visual finish** (spec `finance-dashboard-redesign.md` rules 30-32, 2026-09-29). Cards and
  tiles back to the design system's 14 px radius (a numeric `sx` radius was multiplied by the theme's 14:
  49 px tiles, a 63 px banner); the revenue banner is ink with honey accents, flat, its four figures in a
  hairline grid; the cumulative curve is graduated on the 1st of each month (weekly on a « Mois » window)
  instead of on its weekly points. `hero.axis` and `cumulative[].x` added to `/api/finance/dashboard`.
  +5 server tests, +3 client tests.

## [3.7.0] - 2026-09-29

### Summary
- Le Suivi financier devient un tableau de bord unique, piloté par une période (exercice, mois ou dates) et un filtre par logement.
- En tête, un bandeau vert réunit revenu, nuits vendues, occupation, revenu par nuit et part en direct, avec la comparaison à l'an dernier.
- Six tuiles (Encaissé, À encaisser, En retard, Réservations, Logements, Canaux) ouvrent chacune le tableau détaillé correspondant.
- Nouveau : fixez un objectif de chiffre d'affaires annuel dans Réglages → TVA & exercice ; aucun objectif n'est défini à l'installation.
- Le calendrier ne se bloque plus en fin de défilement : les mois suivants se chargent sans avoir à remonter.

### Changed
- **Suivi financier redesigned as a single dashboard.** One window (exercise, month or custom dates)
  and a logement filter drive the whole page: a green banner with the revenue, the annual goal, nights
  sold, occupancy, revenue per night and the direct share over a cumulative curve; three « faits
  marquants »; six tiles (Encaissé, À encaisser, En retard, Réservations, Logements, Canaux), each
  opening its own table; « Revenu par mois » with last year's column beside each month, and one
  occupancy chart per logement. The comparison with last year appears month by month as soon as
  history exists. Nothing from the former page is lost: its tables now open from the tiles.

### Fixed
- **Calendar — scrolling past the preloaded months no longer stalls.** On the dashboard and the
  Calendrier page, scrolling down (or up) sometimes stopped loading months: the calendar sat at its end
  and the whole page scrolled instead, until you scrolled back up a little. It happened whenever a month
  was shorter than the loading margin (an empty month on mobile) or a fast wheel flick jumped over it.
  The next month is now requested again as soon as the previous one is displayed.

### Migration
- **Annual revenue goal** (`specs/accounting/finance-dashboard-redesign.md` §5): `app_settings.revenueGoals` (TEXT, JSON `{ "<exercise key>": amount }`) is added on startup. Existing installs start with no goal; nothing else changes.

## [3.6.0] - 2026-09-29

### Summary
- Le Suivi financier ouvre sur une vue de l'exercice : revenu, nuits vendues, part en direct, revenu par mois, par logement et par canal.
- Dans « Revenu par mois », la part encore à venir de chaque mois apparaît en miel, le reste en vert.
- La carte « Objets oubliés » disparaît de la fiche réservation, ainsi que la phrase correspondante du mail de remerciement J+1.
- À l'installation, cette phrase est retirée de vos modèles d'emails, en conservant vos propres modifications autour.

### Added
- **Suivi financier — vue de l'exercice.** Under the two exercise cards, a new block shows the selected exercise at a glance: three tiles (« Revenu de l'exercice », « Nuits vendues », « Part en direct » — website + saisie directe), « Revenu par mois » with the part still to come in miel, « Par logement » and « Par canal » (at most five slices). Months, logements and channels all add up to « Revenu total sur l'exercice » (`specs/finance-exercise-overview-charts.md`).

### Removed
- **« Objets oubliés »** (spec `guest-email-sequence.md` rule 33, removed 2026-09-28): the card on the reservation page, the endpoint `PATCH /api/reservations/:id/lost-items` and the J+1 thank-you sentence (« Nous avons retrouvé … » and its fallback « Un objet oublié ? Dites-le nous, nous mettons tout de côté. ») are gone. The field was empty on every production reservation.

### Migration
- **Lost items removed** (spec `guest-email-sequence.md` rule 33, §5): the one-shot `remove_lost_items_token_v1` strips the `{{lostItemsParagraph}}` line (and the blank line it leaves) from every stored email template, FR and EN, keeping any operator edit around it; `reservations.lostItems` is dropped (`ALTER TABLE … DROP COLUMN`, guarded by `PRAGMA table_info`). The column was empty on 100 % of production rows, so no data is lost.

## [3.5.0] - 2026-09-28

### Summary
- Chaque demande reçue du site garde d'où venait le visiteur (Google, Instagram, ChatGPT, campagne…), visible dans un badge « Origine ».
- La page Finance ajoute « Canaux de réservation » : le chiffre d'affaires par plateforme et, pour le site, par origine avec son taux de conversion.
- Mettez à jour le plugin WordPress en 1.14.0 depuis l'admin du site : c'est lui qui transmet l'origine des demandes.
- Les réservations déjà enregistrées affichent « Origine inconnue » : la provenance d'une visite passée ne peut pas être retrouvée.

### Added
- **Website traffic and booking attribution** (spec `site-traffic-analytics.md`, 2026-09-28).
  - Every booking request from the website now records where the visit came from: search engine, social network, campaign (`utm_*`), AI assistant, another site or direct access.
    - The source travels to the reservation on conversion.
    - The fiche and the devis list show it as an « Origine » chip.
  - The Finance page gains a **« Canaux de réservation »** card.
    - Rows: platforms, the website split by source (with requests and conversion rate), and manual direct bookings.
    - Its total is the « Revenu par logement » total, by construction.
  - WordPress plugin **1.14.0**:
    - records the visit's first-touch source in the tab's `sessionStorage` (no cookie, no identifier);
    - sends it with the request;
    - emits `guestflow:booking` funnel events.
  - Site: new mu-plugin `gf-analytics.php` relays those events to a self-hosted, cookieless Umami (inert until configured).
  - The 301 redirects of old addresses keep their `utm_*` parameters.
  - A « Confidentialité / Privacy » footer link.
  - +17 server tests, +6 client tests.

### Migration
- `reservations` gains four nullable columns (`attributionChannel`, `attributionLabel`, `attribution`, `attributionAt`) and the index `idx_reservations_attribution_channel` (spec `site-traffic-analytics.md` §5). Additive only: existing rows stay `NULL` and read « Origine inconnue ». The source of a past visit cannot be recovered, so there is no backfill.

## [3.4.0] - 2026-09-27

### Summary
- Clés du portail pour Sowel : chaque séjour reçoit sa clé 7 jours avant, valable de 3 h avant l'arrivée à 2 h après le départ.
- Le SAS d'arrivée affiche le code et le QR de l'accès portail ; les e-mails gagnent les champs du code et du lien.
- Une clé non créée, ou Sowel qui ne lit plus la liste depuis 3 h, s'affiche au tableau de bord et part en push aux admins.
- Réglages → Intégrations donne les trois valeurs à recopier dans le plugin guestFlow de Sowel.

### Added
- **Gate keys for Sowel** (spec `gate-access-sowel-connector.md`, 2026-09-27). Sowel's `guestflow`
  plugin reads `GET /public/v1/gate/keys` every hour — the keys to create (live stays arriving within
  7 days, or already holding a key) and to revoke (cancelled or deleted stays that may still hold
  one) — and posts every outcome back to `POST /public/v1/gate/results`. guestFlow opens nothing
  towards the house; the channel carries a key distinct from the WordPress site's and an HMAC
  signature whose secret never travels, and guestFlow signs every answer
  (`X-Gate-Response-Signature`) so a server posing as guestFlow cannot make Sowel create keys. A key
  opens 3 h before check-in and closes 2 h after check-out. Supersedes the stay feed of PR #563,
  which was never merged.
- **The code and its QR wherever a guest needs them**: the SAS « Portail » step shows the code and a
  QR of the link the email carries, the fiche has a read-only « Accès portail » card, and the email
  editor gains `{{gateAccessCode}}`, `{{gateAccessUrl}}` and `{{#if hasGateAccess}}` — all read from
  the stored result, so composing an email never waits on the house.
- **Admins are warned when a key cannot be made**: a « Clés portail » dashboard alert lists the
  failing reservations with the reason, and every admin receives one Web Push per reservation and
  error (« Clé portail non créée — R-2026-041 · Marie — le profil par défaut n'est pas accordé au
  plugin »). The same alert and one push fire when Sowel has not read the list for more than 3 hours.
- Réglages → Intégrations: an « Accès portail (Sowel) » card with the last read (« Sowel ne lit
  plus » past 3 h), the keys created, and — for admins — the three values to paste into the plugin
  (guestFlow's address, `GATE_API_KEY`, `GATE_SIGNING_SECRET`), the secrets masked behind
  « Afficher », each with « Copier ».

### Migration
- Two tables created empty at startup, `gate_key_results` and `gate_connector_state` (spec
  `gate-access-sowel-connector.md` §5). No column added anywhere else, no backfill, no existing
  record touched.
- Two secrets auto-generated in `server/.env.local` on first boot, `GATE_API_KEY` and
  `GATE_SIGNING_SECRET`, to be copied into Sowel's `guestflow` plugin — Réglages → Intégrations shows
  them to admins. Neither is ever logged.

## [3.3.1] - 2026-09-25

### Summary
- Les notifications d'arrivée, de départ et de petit déjeuner partent enfin à l'heure prévue : le serveur ne raisonne plus en UTC.
- La taxe de séjour retenue est proposée sur les fiches arrivées par iCal, là où le relevé se recopie : la commission n'avale plus la taxe.
- Un montant copié depuis un relevé (1 197,00 €) ne s'efface plus quand on le valide dans un champ financier.
- Sur une réservation déjà commencée ou terminée, la saisie du paiement plateforme s'enregistre de nouveau.
- Le tunnel de réservation anglais affiche ses prix en anglais, et le lit bébé n'est plus proposé aux séjours sans bébé.

### Fixed
- **The cot is offered only when there is a baby, in every language** (spec `translation-catalogue.md` rule 22, `wp-booking-widget-redesign.md` rule 12). The booking widget kept the « Lit bébé » resource out of the extras by matching its French name; once the catalogue started serving « Baby bed », the match failed and the cot was listed as a tickable supplement to every English visitor, babies or none. The public resource payload now carries `isBabyBed`, decided server-side on the stored row, and the widget keys on it — the way it already keys on `isCancellationInsurance` rather than on a title. +5 server tests.
- **Money fields — a pasted amount no longer erases itself** (spec `reservation-price-arithmetic.md`
  rules 8-9, 2026-09-25). Copying `1 197,00 €` off a platform statement into « Total séjour facturé
  par la plateforme », « Virement reçu », a commission or any other money field used to blank the
  field on Enter: the currency symbol and the thousands separator made the entry unreadable, and an
  unreadable entry silently reverts to the last committed value — empty, on a reservation being
  reconciled for the first time. The euro sign (and `$`, `£`, `EUR`), every kind of space between
  thousands (including the non-breaking ones a copy-paste carries) and an unambiguous thousands dot
  (`1.197,00`) are now read for what they are. `1.234+5.678` still means `6.912`. +7 client tests.
- **A reservation that has already begun or ended takes its platform payment again** (statement total, transfer received, commission). The solde deadline recomputed from the platform's payout delay was refused by the past-fiche lock, which rejected the whole save. Those fiches now keep the deadline they were saved with.
- **WordPress plugin: the English booking form asks for a « Phone number »**, not a « Telephone » (spec `site-english-version.md` rule 23).
- **The withheld tourist tax is offered on the fiches where the statement is really typed** (spec
  `platform-tourist-tax-out-of-the-commission.md` rules 21-24). The « Taxe de séjour retenue » box was
  pre-filled only on a fiche that had never been saved. But a Booking, Airbnb or Gîtes de France
  reservation arrives by iCal: it is already in the database when it is opened, so the box stayed empty
  at the very moment the statement is copied into it — and the extranet's « Montant Total », tax
  included, went into the commission. What decides is now the platform amount: as long as it is not
  entered, the box carries the engine's estimate. A fiche whose amount is already entered is never
  touched: total, commission and accounting entry stay right to the cent. Measured on reservation 22219
  (Booking, 8 guests) — 1 283,34 € paid, 1 075,27 € transferred, 19,20 € of tax: the commission lands
  on 188,87 € instead of 208,07 €. +8 client tests.
- **The English booking funnel prices in English** (spec `translation-catalogue.md` rule 21). `POST /public/v1/quote` was the one projection still resolving its lines from `options.titleEn` / `resources.nameEn`, the columns 3.3.0 dropped: an English visitor picked « Breakfast » in the drawer and read « Petit déjeuner » in the summary underneath, beside « Bain nordique » and a French portion hint. The quote now reads the translation catalogue for the language it was called in — option titles, resource names, the free-allowance sentence, the cancellation-insurance block and the caps under the steppers. A French quote is byte-identical to before. +8 server tests.
- Arrival, departure and breakfast notifications, and the daily guest e-mail pass, now fire at the time they are set for. The production host's clock is UTC, so a check-in saved as `16:00` only notified at 18:00 (17:00 in winter); the server now runs in `Europe/Paris` whatever the host says (`GUESTFLOW_TZ` overrides it). See `specs/hosting/server-timezone.md`.

## [3.3.0] - 2026-09-25

### Summary
- Les traductions quittent les écrans : GuestFlow rassemble tout dans un fichier à télécharger et à renvoyer depuis Réglages → Système.
- Vos titres anglais déjà saisis sont repris automatiquement ; les champs anglais disparaissent des options et des ressources.
- Les descriptions d'options et les catégories sont traduisibles pour la première fois ; ajouter une langue, c'est ajouter une colonne.
- Clients : « Supprimer » est dans la fiche, la confirmation se ferme quand on l'annule, et la colonne Notes quitte la liste.
- La case des conditions générales n'affiche plus le numéro de version ; l'acceptation reste enregistrée comme avant.
- Mettez à jour le plugin WordPress en 1.13.0 : sur une page anglaise, le tunnel de réservation parlait encore français.

### Added
- **Clients — « Supprimer » inside the client sheet** (spec `clients.md` §3 rule 10, 2026-09-25). The
  edit sheet now carries the deletion action instead of forcing a trip back to the list; it opens the
  same confirmation, which still lists every reservation and devis about to go with the client.
- Translations move out of the interface and into one file. GuestFlow collects every short label that
  needs translating — option titles **and descriptions**, resource names, categories — on its own; you
  download a CSV from Réglages → Système, fill in the language columns in Numbers or Excel, and send it
  back. Adding a third language is adding a column: no setting, no screen, no schema change.
- Option **descriptions** and option **categories** can be translated at last. An English guest used to
  see a sharing board with nothing to say what was on it, under a category still reading « Boissons ».
- Correcting a French text keeps its translation and flags it « à revérifier » — nothing is lost to a
  typo fix, and nothing silently drifts either.

### Changed
- The booking form's terms checkbox no longer shows the version number: it reads « J'ai lu et j'accepte
  les conditions générales de location. » The version is an internal reference that means nothing to a
  guest; GuestFlow still records which one was accepted, unchanged.

### Fixed
- WordPress plugin 1.13.0: on an English page the booking drawer listed its options, its price units
  and its refusals in French. The browser's own calls to the plugin carry no page, so the plugin could
  not tell which language the visitor was reading and asked GuestFlow in French — then cached that
  answer. Every call now states the language, and the plugin applies it in one place, before any
  handler.
- Site: the drawer's own retouches of a few price lines were written in French and fired on English
  pages too, because what triggers them is the option's title — which stays French until an English
  one is filled in. They now come from the site dictionary: « per person · sliding scale » instead of
  « per participant · tarif dégressif ».
- **Clients — the deletion confirmation closes when asked** (spec `clients.md` §3 rule 11, 2026-09-25).
  « Annuler » left the dialog on screen, and « Confirmer la suppression » brought it straight back on a
  client the server no longer had — « Client non trouvé », as if the deletion had already happened. The
  `?deleteClientId=` watch effect was re-opening the dialog it had just closed, one render before React
  Router flushed the URL. +6 client tests.
- The booking drawer's price retouches and its yes/no switches now recognise an option title in both
  languages. Entering an English title in GuestFlow used to make the English drawer lose the switch on
  the towels and the cleaning — offering a counter where the answer is yes or no — and drop the
  « la session » / « tarif dégressif » suffixes.
- Site: the English lodging pages had lost the booking drawer's styling entirely — the floating
  "Book" button with its nightly price stopped floating and fell into the page, and the drawer's
  contents spilled into the content. The seven pictograms under the hero showed their text with no
  icon, the breadcrumb was missing from all five inner pages, and the structured data lost the node
  that describes each lodging as rentable. One cause behind all of it: the page configuration is
  indexed on French addresses, so an English page matched nothing and everything hanging off it
  vanished silently. The English pages now resolve their structure through their French twin — the
  structure only, so the French title and description can never reach an English page.
- Site: the redirect that applies a visitor's chosen language is no longer cacheable either. The one
  that records the choice was fixed first and this one was missed, so a browser could keep serving an
  English reader the French page from its own cache.
- Site: on the home page the hero image sat below the header instead of sliding under it, and was
  cropped by the height of the bar. It survived on the other pages only by accident — the breadcrumb
  precedes the hero there, so a WordPress layout rule that zeroes the first block's top margin did
  not apply. The banner is now transparent over the hero everywhere.
- Site: the language switcher's link carries a new parameter. A visitor whose browser cached the
  permanent redirect the switcher briefly answered could no longer switch language at all — the click
  never reached the site, so nothing was remembered. No header can purge a cached redirect; only an
  address the browser has never seen can. Links already shared with the old parameter keep working.

### Removed
- **Clients — the Notes column leaves the list** (spec `clients.md` §6, 2026-09-25). A note truncated to
  30 characters told no one anything and sat in plain view on a shared screen; it stays readable and
  editable in the client sheet. Removed from the desktop table and the mobile card alike.

### Migration
- `options.titleEn` and `resources.nameEn` are copied into the new translation catalogue and then
  **removed**. The copy is verified before anything is dropped: if a single value could not be read
  back, nothing is dropped and the migration is retried on the next start. The English fields
  disappear from the option and resource screens — that is where translating now stops happening.

## [3.2.1] - 2026-09-25

### Summary
- La langue choisie sur le site tient enfin d'une page à l'autre, même si le navigateur du visiteur dit autre chose.
- Sur une page anglaise, la case des conditions renvoyait aux CGV françaises alors que les anglaises sont publiées.
- Quatre libellés que seul un lecteur d'écran énonce restaient français en anglais.
- Mettez à jour le plugin WordPress en 1.12.1 avec cette version, ou avant — jamais après.

### Fixed
- Site: the language you pick now sticks. Choosing English on a French browser held only while you
  followed English links; the next French address — a bookmark, a search result, a shared link —
  handed you back to French. Two causes, both fixed: the stored choice is now what decides the
  language, above what the browser declares, and the address that records it answers a temporary,
  uncacheable redirect. It was a permanent one, which browsers keep for good, so the second click on
  the switcher never reached the site and nothing was ever remembered. Detection by browser is
  unchanged for a visitor who has not chosen, crawlers are still never redirected, and a payment
  return still keeps its parameters.
- WordPress plugin 1.12.1: on an English page the terms checkbox linked to the French terms, though
  the English ones are published. The acceptance is recorded with its version number, so it has to
  be the text the visitor could read; the link now follows the language of the page.
- WordPress plugin 1.12.1 and site: four labels only a screen reader ever speaks stayed French on
  English pages — the calendar's two month buttons, the anti-spam field and the phone menu's button.
  Nothing on screen showed them, which is exactly why the translation pass had nothing to notice.

## [3.2.0] - 2026-09-24

### Summary
- Le site et son tunnel de réservation se lisent en anglais : la langue suit le visiteur, et son choix est retenu un an.
- Une demande faite en anglais le reste : l'e-mail au client et le devis PDF partent dans cette langue.
- La fiche réservation affiche la langue du client et d'où elle vient ; un envoi manuel peut basculer pour ce seul message.
- Une réservation née du site garde son origine après conversion ; le badge se lit « Site internet » et non plus « WordPress ».
- Corrigé : modifier un client depuis sa réservation ne remet plus sa langue d'e-mail au français.
- Mettez à jour le plugin WordPress en 1.12.0 avec cette version, ou avant — jamais après.

### Added
- The reservation fiche shows the language a guest is written to in, beside their name, and says
  where that language comes from. A booking that arrived from the website is badged « Site
  internet » there too, not only in the devis list.
- The manual send dialog states the language the message will leave in before it is sent, and lets
  you write this one in the other language. That choice applies to that send alone — the guest's
  record is not changed.
- Public API: every endpoint under `/public/v1` accepts an optional `lang` (`fr` by default, `en`),
  in the query string and — for `POST /quote` and `POST /booking-requests` — in the body. Option
  titles, resource names, price-unit labels, portion wordings, offered-hour sentences and every
  error message come back in that language. An absent, unknown or malformed value reads as French
  and is never a validation error: a visitor must not lose a booking funnel over a language token.
- Public API: `resources.nameEn` is exposed, closing an asymmetry with `options.titleEn`.
- Site: a language selector in the header — a globe, the current language, a menu of two entries. It
  reuses the existing « Réserver » dropdown, so it inherits its spacing, its panel and its behaviour;
  on a phone it opens the burger menu, folded, above the navigation. It appears only once English
  content really exists, so nothing advertises a version that is not there.
- Site: a first-time visitor is sent to the version matching their browser, and a browser whose
  language the site does not speak lands on English. The choice is remembered for a year and the
  visitor's own click always wins. Never for a crawler, never on a URL carrying parameters — the
  payment return carries some — and always as a temporary redirect, so no cache serves one visitor's
  language to the next.
- Site: the header, the footer and the terms read in the language of the page they are on.
- Site: the factual panels inside the pages — « L'essentiel », « Équipements » and the FAQ — now
  read in English as well as French. Each fact carries both its languages on the same line of the
  same source of truth, so a corrected price or date can no longer be fixed in one language only.
  The JSON-LD follows the language of the page, and a time reads « 4pm » in English.
- WordPress plugin 1.12.0: the booking widget serves the language of the page it sits on. It tells
  GuestFlow which language to answer in, and its own 124 interface strings are translated into
  English (`languages/guestflow-booking-en_GB`). Calendar month names follow the language; amounts
  stay in the French convention in both, matching the quote PDF attached to the confirmation. The
  terms open in the page's language, and the visitor's own choice still wins and is still
  remembered.
- WordPress plugin: the response cache is now keyed by language. Without it the first visitor of a
  ten-minute window decided which language every later one read.

### Changed
- Site: the booking drawer reads in the language of the page — its calendar, its steps, its labels,
  its refusals and its confirmation. It also renders the price units the server writes instead of
  rebuilding its own, so adding an option needs no change on the site. A stay asked for in English
  carries that language to GuestFlow, which is what decides the language of the confirmation and of
  the quote PDF.
- A booking request made from the website stores the language it was made in, on the guest **and**
  on the quote — guest e-mails and the quote PDF read different columns, so setting one alone sent
  an English e-mail with a French PDF attached. A request that states a language explicitly wins
  over the language stored on a known guest; a request that states none changes nothing.
- The origin of a booking survives its conversion: a reservation born of a website request kept no
  trace of it, so the site's share disappeared from the reservations the moment they became real.
  The badge now reads « Site internet » (in the list, its tooltip and its filter) instead of
  « WordPress » — the operator cares which channel brought the booking, not which software serves
  the pages.
- Site: L'Estiva's plancha is no longer conditional on a two-night stay. It becomes a visible
  amenity row (« Plancha à disposition ») and the FAQ stops promising a gesture from the second
  night on. The JSON-LD `amenityFeature` and `/llms.txt` follow from the same source.
- Site: each fact is stated once again. The « À la carte » price card left both lodging pages —
  the booking drawer already lists every option with its live price — and the « Où sommes-nous ? »
  block left `/le-domaine/` and `/contact/`, where the address, the GPS point and the distances
  were already written two to three times over. The `/fr/options` and `/en/options` redirects now
  open the booking drawer instead of pointing at an anchor that no longer exists.
- Site: the FAQ question « Y a-t-il un tarif dégressif ? » is gone from `/le-domaine/`; the two
  lodging FAQs and the nightly price table already say it.

### Fixed
- Editing a guest's record from the reservation page no longer resets their e-mail language to
  French. The dialog does not carry the field, and the model rewrote the column anyway; an absent
  language now leaves the stored value alone.
- Site: the language selector appeared on no French page at all, even though the translations were
  published — the query that looks for English pages only ever saw the language of the page it ran
  from. The English addresses are also distinct from the French ones, without which
  « /en/contact/ » redirected to the French page.
- Booking funnel: the calendar's month and weekday names finally follow the language of the page.
  They stayed frozen in French while the whole of the rest of the drawer was already translated.
- Booking drawer: its chrome — the « Réserver » button, the two steps, the instruction, the Back and
  Next buttons — now follows the language of the page. It stayed French around an English form. The
  drawer also finds the lodging of the English page again, and with it its title and its « from »
  price.
- Site: on L'Estiva's page, the starry-sky photo fills the whole width of the immersive band again
  instead of floating in the middle between two black panels.

## [3.1.1] - 2026-09-23

### Summary
- Site : une fois l'arrivée posée, cliquer une date plus tard allonge ou raccourcit le séjour ; le calendrier se bloquait à la première nuit prise.
- Le message « Séjour trop court » reste à l'écran au lieu de s'effacer tout seul, et « ✕ Effacer » repart d'un calendrier vierge.
- Tiroir de réservation du site : les dates choisies redeviennent visibles — elles s'affichaient sur fond transparent depuis la refonte de septembre.
- Un séjour refusé par le moteur n'ouvre plus l'écran du récapitulatif.
- Mettre à jour le plugin WordPress en 1.11.0 depuis Extensions → Mises à jour, sinon le site garde l'ancien calendrier.

### Fixed
- **Booking funnel — changing your dates without rebuilding the stay** (spec `wp-booking-widget-redesign.md` rules 24-28, plugin 1.11.0). Once the arrival is set, any later date moves the departure: the stay lengthens or shortens in one click instead of starting again from a blank arrival. Clicking the arrival starts a new range, a « ✕ Effacer » button empties both fields, and dates before the arrival or beyond a taken night stay clickable — the calendar used to die from the first booked night onwards.
- **« Séjour trop court » no longer clears the departure** (spec `wp-booking-widget-redesign.md` rule 26). The refused range stays on screen with « Cliquez une date plus tard pour allonger le séjour. »; the screen no longer rewrote itself 400 ms after the click.
- **The website's booking drawer shows the chosen dates again** (spec `site-booking-drawer.md` rules 12-13). The drawer lifts the engine's blocks out of the container that declared their colours: since September's redesign, arrival and departure were painted on a transparent background, which is to say invisible. The drawer now owns those variables, and gives the refusal back its red and the date fields back their width — all three confiscated by the stylesheet of the `gf-booking.php` mu-plugin still loaded on the site.
- **The drawer's « Suivant » follows the engine's refusal** (spec `site-booking-drawer.md` rule 11) rather than the mere presence of two dates: a stay the engine refuses no longer opens the summary screen.

## [3.1.0] - 2026-09-23

### Summary
- Le tunnel de réservation du site ne bloque plus : « Suivant » est en bas de l'écran 1 et dit pourquoi il est grisé.
- Un séjour trop court affiche enfin sa raison — le message existait, le calendrier l'effaçait aussitôt.
- La 1re heure de bain nordique s'affiche comme offerte, sur la ligne et au récapitulatif ; elle l'était déjà au prix.
- Petits déjeuners et repas se saisissent en portions facturées (1 = 1 petit déjeuner), avec leur maximum par séjour.
- Mettre à jour le plugin WordPress en 1.10.0 depuis Extensions → Mises à jour, sinon le site garde l'ancien affichage.
- Onglets unifiés dans toute l'application, et le titre de page revient sur mobile.

### Added
- **An hourly resource announces what the stay gets for free** (spec `wp-booking-widget-redesign.md` rules 21-23). « 1 h offerte par séjour » now sits on the nordic bath's row, and the summary reads « Bain nordique ×2 · 1 h offerte », then « Offert » rather than « 0,00 € » for a line that costs nothing. The engine already billed that hour at zero — nothing said so, so the visitor read « 30,00 € · par heure » and believed every hour was charged. Both sentences are written by the server (`freeLabel` on the public catalogue, `billedQuantity` + `offeredNote` on the quote line), so raising the allowance on the property changes the website copy with no plugin release. +9 server tests.

### Changed
- **One tab pattern across the whole application** (spec `ds-tabs.md`, 2026-09-23). A single `PageTabs` component replaces the four renderings that coexisted: page tabs now live in the sticky bar (centred on wide screens, second line of the same block on mobile) and card tabs share one typography and rhythm. Sentence-case labels, 44 px touch targets, fir-green indicator. Touches the property page, Options & ressources, Vacances & fermetures, Clients, the email history, the finance overview, the CGV page and the archive dialog. +13 client tests, +2 E2E tests.
- **Breakfasts and meals are ordered in billed portions** (spec `site-meal-portions.md`). The number entered on the website is the number of portions charged (1 = one breakfast), no longer a session count multiplied by the party size. The labels come from GuestFlow (« Nombre de petits déjeuners », « 8,00 € · par petit déjeuner », « par couvert » for other meals). Every per-person planning-card option now carries its cap for the stay — guests × mornings for breakfast, guests × meals for the rest (2 a day, +1 when arrival is before noon, +1 when departure is after noon). The live quote lowers a quantity above the cap; a booking request above it is refused.
- **Solio website: the nordic bath is one hour offered with every stay, in both lodgings** — it read « offered from 3 nights at La Granja only, otherwise from 30 € an hour ». The facts file, the page `<head>` descriptions and `llms.txt` now say the same thing.
- **Solio website: L'Estiva's season reads « 1 April → 14 October »**, matching the `aventura-lodge-2026` recipe closure (15 October → 31 March). It said « May to September ».
- **E2E suite: the client port is configurable** (`E2E_CLIENT_PORT`, default 3000). The test server now refuses to start on a busy port (`--strictPort`) instead of running the suite against a neighbour's application.
- **WordPress plugin 1.9.0 then 1.10.0** — the « + » stops at the cap with a note under the row, quantities follow a shrinking stay or party, and 1.10.0 carries the booking-funnel fixes below.

### Fixed
- **The booking drawer's « Suivant » does one thing** (spec `site-booking-drawer.md`, new). It moves to the end of screen 1's content — reaching it means having passed the options — and it goes to the summary, nothing else. It also used to scroll to the options and only advance on a second press; when the engine rebuilt its rows after a party change, the scroll target moved and the button re-scrolled forever. The sticky bottom bar now belongs to the summary screen only.
- **A greyed « Suivant » says why**, right under itself: « Séjour trop court (minimum 2 nuits). », « Ces dates incluent une nuit indisponible. » or, failing that, « Choisissez vos dates d'arrivée et de départ dans le calendrier. » The reason is the engine's own, not a second one written beside it — the old `title` attribute never showed on a touch screen.
- **A refusal written under the calendar survives the re-render that follows it** (spec `wp-booking-widget-redesign.md` rules 19-20). `renderCal()` resolves availability asynchronously and then wrote its own « Sélectionnez votre date de départ », wiping « Séjour trop court (minimum 2 nuits) » one microtask later: the departure was cleared and nothing said why. Same fix for a range containing a blocked night; an error hint now scrolls itself into view.
- **Arrival and departure dates are written in figures** (« 28/09/2026 »). Two read-only fields side by side in a 560 px drawer clipped « 28 septembre 2026 » mid-word.
- **The « Linge de toilette » and « Ménage » switches no longer flicker** back to a bare stepper for two tenths of a second whenever the party changes. The drawer re-dresses the engine's rows inside the MutationObserver callback, so the rebuild and the re-dressing land in the same frame.
- The scheduling note on a resource is cut back to « À planifier avec l'hôte. », and screen 1 loses its instruction line.
- **The page title is back on mobile** (spec `ds-tabs.md`). On « Options & ressources » and « Vacances & fermetures » the tab strip sat above the action bar, which hides its title on a small screen: the page showed only tabs and an anonymous action button.
- **A planning-card option sold without its moments** — the breakfast or meal of a booking that came from the website — is no longer erased when the fiche opens or saves: it keeps the portions it was sold at and reads « à planifier » until the host places the slots. Only the option's own switch removes it now; emptying the moments grid no longer does. When the planning no longer matches what the guest was billed, the pricing summary says so (« planifié 2 · vendu 6 ») for as long as the two differ.
- **The pricing engine's replays** (tourist-tax tracking, per-instalment contribution capture, Neat insurance) now pass the stored moments through: every card line vanished from them, scheduled or not. On production data, 635 € of option lines missing from the replays and 9.74 € of over-declared tourist tax across 7 stays.

### Migration
- **Website devis saved before this change**: the quantity of unscheduled per-person planning-card option lines is aligned on the units already billed (`quantity = billedUnits`). Without it, re-printing the PDF or opening a payment link would have recomputed those devis downwards. Amounts unchanged, migration idempotent.

## [3.0.0] - 2026-09-22

### Summary
- Majeure : le site refuse toute réservation sans CGV acceptées — publier la v1 des CGV et passer le plugin WordPress en 1.8.0 le jour même de l'installation.
- Les CGV s'écrivent dans Paramètres → Conditions générales ; chaque réservation du site en garde la preuve, visible sur la fiche.
- Booking, Airbnb et Abritel peuvent se synchroniser en iCal direct, sans Lodgify ; les fermetures partent aussi dans les flux exportés.
- Réglages réorganisés : une page par sujet, une page Plateformes, la page logement en onglets, « Clients » dans le menu principal.
- Le bouton « Acompte » d'un logement vaut désormais partout : désactivé, le solde porte tout (un acompte déjà encaissé reste intact).
- L'anti-spam du site compte par visiteur et non plus pour tout le site ; renseigner « Proxys de confiance » dans le plugin.

### Added
- **Establishment closures in the public iCal feed** (spec `ical-export-closures.md`, 2026-09-20). A property's `.ics` export now carries the closures that apply to it — its own plus the global ones — so Booking, Airbnb, Gîtes de France and GreenGo stop selling a period declared closed instead of having the incoming booking silently dropped by the sync guard. Closures that are already over are left out; the event reads `Fermeture — <label>`, carries no guest data, and keeps the closure's stored dates (start inclusive, end exclusive). +13 server tests.
- **Booking, Airbnb and Abritel can leave Lodgify and sync by iCal directly with GuestFlow.** A native Booking feed is read even though Booking labels every taken night « CLOSED - Not available »: an event on free dates becomes a Booking reservation, an event that only mirrors nights GuestFlow already holds (another channel's stay, a closure, a stay cancelled less than 72 h ago) is ignored as an echo, and an event overlapping held nights is created with the conflict badge and an alert. A native feed takes over, without duplicating it, the stay the Lodgify relay had imported for the same channel on the same dates; the Lodgify source then skips it for good. The sync message counts « reprise(s) », « écho(s) ignoré(s) » and « en conflit » (`specs/platforms/lodgify-decommission.md`).
- **CGV written in GuestFlow, acceptance recorded on every website booking** (spec `terms-acceptance-record.md`, 2026-09-22). New page Paramètres → Conditions générales: Markdown FR + EN with variables (`{{raisonSociale}}`, `{{cautions}}`…), server-rendered preview, publication as an immutable numbered version (frozen HTML + SHA-256), stale-fact warning when a quoted value changes. Public booking requests must carry the current version: GuestFlow records the acceptance with its own clock, the version, the visitor's IP / browser and the plugin version, in the same transaction as the devis, and refuses a request without it (`422 TERMS_NOT_ACCEPTED`), on an outdated version (`409 TERMS_OUTDATED`) or while nothing is published (`503 TERMS_NOT_CONFIGURED`); an emergency switch lifts the enforcement. The fiche shows « CGV v3 acceptées le … » with the proof and the accepted text; the history logs it; the confirmation email links to `/cgv/?v=N` (`{{cgvUrl}}`). New public routes `GET /public/v1/terms[/:version]`. +45 server tests, +13 client tests.
- **WordPress plugin 1.8.0** — the booking block renders the CGV checkbox itself (never pre-ticked, refused on click, re-offered unticked when a newer version was published meanwhile), new shortcode `[guestflow_cgv]` (current version or `?v=N`), settings « Page des conditions générales » and « Proxys de confiance ». The site mu-plugin's own cosmetic checkbox is removed.

### Changed
- **Breaking for the WordPress site (X release)** — from this version GuestFlow refuses every public booking request that does not carry the CGV acceptance: the plugin must be updated to 1.8.0 and a first CGV version published the same day (rollout in `specs/reservations/terms-acceptance-record.md` §3.8).
- **A property's « Acompte » switch now governs the whole deposit** (spec `property-deposit-switch.md`, 2026-09-20). It only applied to the website: a fiche created in the admin still split deposit and balance. Now, when it is off, the property has no deposit anywhere — direct bookings, platforms and website — and the balance carries the full amount. A deposit **already collected** is never rewritten: its split and dates survive every recalculation, so the accounting export stays in step. +8 server tests.
- **Property page — the « Acompte & Solde » tile is split in two** (spec `property-deposit-switch.md`). « Acompte » opens on its switch and only reveals « % acompte » and « Acompte (jours après réservation) » when it is on; « Paiement & Caution » keeps « Solde (jours avant) », « Annulation (jours après échéance du solde) » and « Caution par défaut », always visible since they also apply to a stay paid in one go. +3 client tests.
- **Settings rationalization** (spec `settings-rationalization.md`, 2026-09-21). The « Paramètres » submenu is reordered by family, one short page per concern (Établissement with the devis, Plateformes, TVA & exercice, Emails & notifications, Intégrations, Utilisateurs, Système), each with its own Save; the 13-card « Générale » page is gone. « Clients » becomes a top-level entry and « Mon compte » sits above « Se déconnecter ». A new « Plateformes » page holds every per-platform setting (colour, commission, acompte, tourist tax, payout); the property page and the pricing card show them read-only. The property page is split into six tabs kept in the URL, with a dot on unsaved or refused tabs, server-side validation (beds vs capacity, deposit %, tax %), and a Documents tab whose add form sits behind « Ajouter un document ». The sending address, SMTP login, sender name and notification recipient are derived from the contact email unless overridden. The J-7 hook per property moves to the J-7 template dialog; the commission / cancellation-indemnity VAT moves to Plan comptable; « Tarifs facturables » becomes a tab of Options & ressources.
- **Past reservations are unlocked per fiche**: an admin clicks « Déverrouiller cette fiche » in the lock banner; the unlock lasts until the page is left. The global switch is gone.
- **Guest emails are sent automatically per template only**: the « Envoyer les emails clients sans ma validation » switch is removed; a template in « Automatique » leaves on its own, one in « Manuel » waits for validation.

### Fixed
- **Booking anti-spam limit applied to the whole site** — every public call reached GuestFlow from the WordPress host's single address, so `bookingRequestLimiter` (5 / hour) capped the entire site. The plugin now relays the visitor (`X-GuestFlow-Visitor-IP`, honoured only after the API-key check) and the three public limiters count per visitor; an unauthenticated call is refused before being counted (spec `terms-acceptance-record.md` §3.6).
- **Settings bugs** (spec `settings-rationalization.md`): the English devis footer now loads back into its field; the « Linge » and « Tarifs facturables » back arrows no longer land on a 404; the « Paiements » page gains Cancel; the Plateformes tax-collection mode is read from the platform, not shown as « Plateforme → commune » for all; Neat no longer echoes a dead store id; the dead favicon effect is removed.

### Removed
- **Settings with no effect** (spec `settings-rationalization.md`): the six « Délais & relances » payment timings (and `PUT /api/payments/settings` timings), the SMTP port (derived from the security mode), the school-holiday sync interval / horizon (fixed at 60 days / 24 months, `GET|PUT /api/school-holidays/sync-settings` removed), the early-arrival / late-departure rows of the options catalogue (edited on the property), and the unused `payment_methods` table.

### Migration
- Three new tables, created empty at startup, no existing data touched: `ical_export_ranges` (what each property's iCal feed last published), `ical_export_tombstones` (ranges that left the feed, kept 7 days) and `ical_superseded_events` (Lodgify-relayed UIDs taken over by a native feed).
- **`properties.publicDepositEnabled` → `properties.depositEnabled`** (spec `property-deposit-switch.md`, 2026-09-20). Idempotent `ALTER TABLE … RENAME COLUMN` in `database.js`, mirrored in `schema.sql`; every stored value is preserved. The field is renamed in `/api/properties` (client and server ship in the same archive); `/public/v1` is untouched.
- **Behaviour change: the default becomes « no deposit ».** The column was already 0 everywhere, but it only governed the website; it now governs the whole deposit. Consequence: a reservation carrying an **uncollected** deposit on a property with the switch off will see that deposit move into the balance at the next recalculation of its fiche (an edit, for instance). No migration rewrites amounts already quoted to a guest.
- **Settings rationalization** (spec `settings-rationalization.md`). On startup: drops the dead `app_settings` columns (payment timings, `paymentLastMinuteDays`, `paymentFullPaymentDueDaysBefore`, the Google service-account pair, `neatStoreId`, `smtpPort`, `allowEditPastReservations`, `emailAutoSendEnabled`) and the `payment_methods` table. SMTP identity columns equal to their derived value are emptied — no effective value changes. When the auto-send switch was off (the production state), every email template is set to « Manuel » before the switch column goes, so no email starts leaving on its own; each one-shot step is recorded in `migrations`.
- **CGV tables** — new `terms_draft`, `terms_versions` (insert-only), `terms_acceptances` (deleted with their reservation); `app_settings.requireTermsAcceptance` (default **1**) and `lastSeenPluginVersion`. One-shot `terms_cgv_url_confirmation_v1` inserts `{{#if hasCgvUrl}}…{{cgvUrl}}…{{/if}}` into the stored `reservation_confirmation` template (FR + EN), before « Une question… » / « Any question… » (end of body when the operator removed it), skipped when `{{cgvUrl}}` is already there. No existing row is altered otherwise; past website requests read « aucune acceptation enregistrée ».

## [2.17.0] - 2026-09-20

### Summary
- Six mails clients (confirmation, J-7, J-2, J+1, 15 novembre, 6 janvier) : rien ne part tant que tu n'as pas activé l'envoi automatique.
- La mise à jour réécrit les modèles confirmation, J-7 et J-2 : les retouches faites dans l'application sur ces trois-là sont perdues.
- Un registre d'envoi garantit un seul envoi par séjour et par mail ; « Renvoyer » demande désormais une confirmation explicite.
- Emails › Historique › Simulation montre ce qui partirait, à qui et quand, sans rien envoyer ni écrire.
- Nouveaux réglages : avis Google, Instagram, saison piscine ; accroche et équipements par logement ; « Objets oubliés » sur la fiche.
- Corrigé : une réservation iCal dans un logement où le ménage est inclus n'annonce plus le ménage à la charge du voyageur.

### Added
- **Guest email sequence** (spec `guest-email-sequence.md`, 2026-09-18). Six emails, written with Adrien: confirmation (direct bookings), J-7, J-2, J+1 thank-you with one review request (the platform used, then Google), 15 November gift vouchers and 6 January greetings, each with a dated gift. Their content follows what each property includes and what the guest booked: an included or booked option is never proposed again, prices are unit prices, options are offered in the J-7 only. Nothing leaves before automatic sending is turned on, and then only for stays still to come — never retroactively. +75 server tests, +11 client tests.
- **Send ledger** — one send per (email, reservation) or (email, client, season), claimed before SMTP opens and never purged: the daily pass, the payment confirmation, « Envoyer », « Ignorer » and « Marquer envoyé » all go through it. A deliberate resend asks for confirmation.
- **Simulation** — Emails › Historique › Simulation, and `scripts/simulate-guest-email-sequence.mjs` (read-only, for a copy of production): what would leave, to whom, when, or why not.
- **Unsubscribe** from the season emails through a public page (`/preferences/emails`); a client switch « Ne pas envoyer les mails après séjour »; « Objets oubliés » on the reservation, quoted by the J+1; property facts for the emails (hook, parking distance, wifi, family coffee maker); Google review link, Instagram link and pool season in Réglages.

### Changed
- **Confirmation, J-7 and J-2 rewritten** as mails 1-3 of the guest sequence (spec `guest-email-sequence.md`); the three templates are overwritten once by the upgrade. Property names keep the casing typed by the operator, and « à » joins the name articles (« à La Granja »).

### Fixed
- **A platform booking at a property that includes cleaning** (iCal import, no option line) was told « le ménage n'a pas été réservé, il reste à votre charge ». The guest emails now read the property's included options (spec `guest-email-sequence.md` rule 20).

### Migration
- **Guest email sequence** (spec `guest-email-sequence.md` §5): new table `guest_email_sends` (never purged); new columns `clients.postStayEmailsDisabled`, `clients.marketingUnsubscribedAt`, `clients.emailPreferencesToken`, `reservations.lostItems`, `properties.emailHook`, `emailHookEn`, `parkingDistanceMeters`, `hasWifi`, `hasFilterCoffeeMaker`, `app_settings.guestSequenceStartDate`, `googleReviewUrl`, `instagramUrl`, `poolSeasonStart`, `poolSeasonEnd`. One-shot `guest_email_sequence_v1`: overwrites the confirmation / J-7 / J-2 templates (in-app edits of those three are lost), copies the sequence emails already sent into the ledger, and starts the sequence on the upgrade day if automatic sending is already on.

## [2.16.0] - 2026-09-16

### Summary
- Réglages : un seul « Enregistrer » par page — la barre du haut devient le seul bouton qui écrit, et « Annuler » revient en arrière.
- Le webhook Qonto s'enregistre tout seul : le champ « Secret du webhook » et son bouton disparaissent, plus rien à copier depuis Qonto.
- Réglages → Paiements : une seule carte « Connexion bancaire », avec « Connexion » et « Test », inactives tant que la page n'est pas enregistrée.
- Le port SMTP ne se saisit plus : il est déduit du mode de sécurité (587 en STARTTLS, 465 en TLS) à chaque enregistrement de la carte e-mail.
- Les paiements sont réconciliés 3 fois par jour au lieu de 96 : le webhook confirme en temps réel, la page voyageur réconcilie à la demande.
- Au premier passage après la mise à jour, un lien de paiement dont la date d'expiration est passée bascule en « expiré » ; aucune réservation ne bouge.

### Changed
- **Payment polling — fair use of the Qonto API** (spec `payment-polling-fair-use.md`, 2026-09-15). The 15-minute poll no longer spends two Qonto calls on every open payment link forever: a link past a real expiry date is closed locally without any call (Qonto's `0001-01-01T00:00:00Z` "no expiry" value is never read as expired), open links are checked every pass for 24 h, then hourly up to 7 days, then daily, and the link-status call is skipped when the expiry is known. Every Qonto request now retries `429`/`5xx` with exponential back-off (3 requests at most, `Retry-After` honoured, 60 s cap), a rate limit that survives stops the pass until the next tick, and payment-link creation carries an `X-Qonto-Idempotency-Key`. A payment confirmed on a link closed locally is still processed once (webhook included). The « Vérifier le paiement » button and the guest `/status` check bypass the cadence. Thresholds are configurable through `PAYMENT_POLL_*` and `QONTO_RETRY_*` environment variables. +18 server tests.
- **Réglages — one Save per page** (spec `settings-one-save-and-automatic-webhook.md`, 2026-09-16). The « Assurance annulation (Neat) » card loses its three « Enregistrer » buttons and Réglages → Paiements loses its own: the action bar at the top of each page is now the only control that writes, it lights up for a change made inside any card, it saves only the blocks that changed, and the unsaved-changes guard covers the cards too. « Annuler » reverts them as well.
- **Réglages → Paiements — one « Connexion bancaire » card** (same spec). « Application Qonto » and « Connexion bancaire (Qonto) » become a single card: the redirect URI to declare at Qonto comes first, then the credentials, then the date of the last verification, then two actions — « Connexion » (was « Reconnecter Qonto ») and « Test » (was « Tester la connexion »), both unavailable while the page holds unsaved changes, with a tooltip saying to save first. The called Qonto hosts, the mode, the credentials line and the provider line are gone: the diagnosis already names whichever of them is the problem.
- **The SMTP port is no longer entered** (same spec, rule 5). It was the security mode said twice: the server derives it — 587 for STARTTLS, 465 for implicit TLS — and writes it on every save of the email settings. An installation on a non-standard port keeps it until that card is saved again.
- **Payment polling — three passes a day instead of ninety-six** (spec `payment-polling-fair-use.md` rule 11, 2026-09-16). The reconciliation cron ticks every 8 hours rather than every 15 minutes: the webhook confirms payments in real time and the guest's success page reconciles on demand, so the cron only has to catch a webhook that never arrived. Configurable through `PAYMENT_POLL_TICK_MINUTES`.
- **A successful Qonto authorisation is verified before the page comes back** (same spec, rule 14). GuestFlow runs a real connection test server-side and records its outcome, so Réglages → Paiements opens on the current state instead of the failure that preceded the repair — the « échec de connexion » seen during the 2026-09-15 production switch, which « Tester la connexion » cleared without changing a single setting.

### Removed
- **The Qonto webhook no longer has to be registered by hand** (spec `settings-one-save-and-automatic-webhook.md`, rules 6-11). The « Secret du webhook » field and the « Enregistrer le webhook » button are gone, along with `POST /api/payments/qonto/webhook/register`. GuestFlow now makes sure by itself that Qonto is subscribed to payment-link events at the address it answers on: after each successful authorisation and at the start of each reconciliation pass, costing no Qonto call while the recorded subscription still matches. It **adopts** a subscription Qonto already holds at that address — never creating a second one, never touching the secret it already signs with — and only creates one, with a secret it generates, when there is none. A secret typed into a form is a secret on a screen, which is exactly how the 2026-09-15 production switch had to pause.

### Migration
- **`payment_links.lastPolledAt`** (spec `payment-polling-fair-use.md`): additive `TEXT` column, added on startup when absent, `NULL` for existing rows (every open link is checked once on the first pass after the upgrade). No record is modified by the migration; on that first pass, open links already past a real expiry date flip from `open` to `expired`. Reservations, payment flags and amounts are untouched.
- **`app_settings` gains `qontoWebhookSubscriptionId` and `qontoWebhookCallbackUrl`** (spec `settings-one-save-and-automatic-webhook.md` §5, 2026-09-16). Two additive columns, neither a secret: the id of the payment-link webhook subscription GuestFlow created or adopted, and the address it points at. Empty for existing rows, which means "nothing recorded" — so the first check after the update asks Qonto once, finds the subscription already in place, adopts it and records its id; every check after that is free. No existing value is rewritten: the stored webhook secret is left exactly as it is, which is what keeps a production subscription working.

## [2.15.0] - 2026-09-11

### Summary
- Les liens de paiement Qonto portent la référence de la réservation et le nom du client : chaque paiement est identifiable dans Qonto.
- Sur une plateforme qui reverse elle-même la taxe de séjour, une case « Taxe de séjour retenue » accueille le montant total payé par le client.
- La commission, le chiffre d'affaires et la base TVA portent alors sur le séjour seul ; laissée vide, la case ne change rien.
- Une taxe de séjour prise en charge par la plateforme s'affiche barrée dans le résumé : ni encaissée, ni comptabilisée.

### Changed
- Qonto payment links now carry the **booking reference and guest name** in the item title
  (`Séjour <property> — <ref> — <name>`) and the stay dates in the item description, so each payment
  is identifiable in the Qonto dashboard. Amounts and VAT are unchanged
  (`specs/payments/qonto-payment-link-reference.md`).

### Fixed
- **Tourist tax withheld by the platform.** On a platform that collects the tourist tax and remits it
  to the commune itself (Gîtes de France, Airbnb, Greengo), the « Paiement plateforme » block gains a
  « Taxe de séjour retenue » box. Filled in, it lets the operator type the total the guest paid — the
  number on the statement — and the tax is taken out of it: the computed commission, the revenue and
  the VAT base then cover the stay alone. On a new booking the box arrives pre-filled from the
  engine's own calculation; « Reprendre le calcul » fills it on an existing one. Left empty it
  changes nothing: the amount typed is still read as tax-excluded, exactly as today, so no
  already-recorded booking moves (`specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md`).
- **Tourist tax borne by the platform: struck through in the summary.** It now displays struck
  through, as the specification had said since June — it enters neither what is collected nor the
  accounts.

### Migration
- `reservations.platformTouristTaxAmount` (REAL, nullable) is added on startup. Existing rows stay
  NULL, which means « the platform gross was typed tax-excluded » — the convention in force until
  now — so no recorded booking changes amount. No backfill, nothing to do on update.

## [2.14.0] - 2026-09-09

### Summary
- Le check-in ne réclame plus le séjour d'une résa plateforme (Booking, Airbnb…) : ce solde est versé par la plateforme après le séjour.
- Le sas continue d'encaisser les compléments impayés du voyageur, quel que soit le canal ; les résas directes gardent l'étape « Séjour à régler ».
- Un séjour plateforme encaissé par erreur lors d'un ancien check-in reste visible dans le sas pour pouvoir être annulé.

### Changed
- **The arrival SAS no longer claims a platform booking's stay** — the « Séjour à régler » step (and its recap block) now exists for direct-channel bookings only. A Booking/Airbnb solde is the platform's payout, wired after the stay: the SAS claims the guest's unpaid complements and nothing else. A platform stay mistakenly collected by an earlier SAS run still shows, so it can be undone (specs/sas/collect-stay-payment-at-check-in.md rule 6, revised).

## [2.13.2] - 2026-09-07

### Summary
- Confidentialité renforcée : un compte Accueil ne reçoit plus les montants du séjour ni les coordonnées du client en ouvrant un check-in / check-out.
- Rien ne change à l'écran : ces données transitaient sans être affichées ; elles ne quittent plus le serveur.

### Fixed
- **Reception SAS payload no longer carries stay finance or client PII** — `GET /reservations/:id/sas` now serves a reception-only account the same whitelisted reservation view as the fiche (door money + operational fields only). The raw payload transported (without displaying) revenue, deposit/balance, commission and the guest's email/phone since the role shipped (specs/sas/reception-role-checkin-only.md §3.6 rule 12).

## [2.13.1] - 2026-09-07

### Summary
- Une erreur Qonto affiche désormais le code et le détail donnés par Qonto, au lieu d'un « HTTP 400 » qui n'aide personne.
- Un lien de paiement refusé faute de provider connecté renvoie au formulaire qui le répare, au lieu de conseiller le support.

### Fixed
- **A Qonto error finally says what it is** (spec `qonto-settings-in-app.md`, rule 17; found by the first production run of v2.13.0). Qonto answers with two different envelopes depending on the endpoint — `{error, error_description}` on OAuth, `{errors: [{code, detail}]}` on the Business API — and GuestFlow only read the first. Réglages → Paiements showed « Qonto a renvoyé une erreur — HTTP 400 » while the response body already named the cause. Both envelopes are now read, and Qonto's own code and detail reach the page. In particular, a payment link refused because the link provider is not connected is named as such and points at the form that repairs it, instead of advising the operator to contact support for something they can fix on the spot in a minute.

## [2.13.0] - 2026-09-07

### Summary
- Qonto se configure et se répare depuis Réglages → Paiements : identifiants, test de connexion, et un bandeau qui ne ment plus.
- L'assurance annulation se souscrit automatiquement chez Neat quand l'acompte d'une réservation directe assurée est encaissé.
- Taxe de séjour : le calcul suit désormais celui de l'office du tourisme, et chaque ligne affiche le montant HT qui l'a produite.
- La taxe se fige quand le client la paie, et non plus quand le séjour est passé : un séjour ancien jamais encaissé redevient corrigeable.
- Les règles des specs sont mesurées : une règle ajoutée sans test fait désormais échouer la PR.

### Added
- **Qonto is configured and repaired from the interface** (spec `qonto-settings-in-app.md`). The application credentials — environment, client id, client secret, sandbox staging token, webhook secret, public site origin — are entered in Réglages → Paiements, stored encrypted, and take effect on the next call: no file to edit, no restart. A field left empty keeps reading its environment variable, so an installation set up through `.env.local` is untouched until someone opens the form. The client id is deliberately readable — it is a public identifier, and comparing it with the one the Qonto portal shows is the first step of every diagnosis.
- **« Tester la connexion » says what is broken, and what repairs it.** The button makes a real authenticated call to Qonto and classifies the outcome in French: credentials rejected, authorisation to renew, link provider not enabled, Qonto unreachable — each with the one action that fixes it. A rejected secret (`invalid_client`) and a lapsed authorisation (`invalid_grant`) both arrive as an HTTP 401; one is a field to retype and the other a button to press, and they are no longer confused.
- **The Qonto badge tells the truth, and failures surface.** « Connecté » is now claimed only after a real call has succeeded, never on the mere presence of a stored token. Every failed Qonto call — public booking tunnel, scheduled poll, webhook, hand-made link — records its code, its message and its origin, and shows up in Réglages → Paiements. Between 2026-08-19 and 2026-09-06 the payment tunnel was dead while the page read « Connecté ✓ »; that failure mode is now impossible.
- **Automatic Neat subscription for the cancellation insurance** (spec `neat-cancellation-insurance-subscription.md`). When the deposit of an insured direct reservation is collected, GuestFlow subscribes the policy through Neat's API (unique external id — never a duplicate), with automatic retries and a push notification on failure. A new « Assurance annulation (Neat) » settings card holds the encrypted credentials, the test/production environment, the channel/contract/payment-mode choices and the contract field mapping; the reservation's insurance card gains a Neat status badge with « Réessayer » and « Résilier ». The guest price becomes « Neat premium + margin %, rounded up to the euro » when a margin is configured (falling back to the last known price, then to the manual Options tariff). Cancelling a policy stays a deliberate manual gesture.
- **A spec rule without a test is now visible — and soon impossible** (spec `spec-rule-coverage.md`). `node scripts/check-spec-coverage.mjs` finally answers « which rules have no test? » by reading the convention already in place in the comments (584 « rule N » citations), imposing nothing new. A CI job turns the measurement into a barrier: on a pull request, a rule **added** to a spec must be cited by a test or the check fails. No inherited debt is demanded — only the diff is examined. Measured starting point: 2 501 rules, 474 covered (19 %).
- **The accounting core now knows which of its rules are proven** (phase 3 of `spec-rule-coverage.md`). Five payment and accounting specs go from **8 covered rules out of 125 to 88**: each test now names the rule it proves, and the rules that have none are visible instead of invisible. Three rules deciding what a **réception** account may see and write about a stay's money had no test at all; they have one now. Repository-wide coverage: 19 % → 23 %.
- **Arrival payment now knows which of its rules are proven.** Five stay-and-collection specs go from **18 covered rules out of 111 to 80**. Four rules genuinely had no test and now do: the trace left in the history when a single payment is collected, the refusal opposed to a **réception** account trying to collect it, the contribution snapshot taken on each flipped instalment (and the fact that a failed capture does not cost the collection), and the stay notes left out of the group. Repository-wide coverage: 23 % → 25 %.
- **The money core now knows which of its rules are proven.** Five specs — refunds, adjustable complements, schedule and cancellation, accounting export, platform transfer delay — go from **95 covered rules out of 195 to 193** (6 of them declared « sans test » with their reason). Eight rules genuinely had no test and now do: the refusal opposed to a **réception** account on the deadlines card, the refusal to dun a **platform** guest (the most embarrassing email the app could send), the server-side validation of adjusted complement amounts, the recap shown before cancelling a stay, the read-only state of a cancelled stay, the contract of the five money email templates, the exclusion of cancelled stays from the financial tracking, and a late refund's attachment to the stay's month. Three specs were corrected along the way — an email token announced but never built, and five rules describing templates replaced since. Repository-wide coverage: 25 % → 29 %.

### Fixed
- **Tourist tax: the calculation now follows the tourist office's.** The base starts again from the gross paid to the platform, less the invoiced options, the cleaning and linen included in the tariff, and the extra-guest supplement; infants no longer count among the occupants who divide the night. The amount charged to the guest is now the one that will actually be remitted.
- **A tax line justifies itself.** The reservation and the « Suivi taxe de séjour » page show the « Montant du séjour HT » that produced the displayed amount — copyable as-is into the commune's form. Until now the amount was frozen while the base kept being recomputed: a line could announce 24,73 €/occupant/night next to 21,00 €.
- **The tax freezes when the guest pays it**, or when the line is ticked « Déclarée » — no longer when the stay is over. A finished stay that was never collected can therefore finally be corrected.

## [2.12.1] - 2026-09-01

### Summary
- La Comptabilité affiche un paiement encaissé en une fois sur UNE ligne, dépliable, au lieu de deux versements.
- L'historique d'une fiche porte une seule ligne pour ce paiement, au lieu d'une par échéance.
- Une réduction accordée ne survit plus au paiement qu'elle corrigeait quand le check-in est rejoué.

### Fixed
- **The « Encaissements du mois » table folds a single payment into one row** (spec `single-payment-at-check-in.md`, rule 13; reported from production on 2026-09-01). The journal cards already folded the entries of one collection, but the table underneath still listed one row per bucket — the operator read two payments where the bank statement carries one. The table now shows one row per collection, at the total actually collected, unfolding on the per-bucket detail. Clicking the row still opens the reservation. The rule had been written in v2.9.0 and only half built.
- **A reservation's history no longer tells three stories for one payment** (spec `single-payment-at-check-in.md`, rule 10; never implemented since v2.9.0). A check-in collected in ONE gesture wrote « Acompte encaissé », « Solde encaissé » and « Complément encaissé » separately; it now carries a single « Encaissé à l'arrivée — paiement unique » line with the amount, the means, the date and the buckets covered. The rest of the check-in — caution, breakfast, prestations sold — keeps its own lines.
- **A réduction no longer outlives the payment it corrected** (spec `arrival-payment-detail-and-adjustment.md`, rule 23). Re-running the arrival SAS and answering « Plus tard » dropped the single payment but left the réduction (or the pourboire) in the row, where it kept lowering `comptaCollected` and the total du séjour on behalf of a collection that no longer existed.

## [2.12.0] - 2026-08-31

### Summary
- Encaisser un séjour en une fois puis enregistrer la fiche n'efface plus le paiement : il tenait rarement plus d'un clic.
- Le SAS départ ne réclame plus, ni n'efface, un complément de fin de séjour déjà réglé à l'arrivée.
- « Marquer acompte / solde payé » s'enregistre immédiatement, sans attendre le bouton Enregistrer.
- Si un paiement unique se défait, l'historique de la fiche dit désormais ce qui a disparu et pourquoi.

### Added
- **A dissolved single payment is finally traceable** (spec `single-payment-at-check-in.md`, rule 8bis). The payment group dies as soon as one of the buckets it covers stops being settled — but it did so without a word in the reservation's history, so a collection could vanish leaving no trace at all. That silence is what made the two bugs below impossible to diagnose from the app. The history now carries « Paiement unique à l'arrivée : 184,95 € le 30/08 (solde, complément de fin de séjour) → dissous — « solde » n'est plus encaissé »: what disappeared, and which bucket caused it.

### Changed
- **« Marquer acompte / solde payé » writes immediately** (spec `single-payment-from-the-fiche.md`, rule 11bis). Those two buttons only moved form state and waited for the page's Save; they now go through the same path as the complement, like every other money movement on the fiche. That is what lets the save ignore the payment flags — and therefore stop being able to erase one by accident. The caution keeps its own behaviour.

### Fixed
- **Saving a reservation no longer erases the single arrival payment** (spec `single-payment-from-the-fiche.md`, rule 11bis; found in production on 2026-08-31). After « Encaisser en une fois », clicking Save dissolved the collection: the form had been loaded BEFORE the money was recorded, so it sent « solde payé = non » back, the server read that as an un-payment and dropped the group — hence two entries in the Comptabilité instead of one card, and an end-of-stay complement due again. The three payment flags are no longer read from the browser: they belong to the buttons that collect, and the stored state wins.
- **The departure SAS no longer erases a complement collected at the door** (spec `recall-unpaid-arrival-complement-at-checkout.md`, rule 9bis; found in production on 2026-08-31). When the guest had settled everything on arrival, the departure recap did not know: it asked for the 50 € of the end-of-stay complement all over again, and « Valider et terminer » — with no settlement mode, since the money was already in — cleared the collection. The recap now says « Déjà encaissé le JJ/MM — rien à percevoir », pre-selects the mode actually used, and the commit can only undo a collection that this SAS made itself.

### Migration
- One column on `reservations`: `endOfStayComplementPaidAtDeparture` (spec `recall-unpaid-arrival-complement-at-checkout.md`, rule 9bis), `0` on every existing row. It records whether the departure SAS is what collected the end-of-stay complement — only then may it un-collect it. Mirror of `complementPaidAtArrival`. No backfill: an older reservation behaves as if the complement had been collected elsewhere, which is the cautious side.

## [2.11.0] - 2026-08-31

### Summary
- Le paiement unique encaissé à l'arrivée est désormais détaillé sur la fiche : hébergement, options, prestations, taxe de séjour, puis le total.
- Un champ « Total encaissé » permet d'enregistrer ce que le client a réellement remis.
- Moins que prévu : une réduction est imputée sur l'hébergement, sans jamais rogner la taxe de séjour. Plus que prévu : un pourboire.
- La comptabilité porte ces deux gestes en écritures propres, rangées dans la carte du paiement qu'elles corrigent.
- L'export du comptable gagne donc deux types d'écritures : prévenez-le avant le premier export qui en portera une.

### Added
- **The single arrival payment, itemised and adjustable** (spec `arrival-payment-detail-and-adjustment.md`). On the reservation fiche, the « Encaissé à l'arrivée » block no longer names buckets (« solde · complément ») but what the guest actually paid for: the nights, the pre-arrival options, the complement's own lines — the same wording as the check-in recap — the tourist tax on a single line, then the total. An offered line stays visible at 0 € with its original amount struck through. A « Total encaissé » field records what was really handed over: below the computed total it books a **réduction accordée** charged to the accommodation, above it a **pourboire**. The reduction can never exceed the accommodation, and the server clamps it to that floor — the tourist tax is owed to the commune whatever was granted at the door.

### Changed
- **Accounting — the rebate and the tip each get their own entry** (spec `arrival-payment-detail-and-adjustment.md`). A reduction granted at the door is debited to `70900000` (rabais, remises et ristournes accordés) with its VAT, the accommodation keeping its gross credit: the journal shows the price AND the gesture. A tip is credited to `75880000` (produit divers), with no VAT — a freely given tip is not the consideration of a service. Both are filed inside the « Paiement unique » card of the collection they adjust, and a caisse-interne group emits neither. **The accountant's export therefore gains two entry kinds: tell them before the first export that carries one.**

### Migration
- Two nullable columns on `reservations`: `arrivalPaymentReduction` and `arrivalPaymentTip` (spec `arrival-payment-detail-and-adjustment.md`). `NULL` on every existing row means « nothing adjusted », so no earlier reservation changes its display or its journal entry. No backfill. Both are cleared together with the payment group they adjust, so an undone payment can never leave a reduction behind.

## [2.10.1] - 2026-08-31

### Summary
- « Encaisser en une fois » apparaît maintenant quand le seul autre montant dû est le complément de fin de séjour.
- C'est le cas d'une réservation plateforme sans acompte et sans prestation vendue au check-in.
- Ce complément entre dans le paiement unique : même date, même moyen, même mois comptable.
- « Annuler ce paiement » le libère avec les autres postes.
- Les notes en séjour restent à part : chacune est un encaissement distinct, à sa propre date.

### Fixed
- **« Encaisser en une fois » was missing exactly where it was needed most** (spec
  `single-payment-from-the-fiche.md` rule 2bis, reported from production on 2026-08-31). The control
  needs two amounts left to collect, and the **end-of-stay** complement was not counted among them. On
  a platform booking — acompte disabled, nothing sold at check-in — that leaves only the balance: one
  amount, so no control at all. Which was precisely the reservation whose guest had paid everything on
  arrival, the end-of-stay complement included. That complement now joins the single payment: it is
  collected at the same date, books into the accounting month of that date, and the undo releases it
  with the rest. The mid-stay notes stay apart — each is its own collection, at its own date.

## [2.10.0] - 2026-08-31

### Summary
- Un client qui a tout payé à l'arrivée s'enregistre depuis sa fiche, sans rouvrir le check-in.
- Le bloc « Encaisser en une fois » apparaît dès que le séjour ET le complément restent à percevoir.
- La date d'encaissement est la vôtre : un paiement reçu avant-hier part dans la comptabilité d'avant-hier.
- Un bouton CB / Chèque, un bouton Caisse interne, et « Annuler ce paiement » pour revenir en arrière.
- Rien de ce que le check-in avait enregistré n'est touché : prestations, petit déjeuner, cartes du planning.
- Une date dans le futur, ou antérieure à la réservation, est refusée en disant pourquoi.

### Added
- **Collect the stay and the complement in one go, from the fiche** (spec
  `single-payment-from-the-fiche.md`, 2026-08-31). Version 2.9.0 knows how to record a single payment,
  but only inside the arrival SAS, at the moment of the check-in. When the guest paid at the door and
  nothing was entered at the time, the only route was to **re-open the whole wizard** — eleven pages,
  questions whose wrong answer *removes* a sale, and the loss of the planning cards' « préparé »
  ticks. The fiche now carries the gesture: as soon as the stay **and** the complement are both still
  to be collected, an « Encaisser en une fois » block announces the total and what it covers, with
  **the collection date left to the operator** — a guest who paid the day before yesterday is recorded
  then, and the entry books into that month's accounting. One **CB / Chèque** button, one **Caisse
  interne** button, and « Annuler ce paiement » to undo. Nothing else is touched: no SAS page runs, so
  the prestations sold, the breakfast composition and the planning cards stay exactly as they were. A
  date in the future, or before the reservation existed, is refused with its reason. +20 server tests,
  +7 client tests.

## [2.9.0] - 2026-08-31

### Summary
- Un client qui règle tout à l'arrivée n'est plus enregistré deux fois : un seul encaissement, un seul geste.
- Le récapitulatif du check-in demande « Total à percevoir à l'arrivée », puis CB / Chèque, liquide ou plus tard.
- Le repas ou la planche vendus PENDANT le check-in sont comptés dans ce total, c'est le cas visé.
- La fiche affiche « Encaissé à l'arrivée : paiement unique de … », et la compta regroupe les écritures.
- « Régler séparément » reste à un tap pour encaisser le séjour et reporter le complément au départ.
- Comptes et TVA sont inchangés : hébergement et prestations gardent chacun leur ventilation.

### Added
- **One payment when the guest settles everything on arrival** (spec `single-payment-at-check-in.md`,
  2026-08-30). Since 2.8.0 the arrival SAS can collect two things — the stay and the arrival
  complement — and settled them separately: two button rows in the recap, two « payé » on the fiche,
  **two accounting entries** for a single line on the bank statement. At the door that is not what
  happens: a last-minute guest who takes a meal during the check-in hands over **one card, once**.
  When both sides are collectible the recap now asks once — « Total à percevoir à l'arrivée », then
  **CB / Chèque**, **Payé en liquide** or **Plus tard** — and what the check-in itself just sold is
  part of that total, which is the case the feature exists for. The fiche shows « Encaissé à
  l'arrivée : paiement unique de 802,00 € » above the buckets, and the Comptabilité folds the entries
  under one « Encaissé le … » card. The accounting ventilation is untouched: accommodation and
  prestations keep their own revenue accounts and VAT rates, because the collection is what is
  grouped, never the ventilation. « Régler séparément » stays one tap away, for a stay collected at
  the door and a complement deferred to the check-out. +24 server tests, +11 client tests.

### Migration
- **`reservations`** gains two columns: `arrivalPaymentGroup` (TEXT, NULL), which records the single
  arrival payment — its date, its means, the amount handed over and the buckets it covered — and
  `complementPaidAtArrival` (0 by default), the marker saying the SAS settled the complement itself,
  mirroring the two that already exist for the acompte and the solde. No existing data is changed: a
  reservation without a group reads exactly as before. The group is dissolved as soon as any bucket it
  names stops being settled, including from the fiche — so the fiche never announces a payment that
  is no longer true.

## [2.8.0] - 2026-08-30

### Summary
- Le SAS d'arrivée sait encaisser le séjour : une réservation de dernière minute non payée se règle à la porte.
- Trois choix, comme pour le complément : CB / Chèque, Payé en liquide (caisse interne), ou Pas maintenant.
- Le récapitulatif d'arrivée sépare « Séjour » et « Complément », et donne le total à percevoir à l'arrivée.
- Un séjour encaissé en liquide part en caisse interne : il sort de la comptabilité et du chiffre d'affaires.
- Sur une réservation plateforme, l'étape prévient que le solde est versé par la plateforme après le séjour.
- Le repas des trappeurs se prend enfin au check-in : chaque ligne de la page Restauration a son interrupteur.

### Added
- **Collect the stay at check-in** (spec `collect-stay-payment-at-check-in.md`, 2026-08-30). A
  last-minute booking arrives unpaid: the arrival SAS now carries a « Séjour à régler » step, right
  after the caution, showing what is still owed on the stay itself — unpaid deposit + unpaid balance
  — with the same buttons as the complement: **CB / Chèque**, **Payé en liquide** (caisse interne)
  and **Pas maintenant**, pre-selected. The recap takes the choice up in a « Séjour » block kept
  separate from the complement, with a total to collect on arrival. On a platform booking the step
  warns that the balance is paid by the platform after the stay, so nothing is collected twice. The
  gesture is undone by re-opening the SAS, it never touches a deposit already settled by transfer,
  and the step stays invisible to the reception role. +33 server tests, +6 client tests.

### Changed
- **The SAS tests are split by subject** (internal, CLAUDE.md §9). `ReservationSasDialog.test.jsx`
  held 65 tests over 1846 lines covering eight specs, and every feature appended its cases to the
  end — so two parallel branches conflicted there on 2026-08-30 over tests that had nothing to do
  with each other. The suite is now nine `ReservationSasDialog.<subject>.test.jsx` files with their
  shared fixtures in `__tests__/sasFixtures.jsx`: the same principle as `changelog.d/`, and what the
  server has always done (one test file per spec). No test added, removed or renamed.

### Fixed
- **« Le repas des trappeurs » can be taken at check-in again** (spec
  `sas-breakfast-and-catering-upsell.md` rule 7bis, reported from production on 2026-08-30). On the
  arrival SAS « Restauration » page every apéro board carried a switch, but the card option showed
  nothing except a grid of hour chips — and since nothing there is pre-selected, that row opened
  empty: its grey chips read as information rather than a control, and the meal looked unsellable.
  Every row now carries **the same switch**: turning it on unfolds the moments served (captioned
  « Choisissez les moments servis » while none is picked), turning it off clears them and cancels the
  sale. Prices, billed units (`moments × personnes servies`) and re-opening a committed check-in are
  unchanged.

### Migration
- **`reservations`** gains four columns (`depositPaidCash`, `balancePaidCash`,
  `depositPaidAtArrival`, `balancePaidAtArrival`), all defaulting to 0: the two « caisse interne »
  flags for the deposit and the balance, plus two markers recording that the arrival SAS collected
  that item. No existing data is changed. A stay collected into the caisse interne leaves the
  accounting **and** the Suivi financier revenue, exactly like a complement paid in cash.

## [2.7.1] - 2026-08-29

### Summary
- Le linge de lit du Gîte, compris dans le prix, ne réapparaît plus à 70 € quand vous validez le départ : un geste offert reste offert.
- Une prestation offerte au départ retrouve son vrai prix quand vous revenez dessus, au lieu de 0 € ou d'un centime de trop.

### Fixed
- **A geste commercial made at check-in was billed back at check-out.** `offeredArrivalExtras` is an
  authoritative set: a recalled arrival line absent from it goes back to billed — that is what makes
  un-offering work on a re-open. But the check-out recap only recalls the arrival complement when
  something is still owed on it, and **a complement made entirely of gestes commerciaux is worth
  0 €** — precisely when nothing is rendered. The recap showed no arrival line, sent an empty set
  anyway, and the server read it as « plus rien n'est offert ». On a Gîte stay the « Linge de lit »
  line — a property default offered because the linen is included in the base price — reappeared at
  70 € the moment the departure was validated. The recap now speaks only for the lines it actually
  rendered, and `commitDepartureSas` re-reads the recall condition itself, so no client version can
  reopen the hole. Un-offering at the door is untouched.
- **Offering a check-out line could lose, or overcharge, its price.** The real price of an offered
  end-of-stay line was re-derived as `qty × unitPrice`, which is not always the price. A line whose
  priced item has been renamed or deleted since carries only a label and a total: offered, it was
  stored `1 × 0 €`, so withdrawing the gesture on a re-opened check-out billed **0 €** instead of what
  the guest owed. And a line carried from mid-stay is legitimately stored « 2 × 16,67 € » for 33,33 €,
  so the same reconstruction billed **33,34 €** — a cent too much. The real total is now stored
  verbatim when the gesture is made, and read back as such; quantity and unit price stay what they
  always were, the wording of the line.

## [2.7.0] - 2026-08-28

### Summary
- La très haute saison du Gîte impose désormais 4 nuits minimum : le cœur de l'été ne se vend plus au week-end.
- Le nouveau minimum n'entre en vigueur qu'une fois la recette du Gîte ré-appliquée depuis sa page tarifs.
- Le calendrier des tarifs devient lisible : une couleur par saison, de la moins chère à la plus chère, enfin visible.
- Un pont férié ne peut plus autoriser un séjour plus court que sa saison : le 14 juillet n'ouvrait plus qu'à 3 nuits.
- Une mise à jour qui échoue dit enfin pourquoi, et la refuse sous 512 Mo de mémoire libre au lieu de mourir en silence.

### Changed
- **The Gîte's peak season demands four nights, and the tariff calendar is finally readable**
  (`gite-2027` v3.5.0). The heart of the summer no longer sells by the weekend. Seasons now carry a
  colour ranked by price — green the cheapest, red the dearest — and above all the calendar paints
  them at 55 % opacity instead of 13 %. At the old value the six seasons came out `#E3F3E3`,
  `#E9F3E3`, `#EEF1E2`… six whites two to four ΔE apart, below the threshold the eye can separate:
  no choice of colours could have fixed that, the opacity was the defect. Neighbouring seasons now
  sit ~19 ΔE apart, and the ink keeps 5.6:1 of contrast at worst against the 4.5:1 required. The
  Lodge's calendar gains from it too.

### Fixed
- **A public-holiday block can no longer allow a stay shorter than its season.** A block's minimum
  was written as-is onto the nights it lifts, including when it was LOWER than the season's: on the
  Gîte, whose peak season moves to a four-night minimum, the 14 July block imposed three — those
  three days would have been the only ones in the whole summer where a short stay got through. The
  minimum kept is now the strongest of the three — block, period, season — and it is only recorded
  when it exceeds the season's, which incidentally removes needless range splits.
- **An update that fails finally says why.** An installation that died during preparation showed
  "Command failed" and pointed at a log that had never been created — you had to read the kernel
  logs to understand. Three fixes: the full error message is kept instead of being truncated at the
  first colon, the update log is written from the start of the operation rather than by the final
  step an early failure never reaches, and an **available-memory check** joins the disk-space one in
  pre-flight. Under 512 MB available the application refuses the update and says so, instead of
  letting the kernel kill `npm ci` in silence — which happened three times running on a 648 MB VM
  with no swap. +8 server tests.

## [2.6.0] - 2026-08-28

### Summary
- Le Gîte a désormais une recette tarifaire : ses saisons, ses prix et sa dégressivité se déduisent seuls, année après année.
- Ses prix sont recalés sur ce que Gîtes de France paie réellement — l'hiver monte, l'été baisse, et le direct devient le canal le moins cher.
- Deux nouvelles saisons ne couvrent que quatre nuits : le 24 et le 25 décembre, et le 31.
- Rien n'est retarifé tant que tu n'as pas appliqué la recette depuis la fiche du Gîte.
- Avant cette première application, supprime la saison « Basse » sur la fiche, sinon l'application se bloque.
- Les réservations déjà enregistrées gardent leur prix : seules les dates non vendues suivent la nouvelle grille.

### Added
- **The Gîte's tariff becomes a recipe** (spec `tariff-recipe-gite/`). Its seasons, their prices, the
  « a week is four nights » discount curve and the rules that carve the year — May to October, the
  July and August shoulders around the summer core, the year-end block, the Christmas and New Year's
  Eve nights cut out of it, and L'Ardéchoise declared year by year — now live in one declarative
  document, so 2027 and every year after are derived instead of painted by hand. Public-holiday long
  weekends go up one rank, capped at Haute, and carry the block's own length as a minimum stay.
  **Nothing is re-priced until the recipe is applied from the property's tariff page**, and the
  « Basse » season has to be deleted there first or the apply is blocked by an April overlap.
  +6 server tests.
- **Two festive seasons of four nights in all.** « Noël » covers the nights of 24 and 25 December,
  « Nouvel An » the night of the 31st, both billed flat — no length discount applies to them. The
  nights around them stay in high season, and 27 to 29 December drops to mid: the premium sits on the
  nights that carry it and nowhere else.
- **A public-holiday raise can now stop below the top season** (spec `tariff-recipes/spec.md` §3.3
  rules 15bis-15ter). `public_holiday_bridge` capped its raise at the highest rank a recipe declared,
  which only worked because the Lodge's highest rank *is* its high season. On a grid whose top season
  is a peak-summer price, the same rule sold 25 December at the August rate. The modifier now takes an
  optional `capSeason`; absent, the ceiling stays the highest rank, so every existing recipe behaves
  exactly as before. A cap also never moves a night **down**: a night already above it — 14 juillet,
  15 août — keeps its price and takes only the block's minimum stay. +4 server tests.
- **A tariff study page for the Gîte** (`docs/tarifs/2026-08-25-gite-etude-tarifaire.html`), in the
  format of the Lodge's deployment reports: what the old grid actually said, the calendar restated as
  rules, the net pivot, the per-channel grid, the 24 stays of 2026 re-priced, and the reservations
  still to lift. It is produced by a generator that receives observed facts only and recomputes
  everything else from the recipe file, so the page can contradict whoever wrote it — its arithmetic
  self-checks print at the foot, and one failing bars it in red.

### Changed
- **The Gîte's prices are rebuilt on what Gîtes de France actually pays.** The rates that had served
  as the anchor came from a spreadsheet the owner no longer maintained, and they were its
  *Gîtes-de-France* column — the cheapest channel. Measured against real payouts, the old grid was
  +10,7 % on Gîtes de France but **−28,8 % on the platforms** and −34,8 % on direct bookings: it
  priced every channel at the level of the cheapest one. The net floor is now **measured** — a
  least-squares fit over 15 Gîtes-de-France stays — and every channel is grossed up from it. Gîtes de
  France keeps the prices it charges today; the direct channel carries a small uplift so it lands
  level with the cheapest channel while still paying only 5 %, which is where the extra margin on a
  direct booking comes from. Winter rises and summer falls: a February weekend goes 504 € → 638 €,
  mid-July 1 074,50 € → 904 €.
- **The « Basse » season is gone.** Not by taste but by measurement: the owner's own payouts give it
  286 € against 288 € for Très basse — two seasons that cannot be told apart, one of which covered
  April alone. Four ordinary seasons remain.

### Fixed
- **Applying a recipe was not idempotent when a season's label carried a capital letter.**
  `sentenceCase` rewrote « Nouvel An » as « Nouvel an » on write, so the next preview saw a label
  change that could never be satisfied: every horizon check rewrote all the seasons and stamped a line
  in the tariff journal — the very data a tariff change is measured against. Recipe labels are
  authored and reviewed, so they now keep their casing.
- **An échéance holds what the guest pays, not the net of the commission.**
- **Why Booking drops the length discount, and what to do instead** (documentation). A promotion —
  pushed by the channel manager or created in the extranet — sits above the rate, and Booking does not
  consult that layer for a property whose rates arrive from a connectivity provider. What it honours
  is a **derived rate plan**, which takes the pushed rate as its base, subtracts a percentage and
  carries its own minimum length of stay. The hole is expensive: in mid season a week shows at
  2 492 € instead of 1 424 €. Nothing is applied yet — the procedure is recorded for the rollout.

## [2.5.0] - 2026-08-24

### Summary
- Comptabilité : chaque écriture reprend l'argent réellement encaissé, ventilé là où il l'a été.
- Réservations plateforme : le brut n'est plus amputé de la taxe de séjour quand la plateforme la reverse.
- C'est vous qui décidez quand un complément est perçu, par un bouton, à n'importe quel moment du séjour.
- Ce qui est vendu après un complément d'arrivée encaissé part au départ, au lieu de disparaître.
- Une option ajoutée avant le check-in rejoint le complément d'arrivée ; les séjours touchés sont corrigés au démarrage.
- Le calendrier n'affiche plus qu'une entrée par plateforme, quelle que soit la casse enregistrée.

### Changed
- **The moment a complement is collected is now the operator's call, not an inference**
  (specs/sas/complement-buckets-by-moment.md §3 rule 4, revised + specs/sas/defer-arrival-complement-to-checkout.md §3.3).
  The fiche used to decide on its own: from the arrival day, an uncollected arrival complement moved
  under « fin de séjour », merged the cards and **locked** the control that would have put it back.
  It is now the « Percevoir en fin de séjour » decision, and only it, that merges the two cards — and
  that decision is available at any moment, before, during and after the stay, including on a
  complement already marked collected (deferring one asks for confirmation and puts the money back to
  collect). The day-of-operations alerts keep reading the real bucket states, because « what is still
  to collect today » is a fact rather than an intention.
- **That control is a button, not a discreet switch.** A MUI switch tucked between the amount field
  and the payment buttons went unseen — the report was literally « there is no *percevoir en fin de
  séjour* button », about a screen that had one. It now looks like its neighbours: full width,
  bordered when off, filled and reading « Perçu en fin de séjour ✓ » when on.
- **Arrival and end-of-stay complements sit side by side.** They were ordered by moment of collection,
  so « Complément durant le séjour » — often just a « + Nouvelle note » button — took the right-hand
  slot and pushed « fin de séjour » onto the next row. The two cards money actually moves between now
  come first, together; the note register follows.
- **A settled mid-stay note can be moved to the departure collection**, through an action that says so
  — « Reporter au départ » replaces « Annuler l'encaissement ». Same mechanics (its prestations go
  back to what is due at check-out), a name that matches why an operator does it.

### Fixed
- **Accounting books the money actually collected, where it was collected.** A stay selling a
  prestation mid-stay had every one of its entries inflated — on a real case, the client account was
  debited 599,24 € for a 573,77 € transfer. A complement settled in the internal till was fed back
  into the balance, and every collection was credited a pro-rata share of *all* the reservation's
  options and resources, including those collected at another moment. Prestations and activities now
  land on their own account, at the real amount.
- **A platform's gross is no longer cut by the tourist tax it collects itself.** When the platform
  levies and remits the tax (Gîtes de France, Booking, Airbnb), the amount typed into « Paiement
  plateforme » was reduced by it, and so were both the commission and the revenue — on the booking
  the accountant flagged, a 65,00 € commission was booked as 50,60 € and 733,00 € of revenue as
  718,60 €. The field now states which amount to copy across, according to the platform's tax mode.
- **Money sold on a settled arrival complement no longer disappears**
  (specs/sas/mid-stay-extras-to-end-of-stay-complement.md §3.1 rule 3bis). On a reservation whose arrival
  complement was already collected, adding a 30 € option raised the « total du séjour » by 30 € while
  the échéances stayed put: the engine freezes a collected complement, so the sale could not go
  there — and the mid-stay routing that would have sent it to the departure was gated on the stay
  having started, so it went nowhere at all. Collecting the arrival complement now **closes** it, at
  any date, exactly like the start of the stay does: whatever is sold afterwards lands in the
  end-of-stay complement, and every euro of the stay is claimed by an échéance again.
- **The end-of-stay complement card shows the sale immediately.** It rendered the stored amount, so
  an option added on a settled complement vanished from the screen until the next save. It now renders
  the live quote — same amount, same lines, same « Calcul auto » hint as what the save will write.
- **An option added by hand before the check-in joins the arrival complement**, not the end-of-stay
  one. What opens the « sold mid-stay » window is now the arrival as observed — the check-in box or
  the arrival SAS — rather than the calendar date alone.
- **A complement can be adjusted right down to its tourist tax** (specs/sas/adjustable-complement-amounts.md
  §3.6 rules 32-34). The floor was `accommodation + tourist tax`, which in practice blocked the
  platform bookings the feature was built for — their complement is mostly an accommodation auto-gap,
  so the field refused almost every value. Prestations still absorb first, pro rata; the accommodation
  share now gives way once they are exhausted; the tourist tax alone stays untouchable, so the
  accounting entry and the tax declaration can never disagree.
- **Un-marking a collected arrival complement now takes effect immediately**
  (specs/sas/defer-arrival-complement-to-checkout.md §3.3 rule 16ter). « Marquer complément payé » only
  called the server on a *locked* reservation; everywhere else it changed the form and waited for a
  « Enregistrer », while every neighbouring button — « Caisse interne », the end-of-stay card, the
  check-out switch — wrote straight away. Form and database then disagreed, and the database is what
  decides whether the two cards merge: un-marking a payment and then deferring merged nothing. That
  mismatch also explains the « impossible » screen reported earlier — the control visible (form) next
  to two separate cards (server).
- **A prestation is no longer listed twice on the merged card.** A line routed to the end-of-stay
  complement mid-stay was still listed at full price on the arrival side, so the merged card showed it
  once per side and its lines no longer summed to the total. The arrival detail now deducts the part
  that moved, exactly as the engine and the accounting do.
- **The merged « complément de fin de séjour » card follows the quote live**
  (specs/sas/defer-arrival-complement-to-checkout.md §3.2 rule 7bis). It rendered the block stored at the
  last save: remove a repas des trappeurs and the summary panel dropped by 25 € while the card kept
  the old line and the old total — two figures for the same money on one screen, with only the card's
  « Calcul auto » helper up to date. The live quote now ships the merged block itself (arrival detail
  emitted by the engine, mid-stay share deducted; end-of-stay lines recomputed), so the card and the
  summary read the same numbers by construction.
- **A platform is listed once in the calendar, whatever its stored casing**
  (specs/platforms/normalize-platform-names.md, addendum 2026-08-24). The legend showed « Abracadaroom » **and**
  « abracadaroom », two swatches for one channel. The cause was at the write site: the iCal sync stored
  the feed *slug* (`abracadaroom`, `gites-de-france`) as the reservation's platform, where a manually
  created booking carried the canonical name. Every restart healed the drift and every sync re-created
  it — and production runs for weeks between restarts. The sync now writes the canonical name (the slug
  stays in the column that identifies the feed), and the boot cleanup additionally normalises
  reservations whose spelling matches no catalogue row, adopting the catalogue's spelling rather than
  inventing a variant of it.
- **The rule holds for every platform: case is not identity.** The legend merges the variants of one
  name and sorts them alphabetically — so it no longer reshuffles as months load — and each name reads
  with a leading capital, inner capitals untouched (« GitesDeFrance » stays as it is, « BOOKING »
  becomes « Booking »). The platform chips elsewhere in the app (accounting, finance, clients,
  payments) read that same label, so they can no longer contradict the legend.

### Migration
- Automatic cleanup at startup: the « arrival extras baseline » that had been set from the arrival
  date alone is cleared on stays with no check-in, no arrival SAS and no collected complement.
  Without it, the reservations already affected would keep sending their options to the end-of-stay
  complement. No stay that has already collected anything is touched.

## [2.4.0] - 2026-08-22

### Summary
- Le complément d'arrivée se bascule en fin de séjour depuis la fiche, sans attendre le check-in.
- Chaque complément accepte un montant ajusté — celui annoncé au client — même après encaissement.
- Un complément ajusté est comptabilisé au montant annoncé : la taxe de séjour ne dérive plus.
- La fenêtre de mise à jour liste toutes les versions sautées, plus seulement celle qu'on installe.
- L'offre de mise à jour devient une pastille lisible dans la barre du haut, au lieu d'une icône nue.
- Rien ne tourne plus en arrière-plan pour l'envoi automatique des emails tant qu'il est désactivé.

### Added
- **The fiche can now move the arrival complement to check-out, and set what any complement is worth**
  (specs/sas/defer-arrival-complement-to-checkout.md §3.3 + specs/sas/adjustable-complement-amounts.md). A
  « Percevoir en fin de séjour » switch on the arrival complement card writes the same marker the
  arrival SAS recap writes, so the decision no longer has to wait for check-in: the fiche merges the
  two cards, the summary panel files the money under « fin de séjour », the day-of-operations views
  drop the arrival alert, and the J-2 / J-1 emails announce « à votre départ » instead of « à votre
  arrivée ». Reversible until the guest is in.
- **Every complement carries an adjustable amount** (specs/sas/adjustable-complement-amounts.md §3). A
  complement is announced to the guest before it is collected, and the announced amount is the one
  that changes hands — so the arrival complement, the end-of-stay complement and each settled
  mid-stay note can be frozen at what was said, **including after collection**, which used to need a
  hand-written SQL statement in production. An empty field hands the bucket back to the engine.
  The arrival SAS no longer overwrites an adjusted amount when it commits.

### Changed
- **The complement blocks of the fiche sit two per row on a desktop**
  (specs/sas/adjustable-complement-amounts.md §6.5). Each card used to build its own single-column grid,
  so « Complément d'arrivée », « Complément durant le séjour » and « Complément de fin de séjour »
  stacked down the left half of the screen with the right half empty. They now share one grid: two
  per row from `md`, still stacked full-width on mobile.
- **Nothing runs in the background for automatic sending until it is switched on**
  (specs/emails/no-automatic-email-without-approval.md §3 rule 2b). The Réglages switch ships off, but the
  daily 08:00 pass stayed scheduled all the same: every minute from 08:00 to midnight it opened,
  re-read the setting and left again — some 960 empty passes a day. The timer is now registered only
  while automatic sending is authorised. Turning the switch on starts it **and** runs the day's pass
  immediately, without restarting the application; turning it off stops it at once. The guard that
  refused to send stays where it was, inside the pass. (+5 server tests, net.)
- **The "update available" offer is now visible in the top bar**
  (specs/hosting/self-update-and-releases.md §6.5, rule 20b). Next to the installed version, a bare
  primary-tinted icon announced a published release — and read as chrome, so it went unclicked. It
  becomes a rounded pill: soft fir-green background, update icon, a count, tooltip
  « GuestFlow X.Y.Z est disponible ». Same click, same release notes, same behaviour on « Plus tard »
  and while an update runs. The shape lives in a new generic `HeaderPill` component, so the next
  top-bar indicator does not hand-roll its own. (+3 client tests.)
- **The update dialog now shows every version between the one installed and the one on offer**
  (specs/hosting/self-update-and-releases.md rules 12b + 20d). It used to show the release notes of the
  target and nothing else, which told the whole story only when no release had been skipped — an
  operator who postponed once, or whose host was offline for a day, jumped 2.1.0 → 2.3.0 and was
  never told, anywhere in the application, what 2.2.0 changed. The hourly check now reads the
  release *list* instead of `/releases/latest` (same single HTTP call) and the dialog lists each
  version's digest under its own heading, with a « 3 versions depuis la 2.0.0 » caption and every
  version's full changelog behind the existing toggle. A single-version update looks exactly as it
  did. The target is still chosen exactly as before — newest published release, archive and
  `SHA256SUMS` included — so a broken publish still offers nothing rather than falling back to an
  older version. (+10 server tests, +5 client tests.)

### Fixed
- **An adjusted complement is booked at the amount that was announced, poste by poste**
  (specs/sas/adjustable-complement-amounts.md §3.6). The fiche decides and stores the ventilation
  (`70600000` / `70600010` / `70601000`, tourist tax and accommodation untouched) and the export only
  splits TTC into HT + VAT. Three mechanisms would otherwise have silently corrupted the entry: the
  export's residue nudge, which lands on the **last** credit line — the `46710000` tourist tax (a
  93,60 € complement announced at 85 € would have declared 1,00 € of tourist tax); the re-derived tax
  share; and the gross-up ratio, which took the complement into its denominator and therefore
  re-inflated both the complement entry and the acompte / solde entries of the same reservation.

### Migration
- `reservations` gains `complementAmountOverride` and `endOfStayComplementAmountOverride` (REAL, NULL
  = automatic, i.e. today's behaviour) plus `complementAllocation` (TEXT, JSON, NULL = the accounting
  postes are derived exactly as before). Nothing is rewritten at boot: existing reservations keep
  their amounts and their accounting entries to the cent.

## [2.3.0] - 2026-08-22

### Summary
- Taxe de séjour : l'assiette redevient la nuit sèche, nette du ménage et du linge compris dans le tarif.
- Un bébé compte comme occupant dans l'aperçu de la fiche, comme il l'a toujours fait à l'enregistrement.
- Le suivi de taxe de séjour déclare désormais à la commune exactement le montant que la fiche affiche.
- La fenêtre de mise à jour ne montre plus que ce résumé ; le changelog complet reste à un clic.
- Le passage email de 08:00 n'inonde plus le journal quand l'envoi automatique est désactivé.
- Réglages : la page « Design system » disparaît. Aucun écran que vous utilisez ne change.

### Added
- **Tourist-tax tracking — the pre-tax night per occupant, and the same amount as the fiche**
  (specs/tourist-tax/tourist-tax-included-services-deduction.md §3 rules 14-16). The declaration table gains a
  « Nuit HT / occupant » column: the base percentage-rate tax forms ask for, taken as-is from the
  reservation fiche (« — » on a property charging a fixed rate per adult per night). More
  importantly, the page used to **recompute** its tax without the included-services deduction: a stay
  could be confirmed at 13,05 € on the fiche and declared to the council at 14,85 €. Both figures now
  come from the same function, and « Montant hébergement HT » is net of the services included in the
  rate.

### Changed
- **Tourist-tax tracking declares exactly what the fiche shows**
  (specs/tourist-tax/tourist-tax-included-services-deduction.md §3 rule 14). The page no longer does its own
  price arithmetic: it **replays the tariff engine** over each stay, from the stored reservation, the
  freeze on past stays included. Its home-grown maths had drifted from the fiche's — a stay could be
  confirmed at 13,05 € and declared at 14,85 €, and eight of the Lodge's eleven August stays were off
  by anything from a few cents to two euros. What stays the page's own: **which** stays it lists
  (attribution month, settlement, platform mode) and the pro-rata of refunded nights.
- **The update dialog gets to the point.** It used to render the whole changelog — for 2.2.0, about a
  hundred lines of prose standing between the operator and the « Installer » button, which is prose
  nobody reads and a migration warning nobody sees. Every release now publishes a short digest,
  written in French, and that is all the dialog shows; the full detail stays one click away behind
  « Tout le changelog ». Releases published before this change carry no digest and display exactly as
  they used to, with no toggle. The guard rail sits on the publishing side: a version whose digest is
  missing, still a TODO, or longer than six lines cannot be released at all.
  (specs/hosting/self-update-and-releases.md rule 20c, +6 server tests, +6 client tests.)
- **The welcome pack's covered value moves to the amounts column** (specs/options/welcome-pack-auto-options.md
  §6). On a pack line, the struck-through price of the units covered by the rate sat under the
  « + compl. » chip, where it read as a label; it now sits on the right, in grey and smaller, just
  above the 0,00 € it explains. The « dont N inclus dans le tarif » count stays on the left.

### Fixed
- **Tourist tax — the base is the dry night, net of the services included in the rate**
  (specs/tourist-tax/tourist-tax-included-services-deduction.md). At the Lodge, cleaning and linen are billed
  *inside* the night: their reference value is once again taken off the accommodation price before it
  is divided by the number of nights (18,00 € → 15,00 € on a 3-night stay at 359,79 €). The deduction
  2.2.0 removed comes back without its two defects: it is a **flat amount per stay**, computed on the
  guests included in the rate (2 at the Lodge), so it no longer shrinks as the party grows, and
  « Comprise » lines can no longer be unticked or lost on save — on the fiche as on the server, for
  reservations and for quotes. The platform gross stays out of the calculation, paid extras stay
  inert, and past stays stay frozen. The summary reads « Base : 359,79 € − 60,00 € de prestations
  comprises » again. (+14 server tests, +3 client tests.)
- **A baby is an occupant in the fiche's live preview too**
  (specs/tourist-tax/tourist-tax-included-services-deduction.md §3 rule 16). The tax divides the night by the
  occupants, babies included. Saving always did that; the fiche's live preview did not — neither the
  form nor `calculatePrice` passed `babies` along, so a stay with a cot displayed a tax divided by one
  head fewer than the one it saved (16,38 € on screen, 13,05 € declared, on a Lodge booking). Preview,
  save and declaration now agree.
- The daily 08:00 email pass no longer floods the server log while automatic sending is off. Because
  a blocked pass deliberately gives the day's slot back — so that authorising automatic sending at
  14:00 takes effect at 14:01 rather than tomorrow — it was retried, and logged, every minute from
  08:00 to midnight: around 960 identical lines a day, in the setting's default state. The retry
  stays; the line is now printed once a day. (specs/emails/no-automatic-email-without-approval.md rule 9,
  +4 server tests.)

### Removed
- **Réglages → « Design system » is gone.** The `/design` page — swatches, type specimens and a
  catalogue of the shared components — showed how the application is built, not anything you could act
  on, and it took a slot in an already crowded Réglages menu. The design system stays where it belongs:
  a written reference (`specs/design-system/design-system-reference.md`) read when the code is written. No screen you
  use changes.

## [2.2.0] - 2026-08-20

### Added
- **No guest email leaves without your approval.** Two mechanisms could write to a guest with nobody
  having read the message first: the daily 08:00 pass, which sent every template set to
  « Automatique », and the booking confirmation, dispatched as soon as an online payment cleared. A
  setting — *Réglages → Envoi automatique des emails* — now decides whether GuestFlow is allowed to
  do that, and it is **off** by default. While it is off, those emails are no longer sent: they are
  **proposed** in « Emails à envoyer », where you read them over and send them with one click.
  Nothing is lost on the way — an « Automatique » template that comes due joins the queue instead of
  vanishing, and a paid booking's confirmation waits for you there. The Emails page says so plainly:
  a banner explains the situation, and the templates concerned carry « Auto désactivé » instead of
  « Auto ». Your own booking notifications and the account emails (forgotten password) are not
  concerned: they keep their behaviour and their own dedicated setting.
  (specs/emails/no-automatic-email-without-approval.md, +35 server tests, +16 client tests.)

### Changed
- **The top bar names the installed version, and the update is one click away.** In place of the old
  `prod <sha>` badge — a build identifier nobody could tie to an actual change — the application now
  displays its version number, the same one quoted by the changelog, the GitHub release and the
  update dialog. When a new version is published, a download icon appears beside it and opens the
  release notes from any page, with the « Installer maintenant » button. The icon survives a
  « Plus tard » on the dashboard (postponing means not being asked again, not losing the way there)
  and disappears while an update is running. Admins only, like the rest of `/api/system/*`.
  (specs/hosting/self-update-and-releases.md §6.5 rule 20b, +7 client tests.)
- **Cancellation insurance is priced by the night.** An amount in euros, set in Réglages → Options
  and per property when needed, replaces the percentage of the stay, and the option now reads right
  after « Départ tardif » in the list — on the reservation fiche as on the Réglages → Options
  screen. The percentage of the stay stays available for whoever prefers it.
- Cancellation insurance no longer carries a « Qté » field on the fiche: it covers the whole stay,
  whatever its price type, and the server bills the rate × the number of nights.

### Fixed
- **A finished update now says so.** Installing 2.1.0 worked — new version swapped in, healthy, data
  intact — but the progress overlay never closed, and reloading the page brought it straight back.
  The process that performs the swap was being killed by the very restart it triggers: PM2 stops an
  application together with all of its descendants, and that process was one of them. It is now
  started outside the application's process tree, so it survives the restart and reports the outcome
  as it was always meant to. As a second line of defence, GuestFlow also concludes an update by
  itself at startup — if the version that came up is the one that was being installed, the update is
  recorded as finished rather than left spinning. The same defect meant the automatic return to the
  previous version could not run at all: had 2.1.0 failed to start, nothing would have put 2.0.0
  back. That safety net works again. (specs/hosting/self-update-and-releases.md rules 28 and 30b, +8 server
  tests.)
- **The tourist tax is based on the accommodation, and nothing else.** On percentage-based properties
  such as the Lodge, the base is now the accommodation amount alone — the nights from the tariff
  grid, after a discount or a « Prix hébergement ajusté ». Adding an option or a resource, offering
  it, or moving it into « Complément » no longer shifts the tax by a cent.
  (specs/tourist-tax/tourist-tax-base-accommodation-only.md)
- Two behaviours are repealed along the way: the base is no longer derived from the **platform
  gross** — moving a line into « Complément » used to change the tax you declare — and the
  **services included in the rate** (cleaning, linen) are no longer subtracted from it; that
  deduction was pro-rated on the number of guests and only applied once the line had been ticked.
- Stays already past keep their amount: the freeze on past taxes is unchanged, and only ongoing or
  future reservations and quotes recompute, on their next save.

### Migration
- Cancellation insurance: at startup, an insurance that is still **unpriced** (0 % and no per-property
  price) switches automatically from « % du montant du séjour » to « Par jour ». A percentage already
  entered is never touched.
- **New column `app_settings.emailAutoSendEnabled`** (integer 0/1, default `0`), added automatically
  at startup. No existing data is modified. **Behaviour change on update:** automatic sending is off
  on existing installations as well as on new ones. If templates were set to « Automatique », they
  stop leaving on their own and are proposed in « Emails à envoyer » instead; to get automatic
  sending back, switch the setting on in *Réglages → Envoi automatique des emails*.

## [2.1.0] - 2026-08-20

### Added
- **The quote now says what the payment buys.** On a direct-channel quote, the « Acompte » row carries
  the sentence the deposit-request email already used — *« Le règlement de l'acompte bloque vos dates :
  tant qu'il n'est pas payé, elles restent disponibles et peuvent être réservées par un autre client »*
  — in French and in English. A guest used to read a deadline without ever being told what it was for.
  Platform quotes are untouched: there, the platform holds the dates. (specs/payments/deposit-blocks-the-dates.md)
- **Full-payment requests.** A new email template « Demande de paiement intégral (lien de paiement) »
  (FR/EN), and the devis action renamed « Envoyer la demande de paiement »: the server decides what to
  ask for — the acompte when there is one, the whole stay otherwise — and the email quotes, to the cent,
  what the Qonto link charges. A last-minute quote used to hit a dead end there, since asking for a 0 €
  acompte is refused. (specs/payments/deposit-blocks-the-dates.md)

### Changed
- **A stay starting within 30 days no longer carries an acompte — it is paid once.** When a direct
  quote or reservation is created while the stay already falls inside the property's « solde X jours
  avant » window (30 days), the deposit drops to 0 and the whole stay is due in a single payment, on
  the quote's own validity date. Until now such a quote asked for an acompte due on its validity date
  *and* a solde due the day it was written — two contradictory deadlines. The switch is decided on the
  booking day, so a quote never changes its terms as it ages, and it yields, in this order, to a
  deposit already collected, a deposit explicitly disabled, and a deposit you set by hand. Platforms
  are not concerned. No existing record is rewritten: the rule applies to creations and recomputes.
  (specs/payments/deposit-blocks-the-dates.md, implementing specs/payments/online-payments-qonto.md §3.7)

### Fixed
- Devis PDF: the security-deposit amount no longer overprints its own label. On an English quote,
  « Security deposit: » came out as « Security deposi500,00 € ». Every row of the payment-terms block
  now opens its amount column after its own label, whatever the language.
- Devis PDF: an option label too long for one line no longer overflows onto the row below it — each
  pricing-table row is now as tall as what it prints (`specs/devis/devis-pdf-row-layout.md`).
- Devis PDF: on an offered line, the « Offert » badge now sits on its own line above the label
  instead of touching it.
- The release archive now carries the repository's `scripts/` directory, so
  `~/guestflow/current/scripts/bootstrap-vm.sh` — the path the README tells an operator to run —
  actually exists on an installed host. The first 2.0.0 install needed that script copied over by
  hand.

## [2.0.0] - 2026-08-20

### Added
- **GuestFlow updates itself, when you tell it to.** A published version now shows up on the
  dashboard and in Réglages → Système et mises à jour, with its release notes readable in the app.
  One click downloads the archive, checks its SHA-256 against the one published with the release,
  installs the dependencies, verifies that the native database driver loads, takes a WAL-safe backup
  of the database, swaps the deployment and restarts. If the new version does not answer within two
  minutes, the previous one is put back automatically. The browser follows the whole thing on a
  progress overlay and reloads itself when the new version is up. Admins only; nothing is ever
  installed without an explicit click. (specs/hosting/self-update-and-releases.md)
- **Versioned releases.** Pushing the tag `vX.Y.Z` on `master` builds and publishes a GitHub release
  — archive, checksums and the WordPress plugin — from a GitHub-hosted runner. The workflow refuses
  to publish unless the tag, the three `package.json` versions and the `CHANGELOG.md` section agree,
  and unless the server, client and end-to-end suites are green. The new `/guestflow-release` skill
  drives the whole sequence. (specs/hosting/self-update-and-releases.md)

### Changed
- The release archive is now a `.tar.gz` instead of a `.zip`, published with its SHA-256. The
  updater refuses any archive member that is a symbolic link, an absolute path or a `..` traversal.

### Removed
- **The self-hosted CI runner and the `release` deployment branch are gone.** A push on `release`
  used to run a workflow on a GitHub Actions runner installed on the production machine — an agent
  executing code from a public repository, on the host that holds the guest database, the encryption
  key and the session secret. Production now only makes outbound calls to GitHub and installs a
  release when its operator asks for it. (specs/hosting/self-update-and-releases.md §1.2)

### Migration
- **Deployment layout (production hosts only).** `~/guestflow/current/` becomes a symbolic link into
  `~/guestflow/releases/<version>/`, and the PM2 environment moves into a persistent
  `~/guestflow/ecosystem.config.js`. Uploaded files move next to the database and the secrets in
  `~/guestflow/data/uploads/`, and every installed release links back to them. Run
  `bash ~/guestflow/current/scripts/bootstrap-vm.sh` once on the host, as the user that owns the
  deployment; it moves the uploads and never touches the database or the secrets. Until it has run, the
  app reports that it cannot update itself and says why. The GitHub Actions runner must then be
  uninstalled from the host — the script prints the commands.

## [1.0.0] - 2026-08-19

_Everything GuestFlow shipped before it was versioned: the work already running in production when
the release pipeline landed, dated at the Proxmox migration. Kept as one section rather than
discarded — it is the only record of those four months._

### Added
- **Arithmetic input on reservation price fields** (spec
  `reservation-price-arithmetic.md`, 2026-06-08). The « Prix hébergement
  ajusté » and « Prix payé par le client » fields now accept arithmetic
  expressions (`100+20`, `(100+20)*2`, French comma OK): on Enter or blur
  the expression is evaluated and the result set (rounded to 2 decimals,
  clamped ≥0); invalid input reverts. New safe (no-`eval`) evaluator
  `utils/arithmetic.js` + reusable `ArithmeticTextField` component.
  +15 client tests.
- **Dashboard card — new iCal reservations imported today** (spec
  `dashboard-ical-new-reservations.md`, 2026-06-08). A read-only blue
  card on the dashboard lists every reservation imported via iCal during
  the current (UTC) day — guest, property, platform/source, stay dates,
  and a relative "imported X ago". Clicking a row opens the reservation
  page. The card auto-rolls daily (no acknowledge / no new table) and is
  hidden when nothing was imported. New `GET /api/dashboard/ical-new-today`
  + `IcalNewReservationsAlert` component. +7 server tests, +5 client tests.
- **Mobile-friendly calendars** (spec `calendar-mobile-view.md`,
  2026-06-08). On phones (`xs`), the reservation calendar (`/calendar`)
  shows a new **week view**: one week per full-width page with the 7 days
  as readable vertical rows (arrival / departure / ongoing stay / devis /
  closure / note), and **horizontal swipe to move between weeks**. Desktop
  keeps the month grid unchanged. The property mini-calendars now scroll
  horizontally on a phone instead of squishing. New `CalendarWeekView`
  component + pure `calendarDaySummary` helpers.
- **Bilingual devis PDF (FR / EN)** (spec
  `devis-english-language.md`, 2026-06-06). The devis edit page gains a
  small **FR / EN** toggle next to the Statut select; the choice is
  persisted on the row (`reservations.pdfLanguage`, default `'fr'`) and
  drives the `GET /api/devis/:id/pdf` rendering. Every literal the PDF
  prints flows through `utils/devisPdfLabels.js` (one source of truth
  for both languages, with FR ↔ EN key parity asserted by unit tests).
  Dates render in `dd/mm/yyyy` for FR and `D MMMM YYYY` for EN
  (unambiguous internationally) via a new `formatDateLocalised` helper.
  **Translated options & resources.** Options gain a single `titleEn`
  column (no `descriptionEn` — the option description isn't printed in
  the devis PDF, only the title is). Resources gain `nameEn`. The
  OptionsPage and ResourcesPage forms expose the EN inputs side-by-side
  with the FR ones; empty values fall back to the FR text at render time
  so existing prod data keeps producing usable PDFs. The **5 typed-
  default options** seed their EN title at boot — both on fresh installs
  and as an idempotent backfill on prod servers that promoted before
  the column existed:
  | autoOptionType | titleEn |
  |---|---|
  | `bed_linen` | Bed linen |
  | `bathroom_linen` | Bath linen |
  | `breakfast` | Breakfast |
  | `early_check_in` | Early check-in |
  | `late_check_out` | Late check-out |
  The default `Lit bébé` resource seeds with `nameEn = 'Baby bed'`.
  **Footer.** A new `quoteFooterTextEn` setting sits beside the existing
  `quoteFooterText` in `/settings`; each language uses its own custom
  footer when set, else a sensible static default in the matching
  language (no cross-language fallback — an EN PDF showing French
  copy would read as broken).
  **Coverage.** +52 server-side cases (`devis-pdf-labels`,
  `devis-helpers-date-en`, `devis-pdf-en`, `devis-model-pdf-language`,
  `options-resources-en-fields`, `seeds-en-translation`) + +16 Vitest
  cases (`SettingsQuoteSection.bilingual`,
  `devis-en-language-payload`). Server suite stable at ~1115; client
  suite 284 → 300 green.
  **Migration.** `reservations.pdfLanguage TEXT NOT NULL DEFAULT 'fr'`,
  `options.titleEn TEXT NOT NULL DEFAULT ''`,
  `resources.nameEn TEXT NOT NULL DEFAULT ''`,
  `app_settings.quoteFooterTextEn TEXT DEFAULT ''`. Additive; no row
  rewrites. The model factories (`devisModel`, `optionsModel`,
  `resourcesModel`, `settingsModel`) detect missing columns at build
  time and gracefully drop the references — so minimal test schemas
  that haven't added the columns still run unchanged.
- **Email signature uses the sender name, not the legal name** (spec
  `email-automation.md` §3 rule 14, 2026-06-08). New `{{senderName}}`
  token = Settings → Envoi d'emails → « Nom expéditeur »
  (`smtpFromName`, falls back to the « Raison sociale » `companyName`
  when blank). The seeded J-7 reminder now signs with it; a boot
  migration upgrades the old `{{companyName}}` signature on existing
  installs. `{{companyName}}` stays available for templates that want
  the legal name.
- **Property name with the correct French article in client emails**
  (spec `email-automation.md` §3 rule 13, 2026-06-08). Each property
  carries an operator-chosen article (`au` / `à la` / `à l'` / `aux`,
  field on the property detail form with a live preview), and the new
  `{{propertyWithArticle}}` template token renders « votre séjour au
  Gite / à la Tente / à l'Aventura Lodge » (the apostrophe form elides).
  The seeded J-7 reminder now uses it in its subject + opening line.
- **Client emails — templates, scheduled send + manual review** (spec
  `email-automation.md`, 2026-06-07). GuestFlow can now communicate
  with future guests via plain-text emails.
  Reuses the existing SMTP path (the one used for admin first-connection
  emails): single `emailService.send`, single `From:`, no new transport.
  **Templates library.** New `/emails/modeles` page with full CRUD on
  the `email_templates` table (sortable list + edit dialog with a
  variable / conditional picker). Every template carries a `dayOffset`
  (signed integer, J-7 = 7 days before `startDate`), a `sendMode`
  (`'auto'` or `'manual'`) and an `enabled` flag.
  **Variables** supported in subject + body (28 tokens listed in spec
  §4.4): client (firstName / lastName / fullName / email / phone /
  address), reservation (startDate / endDate / checkInTime /
  checkOutTime / nights / adults / teens / children / babies /
  totalGuests), property (propertyName), financial (finalPrice /
  depositAmount / depositDueDate / balanceAmount / balanceDueDate /
  cautionAmount), lists (optionsList / bedConfig), company info.
  **Conditional blocks** — single level: `{{#if hasBedLinenOption}}…
  {{else}}…{{/if}}`, `{{#if cautionNotBanked}}…{{/if}}`, `{{#if
  hasOptions}}…{{/if}}`. Unknown variables render as empty string;
  malformed `{{#if}}` blocks are passed through verbatim so the
  operator sees the literal text in preview.
  **Default template registry** (`utils/defaultEmailTemplatesRegistry.js`)
  — single source file holding every shipped default template as a
  self-contained object (`stableKey`, `name`, `subject`, `body`,
  `dayOffset`, `sendMode`, `enabled`). Adding a new default email is
  **one file change**: append an object + a one-line test case. No DB
  migration. Designed so AI-assisted additions stay trivial. The PR
  ships exactly one default: **"Rappel arrivée — J-7"** (manual mode,
  warm-but-professional, dynamically includes the bed-config block if
  the bed-linen option is ticked + the caution-check reminder if no
  bank deposit was made).
  **Boot-time seed** (`utils/defaultEmailTemplatesSeed.js`) iterates the
  registry; INSERTs by `stableKey` when missing. Idempotent +
  non-destructive: operator edits to a previously-seeded row survive
  across boots. A deleted seeded row gets re-inserted on next boot.
  **Hybrid trigger model.**
  - **Auto templates** ship daily at 08:00 local time via a new tick in
    `scheduledTasks.js` → `utils/emailAutoSendRunner.js`. Each
    matching `(template, reservation)` pair fires exactly once; skipped
    pairs already in `email_log` with `status='sent'`; devis excluded;
    failures logged with the error message.
  - **Manual templates** surface on a new **dashboard widget** with the
    count of pending emails. The widget renders nothing when the queue
    is empty. Clicking opens `EmailPendingDialog` listing every pair;
    each row offers "Voir & envoyer" (preview + edit + send) or
    "Ignorer" (logs an `acknowledged-skip` row so the pair drops out).
  - **Manual send from a reservation page** — new "Envoyer un email"
    action in the reservation's action bar (hidden in devis mode).
  **History page** `/emails/historique` lists every `email_log` row
  (paginated, filterable by status / template / reservation) with a
  read-only preview dialog showing the rendered subject + body + error
  message when failed.
  Total coverage: **92 server cases** (`email-template-renderer`,
  `email-context-builder`, `date-fr`, `default-email-templates-
  registry`, `default-email-templates-seed`, `email-templates-model`,
  `email-log-model`, `email-templates-controller`, `emails-controller`,
  `email-auto-send-runner`). Server suite 1068 → 1160. **18 Vitest
  cases** (`EmailLogViewDialog`, `EmailPendingAlert`, `EmailManualSendDialog`,
  `EmailTemplatesPage`).
  **Migration.** Two new tables (`email_templates`, `email_log`), both
  idempotent at boot, additive only. No existing data touched.
- **Breakfast option + per-day planning card** (spec
  `breakfast-option-and-planning-card.md`, 2026-06-05). `Petit
  déjeuner` joins `Linge de lit` and `Linge de toilette` as the third
  typed-default catalog option — seeded at every boot (`autoOptionType
  = 'breakfast'`, `priceType = 'per_person_per_night'`, `price = 0`)
  via `utils/breakfastSeed.js`. The seed promotes any existing
  operator-created `Petit déjeuner` / `Petit-déjeuner` row to the
  typed marker, so prod servers gain the feature without manual
  cleanup.
  **Planning page** — a new `BreakfastDayCard` appears under each day
  where ≥1 reservation has the breakfast option AND the customer is
  present in the morning (= `startDate < D AND endDate >= D`, half-
  open `(startDate, endDate]` window). Each card lists the
  contributing reservations as `{clientName} ({propertyName}) : {N}
  pers.` and totals them in bold. Babies are excluded from the count
  (matching the bathroom-linen convention). The card uses an amber
  palette + croissant icon to visually separate it from the cyan
  laundry card. Mounted between `LaundryDayCard` and the departures
  block — operator scan: laundry → breakfasts → who's leaving today.
  **API** — new `GET /api/planning/breakfast?from&to` returns
  `{ breakfastByDate: { 'YYYY-MM-DD': { items: [...], totalPersons } } }`.
  Same property-default fallback pattern as the laundry aggregators
  (UNION ALL of explicit `reservation_options` ∪
  `property_option_defaults`; explicit row wins via `NOT EXISTS`,
  property fallback injects `qtySum = 1.0`).
  **Tests** — +25 (10 model + 5 seed + 5 controller server, + 5
  Vitest). Server suite 1033 → 1053 green (in-isolation; occasional
  parallel-runner flakes still surface suite-wide, all reproduce as
  pass alone). Vitest 237 → 242 green. Vite build clean (466 KB gzip
  ≈ baseline +0.6 KB).
  Live verified on dev server reservation #12082 (Gite property,
  2026-06-04 → 2026-06-07, tagged breakfast option, 8 persons): 3
  cards rendered on dates 06-05, 06-06, 06-07, arrival day (06-04)
  correctly excluded, departure day (06-07) correctly included.
  **Hotfix 2026-06-05 follow-up — cleaning info mirrored on the
  departure tile (same PR)** — Adrien asked that the small "ménage:
  Xh" badge that already shows on the next ARRIVAL card in a tight-
  transition alert also appear on the corresponding DEPARTURE card,
  so both ends of the conflict carry the same context. Wired
  `alertInfo` through to `DepartureMiniRow` (it already exists on
  `ReservationCard`) + extended the alert's `prevRes` explanation
  to embed the cleaning duration in the same shape as the arrival
  alert (`Arrivée de {client} {date} à {time}, ménage: {Xh}`). The
  red/orange/blue alert background is now also applied symmetrically
  on the departure card. Verified live on dev server: a Gite
  departure with a same-day next arrival shows the new badge
  alongside the existing tight-transition red border. No new tests
  — purely a string + a prop wired through; existing 245 Vitest
  cases still green.
  **Hotfix 2026-06-05 follow-up — clickable planning cards (same
  PR)** — All planning cards (arrivals, departures, breakfast) now
  open the corresponding reservation form on click. Wired
  `useNavigate` + `withFrom('/planning')` in `PlanningPage` and
  exposed an `onOpen(reservationId)` prop on `ReservationCard`
  (arrivals) + `DepartureMiniRow` (departures): the whole Card body
  is clickable with cursor + hover affordance. The per-row checkbox
  is `stopPropagation`'d so toggling ready/done doesn't trigger
  navigation. `BreakfastDayCard` gains an `onItemClick` prop —
  per-row click (one row = one reservation), `role="button"`,
  keyboard support (Enter / Space). +3 Vitest cases on
  `BreakfastDayCard` (245 → 248 green). Live verified: arrival
  card → /reservations/12103?from=/planning, departure
  → /reservations/12081?from=/planning, breakfast row
  → /reservations/12082?from=/planning. Checkbox click stays on
  /planning.
  **Hotfix 2026-06-06 — planning UI polish sweep (same PR)** — a
  small UX iteration loop, all on the planning page:
  - Cleaning info badge: first added on the arrival card too, then
    removed (the alert explanation text already carries it). On the
    DEPARTURE card only, a prominent red block (`CleaningServices`
    icon + bold "Ménage : Xh") sits where the now-removed "Famille"
    chip row used to be — the family breakdown belongs to the
    arrival card (welcome prep), the departure tile is about
    checkout time + cleaning.
  - Time pill on the top row of arrivals + departures: rounded,
    bold, solid orange/green (warning / success when done) bg, with
    an `AccessTimeIcon` to the left. The old `Person + name + clock
    + "Arrivée HH:MM"` second-line block is replaced by a single
    `Person + name` row — no duplication.
  - Top-of-page color legend ("Alertes de conflit") removed; per-card
    explanations are clear enough.
  - Icons sweep: `BreakfastDining` (croissant+cup) →
    `BakeryDining` (pure viennoiserie croissant); ARRIVÉE chip gets
    a big `FlightLandIcon` (plane landing) on the left; DÉPART chip
    gets a `FlightTakeoffIcon` (plane taking off). Distinct mirror
    silhouettes for the airport-board family.
  - Breakfast card rows redesigned: bigger croissant in the header,
    each row prefixed with the same `HomeWorkIcon` as on the
    arrival/departure cards, format `🏠 {property} • {client} : {N}
    petit(s) déjeuner(s)`. Multi-property days iterate one row each.
- **Skip a laundry trip** (spec `skip-laundry-trip.md`, 2026-06-06).
  The operator (Adrien) can now mark a specific laundry trip date as
  not-made from the Planning page — a click on the `LaundryDayCard`
  header IconButton greys the card out, replaces the 3 detail blocks
  with a muted *"Voyage non réalisé — reporté au prochain voyage"*
  caption, and persists the decision in a new global table.
  **Motivation** — reality intrudes: sometimes the trip doesn't
  happen (illness, travel, day off). Today the projection keeps
  assuming the trip went, the displayed clean stock diverges from
  the bins on the shelf, and the shortage alert can over- or under-
  shoot. The skip toggle closes that loop in one click.
  **Engine cascade** — on a skipped date the engine performs neither
  the drop-off nor the pick-up; both backlogs flow forward to the
  next non-skipped trip. The pickup lookup widened from `drop date
  = cursor − 7` to `drop date <= cursor − 7` so a deferred batch is
  finally picked up alongside the regular 7-days-ago batch on the
  next successful trip. The initial state computation (when `from`
  is after a skipped trip) uses a new
  `previousOrSameNonSkippedLaundryDay` helper that walks back 7
  days at a time until finding a non-skipped Tuesday, so past skips
  surface as deferred dirty at engine startup — not just in the
  forward loop. Conservation invariant
  (`clean + inCirculation + dirty + atLaundry = totalStock`) holds
  across every test case (pinned in the new
  `linen-inventory-skipped-trip.unit.test.js`).
  **Data model** — new table `laundry_trip_skips(tripDate TEXT PK,
  createdAt)`, additive, starts empty, no migration. Global scope per
  spec §3.1 rule 1: one human, one trip per day, the toggle is per
  date (not per property). Endpoint trio `/api/laundry/skips` (GET +
  POST + DELETE), admin-only via the default `enforceRoleAccess`
  middleware. Idempotent on both POST and DELETE; 400 on a malformed
  date.
  **Shortage alert + Dashboard** — no new UI. The existing
  `LinenShortageAlert` re-renders with the post-skip projection
  numbers automatically because `linenInventoryModel.simulate` loads
  the skip set as a single point of injection. A skipped future trip
  that pushes the clean stock below 0 → alert grows. An un-skipped
  trip → alert shrinks.
  **Tests** — 24 new server unit cases + 6 new Vitest cases + 2 new
  Playwright E2E cases. Server tests 967 → 991 green; Vitest 223 →
  229 / 229 green; E2E 19 → 21 / 1 skip / 0 fail; build clean.
  **Hotfix 2026-06-05 (same PR)** — first round of testing surfaced a
  visible gap: the "Disponible après ce dépôt" line did react to a
  skip (driven by `linenInventoryModel.simulate`, already skip-aware),
  but the "À apporter" / "À récupérer" counts on the next non-skipped
  card stayed on their pre-skip values. Two parallel server paths
  feed the same UI card and only one of them was skip-aware. The
  user reported it as *"la carte blanchisserie suivante ne change
  pas"*. Fixed by wiring the skip set into
  `planningController.laundrySummary` + adding
  `utils/laundryWindow.previousNonSkippedLaundryDay` to derive the
  widened drop-off / pick-up windows. A skipped trip itself emits
  zeroed blocks — the client masks them with the existing "Voyage
  non réalisé" caption. +11 server tests (5 helper + 5 controller +
  1 full-stack regression case pinning the user-reported scenario).
  Server tests 991 → 1002 green.
  **Hotfix 2026-06-05 follow-up (same PR)** — second round of testing
  surfaced one more gap: with the server now skip-aware end-to-end, a
  full page reload showed the right cards, but the LIVE toggle still
  showed the old values. Root cause was in
  `PlanningPage.handleToggleLaundrySkip`: after persisting the skip,
  it only re-fetched `getLinenInventory` (the "Disponible" line) and
  not `getLaundryPlanningSummary` (the À apporter / À récupérer
  counts). The original handler carried a stale comment claiming the
  summary endpoint was unaffected by skips — true before the previous
  hotfix, false after it. Fixed by refetching BOTH endpoints in
  parallel inside the toggle handler. Verified live in a browser:
  toggling the first card flips it to "Voyage non réalisé" AND bumps
  the next card's drop-off counts up (11 → 15 doubles, 12 → 15
  simples) in the same render pass.
  **Hotfix 2026-06-05 follow-up #2 (same PR)** — third round caught a
  scroll-related regression. Adrien skipped trips 1 and 2 in a row
  (2026-06-09 then 2026-06-16) and the trip-3 card (2026-06-23)
  *disappeared* instead of absorbing the 3-week backlog. First patch
  used `lastLoadedRef.current` (the end of the last infinite-scroll
  page) as the upper bound of the refetch. Superseded by follow-up #3
  below — the right fix is server-side.
  **Hotfix 2026-06-05 follow-up #3 (same PR)** — Adrien correctly
  pushed back on follow-up #2: the toggle was relying on UI state
  (`lastLoadedRef.current`, a scroll bookmark), which conflates
  display with business logic. Per CLAUDE.md §6.0 the projection
  horizon is a backend concern.
  - **Server** — `GET /api/planning/laundry` now treats `to` as
    OPTIONAL. When omitted, the controller calls
    `linenInventoryModel.simulate()` and uses its `horizon` (= last
    reservation endDate) as the upper bound. Empty result when there
    are no future reservations.
  - **Client** — `api.getLaundryPlanningSummary({ from })` (no `to`)
    is the new short form. `handleToggleLaundrySkip` uses it for the
    post-toggle refetch so the visible range is always consistent
    with the simulation, regardless of scroll position. The
    infinite-scroll path keeps the explicit `from`/`to` form for
    paginated next-page fetches.
  - +4 server tests pin the new contract (default-to-horizon path,
    null-horizon path, explicit-`to` wins, `from` validation still
    400). Server tests now 1006/1006 green.
  - Verified live: reset skips, navigate fresh (no scroll), skip
    trip 1, skip trip 2, scroll down → trip-3 card visible with
    17 doubles + 15 simples + 19 grandes + 19 petites in À apporter.
- **E2E smoke suite with Playwright** — Wave 1 (spec
  `e2e-playwright-smoke-suite.md`, 2026-06-04). Phase 0 of the upcoming CRA → Vite
  migration: a safety net of browser-level tests that exercises the most user-visible
  flows on the CURRENT (CRA) app, then becomes the acceptance criterion for the Vite
  migration ("same suite must stay green after the swap"). Auto-runs on every PR
  targeting master + every push to master via the new
  `.github/workflows/e2e.yml` workflow (ubuntu-latest runner, free for public repos).
  Shipped this PR: **18 deterministic tests across 7 spec files** — Dashboard boot +
  zero console errors, 12 top-level routes render their header (sidebar nav graph
  pinned), Settings VAT round-trip, Linen stock 6-field round-trip, iCal date-drift +
  cancellation Dashboard cards seeded via DB helper and surfaced through the
  components shipped in PRs #104 / #106, mobile xs viewport drawer reachability.
  Wall time ~18 s end-to-end.
  Infrastructure: ephemeral SQLite per run (`/tmp/guestflow-e2e.db`) wiped by a
  pretest hook, deterministic admin seeded via the new `server/scripts/seed-e2e.js`,
  session cookie captured through the CRA proxy origin so every spec inherits an
  authenticated `storageState`, API + DB seed fixtures (`apiSeed.js` + `dbSeed.js`)
  for the rare cases where going through the real engine would be slow or
  non-deterministic.
  **Wave 2 follow-up** (separate PR, before the migration starts): the remaining 16
  specs from §3.4 of the spec — reservation create/edit, force-item-to-complement,
  disable-deposit, devis create + accept, CRUD round-trips, accounting CSV download,
  establishment closures gate. Skipped in Wave 1 because each needs careful UI
  inspection that's more efficient to do in a focused follow-up. One spec
  (`force-password-change`) is skipped with a documented reason — it calls
  `reset-admin.js` which `DELETE`s sessions and nukes the cached e2e admin cookie;
  needs a per-spec auth-isolation pattern to be safely re-enabled.
  Local dev: `npm run test:e2e` (headless) or `:headed` to watch. CI: report
  uploaded as a downloadable artifact on failure (interactive HTML with traces +
  screenshots, no comment in the PR thread — standard GitHub Actions check box is
  enough per user preference).
- **iCal date-drift Dashboard approval** (spec `ical-sync-override-locked-dates.md`,
  2026-06-03). Previously, an iCal reservation that had been opened+saved through the form
  became `icalSyncLocked = 1` and the sync engine then ignored EVERY subsequent change from
  the source platform — including date moves, the most safety-critical mutation for
  overbooking prevention. The new flow detects locked date drifts during `syncSource()`,
  records ONE pending row per reservation in `ical_date_drift_alerts` (UPSERT semantics — a
  later proposal replaces the previous one), and exposes them as an orange Dashboard
  `<IcalDateDriftAlert />` card. Each card offers:
  - **Approuver** → runs a NARROW SQL override touching only `startDate`, `endDate`,
    `updatedAt`. Bed config, guest counts, options, resources, prices, payments, lock flag
    are explicitly preserved (rules 6+7).
  - **Voir la fiche** → opens the reservation page without acknowledging.
  - **✕** (top-right) → ignores the proposal; the reservation stays at its persisted dates.
  Acknowledged rows are kept indefinitely for audit. Approved overrides emit a
  `reservation_history` entry labelled "Dates iCal approuvées" so the change appears in the
  audit log. Unlocked reservations + summary-only locked drifts keep their existing behavior
  (full update path / silent skip respectively). 23 new server tests pinning the contract
  (engine drift detection, idempotency on repeated syncs, latest-proposal-wins UPSERT,
  approve/reject atomicity, controller HTTP shaping). Known follow-up: a locked reservation
  receiving a NEW UID alongside the date change still falls through to insert+delete (loses
  user data) — separate sync-engine rework needed; tracked as a follow-up.
- **Linen inventory & shortage projection** (spec `linen-inventory-shortage-tracking.md`,
  2026-06-03). Adrien declares his global stock (3 bed types + 3 towel types) in the new
  `/parametres/stock-blanchisserie` sub-page. A pure simulation engine
  (`server/src/utils/linenInventory.js`) walks day-by-day from today to the last reservation's
  endDate, modelling 4 buckets per type (`clean` / `inCirculation` / `dirty` / `atLaundry`)
  with the conservation invariant `clean + inCirculation + dirty + atLaundry = stock` asserted
  on every day. Pick-up on a laundry day runs BEFORE check-in (rule 6) so a same-day arrival
  is served by the freshly returned linen. Two new endpoints:
  - `GET /api/planning/linen-inventory` → per-laundry-day clean snapshot, consumed by
    `LaundryDayCard`'s new third block "Disponible après ce dépôt :" with red highlighting
    on negative values (rule 35).
  - `GET /api/dashboard/linen-shortage` → grouped-by-type shortage list (first date, max
    missing, impacted reservations) consumed by the new `<LinenShortageAlert />` mounted at the
    top of the Dashboard. Empty when no shortage; clickable reservation chips navigate to the
    reservation page.
  Six new columns on `app_settings` (`bedLinenStockSingle / Double / Baby`, `towelStock
  Large / Medium / Small`), all integer ≥ 0 capped at 999 by `validateLinenStockCount`. **Stock
  = 0 ⇒ "type not tracked"**: the simulation skips it and the UI omits any line for it (Planning
  3rd block, Dashboard alert) — keeps the surfaces clean for partially-tracked installs.
  53 new server tests pinning the engine (conservation, devis exclusion, property-default
  fallback, explicit-wins-over-default, bathroom qty sub-occupation factor, same-day pickup
  ordering, shortage detection + impacted reservations).
- **Per-property option defaults** (spec `weekly-bed-linen-tracking.md` §3.7, 2026-06-03).
  Adrien can declare, per logement, that one or more linen options are added by default on
  every NEW reservation for that property, optionally with the offered flag pre-set ("le
  linge est inclus dans le tarif"). New table `property_option_defaults(propertyId, optionId,
  offered)` decoupled from `property_options` (the availability filter remains untouched).
  Four new API endpoints under `/api/properties/:id/option-defaults` (GET / PUT / DELETE) +
  `/api/options/:id/property-defaults` (read-only mirror). Two UI surfaces per Adrien's UX
  choice: PropertyDetail card "Options ajoutées par défaut" with immediate-save switches
  (canonical edit) + OptionsPage section "Logements par défaut" listing the same data
  read-only when editing a linen option. ReservationPage auto-pre-populates `selectedOptions`
  on **new** reservation creation (and on property change mid-creation) using
  `GET /api/properties/:id/option-defaults`. Edit of an existing reservation NEVER re-applies
  defaults (rule 30 — historical bookings stay frozen). Soft-fails on the defaults fetch so a
  defaults outage never blocks the reservation flow. **Rule 35 follow-up**: when the operator
  toggles an option back ON on an existing reservation (remove → re-add), the `offered` flag
  is set from the property's default for that option (default `offered=true` → free, default
  `offered=false` → paid, no default → preserve historical state). The cache is refreshed via
  a useEffect watching `form.propertyId` so the contract is honoured on edit-load too.
- **Weekly bed-linen tracking on the Planning page** (spec
  `weekly-bed-linen-tracking.md`, 2026-06-02). Each laundry day (configurable weekday, default
  Tuesday) now surfaces a small card under the day header of the Planning view showing the
  number of sheet sets to bring (single + double + baby, summed across every checkout since the
  previous laundry day on reservations that include a linen-flagged option) and to pick up (the
  previous laundry day's drop-off). Both sides are independent — a quiet week renders nothing.
  - New per-option flag `countsAsBedLinen` (and `countsAsBathroomLinen` for the towels
    counterpart). Pure metadata — zero pricing impact. Both flags are **invisible in the UI**
    (the OptionsPage form does not show a control for them): the typed seeds + title-alias
    promotion guarantee the flags are set on the right rows automatically.
  - **Default "Linge de lit" option seeded at boot** — undeletable in the UI via
    `autoOptionType='bed_linen'` (same pattern as the early/late check-in options). The seed
    has three branches: idempotent skip when the typed row exists; **promote in place** when
    an existing option already carries `countsAsBedLinen=1` OR has a title in the short
    `KNOWN_TITLE_ALIASES` list (`'linge de lit'`, `'linge de lits'` — case-insensitive +
    trim-tolerant), so legacy prod rows are picked up transparently with no manual cleanup;
    fresh insert otherwise. The promotion keeps Adrien's name / price / description and just
    adds the `autoOptionType` marker + `countsAsBedLinen=1`. Same shape for the bathroom-linen
    seed with `KNOWN_TITLE_ALIASES = ['linge de toilette']`.
  - **Bathroom-linen tracking (towels) — §3.5.bis follow-up.** Strict mirror of the bed-linen
    feature: a second independent flag `countsAsBathroomLinen`, a default **"Linge de toilette"**
    seed (`autoOptionType = 'bathroom_linen'`, same non-destructive contract), and a second
    sub-line *"Serviettes: N grandes · N moyennes · N petites"* under the same "À apporter /
    À récupérer" headers in the LaundryDayCard. **The towel count SCALES by
    `reservation_options.quantity`** (asymmetric with bed-linen which ignores quantity) — the
    seed is `priceType = per_person` and the operator uses the quantity field as a
    sub-occupation factor (e.g. `0.6667` on a 3-person stay = "2 of 3 want towels").
  - **§3.5.ter — per-type linen configuration on the option.** Six new columns on `options`:
    `linenIncludesSingle / Double / Baby` (1/0, default 1 — drive 3 checkboxes shown in the
    option form when `countsAsBedLinen=1`) and `towelLargePerPerson / Medium / Small`
    (integers ≥ 0, defaults 1 / 0 / 1 — drive 3 number inputs shown when
    `countsAsBathroomLinen=1`). Bed-linen formula now gates each bed-type sum on its include
    flag; bathroom-linen formula becomes
    `ROUND(persons × Σ quantity × MAX(towel<Size>PerPerson))` per size. A multiplier at 0
    silences that size in the LaundryDayCard (rule 13.bis). Defaults preserve the previous
    "all bed types ON, 1 large + 1 small per person" semantic — no migration needed for
    existing installs.
  - New global setting `laundryWeekday` (0 = Sunday … 6 = Saturday, default 2 = Tuesday)
    configurable in *Paramètres → Linge & blanchisserie*.
  - New endpoint `GET /api/planning/laundry?from=…&to=…` returning every laundry-day occurrence
    in the range with its `dropOff` + `pickUp` payloads. The client filters silent days.
  - Server-side aggregation honours: `kind='reservation'` only, `offered=true` still counts,
    option `quantity` is ignored (1 reservation = 1 set per bed), multiple linen-flagged options
    on the same reservation still count once, window is `(L-7d, L]` (a check-out the laundry
    morning joins that day's batch).
- **Self-service email edit on `/account` with a persistent anti-lockout safety net** (spec
  `admin-account-management.md` follow-up #7, 2026-06-02). The "Mes informations" email field is
  now editable for every authenticated user — the bootstrap admin can replace the
  `admin@guestflow.local` seed with a real address (the same one that's used to log in). To make
  this safe given that the email IS the login identifier:
  - `PUT /api/users/me` accepts an optional `email` key — normalised, validated, unique-checked
    (`400 INVALID_EMAIL`, `409 EMAIL_ALREADY_EXISTS`). Same-value is a no-op. `roles` still
    stripped server-side (privilege guard unchanged).
  - `GET /api/users/me/email-status` now returns
    `{ myEmail, defaultStillUsed, mustVerifyNewEmail, emailChangedAt }`. `defaultStillUsed`
    drives the red highlight on the email field in SelfProfileSection when the operator is still
    on the seed; `mustVerifyNewEmail` drives the new persistent banner.
  - **`EmailVerifyBanner`** mounted in `AppShell` — visible on every page until the operator has
    logged out and logged back in once with the new email (closes the typo-then-logout lockout).
    Self-clearing: the login flow updates `lastLoginAt`, the banner detects it on the next poll
    and disappears. The CLI recovery command is documented in the README, not surfaced in the UI
    (the banner is visible to every role, not just the admin).
  - **`npm run reset-admin` recovery extended** — now handles the case where the operator
    changed their email and forgot it: the OLDEST admin row is renamed back to
    `admin@guestflow.local` instead of silently creating a second admin row. `emailChangedAt` is
    also cleared on reset so the recovered account doesn't show the verification banner.
- **Per-item routing to Complément à percevoir** (spec
  `force-item-to-complement.md`). The reservation form now exposes two layers of control over
  which payment bucket each line lands in:
  1. **Manual override** via a discreet `Compl.` checkbox on every option, resource and custom
     option in the reservation editor, plus a `Taxe de séjour en complément` switch in the
     Finance card. When ON, the line (or the tax) bypasses the auto deposit/balance split and
     lives 100 % in the Complément entry — both in the live PricingSummary (italic gray
     `compl.` chip next to the libellé) and in the accounting export.
  2. **Per-line per-bucket snapshots** captured on every `depositPaid` / `balancePaid` 0→1
     flip — `acompteContribTtc` + `soldeContribTtc` on each option / resource / custom-option
     row, plus `accommodation*ContribTtc` / `touristTax*ContribTtc` on the reservation row.
     These freeze the exact attribution of each encaissement at its moment of capture, so the
     monthly accounting journal keeps reading the original numbers even if a line's price
     grows afterwards. Conservation is asserted inside a transaction: if the sum of contribs
     ≠ the encaissement amount within ±0.01 €, the capture rolls back together with the
     payment flip. The accounting model reads the contribs directly; when a reservation has no
     contribs (pre-feature data), it falls back to the historic pro-rating logic so existing
     exports stay byte-identical.
  Wired through:
  - 14 new DB columns added via the existing idempotent ALTER-pattern in `database.js`
    (4 forced flags + 6 per-line per-bucket contribs + 4 reservation-level per-bucket contribs).
  - A new helper `server/src/utils/forceItemContribsCapture.js` driving the capture, the
    conservation invariant assertion and the un-flip clearing.
  - The pricing engine (`server/src/utils/pricing.js`) subtracts forced lines + a
    complement-routed tax from `preArrivalAmount` and returns per-line `inComplement` /
    contribs in `quote.optionLines[i]` / `quote.resourceLines[i]` so the client can render the
    split.
  - `accountingModel.buildEntry` reads per-line contribs to populate exact per-bucket TTCs
    per entry kind; legacy reservations keep the pro-rating fallback.
  - Client: form state + 4 payload-build sites in `ReservationPage.js`, Compl. checkbox in
    `ExtrasSection.js`, tax Switch in `FinanceSection.js`, line-duplication logic + chip in
    `PricingSummary.js`. The chip styling per spec §6.2 (italic gray outlined chip,
    `compl.` label, 18 px height).
  Tests: 37 new cases across 3 files — `pricing-force-and-snapshot` (15), `payment-contrib-
  capture` (13), `accounting-per-line-contribs` (9). Existing 530+ tests stay green; in
  particular the legacy-fallback test pins the accounting export at byte-identical output for
  any reservation with NULL contribs.
  Migration note: idempotent ALTER TABLE for every new column. No existing data touched. New
  contribs columns default to NULL on every row; the accounting model treats "all NULL" as
  "legacy mode" → no behavioural change for existing reservations until they receive a fresh
  payment flip under the new code.
  **Follow-up on 2026-06-01 (Adrien feedback):**
  - Auto-options (arrivée anticipée / départ tardif) can now also be routed to Complément via
    the same `Compl.` checkbox in the editor. Wired through a new `autoOptionsInComplement`
    array on the form / payload / engine (auto-options aren't in `selectedOptions`, so they
    need a parallel channel). The engine writes their `inComplement` to `reservation_options`
    on save; loads back from there. Backward-compat: a locked snapshot with `inComplement = 1`
    keeps the routing even without the array.
  - The PricingSummary chip is now **clickable** — the user can flip a line in/out of
    Complément directly from the summary, mirroring the FinanceSection checkbox. Two states:
    bold outlined `compl.` when active, faded `+ compl.` when inactive (discoverable). The
    `delta` row of a split (post-payment growth) stays read-only — flipping it would break
    conservation against the encaissements already recorded. Same for the tourist-tax row —
    the chip there mirrors the Switch in FinanceSection.
- **Per-reservation "Désactiver l'acompte" toggle** (spec
  `disable-deposit-per-reservation.md`). A new `Switch` next to the "Acompte" title in
  `ReservationPage → FinanceSection` lets the admin declare that a given reservation
  has no deposit concept at all — typical case: bookings where the platform
  (Airbnb / Booking) collects the deposit on the owner's behalf and it never transits
  through the owner's accounts. When ON, the pricing engine collapses `depositAmount`
  to 0, `balanceAmount` absorbs the whole pre-arrival total, and the controller
  force-zeroes `depositPaid` + `depositPaidDate` before persisting. Net result for the
  accountant: the reservation produces **one journal entry** (the balance) instead of
  two — the existing accounting export logic at
  [accountingModel.js:54-56](server/src/models/accountingModel.js#L54-L56) emits a
  deposit row only when `depositPaid=1`, so no extra accounting code was needed; the
  upstream pipeline does all the work.
  Wired through:
  - New column `reservations.depositDisabled INTEGER NOT NULL DEFAULT 0` added via the
    existing `if (!cols.includes(...))` migration pattern in `database.js`. Default 0
    for every existing reservation, so behaviour is opt-in per reservation.
  - `reservationsModel.insertReservation` + `updateReservation` carry the column;
    `getAuditSnapshotFromDb` includes it so toggle changes show up in
    `reservation_history` like any other field edit. `reservationAudit` declares the
    label `Acompte désactivé` so the history viewer renders it readably.
  - `pricing.js` (`calculateReservationQuote`): when `depositDisabled` is truthy,
    short-circuit `resolvedDepositAmount = 0` + `resolvedBalanceAmount =
    preArrivalAmount` + `depositDueDate = null`. The branch sits BEFORE the existing
    `depositPaid/balancePaid` ladder so the flag always wins. Critical: this means the
    toggle survives every recompute — the previous design idea ("just mutate
    `depositAmount=0` in the body") was rejected because the engine would re-derive
    `autoDepositAmount = preArrivalAmount × depositPercent / 100` on the next save and
    silently restore the deposit.
  - `reservationsController.update` + `.create`: read `req.body.depositDisabled`, pass
    the flag to `calculateReservationQuote`, and on `update` build a derived
    `modelPayload` that force-zeroes `depositPaid` + `depositPaidDate` whenever the
    flag is ON. `depositDisabled` is also added to the 14-field past-lock allowlist
    so an admin can flip it on a past reservation (typical retroactive correction
    after spotting a platform booking that had been treated as direct).
  - `FinanceSection.js` renders a small `Switch` next to the "Acompte" title. OFF =
    standard deposit UI as today. ON = the entire deposit block (montant +
    échéance + bouton "Marquer payé" + date paiement) collapses to a single muted line
    *"Acompte désactivé — ajouté au solde."* The Switch stays visible for re-toggle.
    The Solde block is unchanged visually; its amount is just higher because the
    engine has already consolidated the split.
  - `ReservationPage.js`: `depositDisabled` added to the form state, the live
    `formSnapshot` memo deps, the 4 payload-build sites (calc preview ×3 + final
    save), and the load-from-server step (`res.depositDisabled → form`). The final
    save also force-zeroes `depositPaid` / `depositPaidDate` client-side when the
    toggle is ON — server enforces the same; the client mirror keeps the UI
    consistent immediately.
  **Lossiness on flip-back** (documented in the spec, Adrien's call 2026-06-01):
  flipping ON → OFF doesn't restore the original deposit value. The engine recomputes
  from `property.depositPercent` — same as for a fresh reservation. Acceptable for the
  platform-handles-deposit use case where the original split was irrelevant anyway.
  Tests: 7 new cases in `pricing-deposit-disabled.unit.test.js` (default regression,
  ON collapses deposit/absorbs balance, boolean variant accepted, survives repeated
  recompute calls, depositPercent=0 edge case, flag wins over a stale `depositPaid=true`,
  every falsy variant is a no-op). All 7 pass at first run.
  **Follow-up on 2026-06-01 (Adrien feedback):** the toggle was visible in
  `FinanceSection` but the rest of the UI kept showing "Acompte: 0€ Dû [null]" or
  "Acompte non payé" for depositDisabled reservations — visually inconsistent with
  the toggle's intent. Patched the four remaining surfaces:
  - `PricingSummary` (the recap card next to the reservation form): the Acompte row
    now renders an italic muted `Désactivé (ajouté au solde)` instead of `0.00€`,
    and the due-date caption + "Acompte payé" chip are hidden.
  - `Dashboard.js` line 248 status line: the `Acompte NON` part now reads `OK` when
    `r.depositDisabled` is on — there's nothing to chase. The Solde part is
    unchanged.
  - `FinancePage.js` projection table (line ~195): the Acompte cell now shows
    `Désactivé` italicised instead of `0€ + chip "Dû [null date]"`.
  - `FinancePage.js` pending-payments table (line ~319): the Acompte cell now shows
    `Désactivé` instead of the unchecked checkbox + `0€` + null due-date.
  - `FinancePage.js` summary chip line (line ~433): the per-reservation chip row
    renders `Acompte désactivé` (italic) instead of `Acompte non payé`.
  Server propagation: `financeModel.getProjection` now includes `depositDisabled` in
  the per-reservation detail it returns (the projection used to omit the flag, so
  the projection table didn't see it). All other endpoints already passed the column
  through via the existing `SELECT r.*` patterns.
- **Admin-only escape hatch for editing past reservations** (spec
  `admin-unlock-past-reservations.md`). The server-side lock that gates `PUT
  /api/reservations/:id` to a 14-field allowlist once `startDate <= today`, and the
  one that returns 403 on `DELETE /api/reservations/:id` once `endDate < today`, both
  drop to a no-op when the new `Paramètres → Réservations passées` toggle is ON. OFF
  by default — every existing install and every fresh deploy keeps the current
  behaviour. Wired through:
  - A new boolean column `app_settings.allowEditPastReservations`
    (`INTEGER NOT NULL DEFAULT 0`) added via the existing idempotent
    `tryAddAppSettingsCol` helper in `database.js`.
  - A new helper `settingsModel.allowEditPastReservations()` returning a boolean; both
    lock check sites in `reservationsController.update` and `.remove` now read it
    before applying their guard.
  - A new `reservations` group in the GET/PUT settings payload — exposed verbatim by
    `settingsResponse.shapeResponse` and accepted by `settingsController.updateSettings`
    via `RESERVATIONS_FIELDS` + `BOOLEAN_INT_COLUMNS` (the same INTEGER coercion path
    that already handles `smtpSecure`).
  - A new client component `SettingsReservationLockSection.js` (Card → Stack → h6 →
    caption → Switch, mirrors `SettingsVatSection`'s shape) mounted in `SettingsPage`
    between the VAT and Google Calendar cards.
  - In `ReservationPage.js`, the existing `setExistingReservationLocked` call now also
    consults the setting (`api.getSettings()` is loaded in parallel with the reservation
    itself); when ON, `isReservationLocked` is `false`, so the banner, the opacity / no-
    pointer-events grey-out on Stay+Notes, and the Delete-button disabling all
    short-circuit on their existing checks. **No new visual indicator on
    ReservationPage when ON** (Adrien's choice, 2026-06-01) — the toggle state lives
    only in Paramètres.
  - **Follow-up on 2026-06-01 (Adrien feedback):** a third lock surfaced during the
    first test, in `reservationsModel.validateAvailability` (line ~269), which hard-
    rejected any payload with `startDate < today` and `'Impossible de réserver dans le
    passé.'` That guard fires inside both create and update flows, so even with the
    controller-level lock lifted by the toggle, editing a past reservation that kept
    its (past) startDate still failed. Fixed: `validateAvailability` gains an 8th
    `options = {}` parameter; the past-date guard is now
    `if (startDate < today && !options.allowPastDates)`. Both controller call sites
    pass `{ allowPastDates: settingsModel.allowEditPastReservations() }`. Overlap /
    capacity / closure checks are unchanged. Spec §1, §3.1 + §3.5, and §4.1 updated to
    reflect three lock sites instead of two.
  Restricted to admin: settings endpoints are already admin-gated by
  `enforceRoleAccess`, so an accountant never sees the card or can write the column.
  Tests: 5 new cases in `settings-model.unit.test.js` (default value, round-trip,
  coercion table, preservation through unrelated upserts). Controller-side coverage
  is deliberately scoped to the model helper — the boolean composition
  `isPast && !allowEdit` in the controller is a 2-line change and the helper is
  fully exercised at the model level; a controller integration test would require
  refactoring for DI (out of scope for this small change).
- **Let's Encrypt cert via Freebox port-forward + HTTP-01** (`server/scripts/issue-letsencrypt-cert-http01.sh`).
  The path Adrien's prod actually uses to make `https://<your-app>.<your-domain>` reach the Pi
  with a publicly-trusted cert (no browser warning) and a hands-off auto-renewal — without
  migrating DNS hosting (Squarespace stays as registrar + DNS host). The architecture is a chain
  of three boring steps: a CNAME `guestflow → <your-freebox-dyndns>.freeboxos.com` at Squarespace, two
  Freebox port-forwards (WAN 80 → Pi:80 for ACME, WAN 443 → Pi:4000 for HTTPS), and a single
  acme.sh standalone invocation on the Pi. acme.sh's daily cron re-issues at the 60-day mark,
  briefly re-binds port 80 to answer the ACME challenge, drops the renewed fullchain into
  `~/guestflow/certs/server.{crt,key}`, and triggers `pm2 restart guestflow` via `--reloadcmd`.
  The script defensively pre-flights (cert + key file paths, root requirement for port 80,
  port-busy check via ss / netstat, FQDN format) and surfaces a self-contained troubleshooting
  cheatsheet on failure (DNS propagation, Freebox forward, ISP port-80 blocking, staging fallback).
  README §HTTPS gets a full operator walkthrough — DHCP reservation pinning the Pi at
  <your-pi-lan-ip>, the exact Freebox port-forwarding table, the `dig`-based DNS verification, and
  caveats (CNAME chain self-updates via Free's DDNS so the dynamic public IP is a non-issue;
  hostname-only access since the cert SAN is the FQDN). Complements the earlier
  `feat/prod-https-self-signed` (still ships the script + behaviour for offline / LAN-only
  deploys) and supersedes the abandoned `feat/letsencrypt-cert-via-cloudflare` branch (the
  Cloudflare migration was a heavier path Adrien chose not to take).
- **Dynamic favicon from the company logo (works in dev AND prod).** When the admin has
  uploaded a logo via Settings → *Informations sur votre activité*, the browser tab favicon
  becomes that logo on every page. Two cooperating layers:
  - **Server-side middleware** (`server/src/middleware/dynamicFavicon.js`, mounted BEFORE
    `express.static(clientBuildDir)` in `index.js`) serves the logo on `/favicon.ico` AND
    `/favicon.svg` whenever the page is served by Node — covers the production build, bookmarks,
    initial tab load, and any client that ignores JS. Path-safety pinned by 7 traversal test
    cases (`/etc/passwd`, `..`, URL-encoded payloads, etc. all caught), and transient
    `settingsModel.read()` failures (SQLITE_BUSY during a hot migration) are swallowed → the
    favicon endpoint never turns into a 500. 5-minute `Cache-Control`.
  - **Client-side hook** (`client/src/hooks/useDynamicFavicon.js` + `utils/setFavicon.js`)
    fetches `/api/settings` on AppShell mount + every user change and rewrites the document's
    `<link rel="icon">` directly. **This is what makes the favicon update in DEV** (CRA's
    :3000 dev server serves `public/favicon.ico` from disk and never proxies it to Node, so the
    server middleware can't fire there), and it also defeats the browser's aggressive favicon
    cache via a `?v=<updatedAt>` buster on the href. `SettingsPage.handleUploadLogo` /
    `handleDeleteLogo` push a new icon directly via `setFavicon` after the API resolves, so the
    tab updates the very second the upload completes — no reload needed. The setter strips
    every prior `<link rel~="icon">` so Firefox (which picks the FIRST declaration) honours the
    dynamic one, and it sets the correct `type` attribute from the extension. 23 unit tests
    across `setFavicon.test.js` (idempotency, default-restore, cache buster, MIME mapping,
    null-doc no-op, etc.) and `useDynamicFavicon.test.js` (initial fetch, no-logo restore,
    silent failure on pre-login 401, refresh on key change, stale-fetch-after-unmount guard).
  Result: drop in your logo via Settings, the tab favicon updates immediately in dev, and the
  next prod deploy serves it on `/favicon.ico` for every visitor including new tabs and
  bookmarks.
- **Self-service profile editor on `/account`** (spec `admin-account-management.md` follow-up #6).
  A new "Mes informations" card sits **above** "Mon mot de passe" and lets every authenticated
  user (admin or accountant) edit their own `firstName`, `lastName`, `companyName` and `notes`.
  Email stays locked (same rule as the admin form in edit mode). **Roles are NOT exposed
  anywhere** — neither in the UI nor accepted by the server. The new endpoint
  `PUT /api/users/me` deliberately omits both `roles` and `email` from the model call so an
  authenticated user cannot grant themselves admin via a hand-rolled payload (privilege guard,
  asserted by 3 dedicated unit tests). On a successful save the page triggers `useAuth().refresh()`
  so the sidebar + dialogs pick up the new name immediately. Field-level server errors
  (`{ field, detail }`) land under the matching input; generic errors fall to the page snackbar.
  Tests: 6 new server cases (`users-controller`), 7 new client cases (`SelfProfileSection`), and
  4 new page cases (`UserManagementPage`). Full suite green at 63 / 63 server + 37 / 37 client.
- **Test coverage for the Gestion utilisateur feature** (Adrien feedback 2026-05-30):
  - **Server** (`server/src/tests/`): new `settings-controller-smtp-password.unit.test.js`
    (7 cases on the password whitespace strip — Gmail 4×4, tabs/newlines, no-whitespace
    pass-through, empty/null clear, absent preserve, whitespace-only → clear); extended
    `email-templates.unit.test.js` (every template signs with `fromName` + carries the
    auto-generated notice + falls back to GuestFlow); extended `users-controller.unit.test.js`
    (`fromName` flows from `settingsModel.decryptedSmtpSettings()` to the welcome + reset
    templates). All M3 server suites: 88 / 88 green.
  - **Client** (`client/src/`): new Jest + RTL tests — `constants/__tests__/roles.test.js`
    (6 cases on `ROLES` / `roleLabel` / `userHasRole` including the legacy `role` string
    back-compat shim and array-wins-over-string precedence); `pages/__tests__/UserManagementPage.test.js`
    (6 cases on role-gated section visibility, listUsers fetch gating, multi-role admin+accountant,
    null user, listUsers failure surfaced as Alert); `components/__tests__/AccountFormDialog.test.js`
    (5 cases on email lock in edit, self-protection of own admin role, fieldErrors landing,
    submit payload shape). 17 / 17 client tests green.
- **Admin account management — unified "Gestion utilisateur" page** (spec
  `admin-account-management.md`). One page at `/account` (sidebar entry "Gestion utilisateur",
  available to every authenticated role). Top section "Mon mot de passe" lets the current user
  change their own password (same forced-first-login redirect-to-login flow as before). For admins,
  a second section "Gestion des comptes" lists every user with full CRUD: create with first/last
  name, email, multi-role (admin + accountant via a multi-select), optional company + free-form
  note; edit; reset password; soft delete (deactivate) and hard delete (only when the user has
  never logged in). Temporary passwords are generated server-side and **emailed via SMTP** — never
  displayed or logged. The flow uses an "email first, persist second" ordering so a failed email
  never leaves a half-created account behind. Self-protection guards on both client and server:
  cannot delete self, cannot remove own `admin` role, cannot reset own password from the admin
  table (use the "Mon mot de passe" section on the same page). A "last admin" guard rejects any
  action that would leave zero active admins (`400 LAST_ADMIN`). The legacy paths
  `/settings/password` and `/comptes` redirect to `/account`; the `Paramètres > Mot de passe`
  submenu and the standalone `Comptes` sidebar entry have been removed.
- **Forced first-login re-authentication.** When a user changes the temporary password they
  received by email, the server now **destroys the session** and the client redirects to
  `/login?reason=password-changed` with a one-shot snackbar. Voluntary password changes from
  `/settings/password` (when `mustChangePassword` was already cleared) keep the session active —
  unchanged UX.
- **SMTP configuration in `/parametres`** (`Envoi d'emails (SMTP)` card). Fields: host, port,
  STARTTLS/TLS implicit, username, password (encrypted at rest with AES-256-GCM, masked on read
  via `passwordSet: boolean`), `fromEmail`, `fromName`, `publicUrl` (used in the welcome email).
  "Envoyer un mail de test" button hits `POST /api/settings/smtp-test` which dispatches an
  "Email de test GuestFlow" to the current admin's address; the response detail surfaces transport
  errors verbatim for diagnosing creds.
- **Multi-role users.** The single `users.role` column is replaced by a `user_roles(userId, role)`
  join table with `ON DELETE CASCADE`. A user holds an array `roles` everywhere (safe shape,
  session, JWT-like payload). The middleware (`enforceRoleAccess`) and the client now read from
  this array; combined `admin + accountant` always wins as admin. `server/src/constants/roles.js`
  is the new single source of truth (mirrored client-side as `client/src/constants/roles.js`).
- **Shared `MonthYearPicker` component** (`client/src/components/MonthYearPicker.js`). Single source
  of truth for the month + year selection card, with optional `description` caption,
  `maxMonth = 'YYYY-MM'` to disable forward months, and `helperText` under the Mois field. Exposes
  `toYearMonth({month,year})` / `fromYearMonth('YYYY-MM')` helpers so callers that hit endpoints
  expecting the string format (tourist tax) can convert without owning the logic. Now used by
  `/comptabilite` and `/finance/tourist-tax` — both pages look and read the same.
- **Per-platform tourist tax collection** (spec `per-platform-tourist-tax-collection.md`).
  Each iCal source now carries a **`collectsTouristTax`** flag (default `1`, mirrors the previous
  hardcoded "non-direct = platform collects" rule). The pricing engine resolves it per reservation:
  direct → owner always collects; non-direct → look up the property's iCal source for that platform
  key (case-insensitive), follow its flag; no matching source → default to "collects" (legacy
  safe). The **Suivi taxe de séjour** extraction now lists direct bookings **plus** non-direct
  bookings whose platform was explicitly switched to "owner collects" — coherent with what's
  charged on the quote. New UI: a `Switch` "La plateforme collecte la taxe de séjour" under the
  iCal source form on the property page, plus a "Taxe collectée" column (`Plateforme` / `Vous`
  chip) in the sources table. Unit tests: `pricing-tourist-tax-platform-collection` (6 cases).
  Full server suite green at 446.
- **Reservation: 3rd payment slot "Complément à percevoir"** (spec
  `accountant-accounting-export.md`, rule 28). When the deposit and the balance are marked paid and
  the total stay TTC has *since* grown — typical case: options or extras added after the payments
  were recorded — the pricing engine now surfaces the leftover as `complementAmount =
  max(0, totalStayPrice − depositAmount − balanceAmount)`. The FinanceSection renders a 3rd block
  (orange-tinted) under Solde with a single "Marquer complément payé" button + a "Payé le" date,
  visible **only** when the complement is > 0. Once paid the amount is frozen in the DB like
  deposit/balance — the engine never erodes received money. Typically settled at end of stay for
  on-site extras. The accounting export treats it as a 3rd encaissement type alongside deposit and
  balance (same balanced double-entry shape, dated at `complementPaidDate`). Migration backfills
  the column on existing fully-paid reservations so any silent gap (e.g. production res #12087:
  240 € unbilled) becomes immediately visible. Unit tests: `pricing-complement` (7). Full suite
  green at 440. Also fixes a quiet inaccuracy: the export now pro-rates against `totalStayPrice`
  (= finalPrice + tourist tax) instead of `finalPrice`, so D + B + C = 100 % exactly.
- **Accountant access + monthly accounting CSV export** (spec
  `accountant-accounting-export.md`, PR 3 — closes the feature):
  - New **`accountant`** user role and a dedicated **`/comptabilite`** page (nested under "Suivi
    financier" in the admin sidebar). The accountant logs in, picks a month + year, downloads the
    sales CSV, and changes their own password — and can do **nothing else** (read-only by construction).
  - **Sales CSV** (`GET /api/accounting/sales.csv?month=&year=`) — one row per double-entry journal
    line, balanced: client auxiliary account `C<NAME>` debited TTC, revenue accounts (`70600000` /
    `70600010` / `70601000`) credited HT pro-rated per encaissement, VAT accounts (`44571100` /
    `44571200`) credited per rate. One entry **per encaissement** (deposit or balance) whose
    `depositPaidDate` / `balancePaidDate` falls in the month, so a reservation paid across two months
    appears in both. Caution and tourist tax are excluded; `kind='devis'` rows never exported.
    Trailing info columns (`Plateforme`, `Prix payé client`, `Commission`) carry the platform data on
    the debit row only. **Format:** `;` separator, UTF-8 BOM, comma decimals, FR-Excel friendly.
  - **Platform commissions preview** (`GET /api/accounting/platforms?month=&year=`) — JSON used by
    the page table.
  - **Turnover basis = net** (the owner-received `finalPrice`) — chosen as the simple default; the
    brut + commission appear only in info columns. One-line switch in
    `constants/accounting.js::RECOGNISE_REVENUE_ON` when the accountant's example CSV arrives.
  - **Role enforcement** — new `middleware/enforceRoleAccess.js` (fail-closed): accountants reach
    only `GET /api/accounting/*` + self routes (`me`, `logout`, `change-password`, `version`); every
    other endpoint returns **`403 FORBIDDEN_ROLE`**. Admin keeps full access.
  - **Admin can create / reset the accountant** from **Paramètres → Accès comptable** (new
    `SettingsAccountantAccessSection`). The accountant must change the temporary password on first
    login (reuses `mustChangePassword`).
  - **Client account format:** `C` + first 6 chars of the last name, uppercased, accent-stripped,
    padded with `X` if shorter — a common French convention. Trivially tunable in `accounting.js`.
  - **Visual journal preview** above the platforms table — one card per encaissement mirroring
    exactly what will be in the CSV, with the per-line account number paired with its human label
    (`Location gîte`, `TVA 10 %`, `Compte client`…), coloured by type (client/amber, revenue/green,
    VAT/blue), balanced badge per card and `Tout équilibré` chip in the header. Backed by a new
    `GET /api/accounting/sales` JSON endpoint (strict mirror of the CSV via
    `buildStructuredEntries`). For **admin only**, the client name is a link to the reservation file
    (accountant sees plain text).
  - **Dedicated change-password page** at `/settings/password`, accessible to every authenticated
    role (admin and accountant). Replaces the previous duplicate "Sécurité" cards on `SettingsPage`
    and `AccountingPage`. Admin sees a "Mot de passe" sub-item at the bottom of the Paramètres
    group; accountant has a minimal sidebar (Comptabilité, Mot de passe, Se déconnecter) and is
    client-side-redirected to `/comptabilite` from anywhere outside the two allowed paths.
  - New files: `constants/accounting.js`, `middleware/enforceRoleAccess.js`, `models/accountingModel.js`,
    `models/usersModel.js` (extended), `controllers/{accountingController, usersController}.js`,
    `routes/{accounting, users}.js`, `utils/{csv, accountingExport}.js`,
    `pages/AccountingPage.js`, `pages/ChangePasswordPage.js`,
    `components/SettingsAccountantAccessSection.js`.
  - Unit tests: `csv` (6), `accounting-export` (19), `enforce-role-access` (8), `users-model-admin` (7) —
    full server suite green (433).
- **Reservation payment dates + platform gross / commission** (spec
  `accountant-accounting-export.md`, PR 2): each reservation now records the **real encaissement date**
  for the deposit and the balance (`depositPaidDate`, `balancePaidDate`) — defaulted to today when the
  user marks paid, editable in the FinanceSection ("Payé le"), cleared on un-pay. For
  platform-sourced bookings, a new **"Prix payé par le client"** field (`clientGrossAmount`) captures
  the TTC amount the guest paid the platform; the **commission** is derived (`gross − finalPrice`,
  clamped at 0) and served alongside reservations as `commissionAmount`. Both the gross field and the
  commission caption are **hidden** for direct bookings. The write boundary rejects a gross below the
  net (`400 GROSS_BELOW_NET`). Unit tests: `client-gross-amount` (7), `reservations-commission` (7).
  Foundation for the monthly accounting CSV (PR 3).
- **iCal import — cross-platform de-duplication** (`propertyIcalModel.syncSource`): the same booking
  appearing in two platforms' feeds (same dates + guest name, different source + UID) now maps to the one
  existing reservation instead of creating a duplicate. Stale removal is cross-source-safe — a shared
  booking is only deleted once **every** feed drops it. Combined with the existing UID / per-source-fallback
  matching and the `icalSyncLocked` guard, a re-import never duplicates or overwrites a (user-modified)
  reservation. New `reservations.icalOriginalSummary` column stores the authoritative original guest name
  at import time (hidden from the frontend), so the date-scan legacy match stays reliable even after the
  user renames the client or edits the notes — instead of re-parsing the fragile `Résumé:` notes line.
  Guards: `property-ical-dedup.unit.test.js` (7).
  - **Migration:** `ALTER TABLE reservations ADD COLUMN icalOriginalSummary TEXT`; existing iCal rows are
    best-effort backfilled from their notes' `Résumé:` line.
- **Server-owned payment status** — new `utils/paymentStatus.js` (`computePaymentStatus`) is the single
  authority for `remainingDue` / `paymentComplete` / `depositOverdue` / `balanceOverdue` / `overdueAmount` /
  `oldestDueDate`, replacing two divergent client `getRemainingDue` copies. New
  `GET /api/finance/operational` returns the whole "Suivi opérationnel" section ready to render
  (overdue sorted + count + total, pending list, flat upcoming with `nights`). Reservation list + detail
  payloads now carry `remainingDue` + `paymentComplete`. Unit tests: `payment-status` (8), `finance-model` (4).
- **Server-side French public holidays** — new `GET /api/public-holidays?years=2025,2026` endpoint
  (`utils/frenchHolidays.js` Easter computation → `[{ date, label }]`, validated `?years=`, auth-gated).
  The calendar and the pricing-seasons page now **fetch** their "férié" markers instead of computing
  them client-side. Unit tests: `french-holidays` (5).
- **Show/hide password toggle** — new reusable `PasswordField` component (MUI TextField + eye
  adornment) used on the login screen and the change-password form (forced first-login change +
  Settings). Lets the user verify what they type, which notably surfaces browser-autofilled values.
- **Admin account recovery** — `cd server && npm run reset-admin` restores the default admin
  (`admin@guestflow.local` / `ChangeMe!2026`) with a forced password change and clears sessions, for
  when the password is lost (no manual DB editing). Backed by `usersModel.resetAdminToDefault()`
  (recreates the admin if missing) + unit tests. The admin password already persists across restarts
  (the seed only runs when the `users` table is empty).
- **Security hardening — headers, rate limiting, uploads, validation** (Bloc S PR 2, spec
  `security-hardening.md`):
  - **HTTP security headers** via `helmet`, including a CSP tuned for the SPA
    (`script-src 'self'` thanks to `INLINE_RUNTIME_CHUNK=false`; `style-src`/`font-src` allow MUI inline
    styles + Google Fonts; `img-src` allows uploaded images). Verified against a production build.
  - **Rate limiting** (`express-rate-limit`): login 10 failed/15 min/IP, global API 3000/15 min/IP
    (`429`), env-configurable; public iCal export exempt. Replaces PR 1's minimal throttle.
  - **Upload hardening**: document upload gains a 10 MB limit + extension/MIME allowlist; logo extension
    is whitelisted; file deletion is path-contained (`safeUploadPath`). New pure util `utils/uploadSafety.js`.
  - **Money/percentage validation at write boundaries**: reservations `POST`/`PUT`/`PATCH payment` and
    devis `POST`/`PUT` reject negative/NaN/out-of-range values (`400`) before any DB write
    (resourceBookings computes its price server-side, nothing to validate).
  - New deps: `helmet`, `express-rate-limit`. Unit tests: `upload-safety` (6). Full suite green (247).
- **Security foundation — authentication + credential encryption** (Bloc S PR 1, spec
  `security-auth-encryption.md`):
  - **All `/api` routes now require a logged-in session** (fail-closed in `index.js`), except
    `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`, the public
    `GET /api/ical/export/:token` feed, and `GET /api/version`.
  - Server-side sessions (`express-session` + `better-sqlite3-session-store`) via an httpOnly,
    `sameSite=lax`, prod-`secure` cookie (30-day sliding); password hashing with `scrypt` (no new crypto
    dep). New `users` table (multi-user-ready, `role` default `admin`).
  - **Default admin + forced first-login password change**: seeded `admin@guestflow.local` /
    `ChangeMe!2026` with `mustChangePassword`; the default password only opens the "set password" screen
    (other routes return `403 PASSWORD_CHANGE_REQUIRED`). Documented in the README.
  - **Google credentials encrypted at rest** (AES-256-GCM) in `settingsModel`, key auto-generated into
    `server/.env.local`; transparent one-time boot migration of legacy cleartext values.
  - Client: `LoginPage`, `useAuth` context (gates the app), forced password-change screen, "Se
    déconnecter" in the sidebar, "Sécurité → Changer le mot de passe" in Settings; `api.js` sends the
    session cookie and redirects to login on 401. Minimal login throttle (full rate limiting in PR 2).
  - New server files: `utils/encryption.js`, `utils/localEnv.js`, `utils/passwordHash.js`,
    `models/usersModel.js`, `middleware/requireAuth.js`, `controllers/authController.js`,
    `routes/auth.js`, `constants/authDefaults.js`.
  - Unit tests (+28): `encryption`, `password-hash`, `users-model`, `require-auth`, `auth-controller`,
    `settings-model-encryption`. Full suite green (241).
- **Pricing engine — server-authoritative, thin client** (Bloc 2, spec `pricing-engine-thin-client.md`):
  - Quote now returns `engineFinalPrice` (engine-computed price ignoring any manual override) and
    `priceOverridden`, so the UI shows the engine price struck through with the manual price in green.
    The manual price (`customPrice`) overrides the **accommodation** amount and drives the accommodation
    VAT base; options/resources add on top.
  - New `server/src/utils/financeValidation.js` (`validateMoneyAmount`, `validatePercentage`,
    `validateFinanceInputs`) enforced at `POST /api/reservations/calculate-price` (rejects negative/NaN
    amounts and out-of-range percentages with `400 NEGATIVE_AMOUNT|NOT_A_NUMBER|INVALID_PERCENTAGE`).
  - Option/resource summary lines are returned in display order (by title / name) instead of insertion
    order; custom options keep their input order last.
  - Unit tests: `finance-validation.unit.test.js` (6 cases), `pricing-offered-engine.unit.test.js`
    (6 cases). Full suite green (213).
- **School holidays** redesigned with auto-sync + Gantt timeline (spec `school-holidays.md`):
  - Page `/school-holidays` rebuilt as a **Gantt-style annual timeline**: one card per French school year (Sept → Aug), 12-month axis, 3 stacked zone lanes (A/B/C) with colored bands per period. Click a band → edit dialog.
  - **Auto-sync from `data.education.gouv.fr`** ([fr-en-calendrier-scolaire](https://data.education.gouv.fr/explore/dataset/fr-en-calendrier-scolaire/)) via Node's built-in `fetch` (no new dependency). User-configurable interval (default 60 d, range 1–365) and horizon (default 24 months, range 1–60). Scheduling is a 1-hour tick that re-reads the config from DB on every fire — settings changes take effect without a restart.
  - **Lock semantics** (per user choice "Manuel verrouille auto"): editing an auto-imported row sets `isLocked = 1`, the sync engine then skips it. A "Réactiver la mise à jour automatique" button in the edit dialog flips it back.
  - **Manual sync trigger** + **settings gear** on the page (banner + `PageActionBar` icon).
  - Full MVC backend: `routes/schoolHolidays.js` (thin), `controllers/schoolHolidaysController.js`, `models/schoolHolidaysModel.js` (factory), `utils/schoolHolidaysValidation.js`, `utils/schoolHolidaysSync.js`, `utils/educationGouvClient.js`.
  - New client components: `SchoolHolidaysTimeline`, `SchoolYearStrip`, `SchoolHolidayBand`, `SchoolHolidaysSyncBanner`, `SchoolHolidaysSyncSettingsDialog`. New `client/src/constants/schoolHolidayZoneColors.js` is the single source of truth for the zone color palette. New util `client/src/utils/schoolYear.js` groups periods by school year.
  - Unit tests: `school-holidays-validation.unit.test.js` (14 cases), `school-holidays-model.unit.test.js` (15 cases), `school-holidays-sync.unit.test.js` (10 cases) — all green.
- **Establishment closures** feature — revives orphan code into a working flow:
  - Top-level sidebar entry "Fermetures" → CRUD page at `/establishment-closures` built around the shared `PageActionBar` + `TableCard` + `FormDialog`.
  - Per-property + global scoping (`propertyId IS NULL` = blocks all logements, `propertyId = X` = blocks only logement X).
  - Server-side overlap detection: reservations conflicting with a closure return `409 CLOSURE_COVERS_DATE`; competing closures return `409 CLOSURE_OVERLAP`.
  - Calendar visualization: closed days render as gray-striped bands with the closure label, tooltip showing `<label> — du <start> au <end>`. Drag-create on closed days is auto-blocked because `getOccupiedDates` now appends closure dates.
  - Full MVC backend: `routes/establishmentClosures.js` (thin), `controllers/establishmentClosuresController.js`, `models/establishmentClosuresModel.js` (factory), `utils/establishmentClosuresValidation.js`.
  - New schema: `establishment_closures` table + `idx_establishment_closures_propertyId_dates` (added to the DB-hygiene index catalog).
  - New client util `utils/closureCalendar.js` (`expandClosuresToDates`, `getClosureForDate`).
  - Unit tests: `establishment-closures-validation.unit.test.js` (6 cases), `establishment-closures-model.unit.test.js` (~15 cases covering global/per-property semantics, night-block expansion, excludeId on edit).
- **DB Hygiene pass** (Bloc 0) — `server/src/utils/dbHygiene.js`:
  - 30 foreign-key indexes (`CREATE INDEX IF NOT EXISTS`) covering every FK column that is filtered or joined in routes — eliminates table scans on `WHERE propertyId = ?`, `WHERE reservationId = ?`, etc.
  - 2 iCal anti-overbooking lookup indexes: `idx_reservations_ical_source(sourceIcalSourceId, sourceIcalEventUid)` (primary sync lookup) and `idx_ical_import_events_reservationId` (reverse lookup on reservation deletion). Documented in `specs/tech/db-hygiene-quick-wins.md` §1.1.
  - 2 unique indexes blocking duplicates at the DB level: `uniq_resource_bookings_slot(resourceId, date, startTime, endTime)` and `uniq_ical_sources_property_platform(propertyId, platformKey)`. Pre-check warns and skips the index when existing data already contains duplicates (no breakage).
- Unit tests: `server/src/tests/db-hygiene.unit.test.js` (13 cases covering index presence, unique-constraint rejection, duplicate pre-check warning path, FK-blocked drop graceful handling, query-planner usage).
- Shared sticky `PageActionBar` component used by every page (built-in Save + Cancel + `actionsBefore` / `actionsAfter` slots, icon-only with French tooltips, bordered IconButton style matching the legacy ReservationPage bar).
- Generic UI components: `LogoUpload`, `MaskedTextField`, `HelpedTextField`, `StatusBadge`, `StatusCard`, `SummaryItem`.
- `useDirtyFormGuard` hook encapsulating dirty-state detection + `beforeunload` + `popstate` + `window.__guestflowBeforeNavigate` integration.
- Settings page (Paramètres) redesign — three section cards (Société + Devis + Google Agenda) under the shared `PageActionBar`, humanized French vocabulary and helper texts everywhere, server-side validation for every critical field.
- "Tester la synchronisation" action on the Google Agenda section + `POST /api/google-calendar/test-connection` endpoint with friendly French error mapping (NOT_CONFIGURED / INVALID_CREDENTIALS / FORBIDDEN / CALENDAR_NOT_FOUND / UNKNOWN).
- Server-side validators (`utils/settingsValidation.js`): email, SIRET (14 digits, whitespace-tolerant), TVA intracommunautaire, IBAN (mod-97), BIC, PEM (permissive — accepts RSA, EC, PKCS8), quote validity days.
- Unit tests: `settings-validation.unit.test.js`, `settings-response.unit.test.js`, `settings-model.unit.test.js`, `google-calendar-test-connection.unit.test.js` (44 new test cases, all passing).
- **Production now serves HTTPS directly on `:4000`** (no Nginx / Caddy in front). On first deploy
  the GitHub Actions workflow runs `server/scripts/generate-self-signed-cert.sh` and stores the
  result in `~/guestflow/certs/` (persistent across deploys), then PM2 starts with
  `HTTPS_ENABLED=true` + `TLS_CERT_PATH` / `TLS_KEY_PATH` pointing at the persistent location.
  Node loads the cert via the new `server/src/utils/httpsBootstrap.js` builders and uses
  `https.createServer` instead of plain `http.createServer`. The cert generation script
  auto-detects every local IPv4 + hostname + localhost for the SAN list; it can also be invoked
  manually with explicit IPs / hostnames or with `--force` to regenerate before expiry. Cert + key
  are gitignored (`server/certs/*.crt` / `*.key`). Bootstrap pins a hard safety: when
  `HTTPS_ENABLED=true` but the cert or key files are missing, the server **refuses to boot** with
  a clear error pointing at the helper script — no silent downgrade to HTTP that would leak a
  `Secure` cookie over plain transport. 9 new test cases in `https-bootstrap.unit.test.js` lock
  the boot decision (HTTP path, HTTPS path, both files missing, one missing, env var overrides,
  no-app guard). The browser warns once per device that the cert isn't trusted by a known CA
  (expected — self-signed for a LAN-only deploy); after acceptance HSTS makes HTTPS sticky for
  1 year. README §HTTPS documents the per-device cert-trust workflow (accept-once OR install
  rootCA) + the HSTS-clearing instructions for every major browser. Access changes from
  `http://<your-pi-lan-ip>:4000` to `https://<your-pi-lan-ip>:4000`.
- **Admin visibility of WordPress booking requests** (spec `admin-public-request-visibility.md`, 2026-06-09). In the Devis list, booking requests submitted from the WordPress showcase site (public API, `requestOrigin='public'`) now show a **"WordPress"** badge, and a new **"Origine"** filter (Toutes / Demandes WordPress / Devis internes) lets the operator narrow to them. Server-side filter on `GET /api/devis?requestOrigin=public|internal`. +1 server test. (Builds on the public API.)
- **SAS d'arrivée et de départ (check-in / check-out guidés)** (spec `arrival-departure-sas.md`, 2026-06-12). Un clic sur une carte d'arrivée (resp. une ligne de départ) du planning ouvre une **suite de pages guidées**, chacune avec un bouton **Quitter**. Tout est accumulé en mémoire et **enregistré en une fois** au récapitulatif final.
  - **Arrivée** : récap séjour → **code portail** → **caution** (Fait / Reporté) → options réservées → **linge de lit** (si l'alerte couverture/non-pris) → **éléments manquants tarifés** → **ménage** (inclus = rappel vaisselle/poubelles ; sinon proposer au tarif du logement) → **récapitulatif** du complément (existant + ajouts détaillés). Les ajouts sont écrits en options custom *in-complément* et le complément d'arrivée est mis à jour.
  - **Départ** : ménage fin de séjour (OK / Pas OK) → **serviettes/draps manquants** (liste tarifée) → **réception des clés** → **rendre la caution** (Rendue / Litige) → récap. Le ménage non fait + les éléments manquants alimentent un **complément de fin de séjour séparé** (nouveau montant sur la résa).
  - **Réglages → « Stock blanchisserie » renommé « Blanchisserie »** : deux tableaux éditables de tarifs (éléments de linge de lit + serviettes, variantes libres) ; nouveau champ **Code portail** (global, dans les Réglages généraux).
  - Nouvelle table `linen_priced_items` ; colonnes `endOfStayComplement*` sur `reservations` ; `app_settings.portalCode`. Endpoints `GET /reservations/:id/sas`, `POST …/sas/arrival`, `POST …/sas/departure`, `GET/PUT /settings/linen-items`. +8 tests serveur.
- **Aventura Lodge — tarification tout compris 2026** : première recette livrée. Prix tout compris (linge et ménage inclus), cible nette remontée par la commission de chaque canal, **dégressivité du document tarifaire reprise telle quelle** (24/33/38/41/43/45 % de 2 à 7 nuits — les huit cas de contrôle du document sont reproduits à l'euro près), supplément personne supplémentaire facturé **par nuit** et soumis à la même dégressivité, week-ends fériés montés d'un cran de saison **avec un minimum de séjour égal à la longueur du pont** (2 nuits pour un férié vendredi ou lundi, 3 nuits pour un pont), fermeture hivernale du 15 octobre au 31 mars.
- **Supplément lit bébé** (spec `baby-bed-supplement.md`, 2026-08-20). Ajouter un lit bébé sur une fiche facture désormais **5 € par lit, pour l'ensemble du séjour**, sur tous les canaux. La ligne est dérivée par le moteur de prix depuis le compteur « Lits bébé » — rien à cocher, et sur une réservation plateforme elle part automatiquement en complément encaissé sur place. Le tarif s'édite dans Paramètres → Options (prix unique ou par logement ; un prix de 0 € retire complètement la ligne pour ce logement), et le bouton « Offrir » du récapitulatif l'annule en un clic. Le devis, le PDF et le tunnel du site public appliquent le même prix. **Aucune réservation déjà enregistrée ne bouge** : une résa vendue avec un lit bébé avant cette version ne prendra jamais la ligne, quel que soit le recalcul. +39 tests serveur, +6 tests client.
- **Off-device backup & restore of the production Pi** (spec `backup-restore.md`, 2026-08-09).
  `scripts/backup-from-pi.sh` pulls a complete snapshot from the Raspberry Pi to a workstation —
  SQLite database via `sqlite3 .backup` (WAL folded in, `PRAGMA integrity_check` enforced),
  `data/.env.local` (the encryption key, without which the encrypted settings columns are
  unreadable), `certs/` and `server/uploads/` — into a timestamped `0700` directory with a
  manifest, SHA-256 checksums, a `latest` symlink and 30-backup rotation.
  `scripts/restore-to-pi.sh` pushes a backup back: stops PM2, archives the current DB and
  `.env.local` as `*.pre-restore-<stamp>`, clears the stale WAL/SHM, re-creates the deploy
  symlinks and restarts PM2. Documented in README §"Backup & restore" with the disaster-recovery
  runbook. No application code touched.
- Réservations : si un paiement en ligne est encaissé alors que les dates sont devenues indisponibles, la réservation est créée mais **signalée en conflit** — un email avertit l'admin et un badge « Conflit de dates » apparaît sur la fiche et le calendrier.
- **Booking notifications & site-request dashboard alert** (spec `site-booking-notifications.md`, 2026-06-11). GuestFlow now emails the operator on **a new website devis** and on **each new iCal reservation** imported — sent from the SMTP sender to a configurable recipient (empty → falls back to the sender), with a direct link (reusing the public URL). A new **Paramètres → Notifications** block adds an on/off switch (ON by default) and the recipient address. The dashboard gains a **"Demandes de devis depuis le site"** alert listing pending site-origin devis. Notifications are best-effort (never block the booking response or the iCal sync). +12 server tests.
- **Breakfast time** (spec `breakfast-time.md`, 2026-06-08). The breakfast option carries a default hour (`options.breakfastTime`, default 09:00, editable on the Options page), overridable per reservation via a "Heure souhaitée" field on the reservation page (`reservations.breakfastTime`). The planning breakfast card shows each breakfast's time and lists same-day breakfasts sorted by time (ascending). Effective time resolved server-side as COALESCE(reservation, option, 09:00). +4 tests.
- Finance : le complément de fin de séjour (relevé au SAS départ) est désormais traité comme le complément d'arrivée — interrupteur « payé » + date sur la fiche, pris en compte dans le suivi financier, la compta et l'export.
- Finance : chaque complément (arrivée + fin de séjour) peut être marqué « Caisse interne » — il reste compté dans le suivi financier (c'est de l'argent encaissé) mais est exclu de la comptabilité et de l'export comptable. Visible sur la fiche.
- **Indemnité d'annulation versée par la plateforme** (spec `cancellation-compensation.md`, 2026-08-19).
  Valider une annulation iCal demande désormais si la plateforme doit une indemnité pour le séjour
  annulé : la réservation est supprimée comme avant, mais un instantané (logement, plateforme, client,
  dates, prix du séjour perdu) est figé dans la même transaction. L'indemnité reste **modifiable tant
  qu'elle n'est pas versée**, est rappelée sur le tableau de bord (badge « En retard » passé la date
  prévue), puis s'encaisse à sa date réelle — moment où elle produit une écriture équilibrée (débit
  compte client / crédit `75880000`, hors TVA par défaut) dans le journal **et** le CSV du mois du
  versement. Nouvelle section « Indemnités d'annulation » sur la page Comptabilité (lecture seule pour
  le rôle comptable), compte paramétrable dans le Plan comptable, taux de TVA dans Réglages → Général.
  +48 tests serveur, +11 tests client.
- **Assurance annulation de séjour** (spec `cancellation-insurance.md`, 2026-08-19). Nouvelle option
  « Assurance annulation » au catalogue, avec un nouveau type de prix générique **« % du montant du
  séjour »** : la prime se calcule sur l'hébergement du séjour (nuits après remise + supplément
  voyageurs, hors options, ressources et taxe de séjour), avec un pourcentage paramétrable — global
  ou par logement — ou, au choix, un montant fixe. Tant que le tarif est à 0, l'assurance n'est
  proposée nulle part. Sur le site WordPress, elle sort de la liste « Options & suppléments » pour
  avoir **son propre encart, avec un choix Oui / Non obligatoire** avant validation : le montant réel
  du séjour y est affiché, calculé par le serveur. Prime figée une fois le séjour vendu, jamais
  proposée au check-in. +36 tests serveur, +4 tests client, plugin WordPress 1.5.0.
- **Personnes servies sur une option à carte** (spec `card-option-served-persons.md`, 2026-08-20). Un repas ou un petit déjeuner facturé par personne n'est plus imposé à toute la tablée : le nombre de couverts se règle **au check-in** (un pas-à-pas sous la grille des moments, pages « Quels matins ? » et « Restauration ») **et sur la fiche** (champ « Personnes servies », à la place du « Qté » masqué des options à carte). Le moteur facture `moments × personnes servies` (borne : 1 → capacité du logement), la carte du planning annonce « 2 couverts » à la cuisine, la préparation du petit déjeuner et son pré-remplissage (viennoiseries, pain) suivent le nombre vendu, et l'historique du check-in détaille « 1 × 2 pers. servies ». Rien ne change pour une prestation servie à toute la tablée.
- **Jour de changement** : une saison (ou une plage de dates) peut imposer un jour d'arrivée et/ou de départ (« du samedi au samedi »). Contrôlé à l'enregistrement d'une réservation comme le minimum de nuits, avec la même possibilité de forcer ; les imports iCal ne sont jamais bloqués. Le calendrier de la gestion tarifaire signale les jours d'arrivée et de départ autorisés, affiche désormais le minimum de nuits dès qu'il dépasse 1 (et plus seulement sur les plages qui surchargent leur saison) et gagne une légende.
- **Minimum de séjour sur les ponts** : une recette peut imposer, sur chaque bloc de jours fériés, un minimum égal à la longueur du pont — plus de nuit isolée sur un week-end férié.
- Check-in (SAS d'arrivée) : nouvelle page d'alerte météo affichée juste avant le récapitulatif quand une vigilance Météo-France Orange ou Rouge (canicule, orages…) touche le domaine pendant le séjour du client. Le phénomène, la couleur, le créneau (dates/heures) et un message sont repris, avec des consignes spécifiques (canicule → feux interdits + zones fumeurs ; orages → horaire de l'épisode). Rafraîchie en arrière-plan à l'ouverture du check-in ; s'affiche uniquement en cas d'alerte.
- Paramètres : nouvelle carte « Alertes météo » pour renseigner la clé API Météo-France (Vigilance). Sans clé, la fonction reste inactive.
- **CI: unit tests on every PR to master** — new `.github/workflows/unit-tests.yml` runs the server (`node --test`) and client (`vitest`) suites on each pull request to `master` (and on push to `master` as a post-merge guard), in two parallel jobs. This gates the full public API coverage (auth, anti-leak projections, price-immutability, read-only GET, quote + booking flows, and the HTTP integration test for router wiring + rate limiters) on every PR, alongside the existing Playwright E2E smoke workflow. Mirrors the E2E workflow conventions (Node 24, `better-sqlite3` rebuilt from source).
- Fiche client : l'adresse se saisit désormais en une seule ligne (« 12 rue des Lilas 07000 Privas ») et
  le serveur la répartit entre le numéro, la rue, le code postal et la ville — les quatre champs restent
  visibles et corrigeables.
- Fiche client : un lien déposé depuis une page web dans les champs Email ou Téléphone n'insère plus son
  `href` brut. Seule la valeur utile est conservée (`mailto:…?subject=…` → `jean.dupont@example.com`,
  `tel:+33600000001` → `0600000001`). Seul l'indicatif `+33` est ramené à `0` : les numéros étrangers
  gardent le leur (`+32475123456`).
- **Clients : « À venir » et « Passés », avec la date de séjour.** La page Clients s'ouvre sur les
  clients attendus (séjour en cours ou à venir, plus ceux sans séjour), avec un onglet « Passés » à
  côté ; chaque onglet affiche son nombre de résultats pour la recherche en cours. Une colonne
  « Séjour » donne la date du prochain séjour — ou du dernier quand il n'y en a plus — et les entêtes
  Nom, Prénom et Séjour trient la liste d'un clic, comme sur les tarifs facturables. (#19)
- Réglages → Notifications : nouvel interrupteur « Email à chaque nouvelle réservation plateforme (iCal) » (activé par défaut) pour désactiver l'email envoyé lors d'une nouvelle réservation importée d'une plateforme, sans toucher à l'email de nouvelle demande de devis ni à l'interrupteur maître.
- **Design system « Maison » — phase 2: component library & feedback** (spec `ds-components.md`, 2026-07-15). New shared generics: `LoadingState`, `EmptyState`, `ErrorAlert` (with « Réessayer »), `PlatformChip`, `UnsavedChangesDialog` (one canonical dirty-form prompt), `ResponsiveTable` (table on desktop, cards on mobile), app-level `ErrorBoundary` + a « Page introuvable » screen for unknown URLs (both used to render a blank page). One feedback channel: `useToast()` success/error snackbars replace the 6 divergent patterns (inline Alerts, `window.alert`, success modals, silent saves — PropertyDetail now confirms its save); load failures show a persistent retryable `ErrorAlert` instead. Shared dialogs (`FormDialog`/`ConfirmDialog`/alert) are now truly fullScreen on mobile. Clients / Historique emails / Options / Ressources get the sticky action bar via the scaffold; the status chips move to the soft « Maison » style; the comptabilité-plateformes table is scroll-contained. `/design` v2 showcases every component interactively; written reference in `specs/design-system/design-system-reference.md`. +24 client tests, +1 E2E smoke.
- **Acompte éditable** (spec `editable-deposit-amount.md`, 2026-06-11). Sur une réservation directe, le montant de l'acompte peut être saisi manuellement : il est alors figé et le solde absorbe toute évolution du tarif (options ajoutées, etc.). Vider le champ rétablit le calcul automatique (% du logement). +9 tests serveur.
- Historique des emails : bouton « Renvoyer » sur chaque ligne (envoyé, échec ou ignoré) pour ré-expédier un email déjà traité — le contenu est régénéré à partir du modèle et reste éditable avant l'envoi.
- Possibilité de générer les emails d'une réservation **en français ou en anglais** : une langue d'email se choisit sur la fiche de réservation, et les rappels J-7 / J-2 par défaut sont désormais fournis avec leur traduction anglaise. Un modèle peut porter un sujet/corps anglais (champs « Sujet (EN) » / « Corps (EN) » dans l'éditeur) ; sans version anglaise, l'email part en français.
- **Emails page — fix a missing client email in one click** (spec `email-automation.md`). In the « Emails à envoyer » list, the red **« Adresse manquante »** chip is now clickable: it opens the client's fiche (same form as elsewhere) with the cursor on the **email** field. Saving updates the client (`PUT /api/clients/:id`) and refreshes the queue, so the email can be sent without leaving the page. `listPending` now exposes `clientId`. +2 tests.
- SAS : contrôle du **plomb des extincteurs** à l'arrivée et au départ. À l'arrivée c'est un constat (par défaut considéré présent) ; au départ, si le plomb est manquant alors qu'il était présent à l'arrivée, le **remplacement est facturé** dans le complément de fin de séjour. Le montant — et d'autres **montants de réparation** — se règle dans Réglages → **« Tarifs facturables »**, une nouvelle section qui regroupe aussi le **prix du linge** (déplacé depuis la page Stock blanchisserie). Les SAS gagnent au passage un bouton **« Précédent »** pour revenir à l'étape précédente.
- **Suivi financier** : chaque carte de montant (Revenu total, Encaissé, En attente de règlement, Revenus depuis le début de l'année, Revenu total sur l'année) est désormais cliquable et ouvre le détail des réservations qui composent ce montant, avec une colonne dont le total correspond exactement au chiffre de la carte ; un clic sur une ligne ouvre la fiche de réservation.
- Suivi financier « Vue générale » — le graphique devient « **Revenu par logement** » avec deux
  onglets : « Sur la période » (fenêtre du/au, comportement existant) et « **Depuis le début de
  l'année** » (1er janvier → aujourd'hui, même base que la carte annuelle globale). Chaque barre
  affiche son montant TTC avec le **HT en dessous, en discret** (et l'infobulle TTC + HT) ; la
  légende précise « montants TTC ». Même base de calcul que les cartes globales (Σ total de séjour,
  net de commission, caisse interne exclue, par date de départ), filtrée par logement.
  (specs/accounting/finance-per-property-revenue-chart.md)
- **Exercice comptable paramétrable + nuits vendues par logement** (spec `fiscal-year-and-nights-sold.md`, 2026-08-12). Paramètres → Général accueille une carte « Exercice comptable » où l'on choisit le **mois de clôture** (défaut décembre = année civile) : régler septembre fait courir l'exercice du 1er octobre au 30 septembre, et tout le Suivi financier se lit désormais à travers cet exercice, avec un **sélecteur d'exercice** (mémorisé dans l'URL, `?exercice=`) qui permet de consulter un exercice passé. Les deux cartes annuelles affichent le **nombre de nuits vendues par logement** (« Gîte 53 nuits · Aventura lodge 20 nuits »), le graphique « Revenu par logement » les affiche sous le montant HT de chaque barre (et au-dessus de la barre quand elle est trop courte), et le détail d'une carte gagne une colonne « Nuits ». +49 tests serveur, +7 tests client, +1 test E2E.
- **J-1 arrival reminder email** (spec `j1-arrival-reminder-email.md`, 2026-06-12). A new default template **"Rappel arrivée — J-1"** (manual mode) recaps the stay (dates, hours, booked **options _and_ resources**) and adds three warm, conditional reminders shown only when relevant: bring a **caution cheque** when the deposit is still owed (`{{#if cautionNotReceived}}`, keyed on `cautionReceived`), bring **your own bed linen** when the linen option was not booked (`{{else}}` of `{{#if hasBedLinenOption}}`), and that the **end-of-stay cleaning is at your charge** when the "Ménage" option was not booked (`{{else}}` of the new `{{#if hasCleaningOption}}`). New template tokens/flags: `{{resourcesList}}`, `hasResources`, `cautionNotReceived`, `hasCleaningOption` — all available to every template and exposed as picker chips in the editor. +11 server tests. NOTE: existing installs get the J-1 template on next boot (insert-only seed); an operator who already created a J-1 keeps theirs.
- **J-1 reminder — unpaid complement to collect** (spec `j1-complement-to-collect.md`, 2026-06-12). When a reservation still has an **unpaid complement**, the J-1 email now tells the guest the amount to settle on arrival, and — when the complement is made of identifiable items — lists **what it corresponds to** (the options/resources/custom-options flagged *in complement*, plus the tourist tax when applicable), e.g. *« Un complément de 55,00 € sera à régler directement sur place à votre arrivée. Il comprend notamment : Petit déjeuner (15,00 €), Bain nordique (40,00 €). »*. Computed server-side as `{{complementNotice}}` + `complementToCollect` flag (and a `{{complementAmount}}` token); the email loader now also reads `reservation_custom_options`. The seeded J-1 body is upgraded in place on existing installs (operator edits preserved). +8 server tests.
- **J-7 email — baby-bed notice** (spec `j7-email-baby-beds.md`, 2026-06-08). For bookings with one or more babies, the J-7 arrival reminder now says either how many baby beds are provided, or — when no baby bed is available for the dates — that the guest should bring one. Computed server-side as a `{{babyBedNotice}}` variable + `{{#if hasBabyBedNotice}}` flag; added to the default J-7 template body. +7 server tests. NOTE: existing (operator-owned) J-7 templates are not auto-updated — add the `{{#if hasBabyBedNotice}}{{babyBedNotice}}{{/if}}` snippet via Paramètres → Emails, or delete the J-7 template to re-seed.
- Blanchisserie : nouvelle option « Tapis de bain » (comme le linge de lit/toilette) avec prix, « offert » et « inclus par défaut » par logement, plus une quantité de tapis par location configurable par logement. Les tapis sont comptés dans les cartes blanchisserie du Planning (à apporter / à récupérer) et dans la projection de stock, avec un nouveau champ de stock « Tapis de bain ».
- Options : nouvel interrupteur « Afficher côté client (fiches & emails) » sur chaque option. Désactivé = usage interne (le tapis de bain l'est par défaut) : l'option est masquée des fiches de réservation, des emails clients, du devis et de la réservation en ligne. Selon le type d'option, elle reste utilisée en interne — les options de linge sont comptées dans les cartes blanchisserie et le stock, les autres (petit-déjeuner, repas…) conservent leur carte de préparation dans le planning.
- Blanchisserie : **voyage exceptionnel** à une date libre (spec `laundry-extra-trip.md`, 2026-08-19). Depuis la barre d'action du Planning (admin uniquement), on déclare un aller-retour hors du jour hebdo : on apporte tout le linge sale accumulé et on récupère tout ce qui est à la blanchisserie — ou seulement une partie, saisie par type de linge (préremplie et plafonnée par ce qui s'y trouve). La carte « Voyage blanchisserie exceptionnel » apparaît ce jour-là (crayon / corbeille, reste à la blanchisserie en cas de récupération partielle), les cartes hebdo voisines sont recalculées (dépôt depuis le voyage exceptionnel, récupération de tout ce qui est à la blanchisserie), et la projection de stock + l'alerte de rupture suivent, y compris pour une date passée. Le rôle accueil voit la carte sans pouvoir créer, modifier ni supprimer. Le calcul « À apporter / À récupérer » repose désormais sur une séquence de voyages (hebdo non sautés + exceptionnels) avec un stock à la blanchisserie en pool — identique à l'existant sans voyage exceptionnel. +47 tests serveur, +13 tests client, +3 E2E.
- **Blanchisserie : retirer le linge que vous lavez vous-même.** Le crayon de la carte blanchisserie
  accepte désormais des valeurs négatives : « −2 draps simples » sort ce linge du voyage (il n'est plus
  ni à apporter ni à récupérer) et le remet en stock propre le jour même. La carte l'annonce avec une
  mention « dont lavé par vos soins », distincte de « dont ajout manuel ». Le retrait est plafonné à ce
  qui est réellement sale, et les quantités affichées ne descendent jamais sous zéro. (#428)
- **Create an email from a template on demand** (spec `manual-email-from-template.md`, 2026-06-12). The Emails page gains a **« Créer un email »** button: pick a reservation (searchable by client name over all reservations) and a template, and the email lands immediately in **« Emails à envoyer »** — independent of the template's date window. Manually-added rows carry an **« Ajouté manuellement »** badge. If that template was already **sent** for that reservation, a confirmation warns with the last send date and lets the operator **recreate** (resend) or cancel. Sending or skipping the email removes it from the queue. New `email_manual_queue` table + `POST /api/emails/queue` and `GET /api/emails/eligible-reservations`; the pending list now merges date-driven + manually-queued pairs (deduped). +17 server tests.
- Planning laundry card: a **＋ button** lets the operator add **manual linen** (draps simple/double/bébé, serviettes grande/moyenne/petite) to a laundry trip on top of what the reservations imply. The amounts fold into « À apporter », come back on the next trip's « À récupérer », and impact the « disponible après ce dépôt » stock — washed like reservation linen (and deferred to the next trip when a trip is skipped). A discreet « dont ajout manuel » caption shows the manual part.
- **Mark a pending email as sent** (spec `mark-email-sent-manually.md`, 2026-06-12). In « Emails à envoyer », a new **« Marquer comme envoyé »** action records an email as sent **without** GuestFlow sending it — for messages the operator sends from the booking platform's own messaging (Airbnb, Booking…). It leaves the queue and is logged as **sent** with the new `email_log.channel='manual'`, shown in the history as a distinct **« Envoyé manuellement »** badge (vs « Envoyé » for SMTP sends). No recipient email required. New `POST /api/emails/pending/:templateId/:reservationId/mark-sent`. +5 server tests.
- **Durée maximale de séjour** : une saison (ou une plage de dates) peut plafonner le nombre de nuits. Contrôlé à l'enregistrement comme le minimum, avec la même possibilité de forcer ; les imports iCal ne sont jamais bloqués. Sur un séjour à cheval sur plusieurs saisons, c'est le plafond le plus restrictif qui s'applique. L'Aventura Lodge est plafonnée à **7 nuits**.
- **Dates bloquées à l'application d'une recette** : les périodes que la recette n'a pas pu écrire — parce qu'une saison créée à la main les occupe — sont désormais listées date par date dans un encart rouge de l'aperçu, avec le nom de la saison qui bloque, au lieu d'être noyées dans un message.
- **Fermetures dans la gestion tarifaire** : les jours fermés apparaissent en gris sur le calendrier (sans couleur de saison, sans marqueur) et disparaissent des plages affichées dans le tableau des saisons. **Masquage d'affichage uniquement** — les plages enregistrées gardent leur étendue complète, donc déplacer ou supprimer une fermeture réaffiche les jours sans rien réappliquer.
- **Tableau des saisons trié par date**, à partir de la première date réellement couverte par chaque saison.
- **Prestations vendues en cours de séjour → complément de fin de séjour** (spec
  `mid-stay-extras-to-end-of-stay-complement.md`, 2026-08-06). Une option, une ressource ou une ligne
  personnalisée ajoutée **après l'arrivée du client** est désormais facturée dans le **complément de
  fin de séjour**, détaillée ligne par ligne (« Petit-déjeuner : 2 × 12 € = 24 € »), visible sur la
  fiche de réservation et dans le SAS de départ, et encaissée au check-out. Auparavant cet argent
  n'était réclamé nulle part : les quatre buckets se figent dès qu'ils sont réglés, donc le total du
  séjour montait sans qu'aucune échéance ne bouge (réservation soldée à tort, CA sous-évalué, et
  écriture comptable `complement` qui créditait plus de produit qu'elle ne débitait). Le découpage se
  fait **au montant** : passer une option de 1 à 2 unités pendant le séjour ne bascule que l'unité
  ajoutée. Le « Total du séjour » de la fiche intègre maintenant tout le complément de fin de séjour,
  comme la page Finances le faisait déjà. Un montant déjà encaissé n'est jamais modifié
  automatiquement. +34 tests serveur, +2 tests client.
- **Notes en séjour — encaisser une prestation pendant le séjour** (spec `mid-stay-notes.md`,
  2026-08-06). Un client qui prend une option en cours de séjour peut désormais la **régler tout de
  suite** (CB ou caisse interne) ou la **laisser pour le départ**, prestation par prestation.
  Nouveau bouton **« + Nouvelle note »** sur la fiche : une fenêtre où l'opérateur coche ce qui reste
  à percevoir, ajoute des prestations au catalogue (mêmes catégories que la fiche), et clôt la note
  d'un seul choix de règlement. Les notes réglées s'accumulent dans un nouveau bloc **« Encaissements
  en séjour »** (total courant + historique dépliable avec date, mode et détail, chaque note
  annulable). Le complément de fin de séjour devient simplement **le reste** : ce qui n'a pas été
  réglé pendant le séjour + ce que le SAS de départ facture, encaissé au check-out comme avant.
  Chaque note produit **sa propre écriture comptable** à sa date (TVA au taux général, compte
  produit « options ») ; une note en caisse interne reste comptée dans le suivi financier mais hors
  compta, comme les compléments. Le découpage tient le cas du bar : 2 petits-déjeuners d'hier non
  réglés, le client ne paie que celui d'aujourd'hui → la ligne est scindée, le reste demeure dû.
  +26 tests serveur, +14 tests client.
- Online-payments groundwork: a secure **Qonto** bank connection (OAuth2) for issuing payment links, the encrypted token storage + auto-refresh, the `payment_links` data model, and fully operator-configurable payment reminder/deadline durations. First step of the online-payment feature (deposit / balance) — not yet operator-facing.
- Les options de séjour peuvent être rangées dans une **catégorie** (champ libre dans Paramètres →
  Options, avec suggestion des catégories déjà utilisées). Sur la fiche réservation et sur le widget
  de réservation du site, chaque catégorie s'affiche en **menu dépliant replié par défaut**, placé
  après les options sans catégorie. Les options déjà cochées restent visibles même menu replié, avec
  un compteur dans l'en-tête — un menu fermé ne peut jamais masquer une ligne facturée.
- Nouveau catalogue **Boissons** (9 articles : bières du Pilat, jus du Pressoir du Pilat, champagne)
  et **Restauration** (5 planches apéro Terroir Ardèche + Le repas des trappeurs), au tarif de vente.
  Les articles sont modifiables comme n'importe quelle option ; les archiver les retire
  définitivement.
- **Cartes planning pilotées par une option.** Une option peut afficher une carte dans le Planning quand une réservation la choisit (ex. « Repas »), pour chaque jour du séjour : **une fois par jour** (une heure) ou **plusieurs fois par jour** (liste de créneaux). Sur la fiche de réservation, on règle l'heure (ou les heures) puis on coche les jours concernés dans la fenêtre du séjour ; les créneaux hors présence (avant l'arrivée le jour d'arrivée, après le départ le jour de départ) sont automatiquement exclus, et la quantité facturée s'ajuste (par personne × occurrences retenues). Les cartes apparaissent dans le Planning au format des cartes arrivée/départ (titre de l'option + heure, logement, client + composition de la famille), avec un **cercle « fait »** + un badge **« Fait »** pour marquer une occurrence préparée (carte verte), comme le « Prêt » des arrivées.
- **Échéancier de paiement et annulation pour impayé** (spec `payment-schedule-and-cancellation.md`,
  2026-08-19). Les réservations directes suivent désormais un échéancier unique : **l'acompte est dû à
  la réservation** (date de réservation + 7 jours, réglable par logement — il remplace l'ancien « jours
  avant l'arrivée » et ne bouge plus jamais une fois posé) et **le solde 30 jours avant l'arrivée**
  (7 auparavant), sans jamais tomber avant le jour de la réservation : un séjour réservé tardivement
  est intégralement exigible tout de suite. GuestFlow relance seul — demande d'acompte envoyée avec la
  réservation, relance à l'échéance de l'acompte, demande de solde à J-30 pour **toutes** les
  réservations directes (et plus seulement celles payées en ligne), relance du solde à J+3 annonçant
  la date d'annulation. Une carte **« Échéances de paiement »** sur le tableau de bord liste tout
  retard (acompte en retard / solde en retard / annulation possible / arrivée non réglée) avec
  « Relancer », « Reporter » (7 jours, sans déplacer l'échéance) et, 7 jours après l'échéance du solde,
  **« Annuler le séjour »** — jamais automatique, toujours d'un clic de l'opérateur. L'annulation
  libère les dates (calendrier, planning, ménage, linge, export iCal, Google Agenda), conserve
  l'acompte encaissé et le **requalifie en indemnité hors TVA** au mois de l'annulation : un avoir
  annule le CA hébergement + sa TVA, une fiche d'indemnité « Acompte conservé » le recrédite en
  `75880000`. Le mois d'origine de l'acompte, lui, ne bouge pas — rien n'est réécrit chez le comptable.
  Mail d'avis d'annulation au client en option. +54 tests serveur, +9 tests client.
- New **Paramètres → Paiements** page: connect the Qonto bank account (OAuth + payment-links provider) and configure the payment reminder/deadline durations (deposit & balance reminders, abandonment delays, link expiries). Part of the online-payment feature.
- Page Options : toute option (plus seulement le linge) peut être « incluse par défaut » **par logement**, à côté du prix par logement — un interrupteur « Inclus par défaut » + « Offert » pour chaque logement applicable. La carte « Options incluses » de la fiche logement liste désormais toutes les options applicables (plus seulement le linge). Les options horaires automatiques sont exclues. Inchangé : ne s'applique qu'aux nouvelles réservations.
- **Per-property option prices** (spec `per-property-option-prices.md`). An option can now carry an optional **price override per property** — the same option (incl. a "Tous les logements" global one) can cost a different amount depending on the property (e.g. Ménage 40 € on one gîte, 60 € on another). New `property_option_prices (propertyId, optionId, price)` pivot (mirrors `property_resource_prices`); the effective price = override when set, else the option's base price, resolved server-side in the pricing engine (`getApplicableOptions`) and in `optionsModel.listForProperty`, so it flows through reservation/devis quotes **and** the public API → the WordPress booking form (which is unchanged). Edited on the Options page via a **"Prix différent selon le logement"** toggle: OFF = the usual single price; ON = the single price is replaced by one price line per applicable property (blank = inherit the base price; explicit `0` = free for that property). Progressive-tier options keep global tiers (out of scope); only the unit price value is overridable, not the price type. Additive migration, fully backward compatible (no override rows → identical to before). +10 server tests.
- **Planning — alerte linge de lit sur les fiches d'arrivée** (spec `planning-arrival-alerts.md` §3 rule 6). La carte d'arrivée signale désormais, via un badge orange, quand le client **n'a pas pris le linge de lit** (« Linge de lit non pris ») ou quand le **linge ne couvre pas le nombre de personnes** (« Linge de lit insuffisant : N couchage(s) pour M pers. », même formule que la validation du formulaire de réservation). Calculé **côté serveur** (`reservation.bedLinenAlert`, exposé par `getByIdWithDetails`). **Aucune alerte** pour les logements où le linge de lit est une option par défaut. +9 tests (6 serveur, 3 client).
- Planning breakfast card (specs/planning/planning-breakfast-prep-popup.md): clicking the card now opens a « what to prepare » popup — serving time in the amber pill, headcount, then only the non-zero items (Café/Thé/Chocolat chaud/Lait/Viennoiseries/Céréales) with the check-in SAS pictograms, plus the note. The reservation fiche stays one tap away via the popup's « Fiche » button.
- **Planning: unpaid caution surfaced on the arrival card** — when a reservation's security deposit (caution) has not been received yet, its arrival tile now shows a red **"Caution à percevoir : X €"** badge with a shield icon, so the host knows what to collect at check-in (mirrors the existing "Complément à percevoir" block). The amount is the reservation's `cautionAmount`; the badge disappears once `cautionReceived` is set. +3 client tests.
- **Commission plateforme affichée dans le résumé de la fiche** (spec `platform-commission-line.md`, 2026-06-20). Pour une réservation via une plateforme, le résumé (panneau de droite) montre désormais le détail : **Total du séjour TTC (brut)** = ce que le client a payé à la plateforme, **Commission plateforme** = − le montant prélevé, **Net perçu TTC** = ce que vous touchez. La commission (= brut saisi − net) est **calculée par le moteur de prix** côté serveur ; elle se met à jour en direct quand vous modifiez le « Prix payé par le client ».
- Fiche réservation (plateforme) : nouveau champ **« Commission plateforme »** (€) à saisir, et le bloc « Total du séjour » affiche désormais **Total du séjour TTC (brut)** = total des nuits + options + ressources, **− Commission plateforme**, puis **Net perçu TTC** = total du séjour − commission. Le **solde correspond désormais au Net Perçu** (la commission est déduite du solde, jamais ajoutée au complément), et la **comptabilité encaisse ce solde net**. En direct, la commission est toujours nulle (bloc à une seule ligne).
- **Acompte par plateforme.** Dans « Logement › Plateformes et iCal », une nouvelle colonne « Acompte » (Oui / Non) permet de dire, par plateforme, si ses réservations prennent un acompte. Par défaut **Non** (tout dans le solde, comme avant). En « Oui », la réservation suit le découpage acompte/solde normal du logement ; l'acompte est modifiable manuellement (un acompte plus faible agrandit le solde) et, quand une commission est saisie, elle se répartit proportionnellement sur l'acompte et le solde (l'acompte + le solde = net perçu).
- Fiche de réservation, partie « Paiement plateforme » : nouveau bouton « Calculer la commission » qui déduit la commission solde des montants saisis (montant client − virement, moins une éventuelle commission acompte), de sorte que le net perçu se réconcilie avec le virement. Le calcul ne se déclenche qu'au clic et la valeur reste librement modifiable.
- Fiche réservation (plateforme) : nouveau bloc **« Paiement plateforme »** où l'on saisit directement les chiffres de la plateforme — **Montant total payé par le client** (le brut, qui **fixe le total du séjour** : l'hébergement s'ajuste tout seul = brut − options), **Commission**, et **Virement reçu** (contrôle, avec un ✓ « cohérent » si net perçu = virement). Plus besoin de bricoler le « Prix ajusté » (masqué en plateforme) pour faire coller le total. Le net perçu et la compta sont inchangés.
- **Échéance de virement plateforme.** Une réservation OTA porte désormais une échéance de solde qui a
  un sens : le virement de la plateforme, attendu `payoutDueDays` jours après le départ du client
  (10 par défaut, réglable par plateforme sur la fiche logement). Elle est posée dès la création de la
  réservation, import iCal compris, et suit le départ quand les dates bougent.
- **Alerte « Virement plateforme en retard »** sur le tableau de bord : la carte « Échéances de
  paiement » liste maintenant les virements de plateforme non reçus passé leur échéance, avec le nom de
  la plateforme. Ni relance client ni annulation sur ces lignes — l'argent est dû par la plateforme et
  le séjour a déjà eu lieu.
- **Alerte « Montant manquant »** : une réservation importée d'une plateforme dont le montant n'a
  jamais été saisi (aucun prix, aucun acompte, aucun solde) remonte sur la même carte à l'échéance de
  virement — quand l'argent aurait dû arriver, la réservation doit être complète. C'est la seule ligne
  sans date de péremption : un montant absent des comptes ne devient pas acceptable en vieillissant.
- **Commission plateforme par échéance.** Sur une réservation plateforme, la commission se saisit désormais **par échéance** : un champ « Commission acompte » dans le bloc Acompte et un champ « Commission solde » dans le bloc Solde. Chaque montant est comptabilisé sur le **compte de commission de la plateforme**, sur l'écriture de son échéance. Les montants acompte/solde affichés sont le **brut** (ce que paie le client) ; le résumé montre « Commission acompte / Commission solde » puis le **net perçu = total − commissions**. Remplace l'ancienne commission unique répartie proportionnellement.
- Page tarif d'un logement : nouvelle section « Prix plateformes ». Pour chaque plateforme (agrégées des imports iCal) et chaque saison tarifaire, le prix /nuit à afficher sur la plateforme est calculé pour que, après la commission, le tarif net soit conservé (brut = net ÷ (1 − commission%)). Le % de commission est éditable par plateforme (commun à tous les logements) directement dans le tableau.
- **Déploiement tarifaire vers les plateformes — procédé et compte rendu archivés** (2026-08-14). Le skill `platform-tariff-rollout` documente la boucle complète (dériver la grille depuis la recette → arbitrer avec l'opérateur → relever l'existant → configurer → prouver par devis client → publier une page de vérification), avec les cartes des trois consoles (Lodgify, Abracadaroom/Unic Stay, GreenGo) et leurs pièges vérifiés un par un. `build-verification-page.mjs` fabrique la page auto-portante : `cases.json` ne déclare que les entrées, tout le reste est recalculé et un écart est signalé en rouge avec un code de sortie 2. Premier compte rendu archivé dans `docs/tarifs/`, couvrant le déploiement de la grille de l'Aventura Lodge et la mise en place des saisons 2027.
- **Minimum nights per period + calendar season painting** (spec `pricing-min-nights-per-range.md`, 2026-08-01). On a property's Gestion tarifaire page, a season's date range can now carry its **own minimum nights** — so you can require e.g. 3 nights on a single May « pont » without changing the price or the minimum of the rest of the season. Select a period directly on the season calendar (drag on desktop, or the new « Affecter une période » button + date pickers on mobile) to (re)assign it to a season — existing or brand-new — the covering season is **split** around it server-side; a season fully absorbed is removed. The seasons list shows a `min N` chip on each overriding range and the calendar badges the affected days. The booking engine resolves the minimum **per night** (range override ⇒ season default ⇒ 1) and the existing `409 MIN_NIGHTS` guard blocks too-short stays that touch the period. No database migration (the per-range minimum lives in the existing `dateRanges` JSON). +17 server tests.
- **Public API: per-property resources** (spec `public-api.md`). New `GET /public/v1/properties/:id/resources` returns the resources applicable to a property (`resource_properties` pivot, empty = global) with their **effective per-property price** (`property_resource_prices`), projected to `{ id, name, description, priceType, price }` (stock, slots and opening hours stripped). `POST /public/v1/quote` and `POST /public/v1/booking-requests` now also accept **`resources: [{ resourceId, quantity }]`** — sanitised exactly like options (no client-set price/offered can reach the engine), priced through the existing engine, with the quote projection gaining `resources[]` + `resourcesTotal`. A resource not applicable to the property → 422. This lets the WordPress booking flow list and price options **and** resources for each accommodation. +6 server tests; full suite green.
- **Public API for the WordPress showcase site** (spec `public-api.md`, 2026-06-08). A separate, key-authenticated API tree under `/public/v1/*` lets a trusted server-to-server proxy (the WordPress backend) read the catalog and submit booking requests, without ever touching the internal `/api/*` admin API: `GET /public/v1/properties`, `/:id` (with a "from €X/night" teaser), `/:id/options`, `/:id/availability` (consolidated blocked dates incl. iCal platform blocks + closures, source-opaque) — read-only; `POST /public/v1/quote` (computes via the existing pricing engine, price-override fields ignored, platform forced to `direct`); `POST /public/v1/booking-requests` (creates a draft devis `requestOrigin='public'`, never a confirmed reservation; resolves/creates the client by email; honeypot + dedicated rate limiter). Auth via a dedicated `PUBLIC_API_KEY` (auto-generated in `server/.env.local` on first boot), distinct from the admin session. Uniform error envelope `{ error: { code, message, details? } }`.
- **Acompte en ligne par logement sur le site** (spec `public-online-deposit.md`, 2026-07-03). Nouveau bouton « Acompte en ligne » sur chaque logement (Acompte & Solde) — **désactivé par défaut**. Quand il est actif, le visiteur du site règle l'**acompte** à la réservation (le récapitulatif affiche « Acompte à payer maintenant » + « Solde à régler avant le … », bouton « Payer l'acompte ») ; le **solde** est ensuite demandé automatiquement par email (nouveau modèle `balance_request`, lien Qonto) à l'échéance, avec un bouton manuel « Envoyer la demande de solde » sur la fiche réservation. Quand il est inactif : comportement inchangé (paiement unique du séjour, sans lignes acompte/solde). La décision du mode est 100 % serveur (le montant de l'acompte vient de la colonne stockée du devis). +10 tests serveur.
- Site web : un client peut désormais **payer la totalité de son séjour en ligne**. Depuis une demande de réservation du site, un appel crée le lien de paiement Qonto (montant moteur, dispo re-vérifiée, URL de retour vers le site), et un endpoint de statut permet à la page de succès de suivre le paiement. À la réception du paiement, la réservation est **confirmée automatiquement** (dates bloquées) et le mail de confirmation est envoyé.
- Public `/quote` now returns `totalStayPrice` — the stay grand total **including** the tourist tax (the existing `finalPrice` stays tax-exclusive). Public consumers should display `totalStayPrice` as the headline "Total du séjour".
- Push settings: a « Envoyer une notification de test » button sends a test push to all of your devices, so you can verify notifications work without waiting for a real reservation or arrival/departure.
- Notifications push (PWA) : GuestFlow est désormais installable et peut envoyer des notifications, même fermé. Chaque utilisateur active les notifications sur son appareil et choisit ce qu'il reçoit (nouvelle réservation / arrivées / départs) dans Réglages. Une push est envoyée à l'arrivée d'une nouvelle réservation (import iCal + demande de devis du site), et à l'heure de check-in (arrivée) / check-out (départ) de chaque réservation.
- **Paiement en ligne de l'acompte via Qonto (Phase 2)** (spec `online-payments-qonto.md` §3.4/§10, 2026-06-29). Depuis un devis, un bouton **« Envoyer la demande d'acompte »** génère un **lien de paiement Qonto** (page hébergée Mollie, montant = l'acompte du devis) et l'ouvre. Quand le client paie, GuestFlow le détecte (sonde 2×/jour + bouton **« Vérifier le paiement »**) et **convertit automatiquement le devis en réservation** (dates bloquées) avec l'**acompte marqué payé**. Auth Qonto en **OAuth2** (obligatoire pour les liens de paiement) ; détection via la sous-ressource `…/payments` (statut `paid`). Nouveaux endpoints `POST/GET /api/payments/reservations/:id/payment-links` + `POST /api/payments/poll`, `utils/paymentPollRunner`. Validé de bout en bout sur le sandbox Qonto. +4 tests serveur.
- Devis : nouvelle relance d'acompte **manuelle** `deposit_reminder` (FR + EN, éditable sur la page Emails) qui apparaît dans la file d'emails à envoyer **avant l'expiration du devis** (ancrée sur la date de validité `validUntil`, J-3 par défaut) tant que l'acompte n'est pas payé et que le devis n'est pas converti. L'email rappelle la date d'expiration et propose à nouveau le lien de paiement de l'acompte existant. L'hôte l'envoie à la main depuis la file.
- Devis : le bouton **« Envoyer la demande d'acompte »** envoie désormais au client un **email** contenant le lien de paiement de l'acompte (récap du séjour, montant de l'acompte, total, et l'avertissement que payer bloque les dates) — au lieu d'ouvrir un onglet. Nouveau template `deposit_request` (FR + EN), éditable sur la page Emails. Le règlement de l'acompte confirme la réservation et déclenche l'email de confirmation existant.
- Paiements : ajout d'un **webhook Qonto** (`POST /api/payments/qonto/webhook`, signature HMAC vérifiée) qui confirme une réservation **dès** que le paiement réussit, sans attendre le polling. Le polling reste actif comme filet de réconciliation.
- Online payments: a **reservation-confirmation email** (montant du séjour + dates + options) is now sent to the guest automatically the moment an online payment confirms the stay — when the deposit is paid (devis flow) or the full stay is paid (website flow). New editable `reservation_confirmation` template (FR + EN); the send is best-effort and never blocks the payment flow.
- Paiements : bouton **« Enregistrer le webhook »** sur la page Paiements (Qonto connecté) qui crée l'abonnement webhook `v1/payment-links` côté Qonto (URL de rappel + secret partagé), pour confirmer les paiements en temps réel. Nécessite `QONTO_WEBHOOK_SECRET` + l'URL publique configurée + le scope OAuth `webhook`.
- **Rappel du complément d'arrivée non perçu au check-out.** Si on oublie de faire le check-in (ou qu'on n'a pas encaissé le complément d'arrivée), le SAS de départ le **rappelle** : le récapitulatif de fin de séjour affiche une section « Compléments d'arrivée non perçus » avec son détail (taxe de séjour, extras, linge/ménage), additionne son montant au complément de fin de séjour pour donner le **total à percevoir**, et un bouton « Compléments encaissés » marque les deux compléments payés à la validation. Les deux montants restent séparés en base (la taxe de séjour garde son compte 46710000, le complément de fin de séjour son compte 70600010).
- **SAS check-in : bouton « Complément encaissé »** sur le récapitulatif d'arrivée pour confirmer l'encaissement du complément (sinon il reste dû et sera rappelé au départ).
- Suite E2E : couverture du rôle « Accueil » (7 specs Playwright) — la fenêtre d'édition du jour
  (SAS actif aujourd'hui, verrouillé hier / demain / déjà validé, refus serveur avec motif) et le
  confinement du rôle (routes interdites redirigées, aucune donnée financière ni PII client dans les
  payloads, appels hors périmètre en 403). La suite sait désormais jouer un scénario sous un compte
  non-admin : `seed-e2e.js` crée un compte accueil et `global-setup.js` capture une seconde session.
- **« Accueil » role — on-site check-in/out, no financials** (spec `reception-role-checkin-only.md`, 2026-07-22). A new `reception` role (label « Accueil ») can be assigned from Gestion des comptes. A reception-only account sees a finance-free home (day's arrivals/departures, no Paiements column / KPI tiles / month calendar), runs the full arrival/departure SAS on the Planning, and reaches nothing else — clients, reservations sheets, finance, accounting, devis, emails and settings are blocked both client-side (redirect) and server-side (403). Reservation + property payloads are finance-stripped server-side for this role (caution + complement to collect are kept; deposit/balance/total/commission/client PII are dropped), and `PATCH /reservations/:id/payment` accepts only the check-in/out status flags. +32 server tests, +4 client tests.
- A completed check-in / check-out SAS can now be **re-opened and edited** from the planning: the green ✓ button on an arrival card / departure row stays clickable (« Revoir / modifier le check-in/check-out ») and re-opens the wizard pre-filled with everything previously entered (caution, complement, linge, extincteur, petit-déjeuner, note de passation). Re-validating **replaces** the prior data — the arrival complement is never double-charged — and un-ticking « caution reçue/rendue » now reverts the marker. A complement that has already been paid stays frozen.
- Chaque réservation a désormais un **numéro de réservation** lisible (`AAAA-MM-###`), généré automatiquement mais modifiable sur la fiche. Les réservations existantes sont numérotées automatiquement au démarrage.
- Nouvelle **recherche de réservation** en haut du Calendrier et du Tableau de bord : tapez un numéro, un nom, un prénom ou « nom prénom » et les résultats s'affichent au fur et à mesure ; un clic ouvre la fiche.
- **Remboursements — rendre de l'argent sans toucher à la vente** (spec `reservation-refunds.md`, 2026-08-10).
  Un départ anticipé où la nuit reste facturée mais les petits-déjeuners non pris sont rendus n'avait
  aucune représentation : réduire la ligne cassait le « reste à payer » et laissait la compta au prix
  fort. La fiche gagne un bloc **« Remboursements »** (total, historique, suppression) et une fenêtre
  qui liste les prestations facturées avec leur plafond, accepte une ligne libre, et se ferme sur une
  date + un moyen (virement / espèces / caisse interne, cette dernière hors compta comme les
  compléments en liquide). La vente, les échéances et les flags « payé » ne bougent jamais : le
  montant rendu est déduit du « total de séjour », de l'encaissé et du CA, et l'export mensuel du
  comptable porte une **écriture d'avoir** datée du virement (crédit compte client / débit 70xxx +
  TVA, la taxe de séjour sur le 46710000). Plafonds serveur par ligne et sur le séjour, TVA figée à
  l'émission, admin uniquement, disponible sur une réservation passée verrouillée.
  **La taxe de séjour se rembourse à la nuit** et la déclaration suit : la nuit rendue sort des
  « Nuits », des « Adultes-nuits » et du montant de la page Taxe de séjour — ligne, récap par logement
  et totaux du mois — avec la mention « dont 1 nuit remboursée (− 4,40 €) ». Tous moyens confondus,
  caisse interne comprise : ce qui est reparti chez le client n'est pas dû à la commune. Une taxe
  entièrement rendue fait sortir la réservation de la déclaration.
  +47 tests serveur, +18 tests client.
- Les ressources horaires (ex. bain nordique) peuvent être planifiées par séances directement depuis la fiche de réservation (date + heure de début/fin), avec une grille tarifaire horaire paramétrable sur la ressource : tarif jour, heure de bascule soir, tarif soir, et un tarif « extérieurs » distinct pour les réservations sans logement. Le prix (prix × durée par tranche de 30 min, 1ère heure offerte par logement) est calculé côté serveur, et chaque séance apparaît comme une carte sur le planning avec un bouton « fait ».
- **Planning : une tâche « Démarrer » la veille pour le bain nordique.** Une ressource qui met des heures
  à chauffer (`Montée en chauffe` dans Réglages → Ressources) fait apparaître une tâche « Démarrer … »
  le jour où il faut l'allumer, avec sa propre coche : une séance à 9 h avec 8 h de chauffe s'allume à
  1 h du matin, donc la tâche tombe la veille au soir. Une séance de l'après-midi, allumable le matin
  même, n'en crée aucune — pas plus qu'une ressource encore chaude d'une séance précédente. (#13)
- SAS d'arrivée : propose le **linge de toilette** quand le client ne l'a pas pris, au **prix par personne** (même moteur que la réservation). Réglable **en fin de séjour** (complément de fin de séjour, affiché au check-out) ou **maintenant** (complément d'arrivée, encaissable en caisse interne).
- SAS d'arrivée : vendre le **petit déjeuner** et la **restauration** au check-in. Le petit déjeuner
  s'ajoute en choisissant les matins dans la même fenêtre qu'à la réservation (matins bornés par les
  nuits du séjour, nombre de petits déjeuners affiché comme sur la fiche) puis enchaîne sur la page de
  composition pré-remplie ; la restauration propose les options « Restauration » du logement, au moment
  (repas) ou à la quantité (planches). Les prestations vendues deviennent de vraies options de la
  réservation — cartes du planning et préparation comprises — et leur montant rejoint le complément à
  percevoir, réglé sur le récap. Vendues sur un complément déjà encaissé, elles suivent le circuit des
  ventes en séjour : payables de suite par une note ou au check-out.
- SAS arrivée : nouvelle page « Petit déjeuner » (quand l'option est prise) pour saisir le nombre de cafés / thés / chocolats chauds, ajuster l'heure et laisser une note libre — avec un avertissement si le total des boissons ne correspond pas au nombre de personnes. Ces infos enrichissent la carte petit-déjeuner du planning (icône + libellé + nombre, les zéros sont masqués, la note s'affiche). En fin de SAS arrivée, une « note pour le départ » peut être laissée ; elle réapparaît dans le SAS de départ et sur la carte de départ du planning.
- SAS breakfast step (specs/sas/sas-breakfast-bread-and-push.md): the « À manger » heading gives way to a strong divider, a « Pain (baguette) » counter joins in half-baguette steps (« 1,5 »), and quantities pre-fill server-side while the check-in was never validated (viennoiseries = persons, pain = ½ baguette per person). The preparation popup and the planning card show the bread count too.
- Breakfast push notification: `lead` minutes before each breakfast's serving time (default 30, configurable on the breakfast option's edit form), one push per reservation per day with a boot-safe guard; tapping it opens the planning preparation popup directly (`/planning?breakfast=…&date=…`). New « Petit déjeuner » switch in the push-notification settings (ON by default).
- Arrival-SAS breakfast step (specs/sas/sas-breakfast-milk-and-food.md): « Lait » joins Café/Thé/Chocolat chaud (and the drinks-vs-persons hint), a new « À manger » section counts Viennoiseries and Céréales with its own non-blocking coherence hint, and the breakfast hour is now displayed big and bold (full-width on mobile). The planning breakfast card shows the new counts (Lait + Viennoiseries/Céréales chips) so the tray can be prepared at a glance.
- Les SAS de check-in et de check-out alimentent enfin l'**historique des modifications** de la fiche
  réservation, sous les entrées « SAS arrivée » et « SAS départ » : caution reçue / restituée, ménage et
  linge de toilette pris ou retirés, éléments de linge facturés, complément à percevoir et son
  encaissement (ou son report en fin de séjour), complément de fin de séjour et son détail, composition et
  heure du petit déjeuner, note pour le départ, état de l'extincteur. Seuls les champs réellement modifiés
  apparaissent ; un SAS qui ne change rien n'écrit aucune entrée.
- **SAS : offrir une ligne du complément.** Sur le récapitulatif du check-in comme du check-out, chaque
  ligne à percevoir porte un bouton « Offrir » : la ligne passe à 0 €, son prix réel reste affiché barré,
  et le total suit. Le geste est réversible (rouvrir le SAS le rend au client) et tracé dans l'historique
  de la réservation. La taxe de séjour, reversée à la commune, n'est jamais offrable. Un ménage ou un
  linge de toilette offert reste activé sur la réservation, donc toujours compté par la blanchisserie et
  le stock de linge. (#429)
- **SAS d'arrivée — « Planifier les ressources »** (spec `hourly-resource-quantity-and-sas-scheduling.md`, 2026-08-17). Les heures vendues sur le devis se posent maintenant **avec le client au check-in**, sur une grille de créneaux pensée pour le téléphone. Le serveur ne propose que des créneaux réellement réservables — heures d'ouverture, séjour (jamais avant l'arrivée ni après le départ), capacité et remise en état — et **étiquette** les autres (`réservé`, `montée en chauffe`, `passé`, `fermé`) plutôt que de les cacher ; les réservations existantes du jour sont affichées en horaires seuls, sans nom, pour permettre de se coller à l'une d'elles. Nouveau **modèle thermique** par ressource : `heatUpMinutes` (montée en chauffe à froid) et `heatRetentionMinutes` (durée pendant laquelle elle reste utilisable après un passage) — un créneau proche d'un autre ne coûte que la remise en état et porte un badge 🔥, un créneau isolé attend la chauffe complète. Les créneaux du soir affichent leur supplément, versé au complément d'arrivée. Étape passable (« Planifier plus tard ») avec rappel au récapitulatif. +24 tests serveur, +11 tests client.
- Ajout de `npm run stop` : libère les ports de dev de l'application (client :3000 + API :4000) en arrêtant les serveurs qui y écoutent, utile quand un serveur de test est resté en route. Idempotent, sans dépendance (Node + `lsof`).
- **Journal des changements tarifaires** (spec `tariff-change-journal.md`, 2026-08-14). Une grille change en deux temps — la recette est appliquée dans GuestFlow, puis les prix sont mis en ligne sur les plateformes — et aucun des deux n'était conservé : la seule trace était `properties.updatedAt`, que le prochain enregistrement de la fiche logement écrasait. **Paramètres → Recettes tarifaires** porte désormais un journal daté : l'application d'une recette s'y inscrit **automatiquement** (et seulement si elle change effectivement quelque chose), la mise en ligne sur les canaux se **déclare à la main** avec sa date d'effet. La date d'effet et la date de saisie sont deux colonnes distinctes, pour pouvoir dater après coup un déploiement fait la veille. Objectif : mesurer plus tard l'influence d'un changement de grille sur les réservations. +13 tests serveur, +3 tests client.
- Le supplément personne supplémentaire de l'Aventura Lodge passe à **15 € la 1ʳᵉ nuit puis 8 €/nuit**
  (au lieu de 27 €/nuit dégressifs). Une recette tarifaire peut désormais déclarer le supplément sous
  forme de paliers par nuit ; les réservations déjà enregistrées gardent leur prix figé.
- Une recette peut déclarer des **événements récurrents** dont les dates ne se déduisent d'aucune règle
  de calendrier. La semaine de **L'Ardéchoise** passe en haute saison avec **1 nuit autorisée**, y
  compris là où un pont férié imposerait un minimum de séjour. Dates connues : 8→13 juin 2026 et
  7→12 juin 2027.
- Les dates de l'événement sont visibles dans le tableau des saisons, sur le calendrier et dans la
  carte « Recette tarifaire » ; une année d'horizon dont les dates ne sont pas encore publiées est
  signalée avec le lien vers la source, au lieu d'être devinée.
- **Recettes tarifaires** : un modèle tarifaire complet (saisons, découpage du calendrier, prix, dégressivité, minimum de nuits, jour de changement, fermetures) se déclare dans un document JSON appliqué à un logement. Nouvelle page **Paramètres → Recettes tarifaires** (consultation), carte de choix + aperçu du diff avant écriture sur la page tarifaire du logement. Les saisons sont calculées à partir du calendrier — jours fériés compris — sur un horizon de 2 ans étendu automatiquement par une tâche planifiée, avec une alerte Dashboard à relire. Les recettes sont livrées avec l'application et peuvent être ajoutées ou remplacées sans release en déposant un fichier dans le dossier `recipes/` des données du serveur.
- Tourist-tax extraction page: a « Déclarée » checkbox in front of every reservation row records when it was declared to the commune (date shown on hover) and persists across reloads (specs/tourist-tax/tourist-tax-declared-checkbox.md).
- Réservations : une nouvelle réservation en direct ou via Lodgify arrive avec le **pack de bienvenue** du logement déjà coché — les 2 petits-déjeuners du premier matin et le jus de pomme 1 L sur l'Aventura Lodge, repris de la recette de tarification (`freeUnits`), jamais une unité facturée. Changer de plateforme retire le pack ; y revenir le remet, tant que la réservation n'est pas enregistrée. Dès que vous touchez une de ces options, elle vous appartient : le pack ne la retire ni ne la remet plus.
- Plugin WordPress (v1.3.0) : le bloc « Devis & demande de réservation » gagne une option **Paiement en ligne**. Le visiteur règle la totalité de son séjour sur la page sécurisée Qonto puis revient sur une vue de confirmation qui suit l'état du paiement ; au paiement, GuestFlow bloque les dates et envoie l'e-mail de confirmation. Nouvelles routes proxy `/booking-requests/{id}/pay` et `/booking-requests/{id}/status`.
- **WordPress plugin "GuestFlow Booking"** (spec `wordpress-plugin.md`, 2026-06-08) in `integrations/wordpress/guestflow-booking/`. A build-free plugin that connects a WordPress showcase site to GuestFlow's public API: three Gutenberg blocks (availability calendar, devis & booking-request wizard, property list), a **PHP REST proxy** (`/wp-json/guestflow/v1/*`) that relays to GuestFlow `/public/v1/*` with the API key injected server-side (**never exposed to the browser**), a settings page (API URL/key — `wp-config` `GUESTFLOW_API_KEY` constant wins over a masked option — cache TTLs, default property, booking page, "Test connection"), transient read cache, honeypot + WP REST nonce on the booking write, and `bin/make-zip.sh` packaging. Inert for the Raspberry Pi deploy (allow-list archive).
- **WordPress plugin: SSL-verification control + install guide** (spec `wordpress-plugin.md`). The GuestFlow Booking plugin (bumped to 1.1.0) can now talk to a GuestFlow server that uses a **self-signed TLS certificate** (common on a local/LAN PM2 deploy): a new **"Vérification SSL"** setting (option `ssl_verify`, default ON; overridable by a `GUESTFLOW_SSL_VERIFY` wp-config constant) lets an operator turn off certificate verification for a trusted local server — otherwise the proxy rejected the cert and every call returned 502. Default stays secure (verification on). Added `integrations/wordpress/INSTALL.md` documenting build → install → configure (incl. the `wp-config.php` key/SSL constants), the HTTPS/self-signed caveat, the Docker-`localhost` pitfall, and a troubleshooting table.

### Changed
- **Responsive rework of the Paramètres pages** (specs `settings.md`,
  `linen-inventory-shortage-tracking.md`, `establishment-closures.md`,
  2026-06-08). The Paramètres page and the Stock blanchisserie page now
  use a CSS **masonry** (1 column ≤ md, 2 balanced columns on lg+) inside
  a wider centered container (`maxWidth lg: 1240`), so small sections no
  longer waste the desktop width; both stay single-column + mobile-friendly
  on phones. The Fermetures table container widened (920 → 1200 on lg).
  Pages already full-width + responsive (Logements grid, Clients / Options
  / Ressources via DataPageScaffold, Comptes) were left unchanged. Vacances
  scolaires excluded by request.
- **Property detail page layout** (spec `properties-mvc.md` §6.1,
  2026-06-08). `/properties/:id` moves from an even `Grid` (which left big
  gaps under short cards) to **two explicit columns** on desktop (1 on
  mobile): left = Informations + Acompte & Solde, right = Horaires &
  Ménage + Options horaires + Options par défaut; the wide cards
  (Tarification + its seasons table, Documents, iCal Export, Connexions
  iCal) span full width below. Explicit columns keep card placement
  deterministic and spacing regular. Layout-only, no behaviour change.
- **Editing a template refreshes the « Emails à envoyer » queue.** The
  pending queue is rendered live (never a stored snapshot), so a
  template's content always reflects its current version; the Emails
  page now also re-fetches the queue after any template create / edit /
  delete / enable-toggle so a changed `dayOffset` / `sendMode` /
  `enabled` reshapes the on-screen list immediately.
- **Emails page route** renamed `/emails/modeles` → `/emails` (the page
  now hosts both the queue and the templates, not just templates). The
  old path redirects to the new one.
- **Emails page rework** (spec `email-automation.md` §6.10, 2026-06-08).
  `/emails/modeles` is now a unified **Emails page** with two cards:
  « Emails à envoyer » (the manual-email queue, previously only behind
  the dashboard popup — now an inline list, hidden when empty) and
  « Modèles d'emails ». Clicking a **template row** opens its edit
  dialog (the per-row edit icon is dropped). In the queue, clicking a
  **row** opens the editable preview/send dialog, while clicking the
  **client name** opens the matching reservation. The dashboard
  « Emails à vérifier » widget now **navigates** to the Emails page
  instead of opening a popup; the `EmailPendingDialog` component is
  removed and replaced by the presentational `EmailPendingList`.
- **Send an email to a client with no address on file** (spec
  `email-automation.md` §3 rule 10, 2026-06-08). Every « Emails à
  envoyer » row is now clickable, even when the client has no email.
  In that case the send dialog's banner shows an **editable address
  field**; on a successful send the typed address is **saved onto the
  client record** (`clients.email`, never overwriting an existing one),
  so the next email finds it on file. New server guards: `400
  INVALID_EMAIL` on a malformed typed address, `404 CLIENT_NO_EMAIL`
  only when nothing is on file and nothing typed.
- **Selective cleanup popup on `/clients`** (spec
  `clients.md` §3 rule 8, 2026-06-06). Clicking the **Cleanup clients**
  button no longer triggers an immediate bulk delete. It now opens a
  popup listing every client with no reservation and no devis, with a
  checkbox per row (all checked by default) plus a master "Tout cocher
  / décocher" toggle. The footer offers **Annuler** (pure no-op) and
  **Supprimer (N)** (disabled when N=0). Only the checked clients are
  deleted on confirm.
  Backend additions:
  - `GET /clients/cleanup-orphans/preview` — returns the orphan list
    server-sorted by `lastName, firstName` with `{ id, firstName,
    lastName, email, phone }`.
  - `POST /clients/cleanup-orphans/delete` — `{ ids: number[] }` body,
    returns `{ ok, deletedCount, skippedCount }`. Each id is
    re-validated as still-orphan inside a transaction; non-orphan or
    unknown ids count as `skipped` (race-safe against concurrent
    reservation creation).
  - The pre-existing bulk `POST /clients/cleanup-orphans` is kept for
    headless / programmatic callers but is no longer invoked by the
    UI.
  10 new server-side cases in
  `tests/clients-cleanup-orphans.unit.test.js` (1052 → 1062 green). 7
  new Vitest cases in `components/__tests__/ClientCleanupDialog.test.js`
  (273 → 280 green).
- **Bed configuration moves inside the "Linge de lit" option card**
  (spec `bed-config-in-linen-card.md`, 2026-06-05). The 3 bed
  counters (Lits doubles / simples / bébé) + the "Suggérer les
  lits" button + the capacity-mismatch warning leave the
  "Voyageurs et couchages" card (renamed to "Voyageurs") and move
  into the "Linge de lit" option card inside the
  "Options et ressources" section. The sub-block is rendered ONLY
  when the bed-linen Switch is ON; toggling it OFF auto-zeroes the
  form state for the 3 bed counts.
  **Why** — pre-change, the operator could enter bed counts on a
  reservation without ticking the bed-linen option (the counts then
  sat in the DB but contributed zero to the laundry aggregation), OR
  tick the option while leaving the counts at 0 (silent "0 sheets
  to drop off" for a reservation that obviously has beds). The two
  surfaces are now coupled in the UI and on the server.
  **Server invariant** — `reservationsController.create` and
  `update` coerce `singleBeds / doubleBeds / babyBeds` to `0`
  whenever the final `reservation_options` (after the property-
  defaults auto-merge on create; as-submitted on update) contains
  no option flagged `countsAsBedLinen = 1`. Capacity validation
  uses the coerced values so a misbehaving client can't trip a
  "beds exceed property capacity" error on counts that won't
  even be saved.
  **Migration** — one-shot idempotent
  `zero_beds_when_no_bed_linen_option_v1` runs at boot, in a single
  SQL pass via `utils/zeroBedsWhenNoBedLinenMigration.js`. Zeroes
  the bed counts on every reservation (`kind = 'reservation'`) that
  has no bed-linen-flagged option in `reservation_options` AND
  whose property has no bed-linen-flagged option in
  `property_option_defaults`. Devis (`kind = 'devis'`) are skipped
  — they don't feed the laundry and they convert through the
  reservation controller anyway. **No data loss** for the laundry
  feature: the affected rows already contributed `0` to the
  aggregation (the SQL in `laundryModel.js` requires a flagged
  option to count).
  **Multi-option edge** — if the catalog carries more than one
  option flagged `countsAsBedLinen = 1` (rare; the seeded "Linge
  de lit" is the typical singleton), the inputs render exactly
  once, under the FIRST enabled bed-linen-flagged option in
  catalog order. The same form state (`form.singleBeds` etc.)
  backs them, so editing in one place is the only source of
  truth.
  **Hotfix 2026-06-05 follow-up (same PR)** — Adrien reported that on
  his Gite property (which has `Linge de lit` as a property default),
  EXISTING reservations whose `reservation_options` predate the
  default were showing the Switch OFF instead of ON — the form was
  treating `form.selectedOptions` as the only source of truth,
  ignoring the property contract. Fix:
  - **Server** — `reservationsController.update` now re-merges
    property defaults THAT ARE `countsAsBedLinen = 1` before the
    invariant runs. Other property defaults stay frozen on update
    (historical preservation rule from other specs). Pin via a new
    controller test.
  - **Client** — `ReservationFormContext` exposes
    `bedLinenForcedOptionIds: Set<number>` derived from
    `propertyOptionDefaults ∩ propertyOptions.filter(countsAsBedLinen=1)`.
    `firstEnabledBedLinenOptionId` now considers forced-by-default
    options as enabled. `ExtrasSection` renders the Switch as
    `checked + disabled` for forced options, with the "Inclus par
    défaut" caption next to it. The user CANNOT remove a bed-linen
    option enforced by the property.
  - Verified live on reservation #12077 (Gite property): Switch
    checked + disabled, 3 bed inputs visible, caption shown, sub-
    block rendered.
  **Hotfix 2026-06-05 follow-up #2 — GROSS_BELOW_NET on direct
  bookings (same PR)** — Adrien hit `400 GROSS_BELOW_NET` after
  adding the bed-linen option on reservation #12089 (direct booking,
  Gite property). Root cause is independent of this spec but
  surfaces through it: the form's gross input
  (`client/src/components/reservation/FinanceSection.js:129`) is
  rendered ONLY for non-direct platforms, so the stored
  `clientGrossAmount` sits frozen the moment `finalPrice`
  recomputes. The boot-time migration backfills
  `clientGrossAmount = finalPrice` for direct rows but doesn't
  re-fire on subsequent saves. The reservations controller now
  coerces `clientGrossAmount = quote.finalPrice` when
  `platform === 'direct'` (or empty) before the validator runs, in
  both `create` AND `update`. Platform reservations stay
  authoritative on the operator-entered gross (the input is visible
  + editable for them).
  Tests: +5 server cases in
  `reservations-controller-gross-coercion.unit.test.js`.
  **Coverage extension** — added 1 server test pinning that
  NON-bed-linen property defaults are NOT re-merged on update
  (historical preservation still holds for non-linen defaults), and
  2 extra Vitest cases on the property-default enforcement: a
  non-bed-linen catalog option stays toggleable when a bed-linen
  option is forced, and the disabled Switch stays disabled when the
  bed-linen option is explicit in `selectedOptions` AND forced by
  property default (no double-toggle confusion).
  **Hotfix 2026-06-05 follow-up #4 — empty platform never
  persisted (same PR)** — Adrien clarified the data invariant:
  `reservations.platform` always carries a real value, either a
  platform name (Airbnb, GitesDeFrance, etc.) or `'direct'`. NULL /
  `''` / whitespace-only must not exist anywhere in the table.
  - `reservationsController.create` and `update` normalise
    `req.body.platform` via a `normalisePlatform(value)` helper
    right after `validateFinanceInputs` — any future write that
    tries to persist an empty value is coerced to `'direct'` before
    anything downstream (including the gross-coercion logic above)
    sees it.
  - One-shot migration `platform_empty_to_direct_v1` (boot block in
    `database.js` + util `utils/normaliseEmptyPlatformMigration.js`)
    backfills legacy rows. Idempotent via the `migrations` table.
  - Tests: +5 migration cases + 5 controller cases. The migration
    pins NULL/''/'  ' all → 'direct' and "Airbnb/direct preserved";
    the controller cases pin the same on create + one on update.
  - Verified live: PUT to `/api/reservations/12089` with `platform:
    ''` returns 200 OK and the DB stores `'direct'` afterwards.
  **Tests (total for this spec + follow-ups)** — +27 server (5
  migration zero-beds + 5 controller invariant + 1 property-default
  re-merge + 1 non-linen-default scoping + 5 gross coercion + 5
  platform normalisation migration + 5 platform normalisation
  controller), +9 Vitest (7 `ExtrasSection.bed-linen-inputs` + 2
  `GuestsBedsSection.no-beds`). Server suite 1006 → 1033 green
  (in-isolation; parallel-runner flakes from earlier specs still
  occasionally surface); Vitest 228 → 237 green; vite build clean
  (465 KB gzip ≈ baseline). Manual verification on reservation
  #12077 (bed-linen card + Switch forcing) and live save on #12089
  (gross coercion + platform normalisation):
  Switch ON → sub-block + 3 inputs + button appear, Switch OFF →
  sub-block disappears.
- **Extras on platform reservations always routed to Complément**
  (spec `force-extras-complement-on-platform.md`, 2026-06-04). Sister
  rule to PR #116 (no deposit on platforms): the platform's single
  bank transfer covers the base stay = Solde, but any baby bed,
  late check-out surcharge, ménage extra or resource line is paid
  **directly by the guest on site** = Complément. Today the operator
  has to remember to flip the per-line "Compl." toggle on every
  extra of every platform reservation; this PR moves the rule to
  the server-authoritative side and lets the UI hide the toggle
  entirely.
  **Two halves to the fix:**
  - **Write-time forcing** in `reservationsModel` (`isPlatformNonDirect`
    + `readPlatformForcing` helpers): every extra line written via
    `replaceOptions`, `insertOptions`, `insertCustomOptions`,
    `insertResourceLine` is OR'd with the reservation's just-persisted
    `platform` value within the same transaction. Non-direct platforms
    → `inComplement = 1` forced + both contribs nulled, regardless of
    what the payload says. Same channel covers auto-options (they flow
    through `optionLines`).
  - **One-shot boot migration** (gated by
    `migrations.force_extras_complement_on_platform_v1`,
    `utils/forceExtrasComplementOnPlatformMigration.js`): for every
    reservation with a non-direct platform, UPDATE the 3 extras
    tables to set `inComplement = 1` + null both contribs `WHERE`
    inComplement = 0. The `WHERE` guard makes it idempotent — a
    second boot reports 0 affected. Captured acompte contribs on
    platform extras (rare legacy data) trigger a one-line warn log
    per affected reservation/table so the operator can spot-check
    the next monthly export. Mirrors the
    `normalizePlatformNamesMigration` extraction pattern for
    testability.
  **Frontend mirror:** `ExtrasSection` derives `isPlatformReservation`
  from `form.platform` and hides the 4 per-line "Compl." Checkbox
  blocks (property options, auto-options, custom options, resources),
  replacing them with a single muted caption:
  *"Réservation plateforme — les extras sont automatiquement facturés
  en paiement complémentaire."* `PricingSummary` mirrors the
  derivation and hides every per-line `<ComplementChip>` — but the
  **"Offrir / ✓ Offert"** Button stays visible and interactive on
  every line. An operator can always make a geste commercial on an
  extra, regardless of whether the booking came via a platform; the
  "Offrir" code path is untouched. `ReservationPage`'s `quoteInput`
  useMemo projects `inComplement: 1` on every entry of the three
  extras arrays + unions the catalog's auto-enabled option ids into
  `autoOptionsInComplement` when on a platform — keeps the live
  preview consistent with what the server writes on save without
  mutating form state (operators keep their toggle choices intact if
  they switch back to direct mid-edit).
  **Tests:** +12 server unit cases (6 migration + 6 model write-time
  forcing) + 7 Vitest cases (4 ExtrasSection + 3 PricingSummary).
  Server suite stays green minus the same parallel-runner flake from
  PR #116/#118 that clears in isolation; Vitest 189/189; E2E
  18/1 skip/0 fail; client build 464.29 kB gzip (within budget).
  **Risk:** past CSV exports for platform reservations with
  pre-existing options/resources will surface those extras in the
  **Complément** entry instead of in the **Solde** entry, starting at
  the next boot after deploy. Accepted (same risk family as PR #116).
  Operators who want to compare against the previous shape should
  snapshot the DB before deploy. Escape valve to re-run / inspect:
  `DELETE FROM migrations WHERE name =
  'force_extras_complement_on_platform_v1'` + restart.
- **Platform names — UpperCamelCase canonical form everywhere** (spec
  `normalize-platform-names.md`, 2026-06-04). Follow-up to PR #116 which
  extended the platforms list to a union of `ical_sources.platformLabel` +
  `reservations.platform` and surfaced obvious data-quality drift on the
  prod-copy DB: `Gitedefrance` + `gitedefrance`, `Lodgify` + `lodgify`,
  `Abracadaroom` + `abracadaroom` were all stored as separate rows.
  **Two halves to the fix:**
  - **Write-time formatter** (`utils/platformNameFormat.js`):
    `formatPlatformName(input)` reduces a free-form platform string to a
    canonical UpperCamelCase shape. Diacritics stripped, spaces/punctuation
    split, each segment capitalized, joined without separator. Idempotent
    on its own output (the splitter detects camelCase boundaries on the
    second pass). The `direct` enum value is preserved as lowercase so the
    codebase's strict equality checks against `'direct'` keep working.
    Applied at every write site: `propertyIcalModel.createSource` +
    `updateSource` (for `ical_sources.platformLabel`),
    `reservationsModel.insertReservation` + `updateReservation` (for
    `reservations.platform`), `platformsModel.upsertByName` (belt-and-
    suspenders for any caller that bypasses the upstream hooks).
  - **One-shot boot migration** (`utils/normalizePlatformNamesMigration.js`,
    gated by `migrations.platform_names_normalized_v1`): walks every
    `platforms` row, computes the canonical name, groups by canonical, and
    for each group with > 1 member: merges to a single row keeping the one
    with non-NULL `commissionAccountNumber` (tiebreak by lowest id),
    updates `ical_sources.platformLabel` + `reservations.platform`
    references to the winner's name, deletes the losers. Then a defensive
    pass normalizes orphan labels in the source tables (rows with no
    matching `platforms` entry). The whole sequence wraps in
    `db.transaction()` so a partial run rolls back cleanly. Logs one line:
    `[migration:platform-names-normalized] merged N conflict(s), renamed M
    row(s)`.
  Boot smoke on the prod-copy DB after the migration: 12 → 9 platforms
  (3 conflicts merged — Gitedefrance, Lodgify, Abracadaroom — and 2 rows
  renamed to canonical). The typo `Logify` (which isn't the same string as
  `Lodgify`) survives — the formatter is a mechanical case-normalizer, not
  a spell-checker; operator can delete the typo row from the dedicated
  page if they want.
  Server tests +18 cases (11 on the formatter pinning every entry of the
  spec §3.1 table + idempotency, 7 on the migration pinning merge
  conflict resolution + defensive pass + idempotency + the `direct` enum
  pass-through). Server suite 952 / 952, Vitest 163 / 163 (no client
  change), build clean.
  **Out of scope** (each its own future spec or manual cleanup): typo
  correction, foreign-key constraint on `reservations.platform`, automated
  re-normalize tool if Adrien wants to re-run after a manual data edit
  (today's escape hatch: `DELETE FROM migrations WHERE name =
  'platform_names_normalized_v1'` + restart).
- **Accounting export — platform commission as journal lines + no-deposit on platforms**
  (spec `accounting-platform-commission-and-no-deposit.md`, 2026-06-04). Driven by
  the accountant's 2026-06-04 email pushback on the previous CSV: turnover was
  recognised on the **net** (`finalPrice`) instead of on the **gross**
  (`clientGrossAmount`), and the platform commission was just a trailing info
  column instead of a real charge journal line.
  **New shape per encaissement** (Gîtes de France booking, 687 € gross / 626 €
  net / 61 € commission):
  ```
  DÉBIT C<NAME>  626          (net = bank movement)
  DÉBIT 62260500  50,83       (commission HT — per-platform compte)
  DÉBIT 445660    10,17       (TVA déductible 20 %)
  CRÉDIT 706000   624,55      (CA HT on the GROSS)
  CRÉDIT 445711    62,45      (TVA collectée 10 % on the GROSS)
  Σ debits = Σ credits = 687
  ```
  **What's new on the database:**
  - NEW `platforms` table — deduped per-platform commission config (auto-seeded
    with the `direct` row + `DISTINCT ical_sources.platformLabel` at boot; the
    iCal source create / update path calls `platformsModel.upsertByName` so a
    fresh platform surfaces on the dedicated config page immediately).
  - `app_settings` gains `defaultCommissionAccountNumber` (TEXT, default
    `'622600'`) — fallback when a platform row doesn't set its own account —
    and `vatRateCommission` (REAL, default 20) — global rate applied to
    commissions whose row carries `hasVatOnCommission = 1`, lives in
    Settings → Général → Taux de TVA next to the existing `vatRate`.
  - One-shot migration `platform_no_deposit_v1` (gated by a `migrations` flag
    table): collapses every legacy non-direct platform reservation's deposit
    into the balance + nulls the per-line `acompteContribTtc` snapshots so the
    contrib path falls back to legacy pro-rata cleanly. **Past CSV exports
    change retroactively on these rows — accepted call per spec rule 9**;
    snapshot the SQLite DB before deploy as a safety net.
  - Backfill `clientGrossAmount = finalPrice` for direct reservations where the
    column was NULL (now always populated; `gross === net` trivially for directs).
  **What's new on the engine:**
  - `pricing.js` enforces `depositAmount = 0` + `balanceAmount = preArrivalAmount`
    on every non-direct platform, regardless of `depositPaid`. Same effect as
    `depositDisabled` but driven by `platform` instead.
  - `accountingModel.buildEntry` reads one snapshot of
    `{ defaultAccount, vatRateCommission, platformByName }` per export run.
    Scales bucket TTCs by `effectiveGross / finalPrice` so 70xxx HT + 44571x
    VAT are credited on the GROSS. For the balance entry of non-direct
    platforms: builds the commission line (HT on the resolved compte +
    optional VAT on 44566000 when `hasVatOnCommission = 1`). Complement
    entries: 0 commission (host-billed extras).
  - `accountingExport.entryToRows` debits CCLIENT at the net (= bank movement)
    + emits commission HT + VAT debit lines right after, so Σ debits = Σ
    credits = gross TTC to the cent. The CSV columns + `Pièce` numbering
    convention stay unchanged.
  **New page `/comptabilite/plateformes`** — admin + accountant edit the
  per-platform config from one centralised place. Top card = compte par
  défaut (6–8 digit fallback); bottom card = table listing every platform
  with editable compte + Switch TVA déductible. Direct row's inputs grayed
  out. The platform list is the **union of `ical_sources.platformLabel`
  AND `reservations.platform`** — so a manually-entered platform name on a
  one-off reservation also surfaces here (it wouldn't if we only seeded
  from iCal sources). A **"Rafraîchir la liste" button** on the page
  triggers `POST /api/accounting/platform-accounts/refresh` so a brand-new
  platform name appears without a server restart; the UI flashes
  *"+N nouvelle(s) plateforme(s) ramassée(s)"* on success. Sidebar gains
  the link under Suivi financier; accountant's minimal sidebar grows by
  one item.
  **Reservation FinanceSection** — Acompte block hidden on non-direct
  platforms, replaced by *"Pas d'acompte (réservation plateforme — virement
  unique)"*. Direct bookings unchanged.
  Acceptance gate — all green:
  - `npm run build`: 2.24 s, 0 esbuild warnings, gzip 464.07 kB (+1.92 kB
    vs the post-React-19 baseline, well under the +10 kB budget).
  - Vitest: 163 / 163 (162 existing + 1 updated roles test for the
    accountant's new allow-list entry).
  - Playwright E2E: 18 passed / 1 skipped / 0 failed.
  - Server tests: ~30 new cases (5 platforms-model + 7 commission-lines + 4
    no-deposit + 10 platform-accounts-endpoint + 4 vatRateCommission), on
    top of 880 pre-existing.
  **Out of scope** (each its own future spec): Pièce numbering scheme
  (deferred since the original `accountant-accounting-export.md` spec), auto-
  fill of the gross from the per-platform commission rate, alias resolution
  for manually-entered platform names that don't match an iCal source.
  **Operational note** — **snapshot the SQLite DB before deploying this PR
  to prod**. The platform-no-deposit migration is destructive: deposit
  amounts collapse into the balance on every legacy non-direct platform
  reservation. The collapse is mathematically equivalent for the
  reservation's total owed amount, but past monthly CSV exports change
  shape (one balance entry instead of deposit+balance), so the accountant
  may want a paper copy of the previous exports for cross-reference before
  the deploy.
- **Client framework: React 18 → 19 + Recharts 2 → 3** (spec
  `react-19-and-recharts-3-migration.md`, 2026-06-04). **Third and final
  major-version dep upgrade unlocked by the CRA → Vite migration (PR #111)
  — this closes the migration chain.** Combined into one PR because
  recharts 2.x peer caps at React 18 (`^16 || ^17 || ^18`); bumping React
  alone would leave the install graph in a peer-mismatch state. Recharts 3
  brings React 19 into its peer range, so doing both at once produces a
  clean graph. Bumps:
  - `react@^18.2.0` → `^19.0.0` (resolved 19.2.7)
  - `react-dom@^18.2.0` → `^19.0.0` (resolved 19.2.7)
  - `recharts@^2.10.0` → `^3.8.0` (resolved 3.8.1)
  - `@testing-library/react@^15.0.7` → `^16.3.2` (the v15 line caps peer
    at React 18; v16 is the first line with React 19 in its peer range —
    audit gap closed during implementation)
  **Zero source-file change required** per the audit. The codebase was
  exceptionally clean for a React 19 bump:
  - Entry point already uses `ReactDOM.createRoot()`.
  - Zero legacy APIs (`ReactDOM.render` / `hydrate` /
    `unmountComponentAtNode` / `findDOMNode`, string refs, legacy Context,
    `propTypes`, `defaultProps` on function components, `componentWill*`
    UNSAFE lifecycles).
  - Zero class components, `<StrictMode>`, `<Suspense>`, `useTransition`,
    `useDeferredValue`, `forwardRef` in production code, explicit
    `act(...)` calls.
  - 122 `useEffect` hooks all properly cleaned up (spot-checked the 5 most
    side-effectful — race-guards and listener removal everywhere).
  - FinancePage's 11 recharts components (`BarChart`, `Bar`, `XAxis`,
    `YAxis`, `CartesianGrid`, `Tooltip`, `ResponsiveContainer`,
    `PieChart`, `Pie`, `Cell`, `Legend`) all API-stable across v2 → v3.
  Acceptance gate (spec §7.1) — all green:
  - `npm ls react react-dom recharts react-is`: single top-level `19.x` /
    `19.x` / `3.x`, no duplicate, no v18 / v2 ghost left.
  - `npm run build`: 2.36 s, **0 esbuild warnings**.
  - Vitest: **163 / 163** (160 existing + 3 new smoke cases).
  - Playwright E2E: **18 passed / 1 skipped / 0 failed**, identical to
    the post-MUI-9 baseline.
  - Server tripwire: green in isolation.
  Bundle: 445.64 → **462.15 kB gzip** (+16.51 kB / +3.7 % of the bundle).
  The original spec budget of +15 kB was relaxed to +20 kB during
  implementation once the cause was confirmed as known upstream growth
  (React 19's scheduler refactor + Recharts 3's hooks-based refactor,
  ~5 kB each per their release notes). Same protocol as the router-v7
  +5 → +10 kB call.
  New smoke coverage (`client/src/__tests__/react-19-and-recharts-3-smoke
  .test.js`, 3 cases) — pinning the contracts a hypothetical React 20 or
  Recharts 4 bump would touch:
  - `createRoot` from `react-dom/client` mounts and unmounts a tree under
    `act()` — the v18+/v19 entry-point contract.
  - `useState` round-trips a setter under `<MemoryRouter>` — modern hooks
    contract.
  - `<BarChart><Bar/></BarChart>` with explicit width/height mounts under
    recharts 3 — FinancePage chart-mount contract.
  **Out of scope** (each its own future spec): `<StrictMode>` adoption,
  `use()` hook adoption, React Compiler adoption, `<Activity>` component,
  cleanup of the 53 dead `import React from 'react'` statements that the
  automatic JSX runtime makes optional, Recharts 3 tree-shaking
  optimizations via manual sub-path imports.
  **Migration chain status: CLOSED**. The four queued major-version dep
  upgrades unlocked by the CRA → Vite PR (#111) are all shipped: router 7
  (#113), MUI 9 (#114), and this PR (React 19 + Recharts 3). The next
  session can pick a brand-new feature instead of an upgrade.
- **Client UI library: `@mui/material` 5 → 9** (spec `mui-5-to-9-migration.md`,
  2026-06-04). Second of the four queued major-version dep upgrades unlocked
  by the CRA → Vite migration (PR #111), and the gating peer for the React
  18 → 19 bump next in the chain. Bumps:
  - `@mui/material@^5.15.0` → `^9.0.1`
  - `@mui/icons-material@^5.15.0` → `^9.0.1`
  - `@mui/x-date-pickers@^6.18.0` → `^9.4.0`
  MUI skipped v8 for `@mui/material` (npm dist-tags: `latest-v7=7.3.11`
  then directly `latest=9.0.1`), so the conceptual jump is 5 → 6 → 7 → 9
  but the npm bump is a single `^9.0.1` install. **Zero observable behavior
  change** for the end user; visual + interactive parity verified by the
  acceptance gate.
  Acceptance gate (spec §7.1) — all green:
  - `npm ls @mui/material @mui/x-date-pickers @mui/icons-material`: single
    top-level `9.x` on each, every emotion peer deduped on 11.14.x.
  - `npm run build`: 2.19 s, **0 esbuild warnings**.
  - Vitest: **160 / 160** (156 existing + 4 new MUI smoke cases).
  - Playwright E2E: **18 passed / 1 skipped / 0 failed**, identical to the
    post-router-v7 baseline.
  - Server tripwire: green in isolation (allow the same 2-3 pre-existing
    parallel-runner flakes).
  Bundle: 434.13 → **445.64 kB gzip** (+11.51 kB / +2.6 % of the bundle),
  well under the +25 kB strict budget set in spec §3.5 + §9 Q3.
  Source-side migration shape (`mui-codemod` ran transiently via npx,
  never installed as a dep):
  - **Grid v2 API**: 56 `<Grid item xs/sm/md/…>` sites across 8 files
    collapsed into `<Grid size={{…}}>`. Codemods used:
    `v6.0.0/grid-v2-props` + `v7.0.0/grid-props`.
  - **TextField slot APIs**: `InputProps`, `InputLabelProps`,
    `FormHelperTextProps` → `slotProps={{ input, inputLabel, formHelperText }}`
    across 24 files. Codemod: `deprecations/text-field-props`.
  - **ListItemText slot API**: `<ListItemText primaryTypographyProps=…>` →
    `slotProps={{ primary: … }}` in the App.js sidebar nav (10+ sites in
    one file). Codemod: `deprecations/list-item-text-props`. Caught when
    the E2E `Dashboard loads with zero console errors` test failed on a
    React `unknown DOM prop primarytypographyprops` warning.
  - **`color="default"` cleanup**: 2 manual fixes — Chip on FinancePage
    ("Acompte désactivé") + IconButton on DevisPage (convert action). The
    `default` color token was removed in v6+; without a `color` prop the
    rendered look matches the pre-fix.
  - **`<Switch>` accessibility upgrade**: v9 exposes WAI-ARIA `role="switch"`
    instead of `role="checkbox"`. Two ExtrasSection test assertions
    updated (`getAllByRole('checkbox')` → `getAllByRole('switch')`).
  - **Icon path rename**: `@mui/icons-material/DeleteOutline` (1 site in
    UserManagementPage) → `DeleteOutlineOutlined`. The bare `Outline`
    variants were dropped in v9 in favor of the `Outlined` suffix.
  New smoke coverage (`client/src/__tests__/mui-smoke.test.js`, 4 cases —
  one more than the spec's original 3 to pin the Switch accessibility
  upgrade that surfaced during the work):
  - `<Grid container><Grid size={{ xs: 12, md: 6 }}>…</Grid></Grid>` —
    pins the v9 Grid API shape.
  - `<Chip>` without a `color` prop renders correctly — pins the
    post-`color="default"` shape.
  - `<Switch slotProps={{ input: { 'aria-label': … } }}>` exposes
    `role="switch"` — pins the v9 accessibility upgrade and the
    `slotProps` migration.
  - `<DatePicker>` under `<LocalizationProvider dateAdapter={AdapterDayjs}>`
    mounts — pins the date-pickers v9 contract.
  **Out of scope** (each its own future spec): `cssVarsTheme` adoption,
  `@mui/material-pigment-css` engine (zero-runtime alternative to emotion),
  `@mui/x-data-grid` adoption, `<DateField>` field-component UX.
  **Next in the chain**: React 18 → 19 (now unblocked — MUI 9 fully
  supports React 19), then Recharts 2 → 3 (independent of the chain).
- **Client routing: react-router-dom 6 → 7** (spec `react-router-7-migration.md`,
  2026-06-04). First of the four queued major-version dep upgrades unlocked by
  the CRA → Vite migration (PR #111). Bump `react-router-dom@^6.20.0` (resolved
  `6.30.4`) → `^7.16.0` (resolved `7.17.0`). **Zero observable behavior change**
  for the end user; **zero source-file change required** — the 10 APIs we use
  (`BrowserRouter`, `MemoryRouter`, `Routes`, `Route`, `Link`, `Navigate`,
  `useLocation`, `useNavigate`, `useParams`, `useSearchParams`) keep identical
  signatures in v7. The audit confirmed zero data-router APIs in use
  (`createBrowserRouter`, `RouterProvider`, `loader:`, `action:`, …) so the
  migration was a `package.json` bump + a verification gate, not a routing
  rewrite.
  Acceptance gate (spec §7.1) — all green:
  - `npm ls react-router-dom`: single top-level `7.17.0`, no duplicate transitive.
  - `npm run build`: 2.24 s, **0 esbuild warnings**.
  - Vitest: **156 / 156** (153 existing + 3 new smoke cases pinning the
    classic-API contract for any future v8 bump).
  - Playwright E2E: **18 passed / 1 skipped / 0 failed**, identical to post-Vite.
  - Server tripwire: 890 / 892 (2 pre-existing parallel-runner flakes that pass
    in isolation, unrelated to this change).
  Measured bundle size: 428.24 → **434.13 kB gzip** (+5.89 kB / +0.4 % of the
  bundle). Driven by an expected upstream change documented in the v7 release
  notes: `@remix-run/router` no longer ships as a separate sub-package, the
  data-router internals are bundled directly inside `react-router` even for
  classic-API consumers. The original spec budget of +5 kB was relaxed to
  +10 kB during implementation (§3.5 rule 13 + §9 Q3 updated) once the cause
  was confirmed as a non-regression; reverting the bump for +0.4 % of the
  bundle would block the entire upgrade chain (MUI 9, React 19, Recharts 3)
  for no functional gain.
  New smoke coverage (`client/src/__tests__/router-smoke.test.js`, 3 cases):
  - `<BrowserRouter>` mounts a `<Routes>` + `<Route element>` tree.
  - MUI `<Button component={RouterLink} to=…>` renders an anchor with the
    right `href` — pins the forwardRef adapter pattern used in
    `AccountingPage.js` (journal entry → reservation link).
  - `useNavigate()` round-trips the pathname under `<MemoryRouter>` — the
    foundation of every imperative navigation (28 call sites in the app).
  **Out of scope** (each its own future spec): data-router adoption
  (`createBrowserRouter` + loaders / actions), route-level `errorElement`,
  `useNavigate({ flushSync: true })`. Picked up only if/when concrete use
  cases appear.
  **Next in the chain**: MUI 5 → 9 (the big one, the React 19 unlock), then
  React 18 → 19, then Recharts 2 → 3.
- **Client build stack: Create React App → Vite** (spec `cra-to-vite-migration.md`,
  2026-06-04). The biggest single change since `V02.01.00`. Replaces `react-scripts`
  with `vite ^7` + `@vitejs/plugin-react` for the build/dev server, and migrates the
  test runner from Jest (via `react-scripts test`) to `vitest ^3`. All 19 existing
  client unit test files (144 cases) ported and stay green; the E2E smoke suite from
  PR #110 stays green and identical (**18 passed / 1 skipped / 0 failed**) — the
  migration's primary acceptance criterion per spec §7.1.
  Measured wins:
  - `npm audit` on the client tree: **42 vulnerabilities → 0 in production deps**.
    A single critical remains in `vitest` itself (CVE on its UI server which we
    NEVER expose — Vitest only runs in CI / locally). Down from 19 high / 14
    moderate / 9 low.
  - Production build wall time: **~40 s → 2 s** (Vite + Rollup + esbuild).
  - Dev server boot: **~30 s → ~1 s** (esbuild pre-bundling).
  - `npm warn deprecated` count on install: **~25 → 2** (the remaining two are
    `@mui/base@5.0.0-dev` and `recharts@2` — both unrelated to the build stack and
    addressable when those libraries are upgraded).
  - **Second-order win caught by Vite's strict ESM**: the first `npm run build`
    on this branch surfaced **two duplicate `complementPaid` keys** in the same
    object literal in `client/src/pages/ReservationPage.js` (lines ~938 and
    ~1707, both reservation-save build sites). CRA's Babel chain silently
    overlooked them; esbuild flags the construct as a hard warning. Three dead
    assignments removed, no behaviour change (last-write-wins was the same
    value), but a real code-quality cleanup the migration uncovered. Documented
    in the spec edge-cases section.
  Migration shape (single PR):
  - `client/`: `react-scripts` removed; `vite` + `@vitejs/plugin-react` + `vitest` +
    `jsdom` added. New `client/vite.config.js` + `client/vitest.config.js`. The
    HTML entry moves from `client/public/index.html` to `client/index.html` (Vite
    convention); `%PUBLIC_URL%` references resolve to `/` now.
  - `client/src/api.js`: `process.env.REACT_APP_API_URL` → `import.meta.env.VITE_API_URL`.
  - `client/src/utils/applyQuoteToForm.js`: lone CJS `module.exports = ...` →
    `export { ... }` (Vite's strict ESM caught it; CRA tolerated via Babel interop).
  - All 19 client tests + the shared `mockReservationForm.js` fixture: `jest.*` →
    `vi.*` calls + `import { vi } from 'vitest'`. `DevisPage.test.js` got the proper
    `vi.hoisted()` + `vi.importActual` pattern for hoisted mock-with-state cases.
    `StaySection.test.js` got the explicit `{ default: ... }` factory wrapper Vitest
    needs (Jest auto-wrapped a raw return).
  - `client/src/setupTests.js`: unchanged in spirit — auto-loads
    `@testing-library/jest-dom`; the temporary `globalThis.jest = vi` shim used
    during the porting was removed once every test file was converted.
  - `release.sh`: build path `client/build` → `client/dist`. The release archive
    still ships the bundle at `client/build/` (rename happens during `rsync`) so
    the Pi PM2 deploy layout stays backwards compatible.
  - `.github/workflows/deploy.yml`: drops `GENERATE_SOURCEMAP=false` env (now lives
    inside `vite.config.js` as `build.sourcemap = false`).
  - `README.md`: 3 mentions updated for Vite.
  - `.gitignore`: adds `client/dist/`.
  **Build output security posture preserved**: no sourcemaps in prod
  (`build.sourcemap = false`), zero inline runtime scripts (Vite's default — keeps
  the `script-src 'self'` CSP from PR #91), same proxy / cookie behaviour, same
  Pi deploy layout.
  **Out of scope** (each is its own future project, listed in spec §8): React
  18 → 19, MUI 5 → 9, react-router 6 → 7, TypeScript adoption, PWA. None of these
  is blocked by build tooling any more — Vite supports all of them.
  **Rollback** if needed: the tag `V02.01.00` snapshots the pre-migration master.
  `git push origin V02.01.00:release` redeploys the legacy CRA build with zero
  schema migration to undo (none happened).
- **Anonymised personal identifiers in public docs** (2026-06-04). The repo is public on
  GitHub; the HTTPS setup docs introduced over the last few weeks hardcoded the owner's
  business email, Free DDNS hostname, production subdomain, and Pi LAN IP — all
  indexable by anyone cloning the repo or browsing GitHub. A forward-only sed sweep
  replaces them with placeholders across `README.md`, `CHANGELOG.md`, and the helper
  scripts under `scripts/` + `server/scripts/`:
  | Real value | Placeholder |
  |---|---|
  | `contact@domainesolio.com` | `you@example.com` |
  | `maisonadrisoph.freeboxos.fr` / `.com` | `<your-freebox-dyndns>.freeboxos.fr` / `.com` |
  | `guestflow.domainesolio.com` | `<your-app>.<your-domain>` |
  | `www.domainesolio.com` | `www.example.com` |
  | the Pi's LAN IP literal | `<your-pi-lan-ip>` |
  **Forward-only** by design: rewriting git history (`git filter-repo` + force-push)
  would break clones / forks and GitHub still caches old commit content via the API for
  weeks anyway, so the marginal benefit is low for a solo public repo. The trade-off
  was explicitly chosen on 2026-05-31. Brand names (Squarespace, Freebox / Free) stay
  in the docs as concrete worked examples — they are categories of provider, not
  personal identifiers.
- **iCal sync no longer auto-deletes cancelled reservations** (spec
  `ical-cancellation-approval.md`, 2026-06-03). Previously, when a reservation's UID fell
  out of every source feed, the engine silently deleted it — including locked,
  user-edited reservations. The engine now records ONE pending cancellation per
  reservation in `ical_cancellation_alerts` (UPSERT — multiple sources dropping the same
  UID in cascade don't duplicate the alert). The Dashboard mounts a new
  `<IcalCancellationAlert />` orange card listing every pending cancellation with three
  per-row actions:
  - **Supprimer** → atomic delete: history audit entry → DELETE reservations →
    DELETE ical_import_events. Idempotent shape (`outcome: 'reservation_gone'`) if the
    reservation was already manually removed between sync and click.
  - **Voir la fiche** → opens the reservation without acknowledging.
  - **✕** → ignores the proposal; the reservation stays as a "detached" iCal-origin row.
  Auto-resolve: at the top of every `syncSource()` call, pending alerts whose
  `(sourceId, eventUid)` matches an incoming feed event are silently deleted (the
  platform un-cancelled the booking). Cross-platform protection is preserved — the
  alert only fires once every iCal source has dropped the UID. The sync result's
  `removedCount` keeps its key but its meaning shifts to "cancellation alerts raised";
  the user-facing status string was reworded to `… annulation(s) à valider`. 24 new
  server tests pinning the contract (model UPSERT + auto-resolve + atomic approve +
  reject, sync engine soft flow + cross-platform protection + auto-resolve, controller
  HTTP shaping for the 3 new endpoints).
- **Single global VAT rate** (spec `single-vat-rate.md`, 2026-06-03). The previous 2-rate
  model — 10 % for accommodation, 20 % for everything else — was collapsed to ONE editable
  rate (default 10 %) after the comptable confirmed every revenue stream on a GuestFlow
  installation is invoiced under the reduced rate. The Settings page exposes one field
  "Taux de TVA (%)"; the pricing engine, devis PDF, finance reporting, accounting model
  and accounting CSV export all consume the single rate. The quote payload keeps the three
  `vatPercentageAccommodation` / `vatPercentageOptions` / `vatPercentageResources` keys
  (downstream readers untouched) — they all hold the same value now. PricingSummary's
  per-bucket HT/VAT breakdown collapses to a single "TVA {rate} %" line.
  - **Retroactive**: historical reservations re-export at the new rate. The accounting CSV
    emits ONE VAT line per encaissement on account `44571100` (TVA 10 %); no more
    `44571200` rows. Past TTC totals are unchanged; only the HT / VAT split shifts.
  - The `vatAccountForRate` resolver + `STANDARD_20` constant stay defined as dormant
    safety nets: if the editable field is ever set to 20 % temporarily, the export still
    maps to the right GL account without code change.
  - Test sweep: 12 server test fixtures collapsed from 2-rate to single-rate; the dedicated
    `pricing-vat-two-rates.unit.test.js` was renamed (`git mv`) to
    `pricing-vat-single-rate.unit.test.js` and rewritten.
- **Property defaults now drive the laundry counter for ALL reservations of that property —
  past and future** (spec `weekly-bed-linen-tracking.md` rule 36, 2026-06-03). When the
  operator activates a linen option as default on a property, every reservation of that
  property contributes to the laundry counter even if the option isn't in the reservation's
  `reservation_options`. Covers: pre-feature reservations (no option ticked), edge cases where
  the operator unticked the option, and any future reservation regardless of creation path.
  SQL: each aggregation (`dropOffForWindow`, `dropOffBathroomForWindow`) UNION ALLs an
  explicit-row source and a property-default-fallback source inside its `sub` JOIN; the
  fallback is suppressed by `NOT EXISTS` when an explicit row is present so operator intent
  (linenIncludes* flags + bathroom qtySum sub-occupation factor) is never silently overridden.
  Devis exclusion still wins.
- **PlanningPage day-card colour palette** (spec `weekly-bed-linen-tracking.md` §6.1, follow-up
  2026-06-02). Replaced the flat white default on every day-cell card to give a clearer visual
  hierarchy at a glance:
  - **LaundryDayCard**: laundry-themed cyan (`cyan[50]` bg + `cyan[200]` border + `cyan[800]`
    icon/title) — visually the most prominent of the three card types.
  - **ReservationCard (arrivée)**: warm peach background (`orange[50]`) when no alert is firing —
    welcoming, attention-grabbing without being flashy. Alert (orange / red / blue) and "done"
    (green) overlays still take priority.
  - **DepartureMiniRow (départ)**: very pale grey (`grey[100]`) — deliberately quieter than the
    arrival peach so arrivals dominate the eye at a glance.
- **Accountant CSV export aligned with the SOLIO example** (spec
  `accountant-accounting-export.md` §3.4 rules 13–16, resolves §9 Q1). After Adrien received the
  `Exemple export ventes SOLIO.csv` reference file, the accountant CSV now matches it column-for-
  column on the 9 mandatory columns:
  ```
  Jour ; Mois  ; Année ; Journal ; Pièce ; Libellé de l'écriture ; Compte ; Débit ; Crédit
  ```
  - Header `Mois ` carries a trailing space byte-for-byte from the example file.
  - `Journal` constant `VT` (Ventes).
  - `Pièce` empty for now — left blank until Adrien settles a numbering scheme with the
    accountant. The column stays in the header.
  - `Libellé de l'écriture` uppercased "FIRSTNAME LASTNAME" (`CLAIRE NOTIN`).
  - `Débit` / `Crédit`: counter-side cells render as literal `0` (the accountant's software
    ingests these numeric); whole numbers render bare (`144`, `0`); fractions render with French
    comma decimal at 2 places (`519,17`).
  - Client account format relaxed: `C` + first 6 chars of last name, **no padding** (matches
    SOLIO's variable-width codes `CNOTIN`, `CCAGGUI`). Empty / unknown → literal `CXXXXX`.
  - GuestFlow extension columns kept: `Plateforme;Prix payé client;Commission` — appear after the
    9 SOLIO columns on the debit row only. The accountant ignores them; Adrien still sees the
    platform info in the same file. (Per Adrien's choice over a separate file or dropping them.)
  - **Encoding**: switched from UTF-8 BOM to **ISO-8859-1 (latin1)** without BOM. French
    accounting software defaults to latin1 and chokes on the BOM. The controller now serves
    `Content-Type: text/csv; charset=ISO-8859-1` with a `Buffer.from(csv, 'latin1')` body.
- **Tourist tax re-included in the journal as a `46710000` pass-through line** (policy change
  2026-06-01 from the SOLIO example). Previously, the tax was stripped from the accountant
  journal entirely ("tax reported via Suivi taxe de séjour, not the journal"). The SOLIO example
  credits the tax on `46710000` ("compte d'attente" — the owner owes it to the commune, not
  turnover), and the accountant needs both sides of every encaissement balanced. Each entry now
  carries a `taxTtc` field surfaced from the per-bucket capture columns
  (`touristTax{Acompte,Solde}ContribTtc`); when > 0, the export emits a credit on `46710000`.
  The Suivi taxe de séjour page stays — it's the operational view. The full encaissement TTC
  (revenue + tax) is now the debit, where previously the debit was revenue-only.
  - Pure-tax encaissements (the complement entry on an owner-collected non-direct booking with
    no extras) are no longer dropped — they emit as a valid 1-debit + 1-credit row on `46710000`.
  Tests: `accounting-csv-solio-format.unit.test.js` (7 new pinned-format cases byte-comparing
  the produced CSV to the SOLIO example) + updates to `accounting-export.unit.test.js` (10
  tests rewritten for the new column layout), `accounting-model-tourist-tax.unit.test.js` (3
  tests rewritten for the new policy), `accounting-per-line-contribs.unit.test.js` (1 test
  rewritten), `csv.unit.test.js` (integer-render rule).
  Migration: no DB change. Existing reservations re-export with the new format automatically.
- **Sidebar is rendered by a single code path for every role** (spec
  `admin-account-management.md` follow-up #5). The dedicated accountant branch is gone — there's
  one `NavContent` tree, and each item (top-level + every submenu child) is conditionally rendered
  via `canSeeRoute(user, path)`. Per-route allowlist lives in
  `client/src/constants/roles.js#ROUTE_ROLES` (admin everywhere; accountant only on `/comptabilite`
  + `/account`). Submenu **parents** survive iff at least one of their children is visible
  (`canSeeAnyRoute`), so an accountant sees `Suivi financier > Comptabilité` and
  `Paramètres > Gestion utilisateur` with the parent labels intact instead of a flattened
  two-item list. When the parent's own path isn't reachable (accountant on `/settings`), the row
  drops its `Link` props and only toggles the submenu — drawer-close is suppressed in that case
  so the user can still pick their authorised child. New client tests pin the accountant scope
  (8 cases on `canSeeRoute` / `canSeeAnyRoute`); a drift here will be caught before it ships.
  Resolves Adrien's "afin de ne pas dupliquer le code du menu de gauche" feedback.
- **"Gestion utilisateur" page moved under `Paramètres`** (spec
  `admin-account-management.md`). Same route `/account`, same content gating — only the sidebar
  entry-point moved: it's now a submenu of "Paramètres" alongside Logements / Options / Clients /
  Vacances scolaires / Fermetures, with `<AdminPanelSettingsIcon />`. The Paramètres submenu
  auto-opens when `/account` is the current path. For accountants, the entry is now also reachable
  via `Paramètres > Gestion utilisateur` (follow-up #5 above unified the sidebar code so the
  accountant sees the same shell with admin-only items hidden).
- **Outgoing emails sign with the SMTP sender's display name + carry an "auto-generated" notice.**
  Welcome / reset / SMTP-test bodies now end with `Ce message est généré automatiquement.` followed
  by `— {smtpFromName}` (falls back to `GuestFlow` when no name is configured). Replaces the
  previous hardcoded "— GuestFlow" trailer.
- **SMTP password input strips all whitespace before saving.** Gmail App Passwords are displayed in
  a `abcd efgh ijkl mnop` 4-by-4 format; copy-pasting them verbatim used to bounce with
  `5.7.8 Username and Password not accepted` because the transport sent the literal spaces. The
  cleanup is server-side in `settingsController.updateSettings`, transparent to the user, and only
  touches the password field. Adrien's reset / restore flow no longer needs the "tap each space"
  ritual.
- **VAT — two global rates instead of three per-property** (spec `accountant-accounting-export.md`, PR 1):
  VAT is now configured by two app-wide rates in **Paramètres → Taux de TVA** — **accommodation**
  (`vatRateAccommodation`, default 10 %) and **standard** (`vatRateStandard`, default 20 %, used by
  options, custom options and resources). The pricing engine, the reservation/devis quote, the devis PDF
  and the reservation TVA summary read these globals; the per-property `vatPercentage*` columns have
  been **dropped** entirely (not just dormant). TTC totals are unchanged (VAT is extracted from TTC).
  New unit tests: `pricing-vat-two-rates` (5).
- **Integrations — MVC extraction** (Bloc 6, spec `integrations-mvc.md`): `routes/ical.js`,
  `googleCalendar.js`, `options.js`, `calendarNotes.js` become thin routes over controllers + models.
  The iCal token lifecycle + `.ics` export move out of `database.js` into `icalModel`; the Google event
  builders → `utils/googleCalendarEvents.js` (pure) with the reservations+options read in
  `googleCalendarModel`; options + calendar-notes get their own model/controller. No API/UX change. New
  unit tests (ical-model, options-model, calendar-notes-model); suite green (350).
- **Devis ↔ Reservation table fusion** (spec `devis-reservation-fusion.md`): devis are now rows in the
  unified `reservations` table (`kind='devis'`), their lines in the `reservation_*` children — the parallel
  `devis_*` tables are gone. `devisModel` reads/writes `reservations WHERE kind='devis'` (status stored as
  `devisStatus`, aliased back to `status` so the devis API/PDF/convert are unchanged). Every reservation
  read (occupancy, availability, blocked-night/cleaning, baby beds, resource availability, finance
  summary/projection/operational/tourist-tax, Google Calendar push, client delete-impact/orphan cleanup)
  now filters `kind='reservation'`, so a devis never blocks a date or counts as revenue. No API/UX change.
- **Properties — MVC extraction** (spec `properties-mvc.md`): `routes/properties.js` (**1260 LOC**, the
  last CRITICAL monolith) becomes a thin route over `propertiesController` + `propertyIcalController` over
  `propertiesModel` (CRUD + enriched detail + pricing rules/apply-to + documents + options + platform
  colours) and `propertyIcalModel` (sources CRUD + the anti-overbooking **sync engine moved verbatim**).
  Pure iCal parsing → `utils/icalParser.js`; upload plumbing → `utils/propertyUploads.js`. The iCal
  source **status-update was triplicated** (the `/sync` route, `/sync-all`, and `scheduledTasks`) and is
  now one `syncSourceAndRecord` method. API contract, payloads and behaviour unchanged; no schema change.
  New tests: `property-ical-sync` (7, anti-overbooking) + `properties-model` (7); migrated
  `properties-ical` to `utils/icalParser`. Server suite **346** green.
- **Finance & Dashboard — server-owned money, MVC, render-only pages** (Bloc 5, spec
  `finance-dashboard-thin.md`): `routes/finance.js` (403 LOC) is now a thin route over `financeController`
  + `financeModel`, with pure helpers in `utils/financeCalcs.js`. All payment math + overdue derivation +
  aggregation + upcoming grouping moved server-side. `FinancePage` and `Dashboard` are **render-only** —
  the two duplicated `getRemainingDue` implementations, the overdue `map/filter/sort/reduce`, the
  upcoming-by-property grouping and the inline `nights`/`remainingDue` math are gone; both pages read
  server fields. `/summary` reservations are enriched with `remainingDue` + overdue flags. No schema change.
- **CalendarPage — structural decomposition** (Bloc 3, spec `calendar-page-decomposition.md`):
  `CalendarPage.js` drops from **1255 → ~430 LOC**, becoming a thin orchestrator (data loading + drag
  selection + wiring). The intricate rendering moves **verbatim** into focused, page-specific pieces:
  `utils/calendarVisuals.js` (pure date/%/colour/label helpers, unit-tested), `hooks/useInfiniteMonthScroll.js`
  (months list + scroll/preload/focus machinery), and components `CalendarToolbar`, `CalendarDayCell`
  (the occupancy gradients + click-zone hit-testing), `CalendarMonthGrid` (sticky header + cells→rows
  assembly), `CalendarNoteDialog`. **No behaviour or visual change** (the pricing engine was already
  removed with the dead reservation dialog — this is a readability refactor). Verified in-browser
  (gradients, closures, holidays, 0 console errors) + clean `CI=true` build.
- **Devis — MVC refactor + PDF service extraction** (Bloc 4, spec `devis.md`): `routes/devis.js` (1543 LOC)
  is now a thin route over `devisController` + `devisModel` (CRUD with a single shared persist helper,
  enrich, payment schedule, history/audit, both convert flows). The ~574-LOC inline `pdfkit` generator is
  extracted **verbatim** into `utils/devisPdf.js` (`generateDevisPdf(devis, settings) → Buffer`); shared
  money/date/format helpers moved to `utils/devisHelpers.js`. Pricing stays in the shared engine; no schema
  change; the API contract is unchanged and the PDF layout is preserved **except one deliberate footer fix**
  (see Fixed). New unit tests, including money-critical create/update persistence + the audit fix
  (`devis-model-create.unit.test.js`); server suite green (315). The `devis_*`/`reservation_*` table fusion
  remains a deferred follow-up.
- **Resources — MVC refactor + applicability pivot + safe delete** (Bloc 1, spec `resources.md`):
  `routes/resources.js` and `routes/resourceBookings.js` are now thin routes over
  `resourcesController`/`resourcesModel` and `resourceBookingsController`/`resourceBookingsModel` (price
  resolution, availability, slot-conflict and the server-computed booking price now live in models).
  Resource↔logement applicability is normalized into a **`resource_properties` pivot** (mirrors
  `property_options`); the API still exposes `propertyIds` arrays, and `utils/pricing.js`, the baby-bed
  availability and the baby-bed seed all read the pivot. Resource writes are validated (`400`). Deleting a
  resource that is used by reservations or bookings now asks for confirmation stating the impact
  (`409 RESOURCE_IN_USE` + `?force`). New unit tests; full server suite 297.
- **Clients — MVC refactor + single phone** (Bloc 1, spec `clients.md`): `routes/clients.js` is now a thin
  route over `clientsController` + `clientsModel` (reusing `clientValidation`). A client now has a single
  `phone` (the multi-number list is gone — see Migration); the client form shows one Téléphone field.
  The deletion-impact endpoint is server-shaped (reservations sorted + `nights`) and now also surfaces the
  **devis** that the cascade will delete — so a client with only devis is no longer deleted silently, and
  the delete dialog lists both reservations and devis. The devis PDF reads the single `client.phone`.
  New unit tests (model, controller, migration); server suite green (274).
- **Devis editor — accept-to-convert flow + "Actualiser tarifs"** (spec `devis-accept-to-reservation.md`):
  removed the standalone "Passer en réservation" action; converting a devis to a reservation now happens
  by setting its status to **Accepté** in the dropdown, which asks for confirmation before, on confirm,
  **saving the devis, converting it into a persisted reservation, and opening that reservation** —
  whose "Annuler"/retour goes back to the **calendar centered on it** (`?from=/calendar`). The Finance
  section's **"Actualiser tarifs"** button is now also available in devis mode (recompute with current
  rates + clear any manual price).
- **ReservationPage form split into section components via a form context** (Bloc 3 slice 3c-3, spec
  `reservation-form-sections.md`) — the long left-column form JSX is decomposed into focused, feature-local
  components under `client/src/components/reservation/`: `StaySection`, `GuestsBedsSection`, `ExtrasSection`
  and `FinanceSection` (Client / Canal / Notes kept inline). A new `ReservationFormContext` +
  `useReservationForm()` hook exposes the form bundle (state, derived capacity/pricing values, handlers,
  catalogs, flags) so the sections consume what they need with **no prop-drilling**. ReservationPage keeps
  owning all state, the pricing effect and every handler — it just assembles them into one context value
  and renders `<ReservationFormProvider>…<StaySection/>…`. No behavior or visual change. Added React
  Testing Library + `setupTests.js`; **19 component tests** (one suite per section + a context-guard test)
  pin each feature against regressions. Verified by a clean `CI=true` build + in-browser (dates → quote
  refreshes to 740.88€ total, 0 app console errors).
- **PricingSummary extracted from ReservationPage** (Bloc 3 slice 3c-2, spec
  `pricing-summary-extraction.md`) — the ~525-LOC right-panel pricing summary moved to a presentational
  `client/src/components/PricingSummary.js`. Renders the server quote (accommodation struck/green,
  options/resources with "Offrir", extra-guest, tourist tax + detail, VAT breakdown, total,
  deposit/balance/caution); owns its display-detail toggles internally; lifts "Offrir" interactions to
  the page via callbacks. No behavior/visual change; verified by a clean `CI=true` build + in-browser
  (0 console errors, identical rendering).
- **ReservationPage action bar → shared `PageActionBar`** (Bloc 3 slice 3c-1, spec
  `reservation-page-action-bar.md`) — the bespoke `position: fixed` bar (and its `mt` layout
  compensation + hard-coded sidebar offset) is replaced by the shared sticky `<PageActionBar>`, same
  actions/conditions/handlers (back, créer/transformer devis, statut devis, PDF, passer en réservation,
  Save, Cancel, Supprimer). `PageActionBar` gained two backward-compatible capabilities: an `onBack`
  handler (for computed back navigation) and custom-node action items (`{ node }`, e.g. the devis-status
  `<Select>`). Verified in-browser (reservation + devis modes, 0 console errors).
- **CalendarPage dead reservation dialog removed** (Bloc 3 slice 3b, spec `calendar-dead-dialog-removal.md`)
  — pure dead-code removal, no behavior change. The unreachable in-page reservation create/edit dialog
  (`dialogOpen` was never set true; all entry points navigate to the ReservationPage route) and
  everything used only by it (form state, debounced pricing effect, option/resource setters,
  `applyQuoteToForm`, capacity/baby-bed loaders, inline create-client flow, related imports) were
  deleted: `CalendarPage.js` 2274 → 1251 LOC (−1023). The live calendar (rendering, navigation, note
  dialog, occupied/closure/cleaning bands) is unchanged; verified by a clean `CI=true` build + in-browser
  check (calendar renders, reservation click → `/reservations/:id`, 0 console errors).
- **Reservations backend MVC extraction** (Bloc 3 slice 3a, spec `reservations-backend-mvc.md`) — pure
  structural refactor, **no API/behavior change**. The 1317-LOC `routes/reservations.js` monolith is now
  thin (verb/path → controller); logic moved to `controllers/reservationsController.js`,
  `models/reservationsModel.js` (all SQL), and pure utils `utils/occupancy.js`,
  `utils/reservationAudit.js`, `utils/bedDistribution.js`, `utils/reservationHelpers.js`. Same endpoints,
  payloads, status codes, history/iCal-lock/pricing-snapshot behavior. New unit tests (occupancy, audit)
  + manual create/conflict/history/delete verification; full suite green (255).
- **Pricing (Bloc 2):** `PlanningPage` now renders the server-computed effective quantity (`billedUnits`)
  instead of recomputing per-price-type multipliers client-side (`getMultiplier`/`getEffectiveQty`
  removed). `CalendarPage`'s dead local `recalcPrice` duplicate was removed. `ReservationPage`'s
  "Actualiser les tarifs" now also clears any manual price (reverts fully to engine pricing), and the
  redundant "Remise sur hébergement" summary line was removed (the struck engine price already conveys it).
- `GET /api/school-holidays` response shape changed from `Array` to `{ periods, syncState }`. Updated existing callers (`CalendarPage.js`, `PropertyPricingSeasonsPage.js`) to extract `.periods`. New endpoints `POST /api/school-holidays/sync`, `GET/PUT /api/school-holidays/sync-settings`, `PUT /api/school-holidays/:id/unlock`. `POST` and `PUT /:id` now validate (`400 INVALID_PERIOD`) and `PUT /:id` flips `isLocked = 1` when editing an officially-imported row.
- `scheduledTasks.js` runs a new hourly tick for school-holidays auto-sync, plus a 60s boot tick that fires the first sync if the configured interval has elapsed since the last run.
- `POST /api/reservations` and `PUT /api/reservations/:id` now reject overlapping closures with `409 CLOSURE_COVERS_DATE` and a French message naming the closure label + range.
- `GET /api/reservations/occupied-dates/:propertyId` now appends closure-covered date strings to its result (shape kept as `string[]` for backward compatibility) so the Calendar drag-gate automatically blocks closed days.
- `resources` no longer relies on the legacy `propertyId` single-FK column for property scoping. All callers (`routes/resources.js` baby-bed availability, `routes/reservations.js` baby-bed validation in POST + PUT, `database.js` baby-bed seed) now read/write `propertyIds` JSON exclusively. Single source of truth.
- Settings backend extracted to MVC: `routes/settings.js` → thin route → `controllers/settingsController.js` → `models/settingsModel.js`. Validation in dedicated `utils/settingsValidation.js`. Response shaping in `utils/settingsResponse.js`. Multer logo config in `middleware/multerLogoUpload.js`.
- `GET /api/settings` response wrapped under `{ company, quote, googleCalendar, updatedAt, updatedAtLabel }`; the Google Calendar private key is masked server-side (`privateKeyMasked` + SHA-256 `privateKeyFingerprint`); service account email is also exposed in a masked form for display.
- `PUT /api/settings` validates inputs and supports per-field "absent = preserve" semantics within each group, plus 3-way `privateKey` semantics (absent → preserve, `""` → clear, non-empty → validate + store).
- Google Calendar helpers (`getGoogleCalendarConfig`, `getGoogleCalendarClient`, `sanitizePrivateKey`) moved from `routes/googleCalendar.js` to `utils/googleCalendarClient.js`. `googleapis` is now `require`'d lazily so a missing dependency does not break boot or other endpoints.
- `routes/devis.js` now sources app settings via `settingsModel` (instead of the removed `db.getAppSettings`).
- L'email de rappel d'arrivée est désormais envoyé à **J-2** (au lieu de J-1) : il annonce la **date de début de séjour** plutôt que « demain », indique de rechercher « Domaine Solio » sur le GPS, et rappelle aux clients ayant réservé le **bain nordique** d'apporter maillot, peignoir/serviette et tongs (rien n'est fourni), en rappelant le **créneau réservé** si une heure est planifiée.
- **Site public — le lit bébé n'est plus annoncé « gratuit »** (spec `baby-bed-supplement.md`, 2026-08-20). La ligne « Lit(s) bébé souhaité(s) ? » du tunnel de réservation affiche le tarif servi par l'API (« 5,00 € par lit, pour le séjour ») au lieu de « Gratuit, selon disponibilité », et le devis en ligne inclut le supplément. Aucun montant n'est codé dans le plugin : sans tarif configuré, la mention redevient « Selon disponibilité ». Plugin WordPress 1.6.0.
- **Planning arrival cards: bed icons instead of "SIMPLE/DOUBLE" text.** The bed breakdown on the arrival tiles (`ReservationCard`) now shows a small **front-view bed pictogram** drawn as a thin **black line icon** — a **narrower** bed with **one pillow** for a single, a **wider** bed with **two pillows** for a double — keeping the `×N` count; baby beds keep their short "BÉBÉ" label. New reusable `client/src/components/BedIcon.js`. (The public WordPress accommodation pages use a coloured variant of the same pictogram.) +2 test assertions.
- The bed-linen option titled « Linge de lits » (plural) is normalised to **« Linge de lit »** (singular) on every server, at boot (idempotent, scoped to the `autoOptionType='bed_linen'` row).
- `better-sqlite3` passe de **11 à 13.0.3** (serveur + racine), et les trois workflows repassent sur
  la majeure flottante `node-version: '24'` — l'épinglage `24.18.0` de la veille n'était qu'un
  garrot, qui gelait aussi les correctifs de sécurité de Node. C'est ce retard de deux majeures sur
  le driver qui avait fait crasher tous les processus de tests à leur fermeture dès la sortie de Node
  24.19.0. Aucun changement applicatif : les API utilisées (`prepare`, `transaction`, `exec`,
  `pragma`, bases `:memory:`) sont identiques, aucun test modifié. Vérifié sur base neuve, sur copie
  de la base réelle (`integrity_check: ok`) et **sur le Pi lui-même** (Node v24.15.0/aarch64, la
  commande de déploiement compile et le module tourne). Voir `specs/better-sqlite3-upgrade.md`.
- L'option « Petit déjeuner » bénéficie désormais du choix des jours + heure dans la fiche de réservation (mécanisme générique « une fois par jour »), comme les autres options : on coche les matins concernés et l'heure, les créneaux hors présence (matin d'arrivée) sont exclus automatiquement, et la quantité/prix suit la sélection. Sa carte dédiée du Planning (café/thé/chocolat) est maintenant pilotée par ces jours cochés (au lieu d'afficher tous les matins), sans carte en double. Les réservations existantes sont migrées automatiquement pour conserver leurs cartes.
- Calendrier cumulé : les fermetures de logement commencent et se terminent désormais au milieu de la case (comme les réservations), pour un rendu cohérent des arrivées/départs et des bornes de fermeture.
- Calendrier cumulé (tableau de bord + page Calendrier) : les réservations sont désormais regroupées par logement (toutes les résas d'un logement, puis le suivant) ; les barres d'arrivée/départ commencent et finissent à la moitié du jour pour visualiser les arrivées, départs et rotations le même jour ; et les fermetures de logements y apparaissent (en gris, par logement, avec les fermetures globales « tous les logements » en haut).
- Mobile lodging calendar: swapped arrival/departure arrows so they read intuitively — arrival now points down (`↓`, guest coming in), departure points up (`↑`, guest leaving).
- Outillage de test client : `@testing-library/jest-dom` 6 → 7 et `jsdom` 25 → 30, sur vitest 4.
  Les 788 tests passent inchangés. En revanche **Vite 8 et `@vitejs/plugin-react` 6 sont écartés** :
  Vite 8 remplace esbuild par oxc comme transformeur, et ce dépôt fait tenir le JSX écrit dans des
  fichiers `.js` (convention héritée de CRA) par un bloc de config `esbuild` qu'oxc ignore — 82 des
  99 fichiers de tests cessaient de compiler. Il n'existe pas de réglage équivalent : `lang` est
  explicitement retiré des options oxc de Vite 8. C'est une migration à part entière, spécifiée dans
  `specs/tech/vite-8-oxc-migration.md`, qui lèvera au passage l'avis de sécurité `esbuild`.
- Fiche réservation — les compléments sont désormais rangés sous le **moment où ils sont encaissés**,
  et non sous la colonne qui les stocke. Un complément d'arrivée resté à percevoir une fois le client
  arrivé (reporté au check-in ou simplement pas tranché) apparaît sous « Complément de fin de séjour »
  au lieu de rester sur la ligne d'arrivée avec un libellé modifié. Trois intitulés, identiques dans le
  résumé tarifaire et les cartes Finances : « Complément d'arrivée » (avant l'arrivée, ou encaissé au
  check-in), « Complément durant le séjour » (ex-« Encaissements en séjour ») et « Complément de fin de
  séjour ». Les totaux ne bougent pas : le découpage déplace des montants entre intitulés, il n'en
  crée ni n'en supprime aucun.
- La vue d'ensemble du Calendrier (sans logement sélectionné) affiche désormais un calendrier unique cumulant tous les logements : chaque réservation est une barre continue couvrant son séjour, empilée et colorée par plateforme, cliquable pour ouvrir la fiche — au lieu d'une mini-grille par logement. La navigation se fait par **défilement infini** (les mois s'enchaînent en scrollant, sans boutons), avec un libellé de mois épinglé et un raccourci « Aujourd'hui ». Sur **mobile**, le mois s'affiche en liste agenda lisible (une ligne par réservation : logement, client, dates, plateforme) au lieu de la grille.
- Le tableau de bord affiche désormais le même calendrier cumulé (tous logements, barres par plateforme, défilement infini) que la page Calendrier — le même composant, donc un fonctionnement identique. La case du jour est encadrée.
- **Tableau de bord : les départs avant les arrivées.** Les deux listes du jour sont inversées — on
  traite les départs le matin et les arrivées l'après-midi, la première liste est donc celle dont on a
  besoin en premier. Même ordre sur l'accueil du rôle « Accueil ». (#427)
- Complément réglé « En fin de séjour » : la fiche n'affiche plus qu'un seul « Complément de fin de
  séjour » (lignes du check-in + lignes du départ, taxe de séjour comprise), avec un total unique et un
  seul bouton « payé » qui solde les deux seaux. Les montants restent séparés en base : la compta
  conserve le routage de la taxe de séjour (46710000) et des prestations complémentaires (70600010).
- CI : **Dependabot** surveille désormais les trois manifestes npm (racine, `server/`, `client/`) plus
  les actions GitHub des workflows. Les patchs et mineures arrivent **groupés** en une PR par dossier
  et par semaine (lundi matin) ; chaque **majeure arrive seule**, parce qu'elle se valide au cas par
  cas — rupture d'API, module natif recompilé sur le Pi, outillage de test. Mis en place après
  l'incident du 2026-08-06 où un retard sur `better-sqlite3` (`^11` alors que la 13.x était publiée)
  a transformé un simple patch de Node en panne de CI, et où l'audit a révélé 8 failles « high »
  dormantes.
- **Design system « Maison » — phase 4 : Finance & comptabilité** (spec `ds-sweep-finance.md`, 2026-07-16). Tout le bloc financier passe au design system, **sans modifier aucun chiffre calculé**. Les vignettes de synthèse (Suivi financier : 5 cartes + 3 tuiles de projection ; Taxe de séjour : 3 tuiles) adoptent le style « Maison » neutre — carte claire, libellé estompé, valeur en chiffres tabulaires, fin liseré sémantique — au lieu des fonds pleins colorés. Le Suivi financier gagne une **barre d'action collante** avec un bouton « Actualiser » (premier rafraîchissement manuel de la page) et les graphiques passent aux couleurs du thème ; la Taxe de séjour passe elle aussi sur la barre canonique. Les montants s'affichent partout via `formatCurrency` (`1 234,50 €`, exact dans les tableaux/totaux) — alignés à droite en chiffres tabulaires. Le tableau des paiements opérationnels, la taxe de séjour par logement et la liste des devis deviennent des **cartes sur mobile**. Badges harmonisés : statut des devis et équilibre comptable en pastille douce `StatusBadge`, plateformes en `PlatformChip`. Plus aucun échec silencieux sur le bloc : squelettes de chargement, états vides et alertes d'erreur ré-essayables (Suivi financier, Comptabilité, Taxe de séjour, Devis, détail d'un montant) ; retours toast à la suppression / conversion / téléchargement PDF d'un devis. Les Devis passent sur le gabarit standard `DataPageScaffold`. Corrige au passage l'avertissement console React `alignItems` du sélecteur mois/année (fuite de prop MUI Stack) sur Finance et Taxe de séjour.
- **Design system « Maison » — phase 5 : Planning, Tableau de bord, Calendrier & habillage de l'app** (spec `ds-sweep-planning.md`, 2026-07-16). Le cœur opérationnel passe au design system, sans changer aucun comportement métier ni la géométrie du calendrier. Les 5 pages (Tableau de bord, Planning, Calendrier, Planning ressources, Réservations à venir) gagnent la **barre d'action collante canonique** : navigation de date / sélecteurs centrés dans la barre (bandeau compact sous la barre en mobile — et le titre de page reste désormais visible en mobile sur ces pages), « Nouvelle réservation » des ressources devient le bouton d'action de la barre, la page Calendrier absorbe son ancienne barre d'outils (mois précédent/suivant et « Aujourd'hui » en icônes). **Le Planning ne scrolle plus dans un conteneur interne** : la page défile normalement (barre toujours visible, ouverture en haut de page) et le défilement infini suit la fenêtre. Plus d'échec silencieux : états de chargement / vide / erreur ré-essayable partout — y compris les échecs de chargement des disponibilités du Calendrier (garde anti-surréservation) qui passaient sous silence — et toasts d'erreur sur tous les toggles (prêt, arrivé, parti, options, petit-déjeuner, ressources) + toasts de confirmation sur notes du calendrier et réservations de ressources. **Grand ménage des couleurs du calendrier** (~80 littéraux → tokens du thème) : cellules du calendrier, vue semaine (dont la correction du liseré « aujourd'hui » invisible — token `primary.lighter` inexistant), calendrier cumulé, mini-planners, cartes d'arrivée (puces lits neutres « Maison », alertes en teintes du thème) ; la surbrillance de sélection au drag passe au vert du thème. Les tuiles du Tableau de bord adoptent le style KPI « Maison » neutre et ses tableaux Arrivées/Départs deviennent des **cartes sur mobile** ; montants via `formatCurrency`. Le **dialog SAS** (arrivée/départ) passe entièrement aux tokens (bandeau ocre/ardoise « Maison »), aux états partagés et à la typographie de rôle (nom du client en serif, code portail en chiffres tabulaires) avec toast d'échec à l'enregistrement. La note de calendrier passe sur le `FormDialog` canonique (plein écran mobile, « Supprimer » dans le nouvel emplacement d'action secondaire). Enfin, l'habillage de l'app : bordure et fond de la barre du haut aux tokens, et le logo **GuestFlow passe au serif « Maison »**. +9 tests client, +1 smoke E2E mobile `/planning`.
- **Design system « Maison » — phase 6 : Réservations & fiches (dernière phase)** (spec `ds-sweep-reservations.md`, 2026-07-16). Le dernier bloc — fiches réservation/logement/client, saisons tarifaires, vacances/fermetures, écrans de connexion — passe au design system : **toute l'application est désormais uniformisée**. Sans modifier aucun calcul de prix ni règle de validation. La fiche **Logement** (la page la plus bricolée) adopte la barre d'action canonique : le nom du logement devient le **premier champ du formulaire**, la barre affiche un titre serif et porte Enregistrer / Annuler / Supprimer ; surtout, **les erreurs d'enregistrement et de suppression s'affichent enfin** (en toast) au lieu d'être silencieusement rangées dans le champ photo. La fiche **Réservation** gagne un bouton Enregistrer qui se désactive et affiche un spinner pendant la sauvegarde, des états de chargement/erreur/historique propres, et l'historique en date+heure formatée. **Pastilles harmonisées partout** : statut des devis et cohérence des paiements en `StatusBadge`, plateformes en `PlatformChip` (adoption jusque-là nulle). **Montants via `formatCurrency`** sur les fiches client, le résumé tarifaire, les sections Finance et Options (fini les `26.00€` → `26,00 €`). Listes et tableaux passent aux `TableCard`/`DataPageScaffold` avec états chargement/vide/erreur ré-essayables (Clients, Logements, Saisons, Vacances, Fermetures) ; la liste des clients devient des **cartes sur mobile** ; les dialogues (suppression client, éditeur de saison, application inter-logements) passent en `FormDialog` plein écran sur mobile. Les écrans **Connexion** et **mot de passe forcé** reçoivent le titre serif « Maison ». Corrige au passage l'avertissement console `alignItems` de la section Finance. +2 tests client (états Clients), +1 smoke E2E (fiche Logement).
- **Design system « Maison » — phase 3: Réglages & admin sweep** (spec `ds-sweep-settings.md`, 2026-07-15). First block brought fully onto the design system: every page action now lives in the sticky top bar (Tarifs facturables gains a real bar-level save replacing its two in-content buttons; Emails' hand-rolled header becomes the canonical bar; « Ajouter un compte » and « Rafraîchir la liste » move up too). The tab pages (Options & ressources, Vacances & fermetures) lose their stacked double header — the tabs render centered inside the single bar (slim strip on mobile). No more silent failures on the block: loading skeletons, empty states and retryable error alerts everywhere (Emails, Options/Ressources, Comptes, Tarifs); unsaved-changes guards added to Paiements, Plan comptable and Tarifs. Options/Ressources and Modèles d'emails render as cards on mobile; prices are right-aligned tabular `formatCurrency` with « — » for empty cells; all section headings switch to the serif style; last stray colors/spacings tokenized. Fixes the long-standing React `alignItems` console error on `/settings` (MUI 9 Stack prop leak in LogoUpload). +4 client tests, +1 mobile E2E smoke.
- **Design system « Maison » — phase 1: theme & foundations** (specs `design-system.md` + `ds-theme-maison.md`, 2026-07-06). New app-wide visual identity: fir-green primary, warm paper background, serif page titles (Source Serif 4), radius 14, warm shadows; typography role variants (`pageTitle`/`sectionHeader`/`kpiValue`/`kpiLabel`) in the theme. Fonts are now self-hosted (no more Google Fonts CDN — the app renders offline). Pages always open scrolled to the top (ScrollToTop on route change). Money/date display centralized in `utils/formatters.js` (`formatCurrency` → `1 234,50 €` everywhere). Fixes: school-zone colors unified (two conflicting maps), 18 stale `#1976d2` blues replaced with theme tokens, devis-conversion errors display again (alert-API bug), 4 dead components removed. New admin-only `/design` page: living showcase of tokens, type roles and formats. +14 client tests.
- Documented email deliverability setup (SPF / DKIM / DMARC on the Google Workspace sending domain) in the README, fixing Yahoo/Gmail `550 5.7.9` rejections caused by unsigned mail (DKIM never enabled in DNS).
- L'historique des emails ne liste désormais que les envois des **séjours en cours et à venir** (jusqu'à 3 jours après l'arrivée) et devient accessible depuis le menu (**Emails → Historique**). Les envois plus anciens sont automatiquement retirés.
- La langue des emails se choisit désormais sur la **fiche client** (et non plus sur la réservation) : toutes les communications de ce client suivent cette langue. Les emails en anglais affichent aussi les **noms d'options et de ressources en anglais** (repli sur le français si la traduction est absente).
- Les emails de rappel J-7 et J-2 rappellent désormais le **numéro de réservation** dans le récapitulatif du séjour.
- Serveur : montée d'**express 4 → 5**, dernière majeure en retard. Aucune route ni aucun contrôleur
  n'a été touché : l'analyse d'impact préalable a montré qu'aucune des sept ruptures documentées
  (mutation de `req.query`, wildcards de routes, `res.send(status)`, `app.del`, `req.param`,
  `res.sendfile`, `redirect('back')`) n'existait dans le dépôt. 2364 tests serveur et 45 E2E verts,
  inchangés.
- Serveur : **nouveau middleware d'erreur global**, ajouté avec express 5. La v5 achemine désormais le
  rejet d'une promesse d'un handler asynchrone vers ce middleware, là où la v4 le laissait s'échapper
  en `unhandledRejection` — **la requête restait alors suspendue, sans réponse**. Le client reçoit un
  500 JSON stable ; le détail (chemin de fichier, fragment SQL, jeton) est journalisé côté serveur et
  **jamais renvoyé**. Une erreur portant un `status` valide le conserve. 5 tests dédiés.
  Voir `specs/tech/express-5-upgrade.md`.
- Fiche réservation (résumé tarifaire) : le bas du résumé est désormais une cascade de sous-totaux. « Total du séjour » = le brut (hébergement + toutes options/ressources + taxe). Pour une réservation plateforme : − taxe de séjour gérée par la plateforme, − compléments perçus sur place → « Montant soumis à commission », − commission → « Versement plateforme », + compléments → « Total perçu sur le séjour » (ce que vous gagnez). La taxe collectée + reversée à la commune par la plateforme porte un tag « Plateforme » (au lieu d'être barrée).
- Fiche réservation (résumé tarifaire) : « Total du séjour TTC » correspond désormais au montant net perçu + les compléments (net de la commission plateforme), calculé par le moteur. Le complément à percevoir est remonté juste après la taxe de séjour ; une ligne « Montant soumis à commission » (= montant total payé par le client) apparaît sous le total ; « Net perçu TTC » est renommé « Versement Plateforme ». Compta et HT/TVA inchangés.
- **Suivi financier rattaché à la date d'encaissement** (spec `fiscal-year-and-nights-sold.md` §3.2, 2026-08-12). Un séjour était jusqu'ici compté dans la période de son **départ** ; il l'est désormais dans celle de l'**encaissement de son solde** (à défaut — solde impayé, ou séjour sans solde — sa date de départ fait foi), la comptabilité étant tenue à l'encaissement. La règle s'applique aux cartes exercice et période, au graphique, au tableau « Réservations période », à la projection et aux détails. **Les montants affichés changent** : une résa de juillet soldée en mai remonte en mai. Le « Suivi opérationnel » (retards, paiements en attente, réservations à venir) reste sur les dates réelles du séjour.
- Suivi financier : les montants « total de séjour » (Revenu total, En attente, Revenus par logement, cartes annuelles, projection, colonnes « Total de séjour » des tableaux Suivi opérationnel) affichent désormais le « total perçu » — net de la commission plateforme (et toujours hors compléments réglés en caisse interne). La carte « Encaissé » est elle aussi nette de la commission de chaque échéance encaissée. La comptabilité reste inchangée (CA brut + commission en charge séparée).
- Finance « Vue générale »: each top card now shows its **HT amount** in smaller text (computed server-side element by element — accommodation/options/resources ÷ TVA, taxe de séjour excluded as it bears no VAT); the « Répartition » pie prints the amounts **inside the slices** and the « Revenus par logement » bars print the **amount inside each bar**; the « Projection à une date » table moved to the **bottom of the page**; and every « Suivi opérationnel » table (retard / attente / à venir / période) plus the projection table now ends with a **column-totals footer**. The cards are more compact with the TTC amount centered (the HT right-aligned), the **« Paiements en retard » tab is hidden when nothing is overdue**, the **« Paiements en attente » list shows a discreet box with the total still awaiting payment** (and « Réservations à venir » a sibling box with the Σ total de séjour to come), the two charts share the **same height**, and the **« Projection à une date » section is a collapsible accordion folded by default**.
- Finance « Vue générale » rebuilt around the **« total de séjour »** (acompte + solde + complément + complément de fin de séjour, the complements excluded when settled via caisse interne), every figure counted by the reservation's **departure date**: two new annual cards (revenus depuis le début de l'année + revenu total sur l'année), « Revenu total » / « Encaissé » / « En attente » redefined on that basis, « Revenus par logement » as a single total-de-séjour bar per logement, « Répartition » as encaissé vs en attente, and the projection date now defaults to today + 1 month.
- Finance « Suivi opérationnel »: « Paiements en retard » lists direct bookings only (platforms collect their own payments); « Paiements en attente » shows past-and-unsettled reservations with their total de séjour, a per-row « Tout solder » action, and no more caution column; a caisse-interne complement now marks a reservation fully settled. The « Réservations à venir » list shows the four payment components then the total de séjour pinned right with its paid indicator, and every row click opens the reservation fiche.
- Finance « Vue générale » → onglet « Réservations à venir » : la liste est désormais une suite de **cartes identiques à celles du Planning** (cartes d'arrivée : logement, plateforme, famille, lits, options, complément/caution à percevoir, bouton check-in SAS, etc.), au lieu d'un tableau. Même ensemble de réservations extraites ; le total « Total de séjour à venir » est conservé.
- Suivi financier → Suivi opérationnel : l'onglet « Réservations à venir » est désormais présenté comme le tableau de « Paiements en attente » (Acompte, Solde, Complément, Reste à payer, Total de séjour) — en lecture seule et sans la colonne « Compl. fin de séjour » — avec un bandeau « En attente de paiement » (Σ reste à payer).
- L'onglet « Réservations période » affiche la période (du/au) dans un bandeau en haut à droite du tableau.
- Suivi financier : la carte « Revenus » précise désormais sa borne haute — « depuis le début de l'exercice **jusqu'à aujourd'hui** » — pour la distinguer de « Revenu total sur l'exercice », qui inclut les séjours à venir.
- Logements : la page « Gérer les saisons » est renommée **« Gestion tarifaire »** (bouton + titre de page), et la carte **« Prix plateformes »** y est désormais affichée **en dernier** (sous les saisons de chaque année).
- **Recherche de réservation dans la barre supérieure** (spec `reservation-number-and-search.md`, 2026-06-19). La boîte de recherche (n° / nom / prénom) quitte le Tableau de bord et le Calendrier pour **l'en-tête global**, à côté du logo « GuestFlow » : elle est désormais accessible **depuis toutes les pages**. Sur ordinateur le champ est visible en permanence ; sur mobile, une **icône loupe** déploie un champ pleine largeur (avec une croix pour le refermer). Les deux anciennes boîtes (Dashboard, Calendrier), devenues redondantes, sont retirées.
- Google Calendar sync: synced reservation events no longer carry the calendar's default reminder (no more "10 minutes before" popup). Existing events are opted out at the next reconcile.
- Google Calendar sync reworked end-to-end (specs/settings/google-calendar-oauth-rework.md): the service-account credentials (3 manual fields) are replaced by a one-click Google OAuth connection ("Connecter mon compte Google") with a calendar picker — private calendars now work without any sharing setup. Reservations push immediately on create/update/delete (manual, devis conversion, iCal import/approvals), a reconcile pass runs every 15 min (diff-push + orphan purge, deletions finally propagate), and Settings gains "Synchroniser maintenant" / "Tester la connexion" / "Déconnecter". Events get a per-property color and a valid deterministic id (`gfres<id>` — the old `guestflow-r<id>` scheme was rejected by the Google API, so event creation never actually worked). `POST /api/google-calendar/sync-reservations` and the `googleCalendar` group of `GET/PUT /api/settings` are removed in favor of dedicated `/api/google-calendar/*` endpoints.
- README : la section « Configuring Google Calendar Integration » devient la procédure complète validée en production (2026-07-21) — pièges signalés (API et client OAuth dans le même projet, type « Application Web » obligatoire, secret affiché une seule fois, URL publique = origine sans chemin) + table de dépannage symptôme → cause → remède.
- **Calendrier cumulé : les réservations passées sont grisées.** Sur le « Calendrier cumulé » (Dashboard + page Calendrier), les réservations (et fermetures) dont le séjour est terminé (date de départ avant aujourd'hui) s'affichent désormais en grisé (opacité réduite), en agenda mobile **et** en grille desktop. Purement visuel — même langage que le calendrier par logement qui grise déjà les jours passés.
- iCal import: a client created automatically by a sync no longer gets the "créé automatiquement lors de l'import iCal" mention in its note — the field stays empty for the operator's own text.
- iCal : les réservations importées arrivent désormais avec une note vide (plus de bloc « Import iCal / UID / Résumé » parasite), et une synchronisation ne réécrit plus la note — celle que vous saisissez à la main est conservée.
- **J-1 reminder — linen-by-default properties** (spec `j1-linen-default-message.md`, 2026-06-12). For properties that include bed linen by default (« Linge de lit » set as a default-offered option), the J-1 email now reassures *« Pour votre confort, les lits seront faits à votre arrivée. »* and drops « Linge de lit » from the options list (hidden entirely if it was the only one). The list label is renamed **« Options réservées » → « Option(s) réservée(s) »** (new `{{reservedOptionsList}}` / `hasReservedOptions` / `bedLinenProvidedByDefault` / `bedLinenBringYourOwn` tokens + flags; `{{optionsList}}` and other templates unchanged). The seeded J-1 body is upgraded in place on existing installs (operator edits preserved). +8 server tests.
- Mail « Rappel arrivée — J-2 » : quand un complément d'arrivée est dû, la ligne décrit désormais à quoi il correspond exactement comme le SAS d'arrivée (options + ressources + taxe de séjour perçue à l'arrivée + reste éventuel), la liste couvrant toujours le montant total — au lieu d'une description partielle qui pouvait laisser un montant sans détail.
- Mail « Rappel arrivée — J-2 » (FR + EN) : ajout d'une ligne indiquant que la cafetière du logement est
  une machine à capsules (type Nespresso), et le complément à régler à l'arrivée est désormais présenté
  en liste détaillée comme le récapitulatif du SAS check-in (une ligne par prestation « libellé : qté ×
  prix = total » + un Total), avec le libellé anglais de la taxe corrigé (« Tourist tax »).
  (specs/emails/j2-email-coffee-and-sas-complement.md)
- **Dashboard — alerte stock blanchisserie plus claire.** Le titre indique désormais la **date de la première rupture** (date actionnable) au lieu de l'horizon de projection (la date de départ de la dernière réservation, qui pouvait afficher une date lointaine sans rapport). Chaque ligne nomme explicitement le type de linge concerné : « Drap double : jusqu'à 2 manquants · première rupture le 13/06/2026 ».
- Consolidated the database bootstrap: the full schema now lives in `server/src/schema.sql` (single source of truth, reproduces production exactly) and is executed first; the ~212 legacy `ALTER TABLE` schema-migrations + the base `CREATE TABLE` block were removed (`database.js` 2185 → 1246 lines). Fresh installs/CI/dev-resets now build the exact production schema directly; seeds and existing databases are unaffected.
- Dépendances : lot de mises à jour mineures et correctives sur les trois paquets — MUI 9.0.1 → 9.3.1
  (`material`, `icons-material`, `x-date-pickers` 9.4 → 9.11), React 19.2.7 → 19.2.8, Recharts
  3.8 → 3.10, les polices Fontsource, `@testing-library/user-event`, côté serveur `helmet`,
  `express-rate-limit` et `pdfkit` 0.18 → 0.19, et `@playwright/test` 1.60 → 1.62 à la racine.
  Aucun changement fonctionnel : les trois suites passent inchangées. Les deux montées visibles par
  l'utilisateur ont été contrôlées à l'œil, parce que les tests ne les rendent pas — un devis PDF
  généré et relu page à page (bandeau, tableau tarifaire avec ligne « offerte » barrée, coordonnées
  bancaires, modalités de règlement) et quatre écrans denses de l'application, sans erreur console.
- Calendrier cumulatif sur mobile : les réservations de l'agenda sont désormais **rangées par ordre d'arrivée** (date de check-in croissante), au lieu d'être groupées par logement.
- **Aucun email de paiement n'est envoyé automatiquement** (spec `payment-schedule-and-cancellation.md`
  §1 amendement du 2026-08-20). Les quatre emails d'argent — demande d'acompte, relance acompte,
  demande de solde, relance solde — sont désormais *proposés* par GuestFlow et *envoyés* par
  l'opérateur. La demande d'acompte ne part plus toute seule à la création d'une réservation et la
  passe quotidienne de demande de solde est supprimée ; les deux relances passent en mode manuel et
  attendent dans la file d'emails, où leur corps rendu peut être relu avant l'envoi. Les emails de
  séjour (rappels d'arrivée, SAS, petit-déjeuner) gardent leur envoi automatique : la règle porte sur
  l'argent, pas sur l'email. L'annulation d'un séjour restait déjà, et reste, une confirmation
  manuelle. Un test verrouille la règle : aucun modèle qui réclame de l'argent ne peut être livré en
  mode automatique.
- **Carte « Échéances de paiement » — deux nouveaux états.** Puisque plus rien ne réclame à la place
  de l'opérateur, la carte devient la liste des choses à faire : « Acompte à demander » apparaît dès
  la création d'une réservation directe, « Solde à demander » le jour de l'échéance du solde. Le
  bouton s'appelle « Envoyer la demande » tant que le client n'a jamais été sollicité, « Relancer »
  ensuite, et le titre de la carte compte les deux catégories séparément. Un séjour n'est plus jamais
  proposé à l'annulation pour un solde qui n'a jamais été réclamé.
- Notification de nouvelle réservation (iCal) : le push affiche désormais les dates du séjour et le nombre de nuits (« — du JJ/MM/AAAA au JJ/MM/AAAA · N nuit(s) »), et l'email correspondant ajoute le nombre de nuits à sa ligne « Séjour ».
- « Petit déjeuner » est rangé dans la catégorie **Restauration**, mais reste affiché sur la fiche
  réservation et sur le site même quand le menu est replié et qu'il n'est pas sélectionné.
- Nouvelle case **« Toujours visible »** dans Paramètres → Options (visible dès qu'une catégorie est
  renseignée) : elle épingle l'option hors du repli de sa catégorie. L'option reste affichée sans
  compter comme sélectionnée — le compteur de l'en-tête ne compte que ce qui est réellement facturé.
- Fiche réservation : une option **incluse par défaut sur le logement et paramétrée « offerte »** s'affiche désormais comme **« Comprise »** (« incluse dans le tarif ») à **0,00 €**, au lieu de « Offert » avec le prix barré — pour bien montrer qu'elle est comprise dans le prix de la nuit. Une option offerte ponctuellement (geste commercial) garde « ✓ Offert ».
- Le champ « Prix » d'une option s'incrémente désormais par pas de 0,50 € (flèches haut/bas).
- **Portée des options par logement explicite.** Dans une option, « Tous les logements » est désormais un choix sélectionnable du menu (il coche tous les logements et reste exclusif). Surtout, **ne sélectionner aucun logement rend l'option indisponible partout** (elle n'apparaît plus dans aucune réservation) — l'ancienne règle « aucun = tous » est supprimée. Les options existantes en « Tous les logements » sont migrées automatiquement (liées à tous les logements actuels) pour conserver leur disponibilité.
- Supprimer une option l'**archive** au lieu de la supprimer : elle disparaît de Réglages → Options et n'est plus proposée pour les nouvelles réservations (ni en option par défaut d'un logement), mais les réservations qui l'utilisent déjà la conservent (visible sur la fiche, le PDF, la compta ; préservée à la ré-édition). Les options automatiques (petit-déjeuner, linge, ménage) restent non supprimables.
- Refactored the payment-request orchestration (create/reuse a Qonto link + email it) into an injectable `paymentRequestService`, with full unit-test coverage of the link reuse, amount/type validation and error-to-HTTP mapping. No change to the API contract.
- **Taxe de séjour par plateforme : 3 modes au lieu de 2** (spec `per-platform-tourist-tax-three-way.md`, 2026-06-19). Dans **Logements → Plateformes & iCal**, le réglage « Taxe de séjour » de chaque plateforme passe d'un interrupteur binaire à un sélecteur à trois choix : **« Plateforme → commune »** (la plateforme collecte la taxe au client et la reverse elle-même à la commune — absente du Suivi taxe de séjour, inchangé par rapport à l'ancien « Plateforme »), **« Plateforme → vous »** (la plateforme collecte la taxe puis **vous la reverse** au règlement : vous la reversez à la commune → elle apparaît désormais dans le **Suivi taxe de séjour** et sur la ligne de passage **46710000** de la comptabilité, portée par le versement de la plateforme), et **« À l'arrivée »** (vous la percevez au check-in → complément + SAS, inchangé). Le devis du client est identique entre les deux modes « Plateforme » (taxe offerte) ; seule la prise en charge du reversement change. Le récapitulatif du **SAS d'arrivée** détaille désormais la taxe de séjour à percevoir sur sa propre ligne « Taxe de séjour : X € ».
- Planning : les deux boutons des cartes (arrivée/départ) utilisent de nouvelles icônes — Document pour ouvrir la réservation, Check-list pour ouvrir le SAS (✓ quand le SAS est déjà fait). Sur mobile, ils passent sur une ligne dédiée en bas de la carte (alignés à droite) pour ne plus déborder quand le badge « Prêt » / « Effectué » est affiché.
- **Planning arrival cards** (spec `planning-arrival-alerts.md`): the **« Complément à percevoir »** badge is now **red** (it's money the host must collect on arrival, so it stands out), and the **« Caution à percevoir »** badge is **orange** (a refundable hold) — the two were swapped. The **platform badge** beside the property name is enlarged (14px bold, 1.5px border) for legibility.
- Planning : cliquer sur une carte d'arrivée ou de départ ouvre désormais la fiche de réservation (comme les autres cartes). Le logo de check-in/check-out (SAS) est nettement agrandi pour être plus facile à toucher sur mobile, et l'ancienne petite icône « ouvrir la fiche » est supprimée.
- **Planning:** each day's cards (arrivals, departures, meals/options, breakfast, resource sessions, resource bookings) are now interleaved into a single stream ordered by time — an arrival at 10:00 shows before a meal at 19:00. Cards without a set time (laundry, undated options) sort to the bottom of the day.
- **Planning : le compteur du jour compte toutes les tâches.** La pastille `0/1` de chaque journée ne
  comptait que les arrivées : une journée faite de départs et d'un bain nordique à préparer affichait
  « 0/0 » et ne passait jamais au vert. Elle compte désormais les arrivées, les départs et les séances
  de ressource à préparer. (#15)
- Planning arrival cards now show the booking **platform** as a small rounded badge (transparent background, border and text in the platform's brand colour) to the right of the property name.
- Réservations plateforme : les extras (options, options personnalisées, ressources) restent **placés en paiement complémentaire par défaut**, mais le bouton « Compl. » est désormais disponible par ligne pour les **retirer du complémentaire** si besoin. Les options automatiques (early/late check-in/out) restent gérées par l'algorithme.
- **Grille « Prix plateformes »** : une ligne par canal (Direct en tête, dont le prix couvre le coût du pack accueil après les frais du moteur de réservation), prix arrondis à l'euro supérieur — c'est un prix à saisir sur un canal, pas un montant facturé — et nouvelle colonne « Personne supp. ». La cible nette de chaque saison peut désormais différer du prix facturé.
- **Base de la taxe de séjour** : les prestations comprises dans le tarif (ménage, linge, pack accueil — options marquées « Comprise ») sont déduites de la base déclarée en mode pourcentage. La vente, les échéances, la TVA et la comptabilité sont inchangées. Un geste commercial ponctuel (« Offert ») n'est pas déduit.
- **Dégressivité au-delà du dernier palier saisi** : le dernier palier configuré se prolonge sur les nuits suivantes, au lieu de retomber sur l'ancien modèle hebdomadaire sans rapport avec la courbe configurée.
- **Fix** : ouvrir puis annuler une saison en mode Dégressif ne demande plus de confirmer l'abandon des modifications alors que la page n'a été que consultée. Les paliers sont stockés normalisés sur 365 nuits mais prévisualisés sur 14, et cette normalisation était comptée comme une modification de l'utilisateur.
- **« Plateformes & iCal » — refonte de la liste plateforme/iCal du logement** (spec `platforms-and-ical-rework.md`, 2026-06-19). La section « Connexions iCal » de la fiche logement devient **« Plateformes & iCal »** : elle liste **toutes les plateformes** (intégrées ∪ ajoutées, dont `direct`), chacune avec une **couleur globale** modifiable via une pastille → palette (recolore les réservations de cette plateforme sur le calendrier partout), une **URL iCal optionnelle** (vide = saisie manuelle, pas de synchro), un **bouton « Taxe collectée »** (activé = la plateforme collecte, désactivé = vous), et l'**état de synchro affiché seulement si une URL est renseignée**. Édition **en ligne** par ligne : l'URL passe sur sa propre ligne pleine largeur (plus haute) pour la voir presque entièrement, et en lecture seule l'URL est tronquée pour n'afficher que sa fin. Le **nom** est une pastille colorée (sa couleur calendrier) cliquable pour ouvrir la palette. L'**état de synchro** est affiché de façon visuelle : une icône + un nombre par catégorie (créé / mis à jour / annulation / verrouillé / inchangé / ignoré), info-bulle au survol. Un bouton **« Désactiver »** masque les réservations de cette plateforme des vues de ce logement (texte grisé ; réservations conservées, la disponibilité reste bloquée — pas de surréservation). Les plateformes **par défaut** ne sont pas supprimables (seules les plateformes ajoutées le sont). Nouveau composant générique `PlatformColorPicker`. +13 tests serveur, +3 tests client.
- **Le plugin WordPress est déployé automatiquement à chaque release** (CI `deploy.yml`). Le plugin `integrations/wordpress/guestflow-booking` tourne dans le conteneur Docker `<container>` du Pi et devait être recopié à la main (`docker cp`) après chaque changement — source récurrente de désynchronisation entre le site et l'API. La CI de release le synchronise désormais dans le conteneur (flux `tar`, remplacement atomique gérant aussi les fichiers supprimés + `chown www-data`). Le cache navigateur des assets est busté automatiquement par le **mtime** de chaque fichier (`class-gf-blocks.php`), sans bump de version du plugin.
- Page « Gestion tarifaire » : le planning annuel est désormais affiché en premier, au-dessus de la recette tarifaire et du tableau des saisons.
- **Capacité des logements — un seul total au lieu de trois plafonds** (spec `property-capacity-single-total.md`, 2026-08-14). Un logement déclare désormais `Max voyageurs` (adultes + ados + enfants de plus de 2 ans) et `Max bébés` (0-2 ans, hors capacité), au lieu de `Max adultes` / `Max enfants` / `Max bébés` dont la **somme** faisait la capacité totale. N'importe quelle répartition par âge sous le total passe : sur l'Aventura lodge, « 1 adulte + 1 enfant » était refusé côté back-office (capacité forcée) et **rejeté en 409 sur le site public** parce que `Max enfants` valait 0. La règle vit dans une seule fonction serveur (`utils/capacity.js`) partagée par la fiche et l'API publique. Aucune réservation existante n'est revalidée : la capacité n'est contrôlée que si l'occupation change. Côté site : la carte logement n'annonce plus la somme des trois plafonds (21 personnes pour le gîte !) mais le vrai total, et le widget de réservation plafonne ses compteurs pour ne plus produire de demande refusée à l'envoi. +14 tests serveur, +4 tests client.
- **Fiche logement** : les 4 cartes du haut sont rééquilibrées pour mieux occuper l'écran. « Acompte & Solde » passe en haut de la colonne de droite, « Horaires & Ménage » sous « Informations » à gauche (les deux colonnes finissent à la même hauteur), et les champs se regroupent par 3 sur une ligne au lieu de s'empiler. Les deux colonnes n'apparaissent qu'à partir des grands écrans (`lg`) — en dessous, la page reste sur une seule colonne pleine largeur, et tout s'empile sur mobile.
- **Public API: automated security tests for the controller flows** (spec `public-api.md`, 2026-06-09). The public quote + booking-request controllers — previously covered only by manual `curl` checks — now have unit tests pinning the security-critical orchestration: honeypot persists nothing; a booking request creates a **draft devis** (never a confirmed reservation), marked `requestOrigin='public'`; **price-override / non-whitelisted body fields never reach the engine or the persisted record**; `platform` is hard-set to `direct`; options are re-sanitised; blocked-dates / min-nights / over-capacity → 409; unknown property → 404; bad guest → 422; existing clients are reused. +12 tests (34 total across the public API: auth, anti-leak projections, validation, quote, booking). No app behavior change.
- **Public API — HTTP integration test for the router wiring + rate limiters** (spec `public-api.md`). Added `tests/public-api-http-integration.test.js`: it mounts the real `/public/v1` router with the real middleware (API-key guard + rate limiters) and drives it over a real TCP socket (only the leaf controllers are stubbed). It proves what the unit tests can't — every route (reads and writes) is fail-closed without the key (401 + uniform envelope), Bearer and X-API-Key both authenticate, the broad `publicApiLimiter` returns 429 past its window, and the stricter `bookingRequestLimiter` throttles a 3rd booking (429) without affecting plain reads. The rate-limiting line in the spec test plan flips from unverified to covered. +5 server tests. Test-only — no app behavior change.
- **Public API hardened to strict read-only + zero price control** (spec `public-api.md`). The public API can now write **only** when posting a booking request — every other endpoint is provably side-effect-free: `GET /public/v1/properties/:id` no longer seeds default timed options (it uses a new pure-SELECT `propertiesModel.getByIdPublicReadOnly` instead of the seeding `getByIdWithDetails`), so a public GET triggers zero DB writes. Pricing is locked down: the public boundary accepts **only** the engine's pricing inputs (dates, guest counts, `optionId`+`quantity`) and can never set, adjust, discount, offer, or platform-price anything — `customPrice`/`discountPercent`/`platform`/`clientGrossAmount`/`depositAmount`/`offeredOptionIds`/per-option `offered`/`free`/`unitPrice`/`price` and any `selectedResources` are stripped before the engine and before persistence. +3 server tests (read-only GET guarantee ×2, full price-immutability sweep ×1).
- Public options and resources (`GET /public/v1/properties/:id/options` and `/resources`) are now returned **cheapest-first** (by price ascending).
- **Public online-payment hardening** (spec `public-online-payment.md`, 2026-07-02 security audit). The public `pay`/`status` routes now require an unguessable **per-devis capability token** (returned by the booking-request create, echoed by the WordPress plugin) so the sequential devis id can no longer be enumerated to read another booking's recap or mint its payment link; `GET /status` gets a dedicated tighter rate limiter (Qonto-quota/cost DoS guard); `trust proxy` now defaults to **off** (env `TRUST_PROXY_HOPS` when a reverse proxy fronts the app) so a direct caller can't spoof `X-Forwarded-For`; a reused payment link is re-minted if its amount drifted from an edited devis. +6 server tests.
- Notifications push : un clic sur la notification d'**arrivée** ou de **départ** ouvre désormais directement le **SAS** correspondant (au lieu de la fiche réservation). La notification de **nouvelle réservation** ouvre la réservation concernée (une notification par réservation). Toutes les notifications affichent le **nom du voyageur + le logement**.
- Paramètres → Générale → Notifications push : le bouton « Envoyer une notification de test » adopte le même format que « Envoyer un mail de test » (bouton + légende explicative) et reste toujours visible dans la section, désactivé tant que les notifications ne sont pas activées sur l'appareil.
- **Connexion provider Qonto : le téléphone accepte le format national** (spec `online-payments-qonto.md` §3.2, 2026-06-29). Le formulaire de connexion du provider de liens de paiement exige un numéro E.164 ; on peut désormais saisir un numéro **national français** (`06 00 00 00 02` / `0600000002` / `0033…`) — normalisé en `+33…` côté client (le bouton s'active) **et** côté serveur (valeur envoyée à Qonto en E.164). Un numéro réellement invalide reste rejeté. +1 test serveur.
- Rôle « Accueil » : seuls les SAS **du jour** sont modifiables. Un check-in / check-out **passé**,
  **à venir** ou **déjà validé** est inerte dans l'interface (✓ grisé + info-bulle expliquant
  pourquoi) et refusé par le serveur (403 `SAS_LOCKED` avec le motif) avant la moindre écriture. Les
  cases « Prêt » / « Arrivé » / « Parti » suivent la même fenêtre (403 `STATUS_LOCKED`). La fenêtre
  court du jour concerné 00h00 au lendemain 04h00, pour couvrir les arrivées tardives et les départs
  matinaux. L'administrateur conserve la ré-édition complète, quelle que soit la date.
- Fiche réservation : le champ **« Prix payé par le client »** a été retiré (redondant maintenant que la commission plateforme est saisie directement). La **comptabilité** d'une réservation plateforme enregistre désormais le **CA sur le total du séjour** (avec la TVA des réglages), la **commission** saisie dans la fiche en charge, et le **net perçu** (= solde = total − commission). Les réservations déjà enregistrées (avec un brut stocké) conservent leur calcul d'origine.
- Comptabilité — partie plateformes : le tableau et les cartes du journal affichent désormais **Revenu brut / Commission / Net perçu (versement)**, pour qu'on retrouve directement le **montant réellement viré** par la plateforme. (Avant, la commission tombait à ~0 € et le versement n'apparaissait nulle part — corrigé par le recâblage ci-dessus.)
- Les « options ajoutées par défaut » d'un logement sont renommées « Options incluses » (interrupteur « Inclure ») ; sur la fiche réservation, le libellé « Inclus par défaut » devient « Inclus ». Comportement inchangé : activer une option incluse n'impacte que les nouvelles réservations (les réservations déjà créées ne sont pas modifiées).
- Fiche de réservation : le bouton **« Nouvelle note »** est remonté dans la **barre d'actions
  collante**, en tête. Il n'existait que dans le bloc « Encaissements en séjour », situé à 81 % du
  défilement d'une fiche de 4500 px — introuvable pour ce qui est l'action la plus fréquente d'un
  séjour en cours. Le bloc et son historique restent en place ; les deux points d'entrée partagent la
  même règle d'affichage (`utils/midStayNoteAccess.js`, 9 tests) pour ne jamais diverger.
- Fiche de réservation : sur une réservation **plateforme**, les boutons **« Transformer en devis »**
  et **« Envoyer la demande de solde »** disparaissent. Le premier n'a pas de sens — le tarif vient de
  la plateforme, nous ne devisons pas ce séjour ; le second était dangereux — le solde est encaissé
  par la plateforme puis reversé, le réclamer au client aurait été une double demande de paiement.
  Les réservations directes ne changent pas.
- **Fiche réservation : nom du client + numéro au centre du bandeau** (2026-06-20). Le bandeau d'actions de la fiche affiche désormais, **centrés**, le **nom du client** et le **numéro de réservation** (entre le titre à gauche et les actions à droite). Sur **mobile (xs)** où la barre est trop étroite, ils sont **masqués**. Réalisé via un nouveau slot `center` du composant partagé `PageActionBar` (rétro-compatible : les autres pages sont inchangées).
- On the reservation page, when a client is attached, « Changer le client » and « + créer un nouveau client » now sit on the same line under the client name.
- **Reservation page — client section reworked** (spec `reservation-client-inline-edit.md`). The client dropdown is replaced by the attached client's **name in bold, clickable to edit its fiche** (same dialog as creation, saved via `PUT /api/clients/:id`). A discreet « Changer le client » link reveals the search to attach a different existing client (no forced duplicates), and « + créer un nouveau client » stays below. A fresh reservation shows the search directly.
- Fiche de réservation : le nom du client est mis en valeur dans un cadre coloré, et le logement et le numéro de réservation s'affichent sur la même ligne sur écran large.
- Réservations — « Historique des modifications » : chaque entrée n'affiche plus que ce qui a
  réellement changé, ancienne valeur puis nouvelle. Les options et ressources sont comparées ligne
  par ligne (ajoutée `+`, supprimée `−`, modifiée `→`) au lieu d'afficher la liste complète avant et
  après ; les ids sont résolus en noms (logement, client, option, ressource), les montants en €, les
  dates en JJ/MM/AAAA et les booléens en Oui/Non. Les montants recalculés par le moteur de prix
  (prix hébergement, taxe de séjour, prix final, acompte, solde) sont regroupés dans un bloc
  « Recalculs » sous les modifications. S'applique rétroactivement aux entrées déjà enregistrées.
- Reservation history now shows option/resource **names** and formatted amounts instead of raw ids (e.g. `Petit-déjeuner : 8 € (compl.)` instead of `6:1:8.00:c1`), one readable line per changed field.
- Le numéro de réservation auto-généré n'a plus de tirets : format `AAAAMM###` (ex. `202606001`) au lieu de `2026-06-001`.
- Réservations : une réservation déjà créée est désormais **figée** vis-à-vis de la configuration des options. Modifier une option (prix, archivage, passage en/hors « inclus », renommage) n'affecte plus aucune réservation existante — montants, options et soldes restent ceux d'origine. Les options incluses par défaut d'un logement ne s'appliquent qu'aux **nouvelles** réservations (le libellé affiché d'une option renommée suit, sans changer les montants). Spec `reservation-option-immutability.md`. +4 tests serveur, +1 test client.
- Reservation search bar now also matches by client email, in addition to number, first name and last name.
- Bain nordique (ressource horaire) — finitions de bout en bout : dans la fiche, le bouton « Compl. » et le montant sont placés comme pour les options ; choisir l'heure de début règle automatiquement la fin à +1h et la liste des heures de fin grise les créneaux avant début+1h. Les séances réservées apparaissent désormais aussi dans Calendrier → Ressources (en plus du Planning), cliquables vers la fiche.
- **`npm test` at the repo root now runs the server + client suites** (`test:server && test:client`), with `test:server` / `test:client` shortcuts. As part of this, the server test runner is pinned to `--test-concurrency=1` (serial), which makes the suite **deterministic** — it previously ran files concurrently against the shared prod-DB module + global stubs, producing intermittent, varying failures (and an unstable test count). Serial is ~13s and now reports a stable 1261/1261. Dev-tooling only; no app behavior change.
- SAS check-in — the bath-linen upsell no longer asks how to settle when the option is selected: the
  « Linge de toilette » step now just adds it (« Ajouter le linge de toilette » / « Non merci ») like the
  ménage, and the règlement is chosen once for the whole arrival complement on the recap
  (CB/Chèque · Payé en liquide · En fin de séjour). Deferring to check-out now goes through the recap's
  « En fin de séjour ». A legacy bath-linen line deferred by an older commit is still shown at check-out.
- SAS : à l'étape ménage, quand le ménage n'est pas inclus, le bouton mis en avant par défaut est désormais « Non merci » (le ménage est l'exception, pas la règle) ; « Ajouter le ménage » reste disponible en second.
- SAS arrivée et départ : le récapitulatif affiche désormais le détail des compléments à régler (chaque ligne avec quantité et prix : « libellé : qté × prix unitaire = total »), au lieu d'un simple montant « Déjà dû ».
- SAS check-out : quand il y a un complément de fin de séjour, le complément d'arrivée impayé n'est plus signalé « non perçus » (bandeau orange) mais fusionné dans la liste « à percevoir » — le montant reste bien compté. Le libellé d'alerte n'apparaît plus que lorsqu'un complément d'arrivée impayé est seul à percevoir (oubli de check-in).
- Le SAS de départ demande désormais « L'extincteur est-il en bon état ? ». Si non, une page de tarifs (« Plomb manquant », « Utilisation ») permet de saisir une quantité par poste ; le montant correspondant (prix × quantité) est ajouté au complément de fin de séjour, calculé côté serveur. La question « plomb présent ? » à l'arrivée et au départ est remplacée par cette nouvelle étape, au départ uniquement.
- **SAS — hide already-settled steps** (spec `sas-hide-settled-steps.md`, 2026-07-03). The arrival caution page no longer appears once the caution is received (even when reopening a completed SAS), and the ménage page is skipped when the cleaning is already included — its « vaisselle / poubelles » client reminder moves to the recap. Departure steps unchanged.
- SAS (check-in / check-out) mobile redesign: the first page now leads with the property photo, then the property name and the **client name centred in blue** (wrapping onto 2 lines if needed), the platform badge styled exactly like the planning, the arrival/departure in the planning format (coloured chips + time), and a people count. Yes/no pages adopt a single colour code — the reassuring answer is **white-on-blue on top**, the problem answer **black-on-red below** — and the extincteur step is now a Oui/Non question (Oui = plomb présent) instead of a switch.
- Planning tiles now launch the arrival/departure SAS from two explicit buttons (« Ouvrir la réservation » + the SAS button) instead of a clickable card; the SAS button is disabled with a ✓ once its check-in/check-out is done, so a finished SAS can no longer be reopened, and the client name links straight to the client fiche.
- SAS d'arrivée : sur le récapitulatif, le règlement « En fin de séjour » est désormais pré-sélectionné.
  Valider le check-in sans choisir de mode de règlement affiche explicitement « Reporté au check-out » —
  le complément d'arrivée reste non perçu et est rappelé au SAS de départ (comportement inchangé côté
  données, il est simplement rendu visible).
- SAS (récap) : les cases « encaissé » / « caisse interne » deviennent des **boutons** — **CB / Chèque**, **Payé en liquide** (caisse interne) et, à l'arrivée uniquement, **En fin de séjour** (reporte le complément au check-out). Le récap de check-out a les deux mêmes boutons sans « En fin de séjour ».
- **SAS — bande de jours défilante et créneau juste après la remise en état** (spec `hourly-resource-quantity-and-sas-scheduling.md` §3.4 règles 18.bis et 20.bis, 2026-08-17). Sur un séjour long la bande de jours ne tenait pas à l'écran — 17 jours pour 3 visibles — et rien n'indiquait qu'elle défilait : la dernière pastille était coupée net et se lisait comme la fin de la liste. Elle porte maintenant un dégradé et un chevron du côté où il reste des jours, l'accrochage au défilement, et **garde le jour sélectionné à l'écran** quand les créneaux se rafraîchissent. Par ailleurs, la remise en état étant réglée sur la ressource, on connaît la minute exacte où elle se libère : un bain utilisé jusqu'à 14 h avec 15 min de remise en état est désormais **proposé à 14 h 15**, et non au prochain tour d'horloge — près de deux heures de bain déjà chaud récupérées. C'est le seul cas où l'on sort de l'heure pile ; le créneau est étiqueté « enchaîne » et revalidé au commit.
- SAS (arrivée / départ) : refonte de l'interface pensée mobile — **bandeau coloré** selon le mode (arrivée orange, départ ardoise) avec icône d'étape + **barre de progression « Étape X/Y »**, **grande icône** par étape, **texte agrandi** et **gros boutons** color-codés pleine largeur sur téléphone. Plus convivial et lisible. Fonctionnel inchangé (mêmes étapes, « Quitter » via le ✕, validation au récap).
- Completing an arrival SAS now validates the planning arrival coche and the dashboard « Prêt » + « Arrivé » for that reservation; completing a departure SAS validates the planning departure coche / dashboard « Parti ». The flags are set on commit and never auto-unticked, so a manual tick/untick stays authoritative between SAS runs (specs/sas/arrival-departure-sas.md §3.6).
- Paramètres : sous-menu réorganisé. « Tarifs facturables » (prix du linge manquant + montants de réparation SAS) a désormais sa propre page/entrée de menu ; le « Jour de blanchisserie » a rejoint la page « Blanchisserie » (à côté du stock) ; « Vacances scolaires » + « Fermetures » sont regroupées sous « Vacances & fermetures » ; « Options » + « Ressources » sous « Options & ressources ».
- **Résumé fiche réservation — acompte/solde nets de commission.** Quand une commission est saisie sur l'acompte (ou le solde), le résumé affiche désormais le montant **net** de l'échéance (montant − commission), avec une petite légende « net de la commission … ». Acompte net + solde net = net perçu.
- Page **Gestion tarifaire** : une date de saison ne se coupe plus jamais en deux lignes (la puce
  d'événement perd son icône et passe à la ligne si besoin). Sous 900 px, les saisons s'affichent en
  cartes au lieu d'un tableau de 980 px qu'il fallait faire défiler sur 2,6 écrans, et les trois
  boutons de la barre d'actions se replient en menu « … » au lieu de s'empiler en escalier en
  écrasant le titre.
- Le **coût de revient du pack accueil** quitte les réglages du logement : il appartient désormais à
  la recette (`welcomePack.cost`), qui l'écrit à l'application. C'est une donnée de marge — elle sert
  uniquement à charger le prix direct affiché dans la grille plateformes — et jamais un montant vu
  par le client.
- Tourist-tax extraction: a stay is now declared in its **stay-end (last-night) month** — or in the payment month if the tax-carrying échéance is paid later — instead of the payment month unconditionally. Unpaid stays remain excluded (no tax remitted if never collected).
- **Taxe de séjour : figée pour les séjours passés, recalcul manuel** (spec `tourist-tax-freeze-past-with-refresh.md`, 2026-06-20). La taxe de séjour des **réservations passées** (dernière nuit avant le 1er du mois en cours) est désormais **figée** sur la fiche : un changement ultérieur du tarif/nuit ou du taux communal ne réécrit plus une taxe déjà déclarée. Les réservations du **mois en cours et à venir** continuent d'être recalculées en direct. Pour une résa passée, un **bouton « rafraîchir »** à côté du résumé « Taxe de séjour » force le recalcul (puis Enregistrer pour le répercuter dans les comptes).
- **Taxe de séjour : mode commun à tous les logements + cas « reversée » facturé** (spec `per-platform-tourist-tax-three-way.md`, 2026-06-19, suivi de #249). Deux corrections au réglage 3 modes par plateforme :
  - **Le mode est désormais global par plateforme** (stocké sur la table `platforms`, comme la couleur) : le modifier sur un logement s'applique **automatiquement à tous les autres logements**. La fiche logement le rappelle (« Le mode de Taxe de séjour et la couleur sont communs à tous les logements »).
  - **Cas « collectée par la plateforme puis reversée à vous » : la taxe est maintenant facturée** (et non offerte/barrée) dans la fiche de réservation, placée dans le **solde** (la plateforme la verse avec le règlement). Elle apparaît dans le **Suivi taxe de séjour** et sur la ligne **46710000** de la comptabilité via le chemin standard. Seul le cas « collectée **et reversée à la commune** par la plateforme » reste offert/absent des comptes. Règle directrice : **toute taxe que NOUS reversons à la commune (direct, reversée, à l'arrivée) figure dans la page « Taxe de séjour »**.
- **Taxe de séjour sur le solde uniquement.** Quand une réservation a un acompte, l'acompte ne porte plus que sur l'hébergement (pourcentage calculé hors taxe de séjour) ; toute la taxe de séjour est désormais sur le solde. Sans acompte, rien ne change.
- **Suivi financier › Taxe de séjour** : une nuitée apparaît dans le mois où son **solde est encaissé** (`balancePaidDate`), et non plus au mois de la dernière nuit. Les soldes non payés disparaissent de la déclaration jusqu'à leur encaissement (taxe perçue à l'arrivée → mois du complément).
- **Suivi financier › Comptabilité** : la taxe de séjour n'apparaît plus sur l'écriture d'acompte — elle est désormais imputée en totalité sur l'écriture du solde (compte 46710000), y compris pour les réservations dont l'acompte avait été encaissé avant cette règle. Chaque écriture reste équilibrée.
- **Suivi taxe de séjour : le mois en cours est sélectionnable** (2026-06-20). La page « Extraction taxe de séjour » plafonnait le sélecteur de mois au **mois précédent** ; elle va désormais **jusqu'au mois en cours inclus** (utile pour voir la taxe déjà à percevoir sur le mois en cours). Les mois futurs restent masqués. Le mois ouvert par défaut reste le mois précédent.
- Fiche réservation : quand la **plateforme collecte ET reverse la taxe de séjour à la commune**, le montant s'affiche désormais **barré** avec une courte explication « Collectée et reversée à la commune par la plateforme » — sans le badge « Offert » (ce n'est pas un geste commercial).
- CI : le workflow **« Unit tests »** est désormais lançable à la main (`workflow_dispatch`, avec une
  entrée `ref` optionnelle) — `gh workflow run "Unit tests" --ref <branche>`. Ajouté après un
  incident du 2026-08-06 où le job `client (vitest)` n'a obtenu aucun runner GitHub sur trois
  tentatives consécutives (aucune étape exécutée, tué par le délai de 15 min) alors que le job voisin
  et le workflow E2E tournaient normalement : relancer le job retombait dans la même file affamée, et
  sans déclencheur manuel le seul recours était un commit vide.
- La page « Réservations à venir » (carte Réservations du tableau de bord) affiche désormais les cartes Planning d'arrivée groupées par jour, sur toutes les réservations futures, au lieu d'un tableau.
- Outillage client : passage à **Vite 8** (+ `@vitejs/plugin-react` 6, indissociable). Vite 8 remplace
  esbuild par oxc **et** rollup par rolldown, et tous deux décident du JSX par l'extension du fichier
  — aucun réglage ne permet plus de parser du JSX dans un `.js`. Les **212 fichiers** qui en
  contenaient sont donc renommés en `.jsx` (`git mv`, l'historique suit) ; les 53 fichiers de pur JS
  restent en `.js`. Le seul chemin corrigé à la main est l'entrée `index.html`, la résolution
  d'extension ne s'appliquant pas au HTML. Gain mesuré : **build en 320 ms contre 2,74 s**, pour un
  bundle de taille identique. 788 tests client, 45 E2E et quatre écrans vérifiés à l'identique, sans
  erreur console. Voir `specs/tech/vite-8-oxc-migration.md`.
- WordPress booking widget redesigned as the single unified widget (spec `wp-booking-widget-redesign`):
  dates are picked exclusively on an embedded availability calendar (read-only date fields, blocked
  ranges refused), the party and every quantity use stepper controls, and options + resources render
  in one uniform list. Resources (bain nordique…) are now bookable from the site with a server-driven
  « À planifier avec l'hôte » note on hourly resources; the note no longer shows on planning-card
  options. Public resource projection gains `priceUnitLabel`, `quantityLabel` and
  `showsSchedulingNote`. Plugin bumped to 1.4.0.

### Fixed
- **Bed-linen default now appears on iCal-arrived reservations** (spec
  `bed-config-in-linen-card.md` §10 follow-up #5, 2026-06-08). The iCal
  sync created a bare reservation and skipped the property's option
  defaults, so on "Gite" (bed linen is an *offered* default) a freshly
  imported booking showed no bed-linen option. The sync now applies the
  property's option defaults to each new iCal reservation, marked
  `offered` per the property setting (pricing stays 0 until the operator
  edits). +2 tests.
- **"Lit bébé" counter is back whenever there are babies** (spec
  `bed-config-in-linen-card.md` §10 follow-up #6, 2026-06-08). Since bed
  counters moved into the "Linge de lit" option card, the baby-bed
  counter was hidden when no bed-linen option was enabled. A baby bed is
  an independent resource: it now lives in the **Voyageurs** card and
  shows whenever `babies > 0`, with its live availability ("Dispo
  restante") from the *Lit bébé* resource — capped at 0 when other
  reservations have booked every baby bed for the dates. The server
  invariant no longer zeroes `babyBeds` without a linen option (safe:
  laundry gates the baby-linen aggregation on the option separately).
  +4 server availability tests, +4 client display tests.
- **Mobile calendar now fits the screen width** (spec
  `calendar-mobile-view.md`, 2026-06-08). The main content area
  (`<Box component="main">`) lacked `minWidth: 0`, so the week strip's
  non-shrinkable full-width pages stretched the page wider than the phone
  (page-level horizontal scroll). Added `minWidth: 0` on `main` (+ a
  `width/maxWidth: 100%` guard on the week-view card); the page fits the
  viewport and only the week strip scrolls horizontally.
- **iCal sync no longer overrides establishment closures** (2026-06-06).
  Adrien declared a property closure for a week, but an iCal feed
  silently created a reservation overlapping it. Root cause:
  `propertyIcalModel.syncSource` calls the prepared `INSERT INTO
  reservations` directly — bypassing `validateAvailability` (which
  only runs on the HTTP API path), and therefore bypassing the
  closure check that exists there. Two paired defences:
  1. **Closure guard at sync time.** Every iCal event is now checked
     against `establishmentClosuresModel.findCoveringClosure(propertyId,
     start, end)` BEFORE any mapping resolution. When a covering
     closure is found, the event is silently skipped — no insert, no
     update, no mapping changes, no cancellation alert. The skip is
     counted in `result.skippedClosureCount` and surfaced in
     `ical_sources.lastSyncMessage` (`N ignoré(s) (fermeture)`).
     Honours global closures (`propertyId IS NULL`) too.
  2. **"Closed Period" filtered at parse time.** Airbnb labels host-
     blocked date ranges as `Closed Period` in the VEVENT SUMMARY.
     `isUnavailableIcalEvent` (which already dropped `blocked` / `not
     available` / `indisponible`) now also matches `closed period` /
     `closed-period` / `closed   period`. Events stamped this way
     never reach the sync loop, so they can't conflict with a closure
     even when one hasn't been declared yet.
  Tests: +6 server cases (1 parser regex sweep + 5 sync-time guard).
  Two pre-existing iCal test DDLs gained the `establishment_closures`
  table; one pre-existing test fixture's generic "Closed Period"
  summary was swapped for "Booked Ical" to stay flowing through the
  parser. Server tests 1041 → 1047 green in isolation.
- **Accounting export — legacy path now sees `customPrice` + offered
  options, no more negative VAT row** (2026-06-05). Live prod bug
  reported on Foxtrot Yankee's reservation
  (#5, Gitedefrance, balancePaidDate 2026-05-07): the monthly export
  was producing
  ```
  CRÉDIT 70600000 Location gîte           624,54 €
  CRÉDIT 70600010 Prestation comp.         79,82 €
  CRÉDIT 44571100 TVA 10 %                -17,36 €   ← phantom
  ```
  Σ crédits still equalled Σ débits (687 €) — the accounting *was*
  balanced — but the VAT row showed −17,36 € for a reservation whose
  options were all offered to 0 €. The accountant rightly flagged it.
  **Root cause** — the engine's `buildEntry` has two paths: a
  contrib-driven path (used when at least one `*ContribTtc` column is
  non-NULL) and a legacy fallback that derives buckets from a freshly
  recomputed `quote`. Chloé's reservation had all contribs NULL (the
  Solde was flipped 2026-05-07, **before** the
  `force-item-to-complement` feature shipped and started capturing
  per-line contribs at the 0→1 flip), so the legacy path fired.
  `accountingModel.computeQuoteForReservation` was passing
  `selectedOptions` / `selectedResources` without the `offered`
  flag and was forgetting `offeredOptionIds` entirely. It was also
  passing `customPrice` but no test exercised that input. Net effect:
  the recomputed quote silently put the offered ménage back at its
  80 € catalog price, the legacy bucket emitted a 79,82 € credit on
  70600010, and the residue-absorption on the last credit line dumped
  the resulting -87,80 € mismatch onto the VAT row.
  **Fix** — `computeQuoteForReservation` now passes
  `customPrice: row.customPrice`, `offeredOptionIds` (computed from
  `reservation_options.offered = 1`), AND `offered: Boolean(o.offered)`
  on each `selectedOptions` / `selectedResources` entry. The legacy
  path's buckets now match `row.finalPrice` exactly → residue
  collapses to ≤ 1 cent of pure rounding noise → VAT stays positive.
  **Defensive guard — removed 2026-06-05** — PR #125 originally added a
  single-line `console.warn` when the credit-vs-debit residue exceeded
  1 €. After deploy the threshold proved too aggressive: legitimate
  legacy entries (e.g. reservation #12078 with 75,61 € deposit + 176,39 €
  balance residues from the deposit-pro-rata path) tripped it every
  export, producing log noise that hid real issues. The warning was
  removed; the silent absorption remains (it was always the production
  behaviour). A future negative-VAT regression is now caught by the
  existing `accounting-export-legacy-path-stale-quote` regression test
  (which asserts the VAT amount directly), not by side-effect log
  inspection.
  **Regression net** —
  `server/src/tests/accounting-export-legacy-path-stale-quote.unit.test.js`
  reproduces Chloé's exact prod state (in-memory DB + offered options
  + customPrice override + NULL contribs + Gitedefrance commission)
  and pins:
  - the legacy bucket shape (accommodation HT 569,09 + VAT 56,91, no
    options bucket);
  - the `legacyFraction` carries `grossRatio` (= 1,09744);
  - effective HT × fraction = 624,55 €, effective VAT × fraction =
    62,45 € (positive);
  - end-to-end CSV: no 70600010 row, no negative credit, no
    large-residue warning, Σ debits = Σ credits = 687 €.
  Server tests **964 → 967 / 967 green** (3 new cases; 2 pre-existing
  parallel-runner flakes from prior PRs still clear in isolation).
- **Plan comptable — `PUT /api/accounting/platform-accounts` no longer
  double-encodes the body + page renamed to "Plan comptable"**
  (2026-06-05). User report from prod: filling the form, hitting
  Save, leaving and coming back showed empty fields — nothing was
  ever persisted.
  Live Playwright capture of the failing request body on the dev
  server (rebuilt with prod-shape data):
  ```
  "{\"defaultAccount\":\"622600\",\"platforms\":[…]}"
  ```
  The body was JSON-stringified TWICE: once by
  `api.savePlatformAccounts` (`body: JSON.stringify(payload)`),
  then again by the shared `request()` helper in `client/src/api.js`
  (line 10 — single source of truth for body serialisation across
  the whole client). Express's body-parser rejected with
  `SyntaxError: Unexpected token '"', "{\"defau"...` and returned
  a `400 Bad Request`. The PUT response was an HTML error page,
  the alert surfaced "Bad Request", but the form's optimistic
  state still showed the typed values — so the user perceived the
  save as successful until the next reload returned the unchanged
  GET payload.
  **Fix** (`client/src/api.js` line 227): drop the redundant
  `JSON.stringify(payload)` and pass the raw object to
  `request()`, matching every other endpoint in the file. Comment
  added pointing back to this report so the next reader doesn't
  re-introduce the same mistake.
  **Regression net (two layers)**:
  - **API helper** (`client/src/__tests__/api-body-encoding.test.js`,
    2 cases) — (1) `savePlatformAccounts` produces a body that
    parses straight to the original payload, with the first
    character `{` (the smoking gun of double-encoding is a leading
    `"`); (2) source-level scan asserts NO `body: JSON.stringify(…)`
    exists in `api.js` outside the `request()` helper. Catches any
    future endpoint that re-encodes by mistake.
  - **Page-level round-trips** (`client/src/pages/__tests__/PlatformAccountsPage.test.js`,
    3 new cases on top of the 8 already shipped):
    (a) **Save round-trip** — after a save, the form reflects the
        server response (typed value + TVA toggle), the "Configuration
        enregistrée" alert is shown, and the Save button goes back to
        disabled. Would have failed loudly under the double-encode
        bug because `savePlatformAccounts` rejected with 400 and the
        alert showed "Bad Request" instead of "Configuration
        enregistrée".
    (b) **Remount round-trip** — unmounting the page and remounting
        with the new GET payload re-populates the form with the
        persisted values. This pins the exact prod scenario Adrien
        hit: leave the page → come back → fields should show what was
        just saved, never empty.
    (c) **Cancel restores last-saved state** — typing then clicking
        Cancel reverts to the initial value, not the typed one.
  Vitest **218 → 223 / 223 green**.
  **Page rename**: `/comptabilite/plateformes` was titled "Plan
  comptable plateformes" (header + sidebar + helper text in
  Settings → Général). Renamed to "Plan comptable" everywhere
  (3 client strings + 1 test assertion + 8 spec references).
- **Platform colours restored on EVERY calendar surface + the finance
  summary, with a filesystem invariant test that prevents the
  regression from re-appearing silently** (2026-06-05). Initial fix
  caught the three lookups on `MiniPlanningStrip.js`. A second sweep
  triggered by Adrien's request for full calendar coverage uncovered
  three more broken surfaces:
  - `SyncedPropertyMiniCalendars.js` (the dashboard's + simplified
    calendar's per-property mini strips) — 3 direct
    `platformColors[platform]` lookups in `buildDayGradient`.
  - `PropertyCalendarOverview.js` (legacy overview, currently unused
    in the routing but kept for future) — same pattern.
  - `pages/FinancePage.js` — 2 `<Chip sx={{ bgcolor: PLATFORM_COLORS[r.platform] }}>`
    on the finance reservation tables, making every non-direct
    platform appear with a `bgcolor: undefined` chip.
  - `pages/PropertyDetail.js` — 5 lookups against
    `source.platformKey` (lowercase slug, so the chips were
    visually correct today, but the read shape was fragile).
  **Refactors:**
  - The 3 calendar components no longer accept a `platformColors`
    prop. They import `getPlatformColor` directly. Removed the
    now-dead `platformColors={PLATFORM_COLORS}` prop from
    `CalendarPage` + `Dashboard`. `buildDayGradient` is exported
    from `SyncedPropertyMiniCalendars.js` + a new
    `buildMiniStripDayGradient` is extracted to a top-level pure
    function in `MiniPlanningStrip.js` so the colour-resolution
    paths are unit-testable in isolation.
  - `FinancePage` + `PropertyDetail` switched to
    `getPlatformColor(…)`; the latter also uses the new
    `isKnownPlatformKey(platform)` predicate (added to
    `constants/platforms.js`) for the iCal form's "well-known vs.
    custom" branch.
  **Tests** (`client/src/__tests__/calendar-platform-colors.test.js`,
  12 cases):
  - Pure-function coverage on `getReservationColor` +
    `buildMiniStripDayGradient` + `buildDayGradient` (synced) — every
    UpperCamelCase form (`Airbnb`, `Booking`, `Gitedefrance`,
    `Pitchup`, etc.) lands on its canonical colour, never
    `DEFAULT_PLATFORM_COLOR`.
  - **Filesystem invariant**: walks `client/src/**/*.{js,jsx,ts,tsx}`
    (skipping `constants/platforms.js` + every `__tests__/`) and
    fails on any direct `PLATFORM_COLORS[dynamicValue]` READ. Writes
    (the customColors merge in App.js: `PLATFORM_COLORS[key] = color`)
    are explicitly allowed via a negative lookahead because the key
    is normalised before assignment. Catches future drift
    automatically at lint time.
  `platforms.test.js` extended with 3 cases on `isKnownPlatformKey`.
  Vitest total **210 / 210 green** (195 from the previous step + 12
  calendar invariants + 3 helper).
- **Platform colours restored on the calendar + `<Select>` round-
  trips correctly after the UpperCamelCase migration**
  (2026-06-05). Two regressions caused by PR #118
  (`normalize-platform-names.md`) that the spec missed because it
  declared the frontend untouched:
  1. `client/src/constants/platforms.js → PLATFORM_COLORS` keys are
     lowercase slugs (`airbnb`, `gitedefrance`). Reservations now
     carry `platform = 'Airbnb'` / `'Gitedefrance'` (UpperCamelCase)
     so the direct lookup `PLATFORM_COLORS[reservation.platform]`
     returned `undefined` → every non-direct booking fell back to
     the default grey on the calendar.
  2. The `PLATFORMS` array used as `<MenuItem value=…>` in
     `ReservationPage`'s platform `<Select>` was lowercase.
     Reservations stored as `'Airbnb'` no longer matched any
     `MenuItem` → `<Select>` rendered blank on edit.
  **Fix** (`client/src/constants/platforms.js`):
  - New `normalizePlatformKey(platform)` helper: NFD-strip +
    lowercase + remove every non-alphanumeric character. Slug-shape
    compatible with the server's `KNOWN_PLATFORM_COLORS` keys.
  - `getPlatformColor(platform)` rewritten to slug the input before
    looking up the colour map — every shape (UpperCamelCase,
    lowercase, free-form with accents) resolves correctly.
  - `PLATFORMS` array switched to UpperCamelCase canonical form
    (`'direct'` stays lowercase, matches `formatPlatformName`'s
    output): the `<Select>` round-trips again.
  - `gitesdefrance` (plural) alias added so the accented form
    `'Gîtes de France'` resolves to the same yellow as the singular
    slug.
  Callers updated: 4 direct `PLATFORM_COLORS[…]` lookups in
  `MiniPlanningStrip.js` replaced with `getPlatformColor(…)`; the
  `customColors` merge in `App.js` now re-normalises incoming server
  slugs before assigning. `PropertyDetail.js`'s lookups by
  `ical_sources.platformKey` are unchanged (that column is the
  lowercase slug by construction).
  Tests: `client/src/constants/__tests__/platforms.test.js`
  (13 Vitest cases) pins the slug normaliser, every UpperCamelCase
  reservation form, the "Gîtes de France" plural variant + the
  dropdown invariants. Spec `normalize-platform-names.md` §4.2
  updated with a "2026-06-05 follow-up" subsection so the next
  reader sees this gap was retroactively closed.
- **MUI 9 — `<Stack>` CSS-shorthand props now passed via `sx` everywhere,
  silent layout breakage finally killed** (2026-06-05). The migration
  from MUI 5 → 9 (PR #114) silently dropped support for
  `justifyContent`, `alignItems` and `flexWrap` as direct `<Stack>`
  JSX attributes — in MUI 6+ they MUST be passed inside `sx={{ … }}`,
  otherwise they're stripped at runtime and the rendered DOM gets
  `justify-content: normal`, `align-items: normal`, etc. `direction`
  and `spacing` still work as props (they're explicit Stack API
  fields).
  The breakage stayed invisible for weeks because most layouts had
  a `<Box flex={1}>` as the first child of every Stack, which spreads
  space naturally regardless of `justifyContent` — the right-side
  cluster of every option card landed on the right edge even with
  the prop dropped. The polish in PR #121 (small Switch + no inline
  label + no `flexGrow: 1` on the Total chip) shrank the right-side
  cluster enough that the bottom row of the Extras section visibly
  collapsed to the left. Confirmed via Playwright DOM inspection
  on a real platform reservation: `getComputedStyle(stack)
  .justifyContent === 'normal'` for every offender, then
  `'space-between'` after the migration.
  **Sweep** (21 occurrences across 8 files):
  - `components/reservation/ExtrasSection.js` — 11 Stacks (the
    user-reported regression: bottom row of every option / resource
    card on the reservation form).
  - `components/MiniPlanningStrip.js` — 1 Stack (the toolbar above
    the mini planning strip in the reservation form).
  - `components/PropertyDefaultOptionsCard.js`,
    `components/OptionPropertyDefaultsMirror.js`,
    `components/LogoUpload.js` — 1 each.
  - `pages/AccountingPage.js` — 9 Stacks (monthly toolbar + legend +
    encaissement rows).
  - `pages/DevisPage.js` — 2 Stacks (filter row + row actions).
  - `pages/UserManagementPage.js` — 4 Stacks (table cells + mobile
    card actions).
  **Regression net**: a new Vitest filesystem-walk test
  (`client/src/__tests__/mui9-stack-props-no-direct-shorthand.test.js`)
  scans every `.{js,jsx,ts,tsx}` under `client/src/` (skipping
  `__tests__/`) and fails on any `<Stack … {justifyContent,
  alignItems, flexWrap}="…">` direct-prop usage. Multi-line Stack
  openings are tolerated by the regex (the initial grep that drove
  the manual sweep missed one — the test caught it). Any future
  drift back to the broken pattern now breaks the suite at lint
  time. Vitest **189 → 190 / 190 green**.
- **Dev server — `/uploads/*` now proxied to the backend** (2026-06-04).
  Regression from the CRA → Vite migration (PR #111): CRA's
  `"proxy": "http://localhost:4000"` field was a **catch-all** that forwarded
  every unmatched request to Node, including `/uploads/*` (company logo +
  property photos, served by `server/src/index.js` line 100). Vite requires
  explicit prefix entries, and the migration only listed `/api`. Symptoms on
  the local `npm run dev` setup: broken `<img src="/uploads/…">` tags on
  `/settings` and `/properties`, and the dynamic favicon silently falling
  back to the bundled `client/public/favicon.ico` because
  `/uploads/company-logo.png` 404'd. Fix: add `/uploads` to
  `vite.config.js → server.proxy`. Prod path was never affected (Express
  serves `/uploads` directly there). Spec `cra-to-vite-migration.md` §3.1
  updated to list both proxy prefixes + explain the CRA catch-all behaviour
  for future migrations.
- **CI deploy — `release.sh` rsync now creates the missing `client/` parent directory**
  (2026-06-04). Regression from the CRA → Vite migration (PR #111): `release.sh` line 61
  copies `client/dist/` → `client/build/` inside the release archive, but rsync only
  creates the leaf (`build/`) — not the intermediate parent `client/`. The first rsync
  in the script (line ~46) only created `$RELEASE_DIR/server/`, so the subsequent client
  rsync failed with `mkdir "guestflow-release/client/build" failed: No such file or
  directory` and aborted the deploy at the "Create release archive" step. Fix: add
  `--mkpath` (GNU rsync ≥ 3.2.3 — the Pi self-hosted runner runs 3.4.1, so it's
  supported). The `dist/` → `build/` rename inside the archive stays unchanged so the Pi
  PM2 deploy layout is backwards compatible. **Note for local dev on macOS**: Apple's
  default `rsync` is `openrsync` which doesn't understand `--mkpath`; install GNU rsync
  via `brew install rsync` to run `release.sh` locally.
- **Devis PDF — date du devis, validité, taxe de séjour, options par défaut**
  (spec `devis-pdf-and-tourist-tax-fixes.md`, 2026-06-04). Four user-reported defects
  bundled into one PR because they live in the same devis-generation flow:
  - **"Date du devis" was blank on recent devis.** Some rows (e.g. `2026-06-001`,
    `2026-05-007`) ended up with `createdAt = ''` despite the SQLite default. Fix:
    explicit `createdAt = datetime('now')` binding on every devis INSERT path
    (`create` + `convertFromReservation`), plus a defensive fallback in
    `devisPdf.js` that prints today's date for legacy bad-data rows.
  - **"Valable jusqu'au" ignored the configured `quoteValidityDays`.** The
    `validUntil` column was NULL on every devis in the prod-copy DB — the PDF was
    silently computing "today + days" on each render, oblivious to the issue date.
    Fix: persist `validUntil = createdAt + quoteValidityDays` (capped at `startDate
    - 2`) on `create` / `convertFromReservation`; `update` back-fills it on the
    first edit of a legacy row; the PDF reads the persisted value with the same
    formula as a forward-only fallback.
  - **Property option defaults (e.g. `Linge de lit`) were silently dropped from
    new devis.** The client merged them into the form AFTER the price call, but
    nothing on the server enforced the contract — a UI race / raw API caller saved
    the devis without them. Fix per "fat backend": `devisModel.create` AND
    `reservationsController.create` now merge any `property_option_defaults` entry
    not already in the payload BEFORE computing the quote. Idempotent (no
    duplicates), symmetric across the two surfaces, and rolls the `offered=true`
    flag into `offeredOptionIds` so an included-in-price default stays included.
  - **Tourist-tax detail string on the PDF was meaningless for percentage-based
    tax.** The PDF read `full.touristTaxRate` (the base percentage / fixed-amount
    column) as a per-person-per-night unit. Fix per user request ("ce montant doit
    être géré par le backend"): `devisController.pdf` re-runs the pricing engine
    against the persisted devis and passes the live `quote` to `generateDevisPdf`;
    the PDF uses `quote.touristTaxUnitAmount × touristTaxAdultsCount ×
    touristTaxNights`, mirroring what PricingSummary shows live in the UI. Legacy
    no-quote callers (existing tests, ad-hoc invocations) keep the historical
    row-derived behaviour — additive `quote` parameter, no breaking signature
    change.
  - **Tourist-tax TOTAL line + grand TOTAL TTC stayed stale after a partial fix.**
    Follow-up to the same PR: the first round routed only the *detail string*
    through the engine quote but kept the displayed "Taxe de séjour" total line
    and the "TOTAL TTC" grand total on the persisted `full.touristTaxTotal` /
    `full.finalPrice`. Concrete user-reported case: PDF showed `Taxe de séjour
    15,36 €` while PricingSummary showed `16,80 €` on the same reservation
    (percentage tax + 10 % department surcharge). New pure helper
    `resolveLiveTaxTotals(full, quote)` in `utils/devisPdf.js` owns the
    resolution: live quote wins when provided, row is the legacy fallback,
    `quote.touristTaxTotal = 0` keeps the row (engine "didn't compute"), and
    `quote.finalPrice = 0` is honoured (offered stay). Pinned by 5 new invariant
    cases in `tests/devis-pdf-date-validity-tax.unit.test.js` (consistency
    invariant block). Spec §3.4 rule 20 added.
  **Non-regression coverage** (per user's explicit request): 4 new server unit
  test files, 29 cases, **899 / 899** server suite green.
  - `tests/devis-model-createdAt-validUntil.unit.test.js` (6 cases): explicit
    `createdAt` binding, `validUntil` formula, the `startDate - 2` cap, the legacy
    backfill on `update`, the persisted-override-wins case, and
    `convertFromReservation` parity.
  - `tests/devis-model-property-defaults.unit.test.js` (4 cases): merge,
    no-duplicate, no-defaults no-op, `offered` flag propagation.
  - `tests/reservations-controller-property-defaults.unit.test.js` (4 cases):
    symmetric coverage on the reservations side via a controller-level test that
    mocks the engine + model surface.
  - `tests/devis-pdf-date-validity-tax.unit.test.js` (15 cases): the
    `computeValidUntil` helper + a PDF render smoke per scenario the spec lists
    (PDFKit's content streams are FlateDecode-compressed, so byte-level inspection
    isn't reliable; the helper coverage + render smoke are the right shape) + 5
    consistency-invariant cases on `resolveLiveTaxTotals` pinning the live-quote-
    vs-row resolution (incl. the user's exact 15,36 € / 16,80 € regression).
  **Client-side Vitest mirror** (added when rebasing on the CRA → Vite branch,
  same day): 9 new cases pinning the symmetric "consume the engine quote, never
  re-derive" rule on the client.
  - `client/src/components/__tests__/PricingSummary.tourist-tax.test.js`
    (5 cases): displayed tax total reads `quote.touristTaxTotal` (the user's
    16,80 € exact scenario), detail breakdown reads the engine's `unitAmount ×
    adultsCount × nights`, engine zero overrides a stale form value, quote-omitted
    initial load falls back to the form (anti-flicker), `touristTaxLabel`
    rendered verbatim.
  - `client/src/utils/applyQuoteToForm.test.js` (+4 cases): the form-sync helper
    overwrites a stale `touristTaxTotal` on every recompute, an engine zero wins
    over a non-zero form value, `touristTaxRate` is copied verbatim, null/undef
    engine values map to 0 (no NaN leak into the form).
  **Forward-only**: no backfill SQL for the existing rows with bad/empty data.
  The defensive guards in `devisPdf.js` and the `update`-time `validUntil`
  backfill mean legacy devis still render correctly on the next reopen.
- **CI deploy log cleanup** (2026-06-04). Three deprecation-noise sources in
  `.github/workflows/deploy.yml` driven to zero:
  - `actions/checkout@v4` → `@v6` and `actions/setup-node@v4` → `@v6`. Eliminates the
    GitHub Actions warning `Node.js 20 actions are deprecated. ... will be forced to run
    with Node.js 24 by default starting June 16th, 2026`. The v6 majors of both actions
    run on Node 24 natively.
  - `npm rebuild --build-from-source better-sqlite3` → `env
    npm_config_build_from_source=true npm rebuild better-sqlite3`. The bare flag is NOT
    an npm CLI option (it's a `prebuild-install` convention) and recent npm versions
    reject it with two warnings: `"better-sqlite3" is being parsed as a normal command
    line argument` + `Unknown cli config "--build-from-source"`. The env-var form is the
    canonical entry point and survives the next npm major. Verified locally —
    `rebuilt dependencies successfully` with zero warning.
  Scope deliberately bounded: **42 client-side `npm audit` vulnerabilities** (19 high /
  14 moderate / 9 low) + ~25 `npm warn deprecated` lines during `client/ npm install` are
  ~90 % CRA transitive dependencies (`react-scripts 5.0.1` pulling stale jsdom / babel
  proposal plugins / workbox / svgo / eslint 8 trees). They cannot be fixed without
  migrating off CRA — a separate "migration project" tracked in the session memory.
  Server tree is clean (0 vulns; the 2 transitive deprecation warnings on
  `prebuild-install` + `node-domexception` are also CRA/jsdom-adjacent).
- **iCal sync now re-claims a reservation when the platform re-issues its UID** on a date
  change (spec `ical-summary-fallback-cross-uid.md`, 2026-06-03). Investigation triggered
  by a confirmed prod case: an Abracadaroom reservation #144253 was rescheduled from
  06-07 Jun to 10-11 Oct, the platform emitted a brand-new UID for the move, and the
  engine's four existing fallbacks (all keyed on the NEW dates) failed to link the new
  event to the old reservation — the old one was silently deleted (pre-PR #106) or would
  now surface as a soft cancellation alert, while a fresh new reservation was created
  with none of the operator's manual edits carried over.
  A new step 3.5 in `syncSource()`'s matching cascade now searches
  `ical_import_events` by `(sourceId, summaryNormalized)` — the SUMMARY is the only thing
  that stays stable across the move on platforms like Abracadaroom or Booking.com (booking
  number embedded). Two safety guards keep the heuristic from misfiring:
  - **Staleness filter** — only candidates whose UID is NOT in the current feed are
    considered (those have genuinely disappeared from the platform's authoritative state).
  - **Uniqueness gate** — exactly one stale candidate. ≥ 2 stale matches → ambiguity →
    fall through to INSERT + the standard cancellation alert flow.
  Net effect: when the new event lands, the existing reservation row is preserved,
  `sourceIcalEventUid` is rewired to the new UID, and the existing date-drift detection
  (PR #104) does the rest — silent full update if the reservation is unlocked, orange
  Dashboard "Modifications de dates iCal" card if it's locked. No new tables, no new
  endpoints, no new UI; ~15 lines of engine code + 4 dedicated tests.
- **Planning: a Tuesday with ONLY a laundry card now renders** (rule 13.ter, 2026-06-03). The
  day-set merger in `PlanningPage` previously only collected dates from arrivals, departures,
  and resource bookings. A laundry day that fell on a date with none of those (typical after
  activating property defaults on a quiet week) silently disappeared. The merger now also
  consumes `laundryByDate` keys, filtered to those that pass the `LaundryDayCard` silence
  check (`sum(dropOff) + sum(pickUp) > 0`).
- **`issue-letsencrypt-cert-http01.sh` — `openssl verify` post-install was missing
  `-untrusted` and triggered a false-negative on the new LE intermediates.** When a
  fullchain file is passed to `openssl verify -CAfile <bundle> <fullchain>`, openssl
  validates ONLY the leaf and looks for its issuer in the trust bundle. Since the
  leaf's issuer is an intermediate (Let's Encrypt's `YE1` introduced in late 2025),
  not a root, verify failed with `error 20: unable to get local issuer certificate`
  even when the cert was perfectly valid. The script then triggered the (correct)
  auto-recovery wipe → re-issue → install → re-verify — same wrong verify command,
  same false negative — and exit'd 1 telling the operator the cert was broken.
  Adrien's 2026-06-01 cert (chain: leaf → YE1 → ISRG Root YE → ISRG Root X2 →
  ISRG Root X1, the last of which is in every browser trust store since 2017) was
  100 % valid and Node was already serving it correctly with a green padlock in
  browsers — the script was the bug. Fix: pass the same fullchain file via
  `-untrusted` too, so openssl walks the chain (leaf → intermediates → root) before
  consulting the trust store. Verify now matches what browsers actually do.
- **`issue-letsencrypt-cert-http01.sh` (7 bugs + 1 self-recovery layer) +
  `.github/workflows/deploy.yml` (CI Node alignment + native rebuild) — everything caught
  during the 2026-05-31/06-01 prod bringup that previously needed manual workarounds on
  every run.**
  - *acme.sh installer flag dropped upstream* (`Unknown parameter: ----install-online`): the
    legacy `sh -s -- --install-online --email <addr> --home <path>` form was rejected by the
    current `get.acme.sh`. Switched to the documented key=value form
    `sh -s email=<addr>`; acme.sh now installs into `/root/.acme.sh` automatically. A
    re-anchor step picks up the actual install path so a non-standard `ACME_HOME` doesn't
    bite, and the script bails with a clear error if the binary still isn't where expected.
  - *acme.sh refusal under sudo* (`It seems that you are using sudo`): when invoked via
    `sudo ./script.sh`, `SUDO_USER` is set + `HOME` is preserved, which acme.sh treats as a
    misuse pattern and refuses to issue. The script now wipes `SUDO_USER/SUDO_UID/SUDO_GID/
    SUDO_COMMAND` and pins `HOME=/root` immediately before the `--issue` call — the
    pre-flight `id -u` check already guarantees we're effectively root.
  - *Cert installed where Node doesn't read it* (the silent killer): `CERTS_DIR` defaulted
    to `$HOME/guestflow/certs`. Under sudo that's `/root/guestflow/certs/`, while PM2 runs
    Node as the calling user (e.g. `pi`) and reads `/home/pi/guestflow/certs/server.{crt,key}`.
    Result: the cert was issued and installed perfectly, but Node kept serving the old
    self-signed one because the two paths never intersected. The script now derives
    `CERTS_DIR` from `$SUDO_USER`'s home (or honours an explicit `CERTS_DIR=...` env
    override), and the `chown` step targets `$SUDO_USER:$SUDO_USER` instead of the
    previously-hardcoded `adrien` — works on Adrien's Pi where the deploy user is `pi`. As
    a side-effect, the daily renewal cron now writes to the same path because acme.sh
    persists `--install-cert` targets in its per-domain conf.
  - *`--reloadcmd` ran as root, didn't reach the `pi`-owned PM2 daemon* (caught right after
    the first prod-cert install: cert file on disk was the real Let's Encrypt one, but
    `openssl s_client -connect localhost:4000` kept showing the previous staging cert). The
    reloadcmd was `pm2 restart guestflow --update-env >/dev/null 2>&1 || true` — invoked
    from acme.sh's root context, root's PM2 doesn't know the `guestflow` process and the
    call silently no-op'd; the `|| true` then masked the failure. The script now wraps the
    reload in `sudo -u $CERT_OWNER` when CERT_OWNER is non-root, and removes the noise
    suppression so any failure surfaces in acme.sh's output (and in cron emails at renewal
    time). acme.sh persists `--reloadcmd` per-domain, so re-running `--install-cert` (which
    this script does on every invocation) updates the value for all future renewals.
  - *Staging cert silently re-installed when re-running against prod* (the trap that left
    Adrien's Node serving `O=Let's Encrypt, CN=YE2` — a staging intermediate — even after
    a prod re-issue with `--force`): acme.sh keeps per-domain state in
    `<acme_home>/<domain>_ecc/` regardless of CA endpoint. When you iterate with
    `--staging` then switch to prod, the stale staging leaf sometimes survives
    `--install-cert` and Node ends up serving it. Browsers reject; `openssl verify` fails
    with `error 20 at 0 depth lookup: unable to get local issuer certificate`. The script
    now reads `Le_API` from the per-domain conf BEFORE the issue step; if it points at
    `acme-staging-v02` while the script is about to issue against `acme-v02` (or vice
    versa), the per-domain dir is wiped via `--remove -d <host> --ecc` + `rm -rf`. The
    acme.sh install and the account stay intact — only the per-domain cert tracking is
    reset. Idempotent: a same-endpoint re-run does nothing.
  - *No post-install sanity check, so a bad install was silent*: after `--install-cert`
    the script now prints `subject / issuer / dates` of the installed cert and runs
    `openssl verify -CAfile <system bundle>` against the leaf. System CA bundle is
    auto-detected across the three common paths (Debian, RHEL, Alpine). For a staging
    cert (intermediates not in any OS trust store), verification failure is tolerated.
  - *Auto-recovery when verification of a prod cert fails*: in Adrien's case the staging
    cert was installed even after a clean prod re-issue (acme.sh's `--install-cert`
    appears to occasionally copy the prior leaf instead of the freshly-downloaded one;
    exact mechanism unclear, possibly state cache or partial write). The script now
    treats verification failure on a prod request as a recoverable error: it wipes the
    per-domain state (`acme.sh --remove -d <host> --ecc` + `rm -rf <domain_dir>`),
    re-runs `--issue` from a clean conf, re-runs `--install-cert`, and re-verifies.
    Exactly one retry. If the second verify still fails the script `exit 1`s with a
    manual inspection cheatsheet (`openssl x509 -text`, `cat <domain>.conf`). No human
    in the loop in the common-but-broken case.
  - *Staging-vs-prod URL substring trap in the transition detection*: the previous
    pattern check used `grep -q "acme-v02"` which silently matches `acme-staging-v02`
    too (substring) — the detection misfired by treating staging as "compatible with the
    prod request". Replaced with a `grep -q "staging"` boolean compared against the
    `$STAGING` flag. Now the detection fires exactly when the previous CA endpoint and
    the current request differ.
- **`.github/workflows/deploy.yml` — CI Node version aligned with the Pi's runtime + force
  rebuild of native modules after install.** Every release deploy was leaving the
  `better-sqlite3` native compiled for the wrong Node ABI, then PM2 silently crashed on
  next restart (`ERR_DLOPEN_FAILED`, `NODE_MODULE_VERSION 127 ... 137`). Two compounding
  causes:
  - `actions/setup-node@v4` was pinned to `node-version: '22'`, but the Pi's system Node
    (which the PM2 daemon runs under) had been bumped by apt unattended-upgrades to v24.
    The deploy built `better-sqlite3` against the v22 ABI; PM2 spawned Node v24 → load
    refused. Pin bumped to `'24'` to match the current system. Comment added explaining
    that bumping the Pi's Node requires bumping this pin in the same PR.
  - Even with the right pin, `npm ci` happily downloads `better-sqlite3`'s prebuilt
    binaries from GitHub releases (matching the pinned major), which historically have
    drifted from the running Node's exact ABI. Added an explicit `npm rebuild
    --build-from-source better-sqlite3` step right after `npm ci` and a `require()` smoke
    test — a broken rebuild fails the deploy loudly here, rather than later via the PM2
    errored / crash-loop state. Plus a `Sanity-check Node + npm versions` step at the top
    that prints `node -v`, `npm -v`, `NODE_MODULE_VERSION` and warns if the existing PM2
    daemon's Node major differs from the runner's — surfaces drift in the deploy log.
  Manual recovery on a Pi that hit the bad state: `cd ~/guestflow/current/server && npm
  rebuild --build-from-source better-sqlite3 && pm2 restart guestflow --update-env`.
  README §HTTPS — *Real Let's Encrypt cert via Freebox port-forward* — gains the operator
  walkthrough split into staging-first + `--force` for prod, plus a *Troubleshooting* block
  covering the four pitfalls actually hit on 2026-05-31: the `.com` vs `.fr` DDNS suffix
  (Free's Freebox DDNS lives under `.fr` — Squarespace CNAMEs pointing at
  `<your-freebox-dyndns>.freeboxos.com` return NXDOMAIN), the cached-NXDOMAIN behavior on
  carrier resolvers (browser sees `DNS_PROBE_FINISHED_BAD_CONFIG` while `dig @8.8.8.8`
  resolves fine), the sudo-HOME / CERTS_DIR mismatch (and the `openssl s_client` one-liner
  to verify which cert Node is **actually** serving on `localhost:4000`), and the
  unrelated-but-co-occurring `NODE_MODULE_VERSION 127 ... 137` PM2 crash after a Pi-side
  Node bump (fix: `cd ~/guestflow/current/server && npm rebuild better-sqlite3 && pm2
  restart guestflow --update-env`).
- **Production deploy over plain HTTP hit "Une erreur TLS a provoqué l'échec de la connexion
  sécurisée".** When the Helmet config was introduced (V02.00.00), HSTS + CSP's
  `upgrade-insecure-requests` + the `Secure` flag on the session cookie were all gated on
  `NODE_ENV === 'production'`. That conflates "this is a production build" with "TLS is available
  at the network edge" — fine when the prod stack runs behind an HTTPS reverse proxy, fatal on a
  Raspberry Pi serving plain HTTP (Safari upgraded every asset URL to `https://`, TLS handshake
  failed, the SPA never loaded). Worse, the symptom is sticky: once HSTS was emitted by the prior
  deploy, the browser keeps refusing HTTP for the host up to the `max-age` (Helmet's default = 1
  year) until cleared by hand. Fix:
  - New env var `HTTPS_ENABLED` is the explicit switch for the network-edge TLS policy. `true` →
    HSTS on + CSP `upgrade-insecure-requests` on + session cookie `Secure`. Anything else (incl.
    `NODE_ENV=production` alone) → all three off.
  - Helmet + cookie options extracted to `server/src/utils/securityConfig.js` (pure builders, no
    side effects) so the rules are testable and version-controlled in one place.
  - Helmet's `useDefaults: true` is replaced with `useDefaults: false` — Helmet's default CSP
    directives include `upgrade-insecure-requests`, exactly what we are trying NOT to emit when
    HTTPS isn't available. Listing the directives ourselves makes it impossible for a future
    Helmet release to silently turn the upgrade back on.
  - GitHub Actions deploy workflow now sets `HTTPS_ENABLED=true` (with `TLS_CERT_PATH` /
    `TLS_KEY_PATH` pointing at the persistent `~/guestflow/certs/` directory provisioned in the
    new "Added" entry above) so the Pi serves HTTPS directly. If you ever need to disable TLS
    (private LAN tunnel, etc.) it's a one-line unset in the deploy workflow.
  - README §HTTPS gets the full rule table + per-browser HSTS-clearing instructions (Safari macOS
    + iOS, Chrome `chrome://net-internals/#hsts`, Firefox).
  - Regression test `server/src/tests/security-config.unit.test.js` (11 cases) pins the entire
    rule table; the explicit "NODE_ENV=production alone does NOT re-enable HTTPS enforcement"
    case will turn red if anyone reverts to the conflated logic.
- **"Nouveau devis" button was invisible on the Devis page.** `DevisPage` was passing an
  `actions={<Button>}` prop to the legacy `PageHeader` component, which expects
  `actionLabel` / `actionIcon` / `onAction` instead — the button (and the page subtitle) were
  silently dropped. Migrated `DevisPage` to the standard `<PageActionBar>` per CLAUDE.md §7;
  the create button now lives in `actionsBefore` as a custom node so it keeps its full label
  ("Nouveau devis") rather than collapsing to an icon-only IconButton. Click navigates to
  `/reservations/new?mode=devis` (the existing devis editor). New regression test
  `DevisPage.test.js` (3 cases: button visible, navigation target, button reachable while the
  list is still loading).
- **Per-platform tourist tax (owner-collect) leaked into the accountant journal:** with the new
  "tax in complement" schedule, the accounting export still pro-rated deposit + balance against
  `totalStayTtc` and pro-rated the complement (= pure tax) as if it were stay revenue. Result on
  owner-collect non-direct entries: deposit + balance under-counted HT/VAT (the difference dumped
  into the residue / last VAT line), and the complement emitted bogus accommodation HT/VAT lines
  for an amount that is *not* revenue (it's tax owed to the commune). Fix in
  `accountingModel.buildEntry`: when the engine flags `touristTaxCollectedOnArrival = true`,
  pro-rate deposit + balance against `finalPrice` (no tax inside those amounts), and carve the
  tax portion out of the complement entry — dropping the entry entirely if it boils down to pure
  tax (the tourist tax is reported via Suivi taxe de séjour, never via the accountant journal).
  Direct + platform-collect cases unchanged. Regression tests:
  `accounting-model-tourist-tax.unit.test.js` (7 cases). Specs
  `per-platform-tourist-tax-collection.md` + `accountant-accounting-export.md` updated.
- **Per-platform tourist tax (owner-collect) was invisible on the reservation panel and the wrong
  amount was scheduled in the balance:** two distinct bugs in the same flow. (1) `PricingSummary`
  derived "tax offered by platform" from the legacy hardcoded `platform !== 'direct'` instead of
  reading `quote.touristTaxOfferedByPlatform`, so flipping `collectsTouristTax` to 0 on a non-direct
  source had no visible effect — the line kept the strike-through and the "Offert" chip. Compounded
  by `totalSejour = isIcalSource ? raw - tax : raw`, which silently stripped the tax from the total
  for any iCal-imported reservation regardless of the resolved flag. (2) The pricing engine baked
  the owner-collected tax into the balance even though Adrien actually collects it on check-in. Fix:
  - `PricingSummary` now reads `quote.touristTaxOfferedByPlatform` (with a benign legacy fallback
    while the first quote is in flight) and trusts `quote.totalStayPrice` as authoritative.
  - The engine now flags `touristTaxCollectedOnArrival = true` when the platform is non-direct AND
    `collectsTouristTax = 0`, derives `acompte` + `solde` from `finalPrice` (stay excl. tax), and
    routes the tax into `complementAmount` from save 1 (not gated on deposit/balance being paid).
    `totalStayPrice` still equals `finalPrice + tax`. Direct + platform-collect cases are unchanged.
  - `PricingSummary` renders an "À collecter à l'arrivée (incluse dans le complément)" caption
    when the new flag is set.
  Tests: `pricing-tourist-tax-on-arrival-schedule` (5 cases — non-direct owner-collect, direct
  unchanged, platform-collect unchanged, depositPaid mid-state recomputes balance against
  `finalPrice`, complementPaid frozen). Engine-consumer suites (pricing / devis / accounting /
  reservations) green at 98 / 98. Spec `per-platform-tourist-tax-collection.md` updated (functional
  rules 5 + 7, architecture, test plan, UI/UX). No retroactive recompute on past reservations.
- **Per-platform tourist tax toggle didn't update the property's iCal sources table:** the SELECT in
  `propertiesModel.getByIdWithDetails` (powering `GET /api/properties/:id`) was missing
  `collectsTouristTax`, so the nested `icalSources` array always returned the field as `undefined`.
  The "Taxe collectée" chip on `/properties/:id` then fell back to "Plateforme" regardless of the
  saved value, even though the dedicated `GET /api/properties/:id/ical-sources` endpoint (and the
  pricing engine + Suivi page) had the right value. SELECT now includes `collectsTouristTax`;
  regression test added (`properties-model`). Spec `per-platform-tourist-tax-collection.md` updated.
- **Public iCal export leaked devis (introduced by the devis↔reservation fusion):** the `.ics` feed
  selected all `reservations` rows for a property without a `kind` filter, so after the fusion a devis was
  exported as a booked event — external platforms would treat a tentative quote as unavailable and block
  real bookings. The export now advertises only `kind='reservation'`. Regression-tested (`ical-model`).
- **Selecting a non-hourly resource broke the quote (price + summary):** the pricing engine's
  resource-line builder referenced an undefined `priceType` (instead of `resource.priceType`) when a
  resource was **not** `per_hour`/complex/free-minutes, throwing `ReferenceError` and failing the whole
  quote. `per_stay` / `per_person` / `per_night` / `per_person_per_night` resources now price correctly
  (e.g. a 20€ per-person-per-night resource over 2 guests × 3 nights = 120€). Regression test added
  (`pricing-resource-types`).
- **Non-hourly resources couldn't be offered:** the "Offrir" button in the pricing summary was gated
  behind `isPerHour`, so only complex/hourly resources could be comped. It now shows for **every**
  selected resource (like options) — the model/engine/persistence already supported it.
- **iCal sync created an orphan client on a renamed-guest update:** the iCal client was resolved for
  every event, but the update path never relinks `clientId`, so a changed guest name produced an unused
  client row. The client is now resolved only in the insert branches (guarded by a new sync test).
- **Client creation was broken (POST /api/clients hung):** the `clientsController` attached its
  `create(model)` factory as `.create`, overwriting the `create` request handler — so the route called the
  factory and never responded. The factory is now `.buildController` on the Bloc-1 controllers
  (clients/resources/resource-bookings), and POST/PUT handlers work again. Covered by the controller tests.
- **Devis PDF footer wrapped SIRET/TVA onto two lines:** the per-page footer's center column was too narrow,
  so `SIRET : … • N° TVA : …` could wrap. The column is now widened and set to a single line
  (`lineBreak: false`), keeping SIRET and TVA on one line.
- **Devis update history never recorded changes:** the audit "before" snapshot was captured *after* the
  row was already updated, so update diffs were always empty. The devis MVC refactor captures the baseline
  before persisting, so editing a devis now records a real history entry.
- **False "Modifications non enregistrées" prompt on a freshly loaded reservation/devis:** the on-mount
  server pricing recalc reshaped the loaded form after the unsaved-changes baseline was captured, so a
  just-opened (or just-converted) record was wrongly flagged dirty and prompted on "Annuler"/navigation.
  The baseline is now captured **after** the first quote applies for existing records (new/prefilled
  records still baseline immediately); genuine edits still flag dirty. Spec `devis-accept-to-reservation.md`.
- **Devis PDF ignored the manual accommodation price:** when a manual price (`customPrice`) overrode the
  accommodation, the PDF still printed the engine-computed price on the accommodation line, so the HT and
  TTC subtotals were wrong (only the grand total TTC, which uses `finalPrice`, was right). The PDF now
  renders a single accommodation row at the manual amount with the original engine price struck through
  (in either direction, like an offered line), so the rows sum to `finalPrice` and the HT/TTC subtotals
  reconcile with the total.
- **Devis PDF download returned 401 ("Impossible de générer le PDF"):** the PDF was fetched with a raw
  `fetch` that didn't send credentials. With `REACT_APP_API_URL` absolute (cross-origin in dev), the
  default fetch omits the session cookie → `401`. Added `api.getDevisPdfBlob(id)` (fetch with
  `credentials: 'include'`) used by both the Devis list page and the reservation devis-mode download.
- **Dev TLS error in Safari (page would not load over HTTP):** Helmet's default CSP includes
  `upgrade-insecure-requests` and HSTS pins the host to HTTPS, so a plain-HTTP dev session upgraded
  `http://localhost/main.<hash>.js` to `https://localhost` → "Une erreur TLS a provoqué l'échec de la
  connexion sécurisée". CSP and HSTS are now enforced in **production only** (`NODE_ENV === 'production'`,
  behind the HTTPS reverse proxy); they are disabled in development. Spec: `security-hardening.md`.
- **Missing favicon (404) + default icon:** added a default GuestFlow favicon (`favicon.svg` + `favicon.ico`
  for Safari/legacy) referenced from `index.html`, so the app shows a brand icon and stops requesting a
  missing `/favicon.ico` even when no company logo is configured. When a company logo *is* set, it still
  overrides the favicon (the default icon links are replaced in `App.js`).
- **Offered options/resources price bug (Bloc 2):** an option/resource that was "offert" (billed 0) on a
  saved reservation, then made paid again, no longer stays at 0 — the real price is always recomputed and
  restored. The fragile `totalPrice = 0 → offered` inference (in `pricing.js`, plus the SQL fallbacks in
  `reservations.js` and `devis.js`) was replaced by a single lossless rule: `offered` only zeroes the
  billed total while the real price is preserved as `originalTotalPrice`. Covered by a round-trip unit test.
- Private key is no longer returned in clear text by `GET /api/settings`.
- The Settings form no longer wipes the private key when saved without re-entering it (handled by `MaskedTextField` + 3-way payload semantics).
- The Google Calendar section now exposes a "Tester la synchronisation" button — no need to go to Réservations to verify credentials.
- Comptabilité : les encaissements affichent désormais l'argent réellement payé — le CA de
  chaque échéance = le montant stocké (acompte/solde/complément), le net perçu = CA − commission
  de l'échéance, et les lignes Location gîte / Options / TVA sont ventilées depuis les montants
  stockés de la réservation (plus jamais depuis un devis recalculé qui dérive avec les tarifs).
  Le pourcentage effectif de l'échéance (= % d'acompte du logement quand l'acompte est
  automatique) pilote la ventilation ; la taxe de séjour reste à 100 % sur le solde.
  (specs/accounting/accounting-encaissement-effective-percent.md)
- Comptabilité (plateformes) : correction d'un calcul faux du **revenu brut / net perçu** pour les réservations enregistrées **avant** le passage « solde = net » (ou non ré-enregistrées depuis). Le « regonflage » du montant se basait sur `total − commission` au lieu de la **somme réellement stockée**, ce qui doublait le brut (ex. CA 122,14 € / net 105,66 € au lieu de 102,50 € / 86,02 €). Désormais la compta affiche le bon revenu brut (= total du séjour) et le bon net perçu (= total − commission), quel que soit l'état du solde stocké.
- Rappel d'arrivée : la mention « le ménage de fin de séjour reste à votre charge » n'apparaît plus à tort lorsque l'option ménage est bien réservée — l'option est maintenant reconnue par son **nom** (et non plus seulement par un type interne que les options créées manuellement ne portent pas).
- **Petit déjeuner activable même quand le départ précède l'heure du petit déj.** Sur un séjour dont l'heure de départ est avant l'heure du petit déjeuner (ex. petit déj 09:00, départ 08:00), activer l'option la faisait réapparaître une fraction de seconde puis se désactiver (grille d'occurrences vide → le serveur ne facturait aucune ligne → l'option disparaissait au recalcul). Désormais le petit déjeuner du **matin de départ** est conservé et **recalé à 30 min avant l'heure de départ** programmée dans la réservation (08:00 → 07:30). Le matin d'arrivée reste exclu (avant le check-in). Pour les autres options à carte planning entièrement hors présence, un filet de sécurité pré-coche tous les jours du séjour pour qu'une activation manuelle ne disparaisse jamais.
- Petit déjeuner : le nombre de personnes annoncé est de nouveau celui d'**un matin**. Depuis le passage
  de l'option en carte planning (occurrences par jour), la quantité stockée compte les matins, et elle
  était encore multipliée par le nombre de voyageurs : un séjour 2 personnes / 2 nuits affichait
  « 4 personnes » dans le SAS d'arrivée, sur la carte planning et dans la notification push — avec des
  valeurs par défaut de viennoiseries et de pain gonflées en conséquence. Les montants facturés, eux,
  étaient corrects.
- Reservation fiche: the « Caisse interne » button on a complement now works — clicking it marks the complement as cash-settled and turns it **green** (like the « payé » button). It previously did nothing because the `PATCH /reservations/:id/payment` endpoint crashed (500) on a missing `resolveComplementPayment` import.
- **Calendrier par logement : plus de liseré de couleur autour des cases réservées.** Sur une case de réservation (arrivée, départ, ménage, nuit bloquée), le remplissage coloré débordait sous le fin contour translucide de la case et laissait apparaître un liseré coloré (rouge en fin de séjour, etc.) au lieu du tour gris. La couleur est désormais détourée à l'intérieur du contour (`background-clip: padding-box`) : le tour de la case reste un gris propre.
- **Calendrier cumulé : ouverture sur le mois en cours.** Sur mobile (et au chargement en général), le calendrier cumulé (tableau de bord + page Calendrier) s'ouvrait sur un mois aberrant — il sautait au dernier mois chargé. Cause : le défilement vers le mois ciblé utilisait `offsetTop`, mesuré depuis le haut de la page (les blocs de mois n'ont pas d'ancêtre positionné), valeur ensuite tronquée au défilement maximum. Le calcul est désormais relatif au conteneur (`getBoundingClientRect`), et le mois en cours est re-ciblé une fois les données chargées (les listes agenda mobiles ont une hauteur variable). Le calendrier s'ouvre maintenant pile sur le mois en cours.
- The security deposit (« caution ») shown in the arrival/departure SAS, on the reservation fiche, on the dashboard and in reminder emails is now read **live** from the property's configured « Caution par défaut » as long as it has not been collected. Changing a property's caution in Settings now updates every not-yet-received reservation at once. Once the caution is marked received, the collected amount is frozen on the reservation and no longer moves.
- **"Complément" toggle now has a visible label** (spec `force-item-to-complement.md`, 2026-06-11). On the reservation/devis Suppléments section, the per-line force-to-complement Switch had only a tooltip + aria-label, so it appeared as an unlabeled switch. It now shows a visible **"Compl."** caption on all four toggles (option, auto-option, custom option, resource).
- Reservation form: typing a French comma in a custom option's « Prix TTC » no longer wipes the
  line — the amount field now accepts comma decimals (and arithmetic, committed on Enter/blur),
  and in-progress custom lines survive live pricing recomputes instead of being erased.
- **Tableau de bord — le rouge ne signale plus que l'argent à encaisser au comptoir** (spec
  `dashboard-collection-alert.md`, 2026-08-05). La colonne « Paiements » passait en rouge dès qu'un
  acompte ou un solde restait ouvert : une réservation plateforme, qui n'est virée qu'après le
  séjour, était donc rouge tous les jours pour un fonctionnement parfaitement normal. Pire, le
  calcul ignorait les deux compléments alors que le prix final les inclut, donc « Manquant X € »
  persistait même après encaissement du complément — et le montant affiché était faux. Désormais le
  rouge se déclenche uniquement sur le complément d'arrivée non encaissé et non reporté (liste
  Arrivées) et sur le complément de fin de séjour encore ouvert (liste Départs) ; l'acompte et le
  solde en cours s'affichent en gris, avec un badge « Réglé par la plateforme » quand la plateforme
  verse après le séjour. Nouveau bloc serveur `operationalCollection` sur `GET /reservations/:id`,
  nouveau composant `CollectionStatusCell`, et règles de solde par échéance extraites dans
  `utils/reservationSettlement.js` (partagées avec le Suivi financier, dont les chiffres sont
  inchangés). +25 tests serveur, +3 tests client.
- Reservation page: the date pickers (échéances acompte/solde, « payé le » de chaque paiement, dates de caution, arrivée/départ) now **close as soon as a day is selected** — via a new shared `DateField` component that blurs the native input on change.
- **Devis** : « Nouveau devis » affiche enfin le catalogue d'options du logement (options, catégories,
  ressources, options par défaut, caution et horaires) au lieu d'une carte vide — la même impasse touchait
  aussi « Nouvelle réservation » et le « + » du tableau de bord.
- **Devis** : les options à créneaux (petit déjeuner, repas) et les ressources à l'heure (bain nordique)
  ne sont plus perdues à l'enregistrement. Sur le panier de référence, un devis facturait 380 € là où la
  même réservation facturait 458 € : les deux lignes étaient supprimées en silence avec leur prix.
- **Devis** : l'heure du petit déjeuner, le supplément voyageur offert, le routage « Compl. » et le tarif
  de vente sont enregistrés sur le devis, puis repris tels quels lors de la confirmation en réservation
  (cartes de planning et séances comprises).
- **Devis** : le pack de bienvenue s'applique désormais aussi à un nouveau devis en direct — sur la Lodge,
  jus de pomme et premier petit déjeuner arrivent offerts et cochés.
- **Devis** : un devis encore valide conserve les prix auxquels il a été émis, même après une hausse de
  tarif ; une fois périmé il est recalculé aux tarifs du jour et redaté. La fiche l'indique
  (« Valide jusqu'au … » / « Devis périmé — tarifs actualisés »).
- Fixed the devis→réservations fusion no longer writing a `guestflow.db.pre-devis-fusion-*.bak` backup on every server start. On a half-migrated database (devis already folded into reservations but the empty legacy `devis_*` tables never dropped), each boot used to back up then skip — flooding the server directory with `.bak` files. The boot now backs up only when the migration genuinely runs, and drops the empty leftover `devis_*` tables once to end the loop.
- **Devis PDF : une ressource offerte est enfin offerte.** Une ressource marquée « offerte » (le bain
  nordique) était enregistrée avec son prix au lieu de 0 € : le PDF l'imprimait sans la mention
  « Offert », en la facturant au client ou — sur un devis à prix manuel — en la déduisant de la ligne
  hébergement. Elle s'imprime désormais à 0 € avec son prix réel barré et le tarif hébergement reste
  entier. Les lignes déjà enregistrées sont corrigées au démarrage.
- **Devis PDF — taxe de séjour et TOTAL faux alors que la page devis était juste** (spec
  `devis-pdf-total-parity.md`, 2026-08-17). Le PDF dessinait ses lignes depuis le devis enregistré
  mais recalculait sa taxe de séjour et son TOTAL avec un devis moteur reconstruit à la volée, qui
  ne rejouait pas l'état vendu : options offertes refacturées (et déduction « comprise dans le
  tarif » perdue sur l'assiette de la taxe de séjour), verrou de prix ignoré, auto-options et
  routage Complément absents. Résultat sur le devis signalé : sous-totaux corrects (476,29 HT /
  523,92 TTC) mais taxe à 11,08 € au lieu de 9,60 € et un « TOTAL TTC 595,00 € » qui ne
  correspondait à aucune ligne du document. Le recalcul passe désormais par `devisModel.recomputeQuote`,
  la relecture unique de l'état vendu (mêmes entrées que la fiche), et le TOTAL imprimé est par
  construction la somme des lignes imprimées + la taxe imprimée. Correction rétroactive : le
  prochain export d'un devis déjà émis sort les bons montants, sans ré-enregistrement.
- Réservations : éditer une réservation qui chevauche déjà une autre (fréquent sur les imports iCal) ou qui dépasse déjà la capacité ne bloque plus l'enregistrement quand l'édition ne touche pas aux dates/logement (resp. au nombre de personnes/lits). On peut donc saisir le paiement plateforme ou corriger un champ sans tout perdre. Déplacer la réservation vers un vrai conflit reste refusé comme avant.
- **Finance — detail tables show exact amounts again** (post-review correction of the DS phase-1 formatter migration, 2026-07-14). The per-reservation reconciliation tables (projection, période, retards) and the actionable « En attente de paiement » / « Retard total » chips were mistakenly rounded to whole euros — rows no longer visually summed to their footer when amounts carried cents (routine with platform commissions). They now use the exact `formatCurrency` (`250,50 €`); only KPI tiles and chart labels keep the rounded overview style. +1 cents-reconciliation test.
- Suivi financier → Suivi opérationnel (Paiements en attente) : le « reste à payer » reflète désormais le vrai montant dû — la somme des règlements **encore dus uniquement** (acompte + solde + complément + complément de fin de séjour), en excluant ceux déjà payés (y compris les compléments réglés en caisse interne) et l'acompte désactivé. Le tableau affiche les quatre règlements, chacun en vert s'il est réglé / rouge s'il reste dû, pour coller aux fiches de réservation (auparavant le « reste à payer » n'intégrait que l'acompte et le solde).
- Suivi financier — la carte « En attente de règlement » couvre désormais TOUS les séjours terminés
  non réglés, quelle que soit la période sélectionnée (un impayé du mois précédent ne disparaît plus
  de la carte), et compte le restant dû réel (net de commission) au lieu du total de séjour entier —
  plus de double comptage avec « Encaissé », et la carte égale le chip « Paiements en attente » du
  suivi opérationnel à l'euro près. Légende « séjours terminés » ; le détail cliquable suit les mêmes
  règles. (specs/accounting/finance-pending-global-remaining.md)
- Dépendances : les **trois paquets sont désormais à `0 vulnérabilité`** et sans majeure en retard.
  Les deux derniers avis ouverts sont levés — `esbuild` 0.27.7 → **0.28.1** (aucune montée de Vite
  n'était nécessaire : la 0.28 était déjà dans la plage `^0.27.0 || ^0.28.0` déclarée par Vite 8, npm
  avait simplement conservé la version présente), et **`react-router-dom` 7 → `react-router` 8.3.0**,
  ce qui clôt l'avis CSRF en mode RSC. En v8 le paquet `-dom` n'est plus publié, tout étant fusionné
  dans `react-router` : les imports de 61 fichiers ont été réécrits, sans autre changement — les 11
  symboles utilisés (`useNavigate`, `useLocation`, `useSearchParams`, `useParams`, `Routes`, `Route`,
  `Link`, `Navigate`, `BrowserRouter`, `MemoryRouter`) portent les mêmes noms. Complété par
  `googleapis` 174.0.1 et `concurrently` 10. 2364 tests serveur, 788 client et 45 E2E verts,
  inchangés ; navigation vérifiée dans le navigateur (URL profonde avec paramètres, lien, paramètres
  de recherche, retour arrière).
- Réservations plateforme : le **« Montant total payé par le client »** (brut) et la **commission** n'étaient pris en compte que dans l'aperçu de la fiche, **pas à l'enregistrement** — du coup le montant stocké (et donc la **comptabilité**) ignorait le brut (ex. Yann P. : 983 € enregistré au lieu de 994 €, net 892 € au lieu de 903 €). Désormais ces montants (ainsi que la plateforme à la création) sont transmis au moteur de prix aussi à la sauvegarde : le total du séjour et le net perçu enregistrés correspondent à la fiche. _(Note : les réservations enregistrées avant ce correctif doivent être ré-enregistrées — ouvrir + Enregistrer — pour mettre à jour leur montant stocké.)_
- A property's **default options** are now always applicable to that property, so the Gîte's offered bed-linen default finally shows on the reservation page (with its bed-configuration card) — for new and existing reservations alike. The included option stays hidden from the public booking form. Previously the bed-config card never appeared on any Gîte reservation.
- **« Gîtes de France » : pluriel canonique + fusion des doublons** (spec `platforms-and-ical-rework.md`, 2026-06-19). La plateforme intégrée par défaut était au singulier « Gîte de France » (`gitedefrance`) ; elle est désormais au pluriel **« GitesDeFrance »** (`gitesdefrance`), la forme singulière restant un simple alias de **couleur** (les anciennes données restent dorées) sans apparaître comme entrée séparée dans les listes. Une migration de données idempotente au démarrage (basée sur le slug, donc tolérante aux variantes singulier/pluriel/avec espaces ou accents) **fusionne automatiquement** les doublons existants en une seule plateforme « GitesDeFrance » : réservations, sources iCal (un seul flux conservé par logement — le flux avec URL gagne, ses réservations sont reliées au survivant) et registre des plateformes (couleur reportée). Aucune perte de réservation.
- Google Calendar : quand l'API Calendar n'est pas activée dans le projet Google Cloud, le message d'erreur nomme désormais la vraie cause (projet + où l'activer) au lieu du générique « pas la permission d'écrire dans cet agenda ».
- The « Agenda cible » label of the Google Calendar picker no longer overlaps the « Choisir un agenda… » placeholder before the first open (label now permanently shrunk).
- The « Connecter mon compte Google » flow now always shows Google's account picker (`prompt=select_account`) — on a multi-account browser it used to silently take the active account, which an Internal app then rejects.
- Réservations plateforme : modifier une réservation ne déclenche plus l'erreur « GROSS_BELOW_NET » lorsque le solde recalculé dépasse un « prix payé client » saisi auparavant et non modifié dans cette édition. La sauvegarde est autorisée si le prix payé n'a pas changé ; une valeur trop basse saisie volontairement reste refusée.
- **"Prix payé par le client" is validated against the balance, not the full stay** (spec `gross-validated-against-balance.md`, 2026-06-08). On platform reservations the gross the guest paid is now required to be ≥ the **solde** (what the platform covers — the extras are collected on arrival in the complément), instead of ≥ the total stay price. A gross covering the accommodation but not the on-arrival complément is no longer wrongly rejected. Server + client thresholds + helper text updated; the platform commission display is unchanged. +3 server tests.
- **Une ressource horaire n'est plus effacée du devis** (spec `hourly-resource-quantity-and-sas-scheduling.md`, 2026-08-17). Activer le « Bain nordique » sur un devis affichait la carte mais n'ajoutait **aucune ligne au résumé ni au total** : le moteur abandonnait la ligne tant qu'aucune séance n'était planifiée. La ressource se vend désormais **à l'heure** (`quantity` = heures vendues, `billedUnits` = heures facturées), le champ « Heures » est de retour sur la fiche et le résumé marque la ligne « à planifier ». Trois défauts corrigés au passage : `GET /api/properties/:id` ne renvoyait pas `resources` — le bloc Ressources était **totalement absent** d'un nouveau devis ; `recomputeDevisQuote` perdait les séances ; `countConflicts` ignorait les séances des réservations, si bien qu'une réservation externe pouvait être créée **par-dessus** un créneau client. Au passage, le planning ressources ne fusionne plus les deux listes en React : le serveur renvoie l'occupation unifiée (`kind: 'booking' | 'session'`), une seule définition de « occupé », partagée avec le contrôle à l'écriture. +63 tests serveur, +12 tests client.
- iCal sync no longer raises a cancellation-to-validate alert when a **past** reservation (checkout before today) drops out of a platform's feed — platforms routinely prune bygone bookings, so its disappearance is not a cancellation. The stale mapping is dropped silently and the past stay is kept. Present/future reservations falling out of the feed still raise an alert (a same-day checkout, `endDate === today`, still counts as a real cancellation).
- **Plateformes iCal dans les menus déroulants** (spec `ical-platforms-in-dropdowns.md`, 2026-06-11). Une plateforme ajoutée dans les imports iCal d'un logement apparaît désormais dans les menus « Plateforme » (formulaire de réservation + formulaire iCal), via le nouvel endpoint `GET /api/platforms` (plateformes connues ∪ table `platforms`). +5 tests serveur.
- iCal sync no longer duplicates imported reservations after a transient bad feed response
  (2026-07-21 Gîtes de France incident): the matching cascade now re-claims reservations by their
  stored feed UID, a suddenly-empty feed is only trusted from the 2nd consecutive empty fetch
  (new `ical_sources.emptyFeedStreak` counter, first hit surfaces as a sync error), non-ICS 200
  bodies are rejected, and matched reservations missing `icalOriginalSummary` are backfilled.
- **iCal/Lodgify import — paid default options are priced immediately** (spec `import-price-default-options.md`, 2026-07-03). A « obligatoire par défaut mais payante » option (property default with `offered = 0`) now lands on a freshly-imported reservation at its real amount instead of 0 € — no more open-and-save just to materialise it. Free (`offered = 1`) defaults stay at 0 and the reservation totals stay unpriced until the operator saves. A later re-sync that changes a still-pristine reservation's stay reprices its options too (a `per_night` default follows the new nights); locked (operator-edited) reservations are never touched. +4 server tests.
- PWA push notifications now reach iOS devices: the VAPID contact subject is a routable address (`mailto:contact@domainesolio.com`, overridable via `VAPID_SUBJECT`) instead of the `.local` domain that Apple rejected with `403 BadJwtToken`, which had silently killed every iPhone notification.
- Blanchisserie : le décompte du linge se base désormais uniquement sur l'option « Linge de lit » /
  « Linge de toilette » **cochée sur la réservation**. Un défaut de propriété ne crée plus de contrat
  linge sur un séjour où l'option n'a pas été cochée — le linge de lit n'étant devenu obligatoire
  qu'en juin 2026 sur la Lodge, les séjours antérieurs ne doivent pas être comptés, et retirer le
  linge d'une réservation doit rester possible. Les options **internes** (« Tapis de bain »), qui ne
  sont jamais écrites sur la réservation, continuent d'être comptées via le défaut de propriété.
  Corrige une incohérence où une réservation était comptée par le défaut de propriété alors que le
  serveur remettait sa configuration de lits à zéro à chaque enregistrement : elle apportait 0 drap
  définitivement, sans le signaler (observé en prod sur 3 séjours Aventura lodge).
- Blanchisserie : la carte du planning signale désormais les séjours qui déclarent du linge de lit
  sans quantité saisie — « N séjour(s) sans quantité de linge saisie — chiffre incomplet » avec une
  puce cliquable par réservation. La carte s'affiche même quand la semaine totalise zéro des deux
  côtés, précisément le cas où l'alerte est utile.
- **Blanchisserie — projection de stock fausse (double comptage des arrivées du jour).** Le moteur de projection comptait les réservations arrivant **le jour même** deux fois (une fois dans l'état initial, une fois au check-in du jour) — gonflant la consommation, affichant un stock propre trop bas dans le planning et déclenchant de **fausses ruptures** sur le dashboard. Corrigé : l'état initial ne compte plus que les séjours arrivés **avant** aujourd'hui ; les arrivées du jour sont prises en compte par le check-in. Spec `linen-inventory-shortage-tracking.md` §3.2 + test de régression.
- Blanchisserie : la projection de stock chargeait les séjours terminés depuis 7 jours seulement, alors que le lot déposé au dernier voyage hebdo remonte jusqu'à 13 jours avant aujourd'hui — le linge des séjours terminés il y a 8 à 13 jours était compté propre pendant la semaine qui suit un voyage. La fenêtre passe à 35 jours (spec `laundry-extra-trip.md` §3.3 règle 14) : le « Disponible après ce dépôt » et l'alerte de rupture peuvent baisser de quelques pièces sur les jours qui suivent un voyage.
- Linen forecast: fixed a phantom « rupture de linge ». When today is a laundry day and a manual linen addition is entered for that same day, the day's drop-off used to overwrite the initial « at the laundry » batch's return record, stranding that linen forever and faking a shortage a week or more later. The same-day drop is now merged with the initial batch so it returns normally.
- Mini planning strip (reservation page): reservation colors no longer bleed under the day-cell border — on a day with a departure followed by another arrival, the departure color showed as a rim along the bottom/right edges and the arrival color along the top/left ones.
- Sécurité : `nanoid` 3.3.17 → 3.3.18 côté client (GHSA-2v37-7h3g-55p8, gravité *high*) — un
  générateur personnalisé appelé avec une taille nulle pouvait boucler indéfiniment. La dépendance
  est transitive et purement outillage de build (`vite` → `postcss` → `nanoid`, marquée `dev`) :
  elle n'est pas embarquée dans le bundle servi aux navigateurs. Correctif verrouillage seul, sans
  changement de `package.json` ; `npm audit` du client repasse à **0** vulnérabilité. L'avis n'avait
  jamais été remonté par Dependabot parce que les **alertes de sécurité sont désactivées** sur le
  dépôt — seules les montées de version hebdomadaires tournent.
- E-mails d'arrivée (J-7 / J-2) : lorsque la **caution est marquée « reçue »** dans la fiche, le rappel « pensez à prévoir un chèque de caution » ne s'affiche plus. Avant, une caution déjà reçue était quand même demandée par le mail J-7 (le signal `cautionNotBanked` se basait uniquement sur l'acompte).
- Emails : un rappel d'avant-arrivée (J-7, J-2…) n'est plus reproposé dans « Emails à envoyer » une fois que le client est arrivé (date de début passée). Avant, la fenêtre de rattrapage de 7 jours continuait de le proposer jusqu'à 5 jours après l'arrivée. Les éventuels mails post-séjour (J+1, etc.) restent proposés normalement.
- **Options fantômes sur la fiche** : une option **archivée** ou **interne** (compteur blanchisserie type « Tapis de bain ») n'est plus ajoutée automatiquement à une nouvelle réservation. Elle apparaissait sur le récapitulatif, était facturée 0, puis disparaissait silencieusement à l'enregistrement — d'où le « Ménage » en double et le tapis de bain visibles côté client.
- **Prestations offertes** : une option comprise dans le tarif affiche désormais son **vrai prix barré** (au lieu de 0,00 €) sur la fiche comme sur le devis, et reste exclue du total. Le client voit ce qui lui est offert et ce que ça vaut.
- **Premières unités offertes** : une option peut avoir ses N premières unités comprises dans le tarif (le pack accueil : 2 petits déjeuners). Le client peut commander tous ses petits déjeuners — seuls ceux au-delà des offerts sont facturés, et le Planning comme le SAS en préparent toujours la totalité. Réservations directes uniquement.
- **Gestion tarifaire** : le calendrier se navigue à l'année via deux flèches encadrant l'année, en grand ; les réglages « Année de départ », « Nombre d'années affichées » et « Retour au logement » sont supprimés. Le tableau des saisons n'affiche plus que les dates à venir, séparées par un discret trait d'année.
- **Carte Recette tarifaire** : toutes les particularités du modèle sont désormais énoncées en clair — saisons et cibles nettes, dégressivité, personne supplémentaire et sa dégressivité, durées mini/maxi, jours de changement, règle des jours fériés, fermetures, ce qui est compris dans le tarif et les unités offertes en direct.
- Paiement en ligne (site) : le client est désormais débité **exactement du montant du devis qu'il a vu** (finalPrice enregistré + taxe de séjour), et non d'un recalcul moteur qui pouvait dériver (ex. ajout automatique d'une option « Linge de lit ») et le surfacturer. Le moteur n'est re-sollicité que pour savoir si la taxe est perçue à l'arrivée. Détecté lors d'un test sandbox de bout en bout (803,60 € facturés au lieu des 789,60 € annoncés).
- Paiement en ligne (site) : le montant réglé inclut désormais la **taxe de séjour** (montant = hébergement + options + ressources + taxe), sauf si la taxe est configurée « perçue à l'arrivée ». Le montant est recalculé par le moteur depuis le devis enregistré (jamais fourni par le client), avec repli sur le total stocké en cas d'erreur.
- **Le bouton de relance demandait la mauvaise échéance.** Sur une ligne « Acompte en retard » dont le
  solde n'était simplement pas encore dû, « Relancer » envoyait une demande de **solde** — et donc un
  lien de paiement pour la totalité, des semaines avant la date prévue. Le type de relance suit
  désormais l'état affiché par la ligne.
- **Le lien de paiement demande ce que le devis affiche** (spec `payment-link-quote-parity.md`, 2026-08-20). Deux écarts d'argent corrigés. (1) Le montant d'un lien Qonto de devis était re-calculé par un assemblage maison qui perdait les moments d'une option à carte — un petit déjeuner ou un repas **disparaissait purement et simplement du montant** —, les heures réservées d'une ressource horaire, les lignes offertes (refacturées plein tarif) et le verrou de prix (devis re-tarifé au tarif du jour). Il passe désormais par `devisModel.recomputeQuote`, le même rejeu que l'écran du devis et le PDF (`devis-pdf-total-parity.md` §3.1). (2) L'écran du devis et son PDF affichaient un acompte calculé sur le total **taxe de séjour comprise**, alors que la ligne stockée, l'email au client, la page Qonto et la même réservation après conversion appliquent `tourist-tax-on-solde.md` : acompte sur l'hébergement seul, taxe entièrement sur le solde. L'affichage reprend maintenant la répartition du moteur. Aucun changement de schéma ; un devis enregistré avant le 23/06/2026 garde la répartition qui lui a été promise jusqu'à son prochain enregistrement.
- **La TVA s'affiche sur la page de paiement Qonto/Mollie** (spec `payment-links-vat.md`, 2026-07-03). Les liens de paiement étaient créés à `TVA 0 %` alors que le taux est paramétré et calculé par le moteur ; la page hébergée affichait « Total HT = Total TTC, TVA 0,00 € ». Les liens envoient désormais un panier d'items HT (séjour/acompte/solde au taux global, taxe de séjour exonérée à 0 %) : Qonto affiche la vraie TVA tout en débitant **exactement** le total GuestFlow au centime (arithmétique entière, résidu d'arrondi absorbé par la ligne à 0 %, garde de contrôle du montant qui échoue plutôt que de facturer faux). Couvre les 3 flux (acompte email, lien admin, paiement plein tarif public). Validé en sandbox : séjour 256,25 € + 9,80 € taxe → 266,05 € débités, TVA 23,30 € affichée.
- **Prix d'option par logement : affiché correctement** (spec `per-property-option-prices.md`, 2026-06-20). Sur la **fiche de réservation**, une option dont le prix dépend du logement affiche désormais le **prix du logement concerné** (le prix unitaire affiché correspond enfin au montant calculé par le moteur ; il retombait à tort sur le prix de base). Sur la **page Options**, la liste affiche les **prix par logement** sous le prix de base (« Logement : X € » par surcharge).
- CI : les workflows épinglent **Node 24.18.0** au lieu de la majeure flottante `24`. Le 2026-08-06,
  la sortie du patch 24.19.0 a rendu `master` rouge — 214 fichiers de tests serveur signalés en
  échec alors que toutes les assertions passaient : les processus crashaient **à la fermeture**, dans
  le code natif de better-sqlite3 (`RemoveEnvironmentCleanupHook … Assertion failed: (env) != nullptr`
  depuis `Statement::~Statement()`). Le même code était vert quelques heures plus tôt sur 24.18.0.
  Correctif d'attente : la vraie sortie est la montée de `better-sqlite3` (encore en `^11` alors que
  la 13.x est publiée) — voir `specs/better-sqlite3-upgrade.md`.
- **Planning-card options are no longer re-priced on an existing booking** (spec
  `devis-extras-parity-and-price-lock.md` §3 rule 13bis, 2026-08-16). A `showsPlanningCard` option
  (petit déjeuner, repas) is billed from its occurrences, so its line was rebuilt on every save and
  escaped the price lock that freezes every other option: raising a catalogue or per-property price
  re-priced reservations already sold and paid, and the difference resurfaced as an unexplained
  « complément de fin de séjour ». The engine now replays the unit price the line was sold at —
  « Utiliser les tarifs actuels » stays the only way to re-price. +7 server tests.
- **Planning: no more false ménage collisions across different days** — the turnover/cleaning conflict on the Planning compared only the time-of-day (HH:MM), so a 10:00 checkout on 8 July was wrongly flagged in red as colliding with a 10:00 arrival on 17 July (same time, 9 days apart). Arrival/departure conflicts (red "ménage" turnover and the blue "arrival during another logement's cleaning") are now computed on the **full date+time** via a new pure `cleaningTurnoverConflict` helper, so only genuine same-window overlaps are flagged. The sidebar **Planning** icon also changes from the broom (cleaning) to a calendar. +5 client tests.
- **Acompte plateforme — n'apparaissait pas sur la fiche.** Quand une plateforme était réglée « Acompte = Oui », la fiche réservation affichait quand même « Pas d'acompte (réservation plateforme — virement unique) » et masquait le bloc Acompte. Le bloc (montant, échéance, « marquer payé ») s'affiche désormais correctement pour une plateforme avec acompte ; le message « pas d'acompte » ne reste que pour les plateformes réglées « Non ».
- **Plus aucune relance de paiement vers un client de plateforme.** Le cron d'envoi automatique
  n'appliquait aucun filtre de canal sur ses ancres `depositDueDate` / `balanceDueDate`, contrairement à
  la passe quotidienne de demande de solde : le modèle « Relance solde » (automatique, actif) pouvait
  donc réclamer à un client Airbnb un solde déjà réglé à la plateforme. Les deux ancres de paiement sont
  désormais restreintes aux canaux propres (direct, Lodgify) ; les emails d'arrivée, eux, partent
  toujours quel que soit le canal.
- **Platform/iCal extras now correctly land in the Complément** (spec `force-extras-complement-on-platform.md` §10 hotfix 2026-06-08). Adding an option to a non-direct (platform/iCal) reservation routed its price into the deposit/balance split while the DB row was flagged `inComplement=1` — an inconsistency where `complementAmount` stayed 0. The pricing engine now forces every extra (options, custom options, resources, auto-options) into the Complément bucket on non-direct platforms (authoritatively, no longer relying on the client to pass the flag), so `complementAmount` reflects them and the deposit/balance excludes them. The planning **arrival tile** now shows a "Complément à percevoir : X€" chip (with "(perçu)" once collected). +2 engine tests, +3 client tests.
- Grille « Prix plateformes » : la ligne Direct utilise le même séparateur que les autres lignes (le trait sous Direct était deux fois plus épais).
- **Paiement plateforme : plus d'écart égal à la taxe de séjour.** Pour les plateformes qui ne collectent pas la taxe de séjour (on la demande au client au check-in → elle est dans le complément), le « net perçu » du bloc « Paiement plateforme » incluait à tort la taxe : il était calculé sur le total séjour (taxe comprise) au lieu du montant pré-arrivée réellement versé par la plateforme. Résultat : un écart systématique égal à la taxe de séjour lors du rapprochement avec le virement reçu. Le net perçu est désormais `pré-arrivée − commission` (la taxe perçue à l'arrivée et les extras réglés sur place, qui vivent dans le complément, sont exclus). Pour les plateformes qui collectent la taxe, la valeur est inchangée.
- Paiement plateforme : pour une réservation dont la taxe de séjour est collectée par la plateforme puis reversée (« platform_reversed »), la taxe est désormais comptée comme une ligne du brut au lieu d'être ajoutée deux fois. Le « Net perçu », le total de séjour et le solde ne sont plus surévalués de la taxe, et la réconciliation avec le virement n'affiche plus un écart permanent égal à la taxe de séjour.
- **Taxe de séjour par plateforme — le changement de mode ne s'appliquait pas.** Quand la table des plateformes contenait un doublon de casse (ex. « Lodgify » et « lodgify »), changer le mode de gestion de la taxe de séjour mettait à jour une ligne mais en affichait une autre → la modification semblait ignorée. Un dédoublonnage par nom canonique tourne désormais à chaque démarrage (fusionne les doublons en conservant les réglages personnalisés, recolle les sources iCal + réservations sur le nom canonique).
- Relecture de la PR : la grille « Prix plateformes » remontait les paliers **affichés** de la
  personne supplémentaire comme s'ils étaient nets (16 € puis 9 € sur la ligne Direct au lieu de
  15 € puis 8 €) — les cibles nettes de la recette sont désormais stockées avec chaque palier et la
  grille se calcule à partir d'elles. Les cibles nettes ne quittent jamais le serveur.
- Le devis / la facture PDF affiche le **Surcoût voyageurs en ligne** (avec la règle des paliers, et
  barré quand il est offert) : le montant vivait jusqu'ici dans le total seul, et un devis avec des
  personnes supplémentaires imprimait un sous-total qui ne correspondait pas à ses propres lignes.
- Les années d'événement sans dates (Ardéchoise 2028…) remontent maintenant sur le **Dashboard**,
  dans la carte « Calendrier saisonnier », en plus de la fiche du logement.
- **Public API: per-property options now include global ("Tous les logements") options** (spec `public-api.md`). `GET /public/v1/properties/:id/options` used a plain `INNER JOIN property_options`, which silently dropped every **global** option (an option linked to no property at all) — so options set to "all properties" in GuestFlow (e.g. breakfast, bathroom linen, the animations) never appeared on the WordPress booking form, even though the pricing engine applies them. `optionsModel.listForProperty` now returns options **linked to the property OR global**, matching the engine's `getApplicableOptions` rule. This also fixes `POST /public/v1/quote` / `booking-requests`, which would have rejected a selected global option as "not applicable". +4 server tests. (Options carry a single base price; GuestFlow has no per-property option price — only the per-property `offered`/free default varies, and the quote engine already handles it.)
- **No duplicate confirmation email on a public online payment** (spec `public-online-payment.md`, 2026-07-02). When the Qonto webhook, the on-demand status poll and the cron poll observed the same paid link at once, the guest could receive the confirmation email (and the admin the conflict alert) twice. `processPaidLink` now runs the effect + email only for the caller that atomically flips the link to `paid`, so confirmation is sent exactly once.
- **Site web : le « Total » affiché correspond au montant réellement débité** (spec `public-online-payment.md`, E2E prod 2026-07-02). Le récapitulatif du bloc de réservation et la page de confirmation affichaient le total **hors taxe de séjour** (`finalPrice`) alors que le paiement en ligne encaisse le total taxe incluse — ex. « Total 210,25 € » affiché pour 220,05 € débités. Les deux affichent désormais `totalStayPrice` ; le récap `/status` renvoie ce champ.
- **Les options « à planifier » (Petit déjeuner, Repas des trappeurs…) sont enfin prises en compte sur le site** (spec `public-planning-options.md`, 2026-07-03). Ces options à créneau (carte planning) étaient **silencieusement ignorées** en réservation publique (sélectionnées mais ni facturées ni enregistrées, car le moteur exigeait des créneaux que le site ne peut pas fixer). Désormais le moteur les facture par **quantité** (quantité × (par personne ? nb personnes : 1) × prix unitaire) et laisse la ligne **non planifiée** ; la notification admin « nouveau devis site » liste les options « à planifier avec le client » pour que l'hôte convienne de l'horaire. Le site affiche le libellé de base de prix, une description dépliable (ⓘ, survol + tap mobile) et la mention « À planifier avec l'hôte ». Les devis admin (créneaux planifiés) sont inchangés. +6 tests serveur.
- Site web : l'aperçu de devis en direct (`/quote`) applique désormais les **options par défaut du logement** comme la demande de réservation — option par défaut **payante** ajoutée au prix, option par défaut **offerte** à 0 €. Avant, l'aperçu pouvait afficher un prix inférieur au montant réellement réservé/facturé pour les logements ayant une option payante par défaut (ex. « Linge de lit »).
- Notifications push (PWA) : corrige un cas où **aucune notification n'arrivait** sur les iPhones abonnés. Si la clé VAPID du serveur a été régénérée, les abonnements des appareils restaient liés à l'ancienne clé et le service de push (Apple) refusait chaque envoi (403). À l'activation, l'app **détecte un abonnement lié à une ancienne clé et se ré-abonne automatiquement** avec la clé courante ; le serveur **journalise désormais la raison du refus** (corps de l'erreur) pour faciliter le diagnostic.
- **Lien de paiement : le montant correspond à l'acompte affiché** (spec `online-payments-qonto.md`, 2026-06-29). Le montant du lien Qonto était lu sur la colonne stockée `depositAmount`, qui pouvait être **périmée** (changement de tarif, devis créé via l'API publique) → écart avec l'acompte montré sur la fiche. Le montant (acompte / solde / total) est désormais **recalculé par le moteur de tarification** (la même source que la fiche et le PDF) au moment de créer le lien, et le devis est enregistré avant la génération du lien. (Ex. vu : 30,72 € stocké → 30,00 € réel.)
- Fixed the « Envoyer la demande d'acompte » action which failed with a server error: the email sender was not imported in the payments controller, so creating + emailing the deposit link threw on every call. The endpoint now sends the email correctly.
- Un-offering an option/resource on a saved reservation whose stored unit price had been lost (legacy data persisted at `0`) now restores the real amount from the current catalog price instead of staying at `0` €. Offered lines also expose the catalog price as their struck-through original price again.
- **Reservation quantities — clearable field + mobile steppers** (spec `reservation-quantity-stepper.md`, 2026-08-01). On the reservation fiche, emptying an option's « Qté » to retype it no longer silently deselects the option: quantity fields now keep a local draft and commit on blur/Enter (an empty field falls back to its minimum). A new generic `QuantityField` component adds `−` / `＋` stepper buttons — tappable on mobile, where native number spinners never render — applied to the option « Qté », resource « Qté »/« Heures », and the Lits doubles / simples / bébé counters. +11 client tests (`QuantityField`, option-quantity-clear regression pin).
- Réglages → Ressources : activer « Planification par séances + tarif horaire » (et saisir les tarifs jour/soir/extérieurs + l'heure de bascule) est désormais bien enregistré. Auparavant ces champs étaient ignorés à la sauvegarde, donc la fiche de réservation continuait d'afficher la simple quantité au lieu de l'éditeur de séances.
- Réservations — une prestation vendue au SAS d'arrivée n'est plus facturée deux fois. Le SAS
  n'écrit plus aucune ligne de facturation parallèle dans le complément de fin de séjour : ce que
  prend le client est l'option activée sur la fiche, point. Les lignes « linge de toilette réglé en
  fin de séjour » laissées par l'ancien parcours (retiré de l'interface le 02/08) sont effacées.
- Comptabilité — un complément d'arrivée déjà encaissé ne peut plus absorber une vente faite pendant
  le séjour : le serveur conserve le montant réellement encaissé au lieu de reprendre celui calculé
  par le navigateur. Sans ça, la même prestation était créditée sur l'écriture « complément » ET sur
  l'écriture « complément de fin de séjour ».
- Saving the « Petit déjeuner » option from the Options page no longer strips its system type (`autoOptionType`) — a single save used to silently kill the planning breakfast card, the SAS breakfast step and the (new) breakfast push.
- The breakfast aggregation window now includes the departure-day morning when the window collapses to that very day (`endDate >= from` instead of a strict `>`), fixing the breakfast push runner and the preparation-popup deep-link for departure mornings.
- **SAS check-in : l'heure du petit déjeuner est enfin prise en compte.** Depuis les cartes petit
  déjeuner par matinée, l'heure affichée sur le planning (et celle de la notification) venait de la
  matinée, pas de la réservation : changer l'heure dans le SAS d'arrivée n'avait donc aucun effet
  visible. La validation du check-in réécrit désormais l'heure de toutes les matinées du séjour ; vider
  le champ les remet sur l'heure par défaut de l'option. (#426)
- **Check-in SAS — no more asking for cleaning already booked** (spec `sas-hide-settled-steps.md`, 2026-08-01). The arrival SAS re-displayed the « Ajouter le ménage » step even when the guest had booked the cleaning option, whenever that reservation used a second, untagged « Ménage » option. Cleaning is now detected via a shared `isCleaningOption` helper (by `autoOptionType='cleaning'` tag **or** by the option name containing « ménage » — the same rule the J-1 email already uses), and the boot seed now tags **every** untyped « Ménage » option instead of stopping at the first. +6 server tests.
- SAS de départ : le ménage n'est plus facturé une seconde fois quand il est déjà vendu (option
  réservée, ligne « Ménage » ajoutée au check-in ou ménage par défaut du logement). La page « le ménage
  de fin de séjour a-t-il été fait correctement ? » disparaît dans ce cas, et le serveur refuse la ligne
  quoi qu'il reçoive. Rejouer le SAS de départ sur un séjour déjà surfacturé supprime la ligne en double.
- **SAS départ : plus de question sur un ménage déjà réglé.** Le client n'indiquait pas au serveur de
  quel bout du séjour il parlait, si bien que le check-out demandait « le ménage de fin de séjour a-t-il
  été fait ? » pour un ménage déjà vendu, ajoutait son tarif au total à percevoir… et le serveur jetait
  la ligne au moment de valider. L'étape disparaît désormais et le récapitulatif indique « Ménage déjà
  réglé — aucune facturation de fin de séjour. »
- SAS wizard: on an installed iOS PWA, the answer buttons could become unresponsive after the phone went to sleep and woke up mid-SAS. The dialog now relaxes its focus trap (`disableEnforceFocus` / `disableRestoreFocus`) so it stays interactive after the page resumes.
- SAS arrivée/départ : correction d'un bug sur mobile où « Suivant » (et « Commencer ») ne réagissait pas, obligeant à cliquer plusieurs fois et faisant parfois sauter des étapes. La gestion du focus de la fenêtre est désormais totalement désactivée (`disableAutoFocus` en plus des réglages existants) pour que les boutons répondent de façon fiable.
- SAS d'arrivée : « Ajouter le ménage » et « Ajouter le linge de toilette » activent désormais la **vraie
  option du catalogue** au lieu de créer une ligne personnalisée. Conséquence corrigée : les serviettes
  vendues au check-in étaient invisibles pour la blanchisserie et le stock de linge (qui comptent le linge
  via l'option), donc jamais préparées ni décomptées. Le montant, lui, était déjà correct. Les options
  posées par le SAS restent retirables en rouvrant le SAS (l'étape se rouvre pré-cochée) et ne sont jamais
  confondues avec une option vendue depuis la fiche.
- Migration : les lignes personnalisées « Ménage » / « Linge de toilette » déjà créées par le SAS sont
  déplacées vers leur option catalogue **au montant exact enregistré** (aucun séjour n'est re-tarifé). Les
  réservations qui portaient déjà l'option sont laissées telles quelles et listées dans les logs.
- Sécurité : montée des dépendances vulnérables — **8 failles « high » éliminées**. Serveur (`npm audit`
  passe de 6 à **0** vulnérabilité) : `sharp` 0.34 → 0.35 (CVE libvips 2026-33327/33328),
  `nodemailer` 8 → 9 (l'option `raw` contournait `disableFileAccess`/`disableUrlAccess`), `multer`
  2.1 → 2.2 (déni de service par champs profondément imbriqués), plus les transitives
  `brace-expansion` (DoS) et `ip-address`. Client : `react-router-dom` → 7.18.2, qui corrige la
  redirection ouverte via antislash dans `<Link>`/`useNavigate`, ainsi que `postcss` (traversée de
  chemin) et `form-data` (injection CRLF).
  **Restent connues et assumées, faute de correctif sans montée majeure :** l'avis CSRF de
  react-router ne concerne que le **mode RSC**, que GuestFlow n'utilise pas (SPA cliente pure), et il
  exigerait react-router 8 ; l'avis `esbuild` est en gravité *low*, limité au **serveur de dev sous
  Windows**, et son correctif viendra avec Vite 8.
- Paramètres : le « Code portail » enregistré s'affiche désormais au chargement de la page (il était sauvegardé mais toujours affiché vide, car absent de la réponse `GET /settings`).
- **Baby bed now visible on a site devis** (spec `site-booking-notifications.md` §3 rule 16, 2026-06-11). A baby bed chosen in the website booking popup was sent as a hidden 0 € "Lit bébé" resource line — which GuestFlow filters out of the supplements list — while the devis `babyBeds` couchage field stayed empty, so the operator saw no baby bed at all. The public API now accepts `babyBeds` (capped at the number of babies) and persists it on the devis `babyBeds` field (Couchage section); the WordPress booking widget sends it as a count, not a resource. +2 server tests.
- **Site booking devis kept full options/resources** (spec `site-booking-notifications.md`, 2026-06-11). A devis created from a public website booking request now keeps **every** option the visitor selected — including options that carry an `autoOptionType` but are not auto-enabled (breakfast, bed/bathroom linen). They were previously dropped by an over-broad pre-filter that assumed any `autoOptionType` option was engine-managed. Property option **defaults** carrying such a type are also fixed (paid → priced, offered → 0 €). The fix is shared with the in-app devis/reservation flow. +5/+2 server tests.
- Sécurité : les réglages qui finissent tels quels dans un en-tête d'email — *Nom expéditeur*,
  *Adresse expéditeur* et le destinataire des notifications — refusent désormais les caractères de
  contrôle. Un retour à la ligne glissé dans le nom expéditeur fermait la ligne `From:` et laissait
  interpréter la suite comme un nouvel en-tête (`Bcc:`, `Content-Type:`…). L'enregistrement renvoie
  maintenant une erreur sous le champ concerné (*« Caractère interdit (retour à la ligne ou
  caractère de contrôle). »*) au lieu de stocker la valeur. Les espaces et retours à la ligne en
  bordure restent tolérés et sont nettoyés à l'écriture, pour qu'une adresse copiée-collée depuis
  une messagerie passe sans friction ; les accents et tirets cadratins ne sont pas concernés
  (`Gîte Solio — été` reste un nom valide).
- **Une réservation garde le tarif sous lequel elle a été vendue.** Changer une recette ne re-tarife
  plus ce qui est déjà en base, même en rouvrant et ré-enregistrant la réservation : le supplément
  voyageurs et les unités offertes sont désormais figés à la création, comme l'étaient déjà les nuits
  et les lignes d'options. **Les réservations déjà en base sont figées elles aussi**, par une
  migration qui les estampille au tarif en vigueur au moment de la mise à jour — celui sous lequel
  elles ont été vendues, puisque la recette n'est appliquée qu'après le déploiement. C'est la RÈGLE
  qui est figée, pas le montant — ajouter un voyageur recalcule le supplément, à l'ancien tarif.
  « Utiliser les tarifs actuels » reste le moyen délibéré de re-tarifer.
- Un **jour férié tombant un samedi** fait désormais passer sa nuit en saison supérieure (1er mai
  2027, 8 mai 2027…). Il ne forme aucun pont — le samedi est déjà chômé — donc une seule nuit et
  aucun minimum de séjour imposé. Un férié un dimanche continue de ne rien déclencher.
- La grille « Prix plateformes » n'affiche plus **Lodgify en ligne séparée** : c'est la ligne Direct,
  dont la commission est justement celle du moteur.
- Ni les **options** : une réservation déjà vendue garde ses lignes, leurs prix et son total quand
  une option devient « comprise dans le tarif » ou gagne des unités offertes, et une sauvegarde
  n'y greffe jamais les nouvelles options par défaut du logement.
- Fiche réservation — sur une résa plateforme, le résumé affiche désormais l'acompte et le solde
  **bruts** (ce que le client paie) sous les libellés « Montant acompte / solde payé par le client »,
  au lieu du montant net de la commission (qui faisait apparaître un acompte de 122,97 € comme
  119,56 € et ressemblait à un bug). La commission par échéance et le « Versement plateforme » (net
  perçu) restent détaillés dans la cascade juste au-dessus. (specs/platforms/platform-per-echeance-commission.md)
- Réservations : sur une réservation déjà créée, changer l'heure d'arrivée ou de départ recalcule maintenant le tarif de l'arrivée anticipée / du départ tardif (au prorata) — il restait figé sur l'ancien montant. Le cas « offert » met aussi à jour sa valeur sous-jacente. Le tarif de la nuit, lui, reste verrouillé comme avant.
- Toast notifications no longer slide half off-screen to the left on desktop (the mobile full-width override applied to every viewport while MUI's centering translate stayed) — long error toasts looked like an empty box with only a close cross.
- **Taxe de séjour : plateformes multi-mots correctement prises en compte** (spec `platforms-and-ical-rework.md` / `per-platform-tourist-tax-collection.md`, 2026-06-19). Pour une plateforme dont le nom contient un espace/accent (ex. « Gîtes de France ») configurée en « collectée par vous », le toggle était silencieusement ignoré sur une réservation **saisie manuellement** : la taxe était à tort retirée du total **et** absente du « Suivi taxe de séjour » à reverser. La résolution du toggle (`pricing.js`) et la requête d'extraction (`financeModel.getTouristTaxExtraction`) comparent désormais le `platform` de la réservation au `platformKey` **ou** au `platformLabel` de la source (les imports iCal stockent la clé à tirets, les saisies manuelles le libellé concaténé). +2 tests serveur.
- Fiche réservation : le bouton **« Recalculer la taxe de séjour »** (résa passée) recalcule désormais immédiatement sur les **montants en cours**, même non enregistrés. Avant, le recalcul ne se faisait qu'après avoir enregistré la fiche (dépendance manquante dans le memo du devis live).
- Tourist-tax extraction page: the « Dates réservation » column now shows the reservation's real stay dates (arrival → departure, like the fiche réservation) instead of subtracting a day — a 1-night stay 20/06 → 21/06 no longer renders as « 20/06 au 20/06 » (specs/tourist-tax/tourist-tax-declared-checkbox.md).
- Page « Suivi taxe de séjour » : le **mois en cours** s'affiche désormais réellement. Le sélecteur l'autorisait déjà mais le serveur le refusait encore avec « Seuls les mois déjà passés sont autorisés. » — seuls les mois **futurs** sont maintenant rejetés.
- Le pack accueil de l'Aventura Lodge (les premiers petits déjeuners et le jus de pomme compris dans
  le tarif) ne se déclenchait que sur les réservations enregistrées sous « direct », alors que la
  majorité des réservations directes passent par le moteur Lodgify. Les deux canaux y donnent
  désormais droit ; les canaux commissionnés facturent toujours la totalité.
- Le pack est complet : 2 petits déjeuners + 1 jus de pomme 1 L, soit les 25 € annoncés. Le petit
  déjeuner passe à 10 € à la Lodge (le Gîte reste à 8 €). Les réservations déjà enregistrées gardent
  leur prix figé.
- **WordPress plugin: the booking form now lists paid add-on options** (spec `wordpress-plugin.md`, plugin 1.2.0). The booking block previously hid **every** auto-option, which dropped genuine paid add-ons (bed linen, bathroom linen, breakfast) and left only fully-manual options (e.g. cleaning). It now hides **only** the time-derived auto-options (`early_check_in` / `late_check_out`, already covered by the arrival/departure fields) and shows all other options, including paid ones. Per-person prices now display their unit (`/ pers.`, `/ pers. / nuit`). The public API already returned every option linked to the property — this was purely a client-side filter. (Options still need to be linked to the property in GuestFlow to appear.)
- Widget de réservation du site : une option choisie dans un menu dépliant restait rangée dans la
  partie repliée au lieu de remonter parmi les lignes toujours visibles, et le libellé du menu
  continuait d'annoncer le nombre total d'options. Replier la catégorie masquait donc une ligne que
  le visiteur venait d'ajouter à son devis. La ligne remonte désormais immédiatement, le compteur et
  le libellé (« Voir les 8 autres ») se mettent à jour, et le bouton « + » garde le focus clavier.

### Removed
- **Dead `deploy.sh` script** removed at the repo root (2026-06-04). The script was
  superseded by the GitHub Actions self-hosted runner (`.github/workflows/deploy.yml`)
  back in April 2026; nothing in the repo still referenced it. Removing keeps the
  surface area honest and was tactically convenient — it also hardcoded the Pi's LAN IP,
  which would otherwise have needed parameterising for the anonymisation pass below.
- **Legacy "Accès comptable" card** in `/parametres` (`SettingsAccountantAccessSection.js`). Its
  single-purpose "create the accountant + show the temp password on screen" hack is canonicalized
  by `/comptes` (admin only) where the temp password is emailed instead. The schema column
  `users.role` is dropped in the same migration — see Migration below.
- **"Extraction Taxe de séjour" navigation card on `/finance`** — the same page is reachable from
  the sidebar (Suivi financier → Taxe de séjour), so the redundant card on the overview was just
  noise. The Suivi page itself is unchanged.
- **Dead `recalcPrice` wrapper** in `ReservationPage.js` — a no-op (`return { ...updatedForm }`) left over
  after the pricing engine moved server-side (Bloc 2). Its 9 call sites now spread the form directly.
  Behavior-preserving; closes out the client-side pricing logic removal.
- **`devis_*` tables** (`devis`, `devis_options`, `devis_custom_options`, `devis_resources`,
  `devis_nights`, `devis_history`) — folded into the `reservations` family (`kind='devis'`). Data migrated
  (see Migration).
- **`GET /api/finance/pending`** — folded into the new `/finance/operational` (its only consumer was
  FinancePage). The endpoint now returns `404`.
- **Client-side payment math** — both `FinancePage.getRemainingDue` and `Dashboard.getRemainingDue`, plus
  FinancePage's client-side overdue derivation + upcoming-by-property grouping (now server-computed).
- **Client-side public-holiday computation** (`getFrenchPublicHolidays` in `client/src/frenchHolidays.js`)
  — moved server-side; the file now keeps only the `getSchoolHolidayInfo` lookup.
- **Dead `PRICE_TYPE_LABELS` constant in `CalendarPage.js`** — leftover from the removed reservation
  dialog, referenced nowhere.
- **Dead `client/src/pages/DevisForm.js` (501 LOC)** — unrouted and imported nowhere (all devis editing
  goes through `ReservationPage ?mode=devis`). Removed during the devis MVC refactor.
- `db.getAppSettings` / `db.upsertAppSettings` (logic moved to `settingsModel`). `database.js` keeps only DDL + migrations + the singleton bootstrap for `app_settings`.
- Logements : retrait de la carte « Options incluses » de la fiche logement (Paramètres → Logements). Les options incluses par défaut se configurent désormais uniquement depuis la page Options.

### Migration
- `properties.nameArticle` added (`ALTER TABLE properties ADD COLUMN
  nameArticle TEXT DEFAULT 'au'`), idempotent at boot. Existing rows
  backfill to `'au'`; no data loss.
- Shipped J-7 reminder content migrations (idempotent, scoped to the
  `arrival_reminder_7d` template; operator templates + the
  "- Logement : {{propertyName}}" line untouched): rewrites the legacy
  `séjour à {{propertyName}}` phrasing to `séjour {{propertyWithArticle}}`,
  and the `{{companyName}}` signature to `{{senderName}}` — so installs
  seeded before these features pick up the article-aware + sender-name
  defaults.
- **`ical_cancellation_alerts`** — new table (id, reservationId, sourceId, eventUid,
  detectedAt, acknowledgedAt, outcome). Three partial indexes on `acknowledgedAt IS NULL`
  (Dashboard listing, per-reservation UPSERT, per-event auto-resolve lookup). Created
  idempotently on first boot. Empty on existing installs.
- **VAT schema collapse** — `app_settings` gains a new column `vatRate REAL NOT NULL DEFAULT
  10`; the migration seeds it once from the legacy `vatRateAccommodation` value (prod has
  10 % there → no behavioural surprise), then DROPs both `vatRateAccommodation` and
  `vatRateStandard`. Idempotent on re-runs (the DROP guards on `cols.includes(...)`).
  SQLite ≥ 3.35 (well below the Pi's bundled version) supports DROP COLUMN.
- **`ical_date_drift_alerts`** — new table (id, reservationId, previousStart/End,
  newStart/End, detectedAt, acknowledgedAt, outcome). Created idempotently on first boot.
  Two partial indexes on `acknowledgedAt IS NULL` for the Dashboard listing and the
  per-reservation UPSERT lookup. Empty on existing installs.
- **6 new columns on `app_settings`** for the linen-inventory feature: `bedLinenStock
  Single / Double / Baby`, `towelStockLarge / Medium / Small` — all `INTEGER NOT NULL DEFAULT
  0`. Idempotent ALTER TABLE; existing installs see 0 everywhere = "no type tracked" = no UI
  change.
- **`property_option_defaults`** (§3.7) — new table created on first boot, primary key
  `(propertyId, optionId)`, ON DELETE CASCADE on both FKs. Empty on existing installs; no
  data migration needed. Decoupled from the existing `property_options` table to preserve the
  current "global option = available everywhere" semantic.
- **`users.emailChangedAt`** (`TEXT NULL`) added by an idempotent ALTER TABLE in
  `server/src/database.js`. Stamped by `updateUser` whenever the email column is rewritten.
  Existing users see `NULL` → no banner, no behaviour change until they actually change their
  email.
- **`options.countsAsBedLinen`**, **`options.countsAsBathroomLinen`** (both `INTEGER NOT NULL
  DEFAULT 0`) and **`app_settings.laundryWeekday`** (`INTEGER NOT NULL DEFAULT 2`) added by
  idempotent ALTER TABLE in `server/src/database.js`. Existing options default to "not a linen
  option" on both flags (the feature stays silent until Adrien ticks them). Default weekday =
  Tuesday.
- **§3.5.ter** adds six more columns on `options`, all idempotent ALTER TABLE:
  - `linenIncludesSingle`, `linenIncludesDouble`, `linenIncludesBaby` (INT 0/1, default 1)
  - `towelLargePerPerson`, `towelMediumPerPerson`, `towelSmallPerPerson` (INT ≥ 0, defaults
    1 / 0 / 1)
  Defaults match the pre-existing semantic so no row needs backfill.
- **Admin account management:** `users` gains `firstName`, `lastName`, `companyName`, `notes`
  (all `TEXT NOT NULL DEFAULT ''`) and `lastLoginAt TEXT NULL`. New `user_roles(userId, role)`
  table with `ON DELETE CASCADE`. On boot, existing single-role values are backfilled into the
  join table and the legacy `users.role` column is dropped (native `ALTER TABLE DROP COLUMN`
  supported by better-sqlite3 v11). `app_settings` gains 8 SMTP/public-URL columns
  (`smtpHost`, `smtpPort` default 587, `smtpSecure` default 0, `smtpUsername`,
  `smtpPasswordEncrypted` — AES-256-GCM at rest —, `smtpFromEmail`, `smtpFromName` default
  `'GuestFlow'`, `publicUrl`). Idempotent; replaying the migration on an already-migrated DB is a
  no-op.
- **Per-platform tourist tax collection:** `ical_sources` gains
  `collectsTouristTax INTEGER NOT NULL DEFAULT 1`. The default `1` preserves the prior
  hardcoded behaviour (non-direct = platform collects = tax offered) until the owner explicitly
  flips a source to `0` on the property page. Idempotent.
- **Complément à percevoir columns:** `reservations` gains `complementAmount REAL NOT NULL DEFAULT 0`,
  `complementPaid INTEGER NOT NULL DEFAULT 0`, `complementPaidDate TEXT`. For existing fully-paid
  reservations (`depositPaid = 1 AND balancePaid = 1`), `complementAmount` is backfilled to
  `max(0, finalPrice + touristTaxTotal − depositAmount − balanceAmount)` so any silent gap from
  before this fix is visible the moment the migration runs.
- **Reservation payment dates + platform gross:** `reservations` gains `depositPaidDate TEXT`,
  `balancePaidDate TEXT` and `clientGrossAmount REAL`. Paid-dates are backfilled once from the
  corresponding due-dates for rows already marked paid (sensible accounting date for legacy data);
  `clientGrossAmount` stays NULL on existing rows. Idempotent.
- **Global VAT rates:** `app_settings` gains `vatRateAccommodation` (default 10) and `vatRateStandard`
  (default 20). Backfilled once from any existing property's `vatPercentageAccommodation` (→
  accommodation) and `vatPercentageOptions` (→ standard) so a single-gîte install keeps its configured
  values; the per-property `vatPercentage*` columns are then **dropped** via `ALTER TABLE … DROP COLUMN`.
  Migration is defensive (skips backfill if old columns absent) and idempotent.
- **Devis ↔ Reservation fusion (one-time, backed up):** on boot, `reservations` gains
  `kind`/`devisNumber`/`devisStatus`/`validUntil`/`convertedReservationId` (+ a unique index on
  `devisNumber` and a `kind` index). If the legacy `devis` table exists, the DB is first copied to a
  timestamped `*.pre-devis-fusion-*.bak` backup, then `migrateDevisIntoReservations` folds every devis into
  `reservations` (`kind='devis'`) with its options/custom options/resources/nights/history moved into the
  `reservation_*` children — insert + verify + drop run in one transaction (all-or-nothing). Idempotent
  (skips once `devis` is gone). Rollback = restore the `.bak`. Existing reservations are untouched.
- **Resource applicability pivot (Bloc 1):** new `resource_properties` table (`resourceId`, `propertyId`).
  On boot, `migrateResourcePropertiesFromJson` backfills it from the legacy `resources.propertyIds` JSON
  (empty stays global; stale property ids skipped), then drops the `propertyIds` column. Idempotent;
  lossless.
- **Clients single-phone (Bloc 1):** the legacy multi-number `clients.phoneNumbers` JSON column is
  dropped. On boot, `migrateClientPhonesToSingle` keeps each client's **first** listed number in the
  scalar `phone` (extras discarded) before the column is removed; idempotent (no-op once gone). Locally
  lossless (0 clients had >1 number); in prod, multi-number clients keep only their first number.
- **Users + sessions (Bloc S):** new `users` table (`CREATE TABLE IF NOT EXISTS` + `uniq_users_email`)
  seeded with the default admin on first launch (`mustChangePassword = 1`); a `sessions` table is
  created by `better-sqlite3-session-store`. Existing Google credentials in `app_settings` are
  encrypted in place once on boot (idempotent, tagged `enc:v1:`); `server/.env.local` gains
  auto-generated `GUESTFLOW_ENCRYPTION_KEY` and `GUESTFLOW_SESSION_SECRET` (git-ignored).
- `school_holidays` table gains three additive columns: `externalRef TEXT`, `isLocked INTEGER NOT NULL DEFAULT 0`, `lastSyncedAt TEXT` (idempotent `ALTER TABLE ADD COLUMN` block). Existing rows: `externalRef = NULL`, `isLocked = 0`. New singleton table `school_holidays_sync_state` auto-created. New index `idx_school_holidays_externalRef` added via the DB hygiene catalog.
- New table `establishment_closures` auto-created on boot via the existing `CREATE TABLE IF NOT EXISTS` pattern. No data migration needed — the table never existed before.
- On boot, the DB hygiene pass attempts to drop the legacy `resources.propertyId` column. SQLite refuses to drop a column that is part of a `FOREIGN KEY` definition, so on existing databases the column stays in the schema but is no longer read or written by any code — an info log explains this is harmless. Fresh installations / minimal test schemas without the FK definition do drop the column cleanly.
- New `linen_priced_items` table (priced linen elements + towels for the SAS). Additive.
- `reservations` gains `endOfStayComplementAmount` / `endOfStayComplementPaid` / `endOfStayComplementPaidDate` / `endOfStayComplementDetail` (idempotent ADD COLUMN, default 0/null) — the departure SAS's separate end-of-stay complement.
- `app_settings.portalCode` (domain gate code shown on the arrival SAS).
- Le boot crée l'option catalogue **« Lit bébé »** (`autoOptionType = 'baby_bed'`, 5 €, par séjour) et la relie à chaque logement. Seed idempotent et non destructif : une option déjà typée n'est jamais réécrite (titre, prix et prix par logement restent ceux de l'opérateur), une option « Lit bébé » créée à la main n'est pas absorbée mais signalée au démarrage. Aucune donnée existante n'est modifiée — les réservations et devis déjà enregistrés avec des lits bébé conservent leur total.
- **Options — colonne `isCancellationInsurance`** (spec `cancellation-insurance.md`). Ajout
  idempotent au démarrage (`0` par défaut), plus l'insertion d'une option « Assurance annulation »
  **non tarifée** (0 %) rattachée à tous les logements. Aucune donnée existante n'est modifiée : tant
  qu'aucun tarif n'est saisi, ni les fiches ni le site ne changent. Une option maison déjà nommée
  « Assurance annulation » / « Garantie annulation » est **adoptée** (prix, périmètre et libellé
  conservés) plutôt que dupliquée.
- `reservation_options` gagne `cardPersons` (REAL, nullable — ALTER gardé) : le nombre de personnes servies sur chaque moment d'une option à carte facturée par personne. `NULL` = toute la tablée, c'est-à-dire le comportement de toutes les lignes existantes — aucun backfill, aucune réservation ni aucun devis re-tarifé.
- Colonne additive `clients.emailLanguage` (`fr` par défaut). La colonne `reservations.emailLanguage` est conservée comme repli transitoire.
- Deux réparations de données au démarrage, sur les réservations touchées par les doublons de
  complément corrigés ci-dessus. La base est sauvegardée avant migration par le déploiement.
  - `endOfStayComplementDetail` / `endOfStayComplementAmount` : les lignes « linge de toilette »
    écrites par l'ancien report en fin de séjour sont supprimées et le montant recalculé sur les
    lignes restantes (les marqueurs de paiement ne sont jamais touchés). Idempotent.
  - `complementAmount` : un complément d'arrivée encaissé qui avait absorbé une vente en séjour est
    réduit de la part déjà facturée par le complément de fin de séjour. **Passage unique**, verrouillé
    par la table `migrations` (`frozen_complement_midstay_repair_v1`) — la correction soustrait, la
    rejouer entamerait le montant à chaque démarrage.
- **`reservations.depositAmountOverride`** (nullable REAL) — stores the operator's manual deposit amount; `NULL` = automatic. Additive and idempotent; existing rows default to `NULL` and keep the previous percentage-based behaviour. No backfill.
- Colonnes additives : `email_templates.subjectEn` / `bodyEn` (version anglaise optionnelle) et `reservations.emailLanguage` (`fr` par défaut). Les deux rappels d'arrivée par défaut reçoivent leur traduction anglaise au démarrage si elle est absente (le français existant n'est jamais modifié).
- New `email_manual_queue` table (idempotent `CREATE TABLE IF NOT EXISTS`, FK cascade to `email_templates` + `reservations`) for on-demand queued emails. Purely additive.
- Boot seed tags the existing **"Ménage"** option with `autoOptionType = 'cleaning'` (idempotent, untyped rows only) so the J-1 reminder can detect whether cleaning was booked. Side effect: the tagged option becomes non-deletable in Paramètres → Options (like the linen/breakfast options).
- `email_log` gains a `channel` column (`TEXT NOT NULL DEFAULT 'smtp'`, idempotent `ADD COLUMN`) recording how a logged email left: `'smtp'` (sent by GuestFlow) or `'manual'` (marked sent by the operator). Historical rows default to `'smtp'`. No status CHECK change.
- `email_log` devient une **fenêtre roulante** : une tâche quotidienne supprime physiquement les lignes dont la réservation a dépassé la date d'arrivée + 3 jours (et les lignes orphelines). Au premier démarrage après mise à jour, les anciens logs hors fenêtre sont purgés. Aucune donnée de réservation/client n'est touchée.
- `app_settings.fiscalYearEndMonth` (INTEGER NOT NULL DEFAULT 12) — mois de clôture de l'exercice comptable (spec `fiscal-year-and-nights-sold.md` §5). Ajout idempotent au démarrage. Le défaut 12 reproduit exactement le comportement antérieur (année civile) : aucune donnée n'est réécrite, aucun backfill, et les totaux annuels ne bougent tant que le mois n'est pas changé depuis Paramètres.
- `app_settings` gains 7 Google OAuth columns (`googleOAuthRefreshTokenEncrypted` — AES-256-GCM encrypted —, `googleOAuthConnectedEmail`, `googleOAuthConnectedAt`, `googleCalendarSummary`, `googleLastSyncAt`, `googleLastSyncOk`, `googleLastSyncDetail`). The legacy service-account credential values (`googleServiceAccountEmail`, `googleServiceAccountPrivateKey`) are **cleared** by a one-shot idempotent migration (columns physically kept), along with any `googleCalendarId` stored while no OAuth connection exists (service-account-era leftover — prevents the first connect from silently syncing to the old target calendar); the mechanism is removed and the credentials remain recoverable in the Google Cloud Console.
- `reservations.arrivalExtrasBaseline TEXT DEFAULT NULL` — instantané JSON des extras au démarrage du
  séjour (`{ "opt:9": 24, "custom:linge manquant": 18 }`), base de comparaison pour détecter les
  prestations vendues en cours de séjour. Ajout idempotent au boot, purement additif : les
  réservations existantes valent `NULL`, donc rien n'est requalifié rétroactivement et aucun montant
  déjà enregistré n'est recalculé. Aucun backfill.
- `reservations.midStaySettledNotes TEXT DEFAULT NULL` — registre JSON des notes encaissées pendant
  le séjour (`[{ id, paidDate, paidCash, total, lines[] }]`). Ajout idempotent au boot, purement
  additif : les réservations existantes valent `NULL` (aucune note), donc comportement inchangé.
  Encaisser une note ne fait que **déplacer** des montants déjà stockés entre le détail du complément
  de fin de séjour et le registre, dans une seule transaction — l'invariant « reste + registre = tout
  ce qui a été vendu en cours de séjour » tient à chaque étape. Aucun backfill, aucune perte.
- `app_settings`: two new non-secret columns `notificationsEnabled` (INTEGER, default `1` = ON) and `notificationRecipientEmail` (TEXT, default `''`). Added idempotently on startup; safe defaults mean existing installs get notifications ON with the recipient falling back to the SMTP sender. No data backfill.
- `options` gagne deux colonnes : `category` (libellé de regroupement, `''` = aucun) et `seedKey`
  (identité stable des articles seedés, pour qu'un renommage ne crée pas de doublon au redémarrage).
  Ajout idempotent au boot, valeur par défaut `''` sur les lignes existantes — aucun impact sur
  l'affichage des options déjà en place.
- Migration one-shot `option_categories_v1` : les 5 options « Animation… » passent en catégorie
  `Animations`, « Le repas des trappeurs » en `Restauration`. Les options portant déjà une catégorie
  ne sont pas touchées. Aucune réservation, aucun prix, aucun total n'est modifié.
- **Échéancier de paiement** (spec `payment-schedule-and-cancellation.md`). Au démarrage :
  `properties.depositDueDays` (défaut 7) et `properties.cancelAfterBalanceDueDays` (défaut 7) sont
  ajoutées, `balanceDaysBefore` passe **une seule fois** à 30 pour les logements en dessous (migration
  `balance_days_before_30_v1`, une valeur choisie ensuite n'est plus écrasée), et `depositDaysBefore`
  est supprimée — plus aucun lecteur. `reservations` gagne `cancelledAt`, `cancellationReason`,
  `cancelledBy` et `paymentAlertSnoozedUntil` ; son `kind` accepte la valeur `cancelled`, qui retire la
  ligne de toutes les lectures opérationnelles tout en la laissant visible à la comptabilité.
  `cancellation_compensations` gagne `origin` (`platform` | `retained_deposit`). Le mail
  « Relance acompte », déjà installé, est recalé sur l'échéance d'acompte (migration
  `deposit_reminder_anchor_v1`) : sans cela il aurait cessé d'être programmé en silence. Aucune
  réservation existante ne voit ses dates d'échéance recalculées.
- **Modèles d'email `deposit_reminder` et `balance_reminder` basculés en envoi manuel**
  (`payment_templates_manual_v1`). Les modèles n'étant semés qu'une fois, une base existante conserve
  le mode avec lequel ils sont nés : sans cette migration les deux relances auraient continué de
  partir seules à 8 h après le déploiement. Seul `sendMode` est touché — le texte, l'ancre, le décalage
  et l'activation restent ceux de l'opérateur, et une relance désactivée le reste.
- **`ical_sources.touristTaxRemittedByPlatform`** (INTEGER NOT NULL DEFAULT 1) ajoutée au démarrage (idempotent). `1` = la plateforme reverse la taxe à la commune elle-même (on n'y touche pas) ; `0` = c'est vous qui la reversez. Backfill au boot : `UPDATE ical_sources SET touristTaxRemittedByPlatform = 0 WHERE collectsTouristTax = 0`, de sorte que chaque source conserve exactement son comportement actuel (les plateformes « collecte » restent masquées du Suivi, les « à l'arrivée » continuent d'y figurer) tant qu'on ne choisit pas explicitement le nouveau mode « reversée à vous ». Aucune réservation ni donnée financière n'est réécrite.
- **`platforms.color`** (TEXT, nullable) — couleur d'affichage globale par plateforme. NULL ⇒ couleur intégrée par défaut. Backfill unique depuis les couleurs personnalisées existantes (`ical_sources.platformColor`). **`ical_sources.disabled`** (INTEGER NOT NULL DEFAULT 0) — masque par (logement, plateforme) des réservations dans les vues du logement (indépendant de `isActive` / de la disponibilité). **`ical_sources.lastSyncCounts`** (TEXT, nullable) — JSON des compteurs de synchro par catégorie (créé / màj / annulation / verrouillé / inchangé / ignoré) pour l'affichage visuel de l'état. **`ical_sources.url`** est désormais optionnelle (chaîne vide autorisée = pas de synchro). Migrations additives idempotentes, aucune perte de données.
- **`reservations.requestOrigin` column added** (spec `public-api.md`, 2026-06-08). Additive, nullable `TEXT`; `NULL` for every existing row, `'public'` for booking requests created via the public API. Idempotent `ALTER TABLE` in `database.js`. No data loss or behavior change for existing records.
- **`properties.publicDepositEnabled INTEGER NOT NULL DEFAULT 0`** (spec `public-online-deposit.md` §5) — active le mode « acompte en ligne » du site logement par logement. `ADD COLUMN` idempotent dans `database.js` ; défaut 0 → tous les logements existants gardent le paiement unique tant que l'opérateur ne l'active pas.
- **`reservations.publicToken TEXT`** (nullable) — per-devis capability token for the public online-payment routes (spec `public-online-payment.md` §7). Idempotent `ADD COLUMN` in `database.js`; NULL on all existing/non-public rows (tokens are minted only for new WordPress booking requests).
- Les numéros de réservation existants au format d'origine `AAAA-MM-###` sont reformatés en `AAAAMM###` au démarrage. Les numéros personnalisés ou non conformes sont laissés tels quels ; aucun reformatage en cas de collision.
- **`resources.heatUpMinutes` + `resources.heatRetentionMinutes`** (`INTEGER NOT NULL DEFAULT 0`, ADD COLUMN idempotent dans `database.js`). Les lignes existantes reçoivent `0` / `0`, ce qui **reproduit exactement la disponibilité actuelle** — aucune ressource ne change de comportement tant que l'opérateur ne renseigne pas les deux champs dans Réglages → Ressources (bain nordique : typiquement 240 / 480). Aucune ligne réécrite ; en revanche, un devis dont la ressource horaire avait été silencieusement perdue verra son total **augmenter** à son prochain enregistrement — c'est le correctif.
- `reservations` gains `breakfastBread` (REAL, half-baguette steps) and `breakfastNotifiedDate` (push guard); `options` gains `breakfastNotifyLeadMinutes` (INTEGER DEFAULT 30) — and the previously schema.sql-only `breakfastTime` column is now backfilled on older DBs; `user_push_prefs` gains `breakfast` (INTEGER DEFAULT 1). All defaults safe for existing rows.
- `reservations` gains `breakfastMilk`, `breakfastPastries`, `breakfastCereals` (INTEGER NOT NULL DEFAULT 0) — guarded ALTERs, default 0 for every existing row, no data impact.
- **`tariff_change_events`** — nouvelle table (spec `tariff-change-journal.md` §5), créée au démarrage avec son index. **Rattrapage en une passe :** chaque logement portant une recette et sans aucun événement reçoit une ligne `recipe` datée de `properties.updatedAt`, marquée `source = 'backfill'` avec une note précisant que la date est **déduite de la dernière modification de la fiche, pas observée** — c'était la dernière occasion de récupérer la date de la refonte tarifaire de l'été 2026 avant qu'un enregistrement de fiche ne l'écrase. Aucune donnée existante n'est modifiée : le journal n'écrit que dans sa propre table et n'entre dans aucun calcul de prix.

