/**
 * The arrival/departure SAS, tourist-tax snapshot, push channel preferences and the complement data repairs.
 * Replayed in order by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8); the body is
 * the former inline block of database.js, unchanged.
 */

function runArrivalDepartureSas(db) {
  // ---------- ARRIVAL / DEPARTURE SAS — specs/sas/arrival-departure-sas.md ----------
  // Priced linen items shown in the SAS (operator-managed in Réglages → Blanchisserie). One table,
  // two categories ('bed' bed-linen elements + 'towel' towels/variants).
  db.exec(`
  CREATE TABLE IF NOT EXISTS linen_priced_items (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    label     TEXT NOT NULL,
    price     REAL NOT NULL DEFAULT 0,
    category  TEXT NOT NULL DEFAULT 'bed',
    sortOrder INTEGER NOT NULL DEFAULT 0
  );
`);

  // ---------- SAS CUSTOM LINES KEEP THEIR QUANTITY ----------
  // specs/sas/arrival-departure-sas.md rule 29 (2026-10-27 spec review): « Taie d'oreiller » × 2 was one
  // custom row carrying the total only. Column + one-shot backfill, recorded in `migrations`.
  require('../sasCustomLineQuantityMigration').ensureCustomLineQuantity(db, { skipBackfill: process.env.SKIP_MIGRATIONS === 'true' });

  // « Tarifs facturables » — repair amounts (operator-managed in Réglages). Generic priced list; rows with
  // a `repairKey` are SAS-linked + protected. Seeded with the fire-extinguisher seal
  // (specs/options/extinguisher-seal-and-repair-amounts.md).
  db.exec(`
  CREATE TABLE IF NOT EXISTS repair_amounts (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    repairKey TEXT,
    label     TEXT NOT NULL,
    price     REAL NOT NULL DEFAULT 0,
    sortOrder INTEGER NOT NULL DEFAULT 0
  );
`);
  // Extinguisher-condition tariffs (specs/options/extinguisher-seal-and-repair-amounts.md §3.2): the rows are the
  // SAS plugin's, inserted when its « Contrôle de l'extincteur » is turned on, never by the core
  // (specs/plugins/plugins-phase-p-productisation.md rule 16). Relabel the legacy seed in place.
  db.prepare("UPDATE repair_amounts SET label = 'Plomb manquant' WHERE repairKey = 'extinguisher_seal' AND label = 'Plomb extincteur'").run();
  // End-of-stay complement (departure SAS): a dedicated amount, separate from the arrival complement.
  {
    const rcols = db.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name);
    if (!rcols.includes('endOfStayComplementAmount')) db.exec("ALTER TABLE reservations ADD COLUMN endOfStayComplementAmount REAL NOT NULL DEFAULT 0");
    if (!rcols.includes('endOfStayComplementPaid')) db.exec("ALTER TABLE reservations ADD COLUMN endOfStayComplementPaid INTEGER NOT NULL DEFAULT 0");
    if (!rcols.includes('endOfStayComplementPaidDate')) db.exec("ALTER TABLE reservations ADD COLUMN endOfStayComplementPaidDate TEXT");
    if (!rcols.includes('endOfStayComplementDetail')) db.exec("ALTER TABLE reservations ADD COLUMN endOfStayComplementDetail TEXT");
    // « Caisse interne » markers (specs/sas/cash-complement-and-endofstay-finance.md §3.2): when set, the
    // complement is settled (paid) and COUNTS in the financial tracking, but is EXCLUDED from the
    // accounting (compta) + the accounting export. Independent per complement.
    if (!rcols.includes('complementPaidCash')) db.exec("ALTER TABLE reservations ADD COLUMN complementPaidCash INTEGER NOT NULL DEFAULT 0");
    if (!rcols.includes('endOfStayComplementPaidCash')) db.exec("ALTER TABLE reservations ADD COLUMN endOfStayComplementPaidCash INTEGER NOT NULL DEFAULT 0");
    // The stay itself collected at the door (specs/sas/collect-stay-payment-at-check-in.md §5) — a
    // last-minute booking arrives unpaid and pays the whole séjour at check-in. Two caisse-interne
    // flags, mirroring the complements (off the books, off the turnover), and two ownership markers
    // saying « the arrival SAS settled this bucket », which is what makes the gesture undoable on a
    // re-opened SAS without ever touching an acompte wired by bank transfer.
    if (!rcols.includes('depositPaidCash')) db.exec("ALTER TABLE reservations ADD COLUMN depositPaidCash INTEGER NOT NULL DEFAULT 0");
    if (!rcols.includes('balancePaidCash')) db.exec("ALTER TABLE reservations ADD COLUMN balancePaidCash INTEGER NOT NULL DEFAULT 0");
    if (!rcols.includes('depositPaidAtArrival')) db.exec("ALTER TABLE reservations ADD COLUMN depositPaidAtArrival INTEGER NOT NULL DEFAULT 0");
    if (!rcols.includes('balancePaidAtArrival')) db.exec("ALTER TABLE reservations ADD COLUMN balancePaidAtArrival INTEGER NOT NULL DEFAULT 0");
    // One payment at check-in (specs/payments/single-payment-at-check-in.md §5). The guest hands over ONE card
    // for the stay AND the arrival complement; the buckets stay separate — they carry different revenue
    // accounts and VAT rates — but the collection is recorded as a group, so the fiche and the
    // Comptabilité can show the one payment that actually happened. NULL on every existing row: a
    // reservation with no group reads exactly as it does today.
    if (!rcols.includes('arrivalPaymentGroup')) db.exec("ALTER TABLE reservations ADD COLUMN arrivalPaymentGroup TEXT");
    // The complement's own « the arrival SAS settled this » marker, mirroring the two stay ones, so a
    // re-opened SAS may undo a settlement it made and never one made elsewhere.
    if (!rcols.includes('complementPaidAtArrival')) db.exec("ALTER TABLE reservations ADD COLUMN complementPaidAtArrival INTEGER NOT NULL DEFAULT 0");
    // specs/sas/arrival-payment-detail-and-adjustment.md §5 — what the guest ACTUALLY handed over, when it
    // differs from the sum of the buckets: a réduction granted on the accommodation at the door, or a
    // pourboire left on top. Modelled on the refund (an independent amount the readers subtract), NOT
    // on the price: no bucket and no quote is rewritten, so a settled schedule is never re-priced.
    // NULL on every existing row = rien d'ajusté. Only one of the two is ever non-zero.
    // specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 9bis — « c'est le SAS départ qui a
    // encaissé ce complément ». Miroir de `complementPaidAtArrival` : le SAS ne défait que ce qu'il a
    // fait lui-même. Sans ce marqueur, valider le récap de départ sans choisir de mode de règlement
    // effaçait un complément déjà encaissé À LA PORTE, dans le paiement unique de l'arrivée.
    if (!rcols.includes('endOfStayComplementPaidAtDeparture')) db.exec("ALTER TABLE reservations ADD COLUMN endOfStayComplementPaidAtDeparture INTEGER NOT NULL DEFAULT 0");
    if (!rcols.includes('arrivalPaymentReduction')) db.exec("ALTER TABLE reservations ADD COLUMN arrivalPaymentReduction REAL");
    if (!rcols.includes('arrivalPaymentTip')) db.exec("ALTER TABLE reservations ADD COLUMN arrivalPaymentTip REAL");
    // « En fin de séjour » on the arrival recap (specs/sas/defer-arrival-complement-to-checkout.md §3.2
    // rule 5): the arrival complement is not collected at check-in but at the door, together with the
    // end-of-stay complement — presented as ONE complement everywhere. Backfilled once, on creation,
    // for the stays the departure recall already treats as deferred (arrival SAS done, complement
    // still to collect). Display/collection only: no amount is moved or recomputed.
    if (!rcols.includes('complementDeferredToCheckout')) {
      db.exec("ALTER TABLE reservations ADD COLUMN complementDeferredToCheckout INTEGER NOT NULL DEFAULT 0");
      db.exec(`UPDATE reservations SET complementDeferredToCheckout = 1
             WHERE arrivalSasDoneAt IS NOT NULL
               AND COALESCE(complementAmount, 0) > 0
               AND COALESCE(complementPaid, 0) = 0`);
    }
    // Operator-set complement amounts (specs/sas/adjustable-complement-amounts.md §3.2/§3.3). NULL = the
    // engine (or the sum of the detail lines) decides, i.e. today's behaviour. A value freezes the
    // bucket at what was ANNOUNCED to the guest, even after collection — the whole point of the
    // feature: once the word is given, that is the money that changes hands.
    if (!rcols.includes('complementAmountOverride')) db.exec("ALTER TABLE reservations ADD COLUMN complementAmountOverride REAL");
    if (!rcols.includes('endOfStayComplementAmountOverride')) db.exec("ALTER TABLE reservations ADD COLUMN endOfStayComplementAmountOverride REAL");
    // Accounting ventilation of an ADJUSTED arrival complement (§3.6 rule 36): JSON
    // `{"accommodation":0,"options":19.54,"resources":55.86}`, TTC per poste, decided by the fiche at
    // save time. The export reads it verbatim instead of deriving it, so the credits sum to the
    // adjusted debit by construction. NULL → derived as before, i.e. nothing changes for every
    // reservation nobody adjusts.
    if (!rcols.includes('complementAllocation')) db.exec("ALTER TABLE reservations ADD COLUMN complementAllocation TEXT");
    // Extras as they stood when the STAY STARTED (specs/sas/mid-stay-extras-to-end-of-stay-complement.md
    // §3.1): JSON `{ "opt:9": 24, "res:3": 30, "custom:linge manquant": 18 }`. Whatever exceeds this
    // baseline was sold during the stay and is billed in the end-of-stay complement instead of the
    // (frozen) arrival buckets. NULL until the stay starts — existing rows are never requalified.
    if (!rcols.includes('arrivalExtrasBaseline')) db.exec("ALTER TABLE reservations ADD COLUMN arrivalExtrasBaseline TEXT DEFAULT NULL");
    // « Notes en séjour » (specs/sas/mid-stay-notes.md §3.1): history of what was actually COLLECTED during
    // the stay — JSON array of `{ id, paidDate, paidCash, total, lines[] }`. A note exists only once
    // settled; a sale left for check-out simply stays in the end-of-stay remainder. NULL = no note yet.
    if (!rcols.includes('midStaySettledNotes')) db.exec("ALTER TABLE reservations ADD COLUMN midStaySettledNotes TEXT DEFAULT NULL");
    // Tourist-tax declaration marker (specs/tourist-tax/tourist-tax-declared-checkbox.md): set to the server time-stamp
    // when the operator ticks « Déclarée » on the extraction page, NULL = not yet declared.
    if (!rcols.includes('touristTaxDeclaredAt')) db.exec("ALTER TABLE reservations ADD COLUMN touristTaxDeclaredAt TEXT");
    // « Taxe de séjour manquante » accepted for this stay (specs/accounting/finance-data-checks.md rule 24): the server time-stamp of the
    // operator's acceptance, NULL = the check judges the stay. Reversible, per stay, read by no other rule.
    if (!rcols.includes('touristTaxMissingAcknowledgedAt')) db.exec("ALTER TABLE reservations ADD COLUMN touristTaxMissingAcknowledgedAt TEXT");
    // Tourist-tax freeze envelope (specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rules 10-14):
    // when the instalment carrying the tax is collected — or the line is ticked « Déclarée » — the
    // amount stops moving, and the base / divisor / €-per-adult-night that produced it are pinned
    // beside it. Without them a frozen stay shows a base recomputed under whatever rule is current,
    // which is what made a declared line impossible to reproduce in the commune's own form.
    if (!rcols.includes('touristTaxFrozenAt')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxFrozenAt TEXT');
    if (!rcols.includes('touristTaxFrozenBaseHt')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxFrozenBaseHt REAL');
    if (!rcols.includes('touristTaxFrozenOccupants')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxFrozenOccupants INTEGER');
    if (!rcols.includes('touristTaxFrozenUnitAmount')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxFrozenUnitAmount REAL');
    // SAS completion markers (specs/sas/arrival-departure-sas.md §3.0): set on commit so the planning
    // card disables the SAS button once done (no accidental re-run).
    if (!rcols.includes('arrivalSasDoneAt')) db.exec("ALTER TABLE reservations ADD COLUMN arrivalSasDoneAt TEXT");
    if (!rcols.includes('departureSasDoneAt')) db.exec("ALTER TABLE reservations ADD COLUMN departureSasDoneAt TEXT");
    // Fire-extinguisher seal state captured in the SAS (specs/options/extinguisher-seal-and-repair-amounts.md):
    // 1 = present, 0 = missing, NULL = not recorded (présent assumed by default at departure).
    if (!rcols.includes('extinguisherSealOkAtArrival')) db.exec("ALTER TABLE reservations ADD COLUMN extinguisherSealOkAtArrival INTEGER");
    if (!rcols.includes('extinguisherSealOkAtDeparture')) db.exec("ALTER TABLE reservations ADD COLUMN extinguisherSealOkAtDeparture INTEGER");
    // Breakfast composition captured at check-in (specs/sas/sas-breakfast-and-handover-note.md): counts of
    // hot drinks to prepare each morning + a free note, surfaced on the planning breakfast card. The
    // breakfast hour reuses the existing reservations.breakfastTime column.
    if (!rcols.includes('breakfastCoffee')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastCoffee INTEGER NOT NULL DEFAULT 0");
    if (!rcols.includes('breakfastTea')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastTea INTEGER NOT NULL DEFAULT 0");
    if (!rcols.includes('breakfastChocolate')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastChocolate INTEGER NOT NULL DEFAULT 0");
    if (!rcols.includes('breakfastNote')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastNote TEXT");
    // 2026-07-18 — milk drink + food counters (specs/sas/sas-breakfast-milk-and-food.md): a 4th hot-drink
    // count and the number of pastries / cereal bowls to put on the tray.
    if (!rcols.includes('breakfastMilk')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastMilk INTEGER NOT NULL DEFAULT 0");
    if (!rcols.includes('breakfastPastries')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastPastries INTEGER NOT NULL DEFAULT 0");
    if (!rcols.includes('breakfastCereals')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastCereals INTEGER NOT NULL DEFAULT 0");
    // specs/sas/arrival-sas-rework.md rule 27 — set when the guest app (or the SAS) wrote the composition itself: the SAS defaults
    // (pastries = persons, bread = persons × ½) then no longer overwrite it. NULL on every row that predates the rework.
    if (!rcols.includes('breakfastComposedAt')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastComposedAt TEXT");
    // 2026-07-19 — bread in half-baguette steps + serving-time push guard (last notified day)
    // (specs/sas/sas-breakfast-bread-and-push.md rules 2 & 8).
    if (!rcols.includes('breakfastBread')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastBread REAL NOT NULL DEFAULT 0");
    if (!rcols.includes('breakfastNotifiedDate')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastNotifiedDate TEXT");
    // Handover note authored at the end of the arrival SAS, shown read-only in the departure SAS and on
    // the departure planning card. Dedicated column — kept separate from reservations.notes.
    if (!rcols.includes('departureHandoverNote')) db.exec("ALTER TABLE reservations ADD COLUMN departureHandoverNote TEXT");
    // Per-event push-notification guards (specs/guest-app/pwa-push-notifications.md §3.3): the local date on which
    // the arrival (resp. departure) push was sent for this reservation, so it fires once.
    if (!rcols.includes('arrivalNotifiedAt')) db.exec("ALTER TABLE reservations ADD COLUMN arrivalNotifiedAt TEXT");
    if (!rcols.includes('departureNotifiedAt')) db.exec("ALTER TABLE reservations ADD COLUMN departureNotifiedAt TEXT");
    // specs/platforms/platform-commission-line.md — operator-entered platform commission (€, TTC). Drives the
    // « total séjour − commission = net perçu » block on the fiche. NULL/0 on direct bookings. Distinct
    // from the accounting commission, which is still derived from `clientGrossAmount` (gross − net).
    if (!rcols.includes('platformCommissionAmount')) db.exec('ALTER TABLE reservations ADD COLUMN platformCommissionAmount REAL');
    // specs/platforms/platform-per-echeance-commission.md — the platform commission on the ACOMPTE (€, TTC). The
    // existing `platformCommissionAmount` now means the SOLDE commission; this one books on the deposit
    // entry. NULL/0 on direct / no-acompte. Idempotent ADD COLUMN.
    if (!rcols.includes('acompteCommissionAmount')) db.exec('ALTER TABLE reservations ADD COLUMN acompteCommissionAmount REAL');
    // specs/platforms/platform-payment-entry.md — platform-payment block: `platformGrossAmount` (the brut the guest
    // paid, pins the total séjour) + `platformPayoutAmount` (the bank transfer received, reconciliation
    // only). Both NULL on direct / unused.
    if (!rcols.includes('platformGrossAmount')) db.exec('ALTER TABLE reservations ADD COLUMN platformGrossAmount REAL');
    if (!rcols.includes('platformPayoutAmount')) db.exec('ALTER TABLE reservations ADD COLUMN platformPayoutAmount REAL');
    // 2026-09-11 — specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rules 2-3: the tourist tax the
    // platform keeps out of its payout, as the PLATFORM computed it. NULL (the state of every existing
    // row, no backfill) means the brut was typed tax-excluded — the convention of
    // platform-brut-excludes-offered-tourist-tax.md, which must keep computing to the cent.
    if (!rcols.includes('platformTouristTaxAmount')) db.exec('ALTER TABLE reservations ADD COLUMN platformTouristTaxAmount REAL');
    // specs/platforms/platform-host-statement-and-commission-vat.md rule 1 — the options of the platform's statement (€): the fiche's
    // option lines follow it on save (rule 2). NULL: statement not typed (every row before it, no check on history).
    if (!rcols.includes('platformOptionsAmount')) db.exec('ALTER TABLE reservations ADD COLUMN platformOptionsAmount REAL');
    // specs/accounting/reconciliation-assisted-matching.md rules 23-31 — what a platform keeps on a stay's payout for a
    // reason other than its commission or the tourist tax. `platformPenaltyAmount` is the sum of the lines
    // (€), kept in step by platformPenaltiesModel, so every reader of the stay's money already has it.
    if (!rcols.includes('platformPenaltyAmount')) db.exec('ALTER TABLE reservations ADD COLUMN platformPenaltyAmount REAL NOT NULL DEFAULT 0');
    db.exec(`
    CREATE TABLE IF NOT EXISTS reservation_platform_penalties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
      amountCents INTEGER NOT NULL CHECK (amountCents > 0),
      reason TEXT NOT NULL,
      penaltyDate TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'fiche',
      payoutAdjustedFrom REAL,
      payoutAdjustedTo REAL,
      commissionAdjustedFrom REAL,
      commissionAdjustedTo REAL,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      createdBy INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_platform_penalties_res ON reservation_platform_penalties (reservationId);
  `);
    // specs/site/public-online-payment.md §5 — set when a paid online full-payment was converted onto dates that
    // had become unavailable (the devis never blocked them). Drives the admin notification + the conflict
    // chip; NULL on every normal booking. Idempotent ADD COLUMN.
    if (!rcols.includes('bookingConflictAt')) db.exec('ALTER TABLE reservations ADD COLUMN bookingConflictAt TEXT');
    // specs/site/public-online-payment.md §7 — unguessable capability token minted per public devis. Required
    // (constant-time compared) on the public /pay and /status routes so the sequential row id alone can't
    // be enumerated to read another booking's recap or mint its payment link. NULL on non-public rows.
    if (!rcols.includes('publicToken')) db.exec('ALTER TABLE reservations ADD COLUMN publicToken TEXT');
    // specs/site/site-traffic-analytics.md §5 — where a website request came from, captured by the plugin
    // and classified by the server. NULL on every row that predates it or is not a website request.
    if (!rcols.includes('attributionChannel')) db.exec('ALTER TABLE reservations ADD COLUMN attributionChannel TEXT');
    if (!rcols.includes('attributionLabel')) db.exec('ALTER TABLE reservations ADD COLUMN attributionLabel TEXT');
    if (!rcols.includes('attribution')) db.exec('ALTER TABLE reservations ADD COLUMN attribution TEXT');
    if (!rcols.includes('attributionAt')) db.exec('ALTER TABLE reservations ADD COLUMN attributionAt TEXT');
    // specs/site/public-request-abuse-and-grouping.md §5 — `publicUpdatedAfterSendAt`: the guest changed a
    // website request the operator had already sent (rule 14), cleared by the operator's next save;
    // `operatorSeenAt`: the first time the operator opened the devis, so the 30-day purge of untouched
    // requests (rule 10) never deletes one somebody read. NULL on every existing row: an old request
    // counts as unread only while nothing else (status, edit, e-mail, payment) says it was handled.
    if (!rcols.includes('publicUpdatedAfterSendAt')) db.exec('ALTER TABLE reservations ADD COLUMN publicUpdatedAfterSendAt TEXT');
    if (!rcols.includes('operatorSeenAt')) db.exec('ALTER TABLE reservations ADD COLUMN operatorSeenAt TEXT');
    // specs/platforms/platform-extra-guest-complement.md §5 — the persons the platform billed, and the part of the
    // extra-guest supplement collected on arrival (real price, kept when offered). Reservations whose
    // brut is already entered take their current composition as the paid base: their totals do not move.
    if (!rcols.includes('platformPaidGuests')) {
      db.exec('ALTER TABLE reservations ADD COLUMN platformPaidGuests INTEGER');
      db.prepare(`
      UPDATE reservations
         SET platformPaidGuests = COALESCE(adults, 1) + COALESCE(teens, 0) + COALESCE(children, 0)
       WHERE platformGrossAmount IS NOT NULL AND LOWER(COALESCE(platform, 'direct')) <> 'direct'
    `).run();
    }
    if (!rcols.includes('extraGuestComplementSurcharge')) db.exec('ALTER TABLE reservations ADD COLUMN extraGuestComplementSurcharge REAL NOT NULL DEFAULT 0');
    if (!rcols.includes('extraGuestComplementCount')) db.exec('ALTER TABLE reservations ADD COLUMN extraGuestComplementCount INTEGER NOT NULL DEFAULT 0');
    // specs/tourist-tax/platform-added-guests-tourist-tax.md §5 — the adults the platform billed and the tourist tax
    // of the guests added since. Reservations whose brut is already entered take their current adults as
    // the paid base: their added tax is 0 and their totals do not move.
    if (!rcols.includes('platformPaidAdults')) {
      db.exec('ALTER TABLE reservations ADD COLUMN platformPaidAdults INTEGER');
      db.prepare(`
      UPDATE reservations
         SET platformPaidAdults = COALESCE(adults, 1)
       WHERE platformGrossAmount IS NOT NULL AND LOWER(COALESCE(platform, 'direct')) <> 'direct'
    `).run();
    }
    if (!rcols.includes('touristTaxAddedGuestsAmount')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxAddedGuestsAmount REAL NOT NULL DEFAULT 0');
    if (!rcols.includes('touristTaxAddedGuestsDeclaredAt')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxAddedGuestsDeclaredAt TEXT');
    // Rule 19 — the occupants the paid tax is priced on: the current party, so nothing moves. A stay that
    // already moved under v3.21.0 keeps the persons that release compared with, or its stored tax would.
    if (!rcols.includes('platformPaidOccupants')) {
      db.exec('ALTER TABLE reservations ADD COLUMN platformPaidOccupants INTEGER');
      db.prepare(`
      UPDATE reservations
         SET platformPaidOccupants = CASE
           WHEN platformPaidGuests IS NOT NULL
            AND (COALESCE(touristTaxAddedGuestsAmount, 0) > 0 OR COALESCE(platformPaidAdults, adults) <> adults)
           THEN platformPaidGuests
           ELSE COALESCE(adults, 1) + COALESCE(teens, 0) + COALESCE(children, 0)
         END
       WHERE platformGrossAmount IS NOT NULL AND LOWER(COALESCE(platform, 'direct')) <> 'direct'
    `).run();
    }
    // Rule 21 — the adults the stored amount is for. NULL is a row no release has priced since.
    if (!rcols.includes('touristTaxAddedGuestsAdults')) {
      db.exec('ALTER TABLE reservations ADD COLUMN touristTaxAddedGuestsAdults INTEGER');
      db.prepare(`
      UPDATE reservations
         SET touristTaxAddedGuestsAdults = MAX(0, COALESCE(adults, 1) - COALESCE(platformPaidAdults, adults, 1))
       WHERE COALESCE(touristTaxAddedGuestsAmount, 0) > 0
    `).run();
    }
    // Rule 20 — what the declared row held of the addition, written at the tick. NULL: ticked before this
    // column, the date test still decides.
    if (!rcols.includes('touristTaxDeclaredWithAddedAmount')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxDeclaredWithAddedAmount REAL');
    // specs/tourist-tax/tourist-tax-declared-checkbox.md rule 11 (D-L2-8) — the row the tick told the commune (JSON: persons, nights, rate, amount, and the
    // gross tax of the stay at that moment), so a tax that changes afterwards never reads as declared. NULL: ticked before, read as it always was.
    if (!rcols.includes('touristTaxDeclaredRow')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxDeclaredRow TEXT');
    // specs/tourist-tax/per-platform-tourist-tax-three-way.md rule 6 (D-L2-9) — the tourist-tax mode a platform stay's tax was collected under
    // ('owner' | 'platform' | 'platform_reversed'), frozen the moment its solde or complement is marked paid, or its tax is frozen or declared: a platform's
    // mode changed in Réglages applies to the stays not yet paid only. Stamped by the trigger below on every path; the backfill gives the stays already
    // paid the platform's mode of today, so nothing declared today moves. A direct stay has none (its tax is always ours).
    if (!rcols.includes('touristTaxModeSnapshot')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxModeSnapshot TEXT');
    // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 3 (D-L2-3, round 3 pass 3) — the party a platform stay's solde was paid for (adults, occupants),
    // stamped by the trigger below the moment the solde is marked paid. A platform that remits the tax itself and sold the stay WITHOUT a brut has no
    // `platformPaidAdults`; this is the sold party the guests added afterwards are compared with. A brut-less save never wipes it.
    if (!rcols.includes('touristTaxSoldAdults')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxSoldAdults INTEGER');
    if (!rcols.includes('touristTaxSoldOccupants')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxSoldOccupants INTEGER');
    // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 34 (round 4 second pass, tourist-tax-e8) — the tax of the party the platform SOLD, frozen on the base
    // it was sold on (JSON `{ total, adults, occupants, brut }`), refreshed by every save that still holds the sold party and read once the party moved.
    if (!rcols.includes('touristTaxSoldParty')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxSoldParty TEXT');
    // specs/payments/quote-full-or-installments.md rule 8 — the payment offer last printed or sent on a devis (JSON), so a re-priced devis is told apart from the one the guest holds.
    if (!rcols.includes('quoteOfferSnapshot')) db.exec('ALTER TABLE reservations ADD COLUMN quoteOfferSnapshot TEXT');
    require('../../domains/pricing/utils/touristTaxModeSnapshot').runModeSnapshotMigration(db);
    // Rule 22 — stamped in the statement that flips complementPaid, whatever the payment path.
    db.exec(`
    CREATE TRIGGER IF NOT EXISTS reservations_clear_added_guests_declared
    AFTER UPDATE OF complementPaid ON reservations
    WHEN COALESCE(NEW.complementPaid, 0) = 0 AND OLD.complementPaid = 1
    BEGIN UPDATE reservations SET touristTaxAddedGuestsDeclaredAt = NULL WHERE id = NEW.id; END;
  `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_reservations_attribution_channel ON reservations(attributionChannel)');
  }
  // PWA Web Push (specs/guest-app/pwa-push-notifications.md §5): per-(user,device) subscriptions + per-user prefs.
  db.exec(`
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    createdAt TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS user_push_prefs (
    userId INTEGER PRIMARY KEY,
    newReservation INTEGER NOT NULL DEFAULT 1,
    arrivals INTEGER NOT NULL DEFAULT 1,
    departures INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
  );
`);
  // Breakfast serving-time push preference (specs/sas/sas-breakfast-bread-and-push.md rule 6). Default ON,
  // like the other channels.
  {
    const pcols = db.prepare('PRAGMA table_info(user_push_prefs)').all().map((c) => c.name);
    if (!pcols.includes('breakfast')) db.exec('ALTER TABLE user_push_prefs ADD COLUMN breakfast INTEGER NOT NULL DEFAULT 1');
  }
  // Domain gate/access code shown on the arrival SAS (global — one code for the whole domain).
  {
    const scols = db.prepare('PRAGMA table_info(app_settings)').all().map((c) => c.name);
    if (!scols.includes('portalCode')) db.exec("ALTER TABLE app_settings ADD COLUMN portalCode TEXT DEFAULT ''");
    // Météo-France Vigilance API key (specs/guest-app/checkin-weather-alerts.md §5). Operator-configured secret,
    // AES-256-GCM encrypted at rest (settingsModel.ENCRYPTED_COLUMNS). Empty → the weather-alert feature
    // is inert (no page, no error).
    if (!scols.includes('meteoFranceApiKeyEncrypted')) db.exec("ALTER TABLE app_settings ADD COLUMN meteoFranceApiKeyEncrypted TEXT DEFAULT ''");
  }

  // Neat cancellation-insurance integration (specs/plugins/neat-cancellation-insurance-subscription.md §5).
  // Connection + contract choice + field mapping live in app_settings; the secret is AES-256-GCM
  // encrypted at rest (settingsModel.ENCRYPTED_COLUMNS). Empty credentials → the feature is inert.
  {
    const scols = db.prepare('PRAGMA table_info(app_settings)').all().map((c) => c.name);
    const addNeat = (col, sql) => { if (!scols.includes(col)) db.exec(sql); };
    addNeat('neatEnvironment', "ALTER TABLE app_settings ADD COLUMN neatEnvironment TEXT NOT NULL DEFAULT 'staging'");
    addNeat('neatClientId', "ALTER TABLE app_settings ADD COLUMN neatClientId TEXT DEFAULT ''");
    addNeat('neatClientSecretEncrypted', "ALTER TABLE app_settings ADD COLUMN neatClientSecretEncrypted TEXT DEFAULT ''");
    addNeat('neatSalesChannelId', "ALTER TABLE app_settings ADD COLUMN neatSalesChannelId TEXT DEFAULT ''");
    addNeat('neatSalesChannelLabel', "ALTER TABLE app_settings ADD COLUMN neatSalesChannelLabel TEXT DEFAULT ''");
    addNeat('neatContractId', "ALTER TABLE app_settings ADD COLUMN neatContractId TEXT DEFAULT ''");
    addNeat('neatContractLabel', "ALTER TABLE app_settings ADD COLUMN neatContractLabel TEXT DEFAULT ''");
    addNeat('neatPaymentMethodId', "ALTER TABLE app_settings ADD COLUMN neatPaymentMethodId TEXT DEFAULT ''");
    addNeat('neatPaymentMethodKind', "ALTER TABLE app_settings ADD COLUMN neatPaymentMethodKind TEXT DEFAULT ''");
    addNeat('neatPaymentMethodLabel', "ALTER TABLE app_settings ADD COLUMN neatPaymentMethodLabel TEXT DEFAULT ''");
    addNeat('neatFieldMappingJson', "ALTER TABLE app_settings ADD COLUMN neatFieldMappingJson TEXT DEFAULT ''");
    // Flattened serviceFields of the chosen contract, cached at selection time so the worker and the
    // pricing path build payloads without a discovery round-trip.
    addNeat('neatContractFieldsJson', "ALTER TABLE app_settings ADD COLUMN neatContractFieldsJson TEXT DEFAULT ''");
    // Guest price = ceil(premium × (1 + neatMarginPercent/100)) — NULL/'' = Neat pricing inactive
    // (rule 13); the static Options tariff then applies as before.
    addNeat('neatMarginPercent', 'ALTER TABLE app_settings ADD COLUMN neatMarginPercent REAL DEFAULT NULL');
  }
  // « Souscriptions Neat » push preference (rule 11). Default ON, like the other channels.
  {
    const pcols = db.prepare('PRAGMA table_info(user_push_prefs)').all().map((c) => c.name);
    if (!pcols.includes('neat')) db.exec('ALTER TABLE user_push_prefs ADD COLUMN neat INTEGER NOT NULL DEFAULT 1');
  }
  // The push channels of the plugins (specs/platforms/platform-settings-relay-and-review.md rule 8): their toggles
  // live in a table of their own; the `neat` column above is only read once, by the migration.
  {
    const { applyPushChannelPrefsSchema, runPushChannelPrefsMigration } = require('../pushChannelPrefsMigration');
    applyPushChannelPrefsSchema(db);
    if (process.env.SKIP_MIGRATIONS !== 'true') runPushChannelPrefsMigration(db);
  }
  // The two Neat tables are the `neat` plugin's (specs/plugins/plugins-phase-3b-neat.md rule 11): its migration
  // `tables_v1` creates them, and keeps an existing database's rows.

  // specs/platforms/lodgify-decommission.md §5 — Booking.com feed echo filter and Lodgify takeover:
  //   - ical_export_ranges      the ranges each property's export last published (snapshot);
  //   - ical_export_tombstones  ranges that left the export, covering Booking's echo for 72 h;
  //   - ical_superseded_events  a retired source's UIDs taken over by a native feed, so that source
  //                             never re-imports them while it is still active.
  db.exec(`
  CREATE TABLE IF NOT EXISTS ical_export_ranges (
      propertyId INTEGER NOT NULL,
      startDate TEXT NOT NULL,
      endDate TEXT NOT NULL,
      PRIMARY KEY (propertyId, startDate, endDate)
    );

  CREATE TABLE IF NOT EXISTS ical_export_tombstones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      propertyId INTEGER NOT NULL,
      startDate TEXT NOT NULL,
      endDate TEXT NOT NULL,
      removedAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

  CREATE INDEX IF NOT EXISTS idx_ical_export_tombstones_property ON ical_export_tombstones(propertyId, removedAt);

  CREATE TABLE IF NOT EXISTS ical_superseded_events (
      sourceId INTEGER NOT NULL,
      eventUid TEXT NOT NULL,
      reservationId INTEGER NOT NULL,
      supersededBySourceId INTEGER NOT NULL,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (sourceId, eventUid)
    );
`);

  // specs/platforms/lodgify-decommission.md §3 rule 14 — the iCal source that owned an exported range, so a
  // Booking source never mistakes its own re-booked stay for an echo of its own tombstone. NULL (every
  // row written before this) covers every source, as before.
  for (const table of ['ical_export_ranges', 'ical_export_tombstones']) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes('sourceIcalSourceId')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN sourceIcalSourceId INTEGER`);
    }
  }

  // Data repair (specs/linen/sas-bath-linen-ghost-line.md §3 rule 3): erase the billing lines the removed
  // « linge de toilette réglé en fin de séjour » flow left in the end-of-stay complement. Naturally
  // idempotent (a filter — once dropped, nothing matches), so it needs no `migrations` guard and keeps
  // covering any row restored from an old backup.
  {
    const { repairBathLinenGhosts } = require('../complementDataRepairs');
    const repaired = repairBathLinenGhosts(db);
    if (repaired.length > 0) {
      console.log(`[migration:bath-linen-ghost] dropped the ghost line on reservation(s) ${repaired.join(', ')}`);
    }
  }

  // Data repair (specs/sas/frozen-complement-trusts-client.md §3 rule 3): a collected arrival complement
  // that absorbed a later mid-stay sale is reduced by the part the end-of-stay complement already bills.
  // ONE-SHOT — guarded by the `migrations` table: the correction subtracts, so re-running it would keep
  // eating into the amount. The write-path fix (reservationsController.update) is what prevents new ones.
  {
    const migrationName = 'frozen_complement_midstay_repair_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { repairFrozenComplements } = require('../complementDataRepairs');
      const repaired = repairFrozenComplements(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      if (repaired.length > 0) {
        console.log(`[migration:frozen-complement] corrected the collected complement on reservation(s) ${repaired.join(', ')}`);
      }
    }
  }

  // Data repair (specs/sas/arrival-moment-is-the-check-in.md rule 3, amended by pricing-components rules 102 and 103 b): drop the arrival-extras
  // baselines of stays the stay clock has not started, where nobody has checked in and nothing has been collected yet. Those stays are still
  // pre-arrival, so an extra added to them belongs to the arrival complement — with a stale baseline in place it was billed at check-out
  // instead, and listed twice. A clock-started stay keeps the baseline rule 102 laid, and a baseline that carved a line out to the departure
  // stays. Naturally idempotent (a filter), and money-safe by construction: a stay that collected any complement is excluded.
  {
    const { clearPreArrivalBaselines } = require('../complementDataRepairs');
    const cleared = clearPreArrivalBaselines(db);
    if (cleared.length > 0) {
      console.log(`[migration:arrival-baseline] cleared ${cleared.length} baseline(s) pinned before any check-in`);
    }
  }

  // Data repair (specs/accounting/legacy-net-solde-schedule-repair.md): reservations from the « solde = net » era
  // stored the échéance NET of the platform commission while also carrying that commission, so every
  // reader that nets it out deducted it twice — the fiche read « encaissé 812 € » where the bank and
  // the journal both said 903 €. Each bucket gets its own commission added back, which makes the
  // schedule sum to `finalPrice + taxe` again; the accounting export's gross-up branch then stops
  // firing on those rows and produces exactly the same journal as before.
  // ONE-SHOT — guarded by the `migrations` table: the correction adds, and the shape it keys on is a
  // fingerprint, not an invariant. The write path has stored gross échéances since
  // specs/platforms/platform-per-echeance-commission.md, so no new row can take this shape.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'legacy_net_solde_schedule_repair_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runLegacyNetSoldeRepair } = require('../legacyNetSoldeRepair');
      const tx = db.transaction(() => {
        const { ids, skipped } = runLegacyNetSoldeRepair(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        return { ids, skipped };
      });
      const { ids, skipped } = tx();
      if (ids.length > 0) {
        console.log(`[migration:legacy-net-solde] regrossed the schedule of reservation(s) ${ids.join(', ')}`);
      }
      if (skipped.length > 0) {
        console.log(`[migration:legacy-net-solde] left reservation(s) ${skipped.join(', ')} untouched (commission with no bucket to ride on)`);
      }
    }
  }

  // ONE-SHOT — specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 13. Pins the tourist tax of
  // every stay whose tax is already collected or already declared, together with the base and divisor
  // that produced it, before the new base rules start applying. Bookings still to be collected are
  // deliberately left live so the guest is charged what the commune's form computes.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'tourist_tax_freeze_backfill_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runTouristTaxFreezeBackfill } = require('../touristTaxFreezeBackfill');
      const tx = db.transaction(() => {
        const result = runTouristTaxFreezeBackfill(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        return result;
      });
      const { frozen, leftLive } = tx();
      console.log(`[migration:tourist-tax-freeze] froze ${frozen.length} collected/declared reservation(s); left ${leftLive.length} still-collectable one(s) live`);
    }
  }
}

module.exports = { run: runArrivalDepartureSas };
