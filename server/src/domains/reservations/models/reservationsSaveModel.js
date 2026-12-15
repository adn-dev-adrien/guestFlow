/**
 * Writes of a reservation row and its lines: insert, update, options / nights / resources, removal,
 * cancellation, history and payment-alert fields.
 * Part of the reservations model (specs/tech/architecture-boundaries.md rule 9): SQL and statements moved verbatim from
 * the former single factory; `ctx` carries the database and the helpers of the parts built before this one.
 */

const syncAllocations = (...args) => paymentsPort.syncStayAllocations(...args);
const paymentsPort = require('../ports/payments');
const { capitalizeFirst } = require('../../../shared/textFormatters');
const { formatPlatformName } = require('../../catalogue/utils/platformNameFormat');
const { writeTouristTaxSnapshot } = require('../../pricing/utils/touristTaxFreeze');
const { notDepartureCharge } = require('../utils/departureChargeLines');
const { stampComplementPaidSplit } = require('../utils/complementPaidSplit');
const { settleTaxFall } = require('../../pricing/utils/touristTaxFallBooking');
const { carriesMoney, cautionBlocker, MONEY_MESSAGE } = require('../../clients/utils/deletionGuard');
const { roundMoneyStrict } = require('../../../shared/money');
const { markReadsSaleLines } = require('../utils/saleLinesReaders');
const { storedCommission, storedDepositDueDate } = require('./reservationsModelShared');

function build(ctx) {
  const { bookingLines, database, hadStayDiscount, model, persistBreakfastTime, persistComplementOverrides, persistDiscountTarget, persistEmailLanguage, persistExtraGuestComplement, persistReservationNumber, persistSaleFigures, persistStayDiscount, persistStayLines } = ctx;

  return {
    // ── Writes ───────────────────────────────────────────────────────────
    addHistoryEntry(reservationId, eventType, changes) {
      database.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)')
        .run(reservationId, eventType, JSON.stringify(changes || []));
    },
    insertReservation(payload, quote, nightBlocks) {
      const { propertyId, clientId, startDate, endDate, adults, children, teens, babies,
        singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, platform, customPrice,
        depositDueDate, balanceDueDate, notes, cautionAmount, extraGuestSurchargeOffered,
        clientGrossAmount, platformCommissionAmount, acompteCommissionAmount, platformGrossAmount, platformPayoutAmount,
        platformTouristTaxAmount,
        depositDisabled, touristTaxInComplement, depositAmountOverride,
        complementAmountOverride, endOfStayComplementAmountOverride } = payload;
      // specs/platforms/normalize-platform-names.md §3.2 rule 9 — `reservations.platform` is normalized
      // to UpperCamelCase here so direct DB queries (`SELECT DISTINCT platform`) yield a
      // case-uniform set. The 'direct' enum stays lowercase (formatPlatformName preserves it).
      const platformNormalized = formatPlatformName(platform) || 'direct';
      // accounting-platform-commission-and-no-deposit.md §3.2 rule 24: `clientGrossAmount`
      // is populated on every reservation now. For platforms = the operator-typed gross;
      // for directs = `finalPrice` (since gross === net trivially). This homogenises the
      // shape so the accounting engine doesn't have to special-case NULLs.
      const platformIsNonDirect = String(platformNormalized).toLowerCase() !== 'direct';
      const grossForPlatform = platformIsNonDirect
        ? (clientGrossAmount != null && clientGrossAmount !== '' ? Number(clientGrossAmount) : null)
        : Number(quote.finalPrice || 0);
      // specs/platforms/platform-commission-line.md — operator-entered platform commission (€), clamped ≥ 0.
      // NULL on direct bookings (no commission). Drives the fiche « net perçu » only; the accounting
      // commission stays derived from `clientGrossAmount`.
      const platformCommissionForStore = platformIsNonDirect
        ? (platformCommissionAmount != null && platformCommissionAmount !== '' ? storedCommission(platformCommissionAmount, quote.platformCommissionAmount) : null)
        : null;
      // specs/platforms/platform-per-echeance-commission.md — the acompte commission (€, ≥ 0, NULL on direct).
      const acompteCommissionForStore = platformIsNonDirect
        ? (acompteCommissionAmount != null && acompteCommissionAmount !== '' ? storedCommission(acompteCommissionAmount, quote.acompteCommissionAmount) : null)
        : null;
      // specs/platforms/platform-payment-entry.md — brut (pins the total) + virement (reconciliation), ≥ 0, NULL on direct.
      const platformGrossForStore = platformIsNonDirect
        ? (platformGrossAmount != null && platformGrossAmount !== '' ? Math.max(0, Number(platformGrossAmount)) : null)
        : null;
      const platformPayoutForStore = platformIsNonDirect
        ? (platformPayoutAmount != null && platformPayoutAmount !== '' ? Math.max(0, Number(platformPayoutAmount)) : null)
        : null;
      // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rules 3 + 18 — the tourist tax the platform
      // withheld (€, ≥ 0, NULL on direct). NULL is meaningful: it says the brut is tax-excluded.
      const platformTouristTaxForStore = platformIsNonDirect
        ? (platformTouristTaxAmount != null && platformTouristTaxAmount !== '' ? Math.max(0, Number(platformTouristTaxAmount)) : null)
        : null;
      const result = database.prepare(`
        INSERT INTO reservations (propertyId, clientId, startDate, endDate, adults, children, teens, babies,
          singleBeds, doubleBeds, babyBeds,
          checkInTime, checkOutTime,
          platform, totalPrice, touristTaxRate, touristTaxTotal, discountPercent, customPrice, finalPrice, depositAmount, depositDueDate,
          balanceAmount, balanceDueDate, sourceType, sourcePlatformKey, sourceIcalSourceId, sourceIcalEventUid, icalSyncLocked,
          notes, cautionAmount, extraGuestSurchargeOffered, blocksPreviousNight, blocksNextNight, clientGrossAmount,
          depositDisabled, touristTaxInComplement, depositAmountOverride, platformCommissionAmount, acompteCommissionAmount, platformGrossAmount, platformPayoutAmount,
          platformTouristTaxAmount,
          tariffSnapshot, complementAmount)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', NULL, NULL, NULL, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        propertyId, clientId, startDate, endDate, adults || 1, children || 0, teens || 0, babies || 0,
        singleBeds ?? null, doubleBeds ?? null, babyBeds ?? null,
        checkInTime || '15:00', checkOutTime || '10:00',
        platformNormalized, quote.totalPrice, quote.touristTaxRate || 0, quote.touristTaxTotal || 0, quote.discountPercent || 0,
        customPrice !== undefined && customPrice !== null && customPrice !== '' ? Number(customPrice) : null,
        quote.finalPrice,
        quote.depositAmount || 0, storedDepositDueDate(quote, depositDueDate), quote.balanceAmount || 0, quote.balanceDueDate || balanceDueDate || null, capitalizeFirst(notes),
        cautionAmount || 0,
        extraGuestSurchargeOffered ? 1 : 0,
        nightBlocks.blocksPreviousNight,
        nightBlocks.blocksNextNight,
        grossForPlatform,
        depositDisabled ? 1 : 0,
        touristTaxInComplement ? 1 : 0,
        depositAmountOverride === undefined || depositAmountOverride === null || depositAmountOverride === '' ? null : Number(depositAmountOverride),
        platformCommissionForStore,
        acompteCommissionForStore,
        platformGrossForStore,
        platformPayoutForStore,
        platformTouristTaxForStore,
        // specs/pricing/tariff-recipes.md §3.2 rule 12bis — the tariff this reservation is SOLD under.
        // Written once, at creation, and replayed by every later save so a recipe change never
        // re-prices what is already in the database.
        quote.tariffSnapshot ? JSON.stringify(quote.tariffSnapshot) : null,
        // specs/sas/force-item-to-complement.md rule 18 — the arrival complement the engine priced. Left
        // out of this INSERT until the 2026-10-27 review, so a stay created with a line routed to the
        // complement read « Rien à percevoir » at the SAS until its first re-save.
        Number(quote.complementAmount || 0),
      );
      markReadsSaleLines(database, result.lastInsertRowid);
      persistBreakfastTime(result.lastInsertRowid, payload);
      persistDiscountTarget(result.lastInsertRowid, payload);
      persistStayDiscount(result.lastInsertRowid, payload, quote);
      persistExtraGuestComplement(result.lastInsertRowid, quote);
      persistSaleFigures(result.lastInsertRowid, quote);
      persistReservationNumber(result.lastInsertRowid, payload);
      persistStayLines(result.lastInsertRowid, quote);
      persistEmailLanguage(result.lastInsertRowid, payload);
      persistComplementOverrides(result.lastInsertRowid, { complementAmountOverride, endOfStayComplementAmountOverride });
      // specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 12 — the base and divisor behind the
      // amount just written, so a line that later freezes can still explain itself.
      writeTouristTaxSnapshot(database, result.lastInsertRowid, quote);
      return result.lastInsertRowid;
    },
    // specs/pricing/tariff-recipes.md §3 rule 62 — the snapshot a save priced with becomes the stored one,
    // so the nights it added and the reprice of a moved arrival carry their season into the next save.
    // The engine already wrote the sold property-level half (tiers verbatim, rule 67) and the sold
    // free-unit grants (rule 66) into it: nothing is merged here.
    refreshTariffSnapshot(reservationId, snapshot) {
      if (!snapshot) return;
      database.prepare('UPDATE reservations SET tariffSnapshot = ? WHERE id = ?').run(JSON.stringify(snapshot), reservationId);
    },
    /**
     * specs/sas/arrival-sas-rework.md rules 27-28 — the composition the guest entered in Mon séjour, written exactly as the arrival SAS commit does
     * (the hour on the stay AND on the breakfast occurrences, the counts, the bread) and stamped `breakfastComposedAt` so the SAS defaults no longer
     * overwrite it. One per stay: a later order replaces it.
     */
    writeBreakfastComposition(reservationId, {
      time, coffee, tea, chocolate, milk, pastries, cereals, bread, note,
    }) {
      const whole = (v) => Math.max(0, Math.round(Number(v) || 0));
      const half = (v) => Math.max(0, Math.round((Number(v) || 0) * 2) / 2);
      database.transaction(() => {
        persistBreakfastTime(reservationId, { breakfastTime: time });
        database.prepare(`UPDATE reservations SET
            breakfastCoffee = ?, breakfastTea = ?, breakfastChocolate = ?, breakfastMilk = ?,
            breakfastPastries = ?, breakfastCereals = ?, breakfastBread = ?, breakfastNote = ?,
            breakfastComposedAt = datetime('now'), updatedAt = datetime('now') WHERE id = ?`)
          .run(whole(coffee), whole(tea), whole(chocolate), whole(milk), whole(pastries), whole(cereals), half(bread), (note && String(note).trim()) || null, reservationId);
      })();
    },
    // specs/platforms/platform-host-statement-and-commission-vat.md rule 1 — the options of the platform's statement, NULL when not typed
    // and on a direct stay. Written by the save right after the row, in the same transaction.
    storePlatformOptionsAmount(reservationId, amount) {
      const row = database.prepare('SELECT platform FROM reservations WHERE id = ?').get(reservationId);
      const platformIsNonDirect = row && String(formatPlatformName(row.platform) || 'direct').toLowerCase() !== 'direct';
      const value = platformIsNonDirect && amount != null && amount !== '' && Number.isFinite(Number(amount))
        ? Math.max(0, roundMoneyStrict(Number(amount))) : null;
      database.prepare('UPDATE reservations SET platformOptionsAmount = ? WHERE id = ?').run(value, reservationId);
    },
    updateReservation(reservationId, payload, quote, nightBlocks, nextIcalSyncLocked, { keepPricing = false, stayPinned = false } = {}) {
      const { propertyId, clientId, startDate, endDate, adults, children, teens, babies,
        singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, platform, customPrice,
        depositDueDate, depositPaid, depositPaidDate, balanceDueDate, balancePaid, balancePaidDate, notes,
        cautionAmount, cautionReceived, cautionReceivedDate, cautionReturned, cautionReturnedDate,
        extraGuestSurchargeOffered, clientGrossAmount, platformCommissionAmount, acompteCommissionAmount, platformGrossAmount, platformPayoutAmount,
        platformTouristTaxAmount,
        complementPaid, complementPaidDate,
        depositDisabled, touristTaxInComplement, depositAmountOverride,
        complementAmountOverride, endOfStayComplementAmountOverride } = payload;
      // specs/platforms/normalize-platform-names.md §3.2 rule 9 — same canonicalization as insertReservation.
      const platformNormalized = formatPlatformName(platform) || 'direct';
      const platformIsNonDirect = String(platformNormalized).toLowerCase() !== 'direct';
      // specs/accounting/accounting-books-the-money-collected.md rule 4, reading of 2026-11-05 (audit R22-1 of the reservations
      // slice) — no client sends this retired field and the export still books a legacy stay from it: a save that does not
      // carry a number keeps what the platform stay stored. What a direct stay stored is its own total, not a gross.
      const storedGross = database.prepare('SELECT platform, clientGrossAmount FROM reservations WHERE id = ?').get(reservationId);
      const storedGrossOfPlatform = storedGross && String(storedGross.platform || 'direct').toLowerCase() !== 'direct' ? storedGross.clientGrossAmount : null;
      const grossForPlatform = platformIsNonDirect
        ? (clientGrossAmount != null && clientGrossAmount !== '' ? Number(clientGrossAmount) : storedGrossOfPlatform)
        : Number(quote.finalPrice || 0);
      // specs/platforms/platform-commission-line.md — operator-entered platform commission (€), clamped ≥ 0; NULL on direct.
      const platformCommissionForStore = platformIsNonDirect
        ? (platformCommissionAmount != null && platformCommissionAmount !== '' ? storedCommission(platformCommissionAmount, quote.platformCommissionAmount) : null)
        : null;
      // specs/platforms/platform-per-echeance-commission.md — the acompte commission (€, ≥ 0, NULL on direct).
      const acompteCommissionForStore = platformIsNonDirect
        ? (acompteCommissionAmount != null && acompteCommissionAmount !== '' ? storedCommission(acompteCommissionAmount, quote.acompteCommissionAmount) : null)
        : null;
      // specs/platforms/platform-payment-entry.md — brut (pins the total) + virement (reconciliation), ≥ 0, NULL on direct.
      const platformGrossForStore = platformIsNonDirect
        ? (platformGrossAmount != null && platformGrossAmount !== '' ? Math.max(0, Number(platformGrossAmount)) : null)
        : null;
      const platformPayoutForStore = platformIsNonDirect
        ? (platformPayoutAmount != null && platformPayoutAmount !== '' ? Math.max(0, Number(platformPayoutAmount)) : null)
        : null;
      // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rules 3 + 18 — the tourist tax the platform
      // withheld (€, ≥ 0, NULL on direct, which is also what a switch to direct writes back).
      const platformTouristTaxForStore = platformIsNonDirect
        ? (platformTouristTaxAmount != null && platformTouristTaxAmount !== '' ? Math.max(0, Number(platformTouristTaxAmount)) : null)
        : null;
      // Rule 15 — read the stay flags BEFORE they are overwritten, so the SAS ownership markers are
      // released on a real flip and only on a real flip.
      const beforeStay = database.prepare('SELECT depositPaid, balancePaid, complementPaid, platformGrossAmount, platformPayoutAmount, platformTouristTaxAmount, platformCommissionAmount, touristTaxTotal FROM reservations WHERE id = ?').get(reservationId) || {};
      database.prepare(`
        UPDATE reservations SET propertyId=?, clientId=?, startDate=?, endDate=?, adults=?, children=?, teens=?, babies=?,
          singleBeds=?, doubleBeds=?, babyBeds=?,
          checkInTime=?, checkOutTime=?,
          platform=?, totalPrice=?, touristTaxRate=?, touristTaxTotal=?, discountPercent=?, customPrice=?, finalPrice=?, depositAmount=?, depositDueDate=?,
          depositPaid=?, depositPaidDate=?, balanceAmount=?, balanceDueDate=?, balancePaid=?, balancePaidDate=?,
          complementAmount=?, complementPaid=?, complementPaidDate=?, notes=?,
          cautionAmount=?, cautionReceived=?, cautionReceivedDate=?, cautionReturned=?, cautionReturnedDate=?, extraGuestSurchargeOffered=?, icalSyncLocked=?,
          blocksPreviousNight=?, blocksNextNight=?, clientGrossAmount=?,
          depositDisabled=?, touristTaxInComplement=?, depositAmountOverride=?, platformCommissionAmount=?,
          acompteCommissionAmount=?, platformGrossAmount=?, platformPayoutAmount=?,
          platformTouristTaxAmount=?,
          updatedAt=datetime('now')
        WHERE id=?
      `).run(
        propertyId, clientId, startDate, endDate, adults || 1, children || 0, teens || 0, babies || 0,
        singleBeds ?? null, doubleBeds ?? null, babyBeds ?? null,
        checkInTime || '15:00', checkOutTime || '10:00',
        platformNormalized, quote.totalPrice, quote.touristTaxRate || 0, quote.touristTaxTotal || 0, quote.discountPercent || 0,
        customPrice !== undefined && customPrice !== null && customPrice !== '' ? Number(customPrice) : null,
        quote.finalPrice,
        quote.depositAmount || 0, storedDepositDueDate(quote, depositDueDate),
        depositPaid ? 1 : 0, depositPaid ? (depositPaidDate || null) : null,
        quote.balanceAmount || 0, quote.balanceDueDate || balanceDueDate || null,
        balancePaid ? 1 : 0, balancePaid ? (balancePaidDate || null) : null,
        Number(quote.complementAmount || 0), complementPaid ? 1 : 0, complementPaid ? (complementPaidDate || null) : null,
        capitalizeFirst(notes),
        cautionAmount || 0, cautionReceived ? 1 : 0, cautionReceivedDate || null,
        cautionReturned ? 1 : 0, cautionReturnedDate || null, extraGuestSurchargeOffered ? 1 : 0, nextIcalSyncLocked,
        nightBlocks.blocksPreviousNight, nightBlocks.blocksNextNight, grossForPlatform,
        depositDisabled ? 1 : 0,
        touristTaxInComplement ? 1 : 0,
        depositAmountOverride === undefined || depositAmountOverride === null || depositAmountOverride === '' ? null : Number(depositAmountOverride),
        platformCommissionForStore,
        acompteCommissionForStore,
        platformGrossForStore,
        platformPayoutForStore,
        platformTouristTaxForStore,
        reservationId,
      );
      // specs/platforms/ical-date-change-auto-approval.md rule 12 — a platform amount saved with a new value closes the stay's « Montants à mettre à jour ».
      const sameAmount = (before, after) => (before == null ? null : Number(before)) === (after == null ? null : Number(after));
      if (!sameAmount(beforeStay.platformGrossAmount, platformGrossForStore) || !sameAmount(beforeStay.platformPayoutAmount, platformPayoutForStore)
        || !sameAmount(beforeStay.platformTouristTaxAmount, platformTouristTaxForStore) || !sameAmount(beforeStay.platformCommissionAmount, platformCommissionForStore)) {
        require('../ports/calendar').closeAmountsEntry(database, reservationId);
      }
      persistBreakfastTime(reservationId, payload);
      persistDiscountTarget(reservationId, payload);
      // `stayPinned` (specs/pricing/pricing-components.md rule 30): a sale writes its lines and the money they move; the stay's own records stay as stored.
      // The stay discount is a stay figure the gesture moves (devis-discount-line §10 rule 7): its amount, its shares and « Hébergement » follow the quote
      // whenever the stay has (or had) one, even under `stayPinned`.
      const writesStay = !keepPricing && !stayPinned;
      const writesDiscount = writesStay || (!keepPricing && Boolean(quote && quote.stayDiscount || hadStayDiscount(reservationId)));
      persistStayDiscount(reservationId, payload, writesDiscount ? quote : null);
      if (writesStay) persistExtraGuestComplement(reservationId, quote, { complementPaid: Boolean(complementPaid) });
      if (writesStay) persistSaleFigures(reservationId, quote);
      persistReservationNumber(reservationId, payload);
      if (writesDiscount) persistStayLines(reservationId, quote, { journal: true });
      persistEmailLanguage(reservationId, payload);
      persistComplementOverrides(reservationId, { complementAmountOverride, endOfStayComplementAmountOverride });
      // Rule 12 — written AFTER the payment flags above, so a save that collects the instalment
      // carrying the tax stamps the freeze in the same breath.
      if (writesStay) writeTouristTaxSnapshot(database, reservationId, quote);
      if (Number(beforeStay.depositPaid || 0) !== (depositPaid ? 1 : 0)) model.releaseStayBucket(reservationId, 'deposit');
      if (Number(beforeStay.balancePaid || 0) !== (balancePaid ? 1 : 0)) model.releaseStayBucket(reservationId, 'balance');
      // Same ownership release for the complement (specs/payments/single-payment-at-check-in.md rules 8-9):
      // a full fiche save that flips it dissolves the single payment that named it.
      if (Number(beforeStay.complementPaid || 0) !== (complementPaid ? 1 : 0)) model.releaseComplementBucket(reservationId);
      if (Number(beforeStay.complementPaid || 0) !== 1 && complementPaid) stampComplementPaidSplit(database, reservationId);
      // Rule 19 (D-L2-12) — a tax that fell, or the entry that carried the fall gone, is settled the day of the save (idempotent).
      // A tax that rose is settled once the end-of-stay complement that may carry it is synced (the controller's save, right after).
      if (writesStay) settleTaxFall(database, reservationId, { rises: false });
    },
    // `inComplement` is carried on every write, authoritative as resolved by the pricing engine
    // (specs/sas/force-extras-complement-on-platform.md §3): the engine applies the platform default
    // for unflagged lines AND honours an explicit operator override, so the model trusts the value
    // verbatim — no second-guessing here. `acompteContribTtc`/`soldeContribTtc` are owned by the
    // payment-flip code path (`updatePayment` → `captureContribsOnFlip`); regular saves preserve
    // them by passing through the values the engine returned. Lines in Complément (`inComplement = 1`)
    // always get NULL contribs — they live 100 % in the Complément entry, never in Acompte/Solde.
    // The four line tables are written by ONE module, shared with `devisModel`
    // (specs/devis/devis-extras-parity-and-price-lock.md §4.1): a devis and a reservation store their lines in
    // the same children, so a new column must land on both sides at once or not at all.
    replaceOptions(reservationId, optionLines) {
      bookingLines.replaceOptions(reservationId, optionLines);
    },
    insertOptions(reservationId, optionLines, sasOriginIds = []) {
      bookingLines.insertOptions(reservationId, optionLines, sasOriginIds);
    },
    // The stored custom lines as { id, description, lineId }: what a text-only save compares the posted names to (`lineId` null on a schema
    // without it).
    customOptionTexts(reservationId) {
      return database.prepare(`SELECT * FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(database)}`).all(reservationId)
        .map((row) => ({ id: row.id, description: row.description, lineId: row.lineId ?? null }));
    },
    // A text-only save: the new names, nothing else on the lines moves (ids and amounts stay).
    renameCustomOptions(reservationId, renames) {
      const rename = database.prepare('UPDATE reservation_custom_options SET description = ? WHERE id = ? AND reservationId = ?');
      for (const { id, to } of renames) rename.run(to, id, reservationId);
    },
    deleteCustomOptions(reservationId) {
      return bookingLines.deleteCustomOptions(reservationId);
    },
    sasOriginCustomLabels(reservationId) {
      return bookingLines.sasOriginCustomLabels(reservationId);
    },
    insertCustomOptions(reservationId, optionLines, sasOriginLabels = [], carried = []) {
      bookingLines.insertCustomOptions(reservationId, optionLines, sasOriginLabels, carried);
    },
    replaceNights(reservationId, nightlyBreakdown) {
      bookingLines.replaceNights(reservationId, nightlyBreakdown);
    },
    insertNights(reservationId, nightlyBreakdown) {
      bookingLines.insertNights(reservationId, nightlyBreakdown);
    },
    deleteResources(reservationId, postedLines) {
      return bookingLines.deleteResources(reservationId, postedLines);
    },
    insertResourceLine(reservationId, rr, unitPrice, qty, priceType, carried = null) {
      bookingLines.insertResourceLine(reservationId, rr, unitPrice, qty, priceType, carried);
    },
    updatePaymentField(sql, ...params) {
      database.prepare(sql).run(...params);
      // Rule 74 — the id is the last parameter of every payment statement; the allocations follow the write.
      const id = params[params.length - 1];
      if (/^\s*UPDATE\s+reservations\b/i.test(sql) && Number.isInteger(Number(id))) syncAllocations(database, id);
    },
    // A platform's payout and commission of a stay, rewritten together (a penalty adjusts them, its removal restores them).
    setPlatformPayout(reservationId, payout, commission) {
      database.prepare("UPDATE reservations SET platformPayoutAmount = ?, platformCommissionAmount = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(payout, commission, Number(reservationId));
      syncAllocations(database, Number(reservationId));
    },
    remove(reservationId) {
      database.prepare('DELETE FROM reservations WHERE id = ?').run(reservationId);
    },
    // The delete the controller runs AFTER its provider awaits: the kind and the money are judged again,
    // synchronously, in the same transaction as the DELETE — the payment poll may have marked a link paid
    // while the links were being deactivated. Returns `{ ok }`, `{ gone }`, `{ kind }` or `{ blocker }`.
    removeGuarded(reservationId) {
      return database.transaction(() => {
        const row = database.prepare('SELECT kind FROM reservations WHERE id = ?').get(Number(reservationId));
        if (!row) return { gone: true };
        if (row.kind !== 'reservation') return { kind: row.kind };
        if (carriesMoney(database, [reservationId])) return { blocker: MONEY_MESSAGE };
        const caution = cautionBlocker(database, [reservationId]);
        if (caution) return { blocker: caution };
        database.prepare('DELETE FROM reservations WHERE id = ?').run(Number(reservationId));
        return { ok: true };
      })();
    },
    // Hide one reservation's deadline row until `until`. The échéances themselves never move: the
    // emails, the PDF and the cancellation date keep the dates the guest was promised (rule 18).
    snoozePaymentAlert(reservationId, until) {
      database.prepare("UPDATE reservations SET paymentAlertSnoozedUntil = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(until, Number(reservationId));
    },
    // The cancellation write itself: `kind` leaves 'reservation', which is what frees the dates
    // everywhere at once (every operational query filters on it). Amounts, échéances and paid flags
    // are left exactly as they were — they are history now, and accounting still reads them.
    markCancelled(reservationId, { reason = '', cancelledBy = null, cancelledAt = null } = {}) {
      database.prepare(`
        UPDATE reservations
           SET kind = 'cancelled',
               cancelledAt = COALESCE(?, datetime('now')),
               cancellationReason = ?,
               cancelledBy = ?,
               paymentAlertSnoozedUntil = NULL,
               updatedAt = datetime('now')
         WHERE id = ? AND kind = 'reservation'
      `).run(cancelledAt, String(reason || ''), cancelledBy == null ? null : Number(cancelledBy), Number(reservationId));
    },
    // specs/planning/calendar-property-parity.md rule 22 — undo of the boot migration that set a stay aside as the
    // copy of another (utils/supersededDuplicates.js): the stay is a plain reservation again. The caller
    // checks availability first. Returns whether a row moved.
    restoreSuperseded(reservationId) {
      return database.prepare(`
        UPDATE reservations
           SET kind = 'reservation', supersededAt = NULL, supersededByReservationId = NULL, supersededReason = NULL,
               updatedAt = datetime('now')
         WHERE id = ? AND kind = 'superseded'
      `).run(Number(reservationId)).changes > 0;
    },
  };}

module.exports = { build };
